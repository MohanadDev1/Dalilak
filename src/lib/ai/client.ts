import "server-only";

import type { ZodType, ZodTypeDef } from "zod";

import { getAiRuntimeEnv, isAiEnvConfigured } from "@/lib/env";
import { estimateTokenCostUsd } from "./config";
import { redactAiSecrets } from "./security";
import { resolveAiProviderCapabilities } from "./system-instructions";
import type {
  AiChatMessage,
  AiCompletionOptions,
  AiErrorCode,
  AiRawCompletionResult,
  AiStructuredCompletionResult,
  AiToolCallRequest,
  AiUsageMetrics,
} from "./types";

const RETRYABLE_HTTP_STATUSES = new Set([429, 502, 503, 504]);

/**
 * Typed error raised by the centralized AI Service Layer.
 * Carries a deterministic `code`, safe HTTP status mapping, and optional usage metrics.
 */
export class AiServiceError extends Error {
  public readonly code: AiErrorCode;
  public readonly statusCode: number;
  public readonly retryAfterSeconds?: number;
  public readonly usage?: AiUsageMetrics;

  constructor(params: {
    code: AiErrorCode;
    message: string;
    statusCode?: number;
    retryAfterSeconds?: number;
    usage?: AiUsageMetrics;
  }) {
    super(redactAiSecrets(params.message, 260));
    this.name = "AiServiceError";
    this.code = params.code;
    this.statusCode = params.statusCode ?? mapAiErrorCodeToStatus(params.code);
    this.retryAfterSeconds = params.retryAfterSeconds;
    this.usage = params.usage;
  }
}

export function mapAiErrorCodeToStatus(code: AiErrorCode): number {
  switch (code) {
    case "AI_UNAUTHORIZED":
      return 401;
    case "AI_FORBIDDEN":
      return 403;
    case "AI_INVALID_INPUT":
    case "AI_INPUT_TOO_LONG":
    case "AI_PROMPT_INJECTION_BLOCKED":
      return 400;
    case "AI_RATE_LIMITED":
    case "AI_UPSTREAM_RATE_LIMITED":
      return 429;
    case "AI_TIMEOUT":
      return 504;
    case "AI_NOT_CONFIGURED":
    case "AI_BUDGET_EXCEEDED":
    case "AI_NETWORK_ERROR":
    case "AI_UPSTREAM_ERROR":
      return 503;
    case "AI_INVALID_JSON":
    case "AI_SCHEMA_VALIDATION_FAILED":
      return 502;
  }
}

