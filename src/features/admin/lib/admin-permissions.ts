import { cache } from "react";
import { getTranslations } from "next-intl/server";

import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import { isLaravelAuthAdapterEnabled, isLaravelR08AdapterEnabled } from "@/lib/env";
import { redirect } from "@/lib/i18n/navigation";
import {
  clearAllLaravelAuthCookies,
  fetchLaravelSession,
  getLaravelSessionToken,
} from "@/lib/laravel/auth-session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getCurrentAuthUser } from "@/features/authentication/queries";
import type {
  AdminRoleRow,
  AdminUserContext,
  Locale,
  ProfileRow,
} from "@/types";
import {
  ADMIN_NAV_SECTIONS,
  ADMIN_PERMISSIONS,
  ADMIN_ROLES,
  type AdminPermission,
  isAdminRole,
} from "../constants";
import {
  ADMIN_ROLE_RANK,
  evaluateAccountStatusModeration,
  hasAdminPermission,
  isSuperAdminContext,
  resolveAdminRoleAssignment,
  type ResolvedAdminAssignment,
} from "./admin-rbac";

export {
  ADMIN_NAV_SECTIONS,
  ADMIN_PERMISSIONS,
  ADMIN_ROLE_RANK,
  ADMIN_ROLES,
  evaluateAccountStatusModeration,
  hasAdminPermission,
  isAdminRole,
  isSuperAdminContext,
  resolveAdminRoleAssignment,
};

export type { AdminPermission, ResolvedAdminAssignment };

interface ResolvedAdminState {
  status: "unauthenticated" | "inactive" | "forbidden" | "authorized";
  userId?: string;
  email?: string;
  profile?: ProfileRow | null;
  assignment?: ResolvedAdminAssignment | null;
}

/**
 * Per-request memoized server-side administrator verification.
 * Deduplicates `getUser()` + `profiles` + `admin_roles` queries across
 * admin layouts, pages, and SSR-invoked Server Actions in the same request.
 *
 * Uses a multi-row query (`select("*")`, never `.maybeSingle()`) on `admin_roles`
 * so legacy databases with multiple active rows per user never fail with `PGRST116`.
 */
const resolveCurrentAdminState = cache(async (): Promise<ResolvedAdminState> => {
  if (isLaravelR08AdapterEnabled() || isLaravelAuthAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return { status: "unauthenticated" };
    }

    try {
      const sessionRes = await fetchLaravelSession(token, DEFAULT_LOCALE);
      if (!sessionRes.ok) {
        if (sessionRes.status === 401) {
          return { status: "unauthenticated" };
        }
        if (sessionRes.status === 403 || sessionRes.error.code === "ACCOUNT_SUSPENDED") {
          return { status: "inactive" };
        }
        return { status: "unauthenticated" };
      }

      const session = sessionRes.data;
      const profile = session.profile ?? null;
      if (
        !session.isAccountActive ||
        !profile ||
        profile.is_active !== true ||
        profile.account_status === "suspended"
      ) {
        return { status: "inactive", userId: session.userId };
      }

      const adminRoleRows = (session.adminRoles ?? []).map((row) => ({
        role: row.role,
        permissions: Array.isArray(row.permissions) ? row.permissions : [],
        is_active: Boolean(row.is_active),
      })) as AdminRoleRow[];

      const assignment = resolveAdminRoleAssignment(adminRoleRows, profile.role);
      if (!assignment) {
        return { status: "forbidden", userId: session.userId, profile };
      }

      return {
        status: "authorized",
        userId: session.userId,
        email: session.email ?? "",
        profile,
        assignment,
      };
    } catch {
      return { status: "inactive" };
    }
  }

  const user = await getCurrentAuthUser();
  if (!user) {
    return { status: "unauthenticated" };
  }

  try {
    const supabase = await createSupabaseServerClient();

    const [profileResult, adminRolesResult] = await Promise.all([
      supabase
        .from("profiles")
        .select("*")
        .eq("id", user.id)
        .maybeSingle<ProfileRow>(),
      supabase
        .from("admin_roles")
        .select("*")
        .eq("user_id", user.id)
        .returns<AdminRoleRow[]>(),
    ]);

    const profile = profileResult.error ? null : (profileResult.data ?? null);
    const adminRoleRows = adminRolesResult.error
      ? []
      : (adminRolesResult.data ?? []);

    const isProfileActive = Boolean(
      !profileResult.error &&
        profile &&
        profile.is_active === true &&
        profile.account_status !== "suspended",
    );

    if (!isProfileActive || !profile) {
      return { status: "inactive", userId: user.id };
    }

    const assignment = resolveAdminRoleAssignment(adminRoleRows, profile.role);
    if (!assignment) {
      return { status: "forbidden", userId: user.id, profile };
    }

    return {
      status: "authorized",
      userId: user.id,
      email: user.email ?? "",
      profile,
      assignment,
    };
  } catch {
    return { status: "inactive", userId: user.id };
  }
});

