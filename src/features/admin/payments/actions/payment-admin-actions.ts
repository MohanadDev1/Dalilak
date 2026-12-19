"use server";

import { getTranslations } from "next-intl/server";
import type { ZodError } from "zod";

import {
  ADMIN_PERMISSIONS,
  requireAdminPermission,
} from "@/features/admin/lib/admin-permissions";
import { PAYMENT_RECEIPTS_BUCKET } from "@/features/payments/constants";
import { getDeliveryFileSignedUrlAction } from "@/features/requests/delivery/actions";
import { DEFAULT_LOCALE } from "@/lib/constants";
import { isLaravelR08AdapterEnabled, isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  buildAdminQueryString,
  laravelAdminFetch,
} from "@/features/admin/lib/laravel-admin-client";
import type { ActionResult, Locale } from "@/types";
import type { AllowedReceiptMimeType } from "@/types/payment";
import {
  ADMIN_PAYMENTS_ERROR_CODES,
  ADMIN_RECEIPT_SIGNED_URL_TTL_SECONDS,
  adminPaymentListFilterSchema,
  adminPaymentReceiptUuidSchema,
  type AdminPaymentErrorCode,
} from "../lib/payment-admin-schemas";
import {
  queryAdminPaymentReceiptDetail,
  queryAdminPaymentReceiptsList,
} from "../queries/admin-payment-queries";
import type {
  AdminPaymentListFilters,
  AdminPaymentListResult,
  AdminPaymentReceiptDetail,
  AdminPaymentSignedUrlResult,
} from "../types";

/**
 * STRICT READ-ONLY OVERSIGHT MODULE (WP-08):
 * This file intentionally exports ONLY read-only oversight Server Actions
 * gated by `payments:read`. Administrators NEVER confirm, reject, or modify
 * local transfer receipt statuses here — confirmation belongs exclusively to
 * the assigned service provider under RLS and the existing payment workflow.
 */

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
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

async function authorizePaymentsOversightActor(
  locale: Locale,
): Promise<
  | { ok: true; adminUserId: string }
  | {
      ok: false;
      result: { success: false; error: { code: string; message: string } };
    }
> {
  const t = await getTranslations({ locale, namespace: "AdminPayments" });

  if (!isLaravelR08AdapterEnabled() && !isSupabaseConfigured()) {
    return {
      ok: false,
      result: {
        success: false,
        error: {
          code: ADMIN_PAYMENTS_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
          message: t("feedback.supabaseNotConfigured"),
        },
      },
    };
  }

  const permCheck = await requireAdminPermission(
    ADMIN_PERMISSIONS.PAYMENTS_READ,
    locale,
  );
  if (!permCheck.ok) {
    const isUnauth = permCheck.code === "UNAUTHORIZED";
    return {
      ok: false,
      result: {
        success: false,
        error: {
          code: isUnauth
            ? ADMIN_PAYMENTS_ERROR_CODES.UNAUTHORIZED
            : ADMIN_PAYMENTS_ERROR_CODES.FORBIDDEN,
          message: isUnauth
            ? t("feedback.unauthorized")
            : t("feedback.forbidden"),
        },
      },
    };
  }

  return { ok: true, adminUserId: permCheck.admin.userId };
}

async function resolveLocalizedPaymentError(
  code: AdminPaymentErrorCode,
  locale: Locale,
): Promise<string> {
  const t = await getTranslations({ locale, namespace: "AdminPayments" });
  switch (code) {
    case ADMIN_PAYMENTS_ERROR_CODES.UNAUTHORIZED:
      return t("feedback.unauthorized");
    case ADMIN_PAYMENTS_ERROR_CODES.FORBIDDEN:
      return t("feedback.forbidden");
    case ADMIN_PAYMENTS_ERROR_CODES.NOT_FOUND:
      return t("feedback.notFound");
    case ADMIN_PAYMENTS_ERROR_CODES.PREVIEW_FAILED:
      return t("feedback.previewFailed");
    case ADMIN_PAYMENTS_ERROR_CODES.VALIDATION_ERROR:
      return t("feedback.validationError");
    case ADMIN_PAYMENTS_ERROR_CODES.SUPABASE_NOT_CONFIGURED:
      return t("feedback.supabaseNotConfigured");
    default:
      return t("feedback.genericError");
  }
}

/**
 * Server Action (Read-Only): Fetch paginated local transfer receipts with
 * status, currency, upload date, overdue (>48h), and search filters (`payments:read`).
 */
