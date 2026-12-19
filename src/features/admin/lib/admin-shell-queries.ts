import { cache } from "react";

import { parseAdminIdentityQueuePayload } from "@/features/identity-verification/schemas";
import { isLaravelR08AdapterEnabled, isSupabaseConfigured } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { laravelAdminFetch } from "./laravel-admin-client";
import type {
  AdminOperationalQueueCounts,
  AdminOverviewStats,
  AdminRecentAuditItem,
  AdminShellTaskCounters,
  AdminUserContext,
  ProfileRow,
} from "@/types";
import { ADMIN_PERMISSIONS } from "../constants";
import { hasAdminPermission } from "./admin-rbac";
import {
  buildPermissionScopedTaskCounters,
  resolveAuditEntityHref,
} from "./admin-shell-helpers";
import { parseAdminOverviewStatsRpcPayload } from "./admin-stats-mapper";

export type CachedAdminStatsResult =
  | { ok: true; stats: AdminOverviewStats }
  | { ok: false; code: "SUPABASE_NOT_CONFIGURED" | "SERVER_ERROR" };

async function queryLiveFallbackOverviewStats(): Promise<AdminOverviewStats | null> {
  try {
    const supabase = await createSupabaseServerClient();
    const now = Date.now();
    const cutoff7d = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
    const cutoff30d = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();

    let autoCancelDays = 30;
    const settingRes = await supabase
      .from("platform_settings")
      .select("value")
      .eq("key", "request_auto_cancel_days")
      .maybeSingle<{ value: unknown }>();
    const settingVal = settingRes.data?.value;
    if (settingVal && typeof settingVal === "object" && !Array.isArray(settingVal)) {
      const days = Number((settingVal as Record<string, unknown>).days);
      if (Number.isInteger(days) && days >= 1 && days <= 365) {
        autoCancelDays = days;
      }
    }
    const expiryCutoff = new Date(
      now - autoCancelDays * 24 * 60 * 60 * 1000,
    ).toISOString();

    const [
      totalUsersRes,
      activeUsersRes,
      suspendedUsersRes,
      newUsers7dRes,
      newUsers30dRes,
      totalProvidersRes,
      verifiedProvidersRes,
      pendingProvidersRes,
      newProviders7dRes,
      newProviders30dRes,
      totalCategoriesRes,
      activeCategoriesRes,
      pendingQualsRes,
      totalServicesRes,
      totalRequestsRes,
      pendingRequestsRes,
      expiredRequestsRes,
      newRequests7dRes,
      newRequests30dRes,
      totalReviewsRes,
      pendingReceiptsRes,
    ] = await Promise.all([
      supabase.from("profiles").select("*", { count: "exact", head: true }),
      supabase
        .from("profiles")
        .select("*", { count: "exact", head: true })
        .eq("is_active", true)
        .eq("account_status", "active"),
      supabase
        .from("profiles")
        .select("*", { count: "exact", head: true })
        .or("is_active.eq.false,account_status.eq.suspended"),
      supabase
        .from("profiles")
        .select("*", { count: "exact", head: true })
        .gte("created_at", cutoff7d),
      supabase
        .from("profiles")
        .select("*", { count: "exact", head: true })
        .gte("created_at", cutoff30d),
      supabase
        .from("provider_profiles")
        .select("*", { count: "exact", head: true }),
      supabase
        .from("provider_profiles")
        .select("*", { count: "exact", head: true })
        .eq("verification_status", "verified"),
      supabase
        .from("provider_profiles")
        .select("*", { count: "exact", head: true })
        .eq("verification_status", "pending"),
      supabase
        .from("provider_profiles")
        .select("*", { count: "exact", head: true })
        .gte("created_at", cutoff7d),
      supabase
        .from("provider_profiles")
        .select("*", { count: "exact", head: true })
        .gte("created_at", cutoff30d),
      supabase.from("categories").select("*", { count: "exact", head: true }),
      supabase
        .from("categories")
        .select("*", { count: "exact", head: true })
        .eq("is_active", true),
      supabase
        .from("qualifications")
        .select("*", { count: "exact", head: true })
        .eq("verification_status", "pending"),
      supabase.from("services").select("*", { count: "exact", head: true }),
      supabase
        .from("service_requests")
        .select("*", { count: "exact", head: true }),
      supabase
        .from("service_requests")
        .select("*", { count: "exact", head: true })
        .eq("status", "pending"),
      supabase
        .from("service_requests")
        .select("*", { count: "exact", head: true })
        .eq("status", "pending")
        .lte("created_at", expiryCutoff),
      supabase
        .from("service_requests")
        .select("*", { count: "exact", head: true })
        .gte("created_at", cutoff7d),
      supabase
        .from("service_requests")
        .select("*", { count: "exact", head: true })
        .gte("created_at", cutoff30d),
      supabase.from("reviews").select("*", { count: "exact", head: true }),
      supabase
        .from("payment_receipts")
        .select("*", { count: "exact", head: true })
        .eq("status", "pending_review"),
    ]);

    const criticalErrors = [
      totalUsersRes.error,
      totalProvidersRes.error,
      totalCategoriesRes.error,
      totalServicesRes.error,
      totalRequestsRes.error,
    ].filter(Boolean);
    if (criticalErrors.length > 0) {
      return null;
    }

    return {
      totalUsers: totalUsersRes.count ?? 0,
      activeUsers: activeUsersRes.count ?? 0,
      suspendedUsers: suspendedUsersRes.count ?? 0,
      newUsers7d: newUsers7dRes.count ?? 0,
      newUsers30d: newUsers30dRes.count ?? 0,
      totalProviders: totalProvidersRes.count ?? 0,
      verifiedProviders: verifiedProvidersRes.count ?? 0,
      pendingProviders: pendingProvidersRes.count ?? 0,
      newProviders7d: newProviders7dRes.count ?? 0,
      newProviders30d: newProviders30dRes.count ?? 0,
      totalCategories: totalCategoriesRes.count ?? 0,
      activeCategories: activeCategoriesRes.count ?? 0,
      pendingQualifications: pendingQualsRes.count ?? 0,
      totalServices: totalServicesRes.count ?? 0,
      totalServiceRequests: totalRequestsRes.count ?? 0,
      pendingRequests: pendingRequestsRes.count ?? 0,
      expiredPendingRequests: expiredRequestsRes.count ?? 0,
      newRequests7d: newRequests7dRes.count ?? 0,
      newRequests30d: newRequests30dRes.count ?? 0,
      totalReviews: totalReviewsRes.count ?? 0,
      pendingPaymentReceipts: pendingReceiptsRes.count ?? 0,
    };
  } catch {
    return null;
  }
}

