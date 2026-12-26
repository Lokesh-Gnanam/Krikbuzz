/**
 * Private admin account bootstrap (NO default passwords).
 * Usage (PowerShell):
 *   $env:ADMIN_EMAIL="admin@example.com"
 *   $env:ADMIN_PASSWORD="StrongPassword123!"
 *   $env:ADMIN_NAME="Match Admin"
 *   npx tsx scripts/bootstrap-admin.ts
 */
import crypto from "node:crypto";
import { loadLocalEnv } from "../src/lib/env";
import { createSessionPool, formatConnectionError } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth";

loadLocalEnv();

async function main(): Promise<void> {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  const name = process.env.ADMIN_NAME?.trim() || "Match Admin";

  if (!email || !password || password.length < 12) {
    throw new Error(
      "Set ADMIN_EMAIL and ADMIN_PASSWORD (min 12 chars) before running bootstrap-admin.",
    );
  }

  const pool = createSessionPool(1);
  try {
    const passwordHash = await hashPassword(password);
    const res = await pool.query<{ id: string; email: string; role: string }>(
      `INSERT INTO krikbuzz.users (id, email, name, password_hash, role)
       VALUES ($1, $2, $3, $4, 'admin')
       ON CONFLICT (email) DO UPDATE
         SET role = 'admin', password_hash = EXCLUDED.password_hash, updated_at = now()
       RETURNING id::text, email, role`,
      [crypto.randomUUID(), email, name, passwordHash],
    );
    console.log(`[ok] Bootstrapped admin user email=${res.rows[0]?.email} role=${res.rows[0]?.role}`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("bootstrap-admin failed:", formatConnectionError("postgres", err));
  process.exit(1);
});
