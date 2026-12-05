import type { AdminRole, AdminRoleRow, AdminUserContext } from "@/types";
import { ADMIN_PERMISSIONS, ADMIN_ROLES, isAdminRole } from "../constants";

/**
 * Deterministic privilege hierarchy for explicit `public.admin_roles` rows.
 */
export const ADMIN_ROLE_RANK: Record<AdminRole, number> = {
  super_admin: 3,
  admin: 2,
  support_admin: 1,
};

/**
 * Write/verify capabilities that imply the corresponding read capability
 * within the same domain.
 */
const IMPLIED_READ_BY_WRITE: Record<string, readonly string[]> = {
  [ADMIN_PERMISSIONS.USERS_READ]: [ADMIN_PERMISSIONS.USERS_MANAGE],
  [ADMIN_PERMISSIONS.CATEGORIES_READ]: [ADMIN_PERMISSIONS.CATEGORIES_MANAGE],
  [ADMIN_PERMISSIONS.PROVIDERS_READ]: [
    ADMIN_PERMISSIONS.PROVIDERS_VERIFY,
    ADMIN_PERMISSIONS.PROVIDERS_MANAGE,
  ],
  [ADMIN_PERMISSIONS.SERVICES_READ]: [ADMIN_PERMISSIONS.SERVICES_MANAGE],
  [ADMIN_PERMISSIONS.REQUESTS_READ]: [ADMIN_PERMISSIONS.REQUESTS_MANAGE],
  [ADMIN_PERMISSIONS.REVIEWS_READ]: [ADMIN_PERMISSIONS.REVIEWS_MANAGE],
  [ADMIN_PERMISSIONS.SETTINGS_READ]: [ADMIN_PERMISSIONS.SETTINGS_MANAGE],
};

export type AdminPermissionSubject = Pick<
  AdminUserContext,
  "role" | "permissions" | "isActive"
> & {
  isLegacyProfileAdmin?: boolean;
};

export interface ResolvedAdminAssignment {
  role: AdminRole;
  permissions: string[];
  isExplicitAdmin: boolean;
  isLegacyProfileAdmin: boolean;
  isSuperAdmin: boolean;
}

function normalizeToken(value: string | null | undefined): string {
  return String(value ?? "")
    .trim()
    .toLowerCase();
}

function getRoleRank(role: string | null | undefined): number {
  const normalized = normalizeToken(role);
  if (normalized === "super_admin") return ADMIN_ROLE_RANK.super_admin;
  if (normalized === "admin") return ADMIN_ROLE_RANK.admin;
  if (normalized === "support_admin") return ADMIN_ROLE_RANK.support_admin;
  return 0;
}

/**
 * Resolves effective role & merged permissions from 0..N `public.admin_roles`
 * rows alongside `public.profiles.role`, immune to multi-row `PGRST116` errors.
 *
 * Precedence:
 * 1. One or more active `admin_roles` rows -> pick highest rank
 *    (`super_admin` > `admin` > `support_admin`) and union all normalized permissions.
 * 2. Zero active `admin_roles` rows + `profiles.role === "admin"` -> legacy
 *    profile-only administrator (`isLegacyProfileAdmin: true`, retains super-admin
 *    compatibility matching SQL `public.is_super_admin()`).
 * 3. Otherwise -> `null` (not an administrator).
 */
export function resolveAdminRoleAssignment(
  rows:
    | readonly Pick<AdminRoleRow, "role" | "permissions" | "is_active">[]
    | null
    | undefined,
  profileRole?: string | null,
): ResolvedAdminAssignment | null {
  const allRows = rows ?? [];
  const activeRows = allRows.filter(
    (row) => row.is_active === true && isAdminRole(row.role),
  );

  if (activeRows.length > 0) {
    let highestRole: AdminRole = "support_admin";
    let highestRank = 0;
    const permissionSet = new Set<string>();

    for (const row of activeRows) {
      const normalizedRole = normalizeToken(row.role);
      const rank = getRoleRank(normalizedRole);
      if (rank > highestRank && (ADMIN_ROLES as readonly string[]).includes(normalizedRole)) {
        highestRank = rank;
        highestRole = normalizedRole as AdminRole;
      }

      if (Array.isArray(row.permissions)) {
        for (const perm of row.permissions) {
          const normalizedPerm = normalizeToken(perm);
          if (normalizedPerm.length > 0) {
            permissionSet.add(normalizedPerm);
          }
        }
      }
    }

    return {
      role: highestRole,
      permissions: Array.from(permissionSet),
      isExplicitAdmin: true,
      isLegacyProfileAdmin: false,
      isSuperAdmin: highestRole === "super_admin",
    };
  }

  // If explicit admin_roles rows exist and NONE are active, NEVER fall back to legacy profile admin
  if (allRows.length > 0) {
    return null;
  }

  if (normalizeToken(profileRole) === "admin") {
    return {
      role: "admin",
      permissions: ["all"],
      isExplicitAdmin: false,
      isLegacyProfileAdmin: true,
      isSuperAdmin: true,
    };
  }

  return null;
}

