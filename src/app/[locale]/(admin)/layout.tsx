import type { ReactNode } from "react";
import { setRequestLocale } from "next-intl/server";

import { requirePlatformRole } from "@/features/authentication";
import { isValidLocale, routing } from "@/lib/i18n/routing";

interface AdminLayoutProps {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}

/**
 * Protected Administration Workspace Layout (`src/app/[locale]/(admin)/layout.tsx`).
 * Enforces server-verified authentication AND `admin` or `moderator` platform role.
 */
export default async function AdminLayout({
  children,
  params,
}: AdminLayoutProps) {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  await requirePlatformRole(["admin", "moderator"], resolvedLocale);

  return <>{children}</>;
}
