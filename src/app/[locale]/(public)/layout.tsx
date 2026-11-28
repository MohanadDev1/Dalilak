import type { ReactNode } from "react";
import { setRequestLocale } from "next-intl/server";

import { PublicLayout as PublicLayoutShell } from "@/components/layouts/public-layout";
import { getAuthenticatedAccountContext } from "@/features/authentication";
import { getUserNotificationsAction } from "@/features/notifications/actions/notification-actions";
import { isValidLocale, routing } from "@/lib/i18n/routing";
import type { Locale } from "@/types";
import type { NotificationItem } from "@/types/notification";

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

  const rawAuthContext = await getAuthenticatedAccountContext();
  const authContext = rawAuthContext?.isAccountActive ? rawAuthContext : null;

  let initialNotifications: NotificationItem[] | undefined;
  let initialUnreadCount = 0;

  if (authContext) {
    const notificationsRes = await getUserNotificationsAction(
      10,
      resolvedLocale,
    );
    if (notificationsRes.success) {
      initialNotifications = notificationsRes.data.notifications;
      initialUnreadCount = notificationsRes.data.unreadCount;
    }
  }

  const user = authContext
    ? {
        id: authContext.userId,
        email: authContext.email,
        fullName: authContext.profile?.full_name,
        avatarUrl: authContext.profile?.avatar_url,
        role: authContext.effectiveRole,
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
      initialNotifications={initialNotifications}
      initialUnreadCount={initialUnreadCount}
      locale={resolvedLocale}
    >
      {children}
    </PublicLayoutShell>
  );
}
