// readPostingPage: what the MCP fetch_job_posting tool hands the model from a
// fetched page, without calling a model itself.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readPostingPage } from "@/lib/posting-page";

const page = (jsonLd: unknown, body = "") =>
  `<html><head><script type="application/ld+json">${JSON.stringify(jsonLd)}</script></head><body><nav>Menu</nav>${body}</body></html>`;
const LONG = "<p>About the role.</p><ul>" + Array.from({ length: 12 }, (_, i) => `<li>Requirement number ${i + 1} for this role</li>`).join("") + "</ul>";

describe("readPostingPage", () => {
  it("takes the details and description from the JobPosting data", () => {
    const read = readPostingPage(page({
      "@context": "https://schema.org",
      "@type": "JobPosting",
      title: "Staff Designer",
      hiringOrganization: { "@type": "Organization", name: "Acme" },
      jobLocation: [{ address: { addressLocality: "Austin", addressRegion: "TX", addressCountry: { name: "US" } } }],
      jobLocationType: "TELECOMMUTE",
      baseSalary: { currency: "USD", value: { minValue: 150000, maxValue: 190000, unitText: "YEAR" } },
      description: LONG,
    }));
    assert.deepEqual(read.details, {
      company: "Acme", title: "Staff Designer", location: "Austin, TX, US", remote_type: "remote",
      salary_text: "$150,000 to $190,000 a year", salary_min: 150000, salary_max: 190000,
    });
    assert.equal(read.text_source, "structured_data");
    assert.match(read.posting_text, /^About the role\.\n\n- Requirement number 1/);
    assert.doesNotMatch(read.posting_text, /Menu|</);
  });

  it("decodes a description whose markup is escaped", () => {
    const escaped = LONG.replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const read = readPostingPage(page({ "@type": "JobPosting", title: "PM", description: escaped }));
    assert.doesNotMatch(read.posting_text, /<|&lt;/);
    assert.match(read.posting_text, /- Requirement number 12/);
  });

  it("hourly pay stays text only, since salary_min and salary_max are yearly", () => {
    const read = readPostingPage(page({ "@type": "JobPosting", baseSalary: { currency: "USD", value: { value: 60, unitText: "HOUR" } }, description: LONG }));
    assert.deepEqual(read.details, { salary_text: "$60 an hour" });
  });

  it("falls back to the page text when there is no data or only a teaser", () => {
    const body = `<main><h1>Engineer at Globex</h1>${LONG}</main><script>var x = 1;</script>`;
    for (const html of [`<html><body>${body}</body></html>`, page({ "@type": "JobPosting", title: "Engineer", description: "Short." }, body)]) {
      const read = readPostingPage(html);
      assert.equal(read.text_source, "page_text");
      assert.match(read.posting_text, /Engineer at Globex/);
      assert.doesNotMatch(read.posting_text, /var x/);
    }
  });
});
