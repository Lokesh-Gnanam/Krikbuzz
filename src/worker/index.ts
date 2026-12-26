import os from "node:os";
import { loadLocalEnv } from "../lib/env.js";
import { createSessionPool } from "../lib/db.js";
import { getRedisPublisher, isRedisConfigured, matchChannel } from "../lib/redis.js";
import { markBallPublished, simulateOneBallTransaction } from "../lib/cricket/match-service.js";
import { getUnpublishedBalls } from "../lib/queries/matches.js";

loadLocalEnv();

const MATCH_ID = process.env.SIMULATOR_MATCH_ID?.trim() || "demo";
const POLL_INTERVAL_MS = 500;
const WORKER_ID = `${os.hostname()}-${process.pid}`;

let stopping = false;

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
    await publishEvent(matchId, ball);
    await markBallPublished(pool, matchId, ball.seq);
    console.log(`[worker] Recovered unpublished ball seq=${ball.seq}`);
  }
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function main(): Promise<void> {
  console.log(`[worker] Starting Krikbuzz worker id=${WORKER_ID} match=${MATCH_ID}`);
  if (!isRedisConfigured()) {
    console.warn("[worker] REDIS_URL not set; deliveries commit to PostgreSQL without Redis fan-out.");
  }

  const pool = createSessionPool(2);

  const handleShutdown = () => {
    if (stopping) return;
    stopping = true;
    console.log("[worker] Shutdown signal received; exiting after current tick...");
  };
  process.on("SIGINT", handleShutdown);
  process.on("SIGTERM", handleShutdown);

  try {
    // Recover any committed balls whose Redis publish failed before restart.
    await recoverUnpublishedBalls(pool, MATCH_ID).catch((err) => {
      console.error("[worker] Initial publish recovery failed:", err instanceof Error ? err.message : err);
    });

    while (!stopping) {
      try {
        const result = await simulateOneBallTransaction(pool, {
          matchId: MATCH_ID,
          workerId: WORKER_ID,
          force: false,
        });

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
              console.error(
                `[worker] Redis publish deferred for seq=${seq}:`,
                pubErr instanceof Error ? pubErr.message : pubErr,
              );
            }
          }
        }
      } catch (err) {
        console.error("[worker] Tick error:", err instanceof Error ? err.message : err);
      }

      await sleep(POLL_INTERVAL_MS);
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
  console.error("[worker] Fatal error:", err instanceof Error ? err.message : err);
  process.exit(1);
});
