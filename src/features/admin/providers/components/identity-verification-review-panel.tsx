"use client";

import * as React from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  History,
  IdCard,
  Loader2,
  Maximize2,
  Minimize2,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserCheck,
  XCircle,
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
import { Textarea } from "@/components/ui/textarea";
import {
  assignAdminIdentitySubmissionAction,
  decideAdminIdentitySubmissionAction,
  getAdminIdentitySubmissionDetailAction,
  listAdminIdentitySubmissionsAction,
  runPendingIdentityScreeningFromAdminAction,
  type AdminIdentityQueueItem,
  type AdminIdentityQueueResult,
  type AdminIdentitySubmissionDetail,
  type IdentityReviewDecision,
  type IdentityReviewPriority,
  type IdentityReviewQueue,
  type IdentityVerificationStatus,
} from "@/features/identity-verification";
import { Link, useRouter } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";

export interface IdentityVerificationReviewPanelProps {
  initialData: AdminIdentityQueueResult | null;
  initialError?: string | null;
  canReadProviders?: boolean;
  currentAdminId: string;
  initialSubmissionId?: string | null;
  locale: Locale;
}

function formatDateTime(
  value: string | null | undefined,
  locale: Locale,
): string {
  if (!value) return "—";
  try {
    return new Intl.DateTimeFormat(locale === "ar" ? "ar-YE" : "en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(value));
  } catch {
    return value;
  }
}

function getStatusBadgeVariant(
  status: IdentityVerificationStatus,
): "success" | "warning" | "destructive" | "secondary" | "outline" {
  switch (status) {
    case "approved":
      return "success";
    case "submitted":
    case "screening_pending":
    case "screening_completed":
    case "under_review":
      return "warning";
    case "rejected":
    case "resubmission_required":
      return "destructive";
    default:
      return "outline";
  }
}

function getQueueBadgeVariant(
  queue: IdentityReviewQueue,
): "success" | "warning" | "destructive" | "secondary" {
  switch (queue) {
    case "ready_quick_review":
      return "success";
    case "detailed_review":
      return "warning";
    case "resubmission_suggested":
      return "secondary";
    case "technical_failure":
      return "destructive";
  }
}

type KnownIdentityAuditAction =
  | "submitted"
  | "resubmitted"
  | "screening_started"
  | "screening_completed"
  | "screening_failed"
  | "assigned"
  | "unassigned"
  | "document_previewed"
  | "approved"
  | "rejected"
  | "resubmission_requested"
  | "legal_hold_updated"
  | "documents_purged";

const KNOWN_IDENTITY_AUDIT_ACTIONS: ReadonlySet<string> = new Set<KnownIdentityAuditAction>([
  "submitted",
  "resubmitted",
  "screening_started",
  "screening_completed",
  "screening_failed",
  "assigned",
  "unassigned",
  "document_previewed",
  "approved",
  "rejected",
  "resubmission_requested",
  "legal_hold_updated",
  "documents_purged",
]);

function resolveAuditActionKey(action: string): KnownIdentityAuditAction {
  return KNOWN_IDENTITY_AUDIT_ACTIONS.has(action)
    ? (action as KnownIdentityAuditAction)
    : "submitted";
}

function getPriorityBadgeVariant(
  priority: IdentityReviewPriority,
): "destructive" | "warning" | "secondary" | "outline" {
  switch (priority) {
    case "urgent":
      return "destructive";
    case "high":
      return "warning";
    case "normal":
      return "secondary";
    default:
      return "outline";
  }
}

export function IdentityVerificationReviewPanel({
  initialData,
  initialError = null,
  canReadProviders = true,
  currentAdminId,
  initialSubmissionId = null,
  locale,
}: IdentityVerificationReviewPanelProps) {
  const t = useTranslations("AdminIdentity");
  const router = useRouter();
  const numberLocale = locale === "ar" ? "ar-YE" : "en-US";

  const [queueData, setQueueData] = React.useState<AdminIdentityQueueResult>(
    initialData ?? {
      items: [],
      totalCount: 0,
      summary: {
        total: 0,
        pendingReview: 0,
        readyQuickReview: 0,
        detailedReview: 0,
        resubmissionSuggested: 0,
        technicalFailure: 0,
        resubmissionRequired: 0,
        approved: 0,
        rejected: 0,
        assignedToMe: 0,
      },
      reviewers: [],
      page: 1,
      pageSize: 20,
      totalPages: 1,
    },
  );

  // Filters
  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<string>("pending_review");
  const [queueFilter, setQueueFilter] = React.useState<string>("all");
  const [priorityFilter, setPriorityFilter] = React.useState<string>("all");
  const [assignedFilter, setAssignedFilter] = React.useState<string>("all");
  const [dateFrom, setDateFrom] = React.useState("");
  const [dateTo, setDateTo] = React.useState("");
  const [page, setPage] = React.useState(1);

  const [isLoadingList, setIsLoadingList] = React.useState(false);
  const [isRunningScreening, setIsRunningScreening] = React.useState(false);
  const [banner, setBanner] = React.useState<{
    type: "success" | "error";
    message: string;
  } | null>(() =>
    initialError ? { type: "error", message: initialError } : null,
  );

  // Streamlined single-submission review dialog state
  const [selectedId, setSelectedId] = React.useState<string | null>(
    initialSubmissionId,
  );
  const [detail, setDetail] =
    React.useState<AdminIdentitySubmissionDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = React.useState(false);
  const [detailError, setDetailError] = React.useState<string | null>(null);
  const [isAssigning, setIsAssigning] = React.useState(false);

  // Decision state inside modal (always single-submission, human-attributed)
  const [decisionMode, setDecisionMode] =
    React.useState<IdentityReviewDecision | null>(null);
  const [rejectionReason, setRejectionReason] = React.useState("");
  const [resubmissionInstructions, setResubmissionInstructions] =
    React.useState("");
  const [internalNotes, setInternalNotes] = React.useState("");
  const [isSubmittingDecision, setIsSubmittingDecision] = React.useState(false);
  const [previewCacheBuster, setPreviewCacheBuster] = React.useState<number>(0);
  const [activeDocSide, setActiveDocSide] = React.useState<string>("all");
  const [isExpandedDocView, setIsExpandedDocView] = React.useState(false);
  const [advanceToNextOnSave, setAdvanceToNextOnSave] = React.useState(false);

  const fetchQueue = React.useCallback(
    async (overrides?: {
      search?: string;
      status?: string;
      reviewQueue?: string;
      priority?: string;
      assignedFilter?: string;
      dateFrom?: string;
      dateTo?: string;
      page?: number;
    }) => {
      setIsLoadingList(true);
      setBanner(null);
      try {
        const res = await listAdminIdentitySubmissionsAction(
          {
            search: overrides?.search ?? search,
            status: (overrides?.status ?? statusFilter) as
              | "all"
              | "pending_review"
              | IdentityVerificationStatus,
            reviewQueue: (overrides?.reviewQueue ?? queueFilter) as
              | "all"
              | IdentityReviewQueue,
            priority: (overrides?.priority ?? priorityFilter) as
              | "all"
              | IdentityReviewPriority,
            assignedFilter: overrides?.assignedFilter ?? assignedFilter,
            dateFrom: overrides?.dateFrom ?? dateFrom,
            dateTo: overrides?.dateTo ?? dateTo,
            page: overrides?.page ?? page,
            pageSize: 20,
          },
          locale,
        );
      if (res.success) {
          setQueueData(res.data);
          return res.data;
        } else {
          setBanner({ type: "error", message: res.error.message });
          return null;
        }
      } finally {
        setIsLoadingList(false);
      }
    },
    [
      assignedFilter,
      dateFrom,
      dateTo,
      locale,
      page,
      priorityFilter,
      queueFilter,
      search,
      statusFilter,
    ],
  );

  const openReviewModal = React.useCallback(
    async (submissionId: string) => {
      setSelectedId(submissionId);
      setLoadingDetail(true);
      setDetailError(null);
      setDetail(null);
      setDecisionMode(null);
      setRejectionReason("");
      setResubmissionInstructions("");
      setInternalNotes("");
      setActiveDocSide("all");
      setPreviewCacheBuster(Date.now());

      try {
        const res = await getAdminIdentitySubmissionDetailAction(
          submissionId,
          locale,
        );
        if (!res.success) {
          setDetailError(res.error.message);
          return;
        }
        setDetail(res.data);
        setInternalNotes(res.data.internalReviewNotes ?? "");
      } finally {
        setLoadingDetail(false);
      }
    },
    [locale],
  );

  React.useEffect(() => {
    if (initialSubmissionId) {
      void openReviewModal(initialSubmissionId);
    }
  }, [initialSubmissionId, openReviewModal]);

  const handleAssign = async (
    submissionId: string,
    assigneeId: string | null,
  ) => {
    setIsAssigning(true);
    setBanner(null);
    try {
      const res = await assignAdminIdentitySubmissionAction(
        { submissionId, assigneeId },
        locale,
      );
      if (!res.success) {
        setBanner({ type: "error", message: res.error.message });
        return;
      }
      setBanner({
        type: "success",
        message: assigneeId
          ? t("feedback.assignedSuccess")
          : t("feedback.unassignedSuccess"),
      });
      await fetchQueue();
      if (selectedId === submissionId) {
        await openReviewModal(submissionId);
      }
    } finally {
      setIsAssigning(false);
    }
  };

  const handleSubmitDecision = async (decision: IdentityReviewDecision) => {
    if (!detail || isSubmittingDecision) return;

    if (decision === "rejected" && rejectionReason.trim().length < 10) {
      setDetailError(t("validation.rejectionReasonRequired"));
      return;
    }
    if (
      decision === "resubmission_required" &&
      resubmissionInstructions.trim().length < 10
    ) {
      setDetailError(t("validation.resubmissionInstructionsRequired"));
      return;
    }

    setDetailError(null);
    setIsSubmittingDecision(true);
    try {
      const res = await decideAdminIdentitySubmissionAction(
        {
          submissionId: detail.id,
          decision,
          expectedVersion: detail.submissionVersion,
          rejectionReason:
            decision === "rejected" ? rejectionReason.trim() : null,
          resubmissionInstructions:
            decision === "resubmission_required"
              ? resubmissionInstructions.trim()
              : null,
          internalNotes: internalNotes.trim() || null,
        },
        locale,
      );

      if (!res.success) {
        setDetailError(res.error.message);
        return;
      }

      const decidedId = detail.id;
      const currentIdx = queueData.items.findIndex((i) => i.id === decidedId);
      const fallbackNextCandidateId =
        currentIdx >= 0
          ? (queueData.items[currentIdx + 1]?.id ??
            queueData.items.find((i) => i.id !== decidedId)?.id ??
            null)
          : null;

      setBanner({
        type: "success",
        message: t(`feedback.decisionSuccess.${decision}`),
      });

      const refreshedQueue = await fetchQueue();
      router.refresh();

      if (advanceToNextOnSave) {
        const nextPendingId =
          refreshedQueue?.items.find((i) => i.id === fallbackNextCandidateId)
            ?.id ??
          refreshedQueue?.items.find((i) => i.id !== decidedId)?.id ??
          null;
        if (nextPendingId) {
          await openReviewModal(nextPendingId);
          return;
        }
      }

      setSelectedId(null);
      setDetail(null);
    } finally {
      setIsSubmittingDecision(false);
    }
  };

  const handleRunPendingScreening = async () => {
    if (isRunningScreening) return;
    setIsRunningScreening(true);
    setBanner(null);
    try {
      const res = await runPendingIdentityScreeningFromAdminAction(locale);
      if (!res.success) {
        setBanner({ type: "error", message: res.error.message });
        return;
      }
      setBanner({
        type: "success",
        message: t("feedback.screeningBatchCompleted", {
          count: res.data.processedCount,
        }),
      });
      await fetchQueue();
    } finally {
      setIsRunningScreening(false);
    }
  };

  const handleResetFilters = () => {
    setSearch("");
    setStatusFilter("pending_review");
    setQueueFilter("all");
    setPriorityFilter("all");
    setAssignedFilter("all");
    setDateFrom("");
    setDateTo("");
    setPage(1);
    void fetchQueue({
      search: "",
      status: "pending_review",
      reviewQueue: "all",
      priority: "all",
      assignedFilter: "all",
      dateFrom: "",
      dateTo: "",
      page: 1,
    });
  };

  const { summary } = queueData;

  const isDetailFinalized =
    detail?.status === "approved" ||
    detail?.status === "rejected" ||
    detail?.status === "resubmission_required";

  const currentQueueIndex = selectedId
    ? queueData.items.findIndex((item) => item.id === selectedId)
    : -1;
  const prevQueueItem: AdminIdentityQueueItem | null =
    currentQueueIndex > 0 ? (queueData.items[currentQueueIndex - 1] ?? null) : null;
  const nextQueueItem: AdminIdentityQueueItem | null =
    currentQueueIndex >= 0 && currentQueueIndex < queueData.items.length - 1
      ? (queueData.items[currentQueueIndex + 1] ?? null)
      : null;

  const visibleDocuments = React.useMemo(() => {
    if (!detail) return [];
    if (activeDocSide === "all") return detail.documents;
    return detail.documents.filter((doc) => doc.documentSide === activeDocSide);
  }, [activeDocSide, detail]);

  return (
    <div className="space-y-6" data-admin-identity-panel="true">
      {/* Operational Counters */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <Card className="border-border/80 shadow-xs">
          <CardHeader className="p-3.5 pb-1">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t("counters.pendingReview")}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-3.5 pt-0">
            <p className="font-heading font-numeric text-xl font-bold text-foreground">
              {summary.pendingReview.toLocaleString(numberLocale)}
            </p>
          </CardContent>
        </Card>

        <Card className="border-border/80 shadow-xs">
          <CardHeader className="p-3.5 pb-1">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t("counters.readyQuickReview")}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-3.5 pt-0">
            <p className="font-heading font-numeric text-xl font-bold text-emerald-600 dark:text-emerald-400">
              {summary.readyQuickReview.toLocaleString(numberLocale)}
            </p>
          </CardContent>
        </Card>

        <Card className="border-border/80 shadow-xs">
          <CardHeader className="p-3.5 pb-1">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t("counters.detailedReview")}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-3.5 pt-0">
            <p className="font-heading font-numeric text-xl font-bold text-amber-600 dark:text-amber-400">
              {summary.detailedReview.toLocaleString(numberLocale)}
            </p>
          </CardContent>
        </Card>

        <Card className="border-border/80 shadow-xs">
          <CardHeader className="p-3.5 pb-1">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t("counters.technicalFailure")}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-3.5 pt-0">
            <p className="font-heading font-numeric text-xl font-bold text-destructive">
              {summary.technicalFailure.toLocaleString(numberLocale)}
            </p>
          </CardContent>
        </Card>

        <Card className="col-span-2 border-border/80 shadow-xs sm:col-span-1">
          <CardHeader className="p-3.5 pb-1">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t("counters.assignedToMe")}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-3.5 pt-0">
            <p className="font-heading font-numeric text-xl font-bold text-primary">
              {summary.assignedToMe.toLocaleString(numberLocale)}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Advisory Governance Notice (No blind bulk actions) */}
      <Alert className="border-primary/25 bg-primary/5">
        <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
        <AlertTitle className="text-xs font-semibold">
          {t("governanceNotice.title")}
        </AlertTitle>
        <AlertDescription className="text-xs leading-relaxed text-muted-foreground">
          {t("governanceNotice.description")}
        </AlertDescription>
      </Alert>

      {banner && (
        <Alert variant={banner.type === "error" ? "destructive" : "default"}>
          {banner.type === "error" ? (
            <AlertCircle className="size-4" />
          ) : (
            <CheckCircle2 className="size-4 text-primary" />
          )}
          <AlertDescription className="text-xs">{banner.message}</AlertDescription>
        </Alert>
      )}

      {/* Search & Filter Toolbar */}
      <Card className="border-border/80 shadow-xs">
        <CardHeader className="flex flex-col gap-3 pb-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base">{t("queueTitle")}</CardTitle>
            <CardDescription className="text-xs">
              {t("queueSubtitle")}
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isRunningScreening}
            onClick={handleRunPendingScreening}
            className="gap-1.5 text-xs"
          >
            {isRunningScreening ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Sparkles className="size-3.5" aria-hidden="true" />
            )}
            <span>{t("actions.runPendingScreening")}</span>
          </Button>
        </CardHeader>

        <CardContent className="space-y-4">
          <form
            onSubmit={(ev) => {
              ev.preventDefault();
              setPage(1);
              void fetchQueue({ page: 1 });
            }}
            className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
          >
            <div className="relative sm:col-span-2">
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(ev) => setSearch(ev.target.value)}
                placeholder={t("filters.searchPlaceholder")}
                className="ps-9 text-xs"
              />
            </div>

            <Select
              value={statusFilter}
              onValueChange={(val) => {
                setStatusFilter(val);
                setPage(1);
                void fetchQueue({ status: val, page: 1 });
              }}
            >
              <SelectTrigger className="text-xs">
                <SelectValue placeholder={t("filters.statusLabel")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="pending_review">
                  {t("filters.statusPendingReview")}
                </SelectItem>
                <SelectItem value="all">{t("filters.allStatuses")}</SelectItem>
                <SelectItem value="submitted">{t("statuses.submitted")}</SelectItem>
                <SelectItem value="screening_pending">
                  {t("statuses.screening_pending")}
                </SelectItem>
                <SelectItem value="screening_completed">
                  {t("statuses.screening_completed")}
                </SelectItem>
                <SelectItem value="under_review">
                  {t("statuses.under_review")}
                </SelectItem>
                <SelectItem value="resubmission_required">
                  {t("statuses.resubmission_required")}
                </SelectItem>
                <SelectItem value="approved">{t("statuses.approved")}</SelectItem>
                <SelectItem value="rejected">{t("statuses.rejected")}</SelectItem>
              </SelectContent>
            </Select>

            <Select
              value={queueFilter}
              onValueChange={(val) => {
                setQueueFilter(val);
                setPage(1);
                void fetchQueue({ reviewQueue: val, page: 1 });
              }}
            >
              <SelectTrigger className="text-xs">
                <SelectValue placeholder={t("filters.queueLabel")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("filters.allQueues")}</SelectItem>
                <SelectItem value="ready_quick_review">
                  {t("queues.ready_quick_review")}
                </SelectItem>
                <SelectItem value="detailed_review">
                  {t("queues.detailed_review")}
                </SelectItem>
                <SelectItem value="resubmission_suggested">
                  {t("queues.resubmission_suggested")}
                </SelectItem>
                <SelectItem value="technical_failure">
                  {t("queues.technical_failure")}
                </SelectItem>
              </SelectContent>
            </Select>

            <Select
              value={priorityFilter}
              onValueChange={(val) => {
                setPriorityFilter(val);
                setPage(1);
                void fetchQueue({ priority: val, page: 1 });
              }}
            >
              <SelectTrigger className="text-xs">
                <SelectValue placeholder={t("filters.priorityLabel")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("filters.allPriorities")}</SelectItem>
                <SelectItem value="urgent">{t("priorities.urgent")}</SelectItem>
                <SelectItem value="high">{t("priorities.high")}</SelectItem>
                <SelectItem value="normal">{t("priorities.normal")}</SelectItem>
                <SelectItem value="low">{t("priorities.low")}</SelectItem>
              </SelectContent>
            </Select>

            <Select
              value={assignedFilter}
              onValueChange={(val) => {
                setAssignedFilter(val);
                setPage(1);
                void fetchQueue({ assignedFilter: val, page: 1 });
              }}
            >
              <SelectTrigger className="text-xs">
                <SelectValue placeholder={t("filters.reviewerLabel")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("filters.allReviewers")}</SelectItem>
                <SelectItem value="mine">{t("filters.assignedToMe")}</SelectItem>
                <SelectItem value="unassigned">
                  {t("filters.unassigned")}
                </SelectItem>
                {queueData.reviewers.map((rev) => (
                  <SelectItem key={rev.id} value={rev.id}>
                    {rev.fullName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Input
              type="date"
              value={dateFrom}
              onChange={(ev) => {
                setDateFrom(ev.target.value);
                setPage(1);
                void fetchQueue({ dateFrom: ev.target.value, page: 1 });
              }}
              aria-label={t("filters.dateFrom")}
              className="text-xs"
            />

            <div className="flex items-center gap-2">
              <Input
                type="date"
                value={dateTo}
                onChange={(ev) => {
                  setDateTo(ev.target.value);
                  setPage(1);
                  void fetchQueue({ dateTo: ev.target.value, page: 1 });
                }}
                aria-label={t("filters.dateTo")}
                className="text-xs"
              />
              <Button
                type="submit"
                size="sm"
                disabled={isLoadingList}
                className="shrink-0"
              >
                {isLoadingList ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Search className="size-3.5" />
                )}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={handleResetFilters}
                title={t("filters.reset")}
              >
                <RotateCcw className="size-3.5" />
              </Button>
            </div>
          </form>

          {/* Queue Items List */}
          {queueData.items.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border/80 bg-muted/20 py-12 text-center">
              <IdCard className="mb-2 size-8 text-muted-foreground/60" />
              <p className="text-sm font-semibold text-foreground">
                {t("emptyTitle")}
              </p>
              <p className="mt-1 max-w-md text-xs text-muted-foreground">
                {t("emptyDescription")}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {queueData.items.map((item: AdminIdentityQueueItem) => (
                <div
                  key={item.id}
                  className="flex flex-col gap-3 rounded-xl border border-border/80 bg-card p-4 shadow-2xs transition-colors hover:border-primary/30 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-sm text-foreground">
                        {item.providerDisplayName}
                      </span>
                      <Badge variant={getStatusBadgeVariant(item.status)}>
                        {t(`statuses.${item.status}`)}
                      </Badge>
                      <Badge variant={getQueueBadgeVariant(item.reviewQueue)}>
                        {t(`queues.${item.reviewQueue}`)}
                      </Badge>
                      <Badge
                        variant={getPriorityBadgeVariant(item.reviewPriority)}
                      >
                        {t(`priorities.${item.reviewPriority}`)}
                      </Badge>
                      <Badge variant="outline" className="font-mono text-[10px]">
                        v{item.submissionVersion}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      <span>{item.ownerName}</span>
                      <span>{t(`documentTypes.${item.documentType}`)}</span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="size-3" />
                        {formatDateTime(item.submittedAt, locale)}
                      </span>
                      <span>
                        {item.assignedReviewerName
                          ? t("assignedToLabel", {
                              name: item.assignedReviewerName,
                            })
                          : t("unassignedLabel")}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {!item.assignedReviewerId &&
                      item.status !== "approved" &&
                      item.status !== "rejected" &&
                      item.status !== "resubmission_required" && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isAssigning}
                          onClick={() => handleAssign(item.id, currentAdminId)}
                          className="gap-1.5 text-xs"
                        >
                          <UserCheck className="size-3.5" />
                          <span>{t("actions.claimForMe")}</span>
                        </Button>
                      )}

                    <Button
                      type="button"
                      size="sm"
                      onClick={() => void openReviewModal(item.id)}
                      className="gap-1.5 text-xs"
                    >
                      <Eye className="size-3.5" />
                      <span>{t("actions.openReview")}</span>
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Pagination */}
          {queueData.totalPages > 1 && (
            <div className="flex items-center justify-between gap-3 pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={page <= 1 || isLoadingList}
                onClick={() => {
                  const next = Math.max(1, page - 1);
                  setPage(next);
                  void fetchQueue({ page: next });
                }}
              >
                {t("pagination.previous")}
              </Button>
              <span className="font-numeric text-xs text-muted-foreground">
                {t("pagination.pageInfo", {
                  page,
                  totalPages: queueData.totalPages,
                })}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={page >= queueData.totalPages || isLoadingList}
                onClick={() => {
                  const next = Math.min(queueData.totalPages, page + 1);
                  setPage(next);
                  void fetchQueue({ page: next });
                }}
              >
                {t("pagination.next")}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Streamlined Side-by-Side Single-Submission Human Review Dialog */}
      <Dialog
        open={Boolean(selectedId)}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedId(null);
            setDetail(null);
            setDetailError(null);
          }
        }}
      >
        <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-6xl">
          <DialogHeader>
            <div className="flex flex-wrap items-center justify-between gap-2 pe-6">
              <DialogTitle className="flex flex-wrap items-center gap-2 text-base">
                <IdCard className="size-5 text-primary" />
                <span>{t("reviewModal.title")}</span>
                {detail && (
                  <Badge variant="outline" className="font-mono text-xs">
                    v{detail.submissionVersion}
                  </Badge>
                )}
              </DialogTitle>

              {/* Controlled Queue Navigation (Previous / Next Submission) */}
              {queueData.items.length > 1 && currentQueueIndex >= 0 && (
                <div
                  data-identity-queue-nav="true"
                  className="flex items-center gap-1.5 rounded-lg border border-border/80 bg-surface/70 px-2 py-1 text-xs"
                >
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={
                      !prevQueueItem || loadingDetail || isSubmittingDecision
                    }
                    onClick={() =>
                      prevQueueItem && void openReviewModal(prevQueueItem.id)
                    }
                    className="h-7 gap-1 px-2 text-xs"
                  >
                    <ChevronLeft
                      className="size-3.5 rtl:rotate-180"
                      aria-hidden="true"
                    />
                    <span>{t("reviewModal.prevSubmission")}</span>
                  </Button>
                  <span className="font-numeric px-1.5 text-[11px] font-semibold text-muted-foreground">
                    {currentQueueIndex + 1} / {queueData.items.length}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={
                      !nextQueueItem || loadingDetail || isSubmittingDecision
                    }
                    onClick={() =>
                      nextQueueItem && void openReviewModal(nextQueueItem.id)
                    }
                    className="h-7 gap-1 px-2 text-xs"
                  >
                    <span>{t("reviewModal.nextSubmission")}</span>
                    <ChevronRight
                      className="size-3.5 rtl:rotate-180"
                      aria-hidden="true"
                    />
                  </Button>
                </div>
              )}
            </div>
            <DialogDescription className="text-xs">
              {t("reviewModal.subtitle")}
            </DialogDescription>
          </DialogHeader>

          {loadingDetail && (
            <div className="flex min-h-48 items-center justify-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-5 animate-spin text-primary" />
              <span>{t("reviewModal.loading")}</span>
            </div>
          )}

          {detailError && (
            <Alert variant="destructive">
              <AlertCircle className="size-4" />
              <AlertDescription className="text-xs">{detailError}</AlertDescription>
            </Alert>
          )}

          {detail && !loadingDetail && (
            <div className="space-y-5">
              {/* Provider & Submission Metadata */}
              <div className="grid gap-3 rounded-lg border border-border/80 bg-muted/25 p-3.5 text-xs sm:grid-cols-2">
                <div className="space-y-1">
                  <p className="font-semibold text-foreground">
                    {detail.provider.displayName} ({detail.provider.ownerName})
                  </p>
                  <p className="text-muted-foreground">
                    {detail.provider.ownerEmail ?? "—"} ·{" "}
                    {detail.provider.city ?? "—"}
                  </p>
                  {canReadProviders && (
                    <Link
                      href={`/admin/providers/${detail.provider.id}`}
                      className="inline-block text-primary underline"
                    >
                      {t("reviewModal.viewProviderProfile")}
                    </Link>
                  )}
                </div>

                <div className="space-y-1.5 sm:text-end">
                  <div className="flex flex-wrap gap-1.5 sm:justify-end">
                    <Badge variant={getStatusBadgeVariant(detail.status)}>
                      {t(`statuses.${detail.status}`)}
                    </Badge>
                    <Badge variant={getQueueBadgeVariant(detail.reviewQueue)}>
                      {t(`queues.${detail.reviewQueue}`)}
                    </Badge>
                  </div>
                  <p className="text-muted-foreground">
                    {t(`documentTypes.${detail.documentType}`)} ·{" "}
                    {formatDateTime(detail.submittedAt, locale)}
                  </p>
                  {!isDetailFinalized && (
                    <div className="flex items-center gap-2 pt-1 sm:justify-end">
                      <Select
                        value={detail.assignedReviewerId ?? "unassigned"}
                        disabled={isAssigning}
                        onValueChange={(val) =>
                          void handleAssign(
                            detail.id,
                            val === "unassigned" ? null : val,
                          )
                        }
                      >
                        <SelectTrigger className="h-8 w-52 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="unassigned">
                            {t("filters.unassigned")}
                          </SelectItem>
                          {queueData.reviewers.map((rev) => (
                            <SelectItem key={rev.id} value={rev.id}>
                              {rev.fullName}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                </div>
              </div>

              {/* Side-by-Side Document Viewer + Advisory AI Findings & Human Decision */}
              <div
                data-identity-side-by-side="true"
                className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start"
              >
                {/* START COLUMN: Secure Server-Streamed Document Previews (Cache-Control: no-store) */}
                <div className="space-y-3 lg:col-span-7 lg:sticky lg:top-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-foreground">
                        {t("reviewModal.documentsTitle")}
                      </h3>
                      <p className="text-[11px] text-muted-foreground">
                        {t("reviewModal.noCacheSecurityHint")}
                      </p>
                    </div>

                    {!detail.documentsPurged && detail.documents.length > 0 && (
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            setIsExpandedDocView((prev) => !prev)
                          }
                          className="h-7 gap-1 px-2 text-[11px]"
                        >
                          {isExpandedDocView ? (
                            <Minimize2 className="size-3" aria-hidden="true" />
                          ) : (
                            <Maximize2 className="size-3" aria-hidden="true" />
                          )}
                          <span>
                            {isExpandedDocView
                              ? t("reviewModal.fitDocumentView")
                              : t("reviewModal.expandDocumentView")}
                          </span>
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setPreviewCacheBuster(Date.now())}
                          className="h-7 gap-1 px-2 text-[11px]"
                          title={t("reviewModal.refreshPreview")}
                        >
                          <RefreshCw className="size-3" aria-hidden="true" />
                        </Button>
                      </div>
                    )}
                  </div>

                  {!detail.documentsPurged && detail.documents.length > 1 && (
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        type="button"
                        variant={activeDocSide === "all" ? "default" : "outline"}
                        size="sm"
                        onClick={() => setActiveDocSide("all")}
                        className="h-7 px-2.5 text-[11px]"
                      >
                        {t("reviewModal.allDocumentSides")}
                      </Button>
                      {detail.documents.map((doc) => (
                        <Button
                          key={doc.id}
                          type="button"
                          variant={
                            activeDocSide === doc.documentSide
                              ? "default"
                              : "outline"
                          }
                          size="sm"
                          onClick={() => setActiveDocSide(doc.documentSide)}
                          className="h-7 px-2.5 text-[11px]"
                        >
                          {t(`sides.${doc.documentSide}`)}
                        </Button>
                      ))}
                    </div>
                  )}

                  {detail.documentsPurged ? (
                    <Alert>
                      <AlertCircle className="size-4" />
                      <AlertDescription className="text-xs">
                        {t("reviewModal.documentsPurgedNotice")}
                      </AlertDescription>
                    </Alert>
                  ) : (
                    <div
                      className={cn(
                        "grid gap-3",
                        visibleDocuments.length > 1 && !isExpandedDocView
                          ? "sm:grid-cols-2"
                          : "grid-cols-1",
                      )}
                    >
                      {visibleDocuments.map((doc) => (
                        <div
                          key={doc.id}
                          className="overflow-hidden rounded-lg border border-border bg-background"
                        >
                          <div className="flex items-center justify-between border-b border-border/70 bg-muted/30 px-3 py-2 text-xs">
                            <span className="font-semibold">
                              {t(`sides.${doc.documentSide}`)}
                            </span>
                            <span className="font-mono text-[10px] text-muted-foreground">
                              {doc.imageWidth && doc.imageHeight
                                ? `${doc.imageWidth}×${doc.imageHeight}`
                                : doc.mimeType}
                            </span>
                          </div>
                          <div
                            className={cn(
                              "flex items-center justify-center bg-muted/15 p-2",
                              isExpandedDocView ? "max-h-[34rem]" : "max-h-80",
                            )}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={`/api/admin/identity/documents/${detail.id}/${doc.id}?t=${previewCacheBuster}`}
                              alt={t(`sides.${doc.documentSide}`)}
                              className={cn(
                                "w-auto rounded object-contain",
                                isExpandedDocView
                                  ? "max-h-[32rem]"
                                  : "max-h-72",
                              )}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* END COLUMN: Advisory AI Findings + Human Decision + Audit History */}
                <div className="space-y-4 lg:col-span-5">
                  {/* AI / Local Screening Summary (Strictly Advisory) */}
                  <div className="space-y-2.5 rounded-lg border border-border/80 bg-muted/20 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="inline-flex items-center gap-1.5 text-sm font-semibold text-foreground">
                        <Sparkles className="size-4 text-primary" />
                        <span>{t("reviewModal.screeningSummaryTitle")}</span>
                      </h3>
                      {detail.screeningReport && (
                        <Badge variant="outline" className="font-mono text-[10px]">
                          {detail.screeningReport.modelIdentifier} ·{" "}
                          {detail.screeningReport.screeningVersion}
                        </Badge>
                      )}
                    </div>

                    {detail.screeningReport ? (
                      <div className="space-y-3 text-xs">
                        <p className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-[11px] text-muted-foreground">
                          {t("reviewModal.advisoryDisclaimer")}
                        </p>

                        <div className="grid grid-cols-2 gap-2">
                          <div className="rounded-md border border-border/60 bg-background p-2.5">
                            <span className="block text-[11px] text-muted-foreground">
                              {t("reviewModal.qualityLabel")}
                            </span>
                            <span className="font-semibold">
                              {t(
                                `quality.${detail.screeningReport.documentQuality.overall}`,
                              )}
                            </span>
                          </div>
                          <div className="rounded-md border border-border/60 bg-background p-2.5">
                            <span className="block text-[11px] text-muted-foreground">
                              {t("reviewModal.nameConsistencyLabel")}
                            </span>
                            <span className="font-semibold">
                              {t(
                                `consistency.${detail.screeningReport.fieldConsistency.nameConsistency}`,
                              )}
                            </span>
                          </div>
                          <div className="rounded-md border border-border/60 bg-background p-2.5">
                            <span className="block text-[11px] text-muted-foreground">
                              {t("reviewModal.requiredSidesLabel")}
                            </span>
                            <span className="font-semibold">
                              {detail.screeningReport.documentQuality
                                .requiredSidesComplete
                                ? t("reviewModal.sidesCompleteYes")
                                : t("reviewModal.sidesCompleteNo")}
                            </span>
                          </div>
                          <div className="rounded-md border border-border/60 bg-background p-2.5">
                            <span className="block text-[11px] text-muted-foreground">
                              {t("reviewModal.suggestedActionLabel")}
                            </span>
                            <span className="font-semibold">
                              {t(
                                `suggestedActions.${detail.screeningReport.suggestedNextAction}`,
                              )}
                            </span>
                          </div>
                        </div>

                        {detail.screeningReport.fieldConsistency
                          .documentExpired === "expired" && (
                          <Alert variant="destructive" className="py-2">
                            <AlertTriangle className="size-3.5" />
                            <AlertDescription className="text-[11px]">
                              {t("reviewModal.documentExpiredWarning")}
                            </AlertDescription>
                          </Alert>
                        )}

                        {detail.screeningReport.screeningFindings.length > 0 && (
                          <ul className="space-y-1.5">
                            {detail.screeningReport.screeningFindings.map(
                              (finding, idx) => (
                                <li
                                  key={`${finding.code}-${idx}`}
                                  className="flex items-start gap-2 rounded-md border border-border/60 bg-background px-2.5 py-2"
                                >
                                  {finding.severity === "attention" ? (
                                    <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-destructive" />
                                  ) : finding.severity === "warning" ? (
                                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-500" />
                                  ) : (
                                    <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-primary" />
                                  )}
                                  <div className="min-w-0 flex-1 space-y-0.5">
                                    {finding.side && (
                                      <Badge
                                        variant="outline"
                                        className="px-1.5 py-0 text-[9px]"
                                      >
                                        {t(`sides.${finding.side}`)}
                                      </Badge>
                                    )}
                                    <p>
                                      {locale === "ar"
                                        ? finding.summaryAr
                                        : finding.summaryEn}
                                    </p>
                                  </div>
                                </li>
                              ),
                            )}
                          </ul>
                        )}
                      </div>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        {t("reviewModal.screeningPendingNotice")}
                      </p>
                    )}
                  </div>

                  {/* Human Reviewer Decision Controls */}
                  {!isDetailFinalized && (
                    <div className="space-y-4 rounded-lg border border-border bg-card p-4">
                      <h3 className="text-sm font-semibold text-foreground">
                        {t("reviewModal.decisionTitle")}
                      </h3>

                      <div className="space-y-1.5">
                        <Label
                          htmlFor="identity-internal-notes"
                          className="text-xs"
                        >
                          {t("reviewModal.internalNotesLabel")}
                        </Label>
                        <Textarea
                          id="identity-internal-notes"
                          rows={2}
                          value={internalNotes}
                          onChange={(ev) => setInternalNotes(ev.target.value)}
                          placeholder={t("reviewModal.internalNotesPlaceholder")}
                          className="text-xs"
                        />
                      </div>

                      {decisionMode === "resubmission_required" && (
                        <div className="space-y-1.5">
                          <Label
                            htmlFor="identity-resubmission-instructions"
                            className="text-xs font-semibold text-amber-700 dark:text-amber-400"
                          >
                            {t("reviewModal.resubmissionInstructionsLabel")} *
                          </Label>
                          <Textarea
                            id="identity-resubmission-instructions"
                            rows={3}
                            value={resubmissionInstructions}
                            onChange={(ev) =>
                              setResubmissionInstructions(ev.target.value)
                            }
                            placeholder={t(
                              "reviewModal.resubmissionInstructionsPlaceholder",
                            )}
                            className="text-xs"
                          />
                        </div>
                      )}

                      {decisionMode === "rejected" && (
                        <div className="space-y-1.5">
                          <Label
                            htmlFor="identity-rejection-reason"
                            className="text-xs font-semibold text-destructive"
                          >
                            {t("reviewModal.rejectionReasonLabel")} *
                          </Label>
                          <Textarea
                            id="identity-rejection-reason"
                            rows={3}
                            value={rejectionReason}
                            onChange={(ev) =>
                              setRejectionReason(ev.target.value)
                            }
                            placeholder={t(
                              "reviewModal.rejectionReasonPlaceholder",
                            )}
                            className="text-xs"
                          />
                        </div>
                      )}

                      {/* Controlled Post-Decision Queue Advancement Option */}
                      {queueData.items.length > 1 && (
                        <label className="flex cursor-pointer items-center gap-2 rounded-md border border-border/70 bg-muted/25 px-3 py-2 text-xs">
                          <input
                            type="checkbox"
                            checked={advanceToNextOnSave}
                            disabled={isSubmittingDecision}
                            onChange={(ev) =>
                              setAdvanceToNextOnSave(ev.target.checked)
                            }
                            className="size-3.5 rounded border-border accent-primary"
                          />
                          <span className="text-foreground">
                            {t("reviewModal.advanceToNextLabel")}
                          </span>
                        </label>
                      )}

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <Button
                          type="button"
                          variant="default"
                          size="sm"
                          disabled={isSubmittingDecision}
                          onClick={() => void handleSubmitDecision("approved")}
                          className="gap-1.5"
                        >
                          {isSubmittingDecision ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="size-3.5" />
                          )}
                          <span>{t("actions.approve")}</span>
                        </Button>

                        {decisionMode === "resubmission_required" ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={isSubmittingDecision}
                            onClick={() =>
                              void handleSubmitDecision("resubmission_required")
                            }
                            className="gap-1.5"
                          >
                            <RefreshCw className="size-3.5" />
                            <span>{t("actions.confirmResubmission")}</span>
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={isSubmittingDecision}
                            onClick={() =>
                              setDecisionMode("resubmission_required")
                            }
                            className="gap-1.5"
                          >
                            <RefreshCw className="size-3.5" />
                            <span>{t("actions.requestResubmission")}</span>
                          </Button>
                        )}

                        {decisionMode === "rejected" ? (
                          <Button
                            type="button"
                            variant="destructive"
                            size="sm"
                            disabled={isSubmittingDecision}
                            onClick={() => void handleSubmitDecision("rejected")}
                            className="gap-1.5"
                          >
                            <XCircle className="size-3.5" />
                            <span>{t("actions.confirmReject")}</span>
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            variant="destructive"
                            size="sm"
                            disabled={isSubmittingDecision}
                            onClick={() => setDecisionMode("rejected")}
                            className="gap-1.5"
                          >
                            <XCircle className="size-3.5" />
                            <span>{t("actions.reject")}</span>
                          </Button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Audit & Review History */}
                  <div className="space-y-2 rounded-lg border border-border/80 bg-surface/50 p-3.5">
                    <h3 className="inline-flex items-center gap-1.5 text-sm font-semibold text-foreground">
                      <History className="size-4 text-muted-foreground" />
                      <span>{t("reviewModal.historyTitle")}</span>
                    </h3>
                    {detail.auditLogs.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        {t("reviewModal.noHistory")}
                      </p>
                    ) : (
                      <div className="max-h-48 space-y-1.5 overflow-y-auto rounded-lg border border-border/70 bg-background p-2.5 text-xs">
                        {detail.auditLogs.map((entry) => (
                          <div
                            key={entry.id}
                            className="flex flex-wrap items-center justify-between gap-2 border-b border-border/40 pb-1.5 last:border-b-0 last:pb-0"
                          >
                            <div className="space-y-0.5">
                              <span className="font-semibold">
                                {t(
                                  `auditActions.${resolveAuditActionKey(entry.action)}`,
                                )}
                              </span>
                              {entry.actorName && (
                                <span className="ms-2 text-muted-foreground">
                                  ({entry.actorName})
                                </span>
                              )}
                              {entry.reason && (
                                <p className="text-[11px] text-muted-foreground">
                                  {entry.reason}
                                </p>
                              )}
                            </div>
                            <span className="font-mono text-[10px] text-muted-foreground">
                              {formatDateTime(entry.createdAt, locale)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setSelectedId(null)}
            >
              {t("actions.close")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
