import crypto from "node:crypto";
import type pg from "pg";
import { getRedisPublisher, isRedisConfigured } from "./redis.js";

const CHAT_LIMIT_MAX = 5;
const CHAT_LIMIT_WINDOW_MS = 10_000;

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
  remaining: number;
}

/**
 * Atomic rolling window rate limiter (5 messages / 10s per user across instances).
 * Uses a Redis sorted-set Lua script when Redis is configured, and falls back to
 * a PostgreSQL advisory-locked count window when Redis is unavailable.
 */
const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now_ms = tonumber(ARGV[1])
local window_ms = tonumber(ARGV[2])
local max_count = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, '-inf', now_ms - window_ms)
local count = redis.call('ZCARD', key)
if count >= max_count then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local retry_ms = window_ms
  if oldest[2] then
    retry_ms = math.max(1000, window_ms - (now_ms - tonumber(oldest[2])))
  end
  return {0, retry_ms, 0}
end

redis.call('ZADD', key, now_ms, member)
redis.call('PEXPIRE', key, window_ms + 1000)
return {1, 0, max_count - count - 1}
`;

export async function checkChatRateLimit(
  userId: string,
  pool: pg.Pool,
): Promise<RateLimitResult> {
  const nowMs = Date.now();

  if (isRedisConfigured()) {
    const redis = getRedisPublisher();
    const key = `krikbuzz:rl:chat:${userId}`;
    const member = `${nowMs}-${crypto.randomUUID()}`;
    const result = (await redis.eval(
      SLIDING_WINDOW_LUA,
      1,
      key,
      String(nowMs),
      String(CHAT_LIMIT_WINDOW_MS),
      String(CHAT_LIMIT_MAX),
      member,
    )) as [number, number, number];

    const allowed = result[0] === 1;
    const retryAfterMs = Number(result[1] ?? 0);
    return {
      allowed,
      retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil(retryAfterMs / 1000)),
      remaining: Number(result[2] ?? 0),
    };
  }

  // Postgres fallback with advisory transaction lock (only when Redis is unset).
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`chat:${userId}`]);
    const res = await client.query<{ cnt: string; oldest_age_ms: number | null }>(
      `SELECT
         COUNT(*)::text AS cnt,
         EXTRACT(EPOCH FROM (now() - MIN(created_at))) * 1000 AS oldest_age_ms
       FROM krikbuzz.chat_messages
       WHERE user_id = $1 AND created_at > now() - interval '10 seconds'`,
      [userId],
    );
    await client.query("COMMIT");

    const count = Number(res.rows[0]?.cnt ?? 0);
    if (count >= CHAT_LIMIT_MAX) {
      const oldestAge = Number(res.rows[0]?.oldest_age_ms ?? 0);
      const retryMs = Math.max(1000, CHAT_LIMIT_WINDOW_MS - oldestAge);
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil(retryMs / 1000)),
        remaining: 0,
      };
    }
    return {
      allowed: true,
      retryAfterSeconds: 0,
      remaining: Math.max(0, CHAT_LIMIT_MAX - count - 1),
    };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
