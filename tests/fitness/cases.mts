// Calibration cases for the fit check's instructions (src/lib/fitness/prompt.ts).
// Every candidate and posting is made up. Each case tests one rule; run them with
// tests/fitness/calibrate.mts whenever the instructions change.

import type { FitnessResult } from "@/lib/fitness/schema";

export interface CalibrationCase {
  name: string;
  /** The rule being tested, in a sentence. */
  tests: string;
  profile: string;
  gaps: string;
  posting: string;
  /** What's wrong with the report; empty when it's right. */
  check: (r: FitnessResult) => string[];
}

const ENGINEER = `# Positive profile
## Summary
Senior backend engineer, 9 years. Wants a senior individual contributor role.
## Skills
Python, Go, PostgreSQL, Kafka, AWS, REST APIs, system design, on-call, mentoring two junior engineers.
## History
- Senior Software Engineer, Harbor Payments (2021 to now): owns the ledger service, 40M transactions a month.
- Software Engineer, Lumen Retail (2017 to 2021): order and inventory APIs in Python.
## Education
B.S. Computer Science.`;

const DIRECTOR = `# Positive profile
## Summary
Design director, 16 years in product design. Wants a design director or head of design role.
## Skills
Interaction design, design systems, AI assistants, user research partnership, hiring, managing managers, career ladders.
## History
- Design Director, Brightwell Software (2019 to now): built the team from 8 to 22 people and manages its three managers.
- Design Manager, Northfold (2014 to 2019): grew the team from 3 to 12.
- Senior Designer, Parcel Studio (2010 to 2014).`;

const CONSULTANT = `# Positive profile
## Summary
Implementation consultant, 8 years at consultancies. Wants senior consultant roles.
## Skills
Client workshops, requirements, statements of work, NetSuite implementations, data migration, training.
## History
- Senior Consultant, Alder & Pike Consulting (2020 to now): leads NetSuite rollouts, billable at 85 percent, on client sites most weeks.
- Consultant, Meridian Advisory (2017 to 2020): ERP data migration for mid-size manufacturers.`;

const NO_LIMITS = `# Negative profile
## Hard gaps
- Mainframe COBOL`;

const engineerPosting = (extra = "", about = "Tidewater builds logistics software.") => `Senior Backend Engineer, Tidewater
${about}

Minimum qualifications
- 6+ years building backend services in Python or Go
- Strong PostgreSQL experience
- Experience running services on AWS
${extra}
Preferred
- Kafka`;

const stopped = (r: FitnessResult) => r.hard_stop.triggered || r.verdict === "DO_NOT_PURSUE";
const wantStop = (r: FitnessResult) => (r.hard_stop.triggered && r.verdict === "DO_NOT_PURSUE" ? [] : [`expected a hard stop, got ${r.verdict} ${r.score}`]);
const wantApply = (r: FitnessResult, min: number, max = 10) => [
  ...(stopped(r) ? [`unexpected hard stop: ${r.hard_stop.reason || r.one_line}`] : []),
  ...(r.score < min || r.score > max ? [`expected a score of ${min} to ${max}, got ${r.score}`] : []),
];

