import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { AI_TELL_CATALOG } from "@/lib/writing/ai-tells";
import { checkResumeRewrite, generateResumeRewrite, type RewriteInput, type ResumeRewriteModel } from "@/lib/writing/rewrite-resume";

const input: RewriteInput = {
  mode: "full",
  resumeText: "Avery Lee\nEXPERIENCE\nEngineer, Northstar | 2019 – 2024\nBuilt a SQL dashboard for 24 teams.",
  jobText: "Build reporting tools with SQL.",
  company: "Fictional Labs",
  jobTitle: "Engineer",
  context: "",
  missingSkills: [],
  aiTells: [],
};
const clean = "Avery Lee\nEXPERIENCE\nEngineer, Northstar | 2019 – 2024\nBuilt a SQL dashboard for 24 teams.";
const flagged = clean.replace("Built a SQL", "Used leverage to build a SQL");
const repaired = clean.replace("Built a SQL", "Used a SQL");

describe("resume rewrite check and repair", () => {
  it("builds the first prompt from the catalog and leaves a clean draft unchanged", async () => {
    let calls = 0;
    const model: ResumeRewriteModel = async (options) => {
      calls++;
      for (const entry of AI_TELL_CATALOG.filter((item) => item.severity === "hard" && Array.isArray(item.matcher))) {
        for (const phrase of entry.matcher as readonly string[]) assert.ok(options.system?.includes(phrase), phrase);
      }
      assert.match(options.prompt, /CANDIDATE RESUME/);
      return clean;
    };
    assert.equal(await generateResumeRewrite(input, model), clean);
    assert.equal(calls, 1);
  });

  it("repairs a flagged span once while preserving the role, numbers, and unflagged lines", async () => {
    let calls = 0;
    const model: ResumeRewriteModel = async (options) => {
      calls++;
      if (calls === 2) {
        assert.match(options.prompt, /"leverage"/i);
        assert.match(options.prompt, /FLAGGED LINE NUMBERS \(1-based\) ===\n4/);
        assert.match(options.prompt, /ORIGINAL RESUME/);
      }
      return calls === 1 ? flagged : repaired;
    };
    assert.equal(await generateResumeRewrite(input, model), repaired);
    assert.equal(calls, 2);
  });

  it("bounds the repair to about twice the draft estimate and keeps the draft on a cap stop", async () => {
    const longDraft = `${flagged}\n${"Built SQL dashboards for teams. ".repeat(300)}`;
    let fallback = false;
    const result = await checkResumeRewrite(longDraft, input, async (options) => {
      assert.equal(options.strictMaxTokens, true);
      assert.equal(options.maxTokens, Math.ceil(longDraft.length / 4) * 2);
      assert.ok(options.maxTokens! < 16_000);
      options.onMaxTokens?.();
      return repaired;
    }, undefined, () => { fallback = true; });
    assert.equal(result, longDraft);
    assert.equal(fallback, true);
  });

  it("keeps the draft when the repair call fails", async () => {
    let fallback = false;
    const result = await checkResumeRewrite(flagged, input, async () => {
      throw new Error("provider unavailable");
    }, undefined, () => { fallback = true; });
    assert.equal(result, flagged);
    assert.equal(fallback, true);
  });

  it("rejects repairs that change unflagged text or a factual anchor", async () => {
    for (const unsafe of [
      repaired.replace("Northstar", "Otherco"),
      repaired.replace("24 teams", "42 teams"),
      repaired.replace("SQL", "Python"),
      repaired.replace("dashboard", "Northstar dashboard"),
    ]) {
      let calls = 0;
      const result = await generateResumeRewrite(input, async () => ++calls === 1 ? flagged : unsafe);
      assert.equal(result, flagged);
      assert.equal(calls, 2);
    }
  });

  it("preserves a number at the start of a flagged line", async () => {
    const draft = "24 teams leverage SQL reporting.";
    const unsafe = "42 teams use SQL reporting.";
    let calls = 0;
    assert.equal(await generateResumeRewrite(input, async () => ++calls === 1 ? draft : unsafe), draft);
    assert.equal(calls, 2);
  });

  it("ignores one soft contrast but repairs three flagged soft spans", async () => {
    const once = clean.replace("Built a SQL", "Built a SQL dashboard instead of a spreadsheet for 24 teams. Used a SQL");
    let calls = 0;
    assert.equal(await generateResumeRewrite(input, async () => { calls++; return once; }), once);
    assert.equal(calls, 1);
    const repeated = clean.replace("Built a SQL", "Built instead of bought. Tested instead of guessed. Shipped instead of waited. Built a SQL");
    await generateResumeRewrite(input, async () => { calls++; return repeated; });
    assert.equal(calls, 3);
  });
});
