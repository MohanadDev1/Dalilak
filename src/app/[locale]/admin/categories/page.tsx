import type { Metadata } from "next";
import { AlertCircle } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getAdminCategoriesOverviewAction } from "@/features/admin/categories/actions/category-actions";
import { CategoryTable } from "@/features/admin/categories/components/category-table";
import { AdminAccessDeniedState } from "@/features/admin/components/admin-access-denied-state";
import {
  ADMIN_PERMISSIONS,
  hasAdminPermission,
  requireAdminUser,
} from "@/features/admin/lib/admin-permissions";
import { isValidLocale } from "@/lib/i18n/routing";
import type { CategoryStatusFilter, Locale } from "@/types";

interface AdminCategoriesPageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ q?: string; status?: string }>;
}

export async function generateMetadata({
  params,
}: AdminCategoriesPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminCategories",
  });

  return {
    title: t("pageTitle"),
    description: t("pageSubtitle"),
  };
}

export default async function AdminCategoriesPage({
  params,
  searchParams,
}: AdminCategoriesPageProps) {
  const [{ locale }, sp] = await Promise.all([params, searchParams]);
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  setRequestLocale(resolvedLocale);

  const initialSearch =
    typeof sp.q === "string" ? sp.q.trim().slice(0, 120) : "";
  const initialStatus: CategoryStatusFilter =
    sp.status === "active" || sp.status === "inactive" ? sp.status : "all";

  const admin = await requireAdminUser(resolvedLocale, "/admin/categories");
  if (!hasAdminPermission(admin, ADMIN_PERMISSIONS.CATEGORIES_READ)) {
    return <AdminAccessDeniedState />;
  }
  const canManageCategories = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.CATEGORIES_MANAGE,
  );

  const [t, overviewResult] = await Promise.all([
    getTranslations({
      locale: resolvedLocale,
      namespace: "AdminCategories",
    }),
    getAdminCategoriesOverviewAction(resolvedLocale),
  ]);

  if (!overviewResult.success) {
    return (
      <Alert variant="destructive">
        <AlertCircle className="size-4" />
        <AlertTitle>{t("feedback.loadErrorTitle")}</AlertTitle>
        <AlertDescription>{overviewResult.error.message}</AlertDescription>
      </Alert>
    );
  }

  return (
    <CategoryTable
      initialData={overviewResult.data}
      canManageCategories={canManageCategories}
      initialSearch={initialSearch}
      initialStatus={initialStatus}
      locale={resolvedLocale}
    />
  );
}
