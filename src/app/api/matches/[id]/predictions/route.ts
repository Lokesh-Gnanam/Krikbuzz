import { NextResponse } from "next/server";
import { z } from "zod";
import { extractBearerToken, requireAuth } from "@/lib/auth";
import { getRuntimePool, isDatabaseConfigured } from "@/lib/db";
import { getNextEligibleOver, getUserPredictions } from "@/lib/queries/social";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Over numbering contract:
 *   - Client submits 1-based display over (`over: 1` = balls 0.1–0.6; max `20`).
 *   - Stored internally as 0-based `over_no = over - 1` matching `balls.over_no`.
 *   - Locks on the VERY FIRST delivery of that over, including illegal balls (wide / no-ball).
 *   - Validation is serialized under the same `matches` row `FOR UPDATE` lock as the simulator.
 *   - Partial-over policy: if an innings ends mid-over, predictions settle on total runs scored
 *     (including extras) in that over.
 */
const predictionSchema = z
  .object({
    innings: z.union([z.literal(1), z.literal(2)]),
    over: z.number().int().min(1).max(20),
    bucket: z.enum(["0-5", "6-10", "11+"]),
  })
  .strict();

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

  const pool = getRuntimePool();
  const eligible = await getNextEligibleOver(pool, matchId);
  if (!eligible) {
    return NextResponse.json({ error: "Match not found." }, { status: 404 });
  }

  let predictions = [] as Awaited<ReturnType<typeof getUserPredictions>>;
  if (extractBearerToken(request)) {
    const auth = await requireAuth(request, pool);
    if (!("status" in auth)) {
      predictions = await getUserPredictions(pool, matchId, auth.user.id);
    }
  }

  return NextResponse.json(
    { eligible, predictions },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(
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

  const pool = getRuntimePool();
  const auth = await requireAuth(request, pool);
  if ("status" in auth) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = predictionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed. Expected { innings: 1|2, over: 1..20, bucket: '0-5'|'6-10'|'11+' }." },
      { status: 400 },
    );
  }

  const overNo = parsed.data.over - 1;
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // Serialize strictly with the simulator using the EXACT same match row lock.
    const matchRes = await client.query<{
      id: string;
      current_cycle: number;
      current_innings: 1 | 2;
      status: string;
    }>(
      `SELECT id, current_cycle, current_innings, status
       FROM krikbuzz.matches
       WHERE id = $1
       FOR UPDATE`,
      [matchId],
    );
    const match = matchRes.rows[0];
    if (!match) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "Match not found." }, { status: 404 });
    }

    if (parsed.data.innings !== match.current_innings) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { error: `Predictions are only open for innings ${match.current_innings}.` },
        { status: 409 },
      );
    }

    // Lock check: reject if ANY ball (legal OR wide/no-ball) exists for this over.
    const ballCheck = await client.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM krikbuzz.balls
         WHERE match_id = $1 AND cycle_no = $2 AND innings_no = $3 AND over_no = $4
       ) AS exists`,
      [matchId, match.current_cycle, match.current_innings, overNo],
    );
    if (ballCheck.rows[0]?.exists) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { error: `Over ${parsed.data.over} is already locked (first delivery bowled).` },
        { status: 409 },
      );
    }

    // Also reject predictions for overs earlier than the current uncompleted over.
    const innRes = await client.query<{ legal_balls: number; status: string }>(
      `SELECT legal_balls, status FROM krikbuzz.innings
       WHERE match_id = $1 AND cycle_no = $2 AND innings_no = $3`,
      [matchId, match.current_cycle, match.current_innings],
    );
    const innings = innRes.rows[0];
    if (!innings || innings.status !== "in_progress") {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "Current innings is completed; wait for next innings." }, { status: 409 });
    }
    const currentOverNo = Math.floor(innings.legal_balls / 6);
    if (overNo < currentOverNo) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: `Over ${parsed.data.over} has already finished.` }, { status: 409 });
    }

    const insertRes = await client.query<{
      id: string;
      created_at: Date;
    }>(
      `INSERT INTO krikbuzz.predictions (match_id, user_id, cycle_no, innings_no, over_no, bucket)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id::text, created_at`,
      [matchId, auth.user.id, match.current_cycle, match.current_innings, overNo, parsed.data.bucket],
    );

    await client.query("COMMIT");

    return NextResponse.json(
      {
        prediction: {
          id: Number(insertRes.rows[0]!.id),
          matchId,
          cycle: match.current_cycle,
          innings: match.current_innings,
          over: parsed.data.over,
          bucket: parsed.data.bucket,
          actualRuns: null,
          points: null,
          scoredAt: null,
          createdAt: insertRes.rows[0]!.created_at.toISOString(),
        },
      },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    const code = (err as { code?: string })?.code;
    if (code === "23505") {
      return NextResponse.json(
        { error: `You already submitted a prediction for Over ${parsed.data.over}.` },
        { status: 409 },
      );
    }
    console.error("[api/predictions] error:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Unable to save prediction." }, { status: 500 });
  } finally {
    client.release();
  }
}
