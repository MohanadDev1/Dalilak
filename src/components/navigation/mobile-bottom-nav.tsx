"use client";

import * as React from "react";
import {
  Compass,
  Heart,
  Home,
  Inbox,
  LayoutDashboard,
  Layers,
  PlusCircle,
  User,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { ROUTES } from "@/lib/constants";
import { Link, usePathname, useRouter } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";

export interface MobileBottomNavProps {
  role: "customer" | "provider";
}

interface BottomNavItem {
  id: string;
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  isActive: (pathname: string) => boolean;
  isProminent?: boolean;
}

/**
 * Role-aware mobile bottom navigation bar (`md:hidden`).
 * Coexists with the floating AI widget (`z-50`), notification dropdown (`z-50`),
 * and navigation drawer (`z-50`) by remaining on `z-30`.
 */
export function MobileBottomNav({ role }: MobileBottomNavProps) {
  const pathname = usePathname();
  const router = useRouter();
  const tNav = useTranslations("Navigation");

  const warmRoute = React.useCallback(
    (href: string) => {
      try {
        router.prefetch(href);
      } catch {
        // Ignore prefetch errors on offline/restricted connections
      }
    },
    [router],
  );

  const items: readonly BottomNavItem[] =
    role === "customer"
      ? [
          {
            id: "home",
            href: ROUTES.home,
            label: tNav("mobileBottom.home"),
            icon: Home,
            isActive: (p) => p === "/",
          },
          {
            id: "explore",
            href: ROUTES.services,
            label: tNav("mobileBottom.explore"),
            icon: Compass,
            isActive: (p) =>
              p.startsWith(ROUTES.services) ||
              p.startsWith(ROUTES.providers) ||
              p.startsWith(ROUTES.categories) ||
              p.startsWith(ROUTES.search),
          },
          {
            id: "requests",
            href: ROUTES.customer.requests,
            label: tNav("mobileBottom.myRequests"),
            icon: Inbox,
            isActive: (p) => p.startsWith(ROUTES.customer.requests),
          },
          {
            id: "favorites",
            href: ROUTES.customer.favorites,
            label: tNav("mobileBottom.favorites"),
            icon: Heart,
            isActive: (p) => p.startsWith(ROUTES.customer.favorites),
          },
          {
            id: "account",
            href: ROUTES.customer.dashboard,
            label: tNav("mobileBottom.account"),
            icon: User,
            isActive: (p) =>
              p.startsWith(ROUTES.customer.dashboard) ||
              p.startsWith(ROUTES.profile.root) ||
              p.startsWith(ROUTES.customer.account) ||
              p.startsWith(ROUTES.customer.trustCenter),
          },
        ]
      : [
          {
            id: "dashboard",
            href: ROUTES.provider.dashboard,
            label: tNav("mobileBottom.dashboard"),
            icon: LayoutDashboard,
            isActive: (p) => p.startsWith(ROUTES.provider.dashboard),
          },
          {
            id: "orders",
            href: ROUTES.provider.requests,
            label: tNav("mobileBottom.orders"),
            icon: Inbox,
            isActive: (p) => p.startsWith(ROUTES.provider.requests),
          },
          {
            id: "add-service",
            href: ROUTES.provider.serviceNew,
            label: tNav("mobileBottom.addService"),
            icon: PlusCircle,
            isActive: (p) => p === ROUTES.provider.serviceNew,
            isProminent: true,
          },
          {
            id: "my-services",
            href: ROUTES.provider.services,
            label: tNav("mobileBottom.myServices"),
            icon: Layers,
            isActive: (p) =>
              p.startsWith(ROUTES.provider.services) &&
              p !== ROUTES.provider.serviceNew,
          },
          {
            id: "account",
            href: ROUTES.profile.root,
            label: tNav("mobileBottom.account"),
            icon: User,
            isActive: (p) =>
              p.startsWith(ROUTES.profile.root) ||
              p.startsWith(ROUTES.provider.profile) ||
              p.startsWith(ROUTES.customer.trustCenter),
          },
        ];

  return (
    <nav
      aria-label={tNav("mobileBottom.ariaLabel")}
      data-mobile-bottom-nav={role}
      className="fixed inset-x-0 bottom-0 z-30 border-t border-border/90 bg-surface/95 backdrop-blur-md shadow-[0_-4px_20px_-10px_rgba(0,0,0,0.18)] md:hidden pb-[env(safe-area-inset-bottom)]"
    >
      <ul className="grid h-16 grid-cols-5 items-stretch">
        {items.map((item) => {
          const Icon = item.icon;
          const active = item.isActive(pathname);
          return (
            <li key={item.id} className="min-w-0">
              <Link
                href={item.href}
                prefetch={false}
                onPointerEnter={() => warmRoute(item.href)}
                onTouchStart={() => warmRoute(item.href)}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-full w-full flex-col items-center justify-center gap-1 px-1 text-[10px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  active
                    ? "text-brand-text font-semibold"
                    : item.isProminent
                      ? "text-primary hover:text-brand-text"
                      : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon
                  className={cn(
                    "size-5 shrink-0",
                    active && "text-brand",
                  )}
                  aria-hidden={true}
                />
                <span className="max-w-full truncate leading-none">
                  {item.label}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
