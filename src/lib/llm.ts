/**
 * Configurable OpenAI-compatible LLM client (works with Groq, Gemini compat, OpenRouter, etc.).
 * Strictly server-side. Never logs credentials or full private prompts.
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
  constructor(message: string) {
    super(message);
    this.name = "LlmUnavailableError";
  }
}

export async function callLlmChat(params: {
  messages: LlmChatMessage[];
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  jsonMode?: boolean;
}): Promise<string> {
  const config = getLlmConfig();
  if (!config) {
    throw new LlmUnavailableError("LLM provider is not configured (set LLM_BASE_URL, LLM_API_KEY, LLM_MODEL).");
  }

  const endpoint = config.baseUrl.endsWith("/chat/completions")
    ? config.baseUrl
    : `${config.baseUrl}/chat/completions`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), params.timeoutMs ?? 10_000);

  try {
    const body: Record<string, unknown> = {
      model: config.model,
      messages: params.messages,
      temperature: params.temperature ?? 0.1,
      max_tokens: params.maxTokens ?? 180,
    };
    if (params.jsonMode) {
      body.response_format = { type: "json_object" };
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

    if (!res.ok) {
      throw new LlmUnavailableError(`LLM provider returned HTTP ${res.status}.`);
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    const content = data.choices?.[0]?.message?.content?.trim();
    if (!content) {
      throw new LlmUnavailableError("LLM provider returned empty content.");
    }
    return content;
  } catch (err) {
    if (err instanceof LlmUnavailableError) throw err;
    throw new LlmUnavailableError(
      err instanceof Error && err.name === "AbortError"
        ? "LLM request timed out."
        : "LLM provider request failed.",
    );
  } finally {
    clearTimeout(timeout);
  }
}
