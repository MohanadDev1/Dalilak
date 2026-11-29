import type { Metadata } from "next";
import { AlertCircle } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { requireAdminUser } from "@/features/admin/lib/admin-permissions";
import { getRequestAutoCancelSettingsAction } from "@/features/admin/settings/actions/settings-actions";
import { PlatformSettingsPanel } from "@/features/admin/settings/components/platform-settings-panel";
import { isValidLocale } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface AdminSettingsPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: AdminSettingsPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminSettings",
  });

  return {
    title: t("pageTitle"),
    description: t("pageSubtitle"),
  };
}

export default async function AdminSettingsPage({
  params,
}: AdminSettingsPageProps) {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  setRequestLocale(resolvedLocale);

  await requireAdminUser(resolvedLocale, "/admin/settings");

  const [t, settingsResult] = await Promise.all([
    getTranslations({
      locale: resolvedLocale,
      namespace: "AdminSettings",
    }),
    getRequestAutoCancelSettingsAction(resolvedLocale),
  ]);

  if (!settingsResult.success) {
    return (
      <Alert variant="destructive">
        <AlertCircle className="size-4" aria-hidden="true" />
        <AlertTitle>{t("feedback.loadErrorTitle")}</AlertTitle>
        <AlertDescription>{settingsResult.error.message}</AlertDescription>
      </Alert>
    );
  }

  return (
    <PlatformSettingsPanel
      initialData={settingsResult.data}
      locale={resolvedLocale}
    />
  );
}
