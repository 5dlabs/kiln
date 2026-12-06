import type { AnswerModel } from "./voiceRouter.ts";

export const DEFAULT_VOICE_ROUTER_LLM_URL = "http://127.0.0.1:11434/v1";
export const DEFAULT_VOICE_ROUTER_LLM_MODEL = "qwen3:1.7b";
const PROBE_TIMEOUT_MS = 800;
const MAX_ANSWER_TOKENS = 200;

export interface VoiceRouterLlmConfig {
  readonly baseUrl: string;
  readonly model: string;
  readonly apiKey?: string | undefined;
}

export function loadVoiceRouterLlmConfig(
  env: NodeJS.ProcessEnv = process.env,
): VoiceRouterLlmConfig {
  const apiKey = env.T3_VOICE_ROUTER_LLM_API_KEY?.trim() || undefined;
  return {
    baseUrl: (env.T3_VOICE_ROUTER_LLM_URL?.trim() || DEFAULT_VOICE_ROUTER_LLM_URL).replace(
      /\/+$/,
      "",
    ),
    model: env.T3_VOICE_ROUTER_LLM_MODEL?.trim() || DEFAULT_VOICE_ROUTER_LLM_MODEL,
    apiKey,
  };
}

const headers = (config: VoiceRouterLlmConfig): Record<string, string> => ({
  "content-type": "application/json",
  ...(config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {}),
});

/** An OpenAI-compatible `/chat/completions` client. The router owns the timeout. */
export function createOpenAiCompatibleAnswerModel(
  config: VoiceRouterLlmConfig,
  fetchImpl: typeof fetch = fetch,
): AnswerModel {
  return {
    async complete({ system, user, signal }) {
      const response = await fetchImpl(`${config.baseUrl}/chat/completions`, {
        method: "POST",
        headers: headers(config),
        signal,
        body: JSON.stringify({
          model: config.model,
          temperature: 0,
          max_tokens: MAX_ANSWER_TOKENS,
          stream: false,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
        }),
      });
      if (!response.ok) throw new Error(`Voice router model returned ${response.status}.`);
      const body = (await response.json()) as {
        choices?: ReadonlyArray<{ message?: { content?: unknown } }>;
      };
      const content = body.choices?.[0]?.message?.content;
      if (typeof content !== "string") throw new Error("Voice router model reply had no text.");
      return content;
    },
  };
}

export type VoiceRouterProbeResult =
  | { readonly available: true }
  | { readonly available: false; readonly reason: "unreachable" | "http_error" | "model_missing" };

/** One GET `/models`. An unreachable endpoint disables the answer route; there is no fallback. */
export async function probeVoiceRouterLlm(
  config: VoiceRouterLlmConfig,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = PROBE_TIMEOUT_MS,
): Promise<VoiceRouterProbeResult> {
  let response: Response;
  try {
    response = await fetchImpl(`${config.baseUrl}/models`, {
      headers: headers(config),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return { available: false, reason: "unreachable" };
  }
  if (!response.ok) return { available: false, reason: "http_error" };
  try {
    const body = (await response.json()) as { data?: ReadonlyArray<{ id?: unknown }> };
    // Servers that list models must list ours; llama-server lists whatever it loaded.
    if (Array.isArray(body.data) && body.data.length > 0) {
      const listed = body.data.some((entry) => entry.id === config.model);
      if (!listed) return { available: false, reason: "model_missing" };
    }
  } catch {
    // A server without a JSON model list still serves completions.
  }
  return { available: true };
}
