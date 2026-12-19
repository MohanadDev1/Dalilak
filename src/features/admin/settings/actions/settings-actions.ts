"use server";

import { revalidatePath, revalidateTag } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getTranslations } from "next-intl/server";

import { ADMIN_PERMISSIONS } from "@/features/admin/constants";
import {
  hasAdminPermission,
  requireAdminPermission,
} from "@/features/admin/lib/admin-permissions";
import { DEFAULT_LOCALE } from "@/lib/constants";
import {
  env,
  getUpstashRedisConfig,
  isCronSecretConfigured,
  isLaravelR08AdapterEnabled,
  isSupabaseConfigured,
} from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { laravelAdminFetch } from "@/features/admin/lib/laravel-admin-client";
import type { ActionResult, AdminUserContext, Database, Locale } from "@/types";
import type { Json } from "@/types/database";
import {
  AUTO_CANCEL_LAST_RUN_SETTING_KEY,
  LOCAL_PAYMENT_POLICY_SETTING_KEY,
  localPaymentPolicySchema,
  OPERATIONS_POLICY_SETTING_KEY,
  operationsPolicySchema,
  parseAutoCancelDryRunPayload,
  parseAutoCancelLastRunValue,
  parseLocalPaymentPolicyValue,
  parseOperationsPolicyValue,
  parseRequestPolicyValue,
  parseTransactionDeadlinePolicyValue,
  REQUEST_POLICY_SETTING_KEY,
  requestPolicySchema,
  TRANSACTION_DEADLINE_POLICY_SETTING_KEY,
  transactionDeadlinePolicySchema,
  type AutoCancelDryRunItem,
  type AutoCancelDryRunResult,
  type AutoCancelExecuteResult,
  type AutoCancelLastRunMeta,
  type LocalPaymentPolicySettings,
  type OperationsPolicySettings,
  type PlatformSettingsWorkspaceData,
  type RequestPolicySettings,
  type SystemHealthSnapshot,
  type TransactionDeadlinePolicyInput,
  type TransactionDeadlinePolicySettings,
} from "../lib/platform-settings-schemas";
import { OPERATIONS_POLICY_CACHE_TAG } from "../lib/public-operations-policy";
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

const PLACEHOLDER_ENV_VALUES = new Set([
  "your-sentry-dsn-here",
  "your-resend-api-key-here",
  "your-smtp-host-here",
  "your-smtp-user-here",
  "your-smtp-pass-here",
  "changeme",
]);

function getPlatformSettingsTable(supabase: SupabaseClient<Database>) {
  return supabase.from("platform_settings");
}

