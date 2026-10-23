import { it } from "node:test";
import assert from "node:assert/strict";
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