/**
 * Per-request memoized loader for `public.get_admin_platform_stats()`.
 * Shared across `AdminRootLayout` (header & sidebar counters) and
 * `AdminDashboardPage` (KPIs & Attention Queue) so only ONE database roundtrip
 * executes per request.
 *
 * When a legacy pre-migration-039 RPC payload is detected, executes verified
 * live `count: "exact"` fallback queries instead of failing or returning zeros.
 */
interface LaravelAdminStatsResponse {
  stats: unknown;
  operationalCounts: AdminOperationalQueueCounts;
  recentActivity: Array<{
    id: string;
    adminId: string;
    adminName: string | null;
    entityType: string;
    entityId: string;
    actionType: string;
    reason: string | null;
    createdAt: string;
  }> | null;
}

const fetchCachedLaravelAdminStatsBundle = cache(async () => {
  return laravelAdminFetch<LaravelAdminStatsResponse>("/api/v1/admin/stats", {
    method: "GET",
  });
});

export const getCachedAdminOverviewStats = cache(
  async (): Promise<CachedAdminStatsResult> => {
    if (isLaravelR08AdapterEnabled()) {
      const res = await fetchCachedLaravelAdminStatsBundle();
      if (!res.ok) {
        return { ok: false, code: "SERVER_ERROR" };
      }
      const parsed = parseAdminOverviewStatsRpcPayload(res.data.stats);
      return parsed
        ? { ok: true, stats: parsed }
        : { ok: false, code: "SERVER_ERROR" };
    }

    if (!isSupabaseConfigured()) {
      return { ok: false, code: "SUPABASE_NOT_CONFIGURED" };
    }

    try {
      const supabase = await createSupabaseServerClient();
      const { data, error } = await supabase.rpc("get_admin_platform_stats");
      if (error) {
        return { ok: false, code: "SERVER_ERROR" };
      }

      const parsed = parseAdminOverviewStatsRpcPayload(data);
      if (parsed) {
        return { ok: true, stats: parsed };
      }

      // Detect valid legacy pre-039 RPC payload (DB reachable + admin verified)
      const isLegacyShape =
        Boolean(data) &&
        typeof data === "object" &&
        !Array.isArray(data) &&
        "total_users" in (data as Record<string, unknown>);

      if (isLegacyShape) {
        const liveFallback = await queryLiveFallbackOverviewStats();
        if (liveFallback) {
          return { ok: true, stats: liveFallback };
        }
      }

      return { ok: false, code: "SERVER_ERROR" };
    } catch {
      return { ok: false, code: "SERVER_ERROR" };
    }
  },
);

