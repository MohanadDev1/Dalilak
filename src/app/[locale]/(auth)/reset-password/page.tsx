import type { Metadata } from "next";
import { AlertCircle, ArrowLeft, KeyRound } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";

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
import { ResetPasswordForm } from "@/features/authentication/components/reset-password-form";
import { hasActiveRecoverySession } from "@/features/authentication/queries";
import { ROUTES } from "@/lib/constants";
import { isAuthBackendConfigured } from "@/lib/env";
import { Link } from "@/lib/i18n/navigation";
import { isValidLocale, routing } from "@/lib/i18n/routing";

export const dynamic = "force-dynamic";

interface ResetPasswordPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: ResetPasswordPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const tAuth = await getTranslations({
    locale: resolvedLocale,
    namespace: "Authentication",
  });

  return {
    title: tAuth("resetPasswordTitle"),
    description: tAuth("resetPasswordSubtitle"),
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.auth.resetPassword}`,
      languages: {
        ar: `/ar${ROUTES.auth.resetPassword}`,
        en: `/en${ROUTES.auth.resetPassword}`,
      },
    },
  };
}

export default async function ResetPasswordPage({
  params,
}: ResetPasswordPageProps) {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const configured = isAuthBackendConfigured();

  // Pre-verify active recovery session on the server (`BUG-07`) so visitors
  // with an expired or missing session immediately see a clear recovery CTA
  // instead of filling a form that would fail on submission.
  if (configured) {
    const hasRecoverySession = await hasActiveRecoverySession();
    if (!hasRecoverySession) {
      const tAuth = await getTranslations({
        locale: resolvedLocale,
        namespace: "Authentication",
      });

      return (
        <Card className="border-border shadow-md" data-reset-session-expired="true">
          <CardHeader className="space-y-1.5">
            <CardTitle className="text-2xl font-bold tracking-tight">
              {tAuth("resetPasswordTitle")}
            </CardTitle>
            <CardDescription>{tAuth("resetPasswordSubtitle")}</CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            <Alert variant="destructive">
              <AlertCircle aria-hidden="true" />
              <AlertTitle>{tAuth("resetSessionExpiredTitle")}</AlertTitle>
              <AlertDescription>
                {tAuth("resetSessionExpiredDescription")}
              </AlertDescription>
            </Alert>

            <Button asChild className="w-full gap-2">
              <Link href={ROUTES.auth.forgotPassword}>
                <KeyRound className="size-4" aria-hidden="true" />
                <span>{tAuth("requestNewResetCode")}</span>
              </Link>
            </Button>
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
  }

  return (
    <ResetPasswordForm
      locale={resolvedLocale}
      isConfigured={configured}
    />
  );
}
