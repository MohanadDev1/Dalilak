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
import {
  PUBLIC_CACHE_TAGS,
  revalidatePublicCatalogTags,
} from "@/lib/cache/public-cache";
import { DEFAULT_LOCALE } from "@/lib/constants";
import { isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { ActionResult, Locale } from "@/types";
import {
  ADMIN_REQUESTS_ERROR_CODES,
  adminRequestListFilterSchema,
  adminRequestUuidSchema,
  createAdminForceCancelSchema,
  normalizeAdminRequestStatus,
  parseAdminRequestRpcError,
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

  if (!isSupabaseConfigured()) {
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
