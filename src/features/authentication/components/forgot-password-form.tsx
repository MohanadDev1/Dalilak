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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ROUTES } from "@/lib/constants";
import {
  createRhfInvalidHandler,
  focusFirstInvalidField,
} from "@/lib/form-validation";
import { Link } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import { forgotPasswordAction } from "../actions";
import {
  createForgotPasswordSchema,
  type ForgotPasswordFormValues,
} from "../schemas";
import { EmailOtpVerification } from "./email-otp-verification";

export interface ForgotPasswordFormProps {
  locale: Locale;
  isConfigured: boolean;
}

export function ForgotPasswordForm({
  locale,
  isConfigured,
}: ForgotPasswordFormProps) {
  const tAuth = useTranslations("Authentication");
  const tValidation = useTranslations("Validation");

  const [serverError, setServerError] = React.useState<string | null>(null);
  const [submittedEmail, setSubmittedEmail] = React.useState<string | null>(
    null,
  );

  const schema = React.useMemo(
    () =>
      createForgotPasswordSchema({
        required: tValidation("required"),
        invalidEmail: tValidation("invalidEmail"),
      }),
    [tValidation],
  );

  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<ForgotPasswordFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      email: "",
    },
  });

  const formRef = React.useRef<HTMLFormElement | null>(null);
  const handleInvalidSubmit = React.useMemo(
    () => createRhfInvalidHandler<ForgotPasswordFormValues>(formRef),
    [],
  );

  const onSubmit = async (values: ForgotPasswordFormValues) => {
    setServerError(null);
    setSubmittedEmail(null);

    let result;
    try {
      result = await forgotPasswordAction(values, locale);
    } catch {
      setServerError(tAuth("errors.genericError"));
      return;
    }

    if (!result.success) {
      const emailErr = result.error.fieldErrors?.email?.[0];
      if (emailErr) {
        setError("email", { type: "server", message: emailErr });
        focusFirstInvalidField(formRef.current);
      } else {
        setServerError(result.error.message);
      }
      return;
    }

    setSubmittedEmail(result.data.email);
  };

  return (
    <Card className="border-border shadow-md">
      <CardHeader className="space-y-1.5">
        <CardTitle className="text-2xl font-bold tracking-tight">
          {tAuth("forgotPasswordTitle")}
        </CardTitle>
        <CardDescription>{tAuth("forgotPasswordSubtitle")}</CardDescription>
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
          active={isSubmitting}
          phase="sending"
          title={tAuth("loading.sendingRecoveryTitle")}
          description={tAuth("loading.sendingRecoveryDesc")}
        />

        {submittedEmail ? (
          <EmailOtpVerification
            email={submittedEmail}
            mode="recovery"
            locale={locale}
            initialSent={true}
            onBack={() => {
              setSubmittedEmail(null);
              setServerError(null);
              reset();
            }}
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
              <Label htmlFor="forgot-password-email" required>
                {tAuth("emailLabel")}
              </Label>
              <Input
                id="forgot-password-email"
                type="email"
                autoComplete="email"
                dir="ltr"
                placeholder={tAuth("emailPlaceholder")}
                disabled={isSubmitting}
                aria-required="true"
                aria-invalid={Boolean(errors.email)}
                aria-describedby={
                  errors.email ? "forgot-password-email-error" : undefined
                }
                {...register("email")}
              />
              <FormFieldError
                id="forgot-password-email-error"
                message={errors.email?.message}
              />
            </div>

            <Button
              type="submit"
              className="w-full"
              isLoading={isSubmitting}
              disabled={isSubmitting}
            >
              {isSubmitting
                ? tAuth("sendingRecoveryLink")
                : tAuth("forgotPasswordSubmit")}
            </Button>
          </form>
        )}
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
