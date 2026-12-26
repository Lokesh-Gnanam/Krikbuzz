/**
 * 50-client raw WebSocket load & reconnect replay harness.
 * Safety: requires explicit BASE_URL (never targets production automatically).
 *
 * Usage (PowerShell):
 *   $env:BASE_URL="https://your-staging-app.vercel.app"
 *   $env:WS_CLIENTS="50"
 *   $env:DURATION_SECONDS="25"
 *   npm run loadtest:ws
 */
import WebSocket from "ws";

const baseUrl = process.env.BASE_URL?.trim().replace(/\/+$/, "");
if (!baseUrl) {
  console.error("Set BASE_URL explicitly before running loadtest:ws.");
  process.exit(1);
}

const clientCount = Math.max(1, Number(process.env.WS_CLIENTS ?? "50"));
const durationMs = Math.max(5, Number(process.env.DURATION_SECONDS ?? "25")) * 1000;
const wsBase = baseUrl.replace(/^http/i, "ws");

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx] ?? 0;
}

interface ClientStats {
  id: number;
  seen: Set<number>;
  lastSeq: number;
  duplicates: number;
  outOfOrder: number;
  liveLatenciesMs: number[];
  replayCount: number;
  disconnectedOnce: boolean;
}

async function main(): Promise<void> {
  const snapRes = await fetch(`${baseUrl}/api/matches/demo/snapshot`, { cache: "no-store" });
  if (!snapRes.ok) {
    throw new Error(`Failed to fetch initial snapshot: HTTP ${snapRes.status}`);
  }
  const snap = (await snapRes.json()) as { lastSeq: number };
  const startSeq = snap.lastSeq;
  console.log(
    `[loadtest] Starting ${clientCount} raw WS clients from snapshot lastSeq=${startSeq} for ${durationMs / 1000}s`,
  );

  const stats: ClientStats[] = [];
  const sockets: WebSocket[] = [];
  const observedSeqs = new Set<number>();

  const attachClient = (st: ClientStats, sinceSeq: number, isReconnect: boolean) => {
    const ws = new WebSocket(`${wsBase}/ws?matchId=demo&since=${sinceSeq}`);
    sockets.push(ws);
    const openedAt = Date.now();

    ws.on("message", (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type: string; seq?: number; timestamp?: string };
        if (msg.type !== "ball" || typeof msg.seq !== "number") return;

        observedSeqs.add(msg.seq);
        if (st.seen.has(msg.seq)) {
          st.duplicates += 1;
          return;
        }
        if (msg.seq < st.lastSeq) {
          st.outOfOrder += 1;
        }
        st.seen.add(msg.seq);
        st.lastSeq = Math.max(st.lastSeq, msg.seq);

        if (isReconnect && Date.now() - openedAt < 1000) {
          st.replayCount += 1;
        } else if (msg.timestamp) {
          const latency = Date.now() - new Date(msg.timestamp).getTime();
          if (Number.isFinite(latency)) {
            st.liveLatenciesMs.push(Math.max(0, latency));
          }
        }
      } catch {
        // Ignore non-JSON frames.
      }
    });

    return ws;
  };

  for (let i = 0; i < clientCount; i++) {
    const st: ClientStats = {
      id: i,
      seen: new Set(),
      lastSeq: startSeq,
      duplicates: 0,
      outOfOrder: 0,
      liveLatenciesMs: [],
      replayCount: 0,
      disconnectedOnce: false,
    };
    stats.push(st);
    attachClient(st, startSeq, false);
  }

  // Mid-run disconnect & replay check on 20% of clients.
  setTimeout(() => {
    const reconnectSubset = Math.max(1, Math.floor(clientCount * 0.2));
    for (let i = 0; i < reconnectSubset; i++) {
      const st = stats[i]!;
      if (st.disconnectedOnce) continue;
      st.disconnectedOnce = true;
      sockets[i]?.close(1000, "Simulated disconnect");
      setTimeout(() => {
        attachClient(st, st.lastSeq, true);
      }, 6_000);
    }
    console.log(`[loadtest] Disconnected ${reconnectSubset} clients for 6s reconnect replay test.`);
  }, Math.floor(durationMs * 0.35));

  await new Promise((r) => setTimeout(r, durationMs));

  for (const ws of sockets) {
    try {
      ws.close(1000, "Test complete");
    } catch {
      // Ignore already closed.
    }
  }

  const endRes = await fetch(`${baseUrl}/api/matches/demo/balls?since=${startSeq}`, {
    cache: "no-store",
  });
  const endData = (await endRes.json()) as { balls: Array<{ seq: number }> };
  const expectedSeqs = endData.balls.map((b) => b.seq);

  let missingTotal = 0;
  let dupTotal = 0;
  let outOfOrderTotal = 0;
  let totalReplayed = 0;
  const allLiveLatencies: number[] = [];

  for (const st of stats) {
    dupTotal += st.duplicates;
    outOfOrderTotal += st.outOfOrder;
    totalReplayed += st.replayCount;
    for (const l of st.liveLatenciesMs) allLiveLatencies.push(l);
    for (const seq of expectedSeqs) {
      if (!st.seen.has(seq)) missingTotal += 1;
    }
  }

  const over1s = allLiveLatencies.filter((ms) => ms > 1000).length;
  console.log("=== 50-Client WebSocket Report ===");
  console.log(`Expected live seqs after ${startSeq}: ${expectedSeqs.length} (max=${expectedSeqs.at(-1) ?? startSeq})`);
  console.log(`Clients: ${clientCount} | Observed unique seqs: ${observedSeqs.size}`);
  console.log(`Missing: ${missingTotal} | Duplicates: ${dupTotal} | Out-of-order: ${outOfOrderTotal}`);
  console.log(`Replayed balls on reconnect subset: ${totalReplayed}`);
  console.log(
    `Live latency (includes client/server clock offset uncertainty): samples=${allLiveLatencies.length} p50=${percentile(allLiveLatencies, 50)}ms p95=${percentile(allLiveLatencies, 95)}ms p99=${percentile(allLiveLatencies, 99)}ms max=${Math.max(0, ...allLiveLatencies)}ms >1000ms=${over1s}`,
  );
  if (missingTotal > 0 || dupTotal > 0 || outOfOrderTotal > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("loadtest:ws failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
