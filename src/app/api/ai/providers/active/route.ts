import { NextResponse } from "next/server";
import { withUser } from "@/lib/api-auth";
import { getUserAIProviders, setActiveAIProvider } from "@/lib/db/ai-providers";
import { type AIProviderId, AI_PROVIDERS, checkUserAIProvider, isAccountFailure } from "@/lib/ai";

export const POST = withUser(async (request, userId) => {
  try {
    const body = await request.json();
    const { provider } = body as { provider: AIProviderId };

    if (!provider || !AI_PROVIDERS[provider]) {
      return NextResponse.json({ error: "Invalid provider" }, { status: 400 });
    }

    // A key known to be failing is checked first, so it isn't made active only to fail again.
    const row = (await getUserAIProviders(userId)).find((p) => p.provider === provider);
    if (row && isAccountFailure(row.last_error_kind)) {
      const error = await checkUserAIProvider(userId, provider);
      if (error) return NextResponse.json({ error }, { status: 400 });
    }

    await setActiveAIProvider(userId, provider);
    return NextResponse.json({ success: true, message: `Active provider set to ${AI_PROVIDERS[provider].name}` });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to set active provider";
    return NextResponse.json({ error: message }, { status: 500 });
  }
});
