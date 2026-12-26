import type pg from "pg";
import { validateCommentaryLine, type BallFactPayload } from "../lib/ai/commentary-validator.js";
import { formatFactualCommentary } from "../lib/cricket/types.js";
import { callLlmChat, isLlmConfigured, parseJsonFromLlm } from "../lib/llm.js";
import { publishMatchEvent } from "../lib/realtime/publish.js";

interface ClaimedJob {
  id: string;
  match_id: string;
  seq: string;
  attempts: number;
  payload: BallFactPayload | null;
}

const MAX_ATTEMPTS = 4;
const BATCH_SIZE = 3;
const PROCESSING_LEASE_SECONDS = 120;

function retryDelaySeconds(attempt: number): number {
  const table = [5, 15, 45, 120];
  return table[Math.min(attempt, table.length - 1)] ?? 120;
}

async function persistCommentaryResult(
  pool: pg.Pool,
  job: ClaimedJob,
  text: string,
  status: "ai" | "fallback",
): Promise<boolean> {
  const seq = Number(job.seq);
  const client = await pool.connect();
  let updatedBall = false;
  try {
    await client.query("BEGIN");
    // Reject stale overwrites: never clobber an already-validated AI line.
    const ballUpdate = await client.query(
      `UPDATE krikbuzz.balls
       SET commentary = $3, commentary_status = $4
       WHERE match_id = $1 AND seq = $2
         AND ($4 = 'ai' OR commentary_status != 'ai')`,
      [job.match_id, seq, text, status],
    );
    updatedBall = (ballUpdate.rowCount ?? 0) > 0;
    // Clear payload after persistence to keep `ai_jobs` disk usage compact.
    await client.query(
      `UPDATE krikbuzz.ai_jobs
       SET status = 'completed', payload = NULL, last_error = NULL, completed_at = now()
       WHERE id = $1`,
      [job.id],
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }

  if (updatedBall) {
    await publishMatchEvent(job.match_id, {
      type: "commentary",
      matchId: job.match_id,
      seq,
      commentary: text,
      status,
      timestamp: new Date().toISOString(),
    }).catch(() => {});
  }
  return updatedBall;
}

async function markJobRetryOrFallback(
  pool: pg.Pool,
  job: ClaimedJob,
  reason: string,
): Promise<"retry" | "fallback"> {
  if (job.attempts >= MAX_ATTEMPTS || !job.payload) {
    const fallbackText = job.payload
      ? `${formatFactualCommentary(job.payload)} (factual summary)`
      : `Delivery #${job.seq} recorded.`;
    await persistCommentaryResult(pool, job, fallbackText, "fallback");
    return "fallback";
  }

  const delaySec = retryDelaySeconds(job.attempts);
  await pool.query(
    `UPDATE krikbuzz.ai_jobs
     SET status = 'failed',
         last_error = $2,
         next_run_at = now() + ($3::text || ' seconds')::interval
     WHERE id = $1`,
    [job.id, reason.slice(0, 240), String(delaySec)],
  );
  return "retry";
}

/**
 * Processes a small bounded batch of AI commentary jobs completely off the live scoring path.
 *
 * Improvements over initial draft:
 *   - Reclaims expired `processing` leases (`next_run_at <= now()`) if a worker crashed.
 *   - Serves newest deliveries FIRST (`ORDER BY seq DESC`) so live viewers get fresh AI lines
 *     quickly even when historical backlog exists.
 *   - Generous `maxTokens: 1500` so reasoning models (e.g. `openai/gpt-oss-20b`) never return empty content.
 *   - Rejects stale fallback writes over already-validated AI lines.
 */
export async function processCommentaryBatch(pool: pg.Pool): Promise<{
  claimed: number;
  ai: number;
  fallback: number;
  retried: number;
}> {
  if (!isLlmConfigured()) return { claimed: 0, ai: 0, fallback: 0, retried: 0 };

  const client = await pool.connect();
  let jobs: ClaimedJob[] = [];
  try {
    await client.query("BEGIN");
    const claimed = await client.query<ClaimedJob>(
      `WITH next_jobs AS (
         SELECT id FROM krikbuzz.ai_jobs
         WHERE job_type = 'commentary'
           AND (
             (status IN ('pending', 'failed') AND next_run_at <= now())
             OR (status = 'processing' AND next_run_at <= now())
           )
         ORDER BY
           CASE WHEN status = 'pending' THEN 0 WHEN status = 'processing' THEN 1 ELSE 2 END,
           seq DESC
         LIMIT $1
         FOR UPDATE SKIP LOCKED
       )
       UPDATE krikbuzz.ai_jobs j
       SET status = 'processing',
           attempts = j.attempts + 1,
           next_run_at = now() + ($2::text || ' seconds')::interval
       FROM next_jobs
       WHERE j.id = next_jobs.id
       RETURNING j.id::text, j.match_id, j.seq::text, j.attempts, j.payload`,
      [BATCH_SIZE, String(PROCESSING_LEASE_SECONDS)],
    );
    jobs = claimed.rows;
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  if (jobs.length === 0) return { claimed: 0, ai: 0, fallback: 0, retried: 0 };

  let ai = 0;
  let fallback = 0;
  let retried = 0;

  const validJobs = jobs.filter((j) => j.payload !== null);
  for (const missing of jobs.filter((j) => j.payload === null)) {
    const outcome = await markJobRetryOrFallback(pool, missing, "Missing job payload");
    if (outcome === "fallback") fallback += 1;
    else retried += 1;
  }

  if (validJobs.length === 0) {
    return { claimed: jobs.length, ai, fallback, retried };
  }

  const startedAt = Date.now();
  try {
    const promptItems = validJobs.map((j) => ({
      seq: Number(j.seq),
      ...j.payload!,
    }));

    const raw = await callLlmChat({
      purpose: "commentary",
      messages: [
        {
          role: "system",
          content: [
            "Write ONE concise factual cricket commentary sentence per delivery (max 140 chars each).",
            "Use ONLY the supplied JSON facts: over, ball, batter, bowler, runs, extras, extraType, isWicket, wicketType, score.",
            "NEVER invent shots, field positions, pitch behavior, crowd reactions, or extra numbers.",
            'Return JSON ONLY: {"items": [{"seq": <number>, "text": "<sentence>"}]}',
          ].join("\n"),
        },
        { role: "user", content: JSON.stringify(promptItems) },
      ],
      maxTokens: 1500,
      temperature: 0.2,
      timeoutMs: 18_000,
      jsonMode: true,
    });

    const parsed = parseJsonFromLlm(raw) as { items?: Array<{ seq?: number; text?: string }> };
    const bySeq = new Map<number, string>();
    for (const item of parsed.items ?? []) {
      if (typeof item.seq === "number" && typeof item.text === "string") {
        bySeq.set(item.seq, item.text);
      }
    }

    for (const job of validJobs) {
      const seq = Number(job.seq);
      const line = bySeq.get(seq);
      if (!line) {
        const outcome = await markJobRetryOrFallback(pool, job, "LLM omitted seq in batch response");
        if (outcome === "fallback") fallback += 1;
        else retried += 1;
        continue;
      }
      const check = validateCommentaryLine(line, job.payload!);
      if (!check.ok) {
        const outcome = await markJobRetryOrFallback(pool, job, check.reason);
        if (outcome === "fallback") fallback += 1;
        else retried += 1;
        continue;
      }
      await persistCommentaryResult(pool, job, check.text, "ai");
      ai += 1;
    }

    console.log(
      `[ai-worker] batch claimed=${jobs.length} ai=${ai} fallback=${fallback} retried=${retried} durationMs=${Date.now() - startedAt}`,
    );
    return { claimed: jobs.length, ai, fallback, retried };
  } catch (err) {
    const reason = err instanceof Error ? err.message : "LLM batch error";
    for (const job of validJobs) {
      const outcome = await markJobRetryOrFallback(pool, job, reason);
      if (outcome === "fallback") fallback += 1;
      else retried += 1;
    }
    console.warn(
      `[ai-worker] batch failed claimed=${jobs.length} fallback=${fallback} retried=${retried} reason="${reason.slice(0, 120)}" durationMs=${Date.now() - startedAt}`,
    );
    return { claimed: jobs.length, ai, fallback, retried };
  }
}
