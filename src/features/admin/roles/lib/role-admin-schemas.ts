import { z } from "zod";

import { ADMIN_PERMISSIONS, ADMIN_ROLES } from "@/features/admin/constants";
import {
  type AdminPermissionSubject,
  isSuperAdminContext,
} from "@/features/admin/lib/admin-rbac";
import type { AdminRole, UserAccountStatus } from "@/types";
import type {
  AdminRoleDirectoryItem,
  AdminRolesDirectoryResult,
  PromotableUserCandidate,
} from "../types";

export const MAX_ADMIN_ROLE_NOTES_LENGTH = 500;
export const MAX_PROMOTABLE_SEARCH_LENGTH = 100;

export const ADMIN_ROLE_ERROR_CODES = {
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  VALIDATION_ERROR: "VALIDATION_ERROR",
  SELF_ROLE_MODIFICATION_FORBIDDEN: "SELF_ROLE_MODIFICATION_FORBIDDEN",
  ESCALATION_FORBIDDEN: "ESCALATION_FORBIDDEN",
  LAST_SUPER_ADMIN_PROTECTED: "LAST_SUPER_ADMIN_PROTECTED",
  USER_NOT_FOUND: "USER_NOT_FOUND",
  TARGET_ACCOUNT_INACTIVE: "TARGET_ACCOUNT_INACTIVE",
  ALREADY_ASSIGNED: "ALREADY_ASSIGNED",
  NOT_FOUND: "NOT_FOUND",
  NO_STATUS_CHANGE: "NO_STATUS_CHANGE",
  PERMISSIONS_REQUIRED: "PERMISSIONS_REQUIRED",
  SUPABASE_NOT_CONFIGURED: "SUPABASE_NOT_CONFIGURED",
  SERVER_ERROR: "SERVER_ERROR",
} as const;

export type AdminRoleErrorCode =
  (typeof ADMIN_ROLE_ERROR_CODES)[keyof typeof ADMIN_ROLE_ERROR_CODES];

/**
 * Operational permissions that may be granted to a `support_admin`.
 * Strictly excludes `roles:manage`, `*`, and `all` to prevent privilege escalation.
 */
export const SUPPORT_ADMIN_OPERATIONAL_PERMISSIONS = [
  ADMIN_PERMISSIONS.USERS_READ,
  ADMIN_PERMISSIONS.USERS_MANAGE,
  ADMIN_PERMISSIONS.PROVIDERS_READ,
  ADMIN_PERMISSIONS.PROVIDERS_VERIFY,
  ADMIN_PERMISSIONS.PROVIDERS_MANAGE,
  ADMIN_PERMISSIONS.IDENTITY_REVIEW,
  ADMIN_PERMISSIONS.CATEGORIES_READ,
  ADMIN_PERMISSIONS.CATEGORIES_MANAGE,
  ADMIN_PERMISSIONS.SERVICES_READ,
  ADMIN_PERMISSIONS.SERVICES_MANAGE,
  ADMIN_PERMISSIONS.REQUESTS_READ,
  ADMIN_PERMISSIONS.REQUESTS_MANAGE,
  ADMIN_PERMISSIONS.DISPUTES_READ,
  ADMIN_PERMISSIONS.DISPUTES_MANAGE,
  ADMIN_PERMISSIONS.DISPUTES_RESOLVE,
  ADMIN_PERMISSIONS.REPORTS_READ,
  ADMIN_PERMISSIONS.REPORTS_MANAGE,
  ADMIN_PERMISSIONS.TRUST_READ,
  ADMIN_PERMISSIONS.TRUST_MANAGE,
  ADMIN_PERMISSIONS.TRUST_APPROVE,
  ADMIN_PERMISSIONS.REVIEWS_READ,
  ADMIN_PERMISSIONS.REVIEWS_MANAGE,
  ADMIN_PERMISSIONS.PAYMENTS_READ,
  ADMIN_PERMISSIONS.AUDIT_READ,
  ADMIN_PERMISSIONS.LOCATIONS_MANAGE,
  ADMIN_PERMISSIONS.SETTINGS_READ,
  ADMIN_PERMISSIONS.SETTINGS_MANAGE,
] as const;

