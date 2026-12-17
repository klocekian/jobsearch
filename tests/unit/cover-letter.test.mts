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
      assert.ok((options.maxTokens ?? 0) >= budget * 4);
      assert.equal(options.maxTokens, budget * 5);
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

  it("gives every repair length at least four tokens per budget word", async () => {
    for (const length of ["short", "standard", "detailed"] as const) {
      const budget = COVER_LETTER_BUDGETS[length];
      await checkCoverLetter("An unfinished closing", length, async (options) => {
        assert.ok((options.maxTokens ?? 0) >= budget * 4);
        assert.equal(options.maxTokens, budget * 5);
        assert.equal(options.strictMaxTokens, true);
        return sentence;
      });
    }
  });

  it("repairs only beyond the consumer thresholds", () => {
    const state = { wordCount: 200, budget: 200, hardCount: 0, softCount: 2 };
    assert.equal(needsRepair(state), false);
    assert.equal(needsRepair({ ...state, wordCount: 201 }), true);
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
        assert.ok((options.maxTokens ?? 0) >= COVER_LETTER_BUDGETS.standard * 4);
        assert.equal(options.maxTokens, COVER_LETTER_BUDGETS.standard * 5);
        assert.equal(options.strictMaxTokens, true);
      }
      return calls === 1 ? longLetter : sentence;
    };
    const result = await generateCoverLetter(input, model);
    assert.equal(result.text, sentence);
    assert.equal(result.repaired, true);
    assert.equal(calls, 2);
  });

  it("repairs a 201-word draft before it can lose its closing sentence", async () => {
    const draft = `${"word ".repeat(70).trim()}.\n\n${"word ".repeat(70).trim()}.\n\n${"word ".repeat(53).trim()}. I would welcome a conversation about the role.`;
    let calls = 0;
    const result = await checkCoverLetter(draft, "standard", async () => { calls++; return sentence; });
    assert.equal(calls, 1);
    assert.equal(result.text, sentence);
    assert.equal(result.repaired, true);
  });

  it("repairs a draft that stops mid-sentence once", async () => {
    let calls = 0;
    const result = await checkCoverLetter("I built the dashboard and can help your team", "standard", async () => { calls++; return sentence; });
    assert.equal(calls, 1);
    assert.equal(result.text, sentence);
    await assert.rejects(() => checkCoverLetter("I built the dashboard and can help", "standard", async () => "I built the dashboard and can"), /complete sentence/);
  });

  it("keeps the complete ending and reports a repaired three-paragraph letter that is still long", async () => {
    const long = `${"word ".repeat(70).trim()}.\n\n${"word ".repeat(70).trim()}.\n\n${"word ".repeat(70).trim()}. I welcome a conversation.`;
    const result = await checkCoverLetter("I can leverage SQL.", "standard", async () => long);
    assert.equal(result.text, long);
    assert.equal(result.trimCouldNotFit, true);
    assert.ok(result.wordCount > result.budget);
    assert.ok(result.text.endsWith("I welcome a conversation."));
  });

  it("removes only complete surplus paragraphs when that fits", async () => {
    const paragraph = `${"word ".repeat(65).trim()}.`;
    const long = [paragraph, paragraph, paragraph, "I welcome a conversation."].join("\n\n");
    const result = await checkCoverLetter("I can leverage SQL.", "short", async () => long);
    assert.equal(result.text, [paragraph, paragraph, "I welcome a conversation."].join("\n\n"));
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
