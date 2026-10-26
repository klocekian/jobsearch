import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { evaluateLetters, FIXTURES, formatEvaluationReport, summarizeEvaluation, type EvaluationRow } from "../../scripts/evaluate-cover-letters";
import type { CoverLetterModel } from "@/lib/writing/cover-letter";

const clean = "I built a SQL ticket dashboard for a fictional support team.\n\nIt showed open tickets by category and weekly closure counts.\n\nI would welcome a conversation about your support analyst role.";

describe("cover letter evaluation", () => {
  it("measures the original draft and checked text with the real linter", async () => {
    let calls = 0;
    const model: CoverLetterModel = async () => {
      calls++;
      return calls === 1 ? "I can leverage SQL for this role." : clean;
    };
    const [row] = await evaluateLetters(1, model);
    assert.equal(calls, 2);
    assert.equal(row.fixture, FIXTURES[0].id);
    assert.equal(row.before.words, 7);
    assert.equal(row.before.hits, 1);
    assert.equal(row.before.hard, 1);
    assert.equal(row.before.soft, 0);
    assert.equal(row.after.words, 31);
    assert.equal(row.after.hits, 0);
    assert.deepEqual(row.finalHits, []);
    assert.equal(row.repaired, true);
    assert.equal(row.budget, 200);
  });

  it("reports unresolved hits after the one repair pass", async () => {
    const [row] = await evaluateLetters(1, async () => "I can leverage SQL for this role.");
    assert.equal(row.before.hits, 1);
    assert.equal(row.after.hits, 1);
    assert.equal(row.after.hard, 1);
    assert.equal(row.after.soft, 0);
    assert.deepEqual(row.finalHits, [{ id: "legacy-words", text: "leverage", severity: "hard" }]);
    assert.match(formatEvaluationReport([row]), /final hard \[legacy-words\]: "leverage"/);
    assert.equal(summarizeEvaluation([row]).passes, false);
  });

  it("reports a remaining soft hit without failing the gate", async () => {
    let calls = 0;
    const [row] = await evaluateLetters(1, async () => {
      calls++;
      return "I reviewed ticket data instead of guessing. I shared a weekly report with the team.";
    });
    assert.equal(calls, 1);
    assert.equal(row.before.soft, 1);
    assert.equal(row.after.soft, 1);
    assert.equal(row.after.hard, 0);
    assert.deepEqual(row.finalHits, [{ id: "instead-of", text: "instead of", severity: "soft" }]);
    assert.equal(summarizeEvaluation([row]).passes, true);
    assert.match(formatEvaluationReport([row]), /final soft \[instead-of\]: "instead of"/);
    assert.match(formatEvaluationReport([row]), /0\/1 letters have zero final hits \(informational\)/);
  });

  it("aggregates the budget, hard-hit, and soft-hit gates", () => {
    const row = (run: number, words: number, hard: number, soft: number): EvaluationRow => ({
      run, fixture: "synthetic", budget: 200,
      before: { words: 230, hits: 3, hard: 1, soft: 2 },
      after: { words, hits: hard + soft, hard, soft },
      finalHits: [],
      repaired: true, trimCouldNotFit: words > 200,
    });
    const passing = Array.from({ length: 20 }, (_, i) => row(i + 1, i === 0 ? 201 : 190, 0, 1));
    const summary = summarizeEvaluation(passing);
    assert.equal(summary.budgetPercent, 95);
    assert.equal(summary.totalBeforeHardHits, 20);
    assert.equal(summary.totalBeforeSoftHits, 40);
    assert.equal(summary.totalAfterHardHits, 0);
    assert.equal(summary.totalAfterSoftHits, 20);
    assert.equal(summary.zeroHardHits, 20);
    assert.equal(summary.atMostTwoSoftHits, 20);
    assert.equal(summary.zeroHits, 0);
    assert.equal(summary.passes, true);
    assert.match(formatEvaluationReport(passing), /Within budget: 19\/20 \(95\.0%; target >=95%\)/);
    assert.match(formatEvaluationReport(passing), /Zero final hard hits: 20\/20 letters/);
    assert.match(formatEvaluationReport(passing), /At most 2 final soft hits: 20\/20 letters/);
    assert.match(formatEvaluationReport(passing), /Result: PASS/);
    assert.equal(summarizeEvaluation([...passing.slice(0, 19), row(20, 201, 0, 1)]).passes, false);
    assert.equal(summarizeEvaluation([...passing.slice(0, 19), row(20, 190, 1, 0)]).passes, false);
    assert.equal(summarizeEvaluation([...passing.slice(0, 19), row(20, 190, 0, 3)]).passes, false);
    assert.throws(() => summarizeEvaluation([]), /empty evaluation/);
  });
});
