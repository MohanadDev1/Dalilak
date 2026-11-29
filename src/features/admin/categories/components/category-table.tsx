"use client";

import * as React from "react";
import {
  AlertTriangle,
  ArrowRightLeft,
  Briefcase,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Edit3,
  FolderTree,
  Layers,
  Loader2,
  PauseCircle,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { FormFieldError } from "@/components/shared/form-field-error";
import {
  AnimatedNumber,
  StaggerContainer,
  StaggerItem,
  StateTransition,
} from "@/components/shared/motion-primitives";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { CategoryIcon } from "@/features/categories/components/category-icon";
import { focusFirstInvalidField } from "@/lib/form-validation";
import { useRouter } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type {
  AdminCategoriesOverviewData,
  AdminCategoryRecord,
  CategoryStatusFilter,
  Locale,
} from "@/types";
import {
  deleteAdminCategoryAction,
  reassignCategoryServicesAction,
  toggleCategoryActiveStatusAction,
} from "../actions/category-actions";
import { CategoryForm } from "./category-form";
import { SubcategoryManager } from "./subcategory-manager";

export interface CategoryTableProps {
  initialData: AdminCategoriesOverviewData;
  locale: Locale;
}

interface CategoryDeleteReassignDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  intent: "delete" | "reassign";
  category: AdminCategoryRecord | null;
  allCategories: readonly AdminCategoryRecord[];
  locale: Locale;
  onCompleted: (message: string) => void;
}

