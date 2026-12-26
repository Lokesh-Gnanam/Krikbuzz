/**
 * Native WebSocket replay + live check against explicitly supplied BASE_URL.
 */
import WebSocket from "ws";

const baseUrl = process.env.BASE_URL?.trim().replace(/\/+$/, "");
if (!baseUrl) {
  console.error("Set BASE_URL (e.g. https://krikbuzz-loki.vercel.app) before running test:ws.");
  process.exit(1);
}

const wsBase = baseUrl.replace(/^http/i, "ws");

async function main(): Promise<void> {
  const snapRes = await fetch(`${baseUrl}/api/matches/demo/snapshot`, { cache: "no-store" });
  if (!snapRes.ok) throw new Error(`Snapshot failed: HTTP ${snapRes.status}`);
  const snap = (await snapRes.json()) as { lastSeq: number };
  const since = Math.max(0, snap.lastSeq - 3);

  const received: number[] = [];
  await new Promise<void>((resolve, reject) => {
    const ws = new WebSocket(`${wsBase}/ws?matchId=demo&since=${since}`);
    const timer = setTimeout(() => {
      ws.close(1000, "Done");
      if (received.length < 4) {
        reject(new Error(`Expected replay + >=1 live ball, received only ${received.length}.`));
        return;
      }
      resolve();
    }, 12_000);

    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString()) as { type: string; seq?: number };
      if (msg.type === "ball" && typeof msg.seq === "number") {
        const prev = received.at(-1) ?? since;
        if (msg.seq <= prev) {
          clearTimeout(timer);
          ws.close();
          reject(new Error(`Duplicate or out-of-order seq: ${msg.seq} after ${prev}`));
          return;
        }
        received.push(msg.seq);
        console.log(`[ws] ball seq=${msg.seq}`);
      }
    });

    ws.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });

  console.log(`[ok] Received ${received.length} strictly increasing balls (${received[0]}..${received.at(-1)}).`);
}

main().catch((err) => {
  console.error("WS check failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
