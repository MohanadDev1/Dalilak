export {
  AI_INPUT_LIMITS,
  AI_RATE_LIMIT_POLICIES,
  estimateTokenCostUsd,
  type AiFeatureRateLimitPolicy,
} from "./config";

export {
  AI_CORE_SECURITY_SYSTEM_PREAMBLE,
  AI_JSON_OUTPUT_SECURITY_RULE,
  detectPromptInjection,
  redactAiSecrets,
  sanitizeAiUserInput,
  wrapUntrustedUserContent,
  type PromptInjectionCheckResult,
} from "./security";

export {
  AiServiceError,
  callOpenAiCompatibleChat,
  callStructuredAi,
  extractJsonFromAiOutput,
  isAiProviderConfigured,
  mapAiErrorCodeToStatus,
  streamOpenAiCompatibleChat,
  verifyAiProviderConnection,
  type AiStreamCompletionOptions,
} from "./client";

export {
  buildAiRateLimitHeaders,
  checkAiFeatureRateLimit,
  type CheckAiRateLimitInput,
} from "./rate-limit";

export {
  buildDalilakAiRequestMessages,
  DALILAK_MASTER_SYSTEM_INSTRUCTIONS,
  DALILAK_SYSTEM_INSTRUCTIONS_HASH,
  DALILAK_SYSTEM_INSTRUCTIONS_RELEASE_DATE,
  DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
  resolveAiProviderCapabilities,
  type BuildDalilakRequestMessagesInput,
  type DalilakPromptMode,
  type ToolOutputMessageInput,
} from "./system-instructions";

export type {
  AiActorScope,
  AiCallStatus,
  AiChatMessage,
  AiChatMessageRole,
  AiClientErrorPayload,
  AiCompletionOptions,
  AiErrorCode,
  AiFeatureName,
  AiProviderCapabilities,
  AiRawCompletionResult,
  AiStructuredCompletionResult,
  AiToolCallRequest,
  AiToolFunctionDefinition,
  AiTurnDiagnostics,
  AiUsageMetrics,
} from "./types";
