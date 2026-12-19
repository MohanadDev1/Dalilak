"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import type { ZodError } from "zod";

import {
  ADMIN_PERMISSIONS,
  type AdminPermission,
  requireAdminPermission,
} from "@/features/admin/lib/admin-permissions";
import { getPaymentReceiptSignedUrlAction } from "@/features/payments/actions/payment-receipt-actions";
import { getDeliveryFileSignedUrlAction } from "@/features/requests/delivery/actions";
import {
  PUBLIC_CACHE_TAGS,
  revalidatePublicCatalogTags,
} from "@/lib/cache/public-cache";
import { DEFAULT_LOCALE } from "@/lib/constants";
import { isLaravelR08AdapterEnabled, isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { laravelAdminFetch } from "@/features/admin/lib/laravel-admin-client";
import type {
  ActionResult,
  AdminResolveDisputeInput,
  AdminSetEvidenceHoldInput,
  DisputeResolutionOutcome,
  DisputeStatus,
  Locale,
} from "@/types";
import {
  ADMIN_REQUESTS_ERROR_CODES,
  adminRequestListFilterSchema,
  adminRequestUuidSchema,
  createAdminEvidenceHoldSchema,
  createAdminForceCancelSchema,
  createAdminResolveDisputeSchema,
  normalizeAdminRequestStatus,
  parseAdminRequestRpcError,
  type AdminDisputeValidationMessages,
  type AdminRequestErrorCode,
  type AdminRequestValidationMessages,
} from "../lib/request-admin-schemas";
import {
  queryAdminRequestDetail,
  queryAdminRequestsList,
} from "../queries/admin-request-queries";
import type {
  AdminForceCancelRequestInput,
  AdminForceCancelRequestResult,
  AdminRequestDetail,
  AdminRequestListFilters,
  AdminRequestListResult,
  AdminRequestStats,
  AdminResolveDisputeResult,
  AdminSetEvidenceHoldResult,
} from "../types";

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

function isMissingRpcError(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    Boolean(error.message?.includes("Could not find the function"))
  );
}

function formatZodFieldErrors(error: ZodError): Record<string, string[]> {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "root");
    if (!fieldErrors[key]) {
      fieldErrors[key] = [];
    }
    fieldErrors[key].push(issue.message);
  }
  return fieldErrors;
}

function asRpcObject(data: unknown): Record<string, unknown> | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return null;
  }
  return data as Record<string, unknown>;
}

async function getValidationMessages(
  locale: Locale,
): Promise<AdminRequestValidationMessages> {
  const t = await getTranslations({ locale, namespace: "AdminRequests" });
  return {
    invalidId: t("validation.invalidId"),
    reasonRequired: t("validation.reasonRequired"),
    reasonMinLength: t("validation.reasonMinLength"),
    reasonMaxLength: t("validation.reasonMaxLength"),
  };
}

async function getDisputeValidationMessages(
  locale: Locale,
): Promise<AdminDisputeValidationMessages> {
  const t = await getTranslations({ locale, namespace: "AdminRequests" });
  return {
    invalidId: t("validation.invalidId"),
    noteRequired: t("validation.disputeNoteRequired"),
    noteMinLength: t("validation.disputeNoteMinLength"),
    noteMaxLength: t("validation.disputeNoteMaxLength"),
  };
}

async function authorizeAdminRequestsActor(
  locale: Locale,
  requiredPermission: AdminPermission,
): Promise<
  | { ok: true; adminUserId: string }
  | {
      ok: false;
      result: { success: false; error: { code: string; message: string } };
    }
