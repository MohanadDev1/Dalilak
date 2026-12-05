import { z } from "zod";

import {
  MAX_FULL_NAME_LENGTH,
  MAX_PASSWORD_LENGTH,
  MIN_FULL_NAME_LENGTH,
  MIN_OTP_LENGTH,
  MIN_PASSWORD_LENGTH,
  OTP_REGEX,
  PASSWORD_COMPLEXITY_REGEX,
} from "./constants";
import type { AuthValidationMessages } from "./types";

const DEFAULT_VALIDATION_MESSAGES: Required<AuthValidationMessages> = {
  required: "This field is required.",
  invalidEmail: "Please enter a valid email address.",
  fullNameMinLength: `Full name must be at least ${MIN_FULL_NAME_LENGTH} characters.`,
  fullNameMaxLength: `Full name cannot exceed ${MAX_FULL_NAME_LENGTH} characters.`,
  passwordRequired: "Please enter your password.",
  passwordMinLength: `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`,
  passwordMaxLength: `Password cannot exceed ${MAX_PASSWORD_LENGTH} characters.`,
  passwordComplexity:
    "Password must contain at least one letter and one number.",
  confirmPasswordRequired: "Please confirm your password.",
  passwordMismatch: "Passwords do not match.",
  termsAcceptanceRequired:
    "You must accept the Terms of Service and Service Policy to register.",
  otpRequired: "Please enter the verification code.",
  otpInvalidFormat: `Verification code must be exactly ${MIN_OTP_LENGTH} digits.`,
};

function resolveMessages(
  messages?: Partial<AuthValidationMessages>,
): Required<AuthValidationMessages> {
  return {
    ...DEFAULT_VALIDATION_MESSAGES,
    ...messages,
    termsAcceptanceRequired:
      messages?.termsAcceptanceRequired ??
      DEFAULT_VALIDATION_MESSAGES.termsAcceptanceRequired,
    otpRequired:
      messages?.otpRequired ?? DEFAULT_VALIDATION_MESSAGES.otpRequired,
    otpInvalidFormat:
      messages?.otpInvalidFormat ??
      DEFAULT_VALIDATION_MESSAGES.otpInvalidFormat,
  };
}

/**
 * Creates a localized Login validation schema shared between client forms and Server Actions.
 */
export function createLoginSchema(messages?: Partial<AuthValidationMessages>) {
  const m = resolveMessages(messages);

  return z.object({
    email: z
      .string()
      .trim()
      .min(1, { message: m.required })
      .email({ message: m.invalidEmail }),
    password: z
      .string()
      .min(1, { message: m.passwordRequired })
      .max(MAX_PASSWORD_LENGTH, { message: m.passwordMaxLength }),
    next: z.string().optional(),
  });
}

export const loginSchema = createLoginSchema();
export type LoginFormValues = z.infer<typeof loginSchema>;

/**
 * Creates a localized Registration validation schema.
 *
 * Business Rule:
 * Registration creates a single unified account identity (`role = 'user'`).
 * Provider activation is decoupled and can be enabled later from the same account.
 */
export function createRegisterSchema(
  messages?: Partial<AuthValidationMessages>,
) {
  const m = resolveMessages(messages);

  return z
    .object({
      fullName: z
        .string()
        .trim()
        .min(1, { message: m.required })
        .min(MIN_FULL_NAME_LENGTH, { message: m.fullNameMinLength })
        .max(MAX_FULL_NAME_LENGTH, { message: m.fullNameMaxLength }),
      email: z
        .string()
        .trim()
        .min(1, { message: m.required })
        .email({ message: m.invalidEmail }),
      password: z
        .string()
        .min(1, { message: m.passwordRequired })
        .min(MIN_PASSWORD_LENGTH, { message: m.passwordMinLength })
        .max(MAX_PASSWORD_LENGTH, { message: m.passwordMaxLength })
        .regex(PASSWORD_COMPLEXITY_REGEX, { message: m.passwordComplexity }),
      confirmPassword: z
        .string()
        .min(1, { message: m.confirmPasswordRequired }),
      acceptTerms: z
        .boolean()
        .refine((value) => value === true, {
          message: m.termsAcceptanceRequired,
        }),
    })
    .refine((data) => data.password === data.confirmPassword, {
      path: ["confirmPassword"],
      message: m.passwordMismatch,
    });
}

export const registerSchema = createRegisterSchema();
export type RegisterFormValues = z.infer<typeof registerSchema>;

/**
 * Creates a localized Forgot Password validation schema.
 */
