/**
 * Trustworthy 50-client raw WebSocket fan-out, latency & reconnect-replay harness.
 *
 * Rules enforced (Section 4 of Krikbuzz-Final-Audit.md):
 *   - Explicitly requires BASE_URL (never auto-targets production).
 *   - Warms up all sockets BEFORE starting the measurement window.
 *   - Captures ending high-water mark from DB-backed HTTP history WHILE sockets stay open.
 *   - Separates replay (by known seq boundary, NOT elapsed time!) from live delivery.
 *   - Preserves negative clock readings (NEVER clamps negative latency to zero!).
 *   - Reports raw end-to-end (commit -> client), publish -> client, hub -> client,
 *     and per-sequence inter-client spread separately.
 *   - Exits non-zero on ANY missing, duplicate, out-of-order, empty sample,
 *     unexplained disconnect, OR any measured live latency >= 1000 ms.
 */
import WebSocket from "ws";

const baseUrl = process.env.BASE_URL?.trim().replace(/\/+$/, "");
if (!baseUrl) {
  console.error("Set BASE_URL explicitly before running loadtest:ws.");
  process.exit(1);
}

const clientCount = Math.max(1, Number(process.env.WS_CLIENTS ?? "50"));
const durationSec = Math.max(10, Number(process.env.DURATION_SECONDS ?? "60"));
const durationMs = durationSec * 1000;
const wsBase = baseUrl.replace(/^http/i, "ws");

function percentile(values: number[], p: number): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx]!;
}

function summarize(label: string, values: number[]): string {
  if (values.length === 0) return `${label}: count=0`;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const over1s = values.filter((v) => v >= 1000).length;
  const neg = values.filter((v) => v < 0).length;
  return `${label}: count=${values.length} min=${min}ms p50=${percentile(values, 50)}ms p95=${percentile(values, 95)}ms p99=${percentile(values, 99)}ms max=${max}ms >=1000ms=${over1s} negative=${neg}`;
}

interface BallFrame {
  type: "ball";
  seq: number;
  timestamp: string;
  publishTs?: string;
  hubReceiptTs?: string;
}

interface ClientStats {
  id: number;
  seen: Set<number>;
  lastSeq: number;
  duplicates: number;
  outOfOrder: number;
  unexplainedDisconnects: number;
  replaySeqs: number[];
  replayEndBoundary: number; // Known seq boundary captured before reconnect (not elapsed time!)
  expectedDisconnect: boolean;
  disconnectedOnce: boolean;
  liveEndToEndMs: number[];
  publishToClientMs: number[];
  hubToClientMs: number[];
  openTimeMs: number;
}

