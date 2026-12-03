"use client";

import * as React from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  AlertCircle,
  CheckCircle2,
  Compass,
  Info,
  ShieldAlert,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";

import { ActionLoadingBanner } from "@/components/shared/action-loading-banner";
import {
  FormFieldError,
  RequiredFieldsLegend,
} from "@/components/shared/form-field-error";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { ROUTES } from "@/lib/constants";
import { logFrontendError, resolveUserFacingErrorMessage } from "@/lib/errors";
import {
  createRhfInvalidHandler,
  focusFirstInvalidField,
} from "@/lib/form-validation";
import { startNavigationProgress } from "@/lib/navigation-progress";
import type { AuthRedirectReason } from "@/lib/supabase";
import { Link, useRouter } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import { loginAction } from "../actions";
import { AUTH_ERROR_CODES } from "../constants";
import { createLoginSchema, type LoginFormValues } from "../schemas";
import { EmailOtpVerification } from "./email-otp-verification";
import { PasswordInput } from "./password-input";

export interface LoginFormProps {
  locale: Locale;
  nextPath?: string;
  redirectReason?: AuthRedirectReason | string;
  initialErrorCode?: string;
  isVerified?: boolean;
  isConfigured: boolean;
}

export function LoginForm({
  locale,
  nextPath,
  redirectReason,
  initialErrorCode,
  isVerified = false,
  isConfigured,
}: LoginFormProps) {
  const tAuth = useTranslations("Authentication");
  const tValidation = useTranslations("Validation");
  const router = useRouter();

  const [serverError, setServerError] = React.useState<string | null>(() => {
    if (initialErrorCode === "session_expired") {
      return tAuth("errors.sessionExpired");
    }
    if (initialErrorCode === "account_deactivated") {
      return tAuth("errors.accountDeactivated");
    }
    if (initialErrorCode === "callback_failed") {
      return tAuth("errors.callbackFailed");
    }
    return null;
  });
  const [isSuccess, setIsSuccess] = React.useState(false);

  // Unconfirmed-email activation step (only shown if user signed up but hasn't verified their email yet)
  const [unconfirmedEmail, setUnconfirmedEmail] = React.useState<string | null>(
    null,
  );

  const schema = React.useMemo(
    () =>
      createLoginSchema({
        required: tValidation("required"),
        invalidEmail: tValidation("invalidEmail"),
        passwordRequired: tValidation("passwordRequired"),
        passwordMaxLength: tValidation("passwordMaxLength"),
      }),
    [tValidation],
  );

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      email: "",
      password: "",
      next: nextPath,
    },
  });

  const formRef = React.useRef<HTMLFormElement | null>(null);
  const handleInvalidSubmit = React.useMemo(
    () => createRhfInvalidHandler<LoginFormValues>(formRef),
    [],
  );

  // Resolve contextual reason banner when redirected from a protected action
  const redirectReasonNotice = React.useMemo(() => {
    const effectiveReason =
      redirectReason || (nextPath ? "auth_required" : undefined);
    if (!effectiveReason) return null;

    if (effectiveReason === "request_service") {
      return {
        title: tAuth("redirectNotice.requestServiceTitle"),
        description: tAuth("redirectNotice.requestServiceDesc"),
      };
    }
    if (effectiveReason === "favorite_provider") {
      return {
        title: tAuth("redirectNotice.favoriteProviderTitle"),
        description: tAuth("redirectNotice.favoriteProviderDesc"),
      };
    }
    if (effectiveReason === "provider_action") {
      return {
        title: tAuth("redirectNotice.providerActionTitle"),
        description: tAuth("redirectNotice.providerActionDesc"),
      };
    }
    if (effectiveReason === "admin_access") {
      return {
        title: tAuth("redirectNotice.adminAccessTitle"),
        description: tAuth("redirectNotice.adminAccessDesc"),
      };
    }
    return {
      title: tAuth("redirectNotice.authRequiredTitle"),
      description: tAuth("redirectNotice.authRequiredDesc"),
    };
  }, [redirectReason, nextPath, tAuth]);

  const onPasswordSubmit = async (values: LoginFormValues) => {
    setServerError(null);
    setIsSuccess(false);

    let result;
    try {
      result = await loginAction(
        {
          ...values,
          next: nextPath,
        },
        locale,
      );
    } catch (err) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "LoginForm.submit",
      });
      setServerError(
        resolveUserFacingErrorMessage(err, locale, {
          fallback: tAuth("errors.genericError"),
        }),
      );
      return;
    }

    if (!result.success) {
      if (result.error.code === AUTH_ERROR_CODES.EMAIL_NOT_CONFIRMED) {
        // Unconfirmed email activation: let the user verify their signup 4-digit OTP code
        setUnconfirmedEmail(values.email.trim());
        return;
      }

      if (result.error.fieldErrors) {
        for (const [field, messages] of Object.entries(
          result.error.fieldErrors,
        )) {
          const firstMessage = messages?.[0];
          if (
            firstMessage &&
            (field === "email" || field === "password" || field === "next")
          ) {
            setError(field, { type: "server", message: firstMessage });
          }
        }
        focusFirstInvalidField(formRef.current);
      } else {
        setServerError(result.error.message);
      }
      return;
    }

    setIsSuccess(true);
    startNavigationProgress(tAuth("redirectingToAccount"));
    router.push(result.data.redirectTo);
    router.refresh();
  };

  const isAuthBusy = isSubmitting || isSuccess;

  const registerHref = nextPath
    ? `${ROUTES.auth.register}?next=${encodeURIComponent(nextPath)}`
    : ROUTES.auth.register;

  return (
    <Card className="border-border shadow-md">
      <CardHeader className="space-y-1.5">
        <CardTitle className="text-2xl font-bold tracking-tight">
          {tAuth("signInTitle")}
        </CardTitle>
        <CardDescription>{tAuth("signInSubtitle")}</CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        {!isConfigured && (
          <Alert variant="info">
            <Info aria-hidden="true" />
            <AlertTitle>{tAuth("configRequiredTitle")}</AlertTitle>
            <AlertDescription>
              {tAuth("configRequiredDescription")}
            </AlertDescription>
          </Alert>
        )}

        {/* Contextual Notice Explaining Why Sign-In Is Needed */}
        {redirectReasonNotice && !isAuthBusy && (
          <Alert
            variant="info"
            data-auth-redirect-reason={redirectReason || "auth_required"}
          >
            <ShieldAlert aria-hidden="true" />
            <AlertTitle>{redirectReasonNotice.title}</AlertTitle>
            <AlertDescription>
              {redirectReasonNotice.description}
            </AlertDescription>
          </Alert>
        )}

        {isVerified && !serverError && !unconfirmedEmail && !isAuthBusy && (
          <Alert variant="success">
            <CheckCircle2 aria-hidden="true" />
            <AlertDescription>
              {tAuth("feedback.emailVerifiedNotice")}
            </AlertDescription>
          </Alert>
        )}

        {unconfirmedEmail ? (
          <EmailOtpVerification
            email={unconfirmedEmail}
            mode="signup"
            locale={locale}
            nextPath={nextPath}
            initialSent={false}
            onBack={() => setUnconfirmedEmail(null)}
          />
        ) : (
          <>
            {serverError && (
              <Alert variant="destructive">
                <AlertCircle aria-hidden="true" />
                <AlertDescription>{serverError}</AlertDescription>
              </Alert>
            )}

            <ActionLoadingBanner
              active={isAuthBusy}
              phase={isSuccess ? "redirecting" : "verifying"}
              title={
                isSuccess
                  ? tAuth("feedback.loginSuccessTitle")
                  : tAuth("loading.signingInTitle")
              }
              description={
                isSuccess
                  ? tAuth("feedback.loginSuccessDescription")
                  : tAuth("loading.signingInDesc")
              }
              steps={[
                {
                  label: tAuth("loading.loginStepVerify"),
                  state: isSuccess ? "done" : "active",
                },
                {
                  label: tAuth("loading.loginStepRedirect"),
                  state: isSuccess ? "active" : "pending",
                },
              ]}
            />

            <form
              ref={formRef}
              onSubmit={handleSubmit(onPasswordSubmit, handleInvalidSubmit)}
              noValidate
              className="space-y-4"
            >
              <RequiredFieldsLegend />

              <div className="space-y-2">
                <Label htmlFor="login-email" required>
                  {tAuth("emailLabel")}
                </Label>
                <Input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  dir="ltr"
                  placeholder={tAuth("emailPlaceholder")}
                  disabled={isAuthBusy}
                  aria-required="true"
                  aria-invalid={Boolean(errors.email)}
                  aria-describedby={
                    errors.email ? "login-email-error" : undefined
                  }
                  {...register("email")}
                />
                <FormFieldError
                  id="login-email-error"
                  message={errors.email?.message}
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="login-password" required>
                    {tAuth("passwordLabel")}
                  </Label>
                  <Link
                    href={ROUTES.auth.forgotPassword}
                    className="text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs"
                  >
                    {tAuth("forgotPasswordLink")}
                  </Link>
                </div>
                <PasswordInput
                  id="login-password"
                  autoComplete="current-password"
                  placeholder={tAuth("passwordPlaceholder")}
                  showPasswordLabel={tAuth("showPassword")}
                  hidePasswordLabel={tAuth("hidePassword")}
                  disabled={isAuthBusy}
                  aria-required="true"
                  aria-invalid={Boolean(errors.password)}
                  aria-describedby={
                    errors.password ? "login-password-error" : undefined
                  }
                  {...register("password")}
                />
                <FormFieldError
                  id="login-password-error"
                  message={errors.password?.message}
                />
              </div>

              <Button
                type="submit"
                className="w-full"
                isLoading={isAuthBusy}
                disabled={isAuthBusy}
              >
                {isSuccess
                  ? tAuth("redirectingToAccount")
                  : isSubmitting
                    ? tAuth("signingIn")
                    : tAuth("signInSubmit")}
              </Button>
            </form>
          </>
        )}

        {/* Prominent "Continue as Guest" / Return to Public Marketplace Action */}
        <div className="space-y-3 pt-2">
          <div className="flex items-center gap-3">
            <Separator className="flex-1" />
            <span className="shrink-0 text-xs text-muted-foreground">
              {tAuth("guestBrowsing.dividerOr")}
            </span>
            <Separator className="flex-1" />
          </div>

          <Button
            asChild
            variant="outline"
            className="w-full gap-2"
            data-continue-as-guest="true"
          >
            <Link href={ROUTES.home}>
              <Compass className="size-4 text-primary" aria-hidden="true" />
              <span>{tAuth("guestBrowsing.continueAsGuest")}</span>
            </Link>
          </Button>
        </div>
      </CardContent>

      <CardFooter className="flex flex-wrap items-center justify-center gap-1.5 border-t border-border pt-5 text-sm">
        <span className="text-muted-foreground">{tAuth("noAccountPrompt")}</span>
        <Link
          href={registerHref}
          className="font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs"
        >
          {tAuth("createAccountLink")}
        </Link>
      </CardFooter>
    </Card>
  );
}
