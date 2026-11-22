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

/**
 * Sanitizes a post-login redirect path to prevent open-redirect vulnerabilities.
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
    trimmed.includes("://")
  ) {
    return fallback;
  }

  const { pathnameWithoutLocale } = extractLocaleAndPath(trimmed);
  if (isGuestOnlyAuthRoutePath(pathnameWithoutLocale)) {
    return fallback;
  }

  return pathnameWithoutLocale;
}

function copyCookies(source: NextResponse, target: NextResponse): void {
  source.cookies.getAll().forEach((cookie) => {
    target.cookies.set(cookie);
  });
}

/**
 * Refreshes the user's Supabase Auth session via `@supabase/ssr`, handles expired sessions,
 * and enforces protected / guest-only route boundaries while preserving `next-intl` routing.
 */
export async function updateSessionAndEnforceAuth(
  request: NextRequest,
  i18nResponse: NextResponse,
): Promise<NextResponse> {
  const { locale, pathnameWithoutLocale } = extractLocaleAndPath(
    request.nextUrl.pathname,
  );

  let authenticatedUser: User | null = null;

  if (isSupabaseConfigured()) {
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

    // Always use `getUser()` on the server to validate the JWT with Supabase Auth
    // and automatically refresh expired tokens.
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();

    if (!error && user) {
      authenticatedUser = user;

      // Enforce active account state for protected and auth-entry routes:
      // suspended users cannot continue using an existing session cookie.
      if (
        isProtectedRoutePath(pathnameWithoutLocale) ||
        isGuestOnlyAuthRoutePath(pathnameWithoutLocale)
      ) {
        const { data: profile } = await supabase
          .from("profiles")
          .select("is_active")
          .eq("id", user.id)
          .maybeSingle<Pick<ProfileRow, "is_active">>();

        if (profile && !profile.is_active) {
          await supabase.auth.signOut();
          authenticatedUser = null;

          if (isProtectedRoutePath(pathnameWithoutLocale)) {
            const loginUrl = request.nextUrl.clone();
            loginUrl.pathname = `/${locale}${ROUTES.auth.login}`;
            loginUrl.search = "";
            loginUrl.searchParams.set("error", "account_deactivated");

            const redirectResponse = NextResponse.redirect(loginUrl);
            copyCookies(i18nResponse, redirectResponse);
            return redirectResponse;
          }
        }
      }
    }
  }

  // 1. Protect authenticated routes: redirect unauthenticated visitors to localized login
  if (isProtectedRoutePath(pathnameWithoutLocale) && !authenticatedUser) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = `/${locale}${ROUTES.auth.login}`;
    loginUrl.search = "";
    loginUrl.searchParams.set("next", pathnameWithoutLocale);

    const redirectResponse = NextResponse.redirect(loginUrl);
    copyCookies(i18nResponse, redirectResponse);
    return redirectResponse;
  }

  // 2. Redirect already-authenticated users away from guest-only auth screens
  if (isGuestOnlyAuthRoutePath(pathnameWithoutLocale) && authenticatedUser) {
    const targetPath = sanitizeRedirectPath(
      request.nextUrl.searchParams.get("next"),
      ROUTES.customer.root,
    );
    const destinationUrl = request.nextUrl.clone();
    destinationUrl.pathname = `/${locale}${targetPath}`;
    destinationUrl.search = "";

    const redirectResponse = NextResponse.redirect(destinationUrl);
    copyCookies(i18nResponse, redirectResponse);
    return redirectResponse;
  }

  return i18nResponse;
}
