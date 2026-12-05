"use client";

import * as React from "react";
import {
  AlertCircle,
  ArrowRightLeft,
  CheckCircle2,
  Download,
  FileText,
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

import {
  FileAttachmentField,
  type FileUploadStatus,
} from "@/components/shared/file-attachment-field";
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
  DisputeStatus,
  RequestDisputeItem,
  RequestDisputesData,
} from "@/types/dispute";
import type { RequestActorRole, RequestStatus } from "@/types/request-status";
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
import {
  ALLOWED_DISPUTE_EVIDENCE_MIMES,
  DISPUTE_EVIDENCE_MAX_BYTES,
  isAllowedDisputeEvidenceMime,
} from "../evidence-security";

export interface RequestDisputeBannerProps {
  requestId: string;
  requestStatus: RequestStatus;
  role?: RequestActorRole;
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

const DANGEROUS_CLIENT_EXTENSION =
  /\.(exe|bat|cmd|com|msi|scr|js|mjs|cjs|ts|html|htm|xhtml|svg|xml|php|phtml|sh|bash|ps1|vbs|jar|dll|so|dylib)(\.|$)/i;

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatCaseNumber(dispute: Pick<RequestDisputeItem, "id" | "caseNumber">): string {
  if (dispute.caseNumber && dispute.caseNumber.trim().length > 0) {
    return dispute.caseNumber;
  }
  return `#${dispute.id.slice(0, 8).toUpperCase()}`;
}

function getActiveDisputeNextActionKey(
  status: DisputeStatus,
):
  | "dispute.nextActions.awaitingEvidence"
  | "dispute.nextActions.awaitingResponse"
  | "dispute.nextActions.appealed"
  | "dispute.nextActions.underReview" {
  switch (status) {
    case "awaiting_evidence":
      return "dispute.nextActions.awaitingEvidence";
    case "awaiting_response":
      return "dispute.nextActions.awaitingResponse";
    case "appealed":
      return "dispute.nextActions.appealed";
    default:
      return "dispute.nextActions.underReview";
  }
}

type ActiveMutationKind = "open" | "response" | "evidence" | "appeal" | null;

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

  // Evidence upload state using shared FileAttachmentField
  const [evidenceFile, setEvidenceFile] = React.useState<File | null>(null);
  const [evidencePreviewUrl, setEvidencePreviewUrl] = React.useState<
    string | null
  >(null);
  const [evidenceUploadStatus, setEvidenceUploadStatus] =
    React.useState<FileUploadStatus>("idle");
  const [evidenceUploadError, setEvidenceUploadError] = React.useState<
    string | null
  >(null);
  const [evidenceDescription, setEvidenceDescription] = React.useState("");
  const evidenceFileInputRef = React.useRef<HTMLInputElement | null>(null);

  const [appealTargetId, setAppealTargetId] = React.useState<string | null>(
    null,
  );
  const [appealReason, setAppealReason] = React.useState("");

  // Duplicate submission guards & granular loading states
  const submitLockRef = React.useRef(false);
  const [activeAction, setActiveAction] =
    React.useState<ActiveMutationKind>(null);
  const [downloadingEvidenceId, setDownloadingEvidenceId] = React.useState<
    string | null
  >(null);

  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [successMessage, setSuccessMessage] = React.useState<string | null>(
    null,
  );

  const isSubmitting = activeAction !== null;

  // Manage local object URL lifecycle for image & PDF evidence preview
  React.useEffect(() => {
    if (!evidenceFile) {
      setEvidencePreviewUrl(null);
      return;
    }
    const mime = evidenceFile.type.toLowerCase();
    if (mime.startsWith("image/") || mime === "application/pdf") {
      const url = URL.createObjectURL(evidenceFile);
      setEvidencePreviewUrl(url);
      return () => {
        URL.revokeObjectURL(url);
      };
    }
    setEvidencePreviewUrl(null);
  }, [evidenceFile]);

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

