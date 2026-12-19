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
import { DEFAULT_LOCALE } from "@/lib/constants";
import { isLaravelR08AdapterEnabled, isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  buildAdminQueryString,
  laravelAdminFetch,
} from "@/features/admin/lib/laravel-admin-client";
import type { ActionResult, Locale, ServicePublicationStatus } from "@/types";
import {
  ADMIN_SERVICES_ERROR_CODES,
  adminServiceListFilterSchema,
  adminServiceUuidSchema,
  createDeactivateServiceSchema,
  createDeleteServiceSchema,
  createReactivateServiceSchema,
  createRecategorizeServiceSchema,
  parseAdminServiceRpcError,
  type AdminServiceErrorCode,
  type ServiceAdminValidationMessages,
} from "../lib/service-admin-schemas";
import {
  queryAdminServiceDetail,
  queryAdminServicesList,
} from "../queries/admin-service-queries";
import type {
  AdminServiceDetail,
  AdminServiceListFilters,
  AdminServiceListResult,
  DeactivateAdminServiceInput,
  DeactivateAdminServiceResult,
  DeleteAdminServiceInput,
  DeleteAdminServiceResult,
  ReactivateAdminServiceInput,
  ReactivateAdminServiceResult,
  RecategorizeAdminServiceInput,
  RecategorizeAdminServiceResult,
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

function parseServiceStatus(value: unknown): ServicePublicationStatus {
  if (value === "published" || value === "draft" || value === "inactive") {
    return value;
  }
  return "inactive";
}

async function getValidationMessages(
  locale: Locale,
): Promise<ServiceAdminValidationMessages> {
  const t = await getTranslations({ locale, namespace: "AdminServices" });
  return {
    invalidId: t("validation.invalidId"),
    reasonRequired: t("validation.reasonRequired"),
    reasonMinLength: t("validation.reasonMinLength"),
    reasonMaxLength: t("validation.reasonMaxLength"),
    categoryRequired: t("validation.categoryRequired"),
    invalidSubcategory: t("validation.invalidSubcategory"),
    confirmationRequired: t("validation.confirmationRequired"),
  };
}

async function authorizeAdminServicesActor(
  locale: Locale,
  requiredPermission: AdminPermission,
): Promise<
  | { ok: true; adminUserId: string }
  | {
      ok: false;
      result: { success: false; error: { code: string; message: string } };
    }
> {
  const t = await getTranslations({ locale, namespace: "AdminServices" });

  if (!isLaravelR08AdapterEnabled() && !isSupabaseConfigured()) {
    return {
      ok: false,
      result: {
        success: false,
        error: {
          code: ADMIN_SERVICES_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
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
            ? ADMIN_SERVICES_ERROR_CODES.UNAUTHORIZED
            : ADMIN_SERVICES_ERROR_CODES.FORBIDDEN,
          message: isUnauth
            ? t("feedback.unauthorized")
            : requiredPermission === ADMIN_PERMISSIONS.SERVICES_MANAGE
              ? t("feedback.managePermissionDenied")
              : t("feedback.forbidden"),
        },
      },
    };
  }

  return { ok: true, adminUserId: permCheck.admin.userId };
}

function mapCodeToLocalizedMessage(
  code: AdminServiceErrorCode | string,
  t: Awaited<ReturnType<typeof getTranslations<"AdminServices">>>,
  count?: number,
): string {
  switch (code) {
    case ADMIN_SERVICES_ERROR_CODES.FORBIDDEN:
      return t("feedback.managePermissionDenied");
    case ADMIN_SERVICES_ERROR_CODES.UNAUTHORIZED:
      return t("feedback.unauthorized");
    case ADMIN_SERVICES_ERROR_CODES.NOT_FOUND:
      return t("feedback.notFound");
    case ADMIN_SERVICES_ERROR_CODES.REASON_REQUIRED:
      return t("validation.reasonRequired");
    case ADMIN_SERVICES_ERROR_CODES.NO_STATUS_CHANGE:
      return t("feedback.noStatusChange");
    case ADMIN_SERVICES_ERROR_CODES.NO_CATEGORY_CHANGE:
      return t("feedback.noCategoryChange");
    case ADMIN_SERVICES_ERROR_CODES.PROVIDER_ACCOUNT_SUSPENDED:
      return t("feedback.providerSuspended");
    case ADMIN_SERVICES_ERROR_CODES.PROVIDER_UNPUBLISHED:
      return t("feedback.providerUnpublished");
    case ADMIN_SERVICES_ERROR_CODES.PROVIDER_IDENTITY_UNAPPROVED:
      return t("feedback.providerIdentityUnapproved");
    case ADMIN_SERVICES_ERROR_CODES.PROVIDER_PUBLICATION_RESTRICTED:
      return t("feedback.providerPublicationRestricted");
    case ADMIN_SERVICES_ERROR_CODES.PROVIDER_REQUIREMENTS_INCOMPLETE:
      return t("feedback.providerRequirementsIncomplete");
    case ADMIN_SERVICES_ERROR_CODES.CATEGORY_INACTIVE:
      return t("feedback.categoryInactive");
    case ADMIN_SERVICES_ERROR_CODES.SUBCATEGORY_INACTIVE:
      return t("feedback.subcategoryInactive");
    case ADMIN_SERVICES_ERROR_CODES.INVALID_CATEGORY:
      return t("feedback.invalidCategory");
    case ADMIN_SERVICES_ERROR_CODES.INVALID_SUBCATEGORY:
      return t("feedback.invalidSubcategory");
    case ADMIN_SERVICES_ERROR_CODES.SERVICE_HAS_ACTIVE_REQUESTS:
      return t("feedback.serviceHasActiveRequests", { count: count ?? 1 });
    case ADMIN_SERVICES_ERROR_CODES.SERVICE_HAS_HISTORICAL_REQUESTS:
      return t("feedback.serviceHasHistoricalRequests", { count: count ?? 1 });
    case ADMIN_SERVICES_ERROR_CODES.MIGRATION_REQUIRED:
      return t("feedback.migrationRequired");
    case ADMIN_SERVICES_ERROR_CODES.VALIDATION_ERROR:
      return t("feedback.validationError");
    case ADMIN_SERVICES_ERROR_CODES.QUERY_FAILED:
      return t("feedback.loadError");
    default:
      return t("feedback.genericError");
  }
}

function revalidateServicesCaches(serviceId?: string): void {
  revalidatePublicCatalogTags(
    PUBLIC_CACHE_TAGS.services,
    PUBLIC_CACHE_TAGS.home,
    PUBLIC_CACHE_TAGS.providers,
    PUBLIC_CACHE_TAGS.categories,
  );
  revalidatePath("/ar/admin/services");
  revalidatePath("/en/admin/services");
  revalidatePath("/ar/admin/dashboard");
  revalidatePath("/en/admin/dashboard");
  revalidatePath("/ar/services");
  revalidatePath("/en/services");
  revalidatePath("/ar/search");
  revalidatePath("/en/search");
  if (serviceId) {
    revalidatePath(`/ar/services/${serviceId}`);
    revalidatePath(`/en/services/${serviceId}`);
  }
}

/**
 * Lists platform services (published, draft, and inactive — including services
 * owned by unpublished or suspended providers) with multi-facet filtering and
 * server-side pagination. Requires `services:read`.
 */
export async function listAdminServicesAction(
  filters: AdminServiceListFilters = {},
  localeInput?: string,
): Promise<ActionResult<AdminServiceListResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminServicesActor(
    locale,
    ADMIN_PERMISSIONS.SERVICES_READ,
  );
  if (!auth.ok) return auth.result;

  const t = await getTranslations({ locale, namespace: "AdminServices" });
  const parsed = adminServiceListFilterSchema.safeParse(filters);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: ADMIN_SERVICES_ERROR_CODES.VALIDATION_ERROR,
        message: t("feedback.validationError"),
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  const queryRes = await queryAdminServicesList(parsed.data);
  if (!queryRes.ok) {
    return {
      success: false,
      error: {
        code: queryRes.code,
        message: mapCodeToLocalizedMessage(queryRes.code, t),
      },
    };
  }

  return { success: true, data: queryRes.data };
}

