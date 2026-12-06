"use client";

import * as React from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  Flag,
  RefreshCw,
  Scale,
  Search,
  ShieldAlert,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Label } from "@/components/ui/label";
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Link, useRouter } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import type {
  SafetyReportCategory,
  SafetyReportResolutionAction,
  SafetyReportStatus,
  SafetyReportSummaryItem,
  SafetyReportTargetType,
} from "@/types/dispute";
import {
  listAdminDisputeCasesAction,
  listAdminSafetyReportsAction,
  manageAdminSafetyReportAction,
} from "../actions/admin-disputes-actions";
import type {
  AdminDisputesQueueResult,
  AdminSafetyReportsQueueResult,
} from "../types";

export interface AdminDisputesConsoleProps {
  initialDisputes: AdminDisputesQueueResult | null;
  initialReports: AdminSafetyReportsQueueResult | null;
  initialDisputesError?: string | null;
  initialReportsError?: string | null;
  initialTab?: "disputes" | "reports";
  canReadDisputes: boolean;
  canReadReports: boolean;
  canManageReports: boolean;
  canReadRequests?: boolean;
  locale: Locale;
}

const KNOWN_REPORT_CATEGORIES = new Set<SafetyReportCategory>([
  "fraud_or_impersonation",
  "harassment",
  "misleading_service",
  "prohibited_conduct",
  "spam_or_abuse",
  "other",
]);

const KNOWN_TARGET_TYPES = new Set<SafetyReportTargetType>([
  "provider_profile",
  "service",
  "user",
  "platform_safety",
]);

