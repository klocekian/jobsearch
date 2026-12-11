// Find a company's own website domain (intuit.com, aha.io) so its logo can be
// shown beside the job. No AI: each step either reads a fact or gives up.
//
//   1. The job link, when it's on the company's own site (careers.intuit.com).
//   2. The job board's record of the company: Ashby lists its website, and a
//      Greenhouse board either redirects to the company's careers page or links
//      its logo to the company's site.
//   3. A public company-name lookup, accepted only on an exact name match, with
//      the company name and the board's account name (bakertilly) as queries.
//
// Every request goes to a fixed host, never to a host taken from the job.

/** Hosts where a job link says nothing about the hiring company's own domain. */
const JOB_BOARD_DOMAINS = new Set([
  "linkedin.com", "indeed.com", "glassdoor.com", "builtin.com", "greenhouse.io", "lever.co", "ashbyhq.com",
  "myworkdayjobs.com", "myworkdaysite.com", "workday.com", "icims.com", "smartrecruiters.com", "gem.com", "rippling.com",
  "eightfold.ai", "oraclecloud.com", "taleo.net", "successfactors.com", "paylocity.com", "isolvedhire.com", "keka.com",
  "jobvite.com", "workable.com", "bamboohr.com", "recruitee.com", "breezy.hr", "applytojob.com", "ziprecruiter.com",
  "wellfound.com", "angel.co", "ycombinator.com", "workatastartup.com", "jobright.ai", "careerbuilder.com", "career.io",
  "designproject.io", "thatstartupjob.com", "uxrhunt.com", "jackandjill.ai", "sproutsai.com", "riviapps.com", "dice.com",
  "monster.com", "simplyhired.com", "otta.com", "welcometothejungle.com", "remoteok.com", "weworkremotely.com",
  "hired.com", "teamtailor.com", "personio.de", "pinpointhq.com", "dover.com", "notion.site", "ultipro.com", "adp.com",
  "paycomonline.net", "jazzhr.com", "trinethire.com", "hirebridge.com", "talent.com", "levels.fyi", "jobgether.com",
]);

/** Google hosts that hold documents and mail, not Google's own careers pages. */
const NOT_COMPANY_HOSTS = new Set(["docs.google.com", "mail.google.com", "drive.google.com", "sites.google.com"]);

/** Two-label endings under which a registrable domain takes three labels. */
const SECOND_LEVEL = new Set([
  "co.uk", "org.uk", "ac.uk", "com.au", "net.au", "com.br", "co.jp", "co.in", "co.nz", "com.sg", "com.mx", "co.za",
  "com.cn", "co.il", "com.tr", "co.kr", "com.hk", "com.tw", "com.ar", "co.id",
]);

const DOMAIN_SHAPE = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** True for a bare lowercase domain such as "aha.io". */
export function isDomain(value: string): boolean {
  return DOMAIN_SHAPE.test(value);
}

/** careers.intuit.com → intuit.com; international.nubank.com.br → nubank.com.br. */
export function registrableDomain(host: string): string {
  const labels = host.toLowerCase().replace(/\.$/, "").split(".");
  const take = labels.length >= 3 && SECOND_LEVEL.has(labels.slice(-2).join(".")) ? 3 : 2;
  return labels.slice(-take).join(".");
}

/**
 * What the user typed in the company website field, as a domain: "https://www.aha.io/x" → "aha.io".
 * Empty input → null, so the domain is looked up again. Anything else that isn't a domain → undefined.
 */
export function parseDomainInput(input: string): string | null | undefined {
  const raw = input.trim().toLowerCase();
  if (!raw) return null;
  let host = raw;
  try {
    host = new URL(raw.includes("://") ? raw : `https://${raw}`).hostname;
  } catch {
    return undefined;
  }
  const domain = registrableDomain(host);
  return isDomain(domain) ? domain : undefined;
}

export type JobBoard = { kind: "greenhouse" | "ashby" | "other"; account: string };

