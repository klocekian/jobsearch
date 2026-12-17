# Resume Match Engine

Takes a resume and a job posting and produces a structured analysis of how well the
resume positions the candidate for that specific role, calibrated to the criteria
ATS (Applicant Tracking Systems) use.

This implements the analysis modules of the product spec in
`.context/attachments/.../pasted_text...txt`, and the report UI mirrors the reference
Jobscan Match Reports.

## Search workspace

Signed-in users start at `/jobs`, organized around **Explore → Prepare → Applications**.
Explore collects saved and in-preparation roles, with search, shortlist, and fit sorting.
Its compact table opens a posting preview alongside the list. A persistent sidebar
connects the three phases, the full tracker, and job-specific workspaces.
Prepare holds reusable resumes, editable search direction, feedback, and learning notes.
Its recurring skill signals use the existing curated vocabulary and link back to the
saved postings where they appear. An Applications board groups preparation, waiting, conversations,
and ended applications; it does not infer feedback from a lack of response.

The full tracker, imports, posting-status checks, and archive live at
`/jobs?view=tracker`. A job's workspace (`/jobs/:id`) puts the posting beside its
analysis: Fit, Resume check, Prepare (tailored resume, cover letter, candidate
profile) and Application (notes and what was submitted). Links from the search
views open the Prepare or Application tab directly.

## UI

The app has no third-party component library. Shared controls live in
`src/components/ui/` (buttons, fields, tabs, banners, table, dialogs, page shell),
styled by CSS modules over the tokens in `src/app/globals.css`; Tailwind utilities
still work alongside them. Icons are a bundled subset of Tabler in
`src/components/iconstack/`.

Preparation notes are stored per authenticated user through `/api/search-plan`.
“Save as new version” creates a separate resume without overwriting its source;
it is not an automatic version history or a comparison of application outcomes.


## What it does

Paste a resume and a job description, hit **Analyze**, and get a Match Report with:

- **Searchability (ATS structural)** — contact completeness, summary section, section
  headings, exact job-title match, date formatting, education match, file type/naming.
- **Hard & Soft Skills** — skills extracted from the job description via a curated
  taxonomy + synonym map, reported as `resume count / job-description count` and
  classified matched / missing / over-indexed.
- **Recruiter Tips** — job-level alignment, measurable-results density, tone/cliché
  detection, web presence, word count.
- **AI Authorship Detection** — probabilistic signals (action-verb patterning, lexical
  uniformity, generic quantification, parallel-structure density, specificity deficit)
  reported as a confidence band, never a binary verdict.

Plus two more tabs:

- **Job Description** — the posting with matched skills underlined green, missing skills red.
- **Cover Letter** — generates a cover letter from your resume + the posting using Claude
  (Sonnet 5 by default). It articulates why you're a match by mapping your real experience to the
  role's requirements, and ties the job to your interests (add an optional note about what draws
  you to the role). The prompt is grounded — it never fabricates experience the resume doesn't
  support. Generation runs server-side via `POST /api/cover-letter`, so the API key never reaches
  the browser.

## Tests

```
pnpm typecheck && pnpm lint
pnpm test:unit     # AI layer against faked provider responses (no keys needed)
pnpm build && pnpm test:http   # API + MCP against `next start` on a throwaway SQLite file
pnpm test:e2e      # the built app in headless Chrome (needs Google Chrome installed)
```

After changing the fit check's instructions (`src/lib/fitness/prompt.ts`), also run
`pnpm exec tsx --tsconfig tsconfig.json tests/fitness/calibrate.mts`. It scores made-up candidates
and postings with Claude Code on your own plan, so it isn't part of CI.

`tests/http` covers sign-in and per-user ownership on every route, the shared job rules through
both the API and the MCP endpoint, and the server-AI-key allowlist. `tests/e2e` drives the
pages in a browser: no render or hydration errors, onboarding, list sort, the auto-closed banner,
status changes, a fitness run, the delete dialog and profile fields. CI
(`.github/workflows/ci.yml`) runs all of it on every pull request.

## Architecture

The analysis engine is pure, deterministic TypeScript with no external API
dependencies — it runs entirely in the browser, so analysis works out of the box.
Only the **Cover Letter** tab calls an LLM, through a server-side route that reads
`ANTHROPIC_API_KEY` from the environment (set it in your shell or `.env.local`).

