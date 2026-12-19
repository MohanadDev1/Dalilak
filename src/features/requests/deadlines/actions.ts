"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import { resolveActiveMutationUser } from "@/features/authentication/queries";
import { DEFAULT_LOCALE } from "@/lib/constants";
import { isLaravelR06AdapterEnabled, isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type {
  ActionResult,
  DeadlineExtensionStatus,
  ExtendableDeadlineStageType,
  Locale,
  RequestDeadlineExtensionItem,
  RequestDeadlineSnapshot,
  RequestStageDeadlineExtensionInput,
  RespondStageDeadlineExtensionInput,
  TransactionDeadlineStageType,
} from "@/types";
import {
  DEADLINE_ERROR_CODES,
  requestStageDeadlineExtensionSchema,
  respondStageDeadlineExtensionSchema,
} from "./schemas";

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

function isMissingSchemaOrRpcError(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  return (
    error.code === "42703" ||
    error.code === "42P01" ||
    error.code === "42883" ||
    error.code === "PGRST202" ||
    error.code === "PGRST204" ||
    error.code === "PGRST205" ||
    Boolean(error.message?.includes("does not exist")) ||
    Boolean(error.message?.includes("Could not find the function"))
  );
}

function normalizeStageType(
  raw: string | null | undefined,
): TransactionDeadlineStageType | null {
  if (
    raw === "provider_response" ||
    raw === "customer_payment" ||
    raw === "provider_payment_review" ||
    raw === "service_execution" ||
    raw === "delivery_review" ||
    raw === "revision_delivery"
  ) {
    return raw;
  }
  return null;
}

function normalizeExtendableStage(
  raw: string,
): ExtendableDeadlineStageType {
  if (
    raw === "customer_payment" ||
    raw === "service_execution" ||
    raw === "delivery_review" ||
    raw === "revision_delivery"
  ) {
    return raw;
  }
  return "service_execution";
}

function normalizeExtensionStatus(raw: string): DeadlineExtensionStatus {
  if (
    raw === "approved" ||
    raw === "rejected" ||
    raw === "cancelled" ||
    raw === "expired"
  ) {
    return raw;
  }
  return "pending_approval";
}

function revalidateDeadlineRoutes(requestId: string): void {
  revalidatePath(`/ar/customer/requests/${requestId}`);
  revalidatePath(`/en/customer/requests/${requestId}`);
  revalidatePath(`/ar/provider/requests/${requestId}`);
  revalidatePath(`/en/provider/requests/${requestId}`);
  revalidatePath(`/ar/admin/requests/${requestId}`);
  revalidatePath(`/en/admin/requests/${requestId}`);
  revalidatePath("/ar/customer/requests");
  revalidatePath("/en/customer/requests");
  revalidatePath("/ar/provider/requests");
  revalidatePath("/en/provider/requests");
}

interface RawRequestDeadlineRow {
  id: string;
  current_stage_type: string | null;
  stage_started_at: string | null;
  stage_deadline_at: string | null;
  original_stage_deadline_at: string | null;
  deadline_paused_at: string | null;
  deadline_remaining_seconds: number | null;
  deadline_overdue_at: string | null;
  deadline_policy_version: number | null;
  deadline_extensions_used: number | null;
  agreed_execution_duration_hours: number | null;
}

interface RawExtensionRow {
  id: string;
  request_id: string;
  stage_type: string;
  requested_by: string;
  requested_by_role: string;
  previous_deadline_at: string;
  proposed_deadline_at: string;
  extension_hours: number;
  reason: string;
  status: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Fetches authoritative server-stamped stage deadline metadata and extension
 * history for a single service request under user-scoped RLS.
 * Gracefully degrades to `null` if migration 056 has not been applied yet.
 */
export async function getRequestDeadlineData(
  requestId: string,
): Promise<RequestDeadlineSnapshot | null> {
  if (!requestId) return null;

  if (isLaravelR06AdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) return null;

    const res = await laravelFetch<RequestDeadlineSnapshot>(
      `/api/v1/requests/${encodeURIComponent(requestId.trim())}/deadlines`,
      {
        method: "GET",
        bearerToken: token,
      },
    );
    return res.ok ? res.data : null;
  }

  if (!isSupabaseConfigured()) return null;

  try {
    const supabase = await createSupabaseServerClient();
    const serverNowIso = new Date().toISOString();

    const [reqRes, extRes, policyRes] = await Promise.all([
      supabase
        .from("service_requests")
        .select(
          "id, current_stage_type, stage_started_at, stage_deadline_at, original_stage_deadline_at, deadline_paused_at, deadline_remaining_seconds, deadline_overdue_at, deadline_policy_version, deadline_extensions_used, agreed_execution_duration_hours",
        )
        .eq("id", requestId)
        .maybeSingle<RawRequestDeadlineRow>(),
      supabase
        .from("request_deadline_extensions")
        .select(
          "id, request_id, stage_type, requested_by, requested_by_role, previous_deadline_at, proposed_deadline_at, extension_hours, reason, status, reviewed_by, reviewed_at, review_note, created_at, updated_at",
        )
        .eq("request_id", requestId)
        .order("created_at", { ascending: false })
        .returns<RawExtensionRow[]>(),
      supabase.rpc("get_transaction_deadline_policy"),
    ]);

    if (reqRes.error) {
      if (isMissingSchemaOrRpcError(reqRes.error)) {
        return null;
      }
      return null;
    }

    if (!reqRes.data) return null;

    const rawExtensions = extRes.error ? [] : (extRes.data ?? []);
    const profileIds = Array.from(
      new Set(
        rawExtensions
          .flatMap((e) => [e.requested_by, e.reviewed_by])
          .filter((id): id is string => typeof id === "string" && id.length > 0),
      ),
    );

    const actorNames = new Map<string, string>();
    if (profileIds.length > 0) {
      const { data: profiles } = await supabase
        .from("public_profiles")
        .select("id, full_name")
        .in("id", profileIds)
        .returns<Array<{ id: string; full_name: string | null }>>();
      for (const p of profiles ?? []) {
        if (p.full_name) actorNames.set(p.id, p.full_name);
      }
    }

    const policyObj =
      policyRes.data &&
      typeof policyRes.data === "object" &&
      !Array.isArray(policyRes.data)
        ? (policyRes.data as Record<string, unknown>)
        : {};

    const extensions: RequestDeadlineExtensionItem[] = rawExtensions.map((e) => ({
      id: e.id,
      requestId: e.request_id,
      stageType: normalizeExtendableStage(e.stage_type),
      requestedBy: e.requested_by,
      requestedByName: actorNames.get(e.requested_by) ?? null,
      requestedByRole: e.requested_by_role === "provider" ? "provider" : "customer",
      previousDeadlineAt: e.previous_deadline_at,
      proposedDeadlineAt: e.proposed_deadline_at,
      extensionHours: e.extension_hours,
      reason: e.reason,
      status: normalizeExtensionStatus(e.status),
      reviewedBy: e.reviewed_by,
      reviewedByName: e.reviewed_by ? (actorNames.get(e.reviewed_by) ?? null) : null,
      reviewedAt: e.reviewed_at,
      reviewNote: e.review_note,
      createdAt: e.created_at,
      updatedAt: e.updated_at,
    }));

    return {
      requestId: reqRes.data.id,
      currentStageType: normalizeStageType(reqRes.data.current_stage_type),
      stageStartedAt: reqRes.data.stage_started_at,
      stageDeadlineAt: reqRes.data.stage_deadline_at,
      originalStageDeadlineAt: reqRes.data.original_stage_deadline_at,
      deadlinePausedAt: reqRes.data.deadline_paused_at,
      deadlineRemainingSeconds: reqRes.data.deadline_remaining_seconds,
      deadlineOverdueAt: reqRes.data.deadline_overdue_at,
      deadlinePolicyVersion: reqRes.data.deadline_policy_version ?? 1,
      deadlineExtensionsUsed: reqRes.data.deadline_extensions_used ?? 0,
      agreedExecutionDurationHours: reqRes.data.agreed_execution_duration_hours,
      maxExtensionsAllowed: Number(policyObj.max_extensions_per_request ?? 2) || 2,
      maxExtensionHours: Number(policyObj.max_extension_hours ?? 168) || 168,
      reminderBeforeHours: Number(policyObj.reminder_before_hours ?? 24) || 24,
      serverNowIso,
      extensions,
    };
  } catch {
    return null;
  }
}

/**
 * Server Action: Request a stage deadline extension (always requires counterparty
 * approval via `respondStageDeadlineExtensionAction`).
 */
export async function requestStageDeadlineExtensionAction(
  input: RequestStageDeadlineExtensionInput,
  localeInput?: Locale,
): Promise<ActionResult<RequestDeadlineSnapshot>> {
  const locale = resolveSafeLocale(localeInput);
  const tReq = await getTranslations({ locale, namespace: "Requests" });

  if (isLaravelR06AdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: DEADLINE_ERROR_CODES.UNAUTHORIZED,
          message: tReq("feedback.unauthorizedError"),
        },
      };
    }

    const parsed = requestStageDeadlineExtensionSchema.safeParse(input);
    if (!parsed.success) {
      return {
        success: false,
        error: {
          code: DEADLINE_ERROR_CODES.VALIDATION_ERROR,
          message: tReq("deadlines.feedback.invalidExtensionInput"),
        },
      };
    }

    const res = await laravelFetch<{ snapshot: RequestDeadlineSnapshot }>(
      `/api/v1/requests/${encodeURIComponent(parsed.data.requestId)}/deadlines/extensions`,
      {
        method: "POST",
        bearerToken: token,
        locale,
        body: {
          extensionHours: parsed.data.extensionHours,
          reason: parsed.data.reason,
        },
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code || DEADLINE_ERROR_CODES.ACTION_FAILED,
          message:
            res.error.message ||
            tReq("deadlines.feedback.requestExtensionFailed"),
        },
      };
    }

    revalidateDeadlineRoutes(parsed.data.requestId);
    return { success: true, data: res.data.snapshot };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: DEADLINE_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tReq("feedback.genericError"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    locale,
    DEADLINE_ERROR_CODES.UNAUTHORIZED,
    tReq("feedback.unauthorizedError"),
  );
  if (!auth.ok) {
    return auth.result;
  }

  const parsed = requestStageDeadlineExtensionSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: DEADLINE_ERROR_CODES.VALIDATION_ERROR,
        message: tReq("deadlines.feedback.invalidExtensionInput"),
      },
    };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("request_stage_deadline_extension", {
    p_request_id: parsed.data.requestId,
    p_extension_hours: parsed.data.extensionHours,
    p_reason: parsed.data.reason,
  });

  if (error) {
    if (isMissingSchemaOrRpcError(error)) {
      return {
        success: false,
        error: {
          code: DEADLINE_ERROR_CODES.MIGRATION_REQUIRED,
          message: tReq("deadlines.feedback.migrationRequired"),
        },
      };
    }

    const msg = error.message ?? "";
    if (msg.includes("DISPUTE_HOLD_ACTIVE")) {
      return {
        success: false,
        error: {
          code: DEADLINE_ERROR_CODES.DISPUTE_HOLD_ACTIVE,
          message: tReq("deadlines.feedback.disputeHoldActive"),
        },
      };
    }
    if (msg.includes("EXTENSION_LIMIT_REACHED")) {
      return {
        success: false,
        error: {
          code: DEADLINE_ERROR_CODES.EXTENSION_LIMIT_REACHED,
          message: tReq("deadlines.feedback.extensionLimitReached"),
        },
      };
    }
    if (msg.includes("EXTENSION_ALREADY_PENDING")) {
      return {
        success: false,
        error: {
          code: DEADLINE_ERROR_CODES.EXTENSION_ALREADY_PENDING,
          message: tReq("deadlines.feedback.extensionAlreadyPending"),
        },
      };
    }
    if (msg.includes("STAGE_NOT_EXTENDABLE") || msg.includes("FORBIDDEN_STAGE_ROLE")) {
      return {
        success: false,
        error: {
          code: DEADLINE_ERROR_CODES.STAGE_NOT_EXTENDABLE,
          message: tReq("deadlines.feedback.stageNotExtendable"),
        },
      };
    }

    return {
      success: false,
      error: {
        code: DEADLINE_ERROR_CODES.ACTION_FAILED,
        message: tReq("deadlines.feedback.requestExtensionFailed"),
      },
    };
  }

  revalidateDeadlineRoutes(parsed.data.requestId);
  const refreshed = await getRequestDeadlineData(parsed.data.requestId);
  if (!refreshed) {
    return {
      success: false,
      error: {
        code: DEADLINE_ERROR_CODES.ACTION_FAILED,
        message: tReq("feedback.genericError"),
      },
    };
  }

  return { success: true, data: refreshed };
}

