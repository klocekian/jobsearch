"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { parseResume } from "@/lib/resume/parse";
import { resumeToMarkdown } from "@/lib/resume/markdown";
import type { ResumeData } from "@/lib/resume/types";
import type { ResumeRow } from "@/lib/db/resumes";
import { checkResumePdf } from "@/lib/pdf/resume";
import { documentFileBase } from "@/lib/pdf/shared";
import { readyToApply } from "@/lib/analysis/ready-to-apply";
import { bandForScore } from "@/lib/fitness/schema";
import { downloadText } from "@/lib/download";
import { isResumeData, loadResumePdfTemplate, loadRewriteState, saveResumePdfTemplate, saveRewriteState, type ResumePdfTemplate } from "@/lib/storage";
import { ContextMaterialsPanel } from "./ContextMaterialsPanel";
import { RewriteEditor } from "./RewriteEditor";
import { DownloadMenu } from "./DownloadMenu";
import { DOC_SURFACE, DocumentField } from "./DocumentField";
import { combinedContextText, type ContextMaterial } from "@/lib/context";
import { apiFetch, apiSend, errorMessage, readTextStream } from "@/lib/api-client";
import type { AiDetection, CheckItem } from "@/lib/analysis/types";
import { Button } from "@/components/ui/Button";
import { Banner } from "@/components/ui/Banner";
import { Badge, type BadgeVariant } from "@/components/ui/Badge";
import { DropdownMenu } from "@/components/ui/DropdownMenu";
import { useConfirm } from "@/hooks/useConfirm";
import { Spinner } from "@/components/ui/Spinner";
import { ChevronRightIcon } from "./icons";

interface ResumeViewProps {
  jobId: number;
  /** The picked resume's text — the starting point ("original"). */
  resumeText: string;
  /** The saved resume `resumeText` came from, which Save overwrites. */
  resume: ResumeRow | null;
  company: string;
  jobText: string;
  jobTitle: string;
  /** Skills the job wants that the analyzer didn't find — fed to the rewrite. */
  missingSkills: string[];
  /** AI-authorship tells detected, so the rewrite can target and remove them. */
  aiDetection: AiDetection | null;
  aiDetectionSource?: "assessed" | "quick";
  aiDetectionPending?: boolean;
  fitnessScore?: number | null;
  matchScore?: number | null;
  onGoToTab?: (tab: "profile" | "resume") => void;
  materials: ContextMaterial[];
  onMaterialsChange: (materials: ContextMaterial[]) => void;
  /** A resume was written: `resume` saved over, or a new one created. */
  onSaved: (resume: ResumeRow, isNew: boolean) => void;
  /** The resume picker, shown at the start of the toolbar. */
  picker?: ReactNode;
}

type Status = { kind: "idle" | "loading" | "error"; message?: string };
const READY_BADGE_CLASS = "!h-auto !min-h-7 !py-1 !text-sm";
const READY_BUTTON_CLASS = "inline-flex items-center gap-1 rounded-full border-b border-dashed border-accent pb-0.5 pr-1 cursor-pointer transition hover:ring-2 hover:ring-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 disabled:cursor-wait disabled:opacity-70";