Users normally connect their own AI provider under Profile → AI. The server's own keys
(`ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN`, `GEMINI_API_KEY`, `GROK_API_KEY`,
`MISTRAL_API_KEY`) are a fallback billed to whoever runs the server, so in production only the
emails listed in `SERVER_AI_EMAILS` (comma-separated) may use them. Leave it unset locally and
every signed-in user gets the fallback.

Each user gets an hourly allowance of AI calls (60) and outside page fetches (200; a bulk
"check closed" costs one per job it checks). Past it, those routes answer 429 with a
`Retry-After`. Override with `RATE_LIMIT_AI_PER_HOUR` / `RATE_LIMIT_FETCH_PER_HOUR`.

```
src/lib/analysis/
  types.ts          data model (MatchReport and friends)
  taxonomy.ts       curated skills + synonym/variant map
  text.ts           shared text utilities
  searchability.ts  Module 1: ATS structural analysis
  skills.ts         Module 2: keyword & skills matching
  recruiter.ts      Module 3: recruiter signal analysis
  ai-detection.ts   Module 4: AI authorship detection
  analyze.ts        orchestrator + overall score
  samples.ts        sample resume + JD (pre-loaded)
src/lib/pdf.ts      client-side PDF text extraction (pdfjs)
src/app/api/cover-letter/route.ts   server-side Claude call (cover letter)
src/components/     React UI (report, JD view, cover letter)
```

Each module is an isolated pure function over `{ resumeText, jobText, ... }`, so they
can be tested independently.

## Getting Started

```bash
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000). The form is pre-filled with a
sample resume and job description so you can analyze immediately.

## MCP server

The job tracker is exposed to MCP clients (Claude, ChatGPT, Claude Code) so an assistant can
read and update the search directly. Tools live in `src/mcp/server.ts`:

| Area | Tools |
| --- | --- |
| Pipeline | `pipeline_summary`, `list_jobs`, `get_job`, `add_job`, `update_job`, `delete_job`, `check_job_status`, `save_submission` |
| Resumes & profile | `list_resumes`, `get_resume`, `create_resume`, `get_candidate_profile`, `update_candidate_doc` |
| Analysis | `run_ats_match`, `run_fitness_check`, `get_fitness_brief`, `save_fitness_report` |

Plus a `fitness_check` prompt. The AI fitness check runs on the client's model rather than
the app's configured provider: `get_fitness_brief` returns the app's exact prompt and output
schema, and `save_fitness_report` validates and stores the result.

### Hosted (`/api/mcp`)

Streamable HTTP, stateless. The URL and setup steps are in **Profile → AI → Connect Claude & ChatGPT**.

- **OAuth 2.1** for connectors: `/.well-known/oauth-protected-resource` →
  `/.well-known/oauth-authorization-server` → `/api/oauth/register` (dynamic registration) →
  `/api/oauth/authorize` (Google sign-in if needed, then a consent page at `/oauth/consent`) →
  `/api/oauth/token` (PKCE S256; access 1h, refresh 30d). Nothing OAuth-related is stored:
  client ids, codes and tokens are HMAC-signed with a key derived from `SESSION_SECRET`.
  Client ids carry their registered redirect URIs, which `/authorize` enforces.
  "Disconnect all connected apps" bumps `users.mcp_oauth_epoch`, which revokes every token
  issued so far.
- **Personal access tokens** (`jbs_pat_…`) for scripts, sent as `Authorization: Bearer`.
  Only a SHA-256 hash is stored (`api_tokens`); the plaintext is shown once.
- `SESSION_SECRET` must stay stable across deploys — rotating it disconnects every client.
  Set `MCP_PUBLIC_ORIGIN` if a proxy hides the public host (issuer and resource URLs must
  match what clients reached).

### Local (stdio)

```bash
pnpm mcp
```

Reads the same database as the app: `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` if set,
otherwise `data/jobsearch.db`. `JOBSEARCH_USER_EMAIL` picks the user (optional when the
database has one); `JOBSEARCH_ENV_FILE` loads those variables from a file. Claude Code picks
up `.mcp.json` in this repo automatically.