/**
 * Loads complete quick-preview details for a single service, including ratings,
 * request breakdown, reactivation eligibility, and permission-scoped audit log.
 * Requires `services:read`.
 */
export async function getAdminServiceDetailAction(
  serviceId: string,
  localeInput?: string,
): Promise<ActionResult<AdminServiceDetail>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminServicesActor(
    locale,
    ADMIN_PERMISSIONS.SERVICES_READ,
  );
  if (!auth.ok) return auth.result;

  const t = await getTranslations({ locale, namespace: "AdminServices" });
  const parsedId = adminServiceUuidSchema.safeParse(serviceId);
  if (!parsedId.success) {
    return {
      success: false,
      error: {
        code: ADMIN_SERVICES_ERROR_CODES.VALIDATION_ERROR,
        message: t("validation.invalidId"),
      },
    };
  }

  const detailRes = await queryAdminServiceDetail(parsedId.data);
  if (!detailRes.ok) {
    return {
      success: false,
      error: {
        code: detailRes.code,
        message: mapCodeToLocalizedMessage(detailRes.code, t),
      },
    };
  }

  return { success: true, data: detailRes.data };
}

/**
 * Atomically deactivates a service with a mandatory reason, records an
 * immutable audit entry, notifies the provider, and revalidates public caches.
 * Requires `services:manage`.
 */
