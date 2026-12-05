"use client";

import * as React from "react";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileUp,
  HelpCircle,
  LifeBuoy,
  Lock,
  MessageSquarePlus,
  RotateCcw,
  Scale,
  ShieldAlert,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
import { formatProfileDate } from "@/features/users/utils";
import { logFrontendError, resolveUserFacingErrorMessage } from "@/lib/errors";
import { useRouter } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import type {
  DisputeReasonCategory,
  RequestDisputeItem,
  RequestDisputesData,
} from "@/types/dispute";
import type { RequestStatus } from "@/types/request-status";
import {
  getDisputeEvidenceSignedUrlAction,
  openRequestDisputeAction,
  requestDisputeAppealAction,
  submitDisputeResponseAction,
  uploadDisputeEvidenceAction,
} from "../actions";
import {
  ACTIVE_DISPUTE_STATUSES,
  CLOSED_APPEALABLE_DISPUTE_STATUSES,
  DISPUTE_MIN_APPEAL_LENGTH,
  DISPUTE_MIN_RESPONSE_LENGTH,
  DISPUTE_MIN_SUMMARY_LENGTH,
  DISPUTE_REASON_CATEGORIES,
} from "../constants";

export interface RequestDisputeBannerProps {
  requestId: string;
  requestStatus: RequestStatus;
  initialData?: RequestDisputesData | null;
  hasActiveDispute?: boolean;
  evidencePreservationHold?: boolean;
  standalone?: boolean;
  locale?: Locale;
  onDisputesChanged?: (nextData: RequestDisputesData) => void;
}

