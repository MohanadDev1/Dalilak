"use client";

import * as React from "react";
import { motion, useReducedMotion } from "motion/react";
import { useTranslations } from "next-intl";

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
import { MOTION_EASING, MOTION_TRANSITION } from "@/lib/motion";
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
 * Floating Glass Public Navigation (`src/components/layouts/public-header.tsx`).
 *
 * Visual Architecture:
 * - Floats cleanly above the animated 3D hero and page content in a refined
 *   glassmorphism pill container with subtle translucent borders, backdrop blur,
 *   and controlled Petrol Blue & Silver depth in both Light Mode and Dark Mode.
 * - Adapts surface opacity, border luminance, and elevation subtly on scroll
 *   using a lightweight passive scroll threshold listener (zero continuous re-renders).
 * - Preserves all existing Dalilak destinations, expanding navbar search,
 *   RTL Arabic / LTR English ordering, auth controls, and mobile drawer.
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
  const prefersReducedMotion = Boolean(useReducedMotion());

  const [isSearchOpen, setIsSearchOpen] = React.useState(false);
  const [isScrolled, setIsScrolled] = React.useState(false);

  React.useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const updateScrollState = () => {
      const next = window.scrollY > 24;
      setIsScrolled((prev) => (prev === next ? prev : next));
    };

    updateScrollState();
    window.addEventListener("scroll", updateScrollState, { passive: true });
    return () => {
      window.removeEventListener("scroll", updateScrollState);
    };
  }, []);

  return (
    <header
      data-floating-nav="true"
      data-scrolled={isScrolled ? "true" : "false"}
      className={cn(
        "pointer-events-none sticky top-0 z-40 w-full px-3 pt-2.5 sm:px-5 sm:pt-3.5 lg:px-6",
        className,
      )}
    >
      <motion.div
        initial={false}
        animate={{ opacity: 1, y: 0 }}
        transition={
          prefersReducedMotion
            ? { duration: 0.01 }
            : { duration: 0.34, ease: MOTION_EASING.standard }
        }
        className={cn(
          "pointer-events-auto relative mx-auto w-full max-w-7xl rounded-2xl border backdrop-blur-xl transition-[background-color,border-color,box-shadow] duration-200 motion-reduce:transition-none",
          isScrolled
            ? "border-brand/30 bg-card/90 shadow-lg ring-1 ring-inset ring-brand/12 dark:border-brand/35 dark:bg-card/86 dark:shadow-xl"
            : "border-border/80 bg-card/74 shadow-md ring-1 ring-inset ring-foreground/[0.04] dark:border-border/70 dark:bg-card/62 dark:ring-brand/10",
        )}
      >
        {/* Subtle top specular glass hairline */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-brand/45 to-transparent opacity-80"
        />

        <div className="relative flex h-14 items-center justify-between gap-2.5 px-3 sm:h-15 sm:gap-4 sm:px-5">
          {/* Start Group (Top-Right in Arabic RTL): Mobile Menu Trigger + Brand Logo & Desktop Main Navigation */}
          <div
            className={cn(
              "flex min-w-0 items-center gap-2 sm:gap-3 lg:gap-6 transition-opacity duration-150 motion-reduce:transition-none",
              isSearchOpen && "max-md:pointer-events-none max-md:opacity-0",
            )}
          >
            {/* Mobile Navigation Trigger & Right-Side RTL Drawer (hidden on desktop lg+) */}
            <MobileNavigation
              user={user}
              providerProfile={providerProfile}
              locale={locale}
              className="shrink-0"
            />

            <Link
              href={ROUTES.home}
              className="group flex shrink-0 items-center gap-2 sm:gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <motion.span
                whileHover={prefersReducedMotion ? undefined : { scale: 1.04 }}
                whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
                transition={MOTION_TRANSITION.fast}
                className="flex size-8 sm:size-9 items-center justify-center rounded-xl bg-brand bg-[image:var(--btn-primary-gradient)] font-bold text-brand-foreground shadow-[var(--btn-primary-inner),var(--glow-turquoise-sm)]"
              >
                {tCommon("brandMonogram")}
              </motion.span>
              <span className="text-base sm:text-lg font-bold tracking-tight text-foreground transition-colors group-hover:text-brand-text">
                {tCommon("appName")}
              </span>
            </Link>

            <MainNavigation className="hidden lg:flex" />
          </div>

          {/* End Controls: Expanding Navbar Search, Language, Theme, Auth / User Menu */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <HeaderSearch
              locale={locale}
              isOpen={isSearchOpen}
              onOpenChange={setIsSearchOpen}
            />

            <div
              className={cn(
                "flex shrink-0 items-center gap-1.5 sm:gap-2 transition-[opacity,transform] duration-150 motion-reduce:transition-none",
                isSearchOpen && "pointer-events-none scale-[0.98] opacity-0",
              )}
              aria-hidden={isSearchOpen || undefined}
            >
              <LanguageSwitcher className="hidden sm:inline-flex" />
              <ThemeToggle />

              {user ? (
                <div className="flex items-center gap-1.5 sm:gap-2">
                  {notificationsSlot}
                  <UserMenu
                    user={user}
                    providerProfile={providerProfile}
                    locale={locale}
                  />
                </div>
              ) : (
                <div className="hidden sm:flex items-center gap-1.5">
                  <Button asChild variant="ghost" size="sm">
                    <Link href={ROUTES.auth.login}>{tNav("signIn")}</Link>
                  </Button>
                  <Button asChild variant="brand" size="sm">
                    <Link href={ROUTES.auth.register}>{tNav("signUp")}</Link>
                  </Button>
                </div>
              )}
            </div>
          </div>
        </div>
      </motion.div>
    </header>
  );
}
