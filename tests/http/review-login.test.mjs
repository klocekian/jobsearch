// The Chrome Web Store reviewer sign-in: off without a password, and opens
// only the shared review account with made-up Application Fields.

import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { startApp } from "../helpers/server.mjs";

const PASSWORD = "review-password-for-tests";
const form = (password) => ({
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({ password }),
  redirect: "manual",
});

describe("review sign-in off", () => {
  let app;
  before(async () => { app = await startApp(); });
  after(() => app?.stop());

  it("the page and route are not found", async () => {
    assert.equal((await fetch(`${app.base}/login/review`)).status, 404);
    assert.equal((await fetch(`${app.base}/api/auth/review-login`, form(PASSWORD))).status, 404);
  });
});

describe("review sign-in on", () => {
  let app;
  before(async () => {
    app = await startApp({
      env: {
        REVIEW_LOGIN_PASSWORD: PASSWORD,
        // A fake server key at a closed port: "unavailable" means the server key was tried.
        ANTHROPIC_API_KEY: "sk-ant-test-not-a-real-key",
        ANTHROPIC_BASE_URL: "http://127.0.0.1:9",
        SERVER_AI_EMAILS: "owner@test.com",
      },
    });
  });
  after(() => app?.stop());

  it("shows the form", async () => {
    assert.equal((await fetch(`${app.base}/login/review`)).status, 200);
  });

  it("a wrong password sets no session", async () => {
    const res = await fetch(`${app.base}/api/auth/review-login`, form("wrong"));
    assert.equal(res.status, 303);
    assert.match(res.headers.get("location"), /\/login\/review\?error=1$/);
    assert.equal(res.headers.get("set-cookie"), null);
  });

  it("the right password signs in to the review account with Application Fields", async () => {
    const res = await fetch(`${app.base}/api/auth/review-login`, form(PASSWORD));
    assert.equal(res.status, 303);
    assert.match(res.headers.get("location"), /\/jobs$/);
    const cookie = res.headers.get("set-cookie").split(";")[0];
    const fields = await fetch(`${app.base}/api/profile/autofill`, { headers: { Cookie: cookie } });
    assert.equal(fields.status, 200);
    const data = await fields.json();
    assert.equal(data.full_name, "Jordan Avery");
    const row = await app.db.execute("SELECT email FROM users WHERE email = 'reviewer@job.fieldlines.io'");
    assert.equal(row.rows.length, 1);

    // The review account may use the server's AI keys without being in SERVER_AI_EMAILS.
    const ai = await fetch(`${app.base}/api/cover-letter`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ resumeText: "r", jobText: "j" }),
    });
    assert.equal(ai.status, 503);
    assert.equal((await ai.json()).code, "unavailable");
  });
});
