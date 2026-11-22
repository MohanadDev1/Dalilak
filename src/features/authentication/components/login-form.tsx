"use client";

import * as React from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { AlertCircle, CheckCircle2, Info } from "lucide-react";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";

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
import { Link, useRouter } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import { loginAction } from "../actions";
import { createLoginSchema, type LoginFormValues } from "../schemas";
import { PasswordInput } from "./password-input";

export interface LoginFormProps {
  locale: Locale;
  nextPath?: string;
  initialErrorCode?: string;
  isVerified?: boolean;
  isConfigured: boolean;
}

export function LoginForm({
  locale,
  nextPath,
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

  const onSubmit = async (values: LoginFormValues) => {
    setServerError(null);
    setIsSuccess(false);

    const result = await loginAction(
      {
        ...values,
        next: nextPath,
      },
      locale,
    );

    if (!result.success) {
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
      } else {
        setServerError(result.error.message);
      }
      return;
    }

    setIsSuccess(true);
    router.push(result.data.redirectTo);
    router.refresh();
  };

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

        {isVerified && !serverError && (
          <Alert variant="success">
            <CheckCircle2 aria-hidden="true" />
            <AlertDescription>
              {tAuth("feedback.emailVerifiedNotice")}
            </AlertDescription>
          </Alert>
        )}

        {serverError && (
          <Alert variant="destructive">
            <AlertCircle aria-hidden="true" />
            <AlertDescription>{serverError}</AlertDescription>
          </Alert>
        )}

        {isSuccess && (
          <Alert variant="success">
            <CheckCircle2 aria-hidden="true" />
            <AlertTitle>{tAuth("feedback.loginSuccessTitle")}</AlertTitle>
            <AlertDescription>
              {tAuth("feedback.loginSuccessDescription")}
            </AlertDescription>
          </Alert>
        )}

        <form
          onSubmit={handleSubmit(onSubmit)}
          noValidate
          className="space-y-4"
        >
          <div className="space-y-2">
            <Label htmlFor="login-email">{tAuth("emailLabel")}</Label>
            <Input
              id="login-email"
              type="email"
              autoComplete="email"
              dir="ltr"
              placeholder={tAuth("emailPlaceholder")}
              disabled={isSubmitting || isSuccess}
              aria-invalid={Boolean(errors.email)}
              aria-describedby={errors.email ? "login-email-error" : undefined}
              {...register("email")}
            />
            {errors.email && (
              <p
                id="login-email-error"
                role="alert"
                className="text-xs font-medium text-destructive"
              >
                {errors.email.message}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="login-password">{tAuth("passwordLabel")}</Label>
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
              disabled={isSubmitting || isSuccess}
              aria-invalid={Boolean(errors.password)}
              aria-describedby={
                errors.password ? "login-password-error" : undefined
              }
              {...register("password")}
            />
            {errors.password && (
              <p
                id="login-password-error"
                role="alert"
                className="text-xs font-medium text-destructive"
              >
                {errors.password.message}
              </p>
            )}
          </div>

          <Button
            type="submit"
            className="w-full"
            isLoading={isSubmitting}
            disabled={isSubmitting || isSuccess}
          >
            {isSubmitting ? tAuth("signingIn") : tAuth("signInSubmit")}
          </Button>
        </form>
      </CardContent>

      <CardFooter className="flex flex-wrap items-center justify-center gap-1.5 border-t border-border pt-5 text-sm">
        <span className="text-muted-foreground">{tAuth("noAccountPrompt")}</span>
        <Link
          href={ROUTES.auth.register}
          className="font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs"
        >
          {tAuth("createAccountLink")}
        </Link>
      </CardFooter>
    </Card>
  );
}
