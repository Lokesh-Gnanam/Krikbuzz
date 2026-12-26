import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { getRuntimePool, isDatabaseConfigured } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<NextResponse> {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: "Database is not configured." }, { status: 503 });
  }
  const auth = await requireAuth(request, getRuntimePool());
  if ("status" in auth) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  return NextResponse.json({ user: auth.user }, { headers: { "Cache-Control": "no-store" } });
}
