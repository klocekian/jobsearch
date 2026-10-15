import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { pickAiDetection } from "@/hooks/useAiDetection";
import type { AiDetection } from "@/lib/analysis/types";

const quick: AiDetection = { band: "moderate", confidence: 50, patterns: [] };
const assessed: AiDetection = { band: "low", confidence: 20, patterns: [] };
const updated: AiDetection = { band: "high", confidence: 80, patterns: [] };
const base = { assessed: null, cached: null, previousAssessed: null, heuristic: quick, pending: false };

describe("AI detection source selection", () => {
  it("uses an unchanged cached assessment", () => {
    assert.deepEqual(pickAiDetection({ ...base, cached: assessed }), {
      status: "done", data: assessed, source: "assessed", pending: false,
    });
  });

  it("holds the previous assessment while edited text is being assessed", () => {
    assert.deepEqual(pickAiDetection({ ...base, previousAssessed: assessed, pending: true }), {
      status: "done", data: assessed, source: "assessed", pending: true,
    });
  });

  it("uses the new assessment when it arrives", () => {
    assert.deepEqual(pickAiDetection({ ...base, assessed: updated, previousAssessed: assessed, pending: true }), {
      status: "done", data: updated, source: "assessed", pending: false,
    });
  });

  it("uses the quick check after failure, without keeping the previous band", () => {
    assert.deepEqual(pickAiDetection({ ...base, previousAssessed: assessed }), {
      status: "done", data: quick, source: "quick", pending: false,
    });
  });

  it("marks the first quick check as pending", () => {
    assert.deepEqual(pickAiDetection({ ...base, pending: true }), {
      status: "done", data: quick, source: "quick", pending: true,
    });
  });
});
