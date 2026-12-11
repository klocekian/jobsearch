import { NextResponse } from "next/server";
import { z } from "zod";
import { parseBody } from "@/lib/api-response";
import { withUser } from "@/lib/api-auth";
import { getUserById } from "@/lib/db/users";
import { upsertUserAIProvider } from "@/lib/db/ai-providers";
import { AI_PROVIDERS, AIError, type AIProviderId, listUserAIProviders, supportedModel, testProviderKey } from "@/lib/ai";

export const GET = withUser(async (_request, userId) => {
  const user = await getUserById(userId);
  const stored = user ? await listUserAIProviders(user) : [];
  const storedMap = new Map(stored.map((p) => [p.provider, p]));

  const providers = (Object.keys(AI_PROVIDERS) as AIProviderId[]).map((id) => {
    const meta = AI_PROVIDERS[id];
    const item = storedMap.get(id);
    const key = item?.api_key ?? "";
    const maskedKey = key
      ? key.length > 8
        ? `${key.slice(0, 4)}...${key.slice(-4)}`
        : "••••••••"
      : null;

    return {
      id,
      name: meta.name,
      badgeName: meta.badgeName,
      description: meta.description,
      cost: meta.cost,
      costNote: meta.costNote,
      defaultModel: meta.defaultModel,
      availableModels: meta.availableModels,
      helpUrl: meta.helpUrl,
      placeholder: meta.placeholder,
      isConfigured: !!key,
      isActive: item?.is_active === 1,
      model: supportedModel(id, item?.model),
      maskedKey,
      // Why the key last failed on a request, until it works again.
      error: item?.last_error ?? null,
      errorKind: item?.last_error_kind ?? null,
      errorAt: item?.last_error_at ?? null,
    };
  });

  return NextResponse.json({ providers });
});

const ConnectSchema = z.object({
  provider: z.enum(Object.keys(AI_PROVIDERS) as [AIProviderId, ...AIProviderId[]]),
  apiKey: z.string().trim().min(1, "API key is required").max(500),
  model: z.string().max(100).optional(),
  isActive: z.boolean().optional(),
});

export const POST = withUser(async (request, userId) => {
  const body = await parseBody(request, ConnectSchema);
  if (body.error) return body.error;
  const { provider, apiKey, model, isActive } = body.data;

  try {
    // Verify key with provider API
    // A key that works but can't run requests (no plan) throws with the reason.
    const isValid = await testProviderKey(provider, apiKey).catch((err) => {
      if (err instanceof AIError) return err;
      throw err;
    });
    if (isValid instanceof AIError) return NextResponse.json({ error: isValid.message }, { status: 400 });
    if (!isValid) {
      return NextResponse.json(
        { error: `Could not validate ${AI_PROVIDERS[provider].name} key. Please check that the key is correct and active.` },
        { status: 400 },
      );
    }

    await upsertUserAIProvider({
      userId,
      provider,
      apiKey,
      model: supportedModel(provider, model),
      isActive,
    });

    return NextResponse.json({ success: true, message: `${AI_PROVIDERS[provider].name} connected successfully!` });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to save AI provider";
    return NextResponse.json({ error: message }, { status: 500 });
  }
});
