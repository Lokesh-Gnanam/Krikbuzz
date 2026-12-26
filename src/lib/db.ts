import { X509Certificate } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Pool } = pg;

export type PoolRole = "runtime" | "session";

export interface ResolvedCaCert {
  pem: string;
  source: "env:SUPABASE_CA_CERT" | `file:${string}`;
  fingerprint256: string;
  subject: string;
}

export interface PostgresDiagnostics {
  poolRole: PoolRole;
  envVar: "DATABASE_URL" | "SESSION_DATABASE_URL" | "DATABASE_URL (fallback)";
  host: string;
  port: number;
  tlsEnabled: boolean;
  rejectUnauthorized: boolean;
  caSource: string | null;
  caFingerprint256: string | null;
  strippedUrlSslParams: string[];
  warning: string | null;
}

declare global {
  var __krikbuzzRuntimePool: pg.Pool | undefined;
}

const SSL_OVERRIDE_PARAMS = [
  "sslmode",
  "sslrootcert",
  "sslcert",
  "sslkey",
  "ssl",
  "uselibpqcompat",
] as const;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/**
 * Redacts connection-string credentials from any error message before logging.
 */
export function redactSecrets(message: string): string {
  return message
    .replace(/(postgres(?:ql)?|rediss?):\/\/[^\s"'<>]+/gi, "$1://[REDACTED]")
    .replace(/-----BEGIN [^-]+-----[\s\S]*?-----END [^-]+-----/g, "[REDACTED_PEM]");
}

/**
 * Formats connection errors safely with origin component and error code.
 */
export function formatConnectionError(source: "postgres" | "redis", err: unknown): string {
  if (err && typeof err === "object") {
    const record = err as { code?: unknown; message?: unknown };
    const code = typeof record.code === "string" && record.code ? `[${record.code}] ` : "";
    const msg =
      typeof record.message === "string" ? redactSecrets(record.message) : redactSecrets(String(err));
    return `[${source}] ${code}${msg}`;
  }
  return `[${source}] ${redactSecrets(String(err))}`;
}

export function isLocalHost(hostname: string): boolean {
  return LOCAL_HOSTS.has(hostname.toLowerCase());
}

/**
 * Parses a PostgreSQL URL, records and strips SSL query parameters so
 * `pg-connection-string` cannot override our explicit `ssl` configuration.
 */
export function sanitizePostgresUrl(rawUrl: string): {
  cleanUrl: string;
  host: string;
  port: number;
  sslModeRequested: string | null;
  strippedParams: string[];
} {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(
      "Invalid PostgreSQL connection URL. Ensure it starts with postgresql:// and has no duplicate KEY= prefix.",
    );
  }

  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error(
      `Unsupported PostgreSQL URL scheme '${parsed.protocol}'. Expected postgres:// or postgresql://.`,
    );
  }

  const sslModeRequested = parsed.searchParams.get("sslmode")?.toLowerCase() ?? null;
  const strippedParams: string[] = [];

  for (const param of SSL_OVERRIDE_PARAMS) {
    if (parsed.searchParams.has(param)) {
      strippedParams.push(param);
      parsed.searchParams.delete(param);
    }
  }

  const port = parsed.port ? Number(parsed.port) : 5432;
  return {
    cleanUrl: parsed.toString(),
    host: parsed.hostname,
    port,
    sslModeRequested,
    strippedParams,
  };
}

function normalizePem(raw: string): string {
  let text = raw.trim();
  if (
    (text.startsWith('"') && text.endsWith('"')) ||
    (text.startsWith("'") && text.endsWith("'"))
  ) {
    text = text.slice(1, -1).trim();
  }
  // Support single-line escaped `\n` PEM strings pasted into Railway / Vercel dashboards.
  if (text.includes("\\n")) {
    text = text.replace(/\\r\\n/g, "\n").replace(/\\n/g, "\n");
  }
  return text.replace(/\r\n/g, "\n").trim();
}

