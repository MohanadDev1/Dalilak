"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import type { ZodError } from "zod";

import {
  ADMIN_PERMISSIONS,
  type AdminPermission,
  requireAdminPermission,
} from "@/features/admin/lib/admin-permissions";
import {
  PUBLIC_CACHE_TAGS,
  revalidatePublicCatalogTags,
} from "@/lib/cache/public-cache";
import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import { isLaravelR08AdapterEnabled, isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  buildAdminQueryString,
  laravelAdminFetch,
} from "@/features/admin/lib/laravel-admin-client";
import type { ActionResult, Locale } from "@/types";
import {
  ADMIN_REVIEWS_ERROR_CODES,
  adminReviewListFilterSchema,
  createDeleteReviewSchema,
  createHideReviewSchema,
  createUnhideReviewSchema,
  mapAdminReviewListRpcPayload,
  parseAdminReviewRpcError,
  type AdminReviewErrorCode,
  type AdminReviewValidationMessages,
} from "../lib/review-admin-schemas";
import { queryAdminReviewsList } from "../queries/admin-review-queries";
import type {
  AdminReviewListFilters,
  AdminReviewListResult,
  DeleteAdminReviewInput,
  DeleteAdminReviewResult,
  HideAdminReviewInput,
  HideAdminReviewResult,
  UnhideAdminReviewInput,
  UnhideAdminReviewResult,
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

function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

async function getValidationMessages(
  locale: Locale,
): Promise<AdminReviewValidationMessages> {
  const t = await getTranslations({ locale, namespace: "AdminReviews" });
  return {
    invalidId: t("validation.invalidId"),
    reasonRequired: t("validation.reasonRequired"),
    reasonMinLength: t("validation.reasonMinLength"),
    reasonMaxLength: t("validation.reasonMaxLength"),
    confirmationRequired: t("validation.confirmationRequired"),
    confirmationWordMismatch: t("validation.confirmationWordMismatch"),
  };
}

async function authorizeAdminReviewsActor(
  locale: Locale,
  requiredPermission: AdminPermission,
): Promise<
  | { ok: true; adminUserId: string }
  | {
      ok: false;
      result: { success: false; error: { code: string; message: string } };
    }
> {
  const t = await getTranslations({ locale, namespace: "AdminReviews" });

  if (!isLaravelR08AdapterEnabled() && !isSupabaseConfigured()) {
    return {
      ok: false,
      result: {
        success: false,
        error: {
          code: ADMIN_REVIEWS_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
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
            ? ADMIN_REVIEWS_ERROR_CODES.UNAUTHORIZED
            : ADMIN_REVIEWS_ERROR_CODES.FORBIDDEN,
          message: isUnauth
            ? t("feedback.unauthorized")
            : requiredPermission === ADMIN_PERMISSIONS.REVIEWS_MANAGE
              ? t("feedback.managePermissionDenied")
              : t("feedback.forbidden"),
        },
      },
    };
  }

  return { ok: true, adminUserId: permCheck.admin.userId };
}

async function resolveLocalizedErrorMessage(
  code: AdminReviewErrorCode,
  locale: Locale,
): Promise<string> {
  const t = await getTranslations({ locale, namespace: "AdminReviews" });
  switch (code) {
    case ADMIN_REVIEWS_ERROR_CODES.UNAUTHORIZED:
      return t("feedback.unauthorized");
    case ADMIN_REVIEWS_ERROR_CODES.FORBIDDEN:
      return t("feedback.managePermissionDenied");
    case ADMIN_REVIEWS_ERROR_CODES.REASON_REQUIRED:
      return t("validation.reasonRequired");
    case ADMIN_REVIEWS_ERROR_CODES.CONFIRMATION_REQUIRED:
      return t("validation.confirmationRequired");
    case ADMIN_REVIEWS_ERROR_CODES.NOT_FOUND:
      return t("feedback.notFound");
    case ADMIN_REVIEWS_ERROR_CODES.ALREADY_HIDDEN:
      return t("feedback.alreadyHidden");
    case ADMIN_REVIEWS_ERROR_CODES.ALREADY_VISIBLE:
      return t("feedback.alreadyVisible");
    case ADMIN_REVIEWS_ERROR_CODES.IMMUTABLE_CONTENT_FORBIDDEN:
      return t("feedback.immutableContentForbidden");
    case ADMIN_REVIEWS_ERROR_CODES.MIGRATION_REQUIRED:
      return t("feedback.migrationRequired");
    case ADMIN_REVIEWS_ERROR_CODES.VALIDATION_ERROR:
      return t("feedback.validationError");
    case ADMIN_REVIEWS_ERROR_CODES.SUPABASE_NOT_CONFIGURED:
      return t("feedback.supabaseNotConfigured");
    default:
      return t("feedback.genericError");
  }
}

/**
 * Revalidates admin dashboards, public provider profile pages, search results,
 * home highlights, and public catalog cache tags after any review moderation
 * change so visible reviews and provider average ratings update immediately.
 */
function revalidateReviewModerationCaches(
  providerSlug?: string | null,
  serviceRequestId?: string | null,
): void {
  revalidatePath("/ar/admin/reviews");
  revalidatePath("/en/admin/reviews");
  revalidatePath("/ar/admin/dashboard");
  revalidatePath("/en/admin/dashboard");
  revalidatePath("/ar/admin/providers");
  revalidatePath("/en/admin/providers");
  revalidatePath("/ar/admin/services");
  revalidatePath("/en/admin/services");
  revalidatePath("/ar");
  revalidatePath("/en");
  revalidatePath(`/ar${ROUTES.search}`);
  revalidatePath(`/en${ROUTES.search}`);
  revalidatePath(`/ar${ROUTES.providers}`);
  revalidatePath(`/en${ROUTES.providers}`);
  revalidatePath("/ar/provider/dashboard");
  revalidatePath("/en/provider/dashboard");

  if (providerSlug && providerSlug.trim().length > 0) {
    const cleanSlug = providerSlug.trim();
    revalidatePath(`/ar${ROUTES.providers}/${cleanSlug}`);
    revalidatePath(`/en${ROUTES.providers}/${cleanSlug}`);
  }

  if (serviceRequestId && serviceRequestId.trim().length > 0) {
    const cleanReqId = serviceRequestId.trim();
    revalidatePath(`/ar/customer/requests/${cleanReqId}`);
    revalidatePath(`/en/customer/requests/${cleanReqId}`);
    revalidatePath(`/ar/provider/requests/${cleanReqId}`);
    revalidatePath(`/en/provider/requests/${cleanReqId}`);
    revalidatePath(`/ar/admin/requests/${cleanReqId}`);
    revalidatePath(`/en/admin/requests/${cleanReqId}`);
  }

  revalidatePublicCatalogTags(
    PUBLIC_CACHE_TAGS.reviews,
    PUBLIC_CACHE_TAGS.providers,
    PUBLIC_CACHE_TAGS.services,
    PUBLIC_CACHE_TAGS.home,
    PUBLIC_CACHE_TAGS.catalog,
  );
}

/**
 * Server Action: List reviews for the Admin Reviews Console (`reviews:read`).
 */
export async function listAdminReviewsAction(
  rawFilters: AdminReviewListFilters = {},
  localeInput?: Locale,
): Promise<ActionResult<AdminReviewListResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminReviewsActor(
    locale,
    ADMIN_PERMISSIONS.REVIEWS_READ,
  );
  if (!auth.ok) {
    return auth.result;
  }

  const parsed = adminReviewListFilterSchema.safeParse(rawFilters);
  if (!parsed.success) {
    const message = await resolveLocalizedErrorMessage(
      ADMIN_REVIEWS_ERROR_CODES.VALIDATION_ERROR,
      locale,
    );
    return {
      success: false,
      error: {
        code: ADMIN_REVIEWS_ERROR_CODES.VALIDATION_ERROR,
        message,
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ payload: unknown }>(
      `/api/v1/admin/reviews${buildAdminQueryString({
        search: parsed.data.search || undefined,
        rating: parsed.data.rating ?? undefined,
        visibility: parsed.data.visibility,
        providerId: parsed.data.providerId || undefined,
        customerId: parsed.data.customerId || undefined,
        page: parsed.data.page,
        pageSize: parsed.data.pageSize,
      })}`,
      { method: "GET", locale },
    );
    if (!res.ok) {
      const code = parseAdminReviewRpcError(res.error.code);
      const message = await resolveLocalizedErrorMessage(code, locale);
      return { success: false, error: { code, message } };
    }
    const mapped = mapAdminReviewListRpcPayload(
      res.data.payload,
      parsed.data.page,
      parsed.data.pageSize,
    );
    if (!mapped) {
      const message = await resolveLocalizedErrorMessage(
        ADMIN_REVIEWS_ERROR_CODES.OPERATION_FAILED,
        locale,
      );
      return {
        success: false,
        error: { code: ADMIN_REVIEWS_ERROR_CODES.OPERATION_FAILED, message },
      };
    }
    return { success: true, data: mapped };
  }

  const supabase = await createSupabaseServerClient();
  const queryRes = await queryAdminReviewsList(supabase, parsed.data);

  if (!queryRes.ok) {
    const message = await resolveLocalizedErrorMessage(queryRes.code, locale);
    return {
      success: false,
      error: {
        code: queryRes.code,
        message,
      },
    };
  }

  return {
    success: true,
    data: queryRes.data,
  };
}

/**
 * Server Action: Hide a review with a mandatory moderation reason (`reviews:manage`).
 * Executes atomically via `public.admin_hide_review`, records audit metadata &
 * immutable activity log, never alters rating/comment/customer_id, and
 * revalidates provider rating & marketplace caches.
 */
export async function hideAdminReviewAction(
  input: HideAdminReviewInput,
  localeInput?: Locale,
): Promise<ActionResult<HideAdminReviewResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminReviewsActor(
    locale,
    ADMIN_PERMISSIONS.REVIEWS_MANAGE,
  );
  if (!auth.ok) {
    return auth.result;
  }

  const validationMessages = await getValidationMessages(locale);
  const parsed = createHideReviewSchema(validationMessages).safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: ADMIN_REVIEWS_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? validationMessages.reasonRequired,
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ result: Record<string, unknown> }>(
      `/api/v1/admin/reviews/${encodeURIComponent(parsed.data.reviewId)}/visibility`,
      { method: "PATCH", body: { isVisible: false, reason: parsed.data.reason }, locale },
    );
    if (!res.ok) {
      const code = parseAdminReviewRpcError(res.error.code);
      const message = await resolveLocalizedErrorMessage(code, locale);
      return { success: false, error: { code, message } };
    }
    const payload = res.data.result ?? {};
    const providerSlug = typeof payload.provider_slug === "string" ? payload.provider_slug : null;
    const serviceRequestId = typeof payload.service_request_id === "string" ? payload.service_request_id : null;
    revalidateReviewModerationCaches(providerSlug, serviceRequestId);
    return {
      success: true,
      data: {
        reviewId: typeof payload.review_id === "string" ? payload.review_id : parsed.data.reviewId,
        providerId: typeof payload.provider_id === "string" ? payload.provider_id : "",
        providerSlug,
        serviceRequestId,
        isVisible: false,
        moderatedBy: typeof payload.moderated_by === "string" ? payload.moderated_by : auth.adminUserId,
        moderatedAt: typeof payload.moderated_at === "string" ? payload.moderated_at : new Date().toISOString(),
        moderationReason: typeof payload.moderation_reason === "string" ? payload.moderation_reason : parsed.data.reason,
        providerAverageRating: asNumber(payload.provider_average_rating, 0),
        providerVisibleReviewsCount: asNumber(payload.provider_visible_reviews_count, 0),
        auditLogId: typeof payload.audit_log_id === "string" ? payload.audit_log_id : null,
      },
    };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_hide_review", {
    p_review_id: parsed.data.reviewId,
    p_reason: parsed.data.reason,
  });

  if (error) {
    const code = isMissingRpcError(error)
      ? ADMIN_REVIEWS_ERROR_CODES.MIGRATION_REQUIRED
      : parseAdminReviewRpcError(error.message);
    const message = await resolveLocalizedErrorMessage(code, locale);
    return {
      success: false,
      error: { code, message },
    };
  }

  const payload = asRpcObject(data);
  if (!payload) {
    const message = await resolveLocalizedErrorMessage(
      ADMIN_REVIEWS_ERROR_CODES.OPERATION_FAILED,
      locale,
    );
    return {
      success: false,
      error: {
        code: ADMIN_REVIEWS_ERROR_CODES.OPERATION_FAILED,
        message,
      },
    };
  }

  const providerSlug =
    typeof payload.provider_slug === "string" ? payload.provider_slug : null;
  const serviceRequestId =
    typeof payload.service_request_id === "string"
      ? payload.service_request_id
      : null;

  revalidateReviewModerationCaches(providerSlug, serviceRequestId);

  return {
    success: true,
    data: {
      reviewId:
        typeof payload.review_id === "string"
          ? payload.review_id
          : parsed.data.reviewId,
      providerId:
        typeof payload.provider_id === "string" ? payload.provider_id : "",
      providerSlug,
      serviceRequestId,
      isVisible: false,
      moderatedBy:
        typeof payload.moderated_by === "string"
          ? payload.moderated_by
          : auth.adminUserId,
      moderatedAt:
        typeof payload.moderated_at === "string"
          ? payload.moderated_at
          : new Date().toISOString(),
      moderationReason:
        typeof payload.moderation_reason === "string"
          ? payload.moderation_reason
          : parsed.data.reason,
      providerAverageRating: asNumber(payload.provider_average_rating, 0),
      providerVisibleReviewsCount: asNumber(
        payload.provider_visible_reviews_count,
        0,
      ),
      auditLogId:
        typeof payload.audit_log_id === "string" ? payload.audit_log_id : null,
    },
  };
}