export function ResumeView({
  jobId,
  resumeText,
  resume,
  company,
  jobText,
  jobTitle,
  missingSkills,
  aiDetection,
  aiDetectionSource,
  aiDetectionPending,
  fitnessScore,
  matchScore,
  onGoToTab,
  materials,
  onMaterialsChange,
  onSaved,
  picker,
}: ResumeViewProps) {
  const original = resumeText;
  const { confirm, dialog: confirmDialog } = useConfirm();
  // A draft built on a different resume doesn't apply to this one.
  const saved = useMemo(() => {
    if (typeof window === "undefined") return null;
    const s = loadRewriteState(jobId);
    return s && s.base === original ? s : null;
  }, [jobId, original]);

  const [rewrite, setRewrite] = useState(saved?.rewrite ?? "");
  const [result, setResult] = useState(saved?.result ?? original);
  const [dismissed, setDismissed] = useState<string[]>(saved?.dismissed ?? []);
  // Mirror of result/rewrite for event handlers (Download captures the latest
  // even if a blur-commit's setState hasn't flushed yet).
  const resultRef = useRef(result);
  const rewriteRef = useRef(rewrite);
  // Bumped to remount the (uncontrolled) editor on structural changes.
  const [editorKey, setEditorKey] = useState(0);

  const [gen, setGen] = useState<Status>({ kind: "idle" });
  const [genNotice, setGenNotice] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const stageStarted = useRef(0);
  const generation = useRef<AbortController | null>(null);
  useEffect(() => {
    if (gen.kind !== "loading") return;
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - stageStarted.current) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [gen.kind, gen.message]);
  const [exporting, setExporting] = useState<Status>({ kind: "idle" });
  const [pdfChecks, setPdfChecks] = useState<CheckItem[] | null>(null);
  const [pdfChecking, setPdfChecking] = useState(false);
  type CheckedPdf = { doc: Awaited<ReturnType<typeof checkResumePdf>>["doc"]; filename: string; text: string; template: ResumePdfTemplate };
  const checkedPdf = useRef<CheckedPdf | null>(null);
  const parsedResume = useRef<{ text: string; data: ResumeData } | null>(null);
  const pendingPdf = useRef<CheckedPdf | null>(null);
  const checkVersion = useRef(0);
  const [confirmPdf, setConfirmPdf] = useState(false);
  const ready = readyToApply(pdfChecks, { fitness: fitnessScore, match: matchScore, aiBand: aiDetection?.band });
  const fitnessBand = ready.fitness === null ? null : bandForScore(ready.fitness);
  const pdfVariant: BadgeVariant = pdfChecking ? "neutral" : ready.parseStatus === "pass" ? "success" : ready.parseStatus === "warning" ? "warning" : ready.parseStatus === "fail" ? "error" : "neutral";
  const pdfLabel = pdfChecking ? "PDF check: checking…" : `PDF check: ${ready.parseStatus === "unchecked" ? "not checked" : ready.parseStatus === "pass" ? "passed" : ready.parseStatus === "fail" ? `${ready.failures} issue${ready.failures === 1 ? "" : "s"}` : `${ready.warnings} warning${ready.warnings === 1 ? "" : "s"}`}`;
  const fitnessVariant: BadgeVariant = fitnessBand === null ? "neutral" : fitnessBand === "target" || fitnessBand === "priority target" ? "success" : fitnessBand === "practice" ? "warning" : "error";
  const matchVariant: BadgeVariant = ready.match === null ? "neutral" : ready.match >= 90 ? "success" : ready.match >= 80 ? "warning" : "error";
  const aiSuffix = aiDetectionPending ? " (updating…)" : aiDetectionSource === "quick" ? " (quick check)" : aiDetectionSource === "assessed" ? " (AI assessed)" : "";
  const aiLabel = `AI signal (last analysis): ${ready.aiBand ?? "not checked"}${aiSuffix}`;
  const aiVariant: BadgeVariant = ready.aiBand === "low" ? "success" : ready.aiBand === "moderate" ? "warning" : ready.aiBand === "high" ? "error" : "neutral";
  const hasInteractiveChip = exporting.kind !== "loading" || Boolean(onGoToTab && (ready.fitness === null || ready.match === null || ready.aiBand === null));
  const clearPdfCheck = () => {
    checkVersion.current += 1;
    setPdfChecks(null);
    setPdfChecking(false);
    setExporting({ kind: "idle" });
    checkedPdf.current = null;
    parsedResume.current = null;
    pendingPdf.current = null;
    setConfirmPdf(false);
  };
  const [pdfTemplate, setPdfTemplate] = useState<ResumePdfTemplate>("classic");
  useEffect(() => {
    const stored = loadResumePdfTemplate();
    queueMicrotask(() => setPdfTemplate(stored));
  }, []);
  const changePdfTemplate = (template: ResumePdfTemplate) => {
    clearPdfCheck();
    setPdfTemplate(template);
    saveResumePdfTemplate(template);
  };
  const [saving, setSaving] = useState<Status>({ kind: "idle" });
  // Read until Edit (or Generate). Changes still persist as they're made, so a
  // tab switch loses nothing; Cancel puts back what was there at Edit.
  const [editing, setEditing] = useState(false);
  const snapshot = useRef<{ result: string; rewrite: string; dismissed: string[] } | null>(null);

  const hasRewrite = rewrite.trim().length > 0;
  const tailored = result !== original;

  // Stable callback the editor calls on commit (accept / dismiss / blur).
  const persist = useCallback((nextResult: string, nextDismissed: string[]) => {
    checkVersion.current += 1;
    setPdfChecks(null);
    setPdfChecking(false);
    setExporting({ kind: "idle" });
    checkedPdf.current = null;
    parsedResume.current = null;
    pendingPdf.current = null;
    setConfirmPdf(false);
    resultRef.current = nextResult;
    setResult(nextResult);
    setDismissed(nextDismissed);
    saveRewriteState(jobId, { base: original, rewrite: rewriteRef.current, result: nextResult, dismissed: nextDismissed });
  }, [jobId, original]);

  const startEdit = () => {
    snapshot.current = { result: resultRef.current, rewrite: rewriteRef.current, dismissed };
    setEditing(true);
  };

  const cancelEdit = () => {
    generation.current?.abort();
    generation.current = null;
    setGen({ kind: "idle" });
    setGenNotice("");
    const s = snapshot.current;
    if (s) {
      rewriteRef.current = s.rewrite;
      setRewrite(s.rewrite);
      persist(s.result, s.dismissed);
      setEditorKey((k) => k + 1);
    }
    setEditing(false);
  };

  const generate = async () => {
    if (!editing) startEdit();
    const controller = new AbortController();
    generation.current = controller;
    stageStarted.current = Date.now();
    setElapsed(0);
    setGenNotice("");
    setGen({ kind: "loading", message: "Drafting" });
    setRewrite("");
    let draft = "";
    try {
      const requestBody = {
        resumeText: resultRef.current || original,
        jobText,
        jobTitle,
        company,
        context: combinedContextText(materials),
        missingSkills,
        aiTells: (aiDetection?.patterns ?? [])
          .filter((p) => p.signal >= 25)
          .map((p) => ({ label: p.label, examples: p.examples.slice(0, 6) })),
      };
      const draftResponse = await apiFetch("/api/rewrite-resume", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...requestBody, mode: "draft" }),
        signal: controller.signal,
      });
      draft = await readTextStream(draftResponse, (text) => {
        if (generation.current === controller) setRewrite(text);
      });
      if (generation.current !== controller) return;
      stageStarted.current = Date.now();
      setElapsed(0);
      setGen({ kind: "loading", message: "Checking wording" });
      const checkedResponse = await apiFetch("/api/rewrite-resume", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...requestBody, mode: "check", currentText: draft }),
        signal: controller.signal,
      });
      const checked = await checkedResponse.text();
      if (generation.current !== controller) return;
      const fallback = checkedResponse.headers.get("X-Rewrite-Check") === "draft";
      const finalText = fallback ? draft : checked;
      setRewrite(finalText);
      rewriteRef.current = finalText;
      setDismissed([]);
      saveRewriteState(jobId, { base: original, rewrite: finalText, result: resultRef.current, dismissed: [] });
      setEditorKey((k) => k + 1);
      setGenNotice(fallback ? "The wording check kept the draft. Review it before saving." : "");
      setGen({ kind: "idle" });
    } catch (err: unknown) {
      if (generation.current !== controller) return;
      if (draft) {
        rewriteRef.current = draft;
        setRewrite(draft);
        setDismissed([]);
        saveRewriteState(jobId, { base: original, rewrite: draft, result: resultRef.current, dismissed: [] });
        setEditorKey((k) => k + 1);
        setGenNotice("The wording check kept the draft. Review it before saving.");
        setGen({ kind: "idle" });
      } else {
        setGen({ kind: "error", message: errorMessage(err, "Something went wrong.") });
      }
    } finally {
      if (generation.current === controller) generation.current = null;
    }
  };

  const acceptAll = () => {
    persist(rewriteRef.current, []);
    setEditorKey((k) => k + 1);
  };

  const reset = () => {
    persist(original, []);
    setEditorKey((k) => k + 1);
  };

  // Re-parse the working result into structured fields for the exports.
  const structured = async (text = resultRef.current.trim() || original): Promise<ResumeData> => {
    if (parsedResume.current?.text === text) return parsedResume.current.data;
    const version = checkVersion.current;
    let data: ResumeData;
    try {
      const d = await apiSend<{ resume?: unknown }>("/api/parse-resume", "POST", { resumeText: text });
      data = isResumeData(d.resume) ? d.resume : parseResume(text);
    } catch {
      data = parseResume(text);
    }
    if (checkVersion.current === version && (resultRef.current.trim() || original) === text) parsedResume.current = { text, data };
    return data;
  };

  const runPdfCheck = async () => {
    checkVersion.current += 1;
    setPdfChecking(true);
    setExporting({ kind: "loading" });
    pendingPdf.current = null;
    setConfirmPdf(false);
    const version = checkVersion.current;
    const text = resultRef.current.trim() || original;
    const template = pdfTemplate;
    try {
      const data = await structured(text);
      const checked = await checkResumePdf(data, { template });
      if (checkVersion.current !== version || (resultRef.current.trim() || original) !== text) return null;
      const cached = { doc: checked.doc, filename: `${documentFileBase("Resume", data.name, company)}.pdf`, text, template };
      checkedPdf.current = cached;
      setPdfChecks(checked.checks);
      setPdfChecking(false);
      setExporting({ kind: "idle" });
      return { ...cached, checks: checked.checks };
    } catch (err: unknown) {
      if (checkVersion.current !== version) return null;
      setPdfChecking(false);
      setExporting({ kind: "error", message: err instanceof Error ? err.message : "Failed to build the file." });
      return null;
    }
  };

  const download = async (format: "pdf" | "md") => {
    if (format === "pdf") {
      const cached = checkedPdf.current;
      const checked = pdfChecks !== null && cached && cached.template === pdfTemplate && cached.text === (resultRef.current.trim() || original)
        ? { ...cached, checks: pdfChecks }
        : await runPdfCheck();
      if (!checked) return;
      try {
        if (readyToApply(checked.checks).needsConfirmation) {
          pendingPdf.current = checked;
          setConfirmPdf(true);
        } else {
          checked.doc.save(checked.filename);
        }
      } catch (err: unknown) {
        setExporting({ kind: "error", message: err instanceof Error ? err.message : "Failed to save the file." });
      }
      return;
    }
    setExporting({ kind: "loading" });
    try {
      const data = await structured();
      downloadText(`${documentFileBase("Resume", data.name, company)}.md`, resumeToMarkdown(data));
      setExporting({ kind: "idle" });
    } catch (err: unknown) {
      setExporting({ kind: "error", message: err instanceof Error ? err.message : "Failed to build the file." });
    }
  };

  const save = async (asNew: boolean) => {
    const text = resultRef.current.trim() || original;
    if (!asNew && resume && !(await confirm({ title: `Save over "${resume.name}"?`, description: "Other jobs using this resume will see the change.", actionLabel: "Save over it" }))) return;
    setSaving({ kind: "loading" });
    try {
      let row: ResumeRow;
      if (asNew || !resume) {
        const name = `${company ? company.replace(/[^a-zA-Z0-9 ]/g, "").trim().replace(/\s+/g, "_").toLowerCase() : "tailored"}_resume_${new Date().getFullYear()}`;
        row = (await apiSend<{ resume: ResumeRow }>("/api/resumes", "POST", { name, content: text, tags: [company].filter(Boolean) })).resume;
      } else {
        row = (await apiSend<{ resume: ResumeRow }>(`/api/resumes/${resume.id}`, "PATCH", { content: text })).resume;
      }
      // The saved text is the new starting point; keep the AI suggestions.
      saveRewriteState(jobId, { base: row.content, rewrite: rewriteRef.current, result: row.content, dismissed });
      setSaving({ kind: "idle" });
      setEditing(false);
      onSaved(row, asNew || !resume);
    } catch (err) {
      setSaving({ kind: "error", message: errorMessage(err, "Could not save the resume.") });
    }
  };

  const busy = exporting.kind === "loading" || saving.kind === "loading";

  return (
    <div className="space-y-3">
      {confirmDialog}
      <div className="flex min-h-9 flex-wrap items-center gap-2">
        {editing ? (
          <span className="text-sm font-semibold text-primary">{resume?.name ?? "Resume"}</span>
        ) : (
          <>
            {picker}
            <Button label="Edit" variant="secondary" size="sm" onClick={startEdit} />
            {tailored && <span className="text-sm text-emerald-700 dark:text-emerald-400">Tailored for this job</span>}
          </>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Button
            label={gen.kind === "loading" ? `${gen.message}…` : hasRewrite ? "Regenerate" : "Generate"}
            variant="secondary"
            size="sm"
            onClick={generate}
            isDisabled={gen.kind === "loading" || !jobText.trim()}
          />
          {editing ? (
            <>
              <Button label="Cancel" variant="secondary" size="sm" onClick={cancelEdit} isDisabled={busy} />
              <DropdownMenu
                button={{ label: saving.kind === "loading" ? "Saving…" : "Save", variant: "primary", size: "sm", isDisabled: busy || gen.kind === "loading" }}
                hasChevron
                items={[
                  { label: "Save for this job", onClick: () => setEditing(false) },
                  ...(resume ? [{ label: `Save to "${resume.name}"`, onClick: () => save(false) }] : []),
                  { label: "Save as new resume", onClick: () => save(true) },
                ]}
              />
            </>
          ) : (
            <DownloadMenu
              onPdf={() => download("pdf")}
              onMarkdown={() => download("md")}
              template={pdfTemplate}
              onTemplateChange={changePdfTemplate}
              busy={exporting.kind === "loading"}
            />
          )}
        </div>
      </div>

      {exporting.kind === "error" && (
        <Banner status="error" title={exporting.message ?? "An error occurred."} className="text-sm" />
      )}
      <div className="rounded-lg border border-border bg-surface px-4 py-3 text-sm" aria-label="Ready to apply status">
        <h3 className="mb-2 font-semibold text-foreground">Ready to apply</h3>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={READY_BUTTON_CLASS} onClick={runPdfCheck} disabled={exporting.kind === "loading"} aria-label={pdfChecking ? "PDF check: checking. Please wait" : `${pdfLabel}. ${pdfChecks === null ? "Run check" : "Re-run check"}`}>
            <Badge variant={pdfVariant} className={READY_BADGE_CLASS} label={<span className="inline-flex items-center gap-1.5">{pdfChecking && <Spinner size="sm" label="Checking PDF" />}{pdfLabel}</span>} />
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0 text-accent" aria-hidden="true">
              <path d="M16.5 9A6.5 6.5 0 1 0 17 11" />
              <path d="M16.5 4.5V9H12" />
            </svg>
          </button>
          {ready.fitness === null && onGoToTab ? (
            <button type="button" className={READY_BUTTON_CLASS} onClick={() => onGoToTab("profile")} aria-label="Fitness (last analysis): not checked. Go to Profile tab">
              <Badge variant={fitnessVariant} className={READY_BADGE_CLASS} label="Fitness (last analysis): not checked" />
              <ChevronRightIcon className="h-4 w-4 shrink-0 text-accent" />
            </button>
          ) : <Badge variant={fitnessVariant} className={READY_BADGE_CLASS} label={`Fitness (last analysis): ${ready.fitness === null ? "not checked" : `${ready.fitness}/10`}`} />}
          {ready.match === null && onGoToTab ? (
            <button type="button" className={READY_BUTTON_CLASS} onClick={() => onGoToTab("resume")} aria-label="Match (last analysis): not checked. Go to Resume tab">
              <Badge variant={matchVariant} className={READY_BADGE_CLASS} label="Match (last analysis): not checked" />
              <ChevronRightIcon className="h-4 w-4 shrink-0 text-accent" />
            </button>
          ) : <Badge variant={matchVariant} className={READY_BADGE_CLASS} label={`Match (last analysis): ${ready.match === null ? "not checked" : `${ready.match}/100`}`} />}
          {ready.aiBand === null && onGoToTab ? (
            <button type="button" className={READY_BUTTON_CLASS} onClick={() => onGoToTab("resume")} aria-label={aiLabel}>
              <Badge variant={aiVariant} className={READY_BADGE_CLASS} label={aiLabel} />
              <ChevronRightIcon className="h-4 w-4 shrink-0 text-accent" />
            </button>
          ) : <Badge variant={aiVariant} className={READY_BADGE_CLASS} label={aiLabel} aria-label={aiLabel} />}
        </div>
        {hasInteractiveChip && <p className="mt-2 text-sm text-muted-foreground">Click a chip to run the PDF check or jump to the tab that fills it in.</p>}
        {pdfChecks?.some((item) => item.status === "warning") && (
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-amber-700 dark:text-amber-400">
            {pdfChecks.filter((item) => item.status === "warning").map((item) => <li key={item.message}>{item.message}</li>)}
          </ul>
        )}
      </div>
      {confirmPdf && (
        <Banner
          status="warning"
          title="The PDF text check found a problem."
          description={pdfChecks?.filter((item) => item.status === "fail").map((item) => item.message).join(" ")}
          endContent={
            <div className="flex gap-2">
              <Button label="Download anyway" variant="primary" size="sm" onClick={() => {
                try {
                  pendingPdf.current?.doc.save(pendingPdf.current.filename);
                  pendingPdf.current = null;
                  setConfirmPdf(false);
                } catch (err: unknown) {
                  setExporting({ kind: "error", message: err instanceof Error ? err.message : "Failed to save the file." });
                }
              }} />
              <Button label="Cancel" variant="secondary" size="sm" onClick={() => {
                pendingPdf.current = null;
                setConfirmPdf(false);
              }} />
            </div>
          }
        />
      )}
      {saving.kind === "error" && (
        <Banner status="error" title={saving.message ?? "Could not save the resume."} className="text-sm" />
      )}
      {genNotice && <Banner status="warning" title={genNotice} className="text-sm" />}
      {gen.kind === "loading" && <p role="status" className="text-sm text-muted-foreground">{gen.message} · {elapsed}s</p>}
      {gen.kind === "error" && (
        <Banner status="error" title={gen.message ?? "Something went wrong."} className="text-sm" />
      )}

      {/* Single-row Context materials uploader */}
      <ContextMaterialsPanel materials={materials} onChange={onMaterialsChange} />

      {editing && hasRewrite && gen.kind !== "loading" && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">
            Click a <span className="rounded bg-emerald-100 dark:bg-emerald-950/80 px-1 text-emerald-900 dark:text-emerald-200">green suggestion</span> to accept, or × to dismiss. Type anywhere to edit.
          </span>
          <div className="ml-auto flex gap-1.5">
            <Button label="Accept all" variant="secondary" size="sm" onClick={acceptAll} />
            <Button label="Reset to original" variant="ghost" size="sm" onClick={reset} />
          </div>
        </div>
      )}

      {gen.kind === "loading" ? (
        <div className="space-y-3">
          {rewrite ? (
            <div className={`${DOC_SURFACE} whitespace-pre-wrap animate-pulse`}>
              {rewrite}
            </div>
          ) : (
            <div className="space-y-2" aria-hidden>
              {[...Array(8)].map((_, i) => (
                <div key={i} className="h-4 animate-pulse rounded bg-muted" style={{ width: `${95 - (i % 4) * 12}%` }} />
              ))}
            </div>
          )}
        </div>
      ) : editing ? (
        <RewriteEditor
          key={editorKey}
          rewrite={rewrite}
          initialResult={result}
          initialDismissed={dismissed}
          onChange={persist}
        />
      ) : (
        <DocumentField label="Resume" value={result} />
      )}
    </div>
  );
}
