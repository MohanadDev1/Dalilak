"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import {
  ADMIN_PERMISSIONS,
  type AdminPermission,
  evaluateAccountStatusModeration,
  requireAdminPermission,
} from "@/features/admin/lib/admin-permissions";
import {
  PUBLIC_CACHE_TAGS,
  revalidatePublicCatalogTags,
} from "@/lib/cache/public-cache";
import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import { isLaravelR08AdapterEnabled, isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import {
  buildAdminQueryString,
  laravelAdminFetch,
  laravelAdminFetchCsv,
} from "@/features/admin/lib/laravel-admin-client";
import {
  createSupabaseAdminClient,
  isSupabaseAdminConfigured,
} from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type {
  ActionResult,
  AdminAuditActionType,
  AdminAuditLogEntry,
  AdminAuditLogRow,
  AdminManagedProviderDetail,
  AdminManagedUserDetail,
  AdminManagedUserListItem,
  AdminRole,
  AdminRoleRow,
  AdminUserContext,
  AdminUserListFilters,
  AdminUserListResult,
  AdminUserQualificationBrief,
  AdminUserRecentRequestItem,
  AdminUserRecentReviewItem,
  ExportAdminUsersCsvResult,
  LoadMoreUserAuditLogsResult,
  Locale,
  PlatformRole,
  ProfileRow,
  ProviderProfileRow,
  UpdateUserStatusInput,
  UpdateUserStatusResult,
  UserAccountStatus,
} from "@/types";
import {
  MAX_ADMIN_USERS_CSV_ROWS,
  serializeAdminUsersToCsv,
} from "../lib/admin-user-csv";
import {
  ADMIN_USER_AUDIT_PAGE_SIZE,
  mapRawAdminAssignment,
  mapRawAuditLogsMeta,
  mapRawProviderQualifications,
  mapRawRecentRequests,
  mapRawRecentReviews,
  normalizeAccountStatus,
  normalizeAuditPagination,
  parseAdminUserListRpcPayload,
} from "../lib/admin-user-mappers";
import {
  ADMIN_USERS_DEFAULT_PAGE_SIZE,
  adminUserListFilterSchema,
  createUpdateUserStatusSchema,
  MIN_SUSPENSION_REASON_LENGTH,
  USER_MANAGEMENT_ERROR_CODES,
  uuidParamSchema,
} from "../lib/user-management-validation";

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

function isMissingRpcError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    Boolean(error.message?.includes("Could not find the function"))
  );
}

interface RpcClient {
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { code?: string; message?: string } | null }>;
}

async function authorizeAdminActor(
  locale: Locale,
  requiredPermission: AdminPermission,
): Promise<
  | { ok: true; adminUserId: string; admin: AdminUserContext }
  | {
      ok: false;
      result: { success: false; error: { code: string; message: string } };
    }
> {
  const tAdminUsers = await getTranslations({
    locale,
    namespace: "AdminUsers",
  });

  if (!isLaravelR08AdapterEnabled() && !isSupabaseConfigured()) {
    return {
      ok: false,
      result: {
        success: false,
        error: {
          code: USER_MANAGEMENT_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
          message: tAdminUsers("feedback.supabaseNotConfigured"),
        },
      },
    };
  }

  const permCheck = await requireAdminPermission(requiredPermission, locale);
  if (!permCheck.ok) {
    return {
      ok: false,
      result: {
        success: false,
        error: {
          code:
            permCheck.code === "UNAUTHORIZED"
              ? USER_MANAGEMENT_ERROR_CODES.UNAUTHORIZED
              : USER_MANAGEMENT_ERROR_CODES.FORBIDDEN,
          message:
            permCheck.code === "UNAUTHORIZED"
              ? tAdminUsers("feedback.unauthorizedError")
              : requiredPermission === ADMIN_PERMISSIONS.USERS_MANAGE
                ? tAdminUsers("feedback.managePermissionDenied")
                : tAdminUsers("feedback.forbiddenError"),
        },
      },
    };
  }

  return { ok: true, adminUserId: permCheck.admin.userId, admin: permCheck.admin };
}

function mapRawAuditLog(raw: Record<string, unknown>): AdminAuditLogEntry {
  return {
    id: String(raw.id),
    adminId: String(raw.admin_id),
    adminName: raw.admin_name ? String(raw.admin_name) : null,
    adminEmail: raw.admin_email ? String(raw.admin_email) : null,
    targetUserId: String(raw.target_user_id),
    actionType:
      raw.action_type === "reactivate_user"
        ? "reactivate_user"
        : ("suspend_user" as AdminAuditActionType),
    previousStatus: raw.previous_status
      ? normalizeAccountStatus(
          raw.previous_status,
          raw.previous_status === "active",
        )
      : null,
    newStatus: normalizeAccountStatus(
      raw.new_status,
      raw.new_status === "active",
    ),
    reason: raw.reason ? String(raw.reason) : null,
    createdAt: String(raw.created_at ?? ""),
  };
}

function revalidateAdminUserRoutes(targetUserId?: string, providerSlug?: string): void {
  revalidatePath("/ar/admin/users");
  revalidatePath("/en/admin/users");
  revalidatePath("/ar/admin/dashboard");
  revalidatePath("/en/admin/dashboard");
  revalidatePath(`/ar${ROUTES.providers}`);
  revalidatePath(`/en${ROUTES.providers}`);
  revalidatePath(`/ar${ROUTES.services}`);
  revalidatePath(`/en${ROUTES.services}`);

  if (targetUserId) {
    revalidatePath(`/ar/admin/users/${targetUserId}`);
    revalidatePath(`/en/admin/users/${targetUserId}`);
  }
  if (providerSlug) {
    revalidatePath(`/ar${ROUTES.providers}/${providerSlug}`);
    revalidatePath(`/en${ROUTES.providers}/${providerSlug}`);
  }
  revalidatePublicCatalogTags(
    PUBLIC_CACHE_TAGS.providers,
    PUBLIC_CACHE_TAGS.services,
    PUBLIC_CACHE_TAGS.home,
  );
}

function sortFallbackUsers(
  items: AdminManagedUserListItem[],
  sortBy: "created_desc" | "created_asc" | "name_asc" | "last_sign_in_desc",
): AdminManagedUserListItem[] {
  return [...items].sort((a, b) => {
    if (sortBy === "created_asc") {
      return a.createdAt.localeCompare(b.createdAt);
    }
    if (sortBy === "name_asc") {
      return a.fullName.localeCompare(b.fullName, undefined, {
        sensitivity: "base",
      });
    }
    if (sortBy === "last_sign_in_desc") {
      const aTime = a.lastSignInAt ?? "";
      const bTime = b.lastSignInAt ?? "";
      if (aTime !== bTime) return bTime.localeCompare(aTime);
    }
    return b.createdAt.localeCompare(a.createdAt);
  });
}

