export {
  forgotPasswordAction,
  loginAction,
  logoutAction,
  registerAction,
  resendEmailOtpAction,
  updatePasswordAction,
  verifyEmailOtpAction,
} from "./actions";

export {
  AUTH_ERROR_CODES,
  MAX_FULL_NAME_LENGTH,
  MAX_OTP_LENGTH,
  MAX_PASSWORD_LENGTH,
  MIN_FULL_NAME_LENGTH,
  MIN_OTP_LENGTH,
  MIN_PASSWORD_LENGTH,
  OTP_DEFAULT_EXPIRY_MINUTES,
  OTP_REGEX,
  OTP_RESEND_COOLDOWN_SECONDS,
  PASSWORD_COMPLEXITY_REGEX,
} from "./constants";

export {
  getAuthenticatedAccountContext,
  getCurrentAuthUser,
  requireActiveActionUser,
  requireAuthenticatedUser,
  requirePlatformRole,
  resolveActiveMutationUser,
  type ActiveActionUserResult,
} from "./queries";

export {
  createForgotPasswordSchema,
  createLoginSchema,
  createRegisterSchema,
  createRequestOtpSchema,
  createUpdatePasswordSchema,
  createVerifyOtpSchema,
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  requestOtpSchema,
  updatePasswordSchema,
  verifyOtpSchema,
  type ForgotPasswordFormValues,
  type LoginFormValues,
  type RegisterFormValues,
  type RequestOtpFormValues,
  type UpdatePasswordFormValues,
  type VerifyOtpFormValues,
} from "./schemas";

export type {
  AuthenticatedAccountContext,
  AuthErrorCode,
  AuthValidationMessages,
  EmailOtpFlowMode,
  ForgotPasswordActionResultData,
  LoginActionResultData,
  RegisterActionResultData,
  SendOtpActionResultData,
  UpdatePasswordActionResultData,
  VerifyOtpActionResultData,
} from "./types";

export { AuthShell } from "./components/auth-shell";
export {
  EmailOtpVerification,
  type EmailOtpVerificationProps,
} from "./components/email-otp-verification";
export {
  ForgotPasswordForm,
  type ForgotPasswordFormProps,
} from "./components/forgot-password-form";
export { LoginForm, type LoginFormProps } from "./components/login-form";
export {
  PasswordInput,
  type PasswordInputProps,
} from "./components/password-input";
export {
  RegisterForm,
  type RegisterFormProps,
} from "./components/register-form";
export {
  ResetPasswordForm,
  type ResetPasswordFormProps,
} from "./components/reset-password-form";
export {
  SignOutButton,
  type SignOutButtonProps,
} from "./components/sign-out-button";