  const handleSelectEvidenceFile = (file: File | null) => {
    setErrorMessage(null);
    if (!file) {
      setEvidenceFile(null);
      setEvidenceUploadStatus("idle");
      setEvidenceUploadError(null);
      return;
    }

    const cleanName = file.name.trim();
    if (
      !cleanName ||
      cleanName.includes("..") ||
      cleanName.includes("/") ||
      cleanName.includes("\\") ||
      DANGEROUS_CLIENT_EXTENSION.test(cleanName) ||
      !isAllowedDisputeEvidenceMime(file.type)
    ) {
      const msg = tReq("dispute.feedback.evidenceInvalidError");
      setEvidenceFile(null);
      setEvidenceUploadStatus("error_invalid_type");
      setEvidenceUploadError(msg);
      if (evidenceFileInputRef.current) {
        evidenceFileInputRef.current.value = "";
      }
      return;
    }

    if (file.size <= 0 || file.size > DISPUTE_EVIDENCE_MAX_BYTES) {
      const msg = tReq("dispute.feedback.evidenceInvalidError");
      setEvidenceFile(null);
      setEvidenceUploadStatus("error_too_large");
      setEvidenceUploadError(msg);
      if (evidenceFileInputRef.current) {
        evidenceFileInputRef.current.value = "";
      }
      return;
    }

    setEvidenceFile(file);
    setEvidenceUploadStatus("selected");
    setEvidenceUploadError(null);
  };

  const handleRemoveEvidenceFile = () => {
    setEvidenceFile(null);
    setEvidenceUploadStatus("idle");
    setEvidenceUploadError(null);
    setErrorMessage(null);
    if (evidenceFileInputRef.current) {
      evidenceFileInputRef.current.value = "";
    }
  };

