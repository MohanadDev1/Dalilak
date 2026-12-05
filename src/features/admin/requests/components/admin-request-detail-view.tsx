"use client";

import * as React from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Ban,
  Bot,
  Briefcase,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Gavel,
  History,
  Loader2,
  Lock,
  MapPin,
  Receipt,
  ShieldAlert,
  ShieldCheck,
  User,
  Wrench,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import type {
  OverallRequestPaymentStatus,
  PaymentReceiptStatus,
} from "@/features/payments/types";
import { formatFileSize, formatTransferAmount } from "@/features/payments/utils";
import { formatServicePrice } from "@/features/services/utils";
import { Link, useRouter } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale, RequestDisputeItem } from "@/types";
import {
  adminSetRequestEvidenceHoldAction,
  getAdminDeliveryFileSignedUrlAction,
  getAdminPaymentReceiptSignedUrlAction,
} from "../actions/request-admin-actions";
import { MIN_ADMIN_EVIDENCE_HOLD_REASON_LENGTH } from "../lib/request-admin-schemas";
import type {
  AdminRequestDetail,
  AdminRequestHistoryActorType,
  AdminRequestStatus,
} from "../types";
import { AdminDisputeResolutionDialog } from "./admin-dispute-resolution-dialog";
import { AdminForceCancelDialog } from "./admin-force-cancel-dialog";

export interface AdminRequestDetailViewProps {
  detail: AdminRequestDetail;
  canManageRequests: boolean;
  canManageDisputes?: boolean;
  canResolveDisputes?: boolean;
  locale: Locale;
}

function getStatusBadgeVariant(
  status: AdminRequestStatus,
): "warning" | "info" | "default" | "success" | "destructive" | "secondary" {
  switch (status) {
    case "pending":
      return "warning";
    case "accepted":
      return "info";
    case "in_progress":
      return "default";
    case "delivered":
      return "info";
    case "revision_requested":
      return "warning";
    case "completed":
      return "success";
    case "rejected":
      return "destructive";
    case "cancelled":
      return "secondary";
  }
}

function getPaymentBadgeVariant(
  status: OverallRequestPaymentStatus | PaymentReceiptStatus,
): "success" | "warning" | "destructive" | "outline" {
  switch (status) {
    case "confirmed":
      return "success";
    case "pending_review":
      return "warning";
    case "rejected":
      return "destructive";
    default:
      return "outline";
  }
}

function getActorIcon(actorType: AdminRequestHistoryActorType) {
  switch (actorType) {
    case "admin":
      return ShieldAlert;
    case "provider":
      return Wrench;
    case "system":
      return Bot;
    default:
      return User;
  }
}

function getActorBadgeVariant(
  actorType: AdminRequestHistoryActorType,
): "destructive" | "info" | "secondary" | "outline" {
  switch (actorType) {
    case "admin":
      return "destructive";
    case "provider":
      return "info";
    case "system":
      return "secondary";
    default:
      return "outline";
  }
}

