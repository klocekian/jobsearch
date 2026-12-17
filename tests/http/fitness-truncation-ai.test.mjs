import { after, before, it } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { startApp } from "../helpers/server.mjs";

let provider;
let app;
const requests = [];

before(async () => {
  provider = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      id: "m", type: "message", role: "assistant", model: requests.at(-1).model,
      content: [{ type: "text", text: JSON.stringify({ score: 6, band: "target" }) }],
      stop_reason: "end_turn", stop_sequence: null,
      usage: { input_tokens: 3, output_tokens: 9 },
    }));
  });
  await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
  const { port } = provider.address();
  app = await startApp({ env: { ANTHROPIC_API_KEY: "sk-ant-test", SERVER_AI_EMAILS: "a@test", ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}` } });
  await app.addUsers({ id: 1, email: "a@test" });
  assert.equal((await app.req("PUT", "/api/candidate-docs", { body: { profile: "Built systems.", gaps: "No hard gaps." } })).status, 200);
});

after(async () => {
  await app?.stop();
  await new Promise((resolve) => provider?.close(resolve));
});

it("returns and saves the AI posting warning only beyond the trimmed cap", async () => {
  for (const [length, truncated] of [[40_017, true], [40_000, false], [39_999, false]]) {
    const created = await app.req("POST", "/api/jobs", {
      body: { company: "Acme", title: `Engineer ${length}`, posting_text: `  ${"x".repeat(length)}  ` },
    });
    assert.equal(created.status, 201, created.text);
    const jobId = created.data.job.id;
    const run = await app.req("POST", "/api/fitness-check", { body: { job_id: jobId, use_ai: true } });
    assert.equal(run.status, 200, run.text);
    assert.equal(run.data.posting_truncated, truncated ? true : undefined);
    assert.equal(run.data.posting_original_length, truncated ? length : undefined);
    assert.equal(run.data.result.posting_truncated, truncated ? true : undefined);
    assert.equal(run.data.result.posting_original_length, truncated ? length : undefined);
    const saved = await app.req("GET", `/api/jobs/${jobId}`);
    assert.equal(JSON.parse(saved.data.job.fitness_report).posting_truncated, truncated ? true : undefined);
    assert.equal(JSON.parse(saved.data.job.fitness_report).posting_original_length, truncated ? length : undefined);
  }
  assert.equal(requests.length, 3);
  const postingBlocks = requests.map((request) => request.messages[0].content.at(-1).text);
  assert.match(postingBlocks[0], /\[truncated\]/);
  assert.doesNotMatch(postingBlocks[1], /\[truncated\]/);
  assert.doesNotMatch(postingBlocks[2], /\[truncated\]/);
});

it("caches identical AI inputs without a provider call or rate-limit spend, and invalidates changed inputs", async () => {
  const created = await app.req("POST", "/api/jobs", {
    body: { company: "Acme", title: "Cache test", posting_text: "x".repeat(40_017) },
  });
  assert.equal(created.status, 201, created.text);
  const jobId = created.data.job.id;
  const run = (force = false) => app.req("POST", "/api/fitness-check", { body: { job_id: jobId, use_ai: true, ...(force ? { force: true } : {}) } });
  const countSpend = async () => {
    const row = await app.db.execute("SELECT COALESCE(SUM(count), 0) AS count FROM rate_limits WHERE user_id = 1 AND bucket = 'ai'");
    return Number(row.rows[0].count);
  };
  const first = await run();
  assert.equal(first.status, 200, first.text);
  assert.equal(first.data.cached, undefined);
  assert.match(first.data.result.ai_cache_hash, /^[a-f0-9]{64}$/);
  assert.equal(first.data.result.ai_model, "claude:claude-sonnet-5");
  const callsAfterFirst = requests.length;
  const spendAfterFirst = await countSpend();
  const hit = await run();
  assert.equal(hit.status, 200, hit.text);
  assert.equal(hit.data.cached, true);
  assert.equal(hit.data.run_at, first.data.run_at);
  assert.equal(hit.data.job.fitness_run_at, first.data.job.fitness_run_at);
  assert.deepEqual(hit.data.result, first.data.result);
  assert.equal(hit.data.posting_truncated, true);
  assert.equal(hit.data.posting_original_length, 40_017);
  assert.equal(requests.length, callsAfterFirst);
  assert.equal(await countSpend(), spendAfterFirst);

  const forced = await run(true);
  assert.equal(forced.status, 200, forced.text);
  assert.equal(forced.data.cached, undefined);
  assert.equal(forced.data.result.ai_cache_hash, first.data.result.ai_cache_hash);
  assert.equal(requests.length, callsAfterFirst + 1);
  assert.equal(await countSpend(), spendAfterFirst + 1);

  const changedProfile = await app.req("PUT", "/api/candidate-docs", { body: { profile: "Built different systems.", gaps: "No hard gaps." } });
  assert.equal(changedProfile.status, 200, changedProfile.text);
  const profileRun = await run();
  assert.equal(profileRun.data.cached, undefined);
  assert.notEqual(profileRun.data.result.ai_cache_hash, forced.data.result.ai_cache_hash);

  const changedPosting = await app.req("PATCH", `/api/jobs/${jobId}`, { body: { posting_text: "y" + "x".repeat(40_016) } });
  assert.equal(changedPosting.status, 200, changedPosting.text);
  const postingRun = await run();
  assert.equal(postingRun.data.cached, undefined);
  assert.notEqual(postingRun.data.result.ai_cache_hash, profileRun.data.result.ai_cache_hash);

  const changedCompany = await app.req("PATCH", `/api/jobs/${jobId}`, { body: { company: "New Acme" } });
  assert.equal(changedCompany.status, 200, changedCompany.text);
  const companyRun = await run();
  assert.equal(companyRun.status, 200, companyRun.text);
  assert.equal(companyRun.data.cached, undefined);
  assert.notEqual(companyRun.data.result.ai_cache_hash, postingRun.data.result.ai_cache_hash);
  assert.equal(companyRun.data.result.company, "New Acme");
  const callsAfterCompany = requests.length;
  const spendAfterCompany = await countSpend();
  const companyHit = await run();
  assert.equal(companyHit.status, 200, companyHit.text);
  assert.equal(companyHit.data.cached, true);
  assert.deepEqual(companyHit.data.result, companyRun.data.result);
  assert.equal(requests.length, callsAfterCompany);
  assert.equal(await countSpend(), spendAfterCompany);

  await app.db.execute({ sql: "INSERT INTO user_ai_providers (user_id, provider, api_key, model, is_active) VALUES (1, 'claude', 'sk-ant-test', 'claude-opus-5', 1)", args: [] });
  const modelRun = await run();
  assert.equal(modelRun.data.cached, undefined);
  assert.notEqual(modelRun.data.result.ai_cache_hash, companyRun.data.result.ai_cache_hash);
  assert.equal(requests.at(-1).model, "claude-opus-5");

  const legacy = { ...modelRun.data.result };
  delete legacy.ai_cache_hash;
  delete legacy.ai_model;
  await app.db.execute({ sql: "UPDATE jobs SET fitness_report = ? WHERE id = ?", args: [JSON.stringify(legacy), jobId] });
  const legacyRun = await run();
  assert.equal(legacyRun.status, 200, legacyRun.text);
  assert.equal(legacyRun.data.cached, undefined);
  assert.match(legacyRun.data.result.ai_cache_hash, /^[a-f0-9]{64}$/);
  assert.equal(requests.length, callsAfterFirst + 6);
});
