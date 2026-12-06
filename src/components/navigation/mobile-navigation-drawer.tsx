"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import {
  Briefcase,
  Compass,
  ExternalLink,
  FolderKanban,
  Heart,
  Home,
  Inbox,
  Landmark,
  LayoutDashboard,
  Layers,
  LogOut,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  User,
  UserCheck,
  UserPen,
  X,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { BrandLogo } from "@/components/shared/brand-logo";
import { useSmoothScroll } from "@/components/shared/smooth-scroll-context";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { ROUTES } from "@/lib/constants";
import { Link, usePathname, useRouter } from "@/lib/i18n/navigation";
import { startNavigationProgress } from "@/lib/navigation-progress";
import { cn } from "@/lib/utils";
import { trapFocusOnTab } from "@/lib/utils/focus-trap";
import type { Locale } from "@/types";
import { LanguageSwitcher } from "./language-switcher";
import type { UserMenuProfile, UserMenuProviderProfile } from "./user-menu";

export interface MobileNavigationDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  closeButtonRef: React.RefObject<HTMLButtonElement | null>;
  user?: UserMenuProfile | null;
  isAdmin?: boolean;
  providerProfile?: UserMenuProviderProfile | null;
  locale?: Locale;
}

function getInitials(name?: string | null): string {
  if (!name || !name.trim()) return "U";
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) {
    return parts[0]?.slice(0, 2).toUpperCase() ?? "U";
  }
  return `${parts[0]?.[0] ?? ""}${parts[parts.length - 1]?.[0] ?? ""}`.toUpperCase();
}

function MobileSignOutButton({ onClose }: { onClose: () => void }) {
  const tAuth = useTranslations("Authentication");
  const router = useRouter();
  const [isSigningOut, setIsSigningOut] = React.useState(false);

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
      onClose();
      router.push(ROUTES.auth.login);
      router.refresh();
    } catch {
      router.push(ROUTES.auth.login);
    } finally {
      setIsSigningOut(false);
    }
  };

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      isLoading={isSigningOut}
      onClick={handleSignOut}
      className="w-full justify-start gap-2 text-destructive hover:bg-destructive/10 hover:text-destructive"
    >
      {!isSigningOut && (
        <LogOut className="size-4 rtl:rotate-180" aria-hidden="true" />
      )}
      <span>{isSigningOut ? tAuth("signingOut") : tAuth("signOut")}</span>
    </Button>
  );
}