function formatDateTime(iso: string | null | undefined, locale: Locale): string {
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

export function AdminRequestDetailView({
  detail,
  canManageRequests,
  canManageDisputes = false,
  canResolveDisputes = false,
  locale,
}: AdminRequestDetailViewProps) {
  const t = useTranslations("AdminRequests");
  const router = useRouter();
  const [isRefreshing, startTransition] = React.useTransition();

  const [forceCancelOpen, setForceCancelOpen] = React.useState(false);
  const [activeResolveDispute, setActiveResolveDispute] =
    React.useState<RequestDisputeItem | null>(null);
  const [holdFormOpen, setHoldFormOpen] = React.useState(false);
  const [holdReason, setHoldReason] = React.useState("");
  const [isUpdatingHold, setIsUpdatingHold] = React.useState(false);
  const [loadingDeliveryFileId, setLoadingDeliveryFileId] = React.useState<
    string | null
  >(null);
  const [feedback, setFeedback] = React.useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const [previewState, setPreviewState] = React.useState<{
    open: boolean;
    loading: boolean;
    fileName: string;
    mimeType: string;
    signedUrl: string | null;
    error: string | null;
  }>({
    open: false,
    loading: false,
    fileName: "",
    mimeType: "",
    signedUrl: null,
    error: null,
  });

  const serviceTitle =
    locale === "en" && detail.service.titleEn
      ? detail.service.titleEn
      : detail.service.titleAr;

  const handleOpenReceiptPreview = async (
    receiptId: string,
    fileName: string,
    mimeType: string,
  ) => {
    setPreviewState({
      open: true,
      loading: true,
      fileName,
      mimeType,
      signedUrl: null,
      error: null,
    });

    const res = await getAdminPaymentReceiptSignedUrlAction(receiptId, locale);
    if (!res.success) {
      setPreviewState((prev) => ({
        ...prev,
        loading: false,
        error: res.error.message,
      }));
      return;
    }

    setPreviewState({
      open: true,
      loading: false,
      fileName: res.data.fileName,
      mimeType: res.data.mimeType,
      signedUrl: res.data.signedUrl,
      error: null,
    });
  };

  const handleForceCancelSuccess = (message: string) => {
    setFeedback({ type: "success", message });
    startTransition(() => {
      router.refresh();
    });
  };

  const handleOpenDeliveryFile = async (fileId: string) => {
    setLoadingDeliveryFileId(fileId);
    setFeedback(null);
    const res = await getAdminDeliveryFileSignedUrlAction(fileId, locale);
    setLoadingDeliveryFileId(null);

    if (!res.success) {
      setFeedback({ type: "error", message: res.error.message });
      return;
    }

    window.open(res.data.signedUrl, "_blank", "noopener,noreferrer");
  };

  const handleToggleEvidenceHold = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isUpdatingHold) return;
    const trimmed = holdReason.trim();
    if (trimmed.length < MIN_ADMIN_EVIDENCE_HOLD_REASON_LENGTH) {
      setFeedback({
        type: "error",
        message: t("validation.disputeNoteMinLength"),
      });
      return;
    }

    setIsUpdatingHold(true);
    setFeedback(null);
    const nextHold = !Boolean(detail.evidencePreservationHold);
    const res = await adminSetRequestEvidenceHoldAction(
      {
        requestId: detail.id,
        hold: nextHold,
        reason: trimmed,
      },
      locale,
    );
    setIsUpdatingHold(false);

    if (!res.success) {
      setFeedback({ type: "error", message: res.error.message });
      return;
    }

    setHoldFormOpen(false);
    setHoldReason("");
    setFeedback({
      type: "success",
      message: nextHold
        ? t("feedback.evidenceHoldEnabledSuccess")
        : t("feedback.evidenceHoldLiftedSuccess"),
    });
    startTransition(() => {
      router.refresh();
    });
  };

  const latestDelivery = detail.deliveries?.[0] ?? null;
  const disputes = detail.disputes ?? [];
  const canExceptionalComplete =
    detail.status === "delivered" &&
    latestDelivery?.reviewStatus === "pending_review" &&
    detail.payment.paymentGate?.canCompleteOrder === true;

  return (
    <div className="space-y-6">
      {/* Top Bar: Back + Header + Force Cancel Intervention */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-2">
          <Button asChild variant="ghost" size="sm" className="-ms-2 gap-1.5">
            <Link href="/admin/requests">
              {locale === "ar" ? (
                <ArrowRight className="size-4" aria-hidden="true" />
              ) : (
                <ArrowLeft className="size-4" aria-hidden="true" />
              )}
              {t("detail.backToList")}
            </Link>
          </Button>

          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">
              {serviceTitle}
            </h2>
            <Badge variant={getStatusBadgeVariant(detail.status)}>
              {t(`statuses.${detail.status}`)}
            </Badge>
            {detail.hasActiveDispute ? (
              <Badge variant="destructive" className="gap-1">
                <ShieldAlert className="size-3" aria-hidden="true" />
                {t("disputes.activeDisputeBadge")}
              </Badge>
            ) : null}
            {detail.evidencePreservationHold ? (
              <Badge variant="warning" className="gap-1">
                <Lock className="size-3" aria-hidden="true" />
                {t("disputes.evidenceHoldBadge")}
              </Badge>
            ) : null}
            {isRefreshing ? (
              <Loader2 className="size-4 animate-spin text-muted-foreground" />
            ) : null}
          </div>

          <p className="font-mono text-xs text-muted-foreground">
            {t("detail.requestIdLabel")}: {detail.id}
          </p>
        </div>

        {/* Admin Emergency Intervention Action */}
        <div className="flex flex-wrap items-center gap-2">
          {canManageRequests && detail.canForceCancel ? (
            <Button
              type="button"
              variant="destructive"
              onClick={() => setForceCancelOpen(true)}
              className="gap-2"
            >
              <Ban className="size-4" aria-hidden="true" />
              {t("actions.forceCancel")}
            </Button>
          ) : !detail.canForceCancel ? (
            <Badge variant="outline" className="py-1.5 text-xs">
              {t("detail.terminalReadOnlyBadge")}
            </Badge>
          ) : null}
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback ? (
        <Alert
          variant={feedback.type === "error" ? "destructive" : "default"}
          className={cn(
            feedback.type === "success" &&
              "border-success/40 bg-success-subtle/40 text-foreground",
          )}
        >
          <CheckCircle2 className="size-4" aria-hidden="true" />
          <AlertTitle>
            {feedback.type === "success"
              ? t("feedback.successBannerTitle")
              : t("feedback.errorBannerTitle")}
          </AlertTitle>
          <AlertDescription className="flex items-center justify-between gap-3">
            <span>{feedback.message}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7 shrink-0"
              onClick={() => setFeedback(null)}
              aria-label={t("actions.close")}
            >
              <X className="size-3.5" aria-hidden="true" />
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {/* Auto-Cancel Urgency Warning Banner */}
      {detail.expiryState === "overdue" ? (
        <Alert variant="destructive">
          <AlertTriangle className="size-4" aria-hidden="true" />
          <AlertTitle>{t("autoCancel.overdueTitle")}</AlertTitle>
          <AlertDescription>
            {t("detail.overdueBannerDesc", {
              deadline: formatDateTime(detail.autoCancelAt, locale),
              days: detail.autoCancelDays,
            })}
          </AlertDescription>
        </Alert>
      ) : detail.expiryState === "expiring_soon" ? (
        <Alert className="border-warning/60 bg-warning-subtle/30 text-foreground">
          <Clock className="size-4 text-warning-subtle-foreground" aria-hidden="true" />
          <AlertTitle>{t("autoCancel.expiringSoonTitle")}</AlertTitle>
          <AlertDescription>
            {t("detail.expiringSoonBannerDesc", {
              deadline: formatDateTime(detail.autoCancelAt, locale),
            })}
          </AlertDescription>
        </Alert>
      ) : null}

      {/* Core Request Info + Participants */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Left 2 Columns: Request Details + Payment + Status Timeline */}
        <div className="space-y-6 lg:col-span-2">
          {/* Request Overview */}
          <Card className="border border-border/80">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <FileText className="size-4 text-primary" aria-hidden="true" />
                {t("detail.requestOverviewTitle")}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <p className="text-xs font-medium text-muted-foreground">
                  {t("detail.descriptionLabel")}
                </p>
                <p className="mt-1.5 whitespace-pre-wrap rounded-xl border border-border/70 bg-muted/20 p-3.5 text-sm leading-relaxed text-foreground">
                  {detail.description}
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-lg border border-border/70 p-3">
                  <p className="text-[11px] text-muted-foreground">
                    {t("detail.deliveryTypeLabel")}
                  </p>
                  <p className="mt-1 text-sm font-medium text-foreground">
                    {t(`deliveryTypes.${detail.deliveryType}`)}
                  </p>
                </div>

                <div className="rounded-lg border border-border/70 p-3">
                  <p className="text-[11px] text-muted-foreground">
                    {t("detail.locationLabel")}
                  </p>
                  <p className="mt-1 inline-flex items-center gap-1 text-sm font-medium text-foreground">
                    <MapPin className="size-3.5 shrink-0 text-muted-foreground" />
                    <span>{detail.location || t("detail.notSpecified")}</span>
                  </p>
                </div>

                <div className="rounded-lg border border-border/70 p-3">
                  <p className="text-[11px] text-muted-foreground">
                    {t("detail.createdAtLabel")}
                  </p>
                  <p className="mt-1 text-xs font-medium text-foreground">
                    {formatDateTime(detail.createdAt, locale)}
                  </p>
                </div>

                <div className="rounded-lg border border-border/70 p-3">
                  <p className="text-[11px] text-muted-foreground">
                    {t("detail.updatedAtLabel")}
                  </p>
                  <p className="mt-1 text-xs font-medium text-foreground">
                    {formatDateTime(detail.updatedAt, locale)}
                  </p>
                </div>
              </div>

              {/* Customer Confirmation Status & Active Holds Summary */}
              <div className="grid grid-cols-1 gap-3 rounded-xl border border-border/75 bg-muted/20 p-3.5 sm:grid-cols-3">
                <div>
                  <p className="text-[11px] text-muted-foreground">
                    {t("detail.customerConfirmationLabel")}
                  </p>
                  <p className="mt-1 text-xs font-semibold text-foreground">
                    {detail.status === "completed" && detail.completedAt
                      ? t("detail.customerConfirmedAt", {
                          date: formatDateTime(detail.completedAt, locale),
                        })
                      : detail.status === "delivered"
                        ? t("detail.awaitingCustomerConfirmation")
                        : t("detail.notConfirmedYet")}
                  </p>
                  {detail.completedByName ? (
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      {t("detail.completedByLabel")}: {detail.completedByName}
                    </p>
                  ) : null}
                </div>

                <div>
                  <p className="text-[11px] text-muted-foreground">
                    {t("disputes.disputeStatusFieldLabel")}
                  </p>
                  <div className="mt-1">
                    {detail.hasActiveDispute ? (
                      <Badge variant="destructive" className="text-[11px]">
                        {t("disputes.activeDisputeBadge")}
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="text-[11px]">
                        {t("disputes.noActiveDispute")}
                      </Badge>
                    )}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <p className="text-[11px] text-muted-foreground">
                    {t("disputes.evidenceHoldFieldLabel")}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant={
                        detail.evidencePreservationHold ? "warning" : "outline"
                      }
                      className="text-[11px]"
                    >
                      {detail.evidencePreservationHold
                        ? t("disputes.evidenceHoldActive")
                        : t("disputes.evidenceHoldInactive")}
                    </Badge>
                    {canManageDisputes &&
                    (!detail.evidencePreservationHold ||
                      !detail.hasActiveDispute) ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 px-2 text-[11px]"
                        onClick={() => setHoldFormOpen((prev) => !prev)}
                      >
                        {detail.evidencePreservationHold
                          ? t("disputes.liftHoldButton")
                          : t("disputes.enableHoldButton")}
                      </Button>
                    ) : null}
                  </div>
                </div>
              </div>

              {holdFormOpen && canManageDisputes ? (
                <form
                  onSubmit={handleToggleEvidenceHold}
                  className="space-y-2.5 rounded-xl border border-warning/40 bg-warning-subtle/20 p-3.5"
                >
                  <Label
                    htmlFor="admin-evidence-hold-reason"
                    className="text-xs font-semibold"
                  >
                    {detail.evidencePreservationHold
                      ? t("disputes.liftHoldReasonLabel")
                      : t("disputes.enableHoldReasonLabel")}
                  </Label>
                  <Textarea
                    id="admin-evidence-hold-reason"
                    value={holdReason}
                    onChange={(e) => setHoldReason(e.target.value)}
                    placeholder={t("disputes.holdReasonPlaceholder")}
                    rows={2}
                    disabled={isUpdatingHold}
                    required
                  />
                  <div className="flex items-center justify-end gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setHoldFormOpen(false)}
                      disabled={isUpdatingHold}
                    >
                      {t("actions.cancel")}
                    </Button>
                    <Button
                      type="submit"
                      size="sm"
                      disabled={isUpdatingHold}
                      className="gap-1.5"
                    >
                      {isUpdatingHold ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Lock className="size-3.5" />
                      )}
                      {t("disputes.saveHoldButton")}
                    </Button>
                  </div>
                </form>
              ) : null}
            </CardContent>
          </Card>

          {/* Payment Terms & Transfer Receipts */}
          <Card className="border border-border/80">
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <Receipt className="size-4 text-primary" aria-hidden="true" />
                {t("detail.paymentSectionTitle")}
              </CardTitle>
              <Badge
                variant={getPaymentBadgeVariant(detail.payment.overallStatus)}
              >
                {t(`paymentStatus.${detail.payment.overallStatus}`)}
              </Badge>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-lg border border-border/70 bg-muted/20 p-3">
                  <p className="text-[11px] text-muted-foreground">
                    {t("detail.agreedAmountLabel")}
                  </p>
                  <p className="mt-1 text-sm font-semibold text-foreground">
                    {detail.payment.agreementIsFree
                      ? t("detail.freeAgreementLabel")
                      : detail.payment.agreedAmount !== null
                        ? formatTransferAmount(
                            detail.payment.agreedAmount,
                            detail.payment.agreedCurrency,
                            locale,
                          )
                        : t("detail.notAgreedYet")}
                  </p>
                </div>

                <div className="rounded-lg border border-border/70 bg-muted/20 p-3">
                  <p className="text-[11px] text-muted-foreground">
                    {t("detail.agreementStatusLabel")}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <Badge
                      variant={
                        detail.payment.agreementStatus === "approved"
                          ? "success"
                          : detail.payment.agreementStatus === "proposed"
                            ? "warning"
                            : "outline"
                      }
                      className="text-[11px]"
                    >
                      {t(
                        `agreementStatuses.${detail.payment.agreementStatus ?? "not_set"}`,
                      )}
                    </Badge>
                    {(detail.payment.agreementVersion ?? 0) > 0 ? (
                      <span className="font-mono text-[11px] text-muted-foreground">
                        v{detail.payment.agreementVersion}
                      </span>
                    ) : null}
                  </div>
                </div>

                <div className="rounded-lg border border-border/70 bg-muted/20 p-3">
                  <p className="text-[11px] text-muted-foreground">
                    {t("detail.paymentTimingLabel")}
                  </p>
                  <p className="mt-1 text-sm font-semibold text-foreground">
                    {t(`paymentTiming.${detail.payment.paymentTiming}`)}
                  </p>
                </div>

                <div className="rounded-lg border border-border/70 bg-muted/20 p-3">
                  <p className="text-[11px] text-muted-foreground">
                    {t("detail.receiptsUploadedLabel")}
                  </p>
                  <p className="mt-1 text-sm font-semibold text-foreground">
                    {detail.payment.receipts.length}
                  </p>
                </div>
              </div>

              {detail.payment.paymentGate ? (
                <div className="grid grid-cols-1 gap-3 rounded-xl border border-border/75 bg-surface/65 p-3.5 text-xs sm:grid-cols-3">
                  <div>
                    <p className="text-[11px] text-muted-foreground">
                      {t("detail.confirmedAmountLabel")}
                    </p>
                    <p className="mt-1 text-sm font-semibold text-success-subtle-foreground">
                      {formatTransferAmount(
                        detail.payment.paymentGate.confirmedAmount,
                        detail.payment.paymentGate.agreedCurrency,
                        locale,
                      )}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-muted-foreground">
                      {t("detail.pendingReviewAmountLabel")}
                    </p>
                    <p className="mt-1 text-sm font-semibold text-warning-subtle-foreground">
                      {formatTransferAmount(
                        detail.payment.paymentGate.pendingReviewAmount,
                        detail.payment.paymentGate.agreedCurrency,
                        locale,
                      )}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-muted-foreground">
                      {t("detail.outstandingAmountLabel")}
                    </p>
                    <p className="mt-1 text-sm font-semibold text-foreground">
                      {detail.payment.paymentGate.remainingAmount !== null
                        ? formatTransferAmount(
                            detail.payment.paymentGate.remainingAmount,
                            detail.payment.paymentGate.agreedCurrency,
                            locale,
                          )
                        : "—"}
                    </p>
                  </div>
                </div>
              ) : null}

              {detail.payment.agreementApprovedAt ? (
                <p className="text-xs text-muted-foreground">
                  {t("detail.agreementApprovedAtLabel")}:{" "}
                  <span className="font-medium text-foreground">
                    {formatDateTime(detail.payment.agreementApprovedAt, locale)}
                  </span>
                </p>
              ) : null}

              {detail.payment.paymentTermsNote ? (
                <div className="rounded-lg border border-border/70 bg-muted/20 p-3 text-xs">
                  <p className="font-medium text-muted-foreground">
                    {t("detail.paymentTermsNoteLabel")}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap text-foreground">
                    {detail.payment.paymentTermsNote}
                  </p>
                </div>
              ) : null}

              <Separator />

              <div className="space-y-3">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {t("detail.receiptsTitle")}
                </h4>

                {detail.payment.receipts.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border/80 py-6 text-center text-xs text-muted-foreground">
                    {t("detail.noReceipts")}
                  </p>
                ) : (
                  <div className="space-y-3">
                    {detail.payment.receipts.map((receipt) => (
                      <div
                        key={receipt.id}
                        className="rounded-xl border border-border/80 bg-card p-3.5 text-xs"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold text-foreground">
                                {formatTransferAmount(
                                  receipt.transferredAmount,
                                  receipt.currencyCode,
                                  locale,
                                )}
                              </span>
                              <Badge
                                variant={getPaymentBadgeVariant(receipt.status)}
                              >
                                {t(`receiptStatus.${receipt.status}`)}
                              </Badge>
                            </div>
                            <p className="text-muted-foreground">
                              {receipt.transferChannelName} ·{" "}
                              {t("detail.senderLabel")}: {receipt.senderName}
                            </p>
                          </div>

                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="gap-1.5"
                            onClick={() =>
                              void handleOpenReceiptPreview(
                                receipt.id,
                                receipt.receiptFileName,
                                receipt.receiptMimeType,
                              )
                            }
                          >
                            <Eye className="size-3.5" aria-hidden="true" />
                            {t("actions.previewReceipt")}
                          </Button>
                        </div>

                        <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
                          <span>
                            {t("detail.transferDateLabel")}:{" "}
                            {receipt.transferDate}
                          </span>
                          {receipt.transferReference ? (
                            <span className="font-mono">
                              {t("detail.referenceLabel")}:{" "}
                              {receipt.transferReference}
                            </span>
                          ) : null}
                          <span>
                            {receipt.receiptFileName} (
                            {formatFileSize(receipt.receiptFileSize)})
                          </span>
                          {receipt.customerTransferConfirmedAt ? (
                            <span>
                              {t("detail.customerDeclaredTransferLabel")}:{" "}
                              {formatDateTime(
                                receipt.customerTransferConfirmedAt,
                                locale,
                              )}
                            </span>
                          ) : null}
                        </div>

                        {receipt.customerNote ? (
                          <p className="mt-2 rounded-md bg-muted/40 p-2 text-foreground">
                            {receipt.customerNote}
                          </p>
                        ) : null}

                        {receipt.rejectionReason ? (
                          <p className="mt-2 rounded-md bg-destructive/10 p-2 text-destructive">
                            {t("detail.rejectionReasonLabel")}:{" "}
                            {receipt.rejectionReason}
                          </p>
                        ) : null}

                        {receipt.providerReviewNote ? (
                          <p className="mt-2 rounded-md bg-muted/40 p-2 text-muted-foreground">
                            {t("detail.providerNoteLabel")}:{" "}
                            {receipt.providerReviewNote}
                          </p>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Complete Chronological `request_status_history` Timeline */}
          <Card className="border border-border/80">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <History className="size-4 text-primary" aria-hidden="true" />
                {t("detail.statusTimelineTitle")}
              </CardTitle>
            </CardHeader>
            <CardContent>
              {detail.history.length === 0 ? (
                <p className="py-4 text-center text-xs text-muted-foreground">
                  {t("detail.noHistory")}
                </p>
              ) : (
                <ol className="relative space-y-5 border-s-2 border-border ps-6">
                  {detail.history.map((entry) => {
                    const ActorIcon = getActorIcon(entry.actorType);
                    return (
                      <li key={entry.id} className="relative">
                        <span
                          className={cn(
                            "absolute -start-[33px] top-0.5 flex size-6 items-center justify-center rounded-full border-2 border-background shadow-xs",
                            entry.actorType === "admin"
                              ? "bg-destructive text-destructive-foreground"
                              : entry.actorType === "system"
                                ? "bg-warning text-warning-foreground"
                                : "bg-brand text-brand-foreground",
                          )}
                        >
                          <ActorIcon className="size-3" aria-hidden="true" />
                        </span>

                        <div className="space-y-1.5 rounded-xl border border-border/70 bg-card p-3.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {entry.previousStatus ? (
                                <>
                                  <Badge
                                    variant={getStatusBadgeVariant(
                                      entry.previousStatus,
                                    )}
                                    className="text-[11px]"
                                  >
                                    {t(`statuses.${entry.previousStatus}`)}
                                  </Badge>
                                  <span className="text-xs text-muted-foreground">
                                    →
                                  </span>
                                </>
                              ) : null}
                              <Badge
                                variant={getStatusBadgeVariant(entry.newStatus)}
                                className="text-[11px]"
                              >
                                {t(`statuses.${entry.newStatus}`)}
                              </Badge>

                              <Badge
                                variant={getActorBadgeVariant(entry.actorType)}
                                className="text-[10px]"
                              >
                                {t(`actorTypes.${entry.actorType}`)}
                              </Badge>

                              {entry.reasonCode === "admin_force_cancelled" ? (
                                <Badge
                                  variant="destructive"
                                  className="text-[10px]"
                                >
                                  {t("detail.reasonCodeAdminForceCancel")}
                                </Badge>
                              ) : entry.reasonCode ===
                                "auto_cancelled_unaccepted" ? (
                                <Badge variant="warning" className="text-[10px]">
                                  {t("detail.reasonCodeAutoCancel")}
                                </Badge>
                              ) : entry.reasonCode ===
                                "dispute_resolved_cancelled" ? (
                                <Badge
                                  variant="destructive"
                                  className="text-[10px]"
                                >
                                  {t("detail.reasonCodeDisputeCancelled")}
                                </Badge>
                              ) : entry.reasonCode ===
                                "dispute_resolved_completed" ? (
                                <Badge variant="success" className="text-[10px]">
                                  {t("detail.reasonCodeDisputeCompleted")}
                                </Badge>
                              ) : null}
                            </div>

                            <time className="text-xs text-muted-foreground">
                              {formatDateTime(entry.createdAt, locale)}
                            </time>
                          </div>

                          {entry.actorName ? (
                            <p className="text-xs text-muted-foreground">
                              {t("detail.actorByLabel")}:{" "}
                              <span className="font-medium text-foreground">
                                {entry.actorName}
                              </span>
                            </p>
                          ) : null}

                          {entry.reason ? (
                            <p className="rounded-lg bg-muted/40 p-2.5 text-xs text-foreground">
                              {entry.reason}
                            </p>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </CardContent>
          </Card>

          {/* Audited Disputes & Administrative Assistance Workflow (WP03) */}
          {disputes.length > 0 ? (
            <Card className="border border-destructive/35">
              <CardHeader>
                <CardTitle className="flex items-center justify-between gap-2 text-base">
                  <span className="flex items-center gap-2">
                    <Gavel className="size-4 text-destructive" aria-hidden="true" />
                    {t("disputes.sectionTitle")}
                  </span>
                  <Badge variant="outline" className="font-mono text-xs">
                    {disputes.length}
                  </Badge>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {disputes.map((dispute) => {
                  const isOpen =
                    dispute.status === "open" ||
                    dispute.status === "under_review";
                  return (
                    <div
                      key={dispute.id}
                      className={cn(
                        "space-y-2.5 rounded-xl border p-3.5 text-xs",
                        isOpen
                          ? "border-destructive/40 bg-destructive/5"
                          : "border-border/75 bg-muted/20",
                      )}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge
                            variant={isOpen ? "destructive" : "secondary"}
                            className="text-[11px]"
                          >
                            {t(`disputes.statuses.${dispute.status}`)}
                          </Badge>
                          <Badge variant="outline" className="text-[11px]">
                            {t(`disputes.categories.${dispute.reasonCategory}`)}
                          </Badge>
                          <Badge variant="outline" className="text-[10px]">
                            {t(`actorTypes.${dispute.openedByRole}`)}
                            {dispute.openedByName
                              ? `: ${dispute.openedByName}`
                              : ""}
                          </Badge>
                        </div>
                        <span className="text-muted-foreground">
                          {formatDateTime(dispute.createdAt, locale)}
                        </span>
                      </div>

                      <p className="whitespace-pre-line break-words text-foreground">
                        {dispute.summary}
                      </p>

                      {dispute.resolutionNote ? (
                        <div className="space-y-1 rounded-lg border border-border/70 bg-background/80 p-2.5">
                          <p className="font-semibold text-muted-foreground">
                            {t("disputes.resolutionNoteLabel")}
                            {dispute.resolvedByName
                              ? ` (${dispute.resolvedByName})`
                              : ""}
                            {dispute.resolvedAt
                              ? ` · ${formatDateTime(dispute.resolvedAt, locale)}`
                              : ""}
                          </p>
                          <p className="whitespace-pre-line text-foreground">
                            {dispute.resolutionNote}
                          </p>
                        </div>
                      ) : null}

                      {isOpen && canResolveDisputes ? (
                        <div className="flex justify-end pt-1">
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => setActiveResolveDispute(dispute)}
                            className="gap-1.5"
                          >
                            <Gavel className="size-3.5" aria-hidden="true" />
                            {t("disputes.resolveButton")}
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          ) : null}

          {/* Read-Only Work Deliveries Oversight (WP01 / WP03 — Admins never complete orders outside audited disputes) */}
          {detail.deliveries && detail.deliveries.length > 0 ? (
            <Card className="border border-border/80">
              <CardHeader>
                <CardTitle className="flex items-center justify-between gap-2 text-base">
                  <span>{t("detail.deliveriesSectionTitle")}</span>
                  <Badge variant="outline" className="font-mono text-xs">
                    {detail.deliveries.length}
                  </Badge>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {detail.deliveries.map((del) => (
                  <div
                    key={del.id}
                    className="space-y-2.5 rounded-lg border border-border/75 bg-muted/20 p-3.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="secondary" className="font-mono text-[11px]">
                          v{del.versionNumber}
                        </Badge>
                        <Badge
                          variant={
                            del.reviewStatus === "accepted"
                              ? "success"
                              : del.reviewStatus === "revision_requested"
                                ? "warning"
                                : "info"
                          }
                          className="text-[11px]"
                        >
                          {t(`deliveryReviewStatuses.${del.reviewStatus}`)}
                        </Badge>
                        <Badge variant="outline" className="text-[10px]">
                          {t(`deliveryModes.${del.deliveryMode}`)}
                        </Badge>
                      </div>
                      <span className="text-muted-foreground">
                        {formatDateTime(del.createdAt, locale)}
                      </span>
                    </div>
                    <p className="whitespace-pre-line break-words text-foreground">
                      {del.summary}
                    </p>
                    {del.completionProofNote ? (
                      <p className="whitespace-pre-line rounded bg-background/70 p-2 text-muted-foreground">
                        {del.completionProofNote}
                      </p>
                    ) : null}
                    {del.files.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {del.files.map((f) => (
                          <Button
                            key={f.id}
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={loadingDeliveryFileId === f.id}
                            onClick={() => void handleOpenDeliveryFile(f.id)}
                            className="h-7 gap-1.5 font-mono text-[11px]"
                          >
                            {loadingDeliveryFileId === f.id ? (
                              <Loader2 className="size-3 animate-spin" />
                            ) : (
                              <Download className="size-3" aria-hidden="true" />
                            )}
                            <span>{f.fileName}</span>
                            <span className="text-muted-foreground">
                              ({formatFileSize(f.fileSize)})
                            </span>
                          </Button>
                        ))}
                      </div>
                    ) : null}
                    {del.externalLinks.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {del.externalLinks.map((link, idx) => (
                          <a
                            key={`${del.id}-link-${idx}`}
                            href={link.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-[11px] font-medium text-primary hover:underline"
                          >
                            <ExternalLink className="size-3" aria-hidden="true" />
                            <span>{link.label || link.url}</span>
                          </a>
                        ))}
                      </div>
                    ) : null}
                    {del.customerFeedback ? (
                      <p className="rounded border border-warning/35 bg-warning-subtle/50 p-2 text-foreground">
                        {del.customerFeedback}
                      </p>
                    ) : null}
                  </div>
                ))}
              </CardContent>
            </Card>
          ) : null}

          {/* Permission-Scoped Admin Audit Trail */}
          {detail.canReadAudit ? (
            <Card className="border border-border/80">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <ShieldCheck className="size-4 text-brand-text" aria-hidden="true" />
                  {t("detail.auditSectionTitle")}
                </CardTitle>
              </CardHeader>
              <CardContent>
                {detail.auditLogs.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {t("detail.auditEmpty")}
                  </p>
                ) : (
                  <ul className="space-y-2.5">
                    {detail.auditLogs.map((log) => (
                      <li
                        key={log.id}
                        className="rounded-lg border border-border/70 bg-muted/20 p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-foreground">
                            {log.actionType}
                          </span>
                          <span className="text-muted-foreground">
                            {log.adminName} ·{" "}
                            {formatDateTime(log.createdAt, locale)}
                          </span>
                        </div>
                        {log.reason ? (
                          <p className="mt-1.5 text-muted-foreground">
                            {log.reason}
                          </p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          ) : null}
        </div>

        {/* Right Sidebar: Customer, Provider, and Service Cards */}
        <div className="space-y-4">
          {/* Customer Card */}
          <Card className="border border-border/80">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
              <CardTitle className="text-sm font-semibold">
                {t("detail.customerCardTitle")}
              </CardTitle>
              <Link
                href={`/admin/users/${detail.customer.id}`}
                className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
              >
                {t("detail.inspectAccount")}
                <ExternalLink className="size-3" aria-hidden="true" />
              </Link>
            </CardHeader>
            <CardContent className="space-y-2.5">
              <div className="flex items-center gap-3">
                <Avatar className="size-10 border border-border">
                  <AvatarImage
                    src={detail.customer.avatarUrl ?? undefined}
                    alt={detail.customer.fullName}
                  />
                  <AvatarFallback className="text-xs font-semibold">
                    {detail.customer.fullName.slice(0, 2).toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-foreground">
                    {detail.customer.fullName}
                  </p>
                  {detail.customer.email ? (
                    <p className="truncate text-xs text-muted-foreground">
                      {detail.customer.email}
                    </p>
                  ) : null}
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Badge
                  variant={
                    detail.customer.accountStatus === "suspended"
                      ? "destructive"
                      : "success"
                  }
                  className="text-[11px]"
                >
                  {detail.customer.accountStatus === "suspended"
                    ? t("detail.accountSuspended")
                    : t("detail.accountActive")}
                </Badge>
                {detail.customer.city ? (
                  <Badge variant="outline" className="text-[11px]">
                    {detail.customer.city}
                  </Badge>
                ) : null}
              </div>
            </CardContent>
          </Card>

          {/* Provider Card */}
          <Card className="border border-border/80">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
              <CardTitle className="text-sm font-semibold">
                {t("detail.providerCardTitle")}
              </CardTitle>
              <Link
                href={`/admin/providers/${detail.provider.id}`}
                className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
              >
                {t("detail.inspectProvider")}
                <ExternalLink className="size-3" aria-hidden="true" />
              </Link>
            </CardHeader>
            <CardContent className="space-y-2.5">
              <div className="flex items-center gap-3">
                <Avatar className="size-10 border border-border">
                  <AvatarImage
                    src={detail.provider.avatarUrl ?? undefined}
                    alt={detail.provider.displayName}
                  />
                  <AvatarFallback className="text-xs font-semibold">
                    {detail.provider.displayName.slice(0, 2).toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-foreground">
                    {detail.provider.displayName}
                  </p>
                  <p className="truncate font-mono text-[11px] text-muted-foreground">
                    /{detail.provider.slug}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {detail.provider.verificationStatus === "verified" ? (
                  <Badge variant="success" className="gap-1 text-[11px]">
                    <ShieldCheck className="size-3" aria-hidden="true" />
                    {t("detail.providerVerified")}
                  </Badge>
                ) : null}
                {detail.provider.isPublished === false ? (
                  <Badge variant="warning" className="text-[11px]">
                    {t("detail.providerUnpublished")}
                  </Badge>
                ) : null}
                {detail.provider.accountStatus === "suspended" ? (
                  <Badge variant="destructive" className="text-[11px]">
                    {t("detail.accountSuspended")}
                  </Badge>
                ) : null}
              </div>
            </CardContent>
          </Card>

          {/* Service Card */}
          <Card className="border border-border/80">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
              <CardTitle className="flex items-center gap-1.5 text-sm font-semibold">
                <Briefcase className="size-4 text-primary" aria-hidden="true" />
                {t("detail.serviceCardTitle")}
              </CardTitle>
              <Link
                href={`/admin/services?q=${encodeURIComponent(detail.service.slug)}`}
                className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
              >
                {t("detail.inspectService")}
                <ExternalLink className="size-3" aria-hidden="true" />
              </Link>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              <p className="text-sm font-semibold text-foreground">
                {serviceTitle}
              </p>
              {detail.service.categoryNameAr || detail.service.categoryNameEn ? (
                <p className="text-muted-foreground">
                  {locale === "ar"
                    ? detail.service.categoryNameAr
                    : detail.service.categoryNameEn}
                </p>
              ) : null}
              {detail.service.pricingModel ? (
                <p className="font-medium text-foreground">
                  {formatServicePrice(
                    detail.service.priceAmount ?? null,
                    detail.service.currencyCode ?? "YER",
                    detail.service.pricingUnit ?? null,
                    locale,
                    detail.service.pricingModel,
                  )}
                </p>
              ) : null}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Signed Receipt Preview Dialog */}
      <Dialog
        open={previewState.open}
        onOpenChange={(open) =>
          setPreviewState((prev) => ({ ...prev, open }))
        }
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t("detail.receiptPreviewTitle")}</DialogTitle>
            <DialogDescription>{previewState.fileName}</DialogDescription>
          </DialogHeader>

          {previewState.loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="size-6 animate-spin text-primary" />
            </div>
          ) : previewState.error ? (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" aria-hidden="true" />
              <AlertTitle>{t("feedback.errorBannerTitle")}</AlertTitle>
              <AlertDescription>{previewState.error}</AlertDescription>
            </Alert>
          ) : previewState.signedUrl ? (
            <div className="space-y-3">
              {previewState.mimeType === "application/pdf" ? (
                <iframe
                  src={previewState.signedUrl}
                  title={previewState.fileName}
                  className="h-[60vh] w-full rounded-lg border border-border"
                />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={previewState.signedUrl}
                  alt={previewState.fileName}
                  className="max-h-[65vh] w-full rounded-lg border border-border object-contain"
                />
              )}
              <div className="flex justify-end">
                <Button asChild variant="outline" size="sm" className="gap-1.5">
                  <a
                    href={previewState.signedUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <ExternalLink className="size-3.5" aria-hidden="true" />
                    {t("actions.openInNewTab")}
                  </a>
                </Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Admin Force Cancel Dialog */}
      <AdminForceCancelDialog
        open={forceCancelOpen}
        target={{
          id: detail.id,
          status: detail.status,
          serviceTitle,
          customerName: detail.customer.fullName,
          providerName: detail.provider.displayName,
        }}
        locale={locale}
        onOpenChange={setForceCancelOpen}
        onSuccess={handleForceCancelSuccess}
      />

      {/* Admin Audited Dispute Resolution Dialog */}
      <AdminDisputeResolutionDialog
        open={Boolean(activeResolveDispute)}
        dispute={activeResolveDispute}
        canExceptionalComplete={canExceptionalComplete}
        canCancelOrder={detail.canForceCancel}
        locale={locale}
        onOpenChange={(open) => !open && setActiveResolveDispute(null)}
        onSuccess={handleForceCancelSuccess}
      />
    </div>
  );
}
