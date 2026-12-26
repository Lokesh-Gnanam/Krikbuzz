import type pg from "pg";
import {
  calculateRunRate,
  calculateStrikeRate,
  formatFactualCommentary,
  formatOvers,
  type BallEvent,
  type BattingStatRow,
  type BowlingStatRow,
  type ExtraType,
  type MatchSnapshot,
  type MatchSummary,
  type ScoreSnapshot,
} from "@/lib/cricket/types";

interface DbMatchJoinRow {
  id: string;
  title: string;
  format: string;
  venue: string;
  team_a_name: string;
  team_a_code: string;
  team_b_name: string;
  team_b_code: string;
  status: "live" | "paused" | "completed";
  is_demo: boolean;
  current_seq: string;
  current_cycle: number;
  current_innings: 1 | 2;
  updated_at: Date;
  batting_team_code: string | null;
  bowling_team_code: string | null;
  runs: number | null;
  wickets: number | null;
  legal_balls: number | null;
  target_runs: number | null;
  striker_name: string | null;
  non_striker_name: string | null;
  bowler_name: string | null;
}

interface DbBallRow {
  match_id: string;
  seq: string;
  cycle_no: number;
  innings_no: 1 | 2;
  over_no: number;
  ball_no: number;
  batter_name: string;
  bowler_name: string;
  runs: number;
  extras: number;
  extra_type: ExtraType | null;
  is_legal: boolean;
  is_wicket: boolean;
  wicket_type: string | null;
  score_runs: number;
  score_wickets: number;
  score_legal_balls: number;
  score_target: number | null;
  commentary: string | null;
  commentary_status: "pending" | "ai" | "fallback";
  created_at: Date;
  batting_team_code: string;
  bowling_team_code: string;
}

function mapBallRow(row: DbBallRow): BallEvent {
  const commentary =
    row.commentary ??
    formatFactualCommentary({
      over: row.over_no,
      ball: row.ball_no,
      batter: row.batter_name,
      bowler: row.bowler_name,
      runs: row.runs,
      extras: row.extras,
      extraType: row.extra_type,
      isWicket: row.is_wicket,
      wicketType: row.wicket_type,
    });

  return {
    type: "ball",
    seq: Number(row.seq),
    matchId: row.match_id,
    cycle: row.cycle_no,
    innings: row.innings_no,
    over: row.over_no,
    ball: row.ball_no,
    batter: row.batter_name,
    bowler: row.bowler_name,
    runs: row.runs,
    extras: row.extras,
    extraType: row.extra_type,
    isLegal: row.is_legal,
    isWicket: row.is_wicket,
    wicketType: row.wicket_type,
    score: {
      runs: row.score_runs,
      wickets: row.score_wickets,
      legalBalls: row.score_legal_balls,
      overs: formatOvers(row.score_legal_balls),
      runRate: calculateRunRate(row.score_runs, row.score_legal_balls),
      target: row.score_target,
      innings: row.innings_no,
      battingTeam: row.batting_team_code,
      bowlingTeam: row.bowling_team_code,
      striker: row.batter_name,
      nonStriker: "",
      bowler: row.bowler_name,
    },
    commentary,
    commentaryStatus: row.commentary_status,
    timestamp: row.created_at.toISOString(),
  };
}

function mapMatchSummary(row: DbMatchJoinRow): MatchSummary {
  let score: ScoreSnapshot | null = null;
  if (row.batting_team_code && row.bowling_team_code && row.legal_balls !== null) {
    const runs = row.runs ?? 0;
    const wickets = row.wickets ?? 0;
    score = {
      runs,
      wickets,
      legalBalls: row.legal_balls,
      overs: formatOvers(row.legal_balls),
      runRate: calculateRunRate(runs, row.legal_balls),
      target: row.target_runs,
      innings: row.current_innings,
      battingTeam: row.batting_team_code,
      bowlingTeam: row.bowling_team_code,
      striker: row.striker_name ?? "",
      nonStriker: row.non_striker_name ?? "",
      bowler: row.bowler_name ?? "",
    };
  }

  return {
    id: row.id,
    title: row.title,
    format: row.format,
    venue: row.venue,
    teamAName: row.team_a_name,
    teamACode: row.team_a_code,
    teamBName: row.team_b_name,
    teamBCode: row.team_b_code,
    status: row.status,
    isDemo: row.is_demo,
    currentSeq: Number(row.current_seq),
    currentCycle: row.current_cycle,
    currentInnings: row.current_innings,
    score,
    updatedAt: row.updated_at.toISOString(),
  };
}

