import { NextResponse } from "next/server";
import { getRuntimePool, isDatabaseConfigured } from "@/lib/db";
import { getMatchSnapshot } from "@/lib/queries/matches";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id: matchId } = await context.params;
  if (!matchId || matchId.length > 64 || !/^[a-zA-Z0-9_-]+$/.test(matchId)) {
    return NextResponse.json({ error: "Invalid match id." }, { status: 400 });
  }

  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: "Database is not configured. Set DATABASE_URL in server environment." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const snapshot = await getMatchSnapshot(getRuntimePool(), matchId, 24);
    if (!snapshot) {
      return NextResponse.json({ error: "Match not found." }, { status: 404 });
    }
    return NextResponse.json(snapshot, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("[api/matches/:id/snapshot] failed:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "Unable to load match snapshot." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
