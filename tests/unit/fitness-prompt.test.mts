import { it } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FitnessReportView } from "@/components/FitnessReportView";
import { FitnessResultSchema } from "@/lib/fitness/schema";
import {
  buildFitnessCachePrefix,
  buildFitnessPostingMessage,
  buildFitnessUserMessage,
} from "@/lib/fitness/prompt";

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
