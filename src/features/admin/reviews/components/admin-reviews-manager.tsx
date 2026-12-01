"use client";

import * as React from "react";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Eye,
  EyeOff,
  FilterX,
  Lock,
  MessageSquareText,
  Search,
  ShieldCheck,
  Star,
  Trash2,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
import { buildStarDistributionBars } from "../lib/review-admin-schemas";
import type {
  AdminReviewListItem,
  AdminReviewListResult,
  AdminReviewRatingFilter,
  AdminReviewVisibilityFilter,
} from "../types";
import {
  DeleteReviewDialog,
  HideReviewDialog,
  UnhideReviewDialog,
} from "./review-moderation-dialogs";

export interface AdminReviewsManagerProps {
  data: AdminReviewListResult;
  canManageReviews: boolean;
  initialSearch: string;
  initialRating: AdminReviewRatingFilter;
  initialVisibility: AdminReviewVisibilityFilter;
  initialProviderId: string;
  initialCustomerId: string;
  locale: Locale;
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

function StarRow({ rating }: { rating: number }) {
  return (
    <div
      className="inline-flex items-center gap-0.5"
      aria-label={`${rating} / 5`}
    >
      {[1, 2, 3, 4, 5].map((star) => (
        <Star
          key={star}
          className={`size-3.5 ${
            star <= rating
              ? "fill-warning text-warning"
              : "text-muted-foreground/30"
          }`}
          aria-hidden="true"
        />
      ))}
    </div>
  );
}

export function AdminReviewsManager({
  data,
  canManageReviews,
  initialSearch,
  initialRating,
  initialVisibility,
  initialProviderId,
  initialCustomerId,
  locale,
}: AdminReviewsManagerProps) {
  const t = useTranslations("AdminReviews");
  const router = useRouter();

  const [searchInput, setSearchInput] = React.useState(initialSearch);
  const [feedback, setFeedback] = React.useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [expandedComments, setExpandedComments] = React.useState<
    Record<string, boolean>
  >({});

  const [hideTarget, setHideTarget] = React.useState<AdminReviewListItem | null>(
    null,
  );
  const [unhideTarget, setUnhideTarget] =
    React.useState<AdminReviewListItem | null>(null);
  const [deleteTarget, setDeleteTarget] =
    React.useState<AdminReviewListItem | null>(null);

  React.useEffect(() => {
    setSearchInput(initialSearch);
  }, [initialSearch]);

  const distributionBars = React.useMemo(
    () => buildStarDistributionBars(data.stats),
    [data.stats],
  );

  const hasActiveFilters = Boolean(
    initialSearch ||
      initialRating !== "all" ||
      initialVisibility !== "all" ||
      initialProviderId ||
      initialCustomerId,
  );

  const navigateWithFilters = React.useCallback(
    (overrides: {
      q?: string;
      rating?: AdminReviewRatingFilter;
      visibility?: AdminReviewVisibilityFilter;
      providerId?: string;
      customerId?: string;
      page?: number;
    }) => {
      const nextQ = overrides.q !== undefined ? overrides.q : initialSearch;
      const nextRating =
        overrides.rating !== undefined ? overrides.rating : initialRating;
      const nextVisibility =
        overrides.visibility !== undefined
          ? overrides.visibility
          : initialVisibility;
      const nextProvider =
        overrides.providerId !== undefined
          ? overrides.providerId
          : initialProviderId;
      const nextCustomer =
        overrides.customerId !== undefined
          ? overrides.customerId
          : initialCustomerId;
      const nextPage = overrides.page !== undefined ? overrides.page : 1;

      const params = new URLSearchParams();
      if (nextQ.trim()) params.set("q", nextQ.trim());
      if (nextRating && nextRating !== "all") params.set("rating", nextRating);
      if (nextVisibility && nextVisibility !== "all") {
        params.set("visibility", nextVisibility);
      }
      if (nextProvider) params.set("providerId", nextProvider);
      if (nextCustomer) params.set("customerId", nextCustomer);
      if (nextPage > 1) params.set("page", String(nextPage));

      const qs = params.toString();
      const target = qs ? `/admin/reviews?${qs}` : "/admin/reviews";
      startNavigationProgress();
      router.push(target);
    },
    [
      initialCustomerId,
      initialProviderId,
      initialRating,
      initialSearch,
      initialVisibility,
      router,
    ],
  );

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    navigateWithFilters({ q: searchInput, page: 1 });
  };

