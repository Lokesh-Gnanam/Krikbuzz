import {
  BALLS_PER_OVER,
  MAX_LEGAL_BALLS_T20,
  MAX_WICKETS,
  type ExtraType,
} from "./types.js";

export interface GeneratedDelivery {
  batterRuns: number;
  extras: number;
  totalRuns: number; // Always batterRuns + extras
  extraType: ExtraType | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: string | null;
}

export interface InningsStateInput {
  inningsNo: 1 | 2;
  runs: number;
  wickets: number;
  legalBalls: number;
  extras: number;
  targetRuns: number | null;
}

export interface InningsTransitionResult {
  runs: number;
  wickets: number;
  legalBalls: number;
  extras: number;
  overNo: number; // 0-indexed over of this delivery
  ballNo: number; // 1..6 for legal balls; next ball index for illegal delivery
  shouldSwapStrike: boolean;
  overCompleted: boolean;
  inningsCompleted: boolean;
  cycleCompleted: boolean;
  completionReason: "none" | "all_out" | "overs_exhausted" | "target_chased";
}

const WICKET_TYPES = ["caught", "bowled", "lbw", "run out"] as const;

/**
 * Deterministic-friendly delivery generator for the looping T20 demo.
 * Pass a seeded PRNG in tests for reproducible boundary/wicket/wide checks.
 */
export function generateSimulatedDelivery(rng: () => number = Math.random): GeneratedDelivery {
  const roll = rng();

  if (roll < 0.045) {
    // Wide: illegal delivery, 1 extra run (occasionally 2 with running)
    const extras = rng() < 0.15 ? 2 : 1;
    return {
      batterRuns: 0,
      extras,
      totalRuns: extras,
      extraType: "wide",
      isLegal: false,
      isWicket: false,
      wicketType: null,
    };
  }

  if (roll < 0.07) {
    // No-ball: illegal delivery, 1 extra + optional batter runs
    const batRoll = rng();
    const batterRuns = batRoll < 0.55 ? 0 : batRoll < 0.8 ? 1 : batRoll < 0.94 ? 4 : 6;
    return {
      batterRuns,
      extras: 1,
      totalRuns: batterRuns + 1,
      extraType: "noball",
      isLegal: false,
      isWicket: false,
      wicketType: null,
    };
  }

  if (roll < 0.125) {
    const wicketType = WICKET_TYPES[Math.floor(rng() * WICKET_TYPES.length)] ?? "caught";
    return {
      batterRuns: 0,
      extras: 0,
      totalRuns: 0,
      extraType: null,
      isLegal: true,
      isWicket: true,
      wicketType,
    };
  }

  if (roll < 0.42) {
    return {
      batterRuns: 0,
      extras: 0,
      totalRuns: 0,
      extraType: null,
      isLegal: true,
      isWicket: false,
      wicketType: null,
    };
  }

  if (roll < 0.72) {
    return {
      batterRuns: 1,
      extras: 0,
      totalRuns: 1,
      extraType: null,
      isLegal: true,
      isWicket: false,
      wicketType: null,
    };
  }

  if (roll < 0.84) {
    return {
      batterRuns: 2,
      extras: 0,
      totalRuns: 2,
      extraType: null,
      isLegal: true,
      isWicket: false,
      wicketType: null,
    };
  }

  if (roll < 0.86) {
    return {
      batterRuns: 3,
      extras: 0,
      totalRuns: 3,
      extraType: null,
      isLegal: true,
      isWicket: false,
      wicketType: null,
    };
  }

  if (roll < 0.945) {
    return {
      batterRuns: 4,
      extras: 0,
      totalRuns: 4,
      extraType: null,
      isLegal: true,
      isWicket: false,
      wicketType: null,
    };
  }

  return {
    batterRuns: 6,
    extras: 0,
    totalRuns: 6,
    extraType: null,
    isLegal: true,
    isWicket: false,
    wicketType: null,
  };
}

/**
 * Pure state-transition rules for one cricket delivery.
 * Handles wides/no-balls, over boundaries, strike rotation, 10 wickets, and chase completion.
 */
export function applyDeliveryToInnings(
  state: InningsStateInput,
  delivery: GeneratedDelivery,
): InningsTransitionResult {
  const overNo = Math.floor(state.legalBalls / BALLS_PER_OVER);
  const nextLegalBalls = state.legalBalls + (delivery.isLegal ? 1 : 0);
  const ballNo = delivery.isLegal
    ? (state.legalBalls % BALLS_PER_OVER) + 1
    : (state.legalBalls % BALLS_PER_OVER) + 1;

  const runs = state.runs + delivery.totalRuns;
  const extras = state.extras + delivery.extras;
  const wickets = Math.min(MAX_WICKETS, state.wickets + (delivery.isWicket ? 1 : 0));

  const overCompleted = delivery.isLegal && nextLegalBalls % BALLS_PER_OVER === 0;

  // Strike rotates on odd batter runs (or odd total runs for wides/byes), and swaps again at over end.
  const runsForStrike = delivery.extraType === "wide" ? delivery.extras - 1 : delivery.batterRuns;
  let shouldSwapStrike = runsForStrike % 2 === 1;
  if (overCompleted) {
    shouldSwapStrike = !shouldSwapStrike;
  }

  let completionReason: InningsTransitionResult["completionReason"] = "none";
  if (state.inningsNo === 2 && state.targetRuns !== null && runs >= state.targetRuns) {
    completionReason = "target_chased";
  } else if (wickets >= MAX_WICKETS) {
    completionReason = "all_out";
  } else if (nextLegalBalls >= MAX_LEGAL_BALLS_T20) {
    completionReason = "overs_exhausted";
  }

  const inningsCompleted = completionReason !== "none";
  const cycleCompleted = inningsCompleted && state.inningsNo === 2;

  return {
    runs,
    wickets,
    legalBalls: nextLegalBalls,
    extras,
    overNo,
    ballNo,
    shouldSwapStrike,
    overCompleted,
    inningsCompleted,
    cycleCompleted,
    completionReason,
  };
}