const MATCH_SELECT_SQL = `
  SELECT
    m.id, m.title, m.format, m.venue, m.team_a_name, m.team_a_code,
    m.team_b_name, m.team_b_code, m.status, m.is_demo,
    m.current_seq::text, m.current_cycle, m.current_innings, m.updated_at,
    i.batting_team_code, i.bowling_team_code, i.runs, i.wickets, i.legal_balls, i.target_runs,
    s.name AS striker_name, ns.name AS non_striker_name, bw.name AS bowler_name
  FROM krikbuzz.matches m
  LEFT JOIN krikbuzz.innings i
    ON i.match_id = m.id AND i.cycle_no = m.current_cycle AND i.innings_no = m.current_innings
  LEFT JOIN krikbuzz.players s ON s.id = i.striker_id
  LEFT JOIN krikbuzz.players ns ON ns.id = i.non_striker_id
  LEFT JOIN krikbuzz.players bw ON bw.id = i.bowler_id
`;

export async function listMatches(pool: pg.Pool): Promise<MatchSummary[]> {
  const res = await pool.query<DbMatchJoinRow>(`${MATCH_SELECT_SQL} ORDER BY m.is_demo DESC, m.id ASC`);
  return res.rows.map(mapMatchSummary);
}

export async function getHighWaterSeq(pool: pg.Pool, matchId: string): Promise<number | null> {
  const res = await pool.query<{ current_seq: string }>(
    "SELECT current_seq::text FROM krikbuzz.matches WHERE id = $1",
    [matchId],
  );
  const row = res.rows[0];
  return row ? Number(row.current_seq) : null;
}

/**
 * Contract endpoint query: returns every ball strictly after `since` in ascending `seq` order.
 * Supports optional `upToSeq` + `limit` for bounded paged replay inside `/ws`.
 */
export async function getBallsSince(
  pool: pg.Pool,
  matchId: string,
  sinceSeq: number,
  options?: { upToSeq?: number; limit?: number },
): Promise<BallEvent[]> {
  const safeSince = Math.max(0, Math.floor(sinceSeq));
  const values: Array<string | number> = [matchId, safeSince];
  let whereExtra = "";

  if (options?.upToSeq !== undefined) {
    values.push(options.upToSeq);
    whereExtra += ` AND b.seq <= $${values.length}`;
  }

  let limitSql = "";
  if (options?.limit !== undefined && options.limit > 0) {
    values.push(Math.floor(options.limit));
    limitSql = ` LIMIT $${values.length}`;
  }

  const res = await pool.query<DbBallRow>(
    `SELECT
       b.match_id, b.seq::text, b.cycle_no, b.innings_no, b.over_no, b.ball_no,
       b.batter_name, b.bowler_name, b.runs, b.extras, b.extra_type,
       b.is_legal, b.is_wicket, b.wicket_type,
       b.score_runs, b.score_wickets, b.score_legal_balls, b.score_target,
       b.commentary, b.commentary_status, b.created_at,
       i.batting_team_code, i.bowling_team_code
     FROM krikbuzz.balls b
     JOIN krikbuzz.innings i
       ON i.match_id = b.match_id AND i.cycle_no = b.cycle_no AND i.innings_no = b.innings_no
     WHERE b.match_id = $1 AND b.seq > $2${whereExtra}
     ORDER BY b.seq ASC${limitSql}`,
    values,
  );

  return res.rows.map(mapBallRow);
}

/**
 * Bounded latest snapshot for instant initial SSR / UI hydration with `lastSeq`.
 */
