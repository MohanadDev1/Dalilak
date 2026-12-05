"use client";

import * as React from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { AlertCircle, Compass, Info } from "lucide-react";
import { useTranslations } from "next-intl";
import { useForm, useWatch } from "react-hook-form";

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
import { REGISTRATION_POLICY_LINKS } from "../constants";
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
        termsAcceptanceRequired: tValidation("termsAcceptanceRequired"),
      }),
    [tValidation],
  );

  const {
    register,
    control,
    handleSubmit,
    setError,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<RegisterFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      fullName: "",
      email: "",
      password: "",
      confirmPassword: "",
      acceptTerms: false,
    },
  });

  const hasAcceptedTerms = Boolean(
    useWatch({
      control,
      name: "acceptTerms",
      defaultValue: false,
    }),
  );
  const acceptTermsField = register("acceptTerms");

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
              field === "confirmPassword" ||
              field === "acceptTerms")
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

            {/* Mandatory Terms of Service & Service Policy Acceptance */}
            <div className="space-y-1.5 rounded-lg border border-border/80 bg-muted/25 p-3">
              <div className="flex items-start gap-2.5">
                <input
                  id="register-accept-terms"
                  name={acceptTermsField.name}
                  ref={acceptTermsField.ref}
                  type="checkbox"
                  checked={hasAcceptedTerms}
                  onBlur={acceptTermsField.onBlur}
                  onChange={(event) => {
                    setValue("acceptTerms", event.target.checked, {
                      shouldValidate: true,
                      shouldDirty: true,
                    });
                  }}
                  disabled={isAuthBusy}
                  aria-required="true"
                  aria-invalid={Boolean(errors.acceptTerms)}
                  aria-describedby={
                    errors.acceptTerms
                      ? "register-accept-terms-error"
                      : !REGISTRATION_POLICY_LINKS.termsOfServiceHref ||
                          !REGISTRATION_POLICY_LINKS.servicePolicyHref
                        ? "register-policy-pending-note"
                        : undefined
                  }
                  className="mt-0.5 size-4 shrink-0 rounded border border-input accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 cursor-pointer"
                />
                <label
                  htmlFor="register-accept-terms"
                  className="text-xs leading-relaxed text-foreground cursor-pointer select-none"
                >
                  {tAuth.rich("termsAcceptance.label", {
                    terms: (chunks) =>
                      REGISTRATION_POLICY_LINKS.termsOfServiceHref ? (
                        <Link
                          href={REGISTRATION_POLICY_LINKS.termsOfServiceHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-semibold text-primary underline underline-offset-4 hover:text-primary/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs"
                        >
                          {chunks}
                        </Link>
                      ) : (
                        <span className="font-semibold text-foreground underline decoration-dotted underline-offset-4">
                          {chunks}
                        </span>
                      ),
                    policy: (chunks) =>
                      REGISTRATION_POLICY_LINKS.servicePolicyHref ? (
                        <Link
                          href={REGISTRATION_POLICY_LINKS.servicePolicyHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-semibold text-primary underline underline-offset-4 hover:text-primary/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs"
                        >
                          {chunks}
                        </Link>
                      ) : (
                        <span className="font-semibold text-foreground underline decoration-dotted underline-offset-4">
                          {chunks}
                        </span>
                      ),
                  })}
                </label>
              </div>

              {(!REGISTRATION_POLICY_LINKS.termsOfServiceHref ||
                !REGISTRATION_POLICY_LINKS.servicePolicyHref) ? (
                <p
                  id="register-policy-pending-note"
                  className="ps-6 text-[11px] leading-relaxed text-muted-foreground"
                >
                  {tAuth("termsAcceptance.policyPagesPendingNote")}
                </p>
              ) : REGISTRATION_POLICY_LINKS.isDraftPendingApproval ? (
                <p
                  id="register-policy-pending-note"
                  className="ps-6 text-[11px] leading-relaxed text-muted-foreground"
                >
                  {tAuth("termsAcceptance.policyDraftReviewNote")}
                </p>
              ) : null}

              <FormFieldError
                id="register-accept-terms-error"
                message={errors.acceptTerms?.message}
              />
            </div>

            <Button
              type="submit"
              className="w-full"
              isLoading={isAuthBusy}
              disabled={isAuthBusy || !hasAcceptedTerms}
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
          href={
            nextPath
              ? `${ROUTES.auth.login}?next=${encodeURIComponent(nextPath)}`
              : ROUTES.auth.login
          }
          className="font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs"
        >
          {tAuth("signInLink")}
        </Link>
      </CardFooter>
    </Card>
  );
}
