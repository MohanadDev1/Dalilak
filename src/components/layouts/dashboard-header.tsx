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
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { Badge, Button } from "@/components/ui";
// eslint-disable-next-line no-restricted-imports
import { NotificationDropdown } from "@/features/notifications/components/notification-dropdown";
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
      <div className="flex h-16 items-center justify-between px-4 sm:px-6 lg:px-8 gap-4">
        {/* Start Area (Top-Right in Arabic RTL): Mobile Menu Trigger, Brand & Workspace Role Badge */}
        <div className="flex items-center gap-2 sm:gap-3 lg:gap-4">
          <MobileNavigation
            user={effectiveUser}
            providerProfile={providerProfile}
            locale={locale}
            className="shrink-0"
          />

          <Link
            href={ROUTES.home}
            className="flex items-center gap-2 font-bold text-base tracking-tight text-foreground hover:text-brand-text transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand rounded-md"
          >
            <span className="flex size-8 items-center justify-center rounded-lg bg-brand text-xs font-bold text-brand-foreground shadow-2xs">
              {tCommon("brandMonogram")}
            </span>
            <span className="hidden sm:inline">{tCommon("appName")}</span>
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

        {/* End Controls: Notifications, Language, Theme, User Menu */}
        <div className="flex items-center gap-2">
          {notificationsSlot ?? (
            <NotificationDropdown
              initialNotifications={initialNotifications}
              initialUnreadCount={initialUnreadCount}
              locale={locale}
            />
          )}

          <LanguageSwitcher className="hidden sm:inline-flex" />
          <ThemeToggle />

          <UserMenu
            user={effectiveUser}
            providerProfile={providerProfile}
            locale={locale}
          />
        </div>
      </div>
    </header>
  );
}
