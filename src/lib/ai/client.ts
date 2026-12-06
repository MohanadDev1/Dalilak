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

/**
 * Only transient upstream HTTP errors are eligible for bounded retry.
 * Authentication (401), credit exhaustion (402), forbidden (403), model not found (404),
 * and unrecoverable bad requests (400) MUST NEVER be retried.
 */
const RETRYABLE_HTTP_STATUSES = new Set([429, 500, 502, 503, 504]);

const MAX_CAPABILITY_DOWNGRADES = 3;
const MAX_RETRY_BACKOFF_MS = 2_500;
const MIN_REMAINING_BUDGET_FOR_RETRY_MS = 2_500;

/**
 * Typed error raised by the centralized AI Service Layer.
 * Carries a deterministic `code`, safe HTTP status mapping, optional upstream HTTP status
 * (for server diagnostics only), and optional usage metrics.
 */
export class AiServiceError extends Error {
  public readonly code: AiErrorCode;
  public readonly statusCode: number;
  public readonly upstreamStatus?: number;
  public readonly retryAfterSeconds?: number;
  public readonly usage?: AiUsageMetrics;

  constructor(params: {
    code: AiErrorCode;
    message: string;
    statusCode?: number;
    upstreamStatus?: number;
    retryAfterSeconds?: number;
    usage?: AiUsageMetrics;
  }) {
    super(redactAiSecrets(params.message, 260));
    this.name = "AiServiceError";
    this.code = params.code;
    this.statusCode = params.statusCode ?? mapAiErrorCodeToStatus(params.code);
    this.upstreamStatus = params.upstreamStatus;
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
    case "AI_BAD_REQUEST":
      return 400;
    case "AI_RATE_LIMITED":
    case "AI_UPSTREAM_RATE_LIMITED":
      return 429;
    case "AI_TIMEOUT":
      return 504;
    case "AI_NOT_CONFIGURED":
    case "AI_AUTH_ERROR":
    case "AI_INSUFFICIENT_CREDITS":
    case "AI_PROVIDER_FORBIDDEN":
    case "AI_MODEL_NOT_FOUND":
    case "AI_BUDGET_EXCEEDED":
    case "AI_NETWORK_ERROR":
    case "AI_UPSTREAM_ERROR":
    case "AI_DATABASE_ERROR":
      return 503;
    case "AI_TOOL_EXECUTION_ERROR":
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
    cost?: number;
  };
  error?: {
    message?: string;
    code?: string | number;
    type?: string;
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
    content:
      msg.contentParts && msg.contentParts.length > 0
        ? msg.contentParts
        : msg.content,
  };
  if (msg.role === "tool") {
    if (msg.toolCallId) serialized.tool_call_id = msg.toolCallId;
    if (msg.name) serialized.name = msg.name;
  } else if (
    msg.role === "assistant" &&
    msg.toolCalls &&
    msg.toolCalls.length > 0
  ) {
    serialized.tool_calls = msg.toolCalls;
    // OpenAI/OpenRouter accepts `content: null` when an assistant message only invokes tools
    if (!msg.content) {
      serialized.content = null;
    }
  }
  return serialized;
}

