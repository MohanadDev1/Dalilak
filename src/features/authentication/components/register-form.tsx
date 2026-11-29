"use client";

import * as React from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { AlertCircle, Compass, Info } from "lucide-react";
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
import { ROUTES } from "@/lib/constants";
import { logFrontendError, resolveUserFacingErrorMessage } from "@/lib/errors";
import {
  createRhfInvalidHandler,
  focusFirstInvalidField,
} from "@/lib/form-validation";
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

  const formRef = React.useRef<HTMLFormElement | null>(null);
  const handleInvalidSubmit = React.useMemo(
    () => createRhfInvalidHandler<RegisterFormValues>(formRef),
    [],
  );

  const onSubmit = async (values: RegisterFormValues) => {
    setServerError(null);
    setVerificationEmail(null);
    setIsImmediateSuccess(false);

    let result;
    try {
      result = await registerAction(values, locale);
    } catch (err) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "RegisterForm.submit",
      });
      setServerError(
        resolveUserFacingErrorMessage(err, locale, {
          fallback: tAuth("errors.genericError"),
        }),
      );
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
        focusFirstInvalidField(formRef.current);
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
            ref={formRef}
            onSubmit={handleSubmit(onSubmit, handleInvalidSubmit)}
            noValidate
            className="space-y-4"
          >
            <RequiredFieldsLegend />

            <div className="space-y-2">
              <Label htmlFor="register-full-name" required>
                {tAuth("fullNameLabel")}
              </Label>
              <Input
                id="register-full-name"
                type="text"
                autoComplete="name"
                placeholder={tAuth("fullNamePlaceholder")}
                disabled={isAuthBusy}
                aria-required="true"
                aria-invalid={Boolean(errors.fullName)}
                aria-describedby={
                  errors.fullName ? "register-full-name-error" : undefined
                }
                {...register("fullName")}
              />
              <FormFieldError
                id="register-full-name-error"
                message={errors.fullName?.message}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="register-email" required>
                {tAuth("emailLabel")}
              </Label>
              <Input
                id="register-email"
                type="email"
                autoComplete="email"
                dir="ltr"
                placeholder={tAuth("emailPlaceholder")}
                disabled={isAuthBusy}
                aria-required="true"
                aria-invalid={Boolean(errors.email)}
                aria-describedby={
                  errors.email ? "register-email-error" : undefined
                }
                {...register("email")}
              />
              <FormFieldError
                id="register-email-error"
                message={errors.email?.message}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="register-password" required>
                {tAuth("passwordLabel")}
              </Label>
              <PasswordInput
                id="register-password"
                autoComplete="new-password"
                placeholder={tAuth("newPasswordPlaceholder")}
                showPasswordLabel={tAuth("showPassword")}
                hidePasswordLabel={tAuth("hidePassword")}
                disabled={isAuthBusy}
                aria-required="true"
                aria-invalid={Boolean(errors.password)}
                aria-describedby={
                  errors.password
                    ? "register-password-error"
                    : "register-password-hint"
                }
                {...register("password")}
              />
              {errors.password ? (
                <FormFieldError
                  id="register-password-error"
                  message={errors.password.message}
                />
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
              <Label htmlFor="register-confirm-password" required>
                {tAuth("confirmPasswordLabel")}
              </Label>
              <PasswordInput
                id="register-confirm-password"
                autoComplete="new-password"
                placeholder={tAuth("confirmPasswordPlaceholder")}
                showPasswordLabel={tAuth("showPassword")}
                hidePasswordLabel={tAuth("hidePassword")}
                disabled={isAuthBusy}
                aria-required="true"
                aria-invalid={Boolean(errors.confirmPassword)}
                aria-describedby={
                  errors.confirmPassword
                    ? "register-confirm-password-error"
                    : undefined
                }
                {...register("confirmPassword")}
              />
              <FormFieldError
                id="register-confirm-password-error"
                message={errors.confirmPassword?.message}
              />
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
