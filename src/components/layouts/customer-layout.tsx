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

export interface CustomerLayoutProps {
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
 * Customer Layout (`src/components/layouts/customer-layout.tsx`).
 * Responsive layout for customer dashboard, request management, and client account views.
 * Features desktop sidebar, dashboard header, and responsive navigation.
 */
export function CustomerLayout({
  children,
  user,
  providerProfile,
  notificationsSlot,
  initialNotifications,
  initialUnreadCount = 0,
  locale = "ar",
  className,
}: CustomerLayoutProps) {
  const effectiveUser: UserMenuProfile = user ?? {
    id: "current-customer",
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
        role="customer"
        user={effectiveUser}
        providerProfile={providerProfile}
        notificationsSlot={notificationsSlot}
        initialNotifications={initialNotifications}
        initialUnreadCount={initialUnreadCount}
        locale={locale}
      />

      <div className="flex min-w-0 flex-1">
        <DashboardSidebar
          role="customer"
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

      <MobileBottomNav role="customer" />
    </div>
  );
}
