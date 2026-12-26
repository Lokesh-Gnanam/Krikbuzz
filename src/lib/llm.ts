/**
 * Configurable OpenAI-compatible LLM client (Groq, Gemini compat, OpenRouter, etc.).
 *
 * Key hardening for reasoning models (e.g. Groq `openai/gpt-oss-20b`):
 *   - Uses generous `max_tokens` budgets so internal reasoning tokens never starve `message.content`.
 *   - Sends `reasoning_effort: "low"` for known reasoning models and retries once without it on HTTP 400.
 *   - Retries once without `response_format` if a provider rejects `json_object` mode with HTTP 400.
 *   - Logs ONLY safe metadata (model, HTTP status, finish_reason, durationMs, errorClass) — never secrets/prompts.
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

  constructor(message: string, meta?: { status?: number; finishReason?: string | null }) {
    super(message);
    this.name = "LlmUnavailableError";
    this.status = meta?.status;
    this.finishReason = meta?.finishReason;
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
        console.warn(
          `[llm] purpose=${purpose} model=${config.model} status=${res.status} durationMs=${durationMs} reasoningOpt=${opts.includeReasoningEffort} jsonMode=${opts.includeJsonMode}`,
        );
        return { ok: false as const, status: res.status };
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
        throw new LlmUnavailableError(
          `LLM returned empty content (finish_reason=${finishReason ?? "unknown"}).`,
          { status: res.status, finishReason },
        );
      }

      return { ok: true as const, content };
    } catch (err) {
      if (err instanceof LlmUnavailableError) throw err;
      const errorClass = err instanceof Error ? err.name : "Error";
      console.warn(
        `[llm] purpose=${purpose} model=${config.model} errorClass=${errorClass} durationMs=${Date.now() - startedAt}`,
      );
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
    // Graceful compatibility fallback for providers rejecting `reasoning_effort` or `json_object`.
    includeReasoningEffort = false;
    includeJsonMode = false;
    first = await attempt({ includeReasoningEffort, includeJsonMode });
  }

  if (!first.ok) {
    throw new LlmUnavailableError(`LLM provider returned HTTP ${first.status}.`, {
      status: first.status,
    });
  }

  return first.content;
}
