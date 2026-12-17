import { sentences, wordCount } from "../analysis/text";
import { AI_TELL_CATALOG, type AiTell, type AiTellKind, type AiTellSeverity } from "./ai-tells";

export interface ProseHit {
  id: string;
  kind: AiTellKind;
  severity: AiTellSeverity;
  text: string;
  start: number;
  end: number;
  reason: string;
  hint: string;
}

export interface LintProseOptions {
  strict?: boolean;
  extraBanned?: string[];
}

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function matcherRegex(value: string): RegExp {
  const left = /^[A-Za-z0-9]/.test(value) ? "(?<![A-Za-z0-9])" : "";
  const right = /[A-Za-z0-9]$/.test(value) ? "(?![A-Za-z0-9])" : "";
  return new RegExp(`${left}${escapeRegex(value)}${right}`, "gi");
}

function headerDash(text: string, index: number): boolean {
  const lineStart = text.lastIndexOf("\n", index - 1) + 1;
  const lineEnd = text.indexOf("\n", index);
  const line = text.slice(lineStart, lineEnd < 0 ? undefined : lineEnd);
  const relative = index - lineStart;
  const dateRange = /\b(?:19|20)\d{2}\s*[–—]\s*(?:(?:19|20)\d{2}|present|current)\b/gi;
  if ([...line.matchAll(dateRange)].some((match) => relative >= match.index! && relative < match.index! + match[0].length)) return true;
  const withoutDates = line.replace(/\s+\b(?:19|20)\d{2}\s*[–—]\s*(?:(?:19|20)\d{2}|present|current)\b\s*$/i, "").trim();
  return /^[A-Z][A-Za-z /&,'-]{1,60}\s+[–—]\s+[A-Z][A-Za-z /&,'-]{1,60}$/.test(withoutDates);
}

function matches(text: string, entry: AiTell): ProseHit[] {
  const patterns = entry.matcher instanceof RegExp ? [entry.matcher] : entry.matcher.map(matcherRegex);
  const hits: ProseHit[] = [];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      if (entry.id === "prose-dash" && headerDash(text, match.index)) continue;
      if (entry.id === "from-to-sweep" && (/[A-Z]/.test(match[1][0]) || /[A-Z]/.test(match[2][0]))) continue;
      if (entry.id === "rule-of-three" && match.slice(1, 4).some((item) => /(?:^|\s)[A-Z]|\d|\./.test(item))) continue;
      hits.push({
        id: entry.id,
        kind: entry.kind,
        severity: entry.severity,
        text: match[0],
        start: match.index,
        end: match.index + match[0].length,
        reason: entry.reason,
        hint: entry.hint,
      });
    }
  }
  return hits;
}

/** Count words using the shared analysis tokenizer. */
export function countWords(text: string): number {
  return wordCount(text);
}

/** Keep the longest complete-sentence prefix within the budget; callers must handle an empty result when no sentence fits. */
export function trimToWordBudget(text: string, maxWords: number): string {
  if (countWords(text) <= maxWords) return text;
  if (maxWords <= 0) return "";
  let end = 0;
  for (const match of text.matchAll(/[.!?](?=\s|$)/g)) {
    const candidateEnd = match.index + 1;
    if (countWords(text.slice(0, candidateEnd)) <= maxWords) end = candidateEnd;
    else break;
  }
  return text.slice(0, end);
}

/** Return exact spans so a caller can quote and repair only the flagged prose. */
export function lintProse(text: string, opts: LintProseOptions = {}) {
  const extra: AiTell[] = [...new Set((opts.extraBanned ?? []).map((item) => item.trim()).filter(Boolean))]
    .map((item) => ({
      id: "extra-banned",
      kind: "phrase",
      severity: "hard",
      matcher: [item],
      reason: "This wording is on the user's never-list.",
      hint: "Use the user's preferred wording or state the point directly.",
    }));
  const hits = [...AI_TELL_CATALOG, ...extra].flatMap((entry) => {
    const found = matches(text, entry);
    return entry.severity === "soft" && !opts.strict && found.length < 2 ? [] : found;
  }).sort((a, b) => a.start - b.start || b.end - a.end);
  return {
    hits,
    hardCount: hits.filter((hit) => hit.severity === "hard").length,
    softCount: hits.filter((hit) => hit.severity === "soft").length,
    wordCount: countWords(text),
    sentenceCount: sentences(text).length,
  };
}