export function createForgotPasswordSchema(
  messages?: Partial<AuthValidationMessages>,
) {
  const m = resolveMessages(messages);

  return z.object({
    email: z
      .string()
      .trim()
      .min(1, { message: m.required })
      .email({ message: m.invalidEmail }),
  });
}

export const forgotPasswordSchema = createForgotPasswordSchema();
export type ForgotPasswordFormValues = z.infer<typeof forgotPasswordSchema>;

/**
 * Creates a localized Update / Reset Password validation schema.
 */
export function createUpdatePasswordSchema(
  messages?: Partial<AuthValidationMessages>,
) {
  const m = resolveMessages(messages);

  return z
    .object({
      password: z
        .string()
        .min(1, { message: m.passwordRequired })
        .min(MIN_PASSWORD_LENGTH, { message: m.passwordMinLength })
        .max(MAX_PASSWORD_LENGTH, { message: m.passwordMaxLength })
        .regex(PASSWORD_COMPLEXITY_REGEX, { message: m.passwordComplexity }),
      confirmPassword: z
        .string()
        .min(1, { message: m.confirmPasswordRequired }),
    })
    .refine((data) => data.password === data.confirmPassword, {
      path: ["confirmPassword"],
      message: m.passwordMismatch,
    });
}

export const updatePasswordSchema = createUpdatePasswordSchema();
export type UpdatePasswordFormValues = z.infer<typeof updatePasswordSchema>;

export interface ChangePasswordValidationMessages
  extends Partial<AuthValidationMessages> {
  currentPasswordRequired?: string;
  passwordMustDiffer?: string;
}

/**
 * Creates a localized Authenticated Password Change validation schema
 * requiring the current password for reauthentication and enforcing
 * existing password strength rules.
 */
export function createChangePasswordSchema(
  messages?: ChangePasswordValidationMessages,
) {
  const m = resolveMessages(messages);
  const currentPasswordRequired =
    messages?.currentPasswordRequired ?? m.passwordRequired;
  const passwordMustDiffer =
    messages?.passwordMustDiffer ??
    "New password must be different from your current password.";

  return z
    .object({
      currentPassword: z
        .string()
        .min(1, { message: currentPasswordRequired })
        .max(MAX_PASSWORD_LENGTH, { message: m.passwordMaxLength }),
      newPassword: z
        .string()
        .min(1, { message: m.passwordRequired })
        .min(MIN_PASSWORD_LENGTH, { message: m.passwordMinLength })
        .max(MAX_PASSWORD_LENGTH, { message: m.passwordMaxLength })
        .regex(PASSWORD_COMPLEXITY_REGEX, { message: m.passwordComplexity }),
      confirmPassword: z
        .string()
        .min(1, { message: m.confirmPasswordRequired }),
    })
    .refine((data) => data.newPassword === data.confirmPassword, {
      path: ["confirmPassword"],
      message: m.passwordMismatch,
    })
    .refine((data) => data.newPassword !== data.currentPassword, {
      path: ["newPassword"],
      message: passwordMustDiffer,
    });
}

export const changePasswordSchema = createChangePasswordSchema();
export type ChangePasswordFormValues = z.infer<typeof changePasswordSchema>;

/**
 * Creates a localized schema for requesting or resending an Email OTP code.
 */
export function createRequestOtpSchema(
  messages?: Partial<AuthValidationMessages>,
) {
  const m = resolveMessages(messages);

  return z.object({
    email: z
      .string()
      .trim()
      .min(1, { message: m.required })
      .email({ message: m.invalidEmail }),
    mode: z.enum(["signup", "recovery"]).default("recovery"),
    next: z.string().optional(),
  });
}

export const requestOtpSchema = createRequestOtpSchema();
export type RequestOtpFormValues = z.infer<typeof requestOtpSchema>;

/**
 * Creates a localized schema for verifying a 4-digit Email OTP code.
 */
export function createVerifyOtpSchema(
  messages?: Partial<AuthValidationMessages>,
) {
  const m = resolveMessages(messages);

  return z.object({
    email: z
      .string()
      .trim()
      .min(1, { message: m.required })
      .email({ message: m.invalidEmail }),
    token: z
      .string()
      .trim()
      .min(1, { message: m.otpRequired })
      .regex(OTP_REGEX, { message: m.otpInvalidFormat }),
    mode: z.enum(["signup", "recovery"]),
    next: z.string().optional(),
  });
}

export const verifyOtpSchema = createVerifyOtpSchema();
export type VerifyOtpFormValues = z.infer<typeof verifyOtpSchema>;
