import type { ReactNode } from "react";
import { setRequestLocale } from "next-intl/server";

import { PublicLayout as PublicLayoutShell } from "@/components/layouts/public-layout";
import { getAuthenticatedAccountContext } from "@/features/authentication";
import { isValidLocale, routing } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface PublicLayoutProps {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}

/**
 * Localized Public route group layout (`src/app/[locale]/(public)/layout.tsx`).
 * Wraps public discovery pages with the direction-aware `PublicLayout` shell.
 */
export default async function PublicLayout({
  children,
  params,
}: PublicLayoutProps) {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : (routing.defaultLocale as Locale);
  setRequestLocale(resolvedLocale);

  const authContext = await getAuthenticatedAccountContext();

  const user = authContext
    ? {
        id: authContext.userId,
        email: authContext.email,
        fullName: authContext.profile?.full_name,
        avatarUrl: authContext.profile?.avatar_url,
        role: authContext.profile?.role ?? "user",
      }
    : null;

  const providerProfile = authContext?.providerProfile
    ? {
        id: authContext.providerProfile.id,
        slug: authContext.providerProfile.slug,
        displayName: authContext.providerProfile.display_name,
        isPublished: authContext.providerProfile.is_published,
        isAvailable: authContext.providerProfile.is_available,
      }
    : null;

  return (
    <PublicLayoutShell
      user={user}
      providerProfile={providerProfile}
      locale={resolvedLocale}
    >
      {children}
    </PublicLayoutShell>
  );
}
