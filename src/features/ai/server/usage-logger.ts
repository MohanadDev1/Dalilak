import "server-only";

import type {
  AiActorScope,
  AiCallStatus,
  AiFeatureName,
  AiUsageMetrics,
} from "@/lib/ai";
import { redactAiSecrets } from "@/lib/ai";
import { getAiRuntimeEnv, isSupabaseConfigured } from "@/lib/env";
import {
  createSupabaseAdminClient,
  isSupabaseAdminConfigured,
} from "@/lib/supabase/admin";
import type { Json, Locale } from "@/types";

export interface RecordAiUsageInput {
  userId?: string | null;
  actorScope: AiActorScope;
  feature: AiFeatureName;
  status: AiCallStatus;
  locale: Locale;
  usage?: Partial<AiUsageMetrics> | null;
  metadata?: Record<string, string | number | boolean | null>;
}

/**
 * Safely persists scrubbed AI usage & cost telemetry to `public.ai_usage_logs`.
 *
 * Security & Resilience:
 * - Never logs API keys, user prompts, emails, phones, or PII.
 * - Never throws or breaks the primary user experience if logging fails or if
 *   migration `048` has not yet been applied in a local sandbox.
 */
export async function recordAiUsageLog(
  input: RecordAiUsageInput,
): Promise<void> {
  if (!isSupabaseConfigured()) {
    return;
  }

  // Free-plan storage optimization: skip persisting zero-token local fallback
  // turns so Supabase storage stays completely untouched when no external LLM
  // call was made.
  const hasRealTokenOrCostUsage =
    (input.usage?.totalTokens ?? 0) > 0 ||
    (input.usage?.estimatedCostUsd ?? 0) > 0;
  if (input.status === "fallback" && !hasRealTokenOrCostUsage) {
    return;
  }

  const runtime = getAiRuntimeEnv();
  const model = redactAiSecrets(
    input.usage?.model ?? runtime?.model ?? "deterministic-fallback",
    100,
  );
  const providerName = redactAiSecrets(
    input.usage?.providerName ?? runtime?.providerName ?? "local-fallback",
    64,
  );

  const safeMetadata: Record<string, Json> = {};
  if (input.metadata) {
    for (const [k, v] of Object.entries(input.metadata)) {
      if (typeof v === "string") {
        safeMetadata[k] = redactAiSecrets(v, 120);
      } else if (typeof v === "number" || typeof v === "boolean" || v === null) {
        safeMetadata[k] = v;
      }
    }
  }

  const row = {
    user_id: input.userId ?? null,
    actor_scope: input.actorScope,
    feature: input.feature,
    model,
    provider_name: providerName,
    status: input.status,
    prompt_tokens: Math.max(0, Math.trunc(input.usage?.promptTokens ?? 0)),
    completion_tokens: Math.max(0, Math.trunc(input.usage?.completionTokens ?? 0)),
    total_tokens: Math.max(0, Math.trunc(input.usage?.totalTokens ?? 0)),
    estimated_cost_usd: Math.max(0, Number(input.usage?.estimatedCostUsd ?? 0)),
    latency_ms: Math.max(0, Math.trunc(input.usage?.latencyMs ?? 0)),
    locale: input.locale,
    metadata: safeMetadata as Json,
  };

  try {
    // Write AI telemetry exclusively via server-only service_role client
    // (direct authenticated client INSERT on `ai_usage_logs` is revoked in Migration 060).
    if (isSupabaseAdminConfigured()) {
      const admin = createSupabaseAdminClient();
      await admin.from("ai_usage_logs").insert(row);
    }
  } catch {
    // Telemetry must never interrupt user-facing flows.
  }
}

/**
 * Checks optional daily estimated USD spend guardrail (`AI_DAILY_BUDGET_USD`)
 * using the authoritative SQL SUM RPC (`get_daily_ai_spend_usd`) so zero-cost
 * telemetry rows cannot blind the cap. Fails closed on unexpected DB errors.
 */
export async function checkDailyAiBudget(): Promise<{
  withinBudget: boolean;
  spentTodayUsd: number;
  budgetUsd: number | null;
}> {
  const runtime = getAiRuntimeEnv();
  const budgetUsd = runtime?.dailyBudgetUsd ?? null;
  if (!budgetUsd) {
    return { withinBudget: true, spentTodayUsd: 0, budgetUsd };
  }
  if (!isSupabaseAdminConfigured()) {
    return { withinBudget: true, spentTodayUsd: 0, budgetUsd };
  }

  try {
    const admin = createSupabaseAdminClient();
    const { data: rpcSpend, error: rpcError } = await admin.rpc(
      "get_daily_ai_spend_usd",
    );

    if (!rpcError && rpcSpend !== null && rpcSpend !== undefined) {
      const spentTodayUsd = Math.max(0, Number(rpcSpend) || 0);
      return {
        withinBudget: spentTodayUsd < budgetUsd,
        spentTodayUsd: Math.round(spentTodayUsd * 1_000_000) / 1_000_000,
        budgetUsd,
      };
    }

    // Fallback when Migration 060 RPC is not yet deployed: filter `estimated_cost_usd > 0`
    const isMissingRpc =
      rpcError?.code === "PGRST202" || rpcError?.code === "42883";
    if (!isMissingRpc) {
      return { withinBudget: false, spentTodayUsd: budgetUsd, budgetUsd };
    }

    const startOfUtcDay = new Date();
    startOfUtcDay.setUTCHours(0, 0, 0, 0);

    const { data, error } = await admin
      .from("ai_usage_logs")
      .select("estimated_cost_usd")
      .gte("created_at", startOfUtcDay.toISOString())
      .gt("estimated_cost_usd", 0)
      .limit(5000);

    if (error || !data) {
      return { withinBudget: false, spentTodayUsd: budgetUsd, budgetUsd };
    }

    const spentTodayUsd = data.reduce(
      (sum, row) => sum + (Number(row.estimated_cost_usd) || 0),
      0,
    );

    return {
      withinBudget: spentTodayUsd < budgetUsd,
      spentTodayUsd: Math.round(spentTodayUsd * 1_000_000) / 1_000_000,
      budgetUsd,
    };
  } catch {
    return { withinBudget: false, spentTodayUsd: budgetUsd, budgetUsd };
  }
}