export function MobileNavigationDrawer({
  isOpen,
  onClose,
  closeButtonRef,
  user,
  isAdmin,
  providerProfile,
  locale = "ar",
}: MobileNavigationDrawerProps) {
  const pathname = usePathname();
  const activeLocale = useLocale();
  const tNav = useTranslations("Navigation");
  const tCommon = useTranslations("Common");
  const isRtl = (activeLocale || locale) === "ar";
  const { lenis } = useSmoothScroll();
  const panelRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (!isOpen || typeof document === "undefined") {
      return;
    }

    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverflow = html.style.overflow;
    const prevHtmlOverscroll = html.style.overscrollBehavior;
    const prevBodyTouchAction = body.style.touchAction;

    html.style.overflow = "hidden";
    html.style.overscrollBehavior = "none";
    body.style.touchAction = "none";
    lenis?.stop();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Tab") {
        trapFocusOnTab(panelRef.current, event);
      }
    };
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      html.style.overflow = prevHtmlOverflow;
      html.style.overscrollBehavior = prevHtmlOverscroll;
      body.style.touchAction = prevBodyTouchAction;
      lenis?.start();
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, lenis]);

  const displayName =
    user?.fullName?.trim() ||
    user?.email?.split("@")[0] ||
    tCommon("defaultUserName");
  const initials = getInitials(displayName);
  const hasProvider = Boolean(providerProfile);
  const showAdminConsole = Boolean(isAdmin ?? user?.isAdmin);

  if (!isOpen || typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div
      dir={isRtl ? "rtl" : "ltr"}
      className="fixed inset-0 z-50 flex overflow-hidden"
    >
      <div
        onClick={onClose}
        aria-hidden="true"
        data-drawer-backdrop="true"
        data-lenis-prevent=""
        className="fixed inset-0 bg-slate-950/35 dark:bg-slate-950/55 backdrop-blur-[2px] animate-in fade-in duration-150 motion-reduce:animate-none"
      />
      <div
        ref={panelRef}
        id="dalilak-mobile-nav-drawer"
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={tNav("mainNavigationLabel")}
        data-mobile-nav-drawer="true"
        data-drawer-panel="true"
        data-drawer-side={isRtl ? "right" : "left"}
        data-lenis-prevent=""
        className={cn(
          "relative z-50 flex h-full w-[min(84vw,320px)] sm:w-[320px] flex-col bg-surface border-e border-border shadow-2xl overflow-y-auto overscroll-contain touch-pan-y animate-in duration-200 ease-out motion-reduce:animate-none",
          isRtl ? "slide-in-from-right" : "slide-in-from-left",
        )}
      >
      {/* Header */}
      <div className="sticky top-0 z-10 flex h-16 shrink-0 items-center justify-between border-b border-border/80 bg-surface/95 px-4 backdrop-blur-sm">
        <Link
          href={ROUTES.home}
          prefetch={false}
          aria-label={tCommon("appName")}
          className="flex items-center rounded-lg py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={onClose}
        >
          <BrandLogo size="sm" alt={tCommon("appName")} />
        </Link>

        <Button
          ref={closeButtonRef}
          type="button"
          variant="outline"
          size="icon-sm"
          aria-label={tNav("closeMobileMenu")}
          data-mobile-nav-close="true"
          onClick={onClose}
          className="size-9 rounded-lg border-border/80 bg-background/80 text-foreground hover:bg-muted"
        >
          <X className="size-4.5" aria-hidden="true" />
        </Button>
      </div>

      {/* User Identity (if authenticated) */}
      {user ? (
        <div className="border-b border-border/80 p-4 bg-muted/30">
          <div className="flex items-center gap-3">
            <Avatar size="md" className="shrink-0">
              {user.avatarUrl && (
                <AvatarImage src={user.avatarUrl} alt={displayName} />
              )}
              <AvatarFallback className="bg-primary/10 text-primary font-bold text-sm">
                {initials}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="text-sm font-semibold text-foreground truncate">
                {displayName}
              </p>
              {user.email && (
                <p className="text-xs text-muted-foreground truncate" dir="ltr">
                  {user.email}
                </p>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* Navigation Body */}
      <div className="flex-1 space-y-5 p-4 text-sm">
        {/* Public Discovery Links */}
        <div className="space-y-1">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground px-2 block mb-1">
            {tNav("browseMarketplace")}
          </span>

          {[
            { href: ROUTES.home, label: tNav("home"), icon: Home },
            { href: ROUTES.services, label: tNav("services"), icon: Compass },
            { href: ROUTES.providers, label: tNav("providers"), icon: Briefcase },
            { href: ROUTES.categories, label: tNav("categories"), icon: Layers },
            { href: ROUTES.search, label: tNav("search"), icon: Search },
            { href: ROUTES.assistant, label: tNav("aiAssistant"), icon: Sparkles },
          ].map((item) => {
            const Icon = item.icon;
            const isActive =
              item.href === "/"
                ? pathname === "/"
                : pathname.startsWith(item.href);

            return (
              <Link
                key={item.href}
                href={item.href}
                prefetch={false}
                onClick={onClose}
                className={cn(
                  "flex items-center gap-3 rounded-lg px-3 py-2 font-medium transition-colors",
                  isActive
                    ? "bg-primary/10 text-primary font-semibold"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <Icon className="size-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </div>

        {/* Authenticated Workspace Links */}
        {user ? (
          <>
            <Separator />

            {/* Customer Links */}
            <div className="space-y-1">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground px-2 block mb-1">
                {tNav("customerWorkspace")}
              </span>

              <Link
                href="/customer/dashboard"
                prefetch={false}
                onClick={onClose}
                className={cn(
                  "flex items-center gap-3 rounded-lg px-3 py-2 font-medium transition-colors",
                  pathname.startsWith("/customer/dashboard")
                    ? "bg-primary/10 text-primary font-semibold"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <LayoutDashboard className="size-4 shrink-0" />
                <span>{tNav("customerDashboard")}</span>
              </Link>

              <Link
                href="/customer/requests"
                prefetch={false}
                onClick={onClose}
                className={cn(
                  "flex items-center gap-3 rounded-lg px-3 py-2 font-medium transition-colors",
                  pathname.startsWith("/customer/requests")
                    ? "bg-primary/10 text-primary font-semibold"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <Inbox className="size-4 shrink-0" />
                <span>{tNav("myRequests")}</span>
              </Link>

              <Link
                href={ROUTES.customer.favorites}
                prefetch={false}
                onClick={onClose}
                className={cn(
                  "flex items-center gap-3 rounded-lg px-3 py-2 font-medium transition-colors",
                  pathname.startsWith(ROUTES.customer.favorites)
                    ? "bg-primary/10 text-primary font-semibold"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <Heart className="size-4 shrink-0" />
                <span>{tNav("favorites")}</span>
              </Link>

              <Link
                href={ROUTES.profile.root}
                prefetch={false}
                onClick={onClose}
                className={cn(
                  "flex items-center gap-3 rounded-lg px-3 py-2 font-medium transition-colors",
                  pathname === ROUTES.profile.root
                    ? "bg-primary/10 text-primary font-semibold"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <User className="size-4 shrink-0" />
                <span>{tNav("profile")}</span>
              </Link>

              <Link
                href={ROUTES.profile.edit}
                prefetch={false}
                onClick={onClose}
                className={cn(
                  "flex items-center gap-3 rounded-lg px-3 py-2 font-medium transition-colors",
                  pathname.startsWith(ROUTES.profile.edit)
                    ? "bg-primary/10 text-primary font-semibold"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <UserPen className="size-4 shrink-0" />
                <span>{tNav("editProfile")}</span>
              </Link>

              <Link
                href={ROUTES.customer.trustCenter}
                prefetch={false}
                onClick={onClose}
                className={cn(
                  "flex items-center gap-3 rounded-lg px-3 py-2 font-medium transition-colors",
                  pathname.startsWith(ROUTES.customer.trustCenter)
                    ? "bg-primary/10 text-primary font-semibold"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <ShieldAlert className="size-4 shrink-0" />
                <span>{tNav("trustCenter")}</span>
              </Link>
            </div>

            <Separator />

            {/* Provider Links */}
            <div className="space-y-1">
              <div className="flex items-center justify-between px-2 mb-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {tNav("providerWorkspace")}
                </span>
                {hasProvider && (
                  <Badge variant="outline" className="text-[10px] px-1 py-0">
                    {providerProfile?.displayName || tNav("roleBadge.provider")}
                  </Badge>
                )}
              </div>

              {hasProvider && providerProfile ? (
                <>
                  <Link
                    href="/provider/dashboard"
                    prefetch={false}
                    onClick={onClose}
                    className={cn(
                      "flex items-center gap-3 rounded-lg px-3 py-2 font-medium transition-colors",
                      pathname.startsWith("/provider/dashboard")
                        ? "bg-primary/10 text-primary font-semibold"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <LayoutDashboard className="size-4 shrink-0 text-primary" />
                    <span>{tNav("providerDashboard")}</span>
                  </Link>

                  <Link
                    href="/provider/requests"
                    prefetch={false}
                    onClick={onClose}
                    className={cn(
                      "flex items-center gap-3 rounded-lg px-3 py-2 font-medium transition-colors",
                      pathname.startsWith("/provider/requests")
                        ? "bg-primary/10 text-primary font-semibold"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <Inbox className="size-4 shrink-0" />
                    <span>{tNav("incomingRequests")}</span>
                  </Link>

                  <Link
                    href={ROUTES.provider.paymentMethods}
                    prefetch={false}
                    onClick={onClose}
                    className={cn(
                      "flex items-center gap-3 rounded-lg px-3 py-2 font-medium transition-colors",
                      pathname.startsWith(ROUTES.provider.paymentMethods)
                        ? "bg-primary/10 text-primary font-semibold"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <Landmark className="size-4 shrink-0" />
                    <span>{tNav("paymentMethods")}</span>
                  </Link>

                  <Link
                    href={ROUTES.provider.services}
                    prefetch={false}
                    onClick={onClose}
                    className={cn(
                      "flex items-center gap-3 rounded-lg px-3 py-2 font-medium transition-colors",
                      pathname.startsWith(ROUTES.provider.services)
                        ? "bg-primary/10 text-primary font-semibold"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <Layers className="size-4 shrink-0" />
                    <span>{tNav("myServices")}</span>
                  </Link>

                  <Link
                    href="/provider/portfolio"
                    prefetch={false}
                    onClick={onClose}
                    className={cn(
                      "flex items-center gap-3 rounded-lg px-3 py-2 font-medium transition-colors",
                      pathname.startsWith("/provider/portfolio")
                        ? "bg-primary/10 text-primary font-semibold"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <FolderKanban className="size-4 shrink-0" />
                    <span>{tNav("myPortfolio")}</span>
                  </Link>

                  <Link
                    href={ROUTES.provider.profile}
                    prefetch={false}
                    onClick={onClose}
                    className={cn(
                      "flex items-center gap-3 rounded-lg px-3 py-2 font-medium transition-colors",
                      pathname.startsWith(ROUTES.provider.profile)
                        ? "bg-primary/10 text-primary font-semibold"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <UserPen className="size-4 shrink-0" />
                    <span>{tNav("editProviderProfile")}</span>
                  </Link>

                  <Link
                    href={`${ROUTES.providers}/${providerProfile.slug}`}
                    prefetch={false}
                    onClick={onClose}
                    className="flex items-center gap-3 rounded-lg px-3 py-2 font-medium text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                  >
                    <ExternalLink className="size-4 shrink-0" />
                    <span>{tNav("publicProfile")}</span>
                  </Link>
                </>
              ) : (
                <Link
                  href={ROUTES.provider.profile}
                  prefetch={false}
                  onClick={onClose}
                  className="flex items-center gap-3 rounded-lg px-3 py-2 font-medium text-primary hover:bg-primary/5 transition-colors"
                >
                  <UserCheck className="size-4 shrink-0" />
                  <span>{tNav("activateProvider")}</span>
                </Link>
              )}
            </div>

            {showAdminConsole && (
              <>
                <Separator />
                <div className="space-y-1">
                  <Link
                    href="/admin/dashboard"
                    prefetch={false}
                    onClick={onClose}
                    className={cn(
                      "flex items-center gap-3 rounded-lg px-3 py-2 font-medium transition-colors text-primary",
                      pathname.startsWith("/admin")
                        ? "bg-primary/10 font-semibold"
                        : "hover:bg-primary/5",
                    )}
                  >
                    <ShieldCheck className="size-4 shrink-0" />
                    <span>{tNav("adminConsole")}</span>
                  </Link>
                </div>
              </>
            )}
          </>
        ) : (
          /* Guest Sign In / Sign Up CTAs */
          <div className="pt-2 space-y-2">
            <Button asChild className="w-full justify-center">
              <Link href={ROUTES.auth.login} prefetch={false} onClick={onClose}>
                {tNav("signIn")}
              </Link>
            </Button>
            <Button asChild variant="outline" className="w-full justify-center">
              <Link href={ROUTES.auth.register} prefetch={false} onClick={onClose}>
                {tNav("signUp")}
              </Link>
            </Button>
          </div>
        )}
      </div>

      {/* Bottom Actions: Language Switcher, Theme Toggle, Sign Out */}
      <div className="border-t border-border/80 p-4 space-y-3 bg-muted/20">
        <div className="flex items-center justify-between gap-2">
          <LanguageSwitcher />
          <ThemeToggle />
        </div>

        {user ? <MobileSignOutButton onClose={onClose} /> : null}
      </div>
      </div>
    </div>,
    document.body,
  );
}
