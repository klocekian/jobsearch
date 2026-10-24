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
      id: "m", type: "message", role: "assistant", model: "claude-opus-5",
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