/**
 * Determines whether an active admin context holds Super Administrator clearance.
 *
 * Mirrors `public.is_super_admin()` in SQL:
 * - Inactive/suspended accounts -> `false`
 * - Explicit `super_admin` -> `true`
 * - Legacy `profiles.role = 'admin'` without explicit `admin_roles` row -> `true`
 * - Explicit `admin` or `support_admin` -> `false`
 */
export function isSuperAdminContext(
  admin: Pick<AdminPermissionSubject, "role" | "isActive" | "isLegacyProfileAdmin">,
): boolean {
  if (!admin.isActive) return false;

  const normalizedRole = normalizeToken(admin.role);
  if (normalizedRole === "super_admin") {
    return true;
  }

  if (normalizedRole === "admin" && admin.isLegacyProfileAdmin === true) {
    return true;
  }

  return false;
}

/**
 * Evaluates whether an active administrator context holds a specific capability
 * (e.g. `users:manage`, `categories:manage`, `settings:manage`, `roles:manage`).
 *
 * Mirrors `public.has_admin_permission(text)` in SQL:
 * - Inactive accounts are ALWAYS denied.
 * - `roles:manage` is strictly reserved for Super Administrators (`super_admin`
 *   or legacy profile-only `admin`); `support_admin` and standard `admin` are
 *   always denied even if their permissions array includes `all` or `*`.
 * - `super_admin` and `admin` hold all operational permissions.
 * - `support_admin` holds ONLY explicitly assigned permissions (plus `all` / `*`
 *   for operational permissions, and write->read domain implication).
 */
