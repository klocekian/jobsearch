import { z } from "zod";
import { streamText, type StreamTextOptions } from "@/lib/ai";
import { AI_TELL_CATALOG } from "./ai-tells";
import { CoverLetterLengthSchema, COVER_LETTER_BUDGETS, type CoverLetterLength } from "./cover-letter-length";
import { countWords, lintProse, type ProseHit } from "./lint-prose";
import { voiceGuidance, type VoiceProfile } from "./voice-profile";

export const CoverLetterInputSchema = z.object({
  resumeText: z.string().min(1).max(40_000),
  jobText: z.string().min(1).max(40_000),
  company: z.string().max(200).default(""),
  jobTitle: z.string().max(200).default(""),
  interests: z.string().max(4_000).default(""),
  context: z.string().max(40_000).default(""),
  length: CoverLetterLengthSchema.default("standard"),
  mode: z.enum(["full", "draft", "check"]).default("full"),
  currentText: z.string().max(40_000).optional(),
  tighten: z.boolean().optional(),
});
export type CoverLetterInput = z.infer<typeof CoverLetterInputSchema>;
export type CoverLetterModel = (options: StreamTextOptions) => Promise<string>;

const hardBans = AI_TELL_CATALOG.filter((entry) => entry.severity === "hard")
  .map((entry) => entry.kind === "structure" ? entry.promptExample : (entry.matcher as readonly string[]).join(", "))
  .join("; ");

export function coverLetterPrompt(input: CoverLetterInput, voice?: VoiceProfile): StreamTextOptions {
  const guidance = voiceGuidance(voice);
  const budget = COVER_LETTER_BUDGETS[input.length];
  const system = [
    "Write a cover letter for this specific job in the candidate's first-person voice.",
    "Ground every claim in the resume or supplied context materials. Never invent employers, titles, metrics, skills, achievements, or personal details. An achievement must appear in those materials.",
    `Use at most ${budget} words in exactly 3 short paragraphs. Output only the letter body, without addresses, date, markdown, salutation, or sign-off name.`,
    "Paragraph 1: open with the point and why this candidate fits THIS role, mapped to one or two stated requirements. No warm-up.",
    "Paragraph 2: give concrete evidence: one or two things the candidate actually built, fixed, or decided, with numbers or system names that appear in the resume.",
    "Paragraph 3: use one or two plain sentences about interest in the role or company, then one plain next-step sentence. If no interest note is supplied, infer only professional interest from the resume and posting overlap; invent no personal story.",
    "Use plain active first-person verbs. Prefer specifics over generalities. Mix long and short sentences; contractions are fine. No rhetorical questions or reflexive triads.",
    "Never use em or en dashes as prose punctuation. Use commas, periods, colons, or parentheses.",
    `Avoid these catalogued hard tells (literal words, phrases, and sentence frames): ${hardBans}.`,
    guidance.instructions ? `Candidate writing voice (style only; the grounding, word budget, and hard bans above take priority):\n${guidance.instructions}` : "",
  ].filter(Boolean).join("\n");
  const prompt = [
    `Target role: ${input.jobTitle || "(see posting)"}${input.company ? ` at ${input.company}` : ""}`,
    "=== JOB POSTING ===", input.jobText,
    "=== CANDIDATE RESUME ===", input.resumeText,
    input.context.trim() ? `=== CANDIDATE CONTEXT MATERIALS ===\n${input.context.trim()}` : "",
    input.interests.trim() ? `=== CANDIDATE INTEREST NOTE ===\n${input.interests.trim()}` : "",
    `Write the ${budget}-word maximum cover letter now.`,
  ].filter(Boolean).join("\n\n");
  return { system, prompt, maxTokens: budget * 5, strictMaxTokens: true };
}

export function needsRepair({ wordCount, budget, hardCount, softCount }: { wordCount: number; budget: number; hardCount: number; softCount: number }): boolean {
  return wordCount > budget || hardCount > 0 || softCount >= 3;
}

