/** What changed in the app, newest first. Each entry is one week (Monday date). */
export interface ChangelogEntry {
  date: string; // YYYY-MM-DD, the week's Monday
  changes: string[];
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    date: "2026-12-14",
    changes: [
      "Resume PDFs now come in a Lucid template you can pick, and the app flags text that would parse badly and blocks export until it is fixed.",
      "Moved the resume workflow into the Resume tab.",
      "Added a Ready to apply status, with chips you can act on, and corrected the fit badge scale.",
      "Cover letters and tailored resumes are now checked for AI-sounding phrases and fixed, using your saved writing voice.",
      "Cover letters have a selectable length and a sign-off, and each rewrite stage can be cancelled.",
      "Fit checks are cheaper and faster: an unchanged posting reuses its last AI result, and the app warns when a long posting was cut short.",
      "Claude now uses Sonnet by default.",
      "The rule-based fit score ignores filler words and matches gaps more accurately.",
    ],
  },
  {
    date: "2026-12-07",
    changes: [
      "Claude and ChatGPT can now edit and delete resumes and the documents saved under a job.",
      "Claude and ChatGPT can now read a job posting from a link and save it to your tracker, even without their own web access.",
      "Claude and ChatGPT can now update your application fields and the search direction, feedback and learning notes on the Prepare page.",
      "The fit check with AI now takes your limits and preferences, such as travel, office days, level and industry, from your own candidate profile.",
      "When your chosen AI provider rejects its key or its account has no plan, AI requests now use your next connected provider, and Settings says what is wrong.",
      "Added a guide to using Job Search from Claude, linked from the home page and from the app's sidebar.",
      "The screen for connecting Claude or ChatGPT now says everything the app will be able to read, change and delete.",
      "Added this changelog, linked from the home page and from the app's sidebar.",
      "Disconnecting Claude in Settings now removes its key, instead of Claude showing as connected again.",
      "Settings now says which AI providers have a free tier and which are paid, and how to pay for each.",
      "While an AI fit check runs, the Fit and Resume match tabs show which provider is working and for how long.",
      "Gemini now uses Gemini 3.6 Flash by default, which answers fit checks in about 20 seconds instead of one to two minutes, and switches to the other Flash model when one is busy.",
    ],
  },
  {
    date: "2026-11-30",
    changes: [
      "Renamed statuses and groups so each has one short name: Preparing, Recruiter screen, No response, Posting closed, Interviewing and Finished.",
      "Added a hover definition for every status.",
      "Replaced Starred with Shortlisted, so the same word is used everywhere.",
      "Redrew the pipeline so each stage shows its share of all jobs, with separate rows for Rejected, Withdrew and Lapsed jobs.",
      "Gave declined offers their own row in the pipeline.",
      "Turned on the “with AI” option for the fit check by default, with a Connect AI button when no AI provider is set up.",
      "Added company logos beside jobs.",
    ],
  },
  {
    date: "2026-11-23",
    changes: [
      "Redesigned the app around three spaces, Explore, Prepare and Applications, with a sidebar that stays in view.",
      "Redesigned the job page with the posting beside its analysis tabs: Fit, Resume check, Prepare and Application.",
      "Added a Prepare space for reusable resumes, search direction, feedback and learning notes.",
      "Improved dark mode across the whole app.",
      "Showed the application pipeline as one dot per job.",
      "Made every table sortable by clicking its column headers, with status sorted in pipeline order.",
      "Updated the landing page with new screenshots and features.",
    ],
  },
  {
    date: "2026-11-16",
    changes: [
      "Pointed the Chrome extension at the app's new address, job.fieldlines.io.",
    ],
  },
  {
    date: "2026-10-05",
    changes: [
      "Added a Fitness check that scores each job from 1 to 10 against your candidate profile, with an option to run it with AI.",
      "Added support for Claude, Gemini, Grok and Mistral as AI providers, with AI settings in your profile.",
      "Added a connector that lets Claude and ChatGPT read and update your job search directly.",
      "Added a way to import jobs from a Google Sheet or a CSV file.",
      "Combined the pipeline chart and the jobs list on one page, with a sticky toolbar and table header.",
      "Added a dark mode and made brand red the accent color.",
      "Reorganized the job page into Profile, Resume, Application and Tools tabs, with Fit, ATS pass and AI slop reports.",
      "Added previous and next job buttons in the top bar and moved the status menu there.",
      "Added a job activity banner showing stage, upcoming events, latest interaction and next steps.",
      "Asked you to confirm jobs that were closed automatically, and added a link and dismiss button to the notice.",
      "Added sample markdown templates to the candidate profile.",
      "Made the ATS match badge in the jobs table color-coded.",
      "Kept confirmed closed jobs in their original stage in the pipeline.",
      "Improved text contrast throughout the app.",
      "Fixed the Allow button on the connector consent page and the Sign out of Google button in your profile.",
      "Fixed AI requests failing on Mistral rate limits and long responses.",
      "Stopped equal-opportunity statements and company boilerplate from affecting fitness scores.",
      "Made sure each person's jobs and resumes are visible only to them.",
    ],
  },
  {
    date: "2026-09-07",
    changes: [
      "Fixed several Chrome extension capture problems and added an option to choose which server it connects to.",
      "Made the extension's recent clips list collapsible.",
      "Cleaned up formatting in saved job posting text.",
      "Added feedback on the extension's refresh button.",
    ],
  },
  {
    date: "2026-07-13",
    changes: [
      "Removed the Schedule tab and the Google Calendar permission request from sign-in.",
    ],
  },
  {
    date: "2026-07-06",
    changes: [
      "Made the jobs table and job page work on phones.",
      "Fixed slow navigation, the starred filter and an out-of-date Claude connection indicator.",
      "Made the app faster and more consistent from page to page.",
    ],
  },
  {
    date: "2026-06-29",
    changes: [
      "Added a pipeline chart with clickable stages, including a Total stage and a count of jobs that ended at each stage.",
      "Added Onsite, Recruiter and Interview stages.",
      "Added a daily check for closed job postings and a Check closed button.",
      "Added saved tailored resumes with company tags.",
      "Added report sub-tabs for Match and AI Detection.",
      "Added an editable job description and a refresh button to the Chrome extension.",
      "Added a Fill tab to the extension that fills application forms from your profile, with structured profile fields.",
      "Added clipping a job from selected text, a recent clips list, and detection of jobs you have already saved.",
      "Added a draggable divider between the panels in the job workspace.",
      "Added a way to add a resume from the job workspace header and to edit job header fields in place.",
      "Rendered notes as markdown and fixed dates to use Pacific time.",
      "Added a markdown preview for submissions.",
      "Made external links open in a new tab.",
      "Remembered your status filter and sort order when you leave and return to the jobs list.",
      "Fixed search so it waits for you to stop typing and ignores capital letters.",
      "Fixed submission downloads failing for file names with special characters.",
      "Fixed missing statuses in job lists and detail pages.",
      "Fixed Claude connection errors and made the steps for connecting clearer.",
      "Gave the whole app a consistent new look.",
    ],
  },
  {
    date: "2026-06-22",
    changes: [
      "Added sign-in with Google, a Profile page, and a separate Claude connection for each person.",
      "Added the job tracker, with a Chrome extension for saving jobs from their postings.",
      "Added filling job application forms from your profile through the Chrome extension.",
      "Added a Google Sheet job tracker integration and an Open button for job posting links.",
      "Fixed PDF export so markdown symbols no longer appear, and made GitHub and Substack links in resumes clickable.",
      "Kept Claude connected without asking you to sign in again.",
      "Polished the two-column job workspace and saved a job as applied automatically.",
      "Fixed contact details being missed when reading them from a resume.",
    ],
  },
  {
    date: "2026-06-15",
    changes: [
      "Added a resume match report with an ATS-style analysis, an AI-tailored rewrite and a cover letter.",
      "Added AI authorship detection with quoted evidence.",
    ],
  },
];
