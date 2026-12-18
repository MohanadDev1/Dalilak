"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";

import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import { serverSignOutAction } from "@/lib/auth/server-logout";
import { isOtpMailerConfigured } from "@/lib/email/otp-mailer";
import {
  isLaravelApiConfigured,
  isLaravelAuthAdapterEnabled,
  isSupabaseConfigured,
} from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import {
  clearAllLaravelAuthCookies,
  clearLaravelRecoveryCookie,
  clearLaravelSessionCookie,
  getLaravelRecoveryToken,
  getLaravelSessionToken,
  setLaravelRecoveryCookie,
  setLaravelSessionCookie,
} from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
import { checkRateLimit, extractClientIp } from "@/lib/security/rate-limit";
import {
  createSupabasePublicClient,
  createSupabaseServerClient,
  sanitizeRedirectPath,
} from "@/lib/supabase";
import {
  createSupabaseAdminClient,
  isSupabaseAdminConfigured,
} from "@/lib/supabase/admin";
import type { ActionResult, Locale, ProfileRow } from "@/types";
import {
  AUTH_ERROR_CODES,
  CURRENT_SERVICE_POLICY_VERSION,
  CURRENT_TERMS_OF_SERVICE_VERSION,
  OTP_DEFAULT_EXPIRY_MINUTES,
  OTP_RESEND_COOLDOWN_SECONDS,
} from "./constants";
import {
  issueAndSendFourDigitOtp,
  lookupAuthUserByEmail,
  verifyFourDigitOtpChallenge,
} from "./otp-service";
import {
  createChangePasswordSchema,
  createForgotPasswordSchema,
  createLoginSchema,
  createRegisterSchema,
  createRequestOtpSchema,
  createUpdatePasswordSchema,
  createVerifyOtpSchema,
  type ChangePasswordFormValues,
  type ForgotPasswordFormValues,
  type LoginFormValues,
  type RegisterFormValues,
  type RequestOtpFormValues,
  type UpdatePasswordFormValues,
  type VerifyOtpFormValues,
} from "./schemas";
import type {
  AuthValidationMessages,
  ForgotPasswordActionResultData,
  LoginActionResultData,
  RegisterActionResultData,
  SendOtpActionResultData,
  UpdatePasswordActionResultData,
  VerifyOtpActionResultData,
} from "./types";
import {
  formatZodFieldErrors,
  type LocalizedAuthErrorMessages,
  mapSupabaseAuthError,
} from "./utils";

const AUTH_IP_RATE_LIMIT_MAX = 10;
const AUTH_IP_RATE_LIMIT_WINDOW_SECONDS = 600; // 10 minutes
const OTP_VERIFY_IP_RATE_LIMIT_MAX = 20;

async function enforceAuthIpRateLimit(
  actionName: string,
  limit: number = AUTH_IP_RATE_LIMIT_MAX,
): Promise<boolean> {
  try {
    const headerStore = await headers();
    const clientIp = extractClientIp(headerStore);
    const rateLimit = await checkRateLimit({
      key: `auth:${actionName}:${clientIp}`,
      limit,
      windowSeconds: AUTH_IP_RATE_LIMIT_WINDOW_SECONDS,
    });
    return rateLimit.allowed;
  } catch {
    return false;
  }
}

function resolveSafeLocale(locale: string | undefined): Locale {
  return locale && isValidLocale(locale) ? locale : DEFAULT_LOCALE;
}

async function getLocalizedValidationMessages(
  locale: Locale,
): Promise<AuthValidationMessages> {
  const t = await getTranslations({ locale, namespace: "Validation" });

  return {
    required: t("required"),
    invalidEmail: t("invalidEmail"),
    fullNameMinLength: t("fullNameMinLength"),
    fullNameMaxLength: t("fullNameMaxLength"),
    passwordRequired: t("passwordRequired"),
    passwordMinLength: t("passwordMinLength"),
    passwordMaxLength: t("passwordMaxLength"),
    passwordComplexity: t("passwordComplexity"),
    confirmPasswordRequired: t("confirmPasswordRequired"),
    passwordMismatch: t("passwordMismatch"),
    termsAcceptanceRequired: t("termsAcceptanceRequired"),
    otpRequired: t("otpRequired"),
    otpInvalidFormat: t("otpInvalidFormat"),
  };
}

async function getLocalizedAuthErrors(
  locale: Locale,
): Promise<LocalizedAuthErrorMessages> {
  const t = await getTranslations({ locale, namespace: "Authentication" });

  return {
    invalidCredentials: t("errors.invalidCredentials"),
    emailNotConfirmed: t("errors.emailNotConfirmed"),
    emailAlreadyRegistered: t("errors.emailAlreadyRegistered"),
    weakPassword: t("errors.weakPassword"),
    rateLimited: t("errors.rateLimited"),
    sessionExpired: t("errors.sessionExpired"),
    accountDeactivated: t("errors.accountDeactivated"),
    supabaseNotConfigured: t("errors.supabaseNotConfigured"),
    genericError: t("errors.genericError"),
    otpInvalid: t("errors.otpInvalid"),
    otpExpired: t("errors.otpExpired"),
    otpSendFailed: t("errors.otpSendFailed"),
    userNotFound: t("errors.userNotFound"),
  };
}

