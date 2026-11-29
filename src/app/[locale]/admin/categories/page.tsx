import type { Metadata } from "next";
import { AlertCircle } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getAdminCategoriesOverviewAction } from "@/features/admin/categories/actions/category-actions";
import { CategoryTable } from "@/features/admin/categories/components/category-table";
import { requireAdminUser } from "@/features/admin/lib/admin-permissions";
import { isValidLocale } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface AdminCategoriesPageProps {
  params: Promise<{ locale: string }>;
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
}: AdminCategoriesPageProps) {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  setRequestLocale(resolvedLocale);

  await requireAdminUser(resolvedLocale, "/admin/categories");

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
    <CategoryTable initialData={overviewResult.data} locale={resolvedLocale} />
  );
}
