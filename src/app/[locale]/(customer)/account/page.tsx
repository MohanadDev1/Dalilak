import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { requireAuthenticatedUser } from "@/features/authentication/queries";
import { ROUTES } from "@/lib/constants";
import { redirect } from "@/lib/i18n/navigation";
import { isValidLocale, routing } from "@/lib/i18n/routing";

export const dynamic = "force-dynamic";

interface AccountPageProps {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<{ error?: string }>;
}

export async function generateMetadata({
  params,
}: AccountPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const tDash = await getTranslations({
    locale: resolvedLocale,
    namespace: "CustomerDashboard",
  });

  return {
    title: tDash("pageTitle"),
    description: tDash("pageDescription"),
  };
}

/**
 * Legacy Customer Account Entry Route (`/[locale]/account`).
 * Consolidates cleanly into `/[locale]/customer/dashboard` while preserving
 * error feedback query parameters such as `?error=admin_access_denied`.
 */
export default async function AccountPage({
  params,
  searchParams,
}: AccountPageProps) {
  const { locale } = await params;
  const resolvedSearchParams = searchParams ? await searchParams : {};
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  await requireAuthenticatedUser(resolvedLocale, ROUTES.customer.dashboard);

  const rawError = resolvedSearchParams.error?.trim();
  const targetHref =
    rawError === "admin_access_denied" || rawError === "unauthorized_admin"
      ? `${ROUTES.customer.dashboard}?error=${encodeURIComponent(rawError)}`
      : ROUTES.customer.dashboard;

  return redirect({
    href: targetHref,
    locale: resolvedLocale,
  });
}
