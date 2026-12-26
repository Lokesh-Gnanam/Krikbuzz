import pg from "pg";

const { Pool } = pg;

export interface DatabasePools {
  runtimePool: pg.Pool | null;
}

declare global {
  var __krikbuzzRuntimePool: pg.Pool | undefined;
}

function shouldUseSsl(connectionString: string): boolean {
  if (
    connectionString.includes("localhost") ||
    connectionString.includes("127.0.0.1") ||
    connectionString.includes("sslmode=disable")
  ) {
    return false;
  }
  return true;
}

/**
 * Runtime PostgreSQL pool using Supabase **transaction mode** (`DATABASE_URL`, port 6543).
 * Prepared statements are explicitly disabled by passing unnamed parameterized queries
 * (`pg` only creates named prepared statements when `name` is set).
 */
export function getRuntimePool(): pg.Pool {
  if (globalThis.__krikbuzzRuntimePool) {
    return globalThis.__krikbuzzRuntimePool;
  }

  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error("DATABASE_URL is not configured.");
  }

  const ssl = shouldUseSsl(connectionString)
    ? { rejectUnauthorized: process.env.PG_SSL_REJECT_UNAUTHORIZED !== "false" }
    : undefined;

  const pool = new Pool({
    connectionString,
    ssl,
    max: 5,
    idleTimeoutMillis: 15_000,
    connectionTimeoutMillis: 8_000,
    allowExitOnIdle: true,
    // Keep search_path pinned to private schema without exposing public tables.
    options: "-c search_path=krikbuzz,public",
  });

  globalThis.__krikbuzzRuntimePool = pool;
  return pool;
}

/**
 * Dedicated session/direct pool for migrations, seeds, and the always-on worker
 * (`SESSION_DATABASE_URL`, Supabase port 5432). Falls back to `DATABASE_URL` only if unset.
 */
export function createSessionPool(max = 3): pg.Pool {
  const connectionString =
    process.env.SESSION_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error("SESSION_DATABASE_URL (or DATABASE_URL) is not configured.");
  }

  const ssl = shouldUseSsl(connectionString)
    ? { rejectUnauthorized: process.env.PG_SSL_REJECT_UNAUTHORIZED !== "false" }
    : undefined;

  return new Pool({
    connectionString,
    ssl,
    max,
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 10_000,
    options: "-c search_path=krikbuzz,public",
  });
}

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}