export async function deactivateAdminServiceAction(
  input: DeactivateAdminServiceInput,
  localeInput?: string,
): Promise<ActionResult<DeactivateAdminServiceResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminServicesActor(
    locale,
    ADMIN_PERMISSIONS.SERVICES_MANAGE,
  );
  if (!auth.ok) return auth.result;

  const t = await getTranslations({ locale, namespace: "AdminServices" });
  const messages = await getValidationMessages(locale);
  const parsed = createDeactivateServiceSchema(messages).safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: ADMIN_SERVICES_ERROR_CODES.VALIDATION_ERROR,
        message: t("feedback.validationError"),
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ result: Record<string, unknown> }>(
      `/api/v1/admin/services/${encodeURIComponent(parsed.data.serviceId)}/moderation`,
      { method: "POST", body: { action: "deactivate", reason: parsed.data.reason }, locale },
    );
    if (!res.ok) {
      const mapped = parseAdminServiceRpcError(res.error.code);
      return { success: false, error: { code: mapped.code, message: mapCodeToLocalizedMessage(mapped.code, t, mapped.count) } };
    }
    const payload = res.data.result ?? {};
    revalidateServicesCaches(parsed.data.serviceId);
    return {
      success: true,
      data: {
        serviceId: parsed.data.serviceId,
        slug: typeof payload.slug === "string" ? payload.slug : "",
        previousStatus: parseServiceStatus(payload.previous_status),
        status: "inactive",
        auditLogId: typeof payload.audit_log_id === "string" ? payload.audit_log_id : null,
        notificationId: typeof payload.notification_id === "string" ? payload.notification_id : null,
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_deactivate_service", {
      p_service_id: parsed.data.serviceId,
      p_reason: parsed.data.reason,
    });

    if (error) {
      if (isMissingRpcError(error)) {
        return {
          success: false,
          error: {
            code: ADMIN_SERVICES_ERROR_CODES.MIGRATION_REQUIRED,
            message: t("feedback.migrationRequired"),
          },
        };
      }
      const mapped = parseAdminServiceRpcError(error.message);
      return {
        success: false,
        error: {
          code: mapped.code,
          message: mapCodeToLocalizedMessage(mapped.code, t, mapped.count),
        },
      };
    }

    const payload = asRpcObject(data);
    revalidateServicesCaches(parsed.data.serviceId);

    return {
      success: true,
      data: {
        serviceId: parsed.data.serviceId,
        slug: typeof payload?.slug === "string" ? payload.slug : "",
        previousStatus: parseServiceStatus(payload?.previous_status),
        status: "inactive",
        auditLogId:
          typeof payload?.audit_log_id === "string" ? payload.audit_log_id : null,
        notificationId:
          typeof payload?.notification_id === "string"
            ? payload.notification_id
            : null,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: ADMIN_SERVICES_ERROR_CODES.ACTION_FAILED,
        message: t("feedback.genericError"),
      },
    };
  }
}

/**
 * Atomically reactivates/publishes an eligible service after verifying
 * provider account status, provider publication, and category/subcategory
 * active status. Requires `services:manage`.
 */
