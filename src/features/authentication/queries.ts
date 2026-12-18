import { cache } from "react";
import type { User } from "@supabase/supabase-js";
import { getTranslations } from "next-intl/server";

import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import { isLaravelAuthAdapterEnabled, isSupabaseConfigured } from "@/lib/env";
import { redirect } from "@/lib/i18n/navigation";
import {
  clearAllLaravelAuthCookies,
  fetchLaravelSession,
  getLaravelRecoveryToken,
  getLaravelSessionToken,
  type LaravelSessionPayload,
  toCompatAuthUser,
} from "@/lib/laravel/auth-session";
import {
  createSupabaseServerClient,
  resolveAuthRedirectReason,
  sanitizeRedirectPath,
} from "@/lib/supabase";
import type {
  Locale,
  PlatformRole,
  ProfileRow,
  ProviderProfileRow,
} from "@/types";
import type { AuthenticatedAccountContext } from "./types";

type LaravelSessionLookup =
  | { status: "guest" }
  | { status: "deactivated" }
  | { status: "active"; session: LaravelSessionPayload };

/**
 * Memoized per-request Laravel session verification (`GET /api/v1/auth/session`).
 * Ensures cookie-less guests make zero upstream calls and every active request
 * verifies the HttpOnly Sanctum token once across layouts, guards, and pages.
 */
const getLaravelSessionState = cache(async (): Promise<LaravelSessionLookup> => {
  const token = await getLaravelSessionToken();
  if (!token) {
    return { status: "guest" };
  }

  const res = await fetchLaravelSession(token);
  if (!res.ok) {
    if (res.status === 403 && res.error.code === "ACCOUNT_DEACTIVATED") {
      return { status: "deactivated" };
    }
    return { status: "guest" };
  }

  if (!res.data.isAccountActive || !res.data.profile) {
    return { status: "deactivated" };
  }

  return { status: "active", session: res.data };
});

/**
 * Checks whether the caller holds an active password recovery session.
 * In Laravel auth mode this checks the isolated `dalilak_recovery_session` cookie
 * (scoped strictly to `auth:reset-password`); in legacy mode it checks `getCurrentAuthUser()`.
 */
export async function hasActiveRecoverySession(): Promise<boolean> {
  if (isLaravelAuthAdapterEnabled()) {
    const recoveryToken = await getLaravelRecoveryToken();
    return Boolean(recoveryToken);
  }

  const user = await getCurrentAuthUser();
  return Boolean(user);
}

/**
 * Resolves the currently authenticated `User` on the server.
 * Memoized per HTTP request via `React.cache()`.
 *
 * SECURITY:
 * - Always cryptographically verifies the session with the configured auth backend
 *   (Laravel Sanctum API when `DALILAK_AUTH_ADAPTER_ENABLED=true`, or Supabase Auth).
 * - Never accepts or trusts client-provided user IDs.
 * - Never falls back silently between auth stores.
 */
export const getCurrentAuthUser = cache(async (): Promise<User | null> => {
  if (isLaravelAuthAdapterEnabled()) {
    const state = await getLaravelSessionState();
    return state.status === "active" ? toCompatAuthUser(state.session) : null;
  }

  if (!isSupabaseConfigured()) {
    return null;
  }

  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();

    if (error || !user) {
      return null;
    }

    return user;
  } catch {
    return null;
  }
});

/**
 * Resolves the authenticated user's unified account identity (`public.profiles`)
 * alongside their optional, separate provider status (`public.provider_profiles`).
 * Memoized per HTTP request via `React.cache()`.
 *
 * Business Rule:
 * Every authenticated user has a single account identity (`profiles`) and may
 * activate a professional provider profile (`provider_profiles`) later without
 * creating a second account.
 */
