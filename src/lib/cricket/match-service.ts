import type pg from "pg";
import { applyDeliveryToInnings, generateSimulatedDelivery } from "./engine.js";
import {
  calculateRunRate,
  formatFactualCommentary,
  formatOvers,
  scorePredictionBucket,
  type BallEvent,
  type PredictionBucket,
} from "./types.js";

const BALL_INTERVAL_MS = 2500;

export interface SimulateBallResult {
  event: BallEvent | null;
  predictionsSettled?: boolean;
  nextBallDueAtMs?: number;
  reason?: "not_due" | "paused" | "not_found";
}

interface MatchRow {
  id: string;
  team_a_code: string;
  team_b_code: string;
  status: "live" | "paused" | "completed";
  is_demo: boolean;
  current_seq: string;
  current_cycle: number;
  current_innings: 1 | 2;
  next_ball_due_at: Date;
}

interface InningsRow {
  id: string;
  cycle_no: number;
  innings_no: 1 | 2;
  batting_team_code: string;
  bowling_team_code: string;
  target_runs: number | null;
  runs: number;
  wickets: number;
  legal_balls: number;
  extras: number;
  striker_id: string;
  non_striker_id: string;
  bowler_id: string;
  next_batter_order: number;
  status: "in_progress" | "completed";
}

interface PlayerRow {
  id: string;
  name: string;
  batting_order: number;
  is_bowler: boolean;
}

/**
 * Ensures active `player_innings_stats` rows exist in a single batched round trip.
 */
async function ensureStatsRows(
  client: pg.PoolClient,
  matchId: string,
  cycleNo: number,
  inningsNo: 1 | 2,
  playerIds: string[],
): Promise<void> {
  const uniqueIds = [...new Set(playerIds)];
  if (uniqueIds.length === 0) return;
  const placeholders = uniqueIds.map((_, idx) => `($1, $2, $3, $${idx + 4})`).join(", ");
  await client.query(
    `INSERT INTO krikbuzz.player_innings_stats (match_id, cycle_no, innings_no, player_id)
     VALUES ${placeholders}
     ON CONFLICT (match_id, cycle_no, innings_no, player_id) DO NOTHING`,
    [matchId, cycleNo, inningsNo, ...uniqueIds],
  );
}