export async function reactivateAdminServiceAction(
  input: ReactivateAdminServiceInput,
  localeInput?: string,
): Promise<ActionResult<ReactivateAdminServiceResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminServicesActor(
    locale,
    ADMIN_PERMISSIONS.SERVICES_MANAGE,
  );
  if (!auth.ok) return auth.result;

  const t = await getTranslations({ locale, namespace: "AdminServices" });
  const messages = await getValidationMessages(locale);
  const parsed = createReactivateServiceSchema(messages).safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: ADMIN_SERVICES_ERROR_CODES.VALIDATION_ERROR,
        message: t("feedback.validationError"),
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ result: Record<string, unknown> }>(
      `/api/v1/admin/services/${encodeURIComponent(parsed.data.serviceId)}/moderation`,
      { method: "POST", body: { action: "reactivate", reason: parsed.data.reason ?? null }, locale },
    );
    if (!res.ok) {
      const mapped = parseAdminServiceRpcError(res.error.code);
      return { success: false, error: { code: mapped.code, message: mapCodeToLocalizedMessage(mapped.code, t, mapped.count) } };
    }
    const payload = res.data.result ?? {};
    revalidateServicesCaches(parsed.data.serviceId);
    return {
      success: true,
      data: {
        serviceId: parsed.data.serviceId,
        slug: typeof payload.slug === "string" ? payload.slug : "",
        previousStatus: parseServiceStatus(payload.previous_status),
        status: "published",
        auditLogId: typeof payload.audit_log_id === "string" ? payload.audit_log_id : null,
        notificationId: typeof payload.notification_id === "string" ? payload.notification_id : null,
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_reactivate_service", {
      p_service_id: parsed.data.serviceId,
      p_reason: parsed.data.reason ?? null,
    });

    if (error) {
      if (isMissingRpcError(error)) {
        return {
          success: false,
          error: {
            code: ADMIN_SERVICES_ERROR_CODES.MIGRATION_REQUIRED,
            message: t("feedback.migrationRequired"),
          },
        };
      }
      const mapped = parseAdminServiceRpcError(error.message);
      return {
        success: false,
        error: {
          code: mapped.code,
          message: mapCodeToLocalizedMessage(mapped.code, t, mapped.count),
        },
      };
    }

    const payload = asRpcObject(data);
    revalidateServicesCaches(parsed.data.serviceId);

    return {
      success: true,
      data: {
        serviceId: parsed.data.serviceId,
        slug: typeof payload?.slug === "string" ? payload.slug : "",
        previousStatus: parseServiceStatus(payload?.previous_status),
        status: "published",
        auditLogId:
          typeof payload?.audit_log_id === "string" ? payload.audit_log_id : null,
        notificationId:
          typeof payload?.notification_id === "string"
            ? payload.notification_id
            : null,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: ADMIN_SERVICES_ERROR_CODES.ACTION_FAILED,
        message: t("feedback.genericError"),
      },
    };
  }
}

/**
 * Atomically updates a service's category and optional subcategory while
 * validating category/subcategory integrity, recording before/after audit
 * snapshots, notifying the provider, and revalidating public caches.
 * Requires `services:manage`.
 */
export async function recategorizeAdminServiceAction(
  input: RecategorizeAdminServiceInput,
  localeInput?: string,
): Promise<ActionResult<RecategorizeAdminServiceResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminServicesActor(
    locale,
    ADMIN_PERMISSIONS.SERVICES_MANAGE,
  );
  if (!auth.ok) return auth.result;

  const t = await getTranslations({ locale, namespace: "AdminServices" });
  const messages = await getValidationMessages(locale);
  const parsed = createRecategorizeServiceSchema(messages).safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: ADMIN_SERVICES_ERROR_CODES.VALIDATION_ERROR,
        message: t("feedback.validationError"),
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ result: Record<string, unknown> }>(
      `/api/v1/admin/services/${encodeURIComponent(parsed.data.serviceId)}/moderation`,
      {
        method: "POST",
        body: {
          action: "recategorize",
          categoryId: parsed.data.categoryId,
          subcategoryId: parsed.data.subcategoryId ?? null,
          reason: parsed.data.reason ?? null,
        },
        locale,
      },
    );
    if (!res.ok) {
      const mapped = parseAdminServiceRpcError(res.error.code);
      return { success: false, error: { code: mapped.code, message: mapCodeToLocalizedMessage(mapped.code, t, mapped.count) } };
    }
    const payload = res.data.result ?? {};
    revalidateServicesCaches(parsed.data.serviceId);
    return {
      success: true,
      data: {
        serviceId: parsed.data.serviceId,
        categoryId: parsed.data.categoryId,
        subcategoryId: parsed.data.subcategoryId ?? null,
        auditLogId: typeof payload.audit_log_id === "string" ? payload.audit_log_id : null,
        notificationId: typeof payload.notification_id === "string" ? payload.notification_id : null,
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_recategorize_service", {
      p_service_id: parsed.data.serviceId,
      p_category_id: parsed.data.categoryId,
      p_subcategory_id: parsed.data.subcategoryId ?? null,
      p_reason: parsed.data.reason ?? null,
    });

    if (error) {
      if (isMissingRpcError(error)) {
        return {
          success: false,
          error: {
            code: ADMIN_SERVICES_ERROR_CODES.MIGRATION_REQUIRED,
            message: t("feedback.migrationRequired"),
          },
        };
      }
      const mapped = parseAdminServiceRpcError(error.message);
      return {
        success: false,
        error: {
          code: mapped.code,
          message: mapCodeToLocalizedMessage(mapped.code, t, mapped.count),
        },
      };
    }

    const payload = asRpcObject(data);
    revalidateServicesCaches(parsed.data.serviceId);

    return {
      success: true,
      data: {
        serviceId: parsed.data.serviceId,
        categoryId: parsed.data.categoryId,
        subcategoryId: parsed.data.subcategoryId ?? null,
        auditLogId:
          typeof payload?.audit_log_id === "string" ? payload.audit_log_id : null,
        notificationId:
          typeof payload?.notification_id === "string"
            ? payload.notification_id
            : null,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: ADMIN_SERVICES_ERROR_CODES.ACTION_FAILED,
        message: t("feedback.genericError"),
      },
    };
  }
}

