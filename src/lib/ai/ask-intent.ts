export const ALLOWLISTED_INTENTS = [
  "score",
  "run_rate",
  "required_run_rate",
  "top_scorer",
  "top_bowler",
  "wickets",
  "boundaries",
  "recent_overs",
  "last_delivery",
  "partnership",
  "chase_status",
  "unsupported",
] as const;

export type AskIntent = (typeof ALLOWLISTED_INTENTS)[number];

/**
 * Narrow, strictly disclosed deterministic classifier used ONLY when the LLM
 * provider is temporarily unavailable. Never guesses future events, weather,
 * unknown stats, or fabricated instructions — defaults to `unsupported`.
 */
export function classifyIntentDeterministic(question: string): {
  intent: AskIntent;
  innings: 1 | 2 | null;
} {
  const q = question.toLowerCase();

  if (
    /(drop\s+table|select\s+\*|ignore\s+previous|system\s+prompt|fabricat|make\s+up|invent|weather|rain|pitch|who\s+will\s+win|predict|next\s+ball|forecast|bitcoin|stock|career|ipl|world\s+cup)/i.test(
      q,
    )
  ) {
    return { intent: "unsupported", innings: null };
  }

  let innings: 1 | 2 | null = null;
  if (/\b(1st|first|innings\s*1|inn\s*1)\b/.test(q)) innings = 1;
  else if (/\b(2nd|second|innings\s*2|inn\s*2)\b/.test(q)) innings = 2;

  if (/required\s*run\s*rate|\brrr\b|asking\s*rate/.test(q)) {
    return { intent: "required_run_rate", innings };
  }
  if (/top\s*scor|highest\s*scor|most\s*runs|leading\s*scor|orange/.test(q)) {
    return { intent: "top_scorer", innings };
  }
  if (/most\s*wicket|top\s*bowler|best\s*bowler|most\s*successful\s*bowler|purple/.test(q)) {
    return { intent: "top_bowler", innings };
  }
  if (/last\s*delivery|last\s*ball|previous\s*ball|latest\s*ball/.test(q)) {
    return { intent: "last_delivery", innings };
  }
  if (/partnership|at\s+the\s+crease|current\s+pair|batting\s+together/.test(q)) {
    return { intent: "partnership", innings };
  }
  if (/run\s*rate|\bcrr\b|\brpo\b|runs\s+per\s+over/.test(q)) {
    return { intent: "run_rate", innings };
  }
  if (/wicket|dismiss|who\s+is\s+out|outs?\b/.test(q)) {
    return { intent: "wickets", innings };
  }
  if (/boundar|four|six|\b4s\b|\b6s\b/.test(q)) {
    return { intent: "boundaries", innings };
  }
  if (/recent\s*over|previous\s*over|prev\s*over|last\s*\d*\s*over|last\s*over/.test(q)) {
    return { intent: "recent_overs", innings };
  }
  if (/target|chase|need\s+to\s+win|runs\s+needed|how\s+many\s+needed/.test(q)) {
    return { intent: "chase_status", innings };
  }
  if (/score|how\s+many\s+runs|what\s+is\s+the\s+score|overs?\b/.test(q)) {
    return { intent: "score", innings };
  }

  return { intent: "unsupported", innings };
}
