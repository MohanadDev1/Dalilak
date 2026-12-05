import type { PlatformRole, ProfileRow, ProviderProfileRow } from "@/types";
import type { AUTH_ERROR_CODES } from "./constants";

export type AuthErrorCode =
  (typeof AUTH_ERROR_CODES)[keyof typeof AUTH_ERROR_CODES];

/**
 * Verified server-side account context.
 *
 * Business Rule:
 * Authentication and account identity (`auth.users` + `public.profiles`) remain
 * strictly separated from professional provider status (`public.provider_profiles`).
 * A standard user account can request services immediately and activate a provider
 * profile later without creating a second account.
 */
export interface AuthenticatedAccountContext {
  userId: string;
  email: string;
  emailConfirmedAt: string | null;
  profile: ProfileRow | null;
  providerProfile: ProviderProfileRow | null;
  hasProviderProfile: boolean;
  canActivateProviderProfile: boolean;
  isAccountActive: boolean;
  isAdmin: boolean;
  effectiveRole: PlatformRole;
}

export interface LoginActionResultData {
  redirectTo: string;
}

export interface RegisterActionResultData {
  requiresEmailVerification: boolean;
  email: string;
  redirectTo?: string;
}

export interface ForgotPasswordActionResultData {
  email: string;
  cooldownSeconds: number;
  expiryMinutes: number;
}

export interface UpdatePasswordActionResultData {
  redirectTo: string;
}

export type EmailOtpFlowMode = "signup" | "recovery";

export interface SendOtpActionResultData {
  email: string;
  cooldownSeconds: number;
  expiryMinutes: number;
}

export interface VerifyOtpActionResultData {
  redirectTo: string;
}

export interface AuthValidationMessages {
  required: string;
  invalidEmail: string;
  fullNameMinLength: string;
  fullNameMaxLength: string;
  passwordRequired: string;
  passwordMinLength: string;
  passwordMaxLength: string;
  passwordComplexity: string;
  confirmPasswordRequired: string;
  passwordMismatch: string;
  termsAcceptanceRequired?: string;
  otpRequired?: string;
  otpInvalidFormat?: string;
}
