import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { ScopedIntlProvider } from "@/components/shared/scoped-intl-provider";
import { AdminLayout } from "@/features/admin/components/admin-layout";
import { requireAdminUser } from "@/features/admin/lib/admin-permissions";
import { getAdminShellServerData } from "@/features/admin/lib/admin-shell-queries";
import { ADMIN_ROUTE_NAMESPACES } from "@/lib/i18n/messages";
import { isValidLocale } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface AdminRouteLayoutProps {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: Omit<AdminRouteLayoutProps, "children">): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale) ? (locale as Locale) : "ar";
  const tAdmin = await getTranslations({
    locale: resolvedLocale,
    namespace: "Admin",
  });

  return {
    title: {
      default: tAdmin("title"),
      template: `%s | ${tAdmin("title")}`,
    },
    robots: {
      index: false,
      follow: false,
    },
  };
}

export default async function AdminRootLayout({
  children,
  params,
}: AdminRouteLayoutProps) {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale) ? (locale as Locale) : "ar";
  setRequestLocale(resolvedLocale);

  // Server-side strict authorization enforcement:
  // - Rejects unauthenticated visits -> redirects to login
  // - Rejects non-admin visits -> redirects to customer workspace
  const adminContext = await requireAdminUser(resolvedLocale, "/admin/dashboard");
  const shellData = await getAdminShellServerData(adminContext);

  return (
    <ScopedIntlProvider
      locale={resolvedLocale}
      namespaces={ADMIN_ROUTE_NAMESPACES}
    >
      <AdminLayout admin={adminContext} taskCounters={shellData.counters}>
        {children}
      </AdminLayout>
    </ScopedIntlProvider>
  );
}
