import type { FitnessResult, FitnessRequirement, FitnessPreferred, FitnessGap } from "./schema";
import { bandForScore } from "./schema";

interface DeterministicFitnessInput {
  company: string;
  title: string;
  posting: string;
  profile: string;
  gaps: string;
  resumeText?: string;
  location?: string;
  salary?: string;
}

function extractWorkArrangement(text: string): string {
  const lower = text.toLowerCase();
  if (lower.includes("remote") || lower.includes("anywhere") || lower.includes("work from home")) {
    return "Remote";
  }
  if (lower.includes("hybrid") || lower.includes("days in office") || lower.includes("days per week")) {
    return "Hybrid";
  }
  if (lower.includes("onsite") || lower.includes("on-site") || lower.includes("in-person")) {
    return "Onsite";
  }
  return "Not explicitly stated";
}

function extractTravel(text: string): string {
  const m = text.match(/(\d{1,2}%|\d{1,2}\s*percent)\s*(travel)?/i);
  if (m) return m[0];
  if (/no travel|minimal travel|0% travel/i.test(text)) return "None";
  return "not stated";
}

function detectEmployerType(company: string, posting: string): { type: FitnessResult["employer_type"]; employer_type_note: string } {
  const lower = (company + " " + posting).toLowerCase();
  if (/consulting|consultancy|advisory|agency|services group|solutions inc/i.test(lower)) {
    return {
      type: "consultancy",
      employer_type_note: "Consultancy/agency model: client-facing delivery, billing expectations, and cross-functional flexibility.",
    };
  }
  if (/staffing|recruiting|talent partner|vendor|contractor/i.test(lower)) {
    return {
      type: "vendor",
      employer_type_note: "Vendor or staffing placement: role depends on external client contracts and scope.",
    };
  }
  return {
    type: "in_house",
    employer_type_note: "In-house product organization: direct ownership of domain, roadmap, and long-term systems.",
  };
}

function isBoilerplateOrOrganizational(line: string): boolean {
  const lower = line.toLowerCase();
  return (
    lower.includes("equal opportunity") ||
    lower.includes("equal employment") ||
    lower.includes("affirmative action") ||
    lower.includes("pay transparency") ||
    lower.includes("transparency disclosure") ||
    lower.includes("salary disclosure") ||
    lower.includes("compensation range") ||
    lower.includes("salary range") ||
    lower.includes("benefits include") ||
    lower.includes("401(k)") ||
    lower.includes("health insurance") ||
    lower.includes("medical, dental") ||
    lower.includes("reasonable accommodation") ||
    lower.includes("accommodations for disabilities") ||
    lower.includes("disability accommodation") ||
    lower.includes("background check") ||
    lower.includes("drug test") ||
    lower.includes("work authorization") ||
    lower.includes("visa sponsorship") ||
    lower.includes("notice to recruiters") ||
    lower.includes("agency submissions") ||
    lower.includes("third party agencies") ||
    lower.includes("all qualified applicants") ||
    lower.includes("without regard to race") ||
    lower.includes("regardless of race") ||
    lower.includes("sexual orientation") ||
    lower.includes("gender identity") ||
    lower.includes("gender identification") ||
    lower.includes("veteran status") ||
    lower.includes("protected veteran") ||
    lower.includes("protected status") ||
    lower.includes("voluntary self-identification") ||
    lower.includes("self-identification") ||
    lower.includes("self identification") ||
    lower.includes("government reporting") ||
    lower.includes("completion of the form") ||
    lower.includes("completion of this form") ||
    lower.includes("not be considered in the hiring") ||
    lower.includes("considered in the hiring") ||
    lower.includes("accepted file types") ||
    lower.includes("attach resume") ||
    lower.includes("attach your resume") ||
    lower.includes("enter the first name") ||
    lower.includes("enter your legal name") ||
    lower.includes("legal first name") ||
    lower.includes("linkedin profile") ||
    lower.includes("portfolio url") ||
    lower.includes("website, blog or portfolio") ||
    lower.includes("how did you hear about") ||
    lower.includes("how did you hear") ||
    lower.includes("please provide the name of") ||
    lower.includes("most recent company") ||
    lower.includes("atlassians can choose") ||
    lower.includes("we believe that") ||
    lower.includes("our mission") ||
    lower.includes("who we are") ||
    lower.includes("about us") ||
    lower.includes("about the company") ||
    lower.includes("why join us") ||
    lower.includes("working at ") ||
    lower.includes("privacy policy") ||
    lower.includes("privacy notice") ||
    lower.includes("terms of service") ||
    lower.includes("cookie policy") ||
    lower.includes("submit application") ||
    lower.includes("apply for this job")
  );
}

