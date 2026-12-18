import { createServerClient } from "@supabase/ssr";
import type { User } from "@supabase/supabase-js";
import { type NextRequest, NextResponse } from "next/server";

import {
  DEFAULT_LOCALE,
  GUEST_ONLY_AUTH_ROUTES,
  PROTECTED_ROUTE_PREFIXES,
  ROUTES,
} from "@/lib/constants";
import { getSupabasePublicConfig, isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import {
  isLaravelAuthMiddlewareEnabled,
  validateLaravelMiddlewareSession,
} from "@/lib/laravel/middleware-session";
import type { Database, Locale, ProfileRow } from "@/types";

/**
 * Extracts the resolved locale ("ar" | "en") and the normalized route pathname
 * stripped of any leading locale prefix.
 */
export function extractLocaleAndPath(pathname: string): {
  locale: Locale;
  pathnameWithoutLocale: string;
} {
  const segments = pathname.split("/").filter(Boolean);
  const firstSegment = segments[0];

  if (firstSegment && isValidLocale(firstSegment)) {
    const remaining = segments.slice(1).join("/");
    return {
      locale: firstSegment,
      pathnameWithoutLocale: remaining ? `/${remaining}` : "/",
    };
  }

  return {
    locale: DEFAULT_LOCALE,
    pathnameWithoutLocale: pathname.startsWith("/") ? pathname : `/${pathname}`,
  };
}

/**
 * Checks whether a normalized path (without locale prefix) belongs to a protected workspace.
 */
export function isProtectedRoutePath(pathnameWithoutLocale: string): boolean {
  return PROTECTED_ROUTE_PREFIXES.some(
    (prefix) =>
      pathnameWithoutLocale === prefix ||
      pathnameWithoutLocale.startsWith(`${prefix}/`),
  );
}

/**
 * Checks whether a normalized path (without locale prefix) is a guest-only auth page.
 */
export function isGuestOnlyAuthRoutePath(
  pathnameWithoutLocale: string,
): boolean {
  return GUEST_ONLY_AUTH_ROUTES.some(
    (route) =>
      pathnameWithoutLocale === route ||
      pathnameWithoutLocale.startsWith(`${route}/`),
  );
}

export type AuthRedirectReason =
  | "request_service"
  | "favorite_provider"
  | "provider_action"
  | "admin_access"
  | "auth_required";

/**
 * Resolves a human-meaningful reason code explaining why an unauthenticated
 * visitor was redirected to the login page.
 */
export function resolveAuthRedirectReason(
  pathnameWithoutLocale: string,
): AuthRedirectReason {
  if (pathnameWithoutLocale.startsWith("/customer/requests/new")) {
    return "request_service";
  }
  if (pathnameWithoutLocale.startsWith("/customer/favorites")) {
    return "favorite_provider";
  }
  if (
    pathnameWithoutLocale.startsWith("/provider") ||
    pathnameWithoutLocale.startsWith("/workspace")
  ) {
    return "provider_action";
  }
  if (pathnameWithoutLocale.startsWith("/admin")) {
    return "admin_access";
  }
  return "auth_required";
}

/**
 * Sanitizes a post-login redirect path to prevent open-redirect vulnerabilities
 * and auth redirect loops while preserving internal query parameters (e.g. `?serviceId=...`).
 * Only internal relative paths starting with a single `/` are permitted.
 */
export function sanitizeRedirectPath(
  rawPath: string | null | undefined,
  fallback: string = ROUTES.customer.root,
): string {
  if (!rawPath) {
    return fallback;
  }

  const trimmed = rawPath.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\") ||
    trimmed.includes("://") ||
    /[\u0000-\u001f\u007f]/.test(trimmed)
  ) {
    return fallback;
  }

  const hashIndex = trimmed.indexOf("#");
  const withoutHash = hashIndex >= 0 ? trimmed.slice(0, hashIndex) : trimmed;
  const queryIndex = withoutHash.indexOf("?");
  const rawPathname =
    queryIndex >= 0 ? withoutHash.slice(0, queryIndex) : withoutHash;
  const rawSearch = queryIndex >= 0 ? withoutHash.slice(queryIndex) : "";

  if (
    !rawPathname.startsWith("/") ||
    rawPathname.startsWith("//") ||
    rawPathname.includes("://")
  ) {
    return fallback;
  }

  const { pathnameWithoutLocale } = extractLocaleAndPath(rawPathname);
  if (isGuestOnlyAuthRoutePath(pathnameWithoutLocale)) {
    return fallback;
  }

  return `${pathnameWithoutLocale}${rawSearch}`;
}

