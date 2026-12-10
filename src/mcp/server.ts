import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Implementation } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { listJobs, getJob, updateJob, deleteJob, type JobRow } from "@/lib/db/jobs";
import { listResumes, createResume, addResumeTag, updateResume, deleteResume, type ResumeRow } from "@/lib/db/resumes";
import { getCandidateProfiles, upsertCandidateDoc } from "@/lib/db/candidate-docs";
import { listSubmissions, createSubmission, getSubmission, updateSubmission, deleteSubmission, type SubmissionRow } from "@/lib/db/submissions";
import { getUserById, updateProfileData } from "@/lib/db/users";
import { getAutofillFields } from "@/lib/profile-autofill";
import { APPLICATION_FIELDS, type ApplicationFieldKey } from "@/lib/application-fields";
import { SearchPlanSchema, getSearchPlan, saveSearchPlan, searchPatterns } from "@/lib/services/search-plan";
import { analyze } from "@/lib/analysis/analyze";
import type { MatchReport } from "@/lib/analysis/types";
import { FitnessResultSchema, type FitnessResult } from "@/lib/fitness/schema";
import { FITNESS_SYSTEM_PROMPT, buildFitnessUserMessage } from "@/lib/fitness/prompt";
import { renderFitnessText } from "@/lib/fitness/render";
import { STATUS_OPTIONS } from "@/lib/status";
import {
  ACTIVE_STATUSES,
  JobFieldsSchema,
  STATUS_VALUES,
  MissingCandidateDocsError,
  addJob,
  checkAndCloseJob,
  completeFitnessResult,
  editJob,
  requireCandidateDocs,
  runRuleBasedFitness,
  saveFitnessResult,
  saveMatchResult,
} from "@/lib/services/jobs";
import { MAX_CONTENT_CHARS } from "@/lib/pdf-attachment";
import { fetchPublicPage } from "@/lib/page-fetch";
import { readPostingPage } from "@/lib/posting-page";
import { spend } from "@/lib/rate-limit";
import { JobActivitySchema, resolveJobActivity, serializeActivity } from "@/lib/job-activity";

// MCP surface over the job tracker. Every tool is scoped to one user, resolved
// once by the transport entry point — the same scoping the API routes get from
// the session cookie.
//
// AI features are deliberately not proxied through the app's own providers:
// the MCP client is already a model. For the AI fitness check, the server hands
// over the exact prompt the app uses (get_fitness_brief) and validates what
// comes back (save_fitness_report), so a report written from Claude reads the
// same as one written from the app.

const SORT_KEYS = [
  "company", "title", "status", "salary_min", "salary_max", "location",
  "match_score", "fitness_score", "created_at", "updated_at", "applied_at",
] as const;

