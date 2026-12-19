"use server";

import { getTranslations } from "next-intl/server";

import {
  ADMIN_PERMISSIONS,
  isSuperAdminContext,
  requireAdminPermission,
} from "@/features/admin/lib/admin-permissions";
import { resolveAuditEntityHref } from "@/features/admin/lib/admin-shell-helpers";
import { DEFAULT_LOCALE } from "@/lib/constants";
import { isLaravelR08AdapterEnabled, isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  buildAdminQueryString,
  laravelAdminFetch,
  laravelAdminFetchCsv,
} from "@/features/admin/lib/laravel-admin-client";
import type { ActionResult, AdminUserContext, Locale, ProfileRow } from "@/types";
import {
  adminAuditFilterSchema,
  AUDIT_LOG_ERROR_CODES,
  AUDIT_MAX_CSV_ROWS,
  parseAdminAuditListRpcPayload,
  sanitizeAuditPayload,
  serializeAuditLogsToCsv,
} from "../lib/audit-log-schemas";
import type {
  AdminAuditListFilters,
  AdminAuditListResult,
  AdminAuditLogRecord,
  ExportAdminAuditCsvResult,
} from "../types";

interface RpcClient {
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => Promise<{
    data: unknown;
    error: { code?: string; message?: string } | null;
  }>;
}

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

function isMissingRpcError(
  error: { code?: string; message?: string } | null,
): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    Boolean(error.message?.includes("Could not find the function"))
  );
}

function toStartOfDayIso(dateStr: string): string | null {
  if (!dateStr) return null;
  return `${dateStr}T00:00:00.000Z`;
}

function toEndOfDayIso(dateStr: string): string | null {
  if (!dateStr) return null;
  return `${dateStr}T23:59:59.999Z`;
}

async function authorizeAuditReader(locale: Locale): Promise<
  | { ok: true; admin: AdminUserContext; canInspectPayloads: boolean }
  | {
      ok: false;
      result: { success: false; error: { code: string; message: string } };
    }
> {
  const t = await getTranslations({ locale, namespace: "AdminAuditLogs" });

  if (!isLaravelR08AdapterEnabled() && !isSupabaseConfigured()) {
    return {
      ok: false,
      result: {
        success: false,
        error: {
          code: AUDIT_LOG_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
          message: t("feedback.supabaseNotConfigured"),
        },
      },
    };
  }

  const permCheck = await requireAdminPermission(
    ADMIN_PERMISSIONS.AUDIT_READ,
    locale,
  );
  if (!permCheck.ok) {
    return {
      ok: false,
      result: {
        success: false,
        error: {
          code:
            permCheck.code === "UNAUTHORIZED"
              ? AUDIT_LOG_ERROR_CODES.UNAUTHORIZED
              : AUDIT_LOG_ERROR_CODES.FORBIDDEN,
          message:
            permCheck.code === "UNAUTHORIZED"
              ? t("feedback.unauthorized")
              : t("feedback.forbidden"),
        },
      },
    };
  }

  // Full sanitized before/after JSON snapshots are visible to super_admin & standard admin
  const canInspectPayloads =
    isSuperAdminContext(permCheck.admin) || permCheck.admin.role === "admin";

  return { ok: true, admin: permCheck.admin, canInspectPayloads };
}

interface RawActivityTableRow {
  id: string;
  admin_id: string;
  entity_type: string;
  entity_id: string;
  action_type: string;
  previous_data: unknown;
  new_data: unknown;
  reason: string | null;
  created_at: string;
}

