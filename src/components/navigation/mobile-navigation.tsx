"use client";

import * as React from "react";
import { Menu } from "lucide-react";
import { useTranslations } from "next-intl";

import { ComponentErrorBoundary } from "@/components/shared/component-error-boundary";
import { Button } from "@/components/ui/button";
import { usePathname } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import { MobileNavigationDrawer } from "./mobile-navigation-drawer";
import type { UserMenuProfile, UserMenuProviderProfile } from "./user-menu";

export interface MobileNavigationProps {
  user?: UserMenuProfile | null;
  isAdmin?: boolean;
  providerProfile?: UserMenuProviderProfile | null;
  locale?: Locale;
  className?: string;
}

/**
 * Lightweight mobile menu trigger shell.
 * Since `MobileNavigationDrawer` uses pure CSS animations (0 KB `motion/react`),
 * mounting it directly when `isOpen` is true avoids a network chunk round-trip
 * on tap and opens in a single frame even on Slow 4G.
 */
export function MobileNavigation({
  user,
  isAdmin,
  providerProfile,
  locale = "ar",
  className,
}: MobileNavigationProps) {
  const [isOpen, setIsOpen] = React.useState(false);
  const triggerRef = React.useRef<HTMLButtonElement | null>(null);
  const closeButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const wasOpenRef = React.useRef(false);
  const pathname = usePathname();
  const tNav = useTranslations("Navigation");

  const openDrawer = React.useCallback(() => {
    setIsOpen(true);
  }, []);

  const closeDrawer = React.useCallback(() => {
    setIsOpen(false);
  }, []);

  // Close when pathname changes
  React.useEffect(() => {
    setIsOpen(false);
  }, [pathname]);

  // Move focus into the drawer on open and restore focus to the menu button on close
  React.useEffect(() => {
    if (isOpen) {
      wasOpenRef.current = true;
      const frame = window.requestAnimationFrame(() => {
        closeButtonRef.current?.focus({ preventScroll: true });
      });
      return () => {
        window.cancelAnimationFrame(frame);
      };
    }

    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      triggerRef.current?.focus({ preventScroll: true });
    }
  }, [isOpen]);

  // Handle escape key
  React.useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsOpen(false);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen]);

  return (
    <div className={cn("lg:hidden", className)}>
      <Button
        ref={triggerRef}
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={tNav("toggleMobileMenu")}
        aria-expanded={isOpen}
        aria-controls="dalilak-mobile-nav-drawer"
        data-mobile-nav-trigger="true"
        onClick={openDrawer}
        className="size-9 rounded-lg text-foreground hover:bg-surface/80"
      >
        <Menu className="size-5" aria-hidden="true" />
      </Button>

      {isOpen ? (
        <ComponentErrorBoundary
          componentName="MobileNavigationDrawer"
          variant="inline"
          onRetry={openDrawer}
        >
          <MobileNavigationDrawer
            isOpen={isOpen}
            onClose={closeDrawer}
            closeButtonRef={closeButtonRef}
            user={user}
            isAdmin={isAdmin ?? user?.isAdmin}
            providerProfile={providerProfile}
            locale={locale}
          />
        </ComponentErrorBoundary>
      ) : null}
    </div>
  );
}
