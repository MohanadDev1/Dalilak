import type { ReactNode } from "react";
import { setRequestLocale } from "next-intl/server";

import { ProviderLayout as ProviderLayoutShell } from "@/components/layouts/provider-layout";
import { requireAuthenticatedUser } from "@/features/authentication";
import { ROUTES } from "@/lib/constants";
import { isValidLocale, routing } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface ProviderLayoutProps {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}

/**
 * Protected Provider Workspace Layout (`src/app/[locale]/(provider)/layout.tsx`).
 * Enforces an active server-verified session via `requireAuthenticatedUser`
 * and renders the unified `ProviderLayout` shell with sidebar and navigation.
 */
export default async function ProviderLayout({
  children,
  params,
}: ProviderLayoutProps) {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : (routing.defaultLocale as Locale);
  setRequestLocale(resolvedLocale);

  const authContext = await requireAuthenticatedUser(
    resolvedLocale,
    ROUTES.provider.root,
  );

  const user = {
    id: authContext.userId,
    email: authContext.email,
    fullName: authContext.profile?.full_name,
    avatarUrl: authContext.profile?.avatar_url,
    role: authContext.effectiveRole,
  };

  const providerProfile = authContext.providerProfile
    ? {
        id: authContext.providerProfile.id,
        slug: authContext.providerProfile.slug,
        displayName: authContext.providerProfile.display_name,
        isPublished: authContext.providerProfile.is_published,
        isAvailable: authContext.providerProfile.is_available,
      }
    : null;

  return (
    <ProviderLayoutShell
      user={user}
      providerProfile={providerProfile}
      locale={resolvedLocale}
    >
      {children}
    </ProviderLayoutShell>
  );
}