function mapLaravelAuthError(
  error: {
    code: string;
    message: string;
    fieldErrors?: Record<string, string[]>;
  },
  authErrorMessages: LocalizedAuthErrorMessages,
): {
  code: string;
  message: string;
  fieldErrors?: Record<string, string[]>;
} {
  const base = (() => {
    switch (error.code) {
      case AUTH_ERROR_CODES.INVALID_CREDENTIALS:
        return {
          code: AUTH_ERROR_CODES.INVALID_CREDENTIALS,
          message: authErrorMessages.invalidCredentials,
        };
      case AUTH_ERROR_CODES.EMAIL_NOT_CONFIRMED:
        return {
          code: AUTH_ERROR_CODES.EMAIL_NOT_CONFIRMED,
          message: authErrorMessages.emailNotConfirmed,
        };
      case AUTH_ERROR_CODES.EMAIL_ALREADY_REGISTERED:
        return {
          code: AUTH_ERROR_CODES.EMAIL_ALREADY_REGISTERED,
          message: authErrorMessages.emailAlreadyRegistered,
        };
      case AUTH_ERROR_CODES.RATE_LIMITED:
        return {
          code: AUTH_ERROR_CODES.RATE_LIMITED,
          message: authErrorMessages.rateLimited,
        };
      case AUTH_ERROR_CODES.SESSION_EXPIRED:
      case "UNAUTHORIZED":
        return {
          code: AUTH_ERROR_CODES.SESSION_EXPIRED,
          message: authErrorMessages.sessionExpired,
        };
      case AUTH_ERROR_CODES.ACCOUNT_DEACTIVATED:
        return {
          code: AUTH_ERROR_CODES.ACCOUNT_DEACTIVATED,
          message: authErrorMessages.accountDeactivated,
        };
      case AUTH_ERROR_CODES.OTP_INVALID:
        return {
          code: AUTH_ERROR_CODES.OTP_INVALID,
          message:
            authErrorMessages.otpInvalid ?? authErrorMessages.invalidCredentials,
        };
      case AUTH_ERROR_CODES.OTP_EXPIRED:
        return {
          code: AUTH_ERROR_CODES.OTP_EXPIRED,
          message:
            authErrorMessages.otpExpired ?? authErrorMessages.sessionExpired,
        };
      case AUTH_ERROR_CODES.OTP_SEND_FAILED:
        return {
          code: AUTH_ERROR_CODES.OTP_SEND_FAILED,
          message:
            authErrorMessages.otpSendFailed ?? authErrorMessages.genericError,
        };
      case AUTH_ERROR_CODES.USER_NOT_FOUND:
        return {
          code: AUTH_ERROR_CODES.USER_NOT_FOUND,
          message:
            authErrorMessages.userNotFound ??
            authErrorMessages.invalidCredentials,
        };
      case AUTH_ERROR_CODES.VALIDATION_ERROR:
        return {
          code: AUTH_ERROR_CODES.VALIDATION_ERROR,
          message: error.message || authErrorMessages.genericError,
        };
      case "LARAVEL_API_NOT_CONFIGURED":
        return {
          code: AUTH_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
          message: authErrorMessages.supabaseNotConfigured,
        };
      default:
        return {
          code: error.code || AUTH_ERROR_CODES.UNKNOWN_AUTH_ERROR,
          message: error.message || authErrorMessages.genericError,
        };
    }
  })();

  return error.fieldErrors ? { ...base, fieldErrors: error.fieldErrors } : base;
}

/**
 * Server Action: Authenticate a user with email and password.
 *
 * Security:
 * - Re-validates payload on the server using Zod.
 * - Verifies account active status (`public.profiles.is_active`) using the
 *   server-authenticated `user.id`, never trusting client-supplied IDs.
 * - Sanitizes `next` redirect path to prevent open-redirect attacks.
 */
