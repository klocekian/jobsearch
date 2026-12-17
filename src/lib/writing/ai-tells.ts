/**
 * Vocabulary that reads as machine-written. One list so the detector flags
 * exactly what the rewrite and the cover letter are told to avoid. (The
 * offline heuristic reads the catalog while retaining its original phrase weights.)
 */
export const AI_TELL_WORDS = [
  "delve", "leverage", "seamless", "robust", "holistic", "tapestry", "testament",
  "underscore", "pivotal", "realm", "resonate", "myriad", "elevate", "unlock",
  "cutting-edge", "game-changing", "best-in-class", "synergy",
];

/** Stock openers that mark a passage as generated. */
export const AI_TELL_OPENERS = ["In today's...", "At the intersection of...", "ever-evolving", "fast-paced", "passionate about"];

/** The heuristic's original phrase signal, retained to keep existing scores stable. */
export const AI_DETECTOR_PHRASES = [
  "delve", "leverage", "leveraging", "tapestry", "testament to", "underscore",
  "pivotal", "realm", "resonate", "seamless", "seamlessly", "robust", "holistic",
  "myriad", "plethora", "elevate", "unlock", "navigate the landscape",
  "in today's", "ever-evolving", "ever-changing", "fast-paced", "cutting-edge",
  "game-changer", "game-changing", "best-in-class", "at the intersection of",
  "what excites me most", "i'm thrilled", "i'm excited to", "passionate about",
  "deeply committed", "wide range of", "meticulous", "meticulously",
] as const;

export type AiTellKind = "word" | "phrase" | "structure";
export type AiTellSeverity = "hard" | "soft";

export interface AiTell {
  id: string;
  kind: AiTellKind;
  severity: AiTellSeverity;
  matcher: readonly string[] | RegExp;
  reason: string;
  hint: string;
  promptExample?: string;
}

const word = (id: string, values: readonly string[], reason: string, hint: string, severity: AiTellSeverity = "hard"): AiTell => ({
  id, kind: "word", severity, matcher: values, reason, hint,
});
const phrase = (id: string, values: readonly string[], reason: string, hint: string): AiTell => ({
  id, kind: "phrase", severity: "hard", matcher: values, reason, hint,
});
const structure = (id: string, matcher: RegExp, reason: string, hint: string, opts: { severity?: AiTellSeverity; promptExample?: string } = {}): AiTell => ({
  id, kind: "structure", severity: opts.severity ?? "hard", matcher, reason, hint, promptExample: opts.promptExample,
});

