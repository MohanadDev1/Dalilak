import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { RegisterForm } from "@/features/authentication/components/register-form";
import { ROUTES } from "@/lib/constants";
import { isAuthBackendConfigured } from "@/lib/env";
import { isValidLocale, routing } from "@/lib/i18n/routing";
import { sanitizeRedirectPath } from "@/lib/supabase";

export const dynamic = "force-dynamic";

interface RegisterPageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ next?: string }>;
}

export async function generateMetadata({
  params,
}: Omit<RegisterPageProps, "searchParams">): Promise<Metadata> {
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

export default async function RegisterPage({
  params,
  searchParams,
}: RegisterPageProps) {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const resolvedSearchParams = await searchParams;
  const safeNext = resolvedSearchParams.next
    ? sanitizeRedirectPath(resolvedSearchParams.next, ROUTES.customer.root)
    : undefined;

  return (
    <RegisterForm
      locale={resolvedLocale}
      nextPath={safeNext}
      isConfigured={isAuthBackendConfigured()}
    />
  );
}
