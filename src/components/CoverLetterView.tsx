"use client";

import { useEffect, useMemo, useState } from "react";
import { extractContact, type Contact } from "@/lib/contact";
import { coverLetterWithSignOff, downloadCoverLetterPdf } from "@/lib/pdf/cover-letter";
import { documentFileBase } from "@/lib/pdf/shared";
import { downloadText } from "@/lib/download";
import { loadCoverLetter, loadResumePdfTemplate, saveCoverLetter, saveResumePdfTemplate, type ResumePdfTemplate } from "@/lib/storage";
import { ContextMaterialsPanel } from "./ContextMaterialsPanel";
import { DownloadMenu } from "./DownloadMenu";
import { DocumentField } from "./DocumentField";
import { combinedContextText, type ContextMaterial } from "@/lib/context";
import { apiGet, apiSend, errorMessage } from "@/lib/api-client";
import { lintProse } from "@/lib/writing/lint-prose";
import { voiceGuidance } from "@/lib/writing/voice-profile";
import { detectAiAuthorship } from "@/lib/analysis/ai-detection";
import { useAiDetection } from "@/hooks/useAiDetection";
import type { CoverLetterResult } from "@/lib/writing/cover-letter";
import { COVER_LETTER_BUDGETS, type CoverLetterLength } from "@/lib/writing/cover-letter-length";
import { Button } from "@astryxdesign/core/Button";
import { TextInput } from "@astryxdesign/core/TextInput";
import { TextArea } from "@astryxdesign/core/TextArea";
import { Banner } from "@astryxdesign/core/Banner";
import { Badge } from "@astryxdesign/core/Badge";
import { Card } from "@astryxdesign/core/Card";
import { Spinner } from "@astryxdesign/core/Spinner";
import { Text } from "@astryxdesign/core/Text";
import { Heading } from "@astryxdesign/core/Heading";

interface CoverLetterViewProps {
  jobId: number;
  resumeText: string;
  jobText: string;
  jobTitle: string;
  company: string;
  materials: ContextMaterial[];
  onMaterialsChange: (materials: ContextMaterial[]) => void;
}

type Status = "idle" | "writing" | "checking" | "done" | "error";

function todayDisplay(): string {
  return new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
}

