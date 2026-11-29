"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import { ADMIN_PERMISSIONS } from "@/features/admin/constants";
import {
  getAuthorizedAdminContext,
  hasAdminPermission,
} from "@/features/admin/lib/admin-permissions";
import { DEFAULT_LOCALE } from "@/lib/constants";
import { isCronSecretConfigured, isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { ActionResult, AdminUserContext, Locale } from "@/types";
import {
  computeExpirationCutoffIso,
  createRequestAutoCancelSettingSchema,
  DEFAULT_REQUEST_AUTO_CANCEL_DAYS,
  MAX_REQUEST_AUTO_CANCEL_DAYS,
  MIN_REQUEST_AUTO_CANCEL_DAYS,
  parseExpirationDaysFromSettingValue,
  REQUEST_AUTO_CANCEL_SETTING_KEY,
  SETTINGS_ERROR_CODES,
  type RequestAutoCancelPolicyAuditEntry,
  type RequestAutoCancelPolicySnapshot,
} from "../lib/request-expiration-policy";

interface RawPlatformSettingRow {
  key: string;
  value: unknown;
  description: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

interface RawPlatformSettingAuditRow {
  id: string;
  setting_key: string;
  previous_value: unknown;
  new_value: unknown;
  changed_by: string | null;
  created_at: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getPlatformSettingsTable(supabase: any) {
  return supabase.from("platform_settings");
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getPlatformSettingAuditLogsTable(supabase: any) {
  return supabase.from("platform_setting_audit_logs");
}

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

function isMissingRelationError(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    Boolean(error.message?.includes("Could not find the table")) ||
    Boolean(error.message?.includes("does not exist"))
  );
}

async function authorizeSettingsActor(
  locale: Locale,
  requireManagePermission: boolean,
): Promise<
  | { ok: true; admin: AdminUserContext; canEdit: boolean }
  | {
      ok: false;
      result: { success: false; error: { code: string; message: string } };
    }
> {
  const t = await getTranslations({ locale, namespace: "AdminSettings" });

  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      result: {
        success: false,
        error: {
          code: SETTINGS_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
          message: t("feedback.supabaseNotConfigured"),
        },
      },
    };
  }

  const auth = await getAuthorizedAdminContext();
  if (!auth.ok) {
    return {
      ok: false,
      result: {
        success: false,
        error: {
          code:
            auth.reason === "unauthenticated"
              ? SETTINGS_ERROR_CODES.UNAUTHORIZED
              : SETTINGS_ERROR_CODES.FORBIDDEN,
          message:
            auth.reason === "unauthenticated"
              ? t("feedback.unauthorizedError")
              : t("feedback.forbiddenError"),
        },
      },
    };
  }

  const canEdit = hasAdminPermission(
    auth.admin,
    ADMIN_PERMISSIONS.SETTINGS_MANAGE,
  );

  if (requireManagePermission && !canEdit) {
    return {
      ok: false,
      result: {
        success: false,
        error: {
          code: SETTINGS_ERROR_CODES.FORBIDDEN,
          message: t("feedback.editPermissionDenied"),
        },
      },
    };
  }

  return { ok: true, admin: auth.admin, canEdit };
}

async function loadRequestAutoCancelSnapshot(
  canEdit: boolean,
): Promise<RequestAutoCancelPolicySnapshot> {
  const supabase = await createSupabaseServerClient();

  const { data: rawSetting, error: settingError } =
    await getPlatformSettingsTable(supabase)
      .select("key, value, description, updated_by, created_at, updated_at")
      .eq("key", REQUEST_AUTO_CANCEL_SETTING_KEY)
      .maybeSingle();

  const migrationPending = isMissingRelationError(settingError);
  const typedSetting =
    !settingError && rawSetting ? (rawSetting as RawPlatformSettingRow) : null;

  const parsedDays = typedSetting
    ? parseExpirationDaysFromSettingValue(typedSetting.value)
    : null;
  const expirationDays = parsedDays ?? DEFAULT_REQUEST_AUTO_CANCEL_DAYS;
  const isDefaultFallback = parsedDays === null;
  const cutoffIso = computeExpirationCutoffIso(expirationDays);

  const [pendingCountRes, expiredPendingCountRes, auditRes] = await Promise.all([
    supabase
      .from("service_requests")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending"),
    supabase
      .from("service_requests")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending")
      .lte("created_at", cutoffIso),
    migrationPending
      ? Promise.resolve({ data: null, error: null })
      : getPlatformSettingAuditLogsTable(supabase)
          .select("id, setting_key, previous_value, new_value, changed_by, created_at")
          .eq("setting_key", REQUEST_AUTO_CANCEL_SETTING_KEY)
          .order("created_at", { ascending: false })
          .limit(10),
  ]);

  const rawAuditRows =
    !auditRes.error && Array.isArray(auditRes.data)
      ? (auditRes.data as RawPlatformSettingAuditRow[])
      : [];

  // Resolve administrator display names safely via `public_profiles`
  const adminIds = Array.from(
    new Set(
      [
        typedSetting?.updated_by ?? null,
        ...rawAuditRows.map((row) => row.changed_by),
      ].filter((id): id is string => Boolean(id)),
    ),
  );

  const adminNameMap = new Map<string, string>();
  if (adminIds.length > 0) {
    const { data: profiles } = await supabase
      .from("public_profiles")
      .select("id, full_name")
      .in("id", adminIds);

    for (const p of (profiles ?? []) as Array<{
      id: string;
      full_name: string | null;
    }>) {
      if (p.full_name) {
        adminNameMap.set(p.id, p.full_name);
      }
    }
  }

  const auditLogs: RequestAutoCancelPolicyAuditEntry[] = [];
  for (const row of rawAuditRows) {
    const newDays = parseExpirationDaysFromSettingValue(row.new_value);
    if (newDays === null) continue;
    auditLogs.push({
      id: row.id,
      previousDays: parseExpirationDaysFromSettingValue(row.previous_value),
      newDays,
      changedById: row.changed_by,
      changedByName: row.changed_by
        ? (adminNameMap.get(row.changed_by) ?? null)
        : null,
      createdAt: row.created_at,
    });
  }

  return {
    settingKey: REQUEST_AUTO_CANCEL_SETTING_KEY,
    expirationDays,
    defaultDays: DEFAULT_REQUEST_AUTO_CANCEL_DAYS,
    minDays: MIN_REQUEST_AUTO_CANCEL_DAYS,
    maxDays: MAX_REQUEST_AUTO_CANCEL_DAYS,
    isDefaultFallback,
    migrationPending,
    canEdit,
    updatedAt: typedSetting?.updated_at ?? null,
    updatedByName: typedSetting?.updated_by
      ? (adminNameMap.get(typedSetting.updated_by) ?? null)
      : null,
    cronSecretConfigured: isCronSecretConfigured(),
    pendingRequestsCount: pendingCountRes.count ?? 0,
    currentlyExpiredPendingCount: expiredPendingCountRes.count ?? 0,
    auditLogs,
  };
}

/**
 * Loads the current automatic request cancellation policy, read-only pending
 * request impact counts, and recent configuration audit history for active admins.
 */
export async function getRequestAutoCancelSettingsAction(
  localeInput?: Locale,
): Promise<ActionResult<RequestAutoCancelPolicySnapshot>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeSettingsActor(locale, false);
  if (!auth.ok) {
    return auth.result;
  }

  try {
    const snapshot = await loadRequestAutoCancelSnapshot(auth.canEdit);
    return {
      success: true,
      data: snapshot,
    };
  } catch {
    const t = await getTranslations({ locale, namespace: "AdminSettings" });
    return {
      success: false,
      error: {
        code: SETTINGS_ERROR_CODES.LOAD_FAILED,
        message: t("feedback.loadError"),
      },
    };
  }
}

