"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import {
  ADMIN_PERMISSIONS,
  isSuperAdminContext,
  requireAdminPermission,
} from "@/features/admin/lib/admin-permissions";
import { DEFAULT_LOCALE } from "@/lib/constants";
import { isLaravelR08AdapterEnabled, isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  buildAdminQueryString,
  laravelAdminFetch,
} from "@/features/admin/lib/laravel-admin-client";
import type {
  ActionResult,
  AdminRole,
  AdminRoleRow,
  AdminUserContext,
  Locale,
  ProfileRow,
} from "@/types";
import {
  ADMIN_ROLE_ERROR_CODES,
  type AdminRoleErrorCode,
  assignAdminRoleSchema,
  evaluateAdminRoleMutationPolicy,
  parseAdminRoleRpcError,
  parseAdminRolesDirectoryPayload,
  parsePromotableUsersPayload,
  searchPromotableUsersSchema,
  setAdminRoleStatusSchema,
  updateAdminRoleSchema,
} from "../lib/role-admin-schemas";
import type {
  AdminRoleDirectoryItem,
  AdminRoleMutationResult,
  AdminRolesDirectoryResult,
  AssignAdminRoleInput,
  PromotableUserCandidate,
  SetAdminRoleStatusInput,
  UpdateAdminRoleInput,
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

async function authorizeSuperAdminActor(locale: Locale): Promise<
  | { ok: true; admin: AdminUserContext }
  | {
      ok: false;
      result: { success: false; error: { code: string; message: string } };
    }
> {
  const t = await getTranslations({ locale, namespace: "AdminRoles" });

  if (!isLaravelR08AdapterEnabled() && !isSupabaseConfigured()) {
    return {
      ok: false,
      result: {
        success: false,
        error: {
          code: ADMIN_ROLE_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
          message: t("feedback.supabaseNotConfigured"),
        },
      },
    };
  }

  const permCheck = await requireAdminPermission(
    ADMIN_PERMISSIONS.ROLES_MANAGE,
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
              ? ADMIN_ROLE_ERROR_CODES.UNAUTHORIZED
              : ADMIN_ROLE_ERROR_CODES.FORBIDDEN,
          message:
            permCheck.code === "UNAUTHORIZED"
              ? t("feedback.unauthorized")
              : t("feedback.superAdminRequired"),
        },
      },
    };
  }

  if (!isSuperAdminContext(permCheck.admin)) {
    return {
      ok: false,
      result: {
        success: false,
        error: {
          code: ADMIN_ROLE_ERROR_CODES.FORBIDDEN,
          message: t("feedback.superAdminRequired"),
        },
      },
    };
  }

  return { ok: true, admin: permCheck.admin };
}

function mapRoleErrorMessage(
  code: AdminRoleErrorCode,
  t: Awaited<ReturnType<typeof getTranslations<"AdminRoles">>>,
): string {
  switch (code) {
    case ADMIN_ROLE_ERROR_CODES.UNAUTHORIZED:
      return t("feedback.unauthorized");
    case ADMIN_ROLE_ERROR_CODES.FORBIDDEN:
      return t("feedback.superAdminRequired");
    case ADMIN_ROLE_ERROR_CODES.SELF_ROLE_MODIFICATION_FORBIDDEN:
      return t("feedback.selfModificationBlocked");
    case ADMIN_ROLE_ERROR_CODES.ESCALATION_FORBIDDEN:
      return t("feedback.escalationBlocked");
    case ADMIN_ROLE_ERROR_CODES.LAST_SUPER_ADMIN_PROTECTED:
      return t("feedback.lastSuperAdminProtected");
    case ADMIN_ROLE_ERROR_CODES.PERMISSIONS_REQUIRED:
      return t("feedback.permissionsRequired");
    case ADMIN_ROLE_ERROR_CODES.USER_NOT_FOUND:
      return t("feedback.userNotFound");
    case ADMIN_ROLE_ERROR_CODES.TARGET_ACCOUNT_INACTIVE:
      return t("feedback.targetAccountInactive");
    case ADMIN_ROLE_ERROR_CODES.ALREADY_ASSIGNED:
      return t("feedback.alreadyAssigned");
    case ADMIN_ROLE_ERROR_CODES.NOT_FOUND:
      return t("feedback.assignmentNotFound");
    case ADMIN_ROLE_ERROR_CODES.NO_STATUS_CHANGE:
      return t("feedback.noStatusChange");
    case ADMIN_ROLE_ERROR_CODES.VALIDATION_ERROR:
      return t("feedback.validationError");
    case ADMIN_ROLE_ERROR_CODES.SUPABASE_NOT_CONFIGURED:
      return t("feedback.supabaseNotConfigured");
    default:
      return t("feedback.serverError");
  }
}

