import { getUserAIProviders, setActiveAIProvider, setAIProviderError, type UserAIProviderRow } from "@/lib/db/ai-providers";
import { getUserById, type UserRow } from "@/lib/db/users";
import { freshUserToken, getGlobalToken } from "@/lib/anthropic";
import type {
  AIProviderId,
  AIUsage,
  GenerateStructuredOptions,
  GenerateTextOptions,
  ProviderAdapter,
  ResolvedAICredentials,
  StreamTextOptions,
} from "./types";
import { AI_PROVIDERS } from "./types";
import { AIError, type AIErrorKind } from "./errors";
import { RateLimitError, spend } from "@/lib/rate-limit";
import { claudeAdapter } from "./providers/claude";
import { geminiAdapter } from "./providers/gemini";
import { grokAdapter, mistralAdapter } from "./providers/openai-compatible";
import { REVIEW_USER, reviewLoginEnabled } from "@/lib/review-login";

export * from "./types";
export { AIError, aiErrorStatus, type AIErrorKind } from "./errors";

const ADAPTERS: Record<AIProviderId, ProviderAdapter> = {
  claude: claudeAdapter,
  gemini: geminiAdapter,
  grok: grokAdapter,
  mistral: mistralAdapter,
};

export function testProviderKey(provider: AIProviderId, apiKey: string): Promise<boolean> {
  return ADAPTERS[provider]?.testKey(apiKey) ?? Promise.resolve(false);
}

/**
 * The user's connected providers, including a Claude token saved on the user
 * row before the providers table existed. That legacy entry has id 0 and is
 * active only when nothing else is configured.
 */
export async function listUserAIProviders(user: UserRow): Promise<UserAIProviderRow[]> {
  const stored = await getUserAIProviders(user.id);
  if (!user.anthropic_token || stored.some((p) => p.provider === "claude")) return stored;
  return [
    ...stored,
    {
      id: 0,
      user_id: user.id,
      provider: "claude",
      api_key: user.anthropic_token,
      model: AI_PROVIDERS.claude.defaultModel,
      is_active: stored.length === 0 ? 1 : 0,
      last_error: null,
      last_error_kind: null,
      last_error_at: null,
      created_at: "",
      updated_at: "",
    },
  ];
}

function activeOf(providers: UserAIProviderRow[]): UserAIProviderRow | undefined {
  return providers.find((p) => p.is_active === 1) ?? providers[0];
}

/**
 * Failures that mean the key or its account can't run requests until the user
 * fixes something (a rejected key, no plan or credit). These are recorded on
 * the provider and shown in Settings, and the next connected provider is tried.
 */
const ACCOUNT_FAILURES: AIErrorKind[] = ["auth", "billing"];
/** Failures where another provider may well succeed right now, but nothing needs fixing. */
const PASSING_FAILURES: AIErrorKind[] = ["rate_limit", "unavailable"];

export function isAccountFailure(kind: string | null | undefined): boolean {
  return !!kind && (ACCOUNT_FAILURES as string[]).includes(kind);
}

/**
 * The user's providers in the order to try them: the active one, then the
 * other connected ones, with any whose last request failed on the account
 * moved to the end (they are still tried, in case the user fixed it).
 */
function inTryOrder(providers: UserAIProviderRow[]): UserAIProviderRow[] {
  const active = activeOf(providers);
  const ordered = active ? [active, ...providers.filter((p) => p !== active)] : providers;
  return [...ordered.filter((p) => !isAccountFailure(p.last_error_kind)), ...ordered.filter((p) => isAccountFailure(p.last_error_kind))];
}

/** The first provider that isn't known to be failing; what will actually answer. */
function workingOf(providers: UserAIProviderRow[]): UserAIProviderRow | undefined {
  return providers.length ? inTryOrder(providers).find((p) => !isAccountFailure(p.last_error_kind)) : undefined;
}

/** A stored model the provider no longer offers (e.g. a retired Claude 3.x) falls back to the current default. */
export function supportedModel(provider: AIProviderId, model: string | null | undefined): string {
  const meta = AI_PROVIDERS[provider];
  return model && meta.availableModels.includes(model) ? model : meta.defaultModel;
}