export async function loginAction(
  rawInput: LoginFormValues,
  locale?: Locale,
): Promise<ActionResult<LoginActionResultData>> {
  const resolvedLocale = resolveSafeLocale(locale);
  const [validationMessages, authErrorMessages] = await Promise.all([
    getLocalizedValidationMessages(resolvedLocale),
    getLocalizedAuthErrors(resolvedLocale),
  ]);

  const parsed = createLoginSchema(validationMessages).safeParse(rawInput);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: AUTH_ERROR_CODES.VALIDATION_ERROR,
        message: validationMessages.required,
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  if (isLaravelAuthAdapterEnabled()) {
    if (!isLaravelApiConfigured()) {
      return {
        success: false,
        error: {
          code: AUTH_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
          message: authErrorMessages.supabaseNotConfigured,
        },
      };
    }

    if (!(await enforceAuthIpRateLimit("login"))) {
      return {
        success: false,
        error: {
          code: AUTH_ERROR_CODES.RATE_LIMITED,
          message: authErrorMessages.rateLimited,
        },
      };
    }

    const res = await laravelFetch<{
      token: string;
      expiresAt?: string | null;
    }>("/api/v1/auth/login", {
      method: "POST",
      locale: resolvedLocale,
      body: {
        email: parsed.data.email,
        password: parsed.data.password,
        deviceName: "web-bff",
      },
    });

    if (!res.ok) {
      return {
        success: false,
        error: mapLaravelAuthError(res.error, authErrorMessages),
      };
    }

    await clearLaravelRecoveryCookie();
    await setLaravelSessionCookie(res.data.token, res.data.expiresAt);
    revalidatePath("/", "layout");

    const redirectTo = sanitizeRedirectPath(
      parsed.data.next,
      ROUTES.customer.root,
    );

    return {
      success: true,
      data: { redirectTo },
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: AUTH_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: authErrorMessages.supabaseNotConfigured,
      },
    };
  }

  if (!(await enforceAuthIpRateLimit("login"))) {
    return {
      success: false,
      error: {
        code: AUTH_ERROR_CODES.RATE_LIMITED,
        message: authErrorMessages.rateLimited,
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.signInWithPassword({
      email: parsed.data.email,
      password: parsed.data.password,
    });

    if (error || !data.user) {
      return {
        success: false,
        error: mapSupabaseAuthError(error, authErrorMessages),
      };
    }

    // Verify account active state using server-resolved user ID (Fail-Closed)
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("is_active, account_status")
      .eq("id", data.user.id)
      .maybeSingle<Pick<ProfileRow, "is_active" | "account_status">>();

    const isAccountActive = Boolean(
      !profileError &&
        profile &&
        profile.is_active === true &&
        profile.account_status !== "suspended",
    );

    if (!isAccountActive) {
      await supabase.auth.signOut();
      return {
        success: false,
        error: {
          code: AUTH_ERROR_CODES.ACCOUNT_DEACTIVATED,
          message: authErrorMessages.accountDeactivated,
        },
      };
    }

    revalidatePath("/", "layout");

    const redirectTo = sanitizeRedirectPath(
      parsed.data.next,
      ROUTES.customer.root,
    );

    return {
      success: true,
      data: { redirectTo },
    };
  } catch (error) {
    return {
      success: false,
      error: mapSupabaseAuthError(error, authErrorMessages),
    };
  }
}

/**
 * Server Action: Register a new user account with email and password.
 *
 * Business Rule:
 * - Creates a single unified user identity (`auth.users` + `public.profiles` via DB trigger).
 * - Professional provider status (`public.provider_profiles`) remains separate so the user
 *   can request services now and activate a provider profile later without creating another account.
 */
export async function registerAction(
  rawInput: RegisterFormValues,
  locale?: Locale,
): Promise<ActionResult<RegisterActionResultData>> {
  const resolvedLocale = resolveSafeLocale(locale);
  const [validationMessages, authErrorMessages] = await Promise.all([
    getLocalizedValidationMessages(resolvedLocale),
    getLocalizedAuthErrors(resolvedLocale),
  ]);

  const parsed = createRegisterSchema(validationMessages).safeParse(rawInput);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: AUTH_ERROR_CODES.VALIDATION_ERROR,
        message: validationMessages.required,
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  if (isLaravelAuthAdapterEnabled()) {
    if (!isLaravelApiConfigured()) {
      return {
        success: false,
        error: {
          code: AUTH_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
          message: authErrorMessages.supabaseNotConfigured,
        },
      };
    }

    if (!(await enforceAuthIpRateLimit("register"))) {
      return {
        success: false,
        error: {
          code: AUTH_ERROR_CODES.RATE_LIMITED,
          message: authErrorMessages.rateLimited,
        },
      };
    }

    const res = await laravelFetch<{
      requiresEmailVerification: boolean;
      email: string;
    }>("/api/v1/auth/register", {
      method: "POST",
      locale: resolvedLocale,
      body: {
        fullName: parsed.data.fullName,
        email: parsed.data.email,
        password: parsed.data.password,
        acceptTerms: parsed.data.acceptTerms,
        preferredLocale: resolvedLocale,
      },
    });

    if (!res.ok) {
      return {
        success: false,
        error: mapLaravelAuthError(res.error, authErrorMessages),
      };
    }

    return {
      success: true,
      data: {
        requiresEmailVerification: res.data.requiresEmailVerification,
        email: res.data.email,
      },
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: AUTH_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: authErrorMessages.supabaseNotConfigured,
      },
    };
  }

  if (!(await enforceAuthIpRateLimit("register"))) {
    return {
      success: false,
      error: {
        code: AUTH_ERROR_CODES.RATE_LIMITED,
        message: authErrorMessages.rateLimited,
      },
    };
  }

  try {
    if (!isSupabaseAdminConfigured() || !isOtpMailerConfigured()) {
      console.error(
        "[Dalilak Auth] Cannot send registration OTP: missing server email transport (configure SMTP_HOST/SMTP_USER/SMTP_PASS or RESEND_API_KEY) or SUPABASE_SERVICE_ROLE_KEY.",
      );
      return {
        success: false,
        error: {
          code: AUTH_ERROR_CODES.OTP_SEND_FAILED,
          message:
            authErrorMessages.otpSendFailed ?? authErrorMessages.genericError,
        },
      };
    }

    const existingUser = await lookupAuthUserByEmail(parsed.data.email);
    if (existingUser) {
      return {
        success: false,
        error: {
          code: AUTH_ERROR_CODES.EMAIL_ALREADY_REGISTERED,
          message: authErrorMessages.emailAlreadyRegistered,
        },
      };
    }

    const acceptedAtIso = new Date().toISOString();
    const admin = createSupabaseAdminClient();
    const { data: created, error: createError } =
      await admin.auth.admin.createUser({
        email: parsed.data.email,
        password: parsed.data.password,
        email_confirm: false,
        user_metadata: {
          full_name: parsed.data.fullName,
          preferred_locale: resolvedLocale,
          terms_accepted_at: acceptedAtIso,
          terms_version: CURRENT_TERMS_OF_SERVICE_VERSION,
          service_policy_version: CURRENT_SERVICE_POLICY_VERSION,
        },
      });

    if (createError || !created.user) {
      return {
        success: false,
        error: mapSupabaseAuthError(createError, authErrorMessages),
      };
    }

    const issued = await issueAndSendFourDigitOtp({
      email: parsed.data.email,
      purpose: "signup",
      locale: resolvedLocale,
      skipUserLookup: true,
    });

    if (!issued.ok) {
      // Clean up the unconfirmed shell account if OTP email could not be delivered
      await admin.auth.admin.deleteUser(created.user.id).catch(() => undefined);
      return {
        success: false,
        error: mapOtpServiceError(issued.code, authErrorMessages),
      };
    }

    return {
      success: true,
      data: {
        requiresEmailVerification: true,
        email: issued.email,
      },
    };
  } catch (error) {
    return {
      success: false,
      error: mapSupabaseAuthError(error, authErrorMessages),
    };
  }
}