function parseAndValidateCaPem(pem: string, source: ResolvedCaCert["source"]): ResolvedCaCert {
  if (!pem.includes("-----BEGIN CERTIFICATE-----") || !pem.includes("-----END CERTIFICATE-----")) {
    throw new Error(
      `Invalid CA certificate from ${source}: expected PEM block starting with -----BEGIN CERTIFICATE-----.`,
    );
  }
  const cert = new X509Certificate(pem);
  return {
    pem,
    source,
    fingerprint256: cert.fingerprint256,
    subject: cert.subject.replace(/\n/g, ", "),
  };
}

function candidateCaPaths(): string[] {
  const candidates: string[] = [];
  const explicitPath = process.env.SUPABASE_CA_CERT_PATH?.trim();
  if (explicitPath) {
    candidates.push(path.resolve(explicitPath));
  }

  candidates.push(path.resolve(process.cwd(), "certs", "supabase-ca.crt"));

  // Resolve relative to compiled module location (Railway `/app/dist/worker/lib/db.js` or Vercel trace).
  try {
    const moduleDir = path.dirname(fileURLToPath(import.meta.url));
    candidates.push(path.resolve(moduleDir, "..", "..", "certs", "supabase-ca.crt"));
    candidates.push(path.resolve(moduleDir, "..", "..", "..", "certs", "supabase-ca.crt"));
  } catch {
    // Ignore if runtime lacks file URL resolution.
  }

  return [...new Set(candidates)];
}

/**
 * Resolves the trusted Supabase Root CA certificate with strict validation.
 * Priority:
 *   1. `SUPABASE_CA_CERT` server-side env var (supports raw multiline or `\n`-escaped PEM)
 *   2. `SUPABASE_CA_CERT_PATH` optional explicit file path
 *   3. Bundled `certs/supabase-ca.crt`
 */
export function resolveSupabaseCaCert(): ResolvedCaCert | null {
  const envPem = process.env.SUPABASE_CA_CERT?.trim();
  if (envPem) {
    return parseAndValidateCaPem(normalizePem(envPem), "env:SUPABASE_CA_CERT");
  }

  for (const filePath of candidateCaPaths()) {
    if (fs.existsSync(filePath)) {
      const contents = fs.readFileSync(filePath, "utf8");
      return parseAndValidateCaPem(
        normalizePem(contents),
        `file:${path.relative(process.cwd(), filePath) || filePath}`,
      );
    }
  }

  return null;
}

export function isSupabaseHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower.endsWith(".supabase.co") || lower.endsWith(".supabase.com");
}

