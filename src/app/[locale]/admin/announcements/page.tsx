import type { Metadata } from "next";
import { AlertCircle, ShieldAlert } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { listSystemAnnouncementsAction } from "@/features/admin/announcements/actions/announcement-actions";
import { AnnouncementsManager } from "@/features/admin/announcements/components/announcements-manager";
import {
  ADMIN_PERMISSIONS,
  hasAdminPermission,
  requireAdminUser,
} from "@/features/admin/lib/admin-permissions";
import { Link } from "@/lib/i18n/navigation";
import { isValidLocale } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface AdminAnnouncementsPageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ page?: string }>;
}

export async function generateMetadata({
  params,
}: Omit<AdminAnnouncementsPageProps, "searchParams">): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminAnnouncements",
  });

  return {
    title: t("pageTitle"),
    description: t("pageSubtitle"),
  };
}

export default async function AdminAnnouncementsPage({
  params,
  searchParams,
}: AdminAnnouncementsPageProps) {
  const [{ locale }, resolvedSearch] = await Promise.all([
    params,
    searchParams,
  ]);
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  setRequestLocale(resolvedLocale);

  const admin = await requireAdminUser(resolvedLocale, "/admin/announcements");
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminAnnouncements",
  });

  if (!hasAdminPermission(admin, ADMIN_PERMISSIONS.SETTINGS_READ)) {
    return (
      <Card className="border-destructive/40 bg-destructive/5">
        <CardContent className="flex flex-col items-center justify-center gap-3 py-12 text-center">
          <div className="flex size-12 items-center justify-center rounded-full bg-destructive/15 text-destructive">
            <ShieldAlert className="size-6" />
          </div>
          <h2 className="font-heading text-lg font-bold text-foreground">
            {t("accessDenied.title")}
          </h2>
          <p className="max-w-md text-xs text-muted-foreground">
            {t("accessDenied.description")}
          </p>
          <Button asChild variant="outline" size="sm">
            <Link href="/admin/dashboard">
              {t("accessDenied.backToDashboard")}
            </Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  const pageNum = Number(resolvedSearch.page);
  const page = Number.isInteger(pageNum) && pageNum >= 1 ? pageNum : 1;
  const historyRes = await listSystemAnnouncementsAction(page, resolvedLocale);

  if (!historyRes.success) {
    return (
      <Alert variant="destructive">
        <AlertCircle className="size-4" />
        <AlertTitle>{t("feedback.loadErrorTitle")}</AlertTitle>
        <AlertDescription>{historyRes.error.message}</AlertDescription>
      </Alert>
    );
  }

  return (
    <AnnouncementsManager
      initialHistory={historyRes.data}
      locale={resolvedLocale}
    />
  );
}