export const getAuthenticatedAccountContext = cache(
  async (): Promise<AuthenticatedAccountContext | null> => {
    if (isLaravelAuthAdapterEnabled()) {
      const state = await getLaravelSessionState();
      if (state.status !== "active") {
        return null;
      }

      const s = state.session;
      return {
        userId: s.userId,
        email: s.email,
        emailConfirmedAt: s.emailConfirmedAt,
        profile: s.profile,
        providerProfile: s.providerProfile,
        hasProviderProfile: s.hasProviderProfile,
        canActivateProviderProfile: s.canActivateProviderProfile,
        isAccountActive: s.isAccountActive,
        isAdmin: s.isAdmin,
        effectiveRole: s.effectiveRole,
      };
    }

    const user = await getCurrentAuthUser();
    if (!user) {
      return null;
    }

    const supabase = await createSupabaseServerClient();

    const [profileResponse, providerResponse, adminRoleResponse] =
      await Promise.all([
        supabase
          .from("profiles")
          .select("*")
          .eq("id", user.id)
          .maybeSingle<ProfileRow>(),
        supabase
          .from("provider_profiles")
          .select("*")
          .eq("user_id", user.id)
          .maybeSingle<ProviderProfileRow>(),
        supabase
          .from("admin_roles")
          .select("id, is_active")
          .eq("user_id", user.id)
          .eq("is_active", true)
          .limit(10)
          .returns<Array<{ id: string; is_active: boolean }>>(),
      ]);

    const profile = profileResponse.error ? null : (profileResponse.data ?? null);
    const providerProfile = providerResponse.error
      ? null
      : (providerResponse.data ?? null);
    const isAccountActive = Boolean(
      !profileResponse.error &&
        profile &&
        profile.is_active === true &&
        profile.account_status !== "suspended",
    );
    const hasExplicitActiveAdminRole = Boolean(
      !adminRoleResponse.error &&
        Array.isArray(adminRoleResponse.data) &&
        adminRoleResponse.data.some((row) => row.is_active === true),
    );
    const isAdmin = Boolean(
      isAccountActive &&
        (profile?.role === "admin" || hasExplicitActiveAdminRole),
    );
    const effectiveRole: PlatformRole = isAdmin
      ? "admin"
      : (profile?.role ?? "user");

    return {
      userId: user.id,
      email: user.email ?? "",
      emailConfirmedAt: user.email_confirmed_at ?? null,
      profile,
      providerProfile,
      hasProviderProfile: Boolean(providerProfile),
      canActivateProviderProfile: !providerProfile && isAccountActive,
      isAccountActive,
      isAdmin,
      effectiveRole,
    };
  },
);

/**
 * Server Component / Layout authentication guard.
 * Enforces an active authenticated session on the server and redirects
 * unauthenticated or expired sessions to `/[locale]/login`.
 */
export async function requireAuthenticatedUser(
  locale: Locale = DEFAULT_LOCALE,
  redirectToPath?: string,
): Promise<AuthenticatedAccountContext> {
  if (isLaravelAuthAdapterEnabled()) {
    const state = await getLaravelSessionState();
    if (state.status === "deactivated") {
      try {
        await clearAllLaravelAuthCookies();
      } catch {
        // Middleware clears cookies on response; Server Component render cannot mutate cookies directly
      }
      return redirect({
        href: `${ROUTES.auth.login}?error=account_deactivated`,
        locale,
      });
    }
  }

  const context = await getAuthenticatedAccountContext();

  if (!context) {
    const sanitizedNext = redirectToPath
      ? sanitizeRedirectPath(redirectToPath)
      : "";
    const pathnameOnly = sanitizedNext.split("?")[0] || "";
    const reason = pathnameOnly
      ? resolveAuthRedirectReason(pathnameOnly)
      : "auth_required";
    const queryString = sanitizedNext
      ? `?next=${encodeURIComponent(sanitizedNext)}&reason=${reason}`
      : `?reason=${reason}`;
    return redirect({
      href: `${ROUTES.auth.login}${queryString}`,
      locale,
    });
  }

  // Fail-Closed: missing profile, query error, `is_active !== true`, or suspended status
  // immediately invalidates the session and redirects to login.
  if (!context.isAccountActive) {
    if (isSupabaseConfigured()) {
      const supabase = await createSupabaseServerClient();
      await supabase.auth.signOut();
    }

    return redirect({
      href: `${ROUTES.auth.login}?error=account_deactivated`,
      locale,
    });
  }

  return context;
}

