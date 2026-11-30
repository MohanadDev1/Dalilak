import type { EmailOtpType } from "@supabase/supabase-js";
import { type NextRequest, NextResponse } from "next/server";

import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import { isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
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
