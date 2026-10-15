import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { AI_TELL_CATALOG } from "@/lib/writing/ai-tells";
import { COVER_LETTER_BUDGETS } from "@/lib/writing/cover-letter-length";
import { checkCoverLetter, coverLetterPrompt, generateCoverLetter, needsRepair, type CoverLetterInput, type CoverLetterModel } from "@/lib/writing/cover-letter";

const input: CoverLetterInput = {
  resumeText: "Avery built Northstar's ticket dashboard with SQL.",
  jobText: "Build a ticket dashboard with SQL.",
  company: "Fictional Labs",
  jobTitle: "Analyst",
  interests: "",
  context: "",
  length: "standard",
  mode: "full",
};
const sentence = "I built a ticket dashboard with SQL for the support team.";
const longLetter = Array.from({ length: 22 }, () => sentence).join(" ");

describe("cover letter prompt", () => {
  it("uses exact budgets, three paragraphs, catalog hard bans, and a strict token cap", () => {
    for (const length of ["short", "standard", "detailed"] as const) {
      const options = coverLetterPrompt({ ...input, length });
      const budget = COVER_LETTER_BUDGETS[length];
      assert.match(options.system!, new RegExp(`at most ${budget} words in exactly 3 short paragraphs`));
      assert.equal(options.maxTokens, budget * 2);
      assert.equal(options.strictMaxTokens, true);
      assert.match(options.system!, /Never invent employers, titles, metrics, skills/);
    }
    const system = coverLetterPrompt(input).system!;
    for (const entry of AI_TELL_CATALOG.filter((item) => item.severity === "hard" && Array.isArray(item.matcher))) {
      for (const phrase of entry.matcher as readonly string[]) assert.ok(system.includes(phrase), phrase);
    }
    for (const entry of AI_TELL_CATALOG.filter((item) => item.severity === "hard" && item.kind === "structure")) {
      assert.ok(entry.promptExample, entry.id);
      assert.ok(system.includes(entry.promptExample), entry.id);
    }
    assert.doesNotMatch(system, /\\b|\\s|\(\?:/);
  });

  it("repairs only beyond the consumer thresholds", () => {
    const state = { wordCount: 220, budget: 200, hardCount: 0, softCount: 2 };
    assert.equal(needsRepair(state), false);
    assert.equal(needsRepair({ ...state, wordCount: 221 }), true);
    assert.equal(needsRepair({ ...state, hardCount: 1 }), true);
    assert.equal(needsRepair({ ...state, softCount: 3 }), true);
  });
});

describe("cover letter pipeline", () => {
  it("leaves a clean draft untouched after one model call", async () => {
    let calls = 0;
    const model: CoverLetterModel = async () => { calls++; return sentence; };
    const result = await generateCoverLetter(input, model);
    assert.equal(result.text, sentence);
    assert.equal(result.repaired, false);
    assert.equal(calls, 1);
  });

  it("repairs an over-budget draft once, quoting flagged spans and grounding", async () => {
    let calls = 0;
    const model: CoverLetterModel = async (options) => {
      calls++;
      if (calls === 2) {
        assert.match(options.prompt, /CANDIDATE RESUME/);
        assert.match(options.prompt, /at most 200 words/);
      }
      return calls === 1 ? longLetter : sentence;
    };
    const result = await generateCoverLetter(input, model);
    assert.equal(result.text, sentence);
    assert.equal(result.repaired, true);
    assert.equal(calls, 2);
  });

  it("trims a still-over draft at a sentence boundary", async () => {
    let calls = 0;
    const model: CoverLetterModel = async () => { calls++; return longLetter; };
    const result = await generateCoverLetter({ ...input, length: "short" }, model);
    assert.equal(calls, 2);
    assert.ok(result.wordCount <= 150);
    assert.ok(result.text.endsWith("."));
    assert.equal(result.trimCouldNotFit, false);
  });

  it("reports remaining hard hits without a second repair", async () => {
    let calls = 0;
    const model: CoverLetterModel = async () => { calls++; return "I can leverage SQL."; };
    const result = await checkCoverLetter("I can leverage SQL.", "standard", model);
    assert.equal(calls, 1);
    assert.equal(result.remainingHits[0].id, "legacy-words");
    assert.equal(result.remainingHits[0].text, "leverage");
  });

  it("keeps repaired text when no complete sentence fits", async () => {
    const giant = `${"word ".repeat(201).trim()}.`;
    const result = await checkCoverLetter("I can leverage SQL.", "short", async () => giant);
    assert.equal(result.text, giant);
    assert.equal(result.trimCouldNotFit, true);
    assert.ok(result.wordCount > result.budget);
  });

  it("tightens current edited text with one repair call", async () => {
    let calls = 0;
    const result = await checkCoverLetter("I built a ticket dashboard.", "short", async () => { calls++; return sentence; }, true);
    assert.equal(calls, 1);
    assert.equal(result.text, sentence);
  });
});
