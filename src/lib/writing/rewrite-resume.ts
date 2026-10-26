import { z } from "zod";
import { streamText, type StreamTextOptions } from "@/lib/ai";
import { AI_TELL_CATALOG } from "./ai-tells";
import { lintProse } from "./lint-prose";
import { voiceGuidance, type VoiceProfile } from "./voice-profile";

// Full-resume tailored rewrite, returned as PLAIN TEXT (not structured JSON) so
// the client can diff it against the original and re-parse it for PDF export.
// Grounded strictly in the resume + context materials; closes job keyword gaps
// only where real experience supports them; never fabricates.

export const RewriteInputSchema = z.object({
  resumeText: z.string().min(1).max(60_000),
  mode: z.enum(["full", "draft", "check"]).default("full"),
  currentText: z.string().max(60_000).optional(),
  jobText: z.string().min(1).max(40_000),
  company: z.string().max(200).default(""),
  jobTitle: z.string().max(200).default(""),
  context: z.string().max(40_000).default(""),
  missingSkills: z.array(z.string().max(80)).max(50).default([]),
  /** AI-authorship tells found by the detector, so the rewrite targets them. */
  aiTells: z
    .array(z.object({ label: z.string().max(120), examples: z.array(z.string().max(400)).max(6) }))
    .max(12)
    .default([]),
});

export type RewriteInput = z.infer<typeof RewriteInputSchema>;
export type ResumeRewriteModel = (options: StreamTextOptions) => Promise<string>;

const hardBans = AI_TELL_CATALOG.filter((entry) => entry.severity === "hard")
  .map((entry) => entry.kind === "structure" ? entry.promptExample : (entry.matcher as readonly string[]).join(", "))
  .join("; ");
const softFrames = AI_TELL_CATALOG.filter((entry) => entry.severity === "soft" && entry.promptExample)
  .map((entry) => entry.promptExample).join(", ");

const SYSTEM = [
  "You are an expert resume editor. Rewrite the candidate's resume so it is tailored to the target job, while keeping it truthful and in their voice.",
  "GROUNDING: Use only what the resume and the candidate's context materials support. Never invent employers, titles, dates, metrics, skills, or experience. If the candidate lacks something the job wants, leave it out — do not fabricate it.",
  "CLOSE KEYWORD GAPS where the experience genuinely supports it: when real work is described in different words than the posting, rewrite it to use the posting's terminology (e.g. 'guided product iteration' -> name the roadmap work if that's what it was). This is relabeling real work, not inventing it. Do not keyword-stuff and do not add a list of unsupported skills.",
  "PRESERVE STRUCTURE: keep the same overall structure and section order as the original (name/header, summary, experience with roles and bullets, education, skills). Keep section headings as plain words on their own line (e.g. 'SUMMARY', 'EXPERIENCE', 'EDUCATION', 'SKILLS'). Keep each role's company, title, dates, and any accomplishment group headings inside it. Keep group headings on their own unbulleted lines. Do not drop real experience.",
  "BE SURGICAL — this is critical. Make the MINIMUM changes needed. Reproduce the candidate's original wording verbatim wherever it already works, and only change a span of text when there is a concrete reason: to weave in a relevant keyword the experience genuinely supports, to sharpen a vague outcome, to fix a real weakness, or to remove an AI-writing tell (see below). Do NOT reword lines that are already fine, and do NOT restyle the whole resume.",
  "PRIORITY: when AI-authorship tells are listed below, you MUST rewrite each of those exact passages so the tell is gone, even if that means editing several lines — this is a targeted fix of flagged spans, not a free restyle. Keep every fact, number, name, and date intact.",
  "Preserve the candidate's exact wording, names, numbers, and dates unless a change is specifically justified by the rules above.",
  `WRITE LIKE A HUMAN — REMOVE AI TELLS. Avoid these catalogued hard tells: ${hardBans}.`,
  `Avoid repeated soft frames: ${softFrames}.`,
  "Keep dashes in role/date headers; avoid them as prose punctuation.",
  "- Vary sentence structure and write plainly, concretely, and specifically.",
  "OUTPUT: return ONLY the full rewritten resume as plain text. No preamble, no commentary, no markdown code fences, no explanations.",
].join("\n");

