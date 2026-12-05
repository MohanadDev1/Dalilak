import "server-only";

import { getIdentityScreeningEnv, isSupabaseConfigured } from "@/lib/env";
import {
  createSupabaseAdminClient,
  isSupabaseAdminConfigured,
} from "@/lib/supabase/admin";
import type { Json } from "@/types";
import {
  IDENTITY_DOCUMENTS_BUCKET,
  IDENTITY_SCREENING_VERSION,
  LOCAL_SCREENING_MODEL_ID,
  type AllowedIdentityMimeType,
  type IdentityDocumentSide,
  type IdentityDocumentType,
} from "../constants";
import {
  buildTechnicalFailureScreeningReport,
  evaluateExternalIdentityAiGate,
  runLocalIdentityScreening,
} from "../lib/screening-logic";
import {
  runGatedExternalVisionScreening,
  type ExternalVisionImagePayload,
} from "./vision-screener";

export interface IdentityScreeningPolicySnapshot {
  externalAiScreeningEnabled: boolean;
  dailyScreeningLimit: number;
  dailyBudgetUsd: number;
  approvedRetentionDays: number;
  rejectedRetentionDays: number;
}

export interface ScreeningBatchResult {
  ok: boolean;
  code?: string;
  message?: string;
  claimedCount: number;
  completedCount: number;
  retriedCount: number;
  manualFallbackCount: number;
  budgetSkippedCount: number;
  purgedSubmissionsCount: number;
  executedAt: string;
}

interface ClaimedJobRow {
  job_id: string;
  submission_id: string;
  provider_id: string;
  attempt_count: number;
  max_attempts: number;
  idempotency_key: string;
}

async function loadIdentityPolicySnapshot(): Promise<IdentityScreeningPolicySnapshot> {
  const envCfg = getIdentityScreeningEnv();
  const fallback: IdentityScreeningPolicySnapshot = {
    externalAiScreeningEnabled: false,
    dailyScreeningLimit: envCfg.dailyScreeningLimit,
    dailyBudgetUsd: envCfg.dailyBudgetUsd,
    approvedRetentionDays: envCfg.approvedRetentionDays,
    rejectedRetentionDays: envCfg.rejectedRetentionDays,
  };

  if (!isSupabaseAdminConfigured()) return fallback;

  try {
    const admin = createSupabaseAdminClient();
    const { data } = await admin
      .from("platform_settings")
      .select("value")
      .eq("key", "identity_verification_policy")
      .maybeSingle<{ value: unknown }>();

    const val =
      data?.value && typeof data.value === "object" && !Array.isArray(data.value)
        ? (data.value as Record<string, unknown>)
        : null;

    if (!val) return fallback;

    const dailyLimit = Number(val.daily_screening_limit);
    const dailyBudget = Number(val.daily_screening_budget_usd);
    const approvedDays = Number(val.approved_retention_days);
    const rejectedDays = Number(val.rejected_retention_days);

    return {
      externalAiScreeningEnabled: val.external_ai_screening_enabled === true,
      dailyScreeningLimit:
        Number.isFinite(dailyLimit) && dailyLimit >= 1
          ? Math.min(10_000, Math.trunc(dailyLimit))
          : envCfg.dailyScreeningLimit,
      dailyBudgetUsd:
        Number.isFinite(dailyBudget) && dailyBudget >= 0
          ? dailyBudget
          : envCfg.dailyBudgetUsd,
      approvedRetentionDays:
        Number.isFinite(approvedDays) && approvedDays >= 7
          ? Math.min(730, Math.trunc(approvedDays))
          : envCfg.approvedRetentionDays,
      rejectedRetentionDays:
        Number.isFinite(rejectedDays) && rejectedDays >= 7
          ? Math.min(730, Math.trunc(rejectedDays))
          : envCfg.rejectedRetentionDays,
    };
  } catch {
    return fallback;
  }
}

export interface DailyScreeningQuotaState {
  dailyExternalCalls: number;
  dailySpendUsd: number;
  withinQuota: boolean;
}

