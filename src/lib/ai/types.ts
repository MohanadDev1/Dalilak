import type { Locale } from "@/types";

export type AiFeatureName =
  | "service_draft"
  | "category_check"
  | "description_refine"
  | "profile_improve"
  | "reply_suggest"
  | "customer_chat"
  | "recommendation_rerank"
  | "identity_document_screening";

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
  | "AI_AUTH_ERROR"
  | "AI_INSUFFICIENT_CREDITS"
  | "AI_PROVIDER_FORBIDDEN"
  | "AI_MODEL_NOT_FOUND"
  | "AI_BAD_REQUEST"
  | "AI_RATE_LIMITED"
  | "AI_BUDGET_EXCEEDED"
  | "AI_INPUT_TOO_LONG"
  | "AI_INVALID_INPUT"
  | "AI_PROMPT_INJECTION_BLOCKED"
  | "AI_TIMEOUT"
  | "AI_NETWORK_ERROR"
  | "AI_UPSTREAM_RATE_LIMITED"
  | "AI_UPSTREAM_ERROR"
  | "AI_TOOL_EXECUTION_ERROR"
  | "AI_DATABASE_ERROR"
  | "AI_INVALID_JSON"
  | "AI_SCHEMA_VALIDATION_FAILED";

export type AiChatMessageRole =
  | "system"
  | "developer"
  | "user"
  | "assistant"
  | "tool";

export interface AiToolCallRequest {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

export interface AiToolFunctionDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export type AiMessageContentPart =
  | { type: "text"; text: string }
  | {
      type: "image_url";
      image_url: {
        url: string;
        detail?: "low" | "high" | "auto";
      };
    };

export interface AiChatMessage {
  role: AiChatMessageRole;
  content: string;
  /** Optional multimodal content parts (text + image_url) for vision-capable models. */
  contentParts?: readonly AiMessageContentPart[];
  /** Optional tool/function name (required for `role: "tool"` on OpenAI-compatible APIs). */
  name?: string;
  /** Tool call identifier linking a `role: "tool"` output to its assistant tool_call. */
  toolCallId?: string;
  /** Optional tool calls requested by an assistant message. */
  toolCalls?: readonly AiToolCallRequest[];
}

export interface AiProviderCapabilities {
  providerName: string;
  model: string;
  instructionRole: "system" | "developer";
  supportsJsonObjectFormat: boolean;
  supportsToolCalling: boolean;
  supportsToolRole: boolean;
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
  /** Optional dedicated base URL override (e.g., separate privacy-approved vision endpoint). */
  baseUrlOverride?: string;
  /** Optional dedicated API key override (server-only, never exposed). */
  apiKeyOverride?: string;
  /** Optional OpenRouter privacy-preserving routing directives (ZDR / deny data collection). */
  privacyRouting?: {
    dataCollection?: "deny";
    zdr?: boolean;
  };
  /** Optional OpenAI-compatible function tool definitions (only sent when model supports tools). */
  tools?: readonly AiToolFunctionDefinition[];
  toolChoice?: "auto" | "none" | { type: "function"; function: { name: string } };
  /** Version tag of the centralized system instructions used for traceability/testing. */
  instructionsVersion?: string;
  /** Optional external abort signal for client-initiated request cancellation. */
  signal?: AbortSignal;
}

export interface AiRawCompletionResult {
  content: string;
  usage: AiUsageMetrics;
  finishReason: string | null;
  toolCalls?: readonly AiToolCallRequest[];
  /** True when caller supplied `tools` but model capability or HTTP 400 downgraded native tools. */
  toolsDowngraded?: boolean;
}

export interface AiTurnDiagnostics {
  requestId: string;
  model: string;
  providerName: string;
  responseSource:
    | "openrouter_llm"
    | "openai_compatible_llm"
    | "deterministic_ui_action";
  llmStatus: "success" | "timeout" | "rate_limited" | "error" | "not_called";
  latencyMs: number;
  toolsInvoked: string[];
  toolStatus: "not_needed" | "success" | "empty_results" | "tool_error";
  candidatesCount: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  failureCategory: string | null;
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
