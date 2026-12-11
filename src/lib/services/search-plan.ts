import { z } from "zod";
import { getDb } from "@/lib/db";
import { getSetting, setSetting } from "@/lib/db/settings";
import { EMPTY_SEARCH_PLAN, recurringSkills, type SearchPlan, type SkillPattern } from "@/lib/search-workflow";

// The Prepare space's notes (focus, learning, feedback) and the skills that
// recur across the postings still being explored. Shared by the app route and MCP.

export const SearchPlanSchema = z.object({
  focus: z.string().max(4000),
  learning: z.string().max(20000),
  feedback: z.string().max(20000),
});

// Derive the key exclusively from the authenticated user, never a request field.
const planKey = (userId: number) => `search-plan:${userId}`;

export async function getSearchPlan(userId: number): Promise<SearchPlan> {
  const stored = await getSetting(planKey(userId));
  return stored ? SearchPlanSchema.parse(JSON.parse(stored)) : EMPTY_SEARCH_PLAN;
}

export async function saveSearchPlan(userId: number, plan: SearchPlan): Promise<SearchPlan> {
  const valid = SearchPlanSchema.parse(plan);
  await setSetting(planKey(userId), JSON.stringify(valid));
  return valid;
}

/** Skills named across the user's saved and applying postings, and how many postings were read. */
export async function searchPatterns(userId: number): Promise<{ patterns: SkillPattern[]; postingCount: number }> {
  const db = await getDb();
  const result = await db.execute({
    sql: "SELECT id, title, company, posting_text FROM jobs WHERE user_id = ? AND status IN ('saved', 'applying') AND posting_text != ''",
    args: [userId],
  });
  const jobs = result.rows.map((r) => ({ id: Number(r.id), title: String(r.title), company: String(r.company), posting_text: String(r.posting_text) }));
  return { patterns: recurringSkills(jobs), postingCount: jobs.length };
}
