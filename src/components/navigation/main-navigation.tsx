"use client";

import * as React from "react";
import { useTranslations } from "next-intl";

import { ROUTES } from "@/lib/constants";
import { Link, usePathname } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";

export interface MainNavigationProps {
  className?: string;
  itemClassName?: string;
  onNavigate?: () => void;
}

export function MainNavigation({
  className,
  itemClassName,
  onNavigate,
}: MainNavigationProps) {
  const pathname = usePathname();
  const tNav = useTranslations("Navigation");

  const navItems = [
    { href: ROUTES.home, label: tNav("home") },
    { href: ROUTES.services, label: tNav("services") },
    { href: ROUTES.providers, label: tNav("providers") },
    { href: ROUTES.categories, label: tNav("categories") },
    { href: ROUTES.assistant, label: tNav("aiAssistant") },
  ] as const;

  return (
    <nav
      aria-label={tNav("mainNavigationLabel")}
      className={cn("flex items-center gap-1", className)}
    >
      {navItems.map((item) => {
        const isActive =
          item.href === "/"
            ? pathname === "/"
            : pathname.startsWith(item.href);

        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            aria-current={isActive ? "page" : undefined}
            className={cn(
              "rounded-lg px-3 py-1.5 text-sm font-medium transition-colors",
              isActive
                ? "bg-brand-subtle text-brand-text font-semibold"
                : "text-muted-foreground hover:bg-surface/70 hover:text-foreground",
              itemClassName,
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