export interface AdminShellServerData {
  statsAvailable: boolean;
  counters: AdminShellTaskCounters | null;
}

const getCachedOperationalQueueCountsByScope = cache(
  async (
    _scopeKey: string,
    canReviewIdentity: boolean,
    canReadDisputes: boolean,
    canReadReports: boolean,
    canReadRequests: boolean,
    canReadTrust: boolean,
  ): Promise<AdminOperationalQueueCounts> => {
    const empty: AdminOperationalQueueCounts = {
      pendingIdentityReviews: canReviewIdentity ? 0 : null,
      activeDisputes: canReadDisputes ? 0 : null,
      activeSafetyReports: canReadReports ? 0 : null,
      stageOverdueRequests: canReadRequests ? 0 : null,
      pendingTrustAppeals: canReadTrust ? 0 : null,
      pendingTrustApprovals: canReadTrust ? 0 : null,
    };

    if (!isSupabaseConfigured()) {
      return empty;
    }

    try {
      const supabase = await createSupabaseServerClient();
      const nowIso = new Date().toISOString();

      const [
        identityRes,
        disputesRes,
        reportsRes,
        overdueStageRes,
        trustAppealsRes,
        trustApprovalsRes,
      ] = await Promise.all([
        canReviewIdentity
          ? supabase.rpc("admin_list_identity_submissions", {
              p_search: null,
              p_status: "pending_review",
              p_review_queue: "all",
              p_priority: "all",
              p_assigned_filter: "all",
              p_date_from: null,
              p_date_to: null,
              p_limit: 1,
              p_offset: 0,
            })
          : Promise.resolve(null),
        canReadDisputes
          ? supabase
              .from("request_disputes")
              .select("id", { count: "exact", head: true })
              .not("status", "in", "(resolved,closed)")
          : Promise.resolve(null),
        canReadReports
          ? supabase
              .from("safety_reports")
              .select("id", { count: "exact", head: true })
              .in("status", ["submitted", "under_review", "awaiting_evidence"])
          : Promise.resolve(null),
        canReadRequests
          ? supabase
              .from("service_requests")
              .select("id", { count: "exact", head: true })
              .in("status", [
                "accepted",
                "in_progress",
                "delivered",
                "revision_requested",
              ])
              .is("deadline_paused_at", null)
              .eq("has_active_dispute", false)
              .lt("stage_deadline_at", nowIso)
          : Promise.resolve(null),
        canReadTrust
          ? supabase.rpc("admin_list_trust_ledger", {
              p_filter: "pending_appeals",
              p_search: null,
              p_page: 1,
              p_page_size: 1,
            })
          : Promise.resolve(null),
        canReadTrust
          ? supabase.rpc("admin_list_trust_ledger", {
              p_filter: "pending_approval",
              p_search: null,
              p_page: 1,
              p_page_size: 1,
            })
          : Promise.resolve(null),
      ]);

      const parsedIdentity =
        identityRes && !identityRes.error
          ? parseAdminIdentityQueuePayload(identityRes.data, 1, 1)
          : null;

      const extractRpcTotal = (
        res: { data: unknown; error: unknown } | null,
      ): number => {
        if (!res || res.error || !res.data || typeof res.data !== "object") {
          return 0;
        }
        const total = (res.data as Record<string, unknown>).total;
        const n = Number(total);
        return Number.isFinite(n) && n >= 0 ? n : 0;
      };

      return {
        pendingIdentityReviews: canReviewIdentity
          ? (parsedIdentity?.summary.pendingReview ?? 0)
          : null,
        activeDisputes: canReadDisputes
          ? (disputesRes && !disputesRes.error ? (disputesRes.count ?? 0) : 0)
          : null,
        activeSafetyReports: canReadReports
          ? (reportsRes && !reportsRes.error ? (reportsRes.count ?? 0) : 0)
          : null,
        stageOverdueRequests: canReadRequests
          ? (overdueStageRes && !overdueStageRes.error
              ? (overdueStageRes.count ?? 0)
              : 0)
          : null,
        pendingTrustAppeals: canReadTrust
          ? extractRpcTotal(trustAppealsRes)
          : null,
        pendingTrustApprovals: canReadTrust
          ? extractRpcTotal(trustApprovalsRes)
          : null,
      };
    } catch {
      return empty;
    }
  },
);

