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
      content: [{ type: "text", text: JSON.stringify({ headline: "Application saved.", upcoming: [], latest: null, next_steps: ["Apply."] }) }],
      stop_reason: "end_turn", stop_sequence: null,
      usage: { input_tokens: 3, output_tokens: 9 },
    }));
  });
  await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
  const { port } = provider.address();
  app = await startApp({ env: { ANTHROPIC_API_KEY: "sk-ant-test", SERVER_AI_EMAILS: "a@test", ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}` } });
  await app.addUsers({ id: 1, email: "a@test" });
});

after(async () => {
  await app?.stop();
  await new Promise((resolve) => provider?.close(resolve));
});

it("activity summary names its usage and disables Claude thinking", async () => {
  const created = await app.req("POST", "/api/jobs", { body: { company: "Acme", title: "Engineer", notes: "Applied today." } });
  assert.equal(created.status, 201);
  const result = await app.req("POST", `/api/jobs/${created.data.job.id}/activity-summary`);
  assert.equal(result.status, 200, result.text);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].thinking, { type: "disabled" });
  assert.match(app.output(), /"event":"ai_usage","call":"activity_summary"/);
  assert.equal(JSON.parse(result.data.job.activity_summary).headline, "Application saved.");
});