export async function getMatchSnapshot(
  pool: pg.Pool,
  matchId: string,
  recentLimit = 18,
): Promise<MatchSnapshot | null> {
  const matchRes = await pool.query<DbMatchJoinRow>(`${MATCH_SELECT_SQL} WHERE m.id = $1`, [matchId]);
  const matchRow = matchRes.rows[0];
  if (!matchRow) return null;

  const match = mapMatchSummary(matchRow);

  const recentRes = await pool.query<DbBallRow>(
    `SELECT * FROM (
       SELECT
         b.match_id, b.seq::text, b.cycle_no, b.innings_no, b.over_no, b.ball_no,
         b.batter_name, b.bowler_name, b.runs, b.extras, b.extra_type,
         b.is_legal, b.is_wicket, b.wicket_type,
         b.score_runs, b.score_wickets, b.score_legal_balls, b.score_target,
         b.commentary, b.commentary_status, b.created_at,
         i.batting_team_code, i.bowling_team_code
       FROM krikbuzz.balls b
       JOIN krikbuzz.innings i
         ON i.match_id = b.match_id AND i.cycle_no = b.cycle_no AND i.innings_no = b.innings_no
       WHERE b.match_id = $1
       ORDER BY b.seq DESC
       LIMIT $2
     ) sub
     ORDER BY seq ASC`,
    [matchId, recentLimit],
  );

  const statsRes = await pool.query<{
    name: string;
    short_name: string;
    team_code: string;
    batting_order: number;
    bat_runs: number;
    bat_balls: number;
    fours: number;
    sixes: number;
    is_out: boolean;
    dismissal_text: string | null;
    bowl_legal_balls: number;
    bowl_runs_conceded: number;
    bowl_wickets: number;
    bowl_wides: number;
    bowl_noballs: number;
  }>(
    `SELECT
       p.name, p.short_name, p.team_code, p.batting_order,
       st.bat_runs, st.bat_balls, st.fours, st.sixes, st.is_out, st.dismissal_text,
       st.bowl_legal_balls, st.bowl_runs_conceded, st.bowl_wickets, st.bowl_wides, st.bowl_noballs
     FROM krikbuzz.player_innings_stats st
     JOIN krikbuzz.players p ON p.id = st.player_id
     WHERE st.match_id = $1 AND st.cycle_no = $2 AND st.innings_no = $3
     ORDER BY p.batting_order ASC`,
    [matchId, match.currentCycle, match.currentInnings],
  );

  const battingTeam = match.score?.battingTeam;
  const bowlingTeam = match.score?.bowlingTeam;
  const strikerName = match.score?.striker;
  const nonStrikerName = match.score?.nonStriker;
  const bowlerName = match.score?.bowler;

  const batting: BattingStatRow[] = statsRes.rows
    .filter((r) => r.team_code === battingTeam)
    .map((r) => ({
      name: r.name,
      shortName: r.short_name,
      runs: r.bat_runs,
      balls: r.bat_balls,
      fours: r.fours,
      sixes: r.sixes,
      strikeRate: calculateStrikeRate(r.bat_runs, r.bat_balls),
      isOut: r.is_out,
      dismissal: r.dismissal_text,
      onStrike: r.name === strikerName,
      atCrease: r.name === strikerName || r.name === nonStrikerName,
    }));

  const bowling: BowlingStatRow[] = statsRes.rows
    .filter((r) => r.team_code === bowlingTeam && (r.bowl_legal_balls > 0 || r.bowl_wides > 0 || r.bowl_noballs > 0 || r.name === bowlerName))
    .map((r) => ({
      name: r.name,
      shortName: r.short_name,
      overs: formatOvers(r.bowl_legal_balls),
      runs: r.bowl_runs_conceded,
      wickets: r.bowl_wickets,
      economy: calculateRunRate(r.bowl_runs_conceded, r.bowl_legal_balls),
      wides: r.bowl_wides,
      noballs: r.bowl_noballs,
      isCurrent: r.name === bowlerName,
    }));

  return {
    match,
    lastSeq: match.currentSeq,
    recentBalls: recentRes.rows.map(mapBallRow),
    batting,
    bowling,
  };
}

export async function getUnpublishedBalls(
  pool: pg.Pool,
  matchId: string,
  limit = 50,
): Promise<BallEvent[]> {
  const res = await pool.query<DbBallRow>(
    `SELECT
       b.match_id, b.seq::text, b.cycle_no, b.innings_no, b.over_no, b.ball_no,
       b.batter_name, b.bowler_name, b.runs, b.extras, b.extra_type,
       b.is_legal, b.is_wicket, b.wicket_type,
       b.score_runs, b.score_wickets, b.score_legal_balls, b.score_target,
       b.commentary, b.commentary_status, b.created_at,
       i.batting_team_code, i.bowling_team_code
     FROM krikbuzz.balls b
     JOIN krikbuzz.innings i
       ON i.match_id = b.match_id AND i.cycle_no = b.cycle_no AND i.innings_no = b.innings_no
     WHERE b.match_id = $1 AND b.published_at IS NULL
     ORDER BY b.seq ASC
     LIMIT $2`,
    [matchId, limit],
  );
  return res.rows.map(mapBallRow);
}
