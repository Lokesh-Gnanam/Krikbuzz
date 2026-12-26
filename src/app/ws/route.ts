import { upgradeWebSocket } from "@vercel/functions";
import { getRuntimePool, isDatabaseConfigured } from "@/lib/db";
import { getBallsSince, getHighWaterSeq } from "@/lib/queries/matches";
import { getRealtimeHub, type MatchStreamEvent } from "@/lib/realtime/hub";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const REPLAY_PAGE_SIZE = 200;
const MAX_BUFFER_EVENTS = 256;
const MAX_BUFFERED_BYTES = 1_000_000;

/**
 * Native WebSocket endpoint: GET /ws?matchId=demo&since=<seq>
 *
 * Gap-free, duplicate-free replay protocol:
 *   1. Subscribe to the shared per-instance Redis channel and buffer incoming live events FIRST.
 *   2. Wait for Redis subscription acknowledgement.
 *   3. Read committed high-water `seq` from PostgreSQL.
 *   4. Replay `(since, highWater]` in ascending pages from PostgreSQL.
 *   5. Drain buffered live events in ascending order, skipping any `seq <= lastSentSeq`.
 *   6. Transition to live pass-through; disconnect stalled consumers so they can replay cleanly.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const matchId = url.searchParams.get("matchId")?.trim() || "demo";
  const rawSince = url.searchParams.get("since") ?? "0";

  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(matchId) || !/^\d+$/.test(rawSince)) {
    return new Response("Invalid matchId or since parameter.", { status: 400 });
  }

  const sinceSeq = Number(rawSince);
  if (!Number.isSafeInteger(sinceSeq) || sinceSeq < 0) {
    return new Response("Parameter 'since' out of range.", { status: 400 });
  }

  if (!isDatabaseConfigured()) {
    return new Response("DATABASE_URL is not configured.", { status: 503 });
  }

  return upgradeWebSocket((ws) => {
    let closed = false;
    let mode: "buffering" | "live" = "buffering";
    let lastSentSeq = sinceSeq;
    const buffer: MatchStreamEvent[] = [];
    let unsubscribe: (() => Promise<void>) | null = null;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      buffer.length = 0;
      if (unsubscribe) {
        const fn = unsubscribe;
        unsubscribe = null;
        void fn();
      }
    };

    const safeSend = (event: MatchStreamEvent): boolean => {
      if (closed || ws.readyState !== 1) return false;
      if (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
        // Stalled consumer: close politely so the client reconnects and replays without gaps.
        ws.close(1013, "Consumer too slow; reconnect to replay.");
        cleanup();
        return false;
      }
      ws.send(JSON.stringify(event));
      return true;
    };

    const handleStreamEvent = (event: MatchStreamEvent) => {
      if (closed) return;
      if (mode === "buffering") {
        if (buffer.length >= MAX_BUFFER_EVENTS) {
          ws.close(1013, "Replay buffer overflow; reconnect to resume.");
          cleanup();
          return;
        }
        buffer.push(event);
        return;
      }

      if (event.type === "ball") {
        if (event.seq <= lastSentSeq) return; // Deduplicate
        if (event.seq > lastSentSeq + 1) {
          // Sequence gap detected (e.g., missed Redis frame): force clean DB replay from lastSentSeq.
          ws.close(1011, "Sequence gap detected; reconnect to replay.");
          cleanup();
          return;
        }
        if (safeSend(event)) {
          lastSentSeq = event.seq;
        }
        return;
      }

      safeSend(event);
    };

    ws.on("close", cleanup);
    ws.on("error", cleanup);

    void (async () => {
      try {
        const pool = getRuntimePool();
        const hub = getRealtimeHub();

        // Step 1 & 2: Subscribe and wait for acknowledgement BEFORE querying high-water seq.
        unsubscribe = await hub.subscribe(matchId, handleStreamEvent);
        if (closed) {
          await unsubscribe();
          return;
        }

        // Step 3: Read committed high-water sequence from PostgreSQL.
        const highWater = await getHighWaterSeq(pool, matchId);
        if (highWater === null) {
          ws.close(1008, "Match not found.");
          cleanup();
          return;
        }

        // Step 4: Replay (sinceSeq, highWater] in ascending pages.
        let cursor = sinceSeq;
        while (!closed && cursor < highWater) {
          const page = await getBallsSince(pool, matchId, cursor, {
            upToSeq: highWater,
            limit: REPLAY_PAGE_SIZE,
          });
          if (page.length === 0) break;

          for (const ball of page) {
            if (!safeSend(ball)) return;
            cursor = ball.seq;
            lastSentSeq = ball.seq;
          }
        }

        // Step 5: Drain buffered live events in order, deduplicating ball events by seq.
        const bufferedBalls = buffer
          .filter((e): e is Extract<MatchStreamEvent, { type: "ball" }> => e.type === "ball")
          .sort((a, b) => a.seq - b.seq);
        const bufferedOther = buffer.filter((e) => e.type !== "ball");

        for (const ball of bufferedBalls) {
          if (ball.seq <= lastSentSeq) continue;
          if (!safeSend(ball)) return;
          lastSentSeq = ball.seq;
        }
        for (const other of bufferedOther) {
          if (!safeSend(other)) return;
        }
        buffer.length = 0;

        // Step 6: Switch cleanly to live delivery.
        mode = "live";
      } catch (err) {
        console.error("[ws] session error:", err instanceof Error ? err.message : err);
        if (!closed) {
          ws.close(1011, "Realtime stream error.");
          cleanup();
        }
      }
    })();
  });
}
