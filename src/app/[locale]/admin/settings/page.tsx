import type { Metadata } from "next";
import { AlertCircle } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AdminAccessDeniedState } from "@/features/admin/components/admin-access-denied-state";
import {
  ADMIN_PERMISSIONS,
  hasAdminPermission,
  requireAdminUser,
} from "@/features/admin/lib/admin-permissions";
import { getPlatformSettingsWorkspaceAction } from "@/features/admin/settings/actions/settings-actions";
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

  const admin = await requireAdminUser(resolvedLocale, "/admin/settings");
  if (!hasAdminPermission(admin, ADMIN_PERMISSIONS.SETTINGS_READ)) {
    return <AdminAccessDeniedState />;
  }

  const [t, workspaceResult] = await Promise.all([
    getTranslations({
      locale: resolvedLocale,
      namespace: "AdminSettings",
    }),
    getPlatformSettingsWorkspaceAction(resolvedLocale),
  ]);

  if (!workspaceResult.success) {
    return (
      <Alert variant="destructive">
        <AlertCircle className="size-4" aria-hidden="true" />
        <AlertTitle>{t("feedback.loadErrorTitle")}</AlertTitle>
        <AlertDescription>{workspaceResult.error.message}</AlertDescription>
      </Alert>
    );
  }

  return (
    <PlatformSettingsPanel
      initialWorkspace={workspaceResult.data}
      locale={resolvedLocale}
    />
  );
}
