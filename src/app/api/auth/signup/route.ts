import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { hashPassword, signAccessToken } from "@/lib/auth";
import { getRuntimePool, isDatabaseConfigured } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const signupSchema = z
  .object({
    email: z.string().trim().email().max(320),
    password: z
      .string()
      .min(8, "Password must be at least 8 characters.")
      .max(128)
      .refine((v) => /[a-zA-Z]/.test(v) && /\d/.test(v), {
        message: "Password must contain at least one letter and one digit.",
      }),
    name: z.string().trim().min(2, "Name must be at least 2 characters.").max(80),
  })
  .strict(); // Rejects caller-supplied role, points, or userId.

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

  const parsed = signupSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed.", details: parsed.error.flatten().fieldErrors },
      { status: 400 },
    );
  }

  const email = parsed.data.email.toLowerCase();
  const name = parsed.data.name.replace(/\s+/g, " ");
  const userId = crypto.randomUUID();

  try {
    const pool = getRuntimePool();
    const passwordHash = await hashPassword(parsed.data.password);

    // Always force role='fan' server-side regardless of client payload.
    const res = await pool.query<{
      id: string;
      email: string;
      name: string;
      role: "fan" | "admin";
      created_at: Date;
    }>(
      `INSERT INTO krikbuzz.users (id, email, name, password_hash, role)
       VALUES ($1, $2, $3, $4, 'fan')
       RETURNING id::text, email, name, role, created_at`,
      [userId, email, name, passwordHash],
    );

    const row = res.rows[0]!;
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
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === "23505") {
      return NextResponse.json({ error: "An account with this email already exists." }, { status: 409 });
    }
    console.error("[api/auth/signup] error:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Unable to create account." }, { status: 500 });
  }
}