export async function listAdminPaymentReceiptsAction(
  rawFilters: AdminPaymentListFilters = {},
  localeInput?: Locale,
): Promise<ActionResult<AdminPaymentListResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizePaymentsOversightActor(locale);
  if (!auth.ok) {
    return auth.result;
  }

  const parsed = adminPaymentListFilterSchema.safeParse(rawFilters);
  if (!parsed.success) {
    const message = await resolveLocalizedPaymentError(
      ADMIN_PAYMENTS_ERROR_CODES.VALIDATION_ERROR,
      locale,
    );
    return {
      success: false,
      error: {
        code: ADMIN_PAYMENTS_ERROR_CODES.VALIDATION_ERROR,
        message,
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ payments: AdminPaymentListResult }>(
      `/api/v1/admin/payments${buildAdminQueryString({
        search: parsed.data.search || undefined,
        status: parsed.data.status,
        currency: parsed.data.currency,
        overdueOnly: parsed.data.overdueOnly ? "true" : undefined,
        dateFrom: parsed.data.dateFrom || undefined,
        dateTo: parsed.data.dateTo || undefined,
        page: parsed.data.page,
        pageSize: parsed.data.pageSize,
      })}`,
      { method: "GET", locale },
    );
    if (!res.ok || !res.data.payments) {
      const code =
        res.status === 403
          ? ADMIN_PAYMENTS_ERROR_CODES.FORBIDDEN
          : ADMIN_PAYMENTS_ERROR_CODES.OPERATION_FAILED;
      const message = await resolveLocalizedPaymentError(code, locale);
      return { success: false, error: { code, message } };
    }
    return { success: true, data: res.data.payments };
  }

  const supabase = await createSupabaseServerClient();
  const res = await queryAdminPaymentReceiptsList(supabase, parsed.data);
  if (!res.ok) {
    const message = await resolveLocalizedPaymentError(res.code, locale);
    return {
      success: false,
      error: {
        code: res.code,
        message,
      },
    };
  }

  return {
    success: true,
    data: res.data,
  };
}

/**
 * Server Action (Read-Only): Fetch complete receipt oversight detail, linked
 * request context, sibling receipt history, and chronological
 * `payment_receipt_audit_logs` (`payments:read`).
 */
export async function getAdminPaymentReceiptDetailAction(
  receiptId: string,
  localeInput?: Locale,
): Promise<ActionResult<AdminPaymentReceiptDetail>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizePaymentsOversightActor(locale);
  if (!auth.ok) {
    return auth.result;
  }

  const parsed = adminPaymentReceiptUuidSchema.safeParse(receiptId);
  if (!parsed.success) {
    const message = await resolveLocalizedPaymentError(
      ADMIN_PAYMENTS_ERROR_CODES.VALIDATION_ERROR,
      locale,
    );
    return {
      success: false,
      error: {
        code: ADMIN_PAYMENTS_ERROR_CODES.VALIDATION_ERROR,
        message,
      },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ detail: AdminPaymentReceiptDetail }>(
      `/api/v1/admin/payments/${encodeURIComponent(parsed.data)}`,
      { method: "GET", locale },
    );
    if (!res.ok || !res.data.detail) {
      const code =
        res.status === 404
          ? ADMIN_PAYMENTS_ERROR_CODES.NOT_FOUND
          : res.status === 403
            ? ADMIN_PAYMENTS_ERROR_CODES.FORBIDDEN
            : ADMIN_PAYMENTS_ERROR_CODES.OPERATION_FAILED;
      const message = await resolveLocalizedPaymentError(code, locale);
      return { success: false, error: { code, message } };
    }
    const rawDetail = res.data.detail;
    return {
      success: true,
      data: {
        ...rawDetail,
        uploadedBy: rawDetail.uploadedBy ?? rawDetail.customer?.id ?? "",
        uploadedByName: rawDetail.uploadedByName ?? rawDetail.customer?.fullName ?? null,
        siblingReceipts: (rawDetail.siblingReceipts ?? []).map((s) => ({
          ...s,
          transferChannelName: s.transferChannelName ?? rawDetail.transferChannelName,
          transferReference: s.transferReference ?? null,
        })),
      },
    };
  }

  const supabase = await createSupabaseServerClient();
  const res = await queryAdminPaymentReceiptDetail(supabase, parsed.data);
  if (!res.ok) {
    const message = await resolveLocalizedPaymentError(res.code, locale);
    return {
      success: false,
      error: {
        code: res.code,
        message,
      },
    };
  }

  return {
    success: true,
    data: res.data,
  };
}

/**
 * Server Action (Read-Only): Generates a strictly short-lived (5-minute / 300s)
 * Signed URL to preview a private receipt image or PDF in `payment-receipts`
 * bucket (`payments:read`).
 *
 * Security:
 * - Enforces `requireAdminPermission(ADMIN_PERMISSIONS.PAYMENTS_READ)` server-side.
 * - Uses authenticated user-scoped client (respects Storage & DB RLS; never bypasses RLS).
 * - Never returns raw `receipt_storage_path` to the client.
 */
