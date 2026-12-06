"use client";

import * as React from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ExternalLink,
  Loader2,
  PlusCircle,
  RefreshCw,
  RotateCcw,
  Save,
  Scale,
  Search,
  ShieldAlert,
  Sliders,
  Users,
  X,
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
import { TRUST_VIOLATION_CATEGORIES } from "@/features/trust/constants";
import { Link, useRouter } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import type {
  AdminTrustLedgerItem,
  TrustEnforcementPolicy,
  TrustRoleContext,
  TrustViolationCategory,
} from "@/types/trust";
import {
  approveAdminTrustViolationAction,
  decideAdminTrustAppealAction,
  listAdminTrustLedgerAction,
  recordAdminTrustViolationAction,
  reverseAdminTrustViolationAction,
  searchAdminResolvedDisputesAction,
  searchAdminTrustUsersAction,
  updateAdminTrustPolicyAction,
  type AdminTrustLedgerPageResult,
  type AdminTrustQueueSummary,
  type TrustResolvedDisputeOption,
  type TrustTargetUserOption,
} from "../actions/admin-trust-actions";

export interface AdminTrustConsoleProps {
  initialLedger: AdminTrustLedgerPageResult;
  initialLedgerError?: string | null;
  initialPolicy: TrustEnforcementPolicy;
  initialQueueSummary?: AdminTrustQueueSummary;
  initialTab?: "ledger" | "record" | "policy";
  initialFilter?: "all" | "pending_approval" | "pending_appeals" | "reversals";
  initialUserId?: string;
  initialDisputeId?: string;
  canManage: boolean;
  canApprove: boolean;
  canReadUsers?: boolean;
  canReadDisputes?: boolean;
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

function buildPageNumbers(current: number, totalPages: number): number[] {
  const pages: number[] = [];
  for (let p = 1; p <= totalPages; p += 1) {
    if (p === 1 || p === totalPages || Math.abs(p - current) <= 1) {
      pages.push(p);
    }
  }
  return pages;
}

export function AdminTrustConsole({
  initialLedger,
  initialLedgerError = null,
  initialPolicy,
  initialQueueSummary = { pendingApprovals: 0, pendingAppeals: 0 },
  initialTab = "ledger",
  initialFilter = "all",
  initialUserId = "",
  initialDisputeId = "",
  canManage,
  canApprove,
  canReadUsers = false,
  canReadDisputes = false,
  locale,
}: AdminTrustConsoleProps) {
  const t = useTranslations("AdminTrust");
  const tTrust = useTranslations("TrustCenter");
  const tPagination = useTranslations("Pagination");
  const router = useRouter();

  const [activeTab, setActiveTab] = React.useState<string>(initialTab);
  const [ledger, setLedger] =
    React.useState<AdminTrustLedgerPageResult>(initialLedger);
  const [ledgerLoadError, setLedgerLoadError] = React.useState<string | null>(
    initialLedgerError,
  );
  const [filter, setFilter] = React.useState<
    "all" | "pending_approval" | "pending_appeals" | "reversals"
  >(initialFilter);
  const [search, setSearch] = React.useState("");
  const [policy, setPolicy] =
    React.useState<TrustEnforcementPolicy>(initialPolicy);

  // Secure User Picker State (replaces manual UUID entry)
  const [userSearchTerm, setUserSearchTerm] = React.useState("");
  const [userCandidates, setUserCandidates] = React.useState<
    TrustTargetUserOption[]
  >([]);
  const [isSearchingUsers, setIsSearchingUsers] = React.useState(false);
  const [selectedUser, setSelectedUser] =
    React.useState<TrustTargetUserOption | null>(null);
  const [subjectUserId, setSubjectUserId] = React.useState(initialUserId);

  // Optional Resolved Dispute Picker State
  const [disputeSearchTerm, setDisputeSearchTerm] = React.useState("");
  const [resolvedDisputes, setResolvedDisputes] = React.useState<
    TrustResolvedDisputeOption[]
  >([]);
  const [relatedDisputeId, setRelatedDisputeId] =
    React.useState(initialDisputeId);

  // Record confirmed violation form
  const [roleContext, setRoleContext] =
    React.useState<TrustRoleContext>("provider");
  const [category, setCategory] = React.useState<TrustViolationCategory>(
    "repeated_intentional_non_delivery",
  );
  const [evidenceRef, setEvidenceRef] = React.useState("");
  const [findingsSummary, setFindingsSummary] = React.useState("");
  const [visibleReason, setVisibleReason] = React.useState("");

  // Inline approval / reversal / appeal action state (attached to active ledger entry)
  const [activeActionEntry, setActiveActionEntry] = React.useState<{
    entry: AdminTrustLedgerItem;
    mode: "approve" | "reverse" | "appeal";
  } | null>(null);
  const [actionDecision, setActionDecision] = React.useState<string>("approved");
  const [actionReason, setActionReason] = React.useState("");

  const [isBusy, setIsBusy] = React.useState(false);
  const [feedback, setFeedback] = React.useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  // Debounced secure user search when Record Violation tab is active
  React.useEffect(() => {
    if (!canManage || activeTab !== "record") return;

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setIsSearchingUsers(true);
      try {
        const res = await searchAdminTrustUsersAction(userSearchTerm, locale);
        if (!cancelled && res.success) {
          setUserCandidates(res.data);
        }
      } finally {
        if (!cancelled) {
          setIsSearchingUsers(false);
        }
      }
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeTab, canManage, locale, userSearchTerm]);

  // Pre-resolve initialUserId if deep-linked from a resolved dispute
  React.useEffect(() => {
    if (!canManage || !initialUserId) return;
    let cancelled = false;
    void (async () => {
      const res = await searchAdminTrustUsersAction(initialUserId, locale);
      if (!cancelled && res.success && res.data.length > 0) {
        const match =
          res.data.find((u) => u.id === initialUserId) ?? res.data[0] ?? null;
        if (match) {
          setSelectedUser(match);
          setSubjectUserId(match.id);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [canManage, initialUserId, locale]);

  // Load resolved disputes for clean selection when authorized
  React.useEffect(() => {
    if (!canManage || !canReadDisputes || activeTab !== "record") return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const res = await searchAdminResolvedDisputesAction(
        disputeSearchTerm,
        locale,
      );
      if (!cancelled && res.success) {
        setResolvedDisputes(res.data);
      }
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeTab, canManage, canReadDisputes, disputeSearchTerm, locale]);

  const reloadLedger = async (
    nextFilter = filter,
    nextSearch = search,
    page = 1,
  ) => {
    setIsBusy(true);
    setLedgerLoadError(null);
    try {
      const res = await listAdminTrustLedgerAction(
        {
          filter: nextFilter,
          search: nextSearch,
          page,
          pageSize: ledger.pageSize || 20,
        },
        locale,
      );
      if (res.success) {
        setLedger(res.data);
      } else {
        setLedgerLoadError(res.error.message);
      }
    } catch {
      setLedgerLoadError(t("errors.loadFailed"));
    } finally {
      setIsBusy(false);
    }
  };

  const handleRecordViolation = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canManage || isBusy) return;
    if (!subjectUserId.trim()) {
      setFeedback({
        type: "error",
        message: t("record.userRequiredError"),
      });
      return;
    }

    setFeedback(null);
    setIsBusy(true);
    try {
      const res = await recordAdminTrustViolationAction(
        {
          subjectUserId: subjectUserId.trim(),
          roleContext,
          violationCategory: category,
          evidenceReference: evidenceRef.trim(),
          findingsSummary: findingsSummary.trim(),
          participantVisibleReason: visibleReason.trim(),
          relatedDisputeId:
            relatedDisputeId && relatedDisputeId !== "none"
              ? relatedDisputeId.trim()
              : null,
        },
        locale,
      );
      if (!res.success) {
        setFeedback({ type: "error", message: res.error.message });
        return;
      }
      setSelectedUser(null);
      setSubjectUserId("");
      setEvidenceRef("");
      setFindingsSummary("");
      setVisibleReason("");
      setRelatedDisputeId("");
      const approvalStatusLabel =
        res.data.approvalStatus === "approved" ||
        res.data.approvalStatus === "pending_approval" ||
        res.data.approvalStatus === "rejected"
          ? t(`ledger.approvalStatuses.${res.data.approvalStatus}`)
          : res.data.approvalStatus;
      setFeedback({
        type: "success",
        message: t("record.savedSuccess", {
          caseCode: res.data.caseCode,
          status: approvalStatusLabel,
        }),
      });
      setActiveTab("ledger");
      await reloadLedger("all", "", 1);
      router.refresh();
    } finally {
      setIsBusy(false);
    }
  };

  const handleConfirmInlineAction = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeActionEntry || !canApprove || isBusy) return;
    setFeedback(null);
    setIsBusy(true);
    try {
      let res;
      if (activeActionEntry.mode === "approve") {
        res = await approveAdminTrustViolationAction(
          {
            entryId: activeActionEntry.entry.id,
            decision:
              actionDecision === "rejected" ? "rejected" : "approved",
            reason: actionReason.trim(),
          },
          locale,
        );
      } else if (activeActionEntry.mode === "reverse") {
        res = await reverseAdminTrustViolationAction(
          {
            entryId: activeActionEntry.entry.id,
            reversalReason: actionReason.trim(),
          },
          locale,
        );
      } else {
        res = await decideAdminTrustAppealAction(
          {
            entryId: activeActionEntry.entry.id,
            appealDecision:
              actionDecision === "overturned" ? "overturned" : "upheld",
            decisionNote: actionReason.trim(),
          },
          locale,
        );
      }

      if (!res.success) {
        setFeedback({ type: "error", message: res.error.message });
        return;
      }
      setActiveActionEntry(null);
      setActionReason("");
      setFeedback({ type: "success", message: t("ledger.actionSuccess") });
      await reloadLedger(filter, search, ledger.page);
      router.refresh();
    } finally {
      setIsBusy(false);
    }
  };

  const handleSavePolicy = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canApprove || isBusy) return;
    setFeedback(null);
    setIsBusy(true);
    try {
      const res = await updateAdminTrustPolicyAction(
        {
          minSampleSize: policy.minSampleSize,
          successRateWindowDays: policy.successRateWindowDays,
          appealWindowDays: policy.appealWindowDays,
          thresholds: policy.thresholds,
        },
        locale,
      );
      if (!res.success) {
        setFeedback({ type: "error", message: res.error.message });
        return;
      }
      setPolicy(res.data);
      setFeedback({
        type: "success",
        message: t("policy.savedSuccess", { version: res.data.policyVersion }),
      });
    } finally {
      setIsBusy(false);
    }
  };

