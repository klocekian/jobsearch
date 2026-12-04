"use client";

import { Banner } from "@/components/ui/Banner";
import { Button } from "@/components/ui/Button";

/** Shown when a "with AI" run finds no AI provider connected: where to connect one, and the fallback. */
export function ConnectAiBanner() {
  return (
    <Banner
      status="info"
      title="Connect an AI provider to run the full fit check."
      description='The fit check with AI reads the posting against your profile and gaps. Until you connect Claude, Gemini, Grok or Mistral, turn off "with AI" to get the rule-based score.'
      endContent={<Button label="Connect AI" variant="primary" size="sm" href="/profile?tab=ai" />}
    />
  );
}
