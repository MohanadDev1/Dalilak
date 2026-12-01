import type { Metadata } from "next";
import { AlertCircle, ShieldAlert } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  ADMIN_PERMISSIONS,
  hasAdminPermission,
  requireAdminUser,
} from "@/features/admin/lib/admin-permissions";
import { listAdminLocationsAction } from "@/features/admin/locations/actions/location-actions";
import { LocationsManager } from "@/features/admin/locations/components/locations-manager";
import type {
  LocationLevelFilter,
  LocationStatusFilter,
} from "@/features/admin/locations/types";
import { Link } from "@/lib/i18n/navigation";
import { isValidLocale } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface AdminLocationsPageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{
    q?: string;
    status?: string;
    level?: string;
    page?: string;
  }>;
}

export async function generateMetadata({
  params,
}: Omit<AdminLocationsPageProps, "searchParams">): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminLocations",
  });

  return {
    title: t("pageTitle"),
    description: t("pageSubtitle"),
  };
}

export default async function AdminLocationsPage({
  params,
  searchParams,
}: AdminLocationsPageProps) {
  const [{ locale }, resolvedSearch] = await Promise.all([
    params,
    searchParams,
  ]);
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  setRequestLocale(resolvedLocale);

  const admin = await requireAdminUser(resolvedLocale, "/admin/locations");
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminLocations",
  });

  if (!hasAdminPermission(admin, ADMIN_PERMISSIONS.LOCATIONS_MANAGE)) {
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

  const search = typeof resolvedSearch.q === "string" ? resolvedSearch.q : "";
  const status: LocationStatusFilter =
    resolvedSearch.status === "active" || resolvedSearch.status === "inactive"
      ? resolvedSearch.status
      : "all";
  const level: LocationLevelFilter =
    resolvedSearch.level === "city" || resolvedSearch.level === "district"
      ? resolvedSearch.level
      : "all";
  const pageNum = Number(resolvedSearch.page);
  const page = Number.isInteger(pageNum) && pageNum >= 1 ? pageNum : 1;

  const result = await listAdminLocationsAction(
    { search, status, level, page },
    resolvedLocale,
  );

  if (!result.success) {
    return (
      <Alert variant="destructive">
        <AlertCircle className="size-4" />
        <AlertTitle>{t("feedback.loadErrorTitle")}</AlertTitle>
        <AlertDescription>{result.error.message}</AlertDescription>
      </Alert>
    );
  }

  return (
    <LocationsManager
      data={result.data}
      initialSearch={search}
      initialStatus={status}
      initialLevel={level}
      locale={resolvedLocale}
    />
  );
}
