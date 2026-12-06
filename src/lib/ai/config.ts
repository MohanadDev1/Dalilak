import type { AiFeatureName } from "./types";

/**
 * Input length limits enforced server-side across all AI endpoints
 * to prevent token-exhaustion abuse and runaway prompt costs.
 */
export const AI_INPUT_LIMITS = {
  maxServicePromptChars: 1200,
  maxServiceTitleChars: 200,
  maxServiceDescriptionChars: 3000,
  maxProfileBioChars: 2500,
  maxCustomerInquiryChars: 1500,
  maxChatMessageChars: 800,
  maxConversationHistoryTurns: 12,
} as const;

/**
 * Per-feature rate-limit policies (evaluated via Upstash Redis or bounded memory fallback).
 */
export interface AiFeatureRateLimitPolicy {
  limit: number;
  windowSeconds: number;
  guestLimit: number;
}

export const AI_RATE_LIMIT_POLICIES: Readonly<
  Record<AiFeatureName, AiFeatureRateLimitPolicy>
> = {
  service_draft: { limit: 20, windowSeconds: 600, guestLimit: 0 },
  category_check: { limit: 40, windowSeconds: 600, guestLimit: 0 },
  description_refine: { limit: 35, windowSeconds: 600, guestLimit: 0 },
  profile_improve: { limit: 20, windowSeconds: 600, guestLimit: 0 },
  reply_suggest: { limit: 30, windowSeconds: 600, guestLimit: 0 },
  customer_chat: { limit: 60, windowSeconds: 600, guestLimit: 40 },
  recommendation_rerank: { limit: 40, windowSeconds: 600, guestLimit: 20 },
  identity_document_screening: { limit: 10, windowSeconds: 3600, guestLimit: 0 },
} as const;

/**
 * Conservative USD per 1,000,000 tokens pricing estimates for cost monitoring.
 * Used solely for approximate operational visibility in `public.ai_usage_logs`.
 */
interface ModelPricingPerMillion {
  inputUsd: number;
  outputUsd: number;
}

const MODEL_PRICING_TABLE: Readonly<Record<string, ModelPricingPerMillion>> = {
  "openrouter/free": { inputUsd: 0, outputUsd: 0 },
  "openai/gpt-4o-mini": { inputUsd: 0.15, outputUsd: 0.6 },
  "gpt-4o-mini": { inputUsd: 0.15, outputUsd: 0.6 },
  "openai/gpt-4.1-mini": { inputUsd: 0.4, outputUsd: 1.6 },
  "gpt-4.1-mini": { inputUsd: 0.4, outputUsd: 1.6 },
  "openai/gpt-4.1-nano": { inputUsd: 0.1, outputUsd: 0.4 },
  "google/gemini-2.0-flash-001": { inputUsd: 0.1, outputUsd: 0.4 },
  "google/gemini-2.5-flash": { inputUsd: 0.15, outputUsd: 0.6 },
  "anthropic/claude-3.5-haiku": { inputUsd: 0.8, outputUsd: 4.0 },
  "meta-llama/llama-3.3-70b-instruct": { inputUsd: 0.25, outputUsd: 0.4 },
};

const DEFAULT_MODEL_PRICING: ModelPricingPerMillion = {
  inputUsd: 0.25,
  outputUsd: 1.0,
};

/**
 * Estimates approximate USD cost for an LLM call from prompt & completion tokens.
 */
export function estimateTokenCostUsd(
  model: string,
  promptTokens: number,
  completionTokens: number,
): number {
  const safePrompt = Number.isFinite(promptTokens) && promptTokens > 0 ? promptTokens : 0;
  const safeCompletion =
    Number.isFinite(completionTokens) && completionTokens > 0 ? completionTokens : 0;

  const normalizedModel = model.trim().toLowerCase();
  if (normalizedModel === "openrouter/free" || normalizedModel.endsWith(":free")) {
    return 0;
  }
  const pricing =
    MODEL_PRICING_TABLE[normalizedModel] ??
    Object.entries(MODEL_PRICING_TABLE).find(([key]) =>
      normalizedModel.includes(key),
    )?.[1] ??
    DEFAULT_MODEL_PRICING;

  const cost =
    (safePrompt / 1_000_000) * pricing.inputUsd +
    (safeCompletion / 1_000_000) * pricing.outputUsd;

  return Math.round(cost * 1_000_000) / 1_000_000;
}
