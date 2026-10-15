import { useEffect, useState } from "react";
import { apiSend } from "@/lib/api-client";
import { loadAiDetection, saveAiDetection } from "@/lib/storage";
import type { AiDetection, MatchReport } from "@/lib/analysis/types";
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
export function useAiDetection(analyzed: { report: MatchReport; resumeText: string } | null): AiDetectionState {
  const [lastAssessed, setLastAssessed] = useState<{ text: string; data: AiDetection } | null>(null);
  const [request, setRequest] = useState<{ text: string; status: "pending" | "done" | "failed" } | null>(null);
  const text = analyzed?.resumeText;
  const cached = text !== undefined && typeof window !== "undefined" ? loadAiDetection(text) : null;

  useEffect(() => {
    if (text === undefined) return;
    let active = true;
    const stored = loadAiDetection(text);
    if (stored) {
      queueMicrotask(() => {
        if (active) setLastAssessed({ text, data: stored });
      });
      return () => { active = false; };
    }

    queueMicrotask(() => {
      if (active) setRequest({ text, status: "pending" });
    });
    apiSend<{ confidence?: number; band?: string; patterns?: unknown }>("/api/ai-detection", "POST", { resumeText: text })
      .then((d) => {
        if (!active) return;
        if (d && typeof d.confidence === "number" && Array.isArray(d.patterns)) {
          const det = d as unknown as AiDetection;
          saveAiDetection(text, det);
          setLastAssessed({ text, data: det });
          setRequest({ text, status: "done" });
        } else {
          setRequest({ text, status: "failed" });
        }
      })
      .catch(() => {
        if (active) setRequest({ text, status: "failed" });
      });
    return () => {
      active = false;
    };
  }, [text]);

  if (!analyzed) return { status: "loading", data: null, pending: false };
  return pickAiDetection({
    assessed: lastAssessed?.text === text ? lastAssessed?.data ?? null : null,
    cached,
    previousAssessed: lastAssessed?.text !== text ? lastAssessed?.data ?? null : null,
    heuristic: analyzed.report.aiDetection,
    pending: !cached && (request?.text !== text || request?.status === "pending"),
  });
}
