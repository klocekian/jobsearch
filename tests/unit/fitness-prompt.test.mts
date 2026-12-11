import { it } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRequire } from "node:module";
import type { useFitness } from "@/components/job-workspace/useFitness";
import type { JobRow } from "@/lib/db/jobs";
import { FitnessResultSchema } from "@/lib/fitness/schema";
import {
  buildFitnessCachePrefix,
  buildFitnessPostingMessage,
  buildFitnessUserMessage,
} from "@/lib/fitness/prompt";

// The UI kit imports CSS modules, which Node can't load. Class names don't matter to these render checks.
createRequire(import.meta.url).extensions[".css"] = (module) => {
  module.exports = { __esModule: true, default: new Proxy({}, { get: (_, key) => String(key) }) };
};
const { FitnessReportView } = await import("@/components/FitnessReportView");
const { FitnessTab } = await import("@/components/job-workspace/FitnessTab");

it("keeps the profile prefix byte-identical across postings and places each posting last", () => {
  const profile = "Candidate record";
  const gaps = "Hard gaps";
  const prefixA = buildFitnessCachePrefix({ profile, gaps });
  const prefixB = buildFitnessCachePrefix({ profile, gaps });
  assert.equal(Buffer.compare(Buffer.from(prefixA), Buffer.from(prefixB)), 0);
  for (const posting of ["First role", "Second role"]) {
    const message = buildFitnessUserMessage({ profile, gaps, posting });
    assert.equal(message, prefixA + buildFitnessPostingMessage(posting));
    assert.ok(message.indexOf("<positive_profile>") < message.indexOf("<negative_profile>"));
    assert.ok(message.indexOf("</negative_profile>") < message.indexOf("<posting>"));
    assert.ok(message.indexOf(posting) > prefixA.length);
  }
});

it("shows the saved posting warning only when the AI result says it was truncated", () => {
  const result = FitnessResultSchema.parse({ score: 6 });
  const render = (report: typeof result & { posting_truncated?: true; posting_original_length?: number }) =>
    renderToStaticMarkup(createElement(FitnessReportView, { result: report }));
  assert.doesNotMatch(render(result), /Only part of this posting was analyzed/);
  const html = render({ ...result, posting_truncated: true, posting_original_length: 40_017 });
  assert.match(html, /Only part of this posting was analyzed/);
  assert.match(html, /40,017 characters/);
  assert.match(html, /first 40,000/);
});

it("shows the cached run time and Run again action only after a cache hit", () => {
  const runAt = "2026-10-23T12:00:00.000Z";
  const report = FitnessResultSchema.parse({ score: 6 });
  const job = { id: 12, posting_text: "Build systems." } as JobRow;
  const base = { saved: report, runAt, method: "AI · claude", running: false, runningAi: false, startedAt: 0, saving: false, error: null, needsAi: false, keyFailed: false, notesFlash: false,
    run: async () => {}, addToNotes: async () => {}, setError: () => {} };
  const render = (cachedRun: { jobId: number; runAt: string } | null) => renderToStaticMarkup(createElement(FitnessTab, {
    job, fitness: { ...base, cachedRun } as ReturnType<typeof useFitness>, withAi: true,
    onWithAiChange: () => {}, onEditProfile: () => {},
  }));
  assert.doesNotMatch(render(null), /Unchanged since/);
  const html = render({ jobId: 12, runAt });
  assert.match(html, /Unchanged since/);
  assert.match(html, /Run again/);
});