export function CoverLetterView({
  jobId,
  resumeText,
  jobText,
  jobTitle,
  company,
  materials,
  onMaterialsChange,
}: CoverLetterViewProps) {
  const saved = useMemo(() => (typeof window === "undefined" ? null : loadCoverLetter(jobId)), [jobId]);

  const [interests, setInterests] = useState(saved?.interests ?? "");
  const [letter, setLetter] = useState(saved?.letter ?? "");
  const resumeContact = useMemo(() => extractContact(resumeText), [resumeText]);
  const [contact, setContact] = useState<Contact>(() => saved?.contact ?? resumeContact);
  const [date, setDate] = useState(saved?.date ?? todayDisplay());
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [pdfTemplate, setPdfTemplate] = useState<ResumePdfTemplate>("classic");
  const [length, setLength] = useState<CoverLetterLength>("standard");
  const [trimCouldNotFit, setTrimCouldNotFit] = useState(false);
  const [extraBanned, setExtraBanned] = useState<string[]>([]);
  const [signOff, setSignOff] = useState("");
  useEffect(() => {
    let active = true;
    apiGet<{ voiceText: string; voiceEnabled: boolean; signOff: string }>("/api/candidate-docs")
      .then((profile) => {
        if (!active) return;
        setExtraBanned(voiceGuidance({ text: profile.voiceText, enabled: profile.voiceEnabled }).extraBanned);
        setSignOff(profile.signOff ?? "");
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);
  const prose = useMemo(() => lintProse(letter, { strict: true, extraBanned }), [letter, extraBanned]);
  const [assessText, setAssessText] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setAssessText(letter), 700);
    return () => clearTimeout(timer);
  }, [letter]);
  const quickAi = useMemo(() => detectAiAuthorship(assessText, "cover-letter"), [assessText]);
  const ai = useAiDetection(assessText.trim()
    ? { text: assessText, heuristic: quickAi, documentType: "cover-letter" }
    : null);
  const aiUpdating = letter !== assessText || ai.pending;
  useEffect(() => {
    const stored = loadResumePdfTemplate();
    queueMicrotask(() => setPdfTemplate(stored));
  }, []);
  const changePdfTemplate = (template: ResumePdfTemplate) => {
    setPdfTemplate(template);
    saveResumePdfTemplate(template);
  };
  const restored = saved !== null && saved.letter.trim().length > 0;

  useEffect(() => {
    saveCoverLetter(jobId, { letter, interests, contact, date });
  }, [jobId, letter, interests, contact, date]);

  const setField = (key: keyof Contact, value: string) =>
    setContact((prev) => ({ ...prev, [key]: value }));

  const requestBody = () => ({
    resumeText, jobText, jobTitle, company, interests,
    context: combinedContextText(materials), length,
  });

  const generate = async () => {
    setStatus("writing");
    setError("");
    setCopied(false);
    try {
      const draft = await apiSend<{ text: string }>("/api/cover-letter", "POST", { ...requestBody(), mode: "draft" });
      setStatus("checking");
      const result = await apiSend<CoverLetterResult>("/api/cover-letter", "POST", {
        ...requestBody(), mode: "check", currentText: draft.text,
      });
      setLetter(result.text);
      setTrimCouldNotFit(result.trimCouldNotFit);
      setStatus("done");
    } catch (err: unknown) {
      setError(errorMessage(err, "Something went wrong."));
      setStatus("error");
    }
  };

  const tighten = async () => {
    setStatus("checking");
    setError("");
    try {
      const result = await apiSend<CoverLetterResult>("/api/cover-letter", "POST", {
        ...requestBody(), mode: "check", currentText: letter, tighten: true,
      });
      setLetter(result.text);
      setTrimCouldNotFit(result.trimCouldNotFit);
      setStatus("done");
    } catch (err: unknown) {
      setError(errorMessage(err, "Something went wrong."));
      setStatus("error");
    }
  };

  const copy = async () => {
    await navigator.clipboard.writeText(coverLetterWithSignOff(letter, signOff));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const downloadPdf = () =>
    downloadCoverLetterPdf({ contact, body: letter, signOff, date, company }, pdfTemplate);

  const downloadMarkdown = () => {
    const header = [contact.name, [contact.address, contact.phone, contact.email, contact.website].filter(Boolean).join(" · "), date]
      .filter(Boolean)
      .join("\n\n");
    downloadText(`${documentFileBase("Cover Letter", contact.name, company)}.md`, `${header}\n\n${coverLetterWithSignOff(letter.trim(), signOff)}\n`);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {restored && <span className="text-sm text-emerald-700 dark:text-emerald-400">Restored saved draft</span>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <label className="flex items-center gap-1 text-sm">
            Letter length
            <select aria-label="Letter length" value={length} onChange={(event) => setLength(event.target.value as CoverLetterLength)}
              disabled={status === "writing" || status === "checking"}
              className="rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground">
              <option value="short">Short ({COVER_LETTER_BUDGETS.short} words)</option>
              <option value="standard">Standard ({COVER_LETTER_BUDGETS.standard} words)</option>
              <option value="detailed">Detailed ({COVER_LETTER_BUDGETS.detailed} words)</option>
            </select>
          </label>
          <Button
            label={status === "writing" ? "Writing…" : status === "checking" ? "Checking…" : letter ? "Regenerate" : "Generate"}
            variant="primary"
            size="sm"
            onClick={generate}
            isDisabled={status === "writing" || status === "checking" || !resumeText.trim() || !jobText.trim()}
          />
          <DownloadMenu onPdf={downloadPdf} onMarkdown={downloadMarkdown} isDisabled={!letter.trim()} template={pdfTemplate} onTemplateChange={changePdfTemplate} />
        </div>
      </div>

      <ContextMaterialsPanel materials={materials} onChange={onMaterialsChange} />

      <TextArea
        label="What interests you about this role? (optional)"
        value={interests}
        onChange={setInterests}
        rows={2}
        placeholder="e.g. I've wanted to work on consumer subscription products at scale…"
      />

      {status === "error" && (
        <Banner status="error" title={error} className="text-sm" />
      )}

      {(status === "writing" || status === "checking") && (
        <div className="mt-6 flex justify-center">
          <Spinner />
          <span className="ml-2 text-sm">{status === "writing" ? "Writing" : "Checking"}</span>
        </div>
      )}

      {letter && status !== "writing" && status !== "checking" && (
        <>
          <Card className="mt-6">
            <div className="mb-3 flex items-center justify-between">
              <Heading level={3}>Letter header</Heading>
              <Button
                label="Reset from resume"
                variant="ghost"
                size="sm"
                onClick={() => setContact(resumeContact)}
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <TextInput label="Full name" value={contact.name} onChange={(v) => setField("name", v)} placeholder="Your name" />
              <TextInput label="Address / location" value={contact.address} onChange={(v) => setField("address", v)} placeholder="San Francisco, CA" />
              <TextInput label="Email" value={contact.email} onChange={(v) => setField("email", v)} placeholder="you@email.com" />
              <TextInput label="Phone" value={contact.phone} onChange={(v) => setField("phone", v)} placeholder="(415) 555-0148" />
              <TextInput label="Website / portfolio" value={contact.website} onChange={(v) => setField("website", v)} placeholder="yoursite.com" />
              <TextInput label="Date" value={date} onChange={setDate} placeholder="June 16, 2026" />
            </div>
          </Card>

          <Card className="mt-4">
            <div className="flex items-center justify-between border-b border-border px-5 py-2.5">
              <Text type="supporting">Draft — edit as needed</Text>
              <div className="flex gap-2">
                <Button label="Tighten" variant="ghost" size="sm" onClick={tighten} />
                <Button
                  label={copied ? "Copied!" : "Copy"}
                  variant="ghost"
                  size="sm"
                  onClick={copy}
                />
                <DownloadMenu onPdf={downloadPdf} onMarkdown={downloadMarkdown} isDisabled={!letter.trim()} template={pdfTemplate} onTemplateChange={changePdfTemplate} />
              </div>
            </div>
            <div className="p-3">
              <DocumentField label="Cover letter body" value={letter} editing draft={letter} onDraftChange={(text) => { setLetter(text); setTrimCouldNotFit(false); }} autoFocus={false} />
              {signOff.trim() && <div aria-label="Sign-off" className="mt-4 whitespace-pre-wrap px-3 text-sm">{signOff.trim()}</div>}
              <div className="mt-2 text-sm text-muted-foreground">
                <div role="status" aria-label={`Cover letter AI signal: ${ai.data?.band ?? "checking"}${aiUpdating ? ", updating" : ""}`} className="mb-2">
                  <Badge
                    variant={!ai.data ? "neutral" : ai.data.band === "high" ? "error" : ai.data.band === "moderate" ? "warning" : "success"}
                    label={`AI signal: ${ai.data ? `${ai.data.band} (${ai.data.confidence}%)` : "checking…"}${aiUpdating ? " · updating…" : ai.source === "assessed" ? " · AI assessed" : " · quick check"}`}
                  />
                </div>
                {prose.wordCount} words · {prose.hits.length} tells
                {prose.hits.length > 0 && (
                  <details className="mt-1">
                    <summary>Show tells</summary>
                    <ul className="ml-5 list-disc">
                      {prose.hits.map((hit, index) => <li key={`${hit.id}-${hit.start}-${index}`}><q>{hit.text}</q>: {hit.hint}</li>)}
                    </ul>
                  </details>
                )}
                {trimCouldNotFit && <p>The full letter exceeds the selected budget; its closing paragraph was kept.</p>}
              </div>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
