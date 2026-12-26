import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { simulateOneBallTransaction } from "@/lib/cricket/match-service";
import { getRuntimePool, isDatabaseConfigured } from "@/lib/db";
import { getLeaderboard } from "@/lib/queries/social";
import { publishCommittedBall, publishMatchEvent } from "@/lib/realtime/publish";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: "Database is not configured." }, { status: 503 });
  }

  const { id: matchId } = await context.params;
  if (!matchId || matchId.length > 64 || !/^[a-zA-Z0-9_-]+$/.test(matchId)) {
    return NextResponse.json({ error: "Invalid match id." }, { status: 400 });
  }

  const pool = getRuntimePool();
  const auth = await requireAdmin(request, pool);
  if ("status" in auth) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const result = await simulateOneBallTransaction(pool, {
      matchId,
      workerId: `admin:${auth.user.id}`,
      force: true,
    });

    if (result.reason === "not_found" || !result.event) {
      return NextResponse.json({ error: "Match not found." }, { status: 404 });
    }

    // Publish ONLY after transaction commit.
    await publishCommittedBall(pool, matchId, result.event).catch((err) => {
      console.error("[api/simulate] deferred Redis publish:", err instanceof Error ? err.message : err);
    });

    if (result.predictionsSettled) {
      const leaderboard = await getLeaderboard(pool, matchId);
      await publishMatchEvent(matchId, {
        type: "leaderboard",
        matchId,
        leaderboard,
        timestamp: new Date().toISOString(),
      }).catch(() => {});
    }

    return NextResponse.json(
      { ball: result.event },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[api/simulate] error:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Simulation step failed." }, { status: 500 });
  }
}