/**
 * Server Action: Send a 4-digit password recovery OTP code to the user's email.
 *
 * Security & Business Rules:
 * - Verifies the email belongs to an existing account (`USER_NOT_FOUND` otherwise).
 * - Sends ONLY a 4-digit numeric OTP code (never a Magic Link or Vercel redirect).
 * - After verifying the 4-digit code via `verifyEmailOtpAction`, the user is redirected
 *   directly inside Dalilak to `/[locale]/reset-password` to choose a new password.
 */
export async function forgotPasswordAction(
  rawInput: ForgotPasswordFormValues,
  locale?: Locale,
): Promise<ActionResult<ForgotPasswordActionResultData>> {
  const resolvedLocale = resolveSafeLocale(locale);
  const [validationMessages, authErrorMessages] = await Promise.all([
    getLocalizedValidationMessages(resolvedLocale),
    getLocalizedAuthErrors(resolvedLocale),
  ]);

  const parsed =
    createForgotPasswordSchema(validationMessages).safeParse(rawInput);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: AUTH_ERROR_CODES.VALIDATION_ERROR,
        message: validationMessages.required,
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  if (isLaravelAuthAdapterEnabled()) {
    if (!isLaravelApiConfigured()) {
      return {
        success: false,
        error: {
          code: AUTH_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
          message: authErrorMessages.supabaseNotConfigured,
        },
      };
    }

    if (!(await enforceAuthIpRateLimit("forgot"))) {
      return {
        success: false,
        error: {
          code: AUTH_ERROR_CODES.RATE_LIMITED,
          message: authErrorMessages.rateLimited,
        },
      };
    }

    const normalizedEmail = parsed.data.email.trim().toLowerCase();
    const res = await laravelFetch<ForgotPasswordActionResultData>(
      "/api/v1/auth/forgot-password",
      {
        method: "POST",
        locale: resolvedLocale,
        body: {
          email: normalizedEmail,
          locale: resolvedLocale,
        },
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: mapLaravelAuthError(res.error, authErrorMessages),
      };
    }

    return {
      success: true,
      data: {
        email: res.data.email,
        cooldownSeconds: res.data.cooldownSeconds,
        expiryMinutes: res.data.expiryMinutes,
      },
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: AUTH_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: authErrorMessages.supabaseNotConfigured,
      },
    };
  }

  if (!(await enforceAuthIpRateLimit("forgot"))) {
    return {
      success: false,
      error: {
        code: AUTH_ERROR_CODES.RATE_LIMITED,
        message: authErrorMessages.rateLimited,
      },
    };
  }

  try {
    const normalizedEmail = parsed.data.email.trim().toLowerCase();
    const issued = await issueAndSendFourDigitOtp({
      email: normalizedEmail,
      purpose: "recovery",
      locale: resolvedLocale,
    });

    if (!issued.ok) {
      // Anti-enumeration (SEC-06): never reveal whether an email is unregistered
      // or suspended during password recovery; return the same neutral response
      // without sending any email.
      if (
        issued.code === AUTH_ERROR_CODES.USER_NOT_FOUND ||
        issued.code === AUTH_ERROR_CODES.ACCOUNT_DEACTIVATED
      ) {
        return {
          success: true,
          data: {
            email: normalizedEmail,
            cooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
            expiryMinutes: OTP_DEFAULT_EXPIRY_MINUTES,
          },
        };
      }

      return {
        success: false,
        error: mapOtpServiceError(issued.code, authErrorMessages),
      };
    }

    return {
      success: true,
      data: {
        email: issued.email,
        cooldownSeconds: issued.cooldownSeconds,
        expiryMinutes: issued.expiryMinutes,
      },
    };
  } catch (error) {
    return {
      success: false,
      error: mapSupabaseAuthError(error, authErrorMessages, {
        flow: "otp_send",
      }),
    };
  }
}

