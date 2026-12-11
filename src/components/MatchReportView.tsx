"use client";

import { useState } from "react";
import type {
  MatchReport,
  SearchabilityGroup,
  SkillSection,
  RecruiterTip,
  AiDetection,
} from "@/lib/analysis/types";
import { StatusIcon, ScoreRing } from "./icons";
import { Button } from "@/components/ui/Button";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/SegmentedControl";
import { Card } from "@/components/ui/Card";
import { Spinner } from "@/components/ui/Spinner";
import { Banner } from "@/components/ui/Banner";
import { Text } from "@/components/ui/Text";

import { Badge } from "@/components/ui/Badge";
import { ProgressBar } from "@/components/ui/ProgressBar";
import { Icon } from "@/components/iconstack/Icon";
import { SortButton, nextSort, sortRows, type Sort } from "@/components/ui/Table";

/** Async state of the LLM-based AI-authorship check (owned by App). */
export interface AiDetectionState {
  status: "loading" | "done" | "error";
  /** Current assessment, prior assessment while updating, or heuristic fallback. */
  data: AiDetection | null;
  /** Origin of the displayed data. Optional for existing consumers. */
  source?: "assessed" | "quick";
  /** A request for the current resume text is scheduled or in flight. */
  pending?: boolean;
}

export type ReportSubTab = "match" | "ai";

interface MatchReportViewProps {
  report: MatchReport;
  aiDetection: AiDetectionState;
  onRunAnalysis?: () => void;
  analysisDisabled?: boolean;
  hasAnalysis?: boolean;
  subTab?: ReportSubTab;
  onSubTabChange?: (tab: ReportSubTab) => void;
  hideSegmentedControl?: boolean;
}

