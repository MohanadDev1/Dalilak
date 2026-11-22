import type { ReactNode } from "react";
import { setRequestLocale } from "next-intl/server";

import { ProviderLayout as ProviderLayoutShell } from "@/components/layouts/provider-layout";
import { requireAuthenticatedUser } from "@/features/authentication";
import { isValidLocale, routing } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface ProviderRouteLayoutProps {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}

/**
 * Provider Area Layout (`src/app/[locale]/provider/layout.tsx`).
 * Applies the consistent ProviderLayout shell with sidebar and header
 * to `/provider/dashboard`, `/provider/requests`, `/provider/portfolio`, and related routes.
 */
export default async function ProviderRouteLayout({
  children,
  params,
}: ProviderRouteLayoutProps) {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : (routing.defaultLocale as Locale);
  setRequestLocale(resolvedLocale);

  const authContext = await requireAuthenticatedUser(
    resolvedLocale,
    "/provider/dashboard",
  );

  const user = {
    id: authContext.userId,
    email: authContext.email,
    fullName: authContext.profile?.full_name,
    avatarUrl: authContext.profile?.avatar_url,
    role: authContext.profile?.role ?? "user",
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
