import type { Metadata } from "next";
import Link from "next/link";
import { CodeBlock } from "@/components/ui/CodeBlock";

// The guide to using Job Search from Claude. Public: the landing page links
// here, so it must render for signed-out visitors ("/help" is in publicPaths in
// src/proxy.ts). Signed in, it opens beside the app sidebar.

export const metadata: Metadata = {
  title: "Claude guide — Job Search",
  description: "Connect Job Search to your Claude account, then ask Claude to save postings, check your fit, prepare applications and keep your tracker current.",
};

const SERVER_URL = "https://job.fieldlines.io/api/mcp";

const SECTIONS = [
  ["setup", "Setup"],
  ["profile", "Candidate profile"],
  ["requests", "Example requests"],
  ["permissions", "Permissions"],
  ["troubleshooting", "Troubleshooting"],
  ["disconnect", "Disconnect"],
] as const;

type SectionId = (typeof SECTIONS)[number][0];

interface Request { ask: string; result: React.ReactNode }

const REQUESTS: { title: string; items: Request[] }[] = [
  {
    title: "Saving jobs",
    items: [
      { ask: "Save this job: [paste the link]", result: "Claude reads the posting and saves the company, title, location, pay and full description." },
      { ask: "Save this job. Here’s the posting: [paste the text]", result: "Use this for LinkedIn and other sites that need you to sign in, because Claude can’t open those pages from a link." },
      { ask: "Check whether my saved postings are still open.", result: "Claude visits each posting and marks the ones that were taken down as Posting closed." },
    ],
  },
  {
    title: "Choosing jobs",
    items: [
      { ask: "Which of my saved jobs should I apply to first, and why?", result: "Claude compares your saved jobs, including any fit scores they already have." },
      { ask: "Run the full fit check on the Acme job.", result: "Claude scores the job from 1 to 10 against your candidate profile. The report appears on the job’s Fit tab." },
    ],
  },
  {
    title: "Applying",
    items: [
      { ask: "How well does my resume match the Acme posting? What’s missing?", result: "Claude runs the resume match and lists the skills and checks to fix." },
      { ask: "Tailor my resume for the Acme job and save it as a new version.", result: "The new version appears in Settings, under Resumes. Your original stays as it was." },
      { ask: "Draft a cover letter for Acme. Save it to the job once I approve it.", result: "The letter appears on the job’s Application tab, under Submission." },
    ],
  },
  {
    title: "Tracking",
    items: [
      { ask: "I applied to Acme today.", result: "Claude changes the status to Applied and records the date." },
      { ask: "Acme booked a recruiter screen for Tuesday at 2 pm. Update the job.", result: "Claude changes the status, adds a dated note and updates the summary at the top of the job." },
      { ask: "What needs my attention this week?", result: "Claude looks through your jobs for upcoming interviews and next steps." },
    ],
  },
  {
    title: "Interviewing",
    items: [
      { ask: "Run a mock interview with me for the Acme job.", result: "Claude asks questions based on the posting and your candidate profile." },
      { ask: "Here’s how the interview went: [your notes]. Add what I learned to my Prepare notes.", result: "Claude updates the feedback and learning notes on the Prepare page." },
    ],
  },
];

function H2({ id }: { id: SectionId }) {
  return <h2 id={id} className="mt-12 mb-3 scroll-mt-20 text-lg font-semibold">{SECTIONS.find(([s]) => s === id)![1]}</h2>;
}

function H3({ children }: { children: React.ReactNode }) {
  return <h3 className="mt-7 mb-2 text-sm font-semibold">{children}</h3>;
}

/** Something to type to Claude. */
function Ask({ children }: { children: React.ReactNode }) {
  return <div className="rounded-md bg-muted px-3 py-2 font-medium">{children}</div>;
}

function Out({ href, children }: { href: string; children: React.ReactNode }) {
  return <a href={href} target="_blank" rel="noreferrer" className="underline">{children}</a>;
}

