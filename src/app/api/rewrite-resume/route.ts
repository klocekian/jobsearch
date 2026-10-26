import { streamText, type StreamTextOptions } from "@/lib/ai";
import { withUser } from "@/lib/api-auth";
import { aiErrorResponse, parseBody, textStreamResponse } from "@/lib/api-response";
import { getVoiceProfile } from "@/lib/writing/voice-profile-store";
import { RewriteInputSchema, aiResumeRewriteModel, checkResumeRewrite, generateResumeRewrite, resumeRewritePrompt } from "@/lib/writing/rewrite-resume";

export const runtime = "nodejs";

export const POST = withUser(async (request, userId) => {
  const body = await parseBody(request, RewriteInputSchema);
  if (body.error) return body.error;
  try {
    const voice = await getVoiceProfile(userId);
    if (body.data.mode === "draft") {
      const { stream } = await streamText(userId, { callLabel: "resume_rewrite", ...resumeRewritePrompt(body.data, voice) });
      return textStreamResponse(stream);
    }
    if (body.data.mode === "check" && !body.data.currentText?.trim()) {
      return Response.json({ error: "currentText is required for check mode." }, { status: 400 });
    }
    const model = (options: StreamTextOptions) => aiResumeRewriteModel(userId, options);
    let checkFallback = false;
    const text = body.data.mode === "check"
      ? await checkResumeRewrite(body.data.currentText!, body.data, model, voice, () => { checkFallback = true; })
      : await generateResumeRewrite(body.data, model, voice);
    if (checkFallback) return new Response(text, { headers: { "Content-Type": "text/plain; charset=utf-8", "X-Rewrite-Check": "draft" } });
    return textStreamResponse(new Response(text).body!);
  } catch (err: unknown) {
    return aiErrorResponse(err, "Failed to rewrite the resume.");
  }
});