async function fetchUsersFallbackQuery(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  params: {
    search: string;
    status: "all" | "active" | "suspended";
    role: "all" | "user" | "moderator" | "admin";
    accountType: "all" | "customers" | "providers";
    verificationStatus: "all" | "pending" | "verified" | "unverified" | "rejected";
    adminRole: "all" | "any_admin" | "none" | "super_admin" | "admin" | "support_admin";
    sortBy: "created_desc" | "created_asc" | "name_asc" | "last_sign_in_desc";
    page: number;
    pageSize: number;
    offset: number;
  },
): Promise<{ ok: true; data: AdminUserListResult } | { ok: false }> {
  const [profilesRes, providersRes, activeAdminRolesRes] = await Promise.all([
    supabase
      .from("profiles")
      .select("*")
      .order("created_at", { ascending: false }),
    supabase
      .from("provider_profiles")
      .select(
        "id, user_id, slug, display_name, verification_status, is_published",
      ),
    supabase
      .from("admin_roles")
      .select("user_id, role, is_active")
      .eq("is_active", true)
      .returns<Array<Pick<AdminRoleRow, "user_id" | "role" | "is_active">>>(),
  ]);

  if (profilesRes.error) {
    return { ok: false };
  }

  const profiles = (profilesRes.data ?? []) as ProfileRow[];
  const providers = (providersRes.data ?? []) as Pick<
    ProviderProfileRow,
    "id" | "user_id" | "slug" | "display_name" | "verification_status" | "is_published"
  >[];
  const activeAdminRoleByUserId = new Map<string, AdminRole>();
  for (const row of activeAdminRolesRes.error ? [] : (activeAdminRolesRes.data ?? [])) {
    activeAdminRoleByUserId.set(row.user_id, row.role);
  }

  const providerByUserId = new Map(providers.map((pp) => [pp.user_id, pp]));

  const activeCount = profiles.filter((p) => p.is_active).length;
  const suspendedCount = profiles.filter((p) => !p.is_active).length;
  const providersCount = providers.length;

  const normalizedSearch = params.search.trim().toLowerCase();

  const mappedFiltered: AdminManagedUserListItem[] = [];
  for (const p of profiles) {
    const derivedStatus: UserAccountStatus = p.is_active
      ? "active"
      : "suspended";
    const explicitAdminRole = activeAdminRoleByUserId.get(p.id) ?? null;
    const isLegacyProfileAdmin = !explicitAdminRole && p.role === "admin";
    const effectiveAdminRole: AdminRole | null =
      explicitAdminRole ?? (isLegacyProfileAdmin ? "super_admin" : null);
    const effectiveRole: PlatformRole =
      p.role === "admin" || explicitAdminRole ? "admin" : p.role;
    const pp = providerByUserId.get(p.id) ?? null;

    if (params.status !== "all" && derivedStatus !== params.status) continue;
    if (params.role !== "all" && effectiveRole !== params.role) continue;
    if (params.accountType === "providers" && !pp) continue;
    if (params.accountType === "customers" && pp) continue;
    if (
      params.verificationStatus !== "all" &&
      (!pp || pp.verification_status !== params.verificationStatus)
    ) {
      continue;
    }
    if (params.adminRole !== "all") {
      if (params.adminRole === "any_admin" && !effectiveAdminRole) continue;
      if (params.adminRole === "none" && effectiveAdminRole) continue;
      if (
        params.adminRole !== "any_admin" &&
        params.adminRole !== "none" &&
        effectiveAdminRole !== params.adminRole
      ) {
        continue;
      }
    }

    if (normalizedSearch.length > 0) {
      const haystack = [
        p.full_name,
        p.email ?? "",
        p.contact_email ?? "",
        pp?.display_name ?? "",
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(normalizedSearch)) continue;
    }

    mappedFiltered.push({
      id: p.id,
      fullName: p.full_name,
      email: p.email ?? p.contact_email ?? null,
      contactEmail: p.contact_email ?? null,
      phone: p.phone ?? null,
      avatarUrl: p.avatar_url ?? null,
      role: effectiveRole,
      adminRole: effectiveAdminRole,
      isLegacyProfileAdmin,
      accountStatus: derivedStatus,
      isActive: p.is_active,
      city: p.city ?? null,
      area: p.area ?? null,
      preferredLocale: p.preferred_locale,
      lastSignInAt: null,
      createdAt: p.created_at,
      updatedAt: p.updated_at,
      suspendedAt: p.suspended_at ?? null,
      suspensionReason: p.suspension_reason ?? null,
      hasProviderProfile: Boolean(pp),
      providerSummary: pp
        ? {
            id: pp.id,
            slug: pp.slug,
            displayName: pp.display_name,
            verificationStatus: pp.verification_status,
            isPublished: pp.is_published,
          }
        : null,
    });
  }

  const sorted = sortFallbackUsers(mappedFiltered, params.sortBy);
  const totalCount = sorted.length;
  const paged = sorted.slice(params.offset, params.offset + params.pageSize);

  return {
    ok: true,
    data: {
      items: paged,
      totalCount,
      activeCount,
      suspendedCount,
      providersCount,
      page: params.page,
      pageSize: params.pageSize || ADMIN_USERS_DEFAULT_PAGE_SIZE,
      totalPages: Math.max(1, Math.ceil(totalCount / params.pageSize)),
    },
  };
}

/**
 * Lists user accounts and attached provider summaries for authorized administrators.
 * Supports DB-level search, account type, provider verification status, account status,
 * admin role filter, sorting, and configurable page size (20 or 50).
 */
export async function listAdminUsersAction(
  rawFilters: AdminUserListFilters = {},
  localeInput?: Locale,
): Promise<ActionResult<AdminUserListResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminActor(locale, ADMIN_PERMISSIONS.USERS_READ);
  if (!auth.ok) {
    return auth.result;
  }

  const tAdminUsers = await getTranslations({
    locale,
    namespace: "AdminUsers",
  });

  const parsedFilters = adminUserListFilterSchema.safeParse(rawFilters);
  if (!parsedFilters.success) {
    return {
      success: false,
      error: {
        code: USER_MANAGEMENT_ERROR_CODES.VALIDATION_ERROR,
        message: tAdminUsers("feedback.validationError"),
      },
    };
  }

  const {
    search,
    status,
    role,
    accountType,
    verificationStatus,
    adminRole,
    sortBy,
    page,
    pageSize,
  } = parsedFilters.data;
  const offset = (page - 1) * pageSize;

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ payload: unknown }>(
      `/api/v1/admin/users${buildAdminQueryString({
        search: search || undefined,
        status,
        role,
        accountType,
        verificationStatus,
        adminRole,
        sortBy,
        page,
        pageSize,
      })}`,
      { method: "GET", locale },
    );
    if (!res.ok) {
      return {
        success: false,
        error: {
          code:
            res.status === 403
              ? USER_MANAGEMENT_ERROR_CODES.FORBIDDEN
              : USER_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
          message: tAdminUsers("feedback.loadError"),
        },
      };
    }
    const parsedList = parseAdminUserListRpcPayload(res.data.payload, page, pageSize);
    if (!parsedList) {
      return {
        success: false,
        error: {
          code: USER_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
          message: tAdminUsers("feedback.loadError"),
        },
      };
    }
    return { success: true, data: parsedList };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const rpcClient = supabase as unknown as RpcClient;

    const { data: rpcData, error: rpcError } = await rpcClient.rpc(
      "admin_list_users",
      {
        p_search: search || null,
        p_status: status,
        p_role: role,
        p_limit: pageSize,
        p_offset: offset,
        p_account_type: accountType,
        p_verification_status: verificationStatus,
        p_admin_role: adminRole,
        p_sort_by: sortBy,
      },
    );

    if (!rpcError) {
      const parsedList = parseAdminUserListRpcPayload(rpcData, page, pageSize);
      if (parsedList) {
        return {
          success: true,
          data: parsedList,
        };
      }
    }

    if (rpcError && !isMissingRpcError(rpcError)) {
      return {
        success: false,
        error: {
          code: USER_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
          message: tAdminUsers("feedback.loadError"),
        },
      };
    }

    // Backwards-compatible fallback if migration 045 is not yet applied on connected Postgres
    const fallback = await fetchUsersFallbackQuery(supabase, {
      search,
      status,
      role,
      accountType,
      verificationStatus,
      adminRole,
      sortBy,
      page,
      pageSize,
      offset,
    });

    if (!fallback.ok) {
      return {
        success: false,
        error: {
          code: USER_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
          message: tAdminUsers("feedback.loadError"),
        },
      };
    }

    return { success: true, data: fallback.data };
  } catch {
    return {
      success: false,
      error: {
        code: USER_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
        message: tAdminUsers("feedback.loadError"),
      },
    };
  }
}

