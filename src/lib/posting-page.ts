import { htmlToText } from "./html-text";
import { findJobPostingJsonLd } from "./page-fetch";

// Read a fetched careers page without a model: the posting's details from its
// schema.org JobPosting data when the page publishes it (most applicant
// tracking systems do), else the page's visible text. Used by the MCP
// fetch_job_posting tool, where the connected model checks and cleans the result.

const MAX_TEXT = 30_000;
/** A structured description shorter than this is a teaser; the page text says more. */
const MIN_DESCRIPTION = 200;

export interface PostingPage {
  /** Details the page states in its structured data. Absent when it doesn't say. */
  details: {
    company?: string;
    title?: string;
    location?: string;
    remote_type?: "remote";
    salary_text?: string;
    salary_min?: number;
    salary_max?: number;
  };
  posting_text: string;
  /** Where posting_text came from: the structured data's description, or the whole page. */
  text_source: "structured_data" | "page_text";
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | undefined => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : undefined);
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" ? String(v) : undefined);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : v == null ? [] : [v]);
const num = (v: unknown): number | undefined => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(/[^\d.]/g, "")) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.round(n) : undefined;
};

function placeOf(location: unknown): string | undefined {
  const place = obj(location);
  const address = place ? place.address : undefined;
  if (typeof address === "string") return str(address);
  const a = obj(address);
  if (!a) return str(place?.name);
  const country = str(a.addressCountry) ?? str(obj(a.addressCountry)?.name);
  const parts = [str(a.addressLocality), str(a.addressRegion), country].filter(Boolean);
  return parts.length ? [...new Set(parts)].join(", ") : undefined;
}

const UNITS: Record<string, string> = { YEAR: "a year", MONTH: "a month", WEEK: "a week", DAY: "a day", HOUR: "an hour" };

function salaryOf(baseSalary: unknown): Pick<PostingPage["details"], "salary_text" | "salary_min" | "salary_max"> {
  const s = obj(baseSalary);
  if (!s) return typeof baseSalary === "string" || typeof baseSalary === "number" ? { salary_text: String(baseSalary) } : {};
  const value = obj(s.value);
  const min = num(value?.minValue ?? value?.value ?? s.value);
  const max = num(value?.maxValue) ?? min;
  if (min == null) return {};
  const currency = str(s.currency) ?? "";
  const unit = (str(value?.unitText) ?? str(s.unitText) ?? "").toUpperCase();
  const money = (n: number) => (currency === "USD" ? `$${n.toLocaleString("en-US")}` : `${n.toLocaleString("en-US")}${currency ? ` ${currency}` : ""}`);
  const range = max != null && max !== min ? `${money(min)} to ${money(max)}` : money(min);
  const text = UNITS[unit] ? `${range} ${UNITS[unit]}` : range;
  // The tracker's salary_min and salary_max are yearly figures.
  return unit === "YEAR" ? { salary_text: text, salary_min: min, salary_max: max } : { salary_text: text };
}

export function readPostingPage(html: string): PostingPage {
  const posting = findJobPostingJsonLd(html);
  const details: PostingPage["details"] = {};
  let description = "";
  if (posting) {
    const org = posting.hiringOrganization;
    details.company = str(org) ?? str(obj(org)?.name);
    details.title = str(posting.title) ?? str(posting.name);
    const places = list(posting.jobLocation).map(placeOf).filter((p): p is string => !!p);
    if (places.length) details.location = [...new Set(places)].join("; ");
    if (list(posting.jobLocationType).some((t) => String(t).toUpperCase().includes("TELECOMMUTE"))) details.remote_type = "remote";
    Object.assign(details, salaryOf(posting.baseSalary));
    const raw = str(posting.description) ?? "";
    // Some job boards escape the markup (&lt;p&gt;): decode it, then strip it.
    description = /&lt;\s*\/?\s*[a-z]/i.test(raw) ? htmlToText(htmlToText(raw)) : htmlToText(raw);
  }
  for (const key of Object.keys(details) as (keyof typeof details)[]) if (details[key] === undefined) delete details[key];

  if (description.length >= MIN_DESCRIPTION) {
    return { details, posting_text: description.slice(0, MAX_TEXT), text_source: "structured_data" };
  }
  return { details, posting_text: htmlToText(html).slice(0, MAX_TEXT), text_source: "page_text" };
}
