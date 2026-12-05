import * as React from "react";

import { PublicFooter } from "@/components/layouts/public-footer";
import { PublicHeader } from "@/components/layouts/public-header";
import type {
  UserMenuProfile,
  UserMenuProviderProfile,
} from "@/components/navigation/user-menu";
import { SkipToContentLink } from "@/components/shared/skip-to-content";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import type { NotificationItem } from "@/types/notification";

export interface PublicLayoutProps {
  children: React.ReactNode;
  user?: UserMenuProfile | null;
  providerProfile?: UserMenuProviderProfile | null;
  notificationsSlot?: React.ReactNode;
  initialNotifications?: NotificationItem[];
  initialUnreadCount?: number;
  locale?: Locale;
  className?: string;
}

/**
 * Public Layout (`src/components/layouts/public-layout.tsx`).
 * Outer shell for public discovery pages, marketing views, and guest flows.
 */
export function PublicLayout({
  children,
  user,
  providerProfile,
  notificationsSlot,
  initialNotifications,
  initialUnreadCount = 0,
  locale = "ar",
  className,
}: PublicLayoutProps) {
  return (
    <div className={cn("flex min-h-screen flex-col bg-background", className)}>
      <SkipToContentLink />
      <PublicHeader
        user={user}
        providerProfile={providerProfile}
        notificationsSlot={notificationsSlot}
        initialNotifications={initialNotifications}
        initialUnreadCount={initialUnreadCount}
        locale={locale}
      />
      <main
        id="main-content"
        tabIndex={-1}
        className="flex-1 flex flex-col min-h-[calc(100dvh-4.5rem)] focus:outline-none"
      >
        {children}
      </main>
      <PublicFooter
        locale={locale}
        isAuthenticated={Boolean(user)}
        hasProviderProfile={Boolean(providerProfile)}
        isProviderPublished={Boolean(providerProfile?.isPublished)}
      />
    </div>
  );
}
