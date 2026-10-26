// Cover letter PDF — shares the visual language defined in shared.ts.
// jsPDF is imported dynamically so it stays out of the initial client bundle.

import type { jsPDF } from "jspdf";
import type { Contact } from "../contact";
import { PdfBuilder, type PdfTheme, documentFileBase } from "./shared";

export interface CoverPdfInput {
  contact: Contact;
  body: string;
  signOff?: string;
  /** Display date, e.g. "June 16, 2026". */
  date: string;
  company?: string;
}

/** The sign-off belongs to the user's profile, outside generated or assessed text. */
export function coverLetterWithSignOff(body: string, signOff = ""): string {
  return signOff.trim() ? `${body.trimEnd()}\n\n${signOff.trim()}` : body;
}

/** Build the cover-letter PDF document (no download — testable in any runtime). */
export async function buildCoverLetterDoc(input: CoverPdfInput, opts: { template?: PdfTheme } = {}): Promise<jsPDF> {
  const { jsPDF } = await import("jspdf");
  const { contact, body, date } = input;

  const doc = new jsPDF({ unit: "pt", format: "letter" });
  const b = new PdfBuilder(doc, opts.template ?? "classic");
  doc.setProperties({
    title: `${contact.name || "Your Name"} — Cover Letter`,
    author: contact.name || "Your Name",
    subject: "Cover Letter",
    keywords: "cover letter",
  });

  // Header: the candidate's NAME (not a section word), then contact line.
  b.header({
    name: contact.name || "Your Name",
    details: [contact.address, contact.phone, contact.email, contact.website],
  });

  if (date) {
    b.paragraph(date, { size: 10, color: [100, 116, 139], gapAfter: 14 });
  }

  const paragraphs = body
    .split(/\n{2,}/)
    .map((p) => p.replace(/\s*\n\s*/g, " ").trim())
    .filter(Boolean);
  for (const para of paragraphs) {
    b.paragraph(para, { size: 10.5, gapAfter: 11 });
  }
  if (input.signOff?.trim()) {
    for (const line of input.signOff.trim().split(/\r?\n/)) {
      if (line.trim()) b.paragraph(line.trim(), { size: 10.5 });
      else b.space(15);
    }
  }

  return doc;
}

export async function downloadCoverLetterPdf(input: CoverPdfInput, template: PdfTheme = "classic"): Promise<void> {
  const doc = await buildCoverLetterDoc(input, { template });
  doc.save(`${documentFileBase("Cover Letter", input.contact.name, input.company)}.pdf`);
}