const BULLET = /^[-*•–—\d.)\]]\s*(.+)$/;

/**
 * A posting's section heading ("What You'll Bring", "Why you should join Acme", "## Requirements:")
 * rather than a requirement: not a bullet, a few words, and not ending like a sentence.
 * Returns the heading text, or null for ordinary lines.
 */
function headingText(line: string): string | null {
  if (/^[-*•–—]\s/.test(line)) return null;
  const text = line.replace(/^#+\s*/, "").replace(/[:：]\s*$/, "").trim();
  if (!text || text.length > 70 || text.split(/\s+/).length > 8) return null;
  if (/[.;!?,]$/.test(text)) return null;
  return text;
}

// Headings that end the requirement sections: company pitch, benefits, legal.
const OTHER_SECTION =
  /\b(benefits|about us|perks|compensation|pay transparency|about the company|who we are|what we offer|our (values|mission|culture|team|story)|diversity|equal opportunity|eeo|legal|notice|privacy|working at|life at|why (you should )?(join|work)|join (us|our)|why [a-z]+\??$)/i;
const PREFERRED_SECTION = /\b(preferred|bonus|nice[- ]to[- ]have|plus|additional qualifications|extra credit)\b/i;
const MINIMUM_SECTION =
  /\b(minimum|basic|required|must[- ]have|what you need|qualifications|requirements|who you are|in this role|what you('|’)?ll do|responsibilities|what you('|’)?ll bring|what you bring|you bring|you have|you('|’)?ll have|about you|your experience|skills)\b/i;

function extractRequirementLines(posting: string): { minimums: string[]; preferred: string[] } {
  const lines = posting.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const minimums: string[] = [];
  const preferred: string[] = [];

  // "unknown" is before any recognised heading; "other" is a section that isn't about
  // requirements (company pitch, benefits), whose bullets are skipped.
  let currentSection: "unknown" | "other" | "min" | "pref" = "unknown";

  for (const line of lines) {
    const lower = line.toLowerCase();

    // Check for application form / legal footer boundaries where we should stop parsing requirements
    if (
      lower.startsWith("apply for this job") ||
      lower.startsWith("submit application") ||
      lower.startsWith("voluntary self-identification") ||
      lower.startsWith("self-identification") ||
      lower.startsWith("demographic questions") ||
      lower.startsWith("equal employment opportunity") ||
      lower.startsWith("eeoc")
    ) {
      break;
    }

    // Section headings switch the section and are never requirements themselves. Only
    // heading-shaped lines are read this way, so a bullet that mentions "requirements"
    // or "plus" stays a requirement.
    const heading = headingText(line);
    if (heading !== null) {
      if (OTHER_SECTION.test(heading)) currentSection = "other";
      else if (PREFERRED_SECTION.test(heading)) currentSection = "pref";
      else if (MINIMUM_SECTION.test(heading)) currentSection = "min";
      continue;
    }

    // Capture bullet points or numbered items
    const bulletMatch = line.match(BULLET);
    const content = (bulletMatch ? bulletMatch[1] : line).trim();

    if (isBoilerplateOrOrganizational(content)) {
      continue;
    }

    if (content.length > 15 && content.length < 300) {
      if (currentSection === "min") {
        minimums.push(content);
      } else if (currentSection === "pref") {
        preferred.push(content);
      } else if (currentSection === "unknown" && bulletMatch && minimums.length < 8) {
        minimums.push(content);
      }
    }
  }

  // Fallback: If no structured sections detected, grab meaningful bullet lines that aren't boilerplate
  if (minimums.length === 0) {
    for (const line of lines) {
      const bulletMatch = line.match(/^[-*•–—]\s*(.+)$/);
      if (bulletMatch && bulletMatch[1].length > 20 && !isBoilerplateOrOrganizational(bulletMatch[1])) {
        minimums.push(bulletMatch[1]);
        if (minimums.length >= 6) break;
      }
    }
  }

  return { minimums, preferred };
}

// Words that say nothing about a skill: English function words, and words every posting
// and every profile use. Matching on them made every requirement look like a known gap,
// because any gaps document contains "the", "for" and "and".
const STOPWORDS = new Set(
  (
    "the and for are but not you your yours our ours who whom whose what which this that these those " +
    "with within without from into onto upon over under about above below across through throughout " +
    "between among during before after while where when how why all any both each few more most other " +
    "some such only own same than too very can will would should could may might must shall has have had " +
    "having was were been being does did doing its it's they them their there here then also just per via " +
    "etc able ability abilities including include includes using use used well new one two three four five " +
    "plus strong proven solid deep excellent great good demonstrated working work works worked role roles " +
    "team teams experience experiences experienced year years skill skills knowledge understanding " +
    "familiarity related relevant across like least ideally preferred required requirement requirements " +
    "minimum qualifications responsibilities candidate candidates someone people help get make based way ways"
  ).split(/\s+/),
);

function tokenize(text: string): Set<string> {
  const clean = text.toLowerCase().replace(/[^a-z0-9+#.\s]/g, " ");
  const words = clean
    .split(/\s+/)
    .map((w) => w.replace(/^\.+|\.+$/g, ""))
    .filter((w) => w.length > 2 && !STOPWORDS.has(w));
  return new Set(words);
}

/** The gap-document line sharing the most meaningful words with a requirement, and those words. */
function closestGap(reqTokens: string[], gapLines: Set<string>[]): string[] {
  let best: string[] = [];
  for (const line of gapLines) {
    const shared = reqTokens.filter((t) => line.has(t));
    if (shared.length > best.length) best = shared;
  }
  return best;
}

export function evaluateFitnessDeterministic(input: DeterministicFitnessInput): FitnessResult {
  const { company, title, posting, profile, gaps: candidateGaps, resumeText = "" } = input;

  const corpusTokens = tokenize(`${profile} ${resumeText}`);

  const { minimums, preferred } = extractRequirementLines(posting);

  // Check for Hard Stops in Gaps document
  let hardStopTriggered = false;
  let hardStopReason = "";

  const gapLines = candidateGaps.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 5);
  // Each gap is matched on its own line: words scattered across the whole document
  // don't add up to a gap.
  const gapLineTokens = gapLines.filter((l) => headingText(l) === null).map(tokenize);
  for (const g of gapLines) {
    if (/hard stop|dealbreaker|non-negotiable|no clearance|will not relocate/i.test(g)) {
      const gToks = Array.from(tokenize(g));
      const matchCount = gToks.filter((t) => posting.toLowerCase().includes(t)).length;
      if (matchCount >= 2) {
        hardStopTriggered = true;
        hardStopReason = `Triggered by standing gap: ${g}`;
        break;
      }
    }
  }

  const evaluatedMinimums: FitnessRequirement[] = [];
  let meetCount = 0;
  let adjacentCount = 0;
  let missCount = 0;

  const gapItems: FitnessGap[] = [];

  const itemsToEvaluate = minimums.length > 0
    ? minimums.slice(0, 10)
    : [
        `Experience with ${title} responsibilities and core systems`,
        "Cross-functional collaboration with product, design, and engineering",
        "Strategic execution and domain leadership in technical delivery",
      ];

  for (const req of itemsToEvaluate) {
    const reqTokens = Array.from(tokenize(req));
    if (reqTokens.length === 0) continue;

    // Check overlap with candidate tokens
    const matches = reqTokens.filter((t) => corpusTokens.has(t));
    const overlapRatio = matches.length / reqTokens.length;

    // A known gap is one line of the gaps document that shares at least two meaningful
    // words with the requirement (one, if the requirement has only one).
    const gapMatches = closestGap(reqTokens, gapLineTokens);
    const isKnownGap = gapMatches.length >= Math.min(2, reqTokens.length);

    const isDispositional = /(passion|curiosity|collaborative|team player|energetic|empathy|drive)/i.test(req);
    const kind = isDispositional ? "dispositional" : "objective";

    let verdict: "MEET" | "ADJACENT" | "MISS";
    let note: string;

    if (isKnownGap) {
      verdict = "MISS";
      note = `Direct gap identified: ${gapMatches.join(", ")}.`;
      missCount++;
      gapItems.push({
        gap: req,
        framing: `Acknowledge lack of direct depth in ${gapMatches.join(", ")} while anchoring on proven transferable systems execution.`,
      });
    } else if (overlapRatio >= 0.35 || matches.length >= 3) {
      verdict = "MEET";
      note = `Direct profile alignment with demonstrated background in ${matches.slice(0, 3).join(", ")}.`;
      meetCount++;
    } else if (overlapRatio >= 0.15 || matches.length >= 1) {
      verdict = "ADJACENT";
      note = `Adjacent experience; transferable background in related technical workflows.`;
      adjacentCount++;
      gapItems.push({
        gap: req,
        framing: `Frame complementary experience and proven adaptability from parallel production work.`,
      });
    } else {
      verdict = "MISS";
      note = `Not explicitly evidenced in candidate profile materials.`;
      missCount++;
      gapItems.push({
        gap: req,
        framing: `Prepare concise answer framing relevant core competencies and rapid ramp-up ability.`,
      });
    }

    evaluatedMinimums.push({
      verbatim: req,
      kind,
      verdict,
      note,
    });
  }

  const evaluatedPreferred: FitnessPreferred[] = preferred.slice(0, 5).map((pref) => {
    const pTokens = Array.from(tokenize(pref));
    const matches = pTokens.filter((t) => corpusTokens.has(t));
    const verdict = matches.length >= 2 ? "MEET" : matches.length === 1 ? "ADJACENT" : "MISS";
    return {
      verbatim: pref,
      verdict,
    };
  });

  // Calculate 1-10 score
  const totalEvaluated = evaluatedMinimums.length || 1;
  const rawScore = (meetCount * 1.0 + adjacentCount * 0.5) / totalEvaluated;
  let finalScore = Math.round(rawScore * 8) + 2; // maps to ~2..10 range

  if (hardStopTriggered) {
    finalScore = Math.min(finalScore, 2);
  } else {
    finalScore = Math.max(1, Math.min(10, finalScore));
  }

  const band = bandForScore(finalScore);
  const verdict = hardStopTriggered || finalScore <= 3 ? "DO_NOT_PURSUE" : "APPLY";

  const { type: employerType, employer_type_note } = detectEmployerType(company, posting);
  const workArrangement = extractWorkArrangement(posting);
  const travelPercent = extractTravel(posting);

  const oneLine = hardStopTriggered
    ? `Hard stop encountered: ${hardStopReason}. Not recommended to pursue.`
    : finalScore >= 7
    ? `Strong profile alignment (${meetCount} direct requirements met, ${adjacentCount} adjacent). High-priority target role.`
    : finalScore >= 5
    ? `Solid baseline match (${meetCount} direct requirements met). Good practice target with manageable gaps.`
    : `Multiple stretch requirements (${missCount} gaps identified). Treat as long-shot exploratory practice.`;

  return {
    company: company || "Unknown Company",
    title: title || "Job Opportunity",
    location: input.location || "Not specified",
    work_arrangement: workArrangement,
    travel_percent: travelPercent,
    salary: input.salary || "Not stated",
    hard_stop: {
      triggered: hardStopTriggered,
      reason: hardStopReason,
    },
    employer_type: employerType,
    employer_type_note,
    logistics_note: `${workArrangement} arrangement. Travel requirement: ${travelPercent}.`,
    stated_minimums: evaluatedMinimums,
    preferred: evaluatedPreferred,
    score: finalScore,
    band,
    verdict,
    one_line: oneLine,
    gaps: gapItems.slice(0, 4),
    outcomes: {
      best_case: `Fast track through initial screen and direct alignment on ${title} responsibilities.`,
      worst_case: `Screened out early due to specific missing depth in ${gapItems[0]?.gap ? "stated specialized criteria" : "competency gaps"}.`,
      probable: `Passes resume filter; candidate must cleanly address adjacency during technical screen.`,
    },
    tradeoffs: {
      gained: `Strong positioning for ${title} roles with high-signal interview practice in core domain.`,
      lost: `Time invested in tailoring portfolio and narrative for adjacent requirements.`,
    },
  };
}
