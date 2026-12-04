"use client";

import { useState } from "react";
import Link from "next/link";
import type { JobRow } from "@/lib/db/jobs";
import { PIPELINE_STATUSES, STATUS_DEFINITIONS, STATUS_DOT_COLORS, STATUS_TEXT_COLORS, furthestStage, reachedStage, statusLabel } from "@/lib/status";
import { formatDate } from "@/lib/format";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Heading } from "@/components/ui/Heading";
import { Text } from "@/components/ui/Text";
import { Badge } from "@/components/ui/Badge";
import { HStack } from "@/components/ui/Stack";
import { Tooltip } from "@/components/ui/Tooltip";

// One dot per job, laid out left to right along the pipeline. An active job
// sits in its stage's column; a job that ended sits in the gap after the last
// stage it reached, since whatever ended it kept it from the next one.
const FATES = {
  here: { word: "active", color: "var(--color-text-strong)", text: "var(--color-text-primary)" },
  rejected: { word: "rejected", color: STATUS_DOT_COLORS.rejected, text: STATUS_TEXT_COLORS.rejected },
  other: { word: "ended", color: "light-dark(#cfcfcf, #5c5c5c)", text: "var(--color-text-secondary)" },
} as const;
type Fate = keyof typeof FATES;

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

function Swatch({ color }: { color: string }) {
  return <span className="mr-1 inline-block h-2 w-2 rounded-full" style={{ backgroundColor: color }} />;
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

/** Hover text for an Ended count: how many of each closing status, e.g. "2 Withdrawn, 1 Posting closed". */
function endedBreakdown(jobs: JobRow[]): string {
  const counts = new Map<string, number>();
  for (const j of jobs) counts.set(j.status, (counts.get(j.status) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).map(([status, n]) => `${n} ${statusLabel(status)}`).join(", ");
}

/** One column of the chart above the line: its count labels, then its dots, sitting on the line. */
function StackColumn({ align = "center", children }: { align?: "start" | "center"; children: React.ReactNode }) {
  return (
    <div className={`flex flex-col gap-1 self-end ${align === "start" ? "items-start justify-self-start" : "items-center justify-self-center text-center"}`}>
      {children}
    </div>
  );
}

// Dots stack in rows of five, so they count like tally marks.
const PER_ROW = 5;

/** A column of job dots, filled from the bottom. Past `max` it shows the newest and says how many more. */
function DotStack({ groups, max }: { groups: { fate: Fate; jobs: JobRow[] }[]; max: number }) {
  const all = groups.flatMap((g) => [...g.jobs].sort((x, y) => y.created_at.localeCompare(x.created_at)).map((job) => ({ job, color: FATES[g.fate].color })));
  const shown = all.slice(0, max);
  const rows: (typeof shown)[] = [];
  for (let i = 0; i < shown.length; i += PER_ROW) rows.push(shown.slice(i, i + PER_ROW));
  return (
    <div className="flex flex-col-reverse items-start gap-[2px]" style={{ width: PER_ROW * 9 - 2 }}>
      {rows.map((row, r) => (
        <div key={r} className="flex gap-[2px]">
          {row.map(({ job, color }) => (
            <Tooltip key={job.id} content={`${job.company || "—"} · ${job.title || "—"}`}>
              <Link href={`/jobs/${job.id}`} aria-label={`${job.company || "Untitled"}, ${statusLabel(job.status)}`} className="block h-[7px] w-[7px] shrink-0 rounded-full transition-transform hover:scale-150" style={{ backgroundColor: color }} />
            </Tooltip>
          ))}
        </div>
      ))}
      {all.length > shown.length && <span className="mb-0.5 whitespace-nowrap text-[11px] tabular-nums text-secondary">+{all.length - shown.length} more</span>}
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
      rejected: stopped.filter((j) => j.status === "rejected"),
      other: stopped.filter((j) => j.status !== "rejected"),
    };
  });
  // Only the first stack of each kind spells out its word; after that the color says it.
  const firstStack = {
    here: stages.findIndex((s) => s.here.length > 0),
    rejected: stages.findIndex((s) => s.rejected.length > 0),
    other: stages.findIndex((s) => s.other.length > 0),
  };
  const wordAt = (fate: Fate, i: number) => (firstStack[fate] === i ? FATES[fate].word : undefined);
  const totals = { here: 0, rejected: 0, other: 0 };
  for (const s of stages) for (const f of ["here", "rejected", "other"] as const) totals[f] += s[f].length;

  // Selected jobs
  let selectedJobs: JobRow[] = [];
  let selectedLabel = "";
  if (selected) {
    const { row, stage } = selected;
    const i = stage ? PIPELINE_STATUSES.indexOf(stage) : -1;
    const next = PIPELINE_STATUSES[i + 1];
    const between = stage && next ? ` between ${statusLabel(stage)} and ${statusLabel(next)}` : stage ? ` after ${statusLabel(stage)}` : "";
    const s = stages[i];
    if (row === "reached" && stage) {
      selectedJobs = jobs.filter((j) => reachedStage(j, stage));
      selectedLabel = `${statusLabel(stage)} or further`;
    } else if (row === "here") {
      selectedJobs = s ? s.here : stages.flatMap((x) => x.here);
      selectedLabel = s ? `Active at ${s.label}` : "Active";
    } else {
      const fate = row as "rejected" | "other";
      selectedJobs = s ? s[fate] : stages.flatMap((x) => x[fate]);
      selectedLabel = `${fate === "rejected" ? "Rejected" : "Ended"}${between}`;
    }
  }

  const isSel = (row: Selection["row"], stage?: string) => selected?.row === row && selected?.stage === stage;
  const toggle = (row: Selection["row"], stage?: string) => setSelected(isSel(row, stage) ? null : { row, stage });
  // Saved can run to hundreds, so it's cut off at the height of the tallest
  // other column (at least 8 rows, at most 20) rather than dwarfing the rest.
  const tallest = Math.max(...stages.slice(1).map((s) => s.here.length), ...stages.map((s) => s.rejected.length + s.other.length));
  const savedMax = PER_ROW * Math.min(20, Math.max(8, Math.ceil(tallest / PER_ROW)));
  // Stage columns alternate with narrower gap columns; the last stage has no gap after it.
  const columns = stages.map((_, i) => (i < stages.length - 1 ? "minmax(0, 2fr) minmax(44px, 0.8fr)" : "minmax(0, 2fr)")).join(" ");

  return (
    <div>
      <Card className="p-4 sm:p-5">
        <div className="mb-1 flex items-baseline justify-between">
          <Heading level={3}>Pipeline</Heading>
          <Text type="supporting" color="secondary">{jobs.length} jobs</Text>
        </div>
        <Text as="p" type="supporting" color="secondary" className="mb-1.5">
          Each dot is a job: under a stage if it&apos;s still active there, or between two stages if it ended after the first.
        </Text>
        <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
          {(["here", "rejected", "other"] as const).map((f) => (
            <span key={f} className="inline-flex items-center">
              <Swatch color={FATES[f].color} />
              <FateCount n={totals[f]} word={FATES[f].word} color={FATES[f].text} selected={isSel(f)} onClick={() => toggle(f)} label={`${totals[f]} ${FATES[f].word}`} />
            </span>
          ))}
        </div>

        <div className="overflow-x-auto">
          <div className="grid min-w-[640px] items-end" style={{ gridTemplateColumns: columns, columnGap: 4 }}>
            {/* Dots, each stack labelled at its top with what it counts. Gap stacks hold
                ended dots above rejected ones, so their labels read in the same order. */}
            {stages.map((s, i) => (
              <div key={s.stage} className="contents">
                <StackColumn align={i === 0 ? "start" : "center"}>
                  <FateCount stacked n={s.here.length} word={wordAt("here", i)} color={FATES.here.text} selected={isSel("here", s.stage)} onClick={() => toggle("here", s.stage)} label={`${s.here.length} active at ${s.label}`} />
                  <DotStack groups={[{ fate: "here", jobs: s.here }]} max={i === 0 ? savedMax : PER_ROW * 20} />
                </StackColumn>
                {i < stages.length - 1 && (
                  <StackColumn>
                    {s.other.length > 0 && (
                      <Tooltip content={endedBreakdown(s.other)}>
                        <span>
                          <FateCount stacked n={s.other.length} word={wordAt("other", i)} color={FATES.other.text} selected={isSel("other", s.stage)} onClick={() => toggle("other", s.stage)} label={`${s.other.length} ended after ${s.label}`} />
                        </span>
                      </Tooltip>
                    )}
                    <FateCount stacked n={s.rejected.length} word={wordAt("rejected", i)} color={FATES.rejected.text} selected={isSel("rejected", s.stage)} onClick={() => toggle("rejected", s.stage)} label={`${s.rejected.length} rejected after ${s.label}`} />
                    <DotStack groups={[{ fate: "rejected", jobs: s.rejected }, { fate: "other", jobs: s.other }]} max={PER_ROW * 20} />
                  </StackColumn>
                )}
              </div>
            ))}

            <div className="col-span-full mt-1.5 border-t border-border" />

            {/* Under the line, only stages: the name, and the share of all jobs that got this far */}
            {stages.map((s, i) => (
              <div key={s.stage} className="contents">
                {/* The first column hugs the left edge so its labels never clip there */}
                <div className={`flex flex-col self-start pt-1.5 ${i === 0 ? "items-start text-left" : "items-center text-center"}`}>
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
                {i < stages.length - 1 && <div />}
              </div>
            ))}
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
