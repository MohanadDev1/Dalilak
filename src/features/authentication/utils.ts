import type { z } from "zod";

import type { AppError } from "@/types";
import { AUTH_ERROR_CODES } from "./constants";

export interface LocalizedAuthErrorMessages {
  invalidCredentials: string;
  emailNotConfirmed: string;
  emailAlreadyRegistered: string;
  weakPassword: string;
  rateLimited: string;
  sessionExpired: string;
  accountDeactivated: string;
  supabaseNotConfigured: string;
  genericError: string;
  otpInvalid?: string;
  otpExpired?: string;
  otpSendFailed?: string;
  userNotFound?: string;
}

export interface MapAuthErrorOptions {
  flow?: "default" | "otp_send" | "otp_verify";
}

/**
 * Converts a `ZodError` into a field-indexed dictionary suitable for `AppError.fieldErrors`.
 */
export function formatZodFieldErrors(
  zodError: z.ZodError,
): Record<string, string[]> {
  const fieldErrors: Record<string, string[]> = {};

  for (const issue of zodError.issues) {
    const pathKey = issue.path.join(".") || "root";
    const existing = fieldErrors[pathKey];
    if (existing) {
      existing.push(issue.message);
    } else {
      fieldErrors[pathKey] = [issue.message];
    }
  }

  return fieldErrors;
}

/**
 * Maps Supabase Auth errors into safe, localized `AppError` payloads without
 * leaking internal stack traces or database implementation details.
 */
export function mapSupabaseAuthError(
  error: unknown,
  messages: LocalizedAuthErrorMessages,
  options?: MapAuthErrorOptions,
): AppError {
  const rawCode =
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof (error as { code?: unknown }).code === "string"
      ? (error as { code: string }).code.toLowerCase()
      : "";

  const rawMessage =
    error instanceof Error
      ? error.message.toLowerCase()
      : typeof error === "object" &&
          error !== null &&
          "message" in error &&
          typeof (error as { message?: unknown }).message === "string"
        ? (error as { message: string }).message.toLowerCase()
        : "";

  if (
    rawCode.includes("rate_limit") ||
    rawCode === "over_email_send_rate_limit" ||
    rawCode === "over_request_rate_limit" ||
    rawMessage.includes("rate limit") ||
    rawMessage.includes("too many requests") ||
    rawMessage.includes("can only request this after")
  ) {
    return {
      code: AUTH_ERROR_CODES.RATE_LIMITED,
      message: messages.rateLimited,
    };
  }

  if (options?.flow === "otp_verify") {
    if (
      rawMessage.includes("expired") &&
      !rawMessage.includes("or is invalid")
    ) {
      return {
        code: AUTH_ERROR_CODES.OTP_EXPIRED,
        message: messages.otpExpired ?? messages.sessionExpired,
      };
    }

    if (
      rawCode === "otp_expired" ||
      rawCode === "otp_disabled" ||
      rawCode === "token_not_found" ||
      rawCode === "validation_failed" ||
      rawMessage.includes("invalid") ||
      rawMessage.includes("token")
    ) {
      return {
        code: AUTH_ERROR_CODES.OTP_INVALID,
        message: messages.otpInvalid ?? messages.invalidCredentials,
      };
    }
  }

  if (options?.flow === "otp_send") {
    if (
      rawCode === "otp_disabled" ||
      rawCode === "user_not_found" ||
      rawMessage.includes("signups not allowed for otp") ||
      rawMessage.includes("user not found")
    ) {
      return {
        code: AUTH_ERROR_CODES.USER_NOT_FOUND,
        message: messages.userNotFound ?? messages.invalidCredentials,
      };
    }

    return {
      code: AUTH_ERROR_CODES.OTP_SEND_FAILED,
      message: messages.otpSendFailed ?? messages.genericError,
    };
  }

  if (
    rawCode === "email_address_not_authorized" ||
    rawMessage.includes("error sending confirmation email") ||
    rawMessage.includes("error sending magic link") ||
    rawMessage.includes("error sending email") ||
    rawMessage.includes("not authorized")
  ) {
    return {
      code: AUTH_ERROR_CODES.OTP_SEND_FAILED,
      message: messages.otpSendFailed ?? messages.genericError,
    };
  }

  if (
    rawCode === "user_banned" ||
    rawMessage.includes("user is banned") ||
    rawMessage.includes("account has been deactivated")
  ) {
    return {
      code: AUTH_ERROR_CODES.ACCOUNT_DEACTIVATED,
      message: messages.accountDeactivated,
    };
  }

  if (
    rawCode === "invalid_credentials" ||
    rawMessage.includes("invalid login credentials")
  ) {
    return {
      code: AUTH_ERROR_CODES.INVALID_CREDENTIALS,
      message: messages.invalidCredentials,
    };
  }

  if (
    rawCode === "email_not_confirmed" ||
    rawMessage.includes("email not confirmed")
  ) {
    return {
      code: AUTH_ERROR_CODES.EMAIL_NOT_CONFIRMED,
      message: messages.emailNotConfirmed,
    };
  }

  if (
    rawCode === "user_already_exists" ||
    rawCode === "email_exists" ||
    rawMessage.includes("user already registered") ||
    rawMessage.includes("already been registered")
  ) {
    return {
      code: AUTH_ERROR_CODES.EMAIL_ALREADY_REGISTERED,
      message: messages.emailAlreadyRegistered,
    };
  }

  if (
    rawCode === "weak_password" ||
    rawMessage.includes("password should be at least")
  ) {
    return {
      code: AUTH_ERROR_CODES.WEAK_PASSWORD,
      message: messages.weakPassword,
    };
  }

  if (
    rawCode.includes("rate_limit") ||
    rawCode === "over_email_send_rate_limit" ||
    rawCode === "over_request_rate_limit" ||
    rawMessage.includes("rate limit") ||
    rawMessage.includes("too many requests")
  ) {
    return {
      code: AUTH_ERROR_CODES.RATE_LIMITED,
      message: messages.rateLimited,
    };
  }

  if (
    rawCode === "session_not_found" ||
    rawCode === "refresh_token_not_found" ||
    rawCode === "bad_jwt" ||
    rawMessage.includes("jwt expired") ||
    rawMessage.includes("session expired")
  ) {
    return {
      code: AUTH_ERROR_CODES.SESSION_EXPIRED,
      message: messages.sessionExpired,
    };
  }

  return {
    code: AUTH_ERROR_CODES.UNKNOWN_AUTH_ERROR,
    message: messages.genericError,
  };
}
