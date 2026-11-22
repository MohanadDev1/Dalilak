import * as React from "react";

import { DashboardHeader } from "@/components/layouts/dashboard-header";
import { DashboardSidebar } from "@/components/layouts/dashboard-sidebar";
import type {
  UserMenuProfile,
  UserMenuProviderProfile,
} from "@/components/navigation/user-menu";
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
    fullName: "Customer",
  };

  return (
    <div className={cn("flex min-h-screen flex-col bg-background", className)}>
      <DashboardHeader
        role="customer"
        user={effectiveUser}
        providerProfile={providerProfile}
        notificationsSlot={notificationsSlot}
        initialNotifications={initialNotifications}
        initialUnreadCount={initialUnreadCount}
        locale={locale}
      />

      <div className="flex flex-1">
        <DashboardSidebar
          role="customer"
          user={effectiveUser}
          providerProfile={providerProfile}
          locale={locale}
        />

        <main className="flex-1 overflow-x-hidden">
          {children}
        </main>
      </div>
    </div>
  );
}