export function evaluateDailyScreeningQuota(params: {
  dailyExternalCalls: number;
  dailySpendUsd: number;
  dailyLimit: number;
  dailyBudgetUsd: number;
}): DailyScreeningQuotaState {
  const withinCount = params.dailyExternalCalls < params.dailyLimit;
  const withinBudget =
    params.dailyBudgetUsd <= 0
      ? false
      : params.dailySpendUsd < params.dailyBudgetUsd;
  return {
    dailyExternalCalls: params.dailyExternalCalls,
    dailySpendUsd: params.dailySpendUsd,
    withinQuota: withinCount && withinBudget,
  };
}

async function fetchDailyExternalScreeningUsage(
  policy: IdentityScreeningPolicySnapshot,
): Promise<DailyScreeningQuotaState> {
  try {
    const admin = createSupabaseAdminClient();
    const sinceIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    const { data, error } = await admin
      .from("provider_identity_screening_jobs")
      .select("estimated_cost_usd, screening_mode")
      .eq("screening_mode", "external_ai_vision")
      .gte("created_at", sinceIso)
      .limit(5000);

    if (error || !data) {
      // Fail closed on DB telemetry read errors so uncontrolled external spend cannot occur
      return {
        dailyExternalCalls: policy.dailyScreeningLimit,
        dailySpendUsd: policy.dailyBudgetUsd,
        withinQuota: false,
      };
    }

    let calls = 0;
    let spend = 0;
    for (const row of data) {
      calls += 1;
      spend += Number(row.estimated_cost_usd ?? 0) || 0;
    }

    return evaluateDailyScreeningQuota({
      dailyExternalCalls: calls,
      dailySpendUsd: Math.round(spend * 1_000_000) / 1_000_000,
      dailyLimit: policy.dailyScreeningLimit,
      dailyBudgetUsd: policy.dailyBudgetUsd,
    });
  } catch {
    return {
      dailyExternalCalls: policy.dailyScreeningLimit,
      dailySpendUsd: policy.dailyBudgetUsd,
      withinQuota: false,
    };
  }
}

