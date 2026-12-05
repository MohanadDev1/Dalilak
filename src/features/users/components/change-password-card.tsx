"use client";

import * as React from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";

import { FormFieldError } from "@/components/shared/form-field-error";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { changePasswordAction } from "@/features/authentication/actions";
import {
  createChangePasswordSchema,
  type ChangePasswordFormValues,
} from "@/features/authentication/schemas";
import { logFrontendError, resolveUserFacingErrorMessage } from "@/lib/errors";
import {
  createRhfInvalidHandler,
  focusFirstInvalidField,
} from "@/lib/form-validation";
import type { Locale } from "@/types";

export interface ChangePasswordCardProps {
  locale: Locale;
}

/**
 * Authenticated Account Security — Password Change Card.
 * Requires current password reauthentication on the server and enforces
 * Dalilak's password complexity rules.
 */
export function ChangePasswordCard({ locale }: ChangePasswordCardProps) {
  const tAuth = useTranslations("Authentication");
  const tValidation = useTranslations("Validation");

  const [showCurrent, setShowCurrent] = React.useState(false);
  const [showNew, setShowNew] = React.useState(false);
  const [showConfirm, setShowConfirm] = React.useState(false);
  const [serverError, setServerError] = React.useState<string | null>(null);
  const [isSuccess, setIsSuccess] = React.useState(false);

  const schema = React.useMemo(
    () =>
      createChangePasswordSchema({
        required: tValidation("required"),
        passwordRequired: tValidation("passwordRequired"),
        passwordMinLength: tValidation("passwordMinLength"),
        passwordMaxLength: tValidation("passwordMaxLength"),
        passwordComplexity: tValidation("passwordComplexity"),
        confirmPasswordRequired: tValidation("confirmPasswordRequired"),
        passwordMismatch: tValidation("passwordMismatch"),
        currentPasswordRequired: tAuth("changePassword.currentPasswordRequired"),
        passwordMustDiffer: tAuth("changePassword.passwordMustDiffer"),
      }),
    [tAuth, tValidation],
  );

  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ChangePasswordFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      currentPassword: "",
      newPassword: "",
      confirmPassword: "",
    },
  });

  const formRef = React.useRef<HTMLFormElement | null>(null);
  const handleInvalidSubmit = React.useMemo(
    () => createRhfInvalidHandler<ChangePasswordFormValues>(formRef),
    [],
  );

  const onSubmit = async (values: ChangePasswordFormValues) => {
    setServerError(null);
    setIsSuccess(false);

    let result;
    try {
      result = await changePasswordAction(values, locale);
    } catch (err) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "ChangePasswordCard.submit",
      });
      setServerError(resolveUserFacingErrorMessage(err, locale));
      return;
    }

    if (!result.success) {
      if (result.error.fieldErrors) {
        for (const [field, messages] of Object.entries(
          result.error.fieldErrors,
        )) {
          const firstMsg = messages?.[0];
          if (firstMsg && field in values) {
            setError(field as keyof ChangePasswordFormValues, {
              type: "server",
              message: firstMsg,
            });
          }
        }
        focusFirstInvalidField(formRef.current);
      } else {
        setServerError(
          resolveUserFacingErrorMessage(result.error, locale, {
            domainMessage: result.error.message,
          }),
        );
      }
      return;
    }

    reset();
    setIsSuccess(true);
  };

  return (
    <Card id="security" className="scroll-mt-24" data-account-security-card="true">
      <CardHeader>
        <div className="flex items-center gap-2.5">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
            <KeyRound className="size-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <CardTitle>{tAuth("changePassword.sectionTitle")}</CardTitle>
            <CardDescription>
              {tAuth("changePassword.sectionDescription")}
            </CardDescription>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {serverError && (
          <Alert variant="destructive">
            <AlertCircle className="size-4" aria-hidden="true" />
            <AlertDescription>{serverError}</AlertDescription>
          </Alert>
        )}

        {isSuccess && (
          <Alert variant="success">
            <CheckCircle2 className="size-4" aria-hidden="true" />
            <AlertTitle>{tAuth("changePassword.successTitle")}</AlertTitle>
            <AlertDescription>
              {tAuth("changePassword.successDescription")}
            </AlertDescription>
          </Alert>
        )}

        <form
          ref={formRef}
          onSubmit={handleSubmit(onSubmit, handleInvalidSubmit)}
          noValidate
          className="space-y-4"
        >
          <div className="space-y-2">
            <Label htmlFor="account-current-password" required>
              {tAuth("changePassword.currentPasswordLabel")}
            </Label>
            <div className="relative">
              <Input
                id="account-current-password"
                type={showCurrent ? "text" : "password"}
                autoComplete="current-password"
                dir="ltr"
                disabled={isSubmitting}
                aria-required="true"
                aria-invalid={Boolean(errors.currentPassword)}
                aria-describedby={
                  errors.currentPassword
                    ? "account-current-password-error"
                    : undefined
                }
                className="pe-10"
                {...register("currentPassword")}
              />
              <button
                type="button"
                onClick={() => setShowCurrent((prev) => !prev)}
                aria-label={
                  showCurrent ? tAuth("hidePassword") : tAuth("showPassword")
                }
                className="absolute end-2.5 top-1/2 -translate-y-1/2 rounded-sm p-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
              >
                {showCurrent ? (
                  <EyeOff className="size-4" aria-hidden="true" />
                ) : (
                  <Eye className="size-4" aria-hidden="true" />
                )}
              </button>
            </div>
            <FormFieldError
              id="account-current-password-error"
              message={errors.currentPassword?.message}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="account-new-password" required>
                {tAuth("changePassword.newPasswordLabel")}
              </Label>
              <div className="relative">
                <Input
                  id="account-new-password"
                  type={showNew ? "text" : "password"}
                  autoComplete="new-password"
                  dir="ltr"
                  disabled={isSubmitting}
                  aria-required="true"
                  aria-invalid={Boolean(errors.newPassword)}
                  aria-describedby={
                    errors.newPassword
                      ? "account-new-password-error"
                      : "account-new-password-hint"
                  }
                  className="pe-10"
                  {...register("newPassword")}
                />
                <button
                  type="button"
                  onClick={() => setShowNew((prev) => !prev)}
                  aria-label={
                    showNew ? tAuth("hidePassword") : tAuth("showPassword")
                  }
                  className="absolute end-2.5 top-1/2 -translate-y-1/2 rounded-sm p-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
                >
                  {showNew ? (
                    <EyeOff className="size-4" aria-hidden="true" />
                  ) : (
                    <Eye className="size-4" aria-hidden="true" />
                  )}
                </button>
              </div>
              {errors.newPassword ? (
                <FormFieldError
                  id="account-new-password-error"
                  message={errors.newPassword.message}
                />
              ) : (
                <p
                  id="account-new-password-hint"
                  className="text-xs text-muted-foreground"
                >
                  {tAuth("passwordHint")}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="account-confirm-password" required>
                {tAuth("confirmPasswordLabel")}
              </Label>
              <div className="relative">
                <Input
                  id="account-confirm-password"
                  type={showConfirm ? "text" : "password"}
                  autoComplete="new-password"
                  dir="ltr"
                  disabled={isSubmitting}
                  aria-required="true"
                  aria-invalid={Boolean(errors.confirmPassword)}
                  aria-describedby={
                    errors.confirmPassword
                      ? "account-confirm-password-error"
                      : undefined
                  }
                  className="pe-10"
                  {...register("confirmPassword")}
                />
                <button
                  type="button"
                  onClick={() => setShowConfirm((prev) => !prev)}
                  aria-label={
                    showConfirm ? tAuth("hidePassword") : tAuth("showPassword")
                  }
                  className="absolute end-2.5 top-1/2 -translate-y-1/2 rounded-sm p-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
                >
                  {showConfirm ? (
                    <EyeOff className="size-4" aria-hidden="true" />
                  ) : (
                    <Eye className="size-4" aria-hidden="true" />
                  )}
                </button>
              </div>
              <FormFieldError
                id="account-confirm-password-error"
                message={errors.confirmPassword?.message}
              />
            </div>
          </div>

          <div className="flex justify-end pt-1">
            <Button
              type="submit"
              variant="outline"
              isLoading={isSubmitting}
              disabled={isSubmitting}
              className="gap-2"
            >
              {!isSubmitting && <Lock className="size-4" aria-hidden="true" />}
              <span>
                {isSubmitting
                  ? tAuth("updatingPassword")
                  : tAuth("changePassword.submitButton")}
              </span>
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