function formatDate(iso: string | null, locale: Locale): string {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat(locale === "ar" ? "ar-YE" : "en-US", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function buildPageNumbers(current: number, totalPages: number): number[] {
  const pages: number[] = [];
  for (let p = 1; p <= totalPages; p += 1) {
    if (p === 1 || p === totalPages || Math.abs(p - current) <= 1) {
      pages.push(p);
    }
  }
  return pages;
}

export function AdminDisputesConsole({
  initialDisputes,
  initialReports,
  initialDisputesError = null,
  initialReportsError = null,
  initialTab,
  canReadDisputes,
  canReadReports,
  canManageReports,
  canReadRequests = false,
  locale,
}: AdminDisputesConsoleProps) {
  const t = useTranslations("AdminDisputes");
  const tSafety = useTranslations("SafetyReports");
  const tPagination = useTranslations("Pagination");
  const router = useRouter();

  const defaultTab =
    initialTab ?? (canReadDisputes ? "disputes" : "reports");
  const [activeTab, setActiveTab] = React.useState<string>(defaultTab);

  // Disputes queue state
  const [disputesData, setDisputesData] =
    React.useState<AdminDisputesQueueResult>(
      initialDisputes ?? { items: [], total: 0, page: 1, pageSize: 20 },
    );
  const [disputesLoadError, setDisputesLoadError] = React.useState<
    string | null
  >(initialDisputesError);
  const [disputeSearch, setDisputeSearch] = React.useState("");
  const [disputeStatus, setDisputeStatus] = React.useState("all");
  const [disputePriority, setDisputePriority] = React.useState("all");
  const [assignedToMe, setAssignedToMe] = React.useState(false);
  const [isLoadingDisputes, setIsLoadingDisputes] = React.useState(false);

  // Safety reports queue state
  const [reportsData, setReportsData] =
    React.useState<AdminSafetyReportsQueueResult>(
      initialReports ?? { items: [], total: 0, page: 1, pageSize: 20 },
    );
  const [reportsLoadError, setReportsLoadError] = React.useState<string | null>(
    initialReportsError,
  );
  const [reportSearch, setReportSearch] = React.useState("");
  const [reportStatus, setReportStatus] = React.useState("all");
  const [isLoadingReports, setIsLoadingReports] = React.useState(false);
  const [selectedReport, setSelectedReport] =
    React.useState<SafetyReportSummaryItem | null>(null);
  const [nextReportStatus, setNextReportStatus] =
    React.useState<Exclude<SafetyReportStatus, "submitted">>("resolved");
  const [resolutionAction, setResolutionAction] =
    React.useState<SafetyReportResolutionAction>("no_violation_found");
  const [findingsInput, setFindingsInput] = React.useState("");
  const [publicReasonInput, setPublicReasonInput] = React.useState("");
  const [internalNoteInput, setInternalNoteInput] = React.useState("");
  const [isSavingReport, setIsSavingReport] = React.useState(false);
  const [feedback, setFeedback] = React.useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const fetchDisputes = async (page = 1) => {
    if (!canReadDisputes) return;
    setIsLoadingDisputes(true);
    setDisputesLoadError(null);
    try {
      const res = await listAdminDisputeCasesAction(
        {
          status: disputeStatus,
          priority: disputePriority,
          search: disputeSearch,
          assignedToMe,
          page,
          pageSize: disputesData.pageSize || 20,
        },
        locale,
      );
      if (res.success) {
        setDisputesData(res.data);
      } else {
        setDisputesLoadError(res.error.message);
      }
    } catch {
      setDisputesLoadError(t("errors.loadFailed"));
    } finally {
      setIsLoadingDisputes(false);
    }
  };

  const fetchReports = async (page = 1) => {
    if (!canReadReports) return;
    setIsLoadingReports(true);
    setReportsLoadError(null);
    try {
      const res = await listAdminSafetyReportsAction(
        {
          status: reportStatus,
          search: reportSearch,
          page,
          pageSize: reportsData.pageSize || 20,
        },
        locale,
      );
      if (res.success) {
        setReportsData(res.data);
      } else {
        setReportsLoadError(res.error.message);
      }
    } catch {
      setReportsLoadError(t("errors.loadFailed"));
    } finally {
      setIsLoadingReports(false);
    }
  };

  const handleSaveSafetyReport = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedReport || !canManageReports) return;
    setFeedback(null);
    setIsSavingReport(true);
    try {
      const res = await manageAdminSafetyReportAction(
        {
          reportId: selectedReport.id,
          status: nextReportStatus,
          resolutionAction:
            nextReportStatus === "resolved" || nextReportStatus === "dismissed"
              ? resolutionAction
              : null,
          findingsSummary: findingsInput.trim() || null,
          participantVisibleReason: publicReasonInput.trim() || null,
          internalNote: internalNoteInput.trim() || null,
        },
        locale,
      );
      if (!res.success) {
        setFeedback({ type: "error", message: res.error.message });
        return;
      }
      setFeedback({ type: "success", message: t("reports.savedSuccess") });
      setSelectedReport(null);
      setFindingsInput("");
      setPublicReasonInput("");
      setInternalNoteInput("");
      await fetchReports(reportsData.page);
      router.refresh();
    } finally {
      setIsSavingReport(false);
    }
  };

  const disputesTotalPages = Math.max(
    1,
    Math.ceil(disputesData.total / Math.max(1, disputesData.pageSize || 20)),
  );
  const reportsTotalPages = Math.max(
    1,
    Math.ceil(reportsData.total / Math.max(1, reportsData.pageSize || 20)),
  );

  const renderPaginationBar = (params: {
    page: number;
    totalPages: number;
    totalCount: number;
    pageSize: number;
    busy: boolean;
    onSelectPage: (nextPage: number) => void;
  }) => {
    const { page, totalPages, totalCount, pageSize, busy, onSelectPage } =
      params;
    if (totalPages <= 1) return null;

    const visiblePages = buildPageNumbers(page, totalPages);
    const from = (page - 1) * pageSize + 1;
    const to = Math.min(page * pageSize, totalCount);

    return (
      <div className="flex flex-col items-center justify-between gap-3 border-t border-border/70 pt-4 sm:flex-row">
        <p className="font-numeric text-xs text-muted-foreground">
          {t("paginationSummary", {
            from,
            to,
            total: totalCount,
          })}
        </p>
        <Pagination className="mx-0 w-auto">
          <PaginationContent>
            <PaginationItem>
              <PaginationPrevious
                label={tPagination("previous")}
                disabled={page <= 1 || busy}
                onClick={() => onSelectPage(Math.max(1, page - 1))}
              />
            </PaginationItem>
            {visiblePages.map((p, idx) => {
              const prev = visiblePages[idx - 1];
              const showGap = prev !== undefined && p - prev > 1;
              return (
                <React.Fragment key={p}>
                  {showGap && (
                    <PaginationItem>
                      <PaginationEllipsis />
                    </PaginationItem>
                  )}
                  <PaginationItem>
                    <PaginationLink
                      isActive={p === page}
                      disabled={busy}
                      onClick={() => onSelectPage(p)}
                    >
                      {p}
                    </PaginationLink>
                  </PaginationItem>
                </React.Fragment>
              );
            })}
            <PaginationItem>
              <PaginationNext
                label={tPagination("next")}
                disabled={page >= totalPages || busy}
                onClick={() => onSelectPage(Math.min(totalPages, page + 1))}
              />
            </PaginationItem>
          </PaginationContent>
        </Pagination>
      </div>
    );
  };

  return (
    <div className="space-y-6" data-admin-disputes-console="true">
      <div className="space-y-1">
        <div className="flex items-center gap-2 text-primary">
          <Scale className="size-5 shrink-0" aria-hidden="true" />
          <h2 className="font-heading text-xl font-bold text-foreground sm:text-2xl">
            {t("pageTitle")}
          </h2>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground sm:text-sm">
          {t("pageSubtitle")}
        </p>
      </div>

      {feedback && (
        <Alert variant={feedback.type === "error" ? "destructive" : "success"}>
          {feedback.type === "success" ? (
            <CheckCircle2 className="size-4" aria-hidden="true" />
          ) : (
            <AlertCircle className="size-4" aria-hidden="true" />
          )}
          <AlertDescription className="text-xs">
            {feedback.message}
          </AlertDescription>
        </Alert>
      )}

      <Tabs
        value={activeTab}
        onValueChange={setActiveTab}
        className="space-y-4"
      >
        <TabsList className="grid w-full max-w-md grid-cols-2">
          <TabsTrigger
            value="disputes"
            disabled={!canReadDisputes}
            className="gap-1.5 text-xs"
          >
            <Scale className="size-3.5" aria-hidden="true" />
            <span>
              {t("tabs.disputes")} ({disputesData.total})
            </span>
          </TabsTrigger>
          <TabsTrigger
            value="reports"
            disabled={!canReadReports}
            className="gap-1.5 text-xs"
          >
            <Flag className="size-3.5" aria-hidden="true" />
            <span>
              {t("tabs.reports")} ({reportsData.total})
            </span>
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: Transaction Disputes Queue */}
        {canReadDisputes && (
          <TabsContent value="disputes" className="space-y-4">
            <Card className="border-border/80">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-semibold">
                  {t("disputes.queueTitle")}
                </CardTitle>
                <CardDescription className="text-xs">
                  {t("disputes.queueDesc")}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-4">
                  <div className="relative sm:col-span-2">
                    <Search
                      className="pointer-events-none absolute start-2.5 top-2.5 size-4 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <Input
                      value={disputeSearch}
                      onChange={(e) => setDisputeSearch(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void fetchDisputes(1);
                        }
                      }}
                      placeholder={t("disputes.searchPlaceholder")}
                      className="ps-8 text-xs"
                    />
                  </div>
                  <Select
                    value={disputeStatus}
                    onValueChange={setDisputeStatus}
                  >
                    <SelectTrigger className="text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">
                        {t("filters.allStatuses")}
                      </SelectItem>
                      <SelectItem value="submitted">
                        {t("statuses.submitted")}
                      </SelectItem>
                      <SelectItem value="under_review">
                        {t("statuses.under_review")}
                      </SelectItem>
                      <SelectItem value="awaiting_evidence">
                        {t("statuses.awaiting_evidence")}
                      </SelectItem>
                      <SelectItem value="awaiting_response">
                        {t("statuses.awaiting_response")}
                      </SelectItem>
                      <SelectItem value="appealed">
                        {t("statuses.appealed")}
                      </SelectItem>
                      <SelectItem value="resolved">
                        {t("statuses.resolved")}
                      </SelectItem>
                      <SelectItem value="dismissed">
                        {t("statuses.dismissed")}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  <Select
                    value={disputePriority}
                    onValueChange={setDisputePriority}
                  >
                    <SelectTrigger className="text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">
                        {t("filters.allPriorities")}
                      </SelectItem>
                      <SelectItem value="urgent">
                        {t("priorities.urgent")}
                      </SelectItem>
                      <SelectItem value="high">
                        {t("priorities.high")}
                      </SelectItem>
                      <SelectItem value="normal">
                        {t("priorities.normal")}
                      </SelectItem>
                      <SelectItem value="low">{t("priorities.low")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={assignedToMe}
                      onChange={(e) => setAssignedToMe(e.target.checked)}
                    />
                    <span>{t("filters.assignedToMe")}</span>
                  </label>
                  <Button
                    type="button"
                    size="sm"
                    disabled={isLoadingDisputes}
                    onClick={() => void fetchDisputes(1)}
                  >
                    {t("filters.apply")}
                  </Button>
                </div>

                {disputesLoadError ? (
                  <Alert variant="destructive">
                    <AlertCircle className="size-4" aria-hidden="true" />
                    <AlertTitle className="text-xs font-semibold">
                      {t("errors.loadFailed")}
                    </AlertTitle>
                    <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span>{disputesLoadError}</span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isLoadingDisputes}
                        onClick={() => void fetchDisputes(disputesData.page)}
                        className="h-7 gap-1 text-xs"
                      >
                        <RefreshCw className="size-3" aria-hidden="true" />
                        <span>{t("retryButton")}</span>
                      </Button>
                    </AlertDescription>
                  </Alert>
                ) : disputesData.items.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border/80 bg-muted/20 py-8 text-center text-xs text-muted-foreground">
                    {t("disputes.empty")}
                  </p>
                ) : (
                  <>
                    {/* Desktop 5-Column Table */}
                    <div className="hidden overflow-x-auto md:block">
                      <table className="w-full text-start text-xs">
                        <thead>
                          <tr className="border-b border-border/70 text-muted-foreground">
                            <th className="py-2.5 pe-3 text-start font-semibold">
                              {t("disputes.colCase")}
                            </th>
                            <th className="py-2.5 px-3 text-start font-semibold">
                              {t("disputes.colParties")}
                            </th>
                            <th className="py-2.5 px-3 text-start font-semibold">
                              {t("disputes.colStatus")}
                            </th>
                            <th className="py-2.5 px-3 text-start font-semibold">
                              {t("disputes.colSla")}
                            </th>
                            <th className="py-2.5 ps-3 text-end font-semibold">
                              {t("disputes.colAction")}
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border/50">
                          {disputesData.items.map((item) => {
                            const serviceTitle =
                              locale === "ar"
                                ? item.serviceTitleAr ||
                                  item.serviceTitleEn ||
                                  "—"
                                : item.serviceTitleEn ||
                                  item.serviceTitleAr ||
                                  "—";

                            return (
                              <tr key={item.id} className="hover:bg-muted/20">
                                <td className="space-y-1 py-3 pe-3">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-mono font-bold text-foreground">
                                      {item.caseNumber}
                                    </span>
                                    <Badge
                                      variant={
                                        item.priority === "urgent" ||
                                        item.priority === "high"
                                          ? "destructive"
                                          : "outline"
                                      }
                                      className="text-[10px]"
                                    >
                                      {t(`priorities.${item.priority}`)}
                                    </Badge>
                                  </div>
                                  <p className="text-[11px] text-muted-foreground">
                                    {serviceTitle}
                                  </p>
                                </td>
                                <td className="space-y-0.5 px-3 py-3 text-[11px]">
                                  <p className="font-medium text-foreground">
                                    {item.customerName || "—"} ↔{" "}
                                    {item.providerName || "—"}
                                  </p>
                                  <p className="text-muted-foreground">
                                    {t("disputes.reviewerLabel")}:{" "}
                                    {item.assignedAdminName ||
                                      t("disputes.unassigned")}
                                  </p>
                                </td>
                                <td className="space-y-1 px-3 py-3">
                                  <Badge
                                    variant={
                                      item.status === "appealed"
                                        ? "destructive"
                                          : "secondary"
                                    }
                                    className="text-[10px]"
                                  >
                                    {t(`statuses.${item.status}`)}
                                  </Badge>
                                  {item.evidenceCount > 0 && (
                                    <span className="font-numeric block text-[10px] text-muted-foreground">
                                      {t("disputes.evidenceCount", {
                                        count: item.evidenceCount,
                                      })}
                                    </span>
                                  )}
                                </td>
                                <td className="font-numeric px-3 py-3 text-[11px]">
                                  {item.adminHandlingOverdueAt ? (
                                    <span className="inline-flex items-center gap-1 font-semibold text-destructive">
                                      <ShieldAlert
                                        className="size-3"
                                        aria-hidden="true"
                                      />
                                      {t("disputes.slaOverdue")}
                                    </span>
                                  ) : item.adminHandlingDeadlineAt ? (
                                    <span className="inline-flex items-center gap-1 text-muted-foreground">
                                      <Clock
                                        className="size-3"
                                        aria-hidden="true"
                                      />
                                      {formatDate(
                                        item.adminHandlingDeadlineAt,
                                        locale,
                                      )}
                                    </span>
                                  ) : (
                                    "—"
                                  )}
                                </td>
                                <td className="py-3 ps-3 text-end">
                                  <div className="inline-flex items-center gap-1.5">
                                    {canReadRequests && (
                                      <Button
                                        asChild
                                        size="sm"
                                        variant="ghost"
                                        className="h-7 gap-1 px-2 text-[11px]"
                                      >
                                        <Link
                                          href={`/admin/requests/${item.requestId}`}
                                        >
                                          <FileText
                                            className="size-3"
                                            aria-hidden="true"
                                          />
                                          <span>
                                            {t("detail.openRequestLink")}
                                          </span>
                                        </Link>
                                      </Button>
                                    )}
                                    <Button
                                      asChild
                                      size="sm"
                                      variant="outline"
                                      className="h-7 gap-1 text-xs"
                                    >
                                      <Link href={`/admin/disputes/${item.id}`}>
                                        <span>{t("disputes.openCase")}</span>
                                        <ExternalLink
                                          className="size-3"
                                          aria-hidden="true"
                                        />
                                      </Link>
                                    </Button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Responsive Mobile Cards (< md) */}
                    <div
                      data-disputes-mobile-list="true"
                      className="space-y-3 md:hidden"
                    >
                      {disputesData.items.map((item) => {
                        const serviceTitle =
                          locale === "ar"
                            ? item.serviceTitleAr || item.serviceTitleEn || "—"
                            : item.serviceTitleEn || item.serviceTitleAr || "—";

                        return (
                          <div
                            key={item.id}
                            className="space-y-2.5 rounded-xl border border-border/80 bg-surface/65 p-3.5 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono font-bold text-foreground">
                                  {item.caseNumber}
                                </span>
                                <Badge
                                  variant={
                                    item.priority === "urgent" ||
                                    item.priority === "high"
                                      ? "destructive"
                                      : "outline"
                                  }
                                  className="text-[10px]"
                                >
                                  {t(`priorities.${item.priority}`)}
                                </Badge>
                              </div>
                              <Badge
                                variant={
                                  item.status === "appealed"
                                    ? "destructive"
                                    : "secondary"
                                }
                                className="text-[10px]"
                              >
                                {t(`statuses.${item.status}`)}
                              </Badge>
                            </div>

                            <p className="font-medium text-foreground">
                              {serviceTitle}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              {item.customerName || "—"} ↔{" "}
                              {item.providerName || "—"}
                            </p>

                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                              <span>
                                {t("disputes.reviewerLabel")}:{" "}
                                {item.assignedAdminName ||
                                  t("disputes.unassigned")}
                              </span>
                              {item.adminHandlingOverdueAt ? (
                                <span className="inline-flex items-center gap-1 font-semibold text-destructive">
                                  <ShieldAlert
                                    className="size-3"
                                    aria-hidden="true"
                                  />
                                  {t("disputes.slaOverdue")}
                                </span>
                              ) : item.adminHandlingDeadlineAt ? (
                                <span className="font-numeric inline-flex items-center gap-1">
                                  <Clock
                                    className="size-3"
                                    aria-hidden="true"
                                  />
                                  {formatDate(
                                    item.adminHandlingDeadlineAt,
                                    locale,
                                  )}
                                </span>
                              ) : null}
                            </div>

                            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border/60 pt-2.5">
                              {canReadRequests && (
                                <Button
                                  asChild
                                  size="sm"
                                  variant="ghost"
                                  className="h-8 gap-1 text-xs"
                                >
                                  <Link
                                    href={`/admin/requests/${item.requestId}`}
                                  >
                                    <FileText
                                      className="size-3"
                                      aria-hidden="true"
                                    />
                                    <span>{t("detail.openRequestLink")}</span>
                                  </Link>
                                </Button>
                              )}
                              <Button
                                asChild
                                size="sm"
                                variant="outline"
                                className="h-8 gap-1 text-xs"
                              >
                                <Link href={`/admin/disputes/${item.id}`}>
                                  <span>{t("disputes.openCase")}</span>
                                  <ExternalLink
                                    className="size-3"
                                    aria-hidden="true"
                                  />
                                </Link>
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {renderPaginationBar({
                      page: disputesData.page,
                      totalPages: disputesTotalPages,
                      totalCount: disputesData.total,
                      pageSize: disputesData.pageSize || 20,
                      busy: isLoadingDisputes,
                      onSelectPage: (p) => void fetchDisputes(p),
                    })}
                  </>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        )}

        {/* TAB 2: Separate General Safety Reports Queue */}
        {canReadReports && (
          <TabsContent value="reports" className="space-y-4">
            <Card className="border-border/80">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-semibold">
                  {t("reports.queueTitle")}
                </CardTitle>
                <CardDescription className="text-xs">
                  {t("reports.queueDesc")}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex flex-wrap gap-2">
                  <Input
                    value={reportSearch}
                    onChange={(e) => setReportSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void fetchReports(1);
                      }
                    }}
                    placeholder={t("reports.searchPlaceholder")}
                    className="max-w-xs text-xs"
                  />
                  <Select value={reportStatus} onValueChange={setReportStatus}>
                    <SelectTrigger className="w-44 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">
                        {t("filters.allStatuses")}
                      </SelectItem>
                      <SelectItem value="submitted">
                        {t("statuses.submitted")}
                      </SelectItem>
                      <SelectItem value="under_review">
                        {t("statuses.under_review")}
                      </SelectItem>
                      <SelectItem value="awaiting_evidence">
                        {t("statuses.awaiting_evidence")}
                      </SelectItem>
                      <SelectItem value="resolved">
                        {t("statuses.resolved")}
                      </SelectItem>
                      <SelectItem value="dismissed">
                        {t("statuses.dismissed")}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  <Button
                    type="button"
                    size="sm"
                    disabled={isLoadingReports}
                    onClick={() => void fetchReports(1)}
                  >
                    {t("filters.apply")}
                  </Button>
                </div>

                {reportsLoadError ? (
                  <Alert variant="destructive">
                    <AlertCircle className="size-4" aria-hidden="true" />
                    <AlertTitle className="text-xs font-semibold">
                      {t("errors.loadFailed")}
                    </AlertTitle>
                    <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span>{reportsLoadError}</span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isLoadingReports}
                        onClick={() => void fetchReports(reportsData.page)}
                        className="h-7 gap-1 text-xs"
                      >
                        <RefreshCw className="size-3" aria-hidden="true" />
                        <span>{t("retryButton")}</span>
                      </Button>
                    </AlertDescription>
                  </Alert>
                ) : reportsData.items.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border/80 bg-muted/20 py-8 text-center text-xs text-muted-foreground">
                    {t("reports.empty")}
                  </p>
                ) : (
                  <>
                    <div className="space-y-3">
                      {reportsData.items.map((rep) => {
                        const isSelected = selectedReport?.id === rep.id;
                        const targetTypeLabel = KNOWN_TARGET_TYPES.has(
                          rep.targetType,
                        )
                          ? t(`reports.targetTypes.${rep.targetType}`)
                          : rep.targetType;
                        const categoryLabel = KNOWN_REPORT_CATEGORIES.has(
                          rep.category,
                        )
                          ? tSafety(`categories.${rep.category}`)
                          : rep.category;

                        return (
                          <div
                            key={rep.id}
                            className="space-y-3 rounded-lg border border-border/75 bg-background/60 p-3.5 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono font-bold text-foreground">
                                  {rep.caseNumber}
                                </span>
                                <Badge variant="outline" className="text-[10px]">
                                  {targetTypeLabel}
                                </Badge>
                                <Badge variant="outline" className="text-[10px]">
                                  {categoryLabel}
                                </Badge>
                                <Badge
                                  variant="secondary"
                                  className="text-[10px]"
                                >
                                  {t(`statuses.${rep.status}`)}
                                </Badge>
                              </div>
                              <span className="font-numeric text-[11px] text-muted-foreground">
                                {formatDate(rep.createdAt, locale)}
                              </span>
                            </div>

                            <p className="whitespace-pre-line leading-relaxed text-foreground/90">
                              {rep.description}
                            </p>

                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                              <span>
                                {rep.targetProviderName ||
                                  rep.targetServiceTitleAr ||
                                  rep.targetServiceTitleEn ||
                                  "—"}
                                {rep.reporterName
                                  ? ` · ${t("reports.reporterLabel")}: ${rep.reporterName}`
                                  : ""}
                              </span>

                              {canManageReports &&
                                rep.status !== "resolved" &&
                                rep.status !== "dismissed" && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant={isSelected ? "secondary" : "outline"}
                                    className="h-7 text-xs"
                                    onClick={() => {
                                      if (isSelected) {
                                        setSelectedReport(null);
                                        return;
                                      }
                                      setSelectedReport(rep);
                                      setFindingsInput(
                                        rep.findingsSummary ?? "",
                                      );
                                      setPublicReasonInput(
                                        rep.participantVisibleReason ?? "",
                                      );
                                      setInternalNoteInput("");
                                    }}
                                  >
                                    {isSelected
                                      ? t("common.cancel")
                                      : t("reports.reviewButton")}
                                  </Button>
                                )}
                            </div>

                            {/* Inline Review Form Kept Directly Beside Its Relevant Report Case */}
                            {isSelected && canManageReports && (
                              <form
                                onSubmit={handleSaveSafetyReport}
                                data-inline-report-review-form="true"
                                className="space-y-3 rounded-xl border border-primary/35 bg-primary/5 p-3.5 text-xs"
                              >
                                <div className="flex items-center justify-between">
                                  <span className="font-bold text-foreground">
                                    {t("reports.reviewFormTitle", {
                                      caseNumber: rep.caseNumber,
                                    })}
                                  </span>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => setSelectedReport(null)}
                                  >
                                    {t("common.cancel")}
                                  </Button>
                                </div>
                                <div className="grid gap-3 sm:grid-cols-2">
                                  <div className="space-y-1">
                                    <Label className="text-xs">
                                      {t("reports.nextStatusLabel")}
                                    </Label>
                                    <Select
                                      value={nextReportStatus}
                                      onValueChange={(v) =>
                                        setNextReportStatus(
                                          v as Exclude<
                                            SafetyReportStatus,
                                            "submitted"
                                          >,
                                        )
                                      }
                                    >
                                      <SelectTrigger className="text-xs">
                                        <SelectValue />
                                      </SelectTrigger>
                                      <SelectContent>
                                        <SelectItem value="under_review">
                                          {t("statuses.under_review")}
                                        </SelectItem>
                                        <SelectItem value="awaiting_evidence">
                                          {t("statuses.awaiting_evidence")}
                                        </SelectItem>
                                        <SelectItem value="resolved">
                                          {t("statuses.resolved")}
                                        </SelectItem>
                                        <SelectItem value="dismissed">
                                          {t("statuses.dismissed")}
                                        </SelectItem>
                                      </SelectContent>
                                    </Select>
                                  </div>
                                  <div className="space-y-1">
                                    <Label className="text-xs">
                                      {t("reports.actionLabel")}
                                    </Label>
                                    <Select
                                      value={resolutionAction}
                                      onValueChange={(v) =>
                                        setResolutionAction(
                                          v as SafetyReportResolutionAction,
                                        )
                                      }
                                    >
                                      <SelectTrigger className="text-xs">
                                        <SelectValue />
                                      </SelectTrigger>
                                      <SelectContent>
                                        <SelectItem value="no_violation_found">
                                          {t(
                                            "reports.actions.no_violation_found",
                                          )}
                                        </SelectItem>
                                        <SelectItem value="warning_recorded">
                                          {t(
                                            "reports.actions.warning_recorded",
                                          )}
                                        </SelectItem>
                                        <SelectItem value="content_flagged_for_review">
                                          {t(
                                            "reports.actions.content_flagged_for_review",
                                          )}
                                        </SelectItem>
                                        <SelectItem value="referred_to_trust_safety">
                                          {t(
                                            "reports.actions.referred_to_trust_safety",
                                          )}
                                        </SelectItem>
                                        <SelectItem value="dismissed">
                                          {t("reports.actions.dismissed")}
                                        </SelectItem>
                                      </SelectContent>
                                    </Select>
                                  </div>
                                </div>
                                <div className="space-y-1">
                                  <Label className="text-xs">
                                    {t("reports.findingsLabel")}
                                  </Label>
                                  <Textarea
                                    rows={2}
                                    value={findingsInput}
                                    onChange={(e) =>
                                      setFindingsInput(e.target.value)
                                    }
                                    className="text-xs"
                                  />
                                </div>
                                <div className="space-y-1">
                                  <Label className="text-xs">
                                    {t("reports.publicReasonLabel")}
                                  </Label>
                                  <Textarea
                                    rows={2}
                                    value={publicReasonInput}
                                    onChange={(e) =>
                                      setPublicReasonInput(e.target.value)
                                    }
                                    className="text-xs"
                                  />
                                </div>
                                <div className="space-y-1">
                                  <Label className="text-xs">
                                    {t("reports.internalNoteLabel")}
                                  </Label>
                                  <Textarea
                                    rows={2}
                                    value={internalNoteInput}
                                    onChange={(e) =>
                                      setInternalNoteInput(e.target.value)
                                    }
                                    className="text-xs"
                                  />
                                </div>
                                <div className="flex justify-end">
                                  <Button
                                    type="submit"
                                    size="sm"
                                    disabled={isSavingReport}
                                  >
                                    {t("reports.saveDecision")}
                                  </Button>
                                </div>
                              </form>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {renderPaginationBar({
                      page: reportsData.page,
                      totalPages: reportsTotalPages,
                      totalCount: reportsData.total,
                      pageSize: reportsData.pageSize || 20,
                      busy: isLoadingReports,
                      onSelectPage: (p) => void fetchReports(p),
                    })}
                  </>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}