function copyCookies(source: NextResponse, target: NextResponse): void {
  source.cookies.getAll().forEach((cookie) => {
    target.cookies.set(cookie);
  });
}

export type MiddlewareAuthProfile = Pick<
  ProfileRow,
  "role" | "is_active" | "account_status"
>;

export interface MiddlewareAdminRoleRow {
  id: string;
  is_active: boolean;
}

export interface MiddlewareSessionResult {
  response: NextResponse;
  user: User | null;
  profile: MiddlewareAuthProfile | null;
  /** Pre-fetched on `/admin/*` paths in parallel with `profiles` to avoid a sequential round-trip. */
  adminRoles?: MiddlewareAdminRoleRow[] | null;
  supabase: ReturnType<typeof createServerClient<Database>> | null;
  /** True when `supabase.auth.getUser()` and `profiles` were already verified in middleware. */
  sessionChecked: boolean;
}

function isAdminRoutePath(pathnameWithoutLocale: string): boolean {
  return (
    pathnameWithoutLocale === ROUTES.admin.root ||
    pathnameWithoutLocale === "/admin" ||
    pathnameWithoutLocale.startsWith("/admin/")
  );
}

function hasSupabaseSessionCookie(request: NextRequest): boolean {
  return request.cookies.getAll().some((cookie) => cookie.name.startsWith("sb-"));
}

/**
 * Refreshes the user's Supabase Auth session via `@supabase/ssr`, handles expired sessions,
 * and enforces protected / guest-only route boundaries while preserving `next-intl` routing.
 * Returns the verified session context (`user`, `profile`, `supabase`) so downstream middleware
 * handlers (such as `handleAdminProxy`) reuse the same client and results without duplicating
 * `getUser()` or `profiles` lookups.
 */
