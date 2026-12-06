"use client";

import * as React from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Award,
  Briefcase,
  CheckCircle2,
  ChevronDown,
  Clock,
  ExternalLink,
  Layers,
  MapPin,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Star,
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
import type {
  ProviderActionableTaskKind,
  ProviderDashboardData,
} from "../lib/dashboard-data";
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
  const tReadiness = useTranslations("ProviderProfile.readiness");
  const tIdentity = useTranslations("IdentityVerification");
  const router = useRouter();
  const ForwardIcon = locale === "ar" ? ArrowLeft : ArrowRight;

  const [data, setData] = React.useState<ProviderDashboardData>(initialData);
  const [isRefreshing, setIsRefreshing] = React.useState(false);
  const [isTogglingStatus, setIsTogglingStatus] = React.useState(false);
  const [isMarkingAll, setIsMarkingAll] = React.useState(false);
  const [showReplyAssistant, setShowReplyAssistant] = React.useState(false);
  const [showReadinessDetails, setShowReadinessDetails] = React.useState(false);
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

  // Explicit Error + Retry state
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

  const identityReq = data.readiness.mandatoryRequirements.find(
    (r) => r.key === "identity_verification",
  );
  const effectiveIdentityStatus =
    data.ownIdentityStatus?.status ??
    (identityReq?.status === "completed"
      ? "approved"
      : identityReq?.status === "pending_admin"
        ? "under_review"
        : "not_submitted");

  const isIdentityApproved =
    effectiveIdentityStatus === "approved" ||
    identityReq?.status === "completed";

  // Show upload form ONLY when identity actually needs submission/resubmission (never for approved providers!)
  const shouldShowIdentityUploadCard =
    !isIdentityApproved &&
    (effectiveIdentityStatus === "not_submitted" ||
      effectiveIdentityStatus === "rejected" ||
      effectiveIdentityStatus === "resubmission_required");

  const isFullyReady =
    data.readiness.completionPercentage === 100 &&
    data.readiness.canCreateService &&
    data.readiness.canPublishService;

  const getActionableTaskBadgeLabel = (kind: ProviderActionableTaskKind) =>
    tDash(`actionRequired.kinds.${kind}`);

  const getActionableTaskCtaLabel = (kind: ProviderActionableTaskKind) =>
    tDash(`actionRequired.ctas.${kind}`);

  const trustMetrics = data.performance.trustMetrics;

  return (
    <div className="min-w-0 space-y-6">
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

      {/* 1. Compact Provider Identity Header + Inline Availability/Publication + Compact Readiness Summary */}
      <Card className="relative min-w-0 overflow-hidden border border-brand/25 bg-emerald-card-gradient shadow-xs">
        <div
          aria-hidden="true"
          className="h-0.5 w-full bg-gradient-to-r from-transparent via-brand/70 to-transparent"
        />
        <CardContent className="space-y-4 p-4 sm:p-6">
          <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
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

              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Heading
                    variant="page"
                    as="h1"
                    className="min-w-0 max-w-full break-words text-lg font-bold tracking-tight text-foreground sm:truncate sm:text-2xl"
                  >
                    {tDash("welcomeTitle", { name: provider.display_name })}
                  </Heading>

                  {/* Compact Identity Verification Badge */}
                  <Badge
                    variant={
                      isIdentityApproved
                        ? "success"
                        : identityReq?.status === "pending_admin"
                          ? "warning"
                          : "outline"
                    }
                    data-provider-identity-summary-badge="true"
                    className="gap-1 text-[11px]"
                  >
                    {isIdentityApproved ? (
                      <ShieldCheck className="size-3" aria-hidden="true" />
                    ) : (
                      <Clock className="size-3" aria-hidden="true" />
                    )}
                    <span>
                      {tIdentity(`statuses.${effectiveIdentityStatus}`)}
                    </span>
                  </Badge>
                </div>

                <Text
                  variant="muted"
                  className="line-clamp-1 text-xs font-medium leading-relaxed sm:text-sm"
                >
                  {headline}
                </Text>

                {locationText && (
                  <div className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                    <MapPin className="size-3.5 shrink-0 text-brand-text" />
                    <span>{locationText}</span>
                  </div>
                )}
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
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
                <Link href={`${ROUTES.provider.profile}?mode=full`}>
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
          </div>

          {/* Compact Inline Status Toggles & Readiness Strip */}
          <div
            data-provider-status-controls="true"
            className="flex flex-col gap-3 border-t border-border/75 pt-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
          >
            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex cursor-pointer items-center gap-2.5 text-xs">
                <Switch
                  aria-label={tProvider("form.isAvailableLabel")}
                  checked={provider.is_available}
                  disabled={isTogglingStatus}
                  onCheckedChange={(checked) => {
                    void handleToggleProviderStatus({ isAvailable: checked });
                  }}
                />
                <span className="font-semibold text-foreground">
                  {tProvider("form.isAvailableLabel")}:
                </span>
                <span className="text-muted-foreground">
                  {provider.is_available
                    ? tProvider("status.available")
                    : tProvider("status.unavailable")}
                </span>
              </label>

              <span
                aria-hidden="true"
                className="hidden h-4 w-px bg-border sm:inline-block"
              />

              <label className="inline-flex cursor-pointer items-center gap-2.5 text-xs">
                <Switch
                  aria-label={tProvider("form.isPublishedLabel")}
                  checked={provider.is_published}
                  disabled={isTogglingStatus}
                  onCheckedChange={(checked) => {
                    void handleToggleProviderStatus({ isPublished: checked });
                  }}
                />
                <span className="font-semibold text-foreground">
                  {tProvider("form.isPublishedLabel")}:
                </span>
                <span className="text-muted-foreground">
                  {provider.is_published
                    ? tProvider("status.published")
                    : tProvider("status.draft")}
                </span>
              </label>
            </div>

            {/* Compact Readiness Summary Pill */}
            <div
              data-provider-compact-readiness="true"
              className="flex flex-wrap items-center gap-2"
            >
              <Badge
                variant={isFullyReady ? "success" : "secondary"}
                className="gap-1.5 text-xs"
              >
                {isFullyReady ? (
                  <CheckCircle2 className="size-3.5" aria-hidden="true" />
                ) : (
                  <Clock className="size-3.5" aria-hidden="true" />
                )}
                <span>
                  {tReadiness("mandatoryCounter", {
                    completed: data.readiness.completedMandatoryCount,
                    total: data.readiness.totalMandatoryCount,
                  })}{" "}
                  ({data.readiness.completionPercentage}%)
                </span>
              </Badge>

              {isFullyReady ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowReadinessDetails((v) => !v)}
                  className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                >
                  <span>{tDash("readinessSummaryToggle")}</span>
                  <ChevronDown
                    className={cn(
                      "ms-1 size-3.5 transition-transform",
                      showReadinessDetails && "rotate-180",
                    )}
                  />
                </Button>
              ) : null}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Expandable or Incomplete Readiness Checklist */}
      {(!isFullyReady || showReadinessDetails) && (
        <ProviderReadinessChecklist
          readiness={data.readiness}
          locale={locale}
          variant="dashboard"
          context="dashboard"
          onReadinessUpdated={(nextReadiness) =>
            setData((prev) => ({ ...prev, readiness: nextReadiness }))
          }
        />
      )}

      {/* Identity Verification Upload Card — ONLY when unsubmitted/rejected/resubmission_required (NEVER for approved providers!) */}
      {shouldShowIdentityUploadCard && (
        <RefreshableSectionBoundary
          componentName="ProviderIdentityVerificationCard"
          sectionKey="dashboard"
          variant="card"
        >
          <ProviderIdentityVerificationCard
            locale={locale}
            initialStatus={data.ownIdentityStatus ?? null}
            hasProviderProfile={Boolean(provider)}
            compact
            onStatusChanged={() => {
              void handleRefresh();
            }}
          />
        </RefreshableSectionBoundary>
      )}

      {/* 2. Priority #1 — Incoming Requests & Required Actions ("مطلوب منك الآن") */}
      {data.actionableTasks.length > 0 && (
        <Card
          data-provider-action-required="true"
          className="min-w-0 border border-brand/40 bg-brand-subtle/20 shadow-xs"
        >
          <CardHeader className="flex flex-col gap-2 border-b border-brand/20 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
            <div className="flex items-center gap-2.5">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand text-brand-foreground">
                <Briefcase className="size-4" aria-hidden="true" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <CardTitle className="text-base font-bold text-foreground">
                    {tDash("actionRequired.title")}
                  </CardTitle>
                  <Badge variant="default" className="text-xs">
                    {data.actionableTasks.length}
                  </Badge>
                </div>
                <CardDescription className="text-xs">
                  {tDash("actionRequired.subtitle")}
                </CardDescription>
              </div>
            </div>

            <Button asChild variant="outline" size="sm" className="gap-1.5 text-xs">
              <Link href={ROUTES.provider.requests}>
                <span>{tDash("recentRequests.viewAll")}</span>
                <ForwardIcon className="size-3.5" />
              </Link>
            </Button>
          </CardHeader>

          <CardContent className="divide-y divide-border/65 p-0">
            {data.actionableTasks.slice(0, 5).map((task) => (
              <div
                key={`${task.requestId}-${task.kind}`}
                data-provider-action-task={task.kind}
                className="flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center sm:px-5"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant={
                        task.kind === "respond_incoming" ||
                        task.kind === "review_payment_receipt" ||
                        task.kind === "handle_revision"
                          ? "warning"
                          : "secondary"
                      }
                      className="text-[11px]"
                    >
                      {getActionableTaskBadgeLabel(task.kind)}
                    </Badge>
                    <Link
                      href={task.href}
                      className="truncate text-sm font-semibold text-foreground hover:text-brand-text"
                    >
                      {task.serviceTitle}
                    </Link>
                  </div>
                  {task.customerName && (
                    <p className="text-xs text-muted-foreground">
                      {task.customerName}
                    </p>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    asChild
                    variant="ghost"
                    size="sm"
                    className="gap-1.5 text-xs"
                  >
                    <Link href={task.chatHref}>
                      <MessageSquare className="size-3.5" aria-hidden="true" />
                      <span>{tDash("actionRequired.openChat")}</span>
                    </Link>
                  </Button>
                  <Button asChild size="sm" className="gap-1.5 text-xs">
                    <Link href={task.href}>
                      <span>{getActionableTaskCtaLabel(task.kind)}</span>
                      <ForwardIcon className="size-3.5" />
                    </Link>
                  </Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* 3. Operational KPI Cards (Incoming, Active Work, Pending Payment Reviews, Completed) */}
      <RefreshableSectionBoundary
        componentName="ProviderStats"
        sectionKey="dashboard"
        variant="card"
      >
        <ProviderStats stats={data.stats} isLoading={isRefreshing} />
      </RefreshableSectionBoundary>

      {/* 4. Actual Performance Metrics Strip (Strictly Real DB Metrics — Zero Fabrication) */}
      <Card
        data-provider-performance-metrics="true"
        className="min-w-0 border border-border/90 bg-card shadow-xs"
      >
        <CardContent className="grid gap-4 p-4 sm:grid-cols-3 sm:p-5">
          <div className="flex items-center gap-3 rounded-lg border border-border/75 bg-surface/55 p-3.5">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-warning/15 text-warning-subtle-foreground">
              <Star className="size-4" aria-hidden="true" />
            </div>
            <div className="min-w-0 space-y-0.5">
              <span className="block text-xs text-muted-foreground">
                {tDash("performance.ratingLabel")}
              </span>
              {data.performance.reviewCount > 0 &&
              data.performance.rating !== null ? (
                <span className="block text-sm font-bold text-foreground">
                  {data.performance.rating.toFixed(1)} / 5{" "}
                  <span className="text-xs font-normal text-muted-foreground">
                    ({tDash("performance.reviewsCount", {
                      count: data.performance.reviewCount,
                    })})
                  </span>
                </span>
              ) : (
                <span className="block text-xs font-medium text-muted-foreground">
                  {tDash("performance.noReviewsYet")}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3 rounded-lg border border-border/75 bg-surface/55 p-3.5">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-success/15 text-success">
              <Award className="size-4" aria-hidden="true" />
            </div>
            <div className="min-w-0 space-y-0.5">
              <span className="block text-xs text-muted-foreground">
                {tDash("performance.successRateLabel")}
              </span>
              {trustMetrics?.hasSufficientSample &&
              trustMetrics.successRatePercent !== null ? (
                <span className="block text-sm font-bold text-foreground">
                  {trustMetrics.successRatePercent}%{" "}
                  <span className="text-xs font-normal text-muted-foreground">
                    ({trustMetrics.successfulCount}/
                    {trustMetrics.eligibleFinalizedCount})
                  </span>
                </span>
              ) : (
                <span className="block text-xs font-medium text-muted-foreground">
                  {tDash("performance.samplePending", {
                    current:
                      trustMetrics?.eligibleFinalizedCount ??
                      data.stats.completedRequestsCount,
                    required: trustMetrics?.minSampleSize ?? 10,
                  })}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3 rounded-lg border border-border/75 bg-surface/55 p-3.5">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Layers className="size-4" aria-hidden="true" />
            </div>
            <div className="min-w-0 space-y-0.5">
              <span className="block text-xs text-muted-foreground">
                {tDash("stats.publishedServices")}
              </span>
              <span className="block text-sm font-bold text-foreground">
                {data.stats.publishedServicesCount}{" "}
                <span className="text-xs font-normal text-muted-foreground">
                  / {data.stats.totalServicesCount}{" "}
                  {tDash("performance.totalServicesSuffix")}
                </span>
              </span>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* 5. Main Content Grid: Recent Requests + Services Overview + Contextual AI Reply Helper | Quick Actions + Notifications */}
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

          {/* Contextual Collapsible AI Reply Assistant */}
          <Card className="min-w-0 border border-border/90 bg-card shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <Sparkles className="size-4" aria-hidden="true" />
                </div>
                <div className="min-w-0 space-y-0.5">
                  <span className="block text-sm font-semibold text-foreground">
                    {tDash("aiReplyContextTitle")}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {tDash("aiReplyContextSubtitle")}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-provider-reply-assistant-toggle="true"
                  aria-expanded={showReplyAssistant}
                  onClick={() => setShowReplyAssistant((v) => !v)}
                  className="gap-1.5 text-xs"
                >
                  <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
                  <span>
                    {showReplyAssistant
                      ? tDash("aiReplyHideButton")
                      : tDash("aiReplyShowButton")}
                  </span>
                  <ChevronDown
                    className={cn(
                      "size-3.5 transition-transform",
                      showReplyAssistant && "rotate-180",
                    )}
                    aria-hidden="true"
                  />
                </Button>
              </div>
            </div>

            {showReplyAssistant && (
              <div className="border-t border-border/75 p-4 sm:p-5">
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
            )}
          </Card>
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