function CategoryDeleteReassignDialog({
  open,
  onOpenChange,
  intent,
  category,
  allCategories,
  locale,
  onCompleted,
}: CategoryDeleteReassignDialogProps) {
  const t = useTranslations("AdminCategories");
  const router = useRouter();

  const [targetCategoryId, setTargetCategoryId] = React.useState("");
  const [targetSubcategoryId, setTargetSubcategoryId] = React.useState("none");
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [targetCategoryError, setTargetCategoryError] = React.useState<
    string | null
  >(null);
  const formRef = React.useRef<HTMLFormElement | null>(null);

  const availableTargetCategories = React.useMemo(() => {
    if (!category) return [];
    return allCategories.filter((c) => c.id !== category.id && c.isActive);
  }, [allCategories, category]);

  const selectedTargetCategory = React.useMemo(
    () =>
      availableTargetCategories.find((c) => c.id === targetCategoryId) ?? null,
    [availableTargetCategories, targetCategoryId],
  );

  const availableTargetSubcategories = React.useMemo(() => {
    if (!selectedTargetCategory) return [];
    return selectedTargetCategory.subcategories.filter((s) => s.isActive);
  }, [selectedTargetCategory]);

  React.useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setTargetCategoryError(null);
    setTargetCategoryId(availableTargetCategories[0]?.id ?? "");
    setTargetSubcategoryId("none");
  }, [availableTargetCategories, open]);

  if (!category) return null;

  const displayName = locale === "ar" ? category.nameAr : category.nameEn;
  const hasServices = category.servicesCount > 0;
  const hasSubcategories = category.subcategories.length > 0;
  const hasProviders = category.providersCount > 0;
  const requiresReassignmentForDelete = hasServices || hasSubcategories;

  const handleDeactivateInstead = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await toggleCategoryActiveStatusAction(
        { categoryId: category.id, isActive: false },
        locale,
      );
      if (!res.success) {
        setErrorMsg(res.error.message);
        return;
      }
      onOpenChange(false);
      onCompleted(t("feedback.categoryDeactivated"));
      router.refresh();
    } catch {
      setErrorMsg(t("feedback.genericError"));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReassignOnly = async () => {
    if (isSubmitting) return;
    if (!targetCategoryId) {
      setTargetCategoryError(t("validation.reassignCategoryRequired"));
      focusFirstInvalidField(formRef.current, ["reassign-target-category"], {
        requireAriaInvalid: true,
      });
      return;
    }
    setIsSubmitting(true);
    setErrorMsg(null);
    setTargetCategoryError(null);
    try {
      const res = await reassignCategoryServicesAction(
        {
          sourceCategoryId: category.id,
          targetCategoryId,
          targetSubcategoryId:
            targetSubcategoryId !== "none" ? targetSubcategoryId : null,
        },
        locale,
      );
      if (!res.success) {
        setErrorMsg(res.error.message);
        return;
      }
      onOpenChange(false);
      onCompleted(
        t("feedback.servicesReassigned", {
          count: res.data.reassignedServicesCount,
        }),
      );
      router.refresh();
    } catch {
      setErrorMsg(t("feedback.genericError"));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (intent === "reassign") {
      await handleReassignOnly();
      return;
    }

    if (requiresReassignmentForDelete && !targetCategoryId) {
      setTargetCategoryError(t("validation.reassignCategoryRequired"));
      focusFirstInvalidField(formRef.current, ["reassign-target-category"], {
        requireAriaInvalid: true,
      });
      return;
    }

    setIsSubmitting(true);
    setErrorMsg(null);
    setTargetCategoryError(null);
    try {
      const res = await deleteAdminCategoryAction(
        {
          categoryId: category.id,
          reassignToCategoryId: targetCategoryId || null,
          reassignToSubcategoryId:
            targetCategoryId && targetSubcategoryId !== "none"
              ? targetSubcategoryId
              : null,
        },
        locale,
      );
      if (!res.success) {
        setErrorMsg(res.error.message);
        return;
      }
      onOpenChange(false);
      onCompleted(t("feedback.categoryDeleted"));
      router.refresh();
    } catch {
      setErrorMsg(t("feedback.genericError"));
    } finally {
      setIsSubmitting(false);
    }
  };

  const canConfirmDelete =
    !requiresReassignmentForDelete || Boolean(targetCategoryId);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <form
          ref={formRef}
          onSubmit={handleDelete}
          noValidate
          className="space-y-4"
        >
          <DialogHeader>
            <div className="mb-1 flex items-center gap-2">
              <div
                className={cn(
                  "flex size-9 items-center justify-center rounded-lg",
                  intent === "reassign"
                    ? "bg-info-subtle text-info-subtle-foreground"
                    : "bg-destructive-subtle text-destructive-subtle-foreground",
                )}
              >
                {intent === "reassign" ? (
                  <ArrowRightLeft className="size-5" />
                ) : (
                  <AlertTriangle className="size-5" />
                )}
              </div>
              <DialogTitle>
                {intent === "reassign"
                  ? t("deleteCategoryDialog.reassignTitle")
                  : t("deleteCategoryDialog.title")}
              </DialogTitle>
            </div>
            <DialogDescription>
              {intent === "reassign"
                ? t("deleteCategoryDialog.reassignDesc", { name: displayName })
                : requiresReassignmentForDelete
                  ? t("deleteCategoryDialog.descBlocked", { name: displayName })
                  : t("deleteCategoryDialog.descSafe", { name: displayName })}
            </DialogDescription>
          </DialogHeader>

          {/* Dependency Summary */}
          {(hasServices || hasSubcategories || hasProviders) && (
            <Alert variant={requiresReassignmentForDelete ? "warning" : "info"}>
              <AlertTriangle className="size-4" />
              <AlertDescription className="space-y-1 text-xs leading-relaxed">
                <p>
                  {t("deleteCategoryDialog.dependencySummary", {
                    services: category.servicesCount,
                    subcategories: category.subcategories.length,
                    providers: category.providersCount,
                  })}
                </p>
                {intent === "delete" && requiresReassignmentForDelete && (
                  <p className="font-medium">
                    {t("deleteCategoryDialog.safeReassignmentRequired")}
                  </p>
                )}
              </AlertDescription>
            </Alert>
          )}

          {/* Recommend deactivation instead */}
          {intent === "delete" &&
            requiresReassignmentForDelete &&
            category.isActive && (
              <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface/60 p-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-muted-foreground">
                  {t("deleteCategoryDialog.recommendDeactivate")}
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={handleDeactivateInstead}
                  disabled={isSubmitting}
                  className="shrink-0 gap-1.5"
                >
                  <PauseCircle className="size-3.5" />
                  <span>{t("deleteCategoryDialog.deactivateInstead")}</span>
                </Button>
              </div>
            )}

          {/* Reassignment Selectors */}
          {(intent === "reassign" ||
            requiresReassignmentForDelete ||
            hasProviders) && (
            <div className="space-y-3 rounded-lg border border-border p-4">
              {availableTargetCategories.length === 0 ? (
                <p className="text-xs text-destructive">
                  {t("deleteCategoryDialog.noTargetCategoriesNotice")}
                </p>
              ) : (
                <>
                  <div className="space-y-1.5">
                    <Label
                      htmlFor="reassign-target-category"
                      required={
                        intent === "reassign" || requiresReassignmentForDelete
                      }
                      className="text-xs font-medium"
                    >
                      {t("deleteCategoryDialog.targetCategoryLabel")}
                    </Label>
                    <Select
                      value={targetCategoryId}
                      onValueChange={(val) => {
                        setTargetCategoryId(val);
                        setTargetSubcategoryId("none");
                        if (targetCategoryError) setTargetCategoryError(null);
                      }}
                      disabled={isSubmitting}
                    >
                      <SelectTrigger
                        id="reassign-target-category"
                        aria-required={
                          intent === "reassign" ||
                          requiresReassignmentForDelete ||
                          undefined
                        }
                        aria-invalid={Boolean(targetCategoryError)}
                        aria-describedby={
                          targetCategoryError
                            ? "reassign-target-category-error"
                            : undefined
                        }
                      >
                        <SelectValue
                          placeholder={t(
                            "deleteCategoryDialog.targetCategoryPlaceholder",
                          )}
                        />
                      </SelectTrigger>
                      <SelectContent>
                        {availableTargetCategories.map((target) => (
                          <SelectItem key={target.id} value={target.id}>
                            {locale === "ar" ? target.nameAr : target.nameEn}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormFieldError
                      id="reassign-target-category-error"
                      message={targetCategoryError}
                    />
                  </div>

                  {selectedTargetCategory && (
                    <div className="space-y-1.5">
                      <Label
                        htmlFor="reassign-target-subcategory"
                        className="text-xs font-medium"
                      >
                        {t("deleteCategoryDialog.targetSubcategoryLabel")}
                      </Label>
                      <Select
                        value={targetSubcategoryId}
                        onValueChange={setTargetSubcategoryId}
                        disabled={isSubmitting}
                      >
                        <SelectTrigger id="reassign-target-subcategory">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">
                            {t("deleteCategoryDialog.targetSubcategoryNone")}
                          </SelectItem>
                          {availableTargetSubcategories.map((sub) => (
                            <SelectItem key={sub.id} value={sub.id}>
                              {locale === "ar" ? sub.nameAr : sub.nameEn}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}

                  {intent === "delete" && requiresReassignmentForDelete && (
                    <p className="text-[11px] text-muted-foreground">
                      {t("deleteCategoryDialog.migrationNotice", {
                        services: category.servicesCount,
                        providers: category.providersCount,
                        subcategories: category.subcategories.length,
                      })}
                    </p>
                  )}
                </>
              )}
            </div>
          )}

          {errorMsg && (
            <Alert variant="destructive">
              <AlertDescription className="text-xs">{errorMsg}</AlertDescription>
            </Alert>
          )}

          <DialogFooter className="gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isSubmitting}
            >
              {t("deleteCategoryDialog.cancel")}
            </Button>

            {intent === "delete" &&
              (hasServices || hasProviders) &&
              availableTargetCategories.length > 0 && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={handleReassignOnly}
                  disabled={isSubmitting || !targetCategoryId}
                  className="gap-1.5"
                >
                  <ArrowRightLeft className="size-3.5" />
                  <span>{t("deleteCategoryDialog.reassignOnlyButton")}</span>
                </Button>
              )}

            {intent === "reassign" ? (
              <Button
                type="submit"
                disabled={
                  isSubmitting ||
                  !targetCategoryId ||
                  (!hasServices && !hasProviders)
                }
                className="gap-1.5"
              >
                {isSubmitting && <Loader2 className="size-4 animate-spin" />}
                <span>
                  {isSubmitting
                    ? t("deleteCategoryDialog.submitting")
                    : t("deleteCategoryDialog.confirmReassignButton")}
                </span>
              </Button>
            ) : (
              <Button
                type="submit"
                variant="destructive"
                disabled={isSubmitting || !canConfirmDelete}
                className="gap-1.5"
              >
                {isSubmitting && <Loader2 className="size-4 animate-spin" />}
                <span>
                  {isSubmitting
                    ? t("deleteCategoryDialog.submitting")
                    : requiresReassignmentForDelete
                      ? t("deleteCategoryDialog.reassignAndDeleteButton")
                      : t("deleteCategoryDialog.confirmDeleteButton")}
                </span>
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Administrative Categories & Subcategories Management Workspace.
 * Renders real platform taxonomy data with bilingual support, search,
 * status filtering, create/edit modals, inline activation toggles,
 * expandable subcategory management, and safe service reassignment.
 */
export function CategoryTable({ initialData, locale }: CategoryTableProps) {
  const t = useTranslations("AdminCategories");
  const router = useRouter();

  const [searchQuery, setSearchQuery] = React.useState("");
  const [statusFilter, setStatusFilter] =
    React.useState<CategoryStatusFilter>("all");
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

        <Button
          type="button"
          onClick={handleOpenCreateCategory}
          className="gap-1.5 self-start sm:self-auto"
        >
          <Plus className="size-4" />
          <span>{t("actions.createCategory")}</span>
        </Button>
      </div>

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
            className="size-7 shrink-0"
            aria-label={t("actions.dismissFeedback")}
          >
            <X className="size-3.5" />
          </Button>
        </Alert>
      )}

      {/* Summary Stats */}
      <StaggerContainer
        staggerChildren={0.035}
        delayChildren={0.01}
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5"
      >
        {statCards.map((stat) => {
          const Icon = stat.icon;
          return (
            <StaggerItem key={stat.id} distance={6}>
              <Card className="h-full border border-border/90 bg-emerald-card-gradient shadow-xs transition-colors duration-150 hover:border-brand/30">
                <CardHeader className="flex flex-row items-center justify-between pb-2">
                  <CardTitle className="text-xs font-medium text-muted-foreground">
                    {stat.label}
                  </CardTitle>
                  <div
                    className={cn(
                      "flex size-8 items-center justify-center rounded-lg",
                      stat.tone,
                    )}
                  >
                    <Icon className="size-4" />
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="font-heading text-2xl font-bold text-foreground">
                    <AnimatedNumber
                      value={stat.value}
                      formatLocale={numberLocale}
                    />
                  </div>
                </CardContent>
              </Card>
            </StaggerItem>
          );
        })}
      </StaggerContainer>

      {/* Search & Filters Toolbar */}
      <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
        <CardContent className="space-y-4 p-4 sm:p-5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t("filters.searchPlaceholder")}
                aria-label={t("filters.searchLabel")}
                className="ps-9"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleExpandAll}
                className="h-9 text-xs"
              >
                {t("filters.expandAll")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleCollapseAll}
                className="h-9 text-xs"
              >
                {t("filters.collapseAll")}
              </Button>

              {hasActiveFilters && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setSearchQuery("");
                    setStatusFilter("all");
                  }}
                  className="h-9 gap-1.5 text-xs text-muted-foreground"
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
                  onClick={() => setStatusFilter(tab.value)}
                  className={cn(
                    "h-8 gap-1.5 text-xs transition-colors duration-150",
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
      <StateTransition
        stateKey={
          filteredCategories.length === 0 ? "empty" : `list:${statusFilter}`
        }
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
                  onClick={() => {
                    setSearchQuery("");
                    setStatusFilter("all");
                  }}
                  className="mt-4 gap-1.5"
                >
                  <RotateCcw className="size-3.5" />
                  <span>{t("filters.resetButton")}</span>
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  onClick={handleOpenCreateCategory}
                  className="mt-4 gap-1.5"
                >
                  <Plus className="size-3.5" />
                  <span>{t("actions.createCategory")}</span>
                </Button>
              )}
            </CardContent>
          </Card>
        ) : (
          <>
            {/* Desktop Table View */}
            <Card className="hidden overflow-hidden border border-border/90 bg-emerald-card-gradient shadow-xs lg:block">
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
                    {filteredCategories.map((cat) => {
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
                                  disabled={Boolean(togglingCategoryId)}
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
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() => handleOpenEditCategory(cat)}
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
                                    <span>{t("actions.reassignShort")}</span>
                                  </Button>
                                )}

                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() =>
                                    setDialogState({
                                      open: true,
                                      intent: "delete",
                                      category: cat,
                                    })
                                  }
                                  aria-label={`${t("actions.deleteCategory")} ${primaryName}`}
                                  className="text-destructive hover:bg-destructive-subtle hover:text-destructive-subtle-foreground"
                                >
                                  <Trash2 className="size-4" />
                                </Button>
                              </div>
                            </td>
                          </tr>

                          {isExpanded && (
                            <tr className="bg-surface/40">
                              <td colSpan={5} className="px-4 pb-5 pt-2">
                                <SubcategoryManager
                                  category={cat}
                                  allCategories={initialData.categories}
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

            {/* Mobile & Tablet Card View */}
            <div className="space-y-4 lg:hidden">
              {filteredCategories.map((cat) => {
                const primaryName = locale === "ar" ? cat.nameAr : cat.nameEn;
                const secondaryName = locale === "ar" ? cat.nameEn : cat.nameAr;
                const localizedDesc =
                  locale === "ar"
                    ? cat.descriptionAr || cat.descriptionEn
                    : cat.descriptionEn || cat.descriptionAr;
                const isExpanded =
                  Boolean(normalizedQuery) || expandedIds.has(cat.id);

                return (
                  <Card
                    key={cat.id}
                    className={cn(
                      "border border-border/90 bg-emerald-card-gradient shadow-xs",
                      !cat.isActive && "opacity-90",
                    )}
                  >
                    <CardContent className="space-y-4 p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-start gap-3">
                          <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-brand/25 bg-brand-subtle text-brand-text">
                            <CategoryIcon
                              iconName={cat.iconName}
                              className="size-5"
                            />
                          </div>
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <h3 className="font-semibold text-foreground">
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
                            disabled={Boolean(togglingCategoryId)}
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
                          className="ms-auto h-7 gap-1 text-xs"
                        >
                          <Layers className="size-3" />
                          <span>
                            {t("table.subcategoriesCount", {
                              count: cat.subcategories.length,
                            })}
                          </span>
                          {isExpanded ? (
                            <ChevronUp className="size-3" />
                          ) : (
                            <ChevronDown className="size-3" />
                          )}
                        </Button>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-3">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => handleOpenEditCategory(cat)}
                          className="flex-1 gap-1.5"
                        >
                          <Edit3 className="size-3.5" />
                          <span>{t("actions.editCategory")}</span>
                        </Button>

                        {(cat.servicesCount > 0 || cat.providersCount > 0) && (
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
                            className="gap-1.5"
                          >
                            <ArrowRightLeft className="size-3.5" />
                            <span>{t("actions.reassignShort")}</span>
                          </Button>
                        )}

                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            setDialogState({
                              open: true,
                              intent: "delete",
                              category: cat,
                            })
                          }
                          aria-label={`${t("actions.deleteCategory")} ${primaryName}`}
                          className="text-destructive hover:bg-destructive-subtle"
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </div>

                      {isExpanded && (
                        <SubcategoryManager
                          category={cat}
                          allCategories={initialData.categories}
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
      </StateTransition>

      {/* Create / Edit Category Modal */}
      <CategoryForm
        open={formOpen}
        onOpenChange={setFormOpen}
        mode={formMode}
        initialCategory={editingCategory}
        suggestedSortOrder={nextCategorySortOrder}
        locale={locale}
        onCompleted={(msg) => setFeedback({ type: "success", message: msg })}
      />

      {/* Safe Delete / Reassign Services Modal */}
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
    </div>
  );
}
