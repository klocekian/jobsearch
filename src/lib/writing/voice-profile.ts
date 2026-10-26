export const MAX_VOICE_PROFILE_CHARS = 6_000;
export const MAX_SIGN_OFF_CHARS = 1_000;

export interface VoiceProfile {
  text: string;
  enabled: boolean;
  signOff?: string;
}

// The voice document is app-only. Its content holds both the editable text and
// the switch state so disabling guidance never deletes the user's writing.
export function decodeVoiceProfile(content?: string): VoiceProfile {
  if (!content) return { text: "", enabled: false, signOff: "" };
  try {
    const value: unknown = JSON.parse(content);
    if (value && typeof value === "object" && "text" in value && typeof value.text === "string") {
      return {
        text: value.text.slice(0, MAX_VOICE_PROFILE_CHARS),
        enabled: "enabled" in value ? value.enabled !== false : true,
        signOff: "signOff" in value && typeof value.signOff === "string" ? value.signOff.slice(0, MAX_SIGN_OFF_CHARS) : "",
      };
    }
  } catch { /* An older plain-text voice document remains usable. */ }
  return { text: content.slice(0, MAX_VOICE_PROFILE_CHARS), enabled: true, signOff: "" };
}

/** Bullets under a Never/Avoid heading become literal phrases for lintProse. */
export function voiceNeverList(text: string): string[] {
  let inList = false;
  const phrases: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const heading = line.trim().match(/^#{1,6}\s+(.+?)\s*#*$/);
    if (heading) {
      inList = /^(?:never(?:\s+(?:use|say|write))?|avoid|never-list)\s*:?(?:\s*\([^)]*\))?$/i.test(heading[1]);
      continue;
    }
    if (!inList) continue;
    const bullet = line.trim().match(/^[-*]\s+(.+?)\s*$/);
    if (!bullet) continue;
    const phrase = bullet[1].replace(/^['"“‘`]|['"”’`]$/g, "").trim();
    if (phrase && phrase.length <= 120) phrases.push(phrase);
  }
  return [...new Set(phrases)];
}

export function voiceGuidance(profile?: VoiceProfile): { instructions: string; extraBanned: string[] } {
  if (!profile?.enabled || !profile.text.trim()) return { instructions: "", extraBanned: [] };
  return { instructions: profile.text.trim(), extraBanned: voiceNeverList(profile.text) };
}