/**
 * Server Action: Update the authenticated user's password (used after recovery callback).
 *
 * Security:
 * - Verifies active session on the server via `supabase.auth.getUser()`.
 * - Never trusts client-provided user identifiers.
 */
export async function updatePasswordAction(
  rawInput: UpdatePasswordFormValues,
  locale?: Locale,
): Promise<ActionResult<UpdatePasswordActionResultData>> {
  const resolvedLocale = resolveSafeLocale(locale);
  const [validationMessages, authErrorMessages] = await Promise.all([
    getLocalizedValidationMessages(resolvedLocale),
    getLocalizedAuthErrors(resolvedLocale),
  ]);

  const parsed =
    createUpdatePasswordSchema(validationMessages).safeParse(rawInput);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: AUTH_ERROR_CODES.VALIDATION_ERROR,
        message: validationMessages.required,
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  if (isLaravelAuthAdapterEnabled()) {
    if (!isLaravelApiConfigured()) {
      return {
        success: false,
        error: {
          code: AUTH_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
          message: authErrorMessages.supabaseNotConfigured,
        },
      };
    }

    const recoveryToken = await getLaravelRecoveryToken();
    if (!recoveryToken) {
      return {
        success: false,
        error: {
          code: AUTH_ERROR_CODES.SESSION_EXPIRED,
          message: authErrorMessages.sessionExpired,
        },
      };
    }

    const res = await laravelFetch<{
      updated: boolean;
      token: string;
      expiresAt?: string | null;
    }>("/api/v1/auth/reset-password", {
      method: "POST",
      locale: resolvedLocale,
      bearerToken: recoveryToken,
      body: {
        password: parsed.data.password,
        deviceName: "web-bff",
      },
    });

    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        await clearLaravelRecoveryCookie();
      }
      return {
        success: false,
        error: mapLaravelAuthError(res.error, authErrorMessages),
      };
    }

    await clearLaravelRecoveryCookie();
    await setLaravelSessionCookie(res.data.token, res.data.expiresAt);
    revalidatePath("/", "layout");

    return {
      success: true,
      data: {
        redirectTo: ROUTES.customer.root,
      },
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: AUTH_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: authErrorMessages.supabaseNotConfigured,
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      return {
        success: false,
        error: {
          code: AUTH_ERROR_CODES.SESSION_EXPIRED,
          message: authErrorMessages.sessionExpired,
        },
      };
    }

    // Fail-Closed: suspended, deactivated, or missing-profile accounts cannot reset passwords.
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
      await supabase.auth.signOut();
      return {
        success: false,
        error: {
          code: AUTH_ERROR_CODES.ACCOUNT_DEACTIVATED,
          message: authErrorMessages.accountDeactivated,
        },
      };
    }

    const { error } = await supabase.auth.updateUser({
      password: parsed.data.password,
    });

    if (error) {
      return {
        success: false,
        error: mapSupabaseAuthError(error, authErrorMessages),
      };
    }

    revalidatePath("/", "layout");

    return {
      success: true,
      data: {
        redirectTo: ROUTES.customer.root,
      },
    };
  } catch (error) {
    return {
      success: false,
      error: mapSupabaseAuthError(error, authErrorMessages),
    };
  }
}

/**
 * Server Action: Authenticated password change with current-password reauthentication.
 *
 * Security:
 * - Rate-limited per client IP.
 * - Verifies active session and active non-suspended profile on the server.
 * - Verifies `currentPassword` against Supabase Auth using a stateless public client
 *   (so failed reauthentication never mutates or drops active session cookies).
 * - Updates password via `supabase.auth.updateUser` only after reauthentication succeeds.
 */
