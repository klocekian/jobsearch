// The AI layer against faked provider responses: credential resolution, retry,
// error classification, structured-output repair, model fallback, streaming.

import { before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jobsearch-ai-"));
process.env.TURSO_DATABASE_URL = `file:${path.join(dir, "test.db")}`;
const env = process.env as Record<string, string | undefined>;
for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_REFRESH_TOKEN", "ANTHROPIC_BASE_URL", "GEMINI_API_KEY", "GROK_API_KEY", "XAI_API_KEY", "MISTRAL_API_KEY", "SERVER_AI_EMAILS"]) {
  delete env[k];
}

const { getDb } = await import("@/lib/db");
const ai = await import("@/lib/ai");
const { normalizeFitnessPayload } = await import("@/lib/fitness/normalize");
const { upsertUserAIProvider } = await import("@/lib/db/ai-providers");
const { upsertCandidateDoc } = await import("@/lib/db/candidate-docs");
const { addJob, runAiFitness } = await import("@/lib/services/jobs");
const { FitnessResultSchema } = await import("@/lib/fitness/schema");
const { extractJobPosting } = await import("@/lib/job-extraction");
const { parseResumeWithAI } = await import("@/lib/resume/parse-with-ai");
const { assessAIAuthorship } = await import("@/lib/writing/ai-authorship");
const { aiCoverLetterModel, coverLetterPrompt, CoverLetterInputSchema } = await import("@/lib/writing/cover-letter");
const { aiResumeRewriteModel, resumeRewritePrompt, RewriteInputSchema } = await import("@/lib/writing/rewrite-resume");

// ── fake network ──
type Body = Record<string, unknown> & { model?: string; tool_choice?: string; tools?: { function: { name: string } }[]; max_tokens?: number };
type Handler = (url: string, body: Body) => Response | Promise<Response>;
let handler: Handler = () => new Response("no handler", { status: 500 });
const calls: { url: string; body: Body }[] = [];
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  let raw = init?.body;
  if (input instanceof Request && !raw) raw = await input.clone().text();
  let body: Body = {};
  try { body = raw ? JSON.parse(String(raw)) : {}; } catch {}
  calls.push({ url, body });
  return handler(url, body);
}) as typeof fetch;
const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", ...headers } });
const failure = async (p: Promise<unknown>) => {
  try { await p; } catch (e) { return e as InstanceType<typeof ai.AIError>; }
  assert.fail("expected the call to throw");
};

const Schema = z.object({ score: z.number(), note: z.string() });
const opts = { system: "sys", prompt: "p", schema: Schema, schemaName: "TestResult" };

before(async () => {
  const db = await getDb();
  await db.execute("INSERT OR IGNORE INTO users (id, email, name) VALUES (1, 'a@t', 'A'), (2, 'b@t', 'B'), (3, 'c@t', 'C'), (4, 'Owner@Example.com', 'O'), (5, 'd@t', 'D'), (6, 'e@t', 'E')");
  await db.execute("UPDATE users SET anthropic_token = 'sk-ant-legacy' WHERE id = 3");
});
beforeEach(() => { calls.length = 0; });