/**
 * Whether this user may fall back to the server's own AI keys. Those are billed
 * to whoever runs the server and anyone with a Google account can sign in, so
 * in production only the emails in SERVER_AI_EMAILS (comma-separated) get them;
 * everyone else connects their own provider. Unset outside production means
 * everyone, so local development keeps working with keys from .env.local.
 * The Chrome Web Store review account also gets them while its sign-in is on.
 */
export function mayUseServerAI(email: string | null | undefined): boolean {
  if (email && reviewLoginEnabled() && email.toLowerCase() === REVIEW_USER.email) return true;
  const allowed = process.env.SERVER_AI_EMAILS;
  if (!allowed) return process.env.NODE_ENV !== "production";
  if (!email) return false;
  return allowed.split(/[\s,]+/).some((e) => e && e.toLowerCase() === email.toLowerCase());
}

/** The first provider the server has a key for, without resolving the key (no token refresh). */
function serverProvider(): AIProviderId | null {
  const env = process.env;
  if (env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_API_KEY || env.ANTHROPIC_REFRESH_TOKEN) return "claude";
  if (env.GEMINI_API_KEY) return "gemini";
  if (env.GROK_API_KEY || env.XAI_API_KEY) return "grok";
  if (env.MISTRAL_API_KEY) return "mistral";
  return null;
}

/** Server keys, in order, for an allowlisted user with nothing connected. */
async function serverCredentials(): Promise<ResolvedAICredentials | null> {
  const claude = (await getGlobalToken().catch(() => null)) || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_API_KEY;
  const keys: [AIProviderId, string | undefined][] = [
    ["claude", claude],
    ["gemini", process.env.GEMINI_API_KEY],
    ["grok", process.env.GROK_API_KEY || process.env.XAI_API_KEY],
    ["mistral", process.env.MISTRAL_API_KEY],
  ];
  const found = keys.find(([, key]) => key);
  return found ? { provider: found[0], apiKey: found[1]!, model: AI_PROVIDERS[found[0]].defaultModel } : null;
}

interface Candidate extends ResolvedAICredentials {
  /** The stored provider row; absent for the server's own keys. */
  row?: UserAIProviderRow;
}

/** Everything to try for this user, in order: their providers, then the server's keys if they're allowed them. */
async function candidatesFor(userId: number | null): Promise<Candidate[]> {
  const user = userId != null ? await getUserById(userId) : undefined;
  const own: Candidate[] = [];
  for (const row of user ? inTryOrder(await listUserAIProviders(user)) : []) {
    if (!row.api_key) continue;
    // The legacy token may be an OAuth token that needs refreshing first.
    const apiKey = row.id === 0 ? (await freshUserToken(user!).catch(() => null)) || row.api_key : row.api_key;
    own.push({ provider: row.provider, apiKey, model: supportedModel(row.provider, row.model), row });
  }
  const server = mayUseServerAI(user?.email) ? await serverCredentials() : null;
  const all = server ? [...own, server] : own;
  if (all.length) return all;
  throw new AIError("no_provider", "No AI provider connected. Go to Settings > AI & connectors to connect Claude, Gemini, Grok, or Mistral.");
}

/** Which provider, key and model will be tried first. */
export async function resolveAICredentials(userId: number | null): Promise<ResolvedAICredentials> {
  const [first] = await candidatesFor(userId);
  return { provider: first.provider, apiKey: first.apiKey, model: first.model };
}

/**
 * Run `call` against each candidate until one answers. A key that fails on its
 * account is recorded so Settings can say what is wrong; if the user's active
 * provider failed that way and another of theirs answered, that one becomes
 * active, so the next request goes straight to it.
 */