function extractMessageContent(
  rawContent:
    | string
    | Array<{ type?: string; text?: string }>
    | null
    | undefined,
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

async function readSafeUpstreamErrorMessage(
  response: Response,
): Promise<string> {
  try {
    const raw = await response.text();
    if (!raw) return "";
    try {
      const parsed = JSON.parse(raw) as {
        error?: { message?: string; code?: string | number };
        message?: string;
      };
      const detail = parsed?.error?.message ?? parsed?.message ?? "";
      return detail ? redactAiSecrets(detail, 180) : "";
    } catch {
      return redactAiSecrets(raw, 160);
    }
  } catch {
    return "";
  }
}

function classifyUpstreamHttpError(
  status: number,
  detail: string,
  retryAfterSeconds?: number,
): AiServiceError {
  const suffix = detail ? ` (${detail})` : "";
  switch (status) {
    case 401:
      return new AiServiceError({
        code: "AI_AUTH_ERROR",
        message: `AI provider authentication failed (HTTP 401)${suffix}`,
        upstreamStatus: 401,
      });
    case 402:
      return new AiServiceError({
        code: "AI_INSUFFICIENT_CREDITS",
        message: `AI provider credits or billing limit exhausted (HTTP 402)${suffix}`,
        upstreamStatus: 402,
      });
    case 403:
      return new AiServiceError({
        code: "AI_PROVIDER_FORBIDDEN",
        message: `AI provider denied access to the requested model/resource (HTTP 403)${suffix}`,
        upstreamStatus: 403,
      });
    case 404:
      return new AiServiceError({
        code: "AI_MODEL_NOT_FOUND",
        message: `Configured AI model was not found on provider (HTTP 404)${suffix}`,
        upstreamStatus: 404,
      });
    case 400:
      return new AiServiceError({
        code: "AI_BAD_REQUEST",
        message: `AI provider rejected request payload (HTTP 400)${suffix}`,
        upstreamStatus: 400,
      });
    case 429:
      return new AiServiceError({
        code: "AI_UPSTREAM_RATE_LIMITED",
        message: `AI upstream provider rate limit exceeded (HTTP 429)${suffix}`,
        upstreamStatus: 429,
        retryAfterSeconds,
      });
    default:
      return new AiServiceError({
        code: "AI_UPSTREAM_ERROR",
        message: `AI upstream provider returned HTTP ${status}${suffix}`,
        upstreamStatus: status,
      });
  }
}

function logServerAiDiagnostic(
  level: "warn" | "error",
  context: {
    feature: string;
    provider: string;
    model: string;
    code: AiErrorCode;
    upstreamStatus?: number;
    attempt?: number;
    detail?: string;
  },
): void {
  if (process.env.NODE_ENV === "test") {
    return;
  }
  const safeDetail = context.detail ? redactAiSecrets(context.detail, 180) : "";
  const msg = `[Dalilak AI] ${context.code} feature=${context.feature} provider=${context.provider} model=${context.model}${
    context.upstreamStatus ? ` http=${context.upstreamStatus}` : ""
  }${context.attempt !== undefined ? ` attempt=${context.attempt}` : ""}${
    safeDetail ? ` detail="${safeDetail}"` : ""
  }`;
  if (level === "warn") {
    console.warn(msg);
  } else {
    console.error(msg);
  }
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

function buildRequestAbortSignal(
  timeoutMs: number,
  externalSignal?: AbortSignal,
): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!externalSignal) {
    return timeoutSignal;
  }
  if (typeof AbortSignal.any === "function") {
    return AbortSignal.any([timeoutSignal, externalSignal]);
  }
  const controller = new AbortController();
  const abortBoth = () => controller.abort();
  if (timeoutSignal.aborted || externalSignal.aborted) {
    controller.abort();
    return controller.signal;
  }
  timeoutSignal.addEventListener("abort", abortBoth, { once: true });
  externalSignal.addEventListener("abort", abortBoth, { once: true });
  return controller.signal;
}

export function isAiProviderConfigured(): boolean {
  return isAiEnvConfigured();
}