async function fetchFallbackAuditLogs(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  params: {
    adminId: string;
    actionType: string;
    entityType: string;
    dateFrom: string;
    dateTo: string;
    search: string;
    page: number;
    pageSize: number;
    canInspectPayloads: boolean;
  },
): Promise<{ ok: true; data: AdminAuditListResult } | { ok: false }> {
  let query = supabase
    .from("admin_activity_logs")
    .select("*", { count: "exact" })
    .order("created_at", { ascending: false });

  if (params.adminId && params.adminId !== "all") {
    query = query.eq("admin_id", params.adminId);
  }
  if (params.actionType && params.actionType !== "all") {
    query = query.eq("action_type", params.actionType);
  }
  if (params.entityType && params.entityType !== "all") {
    query = query.eq("entity_type", params.entityType);
  }
  if (params.dateFrom) {
    query = query.gte("created_at", `${params.dateFrom}T00:00:00.000Z`);
  }
  if (params.dateTo) {
    query = query.lte("created_at", `${params.dateTo}T23:59:59.999Z`);
  }

  const offset = (params.page - 1) * params.pageSize;
  const { data: rows, count, error } = await query
    .range(offset, offset + params.pageSize - 1)
    .returns<RawActivityTableRow[]>();

  if (error) {
    return { ok: false };
  }

  const rawRows = rows ?? [];
  const adminIds = Array.from(new Set(rawRows.map((r) => r.admin_id)));
  const profileMap = new Map<string, { fullName: string; email: string | null }>();

  if (adminIds.length > 0) {
    const { data: profiles } = await supabase
      .from("profiles")
      .select("id, full_name, email")
      .in("id", adminIds)
      .returns<Array<Pick<ProfileRow, "id" | "full_name" | "email">>>();

    for (const p of profiles ?? []) {
      profileMap.set(p.id, { fullName: p.full_name, email: p.email ?? null });
    }
  }

  const term = params.search.toLowerCase();
  const mapped: AdminAuditLogRecord[] = rawRows
    .map((r) => {
      const actor = profileMap.get(r.admin_id);
      return {
        id: r.id,
        adminId: r.admin_id,
        adminName: actor?.fullName ?? null,
        adminEmail: actor?.email ?? null,
        entityType: r.entity_type,
        entityId: r.entity_id,
        actionType: r.action_type,
        previousData: params.canInspectPayloads
          ? sanitizeAuditPayload(r.previous_data)
          : null,
        newData: params.canInspectPayloads
          ? sanitizeAuditPayload(r.new_data)
          : null,
        reason: r.reason ?? null,
        createdAt: r.created_at,
        targetHref: resolveAuditEntityHref(r.entity_type, r.entity_id),
      };
    })
    .filter((item) => {
      if (!term) return true;
      return [
        item.adminName ?? "",
        item.actionType,
        item.entityType,
        item.entityId,
        item.reason ?? "",
      ]
        .join(" ")
        .toLowerCase()
        .includes(term);
    });

  const totalCount = term ? mapped.length : (count ?? mapped.length);
  const actors = Array.from(profileMap.entries()).map(([id, info]) => ({
    id,
    fullName: info.fullName,
  }));
  const actionTypes = Array.from(new Set(mapped.map((i) => i.actionType))).sort();

  return {
    ok: true,
    data: {
      items: mapped,
      totalCount,
      page: params.page,
      pageSize: params.pageSize,
      totalPages: Math.max(1, Math.ceil(totalCount / params.pageSize)),
      actors,
      actionTypes,
      canInspectPayloads: params.canInspectPayloads,
    },
  };
}

/**
 * Read-only filtered query over unified immutable `public.admin_activity_logs`.
 */
export async function listAdminAuditLogsAction(
  rawFilters: AdminAuditListFilters = {},
  localeInput?: Locale,
): Promise<ActionResult<AdminAuditListResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAuditReader(locale);
  if (!auth.ok) return auth.result;

  const t = await getTranslations({ locale, namespace: "AdminAuditLogs" });
  const parsed = adminAuditFilterSchema.safeParse(rawFilters);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: AUDIT_LOG_ERROR_CODES.VALIDATION_ERROR,
        message: t("feedback.validationError"),
      },
    };
  }

  const { adminId, actionType, entityType, dateFrom, dateTo, search, page, pageSize } =
    parsed.data;
  const offset = (page - 1) * pageSize;

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ payload: unknown; canInspectPayloads?: boolean }>(
      `/api/v1/admin/audit-logs${buildAdminQueryString({
        adminId: adminId && adminId !== "all" ? adminId : undefined,
        actionType: actionType && actionType !== "all" ? actionType : undefined,
        entityType: entityType && entityType !== "all" ? entityType : undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        search: search || undefined,
        page,
        pageSize,
      })}`,
      { method: "GET", locale },
    );
    if (!res.ok) {
      return {
        success: false,
        error: { code: AUDIT_LOG_ERROR_CODES.SERVER_ERROR, message: t("feedback.loadError") },
      };
    }
    const mapped = parseAdminAuditListRpcPayload(
      res.data.payload,
      page,
      pageSize,
      res.data.canInspectPayloads ?? auth.canInspectPayloads,
    );
    if (!mapped) {
      return {
        success: false,
        error: { code: AUDIT_LOG_ERROR_CODES.SERVER_ERROR, message: t("feedback.loadError") },
      };
    }
    return { success: true, data: mapped };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const rpcClient = supabase as unknown as RpcClient;

    const { data, error } = await rpcClient.rpc("admin_list_activity_logs", {
      p_admin_id: adminId && adminId !== "all" ? adminId : null,
      p_action_type: actionType && actionType !== "all" ? actionType : null,
      p_entity_type: entityType && entityType !== "all" ? entityType : null,
      p_date_from: toStartOfDayIso(dateFrom),
      p_date_to: toEndOfDayIso(dateTo),
      p_search: search || null,
      p_limit: pageSize,
      p_offset: offset,
    });

    if (!error) {
      const mapped = parseAdminAuditListRpcPayload(
        data,
        page,
        pageSize,
        auth.canInspectPayloads,
      );
      if (mapped) {
        return { success: true, data: mapped };
      }
    }

    if (error && !isMissingRpcError(error)) {
      return {
        success: false,
        error: {
          code: AUDIT_LOG_ERROR_CODES.SERVER_ERROR,
          message: t("feedback.loadError"),
        },
      };
    }

    const fallback = await fetchFallbackAuditLogs(supabase, {
      adminId,
      actionType,
      entityType,
      dateFrom,
      dateTo,
      search,
      page,
      pageSize,
      canInspectPayloads: auth.canInspectPayloads,
    });

    if (!fallback.ok) {
      return {
        success: false,
        error: {
          code: AUDIT_LOG_ERROR_CODES.SERVER_ERROR,
          message: t("feedback.loadError"),
        },
      };
    }

    return { success: true, data: fallback.data };
  } catch {
    return {
      success: false,
      error: {
        code: AUDIT_LOG_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.loadError"),
      },
    };
  }
}