async function main(): Promise<void> {
  const snapRes = await fetch(`${baseUrl}/api/matches/demo/snapshot`, { cache: "no-store" });
  if (!snapRes.ok) throw new Error(`Initial snapshot failed: HTTP ${snapRes.status}`);
  const snap = (await snapRes.json()) as { lastSeq: number };
  const startSeq = snap.lastSeq;

  const stats: ClientStats[] = [];
  const sockets: Array<WebSocket | null> = [];
  const seqArrivals = new Map<number, number[]>();
  const openPromises: Promise<void>[] = [];

  const attachClient = (st: ClientStats, sinceSeq: number, replayTargetSeq: number) => {
    st.replayEndBoundary = replayTargetSeq;
    const t0 = Date.now();
    const ws = new WebSocket(`${wsBase}/ws?matchId=demo&since=${sinceSeq}`);
    sockets[st.id] = ws;

    const opened = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Client ${st.id} open timeout`)), 15_000);
      ws.once("open", () => {
        clearTimeout(timer);
        st.openTimeMs = Date.now() - t0;
        resolve();
      });
      ws.once("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    ws.on("message", (raw) => {
      const receivedAt = Date.now();
      let msg: BallFrame | { type: string };
      try {
        msg = JSON.parse(raw.toString()) as BallFrame | { type: string };
      } catch {
        return;
      }
      if (msg.type !== "ball") return;
      const ball = msg as BallFrame;

      if (st.seen.has(ball.seq)) {
        st.duplicates += 1;
        return;
      }
      if (ball.seq < st.lastSeq) {
        st.outOfOrder += 1;
      }
      st.seen.add(ball.seq);
      st.lastSeq = Math.max(st.lastSeq, ball.seq);

      // Classify replay strictly by known sequence boundary — NEVER by elapsed time.
      if (ball.seq <= st.replayEndBoundary) {
        st.replaySeqs.push(ball.seq);
        return;
      }

      const arr = seqArrivals.get(ball.seq) ?? [];
      arr.push(receivedAt);
      seqArrivals.set(ball.seq, arr);

      // Preserve signed values (never clamp negative clock readings to 0).
      const commitMs = new Date(ball.timestamp).getTime();
      if (Number.isFinite(commitMs)) {
        st.liveEndToEndMs.push(receivedAt - commitMs);
      }
      if (ball.publishTs) {
        const pubMs = new Date(ball.publishTs).getTime();
        if (Number.isFinite(pubMs)) st.publishToClientMs.push(receivedAt - pubMs);
      }
      if (ball.hubReceiptTs) {
        const hubMs = new Date(ball.hubReceiptTs).getTime();
        if (Number.isFinite(hubMs)) st.hubToClientMs.push(receivedAt - hubMs);
      }
    });

    ws.on("close", (code) => {
      if (!st.expectedDisconnect && code !== 1000) {
        st.unexplainedDisconnects += 1;
      }
    });

    return opened;
  };

  console.log(
    `[loadtest] Opening & warming up ${clientCount} raw WS sockets from cursor=${startSeq}...`,
  );
  for (let i = 0; i < clientCount; i++) {
    const st: ClientStats = {
      id: i,
      seen: new Set(),
      lastSeq: startSeq,
      duplicates: 0,
      outOfOrder: 0,
      unexplainedDisconnects: 0,
      replaySeqs: [],
      replayEndBoundary: startSeq,
      expectedDisconnect: false,
      disconnectedOnce: false,
      liveEndToEndMs: [],
      publishToClientMs: [],
      hubToClientMs: [],
      openTimeMs: 0,
    };
    stats.push(st);
    sockets.push(null);
    openPromises.push(attachClient(st, startSeq, startSeq));
  }

  await Promise.all(openPromises);
  const openTimes = stats.map((s) => s.openTimeMs);
  console.log(
    `[loadtest] All ${clientCount} sockets open (connect min=${Math.min(...openTimes)}ms p95=${percentile(openTimes, 95)}ms max=${Math.max(...openTimes)}ms). Observing ${durationSec}s live...`,
  );

  // Mid-run reconnect replay test on 10 clients (or 20% for smaller runs).
  const reconnectCount = Math.min(10, Math.max(1, Math.floor(clientCount * 0.2)));
  const reconnectTimer = setTimeout(() => {
    for (let i = 0; i < reconnectCount; i++) {
      const st = stats[i]!;
      st.expectedDisconnect = true;
      st.disconnectedOnce = true;
      const prevSocket = sockets[i];
      if (!prevSocket) continue;
      // Wait for socket close to COMPLETE before capturing `savedCursor` (avoids mid-flight ball race).
      prevSocket.once("close", () => {
        const savedCursor = st.lastSeq;
        setTimeout(() => {
          void (async () => {
            const midSnap = await fetch(`${baseUrl}/api/matches/demo/snapshot`, { cache: "no-store" });
            const midData = (await midSnap.json()) as { lastSeq: number };
            st.expectedDisconnect = false;
            await attachClient(st, savedCursor, midData.lastSeq).catch(() => {
              st.unexplainedDisconnects += 1;
            });
          })();
        }, 7_000);
      });
      prevSocket.close(1000, "Planned reconnect test");
    }
    console.log(`[loadtest] Planned disconnect of ${reconnectCount} clients for 7s replay check.`);
  }, Math.floor(durationMs * 0.3));

  await new Promise((r) => setTimeout(r, durationMs));
  clearTimeout(reconnectTimer);

  // Capture ending high-water mark WHILE sockets remain open, then drain 3s.
  const endSnapRes = await fetch(`${baseUrl}/api/matches/demo/balls?since=${startSeq}`, {
    cache: "no-store",
  });
  if (!endSnapRes.ok) throw new Error(`Ending history query failed: HTTP ${endSnapRes.status}`);
  const endData = (await endSnapRes.json()) as { balls: BallFrame[] };
  const expectedSeqs = endData.balls.map((b) => b.seq);
  const endHighWater = expectedSeqs.at(-1) ?? startSeq;

  await new Promise((r) => setTimeout(r, 3_000));

  for (let i = 0; i < sockets.length; i++) {
    stats[i]!.expectedDisconnect = true;
    sockets[i]?.close(1000, "Test complete");
  }

  let missing = 0;
  let dup = 0;
  let outOfOrder = 0;
  let unexplained = 0;
  let replayedTotal = 0;
  const allE2E: number[] = [];
  const allPub: number[] = [];
  const allHub: number[] = [];

  for (const st of stats) {
    dup += st.duplicates;
    outOfOrder += st.outOfOrder;
    unexplained += st.unexplainedDisconnects;
    replayedTotal += st.replaySeqs.length;
    for (const seq of expectedSeqs) {
      if (!st.seen.has(seq)) missing += 1;
    }
    allE2E.push(...st.liveEndToEndMs);
    allPub.push(...st.publishToClientMs);
    allHub.push(...st.hubToClientMs);
  }

  const spreads: number[] = [];
  for (const times of seqArrivals.values()) {
    if (times.length > 1) spreads.push(Math.max(...times) - Math.min(...times));
  }

  const e2eOver1s = allE2E.filter((v) => v >= 1000).length;
  const hasNeg = allE2E.some((v) => v < 0) || allPub.some((v) => v < 0);

  console.log("=== Trustworthy 50-Client WebSocket Report ===");
  console.log(`Range: (${startSeq}, ${endHighWater}] | Expected balls: ${expectedSeqs.length}`);
  console.log(
    `Missing: ${missing} | Duplicates: ${dup} | Out-of-order: ${outOfOrder} | Unexplained disconnects: ${unexplained}`,
  );
  console.log(`Replayed balls (by seq boundary, NOT elapsed time): ${replayedTotal}`);
  console.log(summarize("Raw end-to-end (db created_at -> client)", allE2E));
  console.log(summarize("Publish -> client (worker -> client)", allPub));
  console.log(summarize("Hub -> client (Redis sub -> client)", allHub));
  console.log(summarize("Per-seq inter-client spread", spreads));
  if (hasNeg) {
    console.warn(
      "[loadtest] WARNING: Negative clock deltas detected. Results include client/server clock offset uncertainty.",
    );
  }

  if (
    expectedSeqs.length === 0 ||
    missing > 0 ||
    dup > 0 ||
    outOfOrder > 0 ||
    unexplained > 0 ||
    allE2E.length === 0 ||
    e2eOver1s > 0
  ) {
    console.error("[loadtest] FAIL: One or more strict pass criteria were not met.");
    process.exit(1);
  }
  console.log("[loadtest] PASS: All strict fan-out, replay, and latency criteria met.");
}

main().catch((err) => {
  console.error("loadtest:ws failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
