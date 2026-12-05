"use client";

import * as React from "react";
import {
  AlertCircle,
  Briefcase,
  ExternalLink,
  MapPin,
  RefreshCw,
  UserCheck,
  UserPen,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { RefreshableSectionBoundary } from "@/components/shared/component-error-boundary";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Heading, Text } from "@/components/ui/typography";
import { CustomerReplyAssistant } from "@/features/ai/provider/components/customer-reply-assistant";
import { ProviderIdentityVerificationCard } from "@/features/identity-verification";
import {
  markAllNotificationsAsReadAction,
  markNotificationAsReadAction,
} from "@/features/notifications/actions/notification-actions";
import { toggleProviderStatusAction } from "@/features/providers/actions";
import { ProviderReadinessChecklist } from "@/features/providers/components/provider-readiness-checklist";
import { getProfileInitials } from "@/features/users/utils";
import { ROUTES } from "@/lib/constants";
import { logFrontendError, resolveUserFacingErrorMessage } from "@/lib/errors";
import { Link, useRouter } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import { getProviderDashboardDataAction } from "../actions/dashboard-actions";
import type { ProviderDashboardData } from "../lib/dashboard-data";
import { ProviderQuickActions } from "./provider-quick-actions";
import { ProviderStats } from "./provider-stats";
import { RecentRequests } from "./recent-requests";
import { ServiceOverview } from "./service-overview";

export interface ProviderDashboardProps {
  initialData: ProviderDashboardData;
  initialError?: string | null;
  locale?: Locale;
}