/** What a job link says about the company: its own domain, or the job board account it's posted under. */
export function readJobUrl(raw: string): { domain?: string; board?: JobBoard } {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return {};
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return {};
  // Eightfold, Microsoft and Netflix links name the company's domain outright.
  for (const key of ["domain", "microsite"]) {
    const value = url.searchParams.get(key)?.toLowerCase();
    if (value && isDomain(value)) return { domain: registrableDomain(value) };
  }
  const host = url.hostname.toLowerCase();
  const domain = registrableDomain(host);
  const first = decodeURIComponent(url.pathname.split("/")[1] ?? "").trim();
  if (domain === "greenhouse.io" && first) return { board: { kind: "greenhouse", account: first } };
  if (domain === "ashbyhq.com" && first) return { board: { kind: "ashby", account: first } };
  if (domain === "myworkdayjobs.com" || domain === "myworkdaysite.com") {
    // bakertilly.wd5.myworkdayjobs.com: the first label is the employer's account.
    const account = host.split(".")[0];
    return account && account !== "www" ? { board: { kind: "other", account } } : {};
  }
  if (["lever.co", "gem.com", "smartrecruiters.com", "rippling.com"].includes(domain) && first) {
    return { board: { kind: "other", account: first } };
  }
  if (NOT_COMPANY_HOSTS.has(host) || JOB_BOARD_DOMAINS.has(domain)) return {};
  return isDomain(domain) ? { domain } : {};
}

const CORPORATE_SUFFIX = /\b(inc|incorporated|llc|l\.l\.c|lp|llp|ltd|limited|corp|corporation|co|plc|gmbh|ag|sa|bv)\b\.?/gi;

/** "0010 eBay Inc." → "eBay"; "F5, Inc. (United States)" → "F5". */
export function cleanCompanyName(name: string): string {
  return name
    .replace(/\([^)]*\)/g, " ")
    .replace(/^\s*\d+\s+/, "")
    .replace(CORPORATE_SUFFIX, " ")
    .replace(/[,\s]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Letters and digits only, so "Smart Sheet", "Smartsheet" and "smartsheet" compare equal. */
export function nameKey(name: string): string {
  return cleanCompanyName(name).toLowerCase().replace(/[^a-z0-9]/g, "");
}

type Fetcher = typeof fetch;

/** A lookup that couldn't be completed (network error, rate limit), as opposed to one that found nothing. */
class LookupUnavailable extends Error {}

const TIMEOUT_MS = 6000;

async function request(fetcher: Fetcher, url: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetcher(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new LookupUnavailable(url);
  }
  if (res.status === 429 || res.status >= 500) throw new LookupUnavailable(url);
  return res;
}

function domainOf(website: unknown): string | undefined {
  if (typeof website !== "string" || !website) return undefined;
  const found = readJobUrl(website.includes("://") ? website : `https://${website}`);
  return found.domain;
}

const ASHBY_QUERY = "query ApiOrganizationFromHostedJobsPageName($organizationHostedJobsPageName: String!, $searchContext: OrganizationSearchContext) { organization: organizationFromHostedJobsPageName(organizationHostedJobsPageName: $organizationHostedJobsPageName, searchContext: $searchContext) { name publicWebsite } }";

async function ashbyWebsite(fetcher: Fetcher, account: string): Promise<string | undefined> {
  const res = await request(fetcher, "https://jobs.ashbyhq.com/api/non-user-graphql?op=ApiOrganizationFromHostedJobsPageName", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      operationName: "ApiOrganizationFromHostedJobsPageName",
      variables: { organizationHostedJobsPageName: account, searchContext: "JobBoard" },
      query: ASHBY_QUERY,
    }),
  });
  if (!res.ok) return undefined;
  const data = (await res.json().catch(() => null)) as { data?: { organization?: { publicWebsite?: string } | null } } | null;
  return domainOf(data?.data?.organization?.publicWebsite);
}

