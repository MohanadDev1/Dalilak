import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { RegisterForm } from "@/features/authentication";
import { ROUTES } from "@/lib/constants";
import { isSupabaseConfigured } from "@/lib/env";
import { isValidLocale, routing } from "@/lib/i18n/routing";

interface RegisterPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: RegisterPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const tAuth = await getTranslations({
    locale: resolvedLocale,
    namespace: "Authentication",
  });

  return {
    title: tAuth("signUpTitle"),
    description: tAuth("signUpSubtitle"),
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.auth.register}`,
      languages: {
        ar: `/ar${ROUTES.auth.register}`,
        en: `/en${ROUTES.auth.register}`,
      },
    },
  };
}

export default async function RegisterPage({ params }: RegisterPageProps) {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  return (
    <RegisterForm
      locale={resolvedLocale}
      isConfigured={isSupabaseConfigured()}
    />
  );
}
