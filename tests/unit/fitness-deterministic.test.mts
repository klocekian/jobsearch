// The rule-based fitness check (no AI): requirement extraction and gap matching.
// Regression cover for a 2/10 "do not pursue" on a job with a 93% resume match, where
// filler words in the gaps document ("the", "for", "and") marked every requirement a gap
// and page headings were scored as requirements.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { evaluateFitnessDeterministic } from "@/lib/fitness/deterministic";

const POSTING = `Staff Product Designer

What you'll do
- Lead design for analytics workflows used by product and marketing teams
- Translate business requirements into clear interaction models

What You'll Bring
- 8+ years designing B2B SaaS workflow tools with complex data
- Shipped AI or agentic features: chat, generative output, trust patterns
- Ability to reason about the data model under an interface
- Partner with engineering to set the quality bar for AI output
- Shipped persistent memory and personalization across user sessions

Nice to have
- Experience designing inline charts and dashboards

Why you should join Contentsquare
- Remote-friendly team with flexible hours across Europe and the US
- Generous learning budget for every employee`;

const PROFILE = `Staff product designer, 14 years in B2B SaaS.
Shipped AI agent features at HubSpot: agent trust and permissions layer, priced simulations, chat.
ASAPP Chat SDK and generative output review states.
Designed workflow tools over complex data for marketing and product teams; reasoned about the data model under each interface.
Partnered with engineering on the quality bar for AI output: evaluators and simulations.
Led design for analytics and interaction models; translated business needs into designs.
Designed charts and dashboards for agent performance.`;

// A realistic gaps document: full sentences, so full of the words that used to match everything.
const GAPS = `# Gaps
I have not shipped persistent memory or personalization for the product, only designs for it.
My analytics work is adjacent to the data, from the dashboards through the design system, not an analytics product.
For the roles that ask for management, I have mentored but not managed a team of designers.`;

const run = (posting = POSTING, gaps = GAPS) =>
  evaluateFitnessDeterministic({ company: "Contentsquare", title: "Staff Product Designer", posting, profile: PROFILE, gaps });

const verdictOf = (result: ReturnType<typeof run>, start: string) =>
  result.stated_minimums.find((m) => m.verbatim.startsWith(start))?.verdict;

describe("rule-based fitness check", () => {
  it("doesn't treat filler words shared with the gaps document as gaps", () => {
    const result = run();
    for (const m of result.stated_minimums) {
      assert.doesNotMatch(m.note, /\b(the|for|and|from|through)\b,|: (the|for|and|from)\b/i, m.note);
    }
    for (const g of result.gaps) {
      assert.doesNotMatch(g.framing, /depth in (the|for|and|from)\b/i, g.framing);
    }
    assert.equal(verdictOf(result, "Ability to reason about the data model"), "MEET");
    assert.equal(verdictOf(result, "Partner with engineering"), "MEET");
  });

  it("still catches a requirement that matches a line of the gaps document", () => {
    const result = run();
    assert.equal(verdictOf(result, "Shipped persistent memory"), "MISS");
    const gap = result.gaps.find((g) => g.gap.startsWith("Shipped persistent memory"));
    assert.ok(gap, "the memory requirement should be listed as a gap");
    assert.match(gap.framing, /persistent|memory|personalization/);
  });

  it("scores a well-covered posting as worth pursuing", () => {
    const result = run();
    assert.ok(result.score >= 7, `score ${result.score}`);
    assert.equal(result.verdict, "APPLY");
  });

  it("doesn't score section headings as requirements", () => {
    const result = run();
    const all = [...result.stated_minimums.map((m) => m.verbatim), ...result.preferred.map((p) => p.verbatim)];
    for (const heading of ["What you'll do", "What You'll Bring", "Nice to have", "Why you should join Contentsquare"]) {
      assert.ok(!all.includes(heading), `"${heading}" was scored as a requirement`);
    }
  });

  it("skips bullets under the company pitch", () => {
    const result = run();
    const all = [...result.stated_minimums.map((m) => m.verbatim), ...result.preferred.map((p) => p.verbatim)];
    assert.ok(!all.some((r) => r.startsWith("Remote-friendly team")), "pitch bullet scored as a requirement");
    assert.ok(!all.some((r) => r.startsWith("Generous learning budget")), "pitch bullet scored as a requirement");
  });

  it("keeps a bullet that mentions 'requirements' and files 'Nice to have' bullets as preferred", () => {
    const result = run();
    assert.ok(result.stated_minimums.some((m) => m.verbatim.startsWith("Translate business requirements")));
    assert.deepEqual(result.preferred.map((p) => p.verbatim), ["Experience designing inline charts and dashboards"]);
  });

  it("still triggers a hard stop named in the gaps document", () => {
    const posting = `${POSTING}\n\nRequirements\n- Active TS/SCI security clearance required`;
    const result = run(posting, `${GAPS}\nHard stop: no clearance, cannot obtain a TS/SCI security clearance.`);
    assert.equal(result.hard_stop.triggered, true);
    assert.equal(result.verdict, "DO_NOT_PURSUE");
  });
});
