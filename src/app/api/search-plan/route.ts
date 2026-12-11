import { NextResponse } from "next/server";
import { withUser } from "@/lib/api-auth";
import { parseBody } from "@/lib/api-response";
import { SearchPlanSchema, getSearchPlan, saveSearchPlan, searchPatterns } from "@/lib/services/search-plan";

export const runtime = "nodejs";

export const GET = withUser(async (_request, userId) => {
  const [plan, { patterns, postingCount }] = await Promise.all([getSearchPlan(userId), searchPatterns(userId)]);
  return NextResponse.json({ plan, patterns, postingCount }, { headers: { "Cache-Control": "no-store" } });
});

export const PUT = withUser(async (request, userId) => {
  const parsed = await parseBody(request, SearchPlanSchema);
  if (parsed.error) return parsed.error;
  return NextResponse.json({ plan: await saveSearchPlan(userId, parsed.data) });
});
