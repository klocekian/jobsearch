import type { z } from "zod";

export type AIProviderId = "claude" | "gemini" | "grok" | "mistral";

export interface AIProviderMetadata {
  id: AIProviderId;
  name: string;
  badgeName: string;
  defaultModel: string;
  availableModels: string[];
  placeholder: string;
  helpUrl: string;
  description: string;
  /** Whether API requests can run without paying: "Free tier" or "Paid". */
  cost: "Free tier" | "Paid";
  /** One sentence: what API requests cost and how to pay for them. */
  costNote: string;
}

export const AI_PROVIDERS: Record<AIProviderId, AIProviderMetadata> = {
  claude: {
    id: "claude",
    name: "Anthropic Claude",
    badgeName: "Claude",
    // The 3.x models listed here before were retired by Feb 2026 and now fail.
    defaultModel: "claude-sonnet-5",
    availableModels: ["claude-opus-5", "claude-sonnet-5", "claude-haiku-4-5"],
    placeholder: "sk-ant-api03-...",
    helpUrl: "https://console.anthropic.com/settings/keys",
    description: "Industry-leading reasoning, tailored cover letters, and deep resume match analysis.",
    cost: "Paid",
    costNote: "Requests are paid from credits you buy in the Anthropic Console, under Billing.",
  },
  gemini: {
    id: "gemini",
    name: "Google Gemini",
    badgeName: "Gemini",
    // 2.0 and 1.5 are shut down (checked against Google's model list, Oct 2026).
    // 3.6 rather than 3.8: as careful on fit checks, and several times faster on the free tier.
    defaultModel: "gemini-3.6-flash",
    availableModels: ["gemini-3.6-flash", "gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-2.5-pro"],
    placeholder: "AIzaSy...",
    helpUrl: "https://aistudio.google.com/app/apikey",
    description: "Fast, powerful multi-turn reasoning and parsing.",
    cost: "Free tier",
    costNote: "Free with no card, up to Google's daily limits; Google may use free-tier requests to improve its products.",
  },
  grok: {
    id: "grok",
    name: "xAI Grok",
    badgeName: "Grok",
    // grok-2 and grok-beta are no longer in xAI's model list (Oct 2026).
    defaultModel: "grok-4.7",
    availableModels: ["grok-4.7", "grok-4.6", "grok-4.3"],
    placeholder: "xai-...",
    helpUrl: "https://console.x.ai/",
    description: "Direct, concise writing and high-speed extraction.",
    cost: "Paid",
    costNote: "Requests are paid from credits you buy in the xAI console.",
  },
  mistral: {
    id: "mistral",
    name: "Mistral AI",
    badgeName: "Mistral",
    // The open-* models are retired. The -latest aliases follow each tier's
    // current release, so this list doesn't go stale the same way.
    defaultModel: "mistral-medium-latest",
    availableModels: ["mistral-medium-latest", "mistral-small-latest", "mistral-large-latest"],
    placeholder: "...",
    helpUrl: "https://console.mistral.ai/api-keys/",
    description: "Efficient European open-weights intelligence and strong structured outputs.",
    cost: "Paid",
    costNote: "Mistral's free plan doesn't include the API: choose the Pro plan, or buy credits and turn on pay-as-you-go at admin.mistral.ai/subscription.",
  },
};

export interface GenerateTextOptions {
  system?: string;
  prompt: string;
  maxTokens?: number;
  model?: string;
  /** Label for provider usage logs. */
  callLabel?: string;
}

export interface StreamTextOptions extends GenerateTextOptions {
  /** Honor the caller's output cap even for providers with a larger default floor. */
  strictMaxTokens?: boolean;
  /** Called when a streamed answer ends at its output cap. */
  onMaxTokens?: () => void;
}

export interface GenerateStructuredOptions<T> extends GenerateTextOptions {
  schema: z.ZodType<T>;
  schemaName?: string;
  /** Static user-message text before prompt; Claude may cache this prefix. */
  cachePrefix?: string;
  /** Disable Claude thinking for this structured call; other providers ignore it. */
  thinking?: "off";
  /**
   * Repair a raw JSON answer before validation — field aliases a model tends
   * to invent for this schema. Only runs for providers without native
   * structured output (Claude's answers already match the schema).
   */
  normalize?: (raw: unknown) => unknown;
}

export interface AIUsage {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens: number;
  cache_read_input_tokens: number;
}

export interface ResolvedAICredentials {
  provider: AIProviderId;
  apiKey: string;
  model: string;
}

/** What each provider implements. `options.model` is already resolved when these are called. */
export interface ProviderAdapter {
  testKey(apiKey: string): Promise<boolean>;
  streamText(apiKey: string, options: StreamTextOptions & { model: string }): Promise<ReadableStream<Uint8Array>>;
  generateStructured<T>(apiKey: string, options: GenerateStructuredOptions<T> & { model: string }): Promise<{ data: T; model: string; usage?: AIUsage }>;
}
