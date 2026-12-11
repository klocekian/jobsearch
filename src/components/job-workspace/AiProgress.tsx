"use client";

import { useEffect, useState } from "react";
import { Spinner } from "@/components/ui/Spinner";
import { Text } from "@/components/ui/Text";
import { apiGet } from "@/lib/api-client";
import type { UserAIStatus } from "@/lib/ai";

/** The fit check's server limit (maxDuration on /api/fitness-check). */
const LIMIT_SECONDS = 300;
/** After this long, say the run is slower than usual. */
const SLOW_SECONDS = 120;

function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** The provider AI requests go to now, as the sidebar names it ("Gemini"). */
function useProviderName(): string | null {
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    apiGet<{ user?: { aiStatus?: UserAIStatus } | null }>("/api/auth/me")
      .then((d) => { if (active) setName(d.user?.aiStatus?.providerName ?? null); })
      .catch(() => {});
    return () => { active = false; };
  }, []);
  return name;
}

/**
 * A running AI fit check: who it's waiting on and for how long, so a slow
 * answer doesn't look like a stuck button. Mount it only while the run lasts.
 */
export function AiProgress({ startedAt }: { startedAt: number }) {
  const provider = useProviderName();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const seconds = Math.max(0, Math.floor((now - startedAt) / 1000));

  return (
    <div className="flex items-start gap-3 py-6">
      <Spinner label="Checking fit" />
      <div>
        <Text display="block">
          Checking fit with {provider ?? "AI"} · <span className="tabular-nums">{clock(seconds)}</span>
        </Text>
        <Text type="supporting" color="secondary" display="block">
          {seconds < SLOW_SECONDS
            ? "This usually takes under a minute, and can take two."
            : `Taking longer than usual. It stops at ${clock(LIMIT_SECONDS)} if ${provider ?? "the AI provider"} hasn't answered.`}
        </Text>
      </div>
    </div>
  );
}
