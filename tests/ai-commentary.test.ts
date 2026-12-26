import { describe, expect, it } from "vitest";
import { validateCommentaryLine, type BallFactPayload } from "@/lib/ai/commentary-validator";
import { signAccessToken, verifyAccessToken, hashPassword, verifyPassword } from "@/lib/auth";
import { NextRequest } from "next/server";
import { POST as signupPost } from "@/app/api/auth/signup/route";
import { POST as simulatePost } from "@/app/api/matches/[id]/simulate/route";

const sampleFacts: BallFactPayload = {
  over: 3,
  ball: 4,
  batter: "R. Deshmukh",
  bowler: "G. Bhat",
  runs: 4,
  extras: 0,
  extraType: null,
  isWicket: false,
  wicketType: null,
  score: "31/1",
};

describe("AI commentary fact grounding validator", () => {
  it("accepts concise grounded factual commentary", () => {
    const res = validateCommentaryLine(
      "3.4: R. Deshmukh takes 4 off G. Bhat, moving the score to 31/1.",
      sampleFacts,
    );
    expect(res.ok).toBe(true);
  });

  it("rejects invented shots, field positions, and crowd reactions", () => {
    expect(
      validateCommentaryLine("Glorious cover drive through extra cover for 4!", sampleFacts).ok,
    ).toBe(false);
    expect(
      validateCommentaryLine("A blazing yorker and the crowd erupts!", sampleFacts).ok,
    ).toBe(false);
  });

  it("rejects ungrounded numbers absent from ball facts", () => {
    const res = validateCommentaryLine(
      "R. Deshmukh hits 4 off G. Bhat to reach 50 runs on 31/1.",
      sampleFacts,
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toContain("50");
  });
});

describe("auth & RBAC primitives", () => {
  it("hashes and verifies Argon2id passwords and signs/verifies HS256 JWTs", async () => {
    process.env.JWT_SECRET = "test-secret-for-unit-tests-at-least-32-characters-long";
    const digest = await hashPassword("Cricket123!");
    expect(digest.startsWith("$argon2id$")).toBe(true);
    expect(await verifyPassword(digest, "Cricket123!")).toBe(true);
    expect(await verifyPassword(digest, "WrongPass1!")).toBe(false);

    const uid = "11111111-2222-4333-8444-555555555555";
    const token = await signAccessToken({ id: uid, role: "fan" });
    expect(await verifyAccessToken(token)).toEqual({ userId: uid });
    expect(await verifyAccessToken(`${token}tampered`)).toBeNull();
  });

  it("rejects unauthenticated simulate requests with 401 when DB is configured", async () => {
    process.env.DATABASE_URL = "postgresql://postgres:pw@localhost:5432/krikbuzz";
    const req = new NextRequest("http://localhost:3000/api/matches/demo/simulate", {
      method: "POST",
    });
    const res = await simulatePost(req, { params: Promise.resolve({ id: "demo" }) });
    expect(res.status).toBe(401);
  });

  it("blocks caller-supplied role escalation on signup schema validation", async () => {
    process.env.DATABASE_URL = "postgresql://postgres:pw@localhost:5432/krikbuzz";
    const req = new NextRequest("http://localhost:3000/api/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "attacker@example.com",
        password: "Password123",
        name: "Attacker",
        role: "admin",
      }),
    });
    const res = await signupPost(req);
    expect(res.status).toBe(400);
  });
});
