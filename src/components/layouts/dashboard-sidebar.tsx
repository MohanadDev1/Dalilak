"use client";

import * as React from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  ArrowLeftRight,
  Briefcase,
  Compass,
  ExternalLink,
  FolderKanban,
  Heart,
  Inbox,
  Landmark,
  LayoutDashboard,
  Layers,
  LogOut,
  ShieldCheck,
  Sparkles,
  User,
  UserCheck,
  UserPen,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { ROUTES } from "@/lib/constants";
import { Link, usePathname, useRouter } from "@/lib/i18n/navigation";
import { MOTION_EASING, REDUCED_MOTION_TRANSITION } from "@/lib/motion";
import { startNavigationProgress } from "@/lib/navigation-progress";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import type {
  UserMenuProfile,
  UserMenuProviderProfile,
} from "@/components/navigation/user-menu";

export interface DashboardSidebarProps {
  role: "customer" | "provider";
  user: UserMenuProfile;
  isAdmin?: boolean;
  providerProfile?: UserMenuProviderProfile | null;
  locale?: Locale;
  className?: string;
}

function getInitials(name?: string | null): string {
  if (!name || !name.trim()) return "U";
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) {
    return parts[0]?.slice(0, 2).toUpperCase() ?? "U";
  }
  return `${parts[0]?.[0] ?? ""}${parts[parts.length - 1]?.[0] ?? ""}`.toUpperCase();
}