function SummaryCards({ report }: { report: MatchReport }) {
  const cards = [
    { label: "Hard skills", n: report.counts.hardSkillsIssues },
    { label: "Soft skills", n: report.counts.softSkillsIssues },
    { label: "Searchability", n: report.counts.searchabilityIssues },
    { label: "Recruiter tips", n: report.counts.recruiterIssues },
  ];
  return (
    <div className="flex items-center gap-3">
      <ScoreRing score={report.score} size={60} />
      <div className="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-4">
        {cards.map((c) => (
          <Card key={c.label} className="px-3 py-2">
            <Text type="supporting" color="secondary" display="block" className="text-sm">{c.label}</Text>
            <div className="mt-0.5">
              <span className={`text-base font-semibold ${c.n === 0 ? "text-emerald-700 dark:text-emerald-400" : "text-primary"}`}>
                {c.n}
              </span>{" "}
              <span className="text-sm text-muted-foreground">{c.n === 1 ? "issue" : "issues"}</span>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}

function Section({
  title,
  aside,
  className = "",
  children,
}: {
  title: string;
  /** Shown beside the title, e.g. matched/missing counts. */
  aside?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section className={className}>
      <div className="mb-1.5 flex flex-wrap items-baseline gap-x-3">
        <Text type="label" weight="semibold" className="text-xs uppercase tracking-wider text-muted-foreground">{title}</Text>
        {aside}
      </div>
      {children}
    </section>
  );
}

function SkillCounts({ section }: { section: SkillSection }) {
  return (
    <>
      <Text color="secondary" className="text-sm">
        Matched <Text weight="semibold" className="text-emerald-700 dark:text-emerald-400 text-sm">{section.matched}</Text>
      </Text>
      <Text color="secondary" className="text-sm">
        Missing <Text weight="semibold" className="text-rose-700 dark:text-rose-400 text-sm">{section.missing}</Text>
      </Text>
    </>
  );
}

function SearchabilityTable({ groups }: { groups: SearchabilityGroup[] }) {
  return (
    <div className="divide-y divide-border text-sm">
      {groups.map((g) => (
        <div key={g.label} className="grid grid-cols-1 gap-1.5 py-2 sm:grid-cols-[130px_1fr]">
          <Text weight="semibold" display="block" className="text-sm">{g.label}</Text>
          <ul className="space-y-1">
            {g.items.map((item, i) => (
              <li key={i} className="flex gap-2 leading-snug">
                <StatusIcon status={item.status} className="h-4 w-4 shrink-0 mt-0.5" />
                <Text color="secondary" className="text-sm">{item.message}</Text>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

type SkillRowData = SkillSection["rows"][number];
const SKILL_SORTS = {
  skill: { value: (r: SkillRowData) => r.skill, first: "ascending" },
  resume: { value: (r: SkillRowData) => (r.state === "missing" ? 0 : r.resumeCount), first: "descending" },
  job: { value: (r: SkillRowData) => r.jobCount, first: "descending" },
} as const;
type SkillSortKey = keyof typeof SKILL_SORTS;

function SkillsTable({ section }: { section: SkillSection }) {
  // Unsorted, rows keep the report's own order until a header is clicked.
  const [sort, setSort] = useState<Sort<SkillSortKey> | null>(null);
  const rows = sort ? sortRows(section.rows, SKILL_SORTS[sort.key].value, sort.direction) : section.rows;
  const header = (key: SkillSortKey, label: string) => (
    <SortButton active={sort?.key === key} direction={sort?.direction} onClick={() => setSort(nextSort(sort, key, SKILL_SORTS[key].first))}>{label}</SortButton>
  );
  const ariaSort = (key: SkillSortKey) => (sort?.key === key ? sort.direction : undefined);
  return (
    <div className="text-sm">
      {section.rows.length === 0 ? (
        <Text type="supporting" color="secondary" display="block" className="py-2 text-sm">No skills of this type detected in the job description.</Text>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs uppercase tracking-wider text-muted-foreground">
              <th className="py-1 pr-3 text-xs font-semibold" aria-sort={ariaSort("skill")}>{header("skill", "Skill")}</th>
              <th className="px-3 py-1 text-right text-xs font-semibold" aria-sort={ariaSort("resume")}>{header("resume", "Resume")}</th>
              <th className="py-1 pl-3 text-right text-xs font-semibold" aria-sort={ariaSort("job")}>{header("job", "Job")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((row) => (
              <tr key={row.skill}>
                <td className="py-1.5 pr-3">
                  <span className="inline-flex items-center gap-1.5">
                    <StatusIcon status={row.state === "missing" ? "fail" : "pass"} className="h-3.5 w-3.5 shrink-0" />
                    <Text className="text-sm">{row.skill}</Text>
                    {row.state === "exceeds" && (
                      <Badge variant="warning" label="over-indexed" />
                    )}
                  </span>
                </td>
                <td className="px-3 py-1.5 text-right tabular-nums text-sm">
                  {row.state === "missing" ? <Icon name="x" size={14} className="text-rose-700" aria-label="Missing" role="img" aria-hidden={false} /> : <Text className="text-sm">{row.resumeCount}</Text>}
                </td>
                <td className="py-1.5 pl-3 text-right tabular-nums text-sm"><Text className="text-sm">{row.jobCount}</Text></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function RecruiterTable({ tips }: { tips: RecruiterTip[] }) {
  return (
    <div className="divide-y divide-border text-sm">
      {tips.map((t) => (
        <div key={t.label} className="grid grid-cols-1 gap-1.5 py-2 sm:grid-cols-[130px_1fr]">
          <Text weight="semibold" display="block" className="text-sm">{t.label}</Text>
          <div className="space-y-1">
            <div className="flex gap-2 leading-snug">
              <StatusIcon status={t.status} className="h-4 w-4 shrink-0 mt-0.5" />
              <Text color="secondary" className="text-sm">{t.message}</Text>
            </div>
            {t.evidence && t.evidence.length > 0 && (
              <div className="ml-6 rounded bg-muted px-2.5 py-1">
                <Text type="supporting" weight="semibold" display="block" className="mb-0.5 text-xs uppercase tracking-wider">
                  Evidence
                </Text>
                <ul className="space-y-0.5 text-sm">
                  {t.evidence.map((e, i) => (
                    <li key={i}><Text type="supporting" color="secondary" className="text-sm">&ldquo;{e}&rdquo;</Text></li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

function AiDetectionSection({ state }: { state: AiDetectionState }) {
  if (state.status === "loading") {
    return (
      <div className="px-4 py-4">
        <div className="flex items-center gap-2">
          <Spinner size="sm" />
          <Text color="secondary" className="text-sm">Checking the writing for AI authorship…</Text>
        </div>
      </div>
    );
  }
  if (!state.data) {
    return <Banner status="info" title="AI authorship check unavailable." className="mx-4 my-3" />;
  }
  return (
    <AiDetectionPanel
      ai={state.data}
      note={state.status === "error" ? "Showing an offline estimate — the AI check was unavailable." : undefined}
    />
  );
}

function AiDetectionPanel({ ai, note }: { ai: AiDetection; note?: string }) {
  const bandColor =
    ai.band === "high" ? "text-rose-700 dark:text-rose-400" : ai.band === "moderate" ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400";
  return (
    <div className="py-2 text-sm">
      <div className="flex items-center gap-3">
        <span className={`text-2xl font-semibold ${bandColor}`}>{ai.confidence}%</span>
        <div>
          <Text weight="semibold" display="block" className={`capitalize text-sm ${bandColor}`}>{ai.band} AI signal</Text>
          <Text color="secondary" display="block" className="text-sm">
            Probabilistic estimate of how AI-generated the resume reads.
          </Text>
        </div>
      </div>
      {note && <Text type="supporting" display="block" className="mt-1 text-amber-700 dark:text-amber-400 text-sm">{note}</Text>}
      <div className="mt-4 space-y-3">
        {ai.patterns.map((p) => (
          <div key={p.label}>
            <div className="flex items-center justify-between">
              <Text weight="semibold" className="text-sm">{p.label}</Text>
              <Text type="supporting" color="secondary" className="tabular-nums text-sm">{p.signal}</Text>
            </div>
            <ProgressBar value={p.signal} max={100} label={p.label} isLabelHidden className="mt-1 h-1.5" />
            <Text type="supporting" color="secondary" display="block" className="mt-1 text-sm leading-snug">{p.message}</Text>
            {p.examples.length > 0 && (
              <Text type="supporting" color="secondary" display="block" className="mt-0.5 text-sm">e.g. {p.examples.join(", ")}</Text>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export function MatchReportView({
  report,
  aiDetection,
  onRunAnalysis,
  analysisDisabled,
  hasAnalysis,
  subTab: controlledSubTab,
  onSubTabChange,
  hideSegmentedControl,
}: MatchReportViewProps) {
  const [internalSubTab, setInternalSubTab] = useState<ReportSubTab>("match");
  const subTab = controlledSubTab ?? internalSubTab;
  const setSubTab = onSubTabChange ?? setInternalSubTab;

  return (
    <div>
      {!hideSegmentedControl && (
        <div className="mb-3 flex items-center justify-between gap-3">
          <SegmentedControl value={subTab} onChange={(v) => setSubTab(v as ReportSubTab)} label="Report view">
            <SegmentedControlItem value="match" label={`ATS pass (${report.score}/100)`} />
            <SegmentedControlItem value="ai" label={aiDetection.data !== null && aiDetection.data !== undefined ? `AI slop (${aiDetection.data.confidence}%)` : "AI slop"} />
          </SegmentedControl>
          {onRunAnalysis && (
            <Button
              label={hasAnalysis ? "Re-run analysis" : "Run analysis"}
              variant="primary"
              size="sm"
              onClick={onRunAnalysis}
              isDisabled={analysisDisabled}
            />
          )}
        </div>
      )}

      {subTab === "match" && (
        // One rule between sections; the skills pair sits side by side once the pane is wide enough.
        <div className="@container divide-y divide-border [&>*]:py-4 [&>*:first-child]:pt-0">
          <SummaryCards report={report} />

          <Section title="Searchability">
            <SearchabilityTable groups={report.searchability} />
          </Section>

          <div className="grid gap-x-8 @xl:grid-cols-2">
            <Section title="Hard skills" aside={<SkillCounts section={report.hardSkills} />}>
              <SkillsTable section={report.hardSkills} />
            </Section>
            <Section
              title="Soft skills"
              aside={<SkillCounts section={report.softSkills} />}
              className="mt-4 border-t border-border pt-4 @xl:mt-0 @xl:border-t-0 @xl:pt-0"
            >
              <SkillsTable section={report.softSkills} />
            </Section>
          </div>

          <Section title="Recruiter tips">
            <RecruiterTable tips={report.recruiterTips} />
          </Section>
        </div>
      )}

      {subTab === "ai" && (
        <AiDetectionSection state={aiDetection} />
      )}
    </div>
  );
}
