import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { GET as healthGet } from "@/app/api/health/route";
import { GET as matchesGet } from "@/app/api/matches/route";
import { GET as ballsGet } from "@/app/api/matches/[id]/balls/route";

describe("core API routes", () => {
  const originalDbUrl = process.env.DATABASE_URL;

  afterEach(() => {
    if (originalDbUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalDbUrl;
    }
  });

  it("GET /api/health returns exact {status:'ok'} with no-store header", async () => {
    const res = await healthGet();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(await res.json()).toEqual({ status: "ok" });
  });

  it("GET /api/matches fails honestly with 503 when DATABASE_URL is unset (no mocks)", async () => {
    delete process.env.DATABASE_URL;
    const res = await matchesGet();
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toContain("DATABASE_URL");
  });

  it("GET /api/matches/:id/balls rejects invalid since parameter with 400", async () => {
    const req = new NextRequest("http://localhost:3000/api/matches/demo/balls?since=abc");
    const res = await ballsGet(req, { params: Promise.resolve({ id: "demo" }) });
    expect(res.status).toBe(400);
  });

  it("GET /api/matches/:id/balls rejects malformed matchId with 400", async () => {
    const req = new NextRequest("http://localhost:3000/api/matches/bad!id/balls?since=0");
    const res = await ballsGet(req, { params: Promise.resolve({ id: "bad!id" }) });
    expect(res.status).toBe(400);
  });
});
