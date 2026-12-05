"use client";

import * as React from "react";
import {
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  FolderKanban,
  Inbox,
  Landmark,
  Layers,
  PlusCircle,
  UserPen,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/typography";
import { NotificationList } from "@/features/notifications/components/notification-list";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import type { NotificationItem } from "@/types/notification";

export interface ProviderQuickActionsProps {
  providerSlug: string;
  publishedPortfolioCount: number;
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

export function ProviderQuickActions({
  providerSlug,
  publishedPortfolioCount,
  recentNotifications,
  unreadNotificationsCount,
  locale = "ar",
  isLoadingNotifications = false,
  isMarkingAllNotifications = false,
  onMarkNotificationRead,
  onMarkAllNotificationsRead,
  onNotificationNavigate,
}: ProviderQuickActionsProps) {
  const tDash = useTranslations("ProviderDashboard");
  const ForwardIcon = locale === "ar" ? ArrowLeft : ArrowRight;

  const actions = [
    {
      key: "addService",
      href: ROUTES.provider.serviceNew,
      title: tDash("quickActions.addServiceTitle"),
      description: tDash("quickActions.addServiceDesc"),
      icon: PlusCircle,
    },
    {
      key: "managePortfolio",
      href: "/provider/portfolio",
      title: tDash("quickActions.managePortfolioTitle"),
      description: tDash("quickActions.managePortfolioDesc", {
        count: publishedPortfolioCount,
      }),
      icon: FolderKanban,
    },
    {
      key: "manageServices",
      href: ROUTES.provider.services,
      title: tDash("quickActions.manageServicesTitle"),
      description: tDash("quickActions.manageServicesDesc"),
      icon: Layers,
    },
    {
      key: "incomingRequests",
      href: "/provider/requests",
      title: tDash("quickActions.incomingRequestsTitle"),
      description: tDash("quickActions.incomingRequestsDesc"),
      icon: Inbox,
    },
    {
      key: "paymentMethods",
      href: ROUTES.provider.paymentMethods,
      title: tDash("quickActions.paymentMethodsTitle"),
      description: tDash("quickActions.paymentMethodsDesc"),
      icon: Landmark,
    },
    {
      key: "publicProfile",
      href: `${ROUTES.providers}/${providerSlug}`,
      title: tDash("quickActions.publicProfileTitle"),
      description: tDash("quickActions.publicProfileDesc"),
      icon: ExternalLink,
    },
    {
      key: "editProfile",
      href: ROUTES.provider.profile,
      title: tDash("quickActions.editProfileTitle"),
      description: tDash("quickActions.editProfileDesc"),
      icon: UserPen,
    },
  ];

  return (
    <div className="min-w-0 space-y-6">
      {/* Provider Shortcuts Card */}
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

      {/* Recent Notifications Panel */}
      <Card className="min-w-0 overflow-hidden border border-border/90 bg-emerald-card-gradient shadow-xs">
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
      </Card>
    </div>
  );
}
