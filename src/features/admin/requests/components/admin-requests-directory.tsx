"use client";

import * as React from "react";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  FileText,
  Filter,
  Loader2,
  Lock,
  Receipt,
  RotateCcw,
  Search,
  Settings,
  ShieldAlert,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { OverallRequestPaymentStatus } from "@/features/payments/types";
import { Link, usePathname, useRouter } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import type {
  AdminRequestExpiryFilter,
  AdminRequestListItem,
  AdminRequestListResult,
  AdminRequestStatus,
  AdminRequestStatusFilter,
} from "../types";
import {
  AdminForceCancelDialog,
  type AdminForceCancelTarget,
} from "./admin-force-cancel-dialog";

const ALL_VALUE = "__all__";

export interface AdminRequestsDirectoryProps {
  data: AdminRequestListResult;
  canManageRequests: boolean;
  initialSearch: string;
  initialStatus: AdminRequestStatusFilter;
  initialExpiryState: AdminRequestExpiryFilter;
  initialCustomerId: string;
  initialProviderId: string;
  initialDateFrom: string;
  initialDateTo: string;
  locale: Locale;
}

function getStatusBadgeVariant(
  status: AdminRequestStatus,
): "warning" | "info" | "default" | "success" | "destructive" | "secondary" {
  switch (status) {
    case "pending":
      return "warning";
    case "accepted":
      return "info";
    case "in_progress":
      return "default";
    case "delivered":
      return "info";
    case "revision_requested":
      return "warning";
    case "completed":
      return "success";
    case "rejected":
      return "destructive";
    case "cancelled":
      return "secondary";
  }
}

function getPaymentBadgeVariant(
  status: OverallRequestPaymentStatus,
): "success" | "warning" | "destructive" | "outline" {
  switch (status) {
    case "confirmed":
      return "success";
    case "pending_review":
      return "warning";
    case "rejected":
      return "destructive";
    default:
      return "outline";
  }
}