async function withCandidates<R>(
  userId: number | null,
  options: GenerateTextOptions,
  call: (adapter: ProviderAdapter, apiKey: string, model: string) => Promise<R>,
): Promise<R & { provider: AIProviderId; model: string }> {
  const candidates = await candidatesFor(userId);
  // Counted once per request, and only once there's a provider to call.
  await spend(userId, "ai").catch((err) => {
    throw err instanceof RateLimitError ? new AIError("rate_limit", err.message, candidates[0].provider) : err;
  });

  const errors: AIError[] = [];
  let activeFailed = false;
  for (const c of candidates) {
    const model = options.model ? supportedModel(c.provider, options.model) : c.model;
    try {
      const result = await call(ADAPTERS[c.provider], c.apiKey, model);
      if (userId != null && c.row) {
        if (c.row.last_error) await setAIProviderError(userId, c.provider, null);
        if (activeFailed && c.row.id !== 0) await setActiveAIProvider(userId, c.provider);
      }
      return { model, ...result, provider: c.provider };
    } catch (err) {
      if (!(err instanceof AIError)) throw err;
      errors.push(err);
      if (isAccountFailure(err.kind)) {
        if (userId != null && c.row && c.row.id !== 0) await setAIProviderError(userId, c.provider, { kind: err.kind, message: err.message });
        if (c.row?.is_active === 1) activeFailed = true;
      } else if (!(PASSING_FAILURES as string[]).includes(err.kind)) {
        throw err;
      }
    }
  }
  // Nothing answered: report the first failure, which is the user's chosen provider.
  throw errors[0];
}

export async function streamText(
  userId: number | null,
  options: StreamTextOptions,
): Promise<{ stream: ReadableStream<Uint8Array>; provider: AIProviderId; model: string }> {
  return withCandidates(userId, options, async (adapter, apiKey, model) => ({ stream: await adapter.streamText(apiKey, { ...options, model }) }));
}

export async function generateStructured<T>(
  userId: number | null,
  options: GenerateStructuredOptions<T>,
): Promise<{ data: T; model: string; provider: AIProviderId; usage?: AIUsage }> {
  return withCandidates(userId, options, (adapter, apiKey, model) => {
    // Only Claude caches the prefix separately; every other provider gets it as plain prompt text.
    const providerOptions = adapter === claudeAdapter || !options.cachePrefix
      ? options
      : { ...options, prompt: options.cachePrefix + options.prompt, cachePrefix: undefined };
    return adapter.generateStructured(apiKey, { ...providerOptions, model });
  });
}

/**
 * Check a connected provider's key with a tiny request and record the result.
 * Returns the reason it fails, or null when it works.
 */
export async function checkUserAIProvider(userId: number, provider: AIProviderId): Promise<string | null> {
  const user = await getUserById(userId);
  const row = user ? (await listUserAIProviders(user)).find((p) => p.provider === provider) : undefined;
  if (!row?.api_key) return `${AI_PROVIDERS[provider].name} isn't connected.`;
  let failure: AIError | null = null;
  try {
    if (!(await testProviderKey(provider, row.api_key))) {
      failure = new AIError("auth", `${AI_PROVIDERS[provider].name} rejected the API key. Update it with a new key.`, provider);
    }
  } catch (err) {
    if (!(err instanceof AIError)) throw err;
    failure = err;
  }
  if (row.id !== 0) await setAIProviderError(userId, provider, failure && { kind: failure.kind, message: failure.message });
  return failure?.message ?? null;
}

export interface UserAIStatus {
  connected: boolean;
  activeProvider: AIProviderId | null;
  providerName: string | null;
  configuredCount: number;
  /** "server" when AI works only through the server's keys (an allowlisted user with nothing connected). */
  source?: "own" | "server";
  /** Every connected provider's key is failing, so AI requests won't work until one is fixed. */
  failing?: boolean;
}

export async function getUserAIStatus(userId: number | null): Promise<UserAIStatus> {
  const user = userId != null ? await getUserById(userId) : undefined;
  const providers = user ? await listUserAIProviders(user) : [];
  const working = workingOf(providers);
  if (working) {
    return {
      connected: true,
      activeProvider: working.provider,
      providerName: AI_PROVIDERS[working.provider]?.badgeName ?? working.provider,
      configuredCount: providers.length,
      source: "own",
    };
  }
  const server = user && mayUseServerAI(user.email) ? serverProvider() : null;
  if (server) {
    return { connected: true, activeProvider: server, providerName: AI_PROVIDERS[server].badgeName, configuredCount: providers.length, source: "server" };
  }
  const active = activeOf(providers);
  if (active) {
    return {
      connected: false,
      activeProvider: active.provider,
      providerName: AI_PROVIDERS[active.provider]?.badgeName ?? active.provider,
      configuredCount: providers.length,
      source: "own",
      failing: true,
    };
  }
  return { connected: false, activeProvider: null, providerName: null, configuredCount: 0 };
}
