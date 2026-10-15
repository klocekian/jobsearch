import { z } from "zod";

export const CoverLetterLengthSchema = z.enum(["short", "standard", "detailed"]);
export type CoverLetterLength = z.infer<typeof CoverLetterLengthSchema>;
export const COVER_LETTER_BUDGETS: Record<CoverLetterLength, number> = { short: 150, standard: 200, detailed: 300 };