/**
 * Exports filtered user accounts as UTF-8 BOM CSV strictly respecting active filters
 * and caller's `users:read` RBAC permission. Never exports sensitive auth fields.
 */
export async function exportAdminUsersCsvAction(
  rawFilters: Omit<AdminUserListFilters, "page" | "pageSize"> = {},
  localeInput?: Locale,
): Promise<ActionResult<ExportAdminUsersCsvResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminActor(locale, ADMIN_PERMISSIONS.USERS_READ);
  if (!auth.ok) {
    return auth.result;
  }

  const tAdminUsers = await getTranslations({
    locale,
    namespace: "AdminUsers",
  });

  const parsedFilters = adminUserListFilterSchema.safeParse({
    ...rawFilters,
    page: 1,
    pageSize: 50,
  });
  if (!parsedFilters.success) {
    return {
      success: false,
      error: {
        code: USER_MANAGEMENT_ERROR_CODES.VALIDATION_ERROR,
        message: tAdminUsers("feedback.validationError"),
      },
    };
  }

  const {
    search,
    status,
    role,
    accountType,
    verificationStatus,
    adminRole,
    sortBy,
  } = parsedFilters.data;

  if (isLaravelR08AdapterEnabled()) {
    const csvRes = await laravelAdminFetchCsv(
      `/api/v1/admin/users${buildAdminQueryString({
        format: "csv",
        search: search || undefined,
        status,
        role,
        accountType,
        verificationStatus,
        adminRole,
        sortBy,
      })}`,
      locale,
    );
    if (!csvRes.ok) {
      return {
        success: false,
        error: {
          code: USER_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
          message: tAdminUsers("csv.exportError"),
        },
      };
    }
    const dateStamp = new Date().toISOString().slice(0, 10);
    return {
      success: true,
      data: {
        filename: `dalilak-users-${dateStamp}.csv`,
        csvContent: csvRes.csv,
        rowCount: csvRes.rowCount,
        truncated: csvRes.truncated,
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const rpcClient = supabase as unknown as RpcClient;

    const collected: AdminManagedUserListItem[] = [];
    let totalMatching = 0;
    const chunkSize = 100;
    let useFallback = false;

    for (let offset = 0; offset < MAX_ADMIN_USERS_CSV_ROWS; offset += chunkSize) {
      const { data: rpcData, error: rpcError } = await rpcClient.rpc(
        "admin_list_users",
        {
          p_search: search || null,
          p_status: status,
          p_role: role,
          p_limit: Math.min(chunkSize, MAX_ADMIN_USERS_CSV_ROWS - offset),
          p_offset: offset,
          p_account_type: accountType,
          p_verification_status: verificationStatus,
          p_admin_role: adminRole,
          p_sort_by: sortBy,
        },
      );

      if (rpcError) {
        if (isMissingRpcError(rpcError)) {
          useFallback = true;
          break;
        }
        return {
          success: false,
          error: {
            code: USER_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
            message: tAdminUsers("csv.exportError"),
          },
        };
      }

      const parsedChunk = parseAdminUserListRpcPayload(rpcData, 1, chunkSize);
      if (!parsedChunk) break;
      totalMatching = parsedChunk.totalCount;
      collected.push(...parsedChunk.items);
      if (
        parsedChunk.items.length < chunkSize ||
        collected.length >= totalMatching
      ) {
        break;
      }
    }

    if (useFallback) {
      const fallback = await fetchUsersFallbackQuery(supabase, {
        search,
        status,
        role,
        accountType,
        verificationStatus,
        adminRole,
        sortBy,
        page: 1,
        pageSize: MAX_ADMIN_USERS_CSV_ROWS,
        offset: 0,
      });
      if (!fallback.ok) {
        return {
          success: false,
          error: {
            code: USER_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
            message: tAdminUsers("csv.exportError"),
          },
        };
      }
      collected.push(...fallback.data.items);
      totalMatching = fallback.data.totalCount;
    }

    const csvContent = serializeAdminUsersToCsv(collected, {
      headers: {
        userId: tAdminUsers("csv.headers.userId"),
        fullName: tAdminUsers("csv.headers.fullName"),
        email: tAdminUsers("csv.headers.email"),
        accountType: tAdminUsers("csv.headers.accountType"),
        platformRole: tAdminUsers("csv.headers.platformRole"),
        adminRole: tAdminUsers("csv.headers.adminRole"),
        accountStatus: tAdminUsers("csv.headers.accountStatus"),
        providerVerification: tAdminUsers("csv.headers.providerVerification"),
        city: tAdminUsers("csv.headers.city"),
        joinedAt: tAdminUsers("csv.headers.joinedAt"),
        lastSignInAt: tAdminUsers("csv.headers.lastSignInAt"),
      },
      values: {
        customer: tAdminUsers("filters.accountTypeCustomers"),
        provider: tAdminUsers("filters.accountTypeProviders"),
        none: tAdminUsers("csv.none"),
        roles: {
          user: tAdminUsers("roles.user"),
          moderator: tAdminUsers("roles.moderator"),
          admin: tAdminUsers("roles.admin"),
        },
        adminRoles: {
          super_admin: tAdminUsers("adminRoles.super_admin"),
          admin: tAdminUsers("adminRoles.admin"),
          support_admin: tAdminUsers("adminRoles.support_admin"),
        },
        statuses: {
          active: tAdminUsers("status.active"),
          suspended: tAdminUsers("status.suspended"),
        },
        verifications: {
          pending: tAdminUsers("verification.pending"),
          verified: tAdminUsers("verification.verified"),
          unverified: tAdminUsers("verification.unverified"),
          rejected: tAdminUsers("verification.rejected"),
        },
      },
    });

    const dateStamp = new Date().toISOString().slice(0, 10);
    return {
      success: true,
      data: {
        filename: `dalilak-users-${dateStamp}.csv`,
        csvContent,
        rowCount: collected.length,
        truncated: totalMatching > collected.length,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: USER_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
        message: tAdminUsers("csv.exportError"),
      },
    };
  }
}

async function fetchSupplementaryUserActivity(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  targetUserId: string,
  providerId: string | null,
): Promise<{
  providerQualifications: AdminUserQualificationBrief[];
  recentRequests: AdminUserRecentRequestItem[];
  recentReviews: AdminUserRecentReviewItem[];
  reviewsReceivedCount: number;
}> {
  const [qualsRes, custReqRes, provReqRes, custRevRes, provRevRes, provRevCountRes] =
    await Promise.all([
      providerId
        ? supabase
            .from("qualifications")
            .select(
              "id, title, institution_name, credential_type, issue_year, verification_status, verified_at, rejection_reason, document_storage_path, created_at",
            )
            .eq("provider_id", providerId)
            .order("created_at", { ascending: false })
            .limit(20)
        : Promise.resolve({ data: [], error: null }),
      supabase
        .from("service_requests")
        .select(
          "id, status, service_id, agreed_amount, agreed_currency, created_at, services(title_ar, title_en), provider_profiles(display_name)",
        )
        .eq("customer_id", targetUserId)
        .order("created_at", { ascending: false })
        .limit(10),
      providerId
        ? supabase
            .from("service_requests")
            .select(
              "id, status, service_id, agreed_amount, agreed_currency, created_at, services(title_ar, title_en), profiles!fk_service_requests_customer(full_name)",
            )
            .eq("provider_id", providerId)
            .order("created_at", { ascending: false })
            .limit(10)
        : Promise.resolve({ data: [], error: null }),
      supabase
        .from("reviews")
        .select(
          "id, rating, comment, is_visible, service_request_id, created_at, provider_profiles(display_name)",
        )
        .eq("customer_id", targetUserId)
        .order("created_at", { ascending: false })
        .limit(10),
      providerId
        ? supabase
            .from("reviews")
            .select(
              "id, rating, comment, is_visible, service_request_id, created_at, profiles!fk_reviews_customer(full_name)",
            )
            .eq("provider_id", providerId)
            .order("created_at", { ascending: false })
            .limit(10)
        : Promise.resolve({ data: [], error: null }),
      providerId
        ? supabase
            .from("reviews")
            .select("id", { count: "exact", head: true })
            .eq("provider_id", providerId)
        : Promise.resolve({ count: 0, error: null }),
    ]);

  const providerQualifications: AdminUserQualificationBrief[] = (
    (qualsRes.data ?? []) as Array<Record<string, unknown>>
  ).map((q) => ({
    id: String(q.id),
    title: String(q.title ?? ""),
    institutionName: String(q.institution_name ?? ""),
    credentialType: String(q.credential_type ?? "certificate"),
    issueYear:
      q.issue_year !== null && q.issue_year !== undefined
        ? Number(q.issue_year)
        : null,
    verificationStatus:
      q.verification_status === "verified" ||
      q.verification_status === "rejected" ||
      q.verification_status === "pending"
        ? q.verification_status
        : "pending",
    verifiedAt: q.verified_at ? String(q.verified_at) : null,
    rejectionReason: q.rejection_reason ? String(q.rejection_reason) : null,
    hasSupportingDocument: Boolean(q.document_storage_path),
    createdAt: String(q.created_at ?? ""),
  }));

  const mapReq = (
    row: Record<string, unknown>,
    roleInRequest: "customer" | "provider",
  ): AdminUserRecentRequestItem => {
    const svc = (row.services ?? null) as Record<string, unknown> | null;
    const pp = (row.provider_profiles ?? null) as Record<string, unknown> | null;
    const prof = (row.profiles ?? null) as Record<string, unknown> | null;
    return {
      id: String(row.id),
      status: String(row.status ?? "pending"),
      roleInRequest,
      serviceId: row.service_id ? String(row.service_id) : null,
      serviceTitleAr: svc?.title_ar ? String(svc.title_ar) : null,
      serviceTitleEn: svc?.title_en ? String(svc.title_en) : null,
      counterpartName:
        roleInRequest === "customer"
          ? pp?.display_name
            ? String(pp.display_name)
            : null
          : prof?.full_name
            ? String(prof.full_name)
            : null,
      agreedAmount:
        row.agreed_amount !== null && row.agreed_amount !== undefined
          ? Number(row.agreed_amount)
          : null,
      agreedCurrency: row.agreed_currency ? String(row.agreed_currency) : null,
      createdAt: String(row.created_at ?? ""),
    };
  };

  const recentRequests = [
    ...((custReqRes.data ?? []) as Array<Record<string, unknown>>).map((r) =>
      mapReq(r, "customer"),
    ),
    ...((provReqRes.data ?? []) as Array<Record<string, unknown>>).map((r) =>
      mapReq(r, "provider"),
    ),
  ]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 10);

  const mapRev = (
    row: Record<string, unknown>,
    roleInReview: "author" | "recipient",
  ): AdminUserRecentReviewItem => {
    const pp = (row.provider_profiles ?? null) as Record<string, unknown> | null;
    const prof = (row.profiles ?? null) as Record<string, unknown> | null;
    return {
      id: String(row.id),
      rating: Number(row.rating ?? 0) || 0,
      comment: String(row.comment ?? ""),
      isVisible: row.is_visible !== false,
      roleInReview,
      serviceRequestId: row.service_request_id
        ? String(row.service_request_id)
        : null,
      counterpartName:
        roleInReview === "author"
          ? pp?.display_name
            ? String(pp.display_name)
            : null
          : prof?.full_name
            ? String(prof.full_name)
            : null,
      createdAt: String(row.created_at ?? ""),
    };
  };

  const recentReviews = [
    ...((custRevRes.data ?? []) as Array<Record<string, unknown>>).map((r) =>
      mapRev(r, "author"),
    ),
    ...((provRevRes.data ?? []) as Array<Record<string, unknown>>).map((r) =>
      mapRev(r, "recipient"),
    ),
  ]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 10);

  return {
    providerQualifications,
    recentRequests,
    recentReviews,
    reviewsReceivedCount: provRevCountRes.count ?? 0,
  };
}

