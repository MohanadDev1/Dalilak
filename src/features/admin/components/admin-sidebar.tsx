"use client";

import * as React from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  Briefcase,
  ExternalLink,
  FileText,
  History,
  Layers,
  LayoutDashboard,
  LogOut,
  MapPin,
  Megaphone,
  Receipt,
  Scale,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Star,
  UserCog,
  Users,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { BrandLogo } from "@/components/shared/brand-logo";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { safeMatchMedia, subscribeMediaQuery } from "@/lib/browser/media-query";
import { ROUTES } from "@/lib/constants";
import { Link, usePathname, useRouter } from "@/lib/i18n/navigation";
import {
  MOTION_DURATION,
  MOTION_EASING,
  REDUCED_MOTION_TRANSITION,
} from "@/lib/motion";
import { startNavigationProgress } from "@/lib/navigation-progress";
import { cn } from "@/lib/utils";
import { trapFocusOnTab } from "@/lib/utils/focus-trap";
import type { AdminShellTaskCounters, AdminUserContext } from "@/types";
import { ADMIN_NAV_SECTIONS } from "../constants";
import {
  filterAdminNavForPermissions,
  getAdminRoleLabel,
  resolveAdminNavItemHref,
} from "../lib/admin-shell-helpers";

export interface AdminSidebarProps {
  admin: AdminUserContext;
  taskCounters: AdminShellTaskCounters | null;
  isOpen?: boolean;
  onClose?: () => void;
  className?: string;
}

const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  LayoutDashboard,
  Users,
  UserCog,
  Layers,
  MapPin,
  ShieldAlert,
  ShieldCheck,
  Briefcase,
  FileText,
  Scale,
  Receipt,
  Star,
  Megaphone,
  History,
  Settings,
};

function getInitials(name?: string | null): string {
  if (!name || !name.trim()) return "AD";
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) {
    return parts[0]?.slice(0, 2).toUpperCase() ?? "AD";
  }
  return `${parts[0]?.[0] ?? ""}${parts[parts.length - 1]?.[0] ?? ""}`.toUpperCase();
}

