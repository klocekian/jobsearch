// Renders the structured resume as Markdown, for the Markdown download.

import type { ResumeData } from "./types";

export function resumeToMarkdown(d: ResumeData): string {
  const out: string[] = [];
  out.push(`# ${d.name || "Name"}`);
  if (d.headline.trim()) out.push("", `*${d.headline.trim()}*`);
  const contact = [d.location, d.phone, d.email, d.website, d.linkedin]
    .map((x) => (x ?? "").trim())
    .filter(Boolean);
  if (contact.length) out.push("", contact.join(" · "));

  if (d.summary.trim()) out.push("", "## Summary", "", d.summary.trim());

  const experience = d.experience.filter(
    (e) => e.role || e.company || e.dates || e.bullets.some((b) => b.trim()) || e.groups?.some((g) => g.label.trim() || g.bullets.some((b) => b.trim()))
  );
  if (experience.length) {
    out.push("", "## Experience");
    for (const e of experience) {
      const title = [e.role, e.company].map((x) => x.trim()).filter(Boolean).join(" — ");
      out.push("", e.dates.trim() ? `**${title || "Role"}** · ${e.dates.trim()}` : `**${title || "Role"}**`);
      for (const b of e.bullets.map((x) => x.trim()).filter(Boolean)) out.push(`- ${b}`);
      for (const group of e.groups ?? []) {
        if (group.label.trim()) out.push(`### ${group.label.trim()}`);
        for (const b of group.bullets.map((x) => x.trim()).filter(Boolean)) out.push(`- ${b}`);
      }
    }
  }

  const education = d.education.filter((e) => e.degree || e.school || e.dates);
  if (education.length) {
    out.push("", "## Education");
    for (const e of education) {
      const title = [e.degree, e.school].map((x) => x.trim()).filter(Boolean).join(" — ");
      out.push("", e.dates.trim() ? `**${title || "Education"}** · ${e.dates.trim()}` : `**${title || "Education"}**`);
    }
  }

  for (const section of d.additionalSections ?? []) {
    const items = section.items.map((s) => s.trim()).filter(Boolean);
    if (!section.heading.trim() && items.length === 0) continue;
    out.push("", `## ${section.heading || "Additional"}`, "");
    for (const item of items) out.push(`- ${item}`);
  }

  if (d.skills.trim()) out.push("", "## Skills", "", d.skills.trim());

  return out.join("\n") + "\n";
}
