import { NextResponse } from "next/server";
import { z } from "zod";
import { signAccessToken, verifyDummyPassword, verifyPassword } from "@/lib/auth";
import { getRuntimePool, isDatabaseConfigured } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const loginSchema = z
  .object({
    email: z.string().trim().email().max(320),
    password: z.string().min(1).max(128),
  })
  .strict();

export async function POST(request: Request): Promise<NextResponse> {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: "Database is not configured." }, { status: 503 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid email or password format." }, { status: 400 });
  }

  const email = parsed.data.email.toLowerCase();

  try {
    const pool = getRuntimePool();
    const res = await pool.query<{
      id: string;
      email: string;
      name: string;
      password_hash: string;
      role: "fan" | "admin";
      created_at: Date;
    }>(
      `SELECT id::text, email, name, password_hash, role, created_at
       FROM krikbuzz.users
       WHERE email = $1`,
      [email],
    );

    const row = res.rows[0];
    if (!row) {
      await verifyDummyPassword(parsed.data.password);
      return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
    }

    const ok = await verifyPassword(row.password_hash, parsed.data.password);
    if (!ok) {
      return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
    }

    const token = await signAccessToken({ id: row.id, role: row.role });
    return NextResponse.json(
      {
        token,
        user: {
          id: row.id,
          email: row.email,
          name: row.name,
          role: row.role,
          createdAt: row.created_at.toISOString(),
        },
      },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[api/auth/login] error:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Unable to sign in." }, { status: 500 });
  }
}
