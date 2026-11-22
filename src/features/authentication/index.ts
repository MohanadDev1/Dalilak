export {
  forgotPasswordAction,
  loginAction,
  logoutAction,
  registerAction,
  updatePasswordAction,
} from "./actions";

export {
  AUTH_ERROR_CODES,
  MAX_FULL_NAME_LENGTH,
  MAX_PASSWORD_LENGTH,
  MIN_FULL_NAME_LENGTH,
  MIN_PASSWORD_LENGTH,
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
  createUpdatePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  updatePasswordSchema,
  type ForgotPasswordFormValues,
  type LoginFormValues,
  type RegisterFormValues,
  type UpdatePasswordFormValues,
} from "./schemas";

export type {
  AuthenticatedAccountContext,
  AuthErrorCode,
  AuthValidationMessages,
  ForgotPasswordActionResultData,
  LoginActionResultData,
  RegisterActionResultData,
  UpdatePasswordActionResultData,
} from "./types";

export { AuthShell } from "./components/auth-shell";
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
