"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  FilterX,
  Lock,
  Receipt,
  Search,
  ShieldAlert,
  XCircle,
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
import { Link, useRouter } from "@/lib/i18n/navigation";
import { startNavigationProgress } from "@/lib/navigation-progress";
import type { Locale } from "@/types";
import type {
  AdminPaymentCurrencyFilter,
  AdminPaymentListResult,
  AdminPaymentStatusFilter,
} from "../types";
import {
  getPaymentRequestStatusVariant,
  normalizePaymentRequestStatus,
  ReceiptStatusBadge,
} from "./admin-payment-receipt-detail";

export interface AdminPaymentsManagerProps {
  data: AdminPaymentListResult;
  initialSearch: string;
  initialStatus: AdminPaymentStatusFilter;
  initialCurrency: AdminPaymentCurrencyFilter;
  initialOverdueOnly: boolean;
  initialDateFrom: string;
  initialDateTo: string;
  locale: Locale;
}

function formatMoney(amount: number, currency: string, locale: Locale): string {
  try {
    return `${new Intl.NumberFormat(locale === "ar" ? "ar-YE" : "en-US", {
      maximumFractionDigits: 2,
    }).format(amount)} ${currency}`;
  } catch {
    return `${amount} ${currency}`;
  }
}

function formatDate(iso: string, locale: Locale): string {
  try {
    return new Intl.DateTimeFormat(locale === "ar" ? "ar-YE" : "en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function AdminPaymentsManager({
  data,
  initialSearch,
  initialStatus,
  initialCurrency,
  initialOverdueOnly,
  initialDateFrom,
  initialDateTo,
  locale,
}: AdminPaymentsManagerProps) {
  const t = useTranslations("AdminPayments");
  const router = useRouter();

  const [searchInput, setSearchInput] = React.useState(initialSearch);
  const [dateFromInput, setDateFromInput] = React.useState(initialDateFrom);
  const [dateToInput, setDateToInput] = React.useState(initialDateTo);

  React.useEffect(() => {
    setSearchInput(initialSearch);
  }, [initialSearch]);

  React.useEffect(() => {
    setDateFromInput(initialDateFrom);
    setDateToInput(initialDateTo);
  }, [initialDateFrom, initialDateTo]);

  const hasActiveFilters = Boolean(
    initialSearch ||
      initialStatus !== "all" ||
      initialCurrency !== "all" ||
      initialOverdueOnly ||
      initialDateFrom ||
      initialDateTo,
  );

  const navigateWithFilters = React.useCallback(
    (overrides: {
      q?: string;
      status?: AdminPaymentStatusFilter;
      currency?: AdminPaymentCurrencyFilter;
      overdue?: boolean;
      dateFrom?: string;
      dateTo?: string;
      page?: number;
    }) => {
      const nextQ = overrides.q !== undefined ? overrides.q : initialSearch;
      const nextStatus =
        overrides.status !== undefined ? overrides.status : initialStatus;
      const nextCurrency =
        overrides.currency !== undefined ? overrides.currency : initialCurrency;
      const nextOverdue =
        overrides.overdue !== undefined
          ? overrides.overdue
          : initialOverdueOnly;
      const nextDateFrom =
        overrides.dateFrom !== undefined ? overrides.dateFrom : initialDateFrom;
      const nextDateTo =
        overrides.dateTo !== undefined ? overrides.dateTo : initialDateTo;
      const nextPage = overrides.page !== undefined ? overrides.page : 1;

      const params = new URLSearchParams();
      if (nextQ.trim()) params.set("q", nextQ.trim());
      if (nextStatus && nextStatus !== "all") params.set("status", nextStatus);
      if (nextCurrency && nextCurrency !== "all") {
        params.set("currency", nextCurrency);
      }
      if (nextOverdue) params.set("overdue", "true");
      if (nextDateFrom) params.set("dateFrom", nextDateFrom);
      if (nextDateTo) params.set("dateTo", nextDateTo);
      if (nextPage > 1) params.set("page", String(nextPage));

      const qs = params.toString();
      const target = qs ? `/admin/payments?${qs}` : "/admin/payments";
      startNavigationProgress();
      router.push(target);
    },
    [
      initialCurrency,
      initialDateFrom,
      initialDateTo,
      initialOverdueOnly,
      initialSearch,
      initialStatus,
      router,
    ],
  );

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    navigateWithFilters({
      q: searchInput,
      dateFrom: dateFromInput,
      dateTo: dateToInput,
      page: 1,
    });
  };

  const handleClearFilters = () => {
    setSearchInput("");
    setDateFromInput("");
    setDateToInput("");
    startNavigationProgress();
    router.push("/admin/payments");
  };

  return (
    <div className="space-y-6">
      {/* Page Header & Read-Only Scope Indicator */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h2 className="font-heading text-xl font-bold tracking-tight text-foreground sm:text-2xl">
            {t("pageTitle")}
          </h2>
          <p className="text-xs text-muted-foreground sm:text-sm">
            {t("pageSubtitle")}
          </p>
        </div>

        <Badge
          variant="outline"
          className="w-fit gap-1.5 border-brand/35 bg-brand-subtle/60 px-3 py-1 text-xs text-brand-text"
        >
          <Lock className="size-3.5" aria-hidden="true" />
          <span>{t("readOnlyOversightBadge")}</span>
        </Badge>
      </div>

      {/* Explicit Read-Only Role Boundary Banner */}
      <Alert className="border-info/35 bg-info-subtle/30">
        <Receipt
          className="size-4 text-info-subtle-foreground"
          aria-hidden="true"
        />
        <AlertTitle className="text-xs font-semibold">
          {t("oversightNotice.title")}
        </AlertTitle>
        <AlertDescription className="text-xs text-muted-foreground">
          {t("oversightNotice.description")}
        </AlertDescription>
      </Alert>

      {/* Oversight KPI Cards (Real Live DB Statuses Only) */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <button
          type="button"
          onClick={() =>
            navigateWithFilters({
              status:
                initialStatus === "pending_review" && !initialOverdueOnly
                  ? "all"
                  : "pending_review",
              overdue: false,
              page: 1,
            })
          }
          className="text-start"
        >
          <Card
            className={`h-full border bg-emerald-card-gradient shadow-xs transition-colors hover:border-warning/60 ${
              initialStatus === "pending_review" && !initialOverdueOnly
                ? "border-warning ring-1 ring-warning/40"
                : "border-border/90"
            }`}
          >
            <CardHeader className="flex flex-row items-center justify-between gap-2 p-4 pb-1.5">
              <CardTitle className="text-xs font-medium text-muted-foreground">
                {t("stats.pendingReview")}
              </CardTitle>
              <div className="flex size-8 items-center justify-center rounded-lg bg-warning-subtle text-warning-subtle-foreground">
                <Clock className="size-4" aria-hidden="true" />
              </div>
            </CardHeader>
            <CardContent className="p-4 pt-0">
              <div className="font-heading font-numeric text-2xl font-bold text-foreground">
                {data.stats.pendingReview}
              </div>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {t("stats.pendingReviewHint")}
              </p>
            </CardContent>
          </Card>
        </button>

        <button
          type="button"
          onClick={() =>
            navigateWithFilters({
              status: initialStatus === "confirmed" ? "all" : "confirmed",
              overdue: false,
              page: 1,
            })
          }
          className="text-start"
        >
          <Card
            className={`h-full border bg-emerald-card-gradient shadow-xs transition-colors hover:border-success/60 ${
              initialStatus === "confirmed"
                ? "border-success ring-1 ring-success/40"
                : "border-border/90"
            }`}
          >
            <CardHeader className="flex flex-row items-center justify-between gap-2 p-4 pb-1.5">
              <CardTitle className="text-xs font-medium text-muted-foreground">
                {t("stats.confirmed")}
              </CardTitle>
              <div className="flex size-8 items-center justify-center rounded-lg bg-success-subtle text-success-subtle-foreground">
                <CheckCircle2 className="size-4" aria-hidden="true" />
              </div>
            </CardHeader>
            <CardContent className="p-4 pt-0">
              <div className="font-heading font-numeric text-2xl font-bold text-foreground">
                {data.stats.confirmed}
              </div>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {t("stats.confirmedHint")}
              </p>
            </CardContent>
          </Card>
        </button>

        <button
          type="button"
          onClick={() =>
            navigateWithFilters({
              status: initialStatus === "rejected" ? "all" : "rejected",
              overdue: false,
              page: 1,
            })
          }
          className="text-start"
        >
          <Card
            className={`h-full border bg-emerald-card-gradient shadow-xs transition-colors hover:border-destructive/60 ${
              initialStatus === "rejected"
                ? "border-destructive ring-1 ring-destructive/40"
                : "border-border/90"
            }`}
          >
            <CardHeader className="flex flex-row items-center justify-between gap-2 p-4 pb-1.5">
              <CardTitle className="text-xs font-medium text-muted-foreground">
                {t("stats.rejected")}
              </CardTitle>
              <div className="flex size-8 items-center justify-center rounded-lg bg-destructive/15 text-destructive">
                <XCircle className="size-4" aria-hidden="true" />
              </div>
            </CardHeader>
            <CardContent className="p-4 pt-0">
              <div className="font-heading font-numeric text-2xl font-bold text-foreground">
                {data.stats.rejected}
              </div>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {t("stats.rejectedHint")}
              </p>
            </CardContent>
          </Card>
        </button>

        <button
          type="button"
          onClick={() =>
            navigateWithFilters({
              status: "all",
              overdue: !initialOverdueOnly,
              page: 1,
            })
          }
          className="text-start"
        >
          <Card
            className={`h-full border bg-emerald-card-gradient shadow-xs transition-colors hover:border-destructive/60 ${
              initialOverdueOnly
                ? "border-destructive ring-1 ring-destructive/40"
                : "border-border/90"
            }`}
          >
            <CardHeader className="flex flex-row items-center justify-between gap-2 p-4 pb-1.5">
              <CardTitle className="text-xs font-medium text-muted-foreground">
                {t("stats.overdue48h")}
              </CardTitle>
              <div className="flex size-8 items-center justify-center rounded-lg bg-destructive/15 text-destructive">
                <AlertTriangle className="size-4" aria-hidden="true" />
              </div>
            </CardHeader>
            <CardContent className="p-4 pt-0">
              <div className="font-heading font-numeric text-2xl font-bold text-foreground">
                {data.stats.overdue48h}
              </div>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {t("stats.overdue48hHint")}
              </p>
            </CardContent>
          </Card>
        </button>
      </div>

      {/* Filters & Search Card */}
      <Card className="border border-border/80 bg-surface/55 shadow-xs">
        <CardContent className="space-y-3 p-4 sm:p-5">
          <form
            onSubmit={handleSearchSubmit}
            className="flex flex-col gap-2 sm:flex-row"
          >
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={t("filters.searchPlaceholder")}
                className="ps-9"
                aria-label={t("filters.searchLabel")}
              />
            </div>
            <div className="flex items-center gap-2">
              <Button type="submit" size="sm" className="h-10 px-4">
                {t("filters.applySearch")}
              </Button>
              {hasActiveFilters && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleClearFilters}
                  className="h-10 gap-1.5"
                >
                  <FilterX className="size-3.5" aria-hidden="true" />
                  <span>{t("filters.clearAll")}</span>
                </Button>
              )}
            </div>
          </form>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
            {/* Status Filter */}
            <Select
              value={initialStatus}
              onValueChange={(val) =>
                navigateWithFilters({
                  status: val as AdminPaymentStatusFilter,
                  page: 1,
                })
              }
            >
              <SelectTrigger aria-label={t("filters.statusLabel")}>
                <SelectValue placeholder={t("filters.statusAll")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("filters.statusAll")}</SelectItem>
                <SelectItem value="pending_review">
                  {t("status.pending_review")}
                </SelectItem>
                <SelectItem value="confirmed">
                  {t("status.confirmed")}
                </SelectItem>
                <SelectItem value="rejected">{t("status.rejected")}</SelectItem>
              </SelectContent>
            </Select>

            {/* Currency Filter */}
            <Select
              value={initialCurrency}
              onValueChange={(val) =>
                navigateWithFilters({
                  currency: val as AdminPaymentCurrencyFilter,
                  page: 1,
                })
              }
            >
              <SelectTrigger aria-label={t("filters.currencyLabel")}>
                <SelectValue placeholder={t("filters.currencyAll")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("filters.currencyAll")}</SelectItem>
                <SelectItem value="YER">YER</SelectItem>
                <SelectItem value="SAR">SAR</SelectItem>
                <SelectItem value="USD">USD</SelectItem>
              </SelectContent>
            </Select>

            {/* Overdue >48h Filter */}
            <Select
              value={initialOverdueOnly ? "overdue" : "all"}
              onValueChange={(val) =>
                navigateWithFilters({
                  overdue: val === "overdue",
                  page: 1,
                })
              }
            >
              <SelectTrigger aria-label={t("filters.delayLabel")}>
                <SelectValue placeholder={t("filters.delayAll")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("filters.delayAll")}</SelectItem>
                <SelectItem value="overdue">
                  {t("filters.delayOverdue48h")}
                </SelectItem>
              </SelectContent>
            </Select>

            {/* Upload Date From */}
            <Input
              type="date"
              value={dateFromInput}
              onChange={(e) => {
                setDateFromInput(e.target.value);
                navigateWithFilters({ dateFrom: e.target.value, page: 1 });
              }}
              aria-label={t("filters.dateFromLabel")}
            />

            {/* Upload Date To */}
            <Input
              type="date"
              value={dateToInput}
              onChange={(e) => {
                setDateToInput(e.target.value);
                navigateWithFilters({ dateTo: e.target.value, page: 1 });
              }}
              aria-label={t("filters.dateToLabel")}
            />
          </div>
        </CardContent>
      </Card>

      {/* Results Count Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          {t("table.showingCount", {
            shown: data.items.length,
            total: data.totalCount,
          })}
        </span>
        <span className="font-numeric">
          {t("pagination.pageOf", {
            page: data.page,
            totalPages: data.totalPages,
          })}
        </span>
      </div>

      {/* Empty State or Data Table / Mobile Cards */}
      {data.items.length === 0 ? (
        <Card className="border border-dashed border-border/90 bg-muted/15">
          <CardContent className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
            <div className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <Receipt className="size-6" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-foreground">
                {hasActiveFilters
                  ? t("empty.filteredTitle")
                  : t("empty.defaultTitle")}
              </h3>
              <p className="max-w-md text-xs text-muted-foreground">
                {hasActiveFilters
                  ? t("empty.filteredDescription")
                  : t("empty.defaultDescription")}
              </p>
            </div>
            {hasActiveFilters && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleClearFilters}
                className="gap-1.5"
              >
                <FilterX className="size-3.5" aria-hidden="true" />
                <span>{t("filters.clearAll")}</span>
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Desktop Oversight Table */}
          <Card className="hidden overflow-hidden border border-border/90 shadow-xs lg:block">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-start text-xs">
                <thead>
                  <tr className="border-b border-border/80 bg-muted/40 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-3 text-start">
                      {t("table.columns.amount")}
                    </th>
                    <th className="px-4 py-3 text-start">
                      {t("table.columns.channelAndRef")}
                    </th>
                    <th className="px-4 py-3 text-start">
                      {t("table.columns.participants")}
                    </th>
                    <th className="px-4 py-3 text-start">
                      {t("table.columns.request")}
                    </th>
                    <th className="px-4 py-3 text-start">
                      {t("table.columns.statusAndDelay")}
                    </th>
                    <th className="px-4 py-3 text-start">
                      {t("table.columns.uploadedAt")}
                    </th>
                    <th className="px-4 py-3 text-end">
                      {t("table.columns.actions")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {data.items.map((item) => {
                    const serviceTitle =
                      locale === "en"
                        ? item.request?.serviceTitleEn ||
                          item.request?.serviceTitleAr
                        : item.request?.serviceTitleAr ||
                          item.request?.serviceTitleEn;

                    return (
                      <tr
                        key={item.id}
                        className={`transition-colors hover:bg-muted/25 ${
                          item.triage.isOverdue48h ? "bg-destructive/5" : ""
                        }`}
                      >
                        {/* Amount & Currency */}
                        <td className="whitespace-nowrap px-4 py-3.5 align-top">
                          <div className="font-numeric text-sm font-bold text-foreground">
                            {formatMoney(
                              item.transferredAmount,
                              item.currencyCode,
                              locale,
                            )}
                          </div>
                          <div className="mt-0.5 text-[11px] text-muted-foreground">
                            {item.senderName}
                          </div>
                        </td>

                        {/* Transfer Method & Reference */}
                        <td className="max-w-48 px-4 py-3.5 align-top">
                          <div className="truncate font-semibold text-foreground">
                            {item.transferChannelName}
                          </div>
                          {item.paymentMethod && (
                            <Badge
                              variant="outline"
                              className="mt-1 px-1.5 py-0 text-[10px]"
                            >
                              {t(
                                `methodTypes.${item.paymentMethod.methodType}`,
                              )}
                            </Badge>
                          )}
                          <div className="mt-1 truncate font-mono text-[11px] text-muted-foreground">
                            {item.transferReference
                              ? `${t("table.refPrefix")}: ${item.transferReference}`
                              : t("detail.notProvided")}
                          </div>
                        </td>

                        {/* Customer & Provider */}
                        <td className="max-w-48 px-4 py-3.5 align-top">
                          <div className="space-y-1">
                            <div>
                              <span className="text-[10px] text-muted-foreground">
                                {t("table.columns.customer")}:{" "}
                              </span>
                              <Link
                                href={`/admin/users/${item.customer.id}`}
                                onClick={() => startNavigationProgress()}
                                className="font-medium text-foreground hover:text-brand-text"
                              >
                                {item.customer.fullName}
                              </Link>
                            </div>
                            <div>
                              <span className="text-[10px] text-muted-foreground">
                                {t("table.columns.provider")}:{" "}
                              </span>
                              <Link
                                href={`/admin/providers/${item.provider.id}`}
                                onClick={() => startNavigationProgress()}
                                className="font-medium text-foreground hover:text-brand-text"
                              >
                                {item.provider.displayName}
                              </Link>
                            </div>
                          </div>
                        </td>

                        {/* Linked Request */}
                        <td className="max-w-44 px-4 py-3.5 align-top">
                          <Link
                            href={`/admin/requests/${item.requestId}`}
                            onClick={() => startNavigationProgress()}
                            className="font-mono text-xs font-semibold text-brand-text hover:underline"
                          >
                            #{item.requestId.slice(0, 8)}
                          </Link>
                          {serviceTitle && (
                            <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                              {serviceTitle}
                            </div>
                          )}
                          {item.request && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              <Badge
                                variant={getPaymentRequestStatusVariant(
                                  normalizePaymentRequestStatus(
                                    item.request.status,
                                  ),
                                )}
                                className="px-1.5 py-0 text-[10px]"
                              >
                                {t(
                                  `requestStatuses.${normalizePaymentRequestStatus(item.request.status)}`,
                                )}
                              </Badge>
                              {item.request.hasActiveDispute && (
                                <Badge
                                  variant="destructive"
                                  className="px-1.5 py-0 text-[10px]"
                                >
                                  {t("holds.activeDisputeBadge")}
                                </Badge>
                              )}
                            </div>
                          )}
                        </td>

                        {/* Status & Triage Delay Indicators */}
                        <td className="whitespace-nowrap px-4 py-3.5 align-top">
                          <div className="flex flex-col items-start gap-1.5">
                            <ReceiptStatusBadge
                              status={item.status}
                              label={t(`status.${item.status}`)}
                            />
                            {item.triage.isOverdue48h && (
                              <Badge
                                variant="destructive"
                                className="gap-1 text-[10px]"
                              >
                                <AlertTriangle
                                  className="size-3"
                                  aria-hidden="true"
                                />
                                <span>
                                  {t("triage.overdueBadge", {
                                    hours: item.triage.pendingHours,
                                  })}
                                </span>
                              </Badge>
                            )}
                            {item.triage.hasRepeatedRejections && (
                              <Badge
                                variant="warning"
                                className="gap-1 text-[10px]"
                              >
                                <ShieldAlert
                                  className="size-3"
                                  aria-hidden="true"
                                />
                                <span>
                                  {t("triage.repeatedRejectionsBadge", {
                                    count:
                                      item.triage.requestRejectedReceiptsCount,
                                  })}
                                </span>
                              </Badge>
                            )}
                          </div>
                        </td>

                        {/* Upload Date */}
                        <td className="whitespace-nowrap px-4 py-3.5 align-top font-numeric text-[11px] text-muted-foreground">
                          <div>{formatDate(item.createdAt, locale)}</div>
                          <div className="mt-0.5 text-[10px]">
                            {t("table.transferDateLabel")}: {item.transferDate}
                          </div>
                        </td>

                        {/* Read-Only Inspect Action */}
                        <td className="whitespace-nowrap px-4 py-3.5 text-end align-top">
                          <Button
                            asChild
                            variant="outline"
                            size="sm"
                            className="h-8 gap-1.5 px-2.5 text-xs"
                          >
                            <Link
                              href={`/admin/payments/${item.id}`}
                              onClick={() => startNavigationProgress()}
                            >
                              <Eye className="size-3.5" aria-hidden="true" />
                              <span>{t("actions.inspect")}</span>
                            </Link>
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Mobile Responsive Cards */}
          <div className="space-y-3 lg:hidden">
            {data.items.map((item) => (
              <Card
                key={item.id}
                className={`border shadow-xs ${
                  item.triage.isOverdue48h
                    ? "border-destructive/45 bg-destructive/5"
                    : "border-border/90"
                }`}
              >
                <CardContent className="space-y-3 p-4 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="font-heading font-numeric text-base font-bold text-foreground">
                        {formatMoney(
                          item.transferredAmount,
                          item.currencyCode,
                          locale,
                        )}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        {item.transferChannelName}
                        {item.transferReference
                          ? ` · ${item.transferReference}`
                          : ""}
                      </div>
                    </div>
                    <ReceiptStatusBadge
                      status={item.status}
                      label={t(`status.${item.status}`)}
                    />
                  </div>

                  {item.request && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge
                        variant={getPaymentRequestStatusVariant(
                          normalizePaymentRequestStatus(item.request.status),
                        )}
                        className="text-[10px]"
                      >
                        {t(
                          `requestStatuses.${normalizePaymentRequestStatus(item.request.status)}`,
                        )}
                      </Badge>
                      {item.request.hasActiveDispute && (
                        <Badge variant="destructive" className="text-[10px]">
                          {t("holds.activeDisputeBadge")}
                        </Badge>
                      )}
                      {item.request.evidencePreservationHold && (
                        <Badge variant="warning" className="text-[10px]">
                          {t("holds.evidenceHoldBadge")}
                        </Badge>
                      )}
                    </div>
                  )}

                  {(item.triage.isOverdue48h ||
                    item.triage.hasRepeatedRejections) && (
                    <div className="flex flex-wrap gap-1.5">
                      {item.triage.isOverdue48h && (
                        <Badge
                          variant="destructive"
                          className="gap-1 text-[10px]"
                        >
                          <AlertTriangle
                            className="size-3"
                            aria-hidden="true"
                          />
                          <span>
                            {t("triage.overdueBadge", {
                              hours: item.triage.pendingHours,
                            })}
                          </span>
                        </Badge>
                      )}
                      {item.triage.hasRepeatedRejections && (
                        <Badge variant="warning" className="gap-1 text-[10px]">
                          <ShieldAlert className="size-3" aria-hidden="true" />
                          <span>
                            {t("triage.repeatedRejectionsBadge", {
                              count: item.triage.requestRejectedReceiptsCount,
                            })}
                          </span>
                        </Badge>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2 rounded-lg border border-border/65 bg-surface/65 p-2.5">
                    <div>
                      <span className="block text-[10px] text-muted-foreground">
                        {t("table.columns.customer")}
                      </span>
                      <span className="font-medium text-foreground">
                        {item.customer.fullName}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[10px] text-muted-foreground">
                        {t("table.columns.provider")}
                      </span>
                      <span className="font-medium text-foreground">
                        {item.provider.displayName}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="font-numeric text-[11px] text-muted-foreground">
                      {formatDate(item.createdAt, locale)}
                    </span>
                    <Button
                      asChild
                      variant="outline"
                      size="sm"
                      className="min-h-9 gap-1.5 text-xs"
                    >
                      <Link
                        href={`/admin/payments/${item.id}`}
                        onClick={() => startNavigationProgress()}
                      >
                        <Eye className="size-3.5" aria-hidden="true" />
                        <span>{t("actions.inspect")}</span>
                      </Link>
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </>
      )}

      {/* Pagination */}
      {data.totalPages > 1 && (
        <div className="flex items-center justify-between gap-3 border-t border-border/75 pt-4">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={data.page <= 1}
            onClick={() => navigateWithFilters({ page: data.page - 1 })}
            className="gap-1.5"
          >
            <ChevronLeft
              className="size-4 rtl:rotate-180"
              aria-hidden="true"
            />
            <span>{t("pagination.previous")}</span>
          </Button>

          <span className="font-numeric text-xs font-medium text-muted-foreground">
            {t("pagination.pageOf", {
              page: data.page,
              totalPages: data.totalPages,
            })}
          </span>

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={data.page >= data.totalPages}
            onClick={() => navigateWithFilters({ page: data.page + 1 })}
            className="gap-1.5"
          >
            <span>{t("pagination.next")}</span>
            <ChevronRight
              className="size-4 rtl:rotate-180"
              aria-hidden="true"
            />
          </Button>
        </div>
      )}
    </div>
  );
}