function getPlatformSettingAuditLogsTable(supabase: SupabaseClient<Database>) {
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

function isMissingFunctionError(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  return (
    error.code === "42883" ||
    error.code === "PGRST202" ||
    Boolean(error.message?.includes("Could not find the function"))
  );
}

function isNonPlaceholderSecret(raw: string | undefined): boolean {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return false;
  return !PLACEHOLDER_ENV_VALUES.has(trimmed.toLowerCase());
}

/**
 * Inspects server-side integration configuration strictly as non-secret booleans/enums.
 * Never returns credentials, hostnames, API keys, DSNs, or tokens.
 */
async function collectReadOnlySystemHealth(
  supabase: SupabaseClient<Database>,
): Promise<SystemHealthSnapshot> {
  const hasSmtp =
    isNonPlaceholderSecret(process.env.SMTP_HOST) &&
    isNonPlaceholderSecret(process.env.SMTP_USER) &&
    isNonPlaceholderSecret(process.env.SMTP_PASS);
  const hasResend = isNonPlaceholderSecret(process.env.RESEND_API_KEY);

  const emailProvider: SystemHealthSnapshot["emailMailer"]["provider"] =
    hasSmtp && hasResend
      ? "smtp_and_resend"
      : hasSmtp
        ? "smtp"
        : hasResend
          ? "resend"
          : "none";

  const hasRedis = Boolean(getUpstashRedisConfig());
  const hasCronSecret = isCronSecretConfigured();
  const hasSentry =
    isNonPlaceholderSecret(env.NEXT_PUBLIC_SENTRY_DSN) ||
    isNonPlaceholderSecret(process.env.SENTRY_DSN);

  let migrations: SystemHealthSnapshot["migrations"] = {
    status: "unavailable",
    latestVersion: null,
    latestName: null,
    appliedCount: 0,
  };

  try {
    const { data, error } = await supabase.rpc("admin_get_schema_health");
    if (!error && data && typeof data === "object" && !Array.isArray(data)) {
      const payload = data as Record<string, unknown>;
      if (payload.inspectable === true) {
        migrations = {
          status: "available",
          latestVersion:
            typeof payload.latest_version === "string"
              ? payload.latest_version
              : null,
          latestName:
            typeof payload.latest_name === "string"
              ? payload.latest_name
              : null,
          appliedCount: Number(payload.applied_count ?? 0) || 0,
        };
      }
    }
  } catch {
    // Gracefully report "unavailable" if the schema inspection RPC cannot be queried.
  }

  return {
    emailMailer: {
      status: emailProvider === "none" ? "not_configured" : "configured",
      provider: emailProvider,
    },
    upstashRedis: {
      status: hasRedis ? "configured" : "not_configured",
    },
    cronSecret: {
      status: hasCronSecret ? "configured" : "not_configured",
    },
    sentry: {
      status: hasSentry ? "configured" : "not_configured",
    },
    migrations,
  };
}

function revalidateSettingsPaths() {
  revalidatePath("/ar/admin/settings");
  revalidatePath("/en/admin/settings");
  revalidatePath("/ar/admin/dashboard");
  revalidatePath("/en/admin/dashboard");
  revalidatePath("/ar/admin/audit-logs");
  revalidatePath("/en/admin/audit-logs");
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

  if (!isLaravelR08AdapterEnabled() && !isSupabaseConfigured()) {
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

  const requiredPermission = requireManagePermission
    ? ADMIN_PERMISSIONS.SETTINGS_MANAGE
    : ADMIN_PERMISSIONS.SETTINGS_READ;

  const permCheck = await requireAdminPermission(requiredPermission, locale);
  if (!permCheck.ok) {
    return {
      ok: false,
      result: {
        success: false,
        error: {
          code:
            permCheck.code === "UNAUTHORIZED"
              ? SETTINGS_ERROR_CODES.UNAUTHORIZED
              : SETTINGS_ERROR_CODES.FORBIDDEN,
          message:
            permCheck.code === "UNAUTHORIZED"
              ? t("feedback.unauthorizedError")
              : requireManagePermission
                ? t("feedback.editPermissionDenied")
                : t("feedback.forbiddenError"),
        },
      },
    };
  }

  const canEdit = hasAdminPermission(
    permCheck.admin,
    ADMIN_PERMISSIONS.SETTINGS_MANAGE,
  );

  return { ok: true, admin: permCheck.admin, canEdit };
}

async function loadRequestAutoCancelSnapshot(
  canEdit: boolean,
  supabaseClient?: SupabaseClient<Database>,
): Promise<RequestAutoCancelPolicySnapshot> {
  const supabase = supabaseClient ?? (await createSupabaseServerClient());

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

async function loadLaravelSettingsWorkspace(
  canEdit: boolean,
  locale: Locale = DEFAULT_LOCALE,
): Promise<PlatformSettingsWorkspaceData> {
  const res = await laravelAdminFetch<{
    workspace: {
      canEdit: boolean;
      settings: Record<
        string,
        {
          key: string;
          value: unknown;
          updatedBy: string | null;
          updatedAt: string;
        }
      >;
      autoCancelDays: number;
      autoCancelEnabled: boolean;
      pendingRequestsCount?: number;
      currentlyExpiredPendingCount?: number;
      auditLogs: Array<{
        id: string;
        settingKey: string;
        previousValue: unknown;
        newValue: unknown;
        changedBy: string | null;
        changedByName: string | null;
        createdAt: string;
      }>;
      schemaHealth?: {
        inspectable?: boolean;
        applied_count?: number;
        latest_version?: string | null;
        latest_name?: string | null;
      };
    };
  }>("/api/v1/admin/settings", { method: "GET", locale });

  if (!res.ok || !res.data.workspace) {
    throw new Error("LARAVEL_SETTINGS_LOAD_FAILED");
  }

  const ws = res.data.workspace;
  const settingsMap = ws.settings ?? {};
  const autoCancelEntry = settingsMap[REQUEST_AUTO_CANCEL_SETTING_KEY];
  const parsedDays = autoCancelEntry
    ? parseExpirationDaysFromSettingValue(autoCancelEntry.value)
    : null;
  const expirationDays = parsedDays ?? ws.autoCancelDays ?? DEFAULT_REQUEST_AUTO_CANCEL_DAYS;

  const autoCancelAuditLogs: RequestAutoCancelPolicyAuditEntry[] = [];
  for (const row of ws.auditLogs ?? []) {
    if (row.settingKey !== REQUEST_AUTO_CANCEL_SETTING_KEY) continue;
    const newDays = parseExpirationDaysFromSettingValue(row.newValue);
    if (newDays === null) continue;
    autoCancelAuditLogs.push({
      id: row.id,
      previousDays: parseExpirationDaysFromSettingValue(row.previousValue),
      newDays,
      changedById: row.changedBy,
      changedByName: row.changedByName,
      createdAt: row.createdAt,
    });
  }

  const autoCancel: RequestAutoCancelPolicySnapshot = {
    settingKey: REQUEST_AUTO_CANCEL_SETTING_KEY,
    expirationDays,
    defaultDays: DEFAULT_REQUEST_AUTO_CANCEL_DAYS,
    minDays: MIN_REQUEST_AUTO_CANCEL_DAYS,
    maxDays: MAX_REQUEST_AUTO_CANCEL_DAYS,
    isDefaultFallback: parsedDays === null,
    migrationPending: false,
    canEdit: ws.canEdit ?? canEdit,
    updatedAt: autoCancelEntry?.updatedAt ?? null,
    updatedByName: autoCancelAuditLogs[0]?.changedByName ?? null,
    cronSecretConfigured: isCronSecretConfigured(),
    pendingRequestsCount: ws.pendingRequestsCount ?? 0,
    currentlyExpiredPendingCount: ws.currentlyExpiredPendingCount ?? 0,
    auditLogs: autoCancelAuditLogs,
  };

  const sh = ws.schemaHealth;
  const systemHealth: SystemHealthSnapshot = {
    emailMailer: { status: "configured", provider: "smtp" },
    upstashRedis: { status: getUpstashRedisConfig() ? "configured" : "not_configured" },
    cronSecret: { status: isCronSecretConfigured() ? "configured" : "not_configured" },
    sentry: {
      status:
        isNonPlaceholderSecret(env.NEXT_PUBLIC_SENTRY_DSN) ||
        isNonPlaceholderSecret(process.env.SENTRY_DSN)
          ? "configured"
          : "not_configured",
    },
    migrations:
      sh?.inspectable === true
        ? {
            status: "available",
            latestVersion: typeof sh.latest_version === "string" ? sh.latest_version : null,
            latestName: typeof sh.latest_name === "string" ? sh.latest_name : null,
            appliedCount: Number(sh.applied_count ?? 0) || 0,
          }
        : { status: "unavailable", latestVersion: null, latestName: null, appliedCount: 0 },
  };

  return {
    autoCancel,
    requestPolicy: parseRequestPolicyValue(settingsMap[REQUEST_POLICY_SETTING_KEY]?.value),
    deadlinePolicy: parseTransactionDeadlinePolicyValue(
      settingsMap[TRANSACTION_DEADLINE_POLICY_SETTING_KEY]?.value,
    ),
    localPaymentPolicy: parseLocalPaymentPolicyValue(
      settingsMap[LOCAL_PAYMENT_POLICY_SETTING_KEY]?.value,
    ),
    operationsPolicy: parseOperationsPolicyValue(
      settingsMap[OPERATIONS_POLICY_SETTING_KEY]?.value,
    ),
    lastAutoCancelRun: parseAutoCancelLastRunValue(
      settingsMap[AUTO_CANCEL_LAST_RUN_SETTING_KEY]?.value,
    ),
    systemHealth,
  };
}

async function loadPlatformSettingsWorkspace(
  canEdit: boolean,
): Promise<PlatformSettingsWorkspaceData> {
  if (isLaravelR08AdapterEnabled()) {
    return loadLaravelSettingsWorkspace(canEdit);
  }

  const supabase = await createSupabaseServerClient();

  const [autoCancel, extraSettingsRes, systemHealth] = await Promise.all([
    loadRequestAutoCancelSnapshot(canEdit, supabase),
    getPlatformSettingsTable(supabase)
      .select("key, value")
      .in("key", [
        REQUEST_POLICY_SETTING_KEY,
        TRANSACTION_DEADLINE_POLICY_SETTING_KEY,
        LOCAL_PAYMENT_POLICY_SETTING_KEY,
        OPERATIONS_POLICY_SETTING_KEY,
        AUTO_CANCEL_LAST_RUN_SETTING_KEY,
      ]),
    collectReadOnlySystemHealth(supabase),
  ]);

  const byKey = new Map<string, unknown>();
  if (!extraSettingsRes.error && Array.isArray(extraSettingsRes.data)) {
    for (const row of extraSettingsRes.data as Array<{
      key: string;
      value: unknown;
    }>) {
      byKey.set(row.key, row.value);
    }
  }

  const requestPolicy: RequestPolicySettings = parseRequestPolicyValue(
    byKey.get(REQUEST_POLICY_SETTING_KEY),
  );
  const deadlinePolicy: TransactionDeadlinePolicySettings =
    parseTransactionDeadlinePolicyValue(
      byKey.get(TRANSACTION_DEADLINE_POLICY_SETTING_KEY),
    );
  const localPaymentPolicy: LocalPaymentPolicySettings =
    parseLocalPaymentPolicyValue(byKey.get(LOCAL_PAYMENT_POLICY_SETTING_KEY));
  const operationsPolicy: OperationsPolicySettings = parseOperationsPolicyValue(
    byKey.get(OPERATIONS_POLICY_SETTING_KEY),
  );
  const lastAutoCancelRun: AutoCancelLastRunMeta = parseAutoCancelLastRunValue(
    byKey.get(AUTO_CANCEL_LAST_RUN_SETTING_KEY),
  );

  return {
    autoCancel,
    requestPolicy,
    deadlinePolicy,
    localPaymentPolicy,
    operationsPolicy,
    lastAutoCancelRun,
    systemHealth,
  };
}

/**
 * Loads the full upgraded Platform Settings workspace (all 4 tabs:
 * Request Policies + Manual Auto-Cancel metadata, Local Payments & Currencies,
 * Operations & Maintenance, and Read-Only System Health).
 */
export async function getPlatformSettingsWorkspaceAction(
  localeInput?: Locale,
): Promise<ActionResult<PlatformSettingsWorkspaceData>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeSettingsActor(locale, false);
  if (!auth.ok) {
    return auth.result;
  }

  try {
    const workspace = await loadPlatformSettingsWorkspace(auth.canEdit);
    return {
      success: true,
      data: workspace,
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
    const snapshot = isLaravelR08AdapterEnabled()
      ? (await loadLaravelSettingsWorkspace(auth.canEdit, locale)).autoCancel
      : await loadRequestAutoCancelSnapshot(auth.canEdit);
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

async function upsertSettingRow(params: {
  key: string;
  value: Json;
  description: string;
  adminUserId: string;
  locale: Locale;
}): Promise<
  | { ok: true }
  | {
      ok: false;
      result: { success: false; error: { code: string; message: string } };
    }
> {
  const t = await getTranslations({
    locale: params.locale,
    namespace: "AdminSettings",
  });

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ setting: unknown }>("/api/v1/admin/settings", {
      method: "PUT",
      body: { key: params.key, value: params.value },
      locale: params.locale,
    });
    if (!res.ok) {
      return {
        ok: false,
        result: {
          success: false,
          error: {
            code:
              res.status === 403
                ? SETTINGS_ERROR_CODES.FORBIDDEN
                : res.status === 422
                  ? SETTINGS_ERROR_CODES.VALIDATION_ERROR
                  : SETTINGS_ERROR_CODES.SAVE_FAILED,
            message:
              res.status === 403
                ? t("feedback.editPermissionDenied")
                : t("feedback.saveError"),
          },
        },
      };
    }
    return { ok: true };
  }

  const supabase = await createSupabaseServerClient();

  const { error: upsertError } = await getPlatformSettingsTable(supabase).upsert(
    {
      key: params.key,
      value: params.value,
      description: params.description,
      updated_by: params.adminUserId,
    },
    { onConflict: "key" },
  );

  if (upsertError) {
    if (isMissingRelationError(upsertError)) {
      return {
        ok: false,
        result: {
          success: false,
          error: {
            code: SETTINGS_ERROR_CODES.MIGRATION_REQUIRED,
            message: t("feedback.migrationRequiredError"),
          },
        },
      };
    }

    if (
      upsertError.code === "42501" ||
      upsertError.message?.toLowerCase().includes("unauthorized")
    ) {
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

    return {
      ok: false,
      result: {
        success: false,
        error: {
          code: SETTINGS_ERROR_CODES.SAVE_FAILED,
          message: t("feedback.saveError"),
        },
      },
    };
  }

  return { ok: true };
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
    const upsert = await upsertSettingRow({
      key: REQUEST_AUTO_CANCEL_SETTING_KEY,
      value: { days: nextDays },
      description:
        "Maximum number of days a pending service request may wait for provider acceptance before automatic system cancellation.",
      adminUserId: auth.admin.userId,
      locale,
    });
    if (!upsert.ok) return upsert.result;

    revalidateSettingsPaths();

    const updatedSnapshot = isLaravelR08AdapterEnabled()
      ? (await loadLaravelSettingsWorkspace(auth.canEdit, locale)).autoCancel
      : await loadRequestAutoCancelSnapshot(auth.canEdit);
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

/**
 * Updates extended Request Policies (`auto_cancel_enabled`, `max_active_requests_per_customer`).
 */
export async function updateRequestPolicyAction(
  input: RequestPolicySettings,
  localeInput?: Locale,
): Promise<ActionResult<RequestPolicySettings>> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "AdminSettings" });

  const auth = await authorizeSettingsActor(locale, true);
  if (!auth.ok) return auth.result;

  const parsed = requestPolicySchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: SETTINGS_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? t("requestPolicy.validationError"),
      },
    };
  }

  try {
    const upsert = await upsertSettingRow({
      key: REQUEST_POLICY_SETTING_KEY,
      value: {
        auto_cancel_enabled: parsed.data.autoCancelEnabled,
        max_active_requests_per_customer:
          parsed.data.maxActiveRequestsPerCustomer,
      },
      description:
        "Operational request policy controls including automatic pending request cancellation toggle and active request limit per customer.",
      adminUserId: auth.admin.userId,
      locale,
    });
    if (!upsert.ok) return upsert.result;

    revalidateSettingsPaths();
    revalidateTag(OPERATIONS_POLICY_CACHE_TAG);
    revalidatePath("/ar", "layout");
    revalidatePath("/en", "layout");
    return { success: true, data: parsed.data };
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

/**
 * Updates Transaction Deadlines & Stage Timers policy (`transaction_deadline_policy`).
 *
 * Strictly increments `policy_version` on every save and records the diff in
 * `platform_setting_audit_logs`. Policy updates apply ONLY to new stage
 * transitions and NEVER retroactively overwrite already-agreed deadlines.
 */
export async function updateTransactionDeadlinePolicyAction(
  input: TransactionDeadlinePolicyInput,
  localeInput?: Locale,
): Promise<ActionResult<TransactionDeadlinePolicySettings>> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "AdminSettings" });

  const auth = await authorizeSettingsActor(locale, true);
  if (!auth.ok) return auth.result;

  const parsed = transactionDeadlinePolicySchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: SETTINGS_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? t("deadlines.validationError"),
      },
    };
  }

  try {
    let nextPolicyVersion = 2;
    if (isLaravelR08AdapterEnabled()) {
      const ws = await loadLaravelSettingsWorkspace(auth.canEdit, locale);
      nextPolicyVersion = ws.deadlinePolicy.policyVersion + 1;
    } else {
      const supabase = await createSupabaseServerClient();
      const { data: existingRow } = await getPlatformSettingsTable(supabase)
        .select("value")
        .eq("key", TRANSACTION_DEADLINE_POLICY_SETTING_KEY)
        .maybeSingle();

      const currentPolicy = parseTransactionDeadlinePolicyValue(
        (existingRow as { value?: unknown } | null)?.value,
      );
      nextPolicyVersion = currentPolicy.policyVersion + 1;
    }

    const upsert = await upsertSettingRow({
      key: TRANSACTION_DEADLINE_POLICY_SETTING_KEY,
      value: {
        policy_version: nextPolicyVersion,
        response_reminder_hours: parsed.data.responseReminderHours,
        payment_window_hours: parsed.data.paymentWindowHours,
        payment_review_target_hours: parsed.data.paymentReviewTargetHours,
        delivery_review_window_hours: parsed.data.deliveryReviewWindowHours,
        revision_delivery_window_hours: parsed.data.revisionDeliveryWindowHours,
        dispute_handling_target_hours: parsed.data.disputeHandlingTargetHours,
        reminder_before_hours: parsed.data.reminderBeforeHours,
        max_extensions_per_request: parsed.data.maxExtensionsPerRequest,
        max_extension_hours: parsed.data.maxExtensionHours,
      },
      description:
        "Authoritative transaction stage deadline windows, reminder thresholds, extension caps, and administrative dispute SLA targets (non-retroactive).",
      adminUserId: auth.admin.userId,
      locale,
    });
    if (!upsert.ok) return upsert.result;

    revalidateSettingsPaths();

    return {
      success: true,
      data: {
        policyVersion: nextPolicyVersion,
        ...parsed.data,
      },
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

/**
 * Updates Local Transfer Payments & Currencies settings (no internal wallet or payment gateway).
 */
export async function updateLocalPaymentPolicyAction(
  input: LocalPaymentPolicySettings,
  localeInput?: Locale,
): Promise<ActionResult<LocalPaymentPolicySettings>> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "AdminSettings" });

  const auth = await authorizeSettingsActor(locale, true);
  if (!auth.ok) return auth.result;

  const parsed = localPaymentPolicySchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: SETTINGS_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? t("localPayment.validationError"),
      },
    };
  }

  try {
    const upsert = await upsertSettingRow({
      key: LOCAL_PAYMENT_POLICY_SETTING_KEY,
      value: {
        default_currency: parsed.data.defaultCurrency,
        enabled_currencies: parsed.data.enabledCurrencies,
        max_receipt_size_mb: parsed.data.maxReceiptSizeMb,
        allowed_methods: parsed.data.allowedMethods,
      },
      description:
        "Local transfer payment oversight configuration (default currency, enabled currencies, max receipt upload size in MB, allowed local transfer methods).",
      adminUserId: auth.admin.userId,
      locale,
    });
    if (!upsert.ok) return upsert.result;

    revalidateSettingsPaths();
    revalidateTag(OPERATIONS_POLICY_CACHE_TAG);
    revalidatePath("/ar", "layout");
    revalidatePath("/en", "layout");
    return { success: true, data: parsed.data };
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

/**
 * Updates Operations & Maintenance settings (bilingual banner + optional maintenance mode).
 * Authorized administrators always retain access to `/admin/*`.
 */
export async function updateOperationsPolicyAction(
  input: OperationsPolicySettings,
  localeInput?: Locale,
): Promise<ActionResult<OperationsPolicySettings>> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "AdminSettings" });

  const auth = await authorizeSettingsActor(locale, true);
  if (!auth.ok) return auth.result;

  const parsed = operationsPolicySchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: SETTINGS_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? t("operations.validationError"),
      },
    };
  }

  try {
    const upsert = await upsertSettingRow({
      key: OPERATIONS_POLICY_SETTING_KEY,
      value: {
        announcement_banner_enabled: parsed.data.announcementBannerEnabled,
        announcement_banner_ar: parsed.data.announcementBannerAr,
        announcement_banner_en: parsed.data.announcementBannerEn,
        maintenance_mode: parsed.data.maintenanceMode,
        maintenance_message_ar: parsed.data.maintenanceMessageAr,
        maintenance_message_en: parsed.data.maintenanceMessageEn,
      },
      description:
        "Operations controls including bilingual public announcement banner and optional maintenance mode (admins always retain /admin access).",
      adminUserId: auth.admin.userId,
      locale,
    });
    if (!upsert.ok) return upsert.result;

    revalidateSettingsPaths();
    revalidateTag(OPERATIONS_POLICY_CACHE_TAG);
    revalidatePath("/ar", "layout");
    revalidatePath("/en", "layout");
    return { success: true, data: parsed.data };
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

/**
 * Pure Read-Only Dry-Run Preview of expired pending requests eligible for
 * automatic cancellation. Performs ZERO mutations and sends ZERO notifications.
 */
export async function previewAutoCancelExpiredRequestsAction(
  localeInput?: Locale,
): Promise<ActionResult<AutoCancelDryRunResult>> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "AdminSettings" });

  const auth = await authorizeSettingsActor(locale, false);
  if (!auth.ok) return auth.result;

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ preview: unknown }>(
      "/api/v1/admin/settings/auto-cancel/preview?limit=25",
      { method: "GET", locale },
    );
    if (!res.ok) {
      return {
        success: false,
        error: { code: SETTINGS_ERROR_CODES.LOAD_FAILED, message: t("manualRun.previewError") },
      };
    }
    const parsed = parseAutoCancelDryRunPayload(res.data.preview);
    if (!parsed) {
      return {
        success: false,
        error: { code: SETTINGS_ERROR_CODES.LOAD_FAILED, message: t("manualRun.previewError") },
      };
    }
    return { success: true, data: parsed };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc(
      "admin_preview_expired_pending_requests",
      { p_limit: 25 },
    );

    if (!error) {
      const parsed = parseAutoCancelDryRunPayload(data);
      if (parsed) {
        return { success: true, data: parsed };
      }
    }

    // Safe read-only fallback if migration 046 RPC has not yet been applied
    if (isMissingFunctionError(error)) {
      const snapshot = await loadRequestAutoCancelSnapshot(
        auth.canEdit,
        supabase,
      );
      const now = new Date();
      const cutoffIso = computeExpirationCutoffIso(
        snapshot.expirationDays,
        now,
      );

      const { data: rows, count } = await supabase
        .from("service_requests")
        .select(
          "id, created_at, services(title_ar, title_en), profiles!service_requests_customer_id_fkey(full_name), provider_profiles(display_name)",
          { count: "exact" },
        )
        .eq("status", "pending")
        .lte("created_at", cutoffIso)
        .order("created_at", { ascending: true })
        .limit(25);

      const items: AutoCancelDryRunItem[] = (rows ?? []).map((row) => {
        const r = row as unknown as {
          id: string;
          created_at: string;
          services?: { title_ar?: string | null; title_en?: string | null } | null;
          profiles?: { full_name?: string | null } | null;
          provider_profiles?: { display_name?: string | null } | null;
        };
        const createdMs = Date.parse(r.created_at);
        const daysPending = Number.isNaN(createdMs)
          ? 0
          : Math.max(0, Math.floor((now.getTime() - createdMs) / 86_400_000));
        return {
          id: r.id,
          serviceTitleAr: r.services?.title_ar ?? null,
          serviceTitleEn: r.services?.title_en ?? null,
          customerName: r.profiles?.full_name ?? null,
          providerName: r.provider_profiles?.display_name ?? null,
          createdAt: r.created_at,
          daysPending,
        };
      });

      return {
        success: true,
        data: {
          dryRun: true,
          autoCancelEnabled: true,
          expirationDays: snapshot.expirationDays,
          cutoffAt: cutoffIso,
          evaluatedAt: now.toISOString(),
          totalEligibleCount: count ?? items.length,
          items,
        },
      };
    }

    return {
      success: false,
      error: {
        code: SETTINGS_ERROR_CODES.LOAD_FAILED,
        message: t("manualRun.previewError"),
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: SETTINGS_ERROR_CODES.LOAD_FAILED,
        message: t("manualRun.previewError"),
      },
    };
  }
}