/**
 * Fetches comprehensive safe user profile, provider profile & qualifications,
 * real recent requests & reviews, admin role metadata, and bounded paginated
 * administrative audit history for `/admin/users/[id]`.
 */
export async function getAdminUserDetailAction(
  targetUserId: string,
  localeInput?: Locale,
  auditPagination?: { limit?: number; offset?: number },
): Promise<ActionResult<AdminManagedUserDetail>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminActor(locale, ADMIN_PERMISSIONS.USERS_READ);
  if (!auth.ok) {
    return auth.result;
  }

  const tAdminUsers = await getTranslations({
    locale,
    namespace: "AdminUsers",
  });

  const parsedId = uuidParamSchema.safeParse(targetUserId);
  if (!parsedId.success) {
    return {
      success: false,
      error: {
        code: USER_MANAGEMENT_ERROR_CODES.NOT_FOUND,
        message: tAdminUsers("feedback.userNotFound"),
      },
    };
  }

  const safeUserId = parsedId.data;
  const { limit: auditLimit, offset: auditOffset } = normalizeAuditPagination({
    limit: auditPagination?.limit ?? ADMIN_USER_AUDIT_PAGE_SIZE,
    offset: auditPagination?.offset ?? 0,
  });

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ detail: Record<string, unknown> }>(
      `/api/v1/admin/users/${encodeURIComponent(safeUserId)}${buildAdminQueryString({
        auditLimit,
        auditOffset,
      })}`,
      { method: "GET", locale },
    );
    if (!res.ok) {
      return {
        success: false,
        error: {
          code:
            res.status === 404
              ? USER_MANAGEMENT_ERROR_CODES.NOT_FOUND
              : USER_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
          message:
            res.status === 404
              ? tAdminUsers("feedback.userNotFound")
              : tAdminUsers("feedback.loadError"),
        },
      };
    }
    const payload = res.data.detail;
    const rawUser = (payload.user ?? {}) as Record<string, unknown>;
    const rawProvider = payload.provider_profile
      ? (payload.provider_profile as Record<string, unknown>)
      : null;
    const rawActivity = (payload.activity_summary ?? {}) as Record<string, unknown>;
    const rawAuditLogs = Array.isArray(payload.audit_logs)
      ? (payload.audit_logs as Record<string, unknown>[])
      : [];
    const isActive = rawUser.is_active !== false;
    const accountStatus = normalizeAccountStatus(rawUser.account_status, isActive);
    const adminAssignment = mapRawAdminAssignment(payload.admin_assignment);
    const mappedAuditLogs = rawAuditLogs.map(mapRawAuditLog);
    const auditLogsMeta = mapRawAuditLogsMeta(
      payload.audit_logs_meta,
      mappedAuditLogs.length,
      auditLimit,
      auditOffset,
    );
    const providerProfile: AdminManagedProviderDetail | null = rawProvider
      ? {
          id: String(rawProvider.id),
          slug: String(rawProvider.slug ?? ""),
          displayName: String(rawProvider.display_name ?? ""),
          headlineAr: rawProvider.headline_ar ? String(rawProvider.headline_ar) : null,
          headlineEn: rawProvider.headline_en ? String(rawProvider.headline_en) : null,
          bioAr: rawProvider.bio_ar ? String(rawProvider.bio_ar) : null,
          bioEn: rawProvider.bio_en ? String(rawProvider.bio_en) : null,
          primarySpecialization: rawProvider.primary_specialization
            ? String(rawProvider.primary_specialization)
            : null,
          skills: Array.isArray(rawProvider.skills) ? rawProvider.skills.map(String) : [],
          yearsOfExperience: Number(rawProvider.years_of_experience ?? 0),
          verificationStatus:
            (rawProvider.verification_status as AdminManagedProviderDetail["verificationStatus"]) ??
            "unverified",
          verifiedAt: rawProvider.verified_at ? String(rawProvider.verified_at) : null,
          isAvailable: Boolean(rawProvider.is_available),
          isPublished: Boolean(rawProvider.is_published),
          deliveryPreference:
            (rawProvider.delivery_preference as AdminManagedProviderDetail["deliveryPreference"]) ??
            "both",
          city: rawProvider.city ? String(rawProvider.city) : null,
          area: rawProvider.area ? String(rawProvider.area) : null,
          createdAt: String(rawProvider.created_at ?? ""),
          updatedAt: String(rawProvider.updated_at ?? ""),
          servicesCount: Number(rawProvider.services_count ?? 0),
          portfolioCount: Number(rawProvider.portfolio_count ?? 0),
          qualificationsCount: Number(rawProvider.qualifications_count ?? 0),
        }
      : null;

    return {
      success: true,
      data: {
        id: String(rawUser.id),
        fullName: String(rawUser.full_name ?? ""),
        email: rawUser.email ? String(rawUser.email) : null,
        contactEmail: rawUser.contact_email ? String(rawUser.contact_email) : null,
        phone: rawUser.phone ? String(rawUser.phone) : null,
        avatarUrl: rawUser.avatar_url ? String(rawUser.avatar_url) : null,
        bio: rawUser.bio ? String(rawUser.bio) : null,
        city: rawUser.city ? String(rawUser.city) : null,
        area: rawUser.area ? String(rawUser.area) : null,
        role: (rawUser.role as PlatformRole) ?? "user",
        accountStatus,
        isActive,
        preferredLocale: rawUser.preferred_locale === "en" ? "en" : "ar",
        isPhoneVisible: Boolean(rawUser.is_phone_visible),
        isEmailVisible: Boolean(rawUser.is_email_visible),
        emailConfirmedAt: rawUser.email_confirmed_at ? String(rawUser.email_confirmed_at) : null,
        lastSignInAt: rawUser.last_sign_in_at ? String(rawUser.last_sign_in_at) : null,
        createdAt: String(rawUser.created_at ?? ""),
        updatedAt: String(rawUser.updated_at ?? ""),
        suspendedAt: rawUser.suspended_at ? String(rawUser.suspended_at) : null,
        suspendedBy: rawUser.suspended_by ? String(rawUser.suspended_by) : null,
        suspendedByName: rawUser.suspended_by_name ? String(rawUser.suspended_by_name) : null,
        suspensionReason: rawUser.suspension_reason ? String(rawUser.suspension_reason) : null,
        adminAssignment,
        providerProfile,
        providerQualifications: mapRawProviderQualifications(payload.provider_qualifications),
        recentRequests: mapRawRecentRequests(payload.recent_requests),
        recentReviews: mapRawRecentReviews(payload.recent_reviews),
        activitySummary: {
          requestsAsCustomerCount: Number(rawActivity.requests_as_customer_count ?? 0),
          reviewsWrittenCount: Number(rawActivity.reviews_written_count ?? 0),
          reviewsReceivedCount: Number(rawActivity.reviews_received_count ?? 0),
          servicesCount: Number(rawActivity.services_count ?? 0),
          requestsAsProviderCount: Number(rawActivity.requests_as_provider_count ?? 0),
        },
        auditLogs: mappedAuditLogs,
        auditLogsMeta,
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const rpcClient = supabase as unknown as RpcClient;

    let { data: rpcData, error: rpcError } = await rpcClient.rpc(
      "admin_get_user_detail",
      {
        p_target_user_id: safeUserId,
        p_audit_limit: auditLimit,
        p_audit_offset: auditOffset,
      },
    );

    // Backwards compatibility when connected DB still has the legacy 1-arg RPC signature
    if (isMissingRpcError(rpcError)) {
      const legacyAttempt = await rpcClient.rpc("admin_get_user_detail", {
        p_target_user_id: safeUserId,
      });
      rpcData = legacyAttempt.data;
      rpcError = legacyAttempt.error;
    }

    if (!rpcError) {
      if (!rpcData) {
        return {
          success: false,
          error: {
            code: USER_MANAGEMENT_ERROR_CODES.NOT_FOUND,
            message: tAdminUsers("feedback.userNotFound"),
          },
        };
      }

      const payload = rpcData as Record<string, unknown>;
      const rawUser = payload.user as Record<string, unknown>;
      const rawProvider = payload.provider_profile
        ? (payload.provider_profile as Record<string, unknown>)
        : null;
      const rawActivity = (payload.activity_summary ?? {}) as Record<
        string,
        unknown
      >;
      const rawAuditLogs = Array.isArray(payload.audit_logs)
        ? (payload.audit_logs as Record<string, unknown>[])
        : [];

      const isActive = rawUser.is_active !== false;
      const accountStatus = normalizeAccountStatus(
        rawUser.account_status,
        isActive,
      );
      const adminAssignment = mapRawAdminAssignment(payload.admin_assignment);
      const mappedAuditLogs = rawAuditLogs.map(mapRawAuditLog);
      const auditLogsMeta = mapRawAuditLogsMeta(
        payload.audit_logs_meta,
        mappedAuditLogs.length,
        auditLimit,
        auditOffset,
      );

      const providerProfile: AdminManagedProviderDetail | null = rawProvider
        ? {
            id: String(rawProvider.id),
            slug: String(rawProvider.slug ?? ""),
            displayName: String(rawProvider.display_name ?? ""),
            headlineAr: rawProvider.headline_ar
              ? String(rawProvider.headline_ar)
              : null,
            headlineEn: rawProvider.headline_en
              ? String(rawProvider.headline_en)
              : null,
            bioAr: rawProvider.bio_ar ? String(rawProvider.bio_ar) : null,
            bioEn: rawProvider.bio_en ? String(rawProvider.bio_en) : null,
            primarySpecialization: rawProvider.primary_specialization
              ? String(rawProvider.primary_specialization)
              : null,
            skills: Array.isArray(rawProvider.skills)
              ? rawProvider.skills.map(String)
              : [],
            yearsOfExperience: Number(rawProvider.years_of_experience ?? 0),
            verificationStatus:
              (rawProvider.verification_status as AdminManagedProviderDetail["verificationStatus"]) ??
              "unverified",
            verifiedAt: rawProvider.verified_at
              ? String(rawProvider.verified_at)
              : null,
            isAvailable: Boolean(rawProvider.is_available),
            isPublished: Boolean(rawProvider.is_published),
            deliveryPreference:
              (rawProvider.delivery_preference as AdminManagedProviderDetail["deliveryPreference"]) ??
              "both",
            city: rawProvider.city ? String(rawProvider.city) : null,
            area: rawProvider.area ? String(rawProvider.area) : null,
            createdAt: String(rawProvider.created_at ?? ""),
            updatedAt: String(rawProvider.updated_at ?? ""),
            servicesCount: Number(rawProvider.services_count ?? 0),
            portfolioCount: Number(rawProvider.portfolio_count ?? 0),
            qualificationsCount: Number(rawProvider.qualifications_count ?? 0),
          }
        : null;

      // Use single-RPC arrays from migration 045 when present; fall back cleanly to parallel batch if DB is on 039
      const hasWp09Arrays =
        Array.isArray(payload.recent_requests) &&
        Array.isArray(payload.recent_reviews) &&
        Array.isArray(payload.provider_qualifications);

      let providerQualifications: AdminUserQualificationBrief[];
      let recentRequests: AdminUserRecentRequestItem[];
      let recentReviews: AdminUserRecentReviewItem[];
      let reviewsReceivedCount = Number(
        rawActivity.reviews_received_count ?? 0,
      );

      if (hasWp09Arrays) {
        providerQualifications = mapRawProviderQualifications(
          payload.provider_qualifications,
        );
        recentRequests = mapRawRecentRequests(payload.recent_requests);
        recentReviews = mapRawRecentReviews(payload.recent_reviews);
      } else {
        const supp = await fetchSupplementaryUserActivity(
          supabase,
          safeUserId,
          providerProfile?.id ?? null,
        );
        providerQualifications = supp.providerQualifications;
        recentRequests = supp.recentRequests;
        recentReviews = supp.recentReviews;
        reviewsReceivedCount = supp.reviewsReceivedCount;
      }

      return {
        success: true,
        data: {
          id: String(rawUser.id),
          fullName: String(rawUser.full_name ?? ""),
          email: rawUser.email ? String(rawUser.email) : null,
          contactEmail: rawUser.contact_email
            ? String(rawUser.contact_email)
            : null,
          phone: rawUser.phone ? String(rawUser.phone) : null,
          avatarUrl: rawUser.avatar_url ? String(rawUser.avatar_url) : null,
          bio: rawUser.bio ? String(rawUser.bio) : null,
          city: rawUser.city ? String(rawUser.city) : null,
          area: rawUser.area ? String(rawUser.area) : null,
          role: (rawUser.role as PlatformRole) ?? "user",
          accountStatus,
          isActive,
          preferredLocale: rawUser.preferred_locale === "en" ? "en" : "ar",
          isPhoneVisible: Boolean(rawUser.is_phone_visible),
          isEmailVisible: Boolean(rawUser.is_email_visible),
          emailConfirmedAt: rawUser.email_confirmed_at
            ? String(rawUser.email_confirmed_at)
            : null,
          lastSignInAt: rawUser.last_sign_in_at
            ? String(rawUser.last_sign_in_at)
            : null,
          createdAt: String(rawUser.created_at ?? ""),
          updatedAt: String(rawUser.updated_at ?? ""),
          suspendedAt: rawUser.suspended_at
            ? String(rawUser.suspended_at)
            : null,
          suspendedBy: rawUser.suspended_by
            ? String(rawUser.suspended_by)
            : null,
          suspendedByName: rawUser.suspended_by_name
            ? String(rawUser.suspended_by_name)
            : null,
          suspensionReason: rawUser.suspension_reason
            ? String(rawUser.suspension_reason)
            : null,
          adminAssignment,
          providerProfile,
          providerQualifications,
          recentRequests,
          recentReviews,
          activitySummary: {
            requestsAsCustomerCount: Number(
              rawActivity.requests_as_customer_count ?? 0,
            ),
            reviewsWrittenCount: Number(
              rawActivity.reviews_written_count ?? 0,
            ),
            reviewsReceivedCount,
            servicesCount: Number(rawActivity.services_count ?? 0),
            requestsAsProviderCount: Number(
              rawActivity.requests_as_provider_count ?? 0,
            ),
          },
          auditLogs: mappedAuditLogs,
          auditLogsMeta,
        },
      };
    }

    if (!isMissingRpcError(rpcError)) {
      return {
        success: false,
        error: {
          code: USER_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
          message: tAdminUsers("feedback.loadError"),
        },
      };
    }

    // Fallback when migration 025 RPC is not yet deployed
    const [profileRes, providerRes, customerReqsRes, reviewsRes] =
      await Promise.all([
        supabase
          .from("profiles")
          .select("*")
          .eq("id", safeUserId)
          .maybeSingle<ProfileRow>(),
        supabase
          .from("provider_profiles")
          .select("*")
          .eq("user_id", safeUserId)
          .maybeSingle<ProviderProfileRow>(),
        supabase
          .from("service_requests")
          .select("id", { count: "exact", head: true })
          .eq("customer_id", safeUserId),
        supabase
          .from("reviews")
          .select("id", { count: "exact", head: true })
          .eq("customer_id", safeUserId),
      ]);

    const profile = profileRes.data;
    if (!profile) {
      return {
        success: false,
        error: {
          code: USER_MANAGEMENT_ERROR_CODES.NOT_FOUND,
          message: tAdminUsers("feedback.userNotFound"),
        },
      };
    }

    const pp = providerRes.data;
    let servicesCount = 0;
    let portfolioCount = 0;
    let qualificationsCount = 0;
    let providerReqsCount = 0;

    if (pp) {
      const [sRes, pRes, qRes, rRes] = await Promise.all([
        supabase
          .from("services")
          .select("id", { count: "exact", head: true })
          .eq("provider_id", pp.id),
        supabase
          .from("portfolio_items")
          .select("id", { count: "exact", head: true })
          .eq("provider_id", pp.id),
        supabase
          .from("qualifications")
          .select("id", { count: "exact", head: true })
          .eq("provider_id", pp.id),
        supabase
          .from("service_requests")
          .select("id", { count: "exact", head: true })
          .eq("provider_id", pp.id),
      ]);
      servicesCount = sRes.count ?? 0;
      portfolioCount = pRes.count ?? 0;
      qualificationsCount = qRes.count ?? 0;
      providerReqsCount = rRes.count ?? 0;
    }

    const supp = await fetchSupplementaryUserActivity(
      supabase,
      safeUserId,
      pp?.id ?? null,
    );

    return {
      success: true,
      data: {
        id: profile.id,
        fullName: profile.full_name,
        email: profile.email ?? profile.contact_email ?? null,
        contactEmail: profile.contact_email ?? null,
        phone: profile.phone ?? null,
        avatarUrl: profile.avatar_url ?? null,
        bio: profile.bio ?? null,
        city: profile.city ?? null,
        area: profile.area ?? null,
        role: profile.role,
        accountStatus: profile.is_active ? "active" : "suspended",
        isActive: profile.is_active,
        preferredLocale: profile.preferred_locale,
        isPhoneVisible: profile.is_phone_visible,
        isEmailVisible: profile.is_email_visible,
        emailConfirmedAt: null,
        lastSignInAt: null,
        createdAt: profile.created_at,
        updatedAt: profile.updated_at,
        suspendedAt: profile.suspended_at ?? null,
        suspendedBy: profile.suspended_by ?? null,
        suspendedByName: null,
        suspensionReason: profile.suspension_reason ?? null,
        providerProfile: pp
          ? {
              id: pp.id,
              slug: pp.slug,
              displayName: pp.display_name,
              headlineAr: pp.headline_ar,
              headlineEn: pp.headline_en,
              bioAr: pp.bio_ar,
              bioEn: pp.bio_en,
              primarySpecialization: pp.primary_specialization,
              skills: pp.skills ?? [],
              yearsOfExperience: pp.years_of_experience,
              verificationStatus: pp.verification_status,
              verifiedAt: pp.verified_at,
              isAvailable: pp.is_available,
              isPublished: pp.is_published,
              deliveryPreference: pp.delivery_preference,
              city: pp.city,
              area: pp.area,
              createdAt: pp.created_at,
              updatedAt: pp.updated_at,
              servicesCount,
              portfolioCount,
              qualificationsCount,
            }
          : null,
        providerQualifications: supp.providerQualifications,
        recentRequests: supp.recentRequests,
        recentReviews: supp.recentReviews,
        activitySummary: {
          requestsAsCustomerCount: customerReqsRes.count ?? 0,
          reviewsWrittenCount: reviewsRes.count ?? 0,
          reviewsReceivedCount: supp.reviewsReceivedCount,
          servicesCount,
          requestsAsProviderCount: providerReqsCount,
        },
        auditLogs: [],
        auditLogsMeta: {
          totalCount: 0,
          limit: auditLimit,
          offset: auditOffset,
          hasMore: false,
        },
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: USER_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
        message: tAdminUsers("feedback.loadError"),
      },
    };
  }
}

