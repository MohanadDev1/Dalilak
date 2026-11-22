"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import { env, isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { createSupabaseServerClient, sanitizeRedirectPath } from "@/lib/supabase";
import type { ActionResult, Locale, ProfileRow } from "@/types";
import { AUTH_ERROR_CODES } from "./constants";
import {
  createForgotPasswordSchema,
  createLoginSchema,
  createRegisterSchema,
  createUpdatePasswordSchema,
  type ForgotPasswordFormValues,
  type LoginFormValues,
  type RegisterFormValues,
  type UpdatePasswordFormValues,
} from "./schemas";
import type {
  AuthValidationMessages,
  ForgotPasswordActionResultData,
  LoginActionResultData,
  RegisterActionResultData,
  UpdatePasswordActionResultData,
} from "./types";
import {
  formatZodFieldErrors,
  type LocalizedAuthErrorMessages,
  mapSupabaseAuthError,
} from "./utils";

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
  };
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

    // Verify account active state using server-resolved user ID
    const { data: profile } = await supabase
      .from("profiles")
      .select("is_active")
      .eq("id", data.user.id)
      .maybeSingle<Pick<ProfileRow, "is_active">>();

    if (profile && !profile.is_active) {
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
    const callbackUrl = `${env.NEXT_PUBLIC_SITE_URL}/${resolvedLocale}${ROUTES.auth.callback}?next=${encodeURIComponent(ROUTES.customer.root)}`;

    const { data, error } = await supabase.auth.signUp({
      email: parsed.data.email,
      password: parsed.data.password,
      options: {
        emailRedirectTo: callbackUrl,
        data: {
          full_name: parsed.data.fullName,
          preferred_locale: resolvedLocale,
        },
      },
    });

    if (error || !data.user) {
      return {
        success: false,
        error: mapSupabaseAuthError(error, authErrorMessages),
      };
    }

    // When email confirmation is enabled and the email is already registered,
    // Supabase returns a user object with an empty `identities` array.
    if (
      Array.isArray(data.user.identities) &&
      data.user.identities.length === 0
    ) {
      return {
        success: false,
        error: {
          code: AUTH_ERROR_CODES.EMAIL_ALREADY_REGISTERED,
          message: authErrorMessages.emailAlreadyRegistered,
        },
      };
    }

    const requiresEmailVerification = !data.session;

    if (!requiresEmailVerification) {
      revalidatePath("/", "layout");
    }

    return {
      success: true,
      data: {
        requiresEmailVerification,
        email: parsed.data.email,
        redirectTo: requiresEmailVerification
          ? undefined
          : ROUTES.customer.root,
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
 * Server Action: Request a password recovery email link.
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
    const redirectTo = `${env.NEXT_PUBLIC_SITE_URL}/${resolvedLocale}${ROUTES.auth.callback}?next=${encodeURIComponent(ROUTES.auth.resetPassword)}`;

    const { error } = await supabase.auth.resetPasswordForEmail(
      parsed.data.email,
      {
        redirectTo,
      },
    );

    if (error) {
      return {
        success: false,
        error: mapSupabaseAuthError(error, authErrorMessages),
      };
    }

    return {
      success: true,
      data: {
        email: parsed.data.email,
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
 * Server Action: Terminate the current user's session and clear auth cookies.
 */
export async function logoutAction(
  locale?: Locale,
): Promise<ActionResult<{ redirectTo: string }>> {
  const resolvedLocale = resolveSafeLocale(locale);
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