async function createNextInningsOrCycle(
  client: pg.PoolClient,
  match: MatchRow,
  completedInnings: InningsRow,
  completionReason: string,
): Promise<{ cycleNo: number; innings: InningsRow }> {
  let nextCycle = match.current_cycle;
  let nextInningsNo: 1 | 2 = completedInnings.innings_no === 1 ? 2 : 1;
  let battingTeam = completedInnings.bowling_team_code;
  let bowlingTeam = completedInnings.batting_team_code;
  let targetRuns: number | null = completedInnings.runs + 1;

  if (completedInnings.innings_no === 2) {
    // Finish current cycle and roll into a fresh demo cycle while `current_seq` keeps rising!
    const resultText =
      completionReason === "target_chased"
        ? `${completedInnings.batting_team_code} chased ${completedInnings.target_runs}`
        : `${completedInnings.bowling_team_code} defended ${completedInnings.target_runs ?? 0}`;

    await client.query(
      `UPDATE krikbuzz.match_cycles
       SET status = 'completed', result_text = $3, ended_at = now()
       WHERE match_id = $1 AND cycle_no = $2`,
      [match.id, match.current_cycle, resultText],
    );

    nextCycle = match.current_cycle + 1;
    nextInningsNo = 1;
    battingTeam = match.team_a_code;
    bowlingTeam = match.team_b_code;
    targetRuns = null;

    await client.query(
      `INSERT INTO krikbuzz.match_cycles (match_id, cycle_no, status)
       VALUES ($1, $2, 'in_progress')`,
      [match.id, nextCycle],
    );
  } else {
    await client.query(
      `UPDATE krikbuzz.match_cycles SET target_runs = $3
       WHERE match_id = $1 AND cycle_no = $2`,
      [match.id, match.current_cycle, targetRuns],
    );
  }

  const battersRes = await client.query<{ id: string }>(
    `SELECT id::text FROM krikbuzz.players
     WHERE match_id = $1 AND team_code = $2 ORDER BY batting_order`,
    [match.id, battingTeam],
  );
  const bowlersRes = await client.query<{ id: string }>(
    `SELECT id::text FROM krikbuzz.players
     WHERE match_id = $1 AND team_code = $2 AND is_bowler = true ORDER BY batting_order DESC`,
    [match.id, bowlingTeam],
  );

  const strikerId = battersRes.rows[0]?.id;
  const nonStrikerId = battersRes.rows[1]?.id;
  const bowlerId = bowlersRes.rows[0]?.id;
  if (!strikerId || !nonStrikerId || !bowlerId) {
    throw new Error(`Incomplete roster for match ${match.id} (${battingTeam} vs ${bowlingTeam}).`);
  }

  const inserted = await client.query<InningsRow>(
    `INSERT INTO krikbuzz.innings (
      match_id, cycle_no, innings_no, batting_team_code, bowling_team_code, target_runs,
      striker_id, non_striker_id, bowler_id, next_batter_order, status
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,3,'in_progress')
    RETURNING id::text, cycle_no, innings_no, batting_team_code, bowling_team_code, target_runs,
              runs, wickets, legal_balls, extras, striker_id::text, non_striker_id::text,
              bowler_id::text, next_batter_order, status`,
    [match.id, nextCycle, nextInningsNo, battingTeam, bowlingTeam, targetRuns, strikerId, nonStrikerId, bowlerId],
  );

  await client.query(
    `UPDATE krikbuzz.matches
     SET current_cycle = $2, current_innings = $3, updated_at = now()
     WHERE id = $1`,
    [match.id, nextCycle, nextInningsNo],
  );

  return { cycleNo: nextCycle, innings: inserted.rows[0]! };
}

/**
 * Core atomic scoring transaction shared by the worker and admin `/api/matches/:id/simulate`.
 *
 * Guarantees:
 *   1. Match row lock (`FOR UPDATE`) prevents concurrent workers from double-generating.
 *   2. Persisted `next_ball_due_at` enforces 2.5s cadence across restarts.
 *   3. `matches.current_seq` increments monotonically inside the SAME transaction as ball insert,
 *      score update, prediction settlement, and durable AI job creation.
 *   4. Caller publishes to Redis ONLY after this transaction commits.
 */