export type SupportAdminOperationalPermission =
  (typeof SUPPORT_ADMIN_OPERATIONAL_PERMISSIONS)[number];

export type AdminRolePermissionMessageKey =
  | "permissions.users_read"
  | "permissions.users_manage"
  | "permissions.providers_read"
  | "permissions.providers_verify"
  | "permissions.providers_manage"
  | "permissions.identity_review"
  | "permissions.categories_read"
  | "permissions.categories_manage"
  | "permissions.services_read"
  | "permissions.services_manage"
  | "permissions.requests_read"
  | "permissions.requests_manage"
  | "permissions.disputes_read"
  | "permissions.disputes_manage"
  | "permissions.disputes_resolve"
  | "permissions.reports_read"
  | "permissions.reports_manage"
  | "permissions.trust_read"
  | "permissions.trust_manage"
  | "permissions.trust_approve"
  | "permissions.reviews_read"
  | "permissions.reviews_manage"
  | "permissions.payments_read"
  | "permissions.audit_read"
  | "permissions.locations_manage"
  | "permissions.settings_read"
  | "permissions.settings_manage";

const PERMISSION_MESSAGE_KEY_MAP: Record<
  SupportAdminOperationalPermission,
  AdminRolePermissionMessageKey
> = {
  "users:read": "permissions.users_read",
  "users:manage": "permissions.users_manage",
  "providers:read": "permissions.providers_read",
  "providers:verify": "permissions.providers_verify",
  "providers:manage": "permissions.providers_manage",
  "identity:review": "permissions.identity_review",
  "categories:read": "permissions.categories_read",
  "categories:manage": "permissions.categories_manage",
  "services:read": "permissions.services_read",
  "services:manage": "permissions.services_manage",
  "requests:read": "permissions.requests_read",
  "requests:manage": "permissions.requests_manage",
  "disputes:read": "permissions.disputes_read",
  "disputes:manage": "permissions.disputes_manage",
  "disputes:resolve": "permissions.disputes_resolve",
  "reports:read": "permissions.reports_read",
  "reports:manage": "permissions.reports_manage",
  "trust:read": "permissions.trust_read",
  "trust:manage": "permissions.trust_manage",
  "trust:approve": "permissions.trust_approve",
  "reviews:read": "permissions.reviews_read",
  "reviews:manage": "permissions.reviews_manage",
  "payments:read": "permissions.payments_read",
  "audit:read": "permissions.audit_read",
  "locations:manage": "permissions.locations_manage",
  "settings:read": "permissions.settings_read",
  "settings:manage": "permissions.settings_manage",
};

export function resolvePermissionMessageKey(
  permission: string,
): AdminRolePermissionMessageKey | null {
  const normalized = permission.trim().toLowerCase();
  if (normalized in PERMISSION_MESSAGE_KEY_MAP) {
    return PERMISSION_MESSAGE_KEY_MAP[
      normalized as SupportAdminOperationalPermission
    ];
  }
  return null;
}

const SUPPORT_ADMIN_ALLOWED_SET = new Set<string>(
  SUPPORT_ADMIN_OPERATIONAL_PERMISSIONS,
);

const ESCALATION_ONLY_TOKENS = new Set<string>([
  ADMIN_PERMISSIONS.ROLES_MANAGE,
  ADMIN_PERMISSIONS.ALL,
  "all",
]);

export interface PermissionGroupDefinition {
  id:
    | "users"
    | "providers"
    | "catalog"
    | "operations"
    | "oversight"
    | "platform";
  permissions: readonly SupportAdminOperationalPermission[];
}