interface OpenAiChatCompletionResponse {
  model?: string;
  choices?: Array<{
    finish_reason?: string | null;
    message?: {
      content?: string | Array<{ type?: string; text?: string }> | null;
      tool_calls?: Array<{
        id?: string;
        type?: string;
        function?: {
          name?: string;
          arguments?: string;
        };
      }>;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
  error?: {
    message?: string;
    code?: string | number;
  };
}

function serializeChatMessage(
  msg: AiChatMessage,
  downgradeDeveloperRole: boolean,
): Record<string, unknown> {
  const role =
    downgradeDeveloperRole && msg.role === "developer" ? "system" : msg.role;
  const serialized: Record<string, unknown> = {
    role,
    content: msg.content,
  };
  if (msg.role === "tool") {
    if (msg.toolCallId) serialized.tool_call_id = msg.toolCallId;
    if (msg.name) serialized.name = msg.name;
  } else if (msg.role === "assistant" && msg.toolCalls && msg.toolCalls.length > 0) {
    serialized.tool_calls = msg.toolCalls;
  }
  return serialized;
}

function extractMessageContent(
  rawContent: string | Array<{ type?: string; text?: string }> | null | undefined,
): string {
  if (typeof rawContent === "string") {
    return rawContent;
  }
  if (Array.isArray(rawContent)) {
    return rawContent
      .map((part) => (typeof part?.text === "string" ? part.text : ""))
      .join("")
      .trim();
  }
  return "";
}

/**
 * Extracts a JSON object or array string from raw LLM output, handling
 * optional markdown code fences (```json ... ```) cleanly.
 */
export function extractJsonFromAiOutput(rawOutput: string): string {
  const trimmed = rawOutput.trim();
  if (!trimmed) {
    throw new AiServiceError({
      code: "AI_INVALID_JSON",
      message: "AI model returned an empty response.",
    });
  }

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch?.[1]?.trim() || trimmed;

  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return candidate.slice(firstBrace, lastBrace + 1);
  }

  const firstBracket = candidate.indexOf("[");
  const lastBracket = candidate.lastIndexOf("]");
  if (firstBracket !== -1 && lastBracket > firstBracket) {
    return candidate.slice(firstBracket, lastBracket + 1);
  }

  return candidate;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isAiProviderConfigured(): boolean {
  return isAiEnvConfigured();
}

/**
 * Low-level server-only OpenAI Chat Completions compatible client.
 * Works seamlessly with OpenRouter, OpenAI, Groq, Together, or any compatible proxy
 * controlled strictly via `AI_API_KEY`, `AI_BASE_URL`, and `AI_MODEL`.
 */
export async function callOpenAiCompatibleChat(
  options: AiCompletionOptions,
): Promise<AiRawCompletionResult> {
  if (typeof window !== "undefined") {
    throw new Error(
      "Security Violation: callOpenAiCompatibleChat() cannot be executed in browser code.",
    );
  }

  const runtime = getAiRuntimeEnv();
  if (!runtime) {
    throw new AiServiceError({
      code: "AI_NOT_CONFIGURED",
      message: "AI provider credentials are not configured on the server.",
    });
  }

  const model = options.modelOverride?.trim() || runtime.model;
  const timeoutMs = options.timeoutMs ?? runtime.timeoutMs;
  const endpoint = `${runtime.baseUrl}/chat/completions`;
  const startedAt = Date.now();

  const headers: Record<string, string> = {
    Authorization: `Bearer ${runtime.apiKey}`,
    "Content-Type": "application/json",
  };

  // Standard OpenRouter attribution headers (ignored safely by other OpenAI-compatible hosts)
  if (runtime.providerName === "openrouter") {
    headers["HTTP-Referer"] = runtime.appReferer;
    headers["X-Title"] = runtime.appTitle;
  }

  const capabilities = resolveAiProviderCapabilities({
    providerName: runtime.providerName,
    model,
  });

  const buildPayload = (
    includeResponseFormat: boolean,
    downgradeDeveloperRole: boolean,
    includeTools: boolean,
  ) => ({
    model,
    messages: options.messages.map((m) =>
      serializeChatMessage(m, downgradeDeveloperRole),
    ),
    temperature: options.temperature ?? 0.2,
    max_tokens: options.maxTokens ?? 1100,
    ...(includeResponseFormat &&
    options.jsonMode &&
    capabilities.supportsJsonObjectFormat
      ? { response_format: { type: "json_object" } }
      : {}),
    ...(includeTools &&
    options.tools &&
    options.tools.length > 0 &&
    capabilities.supportsToolCalling
      ? {
          tools: options.tools,
          ...(options.toolChoice ? { tool_choice: options.toolChoice } : {}),
        }
      : {}),
  });

  let useResponseFormat =
    Boolean(options.jsonMode) && capabilities.supportsJsonObjectFormat;
  let downgradeDeveloperRole = capabilities.instructionRole !== "developer";
  let useTools =
    Boolean(options.tools && options.tools.length > 0) &&
    capabilities.supportsToolCalling;
  let lastError: AiServiceError | null = null;

  for (let attempt = 0; attempt <= runtime.maxRetries; attempt += 1) {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(
          buildPayload(useResponseFormat, downgradeDeveloperRole, useTools),
        ),
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      });

      const latencyMs = Math.max(1, Date.now() - startedAt);

      if (!response.ok) {
        // Feature-capability graceful degradation on HTTP 400:
        // 1. Some models reject `response_format: { type: "json_object" }`.
        // 2. Some gateways reject `role: "developer"` (retry with `role: "system"`).
        // 3. Some open-weight models reject `tools` definitions.
        if (response.status === 400) {
          if (useResponseFormat) {
            useResponseFormat = false;
            continue;
          }
          if (
            !downgradeDeveloperRole &&
            options.messages.some((m) => m.role === "developer")
          ) {
            downgradeDeveloperRole = true;
            continue;
          }
          if (useTools) {
            useTools = false;
            continue;
          }
        }

        const retryAfterHeader = Number(response.headers.get("retry-after"));
        const retryAfterSeconds =
          Number.isFinite(retryAfterHeader) && retryAfterHeader > 0
            ? Math.min(120, Math.ceil(retryAfterHeader))
            : undefined;

        if (response.status === 429) {
          lastError = new AiServiceError({
            code: "AI_UPSTREAM_RATE_LIMITED",
            message: "AI upstream provider rate limit exceeded.",
            retryAfterSeconds,
          });
        } else {
          lastError = new AiServiceError({
            code: "AI_UPSTREAM_ERROR",
            message: `AI upstream provider returned HTTP ${response.status}.`,
          });
        }

        if (
          RETRYABLE_HTTP_STATUSES.has(response.status) &&
          attempt < runtime.maxRetries
        ) {
          await sleep(400 * (attempt + 1));
          continue;
        }

        throw lastError;
      }

      let payload: OpenAiChatCompletionResponse;
      try {
        payload = (await response.json()) as OpenAiChatCompletionResponse;
      } catch {
        throw new AiServiceError({
          code: "AI_INVALID_JSON",
          message: "Failed to parse JSON envelope from AI upstream provider.",
        });
      }

      if (payload.error) {
        throw new AiServiceError({
          code: "AI_UPSTREAM_ERROR",
          message: redactAiSecrets(
            payload.error.message || "AI upstream returned an error payload.",
          ),
        });
      }

      const firstChoice = payload.choices?.[0];
      const content = extractMessageContent(firstChoice?.message?.content).trim();
      const rawToolCalls = firstChoice?.message?.tool_calls;
      const toolCalls: AiToolCallRequest[] = Array.isArray(rawToolCalls)
        ? rawToolCalls
            .filter(
              (tc): tc is { id: string; type?: string; function: { name: string; arguments?: string } } =>
                Boolean(tc?.id && tc?.function?.name),
            )
            .map((tc) => ({
              id: tc.id,
              type: "function" as const,
              function: {
                name: tc.function.name,
                arguments: tc.function.arguments ?? "{}",
              },
            }))
        : [];

      if (!content && toolCalls.length === 0) {
        throw new AiServiceError({
          code: "AI_INVALID_JSON",
          message: "AI upstream returned an empty completion.",
        });
      }

      const resolvedModel = payload.model?.trim() || model;
      const promptTokens = Number(payload.usage?.prompt_tokens ?? 0) || 0;
      const completionTokens = Number(payload.usage?.completion_tokens ?? 0) || 0;
      const totalTokens =
        Number(payload.usage?.total_tokens ?? 0) ||
        promptTokens + completionTokens;

      const usage: AiUsageMetrics = {
        promptTokens,
        completionTokens,
        totalTokens,
        estimatedCostUsd: estimateTokenCostUsd(
          resolvedModel,
          promptTokens,
          completionTokens,
        ),
        latencyMs,
        model: resolvedModel,
        providerName: runtime.providerName,
      };

      return {
        content,
        usage,
        finishReason: firstChoice?.finish_reason ?? null,
        ...(toolCalls.length > 0 ? { toolCalls } : {}),
      };
    } catch (error) {
      if (error instanceof AiServiceError) {
        throw error;
      }

      const isTimeout =
        error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError");

      if (isTimeout) {
        lastError = new AiServiceError({
          code: "AI_TIMEOUT",
          message: `AI request exceeded timeout (${timeoutMs}ms).`,
        });
      } else {
        lastError = new AiServiceError({
          code: "AI_NETWORK_ERROR",
          message: "Failed to reach the AI provider over the network.",
        });
      }

      if (attempt < runtime.maxRetries) {
        await sleep(350 * (attempt + 1));
        continue;
      }

      throw lastError;
    }
  }

  throw (
    lastError ??
    new AiServiceError({
      code: "AI_UPSTREAM_ERROR",
      message: "AI request failed unexpectedly.",
    })
  );
}