/**
 * Atomically deletes a service ONLY when zero linked requests exist (strictly
 * blocking services with active or historical requests to protect integrity),
 * records an immutable audit snapshot, notifies the provider, and revalidates
 * public catalog caches. Requires `services:manage`.
 */
export async function deleteAdminServiceAction(
  input: DeleteAdminServiceInput,
  localeInput?: string,
): Promise<ActionResult<DeleteAdminServiceResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminServicesActor(
    locale,
    ADMIN_PERMISSIONS.SERVICES_MANAGE,
  );
  if (!auth.ok) return auth.result;

  const t = await getTranslations({ locale, namespace: "AdminServices" });
  const messages = await getValidationMessages(locale);
  const parsed = createDeleteServiceSchema(messages).safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: ADMIN_SERVICES_ERROR_CODES.VALIDATION_ERROR,
        message: t("feedback.validationError"),
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ result: Record<string, unknown> }>(
      `/api/v1/admin/services/${encodeURIComponent(parsed.data.serviceId)}${buildAdminQueryString({
        reason: parsed.data.reason,
      })}`,
      { method: "DELETE", locale },
    );
    if (!res.ok) {
      const mapped = parseAdminServiceRpcError(res.error.code);
      return { success: false, error: { code: mapped.code, message: mapCodeToLocalizedMessage(mapped.code, t, mapped.count) } };
    }
    const payload = res.data.result ?? {};
    revalidateServicesCaches(parsed.data.serviceId);
    return {
      success: true,
      data: {
        serviceId: parsed.data.serviceId,
        slug: typeof payload.slug === "string" ? payload.slug : "",
        deleted: true,
        auditLogId: typeof payload.audit_log_id === "string" ? payload.audit_log_id : null,
        notificationId: typeof payload.notification_id === "string" ? payload.notification_id : null,
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_delete_service", {
      p_service_id: parsed.data.serviceId,
      p_reason: parsed.data.reason,
    });

    if (error) {
      if (isMissingRpcError(error)) {
        return {
          success: false,
          error: {
            code: ADMIN_SERVICES_ERROR_CODES.MIGRATION_REQUIRED,
            message: t("feedback.migrationRequired"),
          },
        };
      }
      const mapped = parseAdminServiceRpcError(error.message);
      return {
        success: false,
        error: {
          code: mapped.code,
          message: mapCodeToLocalizedMessage(mapped.code, t, mapped.count),
        },
      };
    }

    const payload = asRpcObject(data);
    revalidateServicesCaches(parsed.data.serviceId);

    return {
      success: true,
      data: {
        serviceId: parsed.data.serviceId,
        slug: typeof payload?.slug === "string" ? payload.slug : "",
        deleted: true,
        auditLogId:
          typeof payload?.audit_log_id === "string" ? payload.audit_log_id : null,
        notificationId:
          typeof payload?.notification_id === "string"
            ? payload.notification_id
            : null,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: ADMIN_SERVICES_ERROR_CODES.ACTION_FAILED,
        message: t("feedback.genericError"),
      },
    };
  }
}