export const SUPPORT_ADMIN_PERMISSION_GROUPS: readonly PermissionGroupDefinition[] =
  [
    {
      id: "users",
      permissions: [
        ADMIN_PERMISSIONS.USERS_READ,
        ADMIN_PERMISSIONS.USERS_MANAGE,
      ],
    },
    {
      id: "providers",
      permissions: [
        ADMIN_PERMISSIONS.PROVIDERS_READ,
        ADMIN_PERMISSIONS.PROVIDERS_VERIFY,
        ADMIN_PERMISSIONS.PROVIDERS_MANAGE,
        ADMIN_PERMISSIONS.IDENTITY_REVIEW,
      ],
    },
    {
      id: "catalog",
      permissions: [
        ADMIN_PERMISSIONS.CATEGORIES_READ,
        ADMIN_PERMISSIONS.CATEGORIES_MANAGE,
        ADMIN_PERMISSIONS.SERVICES_READ,
        ADMIN_PERMISSIONS.SERVICES_MANAGE,
        ADMIN_PERMISSIONS.LOCATIONS_MANAGE,
      ],
    },
    {
      id: "operations",
      permissions: [
        ADMIN_PERMISSIONS.REQUESTS_READ,
        ADMIN_PERMISSIONS.REQUESTS_MANAGE,
        ADMIN_PERMISSIONS.REVIEWS_READ,
        ADMIN_PERMISSIONS.REVIEWS_MANAGE,
      ],
    },
    {
      id: "oversight",
      permissions: [
        ADMIN_PERMISSIONS.PAYMENTS_READ,
        ADMIN_PERMISSIONS.DISPUTES_READ,
        ADMIN_PERMISSIONS.DISPUTES_MANAGE,
        ADMIN_PERMISSIONS.DISPUTES_RESOLVE,
        ADMIN_PERMISSIONS.REPORTS_READ,
        ADMIN_PERMISSIONS.REPORTS_MANAGE,
        ADMIN_PERMISSIONS.TRUST_READ,
        ADMIN_PERMISSIONS.TRUST_MANAGE,
        ADMIN_PERMISSIONS.TRUST_APPROVE,
        ADMIN_PERMISSIONS.AUDIT_READ,
      ],
    },
    {
      id: "platform",
      permissions: [
        ADMIN_PERMISSIONS.SETTINGS_READ,
        ADMIN_PERMISSIONS.SETTINGS_MANAGE,
      ],
    },
  ] as const;

export const ADMIN_OPT_IN_SENSITIVE_PERMISSIONS = [
  ADMIN_PERMISSIONS.IDENTITY_REVIEW,
  ADMIN_PERMISSIONS.DISPUTES_READ,
  ADMIN_PERMISSIONS.DISPUTES_MANAGE,
  ADMIN_PERMISSIONS.DISPUTES_RESOLVE,
  ADMIN_PERMISSIONS.REPORTS_READ,
  ADMIN_PERMISSIONS.REPORTS_MANAGE,
  ADMIN_PERMISSIONS.TRUST_READ,
  ADMIN_PERMISSIONS.TRUST_MANAGE,
  ADMIN_PERMISSIONS.TRUST_APPROVE,
] as const;

export const ADMIN_SENSITIVE_PERMISSION_GROUPS: readonly PermissionGroupDefinition[] =
  [
    {
      id: "providers",
      permissions: [ADMIN_PERMISSIONS.IDENTITY_REVIEW],
    },
    {
      id: "oversight",
      permissions: [
        ADMIN_PERMISSIONS.DISPUTES_READ,
        ADMIN_PERMISSIONS.DISPUTES_MANAGE,
        ADMIN_PERMISSIONS.DISPUTES_RESOLVE,
        ADMIN_PERMISSIONS.REPORTS_READ,
        ADMIN_PERMISSIONS.REPORTS_MANAGE,
        ADMIN_PERMISSIONS.TRUST_READ,
        ADMIN_PERMISSIONS.TRUST_MANAGE,
        ADMIN_PERMISSIONS.TRUST_APPROVE,
      ],
    },
  ] as const;