function json(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

function fail(message: string) {
  return { content: [{ type: "text" as const, text: message }], isError: true };
}

/** The list view of a job: everything a model needs to pick one, nothing it has to wade through. */
function jobSummary(j: JobRow) {
  return {
    id: j.id,
    company: j.company,
    title: j.title,
    status: j.status,
    starred: !!j.is_starred,
    location: j.location || undefined,
    remote_type: j.remote_type || undefined,
    salary: j.salary_text || undefined,
    ats_match: j.match_score ?? undefined,
    fitness: j.fitness_score ?? undefined,
    url: j.url || undefined,
    applied_at: j.applied_at ?? undefined,
    updated_at: j.updated_at,
  };
}

function resumeSummary(r: ResumeRow) {
  return {
    id: r.id,
    name: r.name,
    is_default: !!r.is_default,
    tags: safeJson<string[]>(r.tags, []),
    chars: r.content.length,
    updated_at: r.updated_at,
  };
}

function safeJson<T>(text: string | null | undefined, fallback: T): T {
  if (!text) return fallback;
  try { return JSON.parse(text) as T; } catch { return fallback; }
}

/** The actionable slice of a match report — the full report is mostly pass rows. */
function matchDigest(report: MatchReport) {
  return {
    score: report.score,
    hard_skills: {
      matched: report.hardSkills.matched,
      missing: report.hardSkills.rows.filter((r) => r.state === "missing").map((r) => r.skill),
    },
    soft_skills: {
      matched: report.softSkills.matched,
      missing: report.softSkills.rows.filter((r) => r.state === "missing").map((r) => r.skill),
    },
    searchability_issues: report.searchability.flatMap((g) =>
      g.items.filter((i) => i.status !== "pass").map((i) => `${g.label}: ${i.message}`),
    ),
    recruiter_issues: report.recruiterTips
      .filter((t) => t.status !== "pass")
      .map((t) => `${t.label}: ${t.message}`),
    ai_detection: { confidence: report.aiDetection.confidence, band: report.aiDetection.band },
  };
}

export function createJobsearchMcpServer(
  userId: number | null,
  info?: Omit<Implementation, "name" | "version">,
): McpServer {
  const server = new McpServer(
    { name: "jobsearch", version: "0.1.0", ...info },
    {
      instructions:
        "The user's job search tracker: jobs and their pipeline status, resumes, the candidate profile and gaps documents, and ATS match / fitness scoring. Start with pipeline_summary. To save a job from a link, read the page (your own web tools, or fetch_job_posting) and call add_job with the full posting text. Read get_candidate_profile before writing anything on the candidate's behalf, and never claim experience it doesn't support.",
    },
  );

  async function requireJob(jobId: number): Promise<JobRow> {
    const job = await getJob(jobId, userId);
    if (!job) throw new Error(`Job ${jobId} not found.`);
    return job;
  }

  /** The requested resume, or the default (falling back to most recently updated). */
  async function pickResume(resumeId?: number): Promise<ResumeRow> {
    const resumes = await listResumes(userId);
    const resume = resumeId != null ? resumes.find((r) => r.id === resumeId) : resumes[0];
    if (!resume) throw new Error(resumeId != null ? `Resume ${resumeId} not found.` : "No resumes saved yet.");
    return resume;
  }

  /** Features stored per account (application fields, search plan) need a user, which a local database may not have. */
  function requireUser(): number {
    if (userId == null) throw new Error("This needs a signed-in account; the local database has no user.");
    return userId;
  }

  /** The Application Fields as the Profile page shows them: saved values, else read from the default resume. */
  async function applicationFields(): Promise<Record<ApplicationFieldKey, string>> {
    const id = requireUser();
    const user = await getUserById(id);
    const resolved = await getAutofillFields(id, user?.email);
    const source: Record<string, unknown> = "error" in resolved ? {} : resolved;
    return Object.fromEntries(APPLICATION_FIELDS.map((f) => [f.key, String(source[f.key] ?? "")])) as Record<ApplicationFieldKey, string>;
  }

  async function requireSubmission(jobId: number, submissionId: number): Promise<{ job: JobRow; submission: SubmissionRow }> {
    const job = await requireJob(jobId);
    const submission = await getSubmission(submissionId, job.id);
    if (!submission) throw new Error(`Submission ${submissionId} not found on job ${job.id}.`);
    return { job, submission };
  }

  /** Wrap a handler so thrown errors come back as tool errors the model can read, not protocol failures. */
  function safe<A>(fn: (args: A) => Promise<ReturnType<typeof json>>) {
    return async (args: A) => {
      try {
        return await fn(args);
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    };
  }

  // ── Pipeline ────────────────────────────────────────────────────────────

  server.registerTool(
    "pipeline_summary",
    {
      title: "Pipeline summary",
      description:
        "Overview of the job search: job counts per status, starred jobs, and the strongest fitness targets not yet applied to. Start here.",
      annotations: { readOnlyHint: true },
    },
    safe(async () => {
      const jobs = await listJobs(userId, { sort: "updated_at", order: "desc" });
      const byStatus: Record<string, number> = {};
      for (const j of jobs) byStatus[j.status] = (byStatus[j.status] ?? 0) + 1;
      const notYetApplied = jobs.filter((j) => j.status === "saved" || j.status === "applying");
      return json({
        total: jobs.length,
        active: jobs.filter((j) => ACTIVE_STATUSES.has(j.status)).length,
        by_status: STATUS_OPTIONS.filter((s) => byStatus[s.value]).map((s) => ({
          status: s.value,
          label: s.label,
          count: byStatus[s.value],
        })),
        starred: jobs.filter((j) => j.is_starred).map(jobSummary),
        top_unapplied_by_fitness: notYetApplied
          .filter((j) => j.fitness_score != null)
          .sort((a, b) => (b.fitness_score ?? 0) - (a.fitness_score ?? 0))
          .slice(0, 10)
          .map(jobSummary),
        recently_updated: jobs.slice(0, 10).map(jobSummary),
      });
    }),
  );

  server.registerTool(
    "list_jobs",
    {
      title: "List jobs",
      description: "List tracked jobs, optionally filtered by status, a search term (company/title/location), or starred.",
      inputSchema: {
        status: z.enum(STATUS_VALUES).optional(),
        search: z.string().optional().describe("Matches company, title, or location (case-insensitive)."),
        starred: z.boolean().optional(),
        sort: z.enum(SORT_KEYS).optional().describe("Defaults to created_at."),
        order: z.enum(["asc", "desc"]).optional().describe("Defaults to desc."),
        limit: z.number().int().min(1).max(500).optional().describe("Defaults to 50."),
      },
      annotations: { readOnlyHint: true },
    },
    safe(async ({ status, search, starred, sort, order, limit }) => {
      const jobs = await listJobs(userId, { status, search, starred, sort, order });
      const max = limit ?? 50;
      return json({ total: jobs.length, returned: Math.min(max, jobs.length), jobs: jobs.slice(0, max).map(jobSummary) });
    }),
  );

  server.registerTool(
    "get_job",
    {
      title: "Get job",
      description: "Full detail for one job: posting text, notes, saved submissions, and optionally the stored ATS match and fitness reports.",
      inputSchema: {
        job_id: z.number().int(),
        include_posting: z.boolean().optional().describe("Include the full posting text. Defaults to true."),
        include_reports: z.boolean().optional().describe("Include stored ATS match digest and fitness report. Defaults to false."),
      },
      annotations: { readOnlyHint: true },
    },
    safe(async ({ job_id, include_posting, include_reports }) => {
      const job = await requireJob(job_id);
      const submissions = await listSubmissions(job.id);
      const matchReport = include_reports ? safeJson<MatchReport | null>(job.match_report, null) : null;
      const fitnessReport = include_reports ? safeJson<FitnessResult | null>(job.fitness_report, null) : null;
      return json({
        ...jobSummary(job),
        salary_min: job.salary_min,
        salary_max: job.salary_max,
        source: job.source,
        previous_status: job.previous_status,
        created_at: job.created_at,
        notes: job.notes,
        posting_text: include_posting === false ? undefined : job.posting_text,
        ats_match_resume: job.match_resume_name ?? undefined,
        ats_match_report: matchReport ? matchDigest(matchReport) : undefined,
        fitness_run_at: job.fitness_run_at ?? undefined,
        fitness_report: fitnessReport ? renderFitnessText(fitnessReport) : undefined,
        activity_summary: resolveJobActivity(job, submissions),
        submissions: submissions.map((s) => ({
          id: s.id,
          type: s.type,
          label: s.label,
          format: s.format,
          created_at: s.created_at,
          content: s.file_path || s.format === "pdf" ? undefined : s.content,
        })),
      });
    }),
  );

  server.registerTool(
    "add_job",
    {
      title: "Add job",
      description:
        "Add a job to the tracker. To save a posting from a web page, read the page first (with your own web tools, or fetch_job_posting) and pass the full description as posting_text, along with the page's url. If one with the same URL, or the same company + title, already exists, the new details are merged into it instead of creating a duplicate (notes are added to its notes, not replaced).",
      inputSchema: {
        ...JobFieldsSchema.required({ company: true, title: true }).shape,
        status: JobFieldsSchema.shape.status.describe("Defaults to saved."),
      },
    },
    safe(async (args) => {
      const { job, merged } = await addJob(userId, { ...args, source: "mcp" });
      return json({ merged, job: jobSummary(job) });
    }),
  );

  server.registerTool(
    "fetch_job_posting",
    {
      title: "Fetch a job posting",
      description:
        "Read a job posting's web page from the tracker's server. Returns the posting text, plus the company, title, location and salary when the page states them in its structured data. Saves nothing: check the details, take the company and title from the text when they're missing, then call add_job with the url and the full posting text. Pages behind a sign-in (LinkedIn, for example) or that block automated access can't be read this way; read them in the browser instead.",
      inputSchema: { url: z.string().url().max(2000) },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    safe(async ({ url }) => {
      await spend(userId, "fetch");
      const page = await fetchPublicPage(url, { timeoutMs: 10_000, maxBytes: 2_000_000, accept: "text/html,application/xhtml+xml" });
      if (!page.ok) {
        return fail(`The site answered ${page.status}${page.status === 403 || page.status === 429 ? ", which usually means it blocks automated access" : ""}. Read the page in the browser and pass its text to add_job instead.`);
      }
      const read = readPostingPage(page.body);
      if (read.text_source === "page_text" && read.posting_text.length < 200) {
        return fail("The page had almost no text. It may need a sign-in or build itself with scripts. Read it in the browser and pass its text to add_job instead.");
      }
      return json({
        url: page.finalUrl,
        details: read.details,
        text_source: read.text_source,
        posting_text: read.posting_text,
        next_step:
          read.text_source === "page_text"
            ? "This is the whole page's text. Keep only the posting (summary, responsibilities, requirements, pay, benefits), find the company and title, then call add_job."
            : "Call add_job with these details, the url, and posting_text.",
      });
    }),
  );

  server.registerTool(
    "update_job",
    {
      title: "Update job",
      description:
        "Update fields on a job. Changing status follows the app's rules: 'applied' stamps applied_at, and closing statuses remember the prior status so it can be restored. Notes can only be added to, never replaced: use append_note to add a dated line (the user edits the notes themselves in the app). After logging activity (an interview booked or held, a reply, an offer), call update_job_summary so the job's banner in the app reflects it.",
      inputSchema: {
        job_id: z.number().int(),
        ...JobFieldsSchema.omit({ notes: true }).shape,
        starred: z.boolean().optional(),
        append_note: z.string().optional().describe("Appended to the existing notes with today's date."),
      },
    },
    safe(async ({ job_id, starred, ...changes }) => {
      const job = await requireJob(job_id);
      const updated = await editJob(job, { ...changes, is_starred: starred === undefined ? undefined : starred ? 1 : 0 });
      if (!updated) return fail("Nothing to update.");
      return json({ job: jobSummary(updated) });
    }),
  );

  server.registerTool(
    "update_job_summary",
    {
      title: "Update job activity summary",
      description:
        "Write the activity banner shown at the top of the job in the app: a one-line headline, upcoming scheduled events, the latest interaction, and next steps. Base it on the job's notes (get_job) — log new facts with update_job append_note first, then call this. The stage shown is always the job's status, so keep status current with update_job. A later notes or status change marks the summary stale until it is rewritten.",
      inputSchema: { job_id: z.number().int(), ...JobActivitySchema.shape },
    },
    safe(async ({ job_id, ...activity }) => {
      const job = await requireJob(job_id);
      const updated = await updateJob(job.id, { activity_summary: serializeActivity(activity, job, "mcp") });
      return json({ job: jobSummary(updated!), activity_summary: resolveJobActivity(updated!, []) });
    }),
  );

  server.registerTool(
    "clear_job_summary",
    {
      title: "Clear job activity summary",
      description: "Remove the activity banner written for a job, so the app falls back to what the job's notes say.",
      inputSchema: { job_id: z.number().int() },
      annotations: { idempotentHint: true },
    },
    safe(async ({ job_id }) => {
      const job = await requireJob(job_id);
      const updated = await updateJob(job.id, { activity_summary: null });
      return json({ job: jobSummary(updated!), activity_summary: resolveJobActivity(updated!, []) });
    }),
  );

  server.registerTool(
    "delete_job",
    {
      title: "Delete job",
      description: "Permanently delete a job and its saved submissions. Prefer update_job with a closing status (stale, withdrawn, abandoned, closed) unless the job was added by mistake.",
      inputSchema: { job_id: z.number().int() },
      annotations: { destructiveHint: true },
    },
    safe(async ({ job_id }) => {
      const job = await requireJob(job_id);
      await deleteJob(job.id);
      return json({ deleted: jobSummary(job) });
    }),
  );

  server.registerTool(
    "check_job_status",
    {
      title: "Check if a posting is still open",
      description: "Fetch the job's URL and check whether the posting has been taken down. An active job whose posting is gone is moved to 'closed' (restorable).",
      inputSchema: { job_id: z.number().int() },
      annotations: { openWorldHint: true },
    },
    safe(async ({ job_id }) => {
      const job = await requireJob(job_id);
      if (!job.url) return fail("This job has no URL to check.");
      const { result, closed } = await checkAndCloseJob(job);
      return json({ ...result, status_changed: closed ? `${job.status} → closed` : undefined });
    }),
  );

  server.registerTool(
    "save_submission",
    {
      title: "Save submission",
      description: "Attach a text document to a job — a cover letter, tailored resume, application answers — so it shows under the job's submissions in the app.",
      inputSchema: {
        job_id: z.number().int(),
        type: z.string().max(50).describe("e.g. cover_letter, resume, answers, package, other"),
        label: z.string().max(500),
        content: z.string(),
        format: z.enum(["md", "txt"]).optional().describe("Defaults to md."),
      },
    },
    safe(async ({ job_id, type, label, content, format }) => {
      const job = await requireJob(job_id);
      const sub = await createSubmission({ job_id: job.id, type, label, format: format ?? "md", content });
      return json({ id: sub.id, job_id: job.id, type: sub.type, label: sub.label, created_at: sub.created_at });
    }),
  );

  server.registerTool(
    "update_submission",
    {
      title: "Update submission",
      description:
        "Change a text submission's label, text or format. The text replaces the whole document, so read it with get_job first. PDF submissions can only be replaced in the app.",
      inputSchema: {
        job_id: z.number().int(),
        submission_id: z.number().int(),
        label: z.string().max(500).optional(),
        content: z.string().max(MAX_CONTENT_CHARS).optional(),
        format: z.enum(["md", "txt"]).optional(),
      },
    },
    safe(async ({ job_id, submission_id, label, content, format }) => {
      const { job, submission } = await requireSubmission(job_id, submission_id);
      if (submission.format === "pdf" && (content !== undefined || format !== undefined)) {
        return fail("This submission is a PDF. Only its label can be changed here; replace the file in the app, or save a new text submission.");
      }
      if (label === undefined && content === undefined && format === undefined) return fail("Nothing to update.");
      const updated = await updateSubmission(submission.id, job.id, { label, content, format });
      return json({ id: updated!.id, job_id: job.id, type: updated!.type, label: updated!.label, format: updated!.format, chars: updated!.content.length });
    }),
  );

  server.registerTool(
    "delete_submission",
    {
      title: "Delete submission",
      description: "Permanently delete a document saved under a job.",
      inputSchema: { job_id: z.number().int(), submission_id: z.number().int() },
      annotations: { destructiveHint: true },
    },
    safe(async ({ job_id, submission_id }) => {
      const { job, submission } = await requireSubmission(job_id, submission_id);
      await deleteSubmission(submission.id, job.id);
      return json({ deleted: { id: submission.id, job_id: job.id, type: submission.type, label: submission.label } });
    }),
  );

  // ── Resumes & candidate profile ─────────────────────────────────────────

  server.registerTool(
    "list_resumes",
    {
      title: "List resumes",
      description: "Saved resume versions. The first is the default used when no resume_id is given.",
      annotations: { readOnlyHint: true },
    },
    safe(async () => json({ resumes: (await listResumes(userId)).map(resumeSummary) })),
  );

  server.registerTool(
    "get_resume",
    {
      title: "Get resume",
      description: "Full text of a resume. Omit resume_id for the default resume.",
      inputSchema: { resume_id: z.number().int().optional() },
      annotations: { readOnlyHint: true },
    },
    safe(async ({ resume_id }) => {
      const r = await pickResume(resume_id);
      return json({ ...resumeSummary(r), content: r.content });
    }),
  );

  server.registerTool(
    "create_resume",
    {
      title: "Create resume version",
      description: "Save a new resume version (e.g. one tailored to a specific job). Existing resumes are never modified.",
      inputSchema: {
        name: z.string().max(200),
        content: z.string().describe("Plain-text or markdown resume."),
        tags: z.array(z.string()).optional(),
        make_default: z.boolean().optional(),
      },
    },
    safe(async ({ name, content, tags, make_default }) => {
      const r = await createResume(userId, { name, content, tags, is_default: make_default });
      return json(resumeSummary(r));
    }),
  );

  server.registerTool(
    "update_resume",
    {
      title: "Update resume",
      description:
        "Rename a resume, replace its text, add tags, or make it the default. New text replaces the whole resume, so read it with get_resume first; to keep the original, use create_resume instead.",
      inputSchema: {
        resume_id: z.number().int(),
        name: z.string().max(200).optional(),
        content: z.string().optional().describe("Plain-text or markdown resume. Replaces the existing text."),
        add_tags: z.array(z.string().max(100)).optional().describe("Tags to add, such as a company name."),
        make_default: z.literal(true).optional().describe("Make this the default resume. To change the default, set it on another resume."),
      },
    },
    safe(async ({ resume_id, name, content, add_tags, make_default }) => {
      const current = await pickResume(resume_id);
      if (name === undefined && content === undefined && !add_tags?.length && !make_default) return fail("Nothing to update.");
      await updateResume(current.id, userId, { name, content, is_default: make_default });
      for (const tag of add_tags ?? []) if (tag.trim()) await addResumeTag(current.id, userId, tag.trim());
      return json(resumeSummary(await pickResume(current.id)));
    }),
  );

  server.registerTool(
    "delete_resume",
    {
      title: "Delete resume",
      description: "Permanently delete a resume version. Scores already saved on jobs keep the resume's name.",
      inputSchema: { resume_id: z.number().int() },
      annotations: { destructiveHint: true },
    },
    safe(async ({ resume_id }) => {
      const resume = await pickResume(resume_id);
      await deleteResume(resume.id, userId);
      return json({ deleted: resumeSummary(resume) });
    }),
  );

  server.registerTool(
    "get_candidate_profile",
    {
      title: "Get candidate profile",
      description:
        "The candidate's grounding documents: the positive profile (what can be claimed) and the negative profile / gaps (what cannot, plus standing reframes), along with the application fields (name, contact details, links, current role). Read this before writing anything on the candidate's behalf.",
      annotations: { readOnlyHint: true },
    },
    safe(async () => {
      const docs = await getCandidateProfiles(userId);
      const fields = userId != null ? await applicationFields() : null;
      return json({ positive_profile: docs.profile, negative_profile_gaps: docs.gaps, application_fields: fields });
    }),
  );

  server.registerTool(
    "update_candidate_doc",
    {
      title: "Update candidate document",
      description: "Replace the positive profile or the gaps document. This overwrites the whole document — read it first and send the full revised text.",
      inputSchema: {
        kind: z.enum(["profile", "gaps"]),
        content: z.string().max(100_000),
      },
      annotations: { destructiveHint: true, idempotentHint: true },
    },
    safe(async ({ kind, content }) => {
      const doc = await upsertCandidateDoc(userId, kind, content);
      return json({ kind: doc.kind, chars: doc.content.length, updated_at: doc.updated_at });
    }),
  );

  server.registerTool(
    "update_application_fields",
    {
      title: "Update application fields",
      description:
        "Change the application fields on the Profile page: the name, contact details, links and current role used to fill in application forms. Only the fields given change; send an empty string to clear one.",
      inputSchema: {
        fields: z.object(Object.fromEntries(APPLICATION_FIELDS.map((f) => [f.key, z.string().max(2000).optional().describe(f.label)])) as Record<ApplicationFieldKey, z.ZodOptional<z.ZodString>>),
      },
    },
    safe(async ({ fields }) => {
      const changes = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
      if (Object.keys(changes).length === 0) return fail("Nothing to update.");
      const next = { ...(await applicationFields()), ...changes };
      await updateProfileData(requireUser(), JSON.stringify(next));
      return json({ application_fields: await applicationFields() });
    }),
  );

  // ── Search plan ─────────────────────────────────────────────────────────

  server.registerTool(
    "get_search_plan",
    {
      title: "Get search plan",
      description:
        "The notes on the Prepare page: the search direction (focus), feedback and reflections from recruiters and interviews (feedback), and what to improve or learn next (learning). Also lists skills that recur across the postings still being explored (saved or applying), with the jobs that name each one.",
      annotations: { readOnlyHint: true },
    },
    safe(async () => {
      const id = requireUser();
      const [plan, { patterns, postingCount }] = await Promise.all([getSearchPlan(id), searchPatterns(id)]);
      return json({ plan, recurring_skills: patterns, postings_read: postingCount });
    }),
  );

  server.registerTool(
    "update_search_plan",
    {
      title: "Update search plan",
      description:
        "Replace one or more of the notes on the Prepare page: focus, feedback, or learning. Each one given replaces that note's whole text, so read it with get_search_plan first; notes not given are kept.",
      inputSchema: {
        focus: SearchPlanSchema.shape.focus.optional().describe("Your search direction: the kind of work, team, or problem being looked for."),
        learning: SearchPlanSchema.shape.learning.optional().describe("What to improve or learn next."),
        feedback: SearchPlanSchema.shape.feedback.optional().describe("Feedback and reflections from recruiters and interviews."),
      },
    },
    safe(async (changes) => {
      const id = requireUser();
      const given = Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined));
      if (Object.keys(given).length === 0) return fail("Nothing to update.");
      const plan = await saveSearchPlan(id, { ...(await getSearchPlan(id)), ...given });
      return json({ plan });
    }),
  );

  // ── Analysis ────────────────────────────────────────────────────────────

  server.registerTool(
    "run_ats_match",
    {
      title: "Run ATS match",
      description:
        "Score a resume against a job's posting with the app's deterministic ATS engine (0-100), save the score on the job, and return the missing skills and failing checks to fix.",
      inputSchema: {
        job_id: z.number().int(),
        resume_id: z.number().int().optional().describe("Defaults to the default resume."),
        save: z.boolean().optional().describe("Store the score on the job. Defaults to true."),
      },
    },
    safe(async ({ job_id, resume_id, save }) => {
      const job = await requireJob(job_id);
      if (!job.posting_text.trim()) return fail("This job has no posting text. Add it with update_job first.");
      const resume = await pickResume(resume_id);
      const report = analyze({
        resumeText: resume.content,
        jobText: job.posting_text,
        company: job.company,
        jobTitle: job.title,
        jobUrl: job.url,
        fileName: "",
      });
      if (save !== false) {
        await saveMatchResult(job, report, resume.name);
        if (job.company) await addResumeTag(resume.id, userId, job.company);
      }
      return json({ job: `${job.company} — ${job.title}`, resume: resume.name, saved: save !== false, ...matchDigest(report) });
    }),
  );

  server.registerTool(
    "run_fitness_check",
    {
      title: "Run fitness check (rule-based)",
      description:
        "Fast, rule-based 1-10 pursuit score for a job against the candidate profile and gaps. Saves the report on the job. For the full reasoned check, use get_fitness_brief + save_fitness_report instead.",
      inputSchema: { job_id: z.number().int() },
    },
    safe(async ({ job_id }) => {
      const job = await requireJob(job_id);
      if (!job.posting_text.trim()) return fail("This job has no posting text. Add it with update_job first.");
      const { result } = await runRuleBasedFitness(userId, job);
      return { content: [{ type: "text" as const, text: renderFitnessText(result) }] };
    }),
  );

  async function fitnessBrief(jobId: number) {
    const job = await requireJob(jobId);
    const posting = job.posting_text.trim();
    if (!posting) throw new Error("This job has no posting text. Add it with update_job first.");
    const { profile, gaps } = await requireCandidateDocs(userId).catch((err) => {
      if (err instanceof MissingCandidateDocsError) {
        throw new Error(`${err.message} Add with update_candidate_doc, or use run_fitness_check for rule-based scoring.`);
      }
      throw err;
    });
    return { job, user_message: buildFitnessUserMessage({ profile, gaps, posting }) };
  }

  server.registerTool(
    "get_fitness_brief",
    {
      title: "Get fitness check brief",
      description:
        "Everything needed to run the app's full fitness check yourself: the scoring instructions, the candidate's profile and gaps, and the posting. Follow the instructions, produce a report matching output_schema, then call save_fitness_report.",
      inputSchema: { job_id: z.number().int() },
      annotations: { readOnlyHint: true },
    },
    safe(async ({ job_id }) => {
      const { job, user_message } = await fitnessBrief(job_id);
      return json({
        job_id: job.id,
        instructions: FITNESS_SYSTEM_PROMPT,
        input: user_message,
        output_schema: z.toJSONSchema(FitnessResultSchema, { io: "input" }),
        next_step: `Call save_fitness_report with job_id ${job.id} and the report object.`,
      });
    }),
  );

  server.registerTool(
    "save_fitness_report",
    {
      title: "Save fitness report",
      description: "Validate and store a fitness report produced from get_fitness_brief. Returns the rendered report.",
      inputSchema: {
        job_id: z.number().int(),
        report: z.record(z.string(), z.unknown()).describe("Object matching output_schema from get_fitness_brief."),
      },
    },
    safe(async ({ job_id, report }) => {
      const job = await requireJob(job_id);
      const parsed = FitnessResultSchema.safeParse(report);
      if (!parsed.success) return fail(`Report doesn't match the schema: ${z.prettifyError(parsed.error)}`);
      const result = completeFitnessResult(parsed.data, job);
      await saveFitnessResult(job, result);
      return { content: [{ type: "text" as const, text: renderFitnessText(result) }] };
    }),
  );

  server.registerPrompt(
    "fitness_check",
    {
      title: "Fitness check",
      description: "Run the full fitness check on a job and save the report.",
      argsSchema: { job_id: z.string().describe("Job id (see list_jobs).") },
    },
    async ({ job_id }) => {
      const { job, user_message } = await fitnessBrief(Number(job_id));
      return {
        messages: [
          {
            role: "user" as const,
            content: {
              type: "text" as const,
              text: [
                FITNESS_SYSTEM_PROMPT,
                "",
                user_message,
                "",
                `When done, call the save_fitness_report tool with job_id ${job.id} and the report, then show me the rendered result.`,
              ].join("\n"),
            },
          },
        ],
      };
    },
  );

  return server;
}
