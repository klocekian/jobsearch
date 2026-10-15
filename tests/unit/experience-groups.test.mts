import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseResume } from "@/lib/resume/parse";
import { resumeToText } from "@/lib/resume/serialize";
import { resumeToMarkdown } from "@/lib/resume/markdown";
import { normalizeParsedResume } from "@/lib/resume/parse-with-ai";
import { isResumeData } from "@/lib/storage";
import { getAtsPreview } from "@/lib/resume/ats-preview";

const source = [
  "Ada Lovelace",
  "ada@example.com · (415) 555-0100",
  "EXPERIENCE",
  "Solution Architect, ACME CORP June 2023 – June 2026",
  "• Owned architecture and delivery for platform systems.",
  "ENTERPRISE INTEGRATION & PLATFORM DELIVERY",
  "• Built a construction data integration platform.",
  "• Engineered the shared library layer.",
  "AI Delivery and Governance",
  "• Built a custom MCP server.",
  "SKILLS",
  "TypeScript, systems design",
].join("\n");

const expectedGroups = [
  { label: "ENTERPRISE INTEGRATION & PLATFORM DELIVERY", bullets: ["Built a construction data integration platform.", "Engineered the shared library layer."] },
  { label: "AI Delivery and Governance", bullets: ["Built a custom MCP server."] },
];

describe("experience group headings", () => {
  it("keeps ungrouped bullets and recognizes uppercase and title-case sub-headings", () => {
    const entry = parseResume(source).experience[0];
    assert.equal(entry.role, "Solution Architect");
    assert.equal(entry.company, "ACME CORP");
    assert.deepEqual(entry.bullets, ["Owned architecture and delivery for platform systems."]);
    assert.deepEqual(entry.groups, expectedGroups);
  });

  it("keeps ambiguous lines as bullets", () => {
    const text = [
      "EXPERIENCE",
      "Architect, ACME CORP June 2023 – June 2026",
      "• ENTERPRISE INTEGRATION & PLATFORM DELIVERY",
      "ACME CORP",
      "Built a shared library layer",
      "• API",
    ].join("\n");
    const entry = parseResume(text).experience[0];
    assert.equal(entry.groups, undefined);
    assert.deepEqual(entry.bullets, [
      "ENTERPRISE INTEGRATION & PLATFORM DELIVERY", "ACME CORP", "Built a shared library layer", "API",
    ]);
  });

  it("round-trips structured text and Markdown without changing old plain output", () => {
    const parsed = parseResume(source);
    assert.deepEqual(parseResume(resumeToText(parsed)).experience[0].groups, expectedGroups);
    assert.deepEqual(parseResume(resumeToMarkdown(parsed)).experience[0].groups, expectedGroups);
    assert.match(resumeToMarkdown(parsed), /### ENTERPRISE INTEGRATION & PLATFORM DELIVERY\n- Built/);

    const old = { ...parsed, experience: [{ role: "Engineer", company: "ACME", dates: "2020 – 2024", bullets: ["Built tools."] }] };
    assert.match(resumeToText(old), /EXPERIENCE\nEngineer, ACME 2020 – 2024\nBuilt tools\.\n/);
    assert.doesNotMatch(resumeToText(old), /### /);
    assert.equal(Object.hasOwn(old.experience[0], "groups"), false);
  });

  it("normalizes AI groups and falls back when they are missing or invalid", () => {
    const fallback = parseResume(source);
    const ai = { ...fallback, github: "", substack: "" };
    assert.deepEqual(normalizeParsedResume(ai, source).experience[0].groups, expectedGroups);
    const duplicated = { ...ai, experience: [{ ...ai.experience[0], bullets: [...ai.experience[0].bullets, expectedGroups[0].label] }] };
    assert.deepEqual(normalizeParsedResume(duplicated, source).experience[0].bullets, ai.experience[0].bullets);
    assert.deepEqual(normalizeParsedResume({ ...ai, experience: [{ ...ai.experience[0], groups: undefined }] }, source).experience[0].groups, expectedGroups);
    assert.deepEqual(normalizeParsedResume({ ...ai, experience: [{ ...ai.experience[0], groups: "bad" }] }, source).experience[0].groups, expectedGroups);
    const legacy = { ...ai, experience: [{ role: "Engineer", company: "ACME", dates: "2020", bullets: ["Built tools."] }] };
    assert.equal(isResumeData(legacy), true);
    assert.equal(isResumeData({ ...ai, experience: [{ ...ai.experience[0], groups: "bad" }] }), false);
  });

  it("shows group labels as headings in the ATS field model while keeping dated roles", () => {
    const preview = getAtsPreview(source);
    assert.equal(preview.roles[0].dates, "June 2023 – June 2026");
    assert.deepEqual(preview.roles[0].groups, expectedGroups);
    assert.deepEqual(preview.issues, []);
  });
});

for (const template of ["classic", "lucid"] as const) {
  it(`renders group headings without bullet glyphs in ${template} PDF`, async () => {
    const { buildResumeDoc } = await import("@/lib/pdf/resume");
    const { extractPdfTextFromBuffer } = await import("@/lib/pdf");
    const { checkParseFidelity } = await import("@/lib/analysis/parse-fidelity");
    const doc = await buildResumeDoc(parseResume(source), { template });
    const { rawText } = await extractPdfTextFromBuffer(doc.output("arraybuffer"));
    const lines = rawText.split("\n").map((line) => line.trim()).filter(Boolean);
    for (const group of expectedGroups) {
      assert.ok(lines.some((line) => line === group.label), `${template}: ${rawText}`);
      assert.ok(!lines.some((line) => line.includes(`• ${group.label}`)), `${template}: ${rawText}`);
      for (const bullet of group.bullets) {
        assert.ok(lines.some((line) => line.startsWith("•") && line.includes(bullet)), `${template}: ${rawText}`);
      }
    }
    if (template === "lucid") {
      assert.deepEqual(checkParseFidelity(rawText).filter((item) => item.status !== "pass"), []);
    }
  });
}
