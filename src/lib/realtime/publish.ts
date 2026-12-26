import type pg from "pg";
import { getRedisPublisher, isRedisConfigured, matchChannel } from "../redis.js";
import type { MatchStreamEvent } from "./hub.js";
import { getRealtimeHub } from "./hub.js";
import { markBallPublished } from "../cricket/match-service.js";
import { getUnpublishedBalls } from "../queries/matches.js";

/**
 * Publishes an already-committed match event to Redis (or local bus when Redis is unset).
 * Never call before the PostgreSQL transaction commits.
 */
export async function publishMatchEvent(matchId: string, event: MatchStreamEvent): Promise<void> {
  const outbound: MatchStreamEvent =
    event.type === "ball" ? { ...event, publishTs: new Date().toISOString() } : event;
  if (isRedisConfigured()) {
    const pub = getRedisPublisher();
    await pub.publish(matchChannel(matchId), JSON.stringify(outbound));
    return;
  }
  getRealtimeHub().emitLocal(matchId, outbound);
}

/**
 * Publishes a freshly committed ball directly (normal hot path — zero extra SELECT)
 * and stamps `published_at`. Only falls back to recovery scan when a previous publish failed.
 */
export async function publishCommittedBall(
  pool: pg.Pool,
  matchId: string,
  event: Extract<MatchStreamEvent, { type: "ball" }>,
): Promise<void> {
  await publishMatchEvent(matchId, event);
  await markBallPublished(pool, matchId, event.seq);
}

/**
 * Recovers any committed balls whose Redis publish failed previously (`published_at IS NULL`).
 * Called on startup and after transient publish failures — NOT on every healthy tick.
 */
export async function recoverUnpublishedBalls(
  pool: pg.Pool,
  matchId: string,
  limit = 25,
): Promise<number> {
  if (!isRedisConfigured()) return 0;
  const pending = await getUnpublishedBalls(pool, matchId, limit);
  for (const ball of pending) {
    await publishMatchEvent(matchId, ball);
    await markBallPublished(pool, matchId, ball.seq);
    console.log(`[worker] Recovered unpublished ball seq=${ball.seq}`);
  }
  return pending.length;
}
