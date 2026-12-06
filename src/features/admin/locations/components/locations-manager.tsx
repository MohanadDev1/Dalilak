"use client";

import * as React from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Building2,
  CheckCircle2,
  Edit3,
  Loader2,
  MapPin,
  Plus,
  Power,
  RotateCcw,
  Search,
  Trash2,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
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
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { usePathname, useRouter } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale, LocationLevel } from "@/types";
import {
  createAdminLocationAction,
  deleteAdminLocationAction,
  swapAdminLocationOrderAction,
  toggleAdminLocationStatusAction,
  updateAdminLocationAction,
} from "../actions/location-actions";
import { doesLocationRequireReassignment } from "../lib/location-schemas";
import type {
  AdminLocationRecord,
  AdminLocationsListResult,
  LocationLevelFilter,
  LocationStatusFilter,
} from "../types";

export interface LocationsManagerProps {
  data: AdminLocationsListResult;
  initialSearch: string;
  initialStatus: LocationStatusFilter;
  initialLevel: LocationLevelFilter;
  locale: Locale;
}

function slugifyEn(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function LocationsManager({
  data,
  initialSearch,
  initialStatus,
  initialLevel,
  locale,
}: LocationsManagerProps) {
  const t = useTranslations("AdminLocations");
  const router = useRouter();
  const pathname = usePathname();
  const [isNavigating, startTransition] = React.useTransition();

  const [searchInput, setSearchInput] = React.useState(initialSearch);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [feedback, setFeedback] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);

  // Create/Edit modal state
  const [formOpen, setFormOpen] = React.useState(false);
  const [editingItem, setEditingItem] =
    React.useState<AdminLocationRecord | null>(null);
  const [level, setLevel] = React.useState<LocationLevel>("city");
  const [parentId, setParentId] = React.useState<string>("");
  const [nameAr, setNameAr] = React.useState("");
  const [nameEn, setNameEn] = React.useState("");
  const [slug, setSlug] = React.useState("");
  const [sortOrder, setSortOrder] = React.useState("0");
  const [isActive, setIsActive] = React.useState(true);
  const [isSubmittingForm, setIsSubmittingForm] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);

  // Delete / Reassign modal state
  const [deletingItem, setDeletingItem] =
    React.useState<AdminLocationRecord | null>(null);
  const [reassignTargetId, setReassignTargetId] = React.useState("");
  const [isDeleting, setIsDeleting] = React.useState(false);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setSearchInput(initialSearch);
  }, [initialSearch]);

  const navigateWithFilters = React.useCallback(
    (next: {
      q?: string;
      status?: LocationStatusFilter;
      level?: LocationLevelFilter;
      page?: number;
    }) => {
      const params = new URLSearchParams();
      const qVal = (next.q ?? searchInput).trim();
      const statusVal = next.status ?? initialStatus;
      const levelVal = next.level ?? initialLevel;
      const pageVal = next.page ?? 1;

      if (qVal) params.set("q", qVal);
      if (statusVal !== "all") params.set("status", statusVal);
      if (levelVal !== "all") params.set("level", levelVal);
      if (pageVal > 1) params.set("page", String(pageVal));

      const qs = params.toString();
      startTransition(() => {
        router.push(qs ? `${pathname}?${qs}` : pathname);
      });
    },
    [initialLevel, initialStatus, pathname, router, searchInput],
  );

  const openCreateModal = () => {
    setEditingItem(null);
    setLevel("city");
    setParentId("");
    setNameAr("");
    setNameEn("");
    setSlug("");
    setSortOrder(String(data.summary.totalCount + 1));
    setIsActive(true);
    setFormError(null);
    setFormOpen(true);
  };

  const openEditModal = (item: AdminLocationRecord) => {
    setEditingItem(item);
    setLevel(item.level);
    setParentId(item.parentId ?? "");
    setNameAr(item.nameAr);
    setNameEn(item.nameEn);
    setSlug(item.slug);
    setSortOrder(String(item.sortOrder));
    setIsActive(item.isActive);
    setFormError(null);
    setFormOpen(true);
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingForm) return;
    setIsSubmittingForm(true);
    setFormError(null);

    try {
      const payload = {
        level,
        parentId: level === "district" ? parentId || null : null,
        nameAr: nameAr.trim(),
        nameEn: nameEn.trim(),
        slug: slug.trim().toLowerCase(),
        sortOrder: Number.parseInt(sortOrder, 10) || 0,
        isActive,
      };

      const res = editingItem
        ? await updateAdminLocationAction(
            { id: editingItem.id, ...payload },
            locale,
          )
        : await createAdminLocationAction(payload, locale);

      if (!res.success) {
        setFormError(res.error.message);
        return;
      }

      setFormOpen(false);
      setFeedback({
        tone: "success",
        message: editingItem
          ? t("feedback.updateSuccess")
          : t("feedback.createSuccess"),
      });
      router.refresh();
    } catch {
      setFormError(t("feedback.serverError"));
    } finally {
      setIsSubmittingForm(false);
    }
  };

  const handleToggleStatus = async (item: AdminLocationRecord) => {
    setBusyId(item.id);
    setFeedback(null);
    try {
      const res = await toggleAdminLocationStatusAction(
        { locationId: item.id, isActive: !item.isActive },
        locale,
      );
      if (!res.success) {
        setFeedback({ tone: "error", message: res.error.message });
        return;
      }
      setFeedback({
        tone: "success",
        message: !item.isActive
          ? t("feedback.activateSuccess")
          : t("feedback.deactivateSuccess"),
      });
      router.refresh();
    } finally {
      setBusyId(null);
    }
  };

  const handleSwapOrder = async (idxA: number, idxB: number) => {
    const first = data.items[idxA];
    const second = data.items[idxB];
    if (!first || !second) return;

    setBusyId(first.id);
    setFeedback(null);
    try {
      const res = await swapAdminLocationOrderAction(
        { firstLocationId: first.id, secondLocationId: second.id },
        locale,
      );
      if (!res.success) {
        setFeedback({ tone: "error", message: res.error.message });
        return;
      }
      router.refresh();
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deletingItem || isDeleting) return;

    const requiresReassign = doesLocationRequireReassignment(deletingItem);
    if (requiresReassign && !reassignTargetId) {
      setDeleteError(t("dialogs.reassignRequiredError"));
      return;
    }

    setIsDeleting(true);
    setDeleteError(null);
    try {
      const res = await deleteAdminLocationAction(
        {
          locationId: deletingItem.id,
          reassignToLocationId: requiresReassign ? reassignTargetId : null,
        },
        locale,
      );

      if (!res.success) {
        setDeleteError(res.error.message);
        return;
      }

      setDeletingItem(null);
      setReassignTargetId("");
      setFeedback({ tone: "success", message: t("feedback.deleteSuccess") });
      router.refresh();
    } finally {
      setIsDeleting(false);
    }
  };

  const handleDeactivateInsteadOfDelete = async () => {
    if (!deletingItem) return;
    const item = deletingItem;
    setDeletingItem(null);
    if (item.isActive) {
      await handleToggleStatus(item);
    }
  };

  const kpis = [
    {
      id: "total",
      label: t("summary.total"),
      value: data.summary.totalCount,
      icon: MapPin,
      tone: "text-primary bg-primary/10",
    },
    {
      id: "active",
      label: t("summary.active"),
      value: data.summary.activeCount,
      icon: CheckCircle2,
      tone: "text-success-subtle-foreground bg-success-subtle",
    },
    {
      id: "cities",
      label: t("summary.cities"),
      value: data.summary.citiesCount,
      icon: Building2,
      tone: "text-info-subtle-foreground bg-info-subtle",
    },
    {
      id: "districts",
      label: t("summary.districts"),
      value: data.summary.districtsCount,
      icon: MapPin,
      tone: "text-brand-text bg-brand-subtle",
    },
  ];

  const hasActiveFilters =
    Boolean(initialSearch.trim()) ||
    initialStatus !== "all" ||
    initialLevel !== "all";
  const activeCities = data.cities.filter((c) => c.isActive);
  const replacementCandidates = deletingItem
    ? data.cities.filter(
        (c) =>
          c.isActive &&
          c.id !== deletingItem.id &&
          (deletingItem.childrenCount === 0 || true),
      )
    : [];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-heading text-xl font-bold tracking-tight text-foreground sm:text-2xl">
            {t("pageTitle")}
          </h2>
          <p className="text-xs text-muted-foreground sm:text-sm">
            {t("pageSubtitle")}
          </p>
        </div>
        <Button type="button" onClick={openCreateModal} className="min-h-10 gap-1.5">
          <Plus className="size-4" />
          <span>{t("actions.createLocation")}</span>
        </Button>
      </div>

      {feedback && (
        <Alert
          variant={feedback.tone === "error" ? "destructive" : "default"}
          className={cn(
            feedback.tone === "success" &&
              "border-success/40 bg-success-subtle/40 text-success-subtle-foreground",
          )}
        >
          <AlertDescription className="text-xs font-medium">
            {feedback.message}
          </AlertDescription>
        </Alert>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <Card
              key={kpi.id}
              className="border border-border/90 bg-emerald-card-gradient shadow-xs"
            >
              <CardHeader className="flex flex-row items-center justify-between gap-2 p-3.5 pb-1.5 sm:p-5 sm:pb-2">
                <CardTitle className="text-xs font-medium text-muted-foreground">
                  {kpi.label}
                </CardTitle>
                <div
                  className={cn(
                    "flex size-8 items-center justify-center rounded-lg",
                    kpi.tone,
                  )}
                >
                  <Icon className="size-4" />
                </div>
              </CardHeader>
              <CardContent className="p-3.5 pt-0 sm:p-5 sm:pt-0">
                <p className="font-heading text-2xl font-bold font-numeric text-foreground">
                  {kpi.value}
                </p>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Filters */}
      <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
        <CardContent className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              navigateWithFilters({ q: searchInput, page: 1 });
            }}
            className="flex flex-1 gap-2"
          >
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={t("filters.searchPlaceholder")}
                className="min-h-10 ps-9"
              />
            </div>
            <Button type="submit" disabled={isNavigating} className="min-h-10">
              {t("filters.searchButton")}
            </Button>
          </form>

          <div className="flex flex-wrap items-center gap-2">
            {(["all", "active", "inactive"] as const).map((statusTab) => (
              <Button
                key={statusTab}
                type="button"
                size="sm"
                variant={initialStatus === statusTab ? "default" : "outline"}
                onClick={() =>
                  navigateWithFilters({ status: statusTab, page: 1 })
                }
                className="h-9 text-xs"
              >
                {t(`filters.status_${statusTab}`)}
              </Button>
            ))}

            <Select
              value={initialLevel}
              onValueChange={(v) =>
                navigateWithFilters({
                  level: v as LocationLevelFilter,
                  page: 1,
                })
              }
            >
              <SelectTrigger className="h-9 w-36 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("filters.levelAll")}</SelectItem>
                <SelectItem value="city">{t("levels.city")}</SelectItem>
                <SelectItem value="district">{t("levels.district")}</SelectItem>
              </SelectContent>
            </Select>

            {(initialSearch ||
              initialStatus !== "all" ||
              initialLevel !== "all") && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSearchInput("");
                  startTransition(() => router.push(pathname));
                }}
                className="h-9 gap-1 text-xs text-muted-foreground"
              >
                <RotateCcw className="size-3.5" />
                <span>{t("filters.resetButton")}</span>
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Table */}
      {data.items.length === 0 ? (
        <Card className="border-dashed border-border/80 bg-emerald-card-gradient shadow-xs">
          <CardContent className="flex flex-col items-center justify-center py-12 text-center">
            <MapPin className="mb-2 size-8 text-muted-foreground/60" />
            <h3 className="text-base font-semibold text-foreground">
              {t("empty.title")}
            </h3>
            <p className="mt-1 text-xs text-muted-foreground">
              {t("empty.description")}
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Desktop Table */}
          <Card className="hidden overflow-hidden border border-border/90 bg-emerald-card-gradient shadow-xs md:block">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-start text-sm">
                <thead>
                  <tr className="border-b border-border/80 bg-surface/80 text-xs font-semibold text-muted-foreground">
                    <th className="px-4 py-3 text-start">{t("table.location")}</th>
                    <th className="px-4 py-3 text-start">{t("table.level")}</th>
                    <th className="px-4 py-3 text-start">{t("table.usage")}</th>
                    <th className="px-4 py-3 text-start">{t("table.order")}</th>
                    <th className="px-4 py-3 text-start">{t("table.status")}</th>
                    <th className="px-4 py-3 text-end">{t("table.actions")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/65">
                  {data.items.map((item, idx) => {
                    const isBusy = busyId === item.id;
                    const parentLabel =
                      locale === "ar" ? item.parentNameAr : item.parentNameEn;
                    const prevItem = idx > 0 ? data.items[idx - 1] : null;
                    const nextItem =
                      idx < data.items.length - 1 ? data.items[idx + 1] : null;
                    const canMoveUp =
                      !hasActiveFilters &&
                      !isBusy &&
                      Boolean(prevItem) &&
                      prevItem?.level === item.level &&
                      prevItem?.parentId === item.parentId;
                    const canMoveDown =
                      !hasActiveFilters &&
                      !isBusy &&
                      Boolean(nextItem) &&
                      nextItem?.level === item.level &&
                      nextItem?.parentId === item.parentId;
                    return (
                      <tr key={item.id} className="hover:bg-surface/65">
                        <td className="px-4 py-3">
                          <div className="space-y-0.5">
                            <p className="font-semibold text-foreground">
                              {item.nameAr} · {item.nameEn}
                            </p>
                            <p className="font-mono text-[11px] text-muted-foreground">
                              /{item.slug}
                              {parentLabel ? ` · ${parentLabel}` : ""}
                            </p>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <Badge
                            variant={item.level === "city" ? "brand" : "outline"}
                            className="text-[11px]"
                          >
                            {t(`levels.${item.level}`)}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground">
                          <div className="flex flex-wrap gap-1.5">
                            <Badge variant="outline" className="font-numeric text-[10px]">
                              {t("table.usersCount", { count: item.profilesCount })}
                            </Badge>
                            <Badge variant="outline" className="font-numeric text-[10px]">
                              {t("table.providersCount", {
                                count: item.providersCount,
                              })}
                            </Badge>
                            <Badge variant="outline" className="font-numeric text-[10px]">
                              {t("table.servicesCount", {
                                count: item.servicesCount,
                              })}
                            </Badge>
                            {item.childrenCount > 0 && (
                              <Badge variant="secondary" className="font-numeric text-[10px]">
                                {t("table.districtsCount", {
                                  count: item.childrenCount,
                                })}
                              </Badge>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div
                            className="flex items-center gap-1"
                            title={
                              hasActiveFilters
                                ? t("reorderDisabledFilteredHint")
                                : undefined
                            }
                          >
                            <span className="font-numeric min-w-6 text-xs font-medium">
                              {item.sortOrder}
                            </span>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              disabled={!canMoveUp}
                              onClick={() => handleSwapOrder(idx, idx - 1)}
                              aria-label={t("actions.moveUp")}
                              className="size-7"
                            >
                              <ArrowUp className="size-3.5" />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              disabled={!canMoveDown}
                              onClick={() => handleSwapOrder(idx, idx + 1)}
                              aria-label={t("actions.moveDown")}
                              className="size-7"
                            >
                              <ArrowDown className="size-3.5" />
                            </Button>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <Badge variant={item.isActive ? "success" : "secondary"}>
                            {item.isActive
                              ? t("status.active")
                              : t("status.inactive")}
                          </Badge>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={isBusy}
                              onClick={() => openEditModal(item)}
                              className="h-8 gap-1 text-xs"
                            >
                              <Edit3 className="size-3.5" />
                              <span>{t("actions.edit")}</span>
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={isBusy}
                              onClick={() => handleToggleStatus(item)}
                              className="h-8 gap-1 text-xs"
                            >
                              {isBusy ? (
                                <Loader2 className="size-3.5 animate-spin" />
                              ) : (
                                <Power className="size-3.5" />
                              )}
                              <span>
                                {item.isActive
                                  ? t("actions.deactivate")
                                  : t("actions.activate")}
                              </span>
                            </Button>
                            <Button
                              type="button"
                              variant="destructive"
                              size="sm"
                              disabled={isBusy}
                              onClick={() => {
                                setDeletingItem(item);
                                setReassignTargetId("");
                                setDeleteError(null);
                              }}
                              className="h-8 px-2"
                              aria-label={t("actions.delete")}
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Mobile Cards */}
          <div className="space-y-3 md:hidden">
            {data.items.map((item, idx) => {
              const isBusy = busyId === item.id;
              const parentLabel =
                locale === "ar" ? item.parentNameAr : item.parentNameEn;
              const prevItem = idx > 0 ? data.items[idx - 1] : null;
              const nextItem =
                idx < data.items.length - 1 ? data.items[idx + 1] : null;
              const canMoveUp =
                !hasActiveFilters &&
                !isBusy &&
                Boolean(prevItem) &&
                prevItem?.level === item.level &&
                prevItem?.parentId === item.parentId;
              const canMoveDown =
                !hasActiveFilters &&
                !isBusy &&
                Boolean(nextItem) &&
                nextItem?.level === item.level &&
                nextItem?.parentId === item.parentId;
              return (
                <Card
                  key={item.id}
                  className="border border-border/90 bg-emerald-card-gradient shadow-xs"
                >
                  <CardContent className="space-y-3 p-4 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <p className="font-semibold text-foreground">
                          {item.nameAr} · {item.nameEn}
                        </p>
                        <p className="font-mono text-[11px] text-muted-foreground">
                          /{item.slug}
                          {parentLabel ? ` · ${parentLabel}` : ""}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Badge
                          variant={item.level === "city" ? "brand" : "outline"}
                          className="text-[10px]"
                        >
                          {t(`levels.${item.level}`)}
                        </Badge>
                        <Badge variant={item.isActive ? "success" : "secondary"}>
                          {item.isActive
                            ? t("status.active")
                            : t("status.inactive")}
                        </Badge>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      <Badge variant="outline" className="font-numeric text-[10px]">
                        {t("table.usersCount", { count: item.profilesCount })}
                      </Badge>
                      <Badge variant="outline" className="font-numeric text-[10px]">
                        {t("table.providersCount", {
                          count: item.providersCount,
                        })}
                      </Badge>
                      <Badge variant="outline" className="font-numeric text-[10px]">
                        {t("table.servicesCount", {
                          count: item.servicesCount,
                        })}
                      </Badge>
                      {item.childrenCount > 0 && (
                        <Badge
                          variant="secondary"
                          className="font-numeric text-[10px]"
                        >
                          {t("table.districtsCount", {
                            count: item.childrenCount,
                          })}
                        </Badge>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2.5">
                      <div
                        className="flex items-center gap-1"
                        title={
                          hasActiveFilters
                            ? t("reorderDisabledFilteredHint")
                            : undefined
                        }
                      >
                        <span className="text-[11px] text-muted-foreground">
                          {t("table.order")}:
                        </span>
                        <span className="font-numeric text-xs font-semibold text-foreground">
                          {item.sortOrder}
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          disabled={!canMoveUp}
                          onClick={() => handleSwapOrder(idx, idx - 1)}
                          aria-label={t("actions.moveUp")}
                          className="size-7"
                        >
                          <ArrowUp className="size-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          disabled={!canMoveDown}
                          onClick={() => handleSwapOrder(idx, idx + 1)}
                          aria-label={t("actions.moveDown")}
                          className="size-7"
                        >
                          <ArrowDown className="size-3.5" />
                        </Button>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => openEditModal(item)}
                          className="h-8 gap-1 text-xs"
                        >
                          <Edit3 className="size-3.5" />
                          <span>{t("actions.edit")}</span>
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => handleToggleStatus(item)}
                          className="h-8 gap-1 text-xs"
                        >
                          {isBusy ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : (
                            <Power className="size-3.5" />
                          )}
                          <span>
                            {item.isActive
                              ? t("actions.deactivate")
                              : t("actions.activate")}
                          </span>
                        </Button>
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => {
                            setDeletingItem(item);
                            setReassignTargetId("");
                            setDeleteError(null);
                          }}
                          className="h-8 px-2"
                          aria-label={t("actions.delete")}
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </>
      )}

      {/* Pagination */}
      {data.totalPages > 1 && (
        <Pagination>
          <PaginationContent>
            <PaginationItem>
              <PaginationPrevious
                label={t("pagination.previous")}
                disabled={data.page <= 1 || isNavigating}
                onClick={() =>
                  navigateWithFilters({ page: Math.max(1, data.page - 1) })
                }
              />
            </PaginationItem>
            {Array.from({ length: data.totalPages }, (_, i) => i + 1)
              .filter(
                (p) =>
                  p === 1 ||
                  p === data.totalPages ||
                  Math.abs(p - data.page) <= 1,
              )
              .map((p) => (
                <PaginationItem key={p}>
                  <PaginationLink
                    isActive={p === data.page}
                    disabled={isNavigating}
                    onClick={() => navigateWithFilters({ page: p })}
                  >
                    {p}
                  </PaginationLink>
                </PaginationItem>
              ))}
            <PaginationItem>
              <PaginationNext
                label={t("pagination.next")}
                disabled={data.page >= data.totalPages || isNavigating}
                onClick={() =>
                  navigateWithFilters({
                    page: Math.min(data.totalPages, data.page + 1),
                  })
                }
              />
            </PaginationItem>
          </PaginationContent>
        </Pagination>
      )}

      {/* Create / Edit Location Dialog */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="sm:max-w-lg">
          <form onSubmit={handleSaveForm} className="space-y-4">
            <DialogHeader>
              <DialogTitle>
                {editingItem
                  ? t("dialogs.editTitle")
                  : t("dialogs.createTitle")}
              </DialogTitle>
              <DialogDescription>
                {editingItem ? t("dialogs.editDesc") : t("dialogs.createDesc")}
              </DialogDescription>
            </DialogHeader>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="loc-level" className="text-xs font-medium">
                  {t("form.levelLabel")}
                </Label>
                <Select
                  value={level}
                  onValueChange={(v) => {
                    const nextLevel = v as LocationLevel;
                    setLevel(nextLevel);
                    if (nextLevel === "city") setParentId("");
                  }}
                >
                  <SelectTrigger id="loc-level">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="city">{t("levels.city")}</SelectItem>
                    <SelectItem value="district">
                      {t("levels.district")}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="loc-sort" className="text-xs font-medium">
                  {t("form.sortOrderLabel")}
                </Label>
                <Input
                  id="loc-sort"
                  type="number"
                  min={0}
                  max={9999}
                  value={sortOrder}
                  onChange={(e) => setSortOrder(e.target.value)}
                />
              </div>
            </div>

            {level === "district" && (
              <div className="space-y-1.5">
                <Label htmlFor="loc-parent" className="text-xs font-medium">
                  {t("form.parentCityLabel")}
                </Label>
                <Select value={parentId} onValueChange={setParentId}>
                  <SelectTrigger id="loc-parent">
                    <SelectValue placeholder={t("form.selectParentCity")} />
                  </SelectTrigger>
                  <SelectContent>
                    {activeCities
                      .filter((c) => c.id !== editingItem?.id)
                      .map((city) => (
                        <SelectItem key={city.id} value={city.id}>
                          {locale === "ar" ? city.nameAr : city.nameEn}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="loc-name-ar" className="text-xs font-medium">
                  {t("form.nameArLabel")}
                </Label>
                <Input
                  id="loc-name-ar"
                  required
                  value={nameAr}
                  onChange={(e) => setNameAr(e.target.value)}
                  placeholder={t("form.nameArPlaceholder")}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="loc-name-en" className="text-xs font-medium">
                  {t("form.nameEnLabel")}
                </Label>
                <Input
                  id="loc-name-en"
                  required
                  value={nameEn}
                  onChange={(e) => {
                    const val = e.target.value;
                    setNameEn(val);
                    if (!editingItem && !slug) {
                      setSlug(slugifyEn(val));
                    }
                  }}
                  placeholder={t("form.nameEnPlaceholder")}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="loc-slug" className="text-xs font-medium">
                {t("form.slugLabel")}
              </Label>
              <Input
                id="loc-slug"
                required
                dir="ltr"
                value={slug}
                onChange={(e) => setSlug(e.target.value.toLowerCase())}
                placeholder="sanaa"
              />
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="size-4 accent-primary"
              />
              <span>{t("form.isActiveLabel")}</span>
            </label>

            {formError && (
              <Alert variant="destructive">
                <AlertDescription className="text-xs">
                  {formError}
                </AlertDescription>
              </Alert>
            )}

            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setFormOpen(false)}
                disabled={isSubmittingForm}
              >
                {t("dialogs.cancelButton")}
              </Button>
              <Button type="submit" isLoading={isSubmittingForm}>
                {editingItem
                  ? t("dialogs.saveButton")
                  : t("dialogs.createButton")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Safe Delete / Reassign Dialog */}
      <Dialog
        open={Boolean(deletingItem)}
        onOpenChange={(open) => {
          if (!open) setDeletingItem(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          {deletingItem && (
            <form onSubmit={handleConfirmDelete} className="space-y-4">
              <DialogHeader>
                <div className="mb-1 flex items-center gap-2">
                  <div className="flex size-9 items-center justify-center rounded-lg bg-destructive/15 text-destructive">
                    <AlertTriangle className="size-5" />
                  </div>
                  <DialogTitle>{t("dialogs.deleteTitle")}</DialogTitle>
                </div>
                <DialogDescription>
                  {t("dialogs.deleteDesc", {
                    name:
                      locale === "ar"
                        ? deletingItem.nameAr
                        : deletingItem.nameEn,
                  })}
                </DialogDescription>
              </DialogHeader>

              {doesLocationRequireReassignment(deletingItem) && (
                <div className="space-y-3">
                  <Alert variant="warning">
                    <AlertTriangle className="size-4" />
                    <AlertDescription className="text-xs">
                      {t("dialogs.inUseWarning", {
                        users: deletingItem.profilesCount,
                        providers: deletingItem.providersCount,
                        services: deletingItem.servicesCount,
                        districts: deletingItem.childrenCount,
                      })}
                    </AlertDescription>
                  </Alert>

                  <div className="space-y-1.5">
                    <Label
                      htmlFor="loc-reassign"
                      className="text-xs font-medium"
                    >
                      {t("dialogs.reassignTargetLabel")}
                    </Label>
                    <Select
                      value={reassignTargetId}
                      onValueChange={setReassignTargetId}
                    >
                      <SelectTrigger id="loc-reassign">
                        <SelectValue
                          placeholder={t("dialogs.selectReplacement")}
                        />
                      </SelectTrigger>
                      <SelectContent>
                        {replacementCandidates.map((cand) => (
                          <SelectItem key={cand.id} value={cand.id}>
                            {locale === "ar" ? cand.nameAr : cand.nameEn}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              )}

              {deleteError && (
                <Alert variant="destructive">
                  <AlertDescription className="text-xs">
                    {deleteError}
                  </AlertDescription>
                </Alert>
              )}

              <DialogFooter className="flex-wrap gap-2">
                {deletingItem.isActive &&
                  doesLocationRequireReassignment(deletingItem) && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleDeactivateInsteadOfDelete}
                      disabled={isDeleting}
                    >
                      {t("dialogs.deactivateInstead")}
                    </Button>
                  )}
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setDeletingItem(null)}
                  disabled={isDeleting}
                >
                  {t("dialogs.cancelButton")}
                </Button>
                <Button
                  type="submit"
                  variant="destructive"
                  isLoading={isDeleting}
                  disabled={
                    isDeleting ||
                    (doesLocationRequireReassignment(deletingItem) &&
                      !reassignTargetId)
                  }
                >
                  {doesLocationRequireReassignment(deletingItem)
                    ? t("dialogs.reassignAndDelete")
                    : t("dialogs.confirmDelete")}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