export function normalizePermissionsForRole(
  role: AdminRole,
  rawPermissions: readonly string[] = [],
):
  | { ok: true; permissions: string[] }
  | {
      ok: false;
      code:
        | typeof ADMIN_ROLE_ERROR_CODES.ESCALATION_FORBIDDEN
        | typeof ADMIN_ROLE_ERROR_CODES.PERMISSIONS_REQUIRED
        | typeof ADMIN_ROLE_ERROR_CODES.VALIDATION_ERROR;
    } {
  if (role === "super_admin") {
    return { ok: true, permissions: ["*"] };
  }
  if (role === "admin") {
    const optInSensitivePerms = new Set<string>(
      ADMIN_OPT_IN_SENSITIVE_PERMISSIONS,
    );
    const grantedSensitive = rawPermissions
      .map((p) => String(p ?? "").trim().toLowerCase())
      .filter((p) => optInSensitivePerms.has(p));
    return {
      ok: true,
      permissions: Array.from(new Set(["all", ...grantedSensitive])),
    };
  }

  const normalized = new Set<string>();
  for (const item of rawPermissions) {
    const token = String(item ?? "")
      .trim()
      .toLowerCase();
    if (!token) continue;
    if (ESCALATION_ONLY_TOKENS.has(token)) {
      return { ok: false, code: ADMIN_ROLE_ERROR_CODES.ESCALATION_FORBIDDEN };
    }
    if (!SUPPORT_ADMIN_ALLOWED_SET.has(token)) {
      return { ok: false, code: ADMIN_ROLE_ERROR_CODES.VALIDATION_ERROR };
    }
    normalized.add(token);
  }

  if (normalized.size === 0) {
    return { ok: false, code: ADMIN_ROLE_ERROR_CODES.PERMISSIONS_REQUIRED };
  }

  return { ok: true, permissions: Array.from(normalized).sort() };
}

export interface AdminRoleMutationPolicyInput {
  actor: AdminPermissionSubject & { userId: string };
  targetUserId: string;
  operation: "assign" | "update" | "deactivate" | "reactivate";
  nextRole?: AdminRole;
  nextPermissions?: readonly string[];
  targetCurrentlyActiveSuperAdmin?: boolean;
  activeSuperAdminCount?: number;
}

export type AdminRoleMutationPolicyResult =
  | { ok: true; normalizedPermissions?: string[] }
  | { ok: false; code: AdminRoleErrorCode };

/**
 * Pure server/domain anti-escalation policy mirroring SQL guards in
 * `public.guard_admin_role_assignment()` and WP-09 admin role RPCs.
 */
export function evaluateAdminRoleMutationPolicy(
  input: AdminRoleMutationPolicyInput,
): AdminRoleMutationPolicyResult {
  if (!isSuperAdminContext(input.actor)) {
    return { ok: false, code: ADMIN_ROLE_ERROR_CODES.FORBIDDEN };
  }

  if (input.actor.userId === input.targetUserId) {
    return {
      ok: false,
      code: ADMIN_ROLE_ERROR_CODES.SELF_ROLE_MODIFICATION_FORBIDDEN,
    };
  }

  if (input.operation === "assign" || input.operation === "update") {
    if (!input.nextRole || !(ADMIN_ROLES as readonly string[]).includes(input.nextRole)) {
      return { ok: false, code: ADMIN_ROLE_ERROR_CODES.VALIDATION_ERROR };
    }

    const permCheck = normalizePermissionsForRole(
      input.nextRole,
      input.nextPermissions ?? [],
    );
    if (!permCheck.ok) {
      return { ok: false, code: permCheck.code };
    }

    if (
      input.operation === "update" &&
      input.targetCurrentlyActiveSuperAdmin &&
      input.nextRole !== "super_admin" &&
      typeof input.activeSuperAdminCount === "number" &&
      input.activeSuperAdminCount <= 1
    ) {
      return {
        ok: false,
        code: ADMIN_ROLE_ERROR_CODES.LAST_SUPER_ADMIN_PROTECTED,
      };
    }

    return { ok: true, normalizedPermissions: permCheck.permissions };
  }

  if (
    input.operation === "deactivate" &&
    input.targetCurrentlyActiveSuperAdmin &&
    typeof input.activeSuperAdminCount === "number" &&
    input.activeSuperAdminCount <= 1
  ) {
    return {
      ok: false,
      code: ADMIN_ROLE_ERROR_CODES.LAST_SUPER_ADMIN_PROTECTED,
    };
  }

  return { ok: true };
}

