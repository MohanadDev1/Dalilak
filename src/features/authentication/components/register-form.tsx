"use client";

import * as React from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { AlertCircle, Compass, Info } from "lucide-react";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";

import { ActionLoadingBanner } from "@/components/shared/action-loading-banner";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Input,
  Label,
} from "@/components/ui";
import { ROUTES } from "@/lib/constants";
import { startNavigationProgress } from "@/lib/navigation-progress";
import { Link, useRouter } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import { registerAction } from "../actions";
import { createRegisterSchema, type RegisterFormValues } from "../schemas";
import { EmailOtpVerification } from "./email-otp-verification";
import { PasswordInput } from "./password-input";

export interface RegisterFormProps {
  locale: Locale;
  nextPath?: string;
  isConfigured: boolean;
}

export function RegisterForm({
  locale,
  nextPath,
  isConfigured,
}: RegisterFormProps) {
  const tAuth = useTranslations("Authentication");
  const tValidation = useTranslations("Validation");
  const router = useRouter();

  const [serverError, setServerError] = React.useState<string | null>(null);
  const [verificationEmail, setVerificationEmail] = React.useState<
    string | null
  >(null);
  const [isImmediateSuccess, setIsImmediateSuccess] = React.useState(false);

  const schema = React.useMemo(
    () =>
      createRegisterSchema({
        required: tValidation("required"),
        invalidEmail: tValidation("invalidEmail"),
        fullNameMinLength: tValidation("fullNameMinLength"),
        fullNameMaxLength: tValidation("fullNameMaxLength"),
        passwordRequired: tValidation("passwordRequired"),
        passwordMinLength: tValidation("passwordMinLength"),
        passwordMaxLength: tValidation("passwordMaxLength"),
        passwordComplexity: tValidation("passwordComplexity"),
        confirmPasswordRequired: tValidation("confirmPasswordRequired"),
        passwordMismatch: tValidation("passwordMismatch"),
      }),
    [tValidation],
  );

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<RegisterFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      fullName: "",
      email: "",
      password: "",
      confirmPassword: "",
    },
  });

  const onSubmit = async (values: RegisterFormValues) => {
    setServerError(null);
    setVerificationEmail(null);
    setIsImmediateSuccess(false);

    let result;
    try {
      result = await registerAction(values, locale);
    } catch {
      setServerError(tAuth("errors.genericError"));
      return;
    }

    if (!result.success) {
      if (result.error.fieldErrors) {
        for (const [field, messages] of Object.entries(
          result.error.fieldErrors,
        )) {
          const firstMessage = messages?.[0];
          if (
            firstMessage &&
            (field === "fullName" ||
              field === "email" ||
              field === "password" ||
              field === "confirmPassword")
          ) {
            setError(field, { type: "server", message: firstMessage });
          }
        }
      } else {
        setServerError(result.error.message);
      }
      return;
    }

    if (result.data.requiresEmailVerification) {
      setVerificationEmail(result.data.email);
      return;
    }

    setIsImmediateSuccess(true);
    startNavigationProgress(tAuth("redirectingToAccount"));
    router.push(nextPath ?? result.data.redirectTo ?? ROUTES.customer.root);
    router.refresh();
  };

  const isAuthBusy = isSubmitting || isImmediateSuccess;

  return (
    <Card className="border-border shadow-md">
      <CardHeader className="space-y-1.5">
        <CardTitle className="text-2xl font-bold tracking-tight">
          {tAuth("signUpTitle")}
        </CardTitle>
        <CardDescription>{tAuth("signUpSubtitle")}</CardDescription>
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

        {serverError && (
          <Alert variant="destructive">
            <AlertCircle aria-hidden="true" />
            <AlertDescription>{serverError}</AlertDescription>
          </Alert>
        )}

        <ActionLoadingBanner
          active={isAuthBusy}
          phase={isImmediateSuccess ? "redirecting" : "submitting"}
          title={
            isImmediateSuccess
              ? tAuth("feedback.registerSuccessTitle")
              : tAuth("loading.signingUpTitle")
          }
          description={
            isImmediateSuccess
              ? tAuth("feedback.registerSuccessDescription")
              : tAuth("loading.signingUpDesc")
          }
          steps={[
            {
              label: tAuth("loading.registerStepCreate"),
              state: isImmediateSuccess ? "done" : "active",
            },
            {
              label: tAuth("loading.registerStepVerify"),
              state: isImmediateSuccess ? "active" : "pending",
            },
          ]}
        />

        {verificationEmail ? (
          <EmailOtpVerification
            email={verificationEmail}
            mode="signup"
            locale={locale}
            nextPath={nextPath}
            initialSent={true}
            onBack={() => setVerificationEmail(null)}
          />
        ) : (
          <form
            onSubmit={handleSubmit(onSubmit)}
            noValidate
            className="space-y-4"
          >
            <div className="space-y-2">
              <Label htmlFor="register-full-name">
                {tAuth("fullNameLabel")}
              </Label>
              <Input
                id="register-full-name"
                type="text"
                autoComplete="name"
                placeholder={tAuth("fullNamePlaceholder")}
                disabled={isAuthBusy}
                aria-invalid={Boolean(errors.fullName)}
                aria-describedby={
                  errors.fullName ? "register-full-name-error" : undefined
                }
                {...register("fullName")}
              />
              {errors.fullName && (
                <p
                  id="register-full-name-error"
                  role="alert"
                  className="text-xs font-medium text-destructive"
                >
                  {errors.fullName.message}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="register-email">{tAuth("emailLabel")}</Label>
              <Input
                id="register-email"
                type="email"
                autoComplete="email"
                dir="ltr"
                placeholder={tAuth("emailPlaceholder")}
                disabled={isAuthBusy}
                aria-invalid={Boolean(errors.email)}
                aria-describedby={
                  errors.email ? "register-email-error" : undefined
                }
                {...register("email")}
              />
              {errors.email && (
                <p
                  id="register-email-error"
                  role="alert"
                  className="text-xs font-medium text-destructive"
                >
                  {errors.email.message}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="register-password">
                {tAuth("passwordLabel")}
              </Label>
              <PasswordInput
                id="register-password"
                autoComplete="new-password"
                placeholder={tAuth("newPasswordPlaceholder")}
                showPasswordLabel={tAuth("showPassword")}
                hidePasswordLabel={tAuth("hidePassword")}
                disabled={isAuthBusy}
                aria-invalid={Boolean(errors.password)}
                aria-describedby={
                  errors.password
                    ? "register-password-error"
                    : "register-password-hint"
                }
                {...register("password")}
              />
              {errors.password ? (
                <p
                  id="register-password-error"
                  role="alert"
                  className="text-xs font-medium text-destructive"
                >
                  {errors.password.message}
                </p>
              ) : (
                <p
                  id="register-password-hint"
                  className="text-xs text-muted-foreground"
                >
                  {tAuth("passwordHint")}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="register-confirm-password">
                {tAuth("confirmPasswordLabel")}
              </Label>
              <PasswordInput
                id="register-confirm-password"
                autoComplete="new-password"
                placeholder={tAuth("confirmPasswordPlaceholder")}
                showPasswordLabel={tAuth("showPassword")}
                hidePasswordLabel={tAuth("hidePassword")}
                disabled={isAuthBusy}
                aria-invalid={Boolean(errors.confirmPassword)}
                aria-describedby={
                  errors.confirmPassword
                    ? "register-confirm-password-error"
                    : undefined
                }
                {...register("confirmPassword")}
              />
              {errors.confirmPassword && (
                <p
                  id="register-confirm-password-error"
                  role="alert"
                  className="text-xs font-medium text-destructive"
                >
                  {errors.confirmPassword.message}
                </p>
              )}
            </div>

            <Button
              type="submit"
              className="w-full"
              isLoading={isAuthBusy}
              disabled={isAuthBusy}
            >
              {isImmediateSuccess
                ? tAuth("redirectingToAccount")
                : isSubmitting
                  ? tAuth("signingUp")
                  : tAuth("signUpSubmit")}
            </Button>
          </form>
        )}

        <div className="pt-1">
          <Button asChild variant="outline" className="w-full gap-2">
            <Link href={ROUTES.home}>
              <Compass className="size-4 text-primary" aria-hidden="true" />
              <span>{tAuth("guestBrowsing.continueAsGuest")}</span>
            </Link>
          </Button>
        </div>
      </CardContent>

      <CardFooter className="flex flex-wrap items-center justify-center gap-1.5 border-t border-border pt-5 text-sm">
        <span className="text-muted-foreground">
          {tAuth("haveAccountPrompt")}
        </span>
        <Link
          href={ROUTES.auth.login}
          className="font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs"
        >
          {tAuth("signInLink")}
        </Link>
      </CardFooter>
    </Card>
  );
}
