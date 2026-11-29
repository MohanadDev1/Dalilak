"use client";

import * as React from "react";
import { AlertCircle, ShieldAlert, X } from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  markAllNotificationsAsReadAction,
  markNotificationAsReadAction,
} from "@/features/notifications/actions/notification-actions";
import { useRouter } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import { getCustomerDashboardDataAction } from "../actions/dashboard-actions";
import type { CustomerDashboardData } from "../lib/dashboard-data";
import { CustomerStats } from "./customer-stats";
import { DashboardOverview } from "./dashboard-overview";
import { QuickActions } from "./quick-actions";
import { RecentRequests } from "./recent-requests";

export interface CustomerDashboardProps {
  initialData: CustomerDashboardData;
  locale?: Locale;
  adminAccessDenied?: boolean;
}

export function CustomerDashboard({
  initialData,
  locale = "ar",
  adminAccessDenied = false,
}: CustomerDashboardProps) {
  const tDash = useTranslations("CustomerDashboard");
  const router = useRouter();

  const [data, setData] = React.useState<CustomerDashboardData>(initialData);
  const [isRefreshing, setIsRefreshing] = React.useState(false);
  const [isMarkingAll, setIsMarkingAll] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [showAdminDeniedBanner, setShowAdminDeniedBanner] =
    React.useState(adminAccessDenied);

  React.useEffect(() => {
    setData(initialData);
  }, [initialData]);

  React.useEffect(() => {
    setShowAdminDeniedBanner(adminAccessDenied);
  }, [adminAccessDenied]);

  const handleRefresh = async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    setErrorMessage(null);

    try {
      const result = await getCustomerDashboardDataAction(locale);
      if (result.success) {
        setData(result.data);
      } else {
        setErrorMessage(result.error.message);
      }
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleMarkNotificationRead = async (notificationId: string) => {
    // Optimistically update notification state
    setData((prev) => {
      const target = prev.recentNotifications.find(
        (n) => n.id === notificationId,
      );
      const wasUnread = target && !target.is_read;

      return {
        ...prev,
        recentNotifications: prev.recentNotifications.map((n) =>
          n.id === notificationId ? { ...n, is_read: true } : n,
        ),
        unreadNotificationsCount: wasUnread
          ? Math.max(0, prev.unreadNotificationsCount - 1)
          : prev.unreadNotificationsCount,
      };
    });

    const res = await markNotificationAsReadAction(notificationId, locale);
    if (!res.success) {
      void handleRefresh();
    }
  };

  const handleMarkAllNotificationsRead = async () => {
    if (isMarkingAll || data.unreadNotificationsCount === 0) return;
    setIsMarkingAll(true);

    setData((prev) => ({
      ...prev,
      recentNotifications: prev.recentNotifications.map((n) => ({
        ...n,
        is_read: true,
      })),
      unreadNotificationsCount: 0,
    }));

    try {
      const res = await markAllNotificationsAsReadAction(locale);
      if (!res.success) {
        await handleRefresh();
      }
    } finally {
      setIsMarkingAll(false);
    }
  };

  const handleNotificationNavigate = (
    href: string,
    notificationId: string,
    isRead: boolean,
  ) => {
    if (!isRead) {
      void handleMarkNotificationRead(notificationId);
    }
    router.push(href);
  };

  return (
    <div className="space-y-8">
      {showAdminDeniedBanner && (
        <Alert
          variant="destructive"
          data-admin-access-denied-alert="true"
          className="flex items-start justify-between gap-3"
        >
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <div className="space-y-0.5">
              <AlertTitle>{tDash("adminAccessDeniedTitle")}</AlertTitle>
              <AlertDescription>
                {tDash("adminAccessDeniedDesc")}
              </AlertDescription>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Dismiss"
            onClick={() => setShowAdminDeniedBanner(false)}
            className="shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            <X className="size-4" aria-hidden="true" />
          </Button>
        </Alert>
      )}

      {errorMessage && (
        <Alert variant="destructive">
          <AlertCircle className="size-4" />
          <AlertDescription>{errorMessage}</AlertDescription>
        </Alert>
      )}

      {/* Welcome Header & Profile Completion */}
      <DashboardOverview
        profile={data.profile}
        profileCompletion={data.profileCompletion}
        isRefreshing={isRefreshing}
        onRefresh={handleRefresh}
      />

      {/* Key Request Statistics */}
      <CustomerStats stats={data.stats} isLoading={isRefreshing} />

      {/* Main Content Grid: Recent Requests + Quick Actions & Notifications */}
      <div className="grid gap-6 lg:grid-cols-12 items-start">
        <div className="lg:col-span-7 xl:col-span-8">
          <RecentRequests
            requests={data.recentRequests}
            locale={locale}
            isLoading={isRefreshing}
          />
        </div>

        <div className="lg:col-span-5 xl:col-span-4">
          <QuickActions
            recentNotifications={data.recentNotifications}
            unreadNotificationsCount={data.unreadNotificationsCount}
            locale={locale}
            isLoadingNotifications={isRefreshing}
            isMarkingAllNotifications={isMarkingAll}
            onMarkNotificationRead={handleMarkNotificationRead}
            onMarkAllNotificationsRead={handleMarkAllNotificationsRead}
            onNotificationNavigate={handleNotificationNavigate}
          />
        </div>
      </div>
    </div>
  );
}