function mapMutationPayload(raw: unknown): AdminRoleMutationResult | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const rawRole = record.role;
  const role: AdminRole =
    rawRole === "super_admin" ||
    rawRole === "admin" ||
    rawRole === "support_admin"
      ? rawRole
      : "admin";

  return {
    id: record.id ? String(record.id) : null,
    userId: String(record.user_id ?? ""),
    role,
    permissions: Array.isArray(record.permissions)
      ? record.permissions.map(String)
      : [],
    isActive: record.is_active !== false,
    notes: record.notes ? String(record.notes) : null,
    assignedBy: record.assigned_by ? String(record.assigned_by) : null,
    createdAt: String(record.created_at ?? ""),
    updatedAt: String(record.updated_at ?? record.created_at ?? ""),
  };
}

function revalidateAdminRolePaths(targetUserId?: string): void {
  revalidatePath("/ar/admin/roles");
  revalidatePath("/en/admin/roles");
  revalidatePath("/ar/admin/users");
  revalidatePath("/en/admin/users");
  revalidatePath("/ar/admin/dashboard");
  revalidatePath("/en/admin/dashboard");
  if (targetUserId) {
    revalidatePath(`/ar/admin/users/${targetUserId}`);
    revalidatePath(`/en/admin/users/${targetUserId}`);
  }
}

/**
 * Lists all active and inactive administrative role assignments (super_admin only).
 */
