"use client";

import * as React from "react";
import { AlertCircle, RefreshCw, ShieldAlert, X } from "lucide-react";
import { useTranslations } from "next-intl";

import { RefreshableSectionBoundary } from "@/components/shared/component-error-boundary";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  markAllNotificationsAsReadAction,
  markNotificationAsReadAction,
} from "@/features/notifications/actions/notification-actions";
import { logFrontendError, resolveUserFacingErrorMessage } from "@/lib/errors";
import { useRouter } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import { getCustomerDashboardDataAction } from "../actions/dashboard-actions";
import type { CustomerDashboardData } from "../lib/dashboard-data";
import { ActionRequiredSection } from "./action-required-section";
import { CustomerStats } from "./customer-stats";
import { DashboardOverview } from "./dashboard-overview";
import { QuickActions } from "./quick-actions";
import { RecentRequests } from "./recent-requests";

export interface CustomerDashboardProps {
  initialData: CustomerDashboardData;
  initialError?: string | null;
  locale?: Locale;
  adminAccessDenied?: boolean;
}

export function CustomerDashboard({
  initialData,
  initialError = null,
  locale = "ar",
  adminAccessDenied = false,
}: CustomerDashboardProps) {
  const tDash = useTranslations("CustomerDashboard");
  const router = useRouter();

  const [data, setData] = React.useState<CustomerDashboardData>(initialData);
  const [isRefreshing, setIsRefreshing] = React.useState(false);
  const [isMarkingAll, setIsMarkingAll] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(
    initialError,
  );
  const [hasLoadFailure, setHasLoadFailure] = React.useState<boolean>(
    Boolean(initialError),
  );
  const [showAdminDeniedBanner, setShowAdminDeniedBanner] =
    React.useState(adminAccessDenied);

  React.useEffect(() => {
    setData(initialData);
  }, [initialData]);

  React.useEffect(() => {
    setErrorMessage(initialError);
    setHasLoadFailure(Boolean(initialError));
  }, [initialError]);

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
        setHasLoadFailure(false);
      } else {
        setErrorMessage(
          resolveUserFacingErrorMessage(result.error, locale, {
            domainMessage: result.error.message,
          }),
        );
      }
    } catch (err) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "CustomerDashboard.refresh",
      });
      setErrorMessage(resolveUserFacingErrorMessage(err, locale));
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

    try {
      const res = await markNotificationAsReadAction(notificationId, locale);
      if (!res.success) {
        void handleRefresh();
      }
    } catch (err) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "CustomerDashboard.markNotificationRead",
      });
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
    } catch (err) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "CustomerDashboard.markAllNotificationsRead",
      });
      setErrorMessage(resolveUserFacingErrorMessage(err, locale));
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
    <div className="min-w-0 space-y-6 sm:space-y-8">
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
        <Alert
          variant="destructive"
          data-dashboard-load-error="true"
          className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <div className="space-y-0.5 min-w-0">
              <AlertTitle>{tDash("loadErrorTitle")}</AlertTitle>
              <AlertDescription className="break-words">
                {errorMessage}
              </AlertDescription>
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            isLoading={isRefreshing}
            disabled={isRefreshing}
            onClick={() => void handleRefresh()}
            className="shrink-0 gap-1.5 bg-background text-foreground"
          >
            {!isRefreshing && (
              <RefreshCw className="size-3.5" aria-hidden="true" />
            )}
            <span>{tDash("retryButton")}</span>
          </Button>
        </Alert>
      )}

      {/* Welcome Header & Profile Completion */}
      <DashboardOverview
        profile={data.profile}
        profileCompletion={data.profileCompletion}
        isRefreshing={isRefreshing}
        onRefresh={handleRefresh}
      />

      {!hasLoadFailure && (
        <>
          {/* Prioritized Actionable Customer Tasks ("مطلوب منك الآن") */}
          <ActionRequiredSection
            tasks={data.actionableTasks}
            locale={locale}
          />

          {/* Key Request & Favorites Indicators */}
          <RefreshableSectionBoundary
            componentName="CustomerStats"
            sectionKey="dashboard"
            variant="card"
          >
            <CustomerStats stats={data.stats} isLoading={isRefreshing} />
          </RefreshableSectionBoundary>

          {/* Main Content Grid: Recent Requests + Quick Actions & Notifications */}
          <div className="grid gap-6 lg:grid-cols-12 items-start">
            <div className="min-w-0 lg:col-span-7 xl:col-span-8">
              <RefreshableSectionBoundary
                componentName="CustomerRecentRequests"
                sectionKey="dashboard"
                variant="card"
              >
                <RecentRequests
                  requests={data.recentRequests}
                  locale={locale}
                  isLoading={isRefreshing}
                />
              </RefreshableSectionBoundary>
            </div>

            <div className="min-w-0 lg:col-span-5 xl:col-span-4">
              <RefreshableSectionBoundary
                componentName="CustomerQuickActions"
                sectionKey="notifications"
                variant="card"
              >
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
              </RefreshableSectionBoundary>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