async function processSingleClaimedJob(
  job: ClaimedJobRow,
  policy: IdentityScreeningPolicySnapshot,
): Promise<"completed" | "retried" | "manual_fallback" | "budget_skipped"> {
  const admin = createSupabaseAdminClient();
  const envCfg = getIdentityScreeningEnv();

  const { data: sub } = await admin
    .from("provider_identity_submissions")
    .select("id, provider_id, user_id, document_type, status")
    .eq("id", job.submission_id)
    .maybeSingle();

  if (!sub) {
    await admin.rpc("complete_identity_screening_job", {
      p_job_id: job.job_id,
      p_outcome: "manual_fallback",
      p_screening_mode: "local_only",
      p_review_queue: "technical_failure",
      p_review_priority: "high",
      p_model: LOCAL_SCREENING_MODEL_ID,
      p_screening_version: IDENTITY_SCREENING_VERSION,
      p_error_code: "SUBMISSION_NOT_FOUND",
      p_error_message: "Identity submission record not found during screening.",
    });
    return "manual_fallback";
  }

  const [{ data: docs }, { data: providerRow }, { data: profileRow }] =
    await Promise.all([
      admin
        .from("provider_identity_documents")
        .select(
          "id, document_side, storage_path, mime_type, file_size_bytes, sha256_hash, image_width, image_height, metadata_stripped",
        )
        .eq("submission_id", sub.id),
      admin
        .from("provider_profiles")
        .select("display_name")
        .eq("id", sub.provider_id)
        .maybeSingle(),
      admin
        .from("profiles")
        .select("full_name")
        .eq("id", sub.user_id)
        .maybeSingle(),
    ]);

  const docType: IdentityDocumentType =
    sub.document_type === "passport" ? "passport" : "national_id";
  const docRows = docs ?? [];

  // 1. Always execute deterministic, zero-PII-transfer local screening first
  const localReport = runLocalIdentityScreening({
    documentType: docType,
    providerDisplayName: providerRow?.display_name ?? "",
    accountFullName: profileRow?.full_name ?? "",
    documents: docRows.map((d) => ({
      side: d.document_side as IdentityDocumentSide,
      mimeType: d.mime_type as AllowedIdentityMimeType,
      fileSizeBytes: d.file_size_bytes,
      width: d.image_width,
      height: d.image_height,
      sha256Hash: d.sha256_hash,
      metadataStripped: d.metadata_stripped,
    })),
  });

  // 2. Check privacy, feature-flag, ZDR, and vision capability gates before external AI
  const gate = evaluateExternalIdentityAiGate(
    envCfg,
    policy.externalAiScreeningEnabled,
  );

  if (!gate.allowed) {
    // External AI disabled/unapproved -> complete cleanly with local quality report
    await admin.rpc("complete_identity_screening_job", {
      p_job_id: job.job_id,
      p_outcome: "completed",
      p_screening_mode: "local_only",
      p_report: localReport as unknown as Json,
      p_review_queue: localReport.reviewQueue,
      p_review_priority: localReport.recommendedReviewPriority,
      p_model: localReport.modelIdentifier,
      p_screening_version: localReport.screeningVersion,
      p_estimated_cost_usd: 0,
    });
    return "completed";
  }

  // 3. Enforce daily screening count & cost budget limits before external AI call
  const quota = await fetchDailyExternalScreeningUsage(policy);
  if (!quota.withinQuota) {
    await admin.rpc("complete_identity_screening_job", {
      p_job_id: job.job_id,
      p_outcome: "skipped_budget",
      p_screening_mode: "local_only",
      p_report: localReport as unknown as Json,
      p_review_queue: "detailed_review",
      p_review_priority: "normal",
      p_model: localReport.modelIdentifier,
      p_screening_version: localReport.screeningVersion,
      p_estimated_cost_usd: 0,
      p_error_code: "DAILY_SCREENING_BUDGET_REACHED",
      p_error_message:
        "Daily external screening limit or budget reached; local report saved for manual human review.",
    });
    return "budget_skipped";
  }

  // 4. Download private sanitized images strictly in-memory for approved external vision call
  const images: ExternalVisionImagePayload[] = [];
  for (const doc of docRows) {
    const { data: blob, error: dlErr } = await admin.storage
      .from(IDENTITY_DOCUMENTS_BUCKET)
      .download(doc.storage_path);

    if (dlErr || !blob) {
      const fallbackReport = buildTechnicalFailureScreeningReport({
        documentType: docType,
        presentSides: docRows.map((d) => d.document_side as IdentityDocumentSide),
        modelIdentifier: envCfg.visionModel,
        errorCode: "STORAGE_DOWNLOAD_ERROR",
      });
      await admin.rpc("complete_identity_screening_job", {
        p_job_id: job.job_id,
        p_outcome: "manual_fallback",
        p_screening_mode: "local_only",
        p_report: fallbackReport as unknown as Json,
        p_review_queue: "technical_failure",
        p_review_priority: "high",
        p_model: envCfg.visionModel,
        p_screening_version: IDENTITY_SCREENING_VERSION,
        p_error_code: "STORAGE_DOWNLOAD_ERROR",
        p_error_message: "Unable to read private document for automated screening.",
      });
      return "manual_fallback";
    }

    const buf = new Uint8Array(await blob.arrayBuffer());
    images.push({
      side: doc.document_side as IdentityDocumentSide,
      mimeType: doc.mime_type as AllowedIdentityMimeType,
      bytes: buf,
    });
  }

  const visionRes = await runGatedExternalVisionScreening({
    envConfig: envCfg,
    policyExternalAiEnabled: policy.externalAiScreeningEnabled,
    documentType: docType,
    providerDisplayName: providerRow?.display_name ?? "",
    accountFullName: profileRow?.full_name ?? "",
    images,
    localReport,
  });

  if (visionRes.ok) {
    // Log strictly numeric token & cost telemetry (zero PII, zero images)
    try {
      await admin.from("ai_usage_logs").insert({
        user_id: sub.user_id,
        actor_scope: "provider",
        feature: "identity_document_screening",
        model: visionRes.usage.model,
        provider_name: visionRes.usage.providerName,
        status: "success",
        prompt_tokens: visionRes.usage.promptTokens,
        completion_tokens: visionRes.usage.completionTokens,
        total_tokens: visionRes.usage.totalTokens,
        estimated_cost_usd: visionRes.usage.estimatedCostUsd,
        latency_ms: visionRes.usage.latencyMs,
        locale: "ar",
        metadata: {
          screening_version: IDENTITY_SCREENING_VERSION,
          review_queue: visionRes.report.reviewQueue,
        },
      });
    } catch {
      // Never block screening completion on telemetry insert failure
    }

    await admin.rpc("complete_identity_screening_job", {
      p_job_id: job.job_id,
      p_outcome: "completed",
      p_screening_mode: "external_ai_vision",
      p_report: visionRes.report as unknown as Json,
      p_review_queue: visionRes.report.reviewQueue,
      p_review_priority: visionRes.report.recommendedReviewPriority,
      p_model: visionRes.report.modelIdentifier,
      p_screening_version: visionRes.report.screeningVersion,
      p_estimated_cost_usd: visionRes.usage.estimatedCostUsd,
    });
    return "completed";
  }

  if (visionRes.retryable && job.attempt_count < job.max_attempts) {
    await admin.rpc("complete_identity_screening_job", {
      p_job_id: job.job_id,
      p_outcome: "retryable_error",
      p_screening_mode: "external_ai_vision",
      p_error_code: visionRes.errorCode,
      p_error_message: visionRes.safeErrorMessage,
    });
    return "retried";
  }

  // Non-retryable or exhausted retries -> NEVER auto-reject, ALWAYS fall back to manual human review!
  const fallbackReport = buildTechnicalFailureScreeningReport({
    documentType: docType,
    presentSides: docRows.map((d) => d.document_side as IdentityDocumentSide),
    modelIdentifier: envCfg.visionModel,
    errorCode: visionRes.errorCode,
  });

  await admin.rpc("complete_identity_screening_job", {
    p_job_id: job.job_id,
    p_outcome: "manual_fallback",
    p_screening_mode: "external_ai_vision",
    p_report: fallbackReport as unknown as Json,
    p_review_queue: "technical_failure",
    p_review_priority: "high",
    p_model: envCfg.visionModel,
    p_screening_version: IDENTITY_SCREENING_VERSION,
    p_error_code: visionRes.errorCode,
    p_error_message: visionRes.safeErrorMessage,
  });
  return "manual_fallback";
}

