"use client";

import * as React from "react";
import Image from "next/image";
import {
  Ban,
  Briefcase,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  FileText,
  Filter,
  FolderSync,
  Loader2,
  Lock,
  MapPin,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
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
import { formatServicePrice } from "@/features/services/utils";
import { Link, usePathname, useRouter } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import { shouldBypassImageOptimization } from "@/lib/utils/image";
import type { Locale, ServicePublicationStatus } from "@/types";
import type {
  AdminServiceListItem,
  AdminServiceListResult,
  AdminServicePricingFilter,
  AdminServiceStatusFilter,
} from "../types";
import {
  DeactivateServiceDialog,
  DeleteServiceDialog,
  ReactivateServiceDialog,
  RecategorizeServiceDialog,
} from "./service-action-dialogs";
import { ServicePreviewDialog } from "./service-preview-dialog";

const ALL_VALUE = "__all__";

export interface AdminServicesManagerProps {
  data: AdminServiceListResult;
  canManageServices: boolean;
  initialSearch: string;
  initialStatus: AdminServiceStatusFilter;
  initialCategoryId: string;
  initialSubcategoryId: string;
  initialPricingModel: AdminServicePricingFilter;
  initialCity: string;
  initialProviderId: string;
  locale: Locale;
}

function getStatusBadgeVariant(
  status: ServicePublicationStatus,
): "success" | "warning" | "secondary" {
  if (status === "published") return "success";
  if (status === "draft") return "warning";
  return "secondary";
}

function formatShortDate(dateStr: string, locale: Locale): string {
  try {
    return new Intl.DateTimeFormat(locale === "ar" ? "ar-YE" : "en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(new Date(dateStr));
  } catch {
    return dateStr;
  }
}

export function AdminServicesManager({
  data,
  canManageServices,
  initialSearch,
  initialStatus,
  initialCategoryId,
  initialSubcategoryId,
  initialPricingModel,
  initialCity,
  initialProviderId,
  locale,
}: AdminServicesManagerProps) {
  const t = useTranslations("AdminServices");
  const router = useRouter();
  const pathname = usePathname();
  const [isNavigating, startTransition] = React.useTransition();

  const [searchInput, setSearchInput] = React.useState(initialSearch);
  const [feedback, setFeedback] = React.useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  // Dialog states
  const [previewService, setPreviewService] =
    React.useState<AdminServiceListItem | null>(null);
  const [deactivateTarget, setDeactivateTarget] =
    React.useState<AdminServiceListItem | null>(null);
  const [reactivateTarget, setReactivateTarget] =
    React.useState<AdminServiceListItem | null>(null);
  const [recategorizeTarget, setRecategorizeTarget] =
    React.useState<AdminServiceListItem | null>(null);
  const [deleteTarget, setDeleteTarget] =
    React.useState<AdminServiceListItem | null>(null);

  React.useEffect(() => {
    setSearchInput(initialSearch);
  }, [initialSearch]);

  const filteredSubcategoryOptions = React.useMemo(() => {
    if (!initialCategoryId) return data.filterOptions.subcategories;
    return data.filterOptions.subcategories.filter(
      (sc) => sc.categoryId === initialCategoryId,
    );
  }, [data.filterOptions.subcategories, initialCategoryId]);

  const updateQueryParams = React.useCallback(
    (updates: Record<string, string | undefined>) => {
      const next = new URLSearchParams();
      const merged: Record<string, string | undefined> = {
        q: initialSearch || undefined,
        status: initialStatus !== "all" ? initialStatus : undefined,
        categoryId: initialCategoryId || undefined,
        subcategoryId: initialSubcategoryId || undefined,
        pricingModel:
          initialPricingModel !== "all" ? initialPricingModel : undefined,
        city: initialCity || undefined,
        providerId: initialProviderId || undefined,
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
      initialCategoryId,
      initialCity,
      initialPricingModel,
      initialProviderId,
      initialSearch,
      initialStatus,
      initialSubcategoryId,
      pathname,
      router,
    ],
  );

  const handleSearchSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    updateQueryParams({ q: searchInput.trim() || undefined, page: undefined });
  };

  const handleResetFilters = () => {
    setSearchInput("");
    startTransition(() => {
      router.push(pathname);
    });
  };

  const handleActionSuccess = (message: string) => {
    setFeedback({ type: "success", message });
    startTransition(() => {
      router.refresh();
    });
  };

  const hasActiveFilters = Boolean(
    initialSearch ||
      initialStatus !== "all" ||
      initialCategoryId ||
      initialSubcategoryId ||
      initialPricingModel !== "all" ||
      initialCity ||
      initialProviderId,
  );

  const summaryCards: Array<{
    id: string;
    label: string;
    value: number;
    statusFilter?: AdminServiceStatusFilter;
    accentClass: string;
  }> = [
    {
      id: "total",
      label: t("summary.totalServices"),
      value: data.summary.total,
      statusFilter: "all",
      accentClass: "text-foreground",
    },
    {
      id: "published",
      label: t("summary.published"),
      value: data.summary.published,
      statusFilter: "published",
      accentClass: "text-success-subtle-foreground",
    },
    {
      id: "draft",
      label: t("summary.draft"),
      value: data.summary.draft,
      statusFilter: "draft",
      accentClass: "text-warning-subtle-foreground",
    },
    {
      id: "inactive",
      label: t("summary.inactive"),
      value: data.summary.inactive,
      statusFilter: "inactive",
      accentClass: "text-muted-foreground",
    },
    {
      id: "active-requests",
      label: t("summary.withActiveRequests"),
      value: data.summary.withActiveRequests,
      accentClass: "text-primary",
    },
  ];

  const startIndex =
    data.totalCount === 0 ? 0 : (data.page - 1) * data.pageSize + 1;
  const endIndex = Math.min(data.page * data.pageSize, data.totalCount);

  return (
    <div className="space-y-6">
      {/* Page Intro */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
            {t("pageTitle")}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("pageSubtitle")}
          </p>
        </div>

        {isNavigating ? (
          <div className="inline-flex items-center gap-2 rounded-full border border-border bg-muted/60 px-3 py-1.5 text-xs font-medium text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            <span>{t("loading")}</span>
          </div>
        ) : null}
      </div>

      {/* Read-only notice for services:read without services:manage */}
      {!canManageServices ? (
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

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-5">
        {summaryCards.map((card) => {
          const isClickable = card.statusFilter !== undefined;
          const isSelected =
            card.statusFilter !== undefined &&
            initialStatus === card.statusFilter;

          return (
            <Card
              key={card.id}
              onClick={
                isClickable
                  ? () =>
                      updateQueryParams({
                        status:
                          card.statusFilter === "all"
                            ? undefined
                            : card.statusFilter,
                        page: undefined,
                      })
                  : undefined
              }
              className={cn(
                "border border-border/80 transition-colors",
                isClickable && "cursor-pointer hover:border-brand/50",
                isSelected && "border-brand bg-brand-subtle/20",
              )}
            >
              <CardHeader className="pb-1.5">
                <CardTitle className="text-xs font-medium text-muted-foreground">
                  {card.label}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className={cn("text-2xl font-bold", card.accentClass)}>
                  {card.value}
                </p>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Multi-Facet Filters Synchronized with URL SearchParams */}
      <Card className="border border-border/80">
        <CardContent className="space-y-4 p-4 sm:p-5">
          <form
            onSubmit={handleSearchSubmit}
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
            <div className="flex gap-2">
              <Button type="submit" className="gap-1.5" disabled={isNavigating}>
                <Filter className="size-4" aria-hidden="true" />
                {t("filters.searchSubmit")}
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

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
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
                <SelectItem value="published">
                  {t("statuses.published")}
                </SelectItem>
                <SelectItem value="draft">{t("statuses.draft")}</SelectItem>
                <SelectItem value="inactive">
                  {t("statuses.inactive")}
                </SelectItem>
              </SelectContent>
            </Select>

            {/* Category Filter */}
            <Select
              value={initialCategoryId || ALL_VALUE}
              onValueChange={(val) =>
                updateQueryParams({
                  categoryId: val === ALL_VALUE ? undefined : val,
                  subcategoryId: undefined,
                  page: undefined,
                })
              }
            >
              <SelectTrigger aria-label={t("filters.categoryLabel")}>
                <SelectValue placeholder={t("filters.categoryLabel")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_VALUE}>
                  {t("filters.allCategories")}
                </SelectItem>
                {data.filterOptions.categories.map((cat) => (
                  <SelectItem key={cat.id} value={cat.id}>
                    {locale === "ar" ? cat.nameAr : cat.nameEn}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* Subcategory Filter */}
            <Select
              value={initialSubcategoryId || ALL_VALUE}
              onValueChange={(val) =>
                updateQueryParams({
                  subcategoryId: val === ALL_VALUE ? undefined : val,
                  page: undefined,
                })
              }
              disabled={filteredSubcategoryOptions.length === 0}
            >
              <SelectTrigger aria-label={t("filters.subcategoryLabel")}>
                <SelectValue placeholder={t("filters.subcategoryLabel")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_VALUE}>
                  {t("filters.allSubcategories")}
                </SelectItem>
                {filteredSubcategoryOptions.map((sc) => (
                  <SelectItem key={sc.id} value={sc.id}>
                    {locale === "ar" ? sc.nameAr : sc.nameEn}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* Pricing Model Filter */}
            <Select
              value={initialPricingModel}
              onValueChange={(val) =>
                updateQueryParams({
                  pricingModel: val === "all" ? undefined : val,
                  page: undefined,
                })
              }
            >
              <SelectTrigger aria-label={t("filters.pricingModelLabel")}>
                <SelectValue placeholder={t("filters.pricingModelLabel")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">
                  {t("filters.allPricingModels")}
                </SelectItem>
                <SelectItem value="fixed">{t("pricingModels.fixed")}</SelectItem>
                <SelectItem value="starting_at">
                  {t("pricingModels.starting_at")}
                </SelectItem>
                <SelectItem value="hourly">
                  {t("pricingModels.hourly")}
                </SelectItem>
                <SelectItem value="custom_quote">
                  {t("pricingModels.custom_quote")}
                </SelectItem>
              </SelectContent>
            </Select>

            {/* City Filter */}
            <Select
              value={initialCity || ALL_VALUE}
              onValueChange={(val) =>
                updateQueryParams({
                  city: val === ALL_VALUE ? undefined : val,
                  page: undefined,
                })
              }
            >
              <SelectTrigger aria-label={t("filters.cityLabel")}>
                <SelectValue placeholder={t("filters.cityLabel")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_VALUE}>
                  {t("filters.allCities")}
                </SelectItem>
                {data.filterOptions.cities.map((cityName) => (
                  <SelectItem key={cityName} value={cityName}>
                    {cityName}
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
                {data.filterOptions.providers.map((prov) => (
                  <SelectItem key={prov.id} value={prov.id}>
                    {prov.displayName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      {/* Results Area: Empty / Mobile Cards / Desktop Table */}
      {data.items.length === 0 ? (
        <Card className="border border-dashed border-border/80">
          <CardContent className="flex flex-col items-center justify-center gap-3 py-14 text-center">
            <div className="flex size-12 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
              <Briefcase className="size-6" aria-hidden="true" />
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
            {data.items.map((service) => {
              const formattedPrice = formatServicePrice(
                service.priceAmount,
                service.currencyCode,
                service.pricingUnit,
                locale,
                service.pricingModel,
              );
              const catLabel =
                locale === "ar"
                  ? service.category.nameAr
                  : service.category.nameEn;
              const subLabel = service.subcategory
                ? locale === "ar"
                  ? service.subcategory.nameAr
                  : service.subcategory.nameEn
                : null;

              return (
                <Card
                  key={service.id}
                  className="border border-border/80 bg-card shadow-xs"
                >
                  <CardContent className="space-y-3 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <p className="font-semibold text-foreground" dir="rtl">
                          {service.titleAr}
                        </p>
                        {service.titleEn ? (
                          <p
                            className="text-xs text-muted-foreground"
                            dir="ltr"
                          >
                            {service.titleEn}
                          </p>
                        ) : null}
                      </div>
                      <Badge variant={getStatusBadgeVariant(service.status)}>
                        {t(`statuses.${service.status}`)}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      <Link
                        href={`/admin/providers/${service.provider.id}`}
                        className="font-medium text-foreground hover:text-primary hover:underline"
                      >
                        {service.provider.displayName}
                      </Link>
                      {!service.provider.isPublished ? (
                        <Badge variant="warning" className="text-[10px]">
                          {t("providerFlags.unpublished")}
                        </Badge>
                      ) : null}
                      {service.provider.accountStatus === "suspended" ? (
                        <Badge variant="destructive" className="text-[10px]">
                          {t("providerFlags.suspended")}
                        </Badge>
                      ) : null}
                    </div>

                    <div className="grid grid-cols-2 gap-2 rounded-lg bg-muted/40 p-2.5 text-xs">
                      <div>
                        <span className="text-muted-foreground">
                          {t("table.category")}:{" "}
                        </span>
                        <span className="font-medium text-foreground">
                          {catLabel}
                          {subLabel ? ` / ${subLabel}` : ""}
                        </span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">
                          {t("table.city")}:{" "}
                        </span>
                        <span className="font-medium text-foreground">
                          {service.city ?? t("table.noCity")}
                        </span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">
                          {t("table.pricing")}:{" "}
                        </span>
                        <span className="font-medium text-foreground">
                          {formattedPrice}
                        </span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">
                          {t("table.requests")}:{" "}
                        </span>
                        <span className="font-medium text-foreground">
                          {service.requestsCount}
                          {service.activeRequestsCount > 0
                            ? ` (${service.activeRequestsCount} ${t("table.activeShort")})`
                            : ""}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span>{t(`pricingModels.${service.pricingModel}`)}</span>
                      <span>{formatShortDate(service.createdAt, locale)}</span>
                    </div>

                    <div className="flex flex-wrap gap-2 pt-1">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="min-h-9 flex-1 gap-1.5"
                        onClick={() => setPreviewService(service)}
                      >
                        <Eye className="size-3.5" aria-hidden="true" />
                        {t("actions.preview")}
                      </Button>

                      {canManageServices ? (
                        <>
                          {service.status !== "inactive" ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="min-h-9 gap-1.5 text-warning-subtle-foreground"
                              onClick={() => setDeactivateTarget(service)}
                            >
                              <Ban className="size-3.5" aria-hidden="true" />
                              {t("actions.deactivate")}
                            </Button>
                          ) : null}
                          {service.status !== "published" ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="min-h-9 gap-1.5 text-success-subtle-foreground"
                              onClick={() => setReactivateTarget(service)}
                            >
                              <CheckCircle2
                                className="size-3.5"
                                aria-hidden="true"
                              />
                              {t("actions.reactivate")}
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="min-h-9 gap-1.5"
                            onClick={() => setRecategorizeTarget(service)}
                          >
                            <FolderSync
                              className="size-3.5"
                              aria-hidden="true"
                            />
                            {t("actions.recategorize")}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="min-h-9 gap-1.5 text-destructive hover:text-destructive"
                            onClick={() => setDeleteTarget(service)}
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                            {t("actions.delete")}
                          </Button>
                        </>
                      ) : null}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {/* Desktop Rich Data Table (>= lg) */}
          <Card className="hidden overflow-hidden border border-border/80 lg:block">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-xs font-semibold text-muted-foreground">
                    <th className="px-4 py-3 text-start">{t("table.service")}</th>
                    <th className="px-4 py-3 text-start">{t("table.provider")}</th>
                    <th className="px-4 py-3 text-start">{t("table.category")}</th>
                    <th className="px-4 py-3 text-start">{t("table.city")}</th>
                    <th className="px-4 py-3 text-start">{t("table.pricing")}</th>
                    <th className="px-4 py-3 text-start">{t("table.status")}</th>
                    <th className="px-4 py-3 text-start">{t("table.requests")}</th>
                    <th className="px-4 py-3 text-start">{t("table.createdAt")}</th>
                    <th className="px-4 py-3 text-end">{t("table.actions")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {data.items.map((service) => {
                    const formattedPrice = formatServicePrice(
                      service.priceAmount,
                      service.currencyCode,
                      service.pricingUnit,
                      locale,
                      service.pricingModel,
                    );
                    const catLabel =
                      locale === "ar"
                        ? service.category.nameAr
                        : service.category.nameEn;
                    const subLabel = service.subcategory
                      ? locale === "ar"
                        ? service.subcategory.nameAr
                        : service.subcategory.nameEn
                      : null;

                    return (
                      <tr
                        key={service.id}
                        className="transition-colors hover:bg-muted/30"
                      >
                        {/* Service AR + EN */}
                        <td className="max-w-[260px] px-4 py-3.5 align-top">
                          <div className="flex items-start gap-2.5">
                            {service.coverImageUrl ? (
                              <div className="relative mt-0.5 size-10 shrink-0 overflow-hidden rounded-lg border border-border/80 bg-muted">
                                <Image
                                  src={service.coverImageUrl}
                                  alt={service.titleAr}
                                  fill
                                  sizes="40px"
                                  className="object-cover"
                                  unoptimized={shouldBypassImageOptimization(
                                    service.coverImageUrl,
                                  )}
                                />
                              </div>
                            ) : (
                              <div className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-lg border border-border/70 bg-muted/60 text-muted-foreground">
                                <Briefcase className="size-4" aria-hidden="true" />
                              </div>
                            )}
                            <div className="min-w-0">
                              <p
                                className="truncate font-semibold text-foreground"
                                dir="rtl"
                              >
                                {service.titleAr}
                              </p>
                              {service.titleEn ? (
                                <p
                                  className="truncate text-xs text-muted-foreground"
                                  dir="ltr"
                                >
                                  {service.titleEn}
                                </p>
                              ) : null}
                            </div>
                          </div>
                        </td>

                        {/* Provider */}
                        <td className="px-4 py-3.5 align-top">
                          <div className="space-y-1">
                            <Link
                              href={`/admin/providers/${service.provider.id}`}
                              className="inline-flex items-center gap-1 font-medium text-foreground hover:text-primary hover:underline"
                            >
                              <span>{service.provider.displayName}</span>
                              {service.provider.verificationStatus ===
                              "verified" ? (
                                <ShieldCheck
                                  className="size-3.5 text-success-subtle-foreground"
                                  aria-hidden="true"
                                />
                              ) : null}
                            </Link>
                            <div className="flex flex-wrap gap-1">
                              {!service.provider.isPublished ? (
                                <Badge variant="warning" className="text-[10px]">
                                  {t("providerFlags.unpublished")}
                                </Badge>
                              ) : null}
                              {service.provider.accountStatus === "suspended" ||
                              !service.provider.profileIsActive ? (
                                <Badge
                                  variant="destructive"
                                  className="text-[10px]"
                                >
                                  {t("providerFlags.suspended")}
                                </Badge>
                              ) : null}
                            </div>
                          </div>
                        </td>

                        {/* Category & Subcategory */}
                        <td className="px-4 py-3.5 align-top">
                          <div className="space-y-0.5">
                            <p className="font-medium text-foreground">
                              {catLabel}
                            </p>
                            {subLabel ? (
                              <p className="text-xs text-muted-foreground">
                                {subLabel}
                              </p>
                            ) : null}
                            {!service.category.isActive ? (
                              <Badge variant="destructive" className="text-[10px]">
                                {t("table.categoryInactiveBadge")}
                              </Badge>
                            ) : null}
                          </div>
                        </td>

                        {/* City */}
                        <td className="px-4 py-3.5 align-top text-xs text-muted-foreground">
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="size-3.5 shrink-0" aria-hidden="true" />
                            {service.city ?? t("table.noCity")}
                          </span>
                        </td>

                        {/* Pricing Model & Price */}
                        <td className="px-4 py-3.5 align-top">
                          <div className="space-y-0.5">
                            <p className="font-medium text-foreground">
                              {formattedPrice}
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {t(`pricingModels.${service.pricingModel}`)}
                            </p>
                          </div>
                        </td>

                        {/* Status */}
                        <td className="px-4 py-3.5 align-top">
                          <Badge variant={getStatusBadgeVariant(service.status)}>
                            {t(`statuses.${service.status}`)}
                          </Badge>
                        </td>

                        {/* Requests Count */}
                        <td className="px-4 py-3.5 align-top">
                          <div className="inline-flex items-center gap-1.5 text-xs">
                            <FileText
                              className="size-3.5 text-muted-foreground"
                              aria-hidden="true"
                            />
                            <span className="font-semibold text-foreground">
                              {service.requestsCount}
                            </span>
                            {service.activeRequestsCount > 0 ? (
                              <Badge variant="warning" className="text-[10px]">
                                {service.activeRequestsCount}{" "}
                                {t("table.activeShort")}
                              </Badge>
                            ) : null}
                          </div>
                        </td>

                        {/* Created Date */}
                        <td className="whitespace-nowrap px-4 py-3.5 align-top text-xs text-muted-foreground">
                          {formatShortDate(service.createdAt, locale)}
                        </td>

                        {/* Admin Actions */}
                        <td className="px-4 py-3.5 align-top text-end">
                          <div className="inline-flex items-center justify-end gap-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="size-8"
                              title={t("actions.preview")}
                              aria-label={t("actions.preview")}
                              onClick={() => setPreviewService(service)}
                            >
                              <Eye className="size-4" aria-hidden="true" />
                            </Button>

                            {canManageServices ? (
                              <>
                                {service.status !== "inactive" ? (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="size-8 text-warning-subtle-foreground hover:text-warning-subtle-foreground"
                                    title={t("actions.deactivate")}
                                    aria-label={t("actions.deactivate")}
                                    onClick={() => setDeactivateTarget(service)}
                                  >
                                    <Ban className="size-4" aria-hidden="true" />
                                  </Button>
                                ) : null}

                                {service.status !== "published" ? (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="size-8 text-success-subtle-foreground hover:text-success-subtle-foreground"
                                    title={t("actions.reactivate")}
                                    aria-label={t("actions.reactivate")}
                                    onClick={() => setReactivateTarget(service)}
                                  >
                                    <CheckCircle2
                                      className="size-4"
                                      aria-hidden="true"
                                    />
                                  </Button>
                                ) : null}

                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  className="size-8"
                                  title={t("actions.recategorize")}
                                  aria-label={t("actions.recategorize")}
                                  onClick={() => setRecategorizeTarget(service)}
                                >
                                  <FolderSync
                                    className="size-4"
                                    aria-hidden="true"
                                  />
                                </Button>

                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  className="size-8 text-destructive hover:text-destructive"
                                  title={t("actions.delete")}
                                  aria-label={t("actions.delete")}
                                  onClick={() => setDeleteTarget(service)}
                                >
                                  <Trash2 className="size-4" aria-hidden="true" />
                                </Button>
                              </>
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

          {/* Pagination Bar */}
          <div className="flex flex-col items-center justify-between gap-3 rounded-xl border border-border/80 bg-card px-4 py-3 text-xs text-muted-foreground sm:flex-row">
            <p>
              {t("pagination.showingRange", {
                from: startIndex,
                to: endIndex,
                total: data.totalCount,
              })}
            </p>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={data.page <= 1 || isNavigating}
                onClick={() =>
                  updateQueryParams({
                    page: data.page - 1 <= 1 ? undefined : String(data.page - 1),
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
          </div>
        </>
      )}

      {/* Quick Preview Dialog */}
      <ServicePreviewDialog
        open={Boolean(previewService)}
        service={previewService}
        canManageServices={canManageServices}
        locale={locale}
        onOpenChange={(open) => !open && setPreviewService(null)}
        onRequestDeactivate={(svc) => setDeactivateTarget(svc)}
        onRequestReactivate={(svc) => setReactivateTarget(svc)}
        onRequestRecategorize={(svc) => setRecategorizeTarget(svc)}
        onRequestDelete={(svc) => setDeleteTarget(svc)}
      />

      {/* Sensitive Action Confirmation Dialogs */}
      <DeactivateServiceDialog
        open={Boolean(deactivateTarget)}
        service={deactivateTarget}
        locale={locale}
        onOpenChange={(open) => !open && setDeactivateTarget(null)}
        onSuccess={handleActionSuccess}
      />

      <ReactivateServiceDialog
        open={Boolean(reactivateTarget)}
        service={reactivateTarget}
        locale={locale}
        onOpenChange={(open) => !open && setReactivateTarget(null)}
        onSuccess={handleActionSuccess}
      />

      <RecategorizeServiceDialog
        open={Boolean(recategorizeTarget)}
        service={recategorizeTarget}
        categories={data.filterOptions.categories}
        subcategories={data.filterOptions.subcategories}
        locale={locale}
        onOpenChange={(open) => !open && setRecategorizeTarget(null)}
        onSuccess={handleActionSuccess}
      />

      <DeleteServiceDialog
        open={Boolean(deleteTarget)}
        service={deleteTarget}
        locale={locale}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        onSuccess={handleActionSuccess}
      />
    </div>
  );
}
