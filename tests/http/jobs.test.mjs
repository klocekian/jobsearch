// The job rules in lib/services/jobs.ts, exercised through both front doors —
// the API routes and the MCP endpoint — plus the AI routes' error contract.

import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { startApp } from "../helpers/server.mjs";

let app;
let jobId;
const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });

before(async () => {
  app = await startApp();
  await app.addUsers({ id: 1, email: "a@test" });
});

after(() => app?.stop());

describe("API", () => {
  it("creating a job as applied stamps applied_at and normalizes HTML postings", async () => {
    const res = await app.req("POST", "/api/jobs", {
      body: { company: "Acme", title: "Eng", url: "https://acme.test/1", status: "applied", posting_text: "<p>Build things</p><ul><li>TypeScript</li><li>SQL</li></ul>" },
    });
    assert.equal(res.status, 201);
    assert.equal(res.data.job.applied_at, today);
    assert.doesNotMatch(res.data.job.posting_text, /</);
    jobId = res.data.job.id;
  });

  it("the same company + title merges into the tracked job", async () => {
    const res = await app.req("POST", "/api/jobs", { body: { company: "acme", title: "eng", location: "Remote", posting_text: "Build things. A much longer and cleaner posting than before." } });
    assert.deepEqual([res.status, res.data.merged, res.data.job.id, res.data.job.location], [200, true, jobId, "Remote"]);
  });

  it("statuses outside STATUS_OPTIONS are rejected", async () => {
    assert.equal((await app.req("POST", "/api/jobs", { body: { company: "X", status: "bogus" } })).status, 400);
    assert.equal((await app.req("PATCH", `/api/jobs/${jobId}`, { body: { status: "bogus" } })).status, 400);
  });

  it("an empty PATCH returns the job unchanged", async () => {
    assert.equal((await app.req("PATCH", `/api/jobs/${jobId}`, { body: {} })).data.job.id, jobId);
  });

  it("a closing status remembers the previous one; reopening clears it", async () => {
    const closed = await app.req("PATCH", `/api/jobs/${jobId}`, { body: { status: "withdrawn" } });
    assert.deepEqual([closed.data.job.status, closed.data.job.previous_status], ["withdrawn", "applied"]);
    const stale = await app.req("PATCH", `/api/jobs/${jobId}`, { body: { status: "stale" } });
    // Stale is a closing status too; moving between closing statuses keeps the live one.
    assert.deepEqual([stale.data.job.status, stale.data.job.previous_status], ["stale", "applied"]);
    assert.equal((await app.req("PATCH", `/api/jobs/${jobId}`, { body: { status: "interview2" } })).data.job.previous_status, null);
    assert.equal((await app.req("PATCH", `/api/jobs/${jobId}`, { body: { is_starred: 1 } })).data.job.is_starred, 1);
  });

  it("rule-based fitness runs and is saved", async () => {
    const res = await app.req("POST", "/api/fitness-check", { body: { job_id: jobId } });
    assert.equal(res.status, 200);
    assert.equal(res.data.model, "deterministic:rule-based");
    assert.equal(typeof res.data.job.fitness_score, "number");
    const saved = await app.req("GET", `/api/jobs/${jobId}`);
    assert.equal(saved.data.job.fitness_score, res.data.job.fitness_score);
  });

  it("an ATS match result is saved as the job's current match", async () => {
    const res = await app.req("POST", `/api/jobs/${jobId}/match`, { body: { report: { score: 64 }, resume_name: "Main resume" } });
    assert.equal(res.status, 200);
    const { job } = (await app.req("GET", `/api/jobs/${jobId}`)).data;
    assert.deepEqual([job.match_score, job.match_resume_name], [64, "Main resume"]);
  });

  it("AI fitness without candidate docs says which are missing", async () => {
    const res = await app.req("POST", "/api/fitness-check", { body: { job_id: jobId, use_ai: true } });
    assert.equal(res.status, 409);
    assert.equal(res.data.code, "missing_candidate_docs");
    assert.deepEqual(res.data.missing, ["positive profile", "negative profile (gaps)"]);
  });

  it("fitness on a job with no posting is 422", async () => {
    const empty = await app.req("POST", "/api/jobs", { body: { company: "Empty", title: "NoPosting" } });
    assert.equal((await app.req("POST", "/api/fitness-check", { body: { job_id: empty.data.job.id } })).status, 422);
  });

  it("a submission can be a PDF: previewed inline, left out of the job payload", async () => {
    const pdf = Buffer.from("%PDF-1.4\n%test\n").toString("base64");
    const created = await app.req("POST", `/api/jobs/${jobId}/submissions`, { body: { type: "resume", label: "Resume", format: "pdf", content: pdf } });
    assert.equal(created.status, 201);
    const sub = `/api/jobs/${jobId}/submissions/${created.data.submission.id}`;

    const inline = await app.req("GET", `${sub}?inline=1`);
    assert.equal(inline.headers.get("content-type"), "application/pdf");
    assert.match(inline.headers.get("content-disposition"), /^inline/);
    assert.equal(inline.headers.get("x-content-type-options"), "nosniff");
    assert.ok(inline.text.startsWith("%PDF-"));
    const { submissions } = (await app.req("GET", `/api/jobs/${jobId}`)).data;
    assert.equal(submissions.find((s) => s.id === created.data.submission.id).content, "");

    // Not a PDF, or a switch to text with no text, is refused.
    assert.equal((await app.req("POST", `/api/jobs/${jobId}/submissions`, { body: { format: "pdf", content: Buffer.from("hi").toString("base64") } })).status, 400);
    assert.equal((await app.req("PATCH", sub, { body: { content: Buffer.from("hi").toString("base64") } })).status, 400);
    assert.equal((await app.req("PATCH", sub, { body: { format: "md" } })).status, 400);
    const toText = await app.req("PATCH", sub, { body: { format: "md", content: "# Resume" } });
    assert.deepEqual([toText.status, toText.data.submission.format, toText.data.submission.content], [200, "md", "# Resume"]);

    // Text served from the app's origin can't be sniffed or run as a page.
    const text = await app.req("GET", `${sub}?inline=1`);
    assert.deepEqual([text.headers.get("x-content-type-options"), text.headers.get("content-security-policy")], ["nosniff", "sandbox"]);
  });

  it("submissions accept only txt, md and pdf, within the size cap", async () => {
    const post = (body) => app.req("POST", `/api/jobs/${jobId}/submissions`, { body });
    assert.equal((await post({ format: "html", content: "<script>alert(1)</script>" })).status, 400);
    assert.equal((await post({ format: "md", content: "x".repeat(4_200_001) })).status, 400);
    const ok = await post({ format: "md", content: "# Notes" });
    assert.equal(ok.status, 201);
    const sub = `/api/jobs/${jobId}/submissions/${ok.data.submission.id}`;
    assert.equal((await app.req("PATCH", sub, { body: { content: "x".repeat(4_200_001) } })).status, 400);
    assert.equal((await app.req("PATCH", sub, { body: { format: "exe" } })).status, 400);
  });
});