function buildPrompt({ company, jobTitle, jobText, resumeText, context, missingSkills, aiTells }: RewriteInput): string {
  const tellsBlock =
    aiTells.length > 0
      ? "=== AI-AUTHORSHIP TELLS DETECTED (rewrite each of these passages so the tell is gone, keeping all facts) ===\n" +
        aiTells
          .map((t) => `- ${t.label}${t.examples.length ? `: ${t.examples.map((e) => `"${e}"`).join("; ")}` : ""}`)
          .join("\n")
      : "(No AI-authorship tells were flagged; just avoid introducing any.)";
  return [
    `Target role: ${jobTitle || "(see posting)"}${company ? ` at ${company}` : ""}`,
    "",
    "=== JOB POSTING ===",
    jobText,
    "",
    "=== CANDIDATE RESUME (rewrite this) ===",
    resumeText,
    "",
    context.trim()
      ? `=== CANDIDATE CONTEXT MATERIALS (real, may surface relevant experience) ===\n${context.trim()}`
      : "(No additional context materials provided.)",
    "",
    missingSkills.length > 0
      ? `=== JOB KEYWORDS MISSING FROM THE RESUME ===\n${missingSkills.join(", ")}\nIncorporate each ONLY where real experience supports it; skip any that aren't genuinely supported.`
      : "(Identify keyword gaps from the posting yourself.)",
    "",
    tellsBlock,
    "",
    "Return the full rewritten resume as plain text now.",
  ].join("\n");
}

function protectedTokens(line: string): string[] {
  return [...line.matchAll(/\b\d[\d,.%/-]*\b|\b[A-Z][A-Za-z]+\b/g)]
    .filter((match) => match.index !== 0 || /\d|^[A-Z]{2,}$/.test(match[0]))
    .map((match) => match[0]).sort();
}

function safeRepair(draft: string, candidate: string, flaggedLines: Set<number>): boolean {
  const before = draft.split("\n");
  const after = candidate.split("\n");
  return before.length === after.length && before.every((line, index) =>
    flaggedLines.has(index)
      ? JSON.stringify(protectedTokens(line)) === JSON.stringify(protectedTokens(after[index]))
      : line === after[index]);
}

export function resumeRewritePrompt(input: RewriteInput, voice?: VoiceProfile): StreamTextOptions {
  const guidance = voiceGuidance(voice);
  return { system: guidance.instructions ? `${SYSTEM}\nCandidate writing voice (style only; grounding, structure, and catalog hard bans take priority):\n${guidance.instructions}` : SYSTEM, prompt: buildPrompt(input), maxTokens: 4096 };
}

export async function checkResumeRewrite(draft: string, input: RewriteInput, model: ResumeRewriteModel, voice?: VoiceProfile, onFallback?: () => void): Promise<string> {
  const guidance = voiceGuidance(voice);
  const check = lintProse(draft, { strict: true, extraBanned: guidance.extraBanned });
  if (check.hardCount === 0 && check.softCount < 3) return draft;

  const flaggedLines = new Set(check.hits.map((hit) => draft.slice(0, hit.start).split("\n").length - 1));
  const flagged = check.hits.map((hit) => `"${hit.text}" (${hit.hint})`).join("; ");
  const keepDraft = () => { onFallback?.(); return draft; };
  let reachedCap = false;
  let returned: string;
  try {
    returned = await model({
      system: `Repair only the flagged lines of this tailored resume. Return the full resume as plain text, with the same number of lines and every unflagged line byte-for-byte unchanged. Preserve all names, employers, titles, dates, numbers, metrics, skills, and other facts. Use the original resume and context as evidence; the draft is not evidence for new claims. Remove the flagged wording while keeping the meaning. No preamble or code fence.${guidance.instructions ? ` Follow this candidate writing voice where it is consistent with these rules: ${guidance.instructions}` : ""}`,
      prompt: [
        "=== ORIGINAL RESUME ===", input.resumeText,
        "=== CANDIDATE CONTEXT ===", input.context,
        "=== FLAGGED SPANS ===", flagged,
        "=== FLAGGED LINE NUMBERS (1-based) ===", [...flaggedLines].map((index) => index + 1).join(", "),
        "=== TAILORED DRAFT TO REPAIR ===", draft,
        "Return the complete repaired resume with the same line count.",
      ].join("\n"),
      maxTokens: Math.max(512, Math.ceil(draft.length / 4) * 2),
      strictMaxTokens: true,
      onMaxTokens: () => { reachedCap = true; },
    });
  } catch {
    return keepDraft();
  }
  if (reachedCap) return keepDraft();
  // A model may append a final newline; preserve the draft's exact ending.
  const candidate = returned.replace(/\n+$/, "") + (draft.match(/\n+$/)?.[0] ?? "");
  // Keep the original draft if the repair changes unflagged prose or factual anchors.
  if (!safeRepair(draft, candidate, flaggedLines)) return keepDraft();
  const after = lintProse(candidate, { strict: true, extraBanned: guidance.extraBanned });
  if (after.hardCount > check.hardCount || (after.hardCount === check.hardCount && after.softCount >= check.softCount)) return keepDraft();
  return candidate;
}

export async function generateResumeRewrite(input: RewriteInput, model: ResumeRewriteModel, voice?: VoiceProfile): Promise<string> {
  const draft = await model(resumeRewritePrompt(input, voice));
  return checkResumeRewrite(draft, input, model, voice);
}

export async function aiResumeRewriteModel(userId: number, options: StreamTextOptions): Promise<string> {
  const { stream } = await streamText(userId, { callLabel: "resume_rewrite", ...options });
  return new Response(stream).text();
}
