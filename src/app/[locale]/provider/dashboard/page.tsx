import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Container } from "@/components/layout/container";
import { requireAuthenticatedUser } from "@/features/authentication/queries";
import { getProviderDashboardDataAction } from "@/features/provider-dashboard/actions/dashboard-actions";
import { ProviderDashboard } from "@/features/provider-dashboard/components/provider-dashboard";
import {
  calculateProviderDashboardStats,
  calculateProviderProfileCompletion,
  type ProviderDashboardData,
} from "@/features/provider-dashboard/lib/dashboard-data";
import { evaluateProviderReadiness } from "@/features/providers/readiness";
import { isValidLocale, routing } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface ProviderDashboardPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: ProviderDashboardPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "ProviderDashboard",
  });

  return {
    title: t("pageTitle"),
    description: t("pageDescription"),
    alternates: {
      canonical: `/${resolvedLocale}/provider/dashboard`,
      languages: {
        ar: "/ar/provider/dashboard",
        en: "/en/provider/dashboard",
      },
    },
  };
}

/**
 * Provider Dashboard Page (`/[locale]/provider/dashboard`).
 * Central workspace for service providers to manage their profile readiness,
 * published services, incoming client requests, portfolio, and notifications.
 */
export default async function ProviderDashboardPage({
  params,
}: ProviderDashboardPageProps) {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : (routing.defaultLocale as Locale);
  setRequestLocale(resolvedLocale);

  await requireAuthenticatedUser(resolvedLocale, "/provider/dashboard");

  const dashboardRes = await getProviderDashboardDataAction(resolvedLocale);
  const initialError = !dashboardRes.success ? dashboardRes.error.message : null;

  const initialData: ProviderDashboardData = dashboardRes.success
    ? dashboardRes.data
    : {
        hasProviderProfile: false,
        provider: null,
        profileCompletion: calculateProviderProfileCompletion(null, 0, 0),
        readiness: evaluateProviderReadiness({
          hasProviderProfile: false,
          isAccountActive: false,
        }),
        stats: calculateProviderDashboardStats([], [], 0),
        performance: {
          rating: null,
          reviewCount: 0,
          trustMetrics: null,
        },
        actionableTasks: [],
        services: [],
        recentRequests: [],
        recentNotifications: [],
        unreadNotificationsCount: 0,
      };

  return (
    <Container as="div" className="py-6 sm:py-10">
      <ProviderDashboard
        initialData={initialData}
        initialError={initialError}
        locale={resolvedLocale}
      />
    </Container>
  );
}
