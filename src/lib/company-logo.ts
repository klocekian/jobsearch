import { getDb } from "@/lib/db";

// A company's square icon, fetched once from Google's public icon service and
// kept in company_logos so the app doesn't ask Google on every page view.

const DAY_MS = 24 * 60 * 60 * 1000;
/** How long a stored icon is used before it's fetched again, in case the company changed it. */
const KEEP_FOUND_MS = 90 * DAY_MS;
/** How long "no icon" is believed before asking again. */
const KEEP_MISSING_MS = 30 * DAY_MS;
/** Smaller icons look blurry in the badge; the company's initials read better. */
const MIN_SIZE = 32;

export type Logo = { image: Uint8Array; contentType: string };

const iconUrl = (domain: string) =>
  `https://t1.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=https://${domain}&size=128`;

/** A PNG's width, read from its header; null for other formats. */
function pngWidth(bytes: Uint8Array): number | null {
  const signature = [0x89, 0x50, 0x4e, 0x47];
  if (bytes.length < 24 || !signature.every((b, i) => bytes[i] === b)) return null;
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(16);
}

/** The icon from Google; null when it has none worth showing; throws when Google couldn't be reached. */
async function fetchIcon(domain: string): Promise<Logo | null> {
  const res = await fetch(iconUrl(domain), { signal: AbortSignal.timeout(6000) });
  // Google answers 404, with a generic globe, for domains it has no icon for.
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`The icon service returned ${res.status}.`);
  const contentType = res.headers.get("content-type") ?? "";
  if (!contentType.startsWith("image/")) return null;
  const image = new Uint8Array(await res.arrayBuffer());
  const width = pngWidth(image);
  if (width !== null && width < MIN_SIZE) return null;
  return { image, contentType };
}

/** The domain's icon, from the store when it's fresh enough; null when there's none. */
export async function getCompanyLogo(domain: string): Promise<Logo | null> {
  const db = await getDb();
  const stored = (await db.execute({ sql: "SELECT image, content_type, fetched_at FROM company_logos WHERE domain = ?", args: [domain] })).rows[0];
  if (stored) {
    const age = Date.now() - Date.parse(`${String(stored.fetched_at).replace(" ", "T")}Z`);
    const image = stored.image ? new Uint8Array(stored.image as ArrayBuffer) : null;
    if (age < (image ? KEEP_FOUND_MS : KEEP_MISSING_MS)) {
      return image ? { image, contentType: String(stored.content_type) } : null;
    }
  }
  const logo = await fetchIcon(domain);
  await db.execute({
    sql: `INSERT INTO company_logos (domain, image, content_type, fetched_at) VALUES (?, ?, ?, datetime('now'))
          ON CONFLICT(domain) DO UPDATE SET image = excluded.image, content_type = excluded.content_type, fetched_at = excluded.fetched_at`,
    args: [domain, logo?.image ?? null, logo?.contentType ?? null],
  });
  return logo;
}
