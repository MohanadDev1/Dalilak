import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Container } from "@/components/layout/container";
import { requireAuthenticatedUser } from "@/features/authentication/queries";
import { getCustomerDashboardDataAction } from "@/features/customer-dashboard/actions/dashboard-actions";
import { CustomerDashboard } from "@/features/customer-dashboard/components/customer-dashboard";
import {
  calculateCustomerRequestStats,
  calculateProfileCompletion,
  type CustomerDashboardData,
  type CustomerProfileSummary,
} from "@/features/customer-dashboard/lib/dashboard-data";
import { isValidLocale, routing } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface CustomerDashboardPageProps {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<{ error?: string }>;
}

export async function generateMetadata({
  params,
}: Omit<CustomerDashboardPageProps, "searchParams">): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "CustomerDashboard",
  });

  return {
    title: t("pageTitle"),
    description: t("pageDescription"),
    alternates: {
      canonical: `/${resolvedLocale}/customer/dashboard`,
      languages: {
        ar: "/ar/customer/dashboard",
        en: "/en/customer/dashboard",
      },
    },
  };
}

/**
 * Customer Dashboard Page (`/[locale]/customer/dashboard`).
 * Central workspace for customers to manage profile information, service requests,
 * and recent marketplace notifications.
 */
export default async function CustomerDashboardPage({
  params,
  searchParams,
}: CustomerDashboardPageProps) {
  const { locale } = await params;
  const resolvedSearchParams = searchParams ? await searchParams : {};
  const rawError = resolvedSearchParams.error?.trim();
  const adminAccessDenied =
    rawError === "admin_access_denied" || rawError === "unauthorized_admin";

  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : (routing.defaultLocale as Locale);
  setRequestLocale(resolvedLocale);

  const authContext = await requireAuthenticatedUser(
    resolvedLocale,
    "/customer/dashboard",
  );

  const [tDash, dashboardRes] = await Promise.all([
    getTranslations({
      locale: resolvedLocale,
      namespace: "CustomerDashboard",
    }),
    getCustomerDashboardDataAction(resolvedLocale),
  ]);

  let initialData: CustomerDashboardData;
  const initialError = !dashboardRes.success ? dashboardRes.error.message : null;

  if (dashboardRes.success) {
    initialData = dashboardRes.data;
  } else {
    const fallbackProfile: CustomerProfileSummary = {
      id: authContext.userId,
      full_name:
        authContext.profile?.full_name ||
        authContext.email?.split("@")[0] ||
        tDash("welcomeFallbackName"),
      email: authContext.email ?? null,
      contact_email: authContext.profile?.contact_email ?? null,
      avatar_url: authContext.profile?.avatar_url ?? null,
      bio: authContext.profile?.bio ?? null,
      city: authContext.profile?.city ?? null,
      area: authContext.profile?.area ?? null,
      phone: authContext.profile?.phone ?? null,
    };

    initialData = {
      profile: fallbackProfile,
      profileCompletion: calculateProfileCompletion(fallbackProfile),
      stats: calculateCustomerRequestStats([]),
      actionableTasks: [],
      favoriteProvidersCount: 0,
      recentRequests: [],
      recentNotifications: [],
      unreadNotificationsCount: 0,
    };
  }

  return (
    <Container as="div" className="py-6 sm:py-10">
      <CustomerDashboard
        initialData={initialData}
        initialError={initialError}
        locale={resolvedLocale}
        adminAccessDenied={adminAccessDenied}
      />
    </Container>
  );
}
