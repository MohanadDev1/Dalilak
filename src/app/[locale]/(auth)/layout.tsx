import type { ReactNode } from "react";
import { setRequestLocale } from "next-intl/server";

import { ScopedIntlProvider } from "@/components/shared/scoped-intl-provider";
import { AuthShell } from "@/features/authentication/components/auth-shell";
import { AUTH_ROUTE_NAMESPACES } from "@/lib/i18n/messages";
import { isValidLocale, routing } from "@/lib/i18n/routing";

interface AuthLayoutProps {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}

export default async function AuthLayout({
  children,
  params,
}: AuthLayoutProps) {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  return (
    <ScopedIntlProvider
      locale={resolvedLocale}
      namespaces={AUTH_ROUTE_NAMESPACES}
    >
      <AuthShell>{children}</AuthShell>
    </ScopedIntlProvider>
  );
}
