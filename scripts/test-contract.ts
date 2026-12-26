/**
 * Strict HTTP contract probe against an explicitly supplied BASE_URL.
 * Verifies exact status codes, JSON shapes, favicon MIME/bytes, and ascending integer seq.
 */

const baseUrl = process.env.BASE_URL?.trim().replace(/\/+$/, "");
if (!baseUrl) {
  console.error("Set BASE_URL (e.g. https://krikbuzz-loki.vercel.app) before running test:contract.");
  process.exit(1);
}

async function assertJson(
  path: string,
  check: (data: unknown, status: number, res: Response) => void,
): Promise<void> {
  const res = await fetch(`${baseUrl}${path}`, { cache: "no-store" });
  const data = await res.json();
  check(data, res.status, res);
  console.log(`[ok] ${path} (HTTP ${res.status})`);
}

async function main(): Promise<void> {
  await assertJson("/api/health", (data, status) => {
    if (status !== 200) throw new Error(`Expected 200, got ${status}`);
    if (JSON.stringify(data) !== JSON.stringify({ status: "ok" })) {
      throw new Error(`Expected exact {"status":"ok"}, got ${JSON.stringify(data)}`);
    }
  });

  const favRes = await fetch(`${baseUrl}/favicon.ico`, { cache: "no-store" });
  if (favRes.status !== 200) {
    throw new Error(`/favicon.ico returned HTTP ${favRes.status}`);
  }
  const favType = favRes.headers.get("content-type") ?? "";
  const favBytes = (await favRes.arrayBuffer()).byteLength;
  if (!favType.includes("image") || favBytes === 0) {
    throw new Error(`/favicon.ico invalid content-type=${favType} bytes=${favBytes}`);
  }
  console.log(`[ok] /favicon.ico (HTTP 200, ${favType}, ${favBytes} bytes)`);

  await assertJson("/api/matches", (data, status) => {
    if (status !== 200) throw new Error(`Expected 200, got ${status}`);
    const matches = (data as { matches?: Array<{ id: string }> }).matches ?? [];
    if (!matches.some((m) => m.id === "demo")) {
      throw new Error("Expected match 'demo' in /api/matches response.");
    }
  });

  const snapRes = await fetch(`${baseUrl}/api/matches/demo/snapshot`, { cache: "no-store" });
  if (snapRes.status !== 200) throw new Error(`Snapshot HTTP ${snapRes.status}`);
  const snap = (await snapRes.json()) as { lastSeq: number };
  const since = Math.max(0, snap.lastSeq - 25);

  await assertJson(`/api/matches/demo/balls?since=${since}`, (data, status) => {
    if (status !== 200) throw new Error(`Expected 200, got ${status}`);
    const balls = (data as { balls?: Array<{ seq: number; type: string }> }).balls;
    if (!Array.isArray(balls) || balls.length === 0) {
      throw new Error("Expected non-empty { balls: [...] } array.");
    }
    for (let i = 0; i < balls.length; i++) {
      const b = balls[i]!;
      if (b.type !== "ball" || !Number.isInteger(b.seq)) {
        throw new Error(`Invalid ball shape at index ${i}`);
      }
      if (i > 0 && b.seq <= balls[i - 1]!.seq) {
        throw new Error(`Balls not strictly ascending: ${b.seq} after ${balls[i - 1]!.seq}`);
      }
    }
  });

  await assertJson("/api/matches/demo/leaderboard", (data, status) => {
    if (status !== 200) throw new Error(`Expected 200, got ${status}`);
    if (!Array.isArray((data as { leaderboard?: unknown }).leaderboard)) {
      throw new Error("Expected { leaderboard: [...] }");
    }
  });

  // Unauthenticated simulate MUST return 401.
  const simRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, { method: "POST" });
  if (simRes.status !== 401) {
    throw new Error(`Expected 401 for unauthenticated simulate, got ${simRes.status}`);
  }
  console.log("[ok] POST /api/matches/demo/simulate (unauth -> HTTP 401)");
}

main().catch((err) => {
  console.error("Contract check failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
