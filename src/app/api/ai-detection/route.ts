import { NextResponse } from "next/server";
import { z } from "zod";
import { withUser } from "@/lib/api-auth";
import { aiErrorResponse, parseBody } from "@/lib/api-response";
import { assessAIAuthorship } from "@/lib/writing/ai-authorship";

export const runtime = "nodejs";

const RequestSchema = z.union([
  z.object({ resumeText: z.string().min(1).max(60_000) }),
  z.object({ coverLetterText: z.string().min(1).max(60_000) }),
]);

export const POST = withUser(async (request, userId) => {
  const body = await parseBody(request, RequestSchema);
  if (body.error) return body.error;
  try {
    return NextResponse.json("resumeText" in body.data
      ? await assessAIAuthorship(userId, body.data.resumeText, "resume")
      : await assessAIAuthorship(userId, body.data.coverLetterText, "cover-letter"));
  } catch (err: unknown) {
    return aiErrorResponse(err, "Failed to analyze.");
  }
});