export async function updateSessionAndEnforceAuth(
  request: NextRequest,
  i18nResponse: NextResponse,
): Promise<MiddlewareSessionResult> {
  const { locale, pathnameWithoutLocale } = extractLocaleAndPath(
    request.nextUrl.pathname,
  );

  let authenticatedUser: User | null = null;
  let verifiedProfile: MiddlewareAuthProfile | null = null;
  let verifiedAdminRoles: MiddlewareAdminRoleRow[] | null = null;
  let supabaseClient: ReturnType<typeof createServerClient<Database>> | null =
    null;
  let sessionChecked = false;

  if (isLaravelAuthMiddlewareEnabled()) {
    const laravelSession = await validateLaravelMiddlewareSession(
      request,
      i18nResponse,
      locale,
    );
    sessionChecked = laravelSession.sessionChecked;

    if (laravelSession.deactivated) {
      authenticatedUser = null;
      verifiedProfile = null;
      verifiedAdminRoles = null;

      const isAlreadyOnDeactivatedLogin =
        pathnameWithoutLocale === ROUTES.auth.login &&
        request.nextUrl.searchParams.get("error") === "account_deactivated";

      if (!isAlreadyOnDeactivatedLogin) {
        const loginUrl = request.nextUrl.clone();
        loginUrl.pathname = `/${locale}${ROUTES.auth.login}`;
        loginUrl.search = "";
        loginUrl.searchParams.set("error", "account_deactivated");

        const redirectResponse = NextResponse.redirect(loginUrl);
        copyCookies(i18nResponse, redirectResponse);
        return {
          response: redirectResponse,
          user: null,
          profile: null,
          adminRoles: null,
          supabase: null,
          sessionChecked,
        };
      }
    } else {
      authenticatedUser = laravelSession.user;
      verifiedProfile = laravelSession.profile;
      verifiedAdminRoles = laravelSession.adminRoles;
    }
  } else if (isSupabaseConfigured()) {
    if (!hasSupabaseSessionCookie(request)) {
      sessionChecked = true;
    } else {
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
                secure:
                  options?.secure ?? process.env.NODE_ENV === "production",
                path: options?.path ?? "/",
              });
            });
          },
        },
      });
      supabaseClient = supabase;

      // Always use `getUser()` on the server to validate the JWT with Supabase Auth
      // and automatically refresh expired tokens.
      const {
        data: { user },
        error,
      } = await supabase.auth.getUser();
      sessionChecked = true;

      if (!error && user) {
        const shouldPrefetchAdminRoles = isAdminRoutePath(pathnameWithoutLocale);

        // Fail-Closed active account enforcement across ALL routes (public, protected,
        // guest-only auth, and password recovery): any missing profile, query error,
        // `is_active !== true`, or `account_status === "suspended"` immediately revokes
        // the session cookie and redirects to login with `?error=account_deactivated`.
        // On `/admin/*` paths, `admin_roles` is fetched in parallel with `profiles`
        // to eliminate a sequential round-trip in `handleAdminProxy`.
        const [
          { data: profile, error: profileError },
          adminRoleRes,
        ] = await Promise.all([
          supabase
            .from("profiles")
            .select("role, is_active, account_status")
            .eq("id", user.id)
            .maybeSingle<MiddlewareAuthProfile>(),
          shouldPrefetchAdminRoles
            ? supabase
                .from("admin_roles")
                .select("id, is_active")
                .eq("user_id", user.id)
                .limit(10)
                .returns<MiddlewareAdminRoleRow[]>()
            : Promise.resolve(null),
        ]);

        if (adminRoleRes) {
          verifiedAdminRoles = adminRoleRes.error
            ? []
            : (adminRoleRes.data ?? []);
        }

        const isAccountActive = Boolean(
          !profileError &&
            profile &&
            profile.is_active === true &&
            profile.account_status !== "suspended",
        );

        if (!isAccountActive) {
          await supabase.auth.signOut();
          authenticatedUser = null;
          verifiedProfile = null;
          verifiedAdminRoles = null;

          const isAlreadyOnDeactivatedLogin =
            pathnameWithoutLocale === ROUTES.auth.login &&
            request.nextUrl.searchParams.get("error") === "account_deactivated";

          if (!isAlreadyOnDeactivatedLogin) {
            const loginUrl = request.nextUrl.clone();
            loginUrl.pathname = `/${locale}${ROUTES.auth.login}`;
            loginUrl.search = "";
            loginUrl.searchParams.set("error", "account_deactivated");

            const redirectResponse = NextResponse.redirect(loginUrl);
            copyCookies(i18nResponse, redirectResponse);
            return {
              response: redirectResponse,
              user: null,
              profile: null,
              adminRoles: null,
              supabase: supabaseClient,
              sessionChecked,
            };
          }
        } else {
          authenticatedUser = user;
          verifiedProfile = profile;
        }
      }
    }
  }

  // 1. Protect authenticated routes: redirect unauthenticated visitors to localized login
  //    while preserving query parameters (e.g. `?serviceId=...`) and explaining why login is needed.
  if (isProtectedRoutePath(pathnameWithoutLocale) && !authenticatedUser) {
    const targetWithQuery = `${pathnameWithoutLocale}${request.nextUrl.search}`;
    const reason = resolveAuthRedirectReason(pathnameWithoutLocale);
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = `/${locale}${ROUTES.auth.login}`;
    loginUrl.search = "";
    loginUrl.searchParams.set("next", targetWithQuery);
    loginUrl.searchParams.set("reason", reason);

    const redirectResponse = NextResponse.redirect(loginUrl);
    copyCookies(i18nResponse, redirectResponse);
    return {
      response: redirectResponse,
      user: null,
      profile: null,
      adminRoles: null,
      supabase: supabaseClient,
      sessionChecked,
    };
  }

  // 2. Redirect already-authenticated users away from guest-only auth screens
  if (isGuestOnlyAuthRoutePath(pathnameWithoutLocale) && authenticatedUser) {
    const targetPath = sanitizeRedirectPath(
      request.nextUrl.searchParams.get("next"),
      ROUTES.customer.root,
    );
    const queryIdx = targetPath.indexOf("?");
    const cleanPathname =
      queryIdx >= 0 ? targetPath.slice(0, queryIdx) : targetPath;
    const cleanSearch = queryIdx >= 0 ? targetPath.slice(queryIdx) : "";

    const destinationUrl = request.nextUrl.clone();
    destinationUrl.pathname = `/${locale}${cleanPathname}`;
    destinationUrl.search = cleanSearch;

    const redirectResponse = NextResponse.redirect(destinationUrl);
    copyCookies(i18nResponse, redirectResponse);
    return {
      response: redirectResponse,
      user: authenticatedUser,
      profile: verifiedProfile,
      adminRoles: verifiedAdminRoles,
      supabase: supabaseClient,
      sessionChecked,
    };
  }

  return {
    response: i18nResponse,
    user: authenticatedUser,
    profile: verifiedProfile,
    adminRoles: verifiedAdminRoles,
    supabase: supabaseClient,
    sessionChecked,
  };
}
