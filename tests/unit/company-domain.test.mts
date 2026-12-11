// Company domain lookup: reading job links, cleaning names, and the order the
// sources are tried in. The network is faked.

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { cleanCompanyName, domainFitsName, findCompanyDomain, nameKey, parseDomainInput, readJobUrl, registrableDomain } from "@/lib/company-domain";

describe("readJobUrl", () => {
  it("takes the company's own domain from its careers site", () => {
    assert.deepEqual(readJobUrl("https://jobs.intuit.com/job/-/-/27595/1"), { domain: "intuit.com" });
    assert.deepEqual(readJobUrl("https://www.aha.io/company/careers/vp"), { domain: "aha.io" });
    assert.deepEqual(readJobUrl("https://international.nubank.com.br/careers/"), { domain: "nubank.com.br" });
  });

  it("uses a domain named in the link's query", () => {
    assert.deepEqual(readJobUrl("https://paypal.eightfold.ai/careers/job/1?domain=paypal.com"), { domain: "paypal.com" });
    assert.deepEqual(readJobUrl("https://explore.jobs.netflix.net/careers/job/1?microsite=netflix.com"), { domain: "netflix.com" });
  });

  it("reads the board account from job board links", () => {
    assert.deepEqual(readJobUrl("https://job-boards.greenhouse.io/northbeam/jobs/1"), { board: { kind: "greenhouse", account: "northbeam" } });
    assert.deepEqual(readJobUrl("https://jobs.ashbyhq.com/Jasper%20AI/abc"), { board: { kind: "ashby", account: "Jasper AI" } });
    assert.deepEqual(readJobUrl("https://bakertilly.wd5.myworkdayjobs.com/BTCareers/job/x"), { board: { kind: "other", account: "bakertilly" } });
    assert.deepEqual(readJobUrl("https://jobs.lever.co/instrument/1"), { board: { kind: "other", account: "instrument" } });
  });

  it("gets nothing from job sites, mail and documents", () => {
    for (const url of [
      "https://www.linkedin.com/jobs/view/1/",
      "https://builtin.com/job/x/1",
      "https://mail.google.com/mail/u/0/#inbox/x",
      "https://docs.google.com/document/d/x",
      "not a url",
    ]) assert.deepEqual(readJobUrl(url), {}, url);
    assert.deepEqual(readJobUrl("https://www.google.com/about/careers/applications/jobs/results/1"), { domain: "google.com" });
  });
});

describe("names and typed domains", () => {
  it("strips legal suffixes, codes and parentheses", () => {
    assert.equal(cleanCompanyName("0010 eBay Inc."), "eBay");
    assert.equal(cleanCompanyName("205 F5, Inc. (United States)"), "F5");
    assert.equal(cleanCompanyName("Baker Tilly Advisory Group, LP"), "Baker Tilly Advisory Group");
    assert.equal(nameKey("Smart Sheet"), nameKey("Smartsheet"));
  });

  it("accepts a domain only when it's spelled like the name", () => {
    for (const [domain, name] of [
      ["northbeam.io", "Northbeam"], ["gohighlevel.com", "HighLevel"], ["scale.com", "ScaleAI"], ["x.ai", "xAI"],
      ["linktr.ee", "LinkTree"], ["gm.com", "General Motors LLC"], ["runwayml.com", "Runway"],
    ]) assert.ok(domainFitsName(domain, name), `${domain} for ${name}`);
    for (const [domain, name] of [
      ["drbrucephillips.com", "Peak Health"], ["tzcpa.com", "Baker Tilly"], ["burqup.com", "Burq"], ["zumarestaurant.com", "Zuma"],
    ]) assert.ok(!domainFitsName(domain, name), `${domain} for ${name}`);
  });

  it("reads a typed website as a domain", () => {
    assert.equal(parseDomainInput("https://www.Aha.io/company"), "aha.io");
    assert.equal(parseDomainInput(" linktr.ee "), "linktr.ee");
    assert.equal(parseDomainInput(""), null);
    assert.equal(parseDomainInput("not a website"), undefined);
    assert.equal(registrableDomain("careers.cloud.com"), "cloud.com");
  });
});

type Route = (init?: RequestInit) => Response;
function fakeFetch(routes: Record<string, Route>) {
  const asked: string[] = [];
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    asked.push(url);
    const match = Object.keys(routes).find((prefix) => url.startsWith(prefix));
    if (!match) return new Response("not found", { status: 404 });
    return routes[match](init);
  }) as typeof fetch;
  return { fetcher, asked };
}
const json = (value: unknown) => () => new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } });
const SUGGEST = "https://autocomplete.clearbit.com/v1/companies/suggest";

describe("findCompanyDomain", () => {
  it("doesn't go to the network when the link names the company", async () => {
    const { fetcher, asked } = fakeFetch({});
    assert.equal(await findCompanyDomain({ company: "Intuit", url: "https://jobs.intuit.com/job/1" }, fetcher), "intuit.com");
    assert.deepEqual(asked, []);
  });

  it("asks Ashby for the company's website", async () => {
    const { fetcher } = fakeFetch({
      "https://jobs.ashbyhq.com/api/": json({ data: { organization: { name: "Allocate", publicWebsite: "https://allocate.co/" } } }),
    });
    assert.equal(await findCompanyDomain({ company: "Allocate", url: "https://jobs.ashbyhq.com/allocate/1" }, fetcher), "allocate.co");
  });

  it("reads the company's site from its Greenhouse board", async () => {
    const { fetcher } = fakeFetch({
      "https://job-boards.greenhouse.io/northbeam": () => new Response('<script>{"logo":{"href":"https://www.northbeam.io/","url":"x"}}</script>'),
    });
    assert.equal(await findCompanyDomain({ company: "Northbeam", url: "https://job-boards.greenhouse.io/northbeam/jobs/1" }, fetcher), "northbeam.io");
  });

  it("accepts a name lookup only on an exact name match", async () => {
    const { fetcher, asked } = fakeFetch({
      [`${SUGGEST}?query=Insight`]: json([{ name: "Insight Global", domain: "insightglobal.com" }]),
      [`${SUGGEST}?query=Chime%20Financial`]: json([]),
      [`${SUGGEST}?query=bakertilly`]: json([{ name: "Baker Tilly", domain: "bakertilly.com" }]),
    });
    assert.equal(await findCompanyDomain({ company: "Insight", url: "https://www.linkedin.com/jobs/view/1" }, fetcher), "");
    assert.equal(
      await findCompanyDomain({ company: "Chime Financial, Inc", url: "https://chime.wd5.myworkdayjobs.com/x" }, fetcher),
      "",
    );
    assert.equal(
      await findCompanyDomain({ company: "Baker Tilly Advisory Group, LP", url: "https://bakertilly.wd5.myworkdayjobs.com/x" }, fetcher),
      "bakertilly.com",
    );
    assert.ok(asked.includes(`${SUGGEST}?query=Baker%20Tilly%20Advisory%20Group`));
  });

  it("answers null, to try again later, when a source can't be reached", async () => {
    const { fetcher } = fakeFetch({ [SUGGEST]: () => new Response("slow down", { status: 429 }) });
    assert.equal(await findCompanyDomain({ company: "Heidi", url: "" }, fetcher), null);
  });
});