export function DashboardSidebar({
  role,
  user,
  isAdmin,
  providerProfile,
  className,
}: DashboardSidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const tNav = useTranslations("Navigation");
  const tCommon = useTranslations("Common");
  const tAuth = useTranslations("Authentication");
  const prefersReducedMotion = Boolean(useReducedMotion());
  const [isSigningOut, setIsSigningOut] = React.useState(false);

  const displayName =
    user.fullName?.trim() ||
    user.email?.split("@")[0] ||
    tCommon("defaultUserName");
  const initials = getInitials(displayName);
  const hasProvider = Boolean(providerProfile);
  const showAdminConsole = Boolean(isAdmin ?? user.isAdmin);
  const roleBadgeLabel =
    role === "provider"
      ? tNav("roleBadge.provider")
      : tNav("roleBadge.customer");
  const navAriaLabel =
    role === "customer" ? tNav("customerNav") : tNav("providerNav");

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

  const customerNavItems = [
    {
      href: "/customer/dashboard",
      label: tNav("customerDashboard"),
      icon: LayoutDashboard,
      exact: true,
    },
    {
      href: "/customer/requests",
      label: tNav("myRequests"),
      icon: Inbox,
    },
    {
      href: ROUTES.customer.favorites,
      label: tNav("favorites"),
      icon: Heart,
    },
    {
      href: "/customer/trust-center",
      label: tNav("trustCenter"),
      icon: ShieldCheck,
    },
    {
      href: ROUTES.profile.root,
      label: tNav("profile"),
      icon: User,
      exact: true,
    },
    {
      href: ROUTES.customer.profileEdit,
      label: tNav("editProfile"),
      icon: UserPen,
    },
  ];

  const providerNavItems = [
    {
      href: "/provider/dashboard",
      label: tNav("providerDashboard"),
      icon: LayoutDashboard,
      exact: true,
    },
    {
      href: "/provider/requests",
      label: tNav("incomingRequests"),
      icon: Inbox,
    },
    {
      href: ROUTES.provider.paymentMethods,
      label: tNav("paymentMethods"),
      icon: Landmark,
    },
    {
      href: ROUTES.provider.services,
      label: tNav("myServices"),
      icon: Layers,
    },
    {
      href: "/provider/portfolio",
      label: tNav("myPortfolio"),
      icon: FolderKanban,
    },
    {
      href: "/customer/trust-center",
      label: tNav("trustCenter"),
      icon: ShieldCheck,
    },
    {
      href: ROUTES.provider.profile,
      label: tNav("editProviderProfile"),
      icon: UserPen,
    },
  ];

  const items = role === "customer" ? customerNavItems : providerNavItems;

  return (
    <aside
      className={cn(
        "relative hidden lg:flex w-64 shrink-0 flex-col border-e border-sidebar-border/85 bg-sidebar/95 backdrop-blur-sm min-h-[calc(100vh-4rem)] select-none",
        className,
      )}
    >
      {/* Subtle role-tinted top hairline */}
      <div
        aria-hidden="true"
        className={cn(
          "h-0.5 w-full",
          role === "provider"
            ? "bg-gradient-to-r from-transparent via-brand/65 to-transparent"
            : "bg-gradient-to-r from-transparent via-info/55 to-transparent",
        )}
      />

      {/* Workspace Role Header Badge */}
      <div className="flex items-center justify-between gap-2 border-b border-sidebar-border/75 p-4">
        <div className="min-w-0 space-y-0.5">
          <span className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {role === "customer"
              ? tNav("customerWorkspace")
              : tNav("providerWorkspace")}
          </span>
          <p className="truncate text-xs font-semibold text-foreground">
            {role === "customer"
              ? displayName
              : providerProfile?.displayName || displayName}
          </p>
        </div>

        <Badge
          variant="outline"
          className={cn(
            "shrink-0 px-2 py-0.5 text-[10px] font-medium",
            role === "provider"
              ? "border-brand/35 bg-brand-subtle text-brand-text"
              : "border-info/30 bg-info-subtle text-info-subtle-foreground",
          )}
        >
          {roleBadgeLabel}
        </Badge>
      </div>

      {/* Main Workspace Navigation */}
      <nav aria-label={navAriaLabel} className="flex-1 space-y-1 p-3">
        {items.map((item) => {
          const Icon = item.icon;
          const isActive = item.exact
            ? pathname === item.href
            : pathname.startsWith(item.href);

          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "relative flex items-center gap-3 rounded-lg px-3 py-2 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/70",
                isActive
                  ? "font-semibold text-primary-foreground"
                  : "text-muted-foreground hover:bg-surface/85 hover:text-foreground",
              )}
            >
              {isActive && (
                <motion.span
                  layoutId={
                    prefersReducedMotion
                      ? undefined
                      : `dashboard-sidebar-active-${role}`
                  }
                  transition={
                    prefersReducedMotion
                      ? REDUCED_MOTION_TRANSITION
                      : { duration: 0.22, ease: MOTION_EASING.standard }
                  }
                  aria-hidden="true"
                  className={cn(
                    "absolute inset-0 rounded-lg bg-primary shadow-2xs",
                    role === "provider"
                      ? "ring-1 ring-brand/40"
                      : "ring-1 ring-info/25",
                  )}
                />
              )}
              <Icon
                className={cn(
                  "relative z-10 size-4 shrink-0 transition-colors duration-150",
                  isActive
                    ? "text-primary-foreground"
                    : role === "provider"
                      ? "text-brand-text/80"
                      : "text-primary/80",
                )}
                aria-hidden="true"
              />
              <span className="relative z-10">{item.label}</span>
            </Link>
          );
        })}

        <Separator className="my-3 bg-sidebar-border/75" />

        {/* Cross-role Mode Switcher */}
        {role === "customer" ? (
          hasProvider && providerProfile ? (
            <Link
              href="/provider/dashboard"
              className="flex items-center gap-3 rounded-lg px-3 py-2 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:bg-brand-subtle/60 hover:text-brand-text"
            >
              <ArrowLeftRight className="size-4 shrink-0 text-brand-text" />
              <span>{tNav("switchToProvider")}</span>
            </Link>
          ) : (
            <Link
              href={ROUTES.provider.profile}
              className="flex items-center gap-3 rounded-lg px-3 py-2 text-xs font-medium text-brand-text transition-colors duration-150 hover:bg-brand-subtle/70"
            >
              <UserCheck className="size-4 shrink-0" />
              <span>{tNav("activateProvider")}</span>
            </Link>
          )
        ) : (
          <>
            {providerProfile && (
              <Link
                href={`${ROUTES.providers}/${providerProfile.slug}`}
                className="flex items-center gap-3 rounded-lg px-3 py-2 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:bg-surface/85 hover:text-foreground"
              >
                <ExternalLink className="size-4 shrink-0" />
                <span>{tNav("publicProfile")}</span>
              </Link>
            )}

            <Link
              href="/customer/dashboard"
              className="flex items-center gap-3 rounded-lg px-3 py-2 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:bg-info-subtle/60 hover:text-info-subtle-foreground"
            >
              <ArrowLeftRight className="size-4 shrink-0 text-info" />
              <span>{tNav("switchToCustomer")}</span>
            </Link>
          </>
        )}

        {showAdminConsole && (
          <>
            <Separator className="my-3 bg-sidebar-border/75" />
            <Link
              href="/admin/dashboard"
              className="flex items-center gap-3 rounded-lg px-3 py-2 text-xs font-medium text-primary transition-colors duration-150 hover:bg-primary/10"
            >
              <ShieldCheck className="size-4 shrink-0" />
              <span>{tNav("adminConsole")}</span>
            </Link>
          </>
        )}

        <Separator className="my-3 bg-sidebar-border/75" />
        <div className="space-y-1">
          <span className="mb-1 block px-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {tNav("browseMarketplace")}
          </span>
          <Link
            href={ROUTES.services}
            className="flex items-center gap-3 rounded-lg px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:bg-surface/85 hover:text-foreground"
          >
            <Compass className="size-3.5 shrink-0" />
            <span>{tNav("services")}</span>
          </Link>
          <Link
            href={ROUTES.providers}
            className="flex items-center gap-3 rounded-lg px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:bg-surface/85 hover:text-foreground"
          >
            <Briefcase className="size-3.5 shrink-0" />
            <span>{tNav("providers")}</span>
          </Link>
          <Link
            href={ROUTES.assistant}
            className="flex items-center gap-3 rounded-lg px-3 py-1.5 text-xs font-medium text-brand-text transition-colors duration-150 hover:bg-brand-subtle/60"
          >
            <Sparkles className="size-3.5 shrink-0" />
            <span>{tNav("aiAssistant")}</span>
          </Link>
        </div>
      </nav>

      {/* User Footer Card & Sign Out */}
      <div className="space-y-2 border-t border-sidebar-border/80 bg-surface/45 p-3">
        <div className="flex items-center gap-2.5 p-1">
          <Avatar size="sm" className="size-8 shrink-0">
            {user.avatarUrl && (
              <AvatarImage src={user.avatarUrl} alt={displayName} />
            )}
            <AvatarFallback className="bg-primary/10 text-primary font-bold text-xs">
              {initials}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="text-xs font-semibold text-foreground truncate">
              {displayName}
            </p>
            {user.email && (
              <p className="text-[11px] text-muted-foreground truncate" dir="ltr">
                {user.email}
              </p>
            )}
          </div>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={isSigningOut}
          onClick={handleSignOut}
          className="w-full justify-start gap-2 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive h-8"
        >
          <LogOut className="size-3.5 rtl:rotate-180" />
          <span>{isSigningOut ? tAuth("signingOut") : tAuth("signOut")}</span>
        </Button>
      </div>
    </aside>
  );
}
