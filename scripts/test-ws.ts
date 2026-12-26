/**
 * Native WebSocket replay & live delivery verification against BASE_URL.
 * Example (PowerShell):
 *   $env:BASE_URL="http://localhost:3000"; npm run test:ws
 */
import WebSocket from "ws";

const baseUrl = process.env.BASE_URL?.trim().replace(/\/+$/, "");
if (!baseUrl) {
  console.error("Set BASE_URL (e.g. http://localhost:3000) before running test:ws.");
  process.exit(1);
}

const wsBase = baseUrl.replace(/^http/i, "ws");
const url = `${wsBase}/ws?matchId=demo&since=0`;

const received: number[] = [];
const ws = new WebSocket(url);

const timeout = setTimeout(() => {
  ws.close();
  if (received.length === 0) {
    console.error("No balls received within 10s. Ensure DB is seeded and worker is running.");
    process.exit(1);
  }
  console.log(`[ok] Received ${received.length} ordered ball events (last seq=${received.at(-1)}).`);
  process.exit(0);
}, 10_000);

ws.on("message", (raw) => {
  const msg = JSON.parse(raw.toString()) as { type: string; seq?: number };
  if (msg.type === "ball" && typeof msg.seq === "number") {
    const prev = received.at(-1) ?? 0;
    if (msg.seq <= prev) {
      clearTimeout(timeout);
      console.error(`Duplicate or out-of-order seq detected: got ${msg.seq} after ${prev}`);
      process.exit(1);
    }
    received.push(msg.seq);
    console.log(`[ws] ball seq=${msg.seq}`);
  }
});

ws.on("error", (err) => {
  clearTimeout(timeout);
  console.error("WebSocket error:", err.message);
  process.exit(1);
});