function buildAdminUserContext(
  state: Required<
    Pick<ResolvedAdminState, "userId" | "email" | "profile" | "assignment">
  >,
): AdminUserContext {
  const profile = state.profile!;
  const assignment = state.assignment!;

  return {
    userId: state.userId,
    email: state.email,
    fullName: profile.full_name ?? state.email.split("@")[0] ?? "Administrator",
    avatarUrl: profile.avatar_url ?? null,
    role: assignment.role,
    permissions: assignment.permissions,
    isActive: true,
    isSuperAdmin: assignment.isSuperAdmin,
    isLegacyProfileAdmin: assignment.isLegacyProfileAdmin,
    profile,
  };
}

/**
 * Server-side non-redirecting helper for Server Actions that need the current
 * authenticated administrator's role & fine-grained permissions.
 */
export async function getAuthorizedAdminContext(): Promise<
  | { ok: true; admin: AdminUserContext }
  | { ok: false; reason: "unauthenticated" | "inactive" | "forbidden" }
> {
  const state = await resolveCurrentAdminState();

  if (
    state.status !== "authorized" ||
    !state.userId ||
    !state.profile ||
    !state.assignment
  ) {
    return {
      ok: false,
      reason:
        state.status === "unauthenticated"
          ? "unauthenticated"
          : state.status === "inactive"
            ? "inactive"
            : "forbidden",
    };
  }

  return {
    ok: true,
    admin: buildAdminUserContext({
      userId: state.userId,
      email: state.email ?? "",
      profile: state.profile,
      assignment: state.assignment,
    }),
  };
}

export type RequireAdminPermissionResult =
  | { ok: true; admin: AdminUserContext }
  | {
      ok: false;
      reason: "unauthenticated" | "inactive" | "forbidden";
      code: "UNAUTHORIZED" | "FORBIDDEN";
      message: string;
    };

/**
 * Centralized server-side RBAC authorization guard for Admin Server Actions.
 * Verifies an active authenticated administrator context AND enforces the
 * requested granular permission (`hasAdminPermission`).
 * Never exposes internal SQL details in returned error messages.
 */
export async function requireAdminPermission(
  permission: AdminPermission | string,
  locale: Locale = DEFAULT_LOCALE,
): Promise<RequireAdminPermissionResult> {
  const auth = await getAuthorizedAdminContext();

  if (!auth.ok) {
    const tAdmin = await getTranslations({ locale, namespace: "Admin" });
    if (auth.reason === "unauthenticated") {
      return {
        ok: false,
        reason: "unauthenticated",
        code: "UNAUTHORIZED",
        message: tAdmin("permissions.unauthenticated"),
      };
    }

    return {
      ok: false,
      reason: auth.reason,
      code: "FORBIDDEN",
      message: tAdmin("permissions.forbidden"),
    };
  }

  if (!hasAdminPermission(auth.admin, permission)) {
    const tAdmin = await getTranslations({ locale, namespace: "Admin" });
    return {
      ok: false,
      reason: "forbidden",
      code: "FORBIDDEN",
      message: tAdmin("permissions.insufficientPermission"),
    };
  }

  return { ok: true, admin: auth.admin };
}

