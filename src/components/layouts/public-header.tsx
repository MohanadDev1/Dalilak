"use client";

import * as React from "react";
import { useTranslations } from "next-intl";

import { Container } from "@/components/layout/container";
import { HeaderSearch } from "@/components/navigation/header-search";
import { LanguageSwitcher } from "@/components/navigation/language-switcher";
import { MainNavigation } from "@/components/navigation/main-navigation";
import { MobileNavigation } from "@/components/navigation/mobile-navigation";
import {
  UserMenu,
  type UserMenuProfile,
  type UserMenuProviderProfile,
} from "@/components/navigation/user-menu";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { Button } from "@/components/ui";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";

export interface PublicHeaderProps {
  user?: UserMenuProfile | null;
  providerProfile?: UserMenuProviderProfile | null;
  notificationsSlot?: React.ReactNode;
  locale?: Locale;
  className?: string;
}

/**
 * Public Header (`src/components/layouts/public-header.tsx`).
 * Responsive top navigation bar for public discovery pages.
 * Adapts actions depending on guest or authenticated user state.
 */
export function PublicHeader({
  user,
  providerProfile,
  notificationsSlot,
  locale = "ar",
  className,
}: PublicHeaderProps) {
  const tCommon = useTranslations("Common");
  const tNav = useTranslations("Navigation");
  const [isSearchOpen, setIsSearchOpen] = React.useState(false);

  return (
    <header
      className={cn(
        "sticky top-0 z-40 w-full border-b border-border/80 bg-background/85 backdrop-blur-lg supports-[backdrop-filter]:bg-background/80",
        className,
      )}
    >
      <Container>
        <div className="relative flex h-16 items-center justify-between gap-4">
          {/* Brand Logo & Desktop Main Navigation */}
          <div
            className={cn(
              "flex items-center gap-6 transition-opacity duration-150 motion-reduce:transition-none",
              isSearchOpen && "max-md:pointer-events-none max-md:opacity-0",
            )}
          >
            <Link
              href={ROUTES.home}
              className="flex items-center gap-2.5 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="flex size-9 items-center justify-center rounded-lg bg-brand font-bold text-brand-foreground shadow-[var(--glow-turquoise-sm)]">
                {tCommon("brandMonogram")}
              </span>
              <span className="text-lg font-bold tracking-tight text-foreground">
                {tCommon("appName")}
              </span>
            </Link>

            <MainNavigation className="hidden lg:flex" />
          </div>

          {/* End Controls: Navbar Expanding Search, Language, Theme, Auth / User Menu, Mobile Toggle */}
          <div className="flex shrink-0 items-center gap-2">
            <HeaderSearch
              locale={locale}
              isOpen={isSearchOpen}
              onOpenChange={setIsSearchOpen}
            />

            <div
              className={cn(
                "flex shrink-0 items-center gap-2 transition-[opacity,transform] duration-150 motion-reduce:transition-none",
                isSearchOpen && "pointer-events-none scale-[0.98] opacity-0",
              )}
              aria-hidden={isSearchOpen || undefined}
            >
              <LanguageSwitcher className="hidden sm:inline-flex" />
              <ThemeToggle />

              {user ? (
                <div className="flex items-center gap-2">
                  {notificationsSlot}
                  <UserMenu
                    user={user}
                    providerProfile={providerProfile}
                    locale={locale}
                  />
                </div>
              ) : (
                <div className="hidden sm:flex items-center gap-2">
                  <Button asChild variant="ghost" size="sm">
                    <Link href={ROUTES.auth.login}>{tNav("signIn")}</Link>
                  </Button>
                  <Button asChild variant="brand" size="sm">
                    <Link href={ROUTES.auth.register}>{tNav("signUp")}</Link>
                  </Button>
                </div>
              )}

              {/* Mobile Navigation Drawer */}
              <MobileNavigation
                user={user}
                providerProfile={providerProfile}
                locale={locale}
              />
            </div>
          </div>
        </div>
      </Container>
    </header>
  );
}
