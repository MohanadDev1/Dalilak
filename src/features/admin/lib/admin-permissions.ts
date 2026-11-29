import { cache } from "react";

import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import { redirect } from "@/lib/i18n/navigation";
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
  isAdminRole,
} from "../constants";

export {
  ADMIN_NAV_SECTIONS,
  ADMIN_PERMISSIONS,
  ADMIN_ROLES,
  isAdminRole,
};

/**
 * Evaluates whether an active administrator context holds a specific capability
 * (e.g. `settings:manage`). Mirrors `public.can_manage_platform_settings()` in SQL.
 */
export function hasAdminPermission(
  admin: Pick<AdminUserContext, "role" | "permissions" | "isActive">,
  permission: string,
): boolean {
  if (!admin.isActive) return false;

  const normalizedRole = String(admin.role ?? "").toLowerCase();
  const normalizedPerms = (admin.permissions ?? []).map((p) =>
    String(p).trim().toLowerCase(),
  );

  if (
    normalizedRole === "admin" ||
    normalizedRole === "super_admin" ||
    normalizedPerms.includes("all") ||
    normalizedPerms.includes(ADMIN_PERMISSIONS.ALL)
  ) {
    return true;
  }

  return normalizedPerms.includes(permission.trim().toLowerCase());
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
    !state.profile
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

  const profile = state.profile;
  const adminRoleRecord = state.adminRoleRecord ?? null;
  const role = adminRoleRecord?.role ?? (profile.role as string) ?? "admin";
  const permissions = (adminRoleRecord?.permissions as string[]) ?? ["all"];

  return {
    ok: true,
    admin: {
      userId: state.userId,
      email: state.email ?? "",
      fullName: profile.full_name ?? state.email?.split("@")[0] ?? "Administrator",
      avatarUrl: profile.avatar_url ?? null,
      role: role as AdminUserContext["role"],
      permissions,
      isActive: true,
      profile,
    },
  };
}

interface ResolvedAdminState {
  status: "unauthenticated" | "inactive" | "forbidden" | "authorized";
  userId?: string;
  email?: string;
  profile?: ProfileRow | null;
  adminRoleRecord?: AdminRoleRow | null;
}

/**
 * Per-request memoized server-side administrator verification.
 * Deduplicates `getUser()` + `profiles` + `admin_roles` queries across
 * admin layouts, pages, and SSR-invoked Server Actions in the same request.
 */
const resolveCurrentAdminState = cache(async (): Promise<ResolvedAdminState> => {
  const user = await getCurrentAuthUser();
  if (!user) {
    return { status: "unauthenticated" };
  }

  try {
    const supabase = await createSupabaseServerClient();

    const [profileResult, adminRoleResult] = await Promise.all([
      supabase
        .from("profiles")
        .select("*")
        .eq("id", user.id)
        .maybeSingle<ProfileRow>(),
      supabase
        .from("admin_roles")
        .select("*")
        .eq("user_id", user.id)
        .eq("is_active", true)
        .maybeSingle<AdminRoleRow>(),
    ]);

    const profile = profileResult.error ? null : (profileResult.data ?? null);
    const adminRoleRecord = adminRoleResult.error
      ? null
      : (adminRoleResult.data ?? null);

    const isProfileActive = Boolean(
      !profileResult.error &&
        profile &&
        profile.is_active === true &&
        profile.account_status !== "suspended",
    );

    if (!isProfileActive || !profile) {
      return { status: "inactive", userId: user.id };
    }

    const isProfileAdmin = isAdminRole(profile.role);
    const isExplicitAdmin = Boolean(
      adminRoleRecord && adminRoleRecord.is_active === true,
    );

    if (!isProfileAdmin && !isExplicitAdmin) {
      return { status: "forbidden", userId: user.id, profile };
    }

    return {
      status: "authorized",
      userId: user.id,
      email: user.email ?? "",
      profile,
      adminRoleRecord,
    };
  } catch {
    return { status: "inactive", userId: user.id };
  }
});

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

  try {
    const supabase = await createSupabaseServerClient();

    // 1. Check user profile active status and platform role (Fail-Closed)
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("role, is_active, account_status")
      .eq("id", userId)
      .maybeSingle<Pick<ProfileRow, "role" | "is_active" | "account_status">>();

    const isProfileActive = Boolean(
      !profileError &&
        profile &&
        profile.is_active === true &&
        profile.account_status !== "suspended",
    );

    if (!isProfileActive || !profile) {
      return false;
    }

    if (isAdminRole(profile.role)) {
      return true;
    }

    // 2. Check explicit admin_roles table (only for active profiles)
    const { data: adminRecord, error: adminRecordError } = await supabase
      .from("admin_roles")
      .select("id, is_active")
      .eq("user_id", userId)
      .eq("is_active", true)
      .maybeSingle<{ id: string; is_active: boolean }>();

    if (!adminRecordError && adminRecord && adminRecord.is_active === true) {
      return true;
    }

    return false;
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
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut();
    return redirect({
      href: `${ROUTES.auth.login}?error=account_deactivated`,
      locale,
    });
  }

  if (state.status !== "authorized" || !state.userId || !state.profile) {
    // Unauthorized access: redirect to Customer Dashboard with notice
    return redirect({
      href: `${ROUTES.customer.root}?error=admin_access_denied`,
      locale,
    });
  }

  const profile = state.profile;
  const adminRoleRecord = state.adminRoleRecord ?? null;
  const role = adminRoleRecord?.role ?? (profile.role as string) ?? "admin";
  const permissions = (adminRoleRecord?.permissions as string[]) ?? ["all"];

  return {
    userId: state.userId,
    email: state.email ?? "",
    fullName: profile.full_name ?? state.email?.split("@")[0] ?? "Administrator",
    avatarUrl: profile.avatar_url ?? null,
    role: role as AdminUserContext["role"],
    permissions,
    isActive: true,
    profile,
  };
}