export function ProviderDashboard({
  initialData,
  initialError = null,
  locale = "ar",
}: ProviderDashboardProps) {
  const tDash = useTranslations("ProviderDashboard");
  const tProvider = useTranslations("ProviderProfile");
  const router = useRouter();

  const [data, setData] = React.useState<ProviderDashboardData>(initialData);
  const [isRefreshing, setIsRefreshing] = React.useState(false);
  const [isTogglingStatus, setIsTogglingStatus] = React.useState(false);
  const [isMarkingAll, setIsMarkingAll] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(
    initialError,
  );
  const [hasLoadFailure, setHasLoadFailure] = React.useState<boolean>(
    Boolean(initialError),
  );

  React.useEffect(() => {
    setData(initialData);
  }, [initialData]);

  React.useEffect(() => {
    setErrorMessage(initialError);
    setHasLoadFailure(Boolean(initialError));
  }, [initialError]);

  const handleToggleProviderStatus = async (updates: {
    isAvailable?: boolean;
    isPublished?: boolean;
  }) => {
    if (isTogglingStatus || !data.provider) return;
    setErrorMessage(null);
    setIsTogglingStatus(true);

    const prevAvailable = data.provider.is_available;
    const prevPublished = data.provider.is_published;

    // Optimistic UI update
    setData((prev) =>
      prev.provider
        ? {
            ...prev,
            provider: {
              ...prev.provider,
              is_available:
                typeof updates.isAvailable === "boolean"
                  ? updates.isAvailable
                  : prev.provider.is_available,
              is_published:
                typeof updates.isPublished === "boolean"
                  ? updates.isPublished
                  : prev.provider.is_published,
            },
          }
        : prev,
    );

    try {
      const result = await toggleProviderStatusAction(updates, locale);
      if (result.success) {
        setData((prev) =>
          prev.provider
            ? {
                ...prev,
                provider: {
                  ...prev.provider,
                  is_available: result.data.isAvailable,
                  is_published: result.data.isPublished,
                },
              }
            : prev,
        );
        router.refresh();
      } else {
        // Revert optimistic update on server validation failure (e.g. incomplete onboarding)
        setData((prev) =>
          prev.provider
            ? {
                ...prev,
                provider: {
                  ...prev.provider,
                  is_available: prevAvailable,
                  is_published: prevPublished,
                },
              }
            : prev,
        );
        setErrorMessage(
          resolveUserFacingErrorMessage(result.error, locale, {
            domainMessage: result.error.message,
          }),
        );
      }
    } catch (err) {
      setData((prev) =>
        prev.provider
          ? {
              ...prev,
              provider: {
                ...prev.provider,
                is_available: prevAvailable,
                is_published: prevPublished,
              },
            }
          : prev,
      );
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "ProviderDashboard.toggleStatus",
      });
      setErrorMessage(resolveUserFacingErrorMessage(err, locale));
    } finally {
      setIsTogglingStatus(false);
    }
  };

  const handleRefresh = async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    setErrorMessage(null);

    try {
      const result = await getProviderDashboardDataAction(locale);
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
        component: "ProviderDashboard.refresh",
      });
      setErrorMessage(resolveUserFacingErrorMessage(err, locale));
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleMarkNotificationRead = async (notificationId: string) => {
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
        component: "ProviderDashboard.markNotificationRead",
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
        component: "ProviderDashboard.markAllNotificationsRead",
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

  // Explicit Error + Retry state (never silently misleads existing providers into onboarding!)
  if (hasLoadFailure && (!data.hasProviderProfile || !data.provider)) {
    return (
      <Card
        data-dashboard-load-error="true"
        className="mx-auto max-w-xl border-destructive/40 bg-card p-6 sm:p-8 text-center shadow-xs"
      >
        <CardContent className="space-y-4 pt-2">
          <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
            <AlertCircle className="size-6" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <Heading variant="section" as="h1" className="text-lg font-bold">
              {tDash("loadErrorTitle")}
            </Heading>
            <Text variant="muted" className="text-xs sm:text-sm leading-relaxed">
              {errorMessage}
            </Text>
          </div>
          <div className="pt-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              isLoading={isRefreshing}
              disabled={isRefreshing}
              onClick={() => void handleRefresh()}
              className="gap-1.5"
            >
              {!isRefreshing && (
                <RefreshCw className="size-3.5" aria-hidden="true" />
              )}
              <span>{tDash("retryButton")}</span>
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  // Onboarding state when user has not created a provider profile yet
  if (!data.hasProviderProfile || !data.provider) {
    return (
      <Card className="relative mx-auto max-w-xl overflow-hidden border border-brand/30 bg-emerald-card-gradient p-10 text-center shadow-xs">
        <div
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r from-transparent via-brand/70 to-transparent"
        />
        <CardContent className="space-y-4 pt-2">
          <div className="mx-auto flex size-14 items-center justify-center rounded-full border border-brand/30 bg-brand-subtle text-brand-text">
            <UserCheck className="size-7" aria-hidden="true" />
          </div>
          <Heading variant="section" as="h1" className="text-xl font-bold">
            {tDash("onboardingRequiredTitle")}
          </Heading>
          <Text variant="muted" className="text-xs leading-relaxed sm:text-sm">
            {tDash("onboardingRequiredDesc")}
          </Text>
          <div className="pt-2">
            <Button
              asChild
              className="gap-2 bg-brand text-brand-foreground shadow-xs hover:bg-brand/90"
            >
              <Link href={ROUTES.provider.profile}>
                <Briefcase className="size-4" />
                <span>{tDash("setupProviderButton")}</span>
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  const { provider } = data;
  const headline =
    (locale === "ar"
      ? provider.headline_ar || provider.headline_en
      : provider.headline_en || provider.headline_ar) ||
    tDash("defaultHeadline");

  const locationText = [provider.city, provider.area]
    .filter(Boolean)
    .join(" — ");

  return (
    <div className="min-w-0 space-y-6 sm:space-y-8">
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

      {/* Top Row: Provider Identity Header + Profile Completion */}
      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="relative min-w-0 overflow-hidden border border-brand/25 bg-emerald-card-gradient shadow-xs lg:col-span-7">
          <div
            aria-hidden="true"
            className="h-0.5 w-full bg-gradient-to-r from-transparent via-brand/70 to-transparent"
          />
          <CardContent className="flex h-full flex-col justify-between gap-4 p-4 sm:flex-row sm:items-center sm:gap-5 sm:p-6">
            <div className="flex min-w-0 flex-1 items-start gap-3.5 sm:items-center sm:gap-4">
              <Avatar size="lg" className="shrink-0 ring-2 ring-brand/30">
                {provider.avatar_url && (
                  <AvatarImage
                    src={provider.avatar_url}
                    alt={provider.display_name}
                  />
                )}
                <AvatarFallback className="bg-brand-subtle text-base font-bold text-brand-text">
                  {getProfileInitials(provider.display_name)}
                </AvatarFallback>
              </Avatar>

              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Heading
                    variant="page"
                    as="h1"
                    className="min-w-0 max-w-full break-words text-lg font-bold tracking-tight text-foreground sm:truncate sm:text-2xl"
                  >
                    {tDash("welcomeTitle", { name: provider.display_name })}
                  </Heading>

                  <Badge
                    variant="outline"
                    className={cn(
                      "text-[11px]",
                      provider.is_available
                        ? "border-success/40 bg-success-subtle text-success-subtle-foreground"
                        : "border-border bg-muted text-muted-foreground",
                    )}
                  >
                    {provider.is_available
                      ? tDash("availableBadge")
                      : tDash("unavailableBadge")}
                  </Badge>

                  <Badge
                    variant={provider.is_published ? "default" : "outline"}
                    className="text-[11px]"
                  >
                    {provider.is_published
                      ? tDash("publishedBadge")
                      : tDash("draftBadge")}
                  </Badge>
                </div>

                <Text
                  variant="muted"
                  className="line-clamp-2 text-xs font-medium leading-relaxed sm:text-sm"
                >
                  {headline}
                </Text>

                {locationText && (
                  <div className="inline-flex items-center gap-1.5 pt-0.5 text-xs text-muted-foreground">
                    <MapPin className="size-3.5 shrink-0 text-brand-text" />
                    <span>{locationText}</span>
                  </div>
                )}
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-stretch gap-2 sm:flex-col sm:items-end">
              <Button
                asChild
                size="sm"
                className="gap-1.5 bg-brand text-brand-foreground shadow-xs hover:bg-brand/90"
              >
                <Link href={`${ROUTES.providers}/${provider.slug}`}>
                  <ExternalLink className="size-3.5" />
                  <span>{tDash("viewPublicProfile")}</span>
                </Link>
              </Button>

              <Button
                asChild
                variant="outline"
                size="sm"
                className="gap-1.5 border-border/90 hover:border-brand/35"
              >
                <Link href={ROUTES.provider.profile}>
                  <UserPen className="size-3.5" />
                  <span>{tDash("editProviderProfile")}</span>
                </Link>
              </Button>

              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={isRefreshing}
                onClick={handleRefresh}
                className="gap-1.5 text-xs text-muted-foreground hover:text-foreground"
              >
                <RefreshCw
                  className={cn("size-3.5", isRefreshing && "animate-spin")}
                />
                <span>
                  {isRefreshing
                    ? tDash("refreshing")
                    : tDash("refreshDashboard")}
                </span>
              </Button>
            </div>
          </CardContent>
        </Card>

        <div className="min-w-0 lg:col-span-5">
          <ProviderReadinessChecklist
            readiness={data.readiness}
            locale={locale}
            variant="dashboard"
            context="dashboard"
            onReadinessUpdated={(nextReadiness) =>
              setData((prev) => ({ ...prev, readiness: nextReadiness }))
            }
          />
        </div>
      </div>

      {/* Quick Availability & Profile Publication Controls */}
      <Card
        data-provider-status-controls="true"
        className="min-w-0 border border-border/90 bg-emerald-card-gradient shadow-xs"
      >
        <CardHeader className="p-4 pb-3 sm:p-6 sm:pb-3">
          <CardTitle className="text-base font-semibold text-foreground">
            {tProvider("form.visibilitySectionTitle")}
          </CardTitle>
          <CardDescription className="text-xs">
            {tProvider("form.visibilitySectionDesc")}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 p-4 pt-0 sm:grid-cols-2 sm:p-6 sm:pt-0">
          <div className="flex min-w-0 items-center justify-between gap-3 rounded-lg border border-border/80 bg-surface/65 p-3.5">
            <div className="min-w-0 flex-1 space-y-0.5">
              <span className="block text-xs font-semibold text-foreground">
                {tProvider("form.isAvailableLabel")}
              </span>
              <span className="text-[11px] text-muted-foreground">
                {provider.is_available
                  ? tProvider("status.available")
                  : tProvider("status.unavailable")}
              </span>
            </div>
            <Switch
              className="shrink-0"
              aria-label={tProvider("form.isAvailableLabel")}
              checked={provider.is_available}
              disabled={isTogglingStatus}
              onCheckedChange={(checked) => {
                void handleToggleProviderStatus({ isAvailable: checked });
              }}
            />
          </div>

          <div className="flex min-w-0 items-center justify-between gap-3 rounded-lg border border-border/80 bg-surface/65 p-3.5">
            <div className="min-w-0 flex-1 space-y-0.5">
              <span className="block text-xs font-semibold text-foreground">
                {tProvider("form.isPublishedLabel")}
              </span>
              <span className="text-[11px] text-muted-foreground">
                {provider.is_published
                  ? tProvider("status.published")
                  : tProvider("status.draft")}
              </span>
            </div>
            <Switch
              className="shrink-0"
              aria-label={tProvider("form.isPublishedLabel")}
              checked={provider.is_published}
              disabled={isTogglingStatus}
              onCheckedChange={(checked) => {
                void handleToggleProviderStatus({ isPublished: checked });
              }}
            />
          </div>
        </CardContent>
      </Card>

      {/* Workspace Statistics */}
      <RefreshableSectionBoundary
        componentName="ProviderStats"
        sectionKey="dashboard"
        variant="card"
      >
        <ProviderStats stats={data.stats} isLoading={isRefreshing} />
      </RefreshableSectionBoundary>

      {/* Main Content Grid: Recent Requests & Services Overview + Quick Actions & Notifications */}
      <div className="grid gap-6 lg:grid-cols-12 items-start">
        <div className="min-w-0 lg:col-span-7 xl:col-span-8 space-y-6">
          <RefreshableSectionBoundary
            componentName="ProviderRecentRequests"
            sectionKey="dashboard"
            variant="card"
          >
            <RecentRequests
              requests={data.recentRequests}
              locale={locale}
              isLoading={isRefreshing}
            />
          </RefreshableSectionBoundary>

          <RefreshableSectionBoundary
            componentName="ProviderIdentityVerificationCard"
            sectionKey="dashboard"
            variant="card"
          >
            <ProviderIdentityVerificationCard
              locale={locale}
              hasProviderProfile={Boolean(provider)}
              compact
            />
          </RefreshableSectionBoundary>

          <RefreshableSectionBoundary
            componentName="ProviderServiceOverview"
            sectionKey="servicesList"
            variant="card"
          >
            <ServiceOverview
              services={data.services}
              publishedCount={data.stats.publishedServicesCount}
              totalCount={data.stats.totalServicesCount}
              locale={locale}
              isLoading={isRefreshing}
            />
          </RefreshableSectionBoundary>

          <RefreshableSectionBoundary
            componentName="ProviderCustomerReplyAssistant"
            sectionKey="dashboard"
            variant="card"
          >
            <CustomerReplyAssistant
              locale={locale}
              services={data.services.map((s) => ({
                id: s.id,
                titleAr: s.title_ar,
                titleEn: s.title_en,
              }))}
            />
          </RefreshableSectionBoundary>
        </div>

        <div className="min-w-0 lg:col-span-5 xl:col-span-4">
          <RefreshableSectionBoundary
            componentName="ProviderQuickActions"
            sectionKey="notifications"
            variant="card"
          >
            <ProviderQuickActions
              providerSlug={provider.slug}
              publishedPortfolioCount={data.stats.publishedPortfolioCount}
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
    </div>
  );
}