/**
 * Updates the maximum waiting period (in days) before unaccepted pending
 * service requests are automatically cancelled by the system.
 *
 * Strictly restricted to active administrators holding `settings:manage`
 * (or `admin` / `super_admin` / `*` permissions), enforced both in this
 * Server Action and in PostgreSQL RLS (`public.can_manage_platform_settings()`).
 */
export async function updateRequestAutoCancelDaysAction(
  input: { days: number | string },
  localeInput?: Locale,
): Promise<ActionResult<RequestAutoCancelPolicySnapshot>> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "AdminSettings" });

  const auth = await authorizeSettingsActor(locale, true);
  if (!auth.ok) {
    return auth.result;
  }

  const schema = createRequestAutoCancelSettingSchema({
    required: t("validation.daysRequired"),
    integer: t("validation.daysInteger"),
    min: t("validation.daysMin", { min: MIN_REQUEST_AUTO_CANCEL_DAYS }),
    max: t("validation.daysMax", { max: MAX_REQUEST_AUTO_CANCEL_DAYS }),
  });

  const parsed = schema.safeParse({ days: input?.days });
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    return {
      success: false,
      error: {
        code: SETTINGS_ERROR_CODES.VALIDATION_ERROR,
        message: firstIssue?.message ?? t("validation.daysRequired"),
        fieldErrors: {
          days: parsed.error.issues.map((i) => i.message),
        },
      },
    };
  }

  const nextDays = parsed.data.days;

  try {
    const supabase = await createSupabaseServerClient();

    const { error: upsertError } = await getPlatformSettingsTable(supabase).upsert(
      {
        key: REQUEST_AUTO_CANCEL_SETTING_KEY,
        value: { days: nextDays },
        description:
          "Maximum number of days a pending service request may wait for provider acceptance before automatic system cancellation.",
        updated_by: auth.admin.userId,
      },
      { onConflict: "key" },
    );

    if (upsertError) {
      if (isMissingRelationError(upsertError)) {
        return {
          success: false,
          error: {
            code: SETTINGS_ERROR_CODES.MIGRATION_REQUIRED,
            message: t("feedback.migrationRequiredError"),
          },
        };
      }

      if (
        upsertError.code === "42501" ||
        upsertError.message?.toLowerCase().includes("unauthorized")
      ) {
        return {
          success: false,
          error: {
            code: SETTINGS_ERROR_CODES.FORBIDDEN,
            message: t("feedback.editPermissionDenied"),
          },
        };
      }

      return {
        success: false,
        error: {
          code: SETTINGS_ERROR_CODES.SAVE_FAILED,
          message: t("feedback.saveError"),
        },
      };
    }

    revalidatePath("/ar/admin/settings");
    revalidatePath("/en/admin/settings");
    revalidatePath("/ar/admin/dashboard");
    revalidatePath("/en/admin/dashboard");

    const updatedSnapshot = await loadRequestAutoCancelSnapshot(auth.canEdit);
    return {
      success: true,
      data: updatedSnapshot,
    };
  } catch {
    return {
      success: false,
      error: {
        code: SETTINGS_ERROR_CODES.SAVE_FAILED,
        message: t("feedback.saveError"),
      },
    };
  }
}