export async function changePasswordAction(
  rawInput: ChangePasswordFormValues,
  locale?: Locale,
): Promise<ActionResult<{ updated: true }>> {
  const resolvedLocale = resolveSafeLocale(locale);
  const [validationMessages, authErrorMessages, tAuth] = await Promise.all([
    getLocalizedValidationMessages(resolvedLocale),
    getLocalizedAuthErrors(resolvedLocale),
    getTranslations({ locale: resolvedLocale, namespace: "Authentication" }),
  ]);

  const parsed = createChangePasswordSchema({
    ...validationMessages,
    currentPasswordRequired: tAuth("changePassword.currentPasswordRequired"),
    passwordMustDiffer: tAuth("changePassword.passwordMustDiffer"),
  }).safeParse(rawInput);

  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: AUTH_ERROR_CODES.VALIDATION_ERROR,
        message: validationMessages.required,
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  const rateAllowed = await enforceAuthIpRateLimit("change_password", 8);
  if (!rateAllowed) {
    return {
      success: false,
      error: {
        code: AUTH_ERROR_CODES.RATE_LIMITED,
        message: authErrorMessages.rateLimited,
      },
    };
  }

  if (isLaravelAuthAdapterEnabled()) {
    if (!isLaravelApiConfigured()) {
      return {
        success: false,
        error: {
          code: AUTH_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
          message: authErrorMessages.supabaseNotConfigured,
        },
      };
    }

    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: AUTH_ERROR_CODES.SESSION_EXPIRED,
          message: authErrorMessages.sessionExpired,
        },
      };
    }

    const res = await laravelFetch<{
      updated: boolean;
      token: string;
      expiresAt?: string | null;
    }>("/api/v1/auth/change-password", {
      method: "POST",
      locale: resolvedLocale,
      bearerToken: token,
      body: {
        currentPassword: parsed.data.currentPassword,
        newPassword: parsed.data.newPassword,
        deviceName: "web-bff",
      },
    });

    if (!res.ok) {
      if (
        res.status === 403 &&
        res.error.code === AUTH_ERROR_CODES.ACCOUNT_DEACTIVATED
      ) {
        await clearAllLaravelAuthCookies();
      } else if (res.status === 401) {
        await clearLaravelSessionCookie();
      }

      if (res.error.code === AUTH_ERROR_CODES.INVALID_CREDENTIALS) {
        const invalidCurrentMsg = tAuth("changePassword.invalidCurrentPassword");
        return {
          success: false,
          error: {
            code: AUTH_ERROR_CODES.INVALID_CREDENTIALS,
            message: invalidCurrentMsg,
            fieldErrors: {
              currentPassword: [invalidCurrentMsg],
            },
          },
        };
      }

      return {
        success: false,
        error: mapLaravelAuthError(res.error, authErrorMessages),
      };
    }

    await setLaravelSessionCookie(res.data.token, res.data.expiresAt);
    revalidatePath("/", "layout");

    return {
      success: true,
      data: { updated: true },
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: AUTH_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: authErrorMessages.supabaseNotConfigured,
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user || !user.email) {
      return {
        success: false,
        error: {
          code: AUTH_ERROR_CODES.SESSION_EXPIRED,
          message: authErrorMessages.sessionExpired,
        },
      };
    }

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
      await supabase.auth.signOut();
      return {
        success: false,
        error: {
          code: AUTH_ERROR_CODES.ACCOUNT_DEACTIVATED,
          message: authErrorMessages.accountDeactivated,
        },
      };
    }

    // Reauthenticate with current password via stateless client (does not alter session cookies)
    const verifierClient = createSupabasePublicClient();
    const { error: reauthError } = await verifierClient.auth.signInWithPassword({
      email: user.email,
      password: parsed.data.currentPassword,
    });

    if (reauthError) {
      const invalidCurrentMsg = tAuth("changePassword.invalidCurrentPassword");
      return {
        success: false,
        error: {
          code: AUTH_ERROR_CODES.INVALID_CREDENTIALS,
          message: invalidCurrentMsg,
          fieldErrors: {
            currentPassword: [invalidCurrentMsg],
          },
        },
      };
    }

    const { error: updateError } = await supabase.auth.updateUser({
      password: parsed.data.newPassword,
    });

    if (updateError) {
      return {
        success: false,
        error: mapSupabaseAuthError(updateError, authErrorMessages),
      };
    }

    revalidatePath("/", "layout");

    return {
      success: true,
      data: { updated: true },
    };
  } catch (error) {
    return {
      success: false,
      error: mapSupabaseAuthError(error, authErrorMessages),
    };
  }
}

/**
 * Server Action: Terminate the current user's session and clear auth cookies.
 */
