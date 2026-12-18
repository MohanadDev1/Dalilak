import type { EmailOtpType } from "@supabase/supabase-js";
import { type NextRequest, NextResponse } from "next/server";

import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import {
  isLaravelApiConfigured,
  isLaravelAuthAdapterEnabled,
  isSupabaseConfigured,
} from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import {
  buildAuthCookieOptions,
  DALILAK_RECOVERY_COOKIE,
  DALILAK_SESSION_COOKIE,
} from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
import {
  createSupabaseServerClient,
  sanitizeRedirectPath,
} from "@/lib/supabase";
import type { ProfileRow } from "@/types";

const VALID_OTP_TYPES = new Set<EmailOtpType>([
  "signup",
  "invite",
  "magiclink",
  "recovery",
  "email_change",
  "email",
]);

function isEmailOtpType(value: string | null): value is EmailOtpType {
  return Boolean(value && VALID_OTP_TYPES.has(value as EmailOtpType));
}

/**
 * Resolves the trusted redirect origin (`SEC-08`).
 * In production, locks redirects strictly to `NEXT_PUBLIC_SITE_URL` when
 * configured so forged `Host`/`X-Forwarded-Host` headers cannot influence
 * post-callback redirects. Falls back to `request.nextUrl.origin` in local dev.
 */
function resolveTrustedOrigin(request: NextRequest): string {
  if (process.env.NODE_ENV === "production") {
    const rawConfiguredUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim();
    if (rawConfiguredUrl) {
      try {
        const parsed = new URL(rawConfiguredUrl);
        if (parsed.protocol === "https:" || parsed.protocol === "http:") {
          return parsed.origin;
        }
      } catch {
        // Ignore malformed env value and fall back to request origin
      }
    }
  }
  return request.nextUrl.origin;
}

/**
 * Auth callback route handler (`/[locale]/auth/callback`).
 * Exchanges PKCE `code` or verifies `token_hash` from email verification and
 * password recovery links, sets secure session cookies, and redirects safely.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ locale: string }> },
) {
  const { locale: rawLocale } = await context.params;
  const locale = isValidLocale(rawLocale) ? rawLocale : DEFAULT_LOCALE;

  const { searchParams } = request.nextUrl;
  const origin = resolveTrustedOrigin(request);
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const otpType = searchParams.get("type");
  const nextParam = searchParams.get("next");

  const defaultDestination =
    otpType === "recovery" ? ROUTES.auth.resetPassword : ROUTES.customer.root;
  const safeNextPath = sanitizeRedirectPath(nextParam, defaultDestination);

  if (isLaravelAuthAdapterEnabled()) {
    const callbackToken = code ?? tokenHash;
    if (!isLaravelApiConfigured() || !callbackToken) {
      return NextResponse.redirect(
        new URL(`/${locale}${ROUTES.auth.login}?error=callback_failed`, origin),
      );
    }

    const mappedType =
      otpType === "signup" ||
      otpType === "recovery" ||
      otpType === "magiclink" ||
      otpType === "email_change"
        ? otpType
        : undefined;

    const exchanged = await laravelFetch<{
      mode: string;
      token?: string;
      recoveryToken?: string;
      expiresAt?: string | null;
    }>("/api/v1/auth/callback/exchange", {
      method: "POST",
      locale,
      body: {
        token: callbackToken,
        ...(mappedType ? { type: mappedType } : {}),
        deviceName: "web-bff",
      },
    });

    if (!exchanged.ok) {
      const errorQuery =
        exchanged.status === 403 &&
        exchanged.error.code === "ACCOUNT_DEACTIVATED"
          ? "account_deactivated"
          : "callback_failed";

      const failResponse = NextResponse.redirect(
        new URL(
          `/${locale}${ROUTES.auth.login}?error=${errorQuery}`,
          origin,
        ),
      );
      failResponse.cookies.set(
        DALILAK_SESSION_COOKIE,
        "",
        buildAuthCookieOptions(0),
      );
      failResponse.cookies.set(
        DALILAK_RECOVERY_COOKIE,
        "",
        buildAuthCookieOptions(0),
      );
      return failResponse;
    }

    const computeAge = (
      expiresAtIso: string | null | undefined,
      fallback: number,
    ) => {
      if (!expiresAtIso) return fallback;
      const ms = Date.parse(expiresAtIso);
      if (!Number.isFinite(ms)) return fallback;
      const diff = Math.floor((ms - Date.now()) / 1000);
      return diff > 0 ? diff : fallback;
    };

    if (exchanged.data.mode === "recovery" && exchanged.data.recoveryToken) {
      const response = NextResponse.redirect(
        new URL(`/${locale}${ROUTES.auth.resetPassword}`, origin),
      );
      response.cookies.set(
        DALILAK_SESSION_COOKIE,
        "",
        buildAuthCookieOptions(0),
      );
      response.cookies.set(
        DALILAK_RECOVERY_COOKIE,
        exchanged.data.recoveryToken,
        buildAuthCookieOptions(computeAge(exchanged.data.expiresAt, 15 * 60)),
      );
      return response;
    }

    if (!exchanged.data.token) {
      return NextResponse.redirect(
        new URL(`/${locale}${ROUTES.auth.login}?error=callback_failed`, origin),
      );
    }

    const response = NextResponse.redirect(
      new URL(`/${locale}${safeNextPath}`, origin),
    );
    response.cookies.set(
      DALILAK_RECOVERY_COOKIE,
      "",
      buildAuthCookieOptions(0),
    );
    response.cookies.set(
      DALILAK_SESSION_COOKIE,
      exchanged.data.token,
      buildAuthCookieOptions(
        computeAge(exchanged.data.expiresAt, 7 * 24 * 60 * 60),
      ),
    );
    return response;
  }

  if (!isSupabaseConfigured()) {
    return NextResponse.redirect(
      new URL(`/${locale}${ROUTES.auth.login}?error=callback_failed`, origin),
    );
  }

  const supabase = await createSupabaseServerClient();

  let authenticatedUserId: string | null = null;

  if (code) {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      authenticatedUserId =
        data.user?.id ?? (await supabase.auth.getUser()).data.user?.id ?? null;
    }
  } else if (tokenHash && isEmailOtpType(otpType)) {
    const { data, error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: otpType,
    });
    if (!error) {
      authenticatedUserId =
        data.user?.id ?? (await supabase.auth.getUser()).data.user?.id ?? null;
    }
  }

  if (!authenticatedUserId) {
    return NextResponse.redirect(
      new URL(`/${locale}${ROUTES.auth.login}?error=callback_failed`, origin),
    );
  }

  // Fail-Closed: verify the authenticated user holds an active, non-suspended profile
  // before completing any OAuth, email confirmation, magic-link, or recovery callback.
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("is_active, account_status")
    .eq("id", authenticatedUserId)
    .maybeSingle<Pick<ProfileRow, "is_active" | "account_status">>();

  const isAccountActive = Boolean(
    !profileError &&
      profile &&
      profile.is_active === true &&
      profile.account_status !== "suspended",
  );

  if (!isAccountActive) {
    await supabase.auth.signOut();
    return NextResponse.redirect(
      new URL(
        `/${locale}${ROUTES.auth.login}?error=account_deactivated`,
        origin,
      ),
    );
  }

  return NextResponse.redirect(new URL(`/${locale}${safeNextPath}`, origin));
}