export async function listAdminRolesAction(
  localeInput?: Locale,
): Promise<ActionResult<AdminRolesDirectoryResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeSuperAdminActor(locale);
  if (!auth.ok) {
    return auth.result;
  }

  const t = await getTranslations({ locale, namespace: "AdminRoles" });

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ directory: unknown }>("/api/v1/admin/roles", {
      method: "GET",
      locale,
    });
    if (!res.ok) {
      const code = parseAdminRoleRpcError(res.error.code, String(res.status));
      return {
        success: false,
        error: { code, message: mapRoleErrorMessage(code, t) },
      };
    }
    const parsed = parseAdminRolesDirectoryPayload(res.data.directory);
    if (!parsed) {
      return {
        success: false,
        error: { code: ADMIN_ROLE_ERROR_CODES.SERVER_ERROR, message: t("feedback.loadError") },
      };
    }
    return { success: true, data: parsed };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const rpcClient = supabase as unknown as RpcClient;

    const { data, error } = await rpcClient.rpc("admin_list_admin_roles");
    if (!error) {
      const parsed = parseAdminRolesDirectoryPayload(data);
      if (parsed) {
        return { success: true, data: parsed };
      }
    }

    if (error && !isMissingRpcError(error)) {
      const code = parseAdminRoleRpcError(error.message, error.code);
      return {
        success: false,
        error: {
          code,
          message: mapRoleErrorMessage(code, t),
        },
      };
    }

    // Read-only fallback when migration 045 is not yet deployed to connected Postgres
    const [rolesRes, profilesRes] = await Promise.all([
      supabase
        .from("admin_roles")
        .select("*")
        .order("is_active", { ascending: false })
        .order("updated_at", { ascending: false })
        .returns<AdminRoleRow[]>(),
      supabase
        .from("profiles")
        .select(
          "id, full_name, email, contact_email, avatar_url, role, is_active, account_status, created_at, updated_at",
        )
        .returns<
          Array<
            Pick<
              ProfileRow,
              | "id"
              | "full_name"
              | "email"
              | "contact_email"
              | "avatar_url"
              | "role"
              | "is_active"
              | "account_status"
              | "created_at"
              | "updated_at"
            >
          >
        >(),
    ]);

    if (rolesRes.error || profilesRes.error) {
      return {
        success: false,
        error: {
          code: ADMIN_ROLE_ERROR_CODES.SERVER_ERROR,
          message: t("feedback.loadError"),
        },
      };
    }

    const profiles = profilesRes.data ?? [];
    const profileMap = new Map(profiles.map((p) => [p.id, p]));
    const explicitRows = rolesRes.data ?? [];
    const explicitUserIds = new Set(explicitRows.map((r) => r.user_id));

    const items: AdminRoleDirectoryItem[] = [];

    for (const row of explicitRows) {
      const profile = profileMap.get(row.user_id);
      if (!profile) continue;
      const assignedByProfile = row.assigned_by
        ? profileMap.get(row.assigned_by)
        : null;
      const profileActive =
        profile.is_active === true && profile.account_status !== "suspended";

      items.push({
        id: row.id,
        userId: row.user_id,
        fullName: profile.full_name,
        email: profile.email ?? profile.contact_email ?? null,
        avatarUrl: profile.avatar_url ?? null,
        accountStatus: profileActive ? "active" : "suspended",
        profileIsActive: profileActive,
        role: row.role,
        permissions: Array.isArray(row.permissions) ? row.permissions : [],
        isActive: row.is_active,
        isSuperAdmin:
          row.is_active && row.role === "super_admin" && profileActive,
        isLegacyProfileAdmin: false,
        notes: row.notes ?? null,
        assignedBy: row.assigned_by ?? null,
        assignedByName: assignedByProfile?.full_name ?? null,
        lastSignInAt: null,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      });
    }

    for (const profile of profiles) {
      if (profile.role !== "admin" || explicitUserIds.has(profile.id)) continue;
      const profileActive =
        profile.is_active === true && profile.account_status !== "suspended";

      items.push({
        id: null,
        userId: profile.id,
        fullName: profile.full_name,
        email: profile.email ?? profile.contact_email ?? null,
        avatarUrl: profile.avatar_url ?? null,
        accountStatus: profileActive ? "active" : "suspended",
        profileIsActive: profileActive,
        role: "admin",
        permissions: ["all"],
        isActive: profileActive,
        isSuperAdmin: profileActive,
        isLegacyProfileAdmin: true,
        notes: null,
        assignedBy: null,
        assignedByName: null,
        lastSignInAt: null,
        createdAt: profile.created_at,
        updatedAt: profile.updated_at,
      });
    }

    const activeItems = items.filter((item) => item.isActive);
    const activeSuperAdminCount = items.filter((item) => item.isSuperAdmin).length;

    return {
      success: true,
      data: {
        items,
        summary: {
          totalCount: items.length,
          activeCount: activeItems.length,
          inactiveCount: items.length - activeItems.length,
          superAdminCount: activeItems.filter(
            (i) => i.role === "super_admin" || i.isLegacyProfileAdmin,
          ).length,
          adminCount: activeItems.filter(
            (i) => i.role === "admin" && !i.isLegacyProfileAdmin,
          ).length,
          supportAdminCount: activeItems.filter(
            (i) => i.role === "support_admin",
          ).length,
          activeSuperAdminCount,
        },
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: ADMIN_ROLE_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.loadError"),
      },
    };
  }
}

/**
 * Searches real existing Dalilak accounts eligible for administrative promotion
 * (super_admin only, never creates fake Auth accounts).
 */