/**
 * Server Action: Approve or reject a counterparty's pending deadline extension
 * request atomically.
 */
export async function respondStageDeadlineExtensionAction(
  input: RespondStageDeadlineExtensionInput,
  localeInput?: Locale,
): Promise<ActionResult<RequestDeadlineSnapshot>> {
  const locale = resolveSafeLocale(localeInput);
  const tReq = await getTranslations({ locale, namespace: "Requests" });

  if (isLaravelR06AdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: DEADLINE_ERROR_CODES.UNAUTHORIZED,
          message: tReq("feedback.unauthorizedError"),
        },
      };
    }

    const parsed = respondStageDeadlineExtensionSchema.safeParse(input);
    if (!parsed.success) {
      return {
        success: false,
        error: {
          code: DEADLINE_ERROR_CODES.VALIDATION_ERROR,
          message: tReq("deadlines.feedback.invalidExtensionInput"),
        },
      };
    }

    const res = await laravelFetch<{
      requestId: string;
      snapshot: RequestDeadlineSnapshot;
    }>(
      `/api/v1/deadlines/extensions/${encodeURIComponent(parsed.data.extensionId)}/respond`,
      {
        method: "POST",
        bearerToken: token,
        locale,
        body: {
          decision: parsed.data.decision,
          reviewNote: parsed.data.reviewNote ?? null,
        },
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code || DEADLINE_ERROR_CODES.ACTION_FAILED,
          message:
            res.error.message ||
            tReq("deadlines.feedback.respondExtensionFailed"),
        },
      };
    }

    if (res.data.requestId) {
      revalidateDeadlineRoutes(res.data.requestId);
    }
    return { success: true, data: res.data.snapshot };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: DEADLINE_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tReq("feedback.genericError"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    locale,
    DEADLINE_ERROR_CODES.UNAUTHORIZED,
    tReq("feedback.unauthorizedError"),
  );
  if (!auth.ok) {
    return auth.result;
  }

  const parsed = respondStageDeadlineExtensionSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: DEADLINE_ERROR_CODES.VALIDATION_ERROR,
        message: tReq("deadlines.feedback.invalidExtensionInput"),
      },
    };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("respond_stage_deadline_extension", {
    p_extension_id: parsed.data.extensionId,
    p_decision: parsed.data.decision,
    p_review_note: parsed.data.reviewNote ?? null,
  });

  if (error) {
    if (isMissingSchemaOrRpcError(error)) {
      return {
        success: false,
        error: {
          code: DEADLINE_ERROR_CODES.MIGRATION_REQUIRED,
          message: tReq("deadlines.feedback.migrationRequired"),
        },
      };
    }

    const msg = error.message ?? "";
    if (msg.includes("SELF_APPROVAL_FORBIDDEN") || msg.includes("FORBIDDEN")) {
      return {
        success: false,
        error: {
          code: DEADLINE_ERROR_CODES.SELF_APPROVAL_FORBIDDEN,
          message: tReq("deadlines.feedback.selfApprovalForbidden"),
        },
      };
    }
    if (msg.includes("EXTENSION_ALREADY_REVIEWED")) {
      return {
        success: false,
        error: {
          code: DEADLINE_ERROR_CODES.EXTENSION_ALREADY_REVIEWED,
          message: tReq("deadlines.feedback.extensionAlreadyReviewed"),
        },
      };
    }
    if (msg.includes("STAGE_CHANGED")) {
      return {
        success: false,
        error: {
          code: DEADLINE_ERROR_CODES.STAGE_CHANGED,
          message: tReq("deadlines.feedback.stageChanged"),
        },
      };
    }

    return {
      success: false,
      error: {
        code: DEADLINE_ERROR_CODES.ACTION_FAILED,
        message: tReq("deadlines.feedback.respondExtensionFailed"),
      },
    };
  }

  const payload =
    data && typeof data === "object" && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : {};
  const requestId =
    typeof payload.request_id === "string" ? payload.request_id : "";

  if (requestId) {
    revalidateDeadlineRoutes(requestId);
    const refreshed = await getRequestDeadlineData(requestId);
    if (refreshed) {
      return { success: true, data: refreshed };
    }
  }

  return {
    success: false,
    error: {
      code: DEADLINE_ERROR_CODES.ACTION_FAILED,
      message: tReq("feedback.genericError"),
    },
  };
}