export default function ClaudeGuidePage() {
  return (
    <main className="w-full px-5 py-12 text-sm leading-relaxed">
      {/* The width limit sits inside main: beside the app sidebar, main is stretched to fill the page. */}
      <div className="mx-auto max-w-2xl [&_li]:mt-2 [&_ol]:mt-3 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:mt-3 [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:pl-5">
        <h1 className="text-2xl font-bold">Claude guide</h1>
        <p className="text-base text-secondary">
          Connect Job Search to your Claude account and run your job search by talking to Claude. It can save
          postings, check your fit, draft applications and keep your tracker current. It uses your Claude plan, so
          you don&rsquo;t need an API key.
        </p>

        <nav aria-label="On this page" className="mt-5 flex flex-wrap gap-x-4 gap-y-1">
          {SECTIONS.map(([id, label]) => <a key={id} href={`#${id}`} className="underline">{label}</a>)}
        </nav>

        <H2 id="setup" />
        <p>
          You need a Job Search account and a Claude account. Any Claude plan works, but the Free plan allows only one
          custom connector. Set it up once on the web, and it also works in Claude&rsquo;s desktop and mobile apps.
        </p>
        <ol>
          <li>Open <Out href="https://claude.ai/customize/connectors">Connectors in Claude</Out>.</li>
          <li>Click <strong>Add</strong>, then <strong>Add custom connector</strong>.</li>
          <li>
            Paste this address and click <strong>Continue</strong>. If Claude asks for a name, enter Job Search.
            <div className="mt-2"><CodeBlock code={SERVER_URL} hasCopyButton isWrapped width="100%" size="sm" /></div>
          </li>
          <li>Keep the sign-in options Claude selected and click <strong>Add</strong>.</li>
          <li>If you see <strong>Connect</strong>, click it.</li>
          <li>Sign in with the Google account you use for Job Search, then click <strong>Allow</strong>.</li>
        </ol>
        <p>To check that it works, start a new chat and ask:</p>
        <div className="mt-2"><Ask>What&rsquo;s in my job search?</Ask></div>

        <H3>Team and Enterprise plans</H3>
        <p>
          An Owner of your Claude organization has to add the connector first, under Organization settings, then
          Connectors. After that, find it in <Out href="https://claude.ai/customize/connectors/yours">your connectors</Out> and
          click <strong>Connect</strong>. If this is a work account, consider using a personal one for your job search.
        </p>

        <H3>Claude Code</H3>
        <p>If you use Claude Code, run this command, then type <code>/mcp</code> in Claude Code and sign in.</p>
        <div className="mt-2">
          <CodeBlock code={`claude mcp add --transport http --scope user jobsearch ${SERVER_URL}`} language="bash" hasLanguageLabel={false} hasCopyButton isWrapped width="100%" size="sm" />
        </div>

        <H2 id="profile" />
        <p>
          Claude writes better applications when it knows what you have and haven&rsquo;t done. Job Search keeps that in two
          documents: a positive profile of the experience you can claim, and a negative profile of your gaps. The full
          fit check needs both.
        </p>
        <p>
          Both also hold what you want from a job. Put the level, industries and location you&rsquo;re looking for in the
          positive profile. Put anything you won&rsquo;t accept, such as heavy travel or five days a week in the office, in
          the negative profile under the heading &ldquo;Hard stops&rdquo;. The fit check marks those jobs Do not pursue.
        </p>
        <p>
          Add a resume in <Link href="/profile?tab=resumes" className="underline">Settings, under Resumes</Link>, then
          ask Claude to help you write them:
        </p>
        <div className="mt-2">
          <Ask>
            Read my resume in Job Search, then interview me one question at a time about my experience, my gaps, what I want and what I won&rsquo;t accept. When
            we&rsquo;re done, draft my positive and negative profiles, and save them once I approve.
          </Ask>
        </div>

        <H2 id="requests" />
        <p>Ask in your own words, and name the company so Claude finds the right job.</p>
        {REQUESTS.map((group) => (
          <section key={group.title}>
            <H3>{group.title}</H3>
            <div className="space-y-4">
              {group.items.map(({ ask, result }) => (
                <div key={ask}>
                  <Ask>{ask}</Ask>
                  <div className="mt-1.5 px-3 text-secondary">{result}</div>
                </div>
              ))}
            </div>
          </section>
        ))}
        <p className="!mt-8">
          Claude can&rsquo;t submit applications through Job Search, so you still send each one yourself. Check anything it writes
          for accuracy before you send it.
        </p>

        <H2 id="permissions" />
        <p>
          Once connected, Claude can read, change and delete what&rsquo;s in your Job Search account. It can&rsquo;t see your AI
          provider keys or access tokens, and it can add to a job&rsquo;s notes but not erase them.
        </p>
        <ul>
          <li>
            <strong>Let Claude ask first.</strong> Claude asks before it uses a tool. Choosing <strong>Always
            allow</strong> is convenient for tools that only read. For tools that change or delete things, keep the question on.
          </li>
          <li>
            <strong>Deleting is permanent.</strong>{" "}
            Deleted jobs, resumes and documents can&rsquo;t be restored. Replacing the
            text of a resume or profile can&rsquo;t be undone either.
          </li>
          <li>
            <strong>Take care with Research.</strong>{" "}
            Claude&rsquo;s Research mode can use tools without asking. Turn Job Search
            off for that chat first, from the <strong>+</strong> menu, under Connectors.
          </li>
          <li>
            <strong>What Claude reads goes to Anthropic.</strong>{" "}
            It becomes part of your Claude conversation, under your
            Claude account&rsquo;s privacy settings. Our <Link href="/privacy" className="underline">privacy policy</Link> covers
            what Job Search keeps.
          </li>
        </ul>

        <H2 id="troubleshooting" />
        <H3>Claude doesn&rsquo;t use Job Search</H3>
        <p>
          In your chat, click <strong>+</strong>, open Connectors and make sure Job Search is on. Then mention Job Search in
          your request.
        </p>
        <H3>Claude says you have no jobs</H3>
        <p>You may have signed in with a different Google account. Disconnect Job Search in Claude, connect it again and choose the account you use here.</p>
        <H3>Claude can&rsquo;t read a posting</H3>
        <p>
          The site may need a sign-in or block automated visitors. Paste the posting&rsquo;s text into the chat, or save the
          job with the <Link href="/profile?tab=extension" className="underline">Chrome extension</Link>.
        </p>
        <H3>The fit check won&rsquo;t run</H3>
        <p>
          The job needs its full posting text, and you need both documents in your{" "}
          <Link href="/profile?tab=candidate" className="underline">candidate profile</Link>.
        </p>
        <H3>A new feature is missing</H3>
        <p>Claude may be using an older list of tools. Disconnect Job Search in Claude, then connect it again.</p>

        <H2 id="disconnect" />
        <p>
          In Claude, open Job Search in <Out href="https://claude.ai/customize/connectors/yours">your connectors</Out> and
          click <strong>Disconnect</strong>. To sign out Claude and every other connected app at once,
          go to <Link href="/profile?tab=ai" className="underline">Settings, under AI &amp; connectors</Link>, and
          click <strong>Disconnect all apps</strong>. Your Job Search data stays where it is.
        </p>
      </div>
    </main>
  );
}
