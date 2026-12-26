/**
 * Configurable OpenAI-compatible LLM client (Gemini OpenAI-compat, Groq, OpenRouter, etc.).
 *
 * Reliability & safety features:
 *   - Generous token budgets so reasoning models never starve JSON `message.content`.
 *   - `reasoning_effort: "low"` for reasoning models with HTTP 400 retry fallback.
 *   - `response_format: { type: "json_object" }` with HTTP 400 retry fallback.
 *   - Honors HTTP 429 `Retry-After` headers.
 *   - Lightweight circuit breaker for permanent provider errors (401/403/404/restricted org).
 *   - Safe structured logging ONLY (model, HTTP status, finish_reason, tokens, durationMs) — never secrets/prompts.
 */

export interface LlmChatMessage {
  role: "system" | "user";
  content: string;
}

export interface LlmConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

interface CircuitState {
  openUntilMs: number;
  consecutiveFailures: number;
  lastReason: string | null;
}

const circuit: CircuitState = {
  openUntilMs: 0,
  consecutiveFailures: 0,
  lastReason: null,
};

const PERMANENT_CIRCUIT_COOLDOWN_MS = 5 * 60_000; // 5 min for 401/403/404/restricted
const TRANSIENT_CIRCUIT_COOLDOWN_MS = 30_000; // 30s after 3 consecutive transient failures

export function resetLlmCircuitForTests(): void {
  circuit.openUntilMs = 0;
  circuit.consecutiveFailures = 0;
  circuit.lastReason = null;
}

export function getLlmCircuitStatus(): {
  isOpen: boolean;
  openUntilMs: number;
  consecutiveFailures: number;
  lastReason: string | null;
} {
  return {
    isOpen: Date.now() < circuit.openUntilMs,
    openUntilMs: circuit.openUntilMs,
    consecutiveFailures: circuit.consecutiveFailures,
    lastReason: circuit.lastReason,
  };
}

export function getLlmConfig(): LlmConfig | null {
  const baseUrl = process.env.LLM_BASE_URL?.trim().replace(/\/+$/, "");
  const apiKey = process.env.LLM_API_KEY?.trim();
  const model = process.env.LLM_MODEL?.trim();
  if (!baseUrl || !apiKey || !model) return null;
  return { baseUrl, apiKey, model };
}

export function isLlmConfigured(): boolean {
  return getLlmConfig() !== null;
}

export class LlmUnavailableError extends Error {
  readonly status?: number;
  readonly finishReason?: string | null;
  readonly retryAfterSeconds?: number;
  readonly permanent?: boolean;

  constructor(
    message: string,
    meta?: {
      status?: number;
      finishReason?: string | null;
      retryAfterSeconds?: number;
      permanent?: boolean;
    },
  ) {
    super(message);
    this.name = "LlmUnavailableError";
    this.status = meta?.status;
    this.finishReason = meta?.finishReason;
    this.retryAfterSeconds = meta?.retryAfterSeconds;
    this.permanent = meta?.permanent;
  }
}

function isReasoningModel(model: string): boolean {
  const lower = model.toLowerCase();
  return (
    lower.includes("gpt-oss") ||
    lower.includes("o1-") ||
    lower.includes("o3-") ||
    lower.includes("o4-") ||
    lower.includes("deepseek-r1") ||
    lower.includes("qwq")
  );
}

/**
 * Extracts a JSON object cleanly even if a model wraps output in markdown fences or prose.
 */
export function extractJsonObject(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    return trimmed;
  }
  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenceMatch?.[1]) {
    const inner = fenceMatch[1].trim();
    if (inner.startsWith("{")) return inner;
  }
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

export function parseJsonFromLlm(raw: string): unknown {
  return JSON.parse(extractJsonObject(raw));
}

function parseRetryAfterSeconds(header: string | null): number | undefined {
  if (!header) return undefined;
  const numeric = Number(header.trim());
  if (Number.isFinite(numeric) && numeric > 0) {
    return Math.min(300, Math.ceil(numeric));
  }
  return undefined;
}

function recordFailure(status: number | undefined, reason: string, retryAfterSeconds?: number): void {
  circuit.consecutiveFailures += 1;
  circuit.lastReason = reason;

  if (status === 401 || status === 403 || status === 404) {
    circuit.openUntilMs = Date.now() + PERMANENT_CIRCUIT_COOLDOWN_MS;
    console.warn(`[llm] Circuit OPEN for 5m due to HTTP ${status} (${reason}).`);
    return;
  }

  if (status === 429) {
    const delayMs = (retryAfterSeconds ?? 15) * 1000;
    circuit.openUntilMs = Date.now() + Math.min(delayMs, 120_000);
    console.warn(`[llm] Circuit paused for ${Math.ceil(delayMs / 1000)}s due to HTTP 429.`);
    return;
  }

  if (circuit.consecutiveFailures >= 3) {
    circuit.openUntilMs = Date.now() + TRANSIENT_CIRCUIT_COOLDOWN_MS;
    console.warn(`[llm] Circuit OPEN for 30s after ${circuit.consecutiveFailures} failures.`);
  }
}