/**
 * Purges expired identity document binaries from private Storage in accordance
 * with configurable retention windows, skipping any submissions placed under
 * `legal_hold = true` (unresolved disputes / authorized legal retention).
 */
export async function runIdentityDocumentRetentionPurge(
  limit = 25,
): Promise<number> {
  if (!isSupabaseConfigured() || !isSupabaseAdminConfigured()) {
    return 0;
  }

  const admin = createSupabaseAdminClient();
  const nowIso = new Date().toISOString();

  const { data: expiredSubs } = await admin
    .from("provider_identity_submissions")
    .select("id, provider_id, status")
    .is("documents_purged_at", null)
    .eq("legal_hold", false)
    .not("retention_delete_after", "is", null)
    .lte("retention_delete_after", nowIso)
    .in("status", ["approved", "rejected", "resubmission_required"])
    .limit(Math.min(Math.max(1, limit), 50));

  let purgedCount = 0;
  for (const sub of expiredSubs ?? []) {
    const { data: docs } = await admin
      .from("provider_identity_documents")
      .select("storage_path")
      .eq("submission_id", sub.id);

    const paths = (docs ?? [])
      .map((d) => d.storage_path)
      .filter((p): p is string => Boolean(p));

    if (paths.length > 0) {
      const { error: rmErr } = await admin.storage
        .from(IDENTITY_DOCUMENTS_BUCKET)
        .remove(paths);
      if (rmErr) {
        continue;
      }
    }

    const { error: updErr } = await admin
      .from("provider_identity_submissions")
      .update({ documents_purged_at: nowIso })
      .eq("id", sub.id)
      .eq("legal_hold", false);

    if (!updErr) {
      purgedCount += 1;
      await admin.from("provider_identity_audit_logs").insert({
        submission_id: sub.id,
        provider_id: sub.provider_id,
        actor_id: null,
        actor_role: "system",
        action: "documents_purged",
        previous_status: sub.status,
        new_status: sub.status,
        metadata: { purged_files_count: paths.length },
      });
    }
  }

  return purgedCount;
}

