import { NextResponse } from "next/server";
import { getRuntimePool, isDatabaseConfigured } from "@/lib/db";
import { getLeaderboard } from "@/lib/queries/social";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: "Database is not configured." }, { status: 503 });
  }

  const { id: matchId } = await context.params;
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(matchId)) {
    return NextResponse.json({ error: "Invalid match id." }, { status: 400 });
  }

  try {
    const leaderboard = await getLeaderboard(getRuntimePool(), matchId, 50);
    return NextResponse.json(
      { leaderboard },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[api/leaderboard] error:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Unable to load leaderboard." }, { status: 503 });
  }
}
