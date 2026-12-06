import type { ReactNode } from "react";
import { setRequestLocale } from "next-intl/server";

import { PublicLayout as PublicLayoutShell } from "@/components/layouts/public-layout";
import { PlatformOperationsGuard } from "@/features/admin/settings/components/platform-operations-guard";
import { ScopedIntlProvider } from "@/components/shared/scoped-intl-provider";
import { FloatingAiChatbotLauncher } from "@/features/ai/customer/components/floating-ai-chatbot-launcher";
import { getAuthenticatedAccountContext } from "@/features/authentication/queries";
import { NotificationBellSlot } from "@/features/notifications/components/notification-bell-slot";
import { isValidLocale, routing } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface PublicLayoutProps {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}

/**
 * Localized Public route group layout (`src/app/[locale]/(public)/layout.tsx`).
 * Wraps public discovery pages with the direction-aware `PublicLayout` shell.
 * Streams the notification unread badge independently via `<Suspense>` so
 * authenticated visitors never block layout rendering on notification queries.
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

  const rawAuthContext = await getAuthenticatedAccountContext();
  const authContext = rawAuthContext?.isAccountActive ? rawAuthContext : null;

  const user = authContext
    ? {
        id: authContext.userId,
        email: authContext.email,
        fullName: authContext.profile?.full_name,
        avatarUrl: authContext.profile?.avatar_url,
        role: authContext.effectiveRole,
        isAdmin: authContext.isAdmin,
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

  const layoutNamespaces = user
    ? ["Ai", "Search", "Authentication", "Notifications"]
    : ["Ai", "Search"];

  return (
    <ScopedIntlProvider locale={resolvedLocale} namespaces={layoutNamespaces}>
      <PlatformOperationsGuard
        locale={resolvedLocale}
        isActiveAdmin={Boolean(user?.isAdmin)}
        pathnameWithoutLocale="/"
      >
        <PublicLayoutShell
          user={user}
          providerProfile={providerProfile}
          notificationsSlot={
            user ? <NotificationBellSlot locale={resolvedLocale} /> : undefined
          }
          locale={resolvedLocale}
        >
          {children}
        </PublicLayoutShell>
        <FloatingAiChatbotLauncher
          locale={resolvedLocale}
          accountScope={user?.id ?? null}
        />
      </PlatformOperationsGuard>
    </ScopedIntlProvider>
  );
}
