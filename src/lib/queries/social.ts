import type pg from "pg";
import type {
  ChatEvent,
  LeaderboardEntry,
  PredictionBucket,
  PredictionRecord,
} from "../cricket/types.js";

export async function getLeaderboard(
  pool: pg.Pool,
  matchId: string,
  limit = 25,
): Promise<LeaderboardEntry[]> {
  const res = await pool.query<{
    rank: number;
    user_id: string;
    user_name: string;
    total_points: number;
    exact_hits: number;
    settled_count: number;
  }>(
    `SELECT rank, user_id::text, user_name, total_points, exact_hits, settled_count
     FROM krikbuzz.leaderboard
     WHERE match_id = $1
     ORDER BY rank ASC, user_name ASC, user_id ASC
     LIMIT $2`,
    [matchId, limit],
  );

  return res.rows.map((r) => ({
    rank: r.rank,
    userId: r.user_id,
    userName: r.user_name,
    totalPoints: r.total_points,
    exactHits: r.exact_hits,
    settledCount: r.settled_count,
  }));
}

export async function getRecentChatMessages(
  pool: pg.Pool,
  matchId: string,
  limit = 40,
): Promise<ChatEvent[]> {
  const res = await pool.query<{
    id: string;
    match_id: string;
    user_id: string;
    user_name: string;
    body: string;
    created_at: Date;
  }>(
    `SELECT * FROM (
       SELECT id::text, match_id, user_id::text, user_name, body, created_at
       FROM krikbuzz.chat_messages
       WHERE match_id = $1
       ORDER BY created_at DESC, id DESC
       LIMIT $2
     ) sub
     ORDER BY created_at ASC, id ASC`,
    [matchId, limit],
  );

  return res.rows.map((r) => ({
    type: "chat",
    matchId: r.match_id,
    id: Number(r.id),
    userId: r.user_id,
    userName: r.user_name,
    text: r.body,
    timestamp: r.created_at.toISOString(),
  }));
}

export async function getUserPredictions(
  pool: pg.Pool,
  matchId: string,
  userId: string,
  limit = 20,
): Promise<PredictionRecord[]> {
  const res = await pool.query<{
    id: string;
    cycle_no: number;
    innings_no: 1 | 2;
    over_no: number;
    bucket: PredictionBucket;
    actual_runs: number | null;
    points: 0 | 3 | 10 | null;
    scored_at: Date | null;
    created_at: Date;
  }>(
    `SELECT id::text, cycle_no, innings_no, over_no, bucket, actual_runs, points, scored_at, created_at
     FROM krikbuzz.predictions
     WHERE match_id = $1 AND user_id = $2
     ORDER BY cycle_no DESC, innings_no DESC, over_no DESC
     LIMIT $3`,
    [matchId, userId, limit],
  );

  return res.rows.map((r) => ({
    id: Number(r.id),
    cycle: r.cycle_no,
    innings: r.innings_no,
    over: r.over_no + 1, // 1-based display over
    bucket: r.bucket,
    actualRuns: r.actual_runs,
    points: r.points,
    scoredAt: r.scored_at ? r.scored_at.toISOString() : null,
    createdAt: r.created_at.toISOString(),
  }));
}

/**
 * Returns the exact next eligible over (1-based display number) whose FIRST delivery
 * (including illegal balls like wides or no-balls!) has NOT yet been bowled.
 */
export async function getNextEligibleOver(
  pool: pg.Pool,
  matchId: string,
): Promise<{
  cycle: number;
  innings: 1 | 2;
  nextOver: number | null;
  lockedCurrentOver: number;
} | null> {
  const matchRes = await pool.query<{
    current_cycle: number;
    current_innings: 1 | 2;
    legal_balls: number;
    status: string;
  }>(
    `SELECT m.current_cycle, m.current_innings, COALESCE(i.legal_balls, 0) AS legal_balls, COALESCE(i.status, 'in_progress') AS status
     FROM krikbuzz.matches m
     LEFT JOIN krikbuzz.innings i
       ON i.match_id = m.id AND i.cycle_no = m.current_cycle AND i.innings_no = m.current_innings
     WHERE m.id = $1`,
    [matchId],
  );
  const row = matchRes.rows[0];
  if (!row) return null;

  const currentOverNo = Math.floor(row.legal_balls / 6);
  const firstBallRes = await pool.query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM krikbuzz.balls
       WHERE match_id = $1 AND cycle_no = $2 AND innings_no = $3 AND over_no = $4
     ) AS exists`,
    [matchId, row.current_cycle, row.current_innings, currentOverNo],
  );
  const currentOverStarted = Boolean(firstBallRes.rows[0]?.exists);
  const candidateOverNo = currentOverStarted ? currentOverNo + 1 : currentOverNo;

  return {
    cycle: row.current_cycle,
    innings: row.current_innings,
    nextOver: candidateOverNo < 20 && row.status === "in_progress" ? candidateOverNo + 1 : null,
    lockedCurrentOver: currentOverNo + 1,
  };
}