export async function logoutAction(
  locale?: Locale,
): Promise<ActionResult<{ redirectTo: string }>> {
  const resolvedLocale = resolveSafeLocale(locale);
  if (isLaravelAuthAdapterEnabled()) {
    return serverSignOutAction(resolvedLocale);
  }

  const authErrorMessages = await getLocalizedAuthErrors(resolvedLocale);

  if (!isSupabaseConfigured()) {
    return {
      success: true,
      data: { redirectTo: ROUTES.auth.login },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.signOut();

    if (error) {
      return {
        success: false,
        error: mapSupabaseAuthError(error, authErrorMessages),
      };
    }

    revalidatePath("/", "layout");

    return {
      success: true,
      data: { redirectTo: ROUTES.auth.login },
    };
  } catch (error) {
    return {
      success: false,
      error: mapSupabaseAuthError(error, authErrorMessages),
    };
  }
}

function mapOtpServiceError(
  code: string,
  authErrorMessages: LocalizedAuthErrorMessages,
): { code: string; message: string } {
  if (code === AUTH_ERROR_CODES.USER_NOT_FOUND) {
    return {
      code: AUTH_ERROR_CODES.USER_NOT_FOUND,
      message: authErrorMessages.userNotFound ?? authErrorMessages.invalidCredentials,
    };
  }
  if (code === AUTH_ERROR_CODES.EMAIL_ALREADY_REGISTERED) {
    return {
      code: AUTH_ERROR_CODES.EMAIL_ALREADY_REGISTERED,
      message: authErrorMessages.emailAlreadyRegistered,
    };
  }
  if (code === AUTH_ERROR_CODES.ACCOUNT_DEACTIVATED) {
    return {
      code: AUTH_ERROR_CODES.ACCOUNT_DEACTIVATED,
      message: authErrorMessages.accountDeactivated,
    };
  }
  if (code === AUTH_ERROR_CODES.RATE_LIMITED) {
    return {
      code: AUTH_ERROR_CODES.RATE_LIMITED,
      message: authErrorMessages.rateLimited,
    };
  }
  if (code === AUTH_ERROR_CODES.OTP_EXPIRED) {
    return {
      code: AUTH_ERROR_CODES.OTP_EXPIRED,
      message: authErrorMessages.otpExpired ?? authErrorMessages.sessionExpired,
    };
  }
  if (code === AUTH_ERROR_CODES.OTP_INVALID) {
    return {
      code: AUTH_ERROR_CODES.OTP_INVALID,
      message: authErrorMessages.otpInvalid ?? authErrorMessages.invalidCredentials,
    };
  }
  if (code === AUTH_ERROR_CODES.SUPABASE_NOT_CONFIGURED) {
    return {
      code: AUTH_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
      message: authErrorMessages.supabaseNotConfigured,
    };
  }
  return {
    code: AUTH_ERROR_CODES.OTP_SEND_FAILED,
    message: authErrorMessages.otpSendFailed ?? authErrorMessages.genericError,
  };
}

/**
 * Server Action: Resend a 4-digit Email OTP code for either signup confirmation
 * (`signup`) or password recovery (`recovery`).
 *
 * Never reports success until email transport confirms acceptance.
 */
export async function resendEmailOtpAction(
  rawInput: RequestOtpFormValues,
  locale?: Locale,
): Promise<ActionResult<SendOtpActionResultData>> {
  const resolvedLocale = resolveSafeLocale(locale);
  const [validationMessages, authErrorMessages] = await Promise.all([
    getLocalizedValidationMessages(resolvedLocale),
    getLocalizedAuthErrors(resolvedLocale),
  ]);

  const parsed = createRequestOtpSchema(validationMessages).safeParse(rawInput);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: AUTH_ERROR_CODES.VALIDATION_ERROR,
        message: validationMessages.invalidEmail,
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  if (isLaravelAuthAdapterEnabled()) {
    if (!isLaravelApiConfigured()) {
      return {
        success: false,
        error: {
          code: AUTH_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
          message: authErrorMessages.supabaseNotConfigured,
        },
      };
    }

    if (!(await enforceAuthIpRateLimit("resend-otp"))) {
      return {
        success: false,
        error: {
          code: AUTH_ERROR_CODES.RATE_LIMITED,
          message: authErrorMessages.rateLimited,
        },
      };
    }

    const res = await laravelFetch<SendOtpActionResultData>(
      "/api/v1/auth/otp/resend",
      {
        method: "POST",
        locale: resolvedLocale,
        body: {
          email: parsed.data.email.trim().toLowerCase(),
          purpose: parsed.data.mode,
          locale: resolvedLocale,
        },
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: mapLaravelAuthError(res.error, authErrorMessages),
      };
    }

    return {
      success: true,
      data: {
        email: res.data.email,
        cooldownSeconds: res.data.cooldownSeconds,
        expiryMinutes: res.data.expiryMinutes,
      },
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: AUTH_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: authErrorMessages.supabaseNotConfigured,
      },
    };
  }

  if (!(await enforceAuthIpRateLimit("resend-otp"))) {
    return {
      success: false,
      error: {
        code: AUTH_ERROR_CODES.RATE_LIMITED,
        message: authErrorMessages.rateLimited,
      },
    };
  }

  try {
    const normalizedEmail = parsed.data.email.trim().toLowerCase();
    const issued = await issueAndSendFourDigitOtp({
      email: normalizedEmail,
      purpose: parsed.data.mode,
      locale: resolvedLocale,
    });

    if (!issued.ok) {
      // Anti-enumeration (SEC-06): keep recovery resend responses identical for
      // nonexistent or suspended emails without sending any email.
      if (
        parsed.data.mode === "recovery" &&
        (issued.code === AUTH_ERROR_CODES.USER_NOT_FOUND ||
          issued.code === AUTH_ERROR_CODES.ACCOUNT_DEACTIVATED)
      ) {
        return {
          success: true,
          data: {
            email: normalizedEmail,
            cooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
            expiryMinutes: OTP_DEFAULT_EXPIRY_MINUTES,
          },
        };
      }

      return {
        success: false,
        error: mapOtpServiceError(issued.code, authErrorMessages),
      };
    }

    return {
      success: true,
      data: {
        email: issued.email,
        cooldownSeconds: issued.cooldownSeconds,
        expiryMinutes: issued.expiryMinutes,
      },
    };
  } catch (error) {
    return {
      success: false,
      error: mapSupabaseAuthError(error, authErrorMessages, {
        flow: "otp_send",
      }),
    };
  }
}

