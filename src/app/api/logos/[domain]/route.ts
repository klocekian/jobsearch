import { NextResponse } from "next/server";
import { withUser } from "@/lib/api-auth";
import { isDomain } from "@/lib/company-domain";
import { getCompanyLogo } from "@/lib/company-logo";

// A company's icon by domain. The URL names the domain, so the browser can keep
// the image for weeks; a job whose domain changes asks for a different URL.

export const runtime = "nodejs";

type Params = { params: Promise<{ domain: string }> };

export const GET = withUser<Params>(async (_request, _userId, ctx) => {
  const domain = decodeURIComponent((await ctx.params).domain).toLowerCase();
  if (!isDomain(domain)) return NextResponse.json({ error: "Not a domain." }, { status: 400 });
  let logo;
  try {
    logo = await getCompanyLogo(domain);
  } catch {
    // The icon service couldn't be reached; the badge shows initials, and the next visit tries again.
    return new NextResponse(null, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
  if (!logo) return new NextResponse(null, { status: 404, headers: { "Cache-Control": "private, max-age=86400" } });
  return new NextResponse(Buffer.from(logo.image), {
    headers: { "Content-Type": logo.contentType, "Cache-Control": "private, max-age=2592000, immutable" },
  });
});
