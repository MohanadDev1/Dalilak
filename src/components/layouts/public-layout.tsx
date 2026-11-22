import * as React from "react";

import { PublicFooter } from "@/components/layouts/public-footer";
import { PublicHeader } from "@/components/layouts/public-header";
import type {
  UserMenuProfile,
  UserMenuProviderProfile,
} from "@/components/navigation/user-menu";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";

export interface PublicLayoutProps {
  children: React.ReactNode;
  user?: UserMenuProfile | null;
  providerProfile?: UserMenuProviderProfile | null;
  notificationsSlot?: React.ReactNode;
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
  locale = "ar",
  className,
}: PublicLayoutProps) {
  return (
    <div className={cn("flex min-h-screen flex-col bg-background", className)}>
      <PublicHeader
        user={user}
        providerProfile={providerProfile}
        notificationsSlot={notificationsSlot}
        locale={locale}
      />
      <main className="flex-1 flex flex-col">{children}</main>
      <PublicFooter locale={locale} />
    </div>
  );
}