function buildConnectionConfig(
  poolRole: PoolRole,
  max: number,
  idleTimeoutMillis: number,
  connectionTimeoutMillis: number,
  allowExitOnIdle: boolean,
): { poolConfig: pg.PoolConfig; diagnostics: PostgresDiagnostics } {
  let rawUrl: string | undefined;
  let envVar: PostgresDiagnostics["envVar"];

  if (poolRole === "runtime") {
    rawUrl = process.env.DATABASE_URL?.trim();
    envVar = "DATABASE_URL";
    if (!rawUrl) {
      throw new Error("DATABASE_URL is not configured.");
    }
  } else {
    const sessionUrl = process.env.SESSION_DATABASE_URL?.trim();
    if (sessionUrl) {
      rawUrl = sessionUrl;
      envVar = "SESSION_DATABASE_URL";
    } else {
      rawUrl = process.env.DATABASE_URL?.trim();
      envVar = "DATABASE_URL (fallback)";
      if (!rawUrl) {
        throw new Error("SESSION_DATABASE_URL (or DATABASE_URL) is not configured.");
      }
    }
  }

  const sanitized = sanitizePostgresUrl(rawUrl);
  const local = isLocalHost(sanitized.host);
  const supabase = isSupabaseHost(sanitized.host);

  let warning: string | null = null;
  if (poolRole === "runtime" && supabase && sanitized.port !== 6543) {
    warning = `DATABASE_URL uses port ${sanitized.port}; Supabase transaction pooler on port 6543 is recommended for serverless APIs.`;
  } else if (poolRole === "session" && envVar === "DATABASE_URL (fallback)") {
    warning =
      "SESSION_DATABASE_URL is not set; falling back to DATABASE_URL. Configure port 5432 session pooler for migrations and worker.";
  } else if (poolRole === "session" && supabase && sanitized.port === 6543) {
    warning =
      "SESSION_DATABASE_URL points to port 6543 (transaction pooler). Use port 5432 (session pooler) for migrations, row locks, and the worker.";
  }

  // Never disable TLS certificate verification on remote hosts.
  let ssl: pg.PoolConfig["ssl"] = undefined;
  let tlsEnabled = false;
  let ca: ResolvedCaCert | null = null;

  if (!local || (sanitized.sslModeRequested !== null && sanitized.sslModeRequested !== "disable")) {
    if (local && sanitized.sslModeRequested === "disable") {
      ssl = undefined;
      tlsEnabled = false;
    } else {
      ca = resolveSupabaseCaCert();
      if (supabase && !ca) {
        throw new Error(
          "Trusted Supabase root CA certificate not found. Set SUPABASE_CA_CERT or bundle certs/supabase-ca.crt.",
        );
      }
      ssl = {
        rejectUnauthorized: true,
        servername: sanitized.host,
        ...(ca ? { ca: ca.pem } : {}),
      };
      tlsEnabled = true;
    }
  }

  const poolConfig: pg.PoolConfig = {
    connectionString: sanitized.cleanUrl,
    ssl,
    max,
    idleTimeoutMillis,
    connectionTimeoutMillis,
    allowExitOnIdle,
    // Keep search_path pinned to private schema without exposing public tables.
    options: "-c search_path=krikbuzz,public",
  };

  const diagnostics: PostgresDiagnostics = {
    poolRole,
    envVar,
    host: sanitized.host,
    port: sanitized.port,
    tlsEnabled,
    rejectUnauthorized: tlsEnabled,
    caSource: ca?.source ?? null,
    caFingerprint256: ca?.fingerprint256 ?? null,
    strippedUrlSslParams: sanitized.strippedParams,
    warning,
  };

  return { poolConfig, diagnostics };
}

function attachPoolErrorListener(pool: pg.Pool, role: PoolRole): void {
  pool.on("error", (err) => {
    console.error(`[postgres:${role}] idle client error:`, formatConnectionError("postgres", err));
  });
}

export function getPostgresDiagnostics(poolRole: PoolRole): PostgresDiagnostics {
  return buildConnectionConfig(poolRole, 1, 1000, 1000, true).diagnostics;
}

/**
 * Runtime PostgreSQL pool using Supabase **transaction mode** (`DATABASE_URL`, port 6543).
 * Prepared statements remain disabled by sending unnamed parameterized queries only.
 */
export function getRuntimePool(): pg.Pool {
  if (globalThis.__krikbuzzRuntimePool) {
    return globalThis.__krikbuzzRuntimePool;
  }

  const { poolConfig, diagnostics } = buildConnectionConfig("runtime", 5, 15_000, 8_000, true);
  if (diagnostics.warning) {
    console.warn(`[postgres:runtime] ${diagnostics.warning}`);
  }

  const pool = new Pool(poolConfig);
  attachPoolErrorListener(pool, "runtime");
  globalThis.__krikbuzzRuntimePool = pool;
  return pool;
}

/**
 * Dedicated session/direct pool for migrations, seeds, and the always-on worker
 * (`SESSION_DATABASE_URL`, Supabase port 5432).
 */
export function createSessionPool(max = 3): pg.Pool {
  const { poolConfig, diagnostics } = buildConnectionConfig("session", max, 20_000, 10_000, false);
  if (diagnostics.warning) {
    console.warn(`[postgres:session] ${diagnostics.warning}`);
  }

  const pool = new Pool(poolConfig);
  attachPoolErrorListener(pool, "session");
  return pool;
}

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}