describe("credentials", () => {
  it("no provider anywhere is no_provider (409)", async () => {
    const err = await failure(ai.resolveAICredentials(1));
    assert.deepEqual([err.kind, ai.aiErrorStatus(err)], ["no_provider", 409]);
  });

  it("server keys: SERVER_AI_EMAILS in production, everyone in development", async () => {
    env.GEMINI_API_KEY = "g-env";
    env.SERVER_AI_EMAILS = "owner@example.com, someone@else.com";
    assert.equal((await ai.resolveAICredentials(4)).provider, "gemini");
    assert.equal((await failure(ai.resolveAICredentials(1))).kind, "no_provider");
    assert.equal((await ai.getUserAIStatus(4)).source, "server");
    assert.equal((await ai.getUserAIStatus(1)).connected, false);

    delete env.SERVER_AI_EMAILS;
    env.NODE_ENV = "production";
    assert.equal((await failure(ai.resolveAICredentials(4))).kind, "no_provider");
    env.NODE_ENV = "development";
    assert.equal((await ai.resolveAICredentials(1)).provider, "gemini");
  });

  it("a stored retired model falls back to the current default", async () => {
    await upsertUserAIProvider({ userId: 2, provider: "claude", apiKey: "sk-ant-stored", model: "claude-3-7-sonnet-20250219", isActive: true });
    const creds = await ai.resolveAICredentials(2);
    assert.deepEqual([creds.provider, creds.model], ["claude", "claude-sonnet-5"]);
  });

  it("uses Sonnet when no model is set and keeps an explicit Opus choice", async () => {
    // Its own user: user 5 is reserved for the failover suite's provider mix.
    await (await getDb()).execute("INSERT OR IGNORE INTO users (id, email, name) VALUES (11, 'k@t', 'K')");
    await upsertUserAIProvider({ userId: 11, provider: "claude", apiKey: "sk-ant-default", isActive: true });
    await upsertUserAIProvider({ userId: 6, provider: "claude", apiKey: "sk-ant-opus", model: "claude-opus-5", isActive: true });
    assert.equal((await ai.resolveAICredentials(11)).model, "claude-sonnet-5");
    assert.equal((await ai.resolveAICredentials(6)).model, "claude-opus-5");
  });

  it("the legacy users.anthropic_token still works", async () => {
    const creds = await ai.resolveAICredentials(3);
    assert.deepEqual([creds.provider, creds.apiKey], ["claude", "sk-ant-legacy"]);
    assert.equal((await ai.getUserAIStatus(3)).providerName, "Claude");
  });

  it("the user's own provider beats the server's keys", async () => {
    await upsertUserAIProvider({ userId: 1, provider: "mistral", apiKey: "m-key", model: "mistral-small-latest", isActive: true });
    assert.equal((await ai.resolveAICredentials(1)).provider, "mistral");
  });
});

describe("gemini", () => {
  before(() => upsertUserAIProvider({ userId: 1, provider: "gemini", apiKey: "g-key", model: "gemini-3.8-flash", isActive: true }));

  it("retries 429s, strips fences and unwraps a wrapper object", async () => {
    let n = 0;
    handler = () => (++n < 3
      ? json({ error: { message: "slow down" } }, 429)
      : json({ candidates: [{ content: { parts: [{ text: '```json\n{"result": {"score": 7, "note": "ok"}}\n```' }] } }] }));
    const res = await ai.generateStructured(1, opts);
    assert.deepEqual([n, res.data, res.provider], [3, { score: 7, note: "ok" }, "gemini"]);
  });

  it("ignores the cache hint but preserves the full prompt", async () => {
    handler = () => json({ candidates: [{ content: { parts: [{ text: '{"score":7,"note":"ok"}' }] } }] });
    await ai.generateStructured(1, { ...opts, cachePrefix: "profiles\n", prompt: "posting", thinking: "off" });
    const contents = calls[0].body.contents as { parts: { text: string }[] }[];
    assert.equal(contents.at(-1)?.parts[0].text, "profiles\nposting");
    assert.equal(JSON.stringify(calls[0].body).includes("cache_control"), false);
    assert.equal(JSON.stringify(calls[0].body).includes("thinking"), false);
  });

  it("a labeled extraction call leaves Gemini's request format unchanged", async () => {
    const posting = { company: "Acme", jobTitle: "Engineer", location: "", remoteType: "", salaryText: "", jobDescription: "Build systems." };
    handler = () => json({ candidates: [{ content: { parts: [{ text: JSON.stringify(posting) }] } }] });
    assert.equal((await extractJobPosting(1, { text: "Acme needs an engineer." }))?.jobTitle, "Engineer");
    assert.equal(Object.hasOwn(calls[0].body, "thinking"), false);
    assert.equal(Object.hasOwn(calls[0].body, "callLabel"), false);
  });

  it("a busy model (503) hands the request to the other Flash model", async () => {
    handler = (url) => url.includes("gemini-3.8-flash")
      ? json({ error: { message: "This model is currently experiencing high demand." } }, 503)
      : json({ candidates: [{ content: { parts: [{ text: '{"score": 6, "note": "ok"}' }] } }] });
    const res = await ai.generateStructured(1, opts);
    assert.deepEqual([res.data, res.model], [{ score: 6, note: "ok" }, "gemini-3.6-flash"]);
    // One retry on the busy model, then the other one.
    assert.deepEqual(calls.map((c) => c.url.match(/gemini-[\d.]+-flash/)?.[0]), ["gemini-3.8-flash", "gemini-3.8-flash", "gemini-3.6-flash"]);
  });

  it("a rejected key is auth / 502 — our own 401 means not signed in", async () => {
    handler = () => json({ error: { message: "API key not valid" } }, 401);
    const err = await failure(ai.generateStructured(1, opts));
    assert.deepEqual([err.kind, ai.aiErrorStatus(err)], ["auth", 502]);
    assert.match(err.message, /Settings > AI & connectors/);
  });

  it("an answer of the wrong shape is bad_output", async () => {
    handler = () => json({ candidates: [{ content: { parts: [{ text: '{"score": "high"}' }] } }] });
    assert.equal((await failure(ai.generateStructured(1, opts))).kind, "bad_output");
  });

  it("streams server-sent events as text", async () => {
    handler = () => new Response('data: {"candidates":[{"content":{"parts":[{"text":"Hel"}]}}]}\n\ndata: {"candidates":[{"content":{"parts":[{"text":"lo"}]}}]}\n\n');
    const { stream } = await ai.streamText(1, { prompt: "hi" });
    assert.equal(await new Response(stream).text(), "Hello");
  });
});

