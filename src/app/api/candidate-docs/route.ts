import { NextResponse } from "next/server";
import { z } from "zod";
import { withUser } from "@/lib/api-auth";
import {
  getCandidateProfiles,
  listCandidateDocs,
  upsertCandidateDoc,
} from "@/lib/db/candidate-docs";
import { getDefaultResume } from "@/lib/db/resumes";
import { MAX_SIGN_OFF_CHARS, MAX_VOICE_PROFILE_CHARS } from "@/lib/writing/voice-profile";
import { getVoiceProfile, saveVoiceProfile } from "@/lib/writing/voice-profile-store";

export const runtime = "nodejs";

// Generous: gaps.md and profile.md are long-form documents, and truncating
// either one silently would weaken the check without any visible symptom.
const MAX_DOC_CHARS = 100_000;

const UpdateSchema = z.object({
  profile: z.string().max(MAX_DOC_CHARS).optional(),
  gaps: z.string().max(MAX_DOC_CHARS).optional(),
  voiceText: z.string().max(MAX_VOICE_PROFILE_CHARS).optional(),
  voiceEnabled: z.boolean().optional(),
  signOff: z.string().max(MAX_SIGN_OFF_CHARS).optional(),
});

export const GET = withUser(async (_request, userId) => {
  const [docs, profiles, defaultResume, voice] = await Promise.all([
    listCandidateDocs(userId),
    getCandidateProfiles(userId),
    getDefaultResume(userId),
    getVoiceProfile(userId),
  ]);

  const updatedAt = (kind: string) => docs.find((d) => d.kind === kind)?.updated_at ?? null;

  return NextResponse.json({
    profile: profiles.profile,
    gaps: profiles.gaps,
    voiceText: voice.text,
    voiceEnabled: voice.enabled,
    signOff: voice.signOff ?? "",
    voice_updated_at: updatedAt("voice"),
    profile_updated_at: updatedAt("profile"),
    gaps_updated_at: updatedAt("gaps"),
    // Surfaced so the editor can show a staleness line: if the master resume
    // moved after the fact canon was last reviewed, the two may disagree.
    // Visibility only — no assertion that drift actually happened.
    default_resume: defaultResume
      ? { name: defaultResume.name, updated_at: defaultResume.updated_at }
      : null,
  });
});

export const PUT = withUser(async (request, userId) => {
  try {
    const body: unknown = await request.json();
    const data = UpdateSchema.parse(body);
    if (data.profile === undefined && data.gaps === undefined && data.voiceText === undefined && data.voiceEnabled === undefined && data.signOff === undefined) {
      return NextResponse.json({ error: "Nothing to save." }, { status: 400 });
    }
    if (data.profile !== undefined) await upsertCandidateDoc(userId, "profile", data.profile);
    if (data.gaps !== undefined) await upsertCandidateDoc(userId, "gaps", data.gaps);
    if (data.voiceText !== undefined || data.voiceEnabled !== undefined || data.signOff !== undefined) {
      const current = await getVoiceProfile(userId);
      await saveVoiceProfile(userId, {
        text: data.voiceText ?? current.text,
        enabled: data.voiceEnabled ?? (data.voiceText !== undefined ? !!data.voiceText.trim() : current.enabled),
        signOff: data.signOff ?? current.signOff,
      });
    }

    const profiles = await getCandidateProfiles(userId);
    const docs = await listCandidateDocs(userId);
    const voice = await getVoiceProfile(userId);
    return NextResponse.json({
      profile: profiles.profile,
      gaps: profiles.gaps,
      voiceText: voice.text,
      voiceEnabled: voice.enabled,
      signOff: voice.signOff ?? "",
      voice_updated_at: docs.find((d) => d.kind === "voice")?.updated_at ?? null,
      profile_updated_at: docs.find((d) => d.kind === "profile")?.updated_at ?? null,
      gaps_updated_at: docs.find((d) => d.kind === "gaps")?.updated_at ?? null,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Invalid request.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
});