/**
 * Fetches the next bounded page of administrative audit logs for `/admin/users/[id]`.
 * Never loads unbounded audit history.
 */
export async function loadMoreUserAuditLogsAction(
  targetUserId: string,
  offset: number,
  limit: number = ADMIN_USER_AUDIT_PAGE_SIZE,
  localeInput?: Locale,
): Promise<ActionResult<LoadMoreUserAuditLogsResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminActor(locale, ADMIN_PERMISSIONS.USERS_READ);
  if (!auth.ok) {
    return auth.result;
  }

  const tAdminUsers = await getTranslations({
    locale,
    namespace: "AdminUsers",
  });

  const parsedId = uuidParamSchema.safeParse(targetUserId);
  if (!parsedId.success) {
    return {
      success: false,
      error: {
        code: USER_MANAGEMENT_ERROR_CODES.NOT_FOUND,
        message: tAdminUsers("feedback.userNotFound"),
      },
    };
  }

  const safePagination = normalizeAuditPagination({ limit, offset });

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ detail: Record<string, unknown> }>(
      `/api/v1/admin/users/${encodeURIComponent(parsedId.data)}${buildAdminQueryString({
        auditLimit: safePagination.limit,
        auditOffset: safePagination.offset,
      })}`,
      { method: "GET", locale },
    );
    if (!res.ok || !res.data.detail) {
      return {
        success: false,
        error: {
          code: USER_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
          message: tAdminUsers("feedback.loadError"),
        },
      };
    }
    const payload = res.data.detail;
    const rawAuditLogs = Array.isArray(payload.audit_logs)
      ? (payload.audit_logs as Record<string, unknown>[])
      : [];
    const items = rawAuditLogs.map(mapRawAuditLog);
    const meta = mapRawAuditLogsMeta(
      payload.audit_logs_meta,
      items.length,
      safePagination.limit,
      safePagination.offset,
    );
    return { success: true, data: { items, meta } };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const rpcClient = supabase as unknown as RpcClient;

    const { data: rpcData, error: rpcError } = await rpcClient.rpc(
      "admin_get_user_detail",
      {
        p_target_user_id: parsedId.data,
        p_audit_limit: safePagination.limit,
        p_audit_offset: safePagination.offset,
      },
    );

    if (rpcError || !rpcData || typeof rpcData !== "object") {
      return {
        success: false,
        error: {
          code: USER_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
          message: tAdminUsers("feedback.loadError"),
        },
      };
    }

    const payload = rpcData as Record<string, unknown>;
    const rawAuditLogs = Array.isArray(payload.audit_logs)
      ? (payload.audit_logs as Record<string, unknown>[])
      : [];
    const items = rawAuditLogs.map(mapRawAuditLog);
    const meta = mapRawAuditLogsMeta(
      payload.audit_logs_meta,
      items.length,
      safePagination.limit,
      safePagination.offset,
    );

    return {
      success: true,
      data: { items, meta },
    };
  } catch {
    return {
      success: false,
      error: {
        code: USER_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
        message: tAdminUsers("feedback.loadError"),
      },
    };
  }
}