export async function getAdminOperationalQueueCounts(
  admin: AdminUserContext,
): Promise<AdminOperationalQueueCounts> {
  if (isLaravelR08AdapterEnabled()) {
    const empty: AdminOperationalQueueCounts = {
      pendingIdentityReviews: hasAdminPermission(admin, ADMIN_PERMISSIONS.IDENTITY_REVIEW) ? 0 : null,
      activeDisputes: hasAdminPermission(admin, ADMIN_PERMISSIONS.DISPUTES_READ) ? 0 : null,
      activeSafetyReports: hasAdminPermission(admin, ADMIN_PERMISSIONS.REPORTS_READ) ? 0 : null,
      stageOverdueRequests: hasAdminPermission(admin, ADMIN_PERMISSIONS.REQUESTS_READ) ? 0 : null,
      pendingTrustAppeals: hasAdminPermission(admin, ADMIN_PERMISSIONS.TRUST_READ) ? 0 : null,
      pendingTrustApprovals: hasAdminPermission(admin, ADMIN_PERMISSIONS.TRUST_READ) ? 0 : null,
    };
    const res = await fetchCachedLaravelAdminStatsBundle();
    if (!res.ok || !res.data.operationalCounts) {
      return empty;
    }
    return res.data.operationalCounts;
  }

  const canReviewIdentity = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.IDENTITY_REVIEW,
  );
  const canReadDisputes = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.DISPUTES_READ,
  );
  const canReadReports = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.REPORTS_READ,
  );
  const canReadRequests = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.REQUESTS_READ,
  );
  const canReadTrust = hasAdminPermission(admin, ADMIN_PERMISSIONS.TRUST_READ);

  const scopeKey = `${admin.userId}:${admin.role}:${[...admin.permissions].sort().join(",")}`;
  return getCachedOperationalQueueCountsByScope(
    scopeKey,
    canReviewIdentity,
    canReadDisputes,
    canReadReports,
    canReadRequests,
    canReadTrust,
  );
}

/**
 * Loads permission-scoped live task counters for the Admin Shell (Header & Sidebar)
 * reusing `getCachedAdminOverviewStats()` and `getAdminOperationalQueueCounts()`
 * without duplicate queries.
 */
export async function getAdminShellServerData(
  admin: AdminUserContext,
): Promise<AdminShellServerData> {
  const [statsRes, operationalCounts] = await Promise.all([
    getCachedAdminOverviewStats(),
    getAdminOperationalQueueCounts(admin),
  ]);
  if (!statsRes.ok) {
    return {
      statsAvailable: false,
      counters: null,
    };
  }

  return {
    statsAvailable: true,
    counters: buildPermissionScopedTaskCounters(
      statsRes.stats,
      admin,
      operationalCounts,
    ),
  };
}

export interface AdminRecentAuditFeedResult {
  authorized: boolean;
  items: AdminRecentAuditItem[];
}

