"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import {
  ArrowDown,
  ArrowRightLeft,
  ArrowUp,
  Briefcase,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Edit3,
  ExternalLink,
  FolderTree,
  Layers,
  Loader2,
  Lock,
  PauseCircle,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { CategoryIcon } from "@/features/categories/components/category-icon";
import { ROUTES } from "@/lib/constants";
import { Link, usePathname, useRouter } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type {
  AdminCategoriesOverviewData,
  AdminCategoryRecord,
  CategoryStatusFilter,
  Locale,
} from "@/types";
import {
  swapAdminCategoryOrderAction,
  toggleCategoryActiveStatusAction,
} from "../actions/category-actions";

const CategoryForm = dynamic(
  () => import("./category-form").then((mod) => mod.CategoryForm),
  { ssr: false },
);

const CategoryDeleteReassignDialog = dynamic(
  () =>
    import("./category-delete-reassign-dialog").then(
      (mod) => mod.CategoryDeleteReassignDialog,
    ),
  { ssr: false },
);

const SubcategoryManager = dynamic(
  () => import("./subcategory-manager").then((mod) => mod.SubcategoryManager),
  {
    ssr: false,
    loading: () => (
      <div className="space-y-2 rounded-lg border border-border/70 bg-background/60 p-3">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-10 w-full" />
      </div>
    ),
  },
);

export interface CategoryTableProps {
  initialData: AdminCategoriesOverviewData;
  canManageCategories?: boolean;
  initialSearch?: string;
  initialStatus?: CategoryStatusFilter;
  locale: Locale;
}

/**
 * Administrative Categories & Subcategories Management Workspace.
 * Renders real platform taxonomy data with bilingual support, URL-synced search
 * and status filtering, create/edit modals, inline activation toggles, atomic
 * order controls, public preview links, expandable subcategory management,
 * and safe service/provider reassignment.
 */
