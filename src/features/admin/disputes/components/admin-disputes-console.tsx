"use client";

import * as React from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Flag,
  Scale,
  Search,
  ShieldAlert,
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
import { Label } from "@/components/ui/label";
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
  SafetyReportResolutionAction,
  SafetyReportStatus,
  SafetyReportSummaryItem,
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
  canReadDisputes: boolean;
  canReadReports: boolean;
  canManageReports: boolean;
  locale: Locale;
}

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

export function AdminDisputesConsole({
  initialDisputes,
  initialReports,
  canReadDisputes,
  canReadReports,
  canManageReports,
  locale,
}: AdminDisputesConsoleProps) {
  const t = useTranslations("AdminDisputes");
  const router = useRouter();

  const defaultTab = canReadDisputes ? "disputes" : "reports";
  const [activeTab, setActiveTab] = React.useState(defaultTab);

  // Disputes queue state
  const [disputesData, setDisputesData] =
    React.useState<AdminDisputesQueueResult>(
      initialDisputes ?? { items: [], total: 0, page: 1, pageSize: 20 },
    );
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
    try {
      const res = await listAdminDisputeCasesAction(
        {
          status: disputeStatus,
          priority: disputePriority,
          search: disputeSearch,
          assignedToMe,
          page,
        },
        locale,
      );
      if (res.success) setDisputesData(res.data);
    } finally {
      setIsLoadingDisputes(false);
    }
  };

  const fetchReports = async (page = 1) => {
    if (!canReadReports) return;
    setIsLoadingReports(true);
    try {
      const res = await listAdminSafetyReportsAction(
        { status: reportStatus, search: reportSearch, page },
        locale,
      );
      if (res.success) setReportsData(res.data);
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

  return (
    <div className="space-y-6" data-admin-disputes-console="true">
      <div className="space-y-1">
        <div className="flex items-center gap-2 text-primary">
          <Scale className="size-5 shrink-0" aria-hidden="true" />
          <h1 className="text-xl font-bold text-foreground sm:text-2xl">
            {t("pageTitle")}
          </h1>
        </div>
        <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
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
          <AlertDescription className="text-xs">{feedback.message}</AlertDescription>
        </Alert>
      )}

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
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
                      placeholder={t("disputes.searchPlaceholder")}
                      className="ps-8 text-xs"
                    />
                  </div>
                  <Select value={disputeStatus} onValueChange={setDisputeStatus}>
                    <SelectTrigger className="text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">{t("filters.allStatuses")}</SelectItem>
                      <SelectItem value="submitted">{t("statuses.submitted")}</SelectItem>
                      <SelectItem value="under_review">{t("statuses.under_review")}</SelectItem>
                      <SelectItem value="awaiting_evidence">{t("statuses.awaiting_evidence")}</SelectItem>
                      <SelectItem value="awaiting_response">{t("statuses.awaiting_response")}</SelectItem>
                      <SelectItem value="appealed">{t("statuses.appealed")}</SelectItem>
                      <SelectItem value="resolved">{t("statuses.resolved")}</SelectItem>
                      <SelectItem value="dismissed">{t("statuses.dismissed")}</SelectItem>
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
                      <SelectItem value="all">{t("filters.allPriorities")}</SelectItem>
                      <SelectItem value="urgent">{t("priorities.urgent")}</SelectItem>
                      <SelectItem value="high">{t("priorities.high")}</SelectItem>
                      <SelectItem value="normal">{t("priorities.normal")}</SelectItem>
                      <SelectItem value="low">{t("priorities.low")}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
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

                {disputesData.items.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border/80 bg-muted/20 py-8 text-center text-xs text-muted-foreground">
                    {t("disputes.empty")}
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-start text-xs">
                      <thead>
                        <tr className="border-b border-border/70 text-muted-foreground">
                          <th className="py-2.5 pe-3 text-start font-semibold">{t("disputes.colCase")}</th>
                          <th className="py-2.5 px-3 text-start font-semibold">{t("disputes.colParties")}</th>
                          <th className="py-2.5 px-3 text-start font-semibold">{t("disputes.colStatus")}</th>
                          <th className="py-2.5 px-3 text-start font-semibold">{t("disputes.colSla")}</th>
                          <th className="py-2.5 ps-3 text-end font-semibold">{t("disputes.colAction")}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/50">
                        {disputesData.items.map((item) => (
                          <tr key={item.id} className="hover:bg-muted/20">
                            <td className="py-3 pe-3 space-y-1">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono font-bold text-foreground">
                                  {item.caseNumber}
                                </span>
                                <Badge
                                  variant={
                                    item.priority === "urgent" || item.priority === "high"
                                      ? "destructive"
                                      : "outline"
                                  }
                                  className="text-[10px]"
                                >
                                  {t(`priorities.${item.priority}`)}
                                </Badge>
                              </div>
                              <p className="text-[11px] text-muted-foreground">
                                {locale === "ar"
                                  ? item.serviceTitleAr || item.serviceTitleEn || "—"
                                  : item.serviceTitleEn || item.serviceTitleAr || "—"}
                              </p>
                            </td>
                            <td className="py-3 px-3 space-y-0.5 text-[11px]">
                              <p className="text-foreground font-medium">
                                {item.customerName || "—"} ↔ {item.providerName || "—"}
                              </p>
                              <p className="text-muted-foreground">
                                {t("disputes.reviewerLabel")}:{" "}
                                {item.assignedAdminName || t("disputes.unassigned")}
                              </p>
                            </td>
                            <td className="py-3 px-3 space-y-1">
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
                                <span className="block text-[10px] text-muted-foreground font-numeric">
                                  {t("disputes.evidenceCount", {
                                    count: item.evidenceCount,
                                  })}
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-3 text-[11px] font-numeric">
                              {item.adminHandlingOverdueAt ? (
                                <span className="inline-flex items-center gap-1 text-destructive font-semibold">
                                  <ShieldAlert className="size-3" aria-hidden="true" />
                                  {t("disputes.slaOverdue")}
                                </span>
                              ) : item.adminHandlingDeadlineAt ? (
                                <span className="inline-flex items-center gap-1 text-muted-foreground">
                                  <Clock className="size-3" aria-hidden="true" />
                                  {formatDate(item.adminHandlingDeadlineAt, locale)}
                                </span>
                              ) : (
                                "—"
                              )}
                            </td>
                            <td className="py-3 ps-3 text-end">
                              <Button asChild size="sm" variant="outline" className="h-7 gap-1 text-xs">
                                <Link href={`/admin/disputes/${item.id}`}>
                                  <span>{t("disputes.openCase")}</span>
                                  <ExternalLink className="size-3" aria-hidden="true" />
                                </Link>
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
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
                    placeholder={t("reports.searchPlaceholder")}
                    className="max-w-xs text-xs"
                  />
                  <Select value={reportStatus} onValueChange={setReportStatus}>
                    <SelectTrigger className="w-44 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">{t("filters.allStatuses")}</SelectItem>
                      <SelectItem value="submitted">{t("statuses.submitted")}</SelectItem>
                      <SelectItem value="under_review">{t("statuses.under_review")}</SelectItem>
                      <SelectItem value="awaiting_evidence">{t("statuses.awaiting_evidence")}</SelectItem>
                      <SelectItem value="resolved">{t("statuses.resolved")}</SelectItem>
                      <SelectItem value="dismissed">{t("statuses.dismissed")}</SelectItem>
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

                {reportsData.items.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border/80 bg-muted/20 py-8 text-center text-xs text-muted-foreground">
                    {t("reports.empty")}
                  </p>
                ) : (
                  <div className="space-y-3">
                    {reportsData.items.map((rep) => (
                      <div
                        key={rep.id}
                        className="rounded-lg border border-border/75 bg-background/60 p-3.5 text-xs space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-bold text-foreground">
                              {rep.caseNumber}
                            </span>
                            <Badge variant="outline" className="text-[10px]">
                              {rep.targetType}
                            </Badge>
                            <Badge variant="secondary" className="text-[10px]">
                              {t(`statuses.${rep.status}`)}
                            </Badge>
                          </div>
                          <span className="text-[11px] text-muted-foreground font-numeric">
                            {formatDate(rep.createdAt, locale)}
                          </span>
                        </div>
                        <p className="text-foreground/90 leading-relaxed whitespace-pre-line">
                          {rep.description}
                        </p>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                          <span>
                            {rep.targetProviderName ||
                              rep.targetServiceTitleAr ||
                              rep.targetServiceTitleEn ||
                              "—"}
                          </span>
                          {canManageReports &&
                            rep.status !== "resolved" &&
                            rep.status !== "dismissed" && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs"
                                onClick={() => setSelectedReport(rep)}
                              >
                                {t("reports.reviewButton")}
                              </Button>
                            )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {selectedReport && canManageReports && (
                  <form
                    onSubmit={handleSaveSafetyReport}
                    className="space-y-3 rounded-xl border border-primary/35 bg-primary/5 p-4 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-foreground">
                        {t("reports.reviewFormTitle", {
                          caseNumber: selectedReport.caseNumber,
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
                        <Label className="text-xs">{t("reports.nextStatusLabel")}</Label>
                        <Select
                          value={nextReportStatus}
                          onValueChange={(v) =>
                            setNextReportStatus(
                              v as Exclude<SafetyReportStatus, "submitted">,
                            )
                          }
                        >
                          <SelectTrigger className="text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="under_review">{t("statuses.under_review")}</SelectItem>
                            <SelectItem value="awaiting_evidence">{t("statuses.awaiting_evidence")}</SelectItem>
                            <SelectItem value="resolved">{t("statuses.resolved")}</SelectItem>
                            <SelectItem value="dismissed">{t("statuses.dismissed")}</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">{t("reports.actionLabel")}</Label>
                        <Select
                          value={resolutionAction}
                          onValueChange={(v) =>
                            setResolutionAction(v as SafetyReportResolutionAction)
                          }
                        >
                          <SelectTrigger className="text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="no_violation_found">{t("reports.actions.no_violation_found")}</SelectItem>
                            <SelectItem value="warning_recorded">{t("reports.actions.warning_recorded")}</SelectItem>
                            <SelectItem value="content_flagged_for_review">{t("reports.actions.content_flagged_for_review")}</SelectItem>
                            <SelectItem value="referred_to_trust_safety">{t("reports.actions.referred_to_trust_safety")}</SelectItem>
                            <SelectItem value="dismissed">{t("reports.actions.dismissed")}</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">{t("reports.findingsLabel")}</Label>
                      <Textarea
                        rows={2}
                        value={findingsInput}
                        onChange={(e) => setFindingsInput(e.target.value)}
                        className="text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">{t("reports.publicReasonLabel")}</Label>
                      <Textarea
                        rows={2}
                        value={publicReasonInput}
                        onChange={(e) => setPublicReasonInput(e.target.value)}
                        className="text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">{t("reports.internalNoteLabel")}</Label>
                      <Textarea
                        rows={2}
                        value={internalNoteInput}
                        onChange={(e) => setInternalNoteInput(e.target.value)}
                        className="text-xs"
                      />
                    </div>
                    <div className="flex justify-end">
                      <Button type="submit" size="sm" disabled={isSavingReport}>
                        {t("reports.saveDecision")}
                      </Button>
                    </div>
                  </form>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}
