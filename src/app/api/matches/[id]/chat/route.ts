import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { getRuntimePool, isDatabaseConfigured } from "@/lib/db";
import { callLlmChat, LlmUnavailableError, parseJsonFromLlm } from "@/lib/llm";
import { getRecentChatMessages } from "@/lib/queries/social";
import { checkChatRateLimit } from "@/lib/rate-limit";
import { publishMatchEvent } from "@/lib/realtime/publish";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const chatSchema = z
  .object({
    text: z.string().trim().min(1, "Message cannot be empty.").max(500, "Max 500 characters."),
  })
  .strict();

const moderationResultSchema = z.object({
  allow: z.boolean(),
  reason: z.string().max(120).optional(),
});

async function moderateChatMessage(text: string): Promise<{ allow: boolean; reason?: string }> {
  const raw = await callLlmChat({
    purpose: "chat-moderation",
    messages: [
      {
        role: "system",
        content:
          'You are a strict live-sports chat moderator. Reply ONLY with compact JSON: {"allow": true} or {"allow": false, "reason": "short reason"}. Block slurs, hate speech, harassment, threats, explicit sexual content, doxxing, or spam links. Allow normal cricket banter, cheering, and match talk.',
      },
      { role: "user", content: text },
    ],
    // Generous budget so reasoning models (e.g. gpt-oss-20b) never starve JSON content.
    maxTokens: 512,
    temperature: 0,
    timeoutMs: 10_000,
    jsonMode: true,
  });

  const parsed = moderationResultSchema.safeParse(parseJsonFromLlm(raw));
  if (!parsed.success) {
    throw new LlmUnavailableError("Moderation response failed schema check.");
  }
  return parsed.data;
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: "Database is not configured." }, { status: 503 });
  }
  const { id: matchId } = await context.params;
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(matchId)) {
    return NextResponse.json({ error: "Invalid match id." }, { status: 400 });
  }
  try {
    const messages = await getRecentChatMessages(getRuntimePool(), matchId, 50);
    return NextResponse.json({ messages }, { status: 200, headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("[api/chat GET] error:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Unable to load chat history." }, { status: 503 });
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: "Database is not configured." }, { status: 503 });
  }

  const { id: matchId } = await context.params;
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(matchId)) {
    return NextResponse.json({ error: "Invalid match id." }, { status: 400 });
  }

  const pool = getRuntimePool();
  const auth = await requireAuth(request, pool);
  if ("status" in auth) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = chatSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid message." },
      { status: 400 },
    );
  }

  // Atomic rolling rate limit: 5 messages per 10 seconds per user.
  const limit = await checkChatRateLimit(auth.user.id, pool);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Rate limit exceeded (5 messages per 10s). Try again in ${limit.retryAfterSeconds}s.` },
      {
        status: 429,
        headers: {
          "Retry-After": String(limit.retryAfterSeconds),
          "Cache-Control": "no-store",
        },
      },
    );
  }

  // Fail closed on moderation outage (503 retryable) and reject abusive content (422).
  let moderation: { allow: boolean; reason?: string };
  try {
    moderation = await moderateChatMessage(parsed.data.text);
  } catch (err) {
    console.warn("[api/chat] moderation unavailable:", err instanceof Error ? err.message : "error");
    return NextResponse.json(
      { error: "Chat moderation is temporarily unavailable. Please retry shortly." },
      { status: 503, headers: { "Retry-After": "3", "Cache-Control": "no-store" } },
    );
  }

  if (!moderation.allow) {
    return NextResponse.json(
      { error: moderation.reason || "Message blocked by moderation policy." },
      { status: 422, headers: { "Cache-Control": "no-store" } },
    );
  }

  const insertRes = await pool.query<{ id: string; created_at: Date }>(
    `INSERT INTO krikbuzz.chat_messages (match_id, user_id, user_name, body)
     VALUES ($1, $2, $3, $4)
     RETURNING id::text, created_at`,
    [matchId, auth.user.id, auth.user.name, parsed.data.text],
  );

  const event = {
    type: "chat" as const,
    matchId,
    id: Number(insertRes.rows[0]!.id),
    userId: auth.user.id,
    userName: auth.user.name,
    text: parsed.data.text,
    timestamp: insertRes.rows[0]!.created_at.toISOString(),
  };

  await publishMatchEvent(matchId, event).catch(() => {});

  return NextResponse.json(
    { message: event },
    { status: 201, headers: { "Cache-Control": "no-store" } },
  );
}
