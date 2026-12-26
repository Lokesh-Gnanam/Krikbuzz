import { NextResponse } from "next/server";
import { getRuntimePool, isDatabaseConfigured } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Bonus G2: Grounded 3-highlight summary for the current (or selected) innings.
 * Purely derived from committed PostgreSQL `balls` rows (top boundary/six, latest wicket, highest-run over).
 * Zero hallucinated stats — returns exact seq coverage.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: "Database is not configured." }, { status: 503 });
  }

  const { id: matchId } = await context.params;
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(matchId)) {
    return NextResponse.json({ error: "Invalid match id." }, { status: 400 });
  }

  const url = new URL(request.url);
  const rawInnings = url.searchParams.get("innings");
  const pool = getRuntimePool();

  const matchRes = await pool.query<{
    current_cycle: number;
    current_innings: 1 | 2;
    current_seq: string;
  }>(
    "SELECT current_cycle, current_innings, current_seq::text FROM krikbuzz.matches WHERE id = $1",
    [matchId],
  );
  const match = matchRes.rows[0];
  if (!match) {
    return NextResponse.json({ error: "Match not found." }, { status: 404 });
  }

  const innings: 1 | 2 = rawInnings === "1" ? 1 : rawInnings === "2" ? 2 : match.current_innings;
  const highlights: Array<{ kind: string; seq: number | null; text: string }> = [];

  // 1. Biggest boundary (six preferred, then four).
  const bigHit = await pool.query<{
    seq: string;
    over_no: number;
    ball_no: number;
    batter_name: string;
    bowler_name: string;
    runs: number;
  }>(
    `SELECT seq::text, over_no, ball_no, batter_name, bowler_name, runs
     FROM krikbuzz.balls
     WHERE match_id = $1 AND cycle_no = $2 AND innings_no = $3 AND runs >= 4 AND is_legal = true
     ORDER BY runs DESC, seq DESC
     LIMIT 1`,
    [matchId, match.current_cycle, innings],
  );
  if (bigHit.rows[0]) {
    const h = bigHit.rows[0];
    highlights.push({
      kind: "boundary",
      seq: Number(h.seq),
      text: `${h.over_no}.${h.ball_no}: ${h.batter_name} struck ${h.runs} off ${h.bowler_name}.`,
    });
  }

  // 2. Most recent wicket.
  const latestWicket = await pool.query<{
    seq: string;
    over_no: number;
    ball_no: number;
    batter_name: string;
    bowler_name: string;
    wicket_type: string | null;
  }>(
    `SELECT seq::text, over_no, ball_no, batter_name, bowler_name, wicket_type
     FROM krikbuzz.balls
     WHERE match_id = $1 AND cycle_no = $2 AND innings_no = $3 AND is_wicket = true
     ORDER BY seq DESC
     LIMIT 1`,
    [matchId, match.current_cycle, innings],
  );
  if (latestWicket.rows[0]) {
    const w = latestWicket.rows[0];
    highlights.push({
      kind: "wicket",
      seq: Number(w.seq),
      text: `${w.over_no}.${w.ball_no}: ${w.batter_name} dismissed (${w.wicket_type ?? "out"}) by ${w.bowler_name}.`,
    });
  }

  // 3. Most productive over.
  const bestOver = await pool.query<{ over_no: number; total_runs: string; wkts: string }>(
    `SELECT over_no, SUM(runs)::text AS total_runs, COUNT(*) FILTER (WHERE is_wicket)::text AS wkts
     FROM krikbuzz.balls
     WHERE match_id = $1 AND cycle_no = $2 AND innings_no = $3
     GROUP BY over_no
     ORDER BY SUM(runs) DESC, over_no DESC
     LIMIT 1`,
    [matchId, match.current_cycle, innings],
  );
  if (bestOver.rows[0]) {
    const o = bestOver.rows[0];
    highlights.push({
      kind: "big_over",
      seq: null,
      text: `Most productive over: Over ${o.over_no + 1} (${o.total_runs} runs, ${o.wkts} wicket(s)).`,
    });
  }

  return NextResponse.json(
    {
      matchId,
      cycle: match.current_cycle,
      innings,
      coveredSeq: Number(match.current_seq),
      highlights: highlights.slice(0, 3),
    },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}