> {
  const t = await getTranslations({ locale, namespace: "AdminRequests" });

  if (!isLaravelR08AdapterEnabled() && !isSupabaseConfigured()) {
    return {
      ok: false,
      result: {
        success: false,
        error: {
          code: ADMIN_REQUESTS_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
          message: t("feedback.supabaseNotConfigured"),
        },
      },
    };
  }

  const permCheck = await requireAdminPermission(requiredPermission, locale);
  if (!permCheck.ok) {
    const isUnauth = permCheck.code === "UNAUTHORIZED";
    return {
      ok: false,
      result: {
        success: false,
        error: {
          code: isUnauth
            ? ADMIN_REQUESTS_ERROR_CODES.UNAUTHORIZED
            : ADMIN_REQUESTS_ERROR_CODES.FORBIDDEN,
          message: isUnauth
            ? t("feedback.unauthorized")
            : requiredPermission === ADMIN_PERMISSIONS.REQUESTS_MANAGE
              ? t("feedback.managePermissionDenied")
              : t("feedback.forbidden"),
        },
      },
    };
  }

  return { ok: true, adminUserId: permCheck.admin.userId };
}

function mapCodeToLocalizedMessage(
  code: AdminRequestErrorCode | string,
  t: Awaited<ReturnType<typeof getTranslations<"AdminRequests">>>,
): string {
  switch (code) {
    case ADMIN_REQUESTS_ERROR_CODES.FORBIDDEN:
      return t("feedback.managePermissionDenied");
    case ADMIN_REQUESTS_ERROR_CODES.UNAUTHORIZED:
      return t("feedback.unauthorized");
    case ADMIN_REQUESTS_ERROR_CODES.NOT_FOUND:
      return t("feedback.notFound");
    case ADMIN_REQUESTS_ERROR_CODES.REASON_REQUIRED:
      return t("validation.reasonRequired");
    case ADMIN_REQUESTS_ERROR_CODES.ALREADY_CANCELLED:
      return t("feedback.alreadyCancelled");
    case ADMIN_REQUESTS_ERROR_CODES.TERMINAL_STATUS_FORBIDDEN:
      return t("feedback.terminalStatusForbidden");
    case ADMIN_REQUESTS_ERROR_CODES.CONCURRENT_STATE_CHANGE:
      return t("feedback.concurrentStateChange");
    case ADMIN_REQUESTS_ERROR_CODES.DISPUTE_ALREADY_RESOLVED:
      return t("feedback.disputeAlreadyResolved");
    case ADMIN_REQUESTS_ERROR_CODES.CONFLICT_OF_INTEREST:
      return t("feedback.conflictOfInterest");
    case ADMIN_REQUESTS_ERROR_CODES.ACTIVE_DISPUTE_REQUIRES_HOLD:
      return t("feedback.activeDisputeRequiresHold");
    case ADMIN_REQUESTS_ERROR_CODES.PAYMENT_GATE_BLOCKED:
      return t("feedback.paymentGateBlocked");
    case ADMIN_REQUESTS_ERROR_CODES.DELIVERY_NOT_FOUND:
      return t("feedback.deliveryEvidenceRequired");
    case ADMIN_REQUESTS_ERROR_CODES.INVALID_STATUS_TRANSITION:
      return t("feedback.invalidStatusTransition");
    case ADMIN_REQUESTS_ERROR_CODES.MIGRATION_REQUIRED:
      return t("feedback.migrationRequired");
    case ADMIN_REQUESTS_ERROR_CODES.VALIDATION_ERROR:
      return t("feedback.validationError");
    case ADMIN_REQUESTS_ERROR_CODES.QUERY_FAILED:
      return t("feedback.loadError");
    default:
      return t("feedback.genericError");
  }
}

/**
 * Lists platform service requests with pagination, multi-facet filtering,
 * auto-cancel expiration urgency flags, and status breakdown stats.
 * Requires `requests:read`.
 */
export async function listAdminServiceRequestsAction(
  filters: AdminRequestListFilters = {},
  localeInput?: string,
): Promise<ActionResult<AdminRequestListResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminRequestsActor(
    locale,
    ADMIN_PERMISSIONS.REQUESTS_READ,
  );
  if (!auth.ok) return auth.result;

  const t = await getTranslations({ locale, namespace: "AdminRequests" });
  const parsed = adminRequestListFilterSchema.safeParse(filters);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: ADMIN_REQUESTS_ERROR_CODES.VALIDATION_ERROR,
        message: t("feedback.validationError"),
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  const res = await queryAdminRequestsList(parsed.data);
  if (!res.ok) {
    return {
      success: false,
      error: {
        code: res.code,
        message: mapCodeToLocalizedMessage(res.code, t),
      },
    };
  }

  return { success: true, data: res.data };
}

