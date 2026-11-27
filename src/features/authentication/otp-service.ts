import crypto from "node:crypto";

import { sendDalilakOtpEmail, isOtpMailerConfigured } from "@/lib/email/otp-mailer";
import { getServerServiceRoleKey } from "@/lib/env";
import {
  createSupabaseAdminClient,
  isSupabaseAdminConfigured,
} from "@/lib/supabase/admin";
import type { Locale } from "@/types";
import {
  AUTH_ERROR_CODES,
  OTP_DEFAULT_EXPIRY_MINUTES,
  OTP_LENGTH,
  OTP_MAX_ATTEMPTS,
  OTP_RESEND_COOLDOWN_SECONDS,
} from "./constants";
import type { EmailOtpFlowMode } from "./types";

const OTP_HOURLY_SEND_LIMIT = 5;

interface AuthUserSummaryRow {
  user_id: string;
  email: string;
  email_confirmed_at: string | null;
}

interface EmailOtpChallengeRow {
  id: string;
  email: string;
  purpose: EmailOtpFlowMode;
  code_hash: string;
  salt: string;
  attempts: number;
  max_attempts: number;
  expires_at: string;
  consumed_at: string | null;
  created_at: string;
}

function getOtpHashSecret(): string {
  const customSecret = (process.env.OTP_HASH_SECRET ?? "").trim();
  if (customSecret.length >= 16) {
    return customSecret;
  }
  return getServerServiceRoleKey();
}

function computeOtpHash(
  salt: string,
  normalizedEmail: string,
  purpose: EmailOtpFlowMode,
  code: string,
): string {
  return crypto
    .createHmac("sha256", getOtpHashSecret())
    .update(`${salt}:${normalizedEmail}:${purpose}:${code}`)
    .digest("hex");
}

