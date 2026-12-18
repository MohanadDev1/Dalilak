"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import {
  ADMIN_PERMISSIONS,
  requireAdminPermission,
} from "@/features/admin/lib/admin-permissions";
import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import {
  isLaravelProviderAdapterEnabled,
  isSupabaseConfigured,
} from "@/lib/env";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
import { isValidLocale } from "@/lib/i18n/routing";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { ActionResult, Locale } from "@/types";
import { IDENTITY_ERROR_CODES } from "../constants";
import {
  adminAssignIdentitySchema,
  adminDecideIdentitySchema,
  adminIdentityQueueFilterSchema,
  identityUuidSchema,
  parseAdminIdentityDetailPayload,
  parseAdminIdentityQueuePayload,
  parseIdentityRpcError,
} from "../schemas";
import { runIdentityScreeningWorkerBatch } from "../server/screening-worker";
import type {
  AdminDecideIdentityInput,
  AdminDecideIdentityResult,
  AdminIdentityQueueFilters,
  AdminIdentityQueueResult,
  AdminIdentitySubmissionDetail,
} from "../types";

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

function revalidateAdminIdentityPaths(providerId?: string | null): void {
  for (const loc of ["ar", "en"] as const) {
    revalidatePath(`/${loc}/admin/providers`);
    revalidatePath(`/${loc}/admin/dashboard`);
    revalidatePath(`/${loc}${ROUTES.provider.dashboard}`);
    revalidatePath(`/${loc}${ROUTES.provider.workspace}`);
    revalidatePath(`/${loc}${ROUTES.provider.profile}`);
    if (providerId) {
      revalidatePath(`/${loc}/admin/providers/${providerId}`);
    }
  }
}

async function authorizeIdentityReviewer(locale: Locale): Promise<
  | { ok: true; adminUserId: string }
  | {
      ok: false;
      result: { success: false; error: { code: string; message: string } };
    }
> {
  const t = await getTranslations({ locale, namespace: "AdminIdentity" });

  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      result: {
        success: false,
        error: {
          code: IDENTITY_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
          message: t("feedback.supabaseNotConfigured"),
        },
      },
    };
  }

  const check = await requireAdminPermission(
    ADMIN_PERMISSIONS.IDENTITY_REVIEW,
    locale,
  );
  if (!check.ok) {
    return {
      ok: false,
      result: {
        success: false,
        error: {
          code:
            check.code === "UNAUTHORIZED"
              ? IDENTITY_ERROR_CODES.UNAUTHORIZED
              : IDENTITY_ERROR_CODES.FORBIDDEN,
          message:
            check.code === "UNAUTHORIZED"
              ? t("feedback.unauthorized")
              : t("feedback.identityPermissionRequired"),
        },
      },
    };
  }

  return { ok: true, adminUserId: check.admin.userId };
}

/**
 * Lists identity verification submissions with pagination, search, status/queue/
 * priority/date/reviewer filters, and pending-review counters.
 * Strictly requires explicit `identity:review` permission.
 */