/**
 * Calls the OpenAI-compatible provider in JSON mode and strictly validates
 * the parsed output against a Zod schema.
 */
export async function callStructuredAi<TOutput, TInput = unknown>(
  options: Omit<AiCompletionOptions, "jsonMode">,
  schema: ZodType<TOutput, ZodTypeDef, TInput>,
): Promise<AiStructuredCompletionResult<TOutput>> {
  const raw = await callOpenAiCompatibleChat({
    ...options,
    jsonMode: true,
  });

  let parsedJson: unknown;
  try {
    const jsonString = extractJsonFromAiOutput(raw.content);
    parsedJson = JSON.parse(jsonString);
  } catch (err) {
    if (err instanceof AiServiceError) {
      throw new AiServiceError({
        code: err.code,
        message: err.message,
        usage: raw.usage,
      });
    }
    throw new AiServiceError({
      code: "AI_INVALID_JSON",
      message: "AI model output was not valid JSON.",
      usage: raw.usage,
    });
  }

  const validated = schema.safeParse(parsedJson);
  if (!validated.success) {
    throw new AiServiceError({
      code: "AI_SCHEMA_VALIDATION_FAILED",
      message: "AI model JSON output did not match the required schema.",
      usage: raw.usage,
    });
  }

  return {
    data: validated.data,
    usage: raw.usage,
    finishReason: raw.finishReason,
  };
}
