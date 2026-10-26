import { NextResponse } from "next/server";
import { withUser } from "@/lib/api-auth";
import { aiErrorResponse, parseBody } from "@/lib/api-response";
import { getVoiceProfile } from "@/lib/writing/voice-profile-store";
import { CoverLetterInputSchema, aiCoverLetterModel, checkCoverLetter, coverLetterPrompt, generateCoverLetter } from "@/lib/writing/cover-letter";

export const runtime = "nodejs";

export const POST = withUser(async (request, userId) => {
  const body = await parseBody(request, CoverLetterInputSchema);
  if (body.error) return body.error;
  const input = body.data;
  const voice = await getVoiceProfile(userId);
  const model = (options: Parameters<typeof aiCoverLetterModel>[1]) => aiCoverLetterModel(userId, options);
  try {
    if (input.mode === "draft") {
      return NextResponse.json({ text: await model(coverLetterPrompt(input, voice)) });
    }
    if (input.mode === "check") {
      if (!input.currentText?.trim()) {
        return NextResponse.json({ error: "A letter is required to check." }, { status: 400 });
      }
      return NextResponse.json(await checkCoverLetter(input.currentText, input.length, model, input.tighten, input, voice));
    }
    return NextResponse.json(await generateCoverLetter(input, model, voice));
  } catch (err: unknown) {
    return aiErrorResponse(err, "Failed to generate the cover letter.");
  }
});
