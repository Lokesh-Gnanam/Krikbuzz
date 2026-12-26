import os from "node:os";
import { loadLocalEnv } from "../lib/env.js";
import {
  createSessionPool,
  formatConnectionError,
  getPostgresDiagnostics,
} from "../lib/db.js";
import {
  getRedisDiagnostics,
  getRedisPublisher,
  isRedisConfigured,
  matchChannel,
} from "../lib/redis.js";
import { markBallPublished, simulateOneBallTransaction } from "../lib/cricket/match-service.js";
import { getUnpublishedBalls } from "../lib/queries/matches.js";

loadLocalEnv();

const MATCH_ID = process.env.SIMULATOR_MATCH_ID?.trim() || "demo";
const POLL_INTERVAL_MS = 500;
const BASE_RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;
const WORKER_ID = `${os.hostname()}-${process.pid}`;

let stopping = false;
let wakeSleep: (() => void) | null = null;

function computeBackoffMs(attempt: number): number {
  const exp = Math.min(BASE_RETRY_MS * 2 ** Math.min(attempt, 6), MAX_RETRY_MS);
  const jitter = Math.floor(Math.random() * 400);
  return exp + jitter;
}

async function interruptibleSleep(ms: number): Promise<void> {
  if (stopping) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      wakeSleep = null;
      resolve();
    }, ms);
    wakeSleep = () => {
      clearTimeout(timer);
      wakeSleep = null;
      resolve();
    };
  });
}

async function publishEvent(matchId: string, event: unknown): Promise<void> {
  if (!isRedisConfigured()) return;
  const pub = getRedisPublisher();
  await pub.publish(matchChannel(matchId), JSON.stringify(event));
}

async function recoverUnpublishedBalls(
  pool: ReturnType<typeof createSessionPool>,
  matchId: string,
): Promise<void> {
  if (!isRedisConfigured()) return;
  const pending = await getUnpublishedBalls(pool, matchId, 25);
  for (const ball of pending) {
    try {
      await publishEvent(matchId, ball);
    } catch (redisErr) {
      throw new Error(formatConnectionError("redis", redisErr));
    }
    await markBallPublished(pool, matchId, ball.seq);
    console.log(`[worker] Recovered unpublished ball seq=${ball.seq}`);
  }
}

function logSafeStartupDiagnostics(): void {
  const pgDiag = getPostgresDiagnostics("session");
  console.log(
    `[worker] Postgres target env=${pgDiag.envVar} host=${pgDiag.host} port=${pgDiag.port} tls=${pgDiag.tlsEnabled} verify=${pgDiag.rejectUnauthorized} ca=${pgDiag.caSource ?? "system"} fp=${pgDiag.caFingerprint256 ? pgDiag.caFingerprint256.slice(0, 23) + "..." : "none"}`,
  );
  if (pgDiag.strippedUrlSslParams.length > 0) {
    console.log(
      `[worker] Stripped URL SSL params so explicit TLS config wins: ${pgDiag.strippedUrlSslParams.join(", ")}`,
    );
  }
  if (pgDiag.warning) {
    console.warn(`[worker] Postgres config notice: ${pgDiag.warning}`);
  }

  if (!isRedisConfigured()) {
    console.warn("[worker] REDIS_URL not set; deliveries commit to PostgreSQL without Redis fan-out.");
  } else {
    const redisDiag = getRedisDiagnostics();
    if (redisDiag) {
      console.log(
        `[worker] Redis target host=${redisDiag.host} port=${redisDiag.port} tls=${redisDiag.tlsEnabled} verify=${redisDiag.rejectUnauthorized}`,
      );
    }
  }
}

async function main(): Promise<void> {
  console.log(`[worker] Starting Krikbuzz worker id=${WORKER_ID} match=${MATCH_ID}`);
  logSafeStartupDiagnostics();

  const pool = createSessionPool(2);

  const handleShutdown = () => {
    if (stopping) return;
    stopping = true;
    console.log("[worker] Shutdown signal received; exiting after current tick...");
    wakeSleep?.();
  };
  process.on("SIGINT", handleShutdown);
  process.on("SIGTERM", handleShutdown);

  let consecutiveErrors = 0;

  try {
    // Verify PostgreSQL connectivity first with safe error classification.
    try {
      await pool.query("SELECT 1");
      console.log("[worker] PostgreSQL TLS connection verified.");
    } catch (err) {
      console.error("[worker] Initial PostgreSQL ping failed:", formatConnectionError("postgres", err));
    }

    // Recover any committed balls whose Redis publish failed before restart.
    await recoverUnpublishedBalls(pool, MATCH_ID).catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      const formatted =
        msg.startsWith("[redis]") || msg.startsWith("[postgres]")
          ? msg
          : formatConnectionError("postgres", err);
      console.error("[worker] Initial publish recovery failed:", formatted);
    });

    while (!stopping) {
      try {
        const result = await simulateOneBallTransaction(pool, {
          matchId: MATCH_ID,
          workerId: WORKER_ID,
          force: false,
        });

        if (consecutiveErrors > 0) {
          console.log(`[worker] Recovered after ${consecutiveErrors} consecutive error(s).`);
          consecutiveErrors = 0;
        }

        if (result.event) {
          const { seq, score, over, ball, runs, isWicket } = result.event;
          console.log(
            `[worker] Committed seq=${seq} ${over}.${ball} runs=${runs}${isWicket ? " W" : ""} score=${score.runs}/${score.wickets} (${score.overs})`,
          );

          // Publish ONLY after DB commit. If Redis fails, `published_at` stays NULL for recovery.
          if (isRedisConfigured()) {
            try {
              await recoverUnpublishedBalls(pool, MATCH_ID);
            } catch (pubErr) {
              const msg = pubErr instanceof Error ? pubErr.message : String(pubErr);
              console.error(
                `[worker] Publish deferred for seq=${seq}:`,
                msg.startsWith("[redis]") || msg.startsWith("[postgres]")
                  ? msg
                  : formatConnectionError("redis", pubErr),
              );
            }
          }
        }

        await interruptibleSleep(POLL_INTERVAL_MS);
      } catch (err) {
        const delayMs = computeBackoffMs(consecutiveErrors);
        consecutiveErrors += 1;
        console.error(
          `[worker] Tick error (attempt ${consecutiveErrors}, retrying in ${delayMs}ms):`,
          formatConnectionError("postgres", err),
        );
        await interruptibleSleep(delayMs);
      }
    }
  } finally {
    await pool.end();
    if (isRedisConfigured()) {
      await getRedisPublisher().quit().catch(() => {});
    }
    console.log("[worker] Stopped cleanly.");
  }
}

main().catch((err) => {
  console.error("[worker] Fatal error:", formatConnectionError("postgres", err));
  process.exit(1);
});
