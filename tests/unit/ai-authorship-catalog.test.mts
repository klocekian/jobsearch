import assert from "node:assert/strict";
import { test } from "node:test";
import { detectAiAuthorship } from "@/lib/analysis/ai-detection";
import { AI_TELL_CATALOG } from "@/lib/writing/ai-tells";
import { authorshipSystemPrompt } from "@/lib/writing/ai-authorship";

test("AI assessment prompt names the catalog's readable tells for both documents", () => {
  for (const type of ["resume", "cover-letter"] as const) {
    const prompt = authorshipSystemPrompt(type);
    for (const entry of AI_TELL_CATALOG) {
      if (entry.matcher instanceof RegExp) {
        if (entry.promptExample) assert.ok(prompt.includes(entry.promptExample), entry.id);
      } else {
        for (const value of entry.matcher) assert.ok(prompt.includes(value), `${entry.id}: ${value}`);
      }
    }
    assert.ok(!prompt.includes("\\bnot just"), "regex syntax must stay out of the model prompt");
  }
});

test("existing resume signal weights stay stable on prose without new tells", () => {
  const cases: [string, number][] = [
    ["Built billing tools for Acme. Improved team handoffs and reduced rework.", 17],
    ["I leverage robust systems. I built the team and the release process.", 28],
    ["It is not just an update but a rewrite. We shipped it for customers.", 21],
    ["Coordinated logistics rather than working alone. Delivered updates instead of status memos.", 18],
  ];
  for (const [text, expected] of cases) assert.equal(detectAiAuthorship(text).confidence, expected, text);
});

test("new catalog tells contribute while one soft contrast does not alter a resume", () => {
  const base = "I built billing tools for Acme. The team shipped them on time.";
  const stock = detectAiAuthorship(`I spearheaded delivery. ${base}`);
  assert.ok(stock.patterns.some((pattern) => pattern.examples.includes("spearheaded")));
  const oneContrast = `We worked rather than waited. ${base}`;
  assert.equal(detectAiAuthorship(oneContrast).patterns.find((pattern) => pattern.label === "AI buzzwords & stock phrasing")?.signal, 0);
  assert.ok(detectAiAuthorship(oneContrast, "cover-letter").patterns.some((pattern) =>
    pattern.examples.includes("rather than")));
});
