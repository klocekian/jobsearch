import { NextResponse } from "next/server";
import { withUser } from "@/lib/api-auth";
import { deleteUserAIProvider } from "@/lib/db/ai-providers";
import { type AIProviderId, AI_PROVIDERS, checkUserAIProvider } from "@/lib/ai";

type Params = { params: Promise<{ provider: string }> };

export const DELETE = withUser<Params>(async (_request, userId, { params }) => {
  const { provider } = await params;
  if (!provider || !AI_PROVIDERS[provider as AIProviderId]) {
    return NextResponse.json({ error: "Invalid provider" }, { status: 400 });
  }

  await deleteUserAIProvider(userId, provider as AIProviderId);
  return NextResponse.json({ success: true });
});

/** Check the key with a tiny request and record whether it works. */
export const POST = withUser<Params>(async (_request, userId, { params }) => {
  const { provider } = await params;
  if (!provider || !AI_PROVIDERS[provider as AIProviderId]) {
    return NextResponse.json({ error: "Invalid provider" }, { status: 400 });
  }
  const error = await checkUserAIProvider(userId, provider as AIProviderId);
  if (error) return NextResponse.json({ error }, { status: 400 });
  return NextResponse.json({ success: true, message: `${AI_PROVIDERS[provider as AIProviderId].name} works.` });
});
