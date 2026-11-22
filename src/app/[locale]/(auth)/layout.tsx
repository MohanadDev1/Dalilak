import type { ReactNode } from "react";
import { setRequestLocale } from "next-intl/server";

import { AuthShell } from "@/features/authentication";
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

  return <AuthShell>{children}</AuthShell>;
}
