import assert from "node:assert/strict";
import { test } from "node:test";
import { AI_TELL_OPENERS, AI_TELL_WORDS } from "../../src/lib/writing/ai-tells";
import { countWords, lintProse, trimToWordBudget } from "../../src/lib/writing/lint-prose";

test("AI-style cover letter receives located and actionable hits", () => {
  const sample = "In today's fast-paced landscape, I am writing to express my interest. " +
    "I am confident that my proven track record delivers actionable insights—rather than vague promises. " +
    "Additionally, I am uniquely positioned to lead, build, and inspire. " +
    "Whether you're scaling a team or launching a product, why settle for less? " +
    "From planning to delivery, I am thrilled and genuinely eager to help.";
  const result = lintProse(sample, { strict: true });
  assert.ok(result.hits.length >= 12);
  assert.ok(result.wordCount > 40);
  assert.equal(result.sentenceCount, 5);
  for (const hit of result.hits) {
    assert.equal(sample.slice(hit.start, hit.end), hit.text);
    assert.ok(hit.reason && hit.hint);
  }
  for (const id of ["legacy-openers", "stock-claims", "prose-dash", "rather-than", "whether-or", "from-to-sweep", "rule-of-three", "rhetorical-question"]) {
    assert.ok(result.hits.some((hit) => hit.id === id), `${id} was not found`);
  }
});

test("plain, specific prose has no hits", () => {
  const sample = "I built a small scheduling tool for the library. Staff now spend less time entering shifts and can see open hours on one page. I would like to bring that experience to your team.";
  assert.deepEqual(lintProse(sample).hits, []);
});

test("original tell exports remain available and covered", () => {
  assert.equal(AI_TELL_WORDS.length, 18);
  assert.equal(AI_TELL_OPENERS.length, 5);
  assert.ok(lintProse("We delve into the work. At the intersection of art and code, we built a tool.").hits.some((hit) => hit.id === "legacy-openers"));
});

test("structures require repetition unless strict", () => {
  const once = "We used a local file instead of a network call.";
  const twice = `${once} They chose tests instead of a long meeting.`;
  assert.equal(lintProse(once).hits.length, 0);
  assert.equal(lintProse(once, { strict: true }).hits.filter((hit) => hit.id === "instead-of").length, 1);
  assert.equal(lintProse(twice).hits.filter((hit) => hit.id === "instead-of").length, 2);
});

test("strict mode covers the structural pattern family", () => {
  const cases = [
    ["rather-than", "We shipped a simple page rather than a large portal."],
    ["instead-of", "We used a local cache instead of another request."],
    ["not-just-but", "This is not just a report but a plan."],
    ["not-only-but-also", "It is not only fast but also clear."],
    ["more-than-just", "The result was more than just a dashboard."],
    ["its-not-its", "It's not a tool, it's a workflow."],
    ["isnt-about-its", "This isn't about speed, it's about accuracy."],
    ["from-to-sweep", "The work ran from design to delivery."],
    ["whether-or", "Whether you're new or experienced, the page is clear."],
    ["rule-of-three", "The plan needs clarity, speed, and ownership."],
    ["rhetorical-question", "Why would anyone wait for another meeting?"],
  ] as const;
  for (const [id, sample] of cases) {
    assert.ok(lintProse(sample, { strict: true }).hits.some((hit) => hit.id === id), `${id}: ${sample}`);
  }
});

test("dated and role header dashes are ignored while prose dashes are found", () => {
  const headers = "Director — Company\n2018 – 2023\nEngineer — Example Co 2019 – Present";
  assert.equal(lintProse(headers).hits.filter((hit) => hit.id === "prose-dash").length, 0);
  assert.equal(lintProse("The release was ready — the team shipped it.").hits.filter((hit) => hit.id === "prose-dash").length, 1);
});

test("extra banned phrases are literal, case-insensitive, and bounded", () => {
  const result = lintProse("We used Blue Lantern. The Blue Lanterns followed.", { extraBanned: ["blue lantern", ""] });
  assert.equal(result.hits.filter((hit) => hit.id === "extra-banned").length, 1);
  assert.equal(result.hits.find((hit) => hit.id === "extra-banned")?.text, "Blue Lantern");
  assert.equal(result.hits.find((hit) => hit.id === "extra-banned")?.severity, "hard");
});

test("tool lists and named flows are exempt from soft structural patterns", () => {
  const samples = [
    "We used NovaKit, BetaGrid, and Cloud3.",
    "The stack includes ZEN, QL, and NX.",
    "The versions are atlas.2, beacon.3, and comet.4.",
    "Records flowed from NovaKit to BetaGrid.",
    "The team moved data from atlas to Cloud3.",
  ];
  for (const sample of samples) {
    const hits = lintProse(sample, { strict: true }).hits;
    assert.equal(hits.filter((hit) => hit.id === "rule-of-three" || hit.id === "from-to-sweep").length, 0, sample);
  }
  assert.equal(lintProse("The plan needs clarity, speed, and ownership.", { strict: true })
    .hits.filter((hit) => hit.id === "rule-of-three").length, 1);
  assert.equal(lintProse("The work ran from design to delivery.", { strict: true })
    .hits.filter((hit) => hit.id === "from-to-sweep").length, 1);
});

test("severity counts separate hard tells from repeated or strict soft tells", () => {
  const sample = "We built a proven track record. The local view is deeply nested. " +
    "It is easier to audit deeply nested views. The plan needs clarity, speed, and ownership.";
  const defaultResult = lintProse(sample);
  assert.equal(defaultResult.hardCount, 1);
  assert.equal(defaultResult.softCount, 2);
  assert.equal(defaultResult.hits.filter((hit) => hit.id === "ambiguous-deeply").length, 2);
  const strictResult = lintProse(sample, { strict: true });
  assert.equal(strictResult.hardCount, 1);
  assert.equal(strictResult.softCount, 3);
  assert.equal(strictResult.hits.find((hit) => hit.id === "rule-of-three")?.severity, "soft");
  assert.equal(lintProse("The platform has a deeply nested view.").softCount, 0);
  assert.equal(lintProse("This is not just a chart but a plan.").hardCount, 1);
});

test("word-budget trimming keeps complete sentences", () => {
  const sample = "We built the tool. It saved two hours. Staff use it daily.";
  assert.equal(countWords(sample), 12);
  assert.equal(trimToWordBudget(sample, 4), "We built the tool.");
  assert.equal(trimToWordBudget(sample, 3), "");
  assert.equal(trimToWordBudget(sample, 8), "We built the tool. It saved two hours.");
  assert.equal(trimToWordBudget(sample, 12), sample);
  assert.equal(trimToWordBudget("", 0), "");
});
