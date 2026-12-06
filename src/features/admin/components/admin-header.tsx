"use client";

import * as React from "react";
import {
  Bell,
  ChevronRight,
  Lock,
  Menu,
  Search,
  Shield,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { LanguageSwitcher } from "@/components/navigation/language-switcher";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Link, usePathname } from "@/lib/i18n/navigation";
import { startNavigationProgress } from "@/lib/navigation-progress";
import type { AdminShellTaskCounters, AdminUserContext } from "@/types";
import {
  canAccessAdminHref,
  getAdminRoleLabel,
  resolveAdminRouteMeta,
  buildAttentionQueueItems,
} from "../lib/admin-shell-helpers";

export interface AdminHeaderProps {
  admin: AdminUserContext;
  taskCounters: AdminShellTaskCounters | null;
  onOpenMobileSidebar?: () => void;
  onOpenQuickSearch?: () => void;
  className?: string;
}

export function AdminHeader({
  admin,
  taskCounters,
  onOpenMobileSidebar,
  onOpenQuickSearch,
}: AdminHeaderProps) {
  const tAdmin = useTranslations("Admin");
  const pathname = usePathname();

  const roleLabel = getAdminRoleLabel(admin.role, tAdmin);
  const routeMeta = React.useMemo(
    () => resolveAdminRouteMeta(pathname),
    [pathname],
  );
  const attentionItems = React.useMemo(
    () => (taskCounters ? buildAttentionQueueItems(taskCounters) : []),
    [taskCounters],
  );
  const activeAttentionItems = React.useMemo(
    () => attentionItems.filter((item) => item.count > 0),
    [attentionItems],
  );
  const totalPendingTasks = taskCounters?.totalPendingTasks ?? 0;

  return (
    <header className="sticky top-0 z-30 flex min-h-16 w-full items-center justify-between gap-3 border-b border-border/80 bg-background/90 px-4 py-2 backdrop-blur-lg supports-[backdrop-filter]:bg-background/80 sm:px-6">
      {/* Start: Mobile menu trigger, dynamic Breadcrumbs, Page Title & Subtitle */}
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onOpenMobileSidebar}
          className="size-10 shrink-0 md:hidden"
          aria-label={tAdmin("toggleMenu")}
        >
          <Menu className="size-5" aria-hidden="true" />
        </Button>

        <div className="hidden size-8 shrink-0 items-center justify-center rounded-lg border border-primary/35 bg-primary/15 text-primary shadow-2xs sm:flex">
          <Shield className="size-4" aria-hidden="true" />
        </div>

        <div className="min-w-0 flex-1">
          <nav
            aria-label={tAdmin("breadcrumbs.ariaLabel")}
            className="hidden items-center gap-1 text-[11px] text-muted-foreground sm:flex"
          >
            {routeMeta.breadcrumbs.map((crumb, index) => {
              const isLast = index === routeMeta.breadcrumbs.length - 1;
              return (
                <React.Fragment key={`${crumb.labelKey}-${index}`}>
                  {index > 0 && (
                    <ChevronRight
                      className="size-3 shrink-0 opacity-60 rtl:rotate-180"
                      aria-hidden="true"
                    />
                  )}
                  {crumb.href && !isLast && canAccessAdminHref(crumb.href, admin) ? (
                    <Link
                      href={crumb.href}
                      onClick={() => startNavigationProgress()}
                      className="truncate transition-colors hover:text-foreground"
                    >
                      {tAdmin(crumb.labelKey)}
                    </Link>
                  ) : (
                    <span
                      aria-current={isLast ? "page" : undefined}
                      className="truncate font-medium text-foreground/85"
                    >
                      {tAdmin(crumb.labelKey)}
                    </span>
                  )}
                </React.Fragment>
              );
            })}
          </nav>

          <div className="flex items-baseline gap-2">
            <h1 className="truncate text-sm font-bold leading-tight text-foreground sm:text-base">
              {tAdmin(routeMeta.titleKey)}
            </h1>
            <p className="hidden truncate text-xs text-muted-foreground xl:block">
              {tAdmin(routeMeta.subtitleKey)}
            </p>
          </div>
        </div>
      </div>

      {/* End: Quick Search (Ctrl+K), Pending Tasks Bell, Server Guard Badge, Identity & Controls */}
      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        {/* Quick Search Trigger (Ctrl+K) */}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onOpenQuickSearch}
          aria-label={tAdmin("quickSearch.dialogTitle")}
          className="h-9 gap-2 border-border/80 bg-surface/65 px-2.5 text-xs text-muted-foreground hover:text-foreground sm:px-3"
        >
          <Search className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="hidden lg:inline">
            {tAdmin("quickSearch.triggerLabel")}
          </span>
          <kbd className="hidden rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground sm:inline-block">
            {tAdmin("quickSearch.shortcutHint")}
          </kbd>
        </Button>

        {/* Admin Notifications / Pending Tasks Bell */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="relative size-9 border-border/80 bg-surface/65"
              aria-label={tAdmin("notifications.bellLabel")}
            >
              <Bell className="size-4" aria-hidden="true" />
              {totalPendingTasks > 0 && (
                <span
                  aria-label={String(totalPendingTasks)}
                  className="font-numeric absolute -end-1 -top-1 flex min-w-4 items-center justify-center rounded-full bg-warning px-1 text-[10px] font-bold leading-4 text-warning-foreground shadow-xs"
                >
                  {totalPendingTasks > 99 ? "99+" : totalPendingTasks}
                </span>
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-80">
            <DropdownMenuLabel className="space-y-0.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold">
                  {tAdmin("notifications.title")}
                </span>
                {taskCounters && (
                  <Badge
                    variant={totalPendingTasks > 0 ? "warning" : "secondary"}
                    className="font-numeric px-1.5 py-0 text-[10px]"
                  >
                    {totalPendingTasks}
                  </Badge>
                )}
              </div>
              <p className="text-[11px] font-normal text-muted-foreground">
                {tAdmin("notifications.subtitle")}
              </p>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />

            {!taskCounters ? (
              <div className="px-3 py-4 text-center text-xs text-muted-foreground">
                {tAdmin("notifications.unavailable")}
              </div>
            ) : activeAttentionItems.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-muted-foreground">
                {tAdmin("notifications.allClear")}
              </div>
            ) : (
              activeAttentionItems.map((item) => {
                const titleKey = `attentionQueue.items.${item.id}.title` as const;
                if (!item.href) {
                  return (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 text-xs text-muted-foreground"
                    >
                      <span className="truncate">{tAdmin(titleKey)}</span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Badge
                          variant="outline"
                          className="px-1.5 py-0 text-[10px]"
                        >
                          {tAdmin("notifications.upcomingTag")}
                        </Badge>
                        <Badge
                          variant={item.severity}
                          className="font-numeric px-1.5 py-0 text-[10px]"
                        >
                          {item.count}
                        </Badge>
                      </div>
                    </div>
                  );
                }

                return (
                  <DropdownMenuItem key={item.id} asChild>
                    <Link
                      href={item.href}
                      onClick={() => startNavigationProgress()}
                      className="flex cursor-pointer items-center justify-between gap-2 text-xs"
                    >
                      <span className="truncate font-medium">
                        {tAdmin(titleKey)}
                      </span>
                      <Badge
                        variant={item.severity}
                        className="font-numeric shrink-0 px-1.5 py-0 text-[10px]"
                      >
                        {item.count}
                      </Badge>
                    </Link>
                  </DropdownMenuItem>
                );
              })
            )}

            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link
                href="/admin/dashboard"
                onClick={() => startNavigationProgress()}
                className="justify-center text-xs font-medium text-primary"
              >
                {tAdmin("notifications.openQueue")}
              </Link>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        {/* Single Server-Guarded Indicator (never duplicated inside overview banner) */}
        <div className="hidden items-center gap-1.5 rounded-full border border-brand/30 bg-brand-subtle/75 px-2.5 py-1 text-xs text-brand-text xl:flex">
          <Lock className="size-3.5 text-brand-text" aria-hidden="true" />
          <span className="text-[11px] font-medium">
            {tAdmin("serverGuarded")}
          </span>
        </div>

        {/* Admin Identity & Unified Role Badge */}
        <div className="hidden items-center gap-2 rounded-lg border border-border/75 bg-surface/65 px-2.5 py-1 md:flex">
          <span className="max-w-28 truncate text-xs font-semibold text-foreground">
            {admin.fullName}
          </span>
          <Badge
            variant="outline"
            className="border-primary/40 bg-primary/15 px-2 py-0 text-[10px] font-semibold text-primary"
          >
            {roleLabel}
          </Badge>
        </div>

        <ThemeToggle />

        <LanguageSwitcher />
      </div>
    </header>
  );
}