/** Shared vocabulary for generation and deterministic prose checks. */
export const AI_TELL_CATALOG: readonly AiTell[] = [
  word("legacy-words", AI_TELL_WORDS, "Generic or inflated wording obscures the work.", "Name the action or result directly."),
  phrase("legacy-openers", AI_TELL_OPENERS.map((item) => item.replace(/\.\.\.$/, "")), "Stock openings make prose sound templated.", "Start with the specific point."),
  phrase("detector-stock-phrases", AI_DETECTOR_PHRASES.filter((value) =>
    !AI_TELL_WORDS.includes(value) && !AI_TELL_OPENERS.some((opener) => opener.replace(/\.\.\.$/, "").toLowerCase() === value)),
  "Stock wording can make a passage sound templated.", "Name the specific work or result."),
  word("hype-words", ["spearheaded", "passionate", "thrilled", "eager", "game-changer"], "Hype or filler adds little evidence.", "Use a concrete action and result."),
  ...["journey", "landscape", "ecosystem", "deeply", "truly", "genuinely"].map((value) =>
    word("ambiguous-" + value, [value], "This word may be filler when repeated.", "Check whether it adds a precise meaning.", "soft")),
  phrase("hype-phrases", ["excited to"], "Enthusiasm is stated instead of shown.", "Explain the relevant work or interest."),
  phrase("stock-claims", ["proven track record", "actionable insights", "data-driven", "I am confident that", "uniquely positioned", "well-positioned", "I believe I would be a great fit", "I am writing to express my interest", "would greatly appreciate the opportunity"], "This stock claim lacks a specific example.", "Replace it with evidence or a direct request."),
  phrase("sign-off-boilerplate", ["Thank you for your time and consideration", "I look forward to hearing from you"], "This closing is generic.", "Close with a short, specific next step."),
  phrase("transition-crutches", ["Additionally,", "Furthermore,", "Moreover,", "In conclusion,"], "A formulaic transition slows the point.", "Start with the next concrete fact."),
  structure("legacy-antithesis", /\bnot (?:about|merely|simply)\b[^.?!\n]{1,80}?\b(?:but|it'?s)\b/gi, "This contrast frame is a stock sentence shape.", "State the positive claim directly.", { promptExample: "not merely X, but Y" }),
  structure("rather-than", /\brather than\b/gi, "Repeated contrast creates a formulaic rhythm.", "State the action directly.", { severity: "soft", promptExample: "rather than" }),
  structure("instead-of", /\binstead of\b/gi, "Repeated contrast creates a formulaic rhythm.", "State the action directly.", { severity: "soft", promptExample: "instead of" }),
  structure("not-just-but", /\bnot just\b[^.!?\n]{1,80}?\bbut\b(?:\s+also\b)?/gi, "This antithesis is a stock sentence frame.", "State the positive claim directly.", { promptExample: "not just X, but Y" }),
  structure("not-only-but-also", /\bnot only\b[^.!?\n]{1,80}?\bbut(?:\s+also)?\b/gi, "This antithesis is a stock sentence frame.", "State the positive claim directly.", { promptExample: "not only X, but also Y" }),
  structure("more-than-just", /\bmore than just\b/gi, "This phrase inflates a simple claim.", "Name the actual scope.", { promptExample: "more than just X" }),
  structure("its-not-its", /\bit'?s not\b[^.!?\n]{1,80}?\bit'?s\b/gi, "This antithesis is a stock sentence frame.", "State the positive claim directly.", { promptExample: "it's not X, it's Y" }),
  structure("isnt-about-its", /\bisn'?t about\b[^.!?\n]{1,80}?\bit'?s about\b/gi, "This antithesis is a stock sentence frame.", "State what it concerns directly.", { promptExample: "isn't about X, it's about Y" }),
  structure("from-to-sweep", /\bfrom\s+([A-Za-z][\w'-]*(?:\s+[A-Za-z][\w'-]*){0,3})\s+to\s+([A-Za-z][\w'-]*(?:\s+[A-Za-z][\w'-]*){0,3})/gi, "A sweeping range can substitute for a concrete description.", "Name the specific stages or outcomes.", { severity: "soft", promptExample: "from X to Y" }),
  structure("whether-or", /\bwhether you(?:'re| are)\b[^.!?\n]{1,60}?\bor\b[^.!?\n]{1,60}/gi, "This audience-spanning frame is generic.", "Address the actual reader or situation.", { promptExample: "whether you're X or Y" }),
  structure("rule-of-three", /\b([A-Za-z][\w'-]*(?:\.[\w'-]+)*(?:[ \t]+[A-Za-z][\w'-]*(?:\.[\w'-]+)*){0,2}),[ \t]+([A-Za-z][\w'-]*(?:\.[\w'-]+)*(?:[ \t]+[A-Za-z][\w'-]*(?:\.[\w'-]+)*){0,2}),[ \t]+(?:and|or)[ \t]+([A-Za-z][\w'-]*(?:\.[\w'-]+)*(?:[ \t]+[A-Za-z][\w'-]*(?:\.[\w'-]+)*){0,2})\b/gi, "Repeated three-part lists can create artificial rhythm.", "Keep only the items that add information.", { severity: "soft", promptExample: "X, Y, and Z" }),
  structure("rhetorical-question", /[A-Z][^.!?\n]{15,}\?/g, "A rhetorical question delays the point.", "Make the point as a statement.", { severity: "soft", promptExample: "rhetorical questions" }),
  phrase("prose-dash", ["—", "–"], "A prose dash can create an affected pause.", "Use a comma, period, colon, or parentheses."),
];
