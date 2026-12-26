import { NextResponse } from "next/server";
import { getRuntimePool, isDatabaseConfigured } from "@/lib/db";
import { listMatches } from "@/lib/queries/matches";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  if (!isDatabaseConfigured()) {
    return NextResponse.json(
      { error: "Database is not configured. Set DATABASE_URL in server environment." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const matches = await listMatches(getRuntimePool());
    return NextResponse.json(
      { matches },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[api/matches] query failed:", err instanceof Error ? err.message : err);
    return NextResponse.json(
      { error: "Unable to load matches from PostgreSQL." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
