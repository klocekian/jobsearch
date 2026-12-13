import { NextResponse } from "next/server";
import { getProfileData, updateProfileData, upsertUser } from "@/lib/db/users";
import { setSession } from "@/lib/auth";
import { REVIEW_PROFILE, REVIEW_USER, reviewLoginEnabled, reviewPasswordMatches } from "@/lib/review-login";

export const runtime = "nodejs";

// Signs a Chrome Web Store reviewer in to the shared review account. See src/lib/review-login.ts.
export async function POST(request: Request) {
  if (!reviewLoginEnabled()) return new NextResponse(null, { status: 404 });

  const form = await request.formData().catch(() => null);
  const password = String(form?.get("password") ?? "");
  if (!reviewPasswordMatches(password)) {
    return NextResponse.redirect(new URL("/login/review?error=1", request.url), 303);
  }

  const user = await upsertUser(REVIEW_USER);
  const profile = await getProfileData(user.id);
  if (!profile?.first_name) await updateProfileData(user.id, JSON.stringify(REVIEW_PROFILE));
  await setSession(user.id);

  return NextResponse.redirect(new URL("/jobs", request.url), 303);
}
