"use client";

import * as React from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileArchive,
  FileText,
  Image as ImageIcon,
  LifeBuoy,
  Link2,
  Lock,
  PackageCheck,
  PlayCircle,
  Plus,
  RotateCcw,
  ShieldAlert,
  Trash2,
  Upload,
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
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import { formatTransferAmount } from "@/features/payments/utils";
import { formatProfileDate } from "@/features/users/utils";
import { logFrontendError, resolveUserFacingErrorMessage } from "@/lib/errors";
import { Link, useRouter } from "@/lib/i18n/navigation";
import type { OrderStepId } from "../../lib/order-steps";
import type { Locale } from "@/types";
import type {
  DeliveryMode,
  RequestDeliveriesData,
  RequestDeliveryItem,
} from "@/types/delivery";
import type { RequestPaymentGateSnapshot } from "@/types/payment";
import type { RequestActorRole, RequestStatus } from "@/types/request-status";
import { startProviderRequestProgressAction } from "../../actions/request-status-actions";
import {
  confirmDeliveryAndCompleteAction,
  getDeliveryFileSignedUrlAction,
  requestDeliveryRevisionAction,
  submitRequestDeliveryAction,
} from "../actions";
import {
  DELIVERY_MAX_EXTERNAL_LINKS,
  DELIVERY_MAX_FILES_PER_SUBMISSION,
  DELIVERY_MAX_FILE_SIZE_BYTES,
  DELIVERY_MAX_TOTAL_BYTES_PER_REQUEST,
  DELIVERY_MODES,
} from "../constants";

