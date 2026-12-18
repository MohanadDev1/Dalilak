import { createServerClient } from "@supabase/ssr";
import type { User } from "@supabase/supabase-js";
import { type NextRequest, NextResponse } from "next/server";

import { ROUTES } from "@/lib/constants";
import { getSupabasePublicConfig, isSupabaseConfigured } from "@/lib/env";
import {
  DALILAK_SESSION_COOKIE,
  isLaravelAuthMiddlewareEnabled,
  validateLaravelMiddlewareSession,
} from "@/lib/laravel/middleware-session";
import {
  extractLocaleAndPath,
  type MiddlewareAuthProfile,
  type MiddlewareSessionResult,
} from "@/lib/supabase/middleware";
import type { Database } from "@/types";

/**
 * Checks whether a normalized pathname without locale prefix targets an administrative route.
 */
export function isAdminPath(pathnameWithoutLocale: string): boolean {
  return (
    pathnameWithoutLocale === ROUTES.admin.root ||
    pathnameWithoutLocale === "/admin" ||
    pathnameWithoutLocale.startsWith("/admin/")
  );
}

/**
 * Copies cookies from a source `NextResponse` to a target `NextResponse` to preserve sessions.
 */
function copyCookies(source: NextResponse, target: NextResponse): void {
  source.cookies.getAll().forEach((cookie) => {
    target.cookies.set(cookie);
  });
}

/**
 * Middleware proxy handler that validates administrator authorization for protected admin paths.
 *
 * Security:
 * - Verifies caller holds an active administrator role via Supabase Auth & profiles table.
 * - Redirects unauthenticated visitors to localized login with redirect query.
 * - Redirects authenticated non-administrators away to their customer workspace.
 * - Never trusts client-side metadata or URL manipulation.
 */