function formatDateTime(iso: string, locale: Locale): string {
  try {
    return new Intl.DateTimeFormat(locale === "ar" ? "ar-YE" : "en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function getServiceTitle(
  item: AdminRequestListItem,
  locale: Locale,
): string {
  return locale === "en" && item.service.titleEn
    ? item.service.titleEn
    : item.service.titleAr;
}

export function AdminRequestsDirectory({
  data,
  canManageRequests,
  initialSearch,
  initialStatus,
  initialExpiryState,
  initialCustomerId,
  initialProviderId,
  initialDateFrom,
  initialDateTo,
  locale,
}: AdminRequestsDirectoryProps) {
  const t = useTranslations("AdminRequests");
  const router = useRouter();
  const pathname = usePathname();
  const [isNavigating, startTransition] = React.useTransition();

  const [searchInput, setSearchInput] = React.useState(initialSearch);
  const [dateFromInput, setDateFromInput] = React.useState(initialDateFrom);
  const [dateToInput, setDateToInput] = React.useState(initialDateTo);
  const [forceCancelTarget, setForceCancelTarget] =
    React.useState<AdminForceCancelTarget | null>(null);
  const [feedback, setFeedback] = React.useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  React.useEffect(() => {
    setSearchInput(initialSearch);
  }, [initialSearch]);

  React.useEffect(() => {
    setDateFromInput(initialDateFrom);
  }, [initialDateFrom]);

  React.useEffect(() => {
    setDateToInput(initialDateTo);
  }, [initialDateTo]);

  const updateQueryParams = React.useCallback(
    (updates: Record<string, string | undefined>) => {
      const next = new URLSearchParams();
      const merged: Record<string, string | undefined> = {
        q: initialSearch || undefined,
        status: initialStatus !== "all" ? initialStatus : undefined,
        expiry: initialExpiryState !== "all" ? initialExpiryState : undefined,
        customerId: initialCustomerId || undefined,
        providerId: initialProviderId || undefined,
        dateFrom: initialDateFrom || undefined,
        dateTo: initialDateTo || undefined,
        page: data.page > 1 ? String(data.page) : undefined,
        ...updates,
      };

      for (const [key, val] of Object.entries(merged)) {
        if (val && val.trim().length > 0 && val !== "all") {
          next.set(key, val.trim());
        }
      }

      const qs = next.toString();
      const targetUrl = qs ? `${pathname}?${qs}` : pathname;
      startTransition(() => {
        router.push(targetUrl);
      });
    },
    [
      data.page,
      initialCustomerId,
      initialDateFrom,
      initialDateTo,
      initialExpiryState,
      initialProviderId,
      initialSearch,
      initialStatus,
      pathname,
      router,
    ],
  );

  const handleFilterSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    updateQueryParams({
      q: searchInput.trim() || undefined,
      dateFrom: dateFromInput || undefined,
      dateTo: dateToInput || undefined,
      page: undefined,
    });
  };

  const handleResetFilters = () => {
    setSearchInput("");
    setDateFromInput("");
    setDateToInput("");
    startTransition(() => {
      router.push(pathname);
    });
  };

  const handleForceCancelSuccess = (message: string) => {
    setFeedback({ type: "success", message });
    startTransition(() => {
      router.refresh();
    });
  };

  const hasActiveFilters = Boolean(
    initialSearch ||
      initialStatus !== "all" ||
      initialExpiryState !== "all" ||
      initialCustomerId ||
      initialProviderId ||
      initialDateFrom ||
      initialDateTo,
  );

  const statusCards: Array<{
    key: AdminRequestStatus;
    count: number;
    accent: string;
  }> = [
    {
      key: "pending",
      count: data.stats.pending,
      accent: "text-warning-subtle-foreground",
    },
    {
      key: "accepted",
      count: data.stats.accepted,
      accent: "text-info-subtle-foreground",
    },
    {
      key: "in_progress",
      count: data.stats.inProgress,
      accent: "text-primary",
    },
    {
      key: "delivered",
      count: data.stats.delivered,
      accent: "text-brand-text",
    },
    {
      key: "revision_requested",
      count: data.stats.revisionRequested,
      accent: "text-warning-subtle-foreground",
    },
    {
      key: "completed",
      count: data.stats.completed,
      accent: "text-success-subtle-foreground",
    },
    {
      key: "rejected",
      count: data.stats.rejected,
      accent: "text-destructive",
    },
    {
      key: "cancelled",
      count: data.stats.cancelled,
      accent: "text-muted-foreground",
    },
  ];

  const startIndex =
    data.totalCount === 0 ? 0 : (data.page - 1) * data.pageSize + 1;
  const endIndex = Math.min(data.page * data.pageSize, data.totalCount);

  return (
    <div className="space-y-6">
      {/* Page Title & Policy Pill */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
            {t("pageTitle")}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("pageSubtitle")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(data.stats.activeDisputes ?? 0) > 0 ? (
            <Badge variant="destructive" className="gap-1.5 py-1 text-xs">
              <ShieldAlert className="size-3.5" aria-hidden="true" />
              {t("disputes.activeDisputesCountBadge", {
                count: data.stats.activeDisputes ?? 0,
              })}
            </Badge>
          ) : null}
          {(data.stats.evidenceHolds ?? 0) > 0 ? (
            <Badge variant="warning" className="gap-1.5 py-1 text-xs">
              <Lock className="size-3.5" aria-hidden="true" />
              {t("disputes.evidenceHoldsCountBadge", {
                count: data.stats.evidenceHolds ?? 0,
              })}
            </Badge>
          ) : null}
          {isNavigating ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/60 px-3 py-1.5 text-xs font-medium text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              {t("loading")}
            </span>
          ) : null}

          <Link
            href="/admin/settings"
            className="inline-flex items-center gap-1.5 rounded-full border border-border/80 bg-card px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:border-brand/50"
          >
            <Settings className="size-3.5 text-brand-text" aria-hidden="true" />
            <span>
              {t("autoCancel.policyBadge", { days: data.autoCancelDays })}
            </span>
          </Link>
        </div>
      </div>

      {/* Read-only notice */}
      {!canManageRequests ? (
        <Alert>
          <Lock className="size-4" aria-hidden="true" />
          <AlertTitle>{t("readOnlyNoticeTitle")}</AlertTitle>
          <AlertDescription>{t("readOnlyNoticeDescription")}</AlertDescription>
        </Alert>
      ) : null}

      {/* Feedback Banner */}
      {feedback ? (
        <Alert
          variant={feedback.type === "error" ? "destructive" : "default"}
          className={cn(
            feedback.type === "success" &&
              "border-success/40 bg-success-subtle/40 text-foreground",
          )}
        >
          <CheckCircle2 className="size-4" aria-hidden="true" />
          <AlertTitle>
            {feedback.type === "success"
              ? t("feedback.successBannerTitle")
              : t("feedback.errorBannerTitle")}
          </AlertTitle>
          <AlertDescription className="flex items-center justify-between gap-3">
            <span>{feedback.message}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7 shrink-0"
              onClick={() => setFeedback(null)}
              aria-label={t("actions.close")}
            >
              <X className="size-3.5" aria-hidden="true" />
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {/* Auto-Cancel Urgency Highlight Strip (Overdue & Expiring Soon) */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <button
          type="button"
          onClick={() =>
            updateQueryParams({
              expiry: initialExpiryState === "overdue" ? undefined : "overdue",
              status: initialExpiryState === "overdue" ? undefined : "pending",
              page: undefined,
            })
          }
          className={cn(
            "flex items-center justify-between gap-3 rounded-xl border p-4 text-start transition-colors",
            initialExpiryState === "overdue"
              ? "border-destructive bg-destructive/10"
              : data.stats.overduePending > 0
                ? "border-destructive/40 bg-destructive/5 hover:border-destructive/70"
                : "border-border/80 bg-card hover:border-border",
          )}
        >
          <div className="flex items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-destructive/15 text-destructive">
              <AlertTriangle className="size-5" aria-hidden="true" />
            </div>
            <div>
              <p className="text-sm font-semibold text-foreground">
                {t("autoCancel.overdueTitle")}
              </p>
              <p className="text-xs text-muted-foreground">
                {t("autoCancel.overdueDesc", { days: data.autoCancelDays })}
              </p>
            </div>
          </div>
          <span className="text-2xl font-bold text-destructive">
            {data.stats.overduePending}
          </span>
        </button>

        <button
          type="button"
          onClick={() =>
            updateQueryParams({
              expiry:
                initialExpiryState === "expiring_soon"
                  ? undefined
                  : "expiring_soon",
              status:
                initialExpiryState === "expiring_soon" ? undefined : "pending",
              page: undefined,
            })
          }
          className={cn(
            "flex items-center justify-between gap-3 rounded-xl border p-4 text-start transition-colors",
            initialExpiryState === "expiring_soon"
              ? "border-warning bg-warning-subtle/50"
              : data.stats.expiringSoonPending > 0
                ? "border-warning/40 bg-warning-subtle/20 hover:border-warning/70"
                : "border-border/80 bg-card hover:border-border",
          )}
        >
          <div className="flex items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-warning-subtle text-warning-subtle-foreground">
              <Clock className="size-5" aria-hidden="true" />
            </div>
            <div>
              <p className="text-sm font-semibold text-foreground">
                {t("autoCancel.expiringSoonTitle")}
              </p>
              <p className="text-xs text-muted-foreground">
                {t("autoCancel.expiringSoonDesc", {
                  hours: data.warningHours,
                })}
              </p>
            </div>
          </div>
          <span className="text-2xl font-bold text-warning-subtle-foreground">
            {data.stats.expiringSoonPending}
          </span>
        </button>
      </div>

      {/* Real-time Status Breakdown Cards (all 8 statuses) */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-8">
        {statusCards.map((card) => {
          const isSelected = initialStatus === card.key;
          return (
            <Card
              key={card.key}
              onClick={() =>
                updateQueryParams({
                  status: isSelected ? undefined : card.key,
                  expiry: undefined,
                  page: undefined,
                })
              }
              className={cn(
                "cursor-pointer border border-border/80 transition-colors hover:border-brand/50",
                isSelected && "border-brand bg-brand-subtle/20",
              )}
            >
              <CardHeader className="pb-1.5">
                <CardTitle className="text-xs font-medium text-muted-foreground">
                  {t(`statuses.${card.key}`)}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className={cn("text-2xl font-bold", card.accent)}>
                  {card.count}
                </p>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Filter Toolbar */}
      <Card className="border border-border/80">
        <CardContent className="space-y-4 p-4 sm:p-5">
          <form
            onSubmit={handleFilterSubmit}
            className="flex flex-col gap-2.5 sm:flex-row"
          >
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={t("filters.searchPlaceholder")}
                className="ps-9"
                aria-label={t("filters.searchPlaceholder")}
              />
            </div>

            <div className="flex flex-wrap gap-2">
              <Button type="submit" className="gap-1.5" disabled={isNavigating}>
                <Filter className="size-4" aria-hidden="true" />
                {t("filters.apply")}
              </Button>
              {hasActiveFilters ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleResetFilters}
                  disabled={isNavigating}
                  className="gap-1.5"
                >
                  <RotateCcw className="size-4" aria-hidden="true" />
                  {t("filters.resetAll")}
                </Button>
              ) : null}
            </div>
          </form>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-6">
            {/* Status Filter */}
            <Select
              value={initialStatus}
              onValueChange={(val) =>
                updateQueryParams({
                  status: val === "all" ? undefined : val,
                  page: undefined,
                })
              }
            >
              <SelectTrigger aria-label={t("filters.statusLabel")}>
                <SelectValue placeholder={t("filters.statusLabel")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("filters.allStatuses")}</SelectItem>
                <SelectItem value="pending">{t("statuses.pending")}</SelectItem>
                <SelectItem value="accepted">
                  {t("statuses.accepted")}
                </SelectItem>
                <SelectItem value="in_progress">
                  {t("statuses.in_progress")}
                </SelectItem>
                <SelectItem value="delivered">
                  {t("statuses.delivered")}
                </SelectItem>
                <SelectItem value="revision_requested">
                  {t("statuses.revision_requested")}
                </SelectItem>
                <SelectItem value="completed">
                  {t("statuses.completed")}
                </SelectItem>
                <SelectItem value="rejected">
                  {t("statuses.rejected")}
                </SelectItem>
                <SelectItem value="cancelled">
                  {t("statuses.cancelled")}
                </SelectItem>
              </SelectContent>
            </Select>

            {/* Expiry Urgency Filter */}
            <Select
              value={initialExpiryState}
              onValueChange={(val) =>
                updateQueryParams({
                  expiry: val === "all" ? undefined : val,
                  status: val === "all" ? initialStatus : "pending",
                  page: undefined,
                })
              }
            >
              <SelectTrigger aria-label={t("filters.expiryLabel")}>
                <SelectValue placeholder={t("filters.expiryLabel")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("filters.allUrgency")}</SelectItem>
                <SelectItem value="overdue">
                  {t("autoCancel.overdueBadge")}
                </SelectItem>
                <SelectItem value="expiring_soon">
                  {t("autoCancel.expiringSoonBadge")}
                </SelectItem>
              </SelectContent>
            </Select>

            {/* Customer Filter */}
            <Select
              value={initialCustomerId || ALL_VALUE}
              onValueChange={(val) =>
                updateQueryParams({
                  customerId: val === ALL_VALUE ? undefined : val,
                  page: undefined,
                })
              }
            >
              <SelectTrigger aria-label={t("filters.customerLabel")}>
                <SelectValue placeholder={t("filters.customerLabel")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_VALUE}>
                  {t("filters.allCustomers")}
                </SelectItem>
                {data.filterOptions.customers.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.fullName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* Provider Filter */}
            <Select
              value={initialProviderId || ALL_VALUE}
              onValueChange={(val) =>
                updateQueryParams({
                  providerId: val === ALL_VALUE ? undefined : val,
                  page: undefined,
                })
              }
            >
              <SelectTrigger aria-label={t("filters.providerLabel")}>
                <SelectValue placeholder={t("filters.providerLabel")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_VALUE}>
                  {t("filters.allProviders")}
                </SelectItem>
                {data.filterOptions.providers.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.displayName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* Date From */}
            <Input
              type="date"
              value={dateFromInput}
              onChange={(e) => {
                setDateFromInput(e.target.value);
                updateQueryParams({
                  dateFrom: e.target.value || undefined,
                  page: undefined,
                });
              }}
              aria-label={t("filters.dateFromLabel")}
              title={t("filters.dateFromLabel")}
            />

            {/* Date To */}
            <Input
              type="date"
              value={dateToInput}
              onChange={(e) => {
                setDateToInput(e.target.value);
                updateQueryParams({
                  dateTo: e.target.value || undefined,
                  page: undefined,
                });
              }}
              aria-label={t("filters.dateToLabel")}
              title={t("filters.dateToLabel")}
            />
          </div>
        </CardContent>
      </Card>

      {/* Requests List / Table / Empty State */}
      {data.items.length === 0 ? (
        <Card className="border border-dashed border-border/80">
          <CardContent className="flex flex-col items-center justify-center gap-3 py-14 text-center">
            <div className="flex size-12 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
              <FileText className="size-6" aria-hidden="true" />
            </div>
            <h3 className="text-base font-semibold text-foreground">
              {hasActiveFilters
                ? t("empty.filteredTitle")
                : t("empty.initialTitle")}
            </h3>
            <p className="max-w-md text-sm text-muted-foreground">
              {hasActiveFilters
                ? t("empty.filteredDescription")
                : t("empty.initialDescription")}
            </p>
            {hasActiveFilters ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleResetFilters}
                className="mt-1 gap-1.5"
              >
                <RotateCcw className="size-4" aria-hidden="true" />
                {t("filters.resetAll")}
              </Button>
            ) : null}
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Mobile-First Cards (< lg) */}
          <div className="space-y-3 lg:hidden">
            {data.items.map((item) => {
              const serviceTitle = getServiceTitle(item, locale);
              return (
                <Card
                  key={item.id}
                  className={cn(
                    "border bg-card shadow-xs",
                    item.expiryState === "overdue"
                      ? "border-destructive/60 bg-destructive/5"
                      : item.expiryState === "expiring_soon"
                        ? "border-warning/60 bg-warning-subtle/15"
                        : "border-border/80",
                  )}
                >
                  <CardContent className="space-y-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <Link
                          href={`/admin/requests/${item.id}`}
                          className="font-semibold text-foreground hover:text-primary hover:underline"
                        >
                          {serviceTitle}
                        </Link>
                        <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                          #{item.id.slice(0, 8)}
                        </p>
                      </div>
                      <Badge variant={getStatusBadgeVariant(item.status)}>
                        {t(`statuses.${item.status}`)}
                      </Badge>
                    </div>

                    {item.hasActiveDispute || item.evidencePreservationHold ? (
                      <div className="flex flex-wrap gap-1.5">
                        {item.hasActiveDispute ? (
                          <Badge
                            variant="destructive"
                            className="gap-1 text-[11px]"
                          >
                            <ShieldAlert
                              className="size-3"
                              aria-hidden="true"
                            />
                            {t("disputes.activeDisputeBadge")}
                          </Badge>
                        ) : null}
                        {item.evidencePreservationHold ? (
                          <Badge variant="warning" className="gap-1 text-[11px]">
                            <Lock className="size-3" aria-hidden="true" />
                            {t("disputes.evidenceHoldBadge")}
                          </Badge>
                        ) : null}
                      </div>
                    ) : null}

                    {item.expiryState === "overdue" ? (
                      <Badge variant="destructive" className="gap-1 text-[11px]">
                        <AlertTriangle className="size-3" aria-hidden="true" />
                        {t("autoCancel.overdueBadge")}
                      </Badge>
                    ) : item.expiryState === "expiring_soon" ? (
                      <Badge variant="warning" className="gap-1 text-[11px]">
                        <Clock className="size-3" aria-hidden="true" />
                        {t("autoCancel.expiringSoonBadge")}
                      </Badge>
                    ) : null}

                    <div className="grid grid-cols-2 gap-2 rounded-lg bg-muted/40 p-2.5 text-xs">
                      <div>
                        <span className="text-muted-foreground">
                          {t("table.customer")}:{" "}
                        </span>
                        <span className="font-medium text-foreground">
                          {item.customer.fullName}
                        </span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">
                          {t("table.provider")}:{" "}
                        </span>
                        <span className="font-medium text-foreground">
                          {item.provider.displayName}
                        </span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">
                          {t("table.payment")}:{" "}
                        </span>
                        <Badge
                          variant={getPaymentBadgeVariant(item.paymentStatus)}
                          className="text-[10px]"
                        >
                          {t(`paymentStatus.${item.paymentStatus}`)}
                        </Badge>
                      </div>
                      <div>
                        <span className="text-muted-foreground">
                          {t("table.createdAt")}:{" "}
                        </span>
                        <span className="font-medium text-foreground">
                          {formatDateTime(item.createdAt, locale)}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <Button
                        asChild
                        variant="outline"
                        size="sm"
                        className="min-h-9 flex-1 gap-1.5"
                      >
                        <Link href={`/admin/requests/${item.id}`}>
                          <Eye className="size-3.5" aria-hidden="true" />
                          {t("actions.viewDetails")}
                        </Link>
                      </Button>

                      {canManageRequests && item.canForceCancel ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="min-h-9 gap-1.5 text-destructive hover:text-destructive"
                          onClick={() =>
                            setForceCancelTarget({
                              id: item.id,
                              status: item.status,
                              serviceTitle,
                              customerName: item.customer.fullName,
                              providerName: item.provider.displayName,
                            })
                          }
                        >
                          <Ban className="size-3.5" aria-hidden="true" />
                          {t("actions.forceCancel")}
                        </Button>
                      ) : null}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {/* Desktop Rich Table (>= lg) */}
          <Card className="hidden overflow-hidden border border-border/80 lg:block">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-xs font-semibold text-muted-foreground">
                    <th className="px-4 py-3 text-start">{t("table.requestService")}</th>
                    <th className="px-4 py-3 text-start">{t("table.customer")}</th>
                    <th className="px-4 py-3 text-start">{t("table.provider")}</th>
                    <th className="px-4 py-3 text-start">{t("table.status")}</th>
                    <th className="px-4 py-3 text-start">{t("table.payment")}</th>
                    <th className="px-4 py-3 text-start">{t("table.createdAt")}</th>
                    <th className="px-4 py-3 text-end">{t("table.actions")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {data.items.map((item) => {
                    const serviceTitle = getServiceTitle(item, locale);
                    return (
                      <tr
                        key={item.id}
                        className={cn(
                          "transition-colors hover:bg-muted/30",
                          item.expiryState === "overdue" && "bg-destructive/5",
                          item.expiryState === "expiring_soon" &&
                            "bg-warning-subtle/15",
                        )}
                      >
                        <td className="max-w-[260px] px-4 py-3.5 align-top">
                          <Link
                            href={`/admin/requests/${item.id}`}
                            className="block truncate font-semibold text-foreground hover:text-primary hover:underline"
                          >
                            {serviceTitle}
                          </Link>
                          <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                            #{item.id.slice(0, 8)}
                          </p>
                        </td>

                        <td className="px-4 py-3.5 align-top">
                          <Link
                            href={`/admin/users/${item.customer.id}`}
                            className="font-medium text-foreground hover:text-primary hover:underline"
                          >
                            {item.customer.fullName}
                          </Link>
                          {item.customer.email ? (
                            <p className="text-xs text-muted-foreground">
                              {item.customer.email}
                            </p>
                          ) : null}
                        </td>

                        <td className="px-4 py-3.5 align-top">
                          <Link
                            href={`/admin/providers/${item.provider.id}`}
                            className="font-medium text-foreground hover:text-primary hover:underline"
                          >
                            {item.provider.displayName}
                          </Link>
                        </td>

                        <td className="px-4 py-3.5 align-top">
                          <div className="flex flex-col items-start gap-1">
                            <Badge variant={getStatusBadgeVariant(item.status)}>
                              {t(`statuses.${item.status}`)}
                            </Badge>
                            {item.hasActiveDispute ? (
                              <Badge
                                variant="destructive"
                                className="gap-1 text-[10px]"
                              >
                                <ShieldAlert
                                  className="size-3"
                                  aria-hidden="true"
                                />
                                {t("disputes.activeDisputeBadge")}
                              </Badge>
                            ) : null}
                            {item.evidencePreservationHold ? (
                              <Badge
                                variant="warning"
                                className="gap-1 text-[10px]"
                              >
                                <Lock className="size-3" aria-hidden="true" />
                                {t("disputes.evidenceHoldBadge")}
                              </Badge>
                            ) : null}
                            {item.expiryState === "overdue" ? (
                              <Badge
                                variant="destructive"
                                className="gap-1 text-[10px]"
                              >
                                <AlertTriangle
                                  className="size-3"
                                  aria-hidden="true"
                                />
                                {t("autoCancel.overdueBadge")}
                              </Badge>
                            ) : item.expiryState === "expiring_soon" ? (
                              <Badge
                                variant="warning"
                                className="gap-1 text-[10px]"
                              >
                                <Clock className="size-3" aria-hidden="true" />
                                {t("autoCancel.expiringSoonBadge")}
                              </Badge>
                            ) : null}
                          </div>
                        </td>

                        <td className="px-4 py-3.5 align-top">
                          <div className="space-y-1">
                            <Badge
                              variant={getPaymentBadgeVariant(
                                item.paymentStatus,
                              )}
                              className="text-[11px]"
                            >
                              {t(`paymentStatus.${item.paymentStatus}`)}
                            </Badge>
                            {item.receiptsCount > 0 ? (
                              <p className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                                <Receipt
                                  className="size-3"
                                  aria-hidden="true"
                                />
                                {t("table.receiptsCount", {
                                  count: item.receiptsCount,
                                })}
                              </p>
                            ) : null}
                          </div>
                        </td>

                        <td className="whitespace-nowrap px-4 py-3.5 align-top text-xs text-muted-foreground">
                          <p>{formatDateTime(item.createdAt, locale)}</p>
                          {item.autoCancelAt ? (
                            <p className="mt-0.5 text-[11px]">
                              {t("autoCancel.deadlineShort")}:{" "}
                              {formatDateTime(item.autoCancelAt, locale)}
                            </p>
                          ) : null}
                        </td>

                        <td className="px-4 py-3.5 align-top text-end">
                          <div className="inline-flex items-center justify-end gap-1">
                            <Button
                              asChild
                              variant="ghost"
                              size="icon"
                              className="size-8"
                              title={t("actions.viewDetails")}
                            >
                              <Link
                                href={`/admin/requests/${item.id}`}
                                aria-label={t("actions.viewDetails")}
                              >
                                <Eye className="size-4" aria-hidden="true" />
                              </Link>
                            </Button>

                            {canManageRequests && item.canForceCancel ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="size-8 text-destructive hover:text-destructive"
                                title={t("actions.forceCancel")}
                                aria-label={t("actions.forceCancel")}
                                onClick={() =>
                                  setForceCancelTarget({
                                    id: item.id,
                                    status: item.status,
                                    serviceTitle,
                                    customerName: item.customer.fullName,
                                    providerName: item.provider.displayName,
                                  })
                                }
                              >
                                <Ban className="size-4" aria-hidden="true" />
                              </Button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Pagination */}
          <div className="flex flex-col items-center justify-between gap-3 rounded-xl border border-border/80 bg-card px-4 py-3 text-xs text-muted-foreground sm:flex-row">
            <p>
              {t("pagination.showingRange", {
                from: startIndex,
                to: endIndex,
                total: data.totalCount,
              })}
            </p>
            {data.totalPages > 1 ? (
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={data.page <= 1 || isNavigating}
                  onClick={() =>
                    updateQueryParams({
                      page:
                        data.page - 1 <= 1 ? undefined : String(data.page - 1),
                    })
                  }
                  className="gap-1"
                >
                  {locale === "ar" ? (
                    <ChevronRight className="size-4" aria-hidden="true" />
                  ) : (
                    <ChevronLeft className="size-4" aria-hidden="true" />
                  )}
                  {t("pagination.previous")}
                </Button>
                <span className="px-2 font-medium text-foreground">
                  {t("pagination.pageOf", {
                    page: data.page,
                    totalPages: data.totalPages,
                  })}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={data.page >= data.totalPages || isNavigating}
                  onClick={() =>
                    updateQueryParams({ page: String(data.page + 1) })
                  }
                  className="gap-1"
                >
                  {t("pagination.next")}
                  {locale === "ar" ? (
                    <ChevronLeft className="size-4" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="size-4" aria-hidden="true" />
                  )}
                </Button>
              </div>
            ) : null}
          </div>
        </>
      )}

      {/* Admin Force Cancel Dialog */}
      <AdminForceCancelDialog
        open={Boolean(forceCancelTarget)}
        target={forceCancelTarget}
        locale={locale}
        onOpenChange={(open) => !open && setForceCancelTarget(null)}
        onSuccess={handleForceCancelSuccess}
      />
    </div>
  );
}
