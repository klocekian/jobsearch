#!/usr/bin/env node
/**
 * Evaluate cover-letter word budgets and catalog hits on synthetic fixtures.
 * Usage: pnpm exec tsx --tsconfig tsconfig.json scripts/evaluate-cover-letters.ts --runs 20 [--user-id 1]
 * The optional user ID selects that account's configured provider; without it,
 * the script uses server AI credentials already present in the process environment.
 * This script never loads an .env file or stores generated letters.
 */

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { resolveAICredentials, streamText } from "@/lib/ai";
import { checkCoverLetter, coverLetterPrompt, type CoverLetterInput, type CoverLetterModel } from "@/lib/writing/cover-letter";
import { lintProse } from "@/lib/writing/lint-prose";

type Fixture = { id: string; input: CoverLetterInput };

export const FIXTURES: readonly Fixture[] = [
  {
    id: "ticket-dashboard",
    input: {
      resumeText: "Avery Example built a SQL ticket dashboard for a fictional support team. The dashboard showed open tickets by category and weekly closure counts.",
      jobText: "Fictional Labs seeks a support analyst to build SQL dashboards and explain ticket trends to support managers.",
      company: "Fictional Labs", jobTitle: "Support Analyst", interests: "I like making support work easier to measure.", context: "",
      length: "standard", mode: "full",
    },
  },
  {
    id: "library-catalog",
    input: {
      resumeText: "Morgan Sample cleaned a fictional library's catalog records and wrote a weekly report on missing book locations. They trained three volunteers on the lookup process.",
      jobText: "Imaginary Library needs a catalog coordinator to correct records, prepare reports, and teach volunteers the catalog workflow.",
      company: "Imaginary Library", jobTitle: "Catalog Coordinator", interests: "I enjoy clear records that help readers find books.", context: "",
      length: "standard", mode: "full",
    },
  },
  {
    id: "garden-scheduling",
    input: {
      resumeText: "Riley Placeholder scheduled 12 weekly volunteer shifts for a fictional community garden and tracked tool inventory in a spreadsheet.",
      jobText: "Example Garden seeks an operations assistant to schedule volunteer shifts and keep its tool inventory accurate.",
      company: "Example Garden", jobTitle: "Operations Assistant", interests: "I want to support practical community projects.", context: "",
      length: "standard", mode: "full",
    },
  },
  {
    id: "museum-access",
    input: {
      resumeText: "Jordan Fiction documented visitor questions at a fictional museum and revised exhibit directions after reviewing 80 feedback cards.",
      jobText: "Sample Museum needs a visitor services coordinator to review feedback and improve exhibit directions.",
      company: "Sample Museum", jobTitle: "Visitor Services Coordinator", interests: "I care about making exhibits easy to navigate.", context: "",
      length: "standard", mode: "full",
    },
  },
];

export interface EvaluationRow {
  run: number;
  fixture: string;
  budget: number;
  before: { words: number; hits: number };
  after: { words: number; hits: number };
  repaired: boolean;
  trimCouldNotFit: boolean;
}

export async function evaluateLetters(runs: number, model: CoverLetterModel, fixtures: readonly Fixture[] = FIXTURES): Promise<EvaluationRow[]> {
  if (!Number.isSafeInteger(runs) || runs < 1 || fixtures.length < 1) throw new Error("Runs and fixture count must be positive integers.");
  const rows: EvaluationRow[] = [];
  for (let i = 0; i < runs; i++) {
    const fixture = fixtures[i % fixtures.length];
    const draft = await model(coverLetterPrompt(fixture.input));
    const before = lintProse(draft, { strict: true });
    const result = await checkCoverLetter(draft, fixture.input.length, model, false, fixture.input);
    rows.push({
      run: i + 1,
      fixture: fixture.id,
      budget: result.budget,
      before: { words: before.wordCount, hits: before.hits.length },
      after: { words: result.wordCount, hits: result.remainingHits.length },
      repaired: result.repaired,
      trimCouldNotFit: result.trimCouldNotFit,
    });
  }
  return rows;
}

export function summarizeEvaluation(rows: readonly EvaluationRow[]) {
  if (!rows.length) throw new Error("Cannot summarize an empty evaluation.");
  const withinBudget = rows.filter((row) => row.after.words <= row.budget).length;
  const zeroHits = rows.filter((row) => row.after.hits === 0).length;
  return {
    runs: rows.length,
    withinBudget,
    budgetPercent: (100 * withinBudget) / rows.length,
    zeroHits,
    totalBeforeHits: rows.reduce((sum, row) => sum + row.before.hits, 0),
    totalAfterHits: rows.reduce((sum, row) => sum + row.after.hits, 0),
    passes: withinBudget / rows.length >= 0.95 && zeroHits === rows.length,
  };
}

export function formatEvaluationReport(rows: readonly EvaluationRow[]): string {
  const summary = summarizeEvaluation(rows);
  const lines = [
    "run fixture             words before/after budget hits before/after repaired trim failed",
    ...rows.map((row) => `${String(row.run).padStart(3)} ${row.fixture.padEnd(19)} ${String(row.before.words).padStart(4)}/${String(row.after.words).padEnd(5)} ${String(row.budget).padStart(6)} ${String(row.before.hits).padStart(3)}/${String(row.after.hits).padEnd(5)} ${row.repaired ? "yes" : "no "}      ${row.trimCouldNotFit ? "yes" : "no"}`),
    `Within budget: ${summary.withinBudget}/${summary.runs} (${summary.budgetPercent.toFixed(1)}%; target >=95%).`,
    `Catalog hits: ${summary.totalBeforeHits} before, ${summary.totalAfterHits} after; ${summary.zeroHits}/${summary.runs} letters have zero final hits (target ${summary.runs}/${summary.runs}).`,
    `Result: ${summary.passes ? "PASS" : "FAIL"}`,
  ];
  return lines.join("\n");
}

function positiveInteger(value: string | undefined, flag: string): number {
  const parsed = Number(value);
  if (!value || !Number.isSafeInteger(parsed) || parsed < 1) throw new Error(`${flag} requires a positive integer.`);
  return parsed;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length % 2 !== 0 || args.some((arg, index) => index % 2 === 0 && !["--runs", "--user-id"].includes(arg))) {
    throw new Error("Usage: evaluate-cover-letters.ts --runs N [--user-id ID]");
  }
  const option = (flag: string) => {
    const index = args.indexOf(flag);
    return index < 0 ? undefined : args[index + 1];
  };
  const runs = positiveInteger(option("--runs"), "--runs");
  const userId = option("--user-id") === undefined ? null : positiveInteger(option("--user-id"), "--user-id");
  const credentials = await resolveAICredentials(userId).catch((error: unknown) => {
    throw new Error(`No usable AI key for this evaluation: ${error instanceof Error ? error.message : String(error)}`);
  });
  console.log(`Evaluating ${runs} letters with ${credentials.provider}:${credentials.model}.`);
  const rows = await evaluateLetters(runs, async (options) => {
    const { stream } = await streamText(userId, options);
    return new Response(stream).text();
  });
  console.log(formatEvaluationReport(rows));
  if (!summarizeEvaluation(rows).passes) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