export const assignAdminRoleSchema = z.object({
  targetUserId: z.string().trim().uuid(),
  role: z.enum(["super_admin", "admin", "support_admin"]),
  permissions: z.array(z.string().trim()).optional().default([]),
  notes: z
    .string()
    .trim()
    .max(MAX_ADMIN_ROLE_NOTES_LENGTH)
    .optional()
    .transform((val) => (val && val.length > 0 ? val : undefined)),
});

export const updateAdminRoleSchema = assignAdminRoleSchema;

export const setAdminRoleStatusSchema = z.object({
  targetUserId: z.string().trim().uuid(),
  isActive: z.boolean(),
  reason: z
    .string()
    .trim()
    .max(MAX_ADMIN_ROLE_NOTES_LENGTH)
    .optional()
    .transform((val) => (val && val.length > 0 ? val : undefined)),
});

export const searchPromotableUsersSchema = z.object({
  search: z
    .string()
    .trim()
    .max(MAX_PROMOTABLE_SEARCH_LENGTH)
    .optional()
    .default(""),
  limit: z.coerce.number().int().min(1).max(25).optional().default(15),
});

export function parseAdminRoleRpcError(
  message?: string | null,
  pgCode?: string | null,
): AdminRoleErrorCode {
  const raw = String(message ?? "");
  const upper = raw.toUpperCase();

  if (upper.includes("SELF_ROLE_MODIFICATION_FORBIDDEN")) {
    return ADMIN_ROLE_ERROR_CODES.SELF_ROLE_MODIFICATION_FORBIDDEN;
  }
  if (upper.includes("ESCALATION_FORBIDDEN")) {
    return ADMIN_ROLE_ERROR_CODES.ESCALATION_FORBIDDEN;
  }
  if (
    upper.includes("LAST_SUPER_ADMIN_PROTECTED") ||
    upper.includes("LAST ACTIVE SUPER ADMINISTRATOR")
  ) {
    return ADMIN_ROLE_ERROR_CODES.LAST_SUPER_ADMIN_PROTECTED;
  }
  if (upper.includes("PERMISSIONS_REQUIRED")) {
    return ADMIN_ROLE_ERROR_CODES.PERMISSIONS_REQUIRED;
  }
  if (upper.includes("INVALID_PERMISSION")) {
    return ADMIN_ROLE_ERROR_CODES.VALIDATION_ERROR;
  }
  if (upper.includes("USER_NOT_FOUND")) {
    return ADMIN_ROLE_ERROR_CODES.USER_NOT_FOUND;
  }
  if (upper.includes("TARGET_ACCOUNT_INACTIVE")) {
    return ADMIN_ROLE_ERROR_CODES.TARGET_ACCOUNT_INACTIVE;
  }
  if (upper.includes("ALREADY_ASSIGNED")) {
    return ADMIN_ROLE_ERROR_CODES.ALREADY_ASSIGNED;
  }
  if (upper.includes("NO_STATUS_CHANGE")) {
    return ADMIN_ROLE_ERROR_CODES.NO_STATUS_CHANGE;
  }
  if (upper.includes("NOT_FOUND")) {
    return ADMIN_ROLE_ERROR_CODES.NOT_FOUND;
  }
  if (upper.includes("VALIDATION_ERROR")) {
    return ADMIN_ROLE_ERROR_CODES.VALIDATION_ERROR;
  }
  if (
    upper.includes("FORBIDDEN") ||
    upper.includes("UNAUTHORIZED") ||
    pgCode === "42501"
  ) {
    return ADMIN_ROLE_ERROR_CODES.FORBIDDEN;
  }

  return ADMIN_ROLE_ERROR_CODES.SERVER_ERROR;
}

function normalizeRole(value: unknown): AdminRole {
  if (value === "super_admin" || value === "admin" || value === "support_admin") {
    return value;
  }
  return "admin";
}

