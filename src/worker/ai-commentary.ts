import type pg from "pg";
import { validateCommentaryLine, type BallFactPayload } from "../lib/ai/commentary-validator.js";
import { formatFactualCommentary } from "../lib/cricket/types.js";
import { callLlmChat, isLlmConfigured } from "../lib/llm.js";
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

function retryDelaySeconds(attempt: number): number {
  const table = [5, 15, 45, 120];
  return table[Math.min(attempt, table.length - 1)] ?? 120;
}

async function persistCommentaryResult(
  pool: pg.Pool,
  job: ClaimedJob,
  text: string,
  status: "ai" | "fallback",
): Promise<void> {
  const seq = Number(job.seq);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `UPDATE krikbuzz.balls
       SET commentary = $3, commentary_status = $4
       WHERE match_id = $1 AND seq = $2`,
      [job.match_id, seq, text, status],
    );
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

  await publishMatchEvent(job.match_id, {
    type: "commentary",
    matchId: job.match_id,
    seq,
    commentary: text,
    status,
    timestamp: new Date().toISOString(),
  }).catch(() => {});
}

async function markJobRetryOrFallback(
  pool: pg.Pool,
  job: ClaimedJob,
  reason: string,
): Promise<void> {
  if (job.attempts >= MAX_ATTEMPTS || !job.payload) {
    const fallbackText = job.payload
      ? `${formatFactualCommentary(job.payload)} (factual summary)`
      : `Delivery #${job.seq} recorded.`;
    await persistCommentaryResult(pool, job, fallbackText, "fallback");
    return;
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
}

/**
 * Processes a small bounded batch of pending AI commentary jobs completely off the
 * live ball-scoring hot path. Safe with free-tier LLM rate limits.
 */
export async function processCommentaryBatch(pool: pg.Pool): Promise<number> {
  if (!isLlmConfigured()) return 0;

  const client = await pool.connect();
  let jobs: ClaimedJob[] = [];
  try {
    await client.query("BEGIN");
    const claimed = await client.query<ClaimedJob>(
      `WITH next_jobs AS (
         SELECT id FROM krikbuzz.ai_jobs
         WHERE job_type = 'commentary'
           AND status IN ('pending', 'failed')
           AND next_run_at <= now()
         ORDER BY next_run_at ASC, id ASC
         LIMIT $1
         FOR UPDATE SKIP LOCKED
       )
       UPDATE krikbuzz.ai_jobs j
       SET status = 'processing', attempts = j.attempts + 1
       FROM next_jobs
       WHERE j.id = next_jobs.id
       RETURNING j.id::text, j.match_id, j.seq::text, j.attempts, j.payload`,
      [BATCH_SIZE],
    );
    jobs = claimed.rows;
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  if (jobs.length === 0) return 0;

  const validJobs = jobs.filter((j) => j.payload !== null);
  if (validJobs.length === 0) {
    for (const j of jobs) {
      await markJobRetryOrFallback(pool, j, "Missing job payload");
    }
    return 0;
  }

  try {
    const promptItems = validJobs.map((j) => ({
      seq: Number(j.seq),
      ...j.payload!,
    }));

    const raw = await callLlmChat({
      messages: [
        {
          role: "system",
          content: [
            "Write ONE concise factual cricket commentary sentence per delivery (max 140 chars each).",
            "Use ONLY the supplied JSON facts: over, ball, batter, bowler, runs, extras, extraType, isWicket, wicketType, score.",
            "NEVER invent shots, field positions, pitch behavior, crowd reactions, or extra numbers.",
            'Return STRICT JSON ONLY: {"items": [{"seq": <number>, "text": "<sentence>"}]}',
          ].join("\n"),
        },
        { role: "user", content: JSON.stringify(promptItems) },
      ],
      maxTokens: 280,
      temperature: 0.2,
      timeoutMs: 12_000,
      jsonMode: true,
    });

    const parsed = JSON.parse(raw) as { items?: Array<{ seq?: number; text?: string }> };
    const bySeq = new Map<number, string>();
    for (const item of parsed.items ?? []) {
      if (typeof item.seq === "number" && typeof item.text === "string") {
        bySeq.set(item.seq, item.text);
      }
    }

    let completed = 0;
    for (const job of validJobs) {
      const seq = Number(job.seq);
      const line = bySeq.get(seq);
      if (!line) {
        await markJobRetryOrFallback(pool, job, "LLM omitted seq in batch response");
        continue;
      }
      const check = validateCommentaryLine(line, job.payload!);
      if (!check.ok) {
        await markJobRetryOrFallback(pool, job, check.reason);
        continue;
      }
      await persistCommentaryResult(pool, job, check.text, "ai");
      completed += 1;
    }
    return completed;
  } catch (err) {
    const reason = err instanceof Error ? err.message : "LLM batch error";
    for (const job of validJobs) {
      await markJobRetryOrFallback(pool, job, reason);
    }
    return 0;
  }
}
