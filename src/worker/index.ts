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
} from "../lib/redis.js";
import { isLlmConfigured } from "../lib/llm.js";
import { simulateOneBallTransaction } from "../lib/cricket/match-service.js";
import { getLeaderboard } from "../lib/queries/social.js";
import {
  publishCommittedBall,
  publishMatchEvent,
  recoverUnpublishedBalls,
} from "../lib/realtime/publish.js";
import { processCommentaryBatch } from "./ai-commentary.js";

loadLocalEnv();

const MATCH_ID = process.env.SIMULATOR_MATCH_ID?.trim() || "demo";
const POLL_INTERVAL_MS = 500;
const AI_POLL_INTERVAL_MS = 6_000;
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

  console.log(
    `[worker] AI commentary worker: ${isLlmConfigured() ? "enabled (async, bounded batch=3, 6s interval)" : "disabled (LLM env vars not set)"}`,
  );
}

async function main(): Promise<void> {
  console.log(`[worker] Starting Krikbuzz worker id=${WORKER_ID} match=${MATCH_ID}`);
  logSafeStartupDiagnostics();

  const pool = createSessionPool(3);

  const handleShutdown = () => {
    if (stopping) return;
    stopping = true;
    console.log("[worker] Shutdown signal received; exiting after current tick...");
    wakeSleep?.();
  };
  process.on("SIGINT", handleShutdown);
  process.on("SIGTERM", handleShutdown);

  let consecutiveErrors = 0;
  let needsPublishRecovery = false;
  let aiBusy = false;
  let aiTimer: ReturnType<typeof setInterval> | null = null;

  try {
    try {
      await pool.query("SELECT 1");
      console.log("[worker] PostgreSQL TLS connection verified.");
    } catch (err) {
      console.error("[worker] Initial PostgreSQL ping failed:", formatConnectionError("postgres", err));
    }

    // Run publish recovery ONCE on startup to clear any rows stranded before restart.
    await recoverUnpublishedBalls(pool, MATCH_ID).catch((err) => {
      needsPublishRecovery = true;
      console.error("[worker] Initial publish recovery failed:", formatConnectionError("redis", err));
    });

    // Separate non-blocking timer for async AI commentary (never blocks live scoring loop).
    if (isLlmConfigured()) {
      aiTimer = setInterval(() => {
        if (stopping || aiBusy) return;
        aiBusy = true;
        void processCommentaryBatch(pool)
          .catch((err) => {
            console.warn("[ai-worker] batch error:", err instanceof Error ? err.message : "error");
          })
          .finally(() => {
            aiBusy = false;
          });
      }, AI_POLL_INTERVAL_MS);
    }

    while (!stopping) {
      try {
        // Recover backlog ONLY if a previous publish failed.
        if (needsPublishRecovery && isRedisConfigured()) {
          await recoverUnpublishedBalls(pool, MATCH_ID);
          needsPublishRecovery = false;
        }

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

          // Direct publish on the healthy hot path (zero extra SELECT, no spurious "Recovered" logs).
          if (isRedisConfigured()) {
            try {
              await publishCommittedBall(pool, MATCH_ID, result.event);
            } catch (pubErr) {
              needsPublishRecovery = true;
              console.error(
                `[worker] Publish deferred for seq=${seq}:`,
                formatConnectionError("redis", pubErr),
              );
            }
          }

          if (result.predictionsSettled) {
            const leaderboard = await getLeaderboard(pool, MATCH_ID);
            await publishMatchEvent(MATCH_ID, {
              type: "leaderboard",
              matchId: MATCH_ID,
              leaderboard,
              timestamp: new Date().toISOString(),
            }).catch(() => {});
          }
        }

        // Sleep precisely until `nextBallDueAtMs` (eliminates blind 500ms polling overshoot).
        const sleepMs =
          typeof result.nextBallDueAtMs === "number"
            ? Math.min(Math.max(50, result.nextBallDueAtMs - Date.now()), 2_500)
            : POLL_INTERVAL_MS;
        await interruptibleSleep(sleepMs);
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
    if (aiTimer) clearInterval(aiTimer);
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
