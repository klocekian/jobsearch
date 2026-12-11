"use client";

import { useState } from "react";
import Link from "next/link";
import type { JobRow } from "@/lib/db/jobs";
import { EXIT_DEFINITIONS, PIPELINE_STATUSES, STATUS_DEFINITIONS, exitKind, STATUS_DOT_COLORS, STATUS_TEXT_COLORS, furthestStage, reachedStage, statusLabel } from "@/lib/status";
import { formatDate } from "@/lib/format";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Heading } from "@/components/ui/Heading";
import { Text } from "@/components/ui/Text";
import { Badge } from "@/components/ui/Badge";
import { HStack } from "@/components/ui/Stack";
import { Tooltip } from "@/components/ui/Tooltip";

// One dot per job, grouped by stage left to right along the pipeline. Above the
// line, the jobs still active at each stage. Below it, the jobs that ended after
// that stage (the last one they reached), one strip per way they ended.
const FATES = {
  here: { word: "active", color: "var(--color-text-strong)", text: "var(--color-text-primary)", hollow: false },
  rejected: { word: "rejected", color: STATUS_DOT_COLORS.rejected, text: STATUS_TEXT_COLORS.rejected, hollow: false },
  declined: { word: "declined", color: "light-dark(#7c8db5, #93a3c8)", text: "light-dark(#46557a, #b3c0e0)", hollow: false },
  withdrew: { word: "withdrew", color: "light-dark(#8f8f8f, #9a9a9a)", text: "var(--color-text-secondary)", hollow: false },
  lapsed: { word: "lapsed", color: "light-dark(#a8a8a8, #7a7a7a)", text: "var(--color-text-secondary)", hollow: true },
} as const;
type Fate = keyof typeof FATES;
const EXITS = ["rejected", "declined", "withdrew", "lapsed"] as const;
type Exit = (typeof EXITS)[number];

/** A selection: everyone who reached a stage, or one fate at or after a stage (all stages when `stage` is unset). */
type Selection = { row: "reached" | Fate; stage?: string };

// The 5 gates shown per job row in the selected-jobs list — a simplified
// view of the pipeline (skips "applying", stops at Onsite since Offer/
// Accepted are rare terminal-ish states better read from the status pill).
const GATES = ["saved", "applied", "interview", "interview2", "onsite"].map((key) => ({ key, label: statusLabel(key) }));

/** How many of the 5 GATES a job has reached, based on its furthest pipeline
 * stage — for terminal statuses (rejected/withdrawn/etc.), that's wherever
 * previous_status left off, matching the terminal-rows breakdown above. */
function gatesReached(job: JobRow): number {
  return GATES.filter((g) => reachedStage(job, g.key)).length;
}

function GateStepper({ job }: { job: JobRow }) {
  const reached = gatesReached(job);
  return (
    <HStack gap={0} className="items-center">
      {GATES.map((g, i) => (
        <HStack key={g.key} gap={0} className="items-center">
          <Tooltip content={g.label}>
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: i < reached ? STATUS_DOT_COLORS[g.key] : "var(--color-border-strong, #cbd5e1)" }}
            />
          </Tooltip>
          <Text
            type="supporting"
            className="mr-2 ml-1 whitespace-nowrap"
            style={{ color: i < reached ? STATUS_TEXT_COLORS[g.key] : "var(--color-text-secondary)" }}
          >
            {g.label}
          </Text>
          {i < GATES.length - 1 && (
            <span
              className="mr-2 h-px w-4 shrink-0"
              style={{ backgroundColor: i + 1 < reached ? STATUS_DOT_COLORS[g.key] : "var(--color-border, #e2e8f0)" }}
            />
          )}
        </HStack>
      ))}
    </HStack>
  );
}

/** How a fate's dot is painted: filled, or (for lapsed) an outline, so it reads apart in grayscale too. */
function dotStyle(fate: Fate): React.CSSProperties {
  const { color, hollow } = FATES[fate];
  return hollow ? { boxShadow: `inset 0 0 0 1.5px ${color}` } : { backgroundColor: color };
}

function Swatch({ fate }: { fate: Fate }) {
  return <span className="mr-1 inline-block h-2 w-2 rounded-full" style={dotStyle(fate)} />;
}

