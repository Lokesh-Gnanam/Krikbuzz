import crypto from "node:crypto";
import { hash, verify } from "@node-rs/argon2";
import { SignJWT, jwtVerify } from "jose";
import type pg from "pg";

export type UserRole = "fan" | "admin";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  createdAt: string;
}

const JWT_ISSUER = "krikbuzz-live";
const JWT_AUDIENCE = "krikbuzz-live-api";
const TOKEN_TTL = "24h";

// OWASP-aligned Argon2id settings.
const ARGON2_OPTIONS = {
  memoryCost: 19456, // 19 MiB
  timeCost: 2,
  parallelism: 1,
};

let dummyHashPromise: Promise<string> | null = null;

function getJwtSecretBytes(): Uint8Array {
  const secret = process.env.JWT_SECRET?.trim();
  if (!secret || secret.length < 32) {
    throw new Error("JWT_SECRET must be configured with at least 32 characters.");
  }
  return new TextEncoder().encode(secret);
}

export async function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_OPTIONS);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  if (!passwordHash || !password) return false;
  try {
    return await verify(passwordHash, password, ARGON2_OPTIONS);
  } catch {
    return false;
  }
}

export async function verifyDummyPassword(password: string): Promise<void> {
  if (!dummyHashPromise) {
    dummyHashPromise = hashPassword("krikbuzz-timing-guard-sentinel-1");
  }
  const sentinel = await dummyHashPromise;
  await verifyPassword(sentinel, password);
}

export async function signAccessToken(user: Pick<AuthUser, "id" | "role">): Promise<string> {
  return new SignJWT({ role: user.role })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuer(JWT_ISSUER)
    .setAudience(JWT_AUDIENCE)
    .setJti(crypto.randomUUID())
    .setIssuedAt()
    .setExpirationTime(TOKEN_TTL)
    .sign(getJwtSecretBytes());
}

export async function verifyAccessToken(token: string): Promise<{ userId: string } | null> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecretBytes(), {
      algorithms: ["HS256"],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
    if (typeof payload.sub !== "string" || !/^[0-9a-f-]{36}$/i.test(payload.sub)) {
      return null;
    }
    return { userId: payload.sub };
  } catch {
    return null;
  }
}

export function extractBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  const token = match?.[1]?.trim();
  return token && token.length > 0 ? token : null;
}

/**
 * Authenticates Bearer JWT and reloads the live user row from PostgreSQL so
 * role changes/revocations take effect immediately without trusting JWT role claims.
 */
export async function requireAuth(
  request: Request,
  pool: pg.Pool,
): Promise<{ user: AuthUser } | { status: 401; error: string }> {
  const token = extractBearerToken(request);
  if (!token) {
    return { status: 401, error: "Authentication required." };
  }

  const verified = await verifyAccessToken(token);
  if (!verified) {
    return { status: 401, error: "Invalid or expired access token." };
  }

  const res = await pool.query<{
    id: string;
    email: string;
    name: string;
    role: UserRole;
    created_at: Date;
  }>(
    "SELECT id::text, email, name, role, created_at FROM krikbuzz.users WHERE id = $1",
    [verified.userId],
  );
  const row = res.rows[0];
  if (!row) {
    return { status: 401, error: "Account not found." };
  }

  return {
    user: {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      createdAt: row.created_at.toISOString(),
    },
  };
}

export async function requireAdmin(
  request: Request,
  pool: pg.Pool,
): Promise<{ user: AuthUser } | { status: 401 | 403; error: string }> {
  const auth = await requireAuth(request, pool);
  if ("status" in auth) return auth;
  if (auth.user.role !== "admin") {
    return { status: 403, error: "Admin role required." };
  }
  return auth;
}
