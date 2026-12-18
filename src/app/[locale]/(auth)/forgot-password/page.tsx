import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { ForgotPasswordForm } from "@/features/authentication/components/forgot-password-form";
import { ROUTES } from "@/lib/constants";
import { isAuthBackendConfigured } from "@/lib/env";
import { isValidLocale, routing } from "@/lib/i18n/routing";

export const dynamic = "force-dynamic";

interface ForgotPasswordPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: ForgotPasswordPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const tAuth = await getTranslations({
    locale: resolvedLocale,
    namespace: "Authentication",
  });

  return {
    title: tAuth("forgotPasswordTitle"),
    description: tAuth("forgotPasswordSubtitle"),
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.auth.forgotPassword}`,
      languages: {
        ar: `/ar${ROUTES.auth.forgotPassword}`,
        en: `/en${ROUTES.auth.forgotPassword}`,
      },
    },
  };
}

export default async function ForgotPasswordPage({
  params,
}: ForgotPasswordPageProps) {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  return (
    <ForgotPasswordForm
      locale={resolvedLocale}
      isConfigured={isAuthBackendConfigured()}
    />
  );
}