/**
 * Fetches live platform request statistics grouped by status & auto-cancel
 * urgency. Requires `requests:read`.
 */
export async function getAdminRequestStatsAction(
  localeInput?: string,
): Promise<ActionResult<AdminRequestStats>> {
  const res = await listAdminServiceRequestsAction(
    { page: 1, pageSize: 1 },
    localeInput,
  );
  if (!res.success) return res;
  return { success: true, data: res.data.stats };
}

/**
 * Fetches full details for a single service request including customer,
 * provider, service, payment terms & receipts, chronological status history,
 * and permission-scoped audit logs. Requires `requests:read`.
 */
export async function getAdminRequestDetailAction(
  requestId: string,
  localeInput?: string,
): Promise<ActionResult<AdminRequestDetail>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminRequestsActor(
    locale,
    ADMIN_PERMISSIONS.REQUESTS_READ,
  );
  if (!auth.ok) return auth.result;

  const t = await getTranslations({ locale, namespace: "AdminRequests" });
  const parsedId = adminRequestUuidSchema.safeParse(requestId);
  if (!parsedId.success) {
    return {
      success: false,
      error: {
        code: ADMIN_REQUESTS_ERROR_CODES.VALIDATION_ERROR,
        message: t("validation.invalidId"),
      },
    };
  }

  const res = await queryAdminRequestDetail(parsedId.data);
  if (!res.ok) {
    return {
      success: false,
      error: {
        code: res.code,
        message: mapCodeToLocalizedMessage(res.code, t),
      },
    };
  }

  return { success: true, data: res.data };
}

/**
 * Generates a short-lived signed URL for inspecting a customer-uploaded
 * transfer receipt from the Admin Requests console. Requires `requests:read`.
 */
export async function getAdminPaymentReceiptSignedUrlAction(
  receiptId: string,
  localeInput?: string,
): Promise<
  ActionResult<{
    signedUrl: string;
    mimeType: string;
    fileName: string;
  }>
> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminRequestsActor(
    locale,
    ADMIN_PERMISSIONS.REQUESTS_READ,
  );
  if (!auth.ok) return auth.result;

  const t = await getTranslations({ locale, namespace: "AdminRequests" });
  const parsedId = adminRequestUuidSchema.safeParse(receiptId);
  if (!parsedId.success) {
    return {
      success: false,
      error: {
        code: ADMIN_REQUESTS_ERROR_CODES.VALIDATION_ERROR,
        message: t("validation.invalidId"),
      },
    };
  }

  const signedRes = await getPaymentReceiptSignedUrlAction(
    parsedId.data,
    locale,
  );
  if (!signedRes.success) {
    return {
      success: false,
      error: {
        code: signedRes.error.code,
        message: t("feedback.receiptPreviewFailed"),
      },
    };
  }

  return {
    success: true,
    data: {
      signedUrl: signedRes.data.signedUrl,
      mimeType: signedRes.data.mimeType,
      fileName: signedRes.data.fileName,
    },
  };
}

/**
 * Generates a short-lived signed URL for inspecting a private delivery
 * evidence file from the Admin Requests console. Requires `requests:read`.
 */
export async function getAdminDeliveryFileSignedUrlAction(
  fileId: string,
  localeInput?: string,
): Promise<
  ActionResult<{
    signedUrl: string;
    mimeType: string;
    fileName: string;
  }>
> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminRequestsActor(
    locale,
    ADMIN_PERMISSIONS.REQUESTS_READ,
  );
  if (!auth.ok) return auth.result;

  const t = await getTranslations({ locale, namespace: "AdminRequests" });
  const parsedId = adminRequestUuidSchema.safeParse(fileId);
  if (!parsedId.success) {
    return {
      success: false,
      error: {
        code: ADMIN_REQUESTS_ERROR_CODES.VALIDATION_ERROR,
        message: t("validation.invalidId"),
      },
    };
  }

  const signedRes = await getDeliveryFileSignedUrlAction(parsedId.data, locale);
  if (!signedRes.success) {
    return {
      success: false,
      error: {
        code: signedRes.error.code,
        message: t("feedback.deliveryFilePreviewFailed"),
      },
    };
  }

  return {
    success: true,
    data: {
      signedUrl: signedRes.data.signedUrl,
      mimeType: signedRes.data.mimeType,
      fileName: signedRes.data.fileName,
    },
  };
}

/**
 * Executes an atomic, concurrency-safe Admin Force Cancel on an active
 * non-terminal service request (`pending`, `accepted`, or `in_progress`).
 *
 * Atomically updates `service_requests.status = 'cancelled'`, records
 * `request_status_history` (`actor_type = 'admin'`), records an immutable
 * `admin_activity_logs` entry, and dispatches localized notifications to
 * BOTH customer and provider. Requires `requests:manage`.
 */
export async function forceCancelAdminServiceRequestAction(
  input: AdminForceCancelRequestInput,
  localeInput?: string,
): Promise<ActionResult<AdminForceCancelRequestResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminRequestsActor(
    locale,
    ADMIN_PERMISSIONS.REQUESTS_MANAGE,
  );
  if (!auth.ok) return auth.result;

  const t = await getTranslations({ locale, namespace: "AdminRequests" });
  const messages = await getValidationMessages(locale);
  const parsed = createAdminForceCancelSchema(messages).safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: ADMIN_REQUESTS_ERROR_CODES.VALIDATION_ERROR,
        message: t("feedback.validationError"),
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ result: Record<string, unknown> }>(
      `/api/v1/admin/requests/${encodeURIComponent(parsed.data.requestId)}/force-cancel`,
      { method: "POST", body: { reason: parsed.data.reason }, locale },
    );
    if (!res.ok) {
      const mapped = parseAdminRequestRpcError(res.error.code);
      return { success: false, error: { code: mapped.code, message: mapCodeToLocalizedMessage(mapped.code, t) } };
    }
    const payload = res.data.result ?? {};
    revalidatePublicCatalogTags(PUBLIC_CACHE_TAGS.home);
    revalidatePath("/ar/admin/requests");
    revalidatePath("/en/admin/requests");
    revalidatePath(`/ar/admin/requests/${parsed.data.requestId}`);
    revalidatePath(`/en/admin/requests/${parsed.data.requestId}`);
    revalidatePath("/ar/admin/dashboard");
    revalidatePath("/en/admin/dashboard");
    return {
      success: true,
      data: {
        requestId: parsed.data.requestId,
        previousStatus: normalizeAdminRequestStatus(
          typeof payload.previous_status === "string" ? payload.previous_status : "pending",
        ),
        status: "cancelled",
        actorType: "admin",
        historyEntryId: typeof payload.history_entry_id === "string" ? payload.history_entry_id : null,
        auditLogId: typeof payload.audit_log_id === "string" ? payload.audit_log_id : null,
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc(
      "admin_force_cancel_service_request",
      {
        p_request_id: parsed.data.requestId,
        p_reason: parsed.data.reason,
      },
    );

    if (error) {
      if (isMissingRpcError(error)) {
        return {
          success: false,
          error: {
            code: ADMIN_REQUESTS_ERROR_CODES.MIGRATION_REQUIRED,
            message: t("feedback.migrationRequired"),
          },
        };
      }
      const mapped = parseAdminRequestRpcError(error.message);
      return {
        success: false,
        error: {
          code: mapped.code,
          message: mapCodeToLocalizedMessage(mapped.code, t),
        },
      };
    }

    const payload = asRpcObject(data);

    revalidatePublicCatalogTags(PUBLIC_CACHE_TAGS.home);
    revalidatePath("/ar/admin/requests");
    revalidatePath("/en/admin/requests");
    revalidatePath(`/ar/admin/requests/${parsed.data.requestId}`);
    revalidatePath(`/en/admin/requests/${parsed.data.requestId}`);
    revalidatePath("/ar/admin/dashboard");
    revalidatePath("/en/admin/dashboard");
    revalidatePath(`/ar/customer/requests/${parsed.data.requestId}`);
    revalidatePath(`/en/customer/requests/${parsed.data.requestId}`);
    revalidatePath(`/ar/provider/requests/${parsed.data.requestId}`);
    revalidatePath(`/en/provider/requests/${parsed.data.requestId}`);

    return {
      success: true,
      data: {
        requestId: parsed.data.requestId,
        previousStatus: normalizeAdminRequestStatus(
          typeof payload?.previous_status === "string"
            ? payload.previous_status
            : "pending",
        ),
        status: "cancelled",
        actorType: "admin",
        historyEntryId:
          typeof payload?.history_entry_id === "string"
            ? payload.history_entry_id
            : null,
        auditLogId:
          typeof payload?.audit_log_id === "string"
            ? payload.audit_log_id
            : null,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: ADMIN_REQUESTS_ERROR_CODES.ACTION_FAILED,
        message: t("feedback.genericError"),
      },
    };
  }
}

