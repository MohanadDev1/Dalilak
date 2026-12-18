import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { LoginForm } from "@/features/authentication/components/login-form";
import { ROUTES } from "@/lib/constants";
import { isAuthBackendConfigured } from "@/lib/env";
import { isValidLocale, routing } from "@/lib/i18n/routing";
import { sanitizeRedirectPath } from "@/lib/supabase";

export const dynamic = "force-dynamic";

interface LoginPageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{
    next?: string;
    reason?: string;
    error?: string;
    verified?: string;
  }>;
}

export async function generateMetadata({
  params,
}: Omit<LoginPageProps, "searchParams">): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const tAuth = await getTranslations({
    locale: resolvedLocale,
    namespace: "Authentication",
  });

  return {
    title: tAuth("signInTitle"),
    description: tAuth("signInSubtitle"),
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.auth.login}`,
      languages: {
        ar: `/ar${ROUTES.auth.login}`,
        en: `/en${ROUTES.auth.login}`,
      },
    },
  };
}

export default async function LoginPage({
  params,
  searchParams,
}: LoginPageProps) {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const resolvedSearchParams = await searchParams;
  const safeNext = resolvedSearchParams.next
    ? sanitizeRedirectPath(resolvedSearchParams.next, ROUTES.customer.root)
    : undefined;

  return (
    <LoginForm
      locale={resolvedLocale}
      nextPath={safeNext}
      redirectReason={resolvedSearchParams.reason}
      initialErrorCode={resolvedSearchParams.error}
      isVerified={resolvedSearchParams.verified === "true"}
      isConfigured={isAuthBackendConfigured()}
    />
  );
}