  const handleOpenDispute = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitLockRef.current || isSubmitting) return;
    setErrorMessage(null);
    setSuccessMessage(null);

    if (summary.trim().length < DISPUTE_MIN_SUMMARY_LENGTH) {
      setErrorMessage(tReq("dispute.feedback.summaryRequired"));
      return;
    }

    submitLockRef.current = true;
    setActiveAction("open");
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
            fallback: tReq("dispute.feedback.openFailedError"),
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
      setErrorMessage(
        resolveUserFacingErrorMessage(err, locale, {
          fallback: tReq("dispute.feedback.openFailedError"),
        }),
      );
    } finally {
      submitLockRef.current = false;
      setActiveAction(null);
    }
  };

  const handleSubmitResponse = async (
    event: React.FormEvent,
    disputeId: string,
  ) => {
    event.preventDefault();
    if (submitLockRef.current || isSubmitting) return;
    setErrorMessage(null);
    setSuccessMessage(null);

    if (responseText.trim().length < DISPUTE_MIN_RESPONSE_LENGTH) {
      setErrorMessage(tReq("dispute.feedback.responseRequired"));
      return;
    }

    submitLockRef.current = true;
    setActiveAction("response");
    try {
      const result = await submitDisputeResponseAction(
        { disputeId, requestId, message: responseText.trim() },
        locale,
      );
      if (!result.success) {
        setErrorMessage(
          resolveUserFacingErrorMessage(result.error, locale, {
            domainMessage: result.error.message,
            fallback: tReq("dispute.feedback.responseFailedError"),
          }),
        );
        return;
      }
      setResponseText("");
      updateAndNotify(result.data, tReq("dispute.feedback.responseSuccess"));
    } catch (err) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "RequestDisputeBanner.submitResponse",
      });
      setErrorMessage(
        resolveUserFacingErrorMessage(err, locale, {
          fallback: tReq("dispute.feedback.responseFailedError"),
        }),
      );
    } finally {
      submitLockRef.current = false;
      setActiveAction(null);
    }
  };

  const handleUploadEvidence = async (
    event: React.FormEvent,
    disputeId: string,
  ) => {
    event.preventDefault();
    if (submitLockRef.current || isSubmitting || !evidenceFile) return;
    setErrorMessage(null);
    setSuccessMessage(null);

    submitLockRef.current = true;
    setActiveAction("evidence");
    setEvidenceUploadStatus("uploading");
    setEvidenceUploadError(null);
    try {
      const fd = new FormData();
      fd.set("disputeId", disputeId);
      fd.set("requestId", requestId);
      fd.set("description", evidenceDescription.trim());
      fd.set("file", evidenceFile);

      const result = await uploadDisputeEvidenceAction(fd, locale);
      if (!result.success) {
        const msg = resolveUserFacingErrorMessage(result.error, locale, {
          domainMessage: result.error.message,
          fallback: tReq("dispute.feedback.evidenceUploadFailedError"),
        });
        setErrorMessage(msg);
        setEvidenceUploadStatus("error_upload_failed");
        setEvidenceUploadError(msg);
        return;
      }

      setEvidenceFile(null);
      setEvidenceUploadStatus("idle");
      setEvidenceUploadError(null);
      setEvidenceDescription("");
      if (evidenceFileInputRef.current) {
        evidenceFileInputRef.current.value = "";
      }
      updateAndNotify(
        result.data,
        tReq("dispute.feedback.evidenceUploadedSuccess"),
      );
    } catch (err) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "RequestDisputeBanner.uploadEvidence",
      });
      const msg = resolveUserFacingErrorMessage(err, locale, {
        fallback: tReq("dispute.feedback.evidenceUploadFailedError"),
      });
      setErrorMessage(msg);
      setEvidenceUploadStatus("error_upload_failed");
      setEvidenceUploadError(msg);
    } finally {
      submitLockRef.current = false;
      setActiveAction(null);
    }
  };

  const handleDownloadEvidence = async (evidenceId: string) => {
    if (downloadingEvidenceId) return;
    setErrorMessage(null);
    setDownloadingEvidenceId(evidenceId);
    try {
      const result = await getDisputeEvidenceSignedUrlAction(
        evidenceId,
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
      window.open(result.data.signedUrl, "_blank", "noopener,noreferrer");
    } catch (err) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "RequestDisputeBanner.downloadEvidence",
      });
      setErrorMessage(resolveUserFacingErrorMessage(err, locale));
    } finally {
      setDownloadingEvidenceId(null);
    }
  };

  const handleSubmitAppeal = async (
    event: React.FormEvent,
    dispute: RequestDisputeItem,
  ) => {
    event.preventDefault();
    if (submitLockRef.current || isSubmitting) return;
    setErrorMessage(null);
    setSuccessMessage(null);

    if (appealReason.trim().length < DISPUTE_MIN_APPEAL_LENGTH) {
      setErrorMessage(tReq("dispute.feedback.appealReasonRequired"));
      return;
    }

    submitLockRef.current = true;
    setActiveAction("appeal");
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
        setErrorMessage(
          resolveUserFacingErrorMessage(result.error, locale, {
            domainMessage: result.error.message,
            fallback: tReq("dispute.feedback.appealFailedError"),
          }),
        );
        return;
      }
      setAppealReason("");
      setAppealTargetId(null);
      updateAndNotify(
        result.data,
        tReq("dispute.feedback.appealSubmittedSuccess"),
      );
    } catch (err) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "RequestDisputeBanner.submitAppeal",
      });
      setErrorMessage(
        resolveUserFacingErrorMessage(err, locale, {
          fallback: tReq("dispute.feedback.appealFailedError"),
        }),
      );
    } finally {
      submitLockRef.current = false;
      setActiveAction(null);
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
          ? "scroll-mt-24 border-destructive/40 bg-surface shadow-2xs"
          : data.evidencePreservationHold
            ? "scroll-mt-24 border-warning/45 bg-warning-subtle/20 shadow-2xs"
            : "scroll-mt-24 border-border/80 bg-surface shadow-2xs"
      }
    >
      <CardContent className="p-4 sm:p-5 space-y-4">
        {errorMessage && (
          <Alert variant="destructive">
            <AlertCircle className="size-4" aria-hidden="true" />
            <AlertDescription className="text-xs">
              {errorMessage}
            </AlertDescription>
          </Alert>
        )}

        {successMessage && (
          <Alert variant="success">
            <CheckCircle2 className="size-4" aria-hidden="true" />
            <AlertDescription className="text-xs">
              {successMessage}
            </AlertDescription>
          </Alert>
        )}

        {/* Active / Appealed Structured Dispute Case Interface */}
        {(data.hasActiveDispute || activeDispute) && (
          <div
            data-active-dispute-hold="true"
            data-dispute-case-card="true"
            className="space-y-4"
          >
            {/* 1. Structured Case Header: Case Number, Status, Category & Hold */}
            <div className="rounded-xl border border-destructive/35 bg-destructive-subtle/35 p-3.5 sm:p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <ShieldAlert
                    className="size-4 shrink-0 text-destructive-subtle-foreground"
                    aria-hidden="true"
                  />
                  <span className="text-sm font-bold text-foreground">
                    {tReq("dispute.activeHoldTitle")}
                  </span>
                  {activeDispute && (
                    <Badge
                      variant="outline"
                      data-dispute-case-number="true"
                      className="bg-card font-mono text-[11px] font-bold"
                    >
                      {formatCaseNumber(activeDispute)}
                    </Badge>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge
                    variant="destructive"
                    data-dispute-status-badge="true"
                    className="text-[11px]"
                  >
                    {activeDispute
                      ? tReq(`dispute.statuses.${activeDispute.status}`)
                      : tReq("dispute.statusBadgeOpen")}
                  </Badge>
                  {(data.evidencePreservationHold ||
                    activeDispute?.preserveEvidenceHold) && (
                    <Badge
                      variant="outline"
                      className="gap-1 border-warning/50 bg-warning-subtle/70 text-[10px] text-warning-subtle-foreground"
                    >
                      <Lock className="size-3" aria-hidden="true" />
                      <span>{tReq("dispute.evidenceHoldShortBadge")}</span>
                    </Badge>
                  )}
                </div>
              </div>

              <p className="text-xs leading-relaxed text-foreground/90">
                {tReq("dispute.activeHoldDesc")}
              </p>

              {/* 2. Contextual Next Action Bar */}
              {activeDispute && (
                <div
                  data-dispute-next-action="true"
                  className="flex items-start gap-2 rounded-lg border border-border/75 bg-card/90 px-3 py-2.5 text-xs"
                >
                  <ArrowRightLeft
                    className="mt-0.5 size-3.5 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                  <div className="min-w-0 space-y-0.5">
                    <span className="font-bold text-foreground block">
                      {tReq("dispute.nextActionLabel")}
                    </span>
                    <span className="text-muted-foreground leading-relaxed block">
                      {tReq(getActiveDisputeNextActionKey(activeDispute.status))}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {activeDispute && (
              <div className="space-y-4">
                {/* 3. Original Claim Summary Card */}
                <div className="rounded-xl border border-border/80 bg-card p-4 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline" className="text-[11px]">
                        {tReq(`dispute.categories.${activeDispute.reasonCategory}`)}
                      </Badge>
                      <span className="text-[11px] text-muted-foreground">
                        {tReq(`dispute.roles.${activeDispute.openedByRole}`)}
                      </span>
                    </div>
                    <span className="text-[11px] text-muted-foreground">
                      {formatProfileDate(activeDispute.createdAt, locale)}
                    </span>
                  </div>

                  <p className="leading-relaxed text-foreground whitespace-pre-line break-words">
                    {activeDispute.summary}
                  </p>
                </div>

                {/* 4. Responses & Case Timeline Section */}
                <div
                  data-dispute-responses-section="true"
                  className="rounded-xl border border-border/80 bg-card p-4 space-y-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-foreground">
                      {tReq("dispute.caseTimelineTitle")}
                    </span>
                    <Badge variant="secondary" className="font-mono text-[10px]">
                      {activeDispute.entries?.length ?? 0}
                    </Badge>
                  </div>

                  {(activeDispute.entries?.length ?? 0) > 0 ? (
                    <ul className="space-y-2">
                      {(activeDispute.entries ?? []).map((entry) => (
                        <li
                          key={entry.id}
                          className="rounded-lg border border-border/65 bg-surface/65 p-3 space-y-1.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-muted-foreground">
                            <div className="flex items-center gap-1.5">
                              <Badge
                                variant="outline"
                                className="px-1.5 py-0 text-[10px]"
                              >
                                {tReq(`dispute.roles.${entry.authorRole}`)}
                              </Badge>
                              {entry.authorName && (
                                <span className="font-semibold text-foreground">
                                  {entry.authorName}
                                </span>
                              )}
                            </div>
                            <span>
                              {formatProfileDate(entry.createdAt, locale)}
                            </span>
                          </div>
                          <p className="leading-relaxed text-foreground/95 whitespace-pre-line break-words">
                            {entry.body}
                          </p>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="rounded-lg border border-dashed border-border bg-surface/40 p-3 text-muted-foreground">
                      {tReq("dispute.noEntriesYet")}
                    </p>
                  )}

                  <form
                    onSubmit={(e) =>
                      void handleSubmitResponse(e, activeDispute.id)
                    }
                    className="space-y-2.5 border-t border-border/60 pt-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <Label
                        htmlFor="dispute-response-input"
                        className="text-xs font-semibold"
                      >
                        {tReq("dispute.addResponseLabel")}
                      </Label>
                      <span className="font-mono text-[10px] text-muted-foreground">
                        {responseText.length} / 2000
                      </span>
                    </div>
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
                        isLoading={activeAction === "response"}
                        disabled={isSubmitting}
                        data-submit-dispute-response="true"
                        className="min-h-9 gap-1.5 text-xs"
                      >
                        <MessageSquarePlus
                          className="size-3.5"
                          aria-hidden="true"
                        />
                        <span>{tReq("dispute.submitResponseButton")}</span>
                      </Button>
                    </div>
                  </form>
                </div>

                {/* 5. Private Evidence Vault & FileAttachmentField Uploader */}
                <div
                  data-dispute-evidence-section="true"
                  className="rounded-xl border border-border/80 bg-card p-4 space-y-3.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Lock
                        className="size-3.5 text-primary shrink-0"
                        aria-hidden="true"
                      />
                      <span className="font-bold text-foreground">
                        {tReq("dispute.evidenceListTitle")}
                      </span>
                    </div>
                    <Badge variant="secondary" className="font-mono text-[10px]">
                      {activeDispute.evidence?.length ?? 0}
                    </Badge>
                  </div>

                  {(activeDispute.evidence?.length ?? 0) > 0 && (
                    <ul className="space-y-2">
                      {(activeDispute.evidence ?? []).map((ev) => (
                        <li
                          key={ev.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/65 bg-surface/65 px-3 py-2.5"
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-2">
                            <FileText
                              className="size-4 shrink-0 text-primary"
                              aria-hidden="true"
                            />
                            <div className="min-w-0">
                              <p className="truncate font-semibold text-foreground">
                                {ev.fileName}
                              </p>
                              <p className="text-[11px] text-muted-foreground font-numeric">
                                {formatFileSize(ev.fileSize)} •{" "}
                                {tReq(`dispute.roles.${ev.uploaderRole}`)}
                                {ev.description ? ` — ${ev.description}` : ""}
                              </p>
                            </div>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            isLoading={downloadingEvidenceId === ev.id}
                            disabled={Boolean(downloadingEvidenceId)}
                            onClick={() => void handleDownloadEvidence(ev.id)}
                            className="gap-1 text-[11px] h-8 shrink-0"
                          >
                            <Download className="size-3" aria-hidden="true" />
                            <span>{tReq("dispute.downloadEvidence")}</span>
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}

                  <form
                    onSubmit={(e) =>
                      void handleUploadEvidence(e, activeDispute.id)
                    }
                    className="space-y-3 border-t border-border/60 pt-3"
                  >
                    <Label
                      htmlFor="dispute-evidence-file"
                      className="text-xs font-semibold block"
                    >
                      {tReq("dispute.attachEvidenceLabel")}
                    </Label>

                    <FileAttachmentField
                      id="dispute-evidence-file"
                      inputRef={evidenceFileInputRef}
                      accept={ALLOWED_DISPUTE_EVIDENCE_MIMES.join(",")}
                      selectedFile={evidenceFile}
                      previewUrl={evidencePreviewUrl}
                      previewAlt={evidenceFile?.name}
                      existingFileLabel={evidenceFile?.name}
                      status={evidenceUploadStatus}
                      statusMessage={evidenceUploadError}
                      hintText={tReq("dispute.evidenceFormatHint")}
                      disabled={isSubmitting}
                      allowPdf
                      onFileSelect={handleSelectEvidenceFile}
                      onRemove={handleRemoveEvidenceFile}
                      previewTestAttr="data-dispute-evidence-preview"
                    />

                    <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                      <Input
                        type="text"
                        maxLength={300}
                        disabled={isSubmitting}
                        value={evidenceDescription}
                        onChange={(e) => setEvidenceDescription(e.target.value)}
                        placeholder={tReq("dispute.evidenceDescPlaceholder")}
                        className="min-h-10 flex-1 text-xs"
                      />
                      <Button
                        type="submit"
                        size="sm"
                        variant="brand"
                        isLoading={activeAction === "evidence"}
                        disabled={isSubmitting || !evidenceFile}
                        data-upload-dispute-evidence="true"
                        className="min-h-10 gap-1.5 text-xs shrink-0"
                      >
                        <FileUp className="size-3.5" aria-hidden="true" />
                        <span>{tReq("dispute.uploadEvidenceButton")}</span>
                      </Button>
                    </div>
                  </form>
                </div>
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
              className="flex items-start gap-2.5 rounded-xl border border-warning/40 bg-warning-subtle/35 p-3.5 text-xs leading-relaxed text-foreground"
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

        {/* Closed Dispute Case Records & Appeal Option */}
        {closedDisputes.length > 0 && (
          <div className="space-y-3">
            {closedDisputes.map((d) => {
              const canAppeal = isAppealEligible(d);
              return (
                <div
                  key={d.id}
                  data-closed-dispute-card="true"
                  className="rounded-xl border border-border/80 bg-card p-4 text-xs space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Scale
                        className="size-4 text-primary shrink-0"
                        aria-hidden="true"
                      />
                      <Badge
                        variant="outline"
                        data-dispute-case-number="true"
                        className="font-mono text-[11px] font-bold"
                      >
                        {formatCaseNumber(d)}
                      </Badge>
                      <Badge variant="secondary" className="text-[11px]">
                        {tReq(`dispute.statuses.${d.status}`)}
                      </Badge>
                      <Badge variant="outline" className="text-[10px]">
                        {tReq(`dispute.categories.${d.reasonCategory}`)}
                      </Badge>
                    </div>
                    {d.resolvedAt && (
                      <span className="text-[11px] text-muted-foreground">
                        {formatProfileDate(d.resolvedAt, locale)}
                      </span>
                    )}
                  </div>

                  {(d.participantVisibleReason || d.resolutionNote) && (
                    <div className="rounded-lg border border-border/65 bg-surface/65 p-3 space-y-1">
                      <span className="font-semibold text-foreground block">
                        {tReq("dispute.resolutionNoteLabel")}
                      </span>
                      <p className="leading-relaxed text-foreground/90 whitespace-pre-line break-words">
                        {d.participantVisibleReason || d.resolutionNote}
                      </p>
                    </div>
                  )}

                  {d.appealStatus && d.appealStatus !== "none" && (
                    <div className="rounded-lg border border-info/35 bg-info-subtle/25 p-2.5 text-[11px] space-y-1">
                      <span className="font-semibold text-foreground block">
                        {tReq(`dispute.appealStatuses.${d.appealStatus}`)}
                      </span>
                      {d.appealDecisionNote && (
                        <p className="text-muted-foreground whitespace-pre-line">
                          {d.appealDecisionNote}
                        </p>
                      )}
                    </div>
                  )}

                  {canAppeal && appealTargetId !== d.id && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/65 bg-surface/50 px-3 py-2">
                      <span className="text-[11px] text-muted-foreground">
                        {tReq("dispute.appealEligibleHint")}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={isSubmitting}
                        onClick={() => {
                          setErrorMessage(null);
                          setAppealTargetId(d.id);
                        }}
                        className="gap-1.5 text-xs h-8 shrink-0"
                      >
                        <RotateCcw className="size-3.5" aria-hidden="true" />
                        <span>{tReq("dispute.requestAppealButton")}</span>
                      </Button>
                    </div>
                  )}

                  {canAppeal && appealTargetId === d.id && (
                    <form
                      onSubmit={(e) => void handleSubmitAppeal(e, d)}
                      className="space-y-2.5 border-t border-border/60 pt-3"
                    >
                      <Label
                        htmlFor={`appeal-reason-${d.id}`}
                        className="text-xs font-semibold"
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
                          isLoading={activeAction === "appeal"}
                          disabled={isSubmitting}
                          data-submit-dispute-appeal="true"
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

        {/* Contextual Dispute Case Opening Form ("لدي مشكلة في الطلب") */}
        {canOpenDispute && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <LifeBuoy
                  className="size-4 text-primary shrink-0"
                  aria-hidden="true"
                />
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
                className="space-y-3 rounded-xl border border-border/80 bg-card p-4"
                data-open-dispute-form="true"
              >
                <div className="space-y-1.5">
                  <Label
                    htmlFor="dispute-category"
                    className="text-xs font-semibold"
                  >
                    {tReq("dispute.categoryLabel")}
                  </Label>
                  <Select
                    value={reasonCategory}
                    onValueChange={(v) =>
                      setReasonCategory(v as DisputeReasonCategory)
                    }
                    disabled={isSubmitting}
                  >
                    <SelectTrigger
                      id="dispute-category"
                      className="min-h-10 text-xs"
                    >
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
                  <div className="flex items-center justify-between gap-2">
                    <Label
                      htmlFor="dispute-summary"
                      className="text-xs font-semibold"
                    >
                      {tReq("dispute.summaryLabel")}
                    </Label>
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {summary.length} / 2000
                    </span>
                  </div>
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
                    isLoading={activeAction === "open"}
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