export async function searchPromotableUsersAction(
  rawInput: { search?: string; limit?: number } = {},
  localeInput?: Locale,
): Promise<ActionResult<PromotableUserCandidate[]>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeSuperAdminActor(locale);
  if (!auth.ok) {
    return auth.result;
  }

  const t = await getTranslations({ locale, namespace: "AdminRoles" });
  const parsed = searchPromotableUsersSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: ADMIN_ROLE_ERROR_CODES.VALIDATION_ERROR,
        message: t("feedback.validationError"),
      },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ candidates: unknown }>(
      `/api/v1/admin/roles${buildAdminQueryString({
        searchPromotable: parsed.data.search || "",
        limit: parsed.data.limit,
      })}`,
      { method: "GET", locale },
    );
    if (!res.ok) {
      const code = parseAdminRoleRpcError(res.error.code, String(res.status));
      return {
        success: false,
        error: { code, message: mapRoleErrorMessage(code, t) },
      };
    }
    return { success: true, data: parsePromotableUsersPayload(res.data.candidates) };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const rpcClient = supabase as unknown as RpcClient;

    const { data, error } = await rpcClient.rpc(
      "admin_search_promotable_users",
      {
        p_search: parsed.data.search || null,
        p_limit: parsed.data.limit,
      },
    );

    if (!error) {
      return {
        success: true,
        data: parsePromotableUsersPayload(data),
      };
    }

    if (!isMissingRpcError(error)) {
      const code = parseAdminRoleRpcError(error.message, error.code);
      return {
        success: false,
        error: {
          code,
          message: mapRoleErrorMessage(code, t),
        },
      };
    }

    // Read-only fallback if migration 045 is not yet applied
    const [profilesRes, rolesRes] = await Promise.all([
      supabase
        .from("profiles")
        .select(
          "id, full_name, email, contact_email, avatar_url, role, is_active, account_status, created_at",
        )
        .neq("id", auth.admin.userId)
        .order("created_at", { ascending: false })
        .limit(100)
        .returns<
          Array<
            Pick<
              ProfileRow,
              | "id"
              | "full_name"
              | "email"
              | "contact_email"
              | "avatar_url"
              | "role"
              | "is_active"
              | "account_status"
              | "created_at"
            >
          >
        >(),
      supabase
        .from("admin_roles")
        .select("user_id, role, is_active")
        .returns<Array<Pick<AdminRoleRow, "user_id" | "role" | "is_active">>>(),
    ]);

    if (profilesRes.error) {
      return {
        success: false,
        error: {
          code: ADMIN_ROLE_ERROR_CODES.SERVER_ERROR,
          message: t("feedback.loadError"),
        },
      };
    }

    const roleByUser = new Map(
      (rolesRes.data ?? []).map((r) => [r.user_id, r]),
    );
    const term = parsed.data.search.toLowerCase();

    const candidates: PromotableUserCandidate[] = (profilesRes.data ?? [])
      .filter((p) => {
        if (!term) return true;
        return [p.full_name, p.email ?? "", p.contact_email ?? ""]
          .join(" ")
          .toLowerCase()
          .includes(term);
      })
      .slice(0, parsed.data.limit)
      .map((p) => {
        const existing = roleByUser.get(p.id);
        const profileActive =
          p.is_active === true && p.account_status !== "suspended";
        return {
          userId: p.id,
          fullName: p.full_name,
          email: p.email ?? p.contact_email ?? null,
          avatarUrl: p.avatar_url ?? null,
          accountStatus: profileActive ? "active" : "suspended",
          profileIsActive: profileActive,
          profileRole: p.role,
          existingAdminRole: existing?.role ?? null,
          existingAdminActive: existing ? existing.is_active : null,
          isCurrentlyActiveAdmin: Boolean(
            existing?.is_active || (!existing && p.role === "admin"),
          ),
          createdAt: p.created_at,
        };
      });

    return { success: true, data: candidates };
  } catch {
    return {
      success: false,
      error: {
        code: ADMIN_ROLE_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.loadError"),
      },
    };
  }
}

/**
 * Promotes an existing active Dalilak user to an administrative role (super_admin only).
 * Enforces anti-escalation rules both in TypeScript and atomically inside PostgreSQL.
 */