export interface RequestDeliveryPanelProps {
  requestId: string;
  requestStatus: RequestStatus;
  role: RequestActorRole;
  locale?: Locale;
  initialData?: RequestDeliveriesData | null;
  paymentGate?: RequestPaymentGateSnapshot | null;
  hasActiveDispute?: boolean;
  evidencePreservationHold?: boolean;
  section?: "all" | "delivery" | "receipt";
  disputesHref?: string;
  onNavigateStep?: (step: OrderStepId) => void;
  onStatusChanged?: (nextStatus: RequestStatus) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getFileIcon(mimeType: string) {
  if (mimeType.startsWith("image/")) return ImageIcon;
  if (mimeType === "application/zip") return FileArchive;
  return FileText;
}

export function RequestDeliveryPanel({
  requestId,
  requestStatus,
  role,
  locale = "ar",
  initialData,
  paymentGate,
  hasActiveDispute = false,
  evidencePreservationHold = false,
  section = "all",
  disputesHref,
  onNavigateStep,
  onStatusChanged,
}: RequestDeliveryPanelProps) {
  const tReq = useTranslations("Requests");
  const router = useRouter();
  const showDeliverySection = section === "all" || section === "delivery";
  const showReceiptSection = section === "all" || section === "receipt";

  const [data, setData] = React.useState<RequestDeliveriesData>(
    initialData ?? {
      requestId,
      currentDeliveryId: null,
      deliveries: [],
      totalUploadedBytes: 0,
      maxRequestBytes: DELIVERY_MAX_TOTAL_BYTES_PER_REQUEST,
    },
  );

  React.useEffect(() => {
    if (initialData) {
      setData(initialData);
    }
  }, [initialData]);

  // Provider delivery form state
  const [deliveryMode, setDeliveryMode] =
    React.useState<DeliveryMode>("digital_files");
  const [summary, setSummary] = React.useState("");
  const [completionProofNote, setCompletionProofNote] = React.useState("");
  const [selectedFiles, setSelectedFiles] = React.useState<File[]>([]);
  const [links, setLinks] = React.useState<Array<{ label: string; url: string }>>(
    [],
  );
  const [newLinkLabel, setNewLinkLabel] = React.useState("");
  const [newLinkUrl, setNewLinkUrl] = React.useState("");
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  // Provider resume-from-revision state
  const [isResuming, setIsResuming] = React.useState(false);

  // Customer review state
  const [isRevisionFormOpen, setIsRevisionFormOpen] = React.useState(false);
  const [revisionReason, setRevisionReason] = React.useState("");
  const [isRequestingRevision, setIsRequestingRevision] = React.useState(false);
  const [isConfirmingComplete, setIsConfirmingComplete] = React.useState(false);
  const [showCompleteConfirmBox, setShowCompleteConfirmBox] =
    React.useState(false);

  // Signed preview/download state
  const [loadingFileId, setLoadingFileId] = React.useState<string | null>(null);
  const [showOlderDeliveries, setShowOlderDeliveries] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [successMessage, setSuccessMessage] = React.useState<string | null>(
    null,
  );
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  const shouldRender =
    section !== "all" ||
    requestStatus === "in_progress" ||
    requestStatus === "delivered" ||
    requestStatus === "revision_requested" ||
    requestStatus === "completed" ||
    data.deliveries.length > 0;

  if (!shouldRender) {
    return null;
  }

  const latestDelivery: RequestDeliveryItem | null =
    data.deliveries.find((d) => d.id === data.currentDeliveryId) ??
    data.deliveries[0] ??
    null;

  const olderDeliveries: RequestDeliveryItem[] = latestDelivery
    ? data.deliveries.filter((d) => d.id !== latestDelivery.id)
    : data.deliveries.slice(1);

  const isAgreementApproved =
    !paymentGate || paymentGate.agreementStatus === "approved";

  const canCustomerConfirm =
    role === "customer" &&
    requestStatus === "delivered" &&
    Boolean(latestDelivery) &&
    latestDelivery?.reviewStatus === "pending_review";

  const canCompleteByPaymentGate = paymentGate?.canCompleteOrder ?? false;
  const canConfirmReceiptNow = canCompleteByPaymentGate && !hasActiveDispute;

  const handleAddFiles = (event: React.ChangeEvent<HTMLInputElement>) => {
    setErrorMessage(null);
    const incoming = Array.from(event.target.files ?? []);
    if (incoming.length === 0) return;

    const merged = [...selectedFiles, ...incoming];
    if (merged.length > DELIVERY_MAX_FILES_PER_SUBMISSION) {
      setErrorMessage(tReq("delivery.feedback.tooManyFiles"));
      return;
    }

    for (const f of merged) {
      if (f.size > DELIVERY_MAX_FILE_SIZE_BYTES) {
        setErrorMessage(tReq("delivery.feedback.fileTooLarge"));
        return;
      }
    }

    const totalNewBytes = merged.reduce((sum, f) => sum + f.size, 0);
    if (data.totalUploadedBytes + totalNewBytes > data.maxRequestBytes) {
      setErrorMessage(tReq("delivery.feedback.requestQuotaExceeded"));
      return;
    }

    setSelectedFiles(merged);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleRemoveFile = (index: number) => {
    setSelectedFiles((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleAddExternalLink = () => {
    setErrorMessage(null);
    const url = newLinkUrl.trim();
    if (!url.startsWith("https://")) {
      setErrorMessage(tReq("delivery.feedback.invalidExternalLink"));
      return;
    }
    if (links.length >= DELIVERY_MAX_EXTERNAL_LINKS) {
      return;
    }
    setLinks((prev) => [
      ...prev,
      { label: newLinkLabel.trim() || url.slice(0, 60), url },
    ]);
    setNewLinkLabel("");
    setNewLinkUrl("");
  };

  const handleRemoveLink = (index: number) => {
    setLinks((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleSubmitDelivery = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isSubmitting) return;
    setErrorMessage(null);
    setSuccessMessage(null);

    if (summary.trim().length < 10) {
      setErrorMessage(tReq("delivery.feedback.summaryRequired"));
      return;
    }

    setIsSubmitting(true);
    try {
      const formData = new FormData();
      formData.set("requestId", requestId);
      formData.set("deliveryMode", deliveryMode);
      formData.set("summary", summary.trim());
      formData.set("completionProofNote", completionProofNote.trim());
      formData.set("externalLinks", JSON.stringify(links));
      for (const file of selectedFiles) {
        formData.append("deliveryFiles", file);
      }

      const result = await submitRequestDeliveryAction(formData, locale);
      if (!result.success) {
        setErrorMessage(
          resolveUserFacingErrorMessage(result.error, locale, {
            domainMessage: result.error.message,
          }),
        );
        return;
      }

      setData(result.data);
      setSummary("");
      setCompletionProofNote("");
      setSelectedFiles([]);
      setLinks([]);
      setSuccessMessage(tReq("delivery.feedback.submittedSuccess"));
      onStatusChanged?.("delivered");
      router.refresh();
    } catch (err) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "RequestDeliveryPanel.submitDelivery",
      });
      setErrorMessage(resolveUserFacingErrorMessage(err, locale));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResumeWork = async () => {
    if (isResuming) return;
    setErrorMessage(null);
    setSuccessMessage(null);
    setIsResuming(true);
    try {
      const result = await startProviderRequestProgressAction(
        requestId,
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
      setSuccessMessage(tReq("delivery.feedback.resumedSuccess"));
      onStatusChanged?.("in_progress");
      router.refresh();
    } catch (err) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "RequestDeliveryPanel.resumeWork",
      });
      setErrorMessage(resolveUserFacingErrorMessage(err, locale));
    } finally {
      setIsResuming(false);
    }
  };

  const handleRequestRevision = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!latestDelivery || isRequestingRevision) return;
    setErrorMessage(null);
    setSuccessMessage(null);

    if (revisionReason.trim().length < 5) {
      setErrorMessage(tReq("delivery.feedback.revisionReasonRequired"));
      return;
    }

    setIsRequestingRevision(true);
    try {
      const result = await requestDeliveryRevisionAction(
        {
          requestId,
          deliveryId: latestDelivery.id,
          reason: revisionReason.trim(),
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

      setData(result.data);
      setRevisionReason("");
      setIsRevisionFormOpen(false);
      setSuccessMessage(tReq("delivery.feedback.revisionRequestedSuccess"));
      onStatusChanged?.("revision_requested");
      router.refresh();
    } catch (err) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "RequestDeliveryPanel.requestRevision",
      });
      setErrorMessage(resolveUserFacingErrorMessage(err, locale));
    } finally {
      setIsRequestingRevision(false);
    }
  };