  const totalLedgerPages = Math.max(
    1,
    Math.ceil(ledger.total / Math.max(1, ledger.pageSize || 20)),
  );
  const visiblePageNumbers = buildPageNumbers(ledger.page, totalLedgerPages);

  return (
    <div className="space-y-6" data-admin-trust-console="true">
      <div className="space-y-1">
        <div className="flex items-center gap-2 text-primary">
          <ShieldAlert className="size-5 shrink-0" aria-hidden="true" />
          <h2 className="font-heading text-xl font-bold text-foreground sm:text-2xl">
            {t("pageTitle")}
          </h2>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground sm:text-sm">
          {t("pageSubtitle")}
        </p>
      </div>

      {/* Quick Operational Queue Summary Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <button
          type="button"
          onClick={() => {
            setActiveTab("ledger");
            setFilter("all");
            void reloadLedger("all", search, 1);
          }}
          className="flex items-center justify-between rounded-xl border border-border/80 bg-card p-3.5 text-start transition-colors hover:border-brand/45"
        >
          <div className="space-y-0.5">
            <span className="block text-xs text-muted-foreground">
              {t("ledger.filters.all")}
            </span>
            <span className="font-heading font-numeric text-xl font-bold text-foreground">
              {ledger.total}
            </span>
          </div>
          <Badge variant="secondary" className="text-[10px]">
            v{policy.policyVersion}
          </Badge>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab("ledger");
            setFilter("pending_approval");
            void reloadLedger("pending_approval", search, 1);
          }}
          className="flex items-center justify-between rounded-xl border border-border/80 bg-card p-3.5 text-start transition-colors hover:border-brand/45"
        >
          <div className="space-y-0.5">
            <span className="block text-xs text-muted-foreground">
              {t("ledger.filters.pending_approval")}
            </span>
            <span className="font-heading font-numeric text-xl font-bold text-foreground">
              {initialQueueSummary.pendingApprovals}
            </span>
          </div>
          <Badge
            variant={
              initialQueueSummary.pendingApprovals > 0 ? "warning" : "outline"
            }
            className="font-numeric text-[10px]"
          >
            {initialQueueSummary.pendingApprovals}
          </Badge>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab("ledger");
            setFilter("pending_appeals");
            void reloadLedger("pending_appeals", search, 1);
          }}
          className="flex items-center justify-between rounded-xl border border-border/80 bg-card p-3.5 text-start transition-colors hover:border-brand/45"
        >
          <div className="space-y-0.5">
            <span className="block text-xs text-muted-foreground">
              {t("ledger.filters.pending_appeals")}
            </span>
            <span className="font-heading font-numeric text-xl font-bold text-foreground">
              {initialQueueSummary.pendingAppeals}
            </span>
          </div>
          <Badge
            variant={
              initialQueueSummary.pendingAppeals > 0 ? "warning" : "outline"
            }
            className="font-numeric text-[10px]"
          >
            {initialQueueSummary.pendingAppeals}
          </Badge>
        </button>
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
        <TabsList className="grid w-full max-w-xl grid-cols-3">
          <TabsTrigger value="ledger" className="text-xs">
            {t("tabs.ledger")} ({ledger.total})
          </TabsTrigger>
          <TabsTrigger value="record" disabled={!canManage} className="text-xs">
            {t("tabs.record")}
          </TabsTrigger>
          <TabsTrigger value="policy" className="text-xs">
            {t("tabs.policy")} (v{policy.policyVersion})
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: Append-Only Violation Ledger, Approvals & Appeals */}
        <TabsContent value="ledger" className="space-y-4">
          <Card className="border-border/80">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold">
                {t("ledger.title")}
              </CardTitle>
              <CardDescription className="text-xs">
                {t("ledger.description")}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap gap-2">
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void reloadLedger(filter, search, 1);
                    }
                  }}
                  placeholder={t("ledger.searchPlaceholder")}
                  className="max-w-xs text-xs"
                />
                <Select
                  value={filter}
                  onValueChange={(v) => {
                    const next = v as typeof filter;
                    setFilter(next);
                    void reloadLedger(next, search, 1);
                  }}
                >
                  <SelectTrigger className="w-52 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">
                      {t("ledger.filters.all")}
                    </SelectItem>
                    <SelectItem value="pending_approval">
                      {t("ledger.filters.pending_approval")}
                    </SelectItem>
                    <SelectItem value="pending_appeals">
                      {t("ledger.filters.pending_appeals")}
                    </SelectItem>
                    <SelectItem value="reversals">
                      {t("ledger.filters.reversals")}
                    </SelectItem>
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  size="sm"
                  disabled={isBusy}
                  onClick={() => void reloadLedger(filter, search, 1)}
                >
                  {t("ledger.applyFilter")}
                </Button>
              </div>

              {ledgerLoadError ? (
                <Alert variant="destructive">
                  <AlertCircle className="size-4" aria-hidden="true" />
                  <AlertTitle className="text-xs font-semibold">
                    {t("errors.loadFailed")}
                  </AlertTitle>
                  <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span>{ledgerLoadError}</span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isBusy}
                      onClick={() =>
                        void reloadLedger(filter, search, ledger.page)
                      }
                      className="h-7 gap-1 text-xs"
                    >
                      <RefreshCw className="size-3" aria-hidden="true" />
                      <span>{t("retryButton")}</span>
                    </Button>
                  </AlertDescription>
                </Alert>
              ) : ledger.items.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border/80 bg-muted/20 py-8 text-center text-xs text-muted-foreground">
                  {t("ledger.empty")}
                </p>
              ) : (
                <>
                  <div className="space-y-3">
                    {ledger.items.map((item) => {
                      const isActiveAction =
                        activeActionEntry?.entry.id === item.id;
                      const formattedPoints = `${
                        item.points > 0 ? `+${item.points}` : item.points
                      } ${tTrust("violations.pointsUnit")}`;
                      const localizedCategory = tTrust(
                        `violations.categories.${item.violationCategory}`,
                      );
                      const localizedRole = t(`roles.${item.roleContext}`);
                      const localizedApproval = t(
                        `ledger.approvalStatuses.${item.approvalStatus}`,
                      );

                      return (
                        <div
                          key={item.id}
                          className="space-y-2.5 rounded-lg border border-border/75 bg-background/60 p-3.5 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono font-bold text-foreground">
                                {item.caseCode}
                              </span>
                              <Badge
                                variant={
                                  item.entryKind === "reversal"
                                    ? "secondary"
                                    : "destructive"
                                }
                                className="font-numeric text-[10px]"
                              >
                                {formattedPoints}
                              </Badge>
                              <Badge
                                variant={
                                  item.approvalStatus === "approved"
                                    ? "success"
                                    : item.approvalStatus === "pending_approval"
                                      ? "warning"
                                      : "outline"
                                }
                                className="text-[10px]"
                              >
                                {localizedApproval}
                              </Badge>
                              {item.appealStatus !== "none" && (
                                <Badge
                                  variant={
                                    item.appealStatus === "pending"
                                      ? "warning"
                                      : "secondary"
                                  }
                                  className="text-[10px]"
                                >
                                  {t(`ledger.appealBadge.${item.appealStatus}`)}
                                </Badge>
                              )}
                            </div>
                            <span className="font-numeric text-[11px] text-muted-foreground">
                              {formatDate(item.effectiveAt, locale)}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="font-medium text-foreground">
                              {canReadUsers ? (
                                <Link
                                  href={`/admin/users/${item.subjectUserId}`}
                                  className="inline-flex items-center gap-1 text-primary hover:underline"
                                >
                                  <Users
                                    className="size-3"
                                    aria-hidden="true"
                                  />
                                  <span>
                                    {item.subjectName ||
                                      t("ledger.viewSubjectAccount")}
                                  </span>
                                </Link>
                              ) : (
                                <span>
                                  {item.subjectName ||
                                    t("ledger.restrictedSubjectLabel")}
                                </span>
                              )}{" "}
                              · {localizedCategory} ({localizedRole})
                            </p>

                            {canReadDisputes && item.relatedDisputeId && (
                              <Button
                                asChild
                                variant="ghost"
                                size="sm"
                                className="h-7 gap-1 px-2 text-[11px]"
                              >
                                <Link
                                  href={`/admin/disputes/${item.relatedDisputeId}`}
                                >
                                  <Scale
                                    className="size-3"
                                    aria-hidden="true"
                                  />
                                  <span>{t("ledger.openRelatedDispute")}</span>
                                  <ExternalLink
                                    className="size-2.5"
                                    aria-hidden="true"
                                  />
                                </Link>
                              </Button>
                            )}
                          </div>

                          <p className="whitespace-pre-line text-muted-foreground">
                            {item.findingsSummary}
                          </p>

                          {item.appealReason && (
                            <div className="rounded-md border border-warning/35 bg-warning-subtle/15 p-2.5 text-[11px]">
                              <span className="block font-semibold text-foreground">
                                {t("ledger.appealReasonHeading")}:
                              </span>
                              <p className="mt-0.5 whitespace-pre-line text-muted-foreground">
                                {item.appealReason}
                              </p>
                            </div>
                          )}

                          {canApprove && (
                            <div className="flex flex-wrap gap-2 pt-1">
                              {item.approvalStatus === "pending_approval" && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant={
                                    isActiveAction &&
                                    activeActionEntry?.mode === "approve"
                                      ? "secondary"
                                      : "outline"
                                  }
                                  className="h-7 text-xs"
                                  onClick={() => {
                                    setActiveActionEntry({
                                      entry: item,
                                      mode: "approve",
                                    });
                                    setActionDecision("approved");
                                    setActionReason("");
                                  }}
                                >
                                  {t("ledger.reviewApprovalButton")}
                                </Button>
                              )}
                              {item.appealStatus === "pending" && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant={
                                    isActiveAction &&
                                    activeActionEntry?.mode === "appeal"
                                      ? "secondary"
                                      : "outline"
                                  }
                                  className="h-7 text-xs"
                                  onClick={() => {
                                    setActiveActionEntry({
                                      entry: item,
                                      mode: "appeal",
                                    });
                                    setActionDecision("upheld");
                                    setActionReason("");
                                  }}
                                >
                                  {t("ledger.decideAppealButton")}
                                </Button>
                              )}
                              {item.entryKind === "violation" &&
                                item.approvalStatus === "approved" && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant={
                                      isActiveAction &&
                                      activeActionEntry?.mode === "reverse"
                                        ? "secondary"
                                        : "ghost"
                                    }
                                    className="h-7 gap-1 text-xs"
                                    onClick={() => {
                                      setActiveActionEntry({
                                        entry: item,
                                        mode: "reverse",
                                      });
                                      setActionReason("");
                                    }}
                                  >
                                    <RotateCcw
                                      className="size-3"
                                      aria-hidden="true"
                                    />
                                    <span>{t("ledger.reverseButton")}</span>
                                  </Button>
                                )}
                            </div>
                          )}

                          {/* Inline Review Form Kept Directly Beside Its Relevant Ledger Entry */}
                          {isActiveAction &&
                            activeActionEntry &&
                            canApprove && (
                              <form
                                onSubmit={handleConfirmInlineAction}
                                data-inline-trust-review-form="true"
                                className="space-y-3 rounded-xl border border-primary/35 bg-primary/5 p-3.5 text-xs"
                              >
                                <div className="flex items-center justify-between">
                                  <span className="font-bold text-foreground">
                                    {item.caseCode} —{" "}
                                    {t(
                                      `ledger.actionModes.${activeActionEntry.mode}`,
                                    )}
                                  </span>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => setActiveActionEntry(null)}
                                  >
                                    {t("common.cancel")}
                                  </Button>
                                </div>

                                {activeActionEntry.mode !== "reverse" && (
                                  <Select
                                    value={actionDecision}
                                    onValueChange={setActionDecision}
                                  >
                                    <SelectTrigger className="text-xs">
                                      <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {activeActionEntry.mode === "approve" ? (
                                        <>
                                          <SelectItem value="approved">
                                            {t("ledger.decisions.approved")}
                                          </SelectItem>
                                          <SelectItem value="rejected">
                                            {t("ledger.decisions.rejected")}
                                          </SelectItem>
                                        </>
                                      ) : (
                                        <>
                                          <SelectItem value="upheld">
                                            {t("ledger.decisions.upheld")}
                                          </SelectItem>
                                          <SelectItem value="overturned">
                                            {t("ledger.decisions.overturned")}
                                          </SelectItem>
                                        </>
                                      )}
                                    </SelectContent>
                                  </Select>
                                )}

                                <Textarea
                                  rows={3}
                                  minLength={10}
                                  required
                                  value={actionReason}
                                  onChange={(e) =>
                                    setActionReason(e.target.value)
                                  }
                                  placeholder={t(
                                    "ledger.actionReasonPlaceholder",
                                  )}
                                  className="text-xs"
                                />

                                <div className="flex justify-end">
                                  <Button
                                    type="submit"
                                    size="sm"
                                    disabled={isBusy}
                                  >
                                    {t("ledger.confirmActionButton")}
                                  </Button>
                                </div>
                              </form>
                            )}
                        </div>
                      );
                    })}
                  </div>

                  {totalLedgerPages > 1 && (
                    <div className="flex flex-col items-center justify-between gap-3 border-t border-border/70 pt-4 sm:flex-row">
                      <p className="font-numeric text-xs text-muted-foreground">
                        {t("paginationSummary", {
                          from:
                            (ledger.page - 1) * (ledger.pageSize || 20) + 1,
                          to: Math.min(
                            ledger.page * (ledger.pageSize || 20),
                            ledger.total,
                          ),
                          total: ledger.total,
                        })}
                      </p>
                      <Pagination className="mx-0 w-auto">
                        <PaginationContent>
                          <PaginationItem>
                            <PaginationPrevious
                              label={tPagination("previous")}
                              disabled={ledger.page <= 1 || isBusy}
                              onClick={() =>
                                void reloadLedger(
                                  filter,
                                  search,
                                  Math.max(1, ledger.page - 1),
                                )
                              }
                            />
                          </PaginationItem>
                          {visiblePageNumbers.map((p, idx) => {
                            const prev = visiblePageNumbers[idx - 1];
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
                                    isActive={p === ledger.page}
                                    disabled={isBusy}
                                    onClick={() =>
                                      void reloadLedger(filter, search, p)
                                    }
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
                              disabled={
                                ledger.page >= totalLedgerPages || isBusy
                              }
                              onClick={() =>
                                void reloadLedger(
                                  filter,
                                  search,
                                  Math.min(totalLedgerPages, ledger.page + 1),
                                )
                              }
                            />
                          </PaginationItem>
                        </PaginationContent>
                      </Pagination>
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 2: Record Confirmed Violation (`trust:manage`) with Secure User Picker */}
        {canManage && (
          <TabsContent value="record">
            <Card className="border-border/80">
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                  <PlusCircle
                    className="size-4 text-primary"
                    aria-hidden="true"
                  />
                  <span>{t("record.title")}</span>
                </CardTitle>
                <CardDescription className="text-xs">
                  {t("record.description")}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form
                  onSubmit={handleRecordViolation}
                  className="space-y-4 text-xs"
                >
                  {/* Secure User Search Picker (Zero Manual UUID Entry) */}
                  <div
                    data-trust-user-picker="true"
                    className="space-y-2 rounded-xl border border-border/80 bg-surface/55 p-3.5"
                  >
                    <Label className="text-xs font-semibold">
                      {t("record.subjectUserPickerLabel")}
                    </Label>

                    {selectedUser ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/40 bg-primary/5 px-3 py-2.5">
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-foreground">
                            {selectedUser.fullName}
                          </p>
                          <p className="truncate text-[11px] text-muted-foreground">
                            {selectedUser.email ?? "—"}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Badge
                            variant={
                              selectedUser.isActive ? "success" : "destructive"
                            }
                            className="text-[10px]"
                          >
                            {selectedUser.isActive
                              ? t("record.userActiveBadge")
                              : t("record.userSuspendedBadge")}
                          </Badge>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            onClick={() => {
                              setSelectedUser(null);
                              setSubjectUserId("");
                            }}
                            aria-label={t("record.clearSelectedUser")}
                            className="size-7"
                          >
                            <X className="size-3.5" aria-hidden="true" />
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="relative">
                          <Search
                            className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                            aria-hidden="true"
                          />
                          <Input
                            type="search"
                            value={userSearchTerm}
                            onChange={(e) => setUserSearchTerm(e.target.value)}
                            placeholder={t("record.searchUserPlaceholder")}
                            disabled={isBusy}
                            className="ps-9 text-xs"
                          />
                          {isSearchingUsers && (
                            <Loader2
                              className="absolute end-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-muted-foreground"
                              aria-hidden="true"
                            />
                          )}
                        </div>

                        <div className="max-h-44 space-y-1 overflow-y-auto rounded-lg border border-border/75 bg-background/80 p-1.5">
                          {userCandidates.length === 0 && !isSearchingUsers ? (
                            <p className="py-4 text-center text-[11px] text-muted-foreground">
                              {t("record.noUsersFound")}
                            </p>
                          ) : (
                            userCandidates.map((candidate) => {
                              const isChosen = subjectUserId === candidate.id;
                              return (
                                <button
                                  key={candidate.id}
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => {
                                    setSelectedUser(candidate);
                                    setSubjectUserId(candidate.id);
                                  }}
                                  className={cn(
                                    "flex w-full items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-start transition-colors",
                                    isChosen
                                      ? "border-primary bg-primary/10"
                                      : "border-transparent hover:bg-muted/60",
                                  )}
                                >
                                  <div className="min-w-0">
                                    <p className="truncate font-semibold text-foreground">
                                      {candidate.fullName}
                                    </p>
                                    <p className="truncate text-[11px] text-muted-foreground">
                                      {candidate.email ?? "—"}
                                    </p>
                                  </div>
                                  <div className="flex shrink-0 items-center gap-1.5">
                                    <Badge
                                      variant={
                                        candidate.isActive
                                          ? "outline"
                                          : "destructive"
                                      }
                                      className="text-[10px]"
                                    >
                                      {candidate.isActive
                                        ? t("record.userActiveBadge")
                                        : t("record.userSuspendedBadge")}
                                    </Badge>
                                    {isChosen && (
                                      <Check
                                        className="size-3.5 text-primary"
                                        aria-hidden="true"
                                      />
                                    )}
                                  </div>
                                </button>
                              );
                            })
                          )}
                        </div>
                      </>
                    )}
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label className="text-xs">
                        {t("record.roleContextLabel")}
                      </Label>
                      <Select
                        value={roleContext}
                        onValueChange={(v) =>
                          setRoleContext(v as TrustRoleContext)
                        }
                      >
                        <SelectTrigger className="text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="provider">
                            {t("roles.provider")}
                          </SelectItem>
                          <SelectItem value="customer">
                            {t("roles.customer")}
                          </SelectItem>
                          <SelectItem value="both">
                            {t("roles.both")}
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1">
                      <Label className="text-xs">
                        {t("record.categoryLabel")}
                      </Label>
                      <Select
                        value={category}
                        onValueChange={(v) =>
                          setCategory(v as TrustViolationCategory)
                        }
                      >
                        <SelectTrigger className="text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {TRUST_VIOLATION_CATEGORIES.map((c) => (
                            <SelectItem key={c} value={c} className="text-xs">
                              {tTrust(`violations.categories.${c}`)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  {/* Optional Resolved Dispute Selector (authorized, zero raw UUID typing) */}
                  {canReadDisputes && (
                    <div className="space-y-1.5">
                      <Label className="text-xs">
                        {t("record.relatedDisputePickerLabel")}
                      </Label>
                      <div className="grid gap-2 sm:grid-cols-2">
                        <Input
                          type="search"
                          value={disputeSearchTerm}
                          onChange={(e) => setDisputeSearchTerm(e.target.value)}
                          placeholder={t("record.searchDisputePlaceholder")}
                          className="text-xs"
                        />
                        <Select
                          value={relatedDisputeId || "none"}
                          onValueChange={(val) =>
                            setRelatedDisputeId(val === "none" ? "" : val)
                          }
                        >
                          <SelectTrigger className="text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">
                              {t("record.noRelatedDisputeOption")}
                            </SelectItem>
                            {resolvedDisputes.map((d) => (
                              <SelectItem
                                key={d.id}
                                value={d.id}
                                className="text-xs"
                              >
                                {d.caseNumber} · {d.customerName || "—"} ↔{" "}
                                {d.providerName || "—"}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                  )}

                  <div className="space-y-1">
                    <Label className="text-xs">
                      {t("record.evidenceRefLabel")}
                    </Label>
                    <Input
                      required
                      minLength={5}
                      value={evidenceRef}
                      onChange={(e) => setEvidenceRef(e.target.value)}
                      placeholder={t("record.evidenceRefPlaceholder")}
                      className="text-xs"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">
                      {t("record.findingsLabel")}
                    </Label>
                    <Textarea
                      required
                      minLength={15}
                      rows={3}
                      value={findingsSummary}
                      onChange={(e) => setFindingsSummary(e.target.value)}
                      className="text-xs"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">
                      {t("record.visibleReasonLabel")}
                    </Label>
                    <Textarea
                      required
                      minLength={10}
                      rows={3}
                      value={visibleReason}
                      onChange={(e) => setVisibleReason(e.target.value)}
                      className="text-xs"
                    />
                  </div>

                  <Button
                    type="submit"
                    size="sm"
                    disabled={isBusy || !subjectUserId.trim()}
                  >
                    {t("record.submitButton")}
                  </Button>
                </form>
              </CardContent>
            </Card>
          </TabsContent>
        )}

        {/* TAB 3: Versioned Policy & Progressive Thresholds Editor */}
        <TabsContent value="policy">
          <Card className="border-border/80">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                  <Sliders
                    className="size-4 text-primary"
                    aria-hidden="true"
                  />
                  <span>{t("policy.title")}</span>
                </CardTitle>
                <Badge variant="outline" className="font-numeric text-xs">
                  v{policy.policyVersion}
                </Badge>
              </div>
              <CardDescription className="text-xs">
                {t("policy.description")}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSavePolicy} className="space-y-4 text-xs">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1">
                    <Label className="text-xs">
                      {t("policy.minSampleLabel")}
                    </Label>
                    <Input
                      type="number"
                      min={3}
                      max={100}
                      disabled={!canApprove || isBusy}
                      value={policy.minSampleSize}
                      onChange={(e) =>
                        setPolicy((p) => ({
                          ...p,
                          minSampleSize: Number(e.target.value) || 10,
                        }))
                      }
                      className="font-numeric"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">
                      {t("policy.appealWindowLabel")}
                    </Label>
                    <Input
                      type="number"
                      min={3}
                      max={30}
                      disabled={!canApprove || isBusy}
                      value={policy.appealWindowDays}
                      onChange={(e) =>
                        setPolicy((p) => ({
                          ...p,
                          appealWindowDays: Number(e.target.value) || 14,
                        }))
                      }
                      className="font-numeric"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">
                      {t("policy.elevatedMinLabel")}
                    </Label>
                    <Input
                      type="number"
                      min={25}
                      max={250}
                      disabled={!canApprove || isBusy}
                      value={policy.thresholds.elevatedReviewMin}
                      onChange={(e) =>
                        setPolicy((p) => ({
                          ...p,
                          thresholds: {
                            ...p.thresholds,
                            elevatedReviewMin: Number(e.target.value) || 80,
                          },
                        }))
                      }
                      className="font-numeric"
                    />
                  </div>
                </div>

                {canApprove && (
                  <div className="flex justify-end">
                    <Button
                      type="submit"
                      size="sm"
                      disabled={isBusy}
                      className="gap-1.5"
                    >
                      <Save className="size-3.5" aria-hidden="true" />
                      <span>{t("policy.saveButton")}</span>
                    </Button>
                  </div>
                )}
              </form>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