/**
 * Concurrency-protected Manual Execution of automatic pending request cancellation.
 * Strictly requires `settings:manage`, explicit confirmation, and uses a PostgreSQL
 * advisory lock (`pg_try_advisory_xact_lock`) inside `admin_execute_auto_cancel_expired_requests`.
 */
export async function executeAutoCancelExpiredRequestsAction(
  input: { confirmed: boolean },
  localeInput?: Locale,
): Promise<
  ActionResult<{
    execution: AutoCancelExecuteResult;
    workspace: PlatformSettingsWorkspaceData;
  }>
> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "AdminSettings" });

  const auth = await authorizeSettingsActor(locale, true);
  if (!auth.ok) return auth.result;

  if (input?.confirmed !== true) {
    return {
      success: false,
      error: {
        code: SETTINGS_ERROR_CODES.VALIDATION_ERROR,
        message: t("manualRun.confirmationRequired"),
      },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ result: Record<string, unknown> }>(
      "/api/v1/admin/settings/auto-cancel/execute",
      { method: "POST", body: { batchLimit: 200 }, locale },
    );
    if (!res.ok) {
      if (res.error.code === "JOB_ALREADY_RUNNING" || res.error.code === "EXECUTION_IN_PROGRESS") {
        return {
          success: false,
          error: { code: "EXECUTION_IN_PROGRESS", message: t("manualRun.inProgressError") },
        };
      }
      if (res.error.code === "AUTO_CANCEL_DISABLED") {
        return {
          success: false,
          error: { code: "AUTO_CANCEL_DISABLED", message: t("manualRun.disabledError") },
        };
      }
      if (res.status === 403) {
        return {
          success: false,
          error: { code: SETTINGS_ERROR_CODES.FORBIDDEN, message: t("feedback.editPermissionDenied") },
        };
      }
      return {
        success: false,
        error: { code: SETTINGS_ERROR_CODES.SAVE_FAILED, message: t("manualRun.executeError") },
      };
    }
    const payload = res.data.result ?? {};
    const execution: AutoCancelExecuteResult = {
      cancelledCount: Number(payload.cancelled_count ?? 0) || 0,
      expirationDays: Number(payload.expiration_days ?? 30) || 30,
      cutoffAt: String(payload.cutoff_at ?? ""),
      hasMore: Boolean(payload.has_more),
      lastRunAt: String(payload.last_run_at ?? new Date().toISOString()),
      triggeredBy: String(payload.triggered_by ?? auth.admin.userId),
      triggeredByName:
        typeof payload.triggered_by_name === "string" ? payload.triggered_by_name : null,
    };
    revalidateSettingsPaths();
    revalidatePath("/ar/admin/requests");
    revalidatePath("/en/admin/requests");
    const workspace = await loadLaravelSettingsWorkspace(auth.canEdit, locale);
    return { success: true, data: { execution, workspace } };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc(
      "admin_execute_auto_cancel_expired_requests",
      { p_batch_limit: 200 },
    );

    if (error) {
      if (isMissingFunctionError(error)) {
        return {
          success: false,
          error: {
            code: SETTINGS_ERROR_CODES.MIGRATION_REQUIRED,
            message: t("feedback.migrationRequiredError"),
          },
        };
      }

      if (error.message?.includes("EXECUTION_IN_PROGRESS")) {
        return {
          success: false,
          error: {
            code: "EXECUTION_IN_PROGRESS",
            message: t("manualRun.inProgressError"),
          },
        };
      }

      if (error.message?.includes("AUTO_CANCEL_DISABLED")) {
        return {
          success: false,
          error: {
            code: "AUTO_CANCEL_DISABLED",
            message: t("manualRun.disabledError"),
          },
        };
      }

      if (
        error.code === "42501" ||
        error.message?.toUpperCase().includes("FORBIDDEN")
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
          message: t("manualRun.executeError"),
        },
      };
    }

    const payload = (data ?? {}) as Record<string, unknown>;
    const execution: AutoCancelExecuteResult = {
      cancelledCount: Number(payload.cancelled_count ?? 0) || 0,
      expirationDays: Number(payload.expiration_days ?? 30) || 30,
      cutoffAt: String(payload.cutoff_at ?? ""),
      hasMore: Boolean(payload.has_more),
      lastRunAt: String(payload.last_run_at ?? new Date().toISOString()),
      triggeredBy: String(payload.triggered_by ?? auth.admin.userId),
      triggeredByName:
        typeof payload.triggered_by_name === "string"
          ? payload.triggered_by_name
          : null,
    };

    revalidateSettingsPaths();
    revalidatePath("/ar/admin/requests");
    revalidatePath("/en/admin/requests");

    const workspace = await loadPlatformSettingsWorkspace(auth.canEdit);
    return {
      success: true,
      data: { execution, workspace },
    };
  } catch {
    return {
      success: false,
      error: {
        code: SETTINGS_ERROR_CODES.SAVE_FAILED,
        message: t("manualRun.executeError"),
      },
    };
  }
}