export async function listAdminIdentitySubmissionsAction(
  rawFilters: AdminIdentityQueueFilters = {},
  localeInput?: Locale,
): Promise<ActionResult<AdminIdentityQueueResult>> {
  const locale = resolveSafeLocale(localeInput);

  if (isLaravelProviderAdapterEnabled()) {
    const t = await getTranslations({ locale, namespace: "AdminIdentity" });
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: IDENTITY_ERROR_CODES.UNAUTHORIZED,
          message: t("feedback.unauthorized"),
        },
      };
    }

    const parsedFilters = adminIdentityQueueFilterSchema.safeParse(rawFilters);
    const f = parsedFilters.success
      ? parsedFilters.data
      : adminIdentityQueueFilterSchema.parse({});
    const page = f.page ?? 1;
    const pageSize = f.pageSize ?? 20;
    const params = new URLSearchParams();
    if (f.search) params.set("search", f.search);
    if (f.status) params.set("status", f.status);
    if (f.reviewQueue) params.set("reviewQueue", f.reviewQueue);
    if (f.priority) params.set("priority", f.priority);
    if (f.assignedFilter) params.set("assignedFilter", f.assignedFilter);
    if (f.dateFrom) params.set("dateFrom", f.dateFrom);
    if (f.dateTo) params.set("dateTo", f.dateTo);
    params.set("limit", String(pageSize));
    params.set("offset", String((page - 1) * pageSize));

    const res = await laravelFetch<unknown>(
      `/api/v1/admin/identity/submissions?${params.toString()}`,
      { method: "GET", bearerToken: token, locale },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code,
          message:
            res.error.code === IDENTITY_ERROR_CODES.FORBIDDEN
              ? t("feedback.identityPermissionRequired")
              : res.error.message || t("feedback.loadError"),
        },
      };
    }

    const mapped = parseAdminIdentityQueuePayload(res.data, page, pageSize);
    if (!mapped) {
      return {
        success: false,
        error: {
          code: IDENTITY_ERROR_CODES.SERVER_ERROR,
          message: t("feedback.loadError"),
        },
      };
    }

    return {
      success: true,
      data: mapped,
    };
  }

  const auth = await authorizeIdentityReviewer(locale);
  if (!auth.ok) return auth.result;

  const t = await getTranslations({ locale, namespace: "AdminIdentity" });
  const parsed = adminIdentityQueueFilterSchema.safeParse(rawFilters);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: IDENTITY_ERROR_CODES.VALIDATION_ERROR,
        message: t("feedback.validationError"),
      },
    };
  }

  const {
    search,
    status,
    reviewQueue,
    priority,
    assignedFilter,
    dateFrom,
    dateTo,
    page,
    pageSize,
  } = parsed.data;
  const offset = (page - 1) * pageSize;

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc(
      "admin_list_identity_submissions",
      {
        p_search: search || null,
        p_status: status,
        p_review_queue: reviewQueue,
        p_priority: priority,
        p_assigned_filter: assignedFilter,
        p_date_from: dateFrom ? new Date(dateFrom).toISOString() : null,
        p_date_to: dateTo ? new Date(dateTo).toISOString() : null,
        p_limit: pageSize,
        p_offset: offset,
      },
    );

    if (error) {
      const code = parseIdentityRpcError(error.message, error.code);
      return {
        success: false,
        error: {
          code,
          message:
            code === IDENTITY_ERROR_CODES.MIGRATION_REQUIRED
              ? t("feedback.migrationRequired")
              : code === IDENTITY_ERROR_CODES.FORBIDDEN
                ? t("feedback.identityPermissionRequired")
                : t("feedback.loadError"),
        },
      };
    }

    const mapped = parseAdminIdentityQueuePayload(data, page, pageSize);
    if (!mapped) {
      return {
        success: false,
        error: {
          code: IDENTITY_ERROR_CODES.SERVER_ERROR,
          message: t("feedback.loadError"),
        },
      };
    }

    return { success: true, data: mapped };
  } catch {
    return {
      success: false,
      error: {
        code: IDENTITY_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.loadError"),
      },
    };
  }
}

/**
 * Fetches full identity submission review detail including AI/local screening
 * summary, version history, and audit trail (omitting raw storage paths).
 * Strictly requires explicit `identity:review` permission.
 */