function endsWithSentence(text: string): boolean {
  return /[.!?]["'’”)]?$/.test(text.trim());
}

// Only discard complete middle paragraphs. The opening and final paragraph,
// including its next-step sentence, remain intact. If three paragraphs still
// exceed the budget, the caller shows the complete letter with a warning.
function fitWholeParagraphs(text: string, budget: number): string | null {
  const paragraphs = text.trim().split(/\n\s*\n/).filter(Boolean);
  while (paragraphs.length > 3 && countWords(paragraphs.join("\n\n")) > budget) {
    paragraphs.splice(paragraphs.length - 2, 1);
  }
  const result = paragraphs.join("\n\n");
  return countWords(result) <= budget ? result : null;
}

export interface CoverLetterResult {
  text: string;
  wordCount: number;
  budget: number;
  repaired: boolean;
  remainingHits: Pick<ProseHit, "id" | "text" | "hint">[];
  trimCouldNotFit: boolean;
}

export async function checkCoverLetter(text: string, length: CoverLetterLength, model: CoverLetterModel, tighten = false, grounding?: { resumeText: string; context: string; interests: string }, voice?: VoiceProfile): Promise<CoverLetterResult> {
  const guidance = voiceGuidance(voice);
  const budget = COVER_LETTER_BUDGETS[length];
  const first = lintProse(text, { strict: true, extraBanned: guidance.extraBanned });
  const repair = tighten || !endsWithSentence(text) || needsRepair({ wordCount: first.wordCount, budget, hardCount: first.hardCount, softCount: first.softCount });
  let finalText = text;
  if (repair) {
    const flagged = first.hits.map((hit) => `"${hit.text}" (${hit.hint})`).join("; ") || (endsWithSentence(text) ? "No tell spans; shorten the letter." : "The draft ends before a complete sentence; finish the closing paragraph.");
    finalText = await model({
      system: `Repair this cover letter. Return the full corrected letter body in exactly 3 short paragraphs and at most ${budget} words. Preserve facts and the candidate's meaning. Use only the resume, supplied context materials, and candidate interest note as evidence. The draft is not evidence; remove unsupported claims. Never invent facts. Use plain prose without em or en dashes.${guidance.instructions ? ` Follow this candidate writing voice where it is consistent with these rules: ${guidance.instructions}` : ""}`,
      prompt: `${grounding ? `=== CANDIDATE RESUME ===\n${grounding.resumeText}\n\n=== CANDIDATE CONTEXT MATERIALS ===\n${grounding.context}\n\n=== CANDIDATE INTEREST NOTE ===\n${grounding.interests}\n\n` : ""}Flagged spans and hints: ${flagged}\n\nOriginal draft:\n${text}\n\nReturn the full corrected letter, at most ${budget} words.`,
      maxTokens: budget * 5,
      strictMaxTokens: true,
    });
  }
  if (!endsWithSentence(finalText)) throw new Error("The cover letter ended before a complete sentence after one repair. Please generate it again.");
  let trimCouldNotFit = false;
  if (countWords(finalText) > budget) {
    const trimmed = fitWholeParagraphs(finalText, budget);
    if (trimmed) finalText = trimmed;
    else trimCouldNotFit = true;
  }
  const remaining = lintProse(finalText, { strict: true, extraBanned: guidance.extraBanned });
  return {
    text: finalText,
    wordCount: remaining.wordCount,
    budget,
    repaired: repair,
    remainingHits: [...remaining.hits].sort((a, b) => (a.severity === b.severity ? a.start - b.start : a.severity === "hard" ? -1 : 1))
      .map(({ id, text, hint }) => ({ id, text, hint })),
    trimCouldNotFit,
  };
}

export async function aiCoverLetterModel(userId: number, options: StreamTextOptions): Promise<string> {
  const { stream } = await streamText(userId, { callLabel: "cover_letter", ...options });
  return new Response(stream).text();
}

// The UI uses separate draft and check requests to show progress at the real phase boundary.
// Full mode keeps the route backward compatible for callers expecting one request.
export async function generateCoverLetter(input: CoverLetterInput, model: CoverLetterModel, voice?: VoiceProfile): Promise<CoverLetterResult> {
  const draft = await model(coverLetterPrompt(input, voice));
  return checkCoverLetter(draft, input.length, model, false, input, voice);
}
