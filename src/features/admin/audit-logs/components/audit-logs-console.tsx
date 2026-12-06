"use client";

import * as React from "react";
import {
  Calendar,
  Code2,
  Download,
  ExternalLink,
  History,
  Loader2,
  Lock,
  RotateCcw,
  Search,
  User as UserIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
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
import { Link, usePathname, useRouter } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import { exportAdminAuditLogsCsvAction } from "../actions/audit-log-actions";
import {
  ADMIN_AUDIT_ENTITY_TYPES,
  type AdminAuditEntityType,
  type AdminAuditListResult,
  type AdminAuditLogRecord,
} from "../types";

export interface AuditLogsConsoleProps {
  data: AdminAuditListResult;
  initialAdminId: string;
  initialActionType: string;
  initialEntityType: string;
  initialDateFrom: string;
  initialDateTo: string;
  initialSearch: string;
  locale: Locale;
}

type EntityMessageKey =
  | "entities.user"
  | "entities.admin_role"
  | "entities.provider"
  | "entities.qualification"
  | "entities.category"
  | "entities.subcategory"
  | "entities.service"
  | "entities.service_request"
  | "entities.review"
  | "entities.payment_receipt"
  | "entities.platform_setting"
  | "entities.location"
  | "entities.announcement";

const ENTITY_KEY_MAP: Record<AdminAuditEntityType, EntityMessageKey> = {
  user: "entities.user",
  admin_role: "entities.admin_role",
  provider: "entities.provider",
  qualification: "entities.qualification",
  category: "entities.category",
  subcategory: "entities.subcategory",
  service: "entities.service",
  service_request: "entities.service_request",
  review: "entities.review",
  payment_receipt: "entities.payment_receipt",
  platform_setting: "entities.platform_setting",
  location: "entities.location",
  announcement: "entities.announcement",
};

function resolveEntityMessageKey(entityType: string): EntityMessageKey | null {
  if (entityType in ENTITY_KEY_MAP) {
    return ENTITY_KEY_MAP[entityType as AdminAuditEntityType];
  }
  return null;
}

function formatDateTime(value: string, locale: Locale): string {
  if (!value) return "—";
  try {
    return new Intl.DateTimeFormat(locale === "ar" ? "ar-YE" : "en-US", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(value));
  } catch {
    return value;
  }
}

const KNOWN_AUDIT_ACTIONS = new Set([
  "suspend_user",
  "reactivate_user",
  "create_category",
  "update_category",
  "activate_category",
  "deactivate_category",
  "reorder_category",
  "reassign_category_services",
  "delete_category",
  "create_subcategory",
  "update_subcategory",
  "activate_subcategory",
  "deactivate_subcategory",
  "delete_subcategory",
  "approve_provider_verification",
  "reject_provider_verification",
  "revoke_provider_verification",
  "approve_qualification",
  "reject_qualification",
  "unpublish_provider_profile",
  "publish_provider_profile",
  "hide_review",
  "unhide_review",
  "delete_review",
  "assign_admin_role",
  "update_admin_role",
  "deactivate_admin_role",
  "reactivate_admin_role",
  "update_platform_setting",
  "create_location",
  "update_location",
  "activate_location",
  "deactivate_location",
  "reorder_location",
  "delete_location",
  "send_system_announcement",
  "run_auto_cancel_requests",
]);

const EXTRA_AUDIT_ENTITIES = new Set([
  "provider_identity",
  "request_dispute",
  "safety_report",
  "trust_violation_ledger",
]);

function humanizeCode(code: string): string {
  return code
    .replace(/_/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function AuditLogsConsole({
  data,
  initialAdminId,
  initialActionType,
  initialEntityType,
  initialDateFrom,
  initialDateTo,
  initialSearch,
  locale,
}: AuditLogsConsoleProps) {
  const t = useTranslations("AdminAuditLogs");
  const tAdmin = useTranslations("Admin");
  const router = useRouter();
  const pathname = usePathname();
  const [isNavigating, startTransition] = React.useTransition();

  const [searchInput, setSearchInput] = React.useState(initialSearch);
  const [dateFromInput, setDateFromInput] = React.useState(initialDateFrom);
  const [dateToInput, setDateToInput] = React.useState(initialDateTo);
  const [inspectRecord, setInspectRecord] =
    React.useState<AdminAuditLogRecord | null>(null);
  const [isExportingCsv, setIsExportingCsv] = React.useState(false);
  const [csvNotice, setCsvNotice] = React.useState<{
    tone: "error" | "info";
    message: string;
  } | null>(null);

  React.useEffect(() => {
    setSearchInput(initialSearch);
    setDateFromInput(initialDateFrom);
    setDateToInput(initialDateTo);
  }, [initialDateFrom, initialDateTo, initialSearch]);

  const navigateWithFilters = React.useCallback(
    (next: {
      adminId?: string;
      actionType?: string;
      entityType?: string;
      dateFrom?: string;
      dateTo?: string;
      q?: string;
      page?: number;
    }) => {
      const params = new URLSearchParams();
      const adminVal = next.adminId ?? initialAdminId;
      const actionVal = next.actionType ?? initialActionType;
      const entityVal = next.entityType ?? initialEntityType;
      const fromVal = next.dateFrom ?? dateFromInput;
      const toVal = next.dateTo ?? dateToInput;
      const qVal = (next.q ?? searchInput).trim();
      const pageVal = next.page ?? 1;

      if (adminVal && adminVal !== "all") params.set("adminId", adminVal);
      if (actionVal && actionVal !== "all") params.set("action", actionVal);
      if (entityVal && entityVal !== "all") params.set("entity", entityVal);
      if (fromVal) params.set("dateFrom", fromVal);
      if (toVal) params.set("dateTo", toVal);
      if (qVal) params.set("q", qVal);
      if (pageVal > 1) params.set("page", String(pageVal));

      const qs = params.toString();
      startTransition(() => {
        router.push(qs ? `${pathname}?${qs}` : pathname);
      });
    },
    [
      dateFromInput,
      dateToInput,
      initialActionType,
      initialAdminId,
      initialEntityType,
      pathname,
      router,
      searchInput,
    ],
  );

  const handleSubmitFilters = (e: React.FormEvent) => {
    e.preventDefault();
    navigateWithFilters({
      q: searchInput,
      dateFrom: dateFromInput,
      dateTo: dateToInput,
      page: 1,
    });
  };

  const handleReset = () => {
    setSearchInput("");
    setDateFromInput("");
    setDateToInput("");
    setCsvNotice(null);
    startTransition(() => {
      router.push(pathname);
    });
  };

  const handleExportCsv = async () => {
    if (isExportingCsv) return;
    setIsExportingCsv(true);
    setCsvNotice(null);

    try {
      const result = await exportAdminAuditLogsCsvAction(
        {
          adminId: initialAdminId,
          actionType: initialActionType,
          entityType: initialEntityType,
          dateFrom: initialDateFrom,
          dateTo: initialDateTo,
          search: initialSearch,
        },
        locale,
      );

      if (!result.success) {
        setCsvNotice({ tone: "error", message: result.error.message });
        return;
      }

      const blob = new Blob([result.data.csvContent], {
        type: "text/csv;charset=utf-8;",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = result.data.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      setCsvNotice({
        tone: "info",
        message: result.data.truncated
          ? t("csv.exportTruncated", { count: result.data.rowCount })
          : t("csv.exportSuccess", { count: result.data.rowCount }),
      });
    } catch {
      setCsvNotice({ tone: "error", message: t("csv.exportError") });
    } finally {
      setIsExportingCsv(false);
    }
  };

  const hasActiveFilters =
    initialAdminId !== "all" ||
    initialActionType !== "all" ||
    initialEntityType !== "all" ||
    Boolean(initialDateFrom) ||
    Boolean(initialDateTo) ||
    Boolean(initialSearch.trim());

  const getEntityLabel = (entityType: string): string => {
    const key = resolveEntityMessageKey(entityType);
    if (key) return t(key);
    if (EXTRA_AUDIT_ENTITIES.has(entityType)) {
      return tAdmin(
        `recentAudit.entities.${entityType as "provider_identity" | "request_dispute" | "safety_report" | "trust_violation_ledger"}`,
      );
    }
    return humanizeCode(entityType);
  };

  const getActionLabel = (actionType: string): string => {
    if (KNOWN_AUDIT_ACTIONS.has(actionType)) {
      return tAdmin(
        `recentAudit.actions.${actionType as "suspend_user"}`,
      );
    }
    return humanizeCode(actionType);
  };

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

        <div className="flex flex-wrap items-center gap-2">
          {isNavigating && (
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" />
              <span>{t("loading")}</span>
            </span>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleExportCsv}
            disabled={isExportingCsv || data.totalCount === 0}
            className="min-h-10 gap-1.5"
          >
            {isExportingCsv ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Download className="size-3.5" />
            )}
            <span>
              {isExportingCsv ? t("csv.exporting") : t("csv.exportButton")}
            </span>
          </Button>
        </div>
      </div>

      {/* Immutability Read-Only Banner */}
      <Alert className="border-primary/30 bg-primary/5">
        <Lock className="size-4 text-primary" />
        <AlertTitle className="text-sm font-semibold">
          {t("immutabilityBanner.title")}
        </AlertTitle>
        <AlertDescription className="text-xs leading-relaxed text-muted-foreground">
          {t("immutabilityBanner.description")}
        </AlertDescription>
      </Alert>

      {csvNotice && (
        <Alert
          variant={csvNotice.tone === "error" ? "destructive" : "info"}
          className="py-2.5"
        >
          <AlertDescription className="text-xs">
            {csvNotice.message}
          </AlertDescription>
        </Alert>
      )}

      {/* Filter Toolbar */}
      <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
        <CardContent className="space-y-4 p-4 sm:p-5">
          <form onSubmit={handleSubmitFilters} className="space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="search"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder={t("filters.searchPlaceholder")}
                  aria-label={t("filters.searchLabel")}
                  className="min-h-10 ps-9"
                />
              </div>
              <Button
                type="submit"
                disabled={isNavigating}
                className="min-h-10"
              >
                {t("filters.applyButton")}
              </Button>
              {hasActiveFilters && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleReset}
                  className="min-h-10 gap-1.5 text-muted-foreground"
                >
                  <RotateCcw className="size-3.5" />
                  <span>{t("filters.resetButton")}</span>
                </Button>
              )}
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
              {/* Admin Actor */}
              <Select
                value={initialAdminId}
                onValueChange={(value) =>
                  navigateWithFilters({ adminId: value, page: 1 })
                }
              >
                <SelectTrigger className="min-h-10 text-xs">
                  <SelectValue placeholder={t("filters.adminAll")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("filters.adminAll")}</SelectItem>
                  {data.actors.map((actor) => (
                    <SelectItem key={actor.id} value={actor.id}>
                      {actor.fullName ?? actor.id.slice(0, 8)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {/* Entity Type */}
              <Select
                value={initialEntityType}
                onValueChange={(value) =>
                  navigateWithFilters({ entityType: value, page: 1 })
                }
              >
                <SelectTrigger className="min-h-10 text-xs">
                  <SelectValue placeholder={t("filters.entityAll")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("filters.entityAll")}</SelectItem>
                  {ADMIN_AUDIT_ENTITY_TYPES.map((entityType) => (
                    <SelectItem key={entityType} value={entityType}>
                      {getEntityLabel(entityType)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {/* Action Type */}
              <Select
                value={initialActionType}
                onValueChange={(value) =>
                  navigateWithFilters({ actionType: value, page: 1 })
                }
              >
                <SelectTrigger className="min-h-10 text-xs">
                  <SelectValue placeholder={t("filters.actionAll")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("filters.actionAll")}</SelectItem>
                  {data.actionTypes.map((actionType) => (
                    <SelectItem key={actionType} value={actionType}>
                      {getActionLabel(actionType)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {/* Date From */}
              <div className="relative">
                <Input
                  type="date"
                  value={dateFromInput}
                  onChange={(e) => setDateFromInput(e.target.value)}
                  aria-label={t("filters.dateFrom")}
                  className="min-h-10 text-xs"
                />
              </div>

              {/* Date To */}
              <div className="relative">
                <Input
                  type="date"
                  value={dateToInput}
                  onChange={(e) => setDateToInput(e.target.value)}
                  aria-label={t("filters.dateTo")}
                  className="min-h-10 text-xs"
                />
              </div>
            </div>
          </form>

          <div className="flex items-center justify-between border-t border-border/65 pt-2.5 text-xs text-muted-foreground">
            <span className="font-numeric">
              {t("filters.resultsCount", { count: data.totalCount })}
            </span>
            <span className="font-numeric">
              {t("filters.pageOf", {
                page: data.page,
                totalPages: data.totalPages,
              })}
            </span>
          </div>
        </CardContent>
      </Card>

      {/* Results */}
      {data.items.length === 0 ? (
        <Card className="border-dashed border-border/80 bg-emerald-card-gradient shadow-xs">
          <CardContent className="flex flex-col items-center justify-center py-14 text-center">
            <History className="mb-3 size-8 text-muted-foreground/60" />
            <h3 className="text-base font-semibold text-foreground">
              {t("empty.title")}
            </h3>
            <p className="mt-1 max-w-md text-xs text-muted-foreground">
              {hasActiveFilters
                ? t("empty.filteredDescription")
                : t("empty.defaultDescription")}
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
                    <th className="px-4 py-3 text-start">{t("table.timestamp")}</th>
                    <th className="px-4 py-3 text-start">{t("table.admin")}</th>
                    <th className="px-4 py-3 text-start">{t("table.action")}</th>
                    <th className="px-4 py-3 text-start">{t("table.entity")}</th>
                    <th className="px-4 py-3 text-start">{t("table.reason")}</th>
                    <th className="px-4 py-3 text-end">{t("table.details")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/65">
                  {data.items.map((item) => {
                    const hasPayload =
                      data.canInspectPayloads &&
                      Boolean(item.previousData || item.newData);
                    return (
                      <tr
                        key={item.id}
                        className="transition-colors hover:bg-surface/65"
                      >
                        <td className="font-numeric whitespace-nowrap px-4 py-3 text-xs text-muted-foreground">
                          <span className="inline-flex items-center gap-1.5">
                            <Calendar className="size-3 shrink-0" />
                            <span>{formatDateTime(item.createdAt, locale)}</span>
                          </span>
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <div className="flex items-center gap-1.5 font-medium text-foreground">
                            <UserIcon className="size-3.5 shrink-0 text-primary" />
                            <span>
                              {item.adminName ?? t("table.unknownAdmin")}
                            </span>
                          </div>
                          {item.adminEmail && (
                            <p className="truncate text-[11px] text-muted-foreground">
                              {item.adminEmail}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <Badge variant="outline" className="text-[11px]">
                            {getActionLabel(item.actionType)}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <div className="flex flex-col items-start gap-1">
                            <Badge variant="secondary" className="text-[11px]">
                              {getEntityLabel(item.entityType)}
                            </Badge>
                            <span className="font-mono text-[10px] text-muted-foreground">
                              {item.entityId.length > 24
                                ? `${item.entityId.slice(0, 24)}…`
                                : item.entityId}
                            </span>
                          </div>
                        </td>
                        <td className="max-w-xs px-4 py-3 text-xs text-muted-foreground">
                          <p className="line-clamp-2 text-foreground">
                            {item.reason ?? "—"}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-1.5">
                            {hasPayload && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => setInspectRecord(item)}
                                className="h-8 gap-1 text-xs"
                              >
                                <Code2 className="size-3.5" />
                                <span>{t("table.inspectDiff")}</span>
                              </Button>
                            )}
                            {item.targetHref && (
                              <Button
                                asChild
                                variant="ghost"
                                size="sm"
                                className="h-8 px-2"
                                title={t("table.openEntity")}
                              >
                                <Link href={item.targetHref}>
                                  <ExternalLink className="size-3.5" />
                                </Link>
                              </Button>
                            )}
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
            {data.items.map((item) => {
              const hasPayload =
                data.canInspectPayloads &&
                Boolean(item.previousData || item.newData);
              return (
                <Card
                  key={item.id}
                  className="border border-border/90 bg-emerald-card-gradient shadow-xs"
                >
                  <CardContent className="space-y-2.5 p-4 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Badge variant="outline" className="text-[10px]">
                        {getActionLabel(item.actionType)}
                      </Badge>
                      <span className="font-numeric text-[11px] text-muted-foreground">
                        {formatDateTime(item.createdAt, locale)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-foreground">
                        {item.adminName ?? t("table.unknownAdmin")}
                      </span>
                      <Badge variant="secondary" className="text-[10px]">
                        {getEntityLabel(item.entityType)}
                      </Badge>
                    </div>
                    {item.reason && (
                      <p className="text-foreground">{item.reason}</p>
                    )}
                    <div className="flex flex-wrap gap-2 border-t border-border/60 pt-2">
                      {hasPayload && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setInspectRecord(item)}
                          className="h-8 gap-1 text-xs"
                        >
                          <Code2 className="size-3.5" />
                          <span>{t("table.inspectDiff")}</span>
                        </Button>
                      )}
                      {item.targetHref && (
                        <Button
                          asChild
                          variant="ghost"
                          size="sm"
                          className="h-8 gap-1 text-xs"
                        >
                          <Link href={item.targetHref}>
                            <span>{t("table.openEntity")}</span>
                            <ExternalLink className="size-3" />
                          </Link>
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {/* Pagination */}
          {data.totalPages > 1 && (
            <Pagination className="pt-2">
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
        </>
      )}

      {/* Before / After Payload Diff Modal */}
      <Dialog
        open={Boolean(inspectRecord)}
        onOpenChange={(open) => {
          if (!open) setInspectRecord(null);
        }}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          {inspectRecord && (
            <div className="space-y-4">
              <DialogHeader>
                <DialogTitle>{t("diffModal.title")}</DialogTitle>
                <DialogDescription>
                  {getActionLabel(inspectRecord.actionType)} ·{" "}
                  {getEntityLabel(inspectRecord.entityType)} (
                  {inspectRecord.entityId})
                </DialogDescription>
              </DialogHeader>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold text-muted-foreground">
                    {t("diffModal.previousData")}
                  </p>
                  <pre
                    dir="ltr"
                    className="max-h-72 overflow-auto rounded-lg border border-border/80 bg-muted/40 p-3 font-mono text-[11px] text-foreground"
                  >
                    {inspectRecord.previousData
                      ? JSON.stringify(inspectRecord.previousData, null, 2)
                      : t("diffModal.noData")}
                  </pre>
                </div>

                <div className="space-y-1.5">
                  <p className="text-xs font-semibold text-muted-foreground">
                    {t("diffModal.newData")}
                  </p>
                  <pre
                    dir="ltr"
                    className="max-h-72 overflow-auto rounded-lg border border-border/80 bg-muted/40 p-3 font-mono text-[11px] text-foreground"
                  >
                    {inspectRecord.newData
                      ? JSON.stringify(inspectRecord.newData, null, 2)
                      : t("diffModal.noData")}
                  </pre>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
