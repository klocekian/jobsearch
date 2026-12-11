import type { ReactNode } from "react";
import { Tooltip } from "@/components/ui/Tooltip";

const SQUARES = 10;
// Width of the strip: ten 4px squares with 1px between them. The header's scale ends use it too.
const STRIP_WIDTH = SQUARES * 4 + (SQUARES - 1);

/**
 * A word-sized score graphic: ten squares filled to the score's level, with the
 * number beside it. One color for every score, so it needs no key; the exact
 * meaning goes in the hover.
 */
export function ScoreStrip({ value, max, hover }: { value: number; max: number; hover?: ReactNode }) {
  const filled = Math.round((Math.max(0, Math.min(value, max)) / max) * SQUARES);
  return (
    <Tooltip content={hover ?? `${value} out of ${max}`}>
      <span className="inline-flex items-center gap-1.5" aria-label={`${value} out of ${max}`}>
        <span className="flex gap-px" aria-hidden="true">
          {Array.from({ length: SQUARES }, (_, i) => (
            <span
              key={i}
              className="h-2 w-1 rounded-[1px]"
              style={{ backgroundColor: i < filled ? "var(--color-text-strong)" : "var(--color-border-strong, #cbd5e1)" }}
            />
          ))}
        </span>
        <span className="text-[12px] tabular-nums text-primary">{value}</span>
      </span>
    </Tooltip>
  );
}

/** A column header for a ScoreStrip column: the name, with the scale's two ends written under it like an axis. */
export function ScoreHeader({ label }: { label: string }) {
  return (
    <span className="inline-flex flex-col items-start leading-tight">
      <span>{label}</span>
      <span aria-hidden="true" className="flex justify-between text-[9px] font-normal normal-case text-secondary" style={{ width: STRIP_WIDTH }}>
        <span>low</span>
        <span>high</span>
      </span>
    </span>
  );
}
