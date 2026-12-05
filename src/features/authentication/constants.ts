import { ROUTES } from "@/lib/constants";

/**
 * Authentication feature constants and validation limits.
 * Aligned with PostgreSQL constraints in `20261110000003_foundation_profiles_and_providers.sql`.
 */

export const MIN_FULL_NAME_LENGTH = 2;
export const MAX_FULL_NAME_LENGTH = 120;

export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;

export const PASSWORD_COMPLEXITY_REGEX = /^(?=.*[A-Za-z\u0600-\u06FF])(?=.*\d).+$/;

export const OTP_LENGTH = 4;
export const MIN_OTP_LENGTH = OTP_LENGTH;
export const MAX_OTP_LENGTH = OTP_LENGTH;
export const OTP_REGEX = /^\d{4}$/;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RESEND_COOLDOWN_SECONDS = 60;
export const OTP_DEFAULT_EXPIRY_MINUTES = 5;

export const CURRENT_TERMS_OF_SERVICE_VERSION = "2026-12-v1";
export const CURRENT_SERVICE_POLICY_VERSION = "2026-12-v1";

/**
 * Approved public legal policy routes displayed alongside the mandatory
 * registration consent checkbox.
 */
export const REGISTRATION_POLICY_LINKS: {
  readonly termsOfServiceHref: string | null;
  readonly servicePolicyHref: string | null;
  readonly isDraftPendingApproval: boolean;
} = {
  termsOfServiceHref: ROUTES.terms,
  servicePolicyHref: ROUTES.servicePolicy,
  isDraftPendingApproval: false,
};

export const AUTH_ERROR_CODES = {
  VALIDATION_ERROR: "VALIDATION_ERROR",
  INVALID_CREDENTIALS: "INVALID_CREDENTIALS",
  EMAIL_NOT_CONFIRMED: "EMAIL_NOT_CONFIRMED",
  EMAIL_ALREADY_REGISTERED: "EMAIL_ALREADY_REGISTERED",
  WEAK_PASSWORD: "WEAK_PASSWORD",
  RATE_LIMITED: "RATE_LIMITED",
  SESSION_EXPIRED: "SESSION_EXPIRED",
  ACCOUNT_DEACTIVATED: "ACCOUNT_DEACTIVATED",
  OTP_INVALID: "OTP_INVALID",
  OTP_EXPIRED: "OTP_EXPIRED",
  OTP_SEND_FAILED: "OTP_SEND_FAILED",
  USER_NOT_FOUND: "USER_NOT_FOUND",
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  SUPABASE_NOT_CONFIGURED: "SUPABASE_NOT_CONFIGURED",
  CALLBACK_FAILED: "CALLBACK_FAILED",
  UNKNOWN_AUTH_ERROR: "UNKNOWN_AUTH_ERROR",
} as const;