/**
 * Low-level server-only OpenAI Chat Completions compatible client.
 * Works seamlessly with OpenRouter, OpenAI, Groq, Together, or any compatible proxy
 * controlled strictly via `AI_API_KEY`, `AI_BASE_URL`, and `AI_MODEL`.
 *
 * Resilience & Error Discipline:
 * - Non-retryable errors (`401`, `402`, `403`, `404`, unrecoverable `400`) fail fast
 *   with exact typed error codes and zero wasted retries.
 * - Capability downgrades on `HTTP 400` (`response_format`, `developer` role, `tools`)
 *   execute independently of `AI_MAX_RETRIES`.
 * - Transient failures (`429`, `500`, `502`, `503`, `504`, transient network errors)
 *   perform bounded retries strictly within the overall request deadline.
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
  const resolvedApiKey = options.apiKeyOverride?.trim() || runtime?.apiKey || "";
  if (!resolvedApiKey) {
    throw new AiServiceError({
      code: "AI_NOT_CONFIGURED",
      message: "AI provider credentials are not configured on the server.",
    });
  }

  const resolvedBaseUrl = (
    options.baseUrlOverride?.trim() ||
    runtime?.baseUrl ||
    "https://openrouter.ai/api/v1"
  ).replace(/\/+$/, "");
  const resolvedProviderName = resolvedBaseUrl.toLowerCase().includes("openrouter")
    ? "openrouter"
    : (runtime?.providerName ?? "openai-compatible");
  const model = options.modelOverride?.trim() || runtime?.model || "nvidia/nemotron-3.5-lightning:free";
  const perCallTimeoutMs = options.timeoutMs ?? runtime?.timeoutMs ?? 18_000;
  const maxRetries = runtime?.maxRetries ?? 1;
  const endpoint = `${resolvedBaseUrl}/chat/completions`;
  const startedAt = Date.now();
  // Cap total wall-clock budget across retries so calls never exceed client/serverless ceilings
  const overallDeadline =
    startedAt + Math.max(perCallTimeoutMs, Math.min(perCallTimeoutMs + 8_000, 28_000));

  const headers: Record<string, string> = {
    Authorization: `Bearer ${resolvedApiKey}`,
    "Content-Type": "application/json",
  };

  // Standard OpenRouter attribution headers (safely omitted for non-OpenRouter endpoints)
  if (resolvedProviderName === "openrouter") {
    headers["HTTP-Referer"] = runtime?.appReferer ?? "http://localhost:3000";
    headers["X-Title"] = runtime?.appTitle ?? "Dalilak";
  }

  const capabilities = resolveAiProviderCapabilities({
    providerName: resolvedProviderName,
    model,
  });

  const isFreeOpenRouterModel =
    resolvedProviderName === "openrouter" &&
    (model.trim().toLowerCase() === "openrouter/free" ||
      model.trim().toLowerCase().endsWith(":free"));

  const buildPayload = (
    includeResponseFormat: boolean,
    downgradeDeveloperRole: boolean,
    includeTools: boolean,
    includeReasoning: boolean,
  ) => ({
    model,
    messages: options.messages.map((m) =>
      serializeChatMessage(m, downgradeDeveloperRole),
    ),
    temperature: options.temperature ?? 0.2,
    max_tokens: options.maxTokens ?? 1100,
    ...(includeReasoning && isFreeOpenRouterModel
      ? { reasoning: { max_tokens: 192 } }
      : {}),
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
    ...(resolvedProviderName === "openrouter" && options.privacyRouting
      ? {
          provider: {
            ...(options.privacyRouting.dataCollection
              ? { data_collection: options.privacyRouting.dataCollection }
              : {}),
            ...(options.privacyRouting.zdr ? { zdr: true } : {}),
          },
        }
      : {}),
  });

  const requestedTools = Boolean(options.tools && options.tools.length > 0);
  let useResponseFormat =
    Boolean(options.jsonMode) && capabilities.supportsJsonObjectFormat;
  let downgradeDeveloperRole = capabilities.instructionRole !== "developer";
  let useTools = requestedTools && capabilities.supportsToolCalling;
  let useReasoning = isFreeOpenRouterModel;

  let transientAttempt = 0;
  let capabilityDowngradesUsed = 0;
  let lastError: AiServiceError | null = null;

  while (true) {
    const remainingBudgetMs = overallDeadline - Date.now();
    const effectiveTimeoutMs = Math.max(
      2_000,
      Math.min(perCallTimeoutMs, remainingBudgetMs),
    );

    try {
      if (options.signal?.aborted) {
        throw new AiServiceError({
          code: "AI_TIMEOUT",
          message: "AI request was cancelled by the caller.",
        });
      }

      const response = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(
          buildPayload(
            useResponseFormat,
            downgradeDeveloperRole,
            useTools,
            useReasoning,
          ),
        ),
        cache: "no-store",
        signal: buildRequestAbortSignal(effectiveTimeoutMs, options.signal),
      });

      const latencyMs = Math.max(1, Date.now() - startedAt);

      if (!response.ok) {
        // Feature-capability graceful degradation on HTTP 400 (independent of transient retries!):
        if (
          response.status === 400 &&
          capabilityDowngradesUsed < MAX_CAPABILITY_DOWNGRADES
        ) {
          if (useResponseFormat) {
            useResponseFormat = false;
            capabilityDowngradesUsed += 1;
            continue;
          }
          if (
            !downgradeDeveloperRole &&
            options.messages.some((m) => m.role === "developer")
          ) {
            downgradeDeveloperRole = true;
            capabilityDowngradesUsed += 1;
            continue;
          }
          if (useReasoning) {
            useReasoning = false;
            capabilityDowngradesUsed += 1;
            continue;
          }
          if (useTools) {
            useTools = false;
            capabilityDowngradesUsed += 1;
            continue;
          }
        }

        const retryAfterHeader = Number(response.headers.get("retry-after"));
        const retryAfterSeconds =
          Number.isFinite(retryAfterHeader) && retryAfterHeader > 0
            ? Math.min(120, Math.ceil(retryAfterHeader))
            : undefined;

        const detail = await readSafeUpstreamErrorMessage(response);
        lastError = classifyUpstreamHttpError(
          response.status,
          detail,
          retryAfterSeconds,
        );

        const isRetryable = RETRYABLE_HTTP_STATUSES.has(response.status);
        const canRetry =
          isRetryable &&
          transientAttempt < maxRetries &&
          overallDeadline - Date.now() > MIN_REMAINING_BUDGET_FOR_RETRY_MS;

        if (canRetry) {
          transientAttempt += 1;
          const backoffMs = retryAfterSeconds
            ? Math.min(MAX_RETRY_BACKOFF_MS, retryAfterSeconds * 1000)
            : Math.min(MAX_RETRY_BACKOFF_MS, 400 * transientAttempt);
          logServerAiDiagnostic("warn", {
            feature: options.feature,
            provider: resolvedProviderName,
            model,
            code: lastError.code,
            upstreamStatus: response.status,
            attempt: transientAttempt,
            detail,
          });
          await sleep(backoffMs);
          continue;
        }

        logServerAiDiagnostic("error", {
          feature: options.feature,
          provider: resolvedProviderName,
          model,
          code: lastError.code,
          upstreamStatus: response.status,
          attempt: transientAttempt,
          detail,
        });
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
        const numericCode = Number(payload.error.code);
        const errMsg = redactAiSecrets(
          payload.error.message || "AI upstream returned an error payload.",
        );
        const mapped = Number.isInteger(numericCode) && numericCode >= 400
          ? classifyUpstreamHttpError(numericCode, errMsg)
          : new AiServiceError({
              code: "AI_UPSTREAM_ERROR",
              message: errMsg,
            });
        logServerAiDiagnostic("error", {
          feature: options.feature,
          provider: resolvedProviderName,
          model,
          code: mapped.code,
          upstreamStatus: mapped.upstreamStatus,
          detail: errMsg,
        });
        throw mapped;
      }

      const firstChoice = payload.choices?.[0];
      const content = extractMessageContent(firstChoice?.message?.content).trim();
      const rawToolCalls = firstChoice?.message?.tool_calls;
      const toolCalls: AiToolCallRequest[] = Array.isArray(rawToolCalls)
        ? rawToolCalls
            .filter(
              (
                tc,
              ): tc is {
                id: string;
                type?: string;
                function: { name: string; arguments?: string };
              } => Boolean(tc?.id && tc?.function?.name),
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
      const providerReportedCost =
        typeof payload.usage?.cost === "number" &&
        Number.isFinite(payload.usage.cost) &&
        payload.usage.cost >= 0
          ? Number(payload.usage.cost.toFixed(6))
          : null;

      const usage: AiUsageMetrics = {
        promptTokens,
        completionTokens,
        totalTokens,
        estimatedCostUsd:
          providerReportedCost ??
          estimateTokenCostUsd(resolvedModel, promptTokens, completionTokens),
        latencyMs,
        model: resolvedModel,
        providerName: resolvedProviderName,
      };

      return {
        content,
        usage,
        finishReason: firstChoice?.finish_reason ?? null,
        ...(toolCalls.length > 0 ? { toolCalls } : {}),
        ...(requestedTools && !useTools ? { toolsDowngraded: true } : {}),
      };
    } catch (error) {
      if (error instanceof AiServiceError) {
        throw error;
      }

      const isTimeout =
        error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError");
      const causeCode =
        error instanceof Error &&
        typeof (error as Error & { cause?: { code?: unknown } }).cause?.code ===
          "string"
          ? String((error as Error & { cause?: { code?: unknown } }).cause?.code)
          : undefined;

      if (isTimeout) {
        lastError = new AiServiceError({
          code: "AI_TIMEOUT",
          message: `AI request exceeded timeout (${effectiveTimeoutMs}ms).`,
        });
      } else {
        lastError = new AiServiceError({
          code: "AI_NETWORK_ERROR",
          message: causeCode
            ? `Failed to reach the AI provider over the network (${causeCode}).`
            : "Failed to reach the AI provider over the network.",
        });
      }

      const canRetry =
        transientAttempt < maxRetries &&
        overallDeadline - Date.now() > MIN_REMAINING_BUDGET_FOR_RETRY_MS;

      if (canRetry) {
        transientAttempt += 1;
        logServerAiDiagnostic("warn", {
          feature: options.feature,
          provider: resolvedProviderName,
          model,
          code: lastError.code,
          attempt: transientAttempt,
          detail: causeCode ?? (error instanceof Error ? error.name : undefined),
        });
        await sleep(Math.min(MAX_RETRY_BACKOFF_MS, 350 * transientAttempt));
        continue;
      }

      logServerAiDiagnostic("error", {
        feature: options.feature,
        provider: resolvedProviderName,
        model,
        code: lastError.code,
        attempt: transientAttempt,
        detail: causeCode ?? (error instanceof Error ? error.name : undefined),
      });
      throw lastError;
    }
  }
}

interface OpenAiChatStreamChunk {
  model?: string;
  choices?: Array<{
    finish_reason?: string | null;
    delta?: {
      content?: string | Array<{ type?: string; text?: string }> | null;
      tool_calls?: Array<{
        index?: number;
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
    cost?: number;
  };
  error?: {
    message?: string;
    code?: string | number;
    type?: string;
  };
}

export interface AiStreamCompletionOptions extends AiCompletionOptions {
  /** Invoked immediately as each text token/chunk arrives from the upstream SSE stream. */
  onTextDelta?: (delta: string) => void;
}