/**
 * Exports filtered audit log entries as safe UTF-8 BOM CSV (strictly `audit:read`).
 */
export async function exportAdminAuditLogsCsvAction(
  rawFilters: Omit<AdminAuditListFilters, "page" | "pageSize"> = {},
  localeInput?: Locale,
): Promise<ActionResult<ExportAdminAuditCsvResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAuditReader(locale);
  if (!auth.ok) return auth.result;

  const t = await getTranslations({ locale, namespace: "AdminAuditLogs" });
  const parsed = adminAuditFilterSchema.safeParse({
    ...rawFilters,
    page: 1,
    pageSize: 50,
  });
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: AUDIT_LOG_ERROR_CODES.VALIDATION_ERROR,
        message: t("feedback.validationError"),
      },
    };
  }

  const { adminId, actionType, entityType, dateFrom, dateTo, search } =
    parsed.data;

  if (isLaravelR08AdapterEnabled()) {
    const csvRes = await laravelAdminFetchCsv(
      `/api/v1/admin/audit-logs${buildAdminQueryString({
        format: "csv",
        adminId: adminId && adminId !== "all" ? adminId : undefined,
        actionType: actionType && actionType !== "all" ? actionType : undefined,
        entityType: entityType && entityType !== "all" ? entityType : undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        search: search || undefined,
      })}`,
      locale,
    );
    if (!csvRes.ok) {
      return {
        success: false,
        error: { code: AUDIT_LOG_ERROR_CODES.SERVER_ERROR, message: t("csv.exportError") },
      };
    }
    const dateStamp = new Date().toISOString().slice(0, 10);
    return {
      success: true,
      data: {
        filename: `dalilak-audit-logs-${dateStamp}.csv`,
        csvContent: csvRes.csv,
        rowCount: csvRes.rowCount,
        truncated: csvRes.truncated,
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const rpcClient = supabase as unknown as RpcClient;

    const collected: AdminAuditLogRecord[] = [];
    let totalMatching = 0;
    const chunkSize = 100;
    let usedFallback = false;

    for (let offset = 0; offset < AUDIT_MAX_CSV_ROWS; offset += chunkSize) {
      const { data, error } = await rpcClient.rpc("admin_list_activity_logs", {
        p_admin_id: adminId && adminId !== "all" ? adminId : null,
        p_action_type: actionType && actionType !== "all" ? actionType : null,
        p_entity_type: entityType && entityType !== "all" ? entityType : null,
        p_date_from: toStartOfDayIso(dateFrom),
        p_date_to: toEndOfDayIso(dateTo),
        p_search: search || null,
        p_limit: Math.min(chunkSize, AUDIT_MAX_CSV_ROWS - offset),
        p_offset: offset,
      });

      if (error) {
        if (isMissingRpcError(error)) {
          usedFallback = true;
          break;
        }
        return {
          success: false,
          error: {
            code: AUDIT_LOG_ERROR_CODES.SERVER_ERROR,
            message: t("csv.exportError"),
          },
        };
      }

      const mapped = parseAdminAuditListRpcPayload(
        data,
        1,
        chunkSize,
        false,
      );
      if (!mapped) break;
      totalMatching = mapped.totalCount;
      collected.push(...mapped.items);
      if (mapped.items.length < chunkSize || collected.length >= totalMatching) {
        break;
      }
    }

    if (usedFallback) {
      const fallback = await fetchFallbackAuditLogs(supabase, {
        adminId,
        actionType,
        entityType,
        dateFrom,
        dateTo,
        search,
        page: 1,
        pageSize: 50,
        canInspectPayloads: false,
      });
      if (!fallback.ok) {
        return {
          success: false,
          error: {
            code: AUDIT_LOG_ERROR_CODES.SERVER_ERROR,
            message: t("csv.exportError"),
          },
        };
      }
      collected.push(...fallback.data.items);
      totalMatching = fallback.data.totalCount;
    }

    const csvContent = serializeAuditLogsToCsv(collected, {
      headers: {
        id: t("csv.headers.id"),
        timestamp: t("csv.headers.timestamp"),
        adminName: t("csv.headers.adminName"),
        actionType: t("csv.headers.actionType"),
        entityType: t("csv.headers.entityType"),
        entityId: t("csv.headers.entityId"),
        reason: t("csv.headers.reason"),
      },
      unknownAdmin: t("table.unknownAdmin"),
    });

    const dateStamp = new Date().toISOString().slice(0, 10);
    return {
      success: true,
      data: {
        filename: `dalilak-audit-logs-${dateStamp}.csv`,
        csvContent,
        rowCount: collected.length,
        truncated: totalMatching > collected.length,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: AUDIT_LOG_ERROR_CODES.SERVER_ERROR,
        message: t("csv.exportError"),
      },
    };
  }
}
