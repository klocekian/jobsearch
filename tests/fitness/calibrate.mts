// Run the calibration cases against a model and report which ones hold.
//
//   pnpm exec tsx --tsconfig tsconfig.json tests/fitness/calibrate.mts
//     --model sonnet     Claude model alias (default sonnet)
//     --runs 2           times to run each case (default 1; answers vary)
//     --only a,b         just these cases
//     --prompt file.ts   a module exporting other FITNESS_SYSTEM_PROMPT, to compare
//
// Uses the Claude Code command line and your own Claude plan, so it isn't part
// of `pnpm test` or CI. Exits 1 if any run fails.

import { execFile } from "node:child_process";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs, promisify } from "node:util";
import { z } from "zod";
import { FITNESS_SYSTEM_PROMPT, buildFitnessUserMessage } from "@/lib/fitness/prompt";
import { FitnessResultSchema, type FitnessResult } from "@/lib/fitness/schema";
import { CASES, type CalibrationCase } from "./cases.mjs";

const { values } = parseArgs({
  options: {
    model: { type: "string", default: "sonnet" },
    runs: { type: "string", default: "1" },
    only: { type: "string" },
    prompt: { type: "string" },
  },
});
const run = promisify(execFile);
const system: string = values.prompt
  ? (await import(pathToFileURL(path.resolve(values.prompt)).href)).FITNESS_SYSTEM_PROMPT
  : FITNESS_SYSTEM_PROMPT;
const jsonSchema = JSON.stringify(z.toJSONSchema(FitnessResultSchema, { target: "draft-7" }));
// An empty folder, so no project instructions reach the model.
const cwd = mkdtempSync(path.join(os.tmpdir(), "fitness-"));

async function score(c: CalibrationCase): Promise<FitnessResult> {
  const child = run("claude", [
    "-p", buildFitnessUserMessage(c),
    "--model", values.model!, "--system-prompt", system, "--json-schema", jsonSchema, "--output-format", "json",
    "--tools", "", "--setting-sources", "", "--strict-mcp-config", "--no-session-persistence",
  ], { cwd, maxBuffer: 20_000_000, timeout: 280_000 });
  child.child.stdin?.end();
  const out = JSON.parse((await child).stdout);
  if (!out.structured_output) throw new Error(String(out.result ?? "no structured output").slice(0, 200));
  return FitnessResultSchema.parse(out.structured_output);
}

const wanted = values.only?.split(",");
const queue = CASES.filter((c) => !wanted || wanted.includes(c.name)).flatMap((c) => Array.from({ length: Number(values.runs) }, () => c));
const lines: string[] = [];
let failed = 0;
await Promise.all(Array.from({ length: 5 }, async () => {
  for (let c = queue.shift(); c; c = queue.shift()) {
    let problems: string[];
    let summary = "";
    try {
      const r = await score(c);
      summary = `${r.verdict} ${r.score}${r.hard_stop.triggered ? " (hard stop)" : ""}`;
      problems = c.check(r);
    } catch (err) {
      problems = [err instanceof Error ? err.message.slice(0, 200) : String(err)];
    }
    if (problems.length) failed++;
    lines.push(`${problems.length ? "FAIL" : "pass"}  ${c.name.padEnd(22)} ${summary}${problems.length ? `  ${problems.join("; ")}` : ""}`);
  }
}));
console.log(lines.sort((a, b) => a.slice(6).localeCompare(b.slice(6))).join("\n"));
console.log(`\n${lines.length - failed} of ${lines.length} held (${values.model})`);
process.exit(failed ? 1 : 0);