export function AdminSidebar({
  admin,
  taskCounters,
  isOpen = false,
  onClose,
  className,
}: AdminSidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const tAdmin = useTranslations("Admin");
  const tCommon = useTranslations("Common");
  const tNav = useTranslations("Navigation");
  const tAuth = useTranslations("Authentication");
  const prefersReducedMotion = Boolean(useReducedMotion());
  const [isSigningOut, setIsSigningOut] = React.useState(false);
  const [isDesktop, setIsDesktop] = React.useState(true);
  const sidebarRef = React.useRef<HTMLElement | null>(null);
  const closeButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = React.useRef<HTMLElement | null>(null);

  // Track `md:` (768px) desktop breakpoint so closed mobile drawer is strictly inert/aria-hidden
  React.useEffect(() => {
    const mq = safeMatchMedia("(min-width: 768px)");
    if (!mq) {
      return;
    }

    const update = () => setIsDesktop(mq.matches);
    update();

    return subscribeMediaQuery(mq, update);
  }, []);

  const isMobileHidden = !isDesktop && !isOpen;
  const isMobileDialogOpen = !isDesktop && isOpen;

  // Close mobile sidebar cleanly on Escape, trap Tab focus, and lock background scroll while open
  React.useEffect(() => {
    if (!isMobileDialogOpen || typeof document === "undefined") {
      if (previousFocusRef.current) {
        const target = previousFocusRef.current;
        previousFocusRef.current = null;
        window.requestAnimationFrame(() => target.focus());
      }
      return;
    }

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const frame = window.requestAnimationFrame(() => {
      closeButtonRef.current?.focus({ preventScroll: true });
    });

    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverflow = html.style.overflow;
    const prevHtmlOverscroll = html.style.overscrollBehavior;
    const prevBodyTouchAction = body.style.touchAction;

    html.style.overflow = "hidden";
    html.style.overscrollBehavior = "none";
    body.style.touchAction = "none";

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose?.();
      } else if (e.key === "Tab") {
        trapFocusOnTab(sidebarRef.current, e);
      }
    };
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      window.cancelAnimationFrame(frame);
      html.style.overflow = prevHtmlOverflow;
      html.style.overscrollBehavior = prevHtmlOverscroll;
      body.style.touchAction = prevBodyTouchAction;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isMobileDialogOpen, onClose]);

  const displayName =
    admin.fullName || admin.email.split("@")[0] || tAdmin("defaultAdminName");
  const initials = getInitials(displayName);
  const roleLabel = getAdminRoleLabel(admin.role, tAdmin);

  const permittedSections = React.useMemo(
    () => filterAdminNavForPermissions(ADMIN_NAV_SECTIONS, admin),
    [admin],
  );
  const activeNavSections = React.useMemo(
    () => permittedSections.filter((item) => !item.isComingSoon),
    [permittedSections],
  );
  const plannedNavSections = React.useMemo(
    () => permittedSections.filter((item) => item.isComingSoon),
    [permittedSections],
  );

  // Live numeric attention badges beside key sidebar modules
  const navBadges = React.useMemo<Record<string, number>>(() => {
    const badges: Record<string, number> = {};
    if (!taskCounters) return badges;

    badges.providers =
      (taskCounters.pendingProviders ?? 0) +
      (taskCounters.pendingQualifications ?? 0) +
      (taskCounters.pendingIdentityReviews ?? 0);
    badges.requests =
      (taskCounters.expiredPendingRequests ?? 0) +
      (taskCounters.stageOverdueRequests ?? 0);
    badges.disputes =
      (taskCounters.activeDisputes ?? 0) +
      (taskCounters.activeSafetyReports ?? 0);
    badges["trust-safety"] =
      (taskCounters.pendingTrustAppeals ?? 0) +
      (taskCounters.pendingTrustApprovals ?? 0);
    badges.payments = taskCounters.pendingPaymentReceipts ?? 0;

    return badges;
  }, [taskCounters]);

  const handleSignOut = async () => {
    if (isSigningOut) return;
    setIsSigningOut(true);
    startNavigationProgress(tAuth("signingOut"));
    try {
      const { createSupabaseBrowserClient } = await import(
        "@/lib/supabase/browser"
      );
      const supabase = createSupabaseBrowserClient();
      await supabase.auth.signOut();
      router.push(ROUTES.auth.login);
      router.refresh();
    } catch {
      router.push(ROUTES.auth.login);
    } finally {
      setIsSigningOut(false);
    }
  };

  const isActiveLink = (href: string) => {
    if (href === "/admin/dashboard") {
      return pathname === "/admin" || pathname === "/admin/dashboard";
    }
    return pathname.startsWith(href);
  };

  const handleNavClick = (href: string) => {
    if (!isActiveLink(href)) {
      startNavigationProgress();
    }
    onClose?.();
  };

  return (
    <>
      {/* Mobile Backdrop */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            key="admin-sidebar-backdrop"
            role="presentation"
            onClick={onClose}
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0 }}
            transition={
              prefersReducedMotion
                ? REDUCED_MOTION_TRANSITION
                : { duration: MOTION_DURATION.fast, ease: MOTION_EASING.standard }
            }
            className="fixed inset-0 z-40 bg-background/80 backdrop-blur-xs md:hidden"
          />
        )}
      </AnimatePresence>

      <aside
        ref={sidebarRef}
        aria-hidden={isMobileHidden || undefined}
        inert={isMobileHidden}
        role={isMobileDialogOpen ? "dialog" : undefined}
        aria-modal={isMobileDialogOpen ? "true" : undefined}
        aria-label={tAdmin("title")}
        className={cn(
          "fixed inset-y-0 start-0 z-50 flex w-72 flex-col border-e border-sidebar-border/90 bg-sidebar/98 text-sidebar-foreground transition-transform duration-300 ease-out md:static md:translate-x-0",
          isOpen
            ? "translate-x-0"
            : "-translate-x-full rtl:translate-x-full md:translate-x-0",
          className,
        )}
      >
        {/* Subtle Admin Security Top Hairline */}
        <div
          aria-hidden="true"
          className="h-0.5 w-full bg-gradient-to-r from-transparent via-primary/75 to-transparent"
        />

        {/* Brand / Admin Header */}
        <div className="flex h-16 items-center justify-between gap-2 border-b border-sidebar-border/80 px-5">
          <Link
            href="/admin/dashboard"
            onClick={() => handleNavClick("/admin/dashboard")}
            className="flex items-center gap-2.5 transition-opacity hover:opacity-90"
          >
            <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-brand/25 bg-card/80 p-1 shadow-2xs">
              <BrandLogo variant="mark" size="sm" decorative />
            </div>
            <div className="flex flex-col">
              <span className="font-heading text-base font-bold leading-tight tracking-tight text-sidebar-foreground">
                {tCommon("appName")}
              </span>
              <span className="text-[11px] font-medium text-muted-foreground">
                {tAdmin("title")}
              </span>
            </div>
          </Link>
          <div className="flex items-center gap-1.5">
            <Badge
              variant="outline"
              className="hidden border-primary/40 bg-primary/15 text-[10px] font-semibold text-primary md:inline-flex"
            >
              {tAdmin("securityBadge")}
            </Badge>
            <Button
              ref={closeButtonRef}
              type="button"
              variant="outline"
              size="icon-sm"
              onClick={onClose}
              aria-label={tNav("closeMobileMenu")}
              className="size-11 rounded-lg md:hidden"
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          </div>
        </div>

        {/* Navigation Sections */}
        <div className="flex-1 overflow-y-auto px-3 py-4" data-lenis-prevent="">
          <div className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-wider text-sidebar-foreground/60">
            {tAdmin("sections.core")}
          </div>

          <nav className="space-y-1">
            {activeNavSections.map((item) => {
              const Icon = ICON_MAP[item.iconName] ?? LayoutDashboard;
              const active = isActiveLink(item.href);
              const resolvedHref = resolveAdminNavItemHref(item, admin);
              const badgeCount = navBadges[item.id] ?? 0;

              return (
                <Link
                  key={item.id}
                  href={resolvedHref}
                  onClick={() => handleNavClick(resolvedHref)}
                  className={cn(
                    "relative flex min-h-11 items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/70 md:min-h-9",
                    active
                      ? "font-semibold text-sidebar-accent-foreground"
                      : "text-sidebar-foreground/80 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground",
                  )}
                  aria-current={active ? "page" : undefined}
                >
                  {active && (
                    <motion.span
                      layoutId={
                        prefersReducedMotion ? undefined : "admin-sidebar-active"
                      }
                      transition={
                        prefersReducedMotion
                          ? REDUCED_MOTION_TRANSITION
                          : { duration: 0.22, ease: MOTION_EASING.standard }
                      }
                      aria-hidden="true"
                      className="absolute inset-0 rounded-lg border border-brand/30 bg-sidebar-accent shadow-xs"
                    />
                  )}
                  <div className="relative z-10 flex min-w-0 items-center gap-3">
                    <Icon
                      className={cn(
                        "size-4 shrink-0 transition-colors duration-150",
                        active ? "text-brand-text" : "text-sidebar-foreground/60",
                      )}
                    />
                    <span className="truncate">{tAdmin(item.titleKey)}</span>
                  </div>
                  {badgeCount > 0 && (
                    <Badge
                      variant="warning"
                      className="font-numeric relative z-10 shrink-0 px-1.5 py-0 text-[10px]"
                    >
                      {badgeCount > 99 ? "99+" : badgeCount}
                    </Badge>
                  )}
                </Link>
              );
            })}
          </nav>

          {plannedNavSections.length > 0 && (
            <>
              <Separator className="my-4 bg-sidebar-border/80" />
              <div className="mb-2 flex items-center justify-between px-3">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-sidebar-foreground/55">
                  {tAdmin("sections.planned")}
                </span>
                <Badge
                  variant="secondary"
                  className="px-1.5 py-0 text-[10px] font-normal text-muted-foreground"
                >
                  {tAdmin("modulesCard.comingSoon")}
                </Badge>
              </div>
              <div className="space-y-0.5">
                {plannedNavSections.map((item) => {
                  const Icon = ICON_MAP[item.iconName] ?? LayoutDashboard;
                  const badgeCount = navBadges[item.id] ?? 0;
                  return (
                    <div
                      key={item.id}
                      aria-disabled="true"
                      className="flex items-center justify-between gap-2 rounded-lg px-3 py-1.5 text-[11px] font-medium text-sidebar-foreground/55"
                      title={
                        item.descriptionKey ? tAdmin(item.descriptionKey) : ""
                      }
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Icon className="size-3.5 shrink-0 opacity-70" />
                        <span className="truncate">
                          {tAdmin(item.titleKey)}
                        </span>
                      </div>
                      {badgeCount > 0 && (
                        <Badge
                          variant="outline"
                          className="font-numeric shrink-0 px-1.5 py-0 text-[10px] text-muted-foreground"
                        >
                          {badgeCount}
                        </Badge>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}

          <Separator className="my-4 bg-sidebar-border" />

          {/* Quick Platform Switchers */}
          <div className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-wider text-sidebar-foreground/60">
            {tAdmin("sections.system")}
          </div>
          <div className="space-y-1">
            <Link
              href={ROUTES.customer.root}
              onClick={() => handleNavClick(ROUTES.customer.root)}
              className="flex min-h-11 items-center justify-between rounded-lg px-3 py-2 text-xs text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent/50 hover:text-sidebar-foreground md:min-h-9"
            >
              <span>{tAdmin("backToCustomer")}</span>
              <ExternalLink className="size-3.5 opacity-60" />
            </Link>
            <Link
              href={ROUTES.home}
              onClick={() => handleNavClick(ROUTES.home)}
              className="flex min-h-11 items-center justify-between rounded-lg px-3 py-2 text-xs text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent/50 hover:text-sidebar-foreground md:min-h-9"
            >
              <span>{tAdmin("backToMarketplace")}</span>
              <ExternalLink className="size-3.5 opacity-60" />
            </Link>
          </div>
        </div>

        {/* Admin Footer & Profile */}
        <div className="border-t border-sidebar-border p-3">
          <div className="flex items-center gap-3 rounded-lg bg-sidebar-accent/30 p-2.5">
            <Avatar className="size-9 border border-border">
              {admin.avatarUrl ? (
                <AvatarImage src={admin.avatarUrl} alt={displayName} />
              ) : null}
              <AvatarFallback className="bg-primary/10 text-xs font-bold text-primary">
                {initials}
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-xs font-semibold text-sidebar-foreground">
                {displayName}
              </span>
              <div className="flex items-center gap-1.5">
                <ShieldCheck className="size-3 text-primary" />
                <span className="truncate text-[11px] text-muted-foreground">
                  {roleLabel}
                </span>
              </div>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={handleSignOut}
              disabled={isSigningOut}
              aria-label={tAdmin("signOut")}
              title={tAdmin("signOut")}
              className="size-8 shrink-0 text-muted-foreground hover:text-destructive"
            >
              <LogOut className="size-4" />
            </Button>
          </div>
        </div>
      </aside>
    </>
  );
}