/**
 * Server Action: Restore visibility of a hidden review (`reviews:manage`).
 * Executes atomically via `public.admin_unhide_review`, records an immutable
 * audit log entry, and revalidates provider rating & marketplace caches.
 */
export async function unhideAdminReviewAction(
  input: UnhideAdminReviewInput,
  localeInput?: Locale,
): Promise<ActionResult<UnhideAdminReviewResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminReviewsActor(
    locale,
    ADMIN_PERMISSIONS.REVIEWS_MANAGE,
  );
  if (!auth.ok) {
    return auth.result;
  }

  const validationMessages = await getValidationMessages(locale);
  const parsed = createUnhideReviewSchema(validationMessages).safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: ADMIN_REVIEWS_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? validationMessages.invalidId,
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ result: Record<string, unknown> }>(
      `/api/v1/admin/reviews/${encodeURIComponent(parsed.data.reviewId)}/visibility`,
      { method: "PATCH", body: { isVisible: true, reason: parsed.data.reason ?? null }, locale },
    );
    if (!res.ok) {
      const code = parseAdminReviewRpcError(res.error.code);
      const message = await resolveLocalizedErrorMessage(code, locale);
      return { success: false, error: { code, message } };
    }
    const payload = res.data.result ?? {};
    const providerSlug = typeof payload.provider_slug === "string" ? payload.provider_slug : null;
    const serviceRequestId = typeof payload.service_request_id === "string" ? payload.service_request_id : null;
    revalidateReviewModerationCaches(providerSlug, serviceRequestId);
    return {
      success: true,
      data: {
        reviewId: typeof payload.review_id === "string" ? payload.review_id : parsed.data.reviewId,
        providerId: typeof payload.provider_id === "string" ? payload.provider_id : "",
        providerSlug,
        serviceRequestId,
        isVisible: true,
        moderatedBy: typeof payload.moderated_by === "string" ? payload.moderated_by : auth.adminUserId,
        moderatedAt: typeof payload.moderated_at === "string" ? payload.moderated_at : new Date().toISOString(),
        moderationReason: typeof payload.moderation_reason === "string" ? payload.moderation_reason : null,
        providerAverageRating: asNumber(payload.provider_average_rating, 0),
        providerVisibleReviewsCount: asNumber(payload.provider_visible_reviews_count, 0),
        auditLogId: typeof payload.audit_log_id === "string" ? payload.audit_log_id : null,
      },
    };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_unhide_review", {
    p_review_id: parsed.data.reviewId,
    p_reason: parsed.data.reason ?? null,
  });

  if (error) {
    const code = isMissingRpcError(error)
      ? ADMIN_REVIEWS_ERROR_CODES.MIGRATION_REQUIRED
      : parseAdminReviewRpcError(error.message);
    const message = await resolveLocalizedErrorMessage(code, locale);
    return {
      success: false,
      error: { code, message },
    };
  }

  const payload = asRpcObject(data);
  if (!payload) {
    const message = await resolveLocalizedErrorMessage(
      ADMIN_REVIEWS_ERROR_CODES.OPERATION_FAILED,
      locale,
    );
    return {
      success: false,
      error: {
        code: ADMIN_REVIEWS_ERROR_CODES.OPERATION_FAILED,
        message,
      },
    };
  }

  const providerSlug =
    typeof payload.provider_slug === "string" ? payload.provider_slug : null;
  const serviceRequestId =
    typeof payload.service_request_id === "string"
      ? payload.service_request_id
      : null;

  revalidateReviewModerationCaches(providerSlug, serviceRequestId);

  return {
    success: true,
    data: {
      reviewId:
        typeof payload.review_id === "string"
          ? payload.review_id
          : parsed.data.reviewId,
      providerId:
        typeof payload.provider_id === "string" ? payload.provider_id : "",
      providerSlug,
      serviceRequestId,
      isVisible: true,
      moderatedBy:
        typeof payload.moderated_by === "string"
          ? payload.moderated_by
          : auth.adminUserId,
      moderatedAt:
        typeof payload.moderated_at === "string"
          ? payload.moderated_at
          : new Date().toISOString(),
      moderationReason:
        typeof payload.moderation_reason === "string"
          ? payload.moderation_reason
          : null,
      providerAverageRating: asNumber(payload.provider_average_rating, 0),
      providerVisibleReviewsCount: asNumber(
        payload.provider_visible_reviews_count,
        0,
      ),
      auditLogId:
        typeof payload.audit_log_id === "string" ? payload.audit_log_id : null,
    },
  };
}

