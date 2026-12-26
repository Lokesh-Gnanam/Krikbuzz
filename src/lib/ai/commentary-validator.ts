import type { ExtraType } from "../cricket/types.js";

export interface BallFactPayload {
  over: number;
  ball: number;
  batter: string;
  bowler: string;
  runs: number;
  extras: number;
  extraType: ExtraType | null;
  isWicket: boolean;
  wicketType: string | null;
  score: string;
}

// Disallow fabricated spatial/shot details not present in the structured ball facts.
const BANNED_INVENTED_TERMS = [
  "yorker",
  "bouncer",
  "googly",
  "doosra",
  "cover drive",
  "pull shot",
  "hook shot",
  "sweep",
  "helicopter",
  "long-on",
  "long-off",
  "mid-wicket",
  "mid-off",
  "mid-on",
  "third man",
  "fine leg",
  "deep square",
  "extra cover",
  "crowd erupts",
  "stadium erupts",
  "massive crowd",
  "glorious",
  "slip",
  "gully",
  "point",
  "edge",
];

/**
 * Strictly validates an LLM-generated commentary line against supplied ball facts.
 * Rejects invented shots, field locations, ungrounded numbers, or excessive length.
 */
export function validateCommentaryLine(
  line: string,
  facts: BallFactPayload,
): { ok: true; text: string } | { ok: false; reason: string } {
  const cleaned = line.replace(/\s+/g, " ").trim();
  if (!cleaned || cleaned.length < 8) {
    return { ok: false, reason: "Commentary line too short." };
  }
  if (cleaned.length > 180) {
    return { ok: false, reason: "Commentary line exceeds 180 characters." };
  }

  const lower = cleaned.toLowerCase();
  for (const term of BANNED_INVENTED_TERMS) {
    if (lower.includes(term)) {
      return { ok: false, reason: `Invented detail detected: '${term}'.` };
    }
  }

  // Ensure every number appearing in the output matches a supplied fact.
  const [scoreRuns = "", scoreWkts = ""] = facts.score.split("/");
  const allowedNumbers = new Set<string>([
    String(facts.over),
    String(facts.over + 1),
    String(facts.ball),
    String(facts.runs),
    String(facts.extras),
    scoreRuns,
    scoreWkts,
  ]);
  const foundNumbers = cleaned.match(/\d+/g) ?? [];
  for (const num of foundNumbers) {
    if (!allowedNumbers.has(num)) {
      return { ok: false, reason: `Ungrounded number '${num}' not in facts.` };
    }
  }

  return { ok: true, text: cleaned };
}