/**
 * Server-side authorization guard verifying that the authenticated user holds
 * one of the required platform roles (`user`, `moderator`, `admin`) from the
 * RLS-protected `public.profiles` table.
 */
export async function requirePlatformRole(
  allowedRoles: readonly PlatformRole[],
  locale: Locale = DEFAULT_LOCALE,
): Promise<AuthenticatedAccountContext> {
  const context = await requireAuthenticatedUser(locale);
  const currentRole: PlatformRole = context.effectiveRole;

  if (!allowedRoles.includes(currentRole)) {
    return redirect({
      href: `${ROUTES.customer.root}?error=admin_access_denied`,
      locale,
    });
  }

  return context;
}

export type ActiveActionUserResult =
  | { ok: true; user: User }
  | {
      ok: false;
      reason: "unauthorized" | "suspended";
      suspendedMessage?: string;
    };

/**
 * Verifies both valid Supabase session (`getUser()`) AND active non-suspended
 * account status (`public.profiles.is_active`) before executing restricted
 * marketplace Server Actions. Strictly Fail-Closed on missing profiles or query errors.
 */
export async function requireActiveActionUser(
  locale: Locale = DEFAULT_LOCALE,
): Promise<ActiveActionUserResult> {
  if (isLaravelAuthAdapterEnabled()) {
    const state = await getLaravelSessionState();
    if (state.status === "guest") {
      return { ok: false, reason: "unauthorized" };
    }
    if (state.status === "deactivated") {
      await clearAllLaravelAuthCookies().catch(() => undefined);
      const tAuth = await getTranslations({
        locale,
        namespace: "Authentication",
      });
      return {
        ok: false,
        reason: "suspended",
        suspendedMessage: tAuth("errors.accountDeactivated"),
      };
    }

    return { ok: true, user: toCompatAuthUser(state.session) };
  }

  const user = await getCurrentAuthUser();
  if (!user) {
    return { ok: false, reason: "unauthorized" };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("is_active, account_status")
      .eq("id", user.id)
      .maybeSingle<Pick<ProfileRow, "is_active" | "account_status">>();

    const isAccountActive = Boolean(
      !profileError &&
        profile &&
        profile.is_active === true &&
        profile.account_status !== "suspended",
    );

    if (!isAccountActive) {
      const tAuth = await getTranslations({
        locale,
        namespace: "Authentication",
      });
      return {
        ok: false,
        reason: "suspended",
        suspendedMessage: tAuth("errors.accountDeactivated"),
      };
    }

    return { ok: true, user };
  } catch {
    const tAuth = await getTranslations({
      locale,
      namespace: "Authentication",
    });
    return {
      ok: false,
      reason: "suspended",
      suspendedMessage: tAuth("errors.accountDeactivated"),
    };
  }
}

/**
 * Convenience guard for Server Actions returning `ActionResult<T>` that rejects
 * unauthenticated callers (`unauthorizedCode`) and suspended accounts (`ACCOUNT_SUSPENDED`).
 */
export async function resolveActiveMutationUser(
  locale: Locale,
  unauthorizedCode: string,
  unauthorizedMessage: string,
): Promise<
  | { ok: true; user: User }
  | { ok: false; result: { success: false; error: { code: string; message: string } } }
> {
  const authCheck = await requireActiveActionUser(locale);
  if (!authCheck.ok) {
    return {
      ok: false,
      result: {
        success: false,
        error:
          authCheck.reason === "suspended"
            ? {
                code: "ACCOUNT_SUSPENDED",
                message: authCheck.suspendedMessage ?? unauthorizedMessage,
              }
            : {
                code: unauthorizedCode,
                message: unauthorizedMessage,
              },
      },
    };
  }

  return { ok: true, user: authCheck.user };
}