async function greenhouseWebsite(fetcher: Fetcher, account: string): Promise<string | undefined> {
  const res = await request(fetcher, `https://job-boards.greenhouse.io/${encodeURIComponent(account)}`);
  // Many companies send their Greenhouse board to their own careers page.
  const landed = domainOf(res.url);
  if (landed) return landed;
  if (!res.ok) return undefined;
  const html = await res.text();
  return domainOf(html.match(/"logo":\{"href":"([^"]+)"/)?.[1]);
}

const DOMAIN_PREFIXES = ["get", "go", "try", "use", "join", "the", "with", "hey", "meet"];
const DOMAIN_SUFFIXES = ["hq", "app", "apps", "ai", "io", "inc", "labs", "ml", "hcm", "group", "tech", "global", "co", "home", "health", "ring"];

/**
 * Whether a domain is spelled like the company's name: northbeam.io for Northbeam,
 * gohighlevel.com for HighLevel, scale.com for ScaleAI. Rejects a same-named
 * stranger's site, such as a clinic's own domain for "Peak Health".
 */
export function domainFitsName(domain: string, name: string): boolean {
  const key = nameKey(name);
  const label = domain.split(".")[0].replace(/[^a-z0-9]/g, "");
  if (!key || !label) return false;
  if (label === key) return true;
  // The name spelled across the dot: x.ai for xAI, linktr.ee for Linktree.
  if (domain.replace(/[^a-z0-9]/g, "") === key) return true;
  // The name's initials: gm.com for General Motors.
  const words = cleanCompanyName(name).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (words.length >= 2 && label === words.map((w) => w[0]).join("")) return true;
  // A shorter domain cut from the name: linktr.ee for Linktree, guild.ai for Guild.ai.
  if (label.length >= 4 && key.startsWith(label)) return true;
  for (const prefix of DOMAIN_PREFIXES) if (label.startsWith(prefix) && label.slice(prefix.length) === key) return true;
  for (const suffix of DOMAIN_SUFFIXES) if (label.endsWith(suffix) && label.slice(0, -suffix.length) === key) return true;
  return false;
}

/** The first suggestion whose name matches exactly; a near match (Insight → Insight Global) is a different company. */
async function nameLookup(fetcher: Fetcher, name: string, otherNames: string[]): Promise<string | undefined> {
  const key = nameKey(name);
  if (key.length < 2) return undefined;
  const res = await request(fetcher, `https://autocomplete.clearbit.com/v1/companies/suggest?query=${encodeURIComponent(cleanCompanyName(name))}`);
  if (!res.ok) return undefined;
  const suggestions = (await res.json().catch(() => [])) as { name?: string; domain?: string }[];
  if (!Array.isArray(suggestions)) return undefined;
  const match = suggestions.slice(0, 5).find((s) => typeof s.name === "string" && nameKey(s.name) === key);
  if (!match?.domain || !isDomain(match.domain.toLowerCase())) return undefined;
  const domain = registrableDomain(match.domain);
  return [name, ...otherNames].some((n) => domainFitsName(domain, n)) ? domain : undefined;
}

/**
 * The company's own domain; "" when every source answered and none knew it;
 * null when a source couldn't be reached, so the lookup should run again later.
 */
export async function findCompanyDomain(
  job: { company: string; url: string },
  fetcher: Fetcher = fetch,
): Promise<string | null> {
  const fromUrl = job.url ? readJobUrl(job.url) : {};
  if (fromUrl.domain) return fromUrl.domain;

  let unavailable = false;
  const attempt = async (step: () => Promise<string | undefined>) => {
    try {
      return await step();
    } catch (err) {
      if (err instanceof LookupUnavailable) unavailable = true;
      else throw err;
      return undefined;
    }
  };

  const board = fromUrl.board;
  if (board?.kind === "ashby") {
    const found = await attempt(() => ashbyWebsite(fetcher, board.account));
    if (found) return found;
  }
  if (board?.kind === "greenhouse") {
    const found = await attempt(() => greenhouseWebsite(fetcher, board.account));
    if (found) return found;
  }
  const names = [job.company, board?.account].filter((n): n is string => !!n && !!nameKey(n));
  for (const name of [...new Map(names.map((n) => [nameKey(n), n])).values()]) {
    const found = await attempt(() => nameLookup(fetcher, name, names));
    if (found) return found;
  }
  return unavailable ? null : "";
}
