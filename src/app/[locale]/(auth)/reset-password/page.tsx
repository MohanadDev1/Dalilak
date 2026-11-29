import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { ResetPasswordForm } from "@/features/authentication/components/reset-password-form";
import { ROUTES } from "@/lib/constants";
import { isSupabaseConfigured } from "@/lib/env";
import { isValidLocale, routing } from "@/lib/i18n/routing";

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

  return (
    <ResetPasswordForm
      locale={resolvedLocale}
      isConfigured={isSupabaseConfigured()}
    />
  );
}
