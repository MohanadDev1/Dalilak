import type { EmailOtpType } from "@supabase/supabase-js";
import { type NextRequest, NextResponse } from "next/server";

import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import { isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import {
  createSupabaseServerClient,
  sanitizeRedirectPath,
} from "@/lib/supabase";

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

  const { searchParams, origin } = request.nextUrl;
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

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return NextResponse.redirect(
        new URL(`/${locale}${safeNextPath}`, origin),
      );
    }
  } else if (tokenHash && isEmailOtpType(otpType)) {
    const { error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: otpType,
    });
    if (!error) {
      return NextResponse.redirect(
        new URL(`/${locale}${safeNextPath}`, origin),
      );
    }
  }

  return NextResponse.redirect(
    new URL(`/${locale}${ROUTES.auth.login}?error=callback_failed`, origin),
  );
}