/**
 * Streaming OpenAI/OpenRouter Chat Completions client (`stream: true`).
 * Emits text deltas in real time via `onTextDelta` while cleanly accumulating
 * native `tool_calls`, `finish_reason`, and trailing `usage`/`cost` telemetry.
 *
 * Resilience & Safety:
 * - Never retries after text deltas have already been emitted to the caller.
 * - Gracefully downgrades `stream_options`, `developer` role, and `tools` on HTTP 400.
 * - Falls back seamlessly to standard JSON parsing if an upstream/proxy returns non-SSE JSON.
 */
export async function streamOpenAiCompatibleChat(
  options: AiStreamCompletionOptions,
): Promise<AiRawCompletionResult> {
  if (typeof window !== "undefined") {
    throw new Error(
      "Security Violation: streamOpenAiCompatibleChat() cannot be executed in browser code.",
    );
  }

  const runtime = getAiRuntimeEnv();
  const resolvedApiKey = options.apiKeyOverride?.trim() || runtime?.apiKey || "";
  if (!resolvedApiKey) {
    throw new AiServiceError({
      code: "AI_NOT_CONFIGURED",
      message: "AI provider credentials are not configured on the server.",
    });
  }

  const resolvedBaseUrl = (
    options.baseUrlOverride?.trim() ||
    runtime?.baseUrl ||
    "https://openrouter.ai/api/v1"
  ).replace(/\/+$/, "");
  const resolvedProviderName = resolvedBaseUrl.toLowerCase().includes("openrouter")
    ? "openrouter"
    : (runtime?.providerName ?? "openai-compatible");
  const model =
    options.modelOverride?.trim() || runtime?.model || "nvidia/nemotron-3.5-lightning:free";
  const perCallTimeoutMs = Math.max(
    options.timeoutMs ?? runtime?.timeoutMs ?? 18_000,
    24_000,
  );
  const maxRetries = runtime?.maxRetries ?? 1;
  const endpoint = `${resolvedBaseUrl}/chat/completions`;
  const startedAt = Date.now();
  const overallDeadline =
    startedAt + Math.max(perCallTimeoutMs, Math.min(perCallTimeoutMs + 10_000, 38_000));

  const headers: Record<string, string> = {
    Authorization: `Bearer ${resolvedApiKey}`,
    "Content-Type": "application/json",
    Accept: "text/event-stream, application/json",
  };

  if (resolvedProviderName === "openrouter") {
    headers["HTTP-Referer"] = runtime?.appReferer ?? "http://localhost:3000";
    headers["X-Title"] = runtime?.appTitle ?? "Dalilak";
  }

  const capabilities = resolveAiProviderCapabilities({
    providerName: resolvedProviderName,
    model,
  });

  const isFreeOpenRouterModel =
    resolvedProviderName === "openrouter" &&
    (model.trim().toLowerCase() === "openrouter/free" ||
      model.trim().toLowerCase().endsWith(":free"));
  const requestedTools = Boolean(options.tools && options.tools.length > 0);
  let useStreamOptions = true;
  let downgradeDeveloperRole = capabilities.instructionRole !== "developer";
  let useTools = requestedTools && capabilities.supportsToolCalling;
  let useReasoning = isFreeOpenRouterModel;

  const buildPayload = () => ({
    model,
    messages: options.messages.map((m) =>
      serializeChatMessage(m, downgradeDeveloperRole),
    ),
    temperature: options.temperature ?? 0.2,
    max_tokens: options.maxTokens ?? 1100,
    stream: true,
    ...(useReasoning && isFreeOpenRouterModel
      ? { reasoning: { max_tokens: 192 } }
      : {}),
    ...(useStreamOptions ? { stream_options: { include_usage: true } } : {}),
    ...(useTools &&
    options.tools &&
    options.tools.length > 0 &&
    capabilities.supportsToolCalling
      ? {
          tools: options.tools,
          ...(options.toolChoice ? { tool_choice: options.toolChoice } : {}),
        }
      : {}),
    ...(resolvedProviderName === "openrouter" && options.privacyRouting
      ? {
          provider: {
            ...(options.privacyRouting.dataCollection
              ? { data_collection: options.privacyRouting.dataCollection }
              : {}),
            ...(options.privacyRouting.zdr ? { zdr: true } : {}),
          },
        }
      : {}),
  });

  let transientAttempt = 0;
  let capabilityDowngradesUsed = 0;
  let lastError: AiServiceError | null = null;

  while (true) {
    const remainingBudgetMs = overallDeadline - Date.now();
    const effectiveTimeoutMs = Math.max(
      2_500,
      Math.min(perCallTimeoutMs, remainingBudgetMs),
    );
    let emittedAnyDelta = false;

    try {
      if (options.signal?.aborted) {
        throw new AiServiceError({
          code: "AI_TIMEOUT",
          message: "AI stream request was cancelled by the caller.",
        });
      }

      const response = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(buildPayload()),
        cache: "no-store",
        signal: buildRequestAbortSignal(effectiveTimeoutMs, options.signal),
      });

      if (!response.ok) {
        if (
          response.status === 400 &&
          capabilityDowngradesUsed < MAX_CAPABILITY_DOWNGRADES
        ) {
          if (useStreamOptions) {
            useStreamOptions = false;
            capabilityDowngradesUsed += 1;
            continue;
          }
          if (
            !downgradeDeveloperRole &&
            options.messages.some((m) => m.role === "developer")
          ) {
            downgradeDeveloperRole = true;
            capabilityDowngradesUsed += 1;
            continue;
          }
          if (useReasoning) {
            useReasoning = false;
            capabilityDowngradesUsed += 1;
            continue;
          }
          if (useTools) {
            useTools = false;
            capabilityDowngradesUsed += 1;
            continue;
          }
        }

        const retryAfterHeader = Number(response.headers.get("retry-after"));
        const retryAfterSeconds =
          Number.isFinite(retryAfterHeader) && retryAfterHeader > 0
            ? Math.min(120, Math.ceil(retryAfterHeader))
            : undefined;
        const detail = await readSafeUpstreamErrorMessage(response);
        lastError = classifyUpstreamHttpError(
          response.status,
          detail,
          retryAfterSeconds,
        );

        const isRetryable = RETRYABLE_HTTP_STATUSES.has(response.status);
        const canRetry =
          isRetryable &&
          transientAttempt < maxRetries &&
          overallDeadline - Date.now() > MIN_REMAINING_BUDGET_FOR_RETRY_MS;

        if (canRetry) {
          transientAttempt += 1;
          const backoffMs = retryAfterSeconds
            ? Math.min(MAX_RETRY_BACKOFF_MS, retryAfterSeconds * 1000)
            : Math.min(MAX_RETRY_BACKOFF_MS, 400 * transientAttempt);
          logServerAiDiagnostic("warn", {
            feature: options.feature,
            provider: resolvedProviderName,
            model,
            code: lastError.code,
            upstreamStatus: response.status,
            attempt: transientAttempt,
            detail,
          });
          await sleep(backoffMs);
          continue;
        }

        logServerAiDiagnostic("error", {
          feature: options.feature,
          provider: resolvedProviderName,
          model,
          code: lastError.code,
          upstreamStatus: response.status,
          attempt: transientAttempt,
          detail,
        });
        throw lastError;
      }

      const contentType = (
        response.headers.get("content-type") ?? ""
      ).toLowerCase();

      // Seamless fallback if an upstream or test mock returns standard JSON instead of SSE
      if (!contentType.includes("text/event-stream") || !response.body) {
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
          const numericCode = Number(payload.error.code);
          const errMsg = redactAiSecrets(
            payload.error.message || "AI upstream returned an error payload.",
          );
          throw Number.isInteger(numericCode) && numericCode >= 400
            ? classifyUpstreamHttpError(numericCode, errMsg)
            : new AiServiceError({ code: "AI_UPSTREAM_ERROR", message: errMsg });
        }

        const firstChoice = payload.choices?.[0];
        const content = extractMessageContent(firstChoice?.message?.content).trim();
        const rawToolCalls = firstChoice?.message?.tool_calls;
        const toolCalls: AiToolCallRequest[] = Array.isArray(rawToolCalls)
          ? rawToolCalls
              .filter(
                (
                  tc,
                ): tc is {
                  id: string;
                  type?: string;
                  function: { name: string; arguments?: string };
                } => Boolean(tc?.id && tc?.function?.name),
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

        if (content && toolCalls.length === 0) {
          options.onTextDelta?.(content);
        }

        const latencyMs = Math.max(1, Date.now() - startedAt);
        const resolvedModel = payload.model?.trim() || model;
        const promptTokens = Number(payload.usage?.prompt_tokens ?? 0) || 0;
        const completionTokens =
          Number(payload.usage?.completion_tokens ?? 0) || 0;
        const totalTokens =
          Number(payload.usage?.total_tokens ?? 0) ||
          promptTokens + completionTokens;
        const providerReportedCost =
          typeof payload.usage?.cost === "number" &&
          Number.isFinite(payload.usage.cost) &&
          payload.usage.cost >= 0
            ? Number(payload.usage.cost.toFixed(6))
            : null;

        return {
          content,
          usage: {
            promptTokens,
            completionTokens,
            totalTokens,
            estimatedCostUsd:
              providerReportedCost ??
              estimateTokenCostUsd(resolvedModel, promptTokens, completionTokens),
            latencyMs,
            model: resolvedModel,
            providerName: resolvedProviderName,
          },
          finishReason: firstChoice?.finish_reason ?? null,
          ...(toolCalls.length > 0 ? { toolCalls } : {}),
          ...(requestedTools && !useTools ? { toolsDowngraded: true } : {}),
        };
      }

      // Parse true OpenRouter / OpenAI Server-Sent Events (SSE) incrementally
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = "";
      let contentBuffer = "";
      let finishReason: string | null = null;
      let resolvedModel = model;
      let promptTokens = 0;
      let completionTokens = 0;
      let totalTokens = 0;
      let providerReportedCost: number | null = null;

      const toolCallsByIndex = new Map<
        number,
        { id: string; name: string; arguments: string }
      >();

      const processSseLine = (rawLine: string) => {
        const trimmed = rawLine.trim();
        if (!trimmed || trimmed.startsWith(":")) {
          return;
        }
        if (!trimmed.startsWith("data:")) {
          return;
        }
        const dataStr = trimmed.slice(5).trim();
        if (!dataStr || dataStr === "[DONE]") {
          return;
        }

        let chunk: OpenAiChatStreamChunk;
        try {
          chunk = JSON.parse(dataStr) as OpenAiChatStreamChunk;
        } catch {
          return;
        }

        if (chunk.error) {
          const numericCode = Number(chunk.error.code);
          const errMsg = redactAiSecrets(
            chunk.error.message || "AI upstream stream emitted an error.",
          );
          throw Number.isInteger(numericCode) && numericCode >= 400
            ? classifyUpstreamHttpError(numericCode, errMsg)
            : new AiServiceError({ code: "AI_UPSTREAM_ERROR", message: errMsg });
        }

        if (chunk.model?.trim()) {
          resolvedModel = chunk.model.trim();
        }

        if (chunk.usage) {
          if (Number.isFinite(chunk.usage.prompt_tokens)) {
            promptTokens = Number(chunk.usage.prompt_tokens) || promptTokens;
          }
          if (Number.isFinite(chunk.usage.completion_tokens)) {
            completionTokens =
              Number(chunk.usage.completion_tokens) || completionTokens;
          }
          if (Number.isFinite(chunk.usage.total_tokens)) {
            totalTokens = Number(chunk.usage.total_tokens) || totalTokens;
          }
          if (
            typeof chunk.usage.cost === "number" &&
            Number.isFinite(chunk.usage.cost) &&
            chunk.usage.cost >= 0
          ) {
            providerReportedCost = Number(chunk.usage.cost.toFixed(6));
          }
        }

        const firstChoice = chunk.choices?.[0];
        if (!firstChoice) return;

        if (firstChoice.finish_reason) {
          finishReason = firstChoice.finish_reason;
        }

        const delta = firstChoice.delta;
        if (!delta) return;

        if (Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0) {
          for (const tcDelta of delta.tool_calls) {
            const idx = typeof tcDelta.index === "number" ? tcDelta.index : 0;
            const existing = toolCallsByIndex.get(idx) ?? {
              id: "",
              name: "",
              arguments: "",
            };
            if (tcDelta.id) existing.id = tcDelta.id;
            if (tcDelta.function?.name) {
              existing.name += tcDelta.function.name;
            }
            if (tcDelta.function?.arguments) {
              existing.arguments += tcDelta.function.arguments;
            }
            toolCallsByIndex.set(idx, existing);
          }
        }

        const deltaText =
          typeof delta.content === "string"
            ? delta.content
            : Array.isArray(delta.content)
              ? delta.content
                  .map((p) => (typeof p?.text === "string" ? p.text : ""))
                  .join("")
              : "";

        if (deltaText) {
          contentBuffer += deltaText;
          if (toolCallsByIndex.size === 0) {
            emittedAnyDelta = true;
            options.onTextDelta?.(deltaText);
          }
        }
      };

      const MAX_SSE_BUFFER_CHARS = 256_000;
      const MAX_CONTENT_BUFFER_CHARS = 128_000;

      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          sseBuffer += decoder.decode(value, { stream: true });
          if (sseBuffer.length > MAX_SSE_BUFFER_CHARS) {
            throw new AiServiceError({
              code: "AI_UPSTREAM_ERROR",
              message: "Upstream SSE buffer exceeded safety limit.",
            });
          }
          let newlineIdx = sseBuffer.indexOf("\n");
          while (newlineIdx !== -1) {
            const line = sseBuffer.slice(0, newlineIdx);
            sseBuffer = sseBuffer.slice(newlineIdx + 1);
            processSseLine(line);
            if (contentBuffer.length > MAX_CONTENT_BUFFER_CHARS) {
              throw new AiServiceError({
                code: "AI_UPSTREAM_ERROR",
                message: "Upstream streamed response exceeded safety limit.",
              });
            }
            newlineIdx = sseBuffer.indexOf("\n");
          }
        }

        sseBuffer += decoder.decode();
        if (sseBuffer.trim()) {
          for (const remLine of sseBuffer.split("\n")) {
            processSseLine(remLine);
          }
        }
      } finally {
        await reader.cancel().catch(() => {});
        try {
          reader.releaseLock();
        } catch {
          // Reader already released
        }
      }

      const content = contentBuffer.trim();
      const toolCalls: AiToolCallRequest[] = Array.from(
        toolCallsByIndex.entries(),
      )
        .sort(([a], [b]) => a - b)
        .filter(([, tc]) => Boolean(tc.name))
        .map(([idx, tc]) => ({
          id: tc.id || `call_stream_${idx}`,
          type: "function" as const,
          function: {
            name: tc.name,
            arguments: tc.arguments || "{}",
          },
        }));

      if (!content && toolCalls.length === 0) {
        throw new AiServiceError({
          code: "AI_INVALID_JSON",
          message: "AI upstream stream returned an empty completion.",
        });
      }

      const latencyMs = Math.max(1, Date.now() - startedAt);
      if (promptTokens === 0 && completionTokens === 0 && totalTokens === 0) {
        const inputChars = options.messages.reduce(
          (sum, m) => sum + (m.content?.length ?? 0),
          0,
        );
        promptTokens = Math.max(1, Math.ceil(inputChars / 4));
        completionTokens = Math.max(
          1,
          Math.ceil(
            (content.length +
              toolCalls.reduce(
                (s, tc) =>
                  s + tc.function.name.length + tc.function.arguments.length,
                0,
              )) /
              4,
          ),
        );
        totalTokens = promptTokens + completionTokens;
      } else if (totalTokens === 0) {
        totalTokens = promptTokens + completionTokens;
      }

      return {
        content,
        usage: {
          promptTokens,
          completionTokens,
          totalTokens,
          estimatedCostUsd:
            providerReportedCost ??
            estimateTokenCostUsd(resolvedModel, promptTokens, completionTokens),
          latencyMs,
          model: resolvedModel,
          providerName: resolvedProviderName,
        },
        finishReason,
        ...(toolCalls.length > 0 ? { toolCalls } : {}),
        ...(requestedTools && !useTools ? { toolsDowngraded: true } : {}),
      };
    } catch (error) {
      if (error instanceof AiServiceError) {
        throw error;
      }

      const isTimeout =
        error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError");
      const causeCode =
        error instanceof Error &&
        typeof (error as Error & { cause?: { code?: unknown } }).cause?.code ===
          "string"
          ? String((error as Error & { cause?: { code?: unknown } }).cause?.code)
          : undefined;

      lastError = isTimeout
        ? new AiServiceError({
            code: "AI_TIMEOUT",
            message: `AI stream exceeded timeout (${effectiveTimeoutMs}ms).`,
          })
        : new AiServiceError({
            code: "AI_NETWORK_ERROR",
            message: causeCode
              ? `Failed to reach the AI provider stream (${causeCode}).`
              : "Failed to reach the AI provider stream.",
          });

      // Never retry if caller cancelled or if partial tokens were already streamed!
      const canRetry =
        !options.signal?.aborted &&
        !emittedAnyDelta &&
        transientAttempt < maxRetries &&
        overallDeadline - Date.now() > MIN_REMAINING_BUDGET_FOR_RETRY_MS;

      if (canRetry) {
        transientAttempt += 1;
        logServerAiDiagnostic("warn", {
          feature: options.feature,
          provider: resolvedProviderName,
          model,
          code: lastError.code,
          attempt: transientAttempt,
          detail: causeCode ?? (error instanceof Error ? error.name : undefined),
        });
        await sleep(Math.min(MAX_RETRY_BACKOFF_MS, 350 * transientAttempt));
        continue;
      }

      logServerAiDiagnostic("error", {
        feature: options.feature,
        provider: resolvedProviderName,
        model,
        code: lastError.code,
        attempt: transientAttempt,
        detail: causeCode ?? (error instanceof Error ? error.name : undefined),
      });
      throw lastError;
    }
  }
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
    const issuePreview = validated.error.issues
      .slice(0, 3)
      .map((i) => `${i.path.join(".") || "root"}:${i.code}`)
      .join(", ");
    logServerAiDiagnostic("error", {
      feature: options.feature,
      provider: raw.usage.providerName,
      model: raw.usage.model,
      code: "AI_SCHEMA_VALIDATION_FAILED",
      detail: issuePreview,
    });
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

/**
 * Safe server-only connectivity check verifying live OpenRouter / OpenAI-compatible
 * credentials and model response without ever exposing secrets.
 */
export async function verifyAiProviderConnection(): Promise<
  | { ok: true; providerName: string; model: string; latencyMs: number }
  | { ok: false; code: AiErrorCode; upstreamStatus?: number }
> {
  const runtime = getAiRuntimeEnv();
  if (!runtime) {
    return { ok: false, code: "AI_NOT_CONFIGURED" };
  }

  try {
    const res = await callOpenAiCompatibleChat({
      feature: "customer_chat",
      messages: [
        { role: "system", content: "Reply with OK." },
        { role: "user", content: "ping" },
      ],
      temperature: 0,
      maxTokens: 8,
      timeoutMs: 10_000,
    });
    return {
      ok: true,
      providerName: res.usage.providerName,
      model: res.usage.model,
      latencyMs: res.usage.latencyMs,
    };
  } catch (err) {
    if (err instanceof AiServiceError) {
      return {
        ok: false,
        code: err.code,
        upstreamStatus: err.upstreamStatus,
      };
    }
    return { ok: false, code: "AI_UPSTREAM_ERROR" };
  }
}
