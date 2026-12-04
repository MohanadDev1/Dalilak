"use client";

import * as React from "react";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Download,
  FileText,
  Lock,
  MessageSquare,
  PackageCheck,
  Receipt,
  Scale,
  ShieldAlert,
  UserCheck,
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
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { getDisputeEvidenceSignedUrlAction } from "@/features/requests/disputes/actions";
import { Link, useRouter } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import type { DisputePriority, DisputeResolutionOutcome } from "@/types/dispute";
import {
  decideAdminDisputeAppealAction,
  manageAdminDisputeCaseAction,
  resolveAdminDisputeCaseAction,
} from "../actions/admin-disputes-actions";
import type { AdminDisputeCaseDetail } from "../types";

export interface AdminDisputeDetailViewProps {
  detail: AdminDisputeCaseDetail;
  currentAdminId: string;
  canManage: boolean;
  canResolve: boolean;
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

export function AdminDisputeDetailView({
  detail,
  currentAdminId,
  canManage,
  canResolve,
  locale,
}: AdminDisputeDetailViewProps) {
  const t = useTranslations("AdminDisputes");
  const router = useRouter();

  const { dispute, order } = detail;

  const [priority, setPriority] = React.useState<DisputePriority>(
    dispute.priority,
  );
  const [internalNote, setInternalNote] = React.useState("");
  const [evidenceRequestNote, setEvidenceRequestNote] = React.useState("");

  // Resolution state
  const [outcome, setOutcome] = React.useState<DisputeResolutionOutcome>(
    "restore_transaction",
  );
  const [findingsSummary, setFindingsSummary] = React.useState("");
  const [participantVisibleReason, setParticipantVisibleReason] =
    React.useState("");
  const [keepEvidenceHold, setKeepEvidenceHold] = React.useState(false);

  // Appeal decision state
  const [appealDecision, setAppealDecision] = React.useState<
    "upheld" | "overturned"
  >("upheld");
  const [appealDecisionNote, setAppealDecisionNote] = React.useState("");

  const [isBusy, setIsBusy] = React.useState(false);
  const [feedback, setFeedback] = React.useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const isCaseOpen = [
    "submitted",
    "open",
    "awaiting_response",
    "under_review",
    "awaiting_evidence",
  ].includes(dispute.status);

  const isAppealPending =
    dispute.status === "appealed" && dispute.appealStatus === "pending";

  const isSameAsOriginalResolver = dispute.resolvedBy === currentAdminId;

  const runManage = async (
    action:
      | "assign"
      | "set_priority"
      | "request_evidence"
      | "add_internal_note"
      | "mark_under_review",
    extra?: { priority?: DisputePriority; note?: string },
  ) => {
    setFeedback(null);
    setIsBusy(true);
    try {
      const res = await manageAdminDisputeCaseAction(
        {
          disputeId: dispute.id,
          action,
          priority: extra?.priority,
          note: extra?.note,
        },
        locale,
      );
      if (!res.success) {
        setFeedback({ type: "error", message: res.error.message });
        return;
      }
      setInternalNote("");
      setEvidenceRequestNote("");
      setFeedback({ type: "success", message: t("detail.actionSaved") });
      router.refresh();
    } finally {
      setIsBusy(false);
    }
  };

  const handleResolve = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canResolve || isBusy) return;
    setFeedback(null);
    setIsBusy(true);
    try {
      const res = await resolveAdminDisputeCaseAction(
        {
          disputeId: dispute.id,
          resolutionOutcome: outcome,
          resolutionNote: findingsSummary.trim(),
          findingsSummary: findingsSummary.trim(),
          participantVisibleReason: participantVisibleReason.trim(),
          keepEvidenceHold,
        },
        locale,
      );
      if (!res.success) {
        setFeedback({ type: "error", message: res.error.message });
        return;
      }
      setFeedback({ type: "success", message: t("detail.resolvedSuccess") });
      router.refresh();
    } finally {
      setIsBusy(false);
    }
  };

  const handleAppealDecision = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canResolve || isBusy) return;
    setFeedback(null);
    setIsBusy(true);
    try {
      const res = await decideAdminDisputeAppealAction(
        {
          disputeId: dispute.id,
          appealDecision,
          decisionNote: appealDecisionNote.trim(),
          confirmSoleReviewer: false,
        },
        locale,
      );
      if (!res.success) {
        setFeedback({ type: "error", message: res.error.message });
        return;
      }
      setFeedback({
        type: "success",
        message: t("detail.appealDecidedSuccess"),
      });
      router.refresh();
    } finally {
      setIsBusy(false);
    }
  };

  const handleDownloadEvidence = async (evidenceId: string) => {
    setFeedback(null);
    const res = await getDisputeEvidenceSignedUrlAction(evidenceId, locale);
    if (!res.success) {
      setFeedback({ type: "error", message: res.error.message });
      return;
    }
    window.open(res.data.signedUrl, "_blank", "noopener,noreferrer");
  };

  const publicEntries = detail.entries.filter(
    (e) => e.visibility === "participants_and_admins",
  );
  const internalNotes = detail.entries.filter(
    (e) => e.visibility === "admins_only",
  );

  return (
    <div className="space-y-6" data-admin-dispute-detail="true">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <Button asChild variant="ghost" size="sm" className="gap-1.5 px-0 h-7 text-xs">
            <Link href="/admin/disputes">
              <ArrowLeft className="size-3.5 rtl:rotate-180" aria-hidden="true" />
              <span>{t("detail.backToQueue")}</span>
            </Link>
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            <Scale className="size-5 text-primary" aria-hidden="true" />
            <h1 className="text-lg font-bold font-mono text-foreground sm:text-xl">
              {dispute.caseNumber}
            </h1>
            <Badge
              variant={dispute.status === "appealed" ? "destructive" : "secondary"}
            >
              {t(`statuses.${dispute.status}`)}
            </Badge>
            <Badge
              variant={
                dispute.priority === "urgent" || dispute.priority === "high"
                  ? "destructive"
                  : "outline"
              }
            >
              {t(`priorities.${dispute.priority}`)}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            {order.customerName || "—"} ↔ {order.providerName || "—"} ·{" "}
            {locale === "ar"
              ? order.serviceTitleAr || order.serviceTitleEn || "—"
              : order.serviceTitleEn || order.serviceTitleAr || "—"}
          </p>
        </div>

        {canManage && isCaseOpen && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isBusy}
              onClick={() => void runManage("assign")}
              className="gap-1.5 text-xs"
            >
              <UserCheck className="size-3.5" aria-hidden="true" />
              <span>{t("detail.assignToMe")}</span>
            </Button>
            <Select
              value={priority}
              onValueChange={(v) => {
                const next = v as DisputePriority;
                setPriority(next);
                void runManage("set_priority", { priority: next });
              }}
            >
              <SelectTrigger className="w-32 h-8 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="low">{t("priorities.low")}</SelectItem>
                <SelectItem value="normal">{t("priorities.normal")}</SelectItem>
                <SelectItem value="high">{t("priorities.high")}</SelectItem>
                <SelectItem value="urgent">{t("priorities.urgent")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}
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

      {/* Main 2-column Case Workspace */}
      <div className="grid gap-6 lg:grid-cols-12 items-start">
        {/* Left: Evidence, Order Context & History */}
        <div className="lg:col-span-7 space-y-5">
          {/* Claim Summary & Financial Agreement */}
          <Card className="border-border/80">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <FileText className="size-4 text-primary" aria-hidden="true" />
                <span>{t("detail.claimSummaryTitle")}</span>
              </CardTitle>
              <CardDescription className="text-xs">
                {t("detail.claimNotProvenNotice")}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div className="rounded-lg border border-border/70 bg-muted/25 p-3 leading-relaxed whitespace-pre-line">
                {dispute.summary}
              </div>
              <div className="grid gap-2.5 sm:grid-cols-3 rounded-lg border border-border/60 p-3">
                <div>
                  <span className="text-[11px] text-muted-foreground block">
                    {t("detail.orderStatusLabel")}
                  </span>
                  <span className="font-semibold text-foreground">
                    {order.status}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-muted-foreground block">
                    {t("detail.financialAgreementLabel")}
                  </span>
                  <span className="font-semibold font-numeric text-foreground">
                    {order.agreementIsFree
                      ? t("detail.freeAgreement")
                      : order.agreedAmount !== null
                        ? `${order.agreedAmount} ${order.agreedCurrency ?? ""}`
                        : "—"}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-muted-foreground block">
                    {t("detail.reviewerLabel")}
                  </span>
                  <span className="font-semibold text-foreground">
                    {dispute.assignedAdminName || t("disputes.unassigned")}
                  </span>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Payment Receipts & Delivery Versions */}
          <div className="grid gap-4 sm:grid-cols-2">
            <Card className="border-border/80">
              <CardHeader className="pb-2.5">
                <CardTitle className="text-xs font-semibold flex items-center gap-1.5">
                  <Receipt className="size-3.5 text-primary" aria-hidden="true" />
                  <span>
                    {t("detail.paymentReceiptsTitle")} ({detail.paymentReceipts.length})
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                {detail.paymentReceipts.length === 0 ? (
                  <p className="text-muted-foreground">{t("detail.noneRecorded")}</p>
                ) : (
                  detail.paymentReceipts.map((r) => (
                    <div
                      key={r.id}
                      className="rounded-md border border-border/60 p-2 space-y-0.5"
                    >
                      <div className="flex justify-between font-numeric font-semibold">
                        <span>
                          {r.transferredAmount} {r.currencyCode}
                        </span>
                        <Badge variant="outline" className="text-[10px]">
                          {r.status}
                        </Badge>
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        {r.transferChannelName}
                        {r.transferReference ? ` · ${r.transferReference}` : ""}
                      </p>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            <Card className="border-border/80">
              <CardHeader className="pb-2.5">
                <CardTitle className="text-xs font-semibold flex items-center gap-1.5">
                  <PackageCheck className="size-3.5 text-primary" aria-hidden="true" />
                  <span>
                    {t("detail.deliveriesTitle")} ({detail.deliveries.length})
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                {detail.deliveries.length === 0 ? (
                  <p className="text-muted-foreground">{t("detail.noneRecorded")}</p>
                ) : (
                  detail.deliveries.map((dl) => (
                    <div
                      key={dl.id}
                      className="rounded-md border border-border/60 p-2 space-y-0.5"
                    >
                      <div className="flex justify-between font-semibold">
                        <span>v{dl.versionNumber}</span>
                        <Badge variant="outline" className="text-[10px]">
                          {dl.reviewStatus}
                        </Badge>
                      </div>
                      {dl.summary && (
                        <p className="text-[11px] text-muted-foreground line-clamp-2">
                          {dl.summary}
                        </p>
                      )}
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>

          {/* Private Case Evidence */}
          <Card className="border-border/80">
            <CardHeader className="pb-2.5">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <Lock className="size-4 text-primary" aria-hidden="true" />
                <span>
                  {t("detail.privateEvidenceTitle")} ({detail.evidence.length})
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {detail.evidence.length === 0 ? (
                <p className="text-muted-foreground">{t("detail.noneRecorded")}</p>
              ) : (
                detail.evidence.map((ev) => (
                  <div
                    key={ev.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/65 p-2.5"
                  >
                    <div>
                      <p className="font-medium text-foreground">{ev.fileName}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {ev.uploaderName || ev.uploaderRole} ·{" "}
                        {formatDate(ev.createdAt, locale)}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void handleDownloadEvidence(ev.id)}
                      className="h-7 gap-1 text-xs"
                    >
                      <Download className="size-3" aria-hidden="true" />
                      <span>{t("detail.downloadEvidence")}</span>
                    </Button>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          {/* Authorized Relevant Communication Evidence (Under Dispute/Evidence Hold Only) */}
          <Card className="border-border/80">
            <CardHeader className="pb-2.5">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <MessageSquare className="size-4 text-primary" aria-hidden="true" />
                <span>
                  {t("detail.commEvidenceTitle")} (
                  {detail.communicationEvidence.length})
                </span>
              </CardTitle>
              <CardDescription className="text-xs">
                {t("detail.commEvidenceScopeNotice")}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-xs max-h-72 overflow-y-auto">
              {detail.communicationEvidence.length === 0 ? (
                <p className="text-muted-foreground">{t("detail.noneRecorded")}</p>
              ) : (
                detail.communicationEvidence.map((m) => (
                  <div
                    key={m.id}
                    className="rounded-md border border-border/60 bg-background/60 p-2.5 space-y-1"
                  >
                    <div className="flex justify-between text-[11px] text-muted-foreground">
                      <span className="font-semibold text-foreground">
                        {m.senderName || m.senderRole} ({m.senderRole})
                      </span>
                      <span>{formatDate(m.createdAt, locale)}</span>
                    </div>
                    <p className="whitespace-pre-line break-words text-foreground/90">
                      {m.body}
                    </p>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          {/* Participant Responses & Immutable Decision Log */}
          <Card className="border-border/80">
            <CardHeader className="pb-2.5">
              <CardTitle className="text-sm font-semibold">
                {t("detail.participantEntriesTitle")}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {publicEntries.length === 0 ? (
                <p className="text-muted-foreground">{t("detail.noneRecorded")}</p>
              ) : (
                publicEntries.map((entry) => (
                  <div
                    key={entry.id}
                    className="rounded-md border border-border/60 p-2.5 space-y-1"
                  >
                    <div className="flex flex-wrap justify-between gap-1 text-[11px] text-muted-foreground">
                      <span className="font-semibold text-foreground">
                        {entry.authorName || entry.authorRole} · {entry.entryType}
                      </span>
                      <span>{formatDate(entry.createdAt, locale)}</span>
                    </div>
                    <p className="whitespace-pre-line">{entry.body}</p>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>

        {/* Right: Internal Admin Notes, Case Actions, Resolution & Appeal */}
        <div className="lg:col-span-5 space-y-5">
          {/* Internal Admin Notes (STRICTLY admins_only) */}
          <Card className="border-warning/40 bg-warning-subtle/10">
            <CardHeader className="pb-2.5">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <Lock className="size-4 text-warning" aria-hidden="true" />
                <span>{t("detail.internalNotesTitle")}</span>
              </CardTitle>
              <CardDescription className="text-xs">
                {t("detail.internalNotesDesc")}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              {internalNotes.length > 0 && (
                <div className="space-y-2">
                  {internalNotes.map((n) => (
                    <div
                      key={n.id}
                      className="rounded-md border border-warning/35 bg-background/80 p-2.5 space-y-1"
                    >
                      <div className="flex justify-between text-[11px] text-muted-foreground">
                        <span className="font-semibold text-foreground">
                          {n.authorName || "Admin"}
                        </span>
                        <span>{formatDate(n.createdAt, locale)}</span>
                      </div>
                      <p className="whitespace-pre-line">{n.body}</p>
                    </div>
                  ))}
                </div>
              )}

              {canManage && (
                <div className="space-y-2">
                  <Textarea
                    rows={2}
                    value={internalNote}
                    onChange={(e) => setInternalNote(e.target.value)}
                    placeholder={t("detail.internalNotePlaceholder")}
                    disabled={isBusy}
                    className="text-xs"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={isBusy || internalNote.trim().length < 5}
                    onClick={() =>
                      void runManage("add_internal_note", {
                        note: internalNote.trim(),
                      })
                    }
                  >
                    {t("detail.addInternalNoteButton")}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Request Additional Evidence (`disputes:manage`) */}
          {canManage && isCaseOpen && (
            <Card className="border-border/80">
              <CardHeader className="pb-2.5">
                <CardTitle className="text-sm font-semibold">
                  {t("detail.requestEvidenceTitle")}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                <Textarea
                  rows={2}
                  value={evidenceRequestNote}
                  onChange={(e) => setEvidenceRequestNote(e.target.value)}
                  placeholder={t("detail.requestEvidencePlaceholder")}
                  disabled={isBusy}
                  className="text-xs"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isBusy || evidenceRequestNote.trim().length < 5}
                  onClick={() =>
                    void runManage("request_evidence", {
                      note: evidenceRequestNote.trim(),
                    })
                  }
                >
                  {t("detail.requestEvidenceButton")}
                </Button>
              </CardContent>
            </Card>
          )}

          {/* Resolution Decision Form (`disputes:resolve`) */}
          {canResolve && isCaseOpen && (
            <Card className="border-primary/40">
              <CardHeader className="pb-2.5">
                <CardTitle className="text-sm font-semibold flex items-center gap-2">
                  <Scale className="size-4 text-primary" aria-hidden="true" />
                  <span>{t("detail.resolveTitle")}</span>
                </CardTitle>
                <CardDescription className="text-xs leading-relaxed">
                  {t("detail.localTransferDisclaimer")}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleResolve} className="space-y-3 text-xs">
                  <div className="space-y-1">
                    <Label className="text-xs">{t("detail.outcomeLabel")}</Label>
                    <Select
                      value={outcome}
                      onValueChange={(v) =>
                        setOutcome(v as DisputeResolutionOutcome)
                      }
                      disabled={isBusy}
                    >
                      <SelectTrigger className="text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="restore_transaction">{t("outcomes.restore_transaction")}</SelectItem>
                        <SelectItem value="return_for_revision">{t("outcomes.return_for_revision")}</SelectItem>
                        <SelectItem value="dismiss_dispute">{t("outcomes.dismiss_dispute")}</SelectItem>
                        <SelectItem value="admin_cancel_order">{t("outcomes.admin_cancel_order")}</SelectItem>
                        <SelectItem value="record_confirmed_settlement">{t("outcomes.record_confirmed_settlement")}</SelectItem>
                        <SelectItem value="refer_trust_safety">{t("outcomes.refer_trust_safety")}</SelectItem>
                        <SelectItem value="exceptional_complete_order">{t("outcomes.exceptional_complete_order")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">{t("detail.findingsLabel")}</Label>
                    <Textarea
                      rows={3}
                      minLength={10}
                      required
                      value={findingsSummary}
                      onChange={(e) => setFindingsSummary(e.target.value)}
                      placeholder={t("detail.findingsPlaceholder")}
                      disabled={isBusy}
                      className="text-xs"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">
                      {t("detail.participantReasonLabel")}
                    </Label>
                    <Textarea
                      rows={3}
                      minLength={10}
                      required
                      value={participantVisibleReason}
                      onChange={(e) =>
                        setParticipantVisibleReason(e.target.value)
                      }
                      placeholder={t("detail.participantReasonPlaceholder")}
                      disabled={isBusy}
                      className="text-xs"
                    />
                  </div>

                  <label className="inline-flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={keepEvidenceHold}
                      onChange={(e) => setKeepEvidenceHold(e.target.checked)}
                    />
                    <span>{t("detail.keepEvidenceHoldLabel")}</span>
                  </label>

                  <Button
                    type="submit"
                    size="sm"
                    disabled={isBusy}
                    className="w-full"
                    data-resolve-dispute-submit="true"
                  >
                    {t("detail.resolveSubmitButton")}
                  </Button>
                </form>
              </CardContent>
            </Card>
          )}

          {/* Appeal Review Decision Form (`disputes:resolve`) */}
          {canResolve && isAppealPending && (
            <Card className="border-destructive/45 bg-destructive-subtle/15">
              <CardHeader className="pb-2.5">
                <CardTitle className="text-sm font-semibold flex items-center gap-2">
                  <ShieldAlert className="size-4 text-destructive" aria-hidden="true" />
                  <span>{t("detail.appealReviewTitle")}</span>
                </CardTitle>
                <CardDescription className="text-xs">
                  {dispute.appealReason}
                </CardDescription>
              </CardHeader>
              <CardContent>
                {isSameAsOriginalResolver && (
                  <Alert variant="destructive" className="mb-3">
                    <AlertCircle className="size-4" aria-hidden="true" />
                    <AlertDescription className="text-xs">
                      {t("errors.appealDifferentReviewerRequired")}
                    </AlertDescription>
                  </Alert>
                )}

                <form
                  onSubmit={handleAppealDecision}
                  className="space-y-3 text-xs"
                >
                  <Select
                    value={appealDecision}
                    onValueChange={(v) =>
                      setAppealDecision(v as "upheld" | "overturned")
                    }
                    disabled={isBusy}
                  >
                    <SelectTrigger className="text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="upheld">{t("detail.appealUphold")}</SelectItem>
                      <SelectItem value="overturned">{t("detail.appealOverturn")}</SelectItem>
                    </SelectContent>
                  </Select>
                  <Textarea
                    rows={3}
                    minLength={10}
                    required
                    value={appealDecisionNote}
                    onChange={(e) => setAppealDecisionNote(e.target.value)}
                    placeholder={t("detail.appealNotePlaceholder")}
                    disabled={isBusy}
                    className="text-xs"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    disabled={isBusy || isSameAsOriginalResolver}
                    className="w-full"
                  >
                    {t("detail.appealSubmitButton")}
                  </Button>
                </form>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