/**
 * Server Action: Verify a 4-digit Email OTP code (`signup` confirmation or `login` OTP),
 * establish a genuine Supabase Auth SSR cookie session via `supabase.auth.verifyOtp`,
 * enforce active account status, and return a safe internal redirect path.
 */
export async function verifyEmailOtpAction(
  rawInput: VerifyOtpFormValues,
  locale?: Locale,
): Promise<ActionResult<VerifyOtpActionResultData>> {
  const resolvedLocale = resolveSafeLocale(locale);
  const [validationMessages, authErrorMessages] = await Promise.all([
    getLocalizedValidationMessages(resolvedLocale),
    getLocalizedAuthErrors(resolvedLocale),
  ]);

  const parsed = createVerifyOtpSchema(validationMessages).safeParse(rawInput);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: AUTH_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ??
          (validationMessages.otpInvalidFormat || validationMessages.required),
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  if (isLaravelAuthAdapterEnabled()) {
    if (!isLaravelApiConfigured()) {
      return {
        success: false,
        error: {
          code: AUTH_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
          message: authErrorMessages.supabaseNotConfigured,
        },
      };
    }

    if (
      !(await enforceAuthIpRateLimit("verify-otp", OTP_VERIFY_IP_RATE_LIMIT_MAX))
    ) {
      return {
        success: false,
        error: {
          code: AUTH_ERROR_CODES.RATE_LIMITED,
          message: authErrorMessages.rateLimited,
        },
      };
    }

    const res = await laravelFetch<{
      mode: "signup" | "recovery";
      token?: string;
      recoveryToken?: string;
      expiresAt?: string | null;
    }>("/api/v1/auth/otp/verify", {
      method: "POST",
      locale: resolvedLocale,
      body: {
        email: parsed.data.email.trim().toLowerCase(),
        code: parsed.data.token,
        purpose: parsed.data.mode,
        deviceName: "web-bff",
      },
    });

    if (!res.ok) {
      return {
        success: false,
        error: mapLaravelAuthError(res.error, authErrorMessages),
      };
    }

    if (res.data.mode === "recovery" && res.data.recoveryToken) {
      // Recovery token is strictly isolated from standard session cookie (`T-AUTH-08`)
      await clearLaravelSessionCookie();
      await setLaravelRecoveryCookie(
        res.data.recoveryToken,
        res.data.expiresAt,
      );
      return {
        success: true,
        data: { redirectTo: ROUTES.auth.resetPassword },
      };
    }

    if (!res.data.token) {
      return {
        success: false,
        error: {
          code: AUTH_ERROR_CODES.UNKNOWN_AUTH_ERROR,
          message: authErrorMessages.genericError,
        },
      };
    }

    await clearLaravelRecoveryCookie();
    await setLaravelSessionCookie(res.data.token, res.data.expiresAt);
    revalidatePath("/", "layout");

    return {
      success: true,
      data: {
        redirectTo: sanitizeRedirectPath(parsed.data.next, ROUTES.customer.root),
      },
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: AUTH_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: authErrorMessages.supabaseNotConfigured,
      },
    };
  }

  if (
    !(await enforceAuthIpRateLimit("verify-otp", OTP_VERIFY_IP_RATE_LIMIT_MAX))
  ) {
    return {
      success: false,
      error: {
        code: AUTH_ERROR_CODES.RATE_LIMITED,
        message: authErrorMessages.rateLimited,
      },
    };
  }

  try {
    // Expiry and attempt lockout are enforced authoritatively in PostgreSQL
    // (`verify_or_increment_otp_attempt`) so client clock skew cannot reject valid codes.
    const verified = await verifyFourDigitOtpChallenge({
      email: parsed.data.email,
      code: parsed.data.token,
      purpose: parsed.data.mode,
    });

    if (!verified.ok) {
      return {
        success: false,
        error: mapOtpServiceError(verified.code, authErrorMessages),
      };
    }

    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.verifyOtp({
      token_hash: verified.hashedToken,
      type: "magiclink",
    });

    if (error || !data.user) {
      return {
        success: false,
        error: mapSupabaseAuthError(error, authErrorMessages, {
          flow: "otp_verify",
        }),
      };
    }

    // Fail-Closed: missing profile, query error, or suspended account invalidates the session.
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("is_active, account_status")
      .eq("id", data.user.id)
      .maybeSingle<Pick<ProfileRow, "is_active" | "account_status">>();

    const isAccountActive = Boolean(
      !profileError &&
        profile &&
        profile.is_active === true &&
        profile.account_status !== "suspended",
    );

    if (!isAccountActive) {
      await supabase.auth.signOut();
      return {
        success: false,
        error: {
          code: AUTH_ERROR_CODES.ACCOUNT_DEACTIVATED,
          message: authErrorMessages.accountDeactivated,
        },
      };
    }

    revalidatePath("/", "layout");

    const redirectTo =
      parsed.data.mode === "recovery"
        ? ROUTES.auth.resetPassword
        : sanitizeRedirectPath(parsed.data.next, ROUTES.customer.root);

    return {
      success: true,
      data: { redirectTo },
    };
  } catch (error) {
    return {
      success: false,
      error: mapSupabaseAuthError(error, authErrorMessages, {
        flow: "otp_verify",
      }),
    };
  }
}
