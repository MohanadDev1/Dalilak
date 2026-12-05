"use client";

import * as React from "react";
import {
  Briefcase,
  ExternalLink,
  FolderKanban,
  Heart,
  Inbox,
  Landmark,
  LayoutDashboard,
  Layers,
  LogOut,
  ShieldAlert,
  ShieldCheck,
  User,
  UserPen,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ROUTES } from "@/lib/constants";
import { startNavigationProgress } from "@/lib/navigation-progress";
import { Link, useRouter } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";

export interface UserMenuProfile {
  id: string;
  email?: string | null;
  fullName?: string | null;
  avatarUrl?: string | null;
  role?: string | null;
  isAdmin?: boolean;
}

export interface UserMenuProviderProfile {
  id: string;
  slug: string;
  displayName: string;
  isPublished?: boolean;
  isAvailable?: boolean;
}

export interface UserMenuProps {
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

export function UserMenu({
  user,
  isAdmin,
  providerProfile,
  className,
}: UserMenuProps) {
  const tNav = useTranslations("Navigation");
  const tCommon = useTranslations("Common");
  const tAuth = useTranslations("Authentication");
  const router = useRouter();
  const [isSigningOut, setIsSigningOut] = React.useState(false);

  const displayName =
    user.fullName?.trim() ||
    user.email?.split("@")[0] ||
    tCommon("defaultUserName");
  const initials = getInitials(displayName);
  const hasProvider = Boolean(providerProfile);
  const showAdminConsole = Boolean(isAdmin ?? user.isAdmin);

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

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label={tNav("openUserMenu")}
          className={cn(
            "relative flex size-9 items-center justify-center rounded-full p-0 focus-visible:ring-2 focus-visible:ring-primary",
            className,
          )}
        >
          <Avatar size="sm" className="size-8">
            {user.avatarUrl && (
              <AvatarImage src={user.avatarUrl} alt={displayName} />
            )}
            <AvatarFallback className="bg-primary/10 text-primary font-bold text-xs">
              {initials}
            </AvatarFallback>
          </Avatar>
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" className="w-64 p-2 shadow-lg">
        {/* User Identity Header */}
        <div className="flex items-center gap-3 p-2">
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

        <DropdownMenuSeparator />

        {/* Customer Workspace Links */}
        <DropdownMenuGroup>
          <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground flex items-center justify-between">
            <span>{tNav("customerWorkspace")}</span>
          </div>

          <DropdownMenuItem asChild className="cursor-pointer">
            <Link href="/customer/dashboard" className="flex items-center gap-2">
              <LayoutDashboard className="size-4 text-muted-foreground" />
              <span>{tNav("customerDashboard")}</span>
            </Link>
          </DropdownMenuItem>

          <DropdownMenuItem asChild className="cursor-pointer">
            <Link href="/customer/requests" className="flex items-center gap-2">
              <Inbox className="size-4 text-muted-foreground" />
              <span>{tNav("myRequests")}</span>
            </Link>
          </DropdownMenuItem>

          <DropdownMenuItem asChild className="cursor-pointer">
            <Link
              href={ROUTES.customer.favorites}
              className="flex items-center gap-2"
            >
              <Heart className="size-4 text-muted-foreground" />
              <span>{tNav("favorites")}</span>
            </Link>
          </DropdownMenuItem>

          <DropdownMenuItem asChild className="cursor-pointer">
            <Link href={ROUTES.profile.root} className="flex items-center gap-2">
              <User className="size-4 text-muted-foreground" />
              <span>{tNav("profile")}</span>
            </Link>
          </DropdownMenuItem>

          <DropdownMenuItem asChild className="cursor-pointer">
            <Link href={ROUTES.profile.edit} className="flex items-center gap-2">
              <UserPen className="size-4 text-muted-foreground" />
              <span>{tNav("editProfile")}</span>
            </Link>
          </DropdownMenuItem>

          <DropdownMenuItem asChild className="cursor-pointer">
            <Link
              href={ROUTES.customer.trustCenter}
              className="flex items-center gap-2"
            >
              <ShieldAlert className="size-4 text-muted-foreground" />
              <span>{tNav("trustCenter")}</span>
            </Link>
          </DropdownMenuItem>
        </DropdownMenuGroup>

        <DropdownMenuSeparator />

        {/* Provider Workspace Links */}
        <DropdownMenuGroup>
          <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground flex items-center justify-between">
            <span>{tNav("providerWorkspace")}</span>
            {hasProvider ? (
              <Badge variant="outline" className="text-[10px] px-1.5 py-0 font-normal">
                {providerProfile?.displayName || tCommon("activeBadge")}
              </Badge>
            ) : null}
          </div>

          {hasProvider && providerProfile ? (
            <>
              <DropdownMenuItem asChild className="cursor-pointer">
                <Link href="/provider/dashboard" className="flex items-center gap-2">
                  <LayoutDashboard className="size-4 text-primary" />
                  <span>{tNav("providerDashboard")}</span>
                </Link>
              </DropdownMenuItem>

              <DropdownMenuItem asChild className="cursor-pointer">
                <Link href="/provider/requests" className="flex items-center gap-2">
                  <Inbox className="size-4 text-muted-foreground" />
                  <span>{tNav("incomingRequests")}</span>
                </Link>
              </DropdownMenuItem>

              <DropdownMenuItem asChild className="cursor-pointer">
                <Link
                  href={ROUTES.provider.paymentMethods}
                  className="flex items-center gap-2"
                >
                  <Landmark className="size-4 text-muted-foreground" />
                  <span>{tNav("paymentMethods")}</span>
                </Link>
              </DropdownMenuItem>

              <DropdownMenuItem asChild className="cursor-pointer">
                <Link href={ROUTES.provider.services} className="flex items-center gap-2">
                  <Layers className="size-4 text-muted-foreground" />
                  <span>{tNav("myServices")}</span>
                </Link>
              </DropdownMenuItem>

              <DropdownMenuItem asChild className="cursor-pointer">
                <Link href="/provider/portfolio" className="flex items-center gap-2">
                  <FolderKanban className="size-4 text-muted-foreground" />
                  <span>{tNav("myPortfolio")}</span>
                </Link>
              </DropdownMenuItem>

              <DropdownMenuItem asChild className="cursor-pointer">
                <Link href={ROUTES.provider.profile} className="flex items-center gap-2">
                  <UserPen className="size-4 text-muted-foreground" />
                  <span>{tNav("editProviderProfile")}</span>
                </Link>
              </DropdownMenuItem>

              <DropdownMenuItem asChild className="cursor-pointer">
                <Link href={`${ROUTES.providers}/${providerProfile.slug}`} className="flex items-center gap-2">
                  <ExternalLink className="size-4 text-muted-foreground" />
                  <span>{tNav("publicProfile")}</span>
                </Link>
              </DropdownMenuItem>
            </>
          ) : (
            <DropdownMenuItem asChild className="cursor-pointer">
              <Link href={ROUTES.provider.profile} className="flex items-center gap-2 text-primary font-medium">
                <Briefcase className="size-4" />
                <span>{tNav("activateProvider")}</span>
              </Link>
            </DropdownMenuItem>
          )}
        </DropdownMenuGroup>

        {showAdminConsole && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem asChild className="cursor-pointer">
                <Link href="/admin/dashboard" className="flex items-center gap-2 text-primary font-medium">
                  <ShieldCheck className="size-4" />
                  <span>{tNav("adminConsole")}</span>
                </Link>
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </>
        )}

        <DropdownMenuSeparator />

        {/* Sign Out */}
        <DropdownMenuItem
          disabled={isSigningOut}
          onClick={handleSignOut}
          className="cursor-pointer text-destructive focus:bg-destructive/10 focus:text-destructive flex items-center gap-2"
        >
          <LogOut className="size-4 rtl:rotate-180" />
          <span>{isSigningOut ? tAuth("signingOut") : tAuth("signOut")}</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
