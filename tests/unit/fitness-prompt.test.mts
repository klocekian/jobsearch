// The fit check's instructions are shared by everyone, so nothing about one
// candidate may creep back into them. How well they score is checked against a
// model by tests/fitness/calibrate.mts, which isn't part of this suite.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { FITNESS_SYSTEM_PROMPT } from "@/lib/fitness/prompt";

describe("fit check instructions", () => {
  it("say nothing about any one candidate", () => {
    const personal: [string, RegExp][] = [
      ["a gender", /\b(he|him|his|she|her|hers)\b/i],
      ["a fixed travel limit", /\d+\s*(%|percent)/i],
      ["a named industry ranking", /\b(SAP|BTP|HANA|renewable|higher-ed|public sector)\b/i],
      ["a home area", /\b(San Jose|San Francisco|SF|corridor)\b/],
      ["a fixed career", /entire record|senior IC is center/i],
    ];
    for (const [what, pattern] of personal) {
      assert.doesNotMatch(FITNESS_SYSTEM_PROMPT, pattern, `the instructions mention ${what}`);
    }
  });

  it("take limits from the candidate's documents", () => {
    assert.match(FITNESS_SYSTEM_PROMPT, /Never assume a limit or a preference\s+the documents do not state/);
  });
});
