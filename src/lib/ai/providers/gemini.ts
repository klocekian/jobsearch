import { AIError } from "../errors";
import { jsonInstructions, parseStructured, postJson, sseTextStream } from "../http";
import type { GenerateTextOptions, ProviderAdapter } from "../types";

const BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

type Content = { role: string; parts: { text: string }[] };

/** Gemini's v1beta has no system role here, so instructions go in as an acknowledged first turn. */
function conversation(system: string | undefined, prompt: string, ack: string): Content[] {
  const contents: Content[] = [];
  if (system) {
    contents.push({ role: "user", parts: [{ text: system }] });
    contents.push({ role: "model", parts: [{ text: ack }] });
  }
  contents.push({ role: "user", parts: [{ text: prompt }] });
  return contents;
}

/**
 * The Flash models of the same tier, tried in turn when one is overloaded.
 * Google's free tier sets limits per model, and a newly released model is
 * often refused with "high demand" (503) while the previous one answers.
 * 3.6 is the default: on real fit checks (Dec 2026) its verdicts matched or
 * beat 3.8's, in about 17 seconds against about 110, and the free tier caps
 * 3.8 at 20 requests a day.
 * Lite models are left out: they are faster but not as careful.
 */
const FLASH_MODELS = ["gemini-3.6-flash", "gemini-3.8-flash"];
/**
 * How long the first model gets before the other one is tried. A fit check
 * usually answers in 15-25 seconds; now and then a request hangs for minutes.
 * The two waits together stay under the fit check's 300-second limit.
 */
const FIRST_MODEL_TIMEOUT_MS = 120_000;
const LAST_MODEL_TIMEOUT_MS = 150_000;

/** POST to the chosen model, then to the other Flash model if the first is busy or rate limited. */
async function postWithFallback(apiKey: string, model: string, method: string, body: unknown): Promise<{ res: Response; model: string }> {
  const models = FLASH_MODELS.includes(model) ? [model, ...FLASH_MODELS.filter((m) => m !== model)] : [model];
  let lastError: unknown;
  for (const [i, candidate] of models.entries()) {
    const last = i === models.length - 1;
    try {
      // One retry on the chosen model, then move on; the last model gets the full backoff.
      const res = await postJson("gemini", `${BASE_URL}/models/${candidate}:${method}key=${apiKey}`, body, {}, last ? 3 : 2, last ? LAST_MODEL_TIMEOUT_MS : FIRST_MODEL_TIMEOUT_MS);
      return { res, model: candidate };
    } catch (err) {
      lastError = err;
      const busy = err instanceof AIError && (err.kind === "unavailable" || err.kind === "rate_limit");
      if (!busy || last) throw err;
    }
  }
  throw lastError;
}

function textOf(event: unknown): string | undefined {
  return (event as { candidates?: { content?: { parts?: { text?: string }[] } }[] }).candidates?.[0]?.content?.parts?.[0]?.text;
}

function textRequest(options: GenerateTextOptions) {
  return {
    contents: conversation(
      options.system && `System Instructions:\n${options.system}`,
      options.prompt,
      "Understood. I will follow these instructions.",
    ),
    generationConfig: { maxOutputTokens: Math.min(options.maxTokens ?? 4096, 8192) },
  };
}

export const geminiAdapter: ProviderAdapter = {
  async testKey(apiKey) {
    try {
      return (await fetch(`${BASE_URL}/models?key=${apiKey}`)).ok;
    } catch {
      return false;
    }
  },

  async streamText(apiKey, options) {
    const { res } = await postWithFallback(apiKey, options.model, "streamGenerateContent?alt=sse&", textRequest(options));
    return sseTextStream(res, textOf);
  },

  async generateStructured(apiKey, options) {
    const system = (options.system ? options.system + "\n\n" : "") + `IMPORTANT: ${jsonInstructions(options.schema)}`;
    const { res, model } = await postWithFallback(apiKey, options.model, "generateContent?", {
      contents: conversation(system, options.prompt, "Understood. I will respond with valid JSON matching the schema."),
      generationConfig: { responseMimeType: "application/json", maxOutputTokens: options.maxTokens ?? 8192 },
    });
    const rawText = textOf(await res.json()) ?? "{}";
    return { data: parseStructured("gemini", rawText, options), model };
  },
};