const DISPUTE_ELIGIBLE_STATUSES: ReadonlySet<RequestStatus> = new Set([
  "accepted",
  "in_progress",
  "delivered",
  "revision_requested",
  "completed",
  "cancelled",
]);

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function RequestDisputeBanner({
  requestId,
  requestStatus,
  initialData,
  hasActiveDispute: propHasActiveDispute,
  evidencePreservationHold: propEvidenceHold,
  standalone = false,
  locale = "ar",
  onDisputesChanged,
}: RequestDisputeBannerProps) {
  const tReq = useTranslations("Requests");
  const router = useRouter();

  const [data, setData] = React.useState<RequestDisputesData>(() => ({
    requestId,
    hasActiveDispute:
      initialData?.hasActiveDispute ?? Boolean(propHasActiveDispute),
    evidencePreservationHold:
      initialData?.evidencePreservationHold ?? Boolean(propEvidenceHold),
    activeDisputeId: initialData?.activeDisputeId ?? null,
    disputes: initialData?.disputes ?? [],
  }));

  React.useEffect(() => {
    setData({
      requestId,
      hasActiveDispute:
        initialData?.hasActiveDispute ?? Boolean(propHasActiveDispute),
      evidencePreservationHold:
        initialData?.evidencePreservationHold ?? Boolean(propEvidenceHold),
      activeDisputeId: initialData?.activeDisputeId ?? null,
      disputes: initialData?.disputes ?? [],
    });
  }, [initialData, propEvidenceHold, propHasActiveDispute, requestId]);

  const [isFormOpen, setIsFormOpen] = React.useState(standalone);
  const [showGuide, setShowGuide] = React.useState(false);
  const [reasonCategory, setReasonCategory] =
    React.useState<DisputeReasonCategory>("non_delivery");
  const [summary, setSummary] = React.useState("");
  const [responseText, setResponseText] = React.useState("");
  const [evidenceFile, setEvidenceFile] = React.useState<File | null>(null);
  const [evidenceDescription, setEvidenceDescription] = React.useState("");
  const [appealTargetId, setAppealTargetId] = React.useState<string | null>(
    null,
  );
  const [appealReason, setAppealReason] = React.useState("");
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [successMessage, setSuccessMessage] = React.useState<string | null>(
    null,
  );

  const activeDispute = data.disputes.find((d) =>
    ACTIVE_DISPUTE_STATUSES.has(d.status),
  );
  const closedDisputes = data.disputes.filter(
    (d) => !ACTIVE_DISPUTE_STATUSES.has(d.status),
  );

  const canOpenDispute =
    DISPUTE_ELIGIBLE_STATUSES.has(requestStatus) &&
    !data.hasActiveDispute &&
    !activeDispute;

  const shouldRender =
    data.hasActiveDispute ||
    data.evidencePreservationHold ||
    data.disputes.length > 0 ||
    canOpenDispute;

  if (!shouldRender) {
    return null;
  }

  const updateAndNotify = (next: RequestDisputesData, message: string) => {
    setData(next);
    setSuccessMessage(message);
    onDisputesChanged?.(next);
    router.refresh();
  };

  const handleOpenDispute = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isSubmitting) return;
    setErrorMessage(null);
    setSuccessMessage(null);

    if (summary.trim().length < DISPUTE_MIN_SUMMARY_LENGTH) {
      setErrorMessage(tReq("dispute.feedback.summaryRequired"));
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await openRequestDisputeAction(
        {
          requestId,
          reasonCategory,
          summary: summary.trim(),
        },
        locale,
      );

      if (!result.success) {
        setErrorMessage(
          resolveUserFacingErrorMessage(result.error, locale, {
            domainMessage: result.error.message,
          }),
        );
        return;
      }

      setSummary("");
      setIsFormOpen(false);
      updateAndNotify(result.data, tReq("dispute.feedback.openedSuccess"));
    } catch (err) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "RequestDisputeBanner.openDispute",
      });
      setErrorMessage(resolveUserFacingErrorMessage(err, locale));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitResponse = async (
    event: React.FormEvent,
    disputeId: string,
  ) => {
    event.preventDefault();
    if (isSubmitting) return;
    setErrorMessage(null);
    setSuccessMessage(null);

    if (responseText.trim().length < DISPUTE_MIN_RESPONSE_LENGTH) {
      setErrorMessage(tReq("dispute.feedback.responseRequired"));
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await submitDisputeResponseAction(
        { disputeId, requestId, message: responseText.trim() },
        locale,
      );
      if (!result.success) {
        setErrorMessage(result.error.message);
        return;
      }
      setResponseText("");
      updateAndNotify(result.data, tReq("dispute.feedback.responseSuccess"));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUploadEvidence = async (
    event: React.FormEvent,
    disputeId: string,
  ) => {
    event.preventDefault();
    if (isSubmitting || !evidenceFile) return;
    setErrorMessage(null);
    setSuccessMessage(null);

    setIsSubmitting(true);
    try {
      const fd = new FormData();
      fd.set("disputeId", disputeId);
      fd.set("requestId", requestId);
      fd.set("description", evidenceDescription.trim());
      fd.set("file", evidenceFile);

      const result = await uploadDisputeEvidenceAction(fd, locale);
      if (!result.success) {
        setErrorMessage(result.error.message);
        return;
      }
      setEvidenceFile(null);
      setEvidenceDescription("");
      updateAndNotify(
        result.data,
        tReq("dispute.feedback.evidenceUploadedSuccess"),
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDownloadEvidence = async (evidenceId: string) => {
    setErrorMessage(null);
    const result = await getDisputeEvidenceSignedUrlAction(evidenceId, locale);
    if (!result.success) {
      setErrorMessage(result.error.message);
      return;
    }
    window.open(result.data.signedUrl, "_blank", "noopener,noreferrer");
  };

  const handleSubmitAppeal = async (
    event: React.FormEvent,
    dispute: RequestDisputeItem,
  ) => {
    event.preventDefault();
    if (isSubmitting) return;
    setErrorMessage(null);
    setSuccessMessage(null);

    if (appealReason.trim().length < DISPUTE_MIN_APPEAL_LENGTH) {
      setErrorMessage(tReq("dispute.feedback.appealReasonRequired"));
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await requestDisputeAppealAction(
        {
          disputeId: dispute.id,
          requestId,
          appealReason: appealReason.trim(),
        },
        locale,
      );
      if (!result.success) {
        setErrorMessage(result.error.message);
        return;
      }
      setAppealReason("");
      setAppealTargetId(null);
      updateAndNotify(result.data, tReq("dispute.feedback.appealSubmittedSuccess"));
    } finally {
      setIsSubmitting(false);
    }
  };

  const isAppealEligible = (d: RequestDisputeItem): boolean => {
    if (!CLOSED_APPEALABLE_DISPUTE_STATUSES.has(d.status)) return false;
    if (d.appealStatus !== "none") return false;
    if (!d.appealEligibleUntil) return false;
    return Date.now() <= Date.parse(d.appealEligibleUntil);
  };

  return (
    <Card
      id="request-dispute-section"
      data-request-dispute-section="true"
      className={
        data.hasActiveDispute || activeDispute
          ? "scroll-mt-24 border-destructive/45 bg-destructive-subtle/30 shadow-2xs"
          : data.evidencePreservationHold
            ? "scroll-mt-24 border-warning/45 bg-warning-subtle/30 shadow-2xs"
            : "scroll-mt-24 border-border/80 bg-surface shadow-2xs"
      }
    >
      <CardContent className="p-4 sm:p-5 space-y-3.5">
        {errorMessage && (
          <Alert variant="destructive">
            <AlertCircle className="size-4" aria-hidden="true" />
            <AlertDescription className="text-xs">{errorMessage}</AlertDescription>
          </Alert>
        )}

        {successMessage && (
          <Alert variant="success">
            <CheckCircle2 className="size-4" aria-hidden="true" />
            <AlertDescription className="text-xs">{successMessage}</AlertDescription>
          </Alert>
        )}

        {/* Active / Appealed Dispute Case Workspace */}
        {(data.hasActiveDispute || activeDispute) && (
          <div data-active-dispute-hold="true" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-destructive-subtle-foreground">
                <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
                <span className="text-sm font-bold">
                  {tReq("dispute.activeHoldTitle")}
                </span>
                {activeDispute && (
                  <Badge variant="outline" className="font-mono text-[11px]">
                    {activeDispute.caseNumber}
                  </Badge>
                )}
              </div>
              <Badge variant="destructive" className="text-[11px]">
                {activeDispute
                  ? tReq(`dispute.statuses.${activeDispute.status}`)
                  : tReq("dispute.statusBadgeOpen")}
              </Badge>
            </div>

            <p className="text-xs leading-relaxed text-foreground/90">
              {tReq("dispute.activeHoldDesc")}
            </p>

            {activeDispute && (
              <div className="space-y-3 rounded-lg border border-destructive/30 bg-card/85 p-3.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Badge variant="outline" className="text-[11px]">
                    {tReq(`dispute.categories.${activeDispute.reasonCategory}`)}
                  </Badge>
                  <span className="text-[11px] text-muted-foreground">
                    {formatProfileDate(activeDispute.createdAt, locale)}
                  </span>
                </div>

                <p className="leading-relaxed text-foreground whitespace-pre-line break-words">
                  {activeDispute.summary}
                </p>

                {/* Participant-visible timeline entries */}
                {(activeDispute.entries?.length ?? 0) > 0 && (
                  <div className="space-y-2 border-t border-border/60 pt-2.5">
                    <span className="font-semibold text-foreground block">
                      {tReq("dispute.caseTimelineTitle")}
                    </span>
                    <ul className="space-y-1.5">
                      {(activeDispute.entries ?? []).map((entry) => (
                        <li
                          key={entry.id}
                          className="rounded-md border border-border/60 bg-background/70 p-2.5 space-y-1"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-muted-foreground">
                            <span className="font-medium text-foreground">
                              {entry.authorName ||
                                tReq(`dispute.roles.${entry.authorRole}`)}
                            </span>
                            <span>
                              {formatProfileDate(entry.createdAt, locale)}
                            </span>
                          </div>
                          <p className="leading-relaxed text-foreground/90 whitespace-pre-line break-words">
                            {entry.body}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Attached private evidence list */}
                {(activeDispute.evidence?.length ?? 0) > 0 && (
                  <div className="space-y-1.5 border-t border-border/60 pt-2.5">
                    <span className="font-semibold text-foreground block">
                      {tReq("dispute.evidenceListTitle")}
                    </span>
                    <ul className="space-y-1.5">
                      {(activeDispute.evidence ?? []).map((ev) => (
                        <li
                          key={ev.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/60 bg-background/60 px-2.5 py-2"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-medium text-foreground">
                              {ev.fileName}
                            </p>
                            <p className="text-[11px] text-muted-foreground font-numeric">
                              {formatFileSize(ev.fileSize)}
                              {ev.description ? ` — ${ev.description}` : ""}
                            </p>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => void handleDownloadEvidence(ev.id)}
                            className="gap-1 text-[11px] h-7"
                          >
                            <Download className="size-3" aria-hidden="true" />
                            <span>{tReq("dispute.downloadEvidence")}</span>
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Add Participant Response */}
                <form
                  onSubmit={(e) => void handleSubmitResponse(e, activeDispute.id)}
                  className="space-y-2 border-t border-border/60 pt-2.5"
                >
                  <Label
                    htmlFor="dispute-response-input"
                    className="text-xs font-medium"
                  >
                    {tReq("dispute.addResponseLabel")}
                  </Label>
                  <Textarea
                    id="dispute-response-input"
                    rows={2}
                    maxLength={2000}
                    disabled={isSubmitting}
                    value={responseText}
                    onChange={(e) => setResponseText(e.target.value)}
                    placeholder={tReq("dispute.addResponsePlaceholder")}
                    className="text-xs"
                  />
                  <div className="flex justify-end">
                    <Button
                      type="submit"
                      size="sm"
                      variant="outline"
                      disabled={isSubmitting}
                      className="gap-1.5 text-xs"
                    >
                      <MessageSquarePlus className="size-3.5" aria-hidden="true" />
                      <span>{tReq("dispute.submitResponseButton")}</span>
                    </Button>
                  </div>
                </form>

                {/* Attach Additional Private Evidence */}
                <form
                  onSubmit={(e) => void handleUploadEvidence(e, activeDispute.id)}
                  className="space-y-2 border-t border-border/60 pt-2.5"
                >
                  <Label
                    htmlFor="dispute-evidence-file"
                    className="text-xs font-medium"
                  >
                    {tReq("dispute.attachEvidenceLabel")}
                  </Label>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Input
                      id="dispute-evidence-file"
                      type="file"
                      accept="image/jpeg,image/png,image/webp,application/pdf,text/plain"
                      disabled={isSubmitting}
                      onChange={(e) =>
                        setEvidenceFile(e.target.files?.[0] ?? null)
                      }
                      className="text-xs"
                    />
                    <Input
                      type="text"
                      maxLength={300}
                      disabled={isSubmitting}
                      value={evidenceDescription}
                      onChange={(e) => setEvidenceDescription(e.target.value)}
                      placeholder={tReq("dispute.evidenceDescPlaceholder")}
                      className="text-xs"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-muted-foreground">
                      {tReq("dispute.evidenceFormatHint")}
                    </span>
                    <Button
                      type="submit"
                      size="sm"
                      variant="outline"
                      disabled={isSubmitting || !evidenceFile}
                      className="gap-1.5 text-xs"
                    >
                      <FileUp className="size-3.5" aria-hidden="true" />
                      <span>{tReq("dispute.uploadEvidenceButton")}</span>
                    </Button>
                  </div>
                </form>
              </div>
            )}
          </div>
        )}

        {/* Evidence-Preservation Hold Notice */}
        {!data.hasActiveDispute &&
          !activeDispute &&
          data.evidencePreservationHold && (
            <div
              data-evidence-preservation-hold="true"
              className="flex items-start gap-2.5 text-xs leading-relaxed text-foreground"
            >
              <Lock
                className="mt-0.5 size-4 shrink-0 text-warning-subtle-foreground"
                aria-hidden="true"
              />
              <div className="space-y-0.5">
                <p className="font-semibold text-warning-subtle-foreground">
                  {tReq("dispute.evidenceHoldOnlyTitle")}
                </p>
                <p className="text-muted-foreground">
                  {tReq("dispute.evidenceHoldOnlyDesc")}
                </p>
              </div>
            </div>
          )}

        {/* Closed Dispute History & Appeal Option */}
        {closedDisputes.length > 0 && (
          <div className="space-y-2.5">
            {closedDisputes.map((d) => {
              const canAppeal = isAppealEligible(d);
              return (
                <div
                  key={d.id}
                  className="rounded-lg border border-border/75 bg-background/70 p-3 text-xs space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Scale className="size-3.5 text-primary" aria-hidden="true" />
                      <span className="font-mono font-semibold text-foreground">
                        {d.caseNumber}
                      </span>
                      <Badge variant="secondary" className="text-[11px]">
                        {tReq(`dispute.statuses.${d.status}`)}
                      </Badge>
                    </div>
                    {d.resolvedAt && (
                      <span className="text-[11px] text-muted-foreground">
                        {formatProfileDate(d.resolvedAt, locale)}
                      </span>
                    )}
                  </div>

                  {d.participantVisibleReason && (
                    <p className="leading-relaxed text-foreground/90 whitespace-pre-line">
                      {d.participantVisibleReason}
                    </p>
                  )}

                  {d.appealStatus && d.appealStatus !== "none" && (
                    <div className="rounded-md border border-info/35 bg-info-subtle/25 p-2 text-[11px] space-y-1">
                      <span className="font-semibold text-foreground">
                        {tReq(`dispute.appealStatuses.${d.appealStatus}`)}
                      </span>
                      {d.appealDecisionNote && (
                        <p className="text-muted-foreground">
                          {d.appealDecisionNote}
                        </p>
                      )}
                    </div>
                  )}

                  {canAppeal && appealTargetId !== d.id && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className="text-[11px] text-muted-foreground">
                        {tReq("dispute.appealEligibleHint")}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setAppealTargetId(d.id)}
                        className="gap-1.5 text-xs h-8"
                      >
                        <RotateCcw className="size-3.5" aria-hidden="true" />
                        <span>{tReq("dispute.requestAppealButton")}</span>
                      </Button>
                    </div>
                  )}

                  {canAppeal && appealTargetId === d.id && (
                    <form
                      onSubmit={(e) => void handleSubmitAppeal(e, d)}
                      className="space-y-2 border-t border-border/60 pt-2"
                    >
                      <Label
                        htmlFor={`appeal-reason-${d.id}`}
                        className="text-xs font-medium"
                      >
                        {tReq("dispute.appealReasonLabel")}
                      </Label>
                      <Textarea
                        id={`appeal-reason-${d.id}`}
                        rows={3}
                        maxLength={2000}
                        disabled={isSubmitting}
                        value={appealReason}
                        onChange={(e) => setAppealReason(e.target.value)}
                        placeholder={tReq("dispute.appealReasonPlaceholder")}
                        className="text-xs"
                      />
                      <div className="flex justify-end gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={isSubmitting}
                          onClick={() => setAppealTargetId(null)}
                        >
                          {tReq("dispute.cancelButton")}
                        </Button>
                        <Button
                          type="submit"
                          size="sm"
                          disabled={isSubmitting}
                        >
                          {tReq("dispute.submitAppealButton")}
                        </Button>
                      </div>
                    </form>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Contextual, Non-Intrusive Dispute Trigger ("لدي مشكلة في الطلب") */}
        {canOpenDispute && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <LifeBuoy className="size-4 text-primary shrink-0" aria-hidden="true" />
                <span>{tReq("dispute.contextualPrompt")}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowGuide((prev) => !prev)}
                  className="gap-1 text-xs text-muted-foreground h-8"
                >
                  <HelpCircle className="size-3.5" aria-hidden="true" />
                  <span>{tReq("dispute.guideToggle")}</span>
                </Button>
                {!isFormOpen && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setErrorMessage(null);
                      setIsFormOpen(true);
                    }}
                    className="gap-1.5 text-xs h-8"
                    data-open-dispute-trigger="true"
                  >
                    <Scale className="size-3.5" aria-hidden="true" />
                    <span>{tReq("dispute.openTriggerButton")}</span>
                  </Button>
                )}
              </div>
            </div>

            {showGuide && (
              <div className="rounded-lg border border-border/75 bg-muted/30 p-3 text-xs leading-relaxed text-muted-foreground space-y-1.5">
                <p className="font-semibold text-foreground">
                  {tReq("dispute.guideTitle")}
                </p>
                <ul className="list-disc ps-4 space-y-1">
                  <li>{tReq("dispute.guideWhen")}</li>
                  <li>{tReq("dispute.guideEvidence")}</li>
                  <li>{tReq("dispute.guideNext")}</li>
                  <li>{tReq("dispute.guideNoAutoPenalty")}</li>
                </ul>
              </div>
            )}

            {isFormOpen && (
              <form
                onSubmit={handleOpenDispute}
                className="space-y-3 rounded-lg border border-border/80 bg-background/70 p-3.5"
                data-open-dispute-form="true"
              >
                <div className="space-y-1.5">
                  <Label htmlFor="dispute-category" className="text-xs font-medium">
                    {tReq("dispute.categoryLabel")}
                  </Label>
                  <Select
                    value={reasonCategory}
                    onValueChange={(v) =>
                      setReasonCategory(v as DisputeReasonCategory)
                    }
                    disabled={isSubmitting}
                  >
                    <SelectTrigger id="dispute-category" className="text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {DISPUTE_REASON_CATEGORIES.map((cat) => (
                        <SelectItem key={cat} value={cat} className="text-xs">
                          {tReq(`dispute.categories.${cat}`)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-[11px] text-muted-foreground">
                    {tReq("dispute.categoryDisclaimer")}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="dispute-summary" className="text-xs font-medium">
                    {tReq("dispute.summaryLabel")}
                  </Label>
                  <Textarea
                    id="dispute-summary"
                    rows={3}
                    minLength={DISPUTE_MIN_SUMMARY_LENGTH}
                    maxLength={2000}
                    required
                    disabled={isSubmitting}
                    value={summary}
                    onChange={(e) => setSummary(e.target.value)}
                    placeholder={tReq("dispute.summaryPlaceholder")}
                    className="text-xs"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={isSubmitting}
                    onClick={() => setIsFormOpen(false)}
                  >
                    {tReq("dispute.cancelButton")}
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    variant="destructive"
                    disabled={isSubmitting}
                    data-submit-dispute-button="true"
                  >
                    {tReq("dispute.submitButton")}
                  </Button>
                </div>
              </form>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
