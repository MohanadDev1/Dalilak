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
 * Server-side asynchronous verification of administrator authorization.
 * Checks both `public.profiles.role` and `public.admin_roles` table records.
 */
export async function checkUserIsAdmin(userId: string): Promise<boolean> {
  if (!userId) return false;

  try {
    const supabase = await createSupabaseServerClient();

    // 1. Check user profile role
    const { data: profile } = await supabase
      .from("profiles")
      .select("role, is_active")
      .eq("id", userId)
      .maybeSingle<ProfileRow>();

    if (profile && profile.is_active && isAdminRole(profile.role)) {
      return true;
    }

    // 2. Check explicit admin_roles table
    const { data: adminRecord } = await supabase
      .from("admin_roles")
      .select("id, is_active")
      .eq("user_id", userId)
      .eq("is_active", true)
      .maybeSingle<{ id: string; is_active: boolean }>();

    if (adminRecord && adminRecord.is_active) {
      return true;
    }

    return false;
  } catch {
    return false;
  }
}

/**
 * Server-side guard for admin layouts and routes.
 * Strictly verifies the authenticated user has an active admin role.
 * Redirects unauthorized visitors away from admin routes:
 * - Unauthenticated users -> `/[locale]/login?next=...`
 * - Authenticated non-admins -> `/[locale]/customer/dashboard?error=unauthorized_admin`
 */
export async function requireAdminUser(
  locale: Locale = DEFAULT_LOCALE,
  redirectToPath: string = "/admin/dashboard",
): Promise<AdminUserContext> {
  const user = await getCurrentAuthUser();

  if (!user) {
    const safeNext = encodeURIComponent(redirectToPath);
    return redirect({
      href: `${ROUTES.auth.login}?next=${safeNext}`,
      locale,
    });
  }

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

  const profile = profileResult.data ?? null;
  const adminRoleRecord = adminRoleResult.data ?? null;

  const isProfileActive = profile ? profile.is_active : true;
  const isProfileAdmin = profile ? isAdminRole(profile.role) : false;
  const isExplicitAdmin = Boolean(adminRoleRecord && adminRoleRecord.is_active);

  if (!isProfileActive || (!isProfileAdmin && !isExplicitAdmin)) {
    // Unauthorized access: redirect to Customer Dashboard with notice
    return redirect({
      href: `${ROUTES.customer.root}?error=unauthorized_admin`,
      locale,
    });
  }

  const role = adminRoleRecord?.role ?? (profile?.role as string) ?? "admin";
  const permissions = (adminRoleRecord?.permissions as string[]) ?? ["all"];

  return {
    userId: user.id,
    email: user.email ?? "",
    fullName: profile?.full_name ?? user.email?.split("@")[0] ?? "Administrator",
    avatarUrl: profile?.avatar_url ?? null,
    role: role as AdminUserContext["role"],
    permissions,
    isActive: isProfileActive,
    profile: profile ?? {
      id: user.id,
      full_name: user.email?.split("@")[0] ?? "Administrator",
      avatar_url: null,
      bio: null,
      city: null,
      area: null,
      phone: null,
      contact_email: null,
      is_phone_visible: false,
      is_email_visible: false,
      location_id: null,
      role: "admin",
      preferred_locale: locale,
      is_active: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    },
  };
}