export async function handleAdminProxy(
  request: NextRequest,
  i18nResponse: NextResponse,
  sessionContext?: Pick<
    MiddlewareSessionResult,
    "user" | "profile" | "adminRoles" | "supabase" | "sessionChecked"
  >,
): Promise<NextResponse> {
  // Never overwrite an earlier redirect (e.g. `?error=account_deactivated` or locale redirect)
  if (i18nResponse.headers.has("location")) {
    return i18nResponse;
  }

  const { locale, pathnameWithoutLocale } = extractLocaleAndPath(
    request.nextUrl.pathname,
  );

  // If not targeting an admin route, pass through the existing response
  if (!isAdminPath(pathnameWithoutLocale)) {
    return i18nResponse;
  }

  const laravelAuthMode = isLaravelAuthMiddlewareEnabled();

  // If neither Laravel auth adapter nor Supabase is configured yet
  if (!laravelAuthMode && !isSupabaseConfigured()) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = `/${locale}${ROUTES.auth.login}`;
    loginUrl.search = "";
    loginUrl.searchParams.set("next", pathnameWithoutLocale);
    loginUrl.searchParams.set("reason", "admin_access");

    const redirectResponse = NextResponse.redirect(loginUrl);
    copyCookies(i18nResponse, redirectResponse);
    return redirectResponse;
  }

  let supabase = sessionContext?.supabase ?? null;
  let user: User | null = null;
  let profile: MiddlewareAuthProfile | null = null;
  let profileQueryFailed = false;
  let prefetchedAdminRoles: Array<{ id: string; is_active: boolean }> | null =
    null;

  if (sessionContext?.sessionChecked) {
    // Fast path: reuse the already-verified session state (including guest zero-cookie check)
    // from `updateSessionAndEnforceAuth` (eliminates duplicate upstream lookups).
    user = sessionContext.user;
    profile = sessionContext.profile;
    prefetchedAdminRoles = Array.isArray(sessionContext.adminRoles)
      ? sessionContext.adminRoles
      : null;
  } else if (laravelAuthMode) {
    const laravelSession = await validateLaravelMiddlewareSession(
      request,
      i18nResponse,
      locale,
    );
    if (laravelSession.deactivated) {
      const loginUrl = request.nextUrl.clone();
      loginUrl.pathname = `/${locale}${ROUTES.auth.login}`;
      loginUrl.search = "";
      loginUrl.searchParams.set("error", "account_deactivated");

      const redirectResponse = NextResponse.redirect(loginUrl);
      copyCookies(i18nResponse, redirectResponse);
      return redirectResponse;
    }
    user = laravelSession.user;
    profile = laravelSession.profile;
    prefetchedAdminRoles = laravelSession.adminRoles;
  } else {
    const { url, anonKey } = getSupabasePublicConfig();

    supabase = createServerClient<Database>(url, anonKey, {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => {
            request.cookies.set(name, value);
          });
          cookiesToSet.forEach(({ name, value, options }) => {
            i18nResponse.cookies.set(name, value, {
              ...options,
              sameSite: options?.sameSite ?? "lax",
              secure: options?.secure ?? process.env.NODE_ENV === "production",
              path: options?.path ?? "/",
            });
          });
        },
      },
    });

    const {
      data: { user: fetchedUser },
      error: authError,
    } = await supabase.auth.getUser();

    if (!authError && fetchedUser) {
      user = fetchedUser;
      const profileResult = await supabase
        .from("profiles")
        .select("role, is_active, account_status")
        .eq("id", fetchedUser.id)
        .maybeSingle<MiddlewareAuthProfile>();

      profileQueryFailed = Boolean(profileResult.error);
      profile = profileResult.error ? null : profileResult.data;
    }
  }

  // 1. Verify user authentication
  if (!user) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = `/${locale}${ROUTES.auth.login}`;
    loginUrl.search = "";
    loginUrl.searchParams.set("next", pathnameWithoutLocale);
    loginUrl.searchParams.set("reason", "admin_access");

    const redirectResponse = NextResponse.redirect(loginUrl);
    copyCookies(i18nResponse, redirectResponse);
    return redirectResponse;
  }

  // 2. Fail-Closed active profile enforcement: missing profile, query error,
  // `is_active !== true`, or suspended status immediately revokes the session.
  const isProfileActive = Boolean(
    !profileQueryFailed &&
      profile &&
      profile.is_active === true &&
      profile.account_status !== "suspended",
  );

  if (!isProfileActive) {
    if (laravelAuthMode) {
      i18nResponse.cookies.set(DALILAK_SESSION_COOKIE, "", {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: 0,
      });
    } else if (supabase) {
      await supabase.auth.signOut();
    }
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = `/${locale}${ROUTES.auth.login}`;
    loginUrl.search = "";
    loginUrl.searchParams.set("error", "account_deactivated");

    const redirectResponse = NextResponse.redirect(loginUrl);
    copyCookies(i18nResponse, redirectResponse);
    return redirectResponse;
  }

  // 3. Validate administrator role without allowing a deactivated explicit
  // `admin_roles` row to fall back to legacy `profiles.role === "admin"`.
  let adminRoles: Array<{ id: string; is_active: boolean }> = [];
  if (Array.isArray(prefetchedAdminRoles)) {
    adminRoles = prefetchedAdminRoles;
  } else if (
    sessionContext?.sessionChecked &&
    Array.isArray(sessionContext.adminRoles)
  ) {
    adminRoles = sessionContext.adminRoles;
  } else if (!laravelAuthMode && supabase) {
    const adminRoleResult = await supabase
      .from("admin_roles")
      .select("id, is_active")
      .eq("user_id", user.id)
      .limit(10)
      .returns<Array<{ id: string; is_active: boolean }>>();

    adminRoles = adminRoleResult.error ? [] : (adminRoleResult.data ?? []);
  }
  const hasAnyExplicitAdminRow = adminRoles.length > 0;
  const isExplicitAdmin = adminRoles.some((row) => row.is_active === true);
  const isLegacyProfileAdmin = !hasAnyExplicitAdminRow && profile?.role === "admin";

  if (!isExplicitAdmin && !isLegacyProfileAdmin) {
    // Active authenticated user is not an administrator: redirect to customer dashboard
    const customerUrl = request.nextUrl.clone();
    customerUrl.pathname = `/${locale}${ROUTES.customer.root}`;
    customerUrl.search = "";
    customerUrl.searchParams.set("error", "admin_access_denied");

    const redirectResponse = NextResponse.redirect(customerUrl);
    copyCookies(i18nResponse, redirectResponse);
    return redirectResponse;
  }

  return i18nResponse;
}

/**
 * Standalone proxy entrypoint for request proxying and administration edge validation.
 */
export async function proxy(
  request: NextRequest,
  response?: NextResponse,
): Promise<NextResponse> {
  const baseResponse = response ?? NextResponse.next();
  return handleAdminProxy(request, baseResponse);
}

export default proxy;
