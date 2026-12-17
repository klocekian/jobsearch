import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { checkCoverLetter, coverLetterPrompt, type CoverLetterInput } from "@/lib/writing/cover-letter";
import { checkResumeRewrite, resumeRewritePrompt, type RewriteInput } from "@/lib/writing/rewrite-resume";
import { decodeVoiceProfile, voiceGuidance, voiceNeverList } from "@/lib/writing/voice-profile";

const voice = { text: "Use short, direct sentences.\n## Never\n- sparkly widgets\n## Samples\n- A sample phrase can remain.", enabled: true };
const coverInput: CoverLetterInput = {
  resumeText: "Avery built a reporting dashboard with SQL.",
  jobText: "Build reporting dashboards.",
  company: "Fictional Labs",
  jobTitle: "Engineer",
  interests: "",
  context: "",
  length: "standard",
  mode: "check",
};
const rewriteInput: RewriteInput = {
  resumeText: "Avery Lee\nEXPERIENCE\nBuilt a reporting dashboard with SQL.",
  jobText: "Build reporting dashboards.",
  company: "Fictional Labs",
  jobTitle: "Engineer",
  context: "",
  missingSkills: [],
  aiTells: [],
  mode: "check",
};

describe("voice profile", () => {
  it("defaults off when absent, retains disabled text, and recognizes only explicit never-list bullets", () => {
    assert.deepEqual(decodeVoiceProfile(), { text: "", enabled: false, signOff: "" });
    assert.deepEqual(decodeVoiceProfile(JSON.stringify({ ...voice, enabled: false })), { ...voice, enabled: false, signOff: "" });
    assert.equal(decodeVoiceProfile(JSON.stringify({ ...voice, signOff: "Kind regards,\n\nAvery Lee" })).signOff, "Kind regards,\n\nAvery Lee");
    assert.deepEqual(voiceNeverList(voice.text), ["sparkly widgets"]);
    assert.deepEqual(voiceGuidance({ ...voice, enabled: false }), { instructions: "", extraBanned: [] });
  });

  it("adds style guidance to both writing prompts without changing their grounding or budgets", () => {
    const cover = coverLetterPrompt(coverInput, voice);
    assert.match(cover.system!, /Use short, direct sentences/);
    assert.match(cover.system!, /Ground every claim/);
    assert.match(cover.system!, /at most 200 words/);
    const resume = resumeRewritePrompt(rewriteInput, voice);
    assert.match(resume.system!, /Use short, direct sentences/);
    assert.match(resume.system!, /Never invent employers/);
    assert.doesNotMatch(coverLetterPrompt(coverInput, { ...voice, enabled: false }).system!, /sparkly widgets/);
    assert.doesNotMatch(resumeRewritePrompt(rewriteInput, { ...voice, enabled: false }).system!, /sparkly widgets/);
  });

  it("uses the personal never-list in both check and repair flows", async () => {
    let coverCalls = 0;
    const letter = "I built sparkly widgets with SQL.";
    const checked = await checkCoverLetter(letter, "standard", async (options) => {
      coverCalls++;
      assert.match(options.prompt, /sparkly widgets/);
      return "I built reporting tools with SQL.";
    }, false, coverInput, voice);
    assert.equal(coverCalls, 1);
    assert.equal(checked.repaired, true);
    assert.equal(checked.remainingHits.length, 0);
    assert.equal(await checkCoverLetter(letter, "standard", async () => { throw Error("unexpected repair"); }, false, coverInput, { ...voice, enabled: false }).then((result) => result.repaired), false);

    let resumeCalls = 0;
    const draft = "Avery Lee\nEXPERIENCE\nBuilt sparkly widgets with SQL.";
    const repaired = await checkResumeRewrite(draft, rewriteInput, async (options) => {
      resumeCalls++;
      assert.match(options.prompt, /sparkly widgets/);
      return "Avery Lee\nEXPERIENCE\nBuilt reporting tools with SQL.";
    }, voice);
    assert.equal(resumeCalls, 1);
    assert.match(repaired, /Built reporting tools/);
    assert.equal(await checkResumeRewrite(draft, rewriteInput, async () => { throw Error("unexpected repair"); }, { ...voice, enabled: false }), draft);
  });
});
