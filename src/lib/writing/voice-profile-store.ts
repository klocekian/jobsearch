import { getCandidateDoc, upsertCandidateDoc } from "@/lib/db/candidate-docs";
import { decodeVoiceProfile, MAX_VOICE_PROFILE_CHARS, type VoiceProfile } from "./voice-profile";

export async function getVoiceProfile(userId: number | null): Promise<VoiceProfile> {
  return decodeVoiceProfile((await getCandidateDoc(userId, "voice"))?.content);
}

export async function saveVoiceProfile(userId: number | null, profile: VoiceProfile): Promise<VoiceProfile> {
  const text = profile.text.slice(0, MAX_VOICE_PROFILE_CHARS);
  const enabled = !!text.trim() && profile.enabled;
  await upsertCandidateDoc(userId, "voice", JSON.stringify({ text, enabled }));
  return { text, enabled };
}
