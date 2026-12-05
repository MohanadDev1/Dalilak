import * as React from "react";

import { DashboardHeader } from "@/components/layouts/dashboard-header";
import { DashboardSidebar } from "@/components/layouts/dashboard-sidebar";
import { MobileBottomNav } from "@/components/navigation/mobile-bottom-nav";
import type {
  UserMenuProfile,
  UserMenuProviderProfile,
} from "@/components/navigation/user-menu";
import { SkipToContentLink } from "@/components/shared/skip-to-content";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import type { NotificationItem } from "@/types/notification";

export interface ProviderLayoutProps {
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
 * Provider Layout (`src/components/layouts/provider-layout.tsx`).
 * Responsive workspace shell for service providers to manage services, incoming requests,
 * portfolio projects, and profile settings.
 */
export function ProviderLayout({
  children,
  user,
  providerProfile,
  notificationsSlot,
  initialNotifications,
  initialUnreadCount = 0,
  locale = "ar",
  className,
}: ProviderLayoutProps) {
  const effectiveUser: UserMenuProfile = user ?? {
    id: "current-provider",
  };

  return (
    <div
      className={cn(
        "flex min-h-screen flex-col overflow-x-clip bg-background",
        className,
      )}
    >
      <SkipToContentLink />
      <DashboardHeader
        role="provider"
        user={effectiveUser}
        providerProfile={providerProfile}
        notificationsSlot={notificationsSlot}
        initialNotifications={initialNotifications}
        initialUnreadCount={initialUnreadCount}
        locale={locale}
      />

      <div className="flex min-w-0 flex-1">
        <DashboardSidebar
          role="provider"
          user={effectiveUser}
          isAdmin={effectiveUser.isAdmin}
          providerProfile={providerProfile}
          locale={locale}
        />

        <main
          id="main-content"
          tabIndex={-1}
          className="min-w-0 flex-1 pb-20 md:pb-0 focus:outline-none"
        >
          {children}
        </main>
      </div>

      <MobileBottomNav role="provider" />
    </div>
  );
}