/**
 * Server Action: Permanently delete a violating review (`reviews:manage`).
 * Requires double confirmation (explicit checkbox + typed confirmation token +
 * mandatory reason), captures full pre-delete audit snapshot atomically via
 * `public.admin_delete_review`, and revalidates provider rating & caches.
 */
export async function deleteAdminReviewAction(
  input: DeleteAdminReviewInput,
  localeInput?: Locale,
): Promise<ActionResult<DeleteAdminReviewResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminReviewsActor(
    locale,
    ADMIN_PERMISSIONS.REVIEWS_MANAGE,
  );
  if (!auth.ok) {
    return auth.result;
  }

  const validationMessages = await getValidationMessages(locale);
  const parsed = createDeleteReviewSchema(validationMessages).safeParse(input);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const isConfirmationIssue =
      firstIssue?.path[0] === "confirmed" ||
      firstIssue?.path[0] === "confirmationText";
    return {
      success: false,
      error: {
        code: isConfirmationIssue
          ? ADMIN_REVIEWS_ERROR_CODES.CONFIRMATION_REQUIRED
          : ADMIN_REVIEWS_ERROR_CODES.VALIDATION_ERROR,
        message:
          firstIssue?.message ?? validationMessages.confirmationRequired,
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ result: Record<string, unknown> }>(
      `/api/v1/admin/reviews/${encodeURIComponent(parsed.data.reviewId)}${buildAdminQueryString({
        reason: parsed.data.reason,
      })}`,
      { method: "DELETE", locale },
    );
    if (!res.ok) {
      const code = parseAdminReviewRpcError(res.error.code);
      const message = await resolveLocalizedErrorMessage(code, locale);
      return { success: false, error: { code, message } };
    }
    const payload = res.data.result ?? {};
    const providerSlug = typeof payload.provider_slug === "string" ? payload.provider_slug : null;
    const serviceRequestId = typeof payload.service_request_id === "string" ? payload.service_request_id : null;
    revalidateReviewModerationCaches(providerSlug, serviceRequestId);
    return {
      success: true,
      data: {
        reviewId: typeof payload.review_id === "string" ? payload.review_id : parsed.data.reviewId,
        providerId: typeof payload.provider_id === "string" ? payload.provider_id : "",
        providerSlug,
        serviceRequestId,
        deleted: true,
        providerAverageRating: asNumber(payload.provider_average_rating, 0),
        providerVisibleReviewsCount: asNumber(payload.provider_visible_reviews_count, 0),
        auditLogId: typeof payload.audit_log_id === "string" ? payload.audit_log_id : null,
      },
    };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_delete_review", {
    p_review_id: parsed.data.reviewId,
    p_reason: parsed.data.reason,
  });

  if (error) {
    const code = isMissingRpcError(error)
      ? ADMIN_REVIEWS_ERROR_CODES.MIGRATION_REQUIRED
      : parseAdminReviewRpcError(error.message);
    const message = await resolveLocalizedErrorMessage(code, locale);
    return {
      success: false,
      error: { code, message },
    };
  }

  const payload = asRpcObject(data);
  if (!payload) {
    const message = await resolveLocalizedErrorMessage(
      ADMIN_REVIEWS_ERROR_CODES.OPERATION_FAILED,
      locale,
    );
    return {
      success: false,
      error: {
        code: ADMIN_REVIEWS_ERROR_CODES.OPERATION_FAILED,
        message,
      },
    };
  }

  const providerSlug =
    typeof payload.provider_slug === "string" ? payload.provider_slug : null;
  const serviceRequestId =
    typeof payload.service_request_id === "string"
      ? payload.service_request_id
      : null;

  revalidateReviewModerationCaches(providerSlug, serviceRequestId);

  return {
    success: true,
    data: {
      reviewId:
        typeof payload.review_id === "string"
          ? payload.review_id
          : parsed.data.reviewId,
      providerId:
        typeof payload.provider_id === "string" ? payload.provider_id : "",
      providerSlug,
      serviceRequestId,
      deleted: true,
      providerAverageRating: asNumber(payload.provider_average_rating, 0),
      providerVisibleReviewsCount: asNumber(
        payload.provider_visible_reviews_count,
        0,
      ),
      auditLogId:
        typeof payload.audit_log_id === "string" ? payload.audit_log_id : null,
    },
  };
}
