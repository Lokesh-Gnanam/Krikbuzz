import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  formatConnectionError,
  getPostgresDiagnostics,
  redactSecrets,
  resolveSupabaseCaCert,
  sanitizePostgresUrl,
} from "@/lib/db";
import { getRedisDiagnostics } from "@/lib/redis";

const ORIGINAL_ENV = {
  DATABASE_URL: process.env.DATABASE_URL,
  SESSION_DATABASE_URL: process.env.SESSION_DATABASE_URL,
  SUPABASE_CA_CERT: process.env.SUPABASE_CA_CERT,
  SUPABASE_CA_CERT_PATH: process.env.SUPABASE_CA_CERT_PATH,
  REDIS_URL: process.env.REDIS_URL,
};

function restoreEnv(): void {
  for (const [key, val] of Object.entries(ORIGINAL_ENV)) {
    if (val === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = val;
    }
  }
}

describe("PostgreSQL SSL/TLS configuration", () => {
  afterEach(() => {
    restoreEnv();
  });

  it("strips sslmode and related query params so URL cannot override explicit TLS", () => {
    const res = sanitizePostgresUrl(
      "postgresql://user:secret@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?sslmode=require&sslrootcert=system&pgbouncer=true",
    );
    expect(res.host).toBe("aws-0-ap-south-1.pooler.supabase.com");
    expect(res.port).toBe(6543);
    expect(res.sslModeRequested).toBe("require");
    expect(res.strippedParams).toEqual(["sslmode", "sslrootcert"]);
    expect(res.cleanUrl).not.toContain("sslmode");
    expect(res.cleanUrl).not.toContain("sslrootcert");
    expect(res.cleanUrl).toContain("pgbouncer=true");
  });

  it("rejects malformed Postgres URLs without echoing secrets", () => {
    expect(() =>
      sanitizePostgresUrl("DATABASE_URL=postgresql://user:supersecret@host:5432/db"),
    ).toThrow(/Invalid PostgreSQL connection URL/);
    try {
      sanitizePostgresUrl("DATABASE_URL=postgresql://user:supersecret@host:5432/db");
    } catch (err) {
      expect(String(err)).not.toContain("supersecret");
    }
  });

  it("loads bundled certs/supabase-ca.crt with valid X.509 metadata", () => {
    delete process.env.SUPABASE_CA_CERT;
    delete process.env.SUPABASE_CA_CERT_PATH;

    const ca = resolveSupabaseCaCert();
    expect(ca).not.toBeNull();
    expect(ca!.source).toContain("supabase-ca.crt");
    expect(ca!.subject).toContain("Supabase Root 2021 CA");
    expect(ca!.fingerprint256).toMatch(/^[0-9A-F:]+$/);
  });

  it("prefers SUPABASE_CA_CERT env var including escaped \\n newlines", () => {
    const filePem = fs.readFileSync(path.join(process.cwd(), "certs", "supabase-ca.crt"), "utf8");
    const singleLineEscaped = filePem.trim().replace(/\r?\n/g, "\\n");
    process.env.SUPABASE_CA_CERT = `"${singleLineEscaped}"`;

    const ca = resolveSupabaseCaCert();
    expect(ca).not.toBeNull();
    expect(ca!.source).toBe("env:SUPABASE_CA_CERT");
    expect(ca!.subject).toContain("Supabase Root 2021 CA");
  });

  it("enforces rejectUnauthorized=true on Supabase pools and warns on mismatched pooler ports", () => {
    delete process.env.SUPABASE_CA_CERT;
    process.env.DATABASE_URL =
      "postgresql://postgres.ref:pw@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?sslmode=no-verify";
    process.env.SESSION_DATABASE_URL =
      "postgresql://postgres.ref:pw@aws-0-ap-south-1.pooler.supabase.com:5432/postgres";

    const runtimeDiag = getPostgresDiagnostics("runtime");
    expect(runtimeDiag.tlsEnabled).toBe(true);
    expect(runtimeDiag.rejectUnauthorized).toBe(true);
    expect(runtimeDiag.strippedUrlSslParams).toEqual(["sslmode"]);
    expect(runtimeDiag.caSource).toContain("supabase-ca.crt");
    expect(runtimeDiag.warning).toBeNull();

    const sessionDiag = getPostgresDiagnostics("session");
    expect(sessionDiag.port).toBe(5432);
    expect(sessionDiag.tlsEnabled).toBe(true);
    expect(sessionDiag.rejectUnauthorized).toBe(true);
    expect(sessionDiag.warning).toBeNull();

    // Warn if session pool accidentally points at transaction pooler port 6543.
    process.env.SESSION_DATABASE_URL = process.env.DATABASE_URL;
    expect(getPostgresDiagnostics("session").warning).toContain("6543");
  });

  it("disables TLS only for local Docker Postgres development", () => {
    process.env.SESSION_DATABASE_URL = "postgresql://postgres:pw@localhost:5432/krikbuzz";
    const diag = getPostgresDiagnostics("session");
    expect(diag.tlsEnabled).toBe(false);
    expect(diag.rejectUnauthorized).toBe(false);
  });
});

describe("Redis TLS configuration & secret redaction", () => {
  afterEach(() => {
    restoreEnv();
  });

  it("detects TLS verification on Upstash rediss:// URL", () => {
    process.env.REDIS_URL = "rediss://default:secret_token@example.upstash.io:6379";
    const diag = getRedisDiagnostics();
    expect(diag).toEqual({
      host: "example.upstash.io",
      port: 6379,
      tlsEnabled: true,
      rejectUnauthorized: true,
      customCaLoaded: false,
    });
  });

  it("rejects duplicate REDIS_URL= prefix without leaking credentials", () => {
    process.env.REDIS_URL = "REDIS_URL=rediss://default:topsecret@example.upstash.io:6379";
    try {
      getRedisDiagnostics();
      expect.unreachable("Should have thrown");
    } catch (err) {
      expect(String(err)).toContain("Invalid REDIS_URL");
      expect(String(err)).not.toContain("topsecret");
    }
  });

  it("redacts connection strings and PEM blocks from error messages", () => {
    const raw =
      "Failed connecting to postgresql://user:my_secret@host:5432/db and rediss://default:tok@r:6379";
    const redacted = redactSecrets(raw);
    expect(redacted).not.toContain("my_secret");
    expect(redacted).not.toContain("tok");
    expect(redacted).toContain("postgresql://[REDACTED]");
    expect(redacted).toContain("rediss://[REDACTED]");

    const formatted = formatConnectionError("postgres", {
      code: "SELF_SIGNED_CERT_IN_CHAIN",
      message: "self-signed certificate in certificate chain",
    });
    expect(formatted).toBe("[postgres] [SELF_SIGNED_CERT_IN_CHAIN] self-signed certificate in certificate chain");
  });
});
