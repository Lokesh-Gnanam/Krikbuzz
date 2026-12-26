/**
 * Live HTTP contract check against an explicitly supplied BASE_URL.
 * Example (PowerShell):
 *   $env:BASE_URL="http://localhost:3000"; npm run test:contract
 */

const baseUrl = process.env.BASE_URL?.trim().replace(/\/+$/, "");
if (!baseUrl) {
  console.error("Set BASE_URL (e.g. http://localhost:3000) before running test:contract.");
  process.exit(1);
}

async function assertJson(path: string, check: (data: unknown, status: number) => void): Promise<void> {
  const res = await fetch(`${baseUrl}${path}`, { cache: "no-store" });
  const data = await res.json();
  check(data, res.status);
  console.log(`[ok] ${path} (HTTP ${res.status})`);
}

async function main(): Promise<void> {
  await assertJson("/api/health", (data, status) => {
    if (status !== 200) throw new Error(`Expected 200, got ${status}`);
    if (JSON.stringify(data) !== JSON.stringify({ status: "ok" })) {
      throw new Error(`Expected exact {"status":"ok"}, got ${JSON.stringify(data)}`);
    }
  });

  await assertJson("/api/matches", (data, status) => {
    if (status !== 200) throw new Error(`Expected 200, got ${status}: ${JSON.stringify(data)}`);
    const matches = (data as { matches?: Array<{ id: string }> }).matches ?? [];
    if (!matches.some((m) => m.id === "demo")) {
      throw new Error("Expected match 'demo' in /api/matches response.");
    }
  });

  await assertJson("/api/matches/demo/balls?since=0", (data, status) => {
    if (status !== 200) throw new Error(`Expected 200, got ${status}: ${JSON.stringify(data)}`);
    const balls = (data as { balls?: Array<{ seq: number }> }).balls;
    if (!Array.isArray(balls)) {
      throw new Error("Expected { balls: [...] } shape.");
    }
    for (let i = 1; i < balls.length; i++) {
      if ((balls[i]?.seq ?? 0) <= (balls[i - 1]?.seq ?? 0)) {
        throw new Error("Balls are not strictly ascending by seq.");
      }
    }
  });
}

main().catch((err) => {
  console.error("Contract check failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
