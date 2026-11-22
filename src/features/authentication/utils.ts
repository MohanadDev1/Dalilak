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