export function CategoryTable({
  initialData,
  canManageCategories = true,
  initialSearch = "",
  initialStatus = "all",
  locale,
}: CategoryTableProps) {
  const t = useTranslations("AdminCategories");
  const router = useRouter();
  const pathname = usePathname();

  const [searchQuery, setSearchQuery] = React.useState(initialSearch);
  const [statusFilter, setStatusFilter] =
    React.useState<CategoryStatusFilter>(initialStatus);
  const lastSyncedUrlRef = React.useRef<string>("");

  React.useEffect(() => {
    setSearchQuery(initialSearch);
  }, [initialSearch]);

  React.useEffect(() => {
    setStatusFilter(initialStatus);
  }, [initialStatus]);

  const syncFiltersToUrl = React.useCallback(
    (nextQuery: string, nextStatus: CategoryStatusFilter) => {
      const params = new URLSearchParams();
      const trimmed = nextQuery.trim();
      if (trimmed) params.set("q", trimmed);
      if (nextStatus !== "all") params.set("status", nextStatus);
      const queryString = params.toString();
      const targetUrl = queryString ? `${pathname}?${queryString}` : pathname;
      if (lastSyncedUrlRef.current === targetUrl) return;
      lastSyncedUrlRef.current = targetUrl;
      router.replace(targetUrl, { scroll: false });
    },
    [pathname, router],
  );

  React.useEffect(() => {
    const initialParams = new URLSearchParams();
    if (initialSearch.trim()) initialParams.set("q", initialSearch.trim());
    if (initialStatus !== "all") initialParams.set("status", initialStatus);
    const initialQs = initialParams.toString();
    lastSyncedUrlRef.current = initialQs
      ? `${pathname}?${initialQs}`
      : pathname;
  }, [initialSearch, initialStatus, pathname]);

  React.useEffect(() => {
    const timeout = window.setTimeout(() => {
      syncFiltersToUrl(searchQuery, statusFilter);
    }, 250);
    return () => window.clearTimeout(timeout);
  }, [searchQuery, statusFilter, syncFiltersToUrl]);

  const [expandedIds, setExpandedIds] = React.useState<Set<string>>(() => {
    const initial = new Set<string>();
    for (const cat of initialData.categories) {
      if (cat.isActive && cat.subcategories.length > 0) {
        initial.add(cat.id);
      }
    }
    return initial;
  });

  const [formOpen, setFormOpen] = React.useState(false);
  const [formMode, setFormMode] = React.useState<"create" | "edit">("create");
  const [editingCategory, setEditingCategory] =
    React.useState<AdminCategoryRecord | null>(null);

  const [dialogState, setDialogState] = React.useState<{
    open: boolean;
    intent: "delete" | "reassign";
    category: AdminCategoryRecord | null;
  }>({
    open: false,
    intent: "delete",
    category: null,
  });

  const [togglingCategoryId, setTogglingCategoryId] = React.useState<
    string | null
  >(null);
  const [reorderingCategoryId, setReorderingCategoryId] = React.useState<
    string | null
  >(null);
  const [feedback, setFeedback] = React.useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredCategories = React.useMemo(() => {
    return initialData.categories.filter((cat) => {
      if (statusFilter === "active" && !cat.isActive) return false;
      if (statusFilter === "inactive" && cat.isActive) return false;

      if (!normalizedQuery) return true;

      const catMatches =
        cat.nameAr.toLowerCase().includes(normalizedQuery) ||
        cat.nameEn.toLowerCase().includes(normalizedQuery) ||
        cat.slug.toLowerCase().includes(normalizedQuery) ||
        (cat.descriptionAr?.toLowerCase().includes(normalizedQuery) ?? false) ||
        (cat.descriptionEn?.toLowerCase().includes(normalizedQuery) ?? false);

      const subMatches = cat.subcategories.some(
        (sub) =>
          sub.nameAr.toLowerCase().includes(normalizedQuery) ||
          sub.nameEn.toLowerCase().includes(normalizedQuery) ||
          sub.slug.toLowerCase().includes(normalizedQuery) ||
          (sub.descriptionAr?.toLowerCase().includes(normalizedQuery) ??
            false) ||
          (sub.descriptionEn?.toLowerCase().includes(normalizedQuery) ?? false),
      );

      return catMatches || subMatches;
    });
  }, [initialData.categories, normalizedQuery, statusFilter]);

  const nextCategorySortOrder = React.useMemo(() => {
    const maxOrder = initialData.categories.reduce(
      (max, c) => Math.max(max, c.sortOrder),
      0,
    );
    return maxOrder + 1;
  }, [initialData.categories]);

  const hasActiveFilters =
    Boolean(normalizedQuery) || statusFilter !== "all";

  const toggleExpand = (categoryId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(categoryId)) {
        next.delete(categoryId);
      } else {
        next.add(categoryId);
      }
      return next;
    });
  };

  const handleExpandAll = () => {
    setExpandedIds(new Set(filteredCategories.map((c) => c.id)));
  };

  const handleCollapseAll = () => {
    setExpandedIds(new Set());
  };

  const handleOpenCreateCategory = () => {
    setEditingCategory(null);
    setFormMode("create");
    setFormOpen(true);
  };

  const handleOpenEditCategory = (cat: AdminCategoryRecord) => {
    setEditingCategory(cat);
    setFormMode("edit");
    setFormOpen(true);
  };

  const handleToggleCategoryStatus = async (
    cat: AdminCategoryRecord,
    nextActive: boolean,
  ) => {
    if (togglingCategoryId) return;
    setTogglingCategoryId(cat.id);
    setFeedback(null);

    try {
      const res = await toggleCategoryActiveStatusAction(
        { categoryId: cat.id, isActive: nextActive },
        locale,
      );
      if (!res.success) {
        setFeedback({ type: "error", message: res.error.message });
        return;
      }
      setFeedback({
        type: "success",
        message: nextActive
          ? t("feedback.categoryActivated")
          : t("feedback.categoryDeactivated"),
      });
      router.refresh();
    } catch {
      setFeedback({ type: "error", message: t("feedback.genericError") });
    } finally {
      setTogglingCategoryId(null);
    }
  };

  const handleStatusFilterChange = (nextStatus: CategoryStatusFilter) => {
    setStatusFilter(nextStatus);
    syncFiltersToUrl(searchQuery, nextStatus);
  };

  const handleResetFilters = () => {
    setSearchQuery("");
    setStatusFilter("all");
    syncFiltersToUrl("", "all");
  };

  const handleReorderCategory = async (
    currentIndex: number,
    direction: "up" | "down",
  ) => {
    if (!canManageCategories || hasActiveFilters || reorderingCategoryId) {
      return;
    }

    const targetIndex = direction === "up" ? currentIndex - 1 : currentIndex + 1;
    const currentCategory = filteredCategories[currentIndex];
    const adjacentCategory = filteredCategories[targetIndex];
    if (!currentCategory || !adjacentCategory) return;

    setReorderingCategoryId(currentCategory.id);
    setFeedback(null);

    try {
      const res = await swapAdminCategoryOrderAction(
        {
          firstCategoryId: currentCategory.id,
          secondCategoryId: adjacentCategory.id,
        },
        locale,
      );
      if (!res.success) {
        setFeedback({ type: "error", message: res.error.message });
        return;
      }
      setFeedback({
        type: "success",
        message: t("feedback.orderUpdated"),
      });
      router.refresh();
    } catch {
      setFeedback({ type: "error", message: t("feedback.orderUpdateError") });
    } finally {
      setReorderingCategoryId(null);
    }
  };

  const stats = initialData.stats;
  const statCards = [
    {
      id: "total",
      label: t("summary.totalCategories"),
      value: stats.totalCategories,
      icon: FolderTree,
      tone: "bg-primary-subtle text-primary",
    },
    {
      id: "active",
      label: t("summary.activeCategories"),
      value: stats.activeCategories,
      icon: CheckCircle2,
      tone: "bg-success-subtle text-success-subtle-foreground",
    },
    {
      id: "inactive",
      label: t("summary.inactiveCategories"),
      value: stats.inactiveCategories,
      icon: PauseCircle,
      tone: "bg-warning-subtle text-warning-subtle-foreground",
    },
    {
      id: "subcategories",
      label: t("summary.totalSubcategories"),
      value: stats.totalSubcategories,
      icon: Layers,
      tone: "bg-info-subtle text-info-subtle-foreground",
    },
    {
      id: "services",
      label: t("summary.linkedServices"),
      value: stats.totalLinkedServices,
      icon: Briefcase,
      tone: "bg-brand-subtle text-brand-text",
    },
  ];

  const statusTabs: Array<{
    value: CategoryStatusFilter;
    label: string;
    count: number;
  }> = [
    {
      value: "all",
      label: t("filters.statusAll"),
      count: stats.totalCategories,
    },
    {
      value: "active",
      label: t("filters.statusActive"),
      count: stats.activeCategories,
    },
    {
      value: "inactive",
      label: t("filters.statusInactive"),
      count: stats.inactiveCategories,
    },
  ];

  const numberLocale = locale === "ar" ? "ar-YE" : "en-US";

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-heading text-xl font-bold tracking-tight text-foreground sm:text-2xl">
            {t("pageTitle")}
          </h2>
          <p className="text-xs text-muted-foreground sm:text-sm">
            {t("pageSubtitle")}
          </p>
        </div>

        {canManageCategories && (
          <Button
            type="button"
            onClick={handleOpenCreateCategory}
            className="min-h-11 w-full gap-1.5 sm:min-h-10 sm:w-auto sm:self-auto"
          >
            <Plus className="size-4" />
            <span>{t("actions.createCategory")}</span>
          </Button>
        )}
      </div>

      {/* Read-Only Permission Notice */}
      {!canManageCategories && (
        <Alert className="border-border bg-muted/50">
          <Lock className="size-4 text-muted-foreground" aria-hidden="true" />
          <AlertTitle className="text-sm font-semibold">
            {t("readOnly.title")}
          </AlertTitle>
          <AlertDescription className="text-xs leading-relaxed">
            {t("readOnly.description")}
          </AlertDescription>
        </Alert>
      )}

      {/* Feedback Banner */}
      {feedback && (
        <Alert
          variant={feedback.type === "error" ? "destructive" : "success"}
          className="flex items-start justify-between gap-3"
        >
          <div className="space-y-0.5">
            <AlertTitle className="text-sm">
              {feedback.type === "error"
                ? t("feedback.errorBannerTitle")
                : t("feedback.successBannerTitle")}
            </AlertTitle>
            <AlertDescription className="text-xs">
              {feedback.message}
            </AlertDescription>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => setFeedback(null)}
            className="size-8 shrink-0"
            aria-label={t("actions.dismissFeedback")}
          >
            <X className="size-3.5" />
          </Button>
        </Alert>
      )}

      {/* Summary Stats */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-5 animate-in fade-in duration-200 motion-reduce:animate-none">
        {statCards.map((stat, idx) => {
          const Icon = stat.icon;
          const isOddLastCard =
            statCards.length % 2 === 1 && idx === statCards.length - 1;
          return (
            <div
              key={stat.id}
              className={cn(isOddLastCard && "col-span-2 lg:col-span-1")}
            >
              <Card className="h-full border border-border/90 bg-emerald-card-gradient shadow-xs transition-colors duration-150 hover:border-brand/30">
                <CardHeader className="flex flex-row items-center justify-between gap-2 p-3.5 pb-1.5 sm:p-6 sm:pb-2">
                  <CardTitle className="text-xs font-medium text-muted-foreground">
                    {stat.label}
                  </CardTitle>
                  <div
                    className={cn(
                      "flex size-8 shrink-0 items-center justify-center rounded-lg",
                      stat.tone,
                    )}
                  >
                    <Icon className="size-4" />
                  </div>
                </CardHeader>
                <CardContent className="p-3.5 pt-0 sm:p-6 sm:pt-0">
                  <div className="font-heading font-numeric text-xl font-bold text-foreground sm:text-2xl">
                    {stat.value.toLocaleString(numberLocale)}
                  </div>
                </CardContent>
              </Card>
            </div>
          );
        })}
      </div>

      {/* Search & Filters Toolbar */}
      <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
        <CardContent className="space-y-4 p-4 sm:p-5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t("filters.searchPlaceholder")}
                aria-label={t("filters.searchLabel")}
                className="min-h-11 ps-9 sm:min-h-10"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleExpandAll}
                className="min-h-11 h-auto flex-1 py-2 text-xs sm:flex-none md:min-h-9 md:h-9 md:py-0"
              >
                {t("filters.expandAll")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleCollapseAll}
                className="min-h-11 h-auto flex-1 py-2 text-xs sm:flex-none md:min-h-9 md:h-9 md:py-0"
              >
                {t("filters.collapseAll")}
              </Button>

              {hasActiveFilters && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleResetFilters}
                  className="min-h-11 h-auto gap-1.5 py-2 text-xs text-muted-foreground md:min-h-9 md:h-9 md:py-0"
                >
                  <RotateCcw className="size-3.5" />
                  <span>{t("filters.resetButton")}</span>
                </Button>
              )}
            </div>
          </div>

          {/* Status Filter Tabs */}
          <div className="flex flex-wrap items-center gap-2 border-t border-border/65 pt-3">
            <span className="text-xs font-medium text-muted-foreground">
              {t("filters.statusLabel")}:
            </span>
            {statusTabs.map((tab) => {
              const isSelected = statusFilter === tab.value;
              return (
                <Button
                  key={tab.value}
                  type="button"
                  variant={isSelected ? "default" : "outline"}
                  size="sm"
                  onClick={() => handleStatusFilterChange(tab.value)}
                  className={cn(
                    "min-h-11 h-auto gap-1.5 py-2 text-xs transition-colors duration-150 md:min-h-8 md:h-8 md:py-0",
                    isSelected && "ring-1 ring-brand/35",
                  )}
                >
                  <span>{tab.label}</span>
                  <span
                    className={cn(
                      "font-numeric rounded px-1.5 py-0.5 text-[10px]",
                      isSelected
                        ? "bg-primary-foreground/20 text-primary-foreground"
                        : "bg-surface-subtle text-muted-foreground",
                    )}
                  >
                    {tab.count}
                  </span>
                </Button>
              );
            })}

            <span className="font-numeric ms-auto text-xs text-muted-foreground">
              {t("filters.resultsCount", { count: filteredCategories.length })}
            </span>
          </div>
        </CardContent>
      </Card>

      {/* State-Transitioned Empty State / Category Table & Cards */}
      <div
        key={filteredCategories.length === 0 ? "empty" : `list:${statusFilter}`}
        className="animate-in fade-in duration-150 motion-reduce:animate-none"
      >
        {filteredCategories.length === 0 ? (
          <Card className="border-dashed border-border/80 bg-emerald-card-gradient shadow-xs">
            <CardContent className="flex flex-col items-center justify-center py-14 text-center">
              <div className="mb-3 flex size-12 items-center justify-center rounded-full border border-brand/25 bg-brand-subtle text-brand-text">
                <FolderTree className="size-6" />
              </div>
              <h3 className="text-base font-semibold text-foreground">
                {t("empty.title")}
              </h3>
              <p className="mt-1 max-w-md text-xs text-muted-foreground">
                {hasActiveFilters
                  ? t("empty.filteredDescription")
                  : t("empty.defaultDescription")}
              </p>
              {hasActiveFilters ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleResetFilters}
                  className="mt-4 gap-1.5"
                >
                  <RotateCcw className="size-3.5" />
                  <span>{t("filters.resetButton")}</span>
                </Button>
              ) : canManageCategories ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={handleOpenCreateCategory}
                  className="mt-4 gap-1.5"
                >
                  <Plus className="size-3.5" />
                  <span>{t("actions.createCategory")}</span>
                </Button>
              ) : null}
            </CardContent>
          </Card>
        ) : (
          <>
            {/* Desktop Table View */}
            <Card className="hidden overflow-hidden border border-border/90 bg-emerald-card-gradient shadow-xs md:block">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-start text-sm">
                  <thead>
                    <tr className="border-b border-border/80 bg-surface/80 text-xs font-semibold text-muted-foreground">
                      <th className="px-4 py-3 text-start">
                        {t("table.category")}
                      </th>
                      <th className="px-4 py-3 text-start">
                        {t("table.subcategories")}
                      </th>
                      <th className="px-4 py-3 text-start">
                        {t("table.relationships")}
                      </th>
                      <th className="px-4 py-3 text-start">
                        {t("table.status")}
                      </th>
                      <th className="px-4 py-3 text-end">
                        {t("table.actions")}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/65">
                    {filteredCategories.map((cat, index) => {
                      const primaryName =
                        locale === "ar" ? cat.nameAr : cat.nameEn;
                      const secondaryName =
                        locale === "ar" ? cat.nameEn : cat.nameAr;
                      const localizedDesc =
                        locale === "ar"
                          ? cat.descriptionAr || cat.descriptionEn
                          : cat.descriptionEn || cat.descriptionAr;
                      const isExpanded =
                        Boolean(normalizedQuery) || expandedIds.has(cat.id);
                      const isToggling = togglingCategoryId === cat.id;
                      const isReordering = reorderingCategoryId === cat.id;
                      const canReorderRow =
                        canManageCategories &&
                        !hasActiveFilters &&
                        filteredCategories.length > 1;

                      return (
                        <React.Fragment key={cat.id}>
                          <tr
                            className={cn(
                              "transition-colors duration-150 hover:bg-surface/65",
                              !cat.isActive && "bg-surface/35 opacity-85",
                            )}
                          >
                            {/* Category Bilingual Identity */}
                            <td className="px-4 py-4 align-top">
                              <div className="flex items-start gap-3">
                                <div className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-lg border border-brand/25 bg-brand-subtle text-brand-text">
                                  <CategoryIcon
                                    iconName={cat.iconName}
                                    className="size-5"
                                  />
                                </div>
                                <div className="min-w-0 max-w-md space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-semibold text-foreground">
                                      {primaryName}
                                    </span>
                                    <Badge
                                      variant="outline"
                                      className="px-1.5 py-0 font-mono text-[10px]"
                                    >
                                      #{cat.sortOrder}
                                    </Badge>
                                  </div>
                                  <p
                                    dir={locale === "ar" ? "ltr" : "rtl"}
                                    className="text-start text-xs text-muted-foreground"
                                  >
                                    {secondaryName}
                                  </p>
                                  <p
                                    dir="ltr"
                                    className="text-start font-mono text-[11px] text-muted-foreground"
                                  >
                                    /{cat.slug}
                                  </p>
                                  {localizedDesc && (
                                    <p className="line-clamp-2 pt-0.5 text-xs leading-relaxed text-muted-foreground">
                                      {localizedDesc}
                                    </p>
                                  )}
                                </div>
                              </div>
                            </td>

                            {/* Subcategories Toggle */}
                            <td className="px-4 py-4 align-top">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => toggleExpand(cat.id)}
                                className="h-8 gap-1.5 text-xs"
                              >
                                <Layers className="size-3.5 text-brand-text" />
                                <span>
                                  {t("table.subcategoriesCount", {
                                    count: cat.subcategories.length,
                                  })}
                                </span>
                                {isExpanded ? (
                                  <ChevronUp className="size-3.5 text-muted-foreground" />
                                ) : (
                                  <ChevronDown className="size-3.5 text-muted-foreground" />
                                )}
                              </Button>
                            </td>

                            {/* Service & Provider Relationships */}
                            <td className="px-4 py-4 align-top">
                              <div className="flex flex-col gap-1.5">
                                <Badge
                                  variant="secondary"
                                  className="font-numeric w-fit gap-1 text-[11px] font-normal"
                                >
                                  <Briefcase className="size-3" />
                                  <span>
                                    {t("table.servicesCount", {
                                      count: cat.servicesCount,
                                    })}
                                  </span>
                                </Badge>
                                <Badge
                                  variant="outline"
                                  className="font-numeric w-fit gap-1 text-[11px] font-normal"
                                >
                                  <Users className="size-3" />
                                  <span>
                                    {t("table.providersCount", {
                                      count: cat.providersCount,
                                    })}
                                  </span>
                                </Badge>
                              </div>
                            </td>

                            {/* Activation Toggle */}
                            <td className="px-4 py-4 align-top">
                              <div className="flex items-center gap-2.5">
                                <Switch
                                  checked={cat.isActive}
                                  onCheckedChange={(checked) =>
                                    handleToggleCategoryStatus(cat, checked)
                                  }
                                  disabled={
                                    !canManageCategories ||
                                    Boolean(togglingCategoryId)
                                  }
                                  aria-label={`${primaryName} — ${t("table.status")}`}
                                />
                                {cat.isActive ? (
                                  <Badge variant="success">
                                    <CheckCircle2 className="size-3" />
                                    <span>{t("status.active")}</span>
                                  </Badge>
                                ) : (
                                  <Badge variant="secondary">
                                    <PauseCircle className="size-3" />
                                    <span>{t("status.inactive")}</span>
                                  </Badge>
                                )}
                                {isToggling && (
                                  <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
                                )}
                              </div>
                            </td>

                            {/* Actions */}
                            <td className="px-4 py-4 align-top">
                              <div className="flex items-center justify-end gap-1.5">
                                {cat.isActive && (
                                  <Button
                                    asChild
                                    variant="ghost"
                                    size="icon-sm"
                                    title={t("actions.previewPublic")}
                                  >
                                    <Link
                                      href={`${ROUTES.categories}/${cat.slug}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      aria-label={`${t("actions.previewPublic")} ${primaryName}`}
                                    >
                                      <ExternalLink className="size-3.5" />
                                    </Link>
                                  </Button>
                                )}

                                {canReorderRow && (
                                  <div className="flex items-center gap-0.5">
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="icon-sm"
                                      disabled={
                                        index === 0 ||
                                        Boolean(reorderingCategoryId)
                                      }
                                      onClick={() =>
                                        handleReorderCategory(index, "up")
                                      }
                                      title={t("actions.moveUp")}
                                      aria-label={`${t("actions.moveUp")} ${primaryName}`}
                                    >
                                      {isReordering ? (
                                        <Loader2 className="size-3.5 animate-spin" />
                                      ) : (
                                        <ArrowUp className="size-3.5" />
                                      )}
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="icon-sm"
                                      disabled={
                                        index ===
                                          filteredCategories.length - 1 ||
                                        Boolean(reorderingCategoryId)
                                      }
                                      onClick={() =>
                                        handleReorderCategory(index, "down")
                                      }
                                      title={t("actions.moveDown")}
                                      aria-label={`${t("actions.moveDown")} ${primaryName}`}
                                    >
                                      <ArrowDown className="size-3.5" />
                                    </Button>
                                  </div>
                                )}

                                {canManageCategories ? (
                                  <>
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      onClick={() =>
                                        handleOpenEditCategory(cat)
                                      }
                                      className="gap-1.5"
                                    >
                                      <Edit3 className="size-3.5" />
                                      <span>{t("actions.editCategory")}</span>
                                    </Button>

                                    {(cat.servicesCount > 0 ||
                                      cat.providersCount > 0) && (
                                      <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={() =>
                                          setDialogState({
                                            open: true,
                                            intent: "reassign",
                                            category: cat,
                                          })
                                        }
                                        title={t("actions.reassignServices")}
                                        className="gap-1.5"
                                      >
                                        <ArrowRightLeft className="size-3.5" />
                                        <span>
                                          {t("actions.reassignShort")}
                                        </span>
                                      </Button>
                                    )}

                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="icon-sm"
                                      onClick={() =>
                                        setDialogState({
                                          open: true,
                                          intent: "delete",
                                          category: cat,
                                        })
                                      }
                                      aria-label={`${t("actions.deleteCategory")} ${primaryName}`}
                                      className="border-destructive/35 bg-destructive-subtle/60 text-destructive-subtle-foreground hover:border-destructive/60 hover:bg-destructive-subtle hover:text-destructive-subtle-foreground"
                                    >
                                      <Trash2 className="size-4" />
                                    </Button>
                                  </>
                                ) : !cat.isActive ? (
                                  <span className="block text-end text-xs text-muted-foreground">
                                    —
                                  </span>
                                ) : null}
                              </div>
                            </td>
                          </tr>

                          {isExpanded && (
                            <tr className="bg-surface/40">
                              <td colSpan={5} className="px-4 pb-5 pt-2">
                                <SubcategoryManager
                                  category={cat}
                                  allCategories={initialData.categories}
                                  canManageCategories={canManageCategories}
                                  locale={locale}
                                  onFeedback={setFeedback}
                                />
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>

            {/* Mobile Card View */}
            <div className="space-y-4 md:hidden">
              {filteredCategories.map((cat, index) => {
                const primaryName = locale === "ar" ? cat.nameAr : cat.nameEn;
                const secondaryName = locale === "ar" ? cat.nameEn : cat.nameAr;
                const localizedDesc =
                  locale === "ar"
                    ? cat.descriptionAr || cat.descriptionEn
                    : cat.descriptionEn || cat.descriptionAr;
                const isExpanded =
                  Boolean(normalizedQuery) || expandedIds.has(cat.id);
                const isReordering = reorderingCategoryId === cat.id;
                const canReorderRow =
                  canManageCategories &&
                  !hasActiveFilters &&
                  filteredCategories.length > 1;

                return (
                  <Card
                    key={cat.id}
                    className={cn(
                      "overflow-hidden border border-border/90 bg-emerald-card-gradient shadow-xs",
                      !cat.isActive && "opacity-90",
                    )}
                  >
                    <CardContent className="space-y-4 p-4">
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex min-w-0 flex-1 items-start gap-3">
                          <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-brand/25 bg-brand-subtle text-brand-text">
                            <CategoryIcon
                              iconName={cat.iconName}
                              className="size-5"
                            />
                          </div>
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <h3 className="break-words font-semibold text-foreground">
                                {primaryName}
                              </h3>
                              <Badge
                                variant="outline"
                                className="px-1.5 py-0 font-mono text-[10px]"
                              >
                                #{cat.sortOrder}
                              </Badge>
                            </div>
                            <p
                              dir={locale === "ar" ? "ltr" : "rtl"}
                              className="truncate text-start text-xs text-muted-foreground"
                            >
                              {secondaryName}
                            </p>
                            <p
                              dir="ltr"
                              className="truncate text-start font-mono text-[11px] text-muted-foreground"
                            >
                              /{cat.slug}
                            </p>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          {cat.isActive ? (
                            <Badge variant="success">{t("status.active")}</Badge>
                          ) : (
                            <Badge variant="secondary">
                              {t("status.inactive")}
                            </Badge>
                          )}
                          <Switch
                            checked={cat.isActive}
                            onCheckedChange={(checked) =>
                              handleToggleCategoryStatus(cat, checked)
                            }
                            disabled={
                              !canManageCategories ||
                              Boolean(togglingCategoryId)
                            }
                            aria-label={`${primaryName} — ${t("table.status")}`}
                          />
                        </div>
                      </div>

                      {localizedDesc && (
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          {localizedDesc}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="secondary" className="font-numeric gap-1 text-xs">
                          <Briefcase className="size-3" />
                          <span>
                            {t("table.servicesCount", {
                              count: cat.servicesCount,
                            })}
                          </span>
                        </Badge>
                        <Badge variant="outline" className="font-numeric gap-1 text-xs">
                          <Users className="size-3" />
                          <span>
                            {t("table.providersCount", {
                              count: cat.providersCount,
                            })}
                          </span>
                        </Badge>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => toggleExpand(cat.id)}
                          className="ms-auto min-h-11 h-auto gap-1.5 py-2 text-xs"
                        >
                          <Layers className="size-3.5" />
                          <span>
                            {t("table.subcategoriesCount", {
                              count: cat.subcategories.length,
                            })}
                          </span>
                          {isExpanded ? (
                            <ChevronUp className="size-3.5" />
                          ) : (
                            <ChevronDown className="size-3.5" />
                          )}
                        </Button>
                      </div>

                      {(canManageCategories || cat.isActive) && (
                        <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-3">
                          {cat.isActive && (
                            <Button
                              asChild
                              variant="outline"
                              size="sm"
                              className="min-h-11 gap-1.5"
                            >
                              <Link
                                href={`${ROUTES.categories}/${cat.slug}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`${t("actions.previewPublic")} ${primaryName}`}
                              >
                                <ExternalLink className="size-3.5" />
                                <span>{t("actions.previewPublic")}</span>
                              </Link>
                            </Button>
                          )}

                          {canReorderRow && (
                            <>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={
                                  index === 0 || Boolean(reorderingCategoryId)
                                }
                                onClick={() =>
                                  handleReorderCategory(index, "up")
                                }
                                aria-label={`${t("actions.moveUp")} ${primaryName}`}
                                className="min-h-11 min-w-11 px-3"
                              >
                                {isReordering ? (
                                  <Loader2 className="size-4 animate-spin" />
                                ) : (
                                  <ArrowUp className="size-4" />
                                )}
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={
                                  index === filteredCategories.length - 1 ||
                                  Boolean(reorderingCategoryId)
                                }
                                onClick={() =>
                                  handleReorderCategory(index, "down")
                                }
                                aria-label={`${t("actions.moveDown")} ${primaryName}`}
                                className="min-h-11 min-w-11 px-3"
                              >
                                <ArrowDown className="size-4" />
                              </Button>
                            </>
                          )}

                          {canManageCategories && (
                            <>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => handleOpenEditCategory(cat)}
                                className="min-h-11 flex-1 gap-1.5"
                              >
                                <Edit3 className="size-3.5" />
                                <span>{t("actions.editCategory")}</span>
                              </Button>

                              {(cat.servicesCount > 0 ||
                                cat.providersCount > 0) && (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() =>
                                    setDialogState({
                                      open: true,
                                      intent: "reassign",
                                      category: cat,
                                    })
                                  }
                                  className="min-h-11 gap-1.5"
                                >
                                  <ArrowRightLeft className="size-3.5" />
                                  <span>{t("actions.reassignShort")}</span>
                                </Button>
                              )}

                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() =>
                                  setDialogState({
                                    open: true,
                                    intent: "delete",
                                    category: cat,
                                  })
                                }
                                aria-label={`${t("actions.deleteCategory")} ${primaryName}`}
                                className="min-h-11 min-w-11 shrink-0 border-destructive/35 bg-destructive-subtle/60 px-3 text-destructive-subtle-foreground hover:border-destructive/60 hover:bg-destructive-subtle hover:text-destructive-subtle-foreground"
                              >
                                <Trash2 className="size-4" />
                              </Button>
                            </>
                          )}
                        </div>
                      )}

                      {isExpanded && (
                        <SubcategoryManager
                          category={cat}
                          allCategories={initialData.categories}
                          canManageCategories={canManageCategories}
                          locale={locale}
                          onFeedback={setFeedback}
                        />
                      )}
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Create / Edit Category Modal (lazy-loaded on open) */}
      {formOpen && (
        <CategoryForm
          open={formOpen}
          onOpenChange={setFormOpen}
          mode={formMode}
          initialCategory={editingCategory}
          suggestedSortOrder={nextCategorySortOrder}
          locale={locale}
          onCompleted={(msg) => setFeedback({ type: "success", message: msg })}
        />
      )}

      {/* Safe Delete / Reassign Services Modal (lazy-loaded on open) */}
      {dialogState.open && dialogState.category && (
        <CategoryDeleteReassignDialog
          open={dialogState.open}
          onOpenChange={(nextOpen) =>
            setDialogState((prev) => ({ ...prev, open: nextOpen }))
          }
          intent={dialogState.intent}
          category={dialogState.category}
          allCategories={initialData.categories}
          locale={locale}
          onCompleted={(msg) => setFeedback({ type: "success", message: msg })}
        />
      )}
    </div>
  );
}
