import { NextRequest, NextResponse } from "next/server";
import { getRuntimePool, isDatabaseConfigured } from "@/lib/db";
import { getBallsSince, getHighWaterSeq } from "@/lib/queries/matches";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id: matchId } = await context.params;
  if (!matchId || matchId.length > 64 || !/^[a-zA-Z0-9_-]+$/.test(matchId)) {
    return NextResponse.json({ error: "Invalid match id." }, { status: 400 });
  }

  const rawSince = request.nextUrl.searchParams.get("since") ?? "0";
  if (!/^\d+$/.test(rawSince)) {
    return NextResponse.json(
      { error: "Query parameter 'since' must be a non-negative integer." },
      { status: 400 },
    );
  }
  const since = Number(rawSince);
  if (!Number.isSafeInteger(since) || since < 0) {
    return NextResponse.json({ error: "Query parameter 'since' is out of range." }, { status: 400 });
  }

  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: "Database is not configured. Set DATABASE_URL in server environment." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const pool = getRuntimePool();
    const highWater = await getHighWaterSeq(pool, matchId);
    if (highWater === null) {
      return NextResponse.json({ error: "Match not found." }, { status: 404 });
    }

    // Contract requirement: return EVERY ball strictly after `since` in ascending `seq` order.
    const balls = await getBallsSince(pool, matchId, since);
    return NextResponse.json(
      { balls },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[api/matches/:id/balls] query failed:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "Unable to load deliveries from PostgreSQL." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