describe("mistral (OpenAI-compatible)", () => {
  before(() => upsertUserAIProvider({ userId: 1, provider: "mistral", apiKey: "m-key", model: "mistral-small-latest", isActive: true }));

  it("falls back to the next model, reads tool-call arguments, applies the caller's normalize", async () => {
    handler = (_url, body) => body.model === "mistral-small-latest"
      ? json({ message: "model not found" }, 404)
      : json({ choices: [{ message: { tool_calls: [{ function: { arguments: JSON.stringify({ hardStop: true, oneLine: "x", requirements: [{}] }) } }] } }] });
    const FitLike = z.object({ hard_stop: z.boolean(), one_line: z.string(), stated_minimums: z.array(z.object({})) });
    const res = await ai.generateStructured(1, { prompt: "p", schema: FitLike, schemaName: "FitnessResult", normalize: normalizeFitnessPayload, thinking: "off" });
    assert.equal(res.model, "mistral-medium-latest");
    assert.deepEqual(res.data, { hard_stop: true, one_line: "x", stated_minimums: [{}] });
    // small via tools, small via JSON mode, then medium via tools.
    assert.equal(calls.length, 3);
    assert.equal(calls.some(({ body }) => Object.hasOwn(body, "thinking")), false);
    assert.deepEqual([calls[2].body.tool_choice, calls[2].body.tools?.[0].function.name], ["any", "FitnessResult"]);
  });

  it("a bad key fails once instead of walking the fallback list", async () => {
    handler = () => json({ message: "Unauthorized" }, 401);
    assert.equal((await failure(ai.generateStructured(1, opts))).kind, "auth");
    assert.equal(calls.filter((c) => c.url.includes("mistral.ai")).length, 1);
  });

  it("an account with no plan (402) fails once with a plain reason", async () => {
    handler = () => json({ message: "You need a subscription to access this API." }, 402);
    const err = await failure(ai.generateStructured(1, opts));
    assert.equal(err.kind, "billing");
    assert.match(err.message, /can't pay for API requests/);
    assert.equal(calls.filter((c) => c.url.includes("mistral.ai")).length, 1);
  });

  it("checking a key catches an account with no plan, even though it can list models", async () => {
    handler = (url) => url.endsWith("/models") ? json({ data: [] }) : json({ message: "You need a subscription to access this API." }, 402);
    assert.equal((await failure(ai.testProviderKey("mistral", "m-key"))).kind, "billing");
    handler = (url) => url.endsWith("/models") ? json({ data: [] }) : json({ message: "Unauthorized" }, 401);
    assert.equal(await ai.testProviderKey("mistral", "m-key"), false);
    handler = () => json({ choices: [{ message: { content: "p" } }] });
    assert.equal(await ai.testProviderKey("mistral", "m-key"), true);
  });

  it("streams server-sent events as text", async () => {
    handler = () => new Response('data: {"choices":[{"delta":{"content":"a"}}]}\n\ndata: {"choices":[{"delta":{"content":"b"}}]}\n\ndata: [DONE]\n\n');
    assert.equal(await new Response((await ai.streamText(1, { prompt: "x" })).stream).text(), "ab");
  });
});

describe("a failing key falls back to another connected provider", () => {
  // User 5 has Mistral (active, no plan) and Gemini (works).
  before(async () => {
    const db = await getDb();
    await db.execute("INSERT OR IGNORE INTO users (id, email, name) VALUES (5, 'e@t', 'E')");
    await upsertUserAIProvider({ userId: 5, provider: "gemini", apiKey: "g-key", isActive: false });
    await upsertUserAIProvider({ userId: 5, provider: "mistral", apiKey: "m-key", isActive: true });
  });
  const gemini = () => json({ candidates: [{ content: { parts: [{ text: '{"score": 8, "note": "ok"}' }] } }] });
  const noPlan = () => json({ message: "You need a subscription to access this API." }, 402);
  const row = async (provider: string) =>
    (await (await getDb()).execute({ sql: "SELECT is_active, last_error_kind FROM user_ai_providers WHERE user_id = 5 AND provider = ?", args: [provider] })).rows[0];

  it("answers with Gemini, records why Mistral failed, and makes Gemini active", async () => {
    handler = (url) => url.includes("mistral.ai") ? noPlan() : gemini();
    const res = await ai.generateStructured(5, opts);
    assert.deepEqual([res.provider, res.data], ["gemini", { score: 8, note: "ok" }]);
    assert.deepEqual({ ...(await row("mistral")) }, { is_active: 0, last_error_kind: "billing" });
    assert.equal((await row("gemini")).is_active, 1);
    const status = await ai.getUserAIStatus(5);
    assert.deepEqual([status.providerName, status.connected, status.failing], ["Gemini", true, undefined]);
  });

  it("goes straight to the working provider next time", async () => {
    handler = (url) => url.includes("mistral.ai") ? noPlan() : gemini();
    await ai.generateStructured(5, opts);
    assert.equal(calls.filter((c) => c.url.includes("mistral.ai")).length, 0);
  });

  it("when every key fails, the sidebar says so and the error is the chosen provider's", async () => {
    for (const k of ["GEMINI_API_KEY", "GROK_API_KEY", "XAI_API_KEY", "MISTRAL_API_KEY", "ANTHROPIC_API_KEY"]) delete env[k];
    handler = (url) => url.includes("mistral.ai") ? noPlan() : json({ error: { message: "API key not valid" } }, 401);
    const err = await failure(ai.generateStructured(5, opts));
    assert.equal(err.kind, "auth");
    const status = await ai.getUserAIStatus(5);
    assert.deepEqual([status.connected, status.failing], [false, true]);
  });

  it("checking a fixed key clears its failure", async () => {
    handler = () => json({ choices: [{ message: { content: "p" } }] });
    assert.equal(await ai.checkUserAIProvider(5, "mistral"), null);
    assert.equal((await row("mistral")).last_error_kind, null);
  });

  it("a passing outage tries the next provider but records nothing", async () => {
    await upsertUserAIProvider({ userId: 5, provider: "gemini", apiKey: "g-key", isActive: true });
    handler = (url) => url.includes("generativelanguage") ? json({ error: { message: "down" } }, 500) : json({ choices: [{ message: { tool_calls: [{ function: { arguments: '{"score": 1, "note": "m"}' } }] } }] });
    const res = await ai.generateStructured(5, opts);
    assert.equal(res.provider, "mistral");
    assert.deepEqual({ ...(await row("gemini")) }, { is_active: 1, last_error_kind: null });
  });
});

describe("claude (SDK)", () => {
  const message = (content: unknown[], stop_reason = "end_turn") =>
    json({ id: "m", type: "message", role: "assistant", model: "claude-sonnet-5", content, stop_reason, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } });

  it("parses structured output, on the current model with room for thinking", async () => {
    handler = () => message([{ type: "text", text: JSON.stringify({ score: 9, note: "great" }) }]);
    const res = await ai.generateStructured(2, opts);
    assert.deepEqual([res.data, res.provider, res.model], [{ score: 9, note: "great" }, "claude", "claude-sonnet-5"]);
    assert.equal(calls[0].body.model, "claude-sonnet-5");
    assert.ok((calls[0].body.max_tokens ?? 0) >= 16000);
    assert.equal(Object.hasOwn(calls[0].body, "thinking"), false);
  });

  it("honors a strict streaming token cap for short writing", async () => {
    handler = () => json({ type: "error", error: { type: "invalid_request_error", message: "probe" } }, 400);
    await failure(ai.streamText(2, { prompt: "x", maxTokens: 400, strictMaxTokens: true }));
    assert.equal(calls[0].body.max_tokens, 400);
    assert.deepEqual(calls[0].body.thinking, { type: "disabled" });
    assert.equal(calls[0].body.output_config, undefined);
  });

  it("caches only the prefix and returns usage counters", async () => {
    handler = () => json({
      id: "m", type: "message", role: "assistant", model: "claude-sonnet-5",
      content: [{ type: "text", text: JSON.stringify({ score: 9, note: "great" }) }],
      stop_reason: "end_turn", stop_sequence: null,
      usage: { input_tokens: 12, output_tokens: 34, cache_creation_input_tokens: 56, cache_read_input_tokens: 78 },
    });
    const res = await ai.generateStructured(2, { ...opts, cachePrefix: "profiles\n", prompt: "posting", callLabel: "fitness" });
    assert.deepEqual(res.usage, {
      input_tokens: 12, output_tokens: 34,
      cache_creation_input_tokens: 56, cache_read_input_tokens: 78,
    });
    const content = (calls[0].body.messages as { content: unknown[] }[])[0].content;
    assert.deepEqual(content, [
      { type: "text", text: "profiles\n", cache_control: { type: "ephemeral" } },
      { type: "text", text: "posting" },
    ]);
    assert.equal(calls[0].body.system, "sys");
  });

  it("disables thinking only when requested", async () => {
    handler = () => message([{ type: "text", text: JSON.stringify({ score: 9, note: "great" }) }]);
    await ai.generateStructured(2, { ...opts, thinking: "off" });
    assert.deepEqual(calls[0].body.thinking, { type: "disabled" });
    assert.equal(calls[0].body.max_tokens, 16000);
  });

  it("fitness requests disabled thinking and saves the returned report", async () => {
    await upsertCandidateDoc(2, "profile", "Built reliable systems.");
    await upsertCandidateDoc(2, "gaps", "No hard gaps.");
    const { job } = await addJob(2, { company: "Acme", title: "Engineer", posting_text: "Build reliable systems." });
    const report = FitnessResultSchema.parse({ score: 6, band: "target" });
    handler = () => message([{ type: "text", text: JSON.stringify(report) }]);
    const result = await runAiFitness(2, job);
    assert.deepEqual(calls[0].body.thinking, { type: "disabled" });
    assert.equal(calls[0].body.max_tokens, 16000);
    assert.equal(result.result.score, 6);
    assert.equal(result.result.band, "target");
    assert.equal(result.job?.fitness_score, 6);
    assert.equal(result.result.posting_truncated, undefined);
    assert.equal(result.result.posting_original_length, undefined);

    const longPosting = "x".repeat(40_017);
    const longRun = await runAiFitness(2, { ...job, posting_text: `  ${longPosting}  ` });
    assert.equal(longRun.result.posting_truncated, true);
    assert.equal(longRun.result.posting_original_length, 40_017);
    assert.equal(JSON.parse(longRun.job?.fitness_report ?? "{}").posting_original_length, 40_017);
    const longMessage = (calls[1].body.messages as { content: { text: string }[] }[])[0].content.at(-1)?.text;
    assert.equal(longMessage, `<posting>\n${"x".repeat(40_000)}\n[truncated]\n</posting>\n\nRun the fitness check.`);

    const exactRun = await runAiFitness(2, { ...job, posting_text: "x".repeat(40_000) });
    assert.equal(exactRun.result.posting_truncated, undefined);
    assert.equal(exactRun.result.posting_original_length, undefined);
    assert.equal(JSON.parse(exactRun.job?.fitness_report ?? "{}").posting_truncated, undefined);
    const exactMessage = (calls[2].body.messages as { content: { text: string }[] }[])[0].content.at(-1)?.text;
    assert.equal(exactMessage, `<posting>\n${"x".repeat(40_000)}\n</posting>\n\nRun the fitness check.`);
  });

  it("a cached fitness report from a fallback provider is not reused once the chosen one answers", async () => {
    const db = await getDb();
    await db.execute("INSERT OR IGNORE INTO users (id, email, name) VALUES (10, 'j@t', 'J')");
    await upsertUserAIProvider({ userId: 10, provider: "gemini", apiKey: "g-key", isActive: true });
    await upsertUserAIProvider({ userId: 10, provider: "mistral", apiKey: "m-key", isActive: false });
    await upsertCandidateDoc(10, "profile", "Built reliable systems.");
    await upsertCandidateDoc(10, "gaps", "No hard gaps.");
    const { job } = await addJob(10, { company: "Acme", title: "Engineer", posting_text: "Build reliable systems." });
    const report = JSON.stringify(FitnessResultSchema.parse({ score: 6, band: "target" }));
    const mistral = () => json({ choices: [{ message: { tool_calls: [{ function: { arguments: report } }] } }] });
    const gemini = () => json({ candidates: [{ content: { parts: [{ text: report }] } }] });

    handler = (url) => url.includes("generativelanguage") ? json({ error: { message: "down" } }, 500) : mistral();
    const fallback = await runAiFitness(10, job);
    assert.match(fallback.model, /^mistral:/);

    handler = (url) => url.includes("generativelanguage") ? gemini() : mistral();
    const again = await runAiFitness(10, fallback.job!);
    assert.equal(again.cached, undefined);
    assert.match(again.model, /^gemini:/);
    assert.equal((await runAiFitness(10, again.job!)).cached, true);
  });

  it("labels extraction and authorship calls while disabling thinking only for extraction", async () => {
    const logs: string[] = [];
    const originalLog = console.log;
    console.log = (...args: unknown[]) => { logs.push(args.join(" ")); };
    try {
      const answers = [
        { company: "Acme", jobTitle: "Engineer", location: "", remoteType: "", salaryText: "", jobDescription: "Build systems." },
        { name: "A", headline: "", location: "", phone: "", email: "", website: "", linkedin: "", github: "", substack: "", summary: "", experience: [], education: [], skills: "", additionalSections: [] },
        { confidence: 12, patterns: [] },
      ];
      handler = () => message([{ type: "text", text: JSON.stringify(answers.shift()) }]);
      assert.equal((await extractJobPosting(2, { text: "Acme needs an engineer." }))?.jobTitle, "Engineer");
      assert.equal((await parseResumeWithAI(2, "A\nEngineer")).name, "A");
      assert.equal((await assessAIAuthorship(2, "Built systems.")).confidence, 12);
    } finally {
      console.log = originalLog;
    }
    assert.deepEqual(calls.map(({ body }) => body.thinking), [
      { type: "disabled" }, { type: "disabled" }, undefined,
    ]);
    assert.deepEqual(logs.map((line) => JSON.parse(line).call), ["job_extraction", "resume_parse", "ai_authorship"]);
  });

  it("labels both writing calls; only the strict-budget cover letter disables thinking", async () => {
    const logs: string[] = [];
    const originalLog = console.log;
    console.log = (...args: unknown[]) => { logs.push(args.join(" ")); };
    const streamMessage = { id: "m", type: "message", role: "assistant", model: "claude-sonnet-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
    const events = [
      ["message_start", { type: "message_start", message: streamMessage }],
      ["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "", citations: null } }],
      ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Done." } }],
      ["content_block_stop", { type: "content_block_stop", index: 0 }],
      ["message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 2 } }],
      ["message_stop", { type: "message_stop" }],
    ];
    handler = () => new Response(events.map(([name, event]) => `event: ${name}\ndata: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
    try {
      const base = { company: "Acme", jobTitle: "Engineer", jobText: "Build systems", resumeText: "Built systems", interests: "", context: "" };
      const letter = CoverLetterInputSchema.parse(base);
      assert.equal(await aiCoverLetterModel(2, coverLetterPrompt(letter)), "Done.");
      const rewrite = RewriteInputSchema.parse({ ...base, missingSkills: [], aiTells: [] });
      assert.equal(await aiResumeRewriteModel(2, resumeRewritePrompt(rewrite)), "Done.");
    } finally {
      console.log = originalLog;
    }
    assert.deepEqual(calls.map(({ body }) => Object.hasOwn(body, "thinking")), [true, false]);
    assert.deepEqual(logs.map((line) => JSON.parse(line).call), ["cover_letter", "resume_rewrite"]);
  });

  it("logs a streamed max_tokens stop", async () => {
    const events = [
      { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "claude-sonnet-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "An unfinished" } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "max_tokens", stop_sequence: null }, usage: { output_tokens: 5 } },
      { type: "message_stop" },
    ];
    handler = () => new Response(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
    const warnings: string[] = [];
    const originalWarn = console.warn;
    console.warn = (value) => { warnings.push(String(value)); };
    let reachedCap = false;
    try {
      const { stream } = await ai.streamText(2, { prompt: "x", maxTokens: 1000, strictMaxTokens: true, callLabel: "cover_letter", onMaxTokens: () => { reachedCap = true; } });
      assert.equal(await new Response(stream).text(), "An unfinished");
    } finally {
      console.warn = originalWarn;
    }
    assert.equal(reachedCap, true);
    assert.deepEqual(warnings.map((warning) => JSON.parse(warning)), [
      { event: "ai_stream_stop", call: "cover_letter", model: "claude-sonnet-5", stop_reason: "max_tokens", max_tokens: 1000 },
    ]);
  });

  it("a refusal is rejected", async () => {
    handler = () => message([], "refusal");
    const err = await failure(ai.generateStructured(2, opts));
    assert.deepEqual([err.kind, err.message], ["rejected", "Claude declined this request."]);
  });

  it("SDK errors map to kinds; a stream surfaces them before returning", async () => {
    handler = () => json({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }, 401);
    assert.equal((await failure(ai.generateStructured(2, opts))).kind, "auth");
    handler = () => json({ type: "error", error: { type: "rate_limit_error", message: "slow" } }, 429, { "retry-after": "0" });
    const err = await failure(ai.generateStructured(2, opts));
    assert.deepEqual([err.kind, ai.aiErrorStatus(err)], ["rate_limit", 429]);
    assert.equal((await failure(ai.streamText(2, { prompt: "x" }))).kind, "rate_limit");
  });
});

describe("disconnecting Claude", () => {
  it("also forgets a Claude key kept on the user, so it stops showing as connected", async () => {
    const db = await getDb();
    await db.execute("INSERT OR IGNORE INTO users (id, email, name, anthropic_token) VALUES (9, 'i@t', 'I', 'sk-ant-old')");
    await upsertUserAIProvider({ userId: 9, provider: "claude", apiKey: "sk-ant-new", isActive: true });
    await upsertUserAIProvider({ userId: 9, provider: "gemini", apiKey: "g-key", isActive: false });
    const { deleteUserAIProvider } = await import("@/lib/db/ai-providers");
    const { getUserById } = await import("@/lib/db/users");
    await deleteUserAIProvider(9, "claude");
    const user = await getUserById(9);
    const left = await ai.listUserAIProviders(user!);
    assert.deepEqual(left.map((p) => [p.provider, p.is_active]), [["gemini", 1]]);
  });
});
