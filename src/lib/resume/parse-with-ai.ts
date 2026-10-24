import { z } from "zod";
import { generateStructured } from "@/lib/ai";
import type { ResumeData } from "./types";
import { parseResume } from "./parse";

// Structure raw resume text into editable fields. Parsing by regex (parse.ts)
// is brittle across formats — LinkedIn's grouped companies, two-column
// layouts — so the user's AI provider does the structuring against a schema.

const ResumeSchema = z.object({
  name: z.string(),
  headline: z.string(),
  location: z.string(),
  phone: z.string(),
  email: z.string(),
  website: z.string(),
  linkedin: z.string(),
  github: z.string(),
  substack: z.string(),
  summary: z.string(),
  experience: z.array(z.object({ role: z.string(), company: z.string(), dates: z.string(), bullets: z.array(z.string()), groups: z.array(z.object({ label: z.string(), bullets: z.array(z.string()) })).optional() })),
  education: z.array(z.object({ degree: z.string(), school: z.string(), dates: z.string() })),
  skills: z.string(),
  additionalSections: z.array(z.object({ heading: z.string(), items: z.array(z.string()) })),
});

// A compile error here means ResumeData and the schema the model fills have drifted.
const _sameShape: ResumeData = {} as z.infer<typeof ResumeSchema>;
void _sameShape;

const SYSTEM = [
  "You convert raw resume text into structured fields. The text may come from a two-column or LinkedIn-exported PDF, so it can be slightly out of order.",
  "Extract the candidate's content faithfully. Do NOT invent, summarize, or omit content — preserve the candidate's exact wording for the summary and every bullet.",
  "Rules:",
  "- name, headline (the tagline under the name, if any), location, phone, email: from the contact/header area. Strip trailing parenthetical labels from contact fields, e.g. '(Mobile)', '(LinkedIn)', '(Portfolio)'.",
  "- linkedin: the LinkedIn profile URL (e.g. 'linkedin.com/in/...'), if present; empty string otherwise.",
  "- github: the GitHub profile URL (e.g. 'github.com/username'), if present; empty string otherwise.",
  "- substack: the Substack URL (e.g. 'name.substack.com'), if present; empty string otherwise.",
  "- website: a personal site or portfolio URL that is NOT LinkedIn, GitHub, or Substack; empty string otherwise.",
  "- summary: the full professional summary paragraph(s), verbatim.",
  "- experience: one entry per ROLE, newest first. role = job title; company = employer; dates = the date range exactly as written (e.g. 'June 2023 - Present'), without the parenthetical duration. For grouped companies (one company header with multiple roles beneath it), attach each role to that company.",
  "- bullets: ungrouped accomplishment paragraphs before the first group heading, one string each, in order. Do NOT include the location line or the 'X years Y months' tenure line as a bullet.",
  "- experience groups: when a role has sub-headings for accomplishments, put each heading in groups[].label and its following accomplishment paragraphs in groups[].bullets. Keep the exact order and wording. Do not repeat a group heading in bullets. Omit groups when there are no sub-headings.",
  "- education: one entry per school. degree = the degree/field; school = institution; dates = years as written.",
  "- skills: a single string from the 'Skills' section. If the skills are grouped under sub-labels (e.g. 'Leadership', 'Craft'), preserve the grouping by formatting each group as 'Label: item, item' and separating groups with '; '. Otherwise a plain comma-separated list.",
  "- additionalSections: EVERY section that is not summary, experience, education, or skills. This includes Writing, Publications, Awards, Honors, Certifications, Projects, Speaking, Talks, Patents, Volunteer, Languages, Affiliations, and any other heading. For each, set heading to the section title and items to each entry/bullet/line, preserving the exact wording. Do NOT drop or merge these sections. If there are none, return an empty array.",
  "- Ignore page footers like 'Page 1 of 5'.",
].join("\n");

/** Fall back to the text parser if group data is absent, malformed, or loses a detected heading. */
export function normalizeParsedResume(value: unknown, resumeText: string): ResumeData {
  const parsed = ResumeSchema.safeParse(value);
  if (!parsed.success) return parseResume(resumeText);
  const fallback = parseResume(resumeText);
  const expectedLabels = fallback.experience.flatMap((entry) => (entry.groups ?? []).map((group) => group.label));
  const actualGroups = parsed.data.experience.flatMap((entry) => entry.groups ?? []);
  if (expectedLabels.some((label) => !actualGroups.some((group) => group.label === label && group.bullets.length > 0))) {
    return fallback;
  }
  if (actualGroups.some((group) => !group.label.trim() || !resumeText.includes(group.label))) return fallback;
  return {
    ...parsed.data,
    experience: parsed.data.experience.map((entry) => {
      if (!entry.groups?.length) return entry;
      const labels = new Set(entry.groups.map((group) => group.label));
      return { ...entry, bullets: entry.bullets.filter((bullet) => !labels.has(bullet.trim())) };
    }),
  };
}

export async function parseResumeWithAI(userId: number, resumeText: string): Promise<ResumeData> {
  const { data } = await generateStructured(userId, {
    system: SYSTEM,
    prompt: `Resume text:\n\n${resumeText}`,
    schema: ResumeSchema,
    schemaName: "ParsedResume",
    maxTokens: 8000,
    callLabel: "resume_parse",
    thinking: "off",
  });
  return normalizeParsedResume(data, resumeText);
}