export async function assignAdminRoleAction(
  rawInput: AssignAdminRoleInput,
  localeInput?: Locale,
): Promise<ActionResult<AdminRoleMutationResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeSuperAdminActor(locale);
  if (!auth.ok) {
    return auth.result;
  }

  const t = await getTranslations({ locale, namespace: "AdminRoles" });
  const parsed = assignAdminRoleSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: ADMIN_ROLE_ERROR_CODES.VALIDATION_ERROR,
        message: t("feedback.validationError"),
      },
    };
  }

  const policy = evaluateAdminRoleMutationPolicy({
    actor: auth.admin,
    targetUserId: parsed.data.targetUserId,
    operation: "assign",
    nextRole: parsed.data.role,
    nextPermissions: parsed.data.permissions,
  });

  if (!policy.ok) {
    return {
      success: false,
      error: {
        code: policy.code,
        message: mapRoleErrorMessage(policy.code, t),
      },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ assignment: unknown }>("/api/v1/admin/roles", {
      method: "POST",
      body: {
        targetUserId: parsed.data.targetUserId,
        role: parsed.data.role,
        permissions: policy.normalizedPermissions ?? [],
        notes: parsed.data.notes ?? null,
      },
      locale,
    });
    if (!res.ok) {
      const code = parseAdminRoleRpcError(res.error.code, String(res.status));
      return { success: false, error: { code, message: mapRoleErrorMessage(code, t) } };
    }
    const mapped = mapMutationPayload(res.data.assignment);
    if (!mapped) {
      return {
        success: false,
        error: { code: ADMIN_ROLE_ERROR_CODES.SERVER_ERROR, message: t("feedback.serverError") },
      };
    }
    revalidateAdminRolePaths(parsed.data.targetUserId);
    return { success: true, data: mapped };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const rpcClient = supabase as unknown as RpcClient;

    const { data, error } = await rpcClient.rpc("admin_assign_admin_role", {
      p_target_user_id: parsed.data.targetUserId,
      p_role: parsed.data.role,
      p_permissions: policy.normalizedPermissions ?? [],
      p_notes: parsed.data.notes ?? null,
    });

    if (error) {
      if (isMissingRpcError(error)) {
        return {
          success: false,
          error: {
            code: ADMIN_ROLE_ERROR_CODES.SERVER_ERROR,
            message: t("feedback.migrationRequired"),
          },
        };
      }
      const code = parseAdminRoleRpcError(error.message, error.code);
      return {
        success: false,
        error: {
          code,
          message: mapRoleErrorMessage(code, t),
        },
      };
    }

    const mapped = mapMutationPayload(data);
    if (!mapped) {
      return {
        success: false,
        error: {
          code: ADMIN_ROLE_ERROR_CODES.SERVER_ERROR,
          message: t("feedback.serverError"),
        },
      };
    }

    revalidateAdminRolePaths(parsed.data.targetUserId);
    return { success: true, data: mapped };
  } catch {
    return {
      success: false,
      error: {
        code: ADMIN_ROLE_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.serverError"),
      },
    };
  }
}

/**
 * Updates an existing administrator's role, operational permissions, or notes (super_admin only).
 */
export async function updateAdminRoleAction(
  rawInput: UpdateAdminRoleInput,
  localeInput?: Locale,
): Promise<ActionResult<AdminRoleMutationResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeSuperAdminActor(locale);
  if (!auth.ok) {
    return auth.result;
  }

  const t = await getTranslations({ locale, namespace: "AdminRoles" });
  const parsed = updateAdminRoleSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: ADMIN_ROLE_ERROR_CODES.VALIDATION_ERROR,
        message: t("feedback.validationError"),
      },
    };
  }

  const policy = evaluateAdminRoleMutationPolicy({
    actor: auth.admin,
    targetUserId: parsed.data.targetUserId,
    operation: "update",
    nextRole: parsed.data.role,
    nextPermissions: parsed.data.permissions,
  });

  if (!policy.ok) {
    return {
      success: false,
      error: {
        code: policy.code,
        message: mapRoleErrorMessage(policy.code, t),
      },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ assignment: unknown }>(
      `/api/v1/admin/roles/${encodeURIComponent(parsed.data.targetUserId)}`,
      {
        method: "PATCH",
        body: {
          role: parsed.data.role,
          permissions: policy.normalizedPermissions ?? [],
          notes: parsed.data.notes ?? null,
        },
        locale,
      },
    );
    if (!res.ok) {
      const code = parseAdminRoleRpcError(res.error.code, String(res.status));
      return { success: false, error: { code, message: mapRoleErrorMessage(code, t) } };
    }
    const mapped = mapMutationPayload(res.data.assignment);
    if (!mapped) {
      return {
        success: false,
        error: { code: ADMIN_ROLE_ERROR_CODES.SERVER_ERROR, message: t("feedback.serverError") },
      };
    }
    revalidateAdminRolePaths(parsed.data.targetUserId);
    return { success: true, data: mapped };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const rpcClient = supabase as unknown as RpcClient;

    const { data, error } = await rpcClient.rpc("admin_update_admin_role", {
      p_target_user_id: parsed.data.targetUserId,
      p_role: parsed.data.role,
      p_permissions: policy.normalizedPermissions ?? [],
      p_notes: parsed.data.notes ?? null,
    });

    if (error) {
      if (isMissingRpcError(error)) {
        return {
          success: false,
          error: {
            code: ADMIN_ROLE_ERROR_CODES.SERVER_ERROR,
            message: t("feedback.migrationRequired"),
          },
        };
      }
      const code = parseAdminRoleRpcError(error.message, error.code);
      return {
        success: false,
        error: {
          code,
          message: mapRoleErrorMessage(code, t),
        },
      };
    }

    const mapped = mapMutationPayload(data);
    if (!mapped) {
      return {
        success: false,
        error: {
          code: ADMIN_ROLE_ERROR_CODES.SERVER_ERROR,
          message: t("feedback.serverError"),
        },
      };
    }

    revalidateAdminRolePaths(parsed.data.targetUserId);
    return { success: true, data: mapped };
  } catch {
    return {
      success: false,
      error: {
        code: ADMIN_ROLE_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.serverError"),
      },
    };
  }
}