export async function simulateOneBallTransaction(
  pool: pg.Pool,
  params: {
    matchId: string;
    workerId: string;
    force?: boolean;
    rng?: () => number;
  },
): Promise<SimulateBallResult> {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const matchRes = await client.query<MatchRow>(
      `SELECT id, team_a_code, team_b_code, status, is_demo,
              current_seq::text, current_cycle, current_innings, next_ball_due_at
       FROM krikbuzz.matches
       WHERE id = $1
       FOR UPDATE`,
      [params.matchId],
    );

    const match = matchRes.rows[0];
    if (!match) {
      await client.query("ROLLBACK");
      return { event: null, reason: "not_found" };
    }

    if (match.status !== "live" && !params.force) {
      await client.query("ROLLBACK");
      return { event: null, reason: "paused" };
    }

    if (!params.force && match.next_ball_due_at.getTime() > Date.now()) {
      await client.query("ROLLBACK");
      return {
        event: null,
        reason: "not_due",
        nextBallDueAtMs: match.next_ball_due_at.getTime(),
      };
    }

    const inningsRes = await client.query<InningsRow>(
      `SELECT id::text, cycle_no, innings_no, batting_team_code, bowling_team_code, target_runs,
              runs, wickets, legal_balls, extras, striker_id::text, non_striker_id::text,
              bowler_id::text, next_batter_order, status
       FROM krikbuzz.innings
       WHERE match_id = $1 AND cycle_no = $2 AND innings_no = $3
       FOR UPDATE`,
      [match.id, match.current_cycle, match.current_innings],
    );

    let activeCycle = match.current_cycle;
    let innings = inningsRes.rows[0];
    if (!innings) {
      throw new Error(`Missing active innings for ${match.id} cycle=${match.current_cycle}.`);
    }

    // If the previous delivery ended an innings/cycle, advance cleanly before bowling this ball.
    if (innings.status === "completed") {
      const nextState = await createNextInningsOrCycle(client, match, innings, "innings_completed");
      activeCycle = nextState.cycleNo;
      innings = nextState.innings;
    }

    const rosterRes = await client.query<PlayerRow>(
      `SELECT id::text, name, batting_order, is_bowler
       FROM krikbuzz.players
       WHERE match_id = $1 AND team_code IN ($2, $3)
       ORDER BY batting_order ASC`,
      [match.id, innings.batting_team_code, innings.bowling_team_code],
    );
    const playersById = new Map(rosterRes.rows.map((p) => [p.id, p]));
    const striker = playersById.get(innings.striker_id);
    const nonStriker = playersById.get(innings.non_striker_id);
    const bowler = playersById.get(innings.bowler_id);
    if (!striker || !nonStriker || !bowler) {
      throw new Error("Unable to resolve current striker, non-striker, or bowler.");
    }

    const delivery = generateSimulatedDelivery(params.rng);
    const transition = applyDeliveryToInnings(
      {
        inningsNo: innings.innings_no,
        runs: innings.runs,
        wickets: innings.wickets,
        legalBalls: innings.legal_balls,
        extras: innings.extras,
        targetRuns: innings.target_runs,
      },
      delivery,
    );

    // Batched multi-row insert cuts 3 round trips down to 1.
    await ensureStatsRows(client, match.id, activeCycle, innings.innings_no, [
      striker.id,
      nonStriker.id,
      bowler.id,
    ]);

    // Update batter figures (wides do not count as balls faced).
    const batterBallInc = delivery.extraType === "wide" ? 0 : 1;
    const dismissalText = delivery.isWicket ? `${delivery.wicketType ?? "out"} b ${bowler.name}` : null;
    await client.query(
      `UPDATE krikbuzz.player_innings_stats
       SET bat_runs = bat_runs + $5,
           bat_balls = bat_balls + $6,
           fours = fours + $7,
           sixes = sixes + $8,
           is_out = CASE WHEN $9 THEN true ELSE is_out END,
           dismissal_text = COALESCE($10, dismissal_text)
       WHERE match_id = $1 AND cycle_no = $2 AND innings_no = $3 AND player_id = $4`,
      [
        match.id,
        activeCycle,
        innings.innings_no,
        striker.id,
        delivery.batterRuns,
        batterBallInc,
        delivery.batterRuns === 4 ? 1 : 0,
        delivery.batterRuns === 6 ? 1 : 0,
        delivery.isWicket,
        dismissalText,
      ],
    );

    // Update bowler figures.
    await client.query(
      `UPDATE krikbuzz.player_innings_stats
       SET bowl_legal_balls = bowl_legal_balls + $5,
           bowl_runs_conceded = bowl_runs_conceded + $6,
           bowl_wickets = bowl_wickets + $7,
           bowl_wides = bowl_wides + $8,
           bowl_noballs = bowl_noballs + $9
       WHERE match_id = $1 AND cycle_no = $2 AND innings_no = $3 AND player_id = $4`,
      [
        match.id,
        activeCycle,
        innings.innings_no,
        bowler.id,
        delivery.isLegal ? 1 : 0,
        delivery.totalRuns,
        delivery.isWicket && delivery.wicketType !== "run out" ? 1 : 0,
        delivery.extraType === "wide" ? 1 : 0,
        delivery.extraType === "noball" ? 1 : 0,
      ],
    );

    // Determine next striker, non-striker, bowler & next batter order.
    let nextStrikerId = striker.id;
    let nextNonStrikerId = nonStriker.id;
    let nextBatterOrder = innings.next_batter_order;
    let nextBowlerId = bowler.id;

    if (delivery.isWicket && !transition.inningsCompleted && nextBatterOrder <= 11) {
      const nextBatterRes = await client.query<{ id: string }>(
        `SELECT id::text FROM krikbuzz.players
         WHERE match_id = $1 AND team_code = $2 AND batting_order = $3`,
        [match.id, innings.batting_team_code, nextBatterOrder],
      );
      if (nextBatterRes.rows[0]) {
        nextStrikerId = nextBatterRes.rows[0].id;
        nextBatterOrder += 1;
        await ensureStatsRows(client, match.id, activeCycle, innings.innings_no, [nextStrikerId]);
      }
    }

    if (transition.shouldSwapStrike) {
      const tmp = nextStrikerId;
      nextStrikerId = nextNonStrikerId;
      nextNonStrikerId = tmp;
    }

    if (transition.overCompleted && !transition.inningsCompleted) {
      const bowlersRes = await client.query<{ id: string }>(
        `SELECT id::text FROM krikbuzz.players
         WHERE match_id = $1 AND team_code = $2 AND is_bowler = true
         ORDER BY batting_order DESC`,
        [match.id, innings.bowling_team_code],
      );
      const bowlerList = bowlersRes.rows;
      if (bowlerList.length > 1) {
        const curIdx = bowlerList.findIndex((b) => b.id === bowler.id);
        const nextRow = bowlerList[(curIdx + 1) % bowlerList.length];
        if (nextRow) nextBowlerId = nextRow.id;
      }
    }

    // Increment monotonic sequence atomically.
    const seqRes = await client.query<{ current_seq: string }>(
      `UPDATE krikbuzz.matches
       SET current_seq = current_seq + 1,
           next_ball_due_at = now() + ($2::text || ' milliseconds')::interval,
           last_worker_id = $3,
           updated_at = now()
       WHERE id = $1
       RETURNING current_seq::text`,
      [match.id, String(BALL_INTERVAL_MS), params.workerId],
    );
    const seq = Number(seqRes.rows[0]!.current_seq);

    // Update innings row.
    await client.query(
      `UPDATE krikbuzz.innings
       SET runs = $2,
           wickets = $3,
           legal_balls = $4,
           extras = $5,
           striker_id = $6,
           non_striker_id = $7,
           bowler_id = $8,
           next_batter_order = $9,
           status = $10,
           updated_at = now()
       WHERE id = $1`,
      [
        innings.id,
        transition.runs,
        transition.wickets,
        transition.legalBalls,
        transition.extras,
        nextStrikerId,
        nextNonStrikerId,
        nextBowlerId,
        nextBatterOrder,
        transition.inningsCompleted ? "completed" : "in_progress",
      ],
    );

    const factualText = formatFactualCommentary({
      over: transition.overNo,
      ball: transition.ballNo,
      batter: striker.name,
      bowler: bowler.name,
      runs: delivery.totalRuns,
      extras: delivery.extras,
      extraType: delivery.extraType,
      isWicket: delivery.isWicket,
      wicketType: delivery.wicketType,
    });

    const ballTs = await client.query<{ created_at: Date }>(
      `INSERT INTO krikbuzz.balls (
        match_id, seq, cycle_no, innings_no, over_no, ball_no,
        batter_name, bowler_name, runs, extras, extra_type, is_legal,
        is_wicket, wicket_type, score_runs, score_wickets, score_legal_balls,
        score_target, commentary, commentary_status, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,'pending',clock_timestamp())
      RETURNING created_at`,
      [
        match.id,
        seq,
        activeCycle,
        innings.innings_no,
        transition.overNo,
        transition.ballNo,
        striker.name,
        bowler.name,
        delivery.totalRuns,
        delivery.extras,
        delivery.extraType,
        delivery.isLegal,
        delivery.isWicket,
        delivery.wicketType,
        transition.runs,
        transition.wickets,
        transition.legalBalls,
        innings.target_runs,
        factualText,
      ],
    );

    // Settle predictions for this over if it just completed (including extras).
    let predictionsSettled = false;
    if (transition.overCompleted || transition.inningsCompleted) {
      const overSumRes = await client.query<{ over_runs: string }>(
        `SELECT COALESCE(SUM(runs), 0)::text AS over_runs
         FROM krikbuzz.balls
         WHERE match_id = $1 AND cycle_no = $2 AND innings_no = $3 AND over_no = $4`,
        [match.id, activeCycle, innings.innings_no, transition.overNo],
      );
      const actualRuns = Number(overSumRes.rows[0]?.over_runs ?? 0);

      const pendingPreds = await client.query<{ id: string; bucket: PredictionBucket }>(
        `SELECT id::text, bucket FROM krikbuzz.predictions
         WHERE match_id = $1 AND cycle_no = $2 AND innings_no = $3 AND over_no = $4
           AND scored_at IS NULL`,
        [match.id, activeCycle, innings.innings_no, transition.overNo],
      );
      for (const pred of pendingPreds.rows) {
        const points = scorePredictionBucket(pred.bucket, actualRuns);
        await client.query(
          `UPDATE krikbuzz.predictions
           SET actual_runs = $2, points = $3, scored_at = now()
           WHERE id = $1`,
          [pred.id, actualRuns, points],
        );
        predictionsSettled = true;
      }
    }

    // Queue durable async AI commentary job (kept completely off the live scoring path).
    const aiPayload = {
      over: transition.overNo,
      ball: transition.ballNo,
      batter: striker.name,
      bowler: bowler.name,
      runs: delivery.totalRuns,
      extras: delivery.extras,
      extraType: delivery.extraType,
      isWicket: delivery.isWicket,
      wicketType: delivery.wicketType,
      score: `${transition.runs}/${transition.wickets}`,
    };
    await client.query(
      `INSERT INTO krikbuzz.ai_jobs (match_id, seq, job_type, status, payload)
       VALUES ($1, $2, 'commentary', 'pending', $3::jsonb)
       ON CONFLICT (match_id, seq, job_type) DO NOTHING`,
      [match.id, seq, JSON.stringify(aiPayload)],
    );

    const event: BallEvent = {
      type: "ball",
      seq,
      matchId: match.id,
      cycle: activeCycle,
      innings: innings.innings_no,
      over: transition.overNo,
      ball: transition.ballNo,
      batter: striker.name,
      bowler: bowler.name,
      runs: delivery.totalRuns,
      extras: delivery.extras,
      extraType: delivery.extraType,
      isLegal: delivery.isLegal,
      isWicket: delivery.isWicket,
      wicketType: delivery.wicketType,
      score: {
        runs: transition.runs,
        wickets: transition.wickets,
        legalBalls: transition.legalBalls,
        overs: formatOvers(transition.legalBalls),
        runRate: calculateRunRate(transition.runs, transition.legalBalls),
        target: innings.target_runs,
        innings: innings.innings_no,
        battingTeam: innings.batting_team_code,
        bowlingTeam: innings.bowling_team_code,
        striker: playersById.get(nextStrikerId)?.name ?? striker.name,
        nonStriker: playersById.get(nextNonStrikerId)?.name ?? nonStriker.name,
        bowler: playersById.get(nextBowlerId)?.name ?? bowler.name,
      },
      commentary: factualText,
      commentaryStatus: "pending",
      timestamp: ballTs.rows[0]!.created_at.toISOString(),
    };

    await client.query("COMMIT");
    return {
      event,
      predictionsSettled,
      nextBallDueAtMs: Date.now() + BALL_INTERVAL_MS,
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function markBallPublished(pool: pg.Pool, matchId: string, seq: number): Promise<void> {
  await pool.query(
    "UPDATE krikbuzz.balls SET published_at = now() WHERE match_id = $1 AND seq = $2 AND published_at IS NULL",
    [matchId, seq],
  );
}