describe("MCP", () => {
  let token;
  let rpcId = 0;
  async function rpc(method, params) {
    const res = await fetch(`${app.base}/api/mcp`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
    });
    const text = await res.text();
    const line = text.split("\n").find((l) => l.startsWith("data:"));
    return JSON.parse(line ? line.slice(5) : text);
  }
  async function call(name, args) {
    const result = (await rpc("tools/call", { name, arguments: args })).result;
    const text = result.content[0].text;
    let data = null;
    try { data = JSON.parse(text); } catch {}
    return { isError: !!result.isError, text, data };
  }

  before(async () => {
    token = (await app.req("POST", "/api/mcp-settings", { body: { action: "create_token", label: "test" } })).data.token;
    await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  });

  it("tool schemas come from the shared job schema", async () => {
    const tools = (await rpc("tools/list", {})).result.tools;
    const add = tools.find((t) => t.name === "add_job").inputSchema;
    assert.deepEqual(add.required.sort(), ["company", "title"]);
    assert.ok(add.properties.status.enum.includes("interview2"));
    assert.equal(add.properties.status.description, "Defaults to saved.");
    const update = tools.find((t) => t.name === "update_job").inputSchema;
    assert.equal(update.properties.notes, undefined, "MCP may add to notes, never replace them");
    assert.ok(update.properties.append_note);
    assert.deepEqual(update.required, ["job_id"]);
  });

  it("add_job creates, and merges into a job the API created", async () => {
    const created = await call("add_job", { company: "Globex", title: "PM", status: "applied" });
    assert.deepEqual([created.isError, created.data.merged, created.data.job.applied_at], [false, false, today]);
    const merged = await call("add_job", { company: "ACME", title: "ENG", salary_text: "$200k" });
    assert.deepEqual([merged.data.merged, merged.data.job.id, merged.data.job.salary], [true, jobId, "$200k"]);

    const updated = await call("update_job", { job_id: created.data.job.id, starred: true, append_note: "Phone screen booked" });
    assert.equal(updated.data.job.starred, true);
    assert.equal((await call("get_job", { job_id: created.data.job.id })).data.notes, `[${today}] Phone screen booked`);
    assert.equal((await call("update_job", { job_id: created.data.job.id })).text, "Nothing to update.");

    // A merge adds its notes below the existing ones.
    await call("add_job", { company: "Globex", title: "PM", notes: "Referred by Dana" });
    assert.equal((await call("get_job", { job_id: created.data.job.id })).data.notes, `[${today}] Phone screen booked\n\nReferred by Dana`);
  });

  it("fitness: rule-based run, brief needs both docs, report header filled from the job", async () => {
    assert.equal((await call("run_fitness_check", { job_id: jobId })).isError, false);
    const brief = await call("get_fitness_brief", { job_id: jobId });
    assert.equal(brief.isError, true);
    assert.match(brief.text, /^The fitness check needs .*update_candidate_doc/);
    await call("update_candidate_doc", { kind: "profile", content: "Built things." });
    await call("update_candidate_doc", { kind: "gaps", content: "No Rust." });
    assert.equal((await call("get_fitness_brief", { job_id: jobId })).isError, false);
    const saved = await call("save_fitness_report", { job_id: jobId, report: { score: 6 }, model: "x" });
    assert.equal(saved.isError, false);
    assert.match(saved.text, /Acme/);
    assert.match(saved.text, /\$200k/);
  });

  it("does not expose the writing voice through MCP candidate tools", async () => {
    const saved = await app.req("PUT", "/api/candidate-docs", { body: { voiceText: "Use short sentences.\n## Never\n- sparkly widgets" } });
    assert.equal(saved.status, 200);
    const tools = (await rpc("tools/list", {})).result.tools;
    const update = tools.find((tool) => tool.name === "update_candidate_doc");
    assert.deepEqual(update.inputSchema.properties.kind.enum, ["profile", "gaps"]);
    const profile = await call("get_candidate_profile", {});
    assert.equal(profile.isError, false);
    assert.doesNotMatch(profile.text, /sparkly widgets|voiceText|writing voice/i);
  });

  it("resumes: update replaces text, adds tags, moves the default; delete removes", async () => {
    const first = (await call("create_resume", { name: "Base", content: "Old text", make_default: true })).data;
    const second = (await call("create_resume", { name: "Tailored", content: "Other" })).data;
    const updated = await call("update_resume", { resume_id: second.id, name: "Tailored v2", content: "New text", add_tags: ["Acme", " Acme "], make_default: true });
    assert.deepEqual([updated.data.name, updated.data.tags, updated.data.is_default, updated.data.chars], ["Tailored v2", ["Acme"], true, 8]);
    assert.equal((await call("list_resumes", {})).data.resumes.find((r) => r.id === first.id).is_default, false);
    assert.equal((await call("update_resume", { resume_id: first.id })).text, "Nothing to update.");
    assert.equal((await call("delete_resume", { resume_id: first.id })).data.deleted.id, first.id);
    assert.equal((await call("get_resume", { resume_id: first.id })).isError, true);
  });

  it("submissions: text is edited in place, PDFs only relabelled, delete removes", async () => {
    const saved = (await call("save_submission", { job_id: jobId, type: "cover_letter", label: "Draft", content: "Dear Acme" })).data;
    const edited = await call("update_submission", { job_id: jobId, submission_id: saved.id, label: "Final", content: "Dear Acme team", format: "txt" });
    assert.deepEqual([edited.data.label, edited.data.format, edited.data.chars], ["Final", "txt", 14]);
    assert.equal((await call("update_submission", { job_id: jobId + 999, submission_id: saved.id, label: "x" })).isError, true);

    const pdf = (await app.req("POST", `/api/jobs/${jobId}/submissions`, { body: { type: "resume", label: "PDF", format: "pdf", content: Buffer.from("%PDF-1.4\n%test\n").toString("base64") } })).data.submission;
    assert.match((await call("update_submission", { job_id: jobId, submission_id: pdf.id, content: "text" })).text, /PDF/);
    assert.equal((await call("update_submission", { job_id: jobId, submission_id: pdf.id, label: "Renamed" })).data.label, "Renamed");

    assert.equal((await call("delete_submission", { job_id: jobId, submission_id: saved.id })).data.deleted.id, saved.id);
    assert.equal((await call("get_job", { job_id: jobId })).data.submissions.some((s) => s.id === saved.id), false);
  });

  it("clear_job_summary removes the written banner", async () => {
    await call("update_job_summary", { job_id: jobId, headline: "Onsite next week" });
    const cleared = await call("clear_job_summary", { job_id: jobId });
    assert.equal(cleared.isError, false);
    assert.equal((await app.req("GET", `/api/jobs/${jobId}`)).data.job.activity_summary, null);
  });

  it("application fields: only the given fields change, and the Profile page sees them", async () => {
    await app.req("POST", "/api/profile/autofill", { body: { first_name: "Ada", last_name: "Lovelace", email: "ada@test", phone: "555" } });
    const res = await call("update_application_fields", { fields: { phone: "555-0100", city: "London" } });
    assert.deepEqual([res.data.application_fields.first_name, res.data.application_fields.phone, res.data.application_fields.city], ["Ada", "555-0100", "London"]);
    const page = (await app.req("GET", "/api/profile/autofill")).data;
    assert.deepEqual([page.first_name, page.phone, page.city], ["Ada", "555-0100", "London"]);
    assert.equal((await call("get_candidate_profile", {})).data.application_fields.city, "London");
    assert.equal((await call("update_application_fields", { fields: {} })).text, "Nothing to update.");
  });

  it("search plan: notes not given are kept, and the app reads the same plan", async () => {
    await app.req("PUT", "/api/search-plan", { body: { focus: "Design leadership", learning: "Metrics story", feedback: "" } });
    const res = await call("update_search_plan", { feedback: "Asked about team size" });
    assert.deepEqual(res.data.plan, { focus: "Design leadership", learning: "Metrics story", feedback: "Asked about team size" });
    assert.deepEqual((await app.req("GET", "/api/search-plan")).data.plan, res.data.plan);
    const read = await call("get_search_plan", {});
    assert.deepEqual(read.data.plan, res.data.plan);
    assert.equal(typeof read.data.postings_read, "number");
    assert.equal((await call("update_search_plan", { focus: "x".repeat(4001) })).isError, true);
  });

  it("fetch_job_posting is read-only and refuses addresses inside the network", async () => {
    const tools = (await rpc("tools/list", {})).result.tools;
    assert.equal(tools.find((t) => t.name === "fetch_job_posting").annotations.readOnlyHint, true);
    for (const url of ["http://127.0.0.1/job", "http://169.254.169.254/latest/meta-data", "http://localhost:3000/"]) {
      const res = await call("fetch_job_posting", { url });
      assert.equal(res.isError, true, url);
    }
    assert.equal((await call("fetch_job_posting", { url: "not a url" })).isError, true);
  });

  it("pipeline summary counts interview2 as active", async () => {
    assert.equal((await call("pipeline_summary", {})).data.active, 3);
  });
});

describe("AI routes with no provider", () => {
  it("answer 409 no_provider with a readable message", async () => {
    const res = await app.req("POST", "/api/cover-letter", { body: { resumeText: "r", jobText: "j" } });
    assert.equal(res.status, 409);
    assert.equal(res.data.code, "no_provider");
    assert.match(res.data.error, /^No AI provider/);
    for (const [path, body] of [
      ["/api/rewrite-resume", { resumeText: "r", jobText: "j" }],
      ["/api/ai-detection", { resumeText: "r" }],
      ["/api/parse-resume", { resumeText: "r" }],
      ["/api/jobs/extract", { text: "t" }],
      ["/api/fitness-check", { job_id: jobId, use_ai: true }],
    ]) {
      assert.equal((await app.req("POST", path, { body })).status, 409, path);
    }
  });

  it("an invalid body is a 400 with a message", async () => {
    const res = await app.req("POST", "/api/cover-letter", { body: { resumeText: "" } });
    assert.equal(res.status, 400);
    assert.equal(typeof res.data.error, "string");
  });
});
