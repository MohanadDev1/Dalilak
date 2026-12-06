"use client";

import * as React from "react";
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  ChevronDown,
  Compass,
  Heart,
  Inbox,
  Search,
  Sparkles,
  UserPen,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/typography";
import { NotificationList } from "@/features/notifications/components/notification-list";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import type { NotificationItem } from "@/types/notification";

export interface QuickActionsProps {
  recentNotifications: NotificationItem[];
  unreadNotificationsCount: number;
  locale?: Locale;
  isLoadingNotifications?: boolean;
  isMarkingAllNotifications?: boolean;
  onMarkNotificationRead?: (notificationId: string) => void;
  onMarkAllNotificationsRead?: () => void;
  onNotificationNavigate?: (
    href: string,
    notificationId: string,
    isRead: boolean,
  ) => void;
}

export function QuickActions({
  recentNotifications,
  unreadNotificationsCount,
  locale = "ar",
  isLoadingNotifications = false,
  isMarkingAllNotifications = false,
  onMarkNotificationRead,
  onMarkAllNotificationsRead,
  onNotificationNavigate,
}: QuickActionsProps) {
  const tDash = useTranslations("CustomerDashboard");
  const ForwardIcon = locale === "ar" ? ArrowLeft : ArrowRight;
  const [showNotifications, setShowNotifications] = React.useState(
    unreadNotificationsCount > 0,
  );

  const actions = [
    {
      key: "aiAssistant",
      href: ROUTES.assistant,
      title: tDash("quickActions.aiAssistantTitle"),
      description: tDash("quickActions.aiAssistantDesc"),
      icon: Sparkles,
    },
    {
      key: "discoverProviders",
      href: ROUTES.providers,
      title: tDash("quickActions.discoverProvidersTitle"),
      description: tDash("quickActions.discoverProvidersDesc"),
      icon: Compass,
    },
    {
      key: "browseServices",
      href: ROUTES.services,
      title: tDash("quickActions.browseServicesTitle"),
      description: tDash("quickActions.browseServicesDesc"),
      icon: Search,
    },
    {
      key: "myRequests",
      href: "/customer/requests",
      title: tDash("quickActions.myRequestsTitle"),
      description: tDash("quickActions.myRequestsDesc"),
      icon: Inbox,
    },
    {
      key: "favorites",
      href: ROUTES.customer.favorites,
      title: tDash("quickActions.favoritesTitle"),
      description: tDash("quickActions.favoritesDesc"),
      icon: Heart,
    },
    {
      key: "editProfile",
      href: ROUTES.customer.profileEdit,
      title: tDash("quickActions.editProfileTitle"),
      description: tDash("quickActions.editProfileDesc"),
      icon: UserPen,
    },
  ];

  return (
    <div className="min-w-0 space-y-6">
      {/* Quick Navigation Card */}
      <Card className="min-w-0 border border-border/90 bg-emerald-card-gradient shadow-xs">
        <CardHeader className="p-4 pb-3 sm:p-6 sm:pb-3">
          <CardTitle className="text-base font-semibold text-foreground">
            {tDash("quickActions.title")}
          </CardTitle>
          <Text variant="muted" className="text-xs">
            {tDash("quickActions.subtitle")}
          </Text>
        </CardHeader>

        <CardContent className="grid min-w-0 gap-2.5 p-4 pt-1 sm:p-6 sm:pt-1">
          {actions.map((action) => {
            const Icon = action.icon;
            return (
              <Link
                key={action.key}
                href={action.href}
                prefetch={false}
                className="group flex min-w-0 items-center justify-between gap-3 rounded-xl border border-border/80 bg-surface/65 p-3 transition-[background-color,border-color] duration-150 hover:border-brand/35 hover:bg-brand-subtle/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/70 sm:p-3.5"
              >
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg border border-brand/25 bg-brand-subtle text-brand-text transition-colors duration-150 group-hover:border-brand/40 group-hover:bg-primary group-hover:text-primary-foreground">
                    <Icon className="size-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <span className="block truncate text-xs font-semibold text-foreground">
                      {action.title}
                    </span>
                    <span className="block truncate text-[11px] text-muted-foreground">
                      {action.description}
                    </span>
                  </div>
                </div>

                <ForwardIcon className="size-4 shrink-0 text-muted-foreground transition-colors duration-150 group-hover:text-brand-text" />
              </Link>
            );
          })}
        </CardContent>
      </Card>

      {/* Consolidated Collapsible Notifications Card (avoids duplicating the global header bell panel while preserving full access) */}
      <Card
        data-compact-notifications-card="true"
        className="min-w-0 overflow-hidden border border-border/90 bg-emerald-card-gradient shadow-xs"
      >
        <button
          type="button"
          onClick={() => setShowNotifications((prev) => !prev)}
          aria-expanded={showNotifications}
          className="flex w-full items-center justify-between gap-3 p-4 text-start transition-colors hover:bg-surface/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring cursor-pointer"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-brand/25 bg-brand-subtle text-brand-text">
              <Bell className="size-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <span className="block text-xs font-semibold text-foreground">
                {tDash("quickActions.notificationsTitle")}
              </span>
              <span className="block text-[11px] text-muted-foreground">
                {unreadNotificationsCount > 0
                  ? tDash("quickActions.unreadNotificationsSummary", {
                      count: unreadNotificationsCount,
                    })
                  : tDash("quickActions.allNotificationsRead")}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {unreadNotificationsCount > 0 && (
              <Badge variant="brand" className="font-numeric text-[10px] px-1.5">
                {unreadNotificationsCount}
              </Badge>
            )}
            <ChevronDown
              className={cn(
                "size-4 text-muted-foreground transition-transform duration-200",
                showNotifications && "rotate-180",
              )}
              aria-hidden="true"
            />
          </div>
        </button>

        {showNotifications && (
          <div className="border-t border-border/70">
            <NotificationList
              notifications={recentNotifications}
              unreadCount={unreadNotificationsCount}
              locale={locale}
              isLoading={isLoadingNotifications}
              isMarkingAll={isMarkingAllNotifications}
              onMarkAsRead={onMarkNotificationRead}
              onMarkAllAsRead={onMarkAllNotificationsRead}
              onNavigate={onNotificationNavigate}
            />
          </div>
        )}
      </Card>
    </div>
  );
}
