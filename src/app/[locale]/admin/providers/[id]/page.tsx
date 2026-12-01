import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AlertCircle } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  ADMIN_PERMISSIONS,
  hasAdminPermission,
  requireAdminUser,
} from "@/features/admin/lib/admin-permissions";
import { getAdminProviderDetailAction } from "@/features/admin/providers/actions/provider-review-actions";
import { ProviderDetailView } from "@/features/admin/providers/components/provider-detail-view";
import { ADMIN_PROVIDERS_ERROR_CODES } from "@/features/admin/providers/lib/provider-review-schemas";
import { isValidLocale } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface AdminProviderDetailPageProps {
  params: Promise<{ locale: string; id: string }>;
}

export async function generateMetadata({
  params,
}: AdminProviderDetailPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminProviders",
  });

  return {
    title: t("details.pageTitle"),
    description: t("details.pageSubtitle"),
  };
}

export default async function AdminProviderDetailPage({
  params,
}: AdminProviderDetailPageProps) {
  const { locale, id } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  setRequestLocale(resolvedLocale);

  const admin = await requireAdminUser(
    resolvedLocale,
    `/admin/providers/${id}`,
  );
  const canReadProviders = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.PROVIDERS_READ,
  );
  const canVerifyProviders = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.PROVIDERS_VERIFY,
  );
  const canManageProviders = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.PROVIDERS_MANAGE,
  );

  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminProviders",
  });

  if (!canReadProviders) {
    return (
      <Alert variant="destructive">
        <AlertCircle className="size-4" />
        <AlertTitle>{t("feedback.loadErrorTitle")}</AlertTitle>
        <AlertDescription>{t("feedback.forbidden")}</AlertDescription>
      </Alert>
    );
  }

  const detailResult = await getAdminProviderDetailAction(id, resolvedLocale);

  if (!detailResult.success) {
    if (detailResult.error.code === ADMIN_PROVIDERS_ERROR_CODES.NOT_FOUND) {
      notFound();
    }

    return (
      <Alert variant="destructive">
        <AlertCircle className="size-4" />
        <AlertTitle>{t("feedback.loadErrorTitle")}</AlertTitle>
        <AlertDescription>{detailResult.error.message}</AlertDescription>
      </Alert>
    );
  }

  return (
    <ProviderDetailView
      detail={detailResult.data}
      canVerifyProviders={canVerifyProviders}
      canManageProviders={canManageProviders}
      locale={resolvedLocale}
    />
  );
}
