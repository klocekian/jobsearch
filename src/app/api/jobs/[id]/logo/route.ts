import { NextResponse } from "next/server";
import { getJob, setCompanyDomain } from "@/lib/db/jobs";
import { withUser } from "@/lib/api-auth";
import { findCompanyDomain } from "@/lib/company-domain";

// The logo of a job whose company domain hasn't been looked up yet. Looks it up
// once, saves it on the job, and sends the browser on to the domain's icon.
// Later page loads carry the domain and ask /api/logos/<domain> directly.

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

const noStore = { "Cache-Control": "no-store" };

export const GET = withUser<Params>(async (request, userId, ctx) => {
  const { id } = await ctx.params;
  const job = await getJob(Number(id), userId);
  if (!job) return NextResponse.json({ error: "Not found" }, { status: 404 });
  let domain = job.company_domain;
  if (domain === null) {
    domain = await findCompanyDomain(job);
    // null: a source couldn't be reached. Leave the job unlooked-up so the next visit tries again.
    if (domain !== null) await setCompanyDomain(job.id, domain);
  }
  if (!domain) return new NextResponse(null, { status: 404, headers: noStore });
  return NextResponse.redirect(new URL(`/api/logos/${domain}`, request.url), { status: 307, headers: noStore });
});
