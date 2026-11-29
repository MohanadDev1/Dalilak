"use client";

import * as React from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { AlertCircle, ArrowLeft, Info } from "lucide-react";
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
import { Label } from "@/components/ui/label";
import { ROUTES } from "@/lib/constants";
import {
  createRhfInvalidHandler,
  focusFirstInvalidField,
} from "@/lib/form-validation";
import { startNavigationProgress } from "@/lib/navigation-progress";
import { Link, useRouter } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import { updatePasswordAction } from "../actions";
import {
  createUpdatePasswordSchema,
  type UpdatePasswordFormValues,
} from "../schemas";
import { PasswordInput } from "./password-input";

export interface ResetPasswordFormProps {
  locale: Locale;
  isConfigured: boolean;
}

export function ResetPasswordForm({
  locale,
  isConfigured,
}: ResetPasswordFormProps) {
  const tAuth = useTranslations("Authentication");
  const tValidation = useTranslations("Validation");
  const router = useRouter();

  const [serverError, setServerError] = React.useState<string | null>(null);
  const [isSuccess, setIsSuccess] = React.useState(false);

  const schema = React.useMemo(
    () =>
      createUpdatePasswordSchema({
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
  } = useForm<UpdatePasswordFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      password: "",
      confirmPassword: "",
    },
  });

  const formRef = React.useRef<HTMLFormElement | null>(null);
  const handleInvalidSubmit = React.useMemo(
    () => createRhfInvalidHandler<UpdatePasswordFormValues>(formRef),
    [],
  );

  const onSubmit = async (values: UpdatePasswordFormValues) => {
    setServerError(null);
    setIsSuccess(false);

    let result;
    try {
      result = await updatePasswordAction(values, locale);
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
            (field === "password" || field === "confirmPassword")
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

  return (
    <Card className="border-border shadow-md">
      <CardHeader className="space-y-1.5">
        <CardTitle className="text-2xl font-bold tracking-tight">
          {tAuth("resetPasswordTitle")}
        </CardTitle>
        <CardDescription>{tAuth("resetPasswordSubtitle")}</CardDescription>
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
          phase={isSuccess ? "redirecting" : "submitting"}
          title={
            isSuccess
              ? tAuth("feedback.passwordUpdatedTitle")
              : tAuth("loading.updatingPasswordTitle")
          }
          description={
            isSuccess
              ? tAuth("feedback.passwordUpdatedDescription")
              : tAuth("loading.updatingPasswordDesc")
          }
        />

        <form
          ref={formRef}
          onSubmit={handleSubmit(onSubmit, handleInvalidSubmit)}
          noValidate
          className="space-y-4"
        >
          <RequiredFieldsLegend />

          <div className="space-y-2">
            <Label htmlFor="reset-password" required>
              {tAuth("newPasswordLabel")}
            </Label>
            <PasswordInput
              id="reset-password"
              autoComplete="new-password"
              placeholder={tAuth("newPasswordPlaceholder")}
              showPasswordLabel={tAuth("showPassword")}
              hidePasswordLabel={tAuth("hidePassword")}
              disabled={isAuthBusy}
              aria-required="true"
              aria-invalid={Boolean(errors.password)}
              aria-describedby={
                errors.password ? "reset-password-error" : "reset-password-hint"
              }
              {...register("password")}
            />
            {errors.password ? (
              <FormFieldError
                id="reset-password-error"
                message={errors.password.message}
              />
            ) : (
              <p
                id="reset-password-hint"
                className="text-xs text-muted-foreground"
              >
                {tAuth("passwordHint")}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="reset-confirm-password" required>
              {tAuth("confirmPasswordLabel")}
            </Label>
            <PasswordInput
              id="reset-confirm-password"
              autoComplete="new-password"
              placeholder={tAuth("confirmPasswordPlaceholder")}
              showPasswordLabel={tAuth("showPassword")}
              hidePasswordLabel={tAuth("hidePassword")}
              disabled={isAuthBusy}
              aria-required="true"
              aria-invalid={Boolean(errors.confirmPassword)}
              aria-describedby={
                errors.confirmPassword
                  ? "reset-confirm-password-error"
                  : undefined
              }
              {...register("confirmPassword")}
            />
            <FormFieldError
              id="reset-confirm-password-error"
              message={errors.confirmPassword?.message}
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
                ? tAuth("updatingPassword")
                : tAuth("resetPasswordSubmit")}
          </Button>
        </form>
      </CardContent>

      <CardFooter className="flex items-center justify-center border-t border-border pt-5 text-sm">
        <Link
          href={ROUTES.auth.login}
          className="inline-flex items-center gap-1.5 font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs"
        >
          <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden="true" />
          <span>{tAuth("backToLogin")}</span>
        </Link>
      </CardFooter>
    </Card>
  );
}