  const handleClearFilters = () => {
    setSearchInput("");
    startNavigationProgress();
    router.push("/admin/reviews");
  };

  const toggleCommentExpanded = (reviewId: string) => {
    setExpandedComments((prev) => ({ ...prev, [reviewId]: !prev[reviewId] }));
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h2 className="font-heading text-xl font-bold tracking-tight text-foreground sm:text-2xl">
            {t("pageTitle")}
          </h2>
          <p className="text-xs text-muted-foreground sm:text-sm">
            {t("pageSubtitle")}
          </p>
        </div>

        {!canManageReviews && (
          <Badge
            variant="outline"
            className="w-fit gap-1.5 border-border bg-surface/70 px-3 py-1 text-xs text-muted-foreground"
          >
            <Lock className="size-3.5" aria-hidden="true" />
            <span>{t("readOnlyBadge")}</span>
          </Badge>
        )}
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <Alert
          variant={feedback.type === "error" ? "destructive" : "default"}
          className={
            feedback.type === "success"
              ? "border-success/40 bg-success-subtle/40 text-foreground"
              : undefined
          }
        >
          <CheckCircle2
            className={`size-4 ${
              feedback.type === "success"
                ? "text-success-subtle-foreground"
                : ""
            }`}
            aria-hidden="true"
          />
          <AlertDescription className="flex items-center justify-between gap-2 text-xs sm:text-sm">
            <span>{feedback.message}</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={() => setFeedback(null)}
            >
              {t("actions.dismiss")}
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {/* KPI Summary Cards & Star Distribution */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* 4 Summary Stat Cards */}
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:col-span-7">
          <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
            <CardHeader className="flex flex-row items-center justify-between gap-2 p-4 pb-1.5">
              <CardTitle className="text-xs font-medium text-muted-foreground">
                {t("stats.total")}
              </CardTitle>
              <div className="flex size-8 items-center justify-center rounded-lg bg-brand-subtle text-brand-text">
                <MessageSquareText className="size-4" aria-hidden="true" />
              </div>
            </CardHeader>
            <CardContent className="p-4 pt-0">
              <div className="font-heading font-numeric text-2xl font-bold text-foreground">
                {data.stats.total}
              </div>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {t("stats.totalHint")}
              </p>
            </CardContent>
          </Card>

          <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
            <CardHeader className="flex flex-row items-center justify-between gap-2 p-4 pb-1.5">
              <CardTitle className="text-xs font-medium text-muted-foreground">
                {t("stats.visible")}
              </CardTitle>
              <div className="flex size-8 items-center justify-center rounded-lg bg-success-subtle text-success-subtle-foreground">
                <Eye className="size-4" aria-hidden="true" />
              </div>
            </CardHeader>
            <CardContent className="p-4 pt-0">
              <div className="font-heading font-numeric text-2xl font-bold text-foreground">
                {data.stats.visible}
              </div>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {t("stats.visibleHint")}
              </p>
            </CardContent>
          </Card>

          <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
            <CardHeader className="flex flex-row items-center justify-between gap-2 p-4 pb-1.5">
              <CardTitle className="text-xs font-medium text-muted-foreground">
                {t("stats.hidden")}
              </CardTitle>
              <div className="flex size-8 items-center justify-center rounded-lg bg-warning-subtle text-warning-subtle-foreground">
                <EyeOff className="size-4" aria-hidden="true" />
              </div>
            </CardHeader>
            <CardContent className="p-4 pt-0">
              <div className="font-heading font-numeric text-2xl font-bold text-foreground">
                {data.stats.hidden}
              </div>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {t("stats.hiddenHint")}
              </p>
            </CardContent>
          </Card>

          <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
            <CardHeader className="flex flex-row items-center justify-between gap-2 p-4 pb-1.5">
              <CardTitle className="text-xs font-medium text-muted-foreground">
                {t("stats.averageVisibleRating")}
              </CardTitle>
              <div className="flex size-8 items-center justify-center rounded-lg bg-warning-subtle text-warning-subtle-foreground">
                <Star className="size-4 fill-current" aria-hidden="true" />
              </div>
            </CardHeader>
            <CardContent className="p-4 pt-0">
              <div className="flex items-baseline gap-1.5">
                <span className="font-heading font-numeric text-2xl font-bold text-foreground">
                  {data.stats.averageVisibleRating.toFixed(2)}
                </span>
                <span className="text-xs text-muted-foreground">/ 5</span>
              </div>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {t("stats.averageHint")}
              </p>
            </CardContent>
          </Card>
        </div>

        {/* Interactive 5 -> 1 Star Distribution */}
        <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs lg:col-span-5">
          <CardHeader className="p-4 pb-2">
            <CardTitle className="text-sm font-semibold text-foreground">
              {t("distribution.title")}
            </CardTitle>
            <CardDescription className="text-xs">
              {t("distribution.subtitle")}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 p-4 pt-1">
            {distributionBars.map((bar) => {
              const starKey = String(bar.star) as AdminReviewRatingFilter;
              const isSelected = initialRating === starKey;
              return (
                <button
                  key={bar.star}
                  type="button"
                  onClick={() =>
                    navigateWithFilters({
                      rating: isSelected ? "all" : starKey,
                      page: 1,
                    })
                  }
                  className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1 text-start transition-colors hover:bg-muted/60 ${
                    isSelected
                      ? "bg-brand-subtle/60 ring-1 ring-brand/40"
                      : ""
                  }`}
                >
                  <div className="flex w-12 shrink-0 items-center gap-1 font-numeric text-xs font-semibold text-foreground">
                    <span>{bar.star}</span>
                    <Star
                      className="size-3.5 fill-warning text-warning"
                      aria-hidden="true"
                    />
                  </div>
                  <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-warning transition-all duration-300"
                      style={{ width: `${bar.percentage}%` }}
                    />
                  </div>
                  <div className="flex w-20 shrink-0 items-center justify-end gap-1.5 font-numeric text-[11px] text-muted-foreground">
                    <span className="font-semibold text-foreground">
                      {bar.count}
                    </span>
                    <span>({bar.percentage}%)</span>
                  </div>
                </button>
              );
            })}
          </CardContent>
        </Card>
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

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {/* Rating Filter */}
            <Select
              value={initialRating}
              onValueChange={(val) =>
                navigateWithFilters({
                  rating: val as AdminReviewRatingFilter,
                  page: 1,
                })
              }
            >
              <SelectTrigger aria-label={t("filters.ratingLabel")}>
                <SelectValue placeholder={t("filters.ratingAll")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("filters.ratingAll")}</SelectItem>
                <SelectItem value="5">{t("filters.starsOption", { count: 5 })}</SelectItem>
                <SelectItem value="4">{t("filters.starsOption", { count: 4 })}</SelectItem>
                <SelectItem value="3">{t("filters.starsOption", { count: 3 })}</SelectItem>
                <SelectItem value="2">{t("filters.starsOption", { count: 2 })}</SelectItem>
                <SelectItem value="1">{t("filters.starsOption", { count: 1 })}</SelectItem>
              </SelectContent>
            </Select>

            {/* Visibility Filter */}
            <Select
              value={initialVisibility}
              onValueChange={(val) =>
                navigateWithFilters({
                  visibility: val as AdminReviewVisibilityFilter,
                  page: 1,
                })
              }
            >
              <SelectTrigger aria-label={t("filters.visibilityLabel")}>
                <SelectValue placeholder={t("filters.visibilityAll")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("filters.visibilityAll")}</SelectItem>
                <SelectItem value="visible">{t("status.visible")}</SelectItem>
                <SelectItem value="hidden">{t("status.hidden")}</SelectItem>
              </SelectContent>
            </Select>

            {/* Provider Filter */}
            <Select
              value={initialProviderId || "__all__"}
              onValueChange={(val) =>
                navigateWithFilters({
                  providerId: val === "__all__" ? "" : val,
                  page: 1,
                })
              }
            >
              <SelectTrigger aria-label={t("filters.providerLabel")}>
                <SelectValue placeholder={t("filters.providerAll")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">
                  {t("filters.providerAll")}
                </SelectItem>
                {data.filterOptions.providers.map((prov) => (
                  <SelectItem key={prov.id} value={prov.id}>
                    {prov.displayName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* Customer Filter */}
            <Select
              value={initialCustomerId || "__all__"}
              onValueChange={(val) =>
                navigateWithFilters({
                  customerId: val === "__all__" ? "" : val,
                  page: 1,
                })
              }
            >
              <SelectTrigger aria-label={t("filters.customerLabel")}>
                <SelectValue placeholder={t("filters.customerAll")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">
                  {t("filters.customerAll")}
                </SelectItem>
                {data.filterOptions.customers.map((cust) => (
                  <SelectItem key={cust.id} value={cust.id}>
                    {cust.fullName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      {/* Results Header */}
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

      {/* Empty State or Data Table + Mobile Cards */}
      {data.items.length === 0 ? (
        <Card className="border border-dashed border-border/90 bg-muted/15">
          <CardContent className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
            <div className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <MessageSquareText className="size-6" aria-hidden="true" />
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
          {/* Desktop Table */}
          <Card className="hidden overflow-hidden border border-border/90 shadow-xs lg:block">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-start text-xs">
                <thead>
                  <tr className="border-b border-border/80 bg-muted/40 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-3 text-start">
                      {t("table.columns.customer")}
                    </th>
                    <th className="px-4 py-3 text-start">
                      {t("table.columns.provider")}
                    </th>
                    <th className="px-4 py-3 text-start">
                      {t("table.columns.rating")}
                    </th>
                    <th className="px-4 py-3 text-start">
                      {t("table.columns.comment")}
                    </th>
                    <th className="px-4 py-3 text-start">
                      {t("table.columns.visibility")}
                    </th>
                    <th className="px-4 py-3 text-start">
                      {t("table.columns.createdAt")}
                    </th>
                    <th className="px-4 py-3 text-end">
                      {t("table.columns.actions")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {data.items.map((review) => {
                    const isLong = review.comment.length > 160;
                    const isExpanded = Boolean(expandedComments[review.id]);
                    const serviceTitle =
                      locale === "en"
                        ? review.service?.titleEn || review.service?.titleAr
                        : review.service?.titleAr || review.service?.titleEn;

                    return (
                      <tr
                        key={review.id}
                        className={`transition-colors hover:bg-muted/25 ${
                          !review.isVisible ? "bg-warning-subtle/15" : ""
                        }`}
                      >
                        {/* Customer */}
                        <td className="max-w-44 px-4 py-3.5 align-top">
                          <div className="space-y-1">
                            <Link
                              href={`/admin/users/${review.customer.id}`}
                              onClick={() => startNavigationProgress()}
                              className="inline-flex items-center gap-1 font-semibold text-foreground transition-colors hover:text-brand-text"
                            >
                              <span className="truncate">
                                {review.customer.fullName}
                              </span>
                            </Link>
                            {review.customer.email && (
                              <div className="truncate font-mono text-[11px] text-muted-foreground">
                                {review.customer.email}
                              </div>
                            )}
                            {review.customer.accountStatus === "suspended" && (
                              <Badge
                                variant="destructive"
                                className="px-1.5 py-0 text-[10px]"
                              >
                                {t("table.suspendedBadge")}
                              </Badge>
                            )}
                          </div>
                        </td>

                        {/* Provider & Live Rating */}
                        <td className="max-w-48 px-4 py-3.5 align-top">
                          <div className="space-y-1">
                            <div className="flex items-center gap-1">
                              <Link
                                href={`/admin/providers/${review.provider.id}`}
                                onClick={() => startNavigationProgress()}
                                className="truncate font-semibold text-foreground transition-colors hover:text-brand-text"
                              >
                                {review.provider.displayName}
                              </Link>
                              {review.provider.verificationStatus ===
                                "verified" && (
                                <ShieldCheck
                                  className="size-3.5 shrink-0 text-success-subtle-foreground"
                                  aria-hidden="true"
                                />
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                              <span className="font-numeric">
                                ★ {review.provider.averageRating.toFixed(1)} (
                                {review.provider.visibleReviewsCount})
                              </span>
                              {review.provider.slug && (
                                <Link
                                  href={`/providers/${review.provider.slug}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-0.5 text-brand-text hover:underline"
                                  aria-label={t("table.openPublicProfile")}
                                >
                                  <ExternalLink
                                    className="size-3"
                                    aria-hidden="true"
                                  />
                                </Link>
                              )}
                            </div>
                            {serviceTitle && (
                              <div className="truncate text-[11px] text-muted-foreground">
                                {serviceTitle}
                              </div>
                            )}
                          </div>
                        </td>

                        {/* Rating */}
                        <td className="whitespace-nowrap px-4 py-3.5 align-top">
                          <div className="space-y-1">
                            <StarRow rating={review.rating} />
                            <div className="font-numeric text-[11px] font-semibold text-foreground">
                              {review.rating} / 5
                            </div>
                          </div>
                        </td>

                        {/* Comment (Strictly Read-Only) + Moderation Details */}
                        <td className="max-w-sm px-4 py-3.5 align-top">
                          <div className="space-y-1.5">
                            <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground">
                              {isLong && !isExpanded
                                ? `${review.comment.slice(0, 160)}…`
                                : review.comment}
                            </p>
                            {isLong && (
                              <button
                                type="button"
                                onClick={() => toggleCommentExpanded(review.id)}
                                className="text-[11px] font-medium text-brand-text hover:underline"
                              >
                                {isExpanded
                                  ? t("table.showLess")
                                  : t("table.showMore")}
                              </button>
                            )}
                            {!review.isVisible && review.moderationReason && (
                              <div className="rounded-md border border-warning/35 bg-warning-subtle/35 p-2 text-[11px]">
                                <span className="font-semibold text-foreground">
                                  {t("table.moderationReasonPrefix")}:
                                </span>{" "}
                                <span className="text-muted-foreground">
                                  {review.moderationReason}
                                </span>
                                {(review.moderatedByName ||
                                  review.moderatedAt) && (
                                  <div className="mt-1 text-[10px] text-muted-foreground">
                                    {review.moderatedByName
                                      ? t("table.moderatedBy", {
                                          actor: review.moderatedByName,
                                        })
                                      : ""}
                                    {review.moderatedByName &&
                                    review.moderatedAt
                                      ? " · "
                                      : ""}
                                    {review.moderatedAt
                                      ? formatDateTime(
                                          review.moderatedAt,
                                          locale,
                                        )
                                      : ""}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        </td>

                        {/* Visibility Badge */}
                        <td className="whitespace-nowrap px-4 py-3.5 align-top">
                          <Badge
                            variant={review.isVisible ? "success" : "warning"}
                            className="gap-1 text-[11px]"
                          >
                            {review.isVisible ? (
                              <>
                                <Eye className="size-3" aria-hidden="true" />
                                <span>{t("status.visible")}</span>
                              </>
                            ) : (
                              <>
                                <EyeOff className="size-3" aria-hidden="true" />
                                <span>{t("status.hidden")}</span>
                              </>
                            )}
                          </Badge>
                        </td>

                        {/* Created At */}
                        <td className="whitespace-nowrap px-4 py-3.5 align-top font-numeric text-[11px] text-muted-foreground">
                          <div>{formatDate(review.createdAt, locale)}</div>
                          {review.serviceRequestId && (
                            <Link
                              href={`/admin/requests/${review.serviceRequestId}`}
                              onClick={() => startNavigationProgress()}
                              className="mt-1 inline-block text-[10px] text-brand-text hover:underline"
                            >
                              {t("table.viewRequest")}
                            </Link>
                          )}
                        </td>

                        {/* Moderation Actions */}
                        <td className="whitespace-nowrap px-4 py-3.5 text-end align-top">
                          {canManageReviews ? (
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {review.isVisible ? (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() => setHideTarget(review)}
                                  className="h-8 gap-1 px-2.5 text-xs"
                                >
                                  <EyeOff
                                    className="size-3.5"
                                    aria-hidden="true"
                                  />
                                  <span>{t("actions.hide")}</span>
                                </Button>
                              ) : (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() => setUnhideTarget(review)}
                                  className="h-8 gap-1 px-2.5 text-xs"
                                >
                                  <Eye
                                    className="size-3.5"
                                    aria-hidden="true"
                                  />
                                  <span>{t("actions.unhide")}</span>
                                </Button>
                              )}

                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                onClick={() => setDeleteTarget(review)}
                                aria-label={t("actions.delete")}
                                title={t("actions.delete")}
                                className="size-8 text-destructive hover:bg-destructive/10 hover:text-destructive"
                              >
                                <Trash2
                                  className="size-3.5"
                                  aria-hidden="true"
                                />
                              </Button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-muted-foreground">
                              {t("table.readOnlyCell")}
                            </span>
                          )}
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
            {data.items.map((review) => {
              const serviceTitle =
                locale === "en"
                  ? review.service?.titleEn || review.service?.titleAr
                  : review.service?.titleAr || review.service?.titleEn;

              return (
                <Card
                  key={review.id}
                  className={`border border-border/90 shadow-xs ${
                    !review.isVisible ? "bg-warning-subtle/15" : ""
                  }`}
                >
                  <CardContent className="space-y-3 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <Link
                          href={`/admin/users/${review.customer.id}`}
                          onClick={() => startNavigationProgress()}
                          className="block truncate text-sm font-semibold text-foreground hover:text-brand-text"
                        >
                          {review.customer.fullName}
                        </Link>
                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                          <Link
                            href={`/admin/providers/${review.provider.id}`}
                            onClick={() => startNavigationProgress()}
                            className="truncate font-medium text-foreground/90 hover:text-brand-text"
                          >
                            {review.provider.displayName}
                          </Link>
                          <span className="font-numeric text-[11px]">
                            (★ {review.provider.averageRating.toFixed(1)})
                          </span>
                        </div>
                        {serviceTitle && (
                          <div className="truncate text-[11px] text-muted-foreground">
                            {serviceTitle}
                          </div>
                        )}
                      </div>

                      <Badge
                        variant={review.isVisible ? "success" : "warning"}
                        className="shrink-0 gap-1 text-[11px]"
                      >
                        {review.isVisible ? (
                          <>
                            <Eye className="size-3" aria-hidden="true" />
                            <span>{t("status.visible")}</span>
                          </>
                        ) : (
                          <>
                            <EyeOff className="size-3" aria-hidden="true" />
                            <span>{t("status.hidden")}</span>
                          </>
                        )}
                      </Badge>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <StarRow rating={review.rating} />
                        <span className="font-numeric text-xs font-semibold text-foreground">
                          {review.rating} / 5
                        </span>
                      </div>
                      <span className="font-numeric text-[11px] text-muted-foreground">
                        {formatDate(review.createdAt, locale)}
                      </span>
                    </div>

                    <p className="whitespace-pre-wrap break-words rounded-lg border border-border/65 bg-surface/65 p-3 text-xs leading-relaxed text-foreground">
                      {review.comment}
                    </p>

                    {!review.isVisible && review.moderationReason && (
                      <div className="rounded-lg border border-warning/35 bg-warning-subtle/35 p-2.5 text-[11px]">
                        <div className="font-semibold text-foreground">
                          {t("table.moderationReasonPrefix")}:{" "}
                          <span className="font-normal text-muted-foreground">
                            {review.moderationReason}
                          </span>
                        </div>
                        {(review.moderatedByName || review.moderatedAt) && (
                          <div className="mt-1 text-[10px] text-muted-foreground">
                            {review.moderatedByName
                              ? t("table.moderatedBy", {
                                  actor: review.moderatedByName,
                                })
                              : ""}
                            {review.moderatedByName && review.moderatedAt
                              ? " · "
                              : ""}
                            {review.moderatedAt
                              ? formatDateTime(review.moderatedAt, locale)
                              : ""}
                          </div>
                        )}
                      </div>
                    )}

                    {canManageReviews && (
                      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                        {review.isVisible ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setHideTarget(review)}
                            className="min-h-9 gap-1.5 text-xs"
                          >
                            <EyeOff className="size-3.5" aria-hidden="true" />
                            <span>{t("actions.hide")}</span>
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setUnhideTarget(review)}
                            className="min-h-9 gap-1.5 text-xs"
                          >
                            <Eye className="size-3.5" aria-hidden="true" />
                            <span>{t("actions.unhide")}</span>
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          onClick={() => setDeleteTarget(review)}
                          className="min-h-9 gap-1.5 text-xs"
                        >
                          <Trash2 className="size-3.5" aria-hidden="true" />
                          <span>{t("actions.delete")}</span>
                        </Button>
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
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

      {/* Moderation Dialogs */}
      <HideReviewDialog
        review={hideTarget}
        open={Boolean(hideTarget)}
        onOpenChange={(open) => {
          if (!open) setHideTarget(null);
        }}
        locale={locale}
        onSuccess={(result) => {
          setFeedback({
            type: "success",
            message: t("feedback.hideSuccess", {
              rating: result.providerAverageRating.toFixed(2),
            }),
          });
          router.refresh();
        }}
      />

      <UnhideReviewDialog
        review={unhideTarget}
        open={Boolean(unhideTarget)}
        onOpenChange={(open) => {
          if (!open) setUnhideTarget(null);
        }}
        locale={locale}
        onSuccess={(result) => {
          setFeedback({
            type: "success",
            message: t("feedback.unhideSuccess", {
              rating: result.providerAverageRating.toFixed(2),
            }),
          });
          router.refresh();
        }}
      />

      <DeleteReviewDialog
        review={deleteTarget}
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        locale={locale}
        onSuccess={(result) => {
          setFeedback({
            type: "success",
            message: t("feedback.deleteSuccess", {
              rating: result.providerAverageRating.toFixed(2),
            }),
          });
          router.refresh();
        }}
      />
    </div>
  );
}