/**
 * Resolves an open/under-review transaction dispute strictly through the
 * audited `admin_resolve_request_dispute` RPC. Never grants unrestricted order
 * completion or receipt confirmation powers. Requires explicit `disputes:resolve`.
 */
export async function adminResolveRequestDisputeAction(
  input: AdminResolveDisputeInput,
  localeInput?: string,
): Promise<ActionResult<AdminResolveDisputeResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminRequestsActor(
    locale,
    ADMIN_PERMISSIONS.DISPUTES_RESOLVE,
  );
  if (!auth.ok) return auth.result;

  const t = await getTranslations({ locale, namespace: "AdminRequests" });
  const messages = await getDisputeValidationMessages(locale);
  const parsed = createAdminResolveDisputeSchema(messages).safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: ADMIN_REQUESTS_ERROR_CODES.VALIDATION_ERROR,
        message: t("feedback.validationError"),
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ resolution: Record<string, unknown> }>(
      `/api/v1/admin/disputes/${encodeURIComponent(parsed.data.disputeId)}/resolve`,
      {
        method: "POST",
        body: {
          resolutionOutcome: parsed.data.resolutionOutcome,
          resolutionNote: parsed.data.resolutionNote,
          keepEvidenceHold: parsed.data.keepEvidenceHold,
          findingsSummary: parsed.data.resolutionNote,
          participantVisibleReason: parsed.data.resolutionNote,
        },
        locale,
      },
    );
    if (!res.ok) {
      const mapped = parseAdminRequestRpcError(res.error.code);
      return { success: false, error: { code: mapped.code, message: mapCodeToLocalizedMessage(mapped.code, t) } };
    }
    const payload = res.data.resolution ?? {};
    const requestId = typeof payload.request_id === "string" ? payload.request_id : "";
    revalidatePublicCatalogTags(PUBLIC_CACHE_TAGS.home);
    revalidatePath("/ar/admin/requests");
    revalidatePath("/en/admin/requests");
    revalidatePath("/ar/admin/disputes");
    revalidatePath("/en/admin/disputes");
    if (requestId) {
      revalidatePath(`/ar/admin/requests/${requestId}`);
      revalidatePath(`/en/admin/requests/${requestId}`);
    }
    const rawDisputeStatus = typeof payload.dispute_status === "string" ? payload.dispute_status : "resolved_resume";
    const disputeStatus: DisputeStatus =
      rawDisputeStatus === "resolved_cancelled" ||
      rawDisputeStatus === "resolved_completed" ||
      rawDisputeStatus === "dismissed"
        ? rawDisputeStatus
        : "resolved_resume";
    const rawOutcome = typeof payload.resolution_outcome === "string" ? payload.resolution_outcome : parsed.data.resolutionOutcome;
    const resolutionOutcome: DisputeResolutionOutcome =
      rawOutcome === "admin_cancel_order" ||
      rawOutcome === "exceptional_complete_order" ||
      rawOutcome === "dismiss_dispute"
        ? rawOutcome
        : "resume_normal_workflow";
    return {
      success: true,
      data: {
        disputeId: parsed.data.disputeId,
        requestId,
        disputeStatus,
        resolutionOutcome,
        orderStatus: normalizeAdminRequestStatus(
          typeof payload.order_status === "string" ? payload.order_status : "in_progress",
        ),
        evidencePreservationHold: Boolean(payload.evidence_preservation_hold),
        auditLogId: typeof payload.audit_log_id === "string" ? payload.audit_log_id : null,
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_resolve_request_dispute", {
      p_dispute_id: parsed.data.disputeId,
      p_resolution_outcome: parsed.data.resolutionOutcome,
      p_resolution_note: parsed.data.resolutionNote,
      p_keep_evidence_hold: parsed.data.keepEvidenceHold,
      p_findings_summary: parsed.data.resolutionNote,
      p_participant_visible_reason: parsed.data.resolutionNote,
    });

    if (error) {
      if (isMissingRpcError(error)) {
        return {
          success: false,
          error: {
            code: ADMIN_REQUESTS_ERROR_CODES.MIGRATION_REQUIRED,
            message: t("feedback.migrationRequired"),
          },
        };
      }
      const mapped = parseAdminRequestRpcError(error.message);
      return {
        success: false,
        error: {
          code: mapped.code,
          message: mapCodeToLocalizedMessage(mapped.code, t),
        },
      };
    }

    const payload = asRpcObject(data);
    const requestId =
      typeof payload?.request_id === "string" ? payload.request_id : "";

    revalidatePublicCatalogTags(PUBLIC_CACHE_TAGS.home);
    revalidatePath("/ar/admin/requests");
    revalidatePath("/en/admin/requests");
    revalidatePath("/ar/admin/payments");
    revalidatePath("/en/admin/payments");
    revalidatePath("/ar/admin/dashboard");
    revalidatePath("/en/admin/dashboard");
    if (requestId) {
      revalidatePath(`/ar/admin/requests/${requestId}`);
      revalidatePath(`/en/admin/requests/${requestId}`);
      revalidatePath(`/ar/customer/requests/${requestId}`);
      revalidatePath(`/en/customer/requests/${requestId}`);
      revalidatePath(`/ar/provider/requests/${requestId}`);
      revalidatePath(`/en/provider/requests/${requestId}`);
    }

    const rawDisputeStatus =
      typeof payload?.dispute_status === "string"
        ? payload.dispute_status
        : "resolved_resume";
    const disputeStatus: DisputeStatus =
      rawDisputeStatus === "resolved_cancelled" ||
      rawDisputeStatus === "resolved_completed" ||
      rawDisputeStatus === "dismissed"
        ? rawDisputeStatus
        : "resolved_resume";

    const rawOutcome =
      typeof payload?.resolution_outcome === "string"
        ? payload.resolution_outcome
        : parsed.data.resolutionOutcome;
    const resolutionOutcome: DisputeResolutionOutcome =
      rawOutcome === "admin_cancel_order" ||
      rawOutcome === "exceptional_complete_order" ||
      rawOutcome === "dismiss_dispute"
        ? rawOutcome
        : "resume_normal_workflow";

    return {
      success: true,
      data: {
        disputeId: parsed.data.disputeId,
        requestId,
        disputeStatus,
        resolutionOutcome,
        orderStatus: normalizeAdminRequestStatus(
          typeof payload?.order_status === "string"
            ? payload.order_status
            : "in_progress",
        ),
        evidencePreservationHold: Boolean(payload?.evidence_preservation_hold),
        auditLogId:
          typeof payload?.audit_log_id === "string"
            ? payload.audit_log_id
            : null,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: ADMIN_REQUESTS_ERROR_CODES.ACTION_FAILED,
        message: t("feedback.genericError"),
      },
    };
  }
}