/**
 * Bounded, idempotent scheduled batch runner suitable for serverless / Vercel Cron
 * environments without persistent worker daemons.
 */
export async function runIdentityScreeningWorkerBatch(options?: {
  workerId?: string;
  batchSize?: number;
  includeRetentionPurge?: boolean;
}): Promise<ScreeningBatchResult> {
  const executedAt = new Date().toISOString();

  if (!isSupabaseConfigured() || !isSupabaseAdminConfigured()) {
    return {
      ok: false,
      code: "SUPABASE_NOT_CONFIGURED",
      message: "Supabase server credentials are not configured.",
      claimedCount: 0,
      completedCount: 0,
      retriedCount: 0,
      manualFallbackCount: 0,
      budgetSkippedCount: 0,
      purgedSubmissionsCount: 0,
      executedAt,
    };
  }

  const envCfg = getIdentityScreeningEnv();
  const batchSize = Math.min(
    20,
    Math.max(1, options?.batchSize ?? envCfg.batchSize),
  );
  const workerId =
    options?.workerId ?? `dalilak-cron-${crypto.randomUUID().slice(0, 8)}`;

  try {
    const admin = createSupabaseAdminClient();
    const policy = await loadIdentityPolicySnapshot();

    const { data: claimedRaw, error: claimErr } = await admin.rpc(
      "claim_identity_screening_jobs",
      {
        p_worker_id: workerId,
        p_batch_size: batchSize,
        p_stale_lock_minutes: 10,
      },
    );

    if (claimErr) {
      return {
        ok: false,
        code:
          claimErr.code === "PGRST202" || claimErr.code === "42883"
            ? "MIGRATION_REQUIRED"
            : "SERVER_ERROR",
        message: "Failed to claim identity screening jobs.",
        claimedCount: 0,
        completedCount: 0,
        retriedCount: 0,
        manualFallbackCount: 0,
        budgetSkippedCount: 0,
        purgedSubmissionsCount: 0,
        executedAt,
      };
    }

    const claimedJobs: ClaimedJobRow[] = Array.isArray(claimedRaw)
      ? (claimedRaw as unknown as ClaimedJobRow[])
      : [];

    let completedCount = 0;
    let retriedCount = 0;
    let manualFallbackCount = 0;
    let budgetSkippedCount = 0;

    // Sequential bounded execution to prevent memory/API spikes in serverless functions
    for (const job of claimedJobs) {
      const outcome = await processSingleClaimedJob(job, policy);
      if (outcome === "completed") completedCount += 1;
      else if (outcome === "retried") retriedCount += 1;
      else if (outcome === "manual_fallback") manualFallbackCount += 1;
      else if (outcome === "budget_skipped") budgetSkippedCount += 1;
    }

    const purgedSubmissionsCount =
      options?.includeRetentionPurge !== false
        ? await runIdentityDocumentRetentionPurge(20)
        : 0;

    return {
      ok: true,
      claimedCount: claimedJobs.length,
      completedCount,
      retriedCount,
      manualFallbackCount,
      budgetSkippedCount,
      purgedSubmissionsCount,
      executedAt,
    };
  } catch {
    return {
      ok: false,
      code: "SERVER_ERROR",
      message: "Unexpected error running identity screening batch.",
      claimedCount: 0,
      completedCount: 0,
      retriedCount: 0,
      manualFallbackCount: 0,
      budgetSkippedCount: 0,
      purgedSubmissionsCount: 0,
      executedAt,
    };
  }
}

/**
 * Best-effort immediate single-job screening triggered right after explicit
 * provider submission so local-quality classification completes rapidly while
 * keeping the persistent job queue as the durable source of truth if anything fails.
 */
export async function triggerImmediateScreeningBestEffort(): Promise<void> {
  try {
    await runIdentityScreeningWorkerBatch({
      workerId: `inline-${crypto.randomUUID().slice(0, 8)}`,
      batchSize: 1,
      includeRetentionPurge: false,
    });
  } catch {
    // Non-fatal: queued job will be picked up by `/api/cron/process-identity-screening`
  }
}
