import crypto from "node:crypto";

/**
 * A password sign-in for Chrome Web Store reviewers, who can't use Google
 * sign-in with an account of their own. It opens one shared account filled
 * with made-up details. It is off unless REVIEW_LOGIN_PASSWORD is set.
 */
export const REVIEW_USER = { email: "reviewer@job.fieldlines.io", name: "Jordan Avery" };

/** Made-up Application Fields, so the extension's Fill tab has values to fill. */
export const REVIEW_PROFILE = {
  first_name: "Jordan",
  last_name: "Avery",
  full_name: "Jordan Avery",
  email: "jordan.avery@example.com",
  phone: "(503) 555-0148",
  address: "",
  city: "Portland",
  state: "Oregon",
  current_title: "Lead Product Designer",
  current_company: "Copperline Finance",
  linkedin: "https://www.linkedin.com/in/jordanavery-example/",
  github: "",
  website: "https://jordanavery.example.com",
  substack: "",
  work_authorized: true,
  sponsorship_required: false,
};

export function reviewLoginEnabled(): boolean {
  return (process.env.REVIEW_LOGIN_PASSWORD ?? "").length >= 16;
}

export function reviewPasswordMatches(given: string): boolean {
  if (!reviewLoginEnabled()) return false;
  const digest = (s: string) => crypto.createHash("sha256").update(s).digest();
  return crypto.timingSafeEqual(digest(given), digest(process.env.REVIEW_LOGIN_PASSWORD!));
}
