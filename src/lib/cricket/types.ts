/**
 * Shared cricket domain types, event shapes, and pure scoring math.
 *
 * IMPORTANT CONTRACT:
 *   - `runs` ALWAYS represents TOTAL runs scored on the delivery INCLUDING `extras`.
 *   - `over` is 0-indexed completed overs before the current delivery (rendered `over.ball`).
 *   - Overs stored in DB are legal-ball counts; `formatOvers(legalBalls)` renders `quotient.remainder`.
 *   - Event shape is identical across REST (`/api/matches/:id/balls`) and WebSocket (`/ws`).
 */

export const MAX_OVERS_T20 = 20;
export const MAX_WICKETS = 10;
export const BALLS_PER_OVER = 6;
export const MAX_LEGAL_BALLS_T20 = MAX_OVERS_T20 * BALLS_PER_OVER;

export type ExtraType = "wide" | "noball" | "bye" | "legbye";
export type PredictionBucket = "0-5" | "6-10" | "11+";

export interface ScoreSnapshot {
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: string;
  target: number | null;
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  striker: string;
  nonStriker: string;
  bowler: string;
}

export interface BallEvent {
  type: "ball";
  seq: number;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  over: number;
  ball: number;
  batter: string;
  bowler: string;
  /** Total runs scored on this delivery INCLUDING `extras`. */
  runs: number;
  extras: number;
  extraType: ExtraType | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: string | null;
  score: ScoreSnapshot;
  commentary: string;
  commentaryStatus: "pending" | "ai" | "fallback";
  timestamp: string;
  /** Optional latency instrumentation — never mutates canonical `timestamp`. */
  publishTs?: string;
  hubReceiptTs?: string;
}

export interface CommentaryEvent {
  type: "commentary";
  matchId: string;
  seq: number;
  commentary: string;
  status: "ai" | "fallback";
  timestamp: string;
}

export interface ChatEvent {
  type: "chat";
  matchId: string;
  id: number;
  userId: string;
  userName: string;
  text: string;
  timestamp: string;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  userName: string;
  totalPoints: number;
  exactHits: number;
  settledCount: number;
}

export interface LeaderboardEvent {
  type: "leaderboard";
  matchId: string;
  leaderboard: LeaderboardEntry[];
  timestamp: string;
}

export interface PredictionRecord {
  id: number;
  cycle: number;
  innings: 1 | 2;
  over: number; // 1-based display over (over_no + 1)
  bucket: PredictionBucket;
  actualRuns: number | null;
  points: 0 | 3 | 10 | null;
  scoredAt: string | null;
  createdAt: string;
}

export interface MatchSummary {
  id: string;
  title: string;
  format: string;
  venue: string;
  teamAName: string;
  teamACode: string;
  teamBName: string;
  teamBCode: string;
  status: "live" | "paused" | "completed";
  isDemo: boolean;
  currentSeq: number;
  currentCycle: number;
  currentInnings: 1 | 2;
  score: ScoreSnapshot | null;
  updatedAt: string;
}

export interface BattingStatRow {
  name: string;
  shortName: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: string;
  isOut: boolean;
  dismissal: string | null;
  onStrike: boolean;
  atCrease: boolean;
}

export interface BowlingStatRow {
  name: string;
  shortName: string;
  overs: string;
  runs: number;
  wickets: number;
  economy: string;
  wides: number;
  noballs: number;
  isCurrent: boolean;
}

export interface MatchSnapshot {
  match: MatchSummary;
  lastSeq: number;
  recentBalls: BallEvent[];
  batting: BattingStatRow[];
  bowling: BowlingStatRow[];
}

export function formatOvers(legalBalls: number): string {
  const safe = Math.max(0, Math.floor(legalBalls));
  const completedOvers = Math.floor(safe / BALLS_PER_OVER);
  const remainder = safe % BALLS_PER_OVER;
  return `${completedOvers}.${remainder}`;
}

export function calculateRunRate(runs: number, legalBalls: number): string {
  if (legalBalls <= 0) return "0.00";
  return ((6 * runs) / legalBalls).toFixed(2);
}

export function calculateStrikeRate(runs: number, ballsFaced: number): string {
  if (ballsFaced <= 0) return "0.0";
  return ((runs * 100) / ballsFaced).toFixed(1);
}

export function deliveryChipLabel(ball: Pick<BallEvent, "runs" | "extras" | "extraType" | "isWicket" | "isLegal">): string {
  if (ball.isWicket) return "W";
  if (ball.extraType === "wide") return ball.runs > 1 ? `${ball.runs}Wd` : "Wd";
  if (ball.extraType === "noball") return ball.runs > 1 ? `${ball.runs}Nb` : "Nb";
  if (ball.extraType === "bye") return `${ball.runs}b`;
  if (ball.extraType === "legbye") return `${ball.runs}lb`;
  if (ball.runs === 0) return "•";
  return String(ball.runs);
}

export function formatFactualCommentary(params: {
  over: number;
  ball: number;
  batter: string;
  bowler: string;
  runs: number;
  extras: number;
  extraType: ExtraType | null;
  isWicket: boolean;
  wicketType: string | null;
}): string {
  const overLabel = `${params.over}.${params.ball}`;
  if (params.isWicket) {
    return `${overLabel} ${params.bowler} to ${params.batter}: WICKET (${params.wicketType ?? "out"})!`;
  }
  if (params.extraType === "wide") {
    return `${overLabel} ${params.bowler} to ${params.batter}: Wide ball, ${params.runs} extra run${params.runs === 1 ? "" : "s"}.`;
  }
  if (params.extraType === "noball") {
    return `${overLabel} ${params.bowler} to ${params.batter}: No-ball, ${params.runs} run${params.runs === 1 ? "" : "s"} added.`;
  }
  if (params.runs === 0) {
    return `${overLabel} ${params.bowler} to ${params.batter}: Dot ball.`;
  }
  if (params.runs === 4) {
    return `${overLabel} ${params.bowler} to ${params.batter}: FOUR runs.`;
  }
  if (params.runs === 6) {
    return `${overLabel} ${params.bowler} to ${params.batter}: SIX runs.`;
  }
  return `${overLabel} ${params.bowler} to ${params.batter}: ${params.runs} run${params.runs === 1 ? "" : "s"}.`;
}

export function bucketForOverRuns(runs: number): PredictionBucket {
  if (runs <= 5) return "0-5";
  if (runs <= 10) return "6-10";
  return "11+";
}

export function scorePredictionBucket(predicted: PredictionBucket, actualRuns: number): 0 | 3 | 10 {
  const order: PredictionBucket[] = ["0-5", "6-10", "11+"];
  const actual = bucketForOverRuns(actualRuns);
  if (predicted === actual) return 10;
  if (Math.abs(order.indexOf(predicted) - order.indexOf(actual)) === 1) return 3;
  return 0;
}