export function hasAdminPermission(
  admin: AdminPermissionSubject,
  permission: string,
): boolean {
  if (!admin.isActive) return false;

  const target = normalizeToken(permission);
  if (!target) return false;

  // Super-admin-only capability gate
  if (target === ADMIN_PERMISSIONS.ROLES_MANAGE) {
    return isSuperAdminContext(admin);
  }

  // High-sensitivity opt-in capability gates (Identity Review, Disputes, Safety Reports):
  // Granted to active super_admin (or legacy profile-only admin), OR to an explicit
  // `admin` / `support_admin` ONLY when the specific capability (or a higher capability
  // within the SAME sensitive domain) is explicitly present in `permissions`.
  // NEVER implied by `role === "admin"`, `all`, `*`, or `requests:*` / `providers:*`.
  const SENSITIVE_CAPABILITY_IMPLICATIONS: Record<string, readonly string[]> = {
    [ADMIN_PERMISSIONS.IDENTITY_REVIEW]: [ADMIN_PERMISSIONS.IDENTITY_REVIEW],
    [ADMIN_PERMISSIONS.DISPUTES_READ]: [
      ADMIN_PERMISSIONS.DISPUTES_READ,
      ADMIN_PERMISSIONS.DISPUTES_MANAGE,
      ADMIN_PERMISSIONS.DISPUTES_RESOLVE,
    ],
    [ADMIN_PERMISSIONS.DISPUTES_MANAGE]: [
      ADMIN_PERMISSIONS.DISPUTES_MANAGE,
      ADMIN_PERMISSIONS.DISPUTES_RESOLVE,
    ],
    [ADMIN_PERMISSIONS.DISPUTES_RESOLVE]: [ADMIN_PERMISSIONS.DISPUTES_RESOLVE],
    [ADMIN_PERMISSIONS.REPORTS_READ]: [
      ADMIN_PERMISSIONS.REPORTS_READ,
      ADMIN_PERMISSIONS.REPORTS_MANAGE,
    ],
    [ADMIN_PERMISSIONS.REPORTS_MANAGE]: [ADMIN_PERMISSIONS.REPORTS_MANAGE],
    [ADMIN_PERMISSIONS.TRUST_READ]: [
      ADMIN_PERMISSIONS.TRUST_READ,
      ADMIN_PERMISSIONS.TRUST_MANAGE,
      ADMIN_PERMISSIONS.TRUST_APPROVE,
    ],
    [ADMIN_PERMISSIONS.TRUST_MANAGE]: [
      ADMIN_PERMISSIONS.TRUST_MANAGE,
      ADMIN_PERMISSIONS.TRUST_APPROVE,
    ],
    [ADMIN_PERMISSIONS.TRUST_APPROVE]: [ADMIN_PERMISSIONS.TRUST_APPROVE],
  };

  const allowedSensitiveTokens = SENSITIVE_CAPABILITY_IMPLICATIONS[target];
  if (allowedSensitiveTokens) {
    if (isSuperAdminContext(admin)) {
      return true;
    }

    const normalizedRoleForSensitive = normalizeToken(admin.role);
    if (
      normalizedRoleForSensitive !== "admin" &&
      normalizedRoleForSensitive !== "support_admin"
    ) {
      return false;
    }

    return (admin.permissions ?? []).some((p) =>
      allowedSensitiveTokens.includes(normalizeToken(p)),
    );
  }

  const normalizedRole = normalizeToken(admin.role);

  if (normalizedRole === "super_admin" || normalizedRole === "admin") {
    return true;
  }

  if (normalizedRole !== "support_admin") {
    return false;
  }

  const normalizedPerms = new Set(
    (admin.permissions ?? [])
      .map((p) => normalizeToken(p))
      .filter((p) => p.length > 0),
  );

  if (
    normalizedPerms.has("all") ||
    normalizedPerms.has(ADMIN_PERMISSIONS.ALL) ||
    normalizedPerms.has(target)
  ) {
    return true;
  }

  const impliedBy = IMPLIED_READ_BY_WRITE[target];
  if (impliedBy) {
    return impliedBy.some((higherPerm) => normalizedPerms.has(higherPerm));
  }

  return false;
}

export interface TargetAccountRoleInfo {
  userId: string;
  profileRole: string | null | undefined;
  activeAdminRoles?:
    | readonly Pick<AdminRoleRow, "role" | "is_active">[]
    | null
    | undefined;
}

export type AccountStatusModerationCheckResult =
  | { allowed: true; targetIsAdmin: boolean; targetIsSuperAdmin: boolean }
  | {
      allowed: false;
      reason:
        | "insufficient_permission"
        | "self_suspension"
        | "admin_target_requires_super_admin";
    };

/**
 * Pure domain hierarchy policy for suspending or reactivating a target account.
 * Mirrors `public.admin_set_user_account_status()` in SQL.
 */
export function evaluateAccountStatusModeration(
  actor: AdminPermissionSubject & { userId: string },
  target: TargetAccountRoleInfo,
  nextStatus: "active" | "suspended",
): AccountStatusModerationCheckResult {
  if (!hasAdminPermission(actor, ADMIN_PERMISSIONS.USERS_MANAGE)) {
    return { allowed: false, reason: "insufficient_permission" };
  }

  if (actor.userId === target.userId && nextStatus === "suspended") {
    return { allowed: false, reason: "self_suspension" };
  }

  const activeTargetRoles = (target.activeAdminRoles ?? []).filter(
    (r) => r.is_active === true && isAdminRole(r.role),
  );
  const targetIsProfileAdmin = normalizeToken(target.profileRole) === "admin";
  const targetIsAdmin = targetIsProfileAdmin || activeTargetRoles.length > 0;
  const targetIsSuperAdmin =
    activeTargetRoles.some((r) => normalizeToken(r.role) === "super_admin") ||
    (targetIsProfileAdmin && activeTargetRoles.length === 0);

  if (targetIsAdmin && !isSuperAdminContext(actor)) {
    return { allowed: false, reason: "admin_target_requires_super_admin" };
  }

  return {
    allowed: true,
    targetIsAdmin,
    targetIsSuperAdmin,
  };
}