/**
 * Immediately synchronizes Supabase Auth session & ban state when an admin
 * suspends or reactivates an account.
 */
async function syncSuspendedUserAuthState(
  targetUserId: string,
  newStatus: UserAccountStatus,
): Promise<void> {
  if (!isSupabaseAdminConfigured()) {
    return;
  }

  try {
    const admin = createSupabaseAdminClient();

    if (newStatus === "suspended") {
      await Promise.allSettled([
        admin.auth.admin.updateUserById(targetUserId, {
          ban_duration: "876000h",
        }),
        Promise.resolve(
          admin.rpc("revoke_user_auth_sessions", {
            p_target_user_id: targetUserId,
          }),
        ).catch(() => undefined),
      ]);
    } else {
      await admin.auth.admin.updateUserById(targetUserId, {
        ban_duration: "none",
      });
    }
  } catch (error) {
    console.error(
      "[Dalilak Admin] Failed to synchronize Supabase Auth session state:",
      error instanceof Error ? error.message : "unknown_error",
    );
  }
}

/**
 * Suspends or reactivates a user account with full server-side validation
 * (including mandatory >= 10 char suspension reason) and audit logging.
 */
export async function updateUserAccountStatusAction(
  rawInput: UpdateUserStatusInput,
  localeInput?: Locale,
): Promise<ActionResult<UpdateUserStatusResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminActor(locale, ADMIN_PERMISSIONS.USERS_MANAGE);
  if (!auth.ok) {
    return auth.result;
  }

  const tAdminUsers = await getTranslations({
    locale,
    namespace: "AdminUsers",
  });

  const schema = createUpdateUserStatusSchema({
    invalidUserId: tAdminUsers("validation.invalidUserId"),
    invalidStatus: tAdminUsers("validation.invalidStatus"),
    reasonRequired: tAdminUsers("validation.reasonRequired", {
      min: MIN_SUSPENSION_REASON_LENGTH,
    }),
    reasonMinLength: tAdminUsers("validation.reasonMinLength", {
      min: MIN_SUSPENSION_REASON_LENGTH,
    }),
    reasonMaxLength: tAdminUsers("validation.reasonMaxLength"),
  });

  const parsed = schema.safeParse(rawInput);
  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "root");
      if (!fieldErrors[key]) fieldErrors[key] = [];
      fieldErrors[key].push(issue.message);
    }

    return {
      success: false,
      error: {
        code: USER_MANAGEMENT_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ??
          tAdminUsers("feedback.validationError"),
        fieldErrors,
      },
    };
  }

  const { targetUserId, newStatus, reason } = parsed.data;

  // Guard: Administrators cannot suspend their own account
  if (targetUserId === auth.adminUserId && newStatus === "suspended") {
    return {
      success: false,
      error: {
        code: USER_MANAGEMENT_ERROR_CODES.SELF_SUSPENSION_NOT_ALLOWED,
        message: tAdminUsers("feedback.selfSuspensionError"),
      },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ result: Record<string, unknown> }>(
      `/api/v1/admin/users/${encodeURIComponent(targetUserId)}/status`,
      {
        method: "PATCH",
        body: { newStatus, reason: reason ?? null },
        locale,
      },
    );
    if (!res.ok) {
      const errCode = res.error.code;
      if (errCode === "LAST_SUPER_ADMIN_PROTECTED") {
        return {
          success: false,
          error: {
            code: USER_MANAGEMENT_ERROR_CODES.FORBIDDEN,
            message: tAdminUsers("feedback.lastAdminProtectionError"),
          },
        };
      }
      if (errCode === "SELF_ACTION_FORBIDDEN") {
        return {
          success: false,
          error: {
            code: USER_MANAGEMENT_ERROR_CODES.SELF_SUSPENSION_NOT_ALLOWED,
            message: tAdminUsers("feedback.selfSuspensionError"),
          },
        };
      }
      if (errCode === "NO_STATUS_CHANGE") {
        return {
          success: false,
          error: {
            code: USER_MANAGEMENT_ERROR_CODES.NO_STATUS_CHANGE,
            message: tAdminUsers("feedback.noStatusChange"),
          },
        };
      }
      if (res.status === 404 || errCode === "NOT_FOUND") {
        return {
          success: false,
          error: {
            code: USER_MANAGEMENT_ERROR_CODES.NOT_FOUND,
            message: tAdminUsers("feedback.userNotFound"),
          },
        };
      }
      if (res.status === 403) {
        return {
          success: false,
          error: {
            code: USER_MANAGEMENT_ERROR_CODES.FORBIDDEN,
            message: tAdminUsers("feedback.adminTargetForbiddenError"),
          },
        };
      }
      return {
        success: false,
        error: {
          code: USER_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
          message: res.error.message || tAdminUsers("feedback.statusUpdateError"),
        },
      };
    }

    const payload = res.data.result ?? {};
    const rawAudit = (payload.audit_log ?? {}) as Record<string, unknown>;
    revalidateAdminUserRoutes(targetUserId);
    return {
      success: true,
      data: {
        targetUserId: String(payload.target_user_id ?? targetUserId),
        accountStatus: normalizeAccountStatus(payload.account_status, newStatus === "active"),
        isActive: Boolean(payload.is_active),
        suspendedAt: payload.suspended_at ? String(payload.suspended_at) : null,
        suspensionReason: payload.suspension_reason ? String(payload.suspension_reason) : null,
        auditLog: mapRawAuditLog(rawAudit),
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();

    // Check target account existence, role hierarchy, and provider slug (for cache revalidation)
    const [targetRes, providerRes, targetAdminRolesRes] = await Promise.all([
      supabase
        .from("profiles")
        .select("id, is_active, role")
        .eq("id", targetUserId)
        .maybeSingle<Pick<ProfileRow, "id" | "is_active" | "role">>(),
      supabase
        .from("provider_profiles")
        .select("slug")
        .eq("user_id", targetUserId)
        .maybeSingle<Pick<ProviderProfileRow, "slug">>(),
      supabase
        .from("admin_roles")
        .select("role, is_active")
        .eq("user_id", targetUserId)
        .eq("is_active", true)
        .returns<Array<Pick<AdminRoleRow, "role" | "is_active">>>(),
    ]);

    const targetProfile = targetRes.data;
    if (!targetProfile) {
      return {
        success: false,
        error: {
          code: USER_MANAGEMENT_ERROR_CODES.NOT_FOUND,
          message: tAdminUsers("feedback.userNotFound"),
        },
      };
    }

    const hierarchyCheck = evaluateAccountStatusModeration(
      auth.admin,
      {
        userId: targetUserId,
        profileRole: targetProfile.role,
        activeAdminRoles: targetAdminRolesRes.error
          ? []
          : (targetAdminRolesRes.data ?? []),
      },
      newStatus,
    );

    if (!hierarchyCheck.allowed) {
      if (hierarchyCheck.reason === "self_suspension") {
        return {
          success: false,
          error: {
            code: USER_MANAGEMENT_ERROR_CODES.SELF_SUSPENSION_NOT_ALLOWED,
            message: tAdminUsers("feedback.selfSuspensionError"),
          },
        };
      }
      return {
        success: false,
        error: {
          code: USER_MANAGEMENT_ERROR_CODES.FORBIDDEN,
          message:
            hierarchyCheck.reason === "admin_target_requires_super_admin"
              ? tAdminUsers("feedback.adminTargetForbiddenError")
              : tAdminUsers("feedback.managePermissionDenied"),
        },
      };
    }

    const currentStatus: UserAccountStatus = targetProfile.is_active
      ? "active"
      : "suspended";

    if (currentStatus === newStatus) {
      return {
        success: false,
        error: {
          code: USER_MANAGEMENT_ERROR_CODES.NO_STATUS_CHANGE,
          message: tAdminUsers("feedback.noStatusChange"),
        },
      };
    }

    const rpcClient = supabase as unknown as RpcClient;
    const { data: rpcData, error: rpcError } = await rpcClient.rpc(
      "admin_set_user_account_status",
      {
        p_target_user_id: targetUserId,
        p_new_status: newStatus,
        p_reason: reason ?? null,
      },
    );

    if (!rpcError && rpcData && typeof rpcData === "object") {
      const payload = rpcData as Record<string, unknown>;
      const rawAudit = (payload.audit_log ?? {}) as Record<string, unknown>;
      await syncSuspendedUserAuthState(targetUserId, newStatus);
      revalidateAdminUserRoutes(targetUserId, providerRes.data?.slug);

      return {
        success: true,
        data: {
          targetUserId: String(payload.target_user_id ?? targetUserId),
          accountStatus: normalizeAccountStatus(
            payload.account_status,
            newStatus === "active",
          ),
          isActive: Boolean(payload.is_active),
          suspendedAt: payload.suspended_at
            ? String(payload.suspended_at)
            : null,
          suspensionReason: payload.suspension_reason
            ? String(payload.suspension_reason)
            : null,
          auditLog: mapRawAuditLog(rawAudit),
        },
      };
    }

    if (rpcError && !isMissingRpcError(rpcError)) {
      const lowerMsg = (rpcError.message ?? "").toLowerCase();
      if (lowerMsg.includes("reason_required")) {
        return {
          success: false,
          error: {
            code: USER_MANAGEMENT_ERROR_CODES.VALIDATION_ERROR,
            message: tAdminUsers("validation.reasonMinLength", {
              min: MIN_SUSPENSION_REASON_LENGTH,
            }),
          },
        };
      }
      if (lowerMsg.includes("last active")) {
        return {
          success: false,
          error: {
            code: USER_MANAGEMENT_ERROR_CODES.FORBIDDEN,
            message: tAdminUsers("feedback.lastAdminProtectionError"),
          },
        };
      }
      if (
        lowerMsg.includes("super administrator") ||
        lowerMsg.includes("forbidden")
      ) {
        return {
          success: false,
          error: {
            code: USER_MANAGEMENT_ERROR_CODES.FORBIDDEN,
            message: tAdminUsers("feedback.adminTargetForbiddenError"),
          },
        };
      }
      if (lowerMsg.includes("unauthorized") || rpcError.code === "42501") {
        return {
          success: false,
          error: {
            code: USER_MANAGEMENT_ERROR_CODES.FORBIDDEN,
            message: tAdminUsers("feedback.managePermissionDenied"),
          },
        };
      }
      return {
        success: false,
        error: {
          code: USER_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
          message: tAdminUsers("feedback.statusUpdateError"),
        },
      };
    }

    // Fallback when migration 025 RPC is not yet deployed
    const nextIsActive = newStatus === "active";
    const nowIso = new Date().toISOString();

    const { error: updateError } = await supabase
      .from("profiles")
      .update({
        is_active: nextIsActive,
      })
      .eq("id", targetUserId);

    if (updateError) {
      return {
        success: false,
        error: {
          code: USER_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
          message: tAdminUsers("feedback.statusUpdateError"),
        },
      };
    }

    const actionType: AdminAuditActionType =
      newStatus === "suspended" ? "suspend_user" : "reactivate_user";

    const { data: insertedAudit, error: auditInsertError } = await supabase
      .from("admin_audit_logs")
      .insert({
        admin_id: auth.adminUserId,
        target_user_id: targetUserId,
        action_type: actionType,
        previous_status: currentStatus,
        new_status: newStatus,
        reason: reason ?? null,
      })
      .select("*")
      .maybeSingle<AdminAuditLogRow>();

    if (auditInsertError || !insertedAudit) {
      console.error("[admin/users] Failed to persist admin audit log entry:", {
        targetUserId,
        actionType,
        error: auditInsertError?.message ?? "No audit row returned",
      });
    }

    await syncSuspendedUserAuthState(targetUserId, newStatus);
    revalidateAdminUserRoutes(targetUserId, providerRes.data?.slug);

    return {
      success: true,
      data: {
        targetUserId,
        accountStatus: newStatus,
        isActive: nextIsActive,
        suspendedAt: newStatus === "suspended" ? nowIso : null,
        suspensionReason:
          newStatus === "suspended" ? (reason ?? null) : null,
        auditLog: insertedAudit
          ? {
              id: insertedAudit.id,
              adminId: insertedAudit.admin_id,
              adminName: null,
              adminEmail: null,
              targetUserId: insertedAudit.target_user_id,
              actionType: insertedAudit.action_type,
              previousStatus: insertedAudit.previous_status,
              newStatus: insertedAudit.new_status,
              reason: insertedAudit.reason,
              createdAt: insertedAudit.created_at,
            }
          : null,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: USER_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
        message: tAdminUsers("feedback.statusUpdateError"),
      },
    };
  }
}
