import type { Locale } from "@/types";

export type AiFeatureName =
  | "service_draft"
  | "category_check"
  | "description_refine"
  | "profile_improve"
  | "reply_suggest"
  | "customer_chat"
  | "recommendation_rerank";

export type AiActorScope = "guest" | "customer" | "provider" | "admin";

export type AiCallStatus =
  | "success"
  | "fallback"
  | "rate_limited"
  | "timeout"
  | "error"
  | "invalid_output";

export type AiErrorCode =
  | "AI_NOT_CONFIGURED"
  | "AI_UNAUTHORIZED"
  | "AI_FORBIDDEN"
  | "AI_RATE_LIMITED"
  | "AI_BUDGET_EXCEEDED"
  | "AI_INPUT_TOO_LONG"
  | "AI_INVALID_INPUT"
  | "AI_PROMPT_INJECTION_BLOCKED"
  | "AI_TIMEOUT"
  | "AI_NETWORK_ERROR"
  | "AI_UPSTREAM_RATE_LIMITED"
  | "AI_UPSTREAM_ERROR"
  | "AI_INVALID_JSON"
  | "AI_SCHEMA_VALIDATION_FAILED";

export interface AiChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface AiUsageMetrics {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  latencyMs: number;
  model: string;
  providerName: string;
}

export interface AiCompletionOptions {
  feature: AiFeatureName;
  messages: readonly AiChatMessage[];
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  locale?: Locale;
  timeoutMs?: number;
  /** Optional model override (defaults to `AI_MODEL` env variable). */
  modelOverride?: string;
}

export interface AiRawCompletionResult {
  content: string;
  usage: AiUsageMetrics;
  finishReason: string | null;
}

export interface AiStructuredCompletionResult<T> {
  data: T;
  usage: AiUsageMetrics;
  finishReason: string | null;
}

export interface AiClientErrorPayload {
  code: AiErrorCode;
  message: string;
  retryAfterSeconds?: number;
}