function recordSuccess(): void {
  circuit.openUntilMs = 0;
  circuit.consecutiveFailures = 0;
  circuit.lastReason = null;
}

export async function callLlmChat(params: {
  messages: LlmChatMessage[];
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  jsonMode?: boolean;
  purpose?: string;
}): Promise<string> {
  const config = getLlmConfig();
  if (!config) {
    throw new LlmUnavailableError(
      "LLM provider is not configured (set LLM_BASE_URL, LLM_API_KEY, LLM_MODEL).",
      { permanent: true },
    );
  }

  if (Date.now() < circuit.openUntilMs) {
    const waitSec = Math.max(1, Math.ceil((circuit.openUntilMs - Date.now()) / 1000));
    throw new LlmUnavailableError(
      `LLM circuit open (${circuit.lastReason ?? "recent error"}); retry in ${waitSec}s.`,
      { retryAfterSeconds: waitSec },
    );
  }

  const endpoint = config.baseUrl.endsWith("/chat/completions")
    ? config.baseUrl
    : `${config.baseUrl}/chat/completions`;

  const timeoutMs = params.timeoutMs ?? 12_000;
  const purpose = params.purpose ?? "generic";
  const startedAt = Date.now();

  const attempt = async (opts: { includeReasoningEffort: boolean; includeJsonMode: boolean }) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const body: Record<string, unknown> = {
        model: config.model,
        messages: params.messages,
        temperature: params.temperature ?? 0.1,
        max_tokens: params.maxTokens ?? 512,
      };
      if (opts.includeJsonMode) {
        body.response_format = { type: "json_object" };
      }
      if (opts.includeReasoningEffort && isReasoningModel(config.model)) {
        body.reasoning_effort = "low";
      }

      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      const durationMs = Date.now() - startedAt;

      if (!res.ok) {
        const retryAfterSeconds = parseRetryAfterSeconds(res.headers.get("retry-after"));
        console.warn(
          `[llm] purpose=${purpose} model=${config.model} status=${res.status} durationMs=${durationMs} reasoningOpt=${opts.includeReasoningEffort} jsonMode=${opts.includeJsonMode}`,
        );
        return { ok: false as const, status: res.status, retryAfterSeconds };
      }

      const data = (await res.json()) as {
        choices?: Array<{
          finish_reason?: string | null;
          message?: { content?: string | null };
        }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      };
      const choice = data.choices?.[0];
      const finishReason = choice?.finish_reason ?? null;
      const content = choice?.message?.content?.trim() ?? "";

      console.log(
        `[llm] purpose=${purpose} model=${config.model} status=${res.status} finish=${finishReason ?? "unknown"} tokens=${data.usage?.total_tokens ?? "?"} durationMs=${durationMs} contentLen=${content.length}`,
      );

      if (!content) {
        recordFailure(res.status, `empty_content:${finishReason ?? "unknown"}`);
        throw new LlmUnavailableError(
          `LLM returned empty content (finish_reason=${finishReason ?? "unknown"}).`,
          { status: res.status, finishReason },
        );
      }

      recordSuccess();
      return { ok: true as const, content };
    } catch (err) {
      if (err instanceof LlmUnavailableError) throw err;
      const errorClass = err instanceof Error ? err.name : "Error";
      console.warn(
        `[llm] purpose=${purpose} model=${config.model} errorClass=${errorClass} durationMs=${Date.now() - startedAt}`,
      );
      recordFailure(undefined, errorClass);
      throw new LlmUnavailableError(
        errorClass === "AbortError" ? "LLM request timed out." : "LLM provider request failed.",
      );
    } finally {
      clearTimeout(timeout);
    }
  };

  let includeReasoningEffort = isReasoningModel(config.model);
  let includeJsonMode = Boolean(params.jsonMode);

  let first = await attempt({ includeReasoningEffort, includeJsonMode });
  if (!first.ok && first.status === 400 && (includeReasoningEffort || includeJsonMode)) {
    includeReasoningEffort = false;
    includeJsonMode = false;
    first = await attempt({ includeReasoningEffort, includeJsonMode });
  }

  if (!first.ok) {
    const permanent = first.status === 401 || first.status === 403 || first.status === 404;
    recordFailure(first.status, `http_${first.status}`, first.retryAfterSeconds);
    throw new LlmUnavailableError(`LLM provider returned HTTP ${first.status}.`, {
      status: first.status,
      retryAfterSeconds: first.retryAfterSeconds,
      permanent,
    });
  }

  return first.content;
}