/**
 * A clickable count, e.g. "29 rejected", in its fate's color. Stacked puts the
 * word under the number; without `word` only the number shows, its color
 * carrying the meaning once the first count of that kind has said it.
 */
function FateCount({ n, word, color, selected, onClick, label, stacked }: { n: number; word?: string; color: string; selected: boolean; onClick: () => void; label: string; stacked?: boolean }) {
  if (n === 0) return null;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      aria-label={label}
      className={`whitespace-nowrap rounded px-1 text-[12px] tabular-nums transition ${selected ? "bg-[var(--color-background-inverted)] text-[var(--color-background-body)]" : "hover:bg-muted"}`}
      style={selected ? undefined : { color }}
    >
      {stacked
        ? <><span className="block font-semibold">{n}</span>{word && <span className="block text-[11px]">{word}</span>}</>
        : <><span className="font-semibold">{n}</span>{word && ` ${word}`}</>}
    </button>
  );
}

/** The share of all jobs that got to a stage, as a whole percentage. A few jobs out of many show as "<1%", not "0%". */
function shareOfJobs(n: number, total: number): string {
  if (!total || !n) return "0%";
  const pct = Math.round((n / total) * 100);
  return pct === 0 ? "<1%" : `${pct}%`;
}

/** Hover text for a withdrew or lapsed count: how many of each closing status, e.g. "2 Withdrawn, 1 Abandoned". */
function statusBreakdown(jobs: JobRow[]): string {
  const counts = new Map<string, number>();
  for (const j of jobs) counts.set(j.status, (counts.get(j.status) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).map(([status, n]) => `${n} ${statusLabel(status)}`).join(", ");
}

// Dots stack in rows of five, so they count like tally marks.
const PER_ROW = 5;

/** One job's dot, linking to the job. */
function JobDot({ job, fate }: { job: JobRow; fate: Fate }) {
  return (
    <Tooltip content={`${job.company || "—"} · ${job.title || "—"}`}>
      <Link href={`/jobs/${job.id}`} aria-label={`${job.company || "Untitled"}, ${statusLabel(job.status)}`} className="block h-[7px] w-[7px] shrink-0 rounded-full transition-transform hover:scale-150" style={dotStyle(fate)} />
    </Tooltip>
  );
}

const newestFirst = (jobs: JobRow[]) => [...jobs].sort((x, y) => y.created_at.localeCompare(x.created_at));

/** Active jobs above the line: a column of dots in rows of five, filled from the bottom. Past `max` it shows the newest and says how many more. */
function DotStack({ jobs, max }: { jobs: JobRow[]; max: number }) {
  const shown = newestFirst(jobs).slice(0, max);
  const rows: JobRow[][] = [];
  for (let i = 0; i < shown.length; i += PER_ROW) rows.push(shown.slice(i, i + PER_ROW));
  return (
    <div className="flex flex-col-reverse items-start gap-[2px]" style={{ width: PER_ROW * 9 - 2 }}>
      {rows.map((row, r) => (
        <div key={r} className="flex gap-[2px]">
          {row.map((job) => <JobDot key={job.id} job={job} fate="here" />)}
        </div>
      ))}
      {jobs.length > shown.length && <span className="mb-0.5 whitespace-nowrap text-[11px] tabular-nums text-secondary">+{jobs.length - shown.length} more</span>}
    </div>
  );
}

// Strips below the line wrap at ten dots a row, so a big count grows down, never sideways.
const STRIP_PER_ROW = 10;
const STRIP_MAX = STRIP_PER_ROW * 10;

/** Ended jobs below the line: the count, then the dots hanging under it in rows of ten. */
function ExitStrip({ fate, jobs, children }: { fate: Exit; jobs: JobRow[]; children: React.ReactNode }) {
  if (!jobs.length) return null;
  const shown = newestFirst(jobs).slice(0, STRIP_MAX);
  return (
    <div className="flex flex-col items-start gap-1">
      {children}
      <div className="flex flex-wrap gap-[2px] px-1" style={{ width: STRIP_PER_ROW * 9 - 2 + 8 }}>
        {shown.map((job) => <JobDot key={job.id} job={job} fate={fate} />)}
      </div>
      {jobs.length > shown.length && <span className="px-1 whitespace-nowrap text-[11px] tabular-nums text-secondary">+{jobs.length - shown.length} more</span>}
    </div>
  );
}

export function JobsFunnel({ jobs }: { jobs: JobRow[] }) {
  const [selected, setSelected] = useState<Selection | null>(null);

  const stages = PIPELINE_STATUSES.map((stage) => {
    const stopped = jobs.filter((j) => !PIPELINE_STATUSES.includes(j.status) && furthestStage(j) === stage);
    return {
      stage,
      label: statusLabel(stage),
      reached: jobs.filter((j) => reachedStage(j, stage)).length,
      here: jobs.filter((j) => j.status === stage),
      rejected: stopped.filter((j) => exitKind(j.status) === "rejected"),
      declined: stopped.filter((j) => exitKind(j.status) === "declined"),
      withdrew: stopped.filter((j) => exitKind(j.status) === "withdrew"),
      lapsed: stopped.filter((j) => exitKind(j.status) === "lapsed"),
    };
  });
  const FATE_KEYS = ["here", ...EXITS] as const;
  // Above the line only the first count spells out "active"; after that the color says it.
  const firstAt = Object.fromEntries(FATE_KEYS.map((f) => [f, stages.findIndex((s) => s[f].length > 0)])) as Record<Fate, number>;
  const wordAt = (fate: Fate, i: number) => (firstAt[fate] === i ? FATES[fate].word : undefined);
  const totals = Object.fromEntries(FATE_KEYS.map((f) => [f, stages.reduce((n, s) => n + s[f].length, 0)])) as Record<Fate, number>;

  // Selected jobs
  let selectedJobs: JobRow[] = [];
  let selectedLabel = "";
  if (selected) {
    const { row, stage } = selected;
    const i = stage ? PIPELINE_STATUSES.indexOf(stage) : -1;
    const s = stages[i];
    if (row === "reached" && stage) {
      selectedJobs = jobs.filter((j) => reachedStage(j, stage));
      selectedLabel = `${statusLabel(stage)} or further`;
    } else if (row === "here") {
      selectedJobs = s ? s.here : stages.flatMap((x) => x.here);
      selectedLabel = s ? `Active at ${s.label}` : "Active";
    } else {
      const fate = row as Exit;
      selectedJobs = s ? s[fate] : stages.flatMap((x) => x[fate]);
      const word = FATES[fate].word;
      selectedLabel = `${word.charAt(0).toUpperCase()}${word.slice(1)}${s ? ` after ${s.label}` : ""}`;
    }
  }

  const isSel = (row: Selection["row"], stage?: string) => selected?.row === row && selected?.stage === stage;
  const toggle = (row: Selection["row"], stage?: string) => setSelected(isSel(row, stage) ? null : { row, stage });
  // Saved can run to hundreds, so it's cut off at the height of the tallest
  // other column (at least 8 rows, at most 20) rather than dwarfing the rest.
  const tallest = Math.max(...stages.slice(1).map((s) => s.here.length));
  const savedMax = PER_ROW * Math.min(20, Math.max(8, Math.ceil(tallest / PER_ROW)));

  return (
    <div>
      <Card className="p-4 sm:p-5">
        <div className="mb-1 flex items-baseline justify-between">
          <Heading level={3}>Pipeline</Heading>
          <Text type="supporting" color="secondary">{jobs.length} jobs</Text>
        </div>
        <Text as="p" type="supporting" color="secondary" className="mb-1.5">
          Each dot is a job. Above the line are the jobs still active at each stage; below it are the jobs that ended after that stage, by how they ended.
        </Text>
        <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
          {FATE_KEYS.map((f) => (
            <Tooltip key={f} content={f === "here" ? null : EXIT_DEFINITIONS[f]}>
              <span className="inline-flex items-center">
                <Swatch fate={f} />
                <FateCount n={totals[f]} word={FATES[f].word} color={FATES[f].text} selected={isSel(f)} onClick={() => toggle(f)} label={`${totals[f]} ${FATES[f].word}`} />
              </span>
            </Tooltip>
          ))}
        </div>

        <div className="overflow-x-auto">
          <div className="grid min-w-[820px] items-end" style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(0, 1fr))`, columnGap: 12 }}>
            {/* Above the line: each stage's active jobs, labelled at the top */}
            {stages.map((s, i) => (
              <div key={s.stage} className="flex flex-col items-start gap-1 self-end">
                <FateCount stacked n={s.here.length} word={wordAt("here", i)} color={FATES.here.text} selected={isSel("here", s.stage)} onClick={() => toggle("here", s.stage)} label={`${s.here.length} active at ${s.label}`} />
                <DotStack jobs={s.here} max={i === 0 ? savedMax : PER_ROW * 20} />
              </div>
            ))}

            {/* One line under each stage, broken between stages */}
            {stages.map((s) => <div key={s.stage} className="mt-1.5 border-t border-[var(--color-border-strong)]" />)}

            {/* Under the line: the stage name, and the share of all jobs that got this far */}
            {stages.map((s, i) => (
              <div key={s.stage} className="-ml-1 flex flex-col items-start self-start pt-1.5 text-left">
                <Tooltip content={STATUS_DEFINITIONS[s.stage]}>
                  <button
                    type="button"
                    onClick={() => toggle("reached", s.stage)}
                    aria-pressed={isSel("reached", s.stage)}
                    className={`rounded px-1 leading-tight transition ${isSel("reached", s.stage) ? "bg-muted" : "hover:bg-muted"}`}
                  >
                    <Text type="supporting" weight="semibold" display="block" className="whitespace-nowrap">{s.label}</Text>
                  </button>
                </Tooltip>
                <Tooltip content={`${s.reached} of ${jobs.length} jobs got to ${s.label} or further.`}>
                  <span className="whitespace-nowrap px-1 text-[11px] tabular-nums text-secondary">{shareOfJobs(s.reached, jobs.length)}{i === 0 && " of jobs"}</span>
                </Tooltip>
              </div>
            ))}

            {/* Below the stage names: one band per way a job ended (rejected, declined,
                withdrew, lapsed), so each kind sits at the same height under every stage. A band's
                height is set by its biggest strip; bands with no jobs are left out.
                Every strip spells out its word, since two of the kinds share a grey. */}
            {EXITS.filter((f) => totals[f] > 0).map((f, band) =>
              stages.map((s) => (
                <div key={`${f}:${s.stage}`} className={`-ml-1 self-start ${band === 0 ? "pt-3" : "pt-2"}`}>
                  <ExitStrip fate={f} jobs={s[f]}>
                    <Tooltip content={f === "withdrew" || f === "lapsed" ? statusBreakdown(s[f]) : null}>
                      <span>
                        <FateCount n={s[f].length} word={FATES[f].word} color={FATES[f].text} selected={isSel(f, s.stage)} onClick={() => toggle(f, s.stage)} label={`${s[f].length} ${FATES[f].word} after ${s.label}`} />
                      </span>
                    </Tooltip>
                  </ExitStrip>
                </div>
              )),
            )}
          </div>
        </div>

        {/* Selected jobs list */}
        {selected && (
          <div className="mt-4 border-t border-border pt-4">
            <HStack gap={2} className="mb-3 items-center">
              <Text type="label" weight="semibold">{selectedLabel}</Text>
              <Badge label={selectedJobs.length} variant="neutral" />
              <Button label="Clear" variant="ghost" size="sm" onClick={() => setSelected(null)} />
            </HStack>
            {selectedJobs.length === 0 ? (
              <Text type="supporting">No jobs in this stage.</Text>
            ) : (
              <Card className="divide-y divide-border">
                {selectedJobs.map((j) => (
                  <Link key={j.id} href={`/jobs/${j.id}`} className="flex items-center justify-between gap-4 px-3 py-2 hover:bg-muted transition-colors">
                    <div className="min-w-0 flex-1 truncate">
                      <Text weight="semibold">{j.company || "—"}</Text>
                      <span className="mx-1.5 text-secondary">·</span>
                      <Text type="supporting">{j.title || "—"}</Text>
                    </div>
                    <div className="hidden shrink-0 lg:block">
                      <GateStepper job={j} />
                    </div>
                    <Text type="supporting" className="shrink-0">{formatDate(j.created_at)}</Text>
                  </Link>
                ))}
              </Card>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
