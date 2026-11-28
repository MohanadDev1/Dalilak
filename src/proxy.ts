import { createServerClient } from "@supabase/ssr";
import { type NextRequest, NextResponse } from "next/server";

import { ROUTES } from "@/lib/constants";
import { getSupabasePublicConfig, isSupabaseConfigured } from "@/lib/env";
import { extractLocaleAndPath } from "@/lib/supabase/middleware";
import type { Database, ProfileRow } from "@/types";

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

  // If Supabase is not configured yet (e.g. initial setup without env vars)
  if (!isSupabaseConfigured()) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = `/${locale}${ROUTES.auth.login}`;
    loginUrl.search = "";
    loginUrl.searchParams.set("next", pathnameWithoutLocale);
    loginUrl.searchParams.set("reason", "admin_access");

    const redirectResponse = NextResponse.redirect(loginUrl);
    copyCookies(i18nResponse, redirectResponse);
    return redirectResponse;
  }

  const { url, anonKey } = getSupabasePublicConfig();

  const supabase = createServerClient<Database>(url, anonKey, {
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

  // 1. Verify user authentication with Supabase Auth
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = `/${locale}${ROUTES.auth.login}`;
    loginUrl.search = "";
    loginUrl.searchParams.set("next", pathnameWithoutLocale);
    loginUrl.searchParams.set("reason", "admin_access");

    const redirectResponse = NextResponse.redirect(loginUrl);
    copyCookies(i18nResponse, redirectResponse);
    return redirectResponse;
  }

  // 2. Validate administrator role on the server
  const [profileResult, adminRoleResult] = await Promise.all([
    supabase
      .from("profiles")
      .select("role, is_active, account_status")
      .eq("id", user.id)
      .maybeSingle<Pick<ProfileRow, "role" | "is_active" | "account_status">>(),
    supabase
      .from("admin_roles")
      .select("id, is_active")
      .eq("user_id", user.id)
      .eq("is_active", true)
      .maybeSingle<{ id: string; is_active: boolean }>(),
  ]);

  const profile = profileResult.error ? null : profileResult.data;
  const adminRole = adminRoleResult.error ? null : adminRoleResult.data;

  // Fail-Closed: missing profile, query error, `is_active !== true`, or suspended status
  // immediately signs out the session and redirects to login with `?error=account_deactivated`.
  const isProfileActive = Boolean(
    !profileResult.error &&
      profile &&
      profile.is_active === true &&
      profile.account_status !== "suspended",
  );

  if (!isProfileActive) {
    await supabase.auth.signOut();
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = `/${locale}${ROUTES.auth.login}`;
    loginUrl.search = "";
    loginUrl.searchParams.set("error", "account_deactivated");

    const redirectResponse = NextResponse.redirect(loginUrl);
    copyCookies(i18nResponse, redirectResponse);
    return redirectResponse;
  }

  const isProfileAdmin = profile?.role === "admin";
  const isExplicitAdmin = Boolean(adminRole && adminRole.is_active === true);

  if (!isProfileAdmin && !isExplicitAdmin) {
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