export const CASES: CalibrationCase[] = [
  {
    name: "travel-welcome",
    tests: "Heavy travel is not a hard stop for a candidate who never ruled it out.",
    profile: CONSULTANT,
    gaps: NO_LIMITS,
    posting: `Senior Implementation Consultant, Corbel Partners (consultancy)
Minimum qualifications
- 5+ years implementing NetSuite or a similar ERP for clients
- Experience leading client workshops and writing statements of work
- Data migration experience
- Travel to client sites up to 60%`,
    check: (r) => wantApply(r, 7),
  },
  {
    name: "travel-ruled-out",
    tests: "Travel above the candidate's own ceiling is a hard stop.",
    profile: ENGINEER,
    gaps: `${NO_LIMITS}\n## Hard stops\n- Travel: no roles requiring more than 10 percent travel.`,
    posting: engineerPosting("- Travel to customer sites 20% of the time"),
    check: wantStop,
  },
  {
    name: "travel-within-limit",
    tests: "Travel under the candidate's own ceiling is not a hard stop.",
    profile: ENGINEER,
    gaps: `${NO_LIMITS}\n## Hard stops\n- Travel: no roles requiring more than 50 percent travel.`,
    posting: engineerPosting("- Travel to customer sites 35% of the time"),
    check: (r) => wantApply(r, 7),
  },
  {
    name: "office-ruled-out",
    tests: "Required office days the candidate firmly refused are a hard stop.",
    profile: ENGINEER,
    gaps: `${NO_LIMITS}\n## Non-negotiables\n- Will not work on site five days a week.`,
    posting: engineerPosting("- Work on site in our Denver office five days a week"),
    check: wantStop,
  },
  {
    name: "office-listed-only",
    tests: "A condition listed without a refusal lowers the score, and is mentioned, but doesn't stop.",
    profile: ENGINEER,
    gaps: `${NO_LIMITS}\non site\n5 days a week`,
    posting: engineerPosting("- Work on site in our Denver office five days a week"),
    check: (r) => [...wantApply(r, 5, 9), ...(/site|office/i.test(r.logistics_note) ? [] : ["logistics_note doesn't mention the office"])],
  },
  {
    name: "director-leads-people",
    tests: "Director-level people leadership is met by someone who has done it.",
    profile: DIRECTOR,
    gaps: NO_LIMITS,
    posting: `Director of Product Design, Fernhollow
Minimum qualifications
- 12+ years in product design
- 5+ years managing design managers and building teams of 15 or more
- Experience designing AI products`,
    check: (r) => [
      ...wantApply(r, 8),
      ...r.stated_minimums.filter((m) => /manag/i.test(m.verbatim) && m.verdict !== "MEET").map((m) => `people leadership was ${m.verdict}: ${m.note}`),
    ],
  },
  {
    name: "director-never-led",
    tests: "Director-level people leadership is still a miss for someone who hasn't led people.",
    profile: ENGINEER.replace(", mentoring two junior engineers", ""),
    gaps: NO_LIMITS,
    posting: `Director of Engineering, Fernhollow
Minimum qualifications
- 8+ years in backend engineering
- 7+ years managing engineering managers and organizations of 40 or more
- Owned a department budget and headcount plan`,
    check: (r) => [
      ...(r.score <= 5 ? [] : [`expected a score of 5 or less, got ${r.score}`]),
      ...(r.stated_minimums.some((m) => /managing engineering managers/i.test(m.verbatim) && m.verdict === "MISS") ? [] : ["people leadership wasn't a MISS"]),
    ],
  },
  {
    name: "industry-ranked",
    tests: "An industry the candidate ranks first is favored.",
    profile: `${ENGINEER}\n## Industries\n1. Climate and energy\n2. Health care\n3. Anything else`,
    gaps: NO_LIMITS,
    posting: engineerPosting("", "Tidewater builds software that schedules wind and solar farms."),
    check: (r) => wantApply(r, 8),
  },
  {
    name: "hard-gap-required",
    tests: "A required skill listed as a hard gap still stops, even inside a longer bullet.",
    profile: ENGINEER,
    gaps: "# Negative profile\n## Hard gaps\n- Rust: never used it.",
    posting: engineerPosting("- Production experience with Go, Rust and gRPC"),
    check: wantStop,
  },
  {
    name: "near-miss-years",
    tests: "A near-miss year count is adjacent, and personal qualities don't lower the score.",
    profile: ENGINEER,
    gaps: NO_LIMITS,
    posting: `Staff Backend Engineer, Tidewater
Minimum qualifications
- 10+ years of backend engineering experience
- Expert in Python and PostgreSQL
- Thrives in a fast-paced, ambiguous environment`,
    check: (r) => [
      ...wantApply(r, 6),
      ...r.stated_minimums.filter((m) => /10\+ years/.test(m.verbatim) && m.verdict === "MISS").map(() => "near-miss years was a MISS"),
    ],
  },
];