  const handleConfirmDeliveryAndComplete = async () => {
    if (!latestDelivery || isConfirmingComplete) return;
    setErrorMessage(null);
    setSuccessMessage(null);
    setIsConfirmingComplete(true);
    try {
      const result = await confirmDeliveryAndCompleteAction(
        {
          requestId,
          deliveryId: latestDelivery.id,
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

      setShowCompleteConfirmBox(false);
      setSuccessMessage(tReq("delivery.feedback.confirmedCompletedSuccess"));
      onStatusChanged?.("completed");
      router.refresh();
    } catch (err) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "RequestDeliveryPanel.confirmDelivery",
      });
      setErrorMessage(resolveUserFacingErrorMessage(err, locale));
    } finally {
      setIsConfirmingComplete(false);
    }
  };

  const handleOpenDeliveryFile = async (fileId: string) => {
    setErrorMessage(null);
    setLoadingFileId(fileId);
    try {
      const result = await getDeliveryFileSignedUrlAction(fileId, locale);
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
        component: "RequestDeliveryPanel.openFile",
      });
      setErrorMessage(resolveUserFacingErrorMessage(err, locale));
    } finally {
      setLoadingFileId(null);
    }
  };

  const remainingQuotaBytes = Math.max(
    0,
    data.maxRequestBytes - data.totalUploadedBytes,
  );

  return (
    <Card
      id="request-delivery-panel"
      data-request-delivery-panel="true"
      data-delivery-section={section}
      className="scroll-mt-24 min-w-0 overflow-hidden border border-border/85 bg-surface shadow-2xs"
    >
      <CardHeader className="px-4 pt-4 pb-3 sm:px-6 sm:pt-5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <div className="flex size-8 sm:size-9 shrink-0 items-center justify-center rounded-lg border border-primary/25 bg-primary/10 text-primary">
              <PackageCheck className="size-4" aria-hidden="true" />
            </div>
            <div className="min-w-0 space-y-0.5">
              <CardTitle className="text-sm sm:text-base font-bold text-foreground break-words">
                {section === "receipt"
                  ? tReq("steps.labels.receipt")
                  : section === "delivery"
                    ? tReq("steps.labels.delivery")
                    : tReq("delivery.panelTitle")}
              </CardTitle>
              {section === "all" && (
                <CardDescription className="text-xs leading-relaxed">
                  {tReq("delivery.panelSubtitle")}
                </CardDescription>
              )}
            </div>
          </div>

          {data.deliveries.length > 0 && (
            <Badge variant="outline" className="text-[11px] font-mono">
              {tReq("delivery.versionsCountBadge", {
                count: data.deliveries.length,
              })}
            </Badge>
          )}
        </div>
      </CardHeader>

      <CardContent className="px-4 pb-4 sm:px-6 sm:pb-6 space-y-4">
        {errorMessage && (
          <Alert variant="destructive">
            <AlertCircle className="size-4" aria-hidden="true" />
            <AlertDescription>{errorMessage}</AlertDescription>
          </Alert>
        )}

        {successMessage && (
          <Alert variant="success">
            <CheckCircle2 className="size-4" aria-hidden="true" />
            <AlertDescription>{successMessage}</AlertDescription>
          </Alert>
        )}

        {/* Receipt-step awaiting delivery notice */}
        {section === "receipt" &&
          requestStatus !== "delivered" &&
          requestStatus !== "completed" && (
            <div className="rounded-xl border border-dashed border-border bg-card/60 p-4 text-xs text-muted-foreground leading-relaxed">
              {tReq("steps.receiptAwaitingDeliveryNotice")}
            </div>
          )}

        {/* Completed receipt confirmation summary */}
        {section === "receipt" && requestStatus === "completed" && (
          <div className="flex items-start gap-2.5 rounded-xl border border-success/40 bg-success-subtle/40 p-3.5 text-xs leading-relaxed">
            <CheckCircle2
              className="mt-0.5 size-4 shrink-0 text-success-subtle-foreground"
              aria-hidden="true"
            />
            <div className="space-y-0.5">
              <p className="font-bold text-foreground">
                {tReq("steps.receiptCompletedTitle")}
              </p>
              <p className="text-muted-foreground">
                {tReq("steps.receiptCompletedDesc")}
              </p>
            </div>
          </div>
        )}

        {/* Provider Awaiting Customer Confirmation Banner when order is `delivered` */}
        {showReceiptSection && role === "provider" && requestStatus === "delivered" && (
          <div
            data-provider-delivered-banner="true"
            className="rounded-xl border border-brand/35 bg-brand-subtle/40 p-4 space-y-3 text-xs leading-relaxed"
          >
            <div className="flex items-start gap-2.5">
              <PackageCheck
                className="mt-0.5 size-4.5 shrink-0 text-brand"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <p className="text-sm font-bold text-foreground">
                  {tReq("statusDeliveredProvider")}
                </p>
                <p className="text-muted-foreground">
                  {tReq("delivery.providerAwaitingCustomerDesc")}
                </p>
              </div>
            </div>

            {paymentGate && !paymentGate.canCompleteOrder && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/40 bg-card/85 px-3 py-2">
                <span className="text-muted-foreground">
                  {tReq("delivery.paymentSettlementOutstanding")}
                </span>
                {onNavigateStep && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onNavigateStep("payment")}
                    className="h-7 px-2.5 text-[11px]"
                  >
                    {tReq("steps.actions.goToPayment")}
                  </Button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Customer Decision Banner when order is `delivered` */}
        {showReceiptSection && canCustomerConfirm && latestDelivery && (
          <div
            data-customer-delivery-review="true"
            className="rounded-xl border border-primary/35 bg-primary/[0.04] p-4 space-y-3.5"
          >
            <div className="space-y-1">
              <p className="text-sm font-bold text-foreground">
                {tReq("delivery.customerReviewTitle", {
                  version: latestDelivery.versionNumber,
                })}
              </p>
            </div>

            {/* Payment Settlement Status Summary (WP03 Section 7) */}
            {paymentGate && (
              <div
                data-delivery-payment-settlement="true"
                className="rounded-lg border border-border/75 bg-card/85 p-3 space-y-2 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-foreground">
                    {tReq("delivery.paymentSettlementTitle")}
                  </span>
                  <Badge
                    variant="outline"
                    className={
                      paymentGate.canCompleteOrder
                        ? "border-success/40 bg-success-subtle text-success-subtle-foreground text-[11px]"
                        : "border-warning/45 bg-warning-subtle text-warning-subtle-foreground text-[11px]"
                    }
                  >
                    {paymentGate.agreementIsFree
                      ? tReq("delivery.paymentSettlementFree")
                      : paymentGate.canCompleteOrder
                        ? tReq("delivery.paymentSettlementComplete")
                        : tReq("delivery.paymentSettlementOutstanding")}
                  </Badge>
                </div>

                {!paymentGate.agreementIsFree && (
                  <div className="grid gap-2 sm:grid-cols-3 text-[11px]">
                    <div className="rounded-md bg-surface/70 px-2.5 py-1.5">
                      <span className="text-muted-foreground block">
                        {tReq("delivery.settlementAgreedLabel")}
                      </span>
                      <span className="font-mono font-bold text-foreground">
                        {paymentGate.totalAgreedAmount !== null
                          ? formatTransferAmount(
                              paymentGate.totalAgreedAmount,
                              paymentGate.agreedCurrency,
                              locale,
                            )
                          : "—"}
                      </span>
                    </div>
                    <div className="rounded-md bg-surface/70 px-2.5 py-1.5">
                      <span className="text-muted-foreground block">
                        {tReq("delivery.settlementConfirmedLabel")}
                      </span>
                      <span className="font-mono font-bold text-success-subtle-foreground">
                        {formatTransferAmount(
                          paymentGate.confirmedAmount,
                          paymentGate.agreedCurrency,
                          locale,
                        )}
                      </span>
                    </div>
                    <div className="rounded-md bg-surface/70 px-2.5 py-1.5">
                      <span className="text-muted-foreground block">
                        {tReq("delivery.settlementRemainingLabel")}
                      </span>
                      <span className="font-mono font-bold text-foreground">
                        {paymentGate.remainingAmount !== null
                          ? formatTransferAmount(
                              paymentGate.remainingAmount,
                              paymentGate.agreedCurrency,
                              locale,
                            )
                          : "—"}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            )}

            {hasActiveDispute && (
              <div
                data-delivery-dispute-blocker="true"
                className="flex items-start gap-2 rounded-lg border border-destructive/45 bg-destructive-subtle p-3 text-xs leading-relaxed text-foreground"
              >
                <ShieldAlert
                  className="mt-0.5 size-4 shrink-0 text-destructive-subtle-foreground"
                  aria-hidden="true"
                />
                <div className="space-y-0.5">
                  <p className="font-semibold text-destructive-subtle-foreground">
                    {tReq("dispute.activeHoldTitle")}
                  </p>
                  <p className="text-foreground/85">
                    {tReq("delivery.feedback.disputeHoldActive")}
                  </p>
                </div>
              </div>
            )}

            {!canCompleteByPaymentGate && paymentGate && (
              <div className="flex flex-wrap items-start justify-between gap-2.5 rounded-lg border border-warning/45 bg-warning-subtle p-3 text-xs leading-relaxed text-foreground">
                <div className="flex items-start gap-2 min-w-0 flex-1">
                  <Lock
                    className="mt-0.5 size-4 shrink-0 text-warning-subtle-foreground"
                    aria-hidden="true"
                  />
                  <div className="space-y-0.5">
                    <p className="font-semibold">
                      {tReq("delivery.completeBlockedByPaymentTitle")}
                    </p>
                    <p className="text-muted-foreground">
                      {paymentGate.remainingAmount !== null &&
                      paymentGate.remainingAmount > 0
                        ? tReq("delivery.completeBlockedByRemaining", {
                            amount: formatTransferAmount(
                              paymentGate.remainingAmount,
                              paymentGate.agreedCurrency,
                              locale,
                            ),
                          })
                        : tReq("delivery.completeBlockedByAgreement")}
                    </p>
                  </div>
                </div>
                {onNavigateStep && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => onNavigateStep("payment")}
                    className="h-8 shrink-0 bg-card text-xs"
                  >
                    {tReq("steps.actions.goToPayment")}
                  </Button>
                )}
              </div>
            )}

            {showCompleteConfirmBox ? (
              <div className="rounded-lg border border-success/40 bg-success-subtle/60 p-3.5 space-y-3">
                <div className="flex items-start gap-2">
                  <ShieldAlert
                    className="mt-0.5 size-4 shrink-0 text-success-subtle-foreground"
                    aria-hidden="true"
                  />
                  <div className="space-y-1 text-xs">
                    <p className="font-semibold text-foreground">
                      {tReq("delivery.confirmReceiptDialogTitle")}
                    </p>
                    <p className="text-muted-foreground leading-relaxed">
                      {tReq("delivery.confirmReceiptDialogDesc")}
                    </p>
                    <p className="font-medium text-warning-subtle-foreground leading-relaxed pt-0.5">
                      {evidencePreservationHold
                        ? tReq("chat.closeHoldPreservesChatNotice")
                        : tReq("chat.closeDeletesChatWarning")}
                    </p>
                  </div>
                </div>
                <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={isConfirmingComplete}
                    onClick={() => setShowCompleteConfirmBox(false)}
                    className="w-full sm:w-auto min-h-10"
                  >
                    {tReq("keepRequest")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    isLoading={isConfirmingComplete}
                    disabled={!canConfirmReceiptNow}
                    onClick={handleConfirmDeliveryAndComplete}
                    className="w-full sm:w-auto min-h-10 gap-1.5"
                  >
                    <CheckCircle2 className="size-4" aria-hidden="true" />
                    <span>{tReq("delivery.confirmReceiptFinalButton")}</span>
                  </Button>
                </div>
              </div>
            ) : !isRevisionFormOpen ? (
              <div className="flex flex-col sm:flex-row flex-wrap gap-2.5">
                <Button
                  type="button"
                  disabled={!canConfirmReceiptNow}
                  onClick={() => setShowCompleteConfirmBox(true)}
                  className="flex-1 min-h-11 gap-2"
                >
                  <CheckCircle2 className="size-4" aria-hidden="true" />
                  <span>{tReq("delivery.confirmReceiptButton")}</span>
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  disabled={hasActiveDispute}
                  onClick={() => setIsRevisionFormOpen(true)}
                  className="flex-1 min-h-11 gap-2 border-warning/50 text-warning-subtle-foreground hover:bg-warning-subtle"
                >
                  <RotateCcw className="size-4" aria-hidden="true" />
                  <span>{tReq("delivery.requestRevisionButton")}</span>
                </Button>

                {!hasActiveDispute && disputesHref && (
                  <Button
                    asChild
                    variant="outline"
                    className="w-full sm:w-auto min-h-11 gap-2 border-destructive/40 text-destructive-subtle-foreground hover:bg-destructive-subtle"
                  >
                    <Link href={disputesHref}>
                      <LifeBuoy className="size-4" aria-hidden="true" />
                      <span>{tReq("dispute.openTriggerButton")}</span>
                    </Link>
                  </Button>
                )}
              </div>
            ) : (
              <form onSubmit={handleRequestRevision} className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="revision-reason" className="text-xs font-semibold">
                    {tReq("delivery.revisionReasonLabel")}
                  </Label>
                  <Textarea
                    id="revision-reason"
                    rows={3}
                    value={revisionReason}
                    onChange={(e) => setRevisionReason(e.target.value)}
                    placeholder={tReq("delivery.revisionReasonPlaceholder")}
                    disabled={isRequestingRevision}
                  />
                </div>
                <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={isRequestingRevision}
                    onClick={() => setIsRevisionFormOpen(false)}
                    className="w-full sm:w-auto min-h-10"
                  >
                    {tReq("keepRequest")}
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    variant="destructive"
                    isLoading={isRequestingRevision}
                    className="w-full sm:w-auto min-h-10 gap-1.5"
                  >
                    <RotateCcw className="size-4" aria-hidden="true" />
                    <span>{tReq("delivery.submitRevisionButton")}</span>
                  </Button>
                </div>
              </form>
            )}
          </div>
        )}

        {/* Customer top action to jump to Receipt Confirmation when inspecting Delivery tab */}
        {section === "delivery" &&
          role === "customer" &&
          requestStatus === "delivered" &&
          onNavigateStep && (
            <div
              data-delivery-top-receipt-cta="true"
              className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-brand/40 bg-brand-subtle/40 p-3.5 text-xs"
            >
              <span className="font-semibold text-foreground">
                {tReq("steps.hints.deliveredCustomer")}
              </span>
              <Button
                type="button"
                variant="brand"
                size="sm"
                onClick={() => onNavigateStep("receipt")}
                className="min-h-10 gap-1.5 text-xs shrink-0"
              >
                <CheckCircle2 className="size-4" aria-hidden="true" />
                <span>{tReq("steps.actions.goToReceipt")}</span>
              </Button>
            </div>
          )}

        {/* Provider prompt when inspecting Delivery tab before Execution starts */}
        {section === "delivery" &&
          role === "provider" &&
          requestStatus === "accepted" &&
          onNavigateStep && (
            <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-border/80 bg-card p-3.5 text-xs">
              <span className="text-muted-foreground">
                {tReq("delivery.feedback.mustBeInProgress")}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onNavigateStep("execution")}
                className="min-h-9 gap-1.5 text-xs shrink-0"
              >
                <PlayCircle className="size-3.5" aria-hidden="true" />
                <span>{tReq("steps.actions.goToExecution")}</span>
              </Button>
            </div>
          )}

        {/* Provider Resume Work Callout when Customer Requested Revisions */}
        {showDeliverySection && role === "provider" && requestStatus === "revision_requested" && (
          <div className="rounded-xl border border-warning/45 bg-warning-subtle p-4 space-y-3">
            <div className="space-y-1">
              <p className="text-sm font-bold text-foreground">
                {tReq("delivery.providerRevisionBannerTitle")}
              </p>
              {latestDelivery?.customerFeedback && (
                <p className="rounded-lg border border-border/70 bg-card p-3 text-xs leading-relaxed text-foreground whitespace-pre-line">
                  {latestDelivery.customerFeedback}
                </p>
              )}
            </div>
            <Button
              type="button"
              isLoading={isResuming}
              onClick={handleResumeWork}
              className="w-full sm:w-auto min-h-11 gap-2"
            >
              {!isResuming && <PlayCircle className="size-4" aria-hidden="true" />}
              <span>{tReq("delivery.resumeWorkButton")}</span>
            </Button>
          </div>
        )}

        {/* Provider New Delivery Form when `in_progress` */}
        {showDeliverySection && role === "provider" && requestStatus === "in_progress" && (
          <div className="rounded-xl border border-border/80 bg-card p-4 space-y-4">
            <div>
              <h4 className="text-sm font-bold text-foreground">
                {tReq("delivery.submitFormTitle", {
                  version: data.deliveries.length + 1,
                })}
              </h4>
            </div>

            {!isAgreementApproved ? (
              <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-subtle p-3 text-xs leading-relaxed text-foreground">
                <Lock
                  className="mt-0.5 size-4 shrink-0 text-warning-subtle-foreground"
                  aria-hidden="true"
                />
                <span>{tReq("delivery.feedback.agreementRequiredBeforeDelivery")}</span>
              </div>
            ) : (
              <form onSubmit={handleSubmitDelivery} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="delivery-mode" className="text-xs font-semibold">
                    {tReq("delivery.modeLabel")}
                  </Label>
                  <Select
                    value={deliveryMode}
                    onValueChange={(v) => setDeliveryMode(v as DeliveryMode)}
                    disabled={isSubmitting}
                  >
                    <SelectTrigger id="delivery-mode" className="min-h-11 sm:min-h-10">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {DELIVERY_MODES.map((m) => (
                        <SelectItem key={m} value={m}>
                          {tReq(`delivery.modes.${m}`)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="delivery-summary" className="text-xs font-semibold">
                    {tReq("delivery.summaryLabel")}
                  </Label>
                  <Textarea
                    id="delivery-summary"
                    rows={3}
                    value={summary}
                    onChange={(e) => setSummary(e.target.value)}
                    placeholder={tReq("delivery.summaryPlaceholder")}
                    disabled={isSubmitting}
                  />
                </div>

                {(deliveryMode === "in_person_proof" ||
                  deliveryMode === "mixed") && (
                  <div className="space-y-1.5">
                    <Label
                      htmlFor="delivery-proof-note"
                      className="text-xs font-semibold"
                    >
                      {tReq("delivery.proofNoteLabel")}
                    </Label>
                    <Textarea
                      id="delivery-proof-note"
                      rows={2}
                      value={completionProofNote}
                      onChange={(e) => setCompletionProofNote(e.target.value)}
                      placeholder={tReq("delivery.proofNotePlaceholder")}
                      disabled={isSubmitting}
                    />
                  </div>
                )}

                {(deliveryMode === "digital_files" ||
                  deliveryMode === "mixed") && (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Label htmlFor="delivery-files" className="text-xs font-semibold">
                        {tReq("delivery.filesLabel")}
                      </Label>
                      <span className="text-[11px] text-muted-foreground font-mono">
                        {tReq("delivery.quotaRemaining", {
                          remaining: formatBytes(remainingQuotaBytes),
                        })}
                      </span>
                    </div>

                    <div className="rounded-lg border border-dashed border-border bg-surface/60 p-3.5 space-y-2.5">
                      <input
                        ref={fileInputRef}
                        id="delivery-files"
                        type="file"
                        multiple
                        accept=".jpg,.jpeg,.png,.webp,.pdf,.zip,.txt,.docx,.xlsx,.pptx"
                        onChange={handleAddFiles}
                        disabled={isSubmitting}
                        className="sr-only"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={
                          isSubmitting ||
                          selectedFiles.length >= DELIVERY_MAX_FILES_PER_SUBMISSION
                        }
                        onClick={() => fileInputRef.current?.click()}
                        className="gap-2 min-h-10"
                      >
                        <Upload className="size-3.5" aria-hidden="true" />
                        <span>{tReq("delivery.chooseFilesButton")}</span>
                      </Button>
                      <p className="text-[11px] text-muted-foreground leading-relaxed">
                        {tReq("delivery.allowedFilesHint")}
                      </p>

                      {selectedFiles.length > 0 && (
                        <ul className="space-y-1.5 pt-1">
                          {selectedFiles.map((file, idx) => (
                            <li
                              key={`${file.name}-${idx}`}
                              className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-card px-2.5 py-1.5 text-xs"
                            >
                              <span className="truncate font-medium text-foreground">
                                {file.name}{" "}
                                <span className="text-muted-foreground font-mono text-[11px]">
                                  ({formatBytes(file.size)})
                                </span>
                              </span>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => handleRemoveFile(idx)}
                                className="h-7 px-2 text-destructive"
                              >
                                <Trash2 className="size-3.5" aria-hidden="true" />
                              </Button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                )}

                {(deliveryMode === "external_links" ||
                  deliveryMode === "mixed") && (
                  <div className="space-y-2">
                    <Label className="text-xs font-semibold">
                      {tReq("delivery.externalLinksLabel")}
                    </Label>
                    <div className="grid gap-2 sm:grid-cols-5">
                      <Input
                        value={newLinkLabel}
                        onChange={(e) => setNewLinkLabel(e.target.value)}
                        placeholder={tReq("delivery.linkLabelPlaceholder")}
                        disabled={isSubmitting}
                        className="sm:col-span-2"
                      />
                      <Input
                        dir="ltr"
                        type="url"
                        value={newLinkUrl}
                        onChange={(e) => setNewLinkUrl(e.target.value)}
                        placeholder="https://..."
                        disabled={isSubmitting}
                        className="sm:col-span-2"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={
                          isSubmitting ||
                          links.length >= DELIVERY_MAX_EXTERNAL_LINKS
                        }
                        onClick={handleAddExternalLink}
                        className="min-h-10 gap-1"
                      >
                        <Plus className="size-3.5" aria-hidden="true" />
                        <span>{tReq("delivery.addLinkButton")}</span>
                      </Button>
                    </div>

                    {links.length > 0 && (
                      <ul className="space-y-1.5">
                        {links.map((lnk, idx) => (
                          <li
                            key={`${lnk.url}-${idx}`}
                            className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-surface px-2.5 py-1.5 text-xs"
                          >
                            <span className="truncate font-medium text-foreground">
                              {lnk.label} —{" "}
                              <span dir="ltr" className="text-muted-foreground">
                                {lnk.url}
                              </span>
                            </span>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => handleRemoveLink(idx)}
                              className="h-7 px-2 text-destructive"
                            >
                              <Trash2 className="size-3.5" aria-hidden="true" />
                            </Button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                <Button
                  type="submit"
                  variant="brand"
                  isLoading={isSubmitting}
                  className="w-full min-h-11 gap-2"
                >
                  {!isSubmitting && (
                    <PackageCheck className="size-4" aria-hidden="true" />
                  )}
                  <span>{tReq("delivery.submitDeliveryButton")}</span>
                </Button>
              </form>
            )}
          </div>
        )}

        {/* Immutable Delivery Versions History (latest visible; older versions collapsed) */}
        {(showDeliverySection || (section === "receipt" && latestDelivery)) && (
          data.deliveries.length === 0 ? (
            showDeliverySection ? (
              <div className="rounded-xl border border-dashed border-border bg-card/60 p-4 text-xs text-muted-foreground leading-relaxed">
                {role === "customer"
                  ? tReq("delivery.emptyCustomerNotice")
                  : tReq("delivery.emptyProviderNotice")}
              </div>
            ) : null
          ) : (
            <div className="space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                {section === "receipt"
                  ? tReq("steps.latestDeliveryEvidenceHeading")
                  : tReq("delivery.historyHeading")}
              </h4>

              {(() => {
                const renderDeliveryCard = (delivery: RequestDeliveryItem) => {
                  const reviewBadgeClass =
                    delivery.reviewStatus === "accepted"
                      ? "border-success/40 bg-success-subtle text-success-subtle-foreground"
                      : delivery.reviewStatus === "revision_requested"
                        ? "border-warning/40 bg-warning-subtle text-warning-subtle-foreground"
                        : "border-info/40 bg-info-subtle text-info-subtle-foreground";

                  return (
                    <div
                      key={delivery.id}
                      data-delivery-version={delivery.versionNumber}
                      className="rounded-xl border border-border/80 bg-card p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant="secondary" className="font-mono text-xs">
                            {tReq("delivery.versionLabel", {
                              version: delivery.versionNumber,
                            })}
                          </Badge>
                          <Badge variant="outline" className="text-[11px]">
                            {tReq(`delivery.modes.${delivery.deliveryMode}`)}
                          </Badge>
                          <Badge
                            variant="outline"
                            className={`text-[11px] ${reviewBadgeClass}`}
                          >
                            {tReq(`delivery.reviewStatuses.${delivery.reviewStatus}`)}
                          </Badge>
                        </div>
                        <span className="text-[11px] text-muted-foreground">
                          {formatProfileDate(delivery.createdAt, locale)}
                        </span>
                      </div>

                      <p className="text-xs sm:text-sm leading-relaxed text-foreground whitespace-pre-line break-words">
                        {delivery.summary}
                      </p>

                      {delivery.completionProofNote && (
                        <div className="rounded-lg border border-border/65 bg-surface/60 p-2.5 text-xs space-y-1">
                          <span className="font-semibold text-muted-foreground block">
                            {tReq("delivery.proofNoteLabel")}:
                          </span>
                          <p className="text-foreground whitespace-pre-line break-words">
                            {delivery.completionProofNote}
                          </p>
                        </div>
                      )}

                      {delivery.files.length > 0 && (
                        <div className="space-y-1.5">
                          <span className="text-[11px] font-semibold text-muted-foreground block">
                            {tReq("delivery.attachedFilesLabel")} ({delivery.files.length})
                          </span>
                          <div className="grid gap-2 sm:grid-cols-2">
                            {delivery.files.map((file) => {
                              const Icon = getFileIcon(file.mimeType);
                              return (
                                <div
                                  key={file.id}
                                  className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-surface/70 px-3 py-2 text-xs"
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    <Icon
                                      className="size-4 shrink-0 text-primary"
                                      aria-hidden="true"
                                    />
                                    <div className="min-w-0">
                                      <p className="truncate font-medium text-foreground">
                                        {file.fileName}
                                      </p>
                                      <p className="text-[10px] font-mono text-muted-foreground">
                                        {formatBytes(file.fileSize)}
                                      </p>
                                    </div>
                                  </div>
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    isLoading={loadingFileId === file.id}
                                    onClick={() => handleOpenDeliveryFile(file.id)}
                                    className="h-8 shrink-0 gap-1 px-2.5 text-[11px]"
                                  >
                                    <ExternalLink
                                      className="size-3"
                                      aria-hidden="true"
                                    />
                                    <span>{tReq("delivery.openFileButton")}</span>
                                  </Button>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {delivery.externalLinks.length > 0 && (
                        <div className="space-y-1.5">
                          <span className="text-[11px] font-semibold text-muted-foreground block">
                            {tReq("delivery.externalLinksLabel")}
                          </span>
                          <div className="flex flex-wrap gap-2">
                            {delivery.externalLinks.map((lnk, idx) => (
                              <a
                                key={`${lnk.url}-${idx}`}
                                href={lnk.url}
                                target="_blank"
                                rel="noopener noreferrer nofollow"
                                className="inline-flex items-center gap-1.5 rounded-lg border border-border/75 bg-surface px-3 py-1.5 text-xs font-medium text-primary hover:bg-primary/5 transition-colors"
                              >
                                <Link2 className="size-3.5 shrink-0" aria-hidden="true" />
                                <span className="truncate max-w-[240px]">
                                  {lnk.label}
                                </span>
                                <ExternalLink
                                  className="size-3 shrink-0"
                                  aria-hidden="true"
                                />
                              </a>
                            ))}
                          </div>
                        </div>
                      )}

                      {delivery.customerFeedback && (
                        <>
                          <Separator />
                          <div className="rounded-lg border border-warning/35 bg-warning-subtle/60 p-3 text-xs space-y-1">
                            <span className="font-semibold text-warning-subtle-foreground block">
                              {tReq("delivery.customerRevisionFeedbackLabel")}
                            </span>
                            <p className="text-foreground whitespace-pre-line break-words">
                              {delivery.customerFeedback}
                            </p>
                          </div>
                        </>
                      )}
                    </div>
                  );
                };

                const primaryDelivery = latestDelivery ?? data.deliveries[0];

                return (
                  <div className="space-y-3">
                    {primaryDelivery ? renderDeliveryCard(primaryDelivery) : null}

                    {showDeliverySection && olderDeliveries.length > 0 && (
                      <div className="space-y-2.5">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setShowOlderDeliveries((v) => !v)}
                          aria-expanded={showOlderDeliveries}
                          data-toggle-older-deliveries="true"
                          className="w-full justify-between rounded-lg border border-border/70 bg-card/70 px-3 py-2 text-xs text-muted-foreground hover:text-foreground"
                        >
                          <span>
                            {tReq("steps.olderDeliveryVersionsToggle", {
                              count: olderDeliveries.length,
                            })}
                          </span>
                          {showOlderDeliveries ? (
                            <ChevronUp className="size-4 shrink-0" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="size-4 shrink-0" aria-hidden="true" />
                          )}
                        </Button>

                        {showOlderDeliveries && (
                          <div className="space-y-3">
                            {olderDeliveries.map(renderDeliveryCard)}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          )
        )}
      </CardContent>
    </Card>
  );
}
