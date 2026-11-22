import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { getAdminOverviewStatsAction } from "@/features/admin/actions/admin-actions";
import { AdminOverview } from "@/features/admin/components/admin-overview";
import { requireAdminUser } from "@/features/admin/lib/admin-permissions";
import { isValidLocale } from "@/lib/i18n/routing";
import type { AdminOverviewStats, Locale } from "@/types";

interface AdminDashboardPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: AdminDashboardPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale) ? (locale as Locale) : "ar";
  const tAdmin = await getTranslations({
    locale: resolvedLocale,
    namespace: "Admin",
  });

  return {
    title: tAdmin("dashboardTitle"),
    description: tAdmin("dashboardSubtitle"),
  };
}

export default async function AdminDashboardPage({
  params,
}: AdminDashboardPageProps) {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale) ? (locale as Locale) : "ar";
  setRequestLocale(resolvedLocale);

  const admin = await requireAdminUser(resolvedLocale, "/admin/dashboard");
  const statsResult = await getAdminOverviewStatsAction();

  const fallbackStats: AdminOverviewStats = {
    totalUsers: 0,
    totalProviders: 0,
    verifiedProviders: 0,
    pendingProviders: 0,
    totalServices: 0,
    totalServiceRequests: 0,
    totalReviews: 0,
  };

  const stats = statsResult.success ? statsResult.data : fallbackStats;

  return <AdminOverview stats={stats} admin={admin} />;
}