export async function getAdminIdentitySubmissionDetailAction(
  submissionId: string,
  localeInput?: Locale,
): Promise<ActionResult<AdminIdentitySubmissionDetail>> {
  const locale = resolveSafeLocale(localeInput);

  if (isLaravelProviderAdapterEnabled()) {
    const t = await getTranslations({ locale, namespace: "AdminIdentity" });
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: IDENTITY_ERROR_CODES.UNAUTHORIZED,
          message: t("feedback.unauthorized"),
        },
      };
    }

    const parsedId = identityUuidSchema.safeParse(submissionId);
    if (!parsedId.success) {
      return {
        success: false,
        error: {
          code: IDENTITY_ERROR_CODES.NOT_FOUND,
          message: t("feedback.notFound"),
        },
      };
    }

    const res = await laravelFetch<{ submission: unknown }>(
      `/api/v1/admin/identity/submissions/${parsedId.data}`,
      { method: "GET", bearerToken: token, locale },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code,
          message:
            res.error.code === IDENTITY_ERROR_CODES.NOT_FOUND
              ? t("feedback.notFound")
              : res.error.code === IDENTITY_ERROR_CODES.FORBIDDEN
                ? t("feedback.identityPermissionRequired")
                : res.error.message || t("feedback.loadError"),
        },
      };
    }

    const mapped = parseAdminIdentityDetailPayload(res.data.submission);
    if (!mapped) {
      return {
        success: false,
        error: {
          code: IDENTITY_ERROR_CODES.NOT_FOUND,
          message: t("feedback.notFound"),
        },
      };
    }

    return { success: true, data: mapped };
  }

  const auth = await authorizeIdentityReviewer(locale);
  if (!auth.ok) return auth.result;

  const t = await getTranslations({ locale, namespace: "AdminIdentity" });
  const parsedId = identityUuidSchema.safeParse(submissionId);
  if (!parsedId.success) {
    return {
      success: false,
      error: {
        code: IDENTITY_ERROR_CODES.NOT_FOUND,
        message: t("feedback.notFound"),
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc(
      "admin_get_identity_submission_detail",
      {
        p_submission_id: parsedId.data,
      },
    );

    if (error) {
      const code = parseIdentityRpcError(error.message, error.code);
      return {
        success: false,
        error: {
          code,
          message:
            code === IDENTITY_ERROR_CODES.NOT_FOUND
              ? t("feedback.notFound")
              : code === IDENTITY_ERROR_CODES.FORBIDDEN
                ? t("feedback.identityPermissionRequired")
                : t("feedback.loadError"),
        },
      };
    }

    const mapped = parseAdminIdentityDetailPayload(data);
    if (!mapped) {
      return {
        success: false,
        error: {
          code: IDENTITY_ERROR_CODES.NOT_FOUND,
          message: t("feedback.notFound"),
        },
      };
    }

    return { success: true, data: mapped };
  } catch {
    return {
      success: false,
      error: {
        code: IDENTITY_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.loadError"),
      },
    };
  }
}

/**
 * Assigns or unassigns an authorized reviewer (`identity:review`) on an active
 * submission. Strictly requires explicit `identity:review` permission.
 */
export async function assignAdminIdentitySubmissionAction(
  rawInput: { submissionId: string; assigneeId?: string | null },
  localeInput?: Locale,
): Promise<
  ActionResult<{
    submissionId: string;
    assignedReviewerId: string | null;
    status: string;
  }>
> {
  const locale = resolveSafeLocale(localeInput);

  if (isLaravelProviderAdapterEnabled()) {
    const t = await getTranslations({ locale, namespace: "AdminIdentity" });
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: IDENTITY_ERROR_CODES.UNAUTHORIZED,
          message: t("feedback.unauthorized"),
        },
      };
    }

    const parsed = adminAssignIdentitySchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        success: false,
        error: {
          code: IDENTITY_ERROR_CODES.VALIDATION_ERROR,
          message: t("feedback.validationError"),
        },
      };
    }

    const res = await laravelFetch<{ assignment: Record<string, unknown> }>(
      `/api/v1/admin/identity/submissions/${parsed.data.submissionId}/assign`,
      {
        method: "POST",
        bearerToken: token,
        locale,
        body: { assigneeId: parsed.data.assigneeId ?? null },
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code,
          message: res.error.message || t("feedback.assignError"),
        },
      };
    }

    const a = res.data.assignment ?? {};
    revalidateAdminIdentityPaths(
      typeof a.provider_id === "string" ? a.provider_id : null,
    );
    return {
      success: true,
      data: {
        submissionId: String(a.submission_id ?? parsed.data.submissionId),
        assignedReviewerId:
          typeof a.assigned_reviewer_id === "string"
            ? a.assigned_reviewer_id
            : null,
        status: String(a.status ?? "under_review"),
      },
    };
  }

  const auth = await authorizeIdentityReviewer(locale);
  if (!auth.ok) return auth.result;

  const t = await getTranslations({ locale, namespace: "AdminIdentity" });
  const parsed = adminAssignIdentitySchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: IDENTITY_ERROR_CODES.VALIDATION_ERROR,
        message: t("feedback.validationError"),
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc(
      "admin_assign_identity_submission",
      {
        p_submission_id: parsed.data.submissionId,
        p_assignee_id: parsed.data.assigneeId ?? null,
      },
    );

    if (error || !data || typeof data !== "object") {
      const code = parseIdentityRpcError(error?.message, error?.code);
      return {
        success: false,
        error: {
          code,
          message:
            code === IDENTITY_ERROR_CODES.INVALID_STATE_TRANSITION
              ? t("feedback.alreadyDecided")
              : t("feedback.assignError"),
        },
      };
    }

    revalidateAdminIdentityPaths();
    const r = data as Record<string, unknown>;
    return {
      success: true,
      data: {
        submissionId: String(r.submission_id ?? parsed.data.submissionId),
        assignedReviewerId:
          typeof r.assigned_reviewer_id === "string"
            ? r.assigned_reviewer_id
            : null,
        status: String(r.status ?? "under_review"),
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: IDENTITY_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.assignError"),
      },
    };
  }
}

