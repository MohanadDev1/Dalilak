"use client";

import * as React from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FileText,
  History,
  Image as ImageIcon,
  Loader2,
  Lock,
  PackageCheck,
  Receipt,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  User,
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
import { Separator } from "@/components/ui/separator";
import { Link } from "@/lib/i18n/navigation";
import { startNavigationProgress } from "@/lib/navigation-progress";
import type { Locale } from "@/types";
import type { PaymentReceiptStatus } from "@/types/payment";
import {
  getAdminPaymentDeliveryFileSignedUrlAction,
  getAdminPaymentReceiptSignedUrlAction,
} from "../actions/payment-admin-actions";
import type {
  AdminPaymentReceiptDetail,
  AdminPaymentSignedUrlResult,
} from "../types";

export interface AdminPaymentReceiptDetailViewProps {
  detail: AdminPaymentReceiptDetail;
  locale: Locale;
  showBackLink?: boolean;
}

function formatMoney(amount: number, currency: string, locale: Locale): string {
  try {
    return `${new Intl.NumberFormat(locale === "ar" ? "ar-YE" : "en-US", {
      maximumFractionDigits: 2,
    }).format(amount)} ${currency}`;
  } catch {
    return `${amount} ${currency}`;
  }
}

function formatDateTime(iso: string, locale: Locale): string {
  try {
    return new Intl.DateTimeFormat(locale === "ar" ? "ar-YE" : "en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export type NormalizedAdminPaymentRequestStatus =
  | "pending"
  | "accepted"
  | "in_progress"
  | "delivered"
  | "revision_requested"
  | "completed"
  | "rejected"
  | "cancelled";

export function normalizePaymentRequestStatus(
  raw: string | null | undefined,
): NormalizedAdminPaymentRequestStatus {
  const s = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (s === "accepted") return "accepted";
  if (s === "in_progress") return "in_progress";
  if (s === "delivered") return "delivered";
  if (s === "revision_requested") return "revision_requested";
  if (s === "completed") return "completed";
  if (s === "rejected" || s === "declined") return "rejected";
  if (s === "cancelled") return "cancelled";
  return "pending";
}

export function getPaymentRequestStatusVariant(
  status: NormalizedAdminPaymentRequestStatus,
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

export function ReceiptStatusBadge({
  status,
  label,
}: {
  status: PaymentReceiptStatus;
  label: string;
}) {
  if (status === "confirmed") {
    return (
      <Badge variant="success" className="gap-1 text-[11px]">
        <CheckCircle2 className="size-3" aria-hidden="true" />
        <span>{label}</span>
      </Badge>
    );
  }
  if (status === "rejected") {
    return (
      <Badge variant="destructive" className="gap-1 text-[11px]">
        <XCircle className="size-3" aria-hidden="true" />
        <span>{label}</span>
      </Badge>
    );
  }
  return (
    <Badge variant="warning" className="gap-1 text-[11px]">
      <Clock className="size-3" aria-hidden="true" />
      <span>{label}</span>
    </Badge>
  );
}

export function AdminPaymentReceiptDetailView({
  detail,
  locale,
  showBackLink = true,
}: AdminPaymentReceiptDetailViewProps) {
  const t = useTranslations("AdminPayments");

  const [previewState, setPreviewState] = React.useState<
    | { status: "idle" }
    | { status: "loading" }
    | { status: "ready"; data: AdminPaymentSignedUrlResult }
    | { status: "error"; message: string }
  >({ status: "idle" });
  const [loadingDeliveryFileId, setLoadingDeliveryFileId] = React.useState<
    string | null
  >(null);
  const [deliveryFileError, setDeliveryFileError] = React.useState<
    string | null
  >(null);

  React.useEffect(() => {
    setPreviewState({ status: "idle" });
    setDeliveryFileError(null);
  }, [detail.id]);

  const handleOpenDeliveryFile = async (fileId: string) => {
    setLoadingDeliveryFileId(fileId);
    setDeliveryFileError(null);
    const res = await getAdminPaymentDeliveryFileSignedUrlAction(
      fileId,
      locale,
    );
    setLoadingDeliveryFileId(null);
    if (!res.success) {
      setDeliveryFileError(res.error.message);
      return;
    }
    window.open(res.data.signedUrl, "_blank", "noopener,noreferrer");
  };

  const normalizedRequestStatus = detail.request
    ? normalizePaymentRequestStatus(detail.request.status)
    : null;

  const handleLoadSignedPreview = async () => {
    setPreviewState({ status: "loading" });
    try {
      const res = await getAdminPaymentReceiptSignedUrlAction(
        detail.id,
        locale,
      );
      if (!res.success) {
        setPreviewState({ status: "error", message: res.error.message });
        return;
      }
      setPreviewState({ status: "ready", data: res.data });
    } catch {
      setPreviewState({
        status: "error",
        message: t("feedback.previewFailed"),
      });
    }
  };

  const serviceTitle =
    locale === "en"
      ? detail.request?.serviceTitleEn || detail.request?.serviceTitleAr
      : detail.request?.serviceTitleAr || detail.request?.serviceTitleEn;

  const isPdf = detail.receiptMimeType === "application/pdf";

  return (
    <div className="space-y-6">
      {/* Header & Read-Only Oversight Notice */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          {showBackLink && (
            <Link
              href="/admin/payments"
              onClick={() => startNavigationProgress()}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              <ArrowLeft
                className="size-3.5 rtl:rotate-180"
                aria-hidden="true"
              />
              <span>{t("detail.backToList")}</span>
            </Link>
          )}
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="font-heading text-xl font-bold tracking-tight text-foreground sm:text-2xl">
              {t("detail.title")}
            </h2>
            <ReceiptStatusBadge
              status={detail.status}
              label={t(`status.${detail.status}`)}
            />
          </div>
          <p className="font-mono text-xs text-muted-foreground">
            {detail.id}
          </p>
        </div>

        <Badge
          variant="outline"
          className="w-fit gap-1.5 border-brand/35 bg-brand-subtle/60 px-3 py-1 text-xs text-brand-text"
        >
          <Lock className="size-3.5" aria-hidden="true" />
          <span>{t("readOnlyOversightBadge")}</span>
        </Badge>
      </div>

      {/* Explicit Read-Only Scope Banner */}
      <Alert className="border-info/35 bg-info-subtle/30">
        <ShieldCheck className="size-4 text-info-subtle-foreground" aria-hidden="true" />
        <AlertTitle className="text-xs font-semibold">
          {t("oversightNotice.title")}
        </AlertTitle>
        <AlertDescription className="text-xs text-muted-foreground">
          {t("oversightNotice.description")}
        </AlertDescription>
      </Alert>

      {/* Active Dispute / Evidence-Preservation Hold Alert */}
      {(detail.request?.hasActiveDispute ||
        detail.request?.evidencePreservationHold) && (
        <Alert
          variant={detail.request.hasActiveDispute ? "destructive" : "default"}
          className={
            detail.request.hasActiveDispute
              ? undefined
              : "border-warning/50 bg-warning-subtle/35 text-foreground"
          }
        >
          <ShieldAlert className="size-4" aria-hidden="true" />
          <AlertTitle className="text-xs font-semibold">
            {detail.request.hasActiveDispute
              ? t("holds.activeDisputeTitle")
              : t("holds.evidenceHoldTitle")}
          </AlertTitle>
          <AlertDescription className="text-xs">
            {detail.request.hasActiveDispute
              ? t("holds.activeDisputeDesc")
              : t("holds.evidenceHoldDesc")}
          </AlertDescription>
        </Alert>
      )}

      {/* Dispute Triage Alerts (Overdue >48h and/or Repeated Rejections) */}
      {(detail.triage.isOverdue48h || detail.triage.hasRepeatedRejections) && (
        <div className="space-y-3">
          {detail.triage.isOverdue48h && (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" aria-hidden="true" />
              <AlertTitle className="text-xs font-semibold">
                {t("triage.overdueTitle")}
              </AlertTitle>
              <AlertDescription className="text-xs">
                {t("triage.overdueDetailDescription", {
                  hours: detail.triage.pendingHours,
                })}
              </AlertDescription>
            </Alert>
          )}

          {detail.triage.hasRepeatedRejections && (
            <Alert className="border-warning/50 bg-warning-subtle/40 text-foreground">
              <ShieldAlert
                className="size-4 text-warning-subtle-foreground"
                aria-hidden="true"
              />
              <AlertTitle className="text-xs font-semibold">
                {t("triage.repeatedRejectionsTitle")}
              </AlertTitle>
              <AlertDescription className="text-xs text-muted-foreground">
                {t("triage.repeatedRejectionsDescription", {
                  count: detail.triage.requestRejectedReceiptsCount,
                })}
              </AlertDescription>
            </Alert>
          )}
        </div>
      )}

      {/* Main Content Grid */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left / Primary Column: Transfer Details + Linked Request + Audit Timeline */}
        <div className="space-y-6 lg:col-span-7">
          {/* Receipt Transfer Information */}
          <Card className="border border-border/90 shadow-xs">
            <CardHeader className="pb-3">
              <div className="flex items-center gap-2">
                <div className="flex size-8 items-center justify-center rounded-lg bg-brand-subtle text-brand-text">
                  <Receipt className="size-4" aria-hidden="true" />
                </div>
                <div>
                  <CardTitle className="text-sm">
                    {t("detail.receiptInfoTitle")}
                  </CardTitle>
                  <CardDescription className="text-xs">
                    {t("detail.receiptInfoSubtitle")}
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-border/70 bg-surface/65 p-3">
                  <div className="text-[11px] text-muted-foreground">
                    {t("detail.fields.amount")}
                  </div>
                  <div className="font-heading font-numeric mt-0.5 text-base font-bold text-foreground">
                    {formatMoney(
                      detail.transferredAmount,
                      detail.currencyCode,
                      locale,
                    )}
                  </div>
                </div>

                <div className="rounded-lg border border-border/70 bg-surface/65 p-3">
                  <div className="text-[11px] text-muted-foreground">
                    {t("detail.fields.reference")}
                  </div>
                  <div className="mt-0.5 break-all font-mono text-sm font-semibold text-foreground">
                    {detail.transferReference ?? t("detail.notProvided")}
                  </div>
                </div>

                <div className="rounded-lg border border-border/70 bg-surface/65 p-3">
                  <div className="text-[11px] text-muted-foreground">
                    {t("detail.fields.channel")}
                  </div>
                  <div className="mt-0.5 font-semibold text-foreground">
                    {detail.transferChannelName}
                  </div>
                  {detail.paymentMethod && (
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                      <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                        {t(`methodTypes.${detail.paymentMethod.methodType}`)}
                      </Badge>
                      {detail.paymentMethod.maskedAccountIdentifier && (
                        <span className="font-mono">
                          {detail.paymentMethod.maskedAccountIdentifier}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="rounded-lg border border-border/70 bg-surface/65 p-3">
                  <div className="text-[11px] text-muted-foreground">
                    {t("detail.fields.senderName")}
                  </div>
                  <div className="mt-0.5 font-semibold text-foreground">
                    {detail.senderName}
                  </div>
                </div>

                <div className="rounded-lg border border-border/70 bg-surface/65 p-3">
                  <div className="text-[11px] text-muted-foreground">
                    {t("detail.fields.transferDate")}
                  </div>
                  <div className="font-numeric mt-0.5 font-medium text-foreground">
                    {detail.transferDate}
                  </div>
                </div>

                <div className="rounded-lg border border-border/70 bg-surface/65 p-3">
                  <div className="text-[11px] text-muted-foreground">
                    {t("detail.fields.uploadedAt")}
                  </div>
                  <div className="font-numeric mt-0.5 font-medium text-foreground">
                    {formatDateTime(detail.createdAt, locale)}
                  </div>
                </div>

                {detail.customerTransferConfirmedAt && (
                  <div className="rounded-lg border border-border/70 bg-surface/65 p-3 sm:col-span-2">
                    <div className="text-[11px] text-muted-foreground">
                      {t("detail.fields.customerDeclaredTransferAt")}
                    </div>
                    <div className="font-numeric mt-0.5 font-medium text-foreground">
                      {formatDateTime(
                        detail.customerTransferConfirmedAt,
                        locale,
                      )}
                    </div>
                  </div>
                )}
              </div>

              {detail.customerNote && (
                <div className="rounded-lg border border-border/70 bg-muted/25 p-3">
                  <div className="text-[11px] font-semibold text-muted-foreground">
                    {t("detail.fields.customerNote")}
                  </div>
                  <p className="mt-1 whitespace-pre-wrap break-words text-foreground">
                    {detail.customerNote}
                  </p>
                </div>
              )}

              {(detail.reviewedAt ||
                detail.rejectionReason ||
                detail.providerReviewNote) && (
                <>
                  <Separator />
                  <div className="space-y-2.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      {t("detail.providerReviewSection")}
                    </div>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <div>
                        <span className="text-muted-foreground">
                          {t("detail.fields.reviewedBy")}:{" "}
                        </span>
                        <span className="font-semibold text-foreground">
                          {detail.reviewedByName ?? t("detail.notProvided")}
                        </span>
                      </div>
                      <div>
                        <span className="text-muted-foreground">
                          {t("detail.fields.reviewedAt")}:{" "}
                        </span>
                        <span className="font-numeric font-medium text-foreground">
                          {detail.reviewedAt
                            ? formatDateTime(detail.reviewedAt, locale)
                            : t("detail.notProvided")}
                        </span>
                      </div>
                    </div>

                    {detail.rejectionReason && (
                      <div className="rounded-lg border border-destructive/35 bg-destructive/5 p-3">
                        <div className="text-[11px] font-semibold text-destructive">
                          {t("detail.fields.rejectionReason")}
                        </div>
                        <p className="mt-1 whitespace-pre-wrap break-words text-foreground">
                          {detail.rejectionReason}
                        </p>
                      </div>
                    )}

                    {detail.providerReviewNote && (
                      <div className="rounded-lg border border-border/70 bg-muted/25 p-3">
                        <div className="text-[11px] font-semibold text-muted-foreground">
                          {t("detail.fields.providerReviewNote")}
                        </div>
                        <p className="mt-1 whitespace-pre-wrap break-words text-foreground">
                          {detail.providerReviewNote}
                        </p>
                      </div>
                    )}
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          {/* Linked Service Request & Participants */}
          <Card className="border border-border/90 shadow-xs">
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="flex size-8 items-center justify-center rounded-lg bg-info-subtle text-info-subtle-foreground">
                    <User className="size-4" aria-hidden="true" />
                  </div>
                  <div>
                    <CardTitle className="text-sm">
                      {t("detail.linkedRequestTitle")}
                    </CardTitle>
                    <CardDescription className="text-xs">
                      {t("detail.linkedRequestSubtitle")}
                    </CardDescription>
                  </div>
                </div>
                <Button asChild variant="outline" size="sm" className="h-8 gap-1.5 text-xs">
                  <Link
                    href={`/admin/requests/${detail.requestId}`}
                    onClick={() => startNavigationProgress()}
                  >
                    <span>{t("detail.openRequest")}</span>
                    <ExternalLink className="size-3.5" aria-hidden="true" />
                  </Link>
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-border/70 bg-surface/65 p-3">
                  <div className="text-[11px] text-muted-foreground">
                    {t("table.columns.customer")}
                  </div>
                  <Link
                    href={`/admin/users/${detail.customer.id}`}
                    onClick={() => startNavigationProgress()}
                    className="mt-0.5 block font-semibold text-foreground hover:text-brand-text"
                  >
                    {detail.customer.fullName}
                  </Link>
                  {detail.customer.email && (
                    <div className="truncate font-mono text-[11px] text-muted-foreground">
                      {detail.customer.email}
                    </div>
                  )}
                </div>

                <div className="rounded-lg border border-border/70 bg-surface/65 p-3">
                  <div className="text-[11px] text-muted-foreground">
                    {t("table.columns.provider")}
                  </div>
                  <Link
                    href={`/admin/providers/${detail.provider.id}`}
                    onClick={() => startNavigationProgress()}
                    className="mt-0.5 block font-semibold text-foreground hover:text-brand-text"
                  >
                    {detail.provider.displayName}
                  </Link>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                    {t("detail.requestIdLabel")}:{" "}
                    <span className="font-mono">{detail.requestId.slice(0, 8)}</span>
                  </div>
                </div>
              </div>

              {detail.request && normalizedRequestStatus && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 gap-3 rounded-lg border border-border/70 bg-muted/20 p-3 sm:grid-cols-3">
                    <div>
                      <div className="text-[11px] text-muted-foreground">
                        {t("detail.fields.service")}
                      </div>
                      <div className="mt-0.5 font-medium text-foreground">
                        {serviceTitle ?? t("detail.notProvided")}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-muted-foreground">
                        {t("detail.fields.agreedAmount")}
                      </div>
                      <div className="font-numeric mt-0.5 font-semibold text-foreground">
                        {detail.request.agreementIsFree
                          ? t("detail.freeAgreement")
                          : detail.request.agreedAmount !== null
                            ? formatMoney(
                                detail.request.agreedAmount,
                                detail.request.agreedCurrency,
                                locale,
                              )
                            : t("detail.notProvided")}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-muted-foreground">
                        {t("detail.fields.requestStatus")}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                        <Badge
                          variant={getPaymentRequestStatusVariant(
                            normalizedRequestStatus,
                          )}
                          className="text-[10px]"
                        >
                          {t(`requestStatuses.${normalizedRequestStatus}`)}
                        </Badge>
                        {detail.request.hasActiveDispute && (
                          <Badge variant="destructive" className="text-[10px]">
                            {t("holds.activeDisputeBadge")}
                          </Badge>
                        )}
                        {detail.request.evidencePreservationHold && (
                          <Badge variant="warning" className="text-[10px]">
                            {t("holds.evidenceHoldBadge")}
                          </Badge>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Financial Agreement, Confirmed vs Outstanding & Customer Confirmation */}
                  <div className="grid grid-cols-1 gap-3 rounded-lg border border-border/70 bg-surface/65 p-3 sm:grid-cols-3">
                    <div>
                      <div className="text-[11px] text-muted-foreground">
                        {t("detail.fields.agreementStatus")}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                        <Badge variant="outline" className="text-[10px]">
                          {t(
                            `agreementStatuses.${detail.request.agreementStatus ?? "not_set"}`,
                          )}
                        </Badge>
                        {(detail.request.agreementVersion ?? 0) > 0 && (
                          <span className="font-mono text-[10px] text-muted-foreground">
                            v{detail.request.agreementVersion}
                          </span>
                        )}
                      </div>
                    </div>

                    <div>
                      <div className="text-[11px] text-muted-foreground">
                        {t("detail.fields.paymentTiming")}
                      </div>
                      <div className="mt-0.5 font-medium text-foreground">
                        {t(`paymentTiming.${detail.request.paymentTiming}`)}
                      </div>
                    </div>

                    <div>
                      <div className="text-[11px] text-muted-foreground">
                        {t("detail.fields.customerConfirmation")}
                      </div>
                      <div className="mt-0.5 font-medium text-foreground">
                        {normalizedRequestStatus === "completed" &&
                        detail.request.completedAt
                          ? formatDateTime(detail.request.completedAt, locale)
                          : normalizedRequestStatus === "delivered"
                            ? t("detail.awaitingCustomerConfirmation")
                            : t("detail.notConfirmedYet")}
                      </div>
                    </div>
                  </div>

                  {detail.request.paymentGate && (
                    <div className="grid grid-cols-1 gap-3 rounded-lg border border-border/70 bg-muted/20 p-3 sm:grid-cols-3">
                      <div>
                        <div className="text-[11px] text-muted-foreground">
                          {t("detail.fields.confirmedAmount")}
                        </div>
                        <div className="font-numeric mt-0.5 font-semibold text-success-subtle-foreground">
                          {formatMoney(
                            detail.request.paymentGate.confirmedAmount,
                            detail.request.paymentGate.agreedCurrency,
                            locale,
                          )}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-muted-foreground">
                          {t("detail.fields.pendingAmount")}
                        </div>
                        <div className="font-numeric mt-0.5 font-semibold text-warning-subtle-foreground">
                          {formatMoney(
                            detail.request.paymentGate.pendingReviewAmount,
                            detail.request.paymentGate.agreedCurrency,
                            locale,
                          )}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-muted-foreground">
                          {t("detail.fields.outstandingAmount")}
                        </div>
                        <div className="font-numeric mt-0.5 font-semibold text-foreground">
                          {detail.request.paymentGate.remainingAmount !== null
                            ? formatMoney(
                                detail.request.paymentGate.remainingAmount,
                                detail.request.paymentGate.agreedCurrency,
                                locale,
                              )
                            : t("detail.notProvided")}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Linked Delivery Evidence (Read-Only Oversight) */}
          {detail.deliveries.length > 0 && (
            <Card className="border border-border/90 shadow-xs">
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="flex size-8 items-center justify-center rounded-lg bg-success-subtle text-success-subtle-foreground">
                      <PackageCheck className="size-4" aria-hidden="true" />
                    </div>
                    <div>
                      <CardTitle className="text-sm">
                        {t("detail.deliveriesTitle")}
                      </CardTitle>
                      <CardDescription className="text-xs">
                        {t("detail.deliveriesSubtitle")}
                      </CardDescription>
                    </div>
                  </div>
                  <Badge variant="outline" className="font-mono text-[11px]">
                    {detail.deliveries.length}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                {deliveryFileError && (
                  <Alert variant="destructive">
                    <AlertTriangle className="size-4" aria-hidden="true" />
                    <AlertDescription className="text-xs">
                      {deliveryFileError}
                    </AlertDescription>
                  </Alert>
                )}
                {detail.deliveries.map((del) => (
                  <div
                    key={del.id}
                    className="space-y-2 rounded-lg border border-border/70 bg-surface/65 p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge
                          variant="secondary"
                          className="font-mono text-[10px]"
                        >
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
                          className="text-[10px]"
                        >
                          {t(`deliveryReviewStatuses.${del.reviewStatus}`)}
                        </Badge>
                      </div>
                      <span className="font-numeric text-[11px] text-muted-foreground">
                        {formatDateTime(del.createdAt, locale)}
                      </span>
                    </div>
                    <p className="whitespace-pre-line break-words text-foreground">
                      {del.summary}
                    </p>
                    {del.files.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {del.files.map((f) => (
                          <Button
                            key={f.id}
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={loadingDeliveryFileId === f.id}
                            onClick={() => void handleOpenDeliveryFile(f.id)}
                            className="h-7 gap-1 font-mono text-[10px]"
                          >
                            {loadingDeliveryFileId === f.id ? (
                              <Loader2 className="size-3 animate-spin" />
                            ) : (
                              <Download className="size-3" aria-hidden="true" />
                            )}
                            <span>{f.fileName}</span>
                          </Button>
                        ))}
                      </div>
                    )}
                    {del.externalLinks.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {del.externalLinks.map((link, idx) => (
                          <a
                            key={`${del.id}-link-${idx}`}
                            href={link.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 text-[11px] font-medium text-primary hover:underline"
                          >
                            <ExternalLink className="size-3" aria-hidden="true" />
                            <span>{link.label || link.url}</span>
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          {/* Linked Order Status History (Read-Only Oversight) */}
          {detail.statusHistory.length > 0 && (
            <Card className="border border-border/90 shadow-xs">
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <History className="size-4 text-primary" aria-hidden="true" />
                  {t("detail.orderStatusHistoryTitle")}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ol className="space-y-2.5 border-s-2 border-border/80 ps-4">
                  {detail.statusHistory.map((h) => {
                    const prev = h.previousStatus
                      ? normalizePaymentRequestStatus(h.previousStatus)
                      : null;
                    const next = normalizePaymentRequestStatus(h.newStatus);
                    return (
                      <li
                        key={h.id}
                        className="relative rounded-lg border border-border/70 bg-surface/65 p-2.5 text-xs"
                      >
                        <span
                          aria-hidden="true"
                          className="absolute -start-[21px] top-3.5 size-2.5 rounded-full border-2 border-background bg-primary"
                        />
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {prev && (
                              <>
                                <Badge variant="outline" className="text-[10px]">
                                  {t(`requestStatuses.${prev}`)}
                                </Badge>
                                <span className="text-muted-foreground">→</span>
                              </>
                            )}
                            <Badge
                              variant={getPaymentRequestStatusVariant(next)}
                              className="text-[10px]"
                            >
                              {t(`requestStatuses.${next}`)}
                            </Badge>
                          </div>
                          <span className="font-numeric text-[11px] text-muted-foreground">
                            {formatDateTime(h.createdAt, locale)}
                          </span>
                        </div>
                        {h.reason && (
                          <p className="mt-1.5 text-[11px] text-muted-foreground">
                            {h.reason}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ol>
              </CardContent>
            </Card>
          )}

          {/* Sibling Receipts History on the Same Request */}
          {detail.siblingReceipts.length > 1 && (
            <Card className="border border-border/90 shadow-xs">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm">
                  {t("detail.siblingReceiptsTitle", {
                    count: detail.siblingReceipts.length,
                  })}
                </CardTitle>
                <CardDescription className="text-xs">
                  {t("detail.siblingReceiptsSubtitle")}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                {detail.siblingReceipts.map((sib) => {
                  const isCurrent = sib.id === detail.id;
                  return (
                    <div
                      key={sib.id}
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-xs ${
                        isCurrent
                          ? "border-brand/45 bg-brand-subtle/30"
                          : "border-border/70 bg-surface/65"
                      }`}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-numeric font-semibold text-foreground">
                            {formatMoney(
                              sib.transferredAmount,
                              sib.currencyCode,
                              locale,
                            )}
                          </span>
                          <ReceiptStatusBadge
                            status={sib.status}
                            label={t(`status.${sib.status}`)}
                          />
                          {isCurrent && (
                            <Badge variant="secondary" className="text-[10px]">
                              {t("detail.currentReceiptTag")}
                            </Badge>
                          )}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {sib.transferChannelName}
                          {sib.transferReference
                            ? ` · ${sib.transferReference}`
                            : ""}
                          {" · "}
                          {formatDateTime(sib.createdAt, locale)}
                        </div>
                        {sib.rejectionReason && (
                          <div className="text-[11px] text-destructive">
                            {sib.rejectionReason}
                          </div>
                        )}
                      </div>

                      {!isCurrent && (
                        <Button
                          asChild
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs"
                        >
                          <Link
                            href={`/admin/payments/${sib.id}`}
                            onClick={() => startNavigationProgress()}
                          >
                            {t("actions.inspect")}
                          </Link>
                        </Button>
                      )}
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          )}

          {/* Chronological Payment Receipt Audit Trail */}
          <Card className="border border-border/90 shadow-xs">
            <CardHeader className="pb-3">
              <div className="flex items-center gap-2">
                <div className="flex size-8 items-center justify-center rounded-lg bg-warning-subtle text-warning-subtle-foreground">
                  <History className="size-4" aria-hidden="true" />
                </div>
                <div>
                  <CardTitle className="text-sm">
                    {t("detail.auditTrailTitle")}
                  </CardTitle>
                  <CardDescription className="text-xs">
                    {t("detail.auditTrailSubtitle")}
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              {detail.auditLogs.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border/80 bg-muted/20 p-5 text-center text-xs text-muted-foreground">
                  {t("detail.auditEmpty")}
                </div>
              ) : (
                <ol className="space-y-3 border-s-2 border-border/80 ps-4">
                  {detail.auditLogs.map((entry) => (
                    <li
                      key={entry.id}
                      className="relative rounded-lg border border-border/70 bg-surface/65 p-3 text-xs"
                    >
                      <span
                        aria-hidden="true"
                        className="absolute -start-[21px] top-4 size-2.5 rounded-full border-2 border-background bg-brand"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="outline" className="text-[10px]">
                            {t(`audit.actions.${entry.action}`)}
                          </Badge>
                          <Badge variant="secondary" className="text-[10px]">
                            {t(`audit.roles.${entry.actorRole}`)}
                          </Badge>
                          <span className="font-numeric text-[11px] font-semibold text-foreground">
                            {formatMoney(
                              entry.amountSnapshot,
                              entry.currencySnapshot,
                              locale,
                            )}
                          </span>
                        </div>
                        <span className="font-numeric text-[11px] text-muted-foreground">
                          {formatDateTime(entry.createdAt, locale)}
                        </span>
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                        <span>
                          {t("detail.auditActor")}:{" "}
                          <strong className="font-medium text-foreground">
                            {entry.actorName ?? entry.actorId.slice(0, 8)}
                          </strong>
                        </span>
                        <span>·</span>
                        <span>
                          {entry.previousStatus
                            ? `${t(`status.${entry.previousStatus}`)} → ${t(`status.${entry.newStatus}`)}`
                            : t(`status.${entry.newStatus}`)}
                        </span>
                      </div>

                      {entry.reason && (
                        <p className="mt-1.5 rounded border border-border/60 bg-background/75 p-2 text-[11px] text-foreground">
                          {entry.reason}
                        </p>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Right Column: Private Receipt Signed URL Preview (5-Minute TTL) */}
        <div className="lg:col-span-5">
          <Card className="sticky top-20 border border-border/90 shadow-xs">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="flex size-8 items-center justify-center rounded-lg bg-primary-subtle text-primary">
                    {isPdf ? (
                      <FileText className="size-4" aria-hidden="true" />
                    ) : (
                      <ImageIcon className="size-4" aria-hidden="true" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <CardTitle className="text-sm">
                      {t("preview.title")}
                    </CardTitle>
                    <CardDescription className="truncate text-xs">
                      {detail.receiptFileName} ·{" "}
                      {formatFileSize(detail.receiptFileSize)}
                    </CardDescription>
                  </div>
                </div>
                <Badge variant="outline" className="shrink-0 text-[10px]">
                  {t("preview.ttlBadge")}
                </Badge>
              </div>
            </CardHeader>

            <CardContent className="space-y-4">
              {previewState.status === "idle" && (
                <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border/90 bg-muted/20 p-8 text-center">
                  <Lock
                    className="size-8 text-muted-foreground/70"
                    aria-hidden="true"
                  />
                  <div className="space-y-1">
                    <p className="text-xs font-semibold text-foreground">
                      {t("preview.privateTitle")}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {t("preview.privateDescription")}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleLoadSignedPreview}
                    className="gap-1.5"
                  >
                    <Eye className="size-4" aria-hidden="true" />
                    <span>{t("preview.generateButton")}</span>
                  </Button>
                </div>
              )}

              {previewState.status === "loading" && (
                <div className="flex flex-col items-center justify-center gap-2.5 rounded-xl border border-border/80 bg-muted/15 p-10 text-xs text-muted-foreground">
                  <Loader2 className="size-6 animate-spin" aria-hidden="true" />
                  <span>{t("preview.loading")}</span>
                </div>
              )}

              {previewState.status === "error" && (
                <div className="space-y-3">
                  <Alert variant="destructive">
                    <AlertTriangle className="size-4" aria-hidden="true" />
                    <AlertDescription className="text-xs">
                      {previewState.message}
                    </AlertDescription>
                  </Alert>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleLoadSignedPreview}
                    className="w-full gap-1.5"
                  >
                    <RefreshCw className="size-3.5" aria-hidden="true" />
                    <span>{t("preview.retryButton")}</span>
                  </Button>
                </div>
              )}

              {previewState.status === "ready" && (
                <div className="space-y-3">
                  {previewState.data.mimeType === "application/pdf" ? (
                    <div className="overflow-hidden rounded-xl border border-border/80 bg-background">
                      <iframe
                        src={previewState.data.signedUrl}
                        title={previewState.data.fileName}
                        className="h-[460px] w-full"
                      />
                    </div>
                  ) : (
                    <div className="overflow-hidden rounded-xl border border-border/80 bg-muted/20 p-2">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={previewState.data.signedUrl}
                        alt={previewState.data.fileName}
                        className="max-h-[480px] w-full rounded-lg object-contain"
                      />
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                    <span>{t("preview.expiresNote")}</span>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={handleLoadSignedPreview}
                        className="h-7 gap-1 px-2 text-xs"
                      >
                        <RefreshCw className="size-3" aria-hidden="true" />
                        <span>{t("preview.refreshLink")}</span>
                      </Button>
                      <Button
                        asChild
                        variant="outline"
                        size="sm"
                        className="h-7 gap-1 px-2.5 text-xs"
                      >
                        <a
                          href={previewState.data.signedUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <span>{t("preview.openInNewTab")}</span>
                          <ExternalLink
                            className="size-3"
                            aria-hidden="true"
                          />
                        </a>
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