/**
 * Deactivates (revokes) or reactivates an administrative role assignment (super_admin only).
 */
export async function setAdminRoleStatusAction(
  rawInput: SetAdminRoleStatusInput,
  localeInput?: Locale,
): Promise<ActionResult<AdminRoleMutationResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeSuperAdminActor(locale);
  if (!auth.ok) {
    return auth.result;
  }

  const t = await getTranslations({ locale, namespace: "AdminRoles" });
  const parsed = setAdminRoleStatusSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: ADMIN_ROLE_ERROR_CODES.VALIDATION_ERROR,
        message: t("feedback.validationError"),
      },
    };
  }

  const policy = evaluateAdminRoleMutationPolicy({
    actor: auth.admin,
    targetUserId: parsed.data.targetUserId,
    operation: parsed.data.isActive ? "reactivate" : "deactivate",
  });

  if (!policy.ok) {
    return {
      success: false,
      error: {
        code: policy.code,
        message: mapRoleErrorMessage(policy.code, t),
      },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ assignment: unknown }>(
      `/api/v1/admin/roles/${encodeURIComponent(parsed.data.targetUserId)}`,
      {
        method: "PATCH",
        body: {
          isActive: parsed.data.isActive,
          reason: parsed.data.reason ?? null,
        },
        locale,
      },
    );
    if (!res.ok) {
      const code = parseAdminRoleRpcError(res.error.code, String(res.status));
      return { success: false, error: { code, message: mapRoleErrorMessage(code, t) } };
    }
    const mapped = mapMutationPayload(res.data.assignment);
    if (!mapped) {
      return {
        success: false,
        error: { code: ADMIN_ROLE_ERROR_CODES.SERVER_ERROR, message: t("feedback.serverError") },
      };
    }
    revalidateAdminRolePaths(parsed.data.targetUserId);
    return { success: true, data: mapped };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const rpcClient = supabase as unknown as RpcClient;

    const { data, error } = await rpcClient.rpc("admin_set_admin_role_status", {
      p_target_user_id: parsed.data.targetUserId,
      p_is_active: parsed.data.isActive,
      p_reason: parsed.data.reason ?? null,
    });

    if (error) {
      if (isMissingRpcError(error)) {
        return {
          success: false,
          error: {
            code: ADMIN_ROLE_ERROR_CODES.SERVER_ERROR,
            message: t("feedback.migrationRequired"),
          },
        };
      }
      const code = parseAdminRoleRpcError(error.message, error.code);
      return {
        success: false,
        error: {
          code,
          message: mapRoleErrorMessage(code, t),
        },
      };
    }

    const mapped = mapMutationPayload(data);
    if (!mapped) {
      return {
        success: false,
        error: {
          code: ADMIN_ROLE_ERROR_CODES.SERVER_ERROR,
          message: t("feedback.serverError"),
        },
      };
    }

    revalidateAdminRolePaths(parsed.data.targetUserId);
    return { success: true, data: mapped };
  } catch {
    return {
      success: false,
      error: {
        code: ADMIN_ROLE_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.serverError"),
      },
    };
  }
}
