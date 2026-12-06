import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { getAdminOverviewStatsAction } from "@/features/admin/actions/admin-actions";
import { AdminOverview } from "@/features/admin/components/admin-overview";
import { AdminStatsErrorState } from "@/features/admin/components/admin-stats-error-state";
import { requireAdminUser } from "@/features/admin/lib/admin-permissions";
import {
  getAdminOperationalQueueCounts,
  getRecentAdminAuditActivity,
} from "@/features/admin/lib/admin-shell-queries";
import { isValidLocale } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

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
  const [statsResult, operationalCounts, recentAudit] = await Promise.all([
    getAdminOverviewStatsAction(),
    getAdminOperationalQueueCounts(admin),
    getRecentAdminAuditActivity(admin, 8),
  ]);

  if (!statsResult.success) {
    return <AdminStatsErrorState admin={admin} />;
  }

  return (
    <AdminOverview
      stats={statsResult.data}
      operationalCounts={operationalCounts}
      admin={admin}
      recentAudit={recentAudit.items}
      canReadAudit={recentAudit.authorized}
      locale={resolvedLocale}
    />
  );
}
