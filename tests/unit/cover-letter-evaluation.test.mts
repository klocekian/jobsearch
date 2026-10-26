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
    assert.equal(row.after.words, 31);
    assert.equal(row.after.hits, 0);
    assert.equal(row.repaired, true);
    assert.equal(row.budget, 200);
  });

  it("reports unresolved hits after the one repair pass", async () => {
    const [row] = await evaluateLetters(1, async () => "I can leverage SQL for this role.");
    assert.equal(row.before.hits, 1);
    assert.equal(row.after.hits, 1);
    assert.equal(summarizeEvaluation([row]).passes, false);
  });

  it("aggregates the 95 percent boundary and zero-hit target", () => {
    const row = (run: number, words: number, hits: number): EvaluationRow => ({
      run, fixture: "synthetic", budget: 200,
      before: { words: 230, hits: 2 }, after: { words, hits },
      repaired: true, trimCouldNotFit: words > 200,
    });
    const passing = Array.from({ length: 20 }, (_, i) => row(i + 1, i === 0 ? 201 : 190, 0));
    const summary = summarizeEvaluation(passing);
    assert.equal(summary.budgetPercent, 95);
    assert.equal(summary.totalBeforeHits, 40);
    assert.equal(summary.totalAfterHits, 0);
    assert.equal(summary.passes, true);
    assert.match(formatEvaluationReport(passing), /Within budget: 19\/20 \(95\.0%; target >=95%\)/);
    assert.match(formatEvaluationReport(passing), /Result: PASS/);
    assert.equal(summarizeEvaluation([...passing.slice(0, 19), row(20, 201, 0)]).passes, false);
    assert.equal(summarizeEvaluation([...passing.slice(0, 19), row(20, 190, 1)]).passes, false);
    assert.throws(() => summarizeEvaluation([]), /empty evaluation/);
  });
});