/**
 * Enables or lifts an audited evidence-preservation hold on a transaction.
 * Cannot lift the hold while an unresolved dispute or active appeal window remains open.
 * Requires explicit `disputes:manage` (or `disputes:resolve`).
 */
export async function adminSetRequestEvidenceHoldAction(
  input: AdminSetEvidenceHoldInput,
  localeInput?: string,
): Promise<ActionResult<AdminSetEvidenceHoldResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminRequestsActor(
    locale,
    ADMIN_PERMISSIONS.DISPUTES_MANAGE,
  );
  if (!auth.ok) return auth.result;

  const t = await getTranslations({ locale, namespace: "AdminRequests" });
  const messages = await getDisputeValidationMessages(locale);
  const parsed = createAdminEvidenceHoldSchema(messages).safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: ADMIN_REQUESTS_ERROR_CODES.VALIDATION_ERROR,
        message: t("feedback.validationError"),
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ result: Record<string, unknown> }>(
      `/api/v1/admin/requests/${encodeURIComponent(parsed.data.requestId)}/evidence-hold`,
      {
        method: "PATCH",
        body: { hold: parsed.data.hold, reason: parsed.data.reason },
        locale,
      },
    );
    if (!res.ok) {
      const mapped = parseAdminRequestRpcError(res.error.code);
      return { success: false, error: { code: mapped.code, message: mapCodeToLocalizedMessage(mapped.code, t) } };
    }
    const payload = res.data.result ?? {};
    revalidatePath("/ar/admin/requests");
    revalidatePath("/en/admin/requests");
    revalidatePath(`/ar/admin/requests/${parsed.data.requestId}`);
    revalidatePath(`/en/admin/requests/${parsed.data.requestId}`);
    return {
      success: true,
      data: {
        requestId: parsed.data.requestId,
        evidencePreservationHold: Boolean(payload.evidence_preservation_hold),
        auditLogId: typeof payload.audit_log_id === "string" ? payload.audit_log_id : null,
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc(
      "admin_set_request_evidence_hold",
      {
        p_request_id: parsed.data.requestId,
        p_hold: parsed.data.hold,
        p_reason: parsed.data.reason,
      },
    );

    if (error) {
      if (isMissingRpcError(error)) {
        return {
          success: false,
          error: {
            code: ADMIN_REQUESTS_ERROR_CODES.MIGRATION_REQUIRED,
            message: t("feedback.migrationRequired"),
          },
        };
      }
      const mapped = parseAdminRequestRpcError(error.message);
      return {
        success: false,
        error: {
          code: mapped.code,
          message: mapCodeToLocalizedMessage(mapped.code, t),
        },
      };
    }

    const payload = asRpcObject(data);

    revalidatePath("/ar/admin/requests");
    revalidatePath("/en/admin/requests");
    revalidatePath(`/ar/admin/requests/${parsed.data.requestId}`);
    revalidatePath(`/en/admin/requests/${parsed.data.requestId}`);
    revalidatePath(`/ar/customer/requests/${parsed.data.requestId}`);
    revalidatePath(`/en/customer/requests/${parsed.data.requestId}`);
    revalidatePath(`/ar/provider/requests/${parsed.data.requestId}`);
    revalidatePath(`/en/provider/requests/${parsed.data.requestId}`);

    return {
      success: true,
      data: {
        requestId: parsed.data.requestId,
        evidencePreservationHold: Boolean(payload?.evidence_preservation_hold),
        auditLogId:
          typeof payload?.audit_log_id === "string"
            ? payload.audit_log_id
            : null,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: ADMIN_REQUESTS_ERROR_CODES.ACTION_FAILED,
        message: t("feedback.genericError"),
      },
    };
  }
}
