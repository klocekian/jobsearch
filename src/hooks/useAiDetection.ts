import { useEffect, useState } from "react";
import { apiSend } from "@/lib/api-client";
import { loadAiDetection, saveAiDetection } from "@/lib/storage";
import type { AiDetection } from "@/lib/analysis/types";
import type { AiDetectionState } from "@/components/MatchReportView";

export function pickAiDetection({ assessed, cached, previousAssessed, heuristic, pending }: {
  assessed: AiDetection | null;
  cached: AiDetection | null;
  previousAssessed: AiDetection | null;
  heuristic: AiDetection;
  pending: boolean;
}): AiDetectionState {
  const current = assessed ?? cached;
  if (current) return { status: "done", data: current, source: "assessed", pending: false };
  if (pending && previousAssessed) return { status: "done", data: previousAssessed, source: "assessed", pending: true };
  return { status: "done", data: heuristic, source: "quick", pending };
}

/** AI assessment for the current text, with the last assessment held during updates. */
export function useAiDetection(input: { text: string; heuristic: AiDetection; documentType: "resume" | "cover-letter" } | null): AiDetectionState {
  const [lastAssessed, setLastAssessed] = useState<{ key: string; data: AiDetection } | null>(null);
  const [request, setRequest] = useState<{ key: string; status: "pending" | "done" | "failed" } | null>(null);
  const text = input?.text;
  const key = input ? `${input.documentType}:${input.text}` : undefined;
  const cached = input?.documentType === "resume" && text !== undefined && typeof window !== "undefined" ? loadAiDetection(text) : null;

  useEffect(() => {
    if (text === undefined || key === undefined) return;
    let active = true;
    const stored = input?.documentType === "resume" ? loadAiDetection(text) : null;
    if (stored) {
      queueMicrotask(() => {
        if (active) setLastAssessed({ key, data: stored });
      });
      return () => { active = false; };
    }

    queueMicrotask(() => {
      if (active) setRequest({ key, status: "pending" });
    });
    apiSend<{ confidence?: number; band?: string; patterns?: unknown }>("/api/ai-detection", "POST", input?.documentType === "resume" ? { resumeText: text } : { coverLetterText: text })
      .then((d) => {
        if (!active) return;
        if (d && typeof d.confidence === "number" && Array.isArray(d.patterns)) {
          const det = d as unknown as AiDetection;
          if (input?.documentType === "resume") saveAiDetection(text, det);
          setLastAssessed({ key, data: det });
          setRequest({ key, status: "done" });
        } else {
          setRequest({ key, status: "failed" });
        }
      })
      .catch(() => {
        if (active) setRequest({ key, status: "failed" });
      });
    return () => {
      active = false;
    };
  }, [key, text, input?.documentType]);

  if (!input) return { status: "loading", data: null, pending: false };
  return pickAiDetection({
    assessed: lastAssessed?.key === key ? lastAssessed?.data ?? null : null,
    cached,
    previousAssessed: lastAssessed?.key !== key ? lastAssessed?.data ?? null : null,
    heuristic: input.heuristic,
    pending: !cached && (request?.key !== key || request?.status === "pending"),
  });
}