export async function getAdminPaymentReceiptSignedUrlAction(
  receiptId: string,
  localeInput?: Locale,
): Promise<ActionResult<AdminPaymentSignedUrlResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizePaymentsOversightActor(locale);
  if (!auth.ok) {
    return auth.result;
  }

  const parsed = adminPaymentReceiptUuidSchema.safeParse(receiptId);
  if (!parsed.success) {
    const message = await resolveLocalizedPaymentError(
      ADMIN_PAYMENTS_ERROR_CODES.VALIDATION_ERROR,
      locale,
    );
    return {
      success: false,
      error: {
        code: ADMIN_PAYMENTS_ERROR_CODES.VALIDATION_ERROR,
        message,
      },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{
      signedUrl: string;
      mimeType: AllowedReceiptMimeType;
      fileName: string;
      expiresInSeconds?: number;
    }>(
      `/api/v1/payments/receipts/${encodeURIComponent(parsed.data)}/file-url`,
      { method: "GET", locale },
    );
    if (!res.ok || !res.data.signedUrl) {
      const code =
        res.status === 403
          ? ADMIN_PAYMENTS_ERROR_CODES.FORBIDDEN
          : res.status === 404
            ? ADMIN_PAYMENTS_ERROR_CODES.NOT_FOUND
            : ADMIN_PAYMENTS_ERROR_CODES.PREVIEW_FAILED;
      const message = await resolveLocalizedPaymentError(code, locale);
      return { success: false, error: { code, message } };
    }
    return {
      success: true,
      data: {
        signedUrl: res.data.signedUrl,
        mimeType: res.data.mimeType,
        fileName: res.data.fileName,
        expiresInSeconds: res.data.expiresInSeconds ?? ADMIN_RECEIPT_SIGNED_URL_TTL_SECONDS,
      },
    };
  }

  const supabase = await createSupabaseServerClient();
  const { data: receipt, error: receiptErr } = await supabase
    .from("payment_receipts")
    .select("id, receipt_storage_path, receipt_mime_type, receipt_file_name")
    .eq("id", parsed.data)
    .maybeSingle<{
      id: string;
      receipt_storage_path: string;
      receipt_mime_type: AllowedReceiptMimeType;
      receipt_file_name: string;
    }>();

  if (receiptErr || !receipt) {
    const code =
      receiptErr?.code === "42501"
        ? ADMIN_PAYMENTS_ERROR_CODES.FORBIDDEN
        : ADMIN_PAYMENTS_ERROR_CODES.NOT_FOUND;
    const message = await resolveLocalizedPaymentError(code, locale);
    return {
      success: false,
      error: { code, message },
    };
  }

  const { data: signed, error: signErr } = await supabase.storage
    .from(PAYMENT_RECEIPTS_BUCKET)
    .createSignedUrl(
      receipt.receipt_storage_path,
      ADMIN_RECEIPT_SIGNED_URL_TTL_SECONDS,
    );

  if (signErr || !signed?.signedUrl) {
    const message = await resolveLocalizedPaymentError(
      ADMIN_PAYMENTS_ERROR_CODES.PREVIEW_FAILED,
      locale,
    );
    return {
      success: false,
      error: {
        code: ADMIN_PAYMENTS_ERROR_CODES.PREVIEW_FAILED,
        message,
      },
    };
  }

  return {
    success: true,
    data: {
      signedUrl: signed.signedUrl,
      mimeType: receipt.receipt_mime_type,
      fileName: receipt.receipt_file_name,
      expiresInSeconds: ADMIN_RECEIPT_SIGNED_URL_TTL_SECONDS,
    },
  };
}

/**
 * Server Action (Read-Only): Generates a short-lived signed URL for inspecting
 * a private delivery evidence file linked to an order on `/admin/payments/[id]`
 * (`payments:read`).
 */
export async function getAdminPaymentDeliveryFileSignedUrlAction(
  fileId: string,
  localeInput?: Locale,
): Promise<
  ActionResult<{
    signedUrl: string;
    mimeType: string;
    fileName: string;
  }>
> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizePaymentsOversightActor(locale);
  if (!auth.ok) {
    return auth.result;
  }

  const parsed = adminPaymentReceiptUuidSchema.safeParse(fileId);
  if (!parsed.success) {
    const message = await resolveLocalizedPaymentError(
      ADMIN_PAYMENTS_ERROR_CODES.VALIDATION_ERROR,
      locale,
    );
    return {
      success: false,
      error: {
        code: ADMIN_PAYMENTS_ERROR_CODES.VALIDATION_ERROR,
        message,
      },
    };
  }

  const signedRes = await getDeliveryFileSignedUrlAction(parsed.data, locale);
  if (!signedRes.success) {
    const message = await resolveLocalizedPaymentError(
      ADMIN_PAYMENTS_ERROR_CODES.PREVIEW_FAILED,
      locale,
    );
    return {
      success: false,
      error: {
        code: signedRes.error.code,
        message,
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