/**
 * Records a final human reviewer decision (`approved`, `rejected`, or
 * `resubmission_required`) on a single identity submission with optimistic &
 * pessimistic concurrency protection, mandatory reason/instructions, audit trail,
 * and translated notification. Never supports blind bulk decisions.
 */
export async function decideAdminIdentitySubmissionAction(
  rawInput: AdminDecideIdentityInput,
  localeInput?: Locale,
): Promise<ActionResult<AdminDecideIdentityResult>> {
  const locale = resolveSafeLocale(localeInput);

  if (isLaravelProviderAdapterEnabled()) {
    const t = await getTranslations({ locale, namespace: "AdminIdentity" });
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: IDENTITY_ERROR_CODES.UNAUTHORIZED,
          message: t("feedback.unauthorized"),
        },
      };
    }

    const parsed = adminDecideIdentitySchema.safeParse(rawInput);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message;
      const message =
        firstIssue === "REJECTION_REASON_REQUIRED"
          ? t("validation.rejectionReasonRequired")
          : firstIssue === "RESUBMISSION_INSTRUCTIONS_REQUIRED"
            ? t("validation.resubmissionInstructionsRequired")
            : t("feedback.validationError");

      return {
        success: false,
        error: {
          code:
            firstIssue === "REJECTION_REASON_REQUIRED"
              ? IDENTITY_ERROR_CODES.REJECTION_REASON_REQUIRED
              : firstIssue === "RESUBMISSION_INSTRUCTIONS_REQUIRED"
                ? IDENTITY_ERROR_CODES.RESUBMISSION_INSTRUCTIONS_REQUIRED
                : IDENTITY_ERROR_CODES.VALIDATION_ERROR,
          message,
        },
      };
    }

    const res = await laravelFetch<{ decision: Record<string, unknown> }>(
      `/api/v1/admin/identity/submissions/${parsed.data.submissionId}/decision`,
      {
        method: "POST",
        bearerToken: token,
        locale,
        body: {
          decision: parsed.data.decision,
          expectedVersion: parsed.data.expectedVersion,
          rejectionReason: parsed.data.rejectionReason,
          resubmissionInstructions: parsed.data.resubmissionInstructions,
          internalNotes: parsed.data.internalNotes,
        },
      },
    );

    if (!res.ok) {
      const code = res.error.code;
      const message =
        code === IDENTITY_ERROR_CODES.CONCURRENT_CONFLICT
          ? t("feedback.concurrentConflict")
          : code === IDENTITY_ERROR_CODES.FORBIDDEN
            ? t("feedback.selfDecisionForbidden")
            : res.error.message || t("feedback.decisionError");
      return { success: false, error: { code, message } };
    }

    const r = res.data.decision ?? {};
    const providerId = String(r.provider_id ?? "");
    revalidateAdminIdentityPaths(providerId);

    return {
      success: true,
      data: {
        submissionId: String(r.submission_id ?? parsed.data.submissionId),
        providerId,
        previousStatus: String(
          r.previous_status ?? "under_review",
        ) as AdminDecideIdentityResult["previousStatus"],
        status: String(
          r.status ?? parsed.data.decision,
        ) as AdminDecideIdentityResult["status"],
        decision: parsed.data.decision,
        reviewerId: String(r.reviewer_id ?? ""),
        decisionAt: String(r.decision_at ?? new Date().toISOString()),
        retentionDeleteAfter:
          typeof r.retention_delete_after === "string"
            ? r.retention_delete_after
            : null,
        notificationId:
          typeof r.notification_id === "string" ? r.notification_id : null,
        auditLogId: typeof r.audit_log_id === "string" ? r.audit_log_id : null,
      },
    };
  }

  const auth = await authorizeIdentityReviewer(locale);
  if (!auth.ok) return auth.result;

  const t = await getTranslations({ locale, namespace: "AdminIdentity" });
  const parsed = adminDecideIdentitySchema.safeParse(rawInput);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message;
    const message =
      firstIssue === "REJECTION_REASON_REQUIRED"
        ? t("validation.rejectionReasonRequired")
        : firstIssue === "RESUBMISSION_INSTRUCTIONS_REQUIRED"
          ? t("validation.resubmissionInstructionsRequired")
          : t("feedback.validationError");

    return {
      success: false,
      error: {
        code:
          firstIssue === "REJECTION_REASON_REQUIRED"
            ? IDENTITY_ERROR_CODES.REJECTION_REASON_REQUIRED
            : firstIssue === "RESUBMISSION_INSTRUCTIONS_REQUIRED"
              ? IDENTITY_ERROR_CODES.RESUBMISSION_INSTRUCTIONS_REQUIRED
              : IDENTITY_ERROR_CODES.VALIDATION_ERROR,
        message,
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc(
      "admin_decide_identity_submission",
      {
        p_submission_id: parsed.data.submissionId,
        p_decision: parsed.data.decision,
        p_expected_version: parsed.data.expectedVersion,
        p_rejection_reason: parsed.data.rejectionReason,
        p_resubmission_instructions: parsed.data.resubmissionInstructions,
        p_internal_notes: parsed.data.internalNotes,
      },
    );

    if (error || !data || typeof data !== "object") {
      const code = parseIdentityRpcError(error?.message, error?.code);
      const message =
        code === IDENTITY_ERROR_CODES.CONCURRENT_CONFLICT
          ? t("feedback.concurrentConflict")
          : code === IDENTITY_ERROR_CODES.REJECTION_REASON_REQUIRED
            ? t("validation.rejectionReasonRequired")
            : code === IDENTITY_ERROR_CODES.RESUBMISSION_INSTRUCTIONS_REQUIRED
              ? t("validation.resubmissionInstructionsRequired")
              : code === IDENTITY_ERROR_CODES.FORBIDDEN
                ? t("feedback.selfDecisionForbidden")
                : t("feedback.decisionError");

      return {
        success: false,
        error: { code, message },
      };
    }

    const r = data as Record<string, unknown>;
    const providerId = String(r.provider_id ?? "");
    revalidateAdminIdentityPaths(providerId);

    return {
      success: true,
      data: {
        submissionId: String(r.submission_id ?? parsed.data.submissionId),
        providerId,
        previousStatus: String(
          r.previous_status ?? "under_review",
        ) as AdminDecideIdentityResult["previousStatus"],
        status: String(
          r.status ?? parsed.data.decision,
        ) as AdminDecideIdentityResult["status"],
        decision: parsed.data.decision,
        reviewerId: String(r.reviewer_id ?? auth.adminUserId),
        decisionAt: String(r.decision_at ?? new Date().toISOString()),
        retentionDeleteAfter:
          typeof r.retention_delete_after === "string"
            ? r.retention_delete_after
            : null,
        notificationId:
          typeof r.notification_id === "string" ? r.notification_id : null,
        auditLogId: typeof r.audit_log_id === "string" ? r.audit_log_id : null,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: IDENTITY_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.decisionError"),
      },
    };
  }
}