function constantTimeHashEqual(hashA: string, hashB: string): boolean {
  if (hashA.length !== hashB.length) {
    return false;
  }
  const bufA = Buffer.from(hashA, "hex");
  const bufB = Buffer.from(hashB, "hex");
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function generateFourDigitOtp(): string {
  return crypto.randomInt(0, 10 ** OTP_LENGTH).toString().padStart(OTP_LENGTH, "0");
}

export async function lookupAuthUserByEmail(
  email: string,
): Promise<AuthUserSummaryRow | null> {
  const admin = createSupabaseAdminClient();
  const normalizedEmail = email.trim().toLowerCase();
  const { data, error } = await admin.rpc("get_auth_user_for_otp", {
    p_email: normalizedEmail,
  });

  if (error || !Array.isArray(data) || data.length === 0) {
    return null;
  }

  return data[0] as AuthUserSummaryRow;
}

export type IssueOtpResult =
  | {
      ok: true;
      email: string;
      cooldownSeconds: number;
      expiryMinutes: number;
    }
  | {
      ok: false;
      code:
        | typeof AUTH_ERROR_CODES.USER_NOT_FOUND
        | typeof AUTH_ERROR_CODES.RATE_LIMITED
        | typeof AUTH_ERROR_CODES.OTP_SEND_FAILED
        | typeof AUTH_ERROR_CODES.SUPABASE_NOT_CONFIGURED;
    };

/**
 * Generates a cryptographically random 4-digit OTP, persists ONLY its salted
 * HMAC-SHA256 hash in the RLS-locked `public.email_otp_challenges` table,
 * enforces cooldown & hourly rate limits, and emails ONLY the 4-digit code.
 */
export async function issueAndSendFourDigitOtp(params: {
  email: string;
  purpose: EmailOtpFlowMode;
  locale: Locale;
  skipUserLookup?: boolean;
}): Promise<IssueOtpResult> {
  if (!isSupabaseAdminConfigured()) {
    return { ok: false, code: AUTH_ERROR_CODES.SUPABASE_NOT_CONFIGURED };
  }

  if (!isOtpMailerConfigured()) {
    console.error(
      "[Dalilak OTP] Mailer is not configured. Set SMTP_HOST/SMTP_USER/SMTP_PASS or RESEND_API_KEY in .env.local (and Vercel Environment Variables).",
    );
    return { ok: false, code: AUTH_ERROR_CODES.OTP_SEND_FAILED };
  }

  const normalizedEmail = params.email.trim().toLowerCase();
  const admin = createSupabaseAdminClient();

  if (!params.skipUserLookup) {
    const userSummary = await lookupAuthUserByEmail(normalizedEmail);
    if (!userSummary) {
      return { ok: false, code: AUTH_ERROR_CODES.USER_NOT_FOUND };
    }
  }

  const nowMs = Date.now();
  const oneHourAgoIso = new Date(nowMs - 60 * 60 * 1000).toISOString();

  // Check recent send cadence & hourly ceiling
  const { data: recentRows, error: recentError } = await admin
    .from("email_otp_challenges")
    .select("id, created_at, purpose")
    .eq("email", normalizedEmail)
    .gte("created_at", oneHourAgoIso)
    .order("created_at", { ascending: false })
    .limit(OTP_HOURLY_SEND_LIMIT + 1);

  if (recentError) {
    console.error("[Dalilak OTP] Failed querying recent challenges:", recentError.message);
    return { ok: false, code: AUTH_ERROR_CODES.OTP_SEND_FAILED };
  }

  const rows = (recentRows ?? []) as Array<{
    id: string;
    created_at: string;
    purpose: EmailOtpFlowMode;
  }>;

  if (rows.length >= OTP_HOURLY_SEND_LIMIT) {
    return { ok: false, code: AUTH_ERROR_CODES.RATE_LIMITED };
  }

  const latestSamePurpose = rows.find((r) => r.purpose === params.purpose);
  if (latestSamePurpose) {
    const elapsedSeconds =
      (nowMs - new Date(latestSamePurpose.created_at).getTime()) / 1000;
    if (elapsedSeconds < OTP_RESEND_COOLDOWN_SECONDS) {
      return { ok: false, code: AUTH_ERROR_CODES.RATE_LIMITED };
    }
  }

  // Invalidate any previously active unconsumed challenge for this email+purpose
  await admin
    .from("email_otp_challenges")
    .update({ consumed_at: new Date(nowMs).toISOString() })
    .eq("email", normalizedEmail)
    .eq("purpose", params.purpose)
    .is("consumed_at", null);

  const code = generateFourDigitOtp();
  const salt = crypto.randomBytes(16).toString("hex");
  const codeHash = computeOtpHash(salt, normalizedEmail, params.purpose, code);
  const expiresAtIso = new Date(
    nowMs + OTP_DEFAULT_EXPIRY_MINUTES * 60 * 1000,
  ).toISOString();

  const { data: inserted, error: insertError } = await admin
    .from("email_otp_challenges")
    .insert({
      email: normalizedEmail,
      purpose: params.purpose,
      code_hash: codeHash,
      salt,
      attempts: 0,
      max_attempts: OTP_MAX_ATTEMPTS,
      expires_at: expiresAtIso,
    })
    .select("id")
    .single<{ id: string }>();

  if (insertError || !inserted) {
    console.error("[Dalilak OTP] Failed storing challenge:", insertError?.message);
    return { ok: false, code: AUTH_ERROR_CODES.OTP_SEND_FAILED };
  }

  const mailResult = await sendDalilakOtpEmail({
    to: normalizedEmail,
    code,
    purpose: params.purpose,
    locale: params.locale,
    expiryMinutes: OTP_DEFAULT_EXPIRY_MINUTES,
  });

  if (!mailResult.ok) {
    // Roll back challenge so failed deliveries cannot linger or block retries
    await admin.from("email_otp_challenges").delete().eq("id", inserted.id);
    return { ok: false, code: AUTH_ERROR_CODES.OTP_SEND_FAILED };
  }

  return {
    ok: true,
    email: normalizedEmail,
    cooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
    expiryMinutes: OTP_DEFAULT_EXPIRY_MINUTES,
  };
}

export type VerifyFourDigitOtpResult =
  | {
      ok: true;
      userId: string;
      hashedToken: string;
    }
  | {
      ok: false;
      code:
        | typeof AUTH_ERROR_CODES.OTP_INVALID
        | typeof AUTH_ERROR_CODES.OTP_EXPIRED
        | typeof AUTH_ERROR_CODES.USER_NOT_FOUND
        | typeof AUTH_ERROR_CODES.SUPABASE_NOT_CONFIGURED
        | typeof AUTH_ERROR_CODES.UNKNOWN_AUTH_ERROR;
    };

/**
 * Verifies a 4-digit OTP challenge against `public.email_otp_challenges`
 * using constant-time HMAC comparison, enforces attempt limits & expiry,
 * atomically consumes the challenge, and issues a single-use server-side
 * Supabase Auth `token_hash` ready for SSR `supabase.auth.verifyOtp()`.
 */
export async function verifyFourDigitOtpChallenge(params: {
  email: string;
  code: string;
  purpose: EmailOtpFlowMode;
}): Promise<VerifyFourDigitOtpResult> {
  if (!isSupabaseAdminConfigured()) {
    return { ok: false, code: AUTH_ERROR_CODES.SUPABASE_NOT_CONFIGURED };
  }

  const normalizedEmail = params.email.trim().toLowerCase();
  const normalizedCode = params.code.trim();
  const admin = createSupabaseAdminClient();

  const { data: challenge, error: fetchError } = await admin
    .from("email_otp_challenges")
    .select("*")
    .eq("email", normalizedEmail)
    .eq("purpose", params.purpose)
    .is("consumed_at", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<EmailOtpChallengeRow>();

  if (fetchError || !challenge) {
    return { ok: false, code: AUTH_ERROR_CODES.OTP_INVALID };
  }

  const nowIso = new Date().toISOString();

  if (new Date(challenge.expires_at).getTime() <= Date.now()) {
    await admin
      .from("email_otp_challenges")
      .update({ consumed_at: nowIso })
      .eq("id", challenge.id);
    return { ok: false, code: AUTH_ERROR_CODES.OTP_EXPIRED };
  }

  if (challenge.attempts >= challenge.max_attempts) {
    await admin
      .from("email_otp_challenges")
      .update({ consumed_at: nowIso })
      .eq("id", challenge.id);
    return { ok: false, code: AUTH_ERROR_CODES.OTP_EXPIRED };
  }

  const expectedHash = computeOtpHash(
    challenge.salt,
    normalizedEmail,
    params.purpose,
    normalizedCode,
  );
  const isMatch = constantTimeHashEqual(expectedHash, challenge.code_hash);

  if (!isMatch) {
    const nextAttempts = challenge.attempts + 1;
    const isExhausted = nextAttempts >= challenge.max_attempts;
    await admin
      .from("email_otp_challenges")
      .update({
        attempts: nextAttempts,
        ...(isExhausted ? { consumed_at: nowIso } : {}),
      })
      .eq("id", challenge.id);

    return {
      ok: false,
      code: isExhausted
        ? AUTH_ERROR_CODES.OTP_EXPIRED
        : AUTH_ERROR_CODES.OTP_INVALID,
    };
  }

  // Atomically consume the challenge (guards against concurrent replay)
  const { data: consumedRow, error: consumeError } = await admin
    .from("email_otp_challenges")
    .update({ consumed_at: nowIso })
    .eq("id", challenge.id)
    .is("consumed_at", null)
    .select("id")
    .maybeSingle<{ id: string }>();

  if (consumeError || !consumedRow) {
    return { ok: false, code: AUTH_ERROR_CODES.OTP_EXPIRED };
  }

  const userSummary = await lookupAuthUserByEmail(normalizedEmail);
  if (!userSummary) {
    return { ok: false, code: AUTH_ERROR_CODES.USER_NOT_FOUND };
  }

  // Confirm email for unconfirmed signup accounts before issuing the live session
  if (!userSummary.email_confirmed_at) {
    const { error: confirmError } = await admin.auth.admin.updateUserById(
      userSummary.user_id,
      { email_confirm: true },
    );
    if (confirmError) {
      console.error("[Dalilak OTP] Failed confirming user email:", confirmError.message);
      return { ok: false, code: AUTH_ERROR_CODES.UNKNOWN_AUTH_ERROR };
    }
  }

  // Issue a server-only single-use verification token via Supabase Auth Admin API
  // so `supabase.auth.verifyOtp({ token_hash, type: 'magiclink' })` establishes
  // the genuine `@supabase/ssr` cookie session without ever leaving Dalilak.
  const { data: linkData, error: linkError } =
    await admin.auth.admin.generateLink({
      type: "magiclink",
      email: normalizedEmail,
    });

  const hashedToken = linkData?.properties?.hashed_token;
  if (linkError || !hashedToken) {
    console.error("[Dalilak OTP] Failed generating Supabase session token:", linkError?.message);
    return { ok: false, code: AUTH_ERROR_CODES.UNKNOWN_AUTH_ERROR };
  }

  return {
    ok: true,
    userId: userSummary.user_id,
    hashedToken,
  };
}
