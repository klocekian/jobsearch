import { z } from "zod";
import { generateStructured } from "@/lib/ai";
import { AI_TELL_CATALOG } from "./ai-tells";

// AI-authorship detection by the model itself — more reliable than surface
// heuristics. Returns a calibrated confidence plus the specific LLM stylistic
// tells found, each with verbatim evidence. The client falls back to the local
// heuristic (lib/analysis/ai-detection.ts) when this is unavailable.

const PatternSchema = z.object({
  label: z.string(),
  /** 0-100: how strongly this tell is present. */
  signal: z.number(),
  message: z.string(),
  /** Verbatim quotes from the assessed document that show the tell. */
  examples: z.array(z.string()),
});

const ResultSchema = z.object({
  /** 0-100 overall likelihood the text was written/heavily edited by an LLM. */
  confidence: z.number(),
  patterns: z.array(PatternSchema),
});

export function authorshipSystemPrompt(documentType: "resume" | "cover-letter" = "resume"): string {
  const examples = [...new Set(AI_TELL_CATALOG.flatMap((entry) => entry.matcher instanceof RegExp
    ? entry.promptExample ? [entry.promptExample] : []
    : entry.matcher))];
  const document = documentType === "resume" ? "resume" : "cover letter";
  return [
    `You are an expert at detecting AI-generated or AI-heavily-edited prose. Judge how much this ${document} reads as written by a large language model.`,
    "Use these shared tell-catalog examples as signals, not as a checklist of automatic guilt:",
    examples.map((example) => `- ${example}`).join("\n"),
    "Treat repeated soft patterns such as contrast phrases, sweeping ranges, triads and rhetorical questions as evidence only in context. One ordinary use is weak evidence.",
    ...(documentType === "resume" ? ["Dashes in dated resume headers such as 'Director — Company' or '2018 – 2023' are not prose tells."] : []),
    `A normal, well-written human ${document} is NOT AI. Do not treat round numbers, strong action verbs, quantified metrics, or parallel bullet structure as AI signals. Only flag actual stylistic evidence. If there is little evidence, return a low confidence and few or no patterns.`,
    `For each tell actually present, return one pattern: label, signal 0-100, one-sentence message, and up to five verbatim quotes from the ${document}. Never invent quotes.`,
    "Return an overall confidence 0-100 reflecting how AI-authored the writing reads.",
  ].join("\n");
}

export interface AuthorshipAssessment {
  confidence: number;
  band: "low" | "moderate" | "high";
  patterns: z.infer<typeof PatternSchema>[];
}

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

export async function assessAIAuthorship(userId: number, text: string, documentType: "resume" | "cover-letter" = "resume"): Promise<AuthorshipAssessment> {
  const { data } = await generateStructured(userId, {
    system: authorshipSystemPrompt(documentType),
    prompt: `=== ${documentType === "resume" ? "RESUME" : "COVER LETTER"} ===\n${text}\n\nAssess AI authorship now.`,
    schema: ResultSchema,
    schemaName: "AIDetectionResult",
    maxTokens: 4000,
    callLabel: "ai_authorship",
  });
  const confidence = clamp(data.confidence);
  return {
    confidence,
    band: confidence >= 66 ? "high" : confidence >= 33 ? "moderate" : "low",
    patterns: data.patterns.map((p) => ({ ...p, signal: clamp(p.signal), examples: p.examples.slice(0, 5) })),
  };
}