interface RawActivityRow {
  id: string;
  admin_id: string;
  entity_type: string;
  entity_id: string;
  action_type: string;
  reason: string | null;
  created_at: string;
}

interface RawLegacyAuditRow {
  id: string;
  admin_id: string;
  target_user_id: string;
  action_type: string;
  reason: string | null;
  created_at: string;
}

/**
 * Fetches the latest 5–8 immutable administrative actions from
 * `public.admin_activity_logs` (falling back to legacy `public.admin_audit_logs`
 * if migration 039 is not yet applied).
 *
 * Strictly enforces `audit:read` permission before querying any data.
 */
export async function getRecentAdminAuditActivity(
  admin: AdminUserContext,
  limit = 8,
): Promise<AdminRecentAuditFeedResult> {
  if (!hasAdminPermission(admin, ADMIN_PERMISSIONS.AUDIT_READ)) {
    return { authorized: false, items: [] };
  }

  if (isLaravelR08AdapterEnabled()) {
    const safeLimit = Math.min(Math.max(Math.floor(limit), 5), 8);
    const res = await fetchCachedLaravelAdminStatsBundle();
    if (!res.ok || !Array.isArray(res.data.recentActivity)) {
      return { authorized: true, items: [] };
    }
    return {
      authorized: true,
      items: res.data.recentActivity.slice(0, safeLimit).map((row) => ({
        id: row.id,
        entityType: row.entityType,
        entityId: row.entityId,
        actionType: row.actionType,
        reason: row.reason,
        adminId: row.adminId,
        adminName: row.adminName,
        createdAt: row.createdAt,
        targetHref: resolveAuditEntityHref(row.entityType, row.entityId),
      })),
    };
  }

  if (!isSupabaseConfigured()) {
    return { authorized: true, items: [] };
  }

  const safeLimit = Math.min(Math.max(Math.floor(limit), 5), 8);

  try {
    const supabase = await createSupabaseServerClient();

    const { data: activityRows, error: activityError } = await supabase
      .from("admin_activity_logs")
      .select("id, admin_id, entity_type, entity_id, action_type, reason, created_at")
      .order("created_at", { ascending: false })
      .limit(safeLimit)
      .returns<RawActivityRow[]>();

    let normalizedRows: RawActivityRow[] = [];

    if (!activityError && Array.isArray(activityRows)) {
      normalizedRows = activityRows;
    } else {
      // Graceful fallback to legacy user-status audit log if migration 039 isn't applied yet
      const { data: legacyRows } = await supabase
        .from("admin_audit_logs")
        .select("id, admin_id, target_user_id, action_type, reason, created_at")
        .order("created_at", { ascending: false })
        .limit(safeLimit)
        .returns<RawLegacyAuditRow[]>();

      normalizedRows = (legacyRows ?? []).map((row) => ({
        id: row.id,
        admin_id: row.admin_id,
        entity_type: "user",
        entity_id: row.target_user_id,
        action_type: row.action_type,
        reason: row.reason,
        created_at: row.created_at,
      }));
    }

    if (normalizedRows.length === 0) {
      return { authorized: true, items: [] };
    }

    const adminIds = Array.from(
      new Set(normalizedRows.map((r) => r.admin_id).filter(Boolean)),
    );
    const adminNameMap = new Map<string, string>();
    if (adminIds.length > 0) {
      const { data: profiles } = await supabase
        .from("profiles")
        .select("id, full_name")
        .in("id", adminIds)
        .returns<Array<Pick<ProfileRow, "id" | "full_name">>>();
      for (const p of profiles ?? []) {
        if (p.full_name) {
          adminNameMap.set(p.id, p.full_name);
        }
      }
    }

    return {
      authorized: true,
      items: normalizedRows.map((row) => ({
        id: row.id,
        entityType: row.entity_type,
        entityId: row.entity_id,
        actionType: row.action_type,
        reason: row.reason,
        adminId: row.admin_id,
        adminName: adminNameMap.get(row.admin_id) ?? null,
        createdAt: row.created_at,
        targetHref: resolveAuditEntityHref(row.entity_type, row.entity_id),
      })),
    };
  } catch {
    return { authorized: true, items: [] };
  }
}