function normalizeStatus(value: unknown, isActive: unknown): UserAccountStatus {
  if (value === "suspended") return "suspended";
  if (value === "active") return "active";
  return isActive === false ? "suspended" : "active";
}

export function parseAdminRolesDirectoryPayload(
  raw: unknown,
): AdminRolesDirectoryResult | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }

  const record = raw as Record<string, unknown>;
  const rawItems = Array.isArray(record.items)
    ? (record.items as Record<string, unknown>[])
    : [];
  const rawSummary =
    record.summary && typeof record.summary === "object"
      ? (record.summary as Record<string, unknown>)
      : {};

  const items: AdminRoleDirectoryItem[] = rawItems.map((item) => {
    const profileIsActive = item.profile_is_active !== false;
    return {
      id: item.id ? String(item.id) : null,
      userId: String(item.user_id ?? ""),
      fullName: String(item.full_name ?? ""),
      email: item.email ? String(item.email) : null,
      avatarUrl: item.avatar_url ? String(item.avatar_url) : null,
      accountStatus: normalizeStatus(item.account_status, profileIsActive),
      profileIsActive,
      role: normalizeRole(item.role),
      permissions: Array.isArray(item.permissions)
        ? item.permissions.map(String)
        : [],
      isActive: item.is_active !== false,
      isSuperAdmin: Boolean(item.is_super_admin),
      isLegacyProfileAdmin: Boolean(item.is_legacy_profile_admin),
      notes: item.notes ? String(item.notes) : null,
      assignedBy: item.assigned_by ? String(item.assigned_by) : null,
      assignedByName: item.assigned_by_name
        ? String(item.assigned_by_name)
        : null,
      lastSignInAt: item.last_sign_in_at ? String(item.last_sign_in_at) : null,
      createdAt: String(item.created_at ?? ""),
      updatedAt: String(item.updated_at ?? item.created_at ?? ""),
    };
  });

  const activeItems = items.filter((i) => i.isActive);
  const superAdminItems = activeItems.filter((i) => i.isSuperAdmin);

  return {
    items,
    summary: {
      totalCount: Number(rawSummary.total_count ?? items.length) || 0,
      activeCount: Number(rawSummary.active_count ?? activeItems.length) || 0,
      inactiveCount:
        Number(rawSummary.inactive_count ?? items.length - activeItems.length) ||
        0,
      superAdminCount:
        Number(rawSummary.super_admin_count ?? superAdminItems.length) || 0,
      adminCount: Number(rawSummary.admin_count ?? 0) || 0,
      supportAdminCount: Number(rawSummary.support_admin_count ?? 0) || 0,
      activeSuperAdminCount:
        Number(rawSummary.active_super_admin_count ?? superAdminItems.length) ||
        0,
    },
  };
}

export function parsePromotableUsersPayload(
  raw: unknown,
): PromotableUserCandidate[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return [];
  }
  const record = raw as Record<string, unknown>;
  const rawItems = Array.isArray(record.items)
    ? (record.items as Record<string, unknown>[])
    : [];

  return rawItems.map((item) => {
    const profileIsActive = item.profile_is_active !== false;
    const rawExistingRole = item.existing_admin_role;
    const existingAdminRole: AdminRole | null =
      rawExistingRole === "super_admin" ||
      rawExistingRole === "admin" ||
      rawExistingRole === "support_admin"
        ? rawExistingRole
        : null;

    return {
      userId: String(item.user_id ?? ""),
      fullName: String(item.full_name ?? ""),
      email: item.email ? String(item.email) : null,
      avatarUrl: item.avatar_url ? String(item.avatar_url) : null,
      accountStatus: normalizeStatus(item.account_status, profileIsActive),
      profileIsActive,
      profileRole: String(item.profile_role ?? "user"),
      existingAdminRole,
      existingAdminActive:
        typeof item.existing_admin_active === "boolean"
          ? item.existing_admin_active
          : null,
      isCurrentlyActiveAdmin: Boolean(item.is_currently_active_admin),
      createdAt: String(item.created_at ?? ""),
    };
  });
}