/**
 * Allows an authorized identity reviewer to manually process pending queued
 * screening jobs (bounded batch) from the review dashboard.
 */
export async function runPendingIdentityScreeningFromAdminAction(
  localeInput?: Locale,
): Promise<ActionResult<{ processedCount: number }>> {
  const locale = resolveSafeLocale(localeInput);

  if (isLaravelProviderAdapterEnabled()) {
    const t = await getTranslations({ locale, namespace: "AdminIdentity" });
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: IDENTITY_ERROR_CODES.UNAUTHORIZED,
          message: t("feedback.unauthorized"),
        },
      };
    }

    const res = await laravelFetch<{ claimed?: number }>(
      "/api/v1/admin/identity/screening/run",
      {
        method: "POST",
        bearerToken: token,
        locale,
        body: { batchSize: 5 },
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code,
          message:
            res.error.code === IDENTITY_ERROR_CODES.FORBIDDEN
              ? t("feedback.identityPermissionRequired")
              : t("feedback.screeningRunError"),
        },
      };
    }

    revalidateAdminIdentityPaths();
    return {
      success: true,
      data: { processedCount: res.data.claimed ?? 0 },
    };
  }

  const auth = await authorizeIdentityReviewer(locale);
  if (!auth.ok) return auth.result;

  const t = await getTranslations({ locale, namespace: "AdminIdentity" });

  const batch = await runIdentityScreeningWorkerBatch({
    workerId: `admin-${auth.adminUserId.slice(0, 8)}`,
    batchSize: 5,
    includeRetentionPurge: false,
  });

  if (!batch.ok) {
    return {
      success: false,
      error: {
        code: batch.code ?? IDENTITY_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.screeningRunError"),
      },
    };
  }

  revalidateAdminIdentityPaths();
  return {
    success: true,
    data: { processedCount: batch.claimedCount },
  };
}