/**
 * Server-side asynchronous verification of administrator authorization.
 * Memoized per request via `React.cache()`, and reuses `resolveCurrentAdminState()`
 * when verifying the currently authenticated user to prevent duplicate DB roundtrips.
 * Strictly requires an active `public.profiles` record (`is_active === true` and
 * `account_status !== "suspended"`) before honoring either `profiles.role` or `admin_roles`.
 */
export const checkUserIsAdmin = cache(async (userId: string): Promise<boolean> => {
  if (!userId) return false;

  const currentUser = await getCurrentAuthUser();
  if (currentUser && currentUser.id === userId) {
    const state = await resolveCurrentAdminState();
    return state.status === "authorized";
  }

  if (isLaravelR08AdapterEnabled() || isLaravelAuthAdapterEnabled()) {
    // Non-self arbitrary user admin checks are strictly scoped to the active Laravel session
    return false;
  }

  if (isLaravelR08AdapterEnabled() || isLaravelAuthAdapterEnabled()) {
    // Non-self arbitrary user admin checks are strictly scoped to the active Laravel session
    return false;
  }

  try {
    const supabase = await createSupabaseServerClient();

    // 1. Check user profile active status and platform role (Fail-Closed)
    const [profileResult, adminRolesResult] = await Promise.all([
      supabase
        .from("profiles")
        .select("role, is_active, account_status")
        .eq("id", userId)
        .maybeSingle<Pick<ProfileRow, "role" | "is_active" | "account_status">>(),
      supabase
        .from("admin_roles")
        .select("role, permissions, is_active")
        .eq("user_id", userId)
        .eq("is_active", true)
        .returns<Pick<AdminRoleRow, "role" | "permissions" | "is_active">[]>(),
    ]);

    const profile = profileResult.error ? null : (profileResult.data ?? null);
    const isProfileActive = Boolean(
      !profileResult.error &&
        profile &&
        profile.is_active === true &&
        profile.account_status !== "suspended",
    );

    if (!isProfileActive || !profile) {
      return false;
    }

    const adminRoleRows = adminRolesResult.error
      ? []
      : (adminRolesResult.data ?? []);

    return resolveAdminRoleAssignment(adminRoleRows, profile.role) !== null;
  } catch {
    return false;
  }
});

/**
 * Server-side guard for admin layouts and routes.
 * Strictly verifies the authenticated user has an active admin role using
 * per-request memoized lookups (`resolveCurrentAdminState()`).
 * Redirects unauthorized visitors away from admin routes:
 * - Unauthenticated users -> `/[locale]/login?next=...`
 * - Suspended or missing-profile users -> signs out & redirects to `/[locale]/login?error=account_deactivated`
 * - Authenticated non-admins -> `/[locale]/customer/dashboard?error=admin_access_denied`
 */
export async function requireAdminUser(
  locale: Locale = DEFAULT_LOCALE,
  redirectToPath: string = "/admin/dashboard",
): Promise<AdminUserContext> {
  const state = await resolveCurrentAdminState();

  if (state.status === "unauthenticated") {
    const safeNext = encodeURIComponent(redirectToPath);
    return redirect({
      href: `${ROUTES.auth.login}?next=${safeNext}`,
      locale,
    });
  }

  if (state.status === "inactive") {
    if (isLaravelR08AdapterEnabled() || isLaravelAuthAdapterEnabled()) {
      await clearAllLaravelAuthCookies();
    } else {
      const supabase = await createSupabaseServerClient();
      await supabase.auth.signOut();
    }
    return redirect({
      href: `${ROUTES.auth.login}?error=account_deactivated`,
      locale,
    });
  }

  if (
    state.status !== "authorized" ||
    !state.userId ||
    !state.profile ||
    !state.assignment
  ) {
    // Unauthorized access: redirect to Customer Dashboard with notice
    return redirect({
      href: `${ROUTES.customer.root}?error=admin_access_denied`,
      locale,
    });
  }

  return buildAdminUserContext({
    userId: state.userId,
    email: state.email ?? "",
    profile: state.profile,
    assignment: state.assignment,
  });
}
