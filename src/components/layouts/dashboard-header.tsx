"use client";

import * as React from "react";
import { Inbox, Layers } from "lucide-react";
import { useTranslations } from "next-intl";
import { LanguageSwitcher } from "@/components/navigation/language-switcher";
import { MobileNavigation } from "@/components/navigation/mobile-navigation";
import {
  UserMenu,
  type UserMenuProfile,
  type UserMenuProviderProfile,
} from "@/components/navigation/user-menu";
import { BrandLogo } from "@/components/shared/brand-logo";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
// eslint-disable-next-line no-restricted-imports
import { NotificationBellLazy } from "@/features/notifications/components/notification-bell-lazy";
import { ROUTES } from "@/lib/constants";
import { Link, usePathname } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import type { NotificationItem } from "@/types/notification";

export interface DashboardHeaderProps {
  role?: "customer" | "provider";
  user?: UserMenuProfile | null;
  providerProfile?: UserMenuProviderProfile | null;
  notificationsSlot?: React.ReactNode;
  initialNotifications?: NotificationItem[];
  initialUnreadCount?: number;
  locale?: Locale;
  className?: string;
}

/**
 * Dashboard Header (`src/components/layouts/dashboard-header.tsx`).
 * Sticky header for authenticated customer and provider workspaces.
 * Includes notifications access, language switcher, theme toggle, and user menu.
 */
export function DashboardHeader({
  role = "customer",
  user,
  providerProfile,
  notificationsSlot,
  initialNotifications,
  initialUnreadCount = 0,
  locale = "ar",
  className,
}: DashboardHeaderProps) {
  const pathname = usePathname();
  const tCommon = useTranslations("Common");
  const tNav = useTranslations("Navigation");

  const effectiveUser: UserMenuProfile = user ?? {
    id: "current-user",
    fullName: "User",
  };

  const isActiveLink = (href: string, exact = false) =>
    exact ? pathname === href : pathname.startsWith(href);

  const navLinkClass = (active: boolean) =>
    cn(
      "h-8 gap-1.5 rounded-lg border border-transparent transition-[background-color,border-color,color] duration-150",
      active
        ? role === "provider"
          ? "border-brand/30 bg-brand-subtle/80 text-brand-text font-semibold hover:bg-brand-subtle"
          : "border-info/30 bg-info-subtle/80 text-info-subtle-foreground font-semibold hover:bg-info-subtle"
        : "text-muted-foreground hover:bg-surface/80 hover:text-foreground",
    );

  return (
    <header
      className={cn(
        "sticky top-0 z-40 w-full border-b border-border/80 bg-background/88 backdrop-blur-lg supports-[backdrop-filter]:bg-background/80",
        className,
      )}
    >
      <div className="flex h-16 items-center justify-between gap-2 px-3 sm:gap-4 sm:px-6 lg:px-8">
        {/* Start Area (Top-Right in Arabic RTL): Mobile Menu Trigger, Brand & Workspace Role Badge */}
        <div className="flex min-w-0 items-center gap-2 sm:gap-3 lg:gap-4">
          <MobileNavigation
            user={effectiveUser}
            isAdmin={effectiveUser.isAdmin}
            providerProfile={providerProfile}
            locale={locale}
            className="shrink-0"
          />

          <Link
            href={ROUTES.home}
            prefetch={false}
            aria-label={tCommon("appName")}
            className="flex items-center rounded-md py-0.5 transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            <BrandLogo size="sm" alt={tCommon("appName")} />
          </Link>

          <Badge
            variant="outline"
            className={cn(
              "hidden xl:inline-flex text-[11px] font-medium",
              role === "provider"
                ? "border-brand/35 bg-brand-subtle text-brand-text"
                : "border-info/30 bg-info-subtle text-info-subtle-foreground",
            )}
          >
            {role === "customer"
              ? tNav("customerWorkspace")
              : tNav("providerWorkspace")}
          </Badge>
        </div>

        {/* Center / Quick Workspace Links for Large+ Screens */}
        <nav
          aria-label={tNav("mainNavigationLabel")}
          className="hidden lg:flex items-center gap-1 text-xs"
        >
          {role === "customer" ? (
            <>
              <Button
                asChild
                variant="ghost"
                size="sm"
                className={navLinkClass(isActiveLink("/customer/dashboard", true))}
              >
                <Link
                  href="/customer/dashboard"
                  prefetch={false}
                  aria-current={
                    isActiveLink("/customer/dashboard", true) ? "page" : undefined
                  }
                >
                  <span>{tNav("dashboard")}</span>
                </Link>
              </Button>
              <Button
                asChild
                variant="ghost"
                size="sm"
                className={navLinkClass(isActiveLink("/customer/requests"))}
              >
                <Link
                  href="/customer/requests"
                  prefetch={false}
                  aria-current={
                    isActiveLink("/customer/requests") ? "page" : undefined
                  }
                >
                  <Inbox className="size-3.5" />
                  <span>{tNav("myRequests")}</span>
                </Link>
              </Button>
              <Button
                asChild
                variant="ghost"
                size="sm"
                className={navLinkClass(isActiveLink(ROUTES.services))}
              >
                <Link
                  href={ROUTES.services}
                  prefetch={false}
                  aria-current={
                    isActiveLink(ROUTES.services) ? "page" : undefined
                  }
                >
                  <span>{tNav("services")}</span>
                </Link>
              </Button>
            </>
          ) : (
            <>
              <Button
                asChild
                variant="ghost"
                size="sm"
                className={navLinkClass(isActiveLink("/provider/dashboard", true))}
              >
                <Link
                  href="/provider/dashboard"
                  prefetch={false}
                  aria-current={
                    isActiveLink("/provider/dashboard", true) ? "page" : undefined
                  }
                >
                  <span>{tNav("dashboard")}</span>
                </Link>
              </Button>
              <Button
                asChild
                variant="ghost"
                size="sm"
                className={navLinkClass(isActiveLink("/provider/requests"))}
              >
                <Link
                  href="/provider/requests"
                  prefetch={false}
                  aria-current={
                    isActiveLink("/provider/requests") ? "page" : undefined
                  }
                >
                  <Inbox className="size-3.5" />
                  <span>{tNav("incomingRequests")}</span>
                </Link>
              </Button>
              <Button
                asChild
                variant="ghost"
                size="sm"
                className={navLinkClass(isActiveLink(ROUTES.provider.services))}
              >
                <Link
                  href={ROUTES.provider.services}
                  prefetch={false}
                  aria-current={
                    isActiveLink(ROUTES.provider.services) ? "page" : undefined
                  }
                >
                  <Layers className="size-3.5" />
                  <span>{tNav("myServices")}</span>
                </Link>
              </Button>
            </>
          )}
        </nav>

        {/* End Controls: Language, Theme, Notifications, User Menu (matches PublicHeader) */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <LanguageSwitcher className="hidden sm:inline-flex" />
          <ThemeToggle />

          {notificationsSlot ?? (
            <NotificationBellLazy
              initialNotifications={initialNotifications}
              initialUnreadCount={initialUnreadCount}
              locale={locale}
            />
          )}

          <UserMenu
            user={effectiveUser}
            isAdmin={effectiveUser.isAdmin}
            providerProfile={providerProfile}
            locale={locale}
          />
        </div>
      </div>
    </header>
  );
}
