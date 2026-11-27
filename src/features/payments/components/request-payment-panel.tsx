"use client";

import * as React from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeftRight,
  Building2,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Clock,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  History,
  Landmark,
  Lock,
  Plus,
  Receipt,
  Settings2,
  ShieldCheck,
  UploadCloud,
  Wallet,
  X,
  XCircle,
} from "lucide-react";
import { useTranslations } from "next-intl";

import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Separator,
  Textarea,
} from "@/components/ui";
import { ROUTES } from "@/lib/constants";
import { Link, useRouter } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import type { RequestActorRole, RequestStatus } from "@/types/request-status";
import {
  getPaymentReceiptSignedUrlAction,
  reviewPaymentReceiptAction,
  updateRequestPaymentTermsAction,
  uploadPaymentReceiptAction,
} from "../actions/payment-receipt-actions";
import {
  ALLOWED_RECEIPT_MIME_TYPES,
  PAYMENT_CURRENCIES,
  PAYMENT_ERROR_CODES,
  PAYMENT_TIMING_OPTIONS,
} from "../constants";
import { validateReceiptFileMetadata } from "../schemas";
import type {
  AllowedReceiptMimeType,
  OverallRequestPaymentStatus,
  PaymentCurrencyCode,
  PaymentTimingOption,
  ProviderPaymentMethodType,
  RequestPaymentCoordinationData,
} from "../types";
import { formatFileSize, formatTransferAmount } from "../utils";
import {
  PaymentStatusBadge,
  ReceiptItemStatusBadge,
} from "./payment-status-badge";

export interface RequestPaymentPanelProps {
  requestId: string;
  requestStatus: RequestStatus;
  role: RequestActorRole;
  locale: Locale;
  initialData?: RequestPaymentCoordinationData | null;
  customerDefaultName?: string | null;
  serviceReferencePrice?: {
    amount: number | null;
    currencyCode: string;
    displayLabel: string;
  } | null;
  onPaymentStatusChange?: (status: OverallRequestPaymentStatus) => void;
}

function getChannelIcon(methodType: ProviderPaymentMethodType) {
  switch (methodType) {
    case "kuraimi":
      return Landmark;
    case "yemeni_bank":
      return Building2;
    case "exchange_company":
      return ArrowLeftRight;
    case "local_network":
    default:
      return Wallet;
  }
}

function formatDateTime(iso: string, locale: Locale): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return new Intl.DateTimeFormat(locale === "ar" ? "ar-YE" : "en-US", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(d);
  } catch {
    return iso;
  }
}

function getTodayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

const EMPTY_FALLBACK = (requestId: string): RequestPaymentCoordinationData => ({
  requestId,
  overallPaymentStatus: "not_uploaded",
  terms: {
    agreedAmount: null,
    agreedCurrency: "YER",
    paymentTiming: "agreed_with_provider",
    paymentTermsNote: null,
  },
  availableMethods: [],
  receipts: [],
  auditLogs: [],
  confirmedTotalsByCurrency: {},
  pendingReceiptsCount: 0,
  confirmedReceiptsCount: 0,
  rejectedReceiptsCount: 0,
});

export function RequestPaymentPanel({
  requestId,
  requestStatus,
  role,
  locale,
  initialData,
  customerDefaultName,
  serviceReferencePrice,
  onPaymentStatusChange,
}: RequestPaymentPanelProps) {
  const tPay = useTranslations("Payments");
  const router = useRouter();

  const [data, setData] = React.useState<RequestPaymentCoordinationData>(
    () => initialData ?? EMPTY_FALLBACK(requestId),
  );

  React.useEffect(() => {
    if (initialData) {
      setData(initialData);
    }
  }, [initialData]);

  const isEligibleRequestStatus =
    requestStatus === "accepted" ||
    requestStatus === "in_progress" ||
    requestStatus === "completed";

  // Copy-to-clipboard feedback
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null);
  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  // Provider payment terms editor state
  const [isEditingTerms, setIsEditingTerms] = React.useState(false);
  const [agreedAmountInput, setAgreedAmountInput] = React.useState<string>(() =>
    data.terms.agreedAmount !== null
      ? String(data.terms.agreedAmount)
      : serviceReferencePrice?.amount
        ? String(serviceReferencePrice.amount)
        : "",
  );
  const [agreedCurrencyInput, setAgreedCurrencyInput] =
    React.useState<PaymentCurrencyCode>(data.terms.agreedCurrency);
  const [paymentTimingInput, setPaymentTimingInput] =
    React.useState<PaymentTimingOption>(data.terms.paymentTiming);
  const [paymentTermsNoteInput, setPaymentTermsNoteInput] =
    React.useState<string>(data.terms.paymentTermsNote ?? "");
  const [isSavingTerms, setIsSavingTerms] = React.useState(false);
  const [termsSuccessMsg, setTermsSuccessMsg] = React.useState<string | null>(
    null,
  );

  // Customer receipt upload form state
  const [isUploadFormOpen, setIsUploadFormOpen] = React.useState<boolean>(
    role === "customer" &&
      isEligibleRequestStatus &&
      (data.receipts.length === 0 || data.overallPaymentStatus === "rejected"),
  );
  const [selectedMethodId, setSelectedMethodId] = React.useState<string>("");
  const [transferredAmount, setTransferredAmount] = React.useState<string>(() =>
    data.terms.agreedAmount !== null
      ? String(data.terms.agreedAmount)
      : serviceReferencePrice?.amount
        ? String(serviceReferencePrice.amount)
        : "",
  );
  const [receiptCurrency, setReceiptCurrency] =
    React.useState<PaymentCurrencyCode>(data.terms.agreedCurrency || "YER");
  const [transferChannelName, setTransferChannelName] = React.useState("");
  const [transferReference, setTransferReference] = React.useState("");
  const [transferDate, setTransferDate] =
    React.useState<string>(getTodayIsoDate);
  const [senderName, setSenderName] = React.useState<string>(
    customerDefaultName ?? "",
  );
  const [customerNote, setCustomerNote] = React.useState("");
  const [selectedFile, setSelectedFile] = React.useState<File | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = React.useState<string | null>(
    null,
  );
  const [isUploading, setIsUploading] = React.useState(false);
  const [uploadSuccessBanner, setUploadSuccessBanner] = React.useState(false);

  // Provider review state per receipt
  const [activeReviewReceiptId, setActiveReviewReceiptId] = React.useState<
    string | null
  >(null);
  const [activeReviewMode, setActiveReviewMode] = React.useState<
    "confirm" | "reject" | null
  >(null);
  const [rejectionReasonInput, setRejectionReasonInput] = React.useState("");
  const [providerReviewNoteInput, setProviderReviewNoteInput] =
    React.useState("");
  const [isSubmittingReview, setIsSubmittingReview] = React.useState(false);
  const [reviewSuccessMsg, setReviewSuccessMsg] = React.useState<string | null>(
    null,
  );

  // Signed URL private preview state
  const [previewState, setPreviewState] = React.useState<{
    receiptId: string;
    signedUrl: string;
    mimeType: AllowedReceiptMimeType;
    fileName: string;
  } | null>(null);
  const [loadingPreviewId, setLoadingPreviewId] = React.useState<string | null>(
    null,
  );

  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  // Manage local object URL lifecycle for pre-submission receipt preview
  React.useEffect(() => {
    if (!selectedFile) {
      setLocalPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(selectedFile);
    setLocalPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [selectedFile]);

  const applyUpdatedData = (nextData: RequestPaymentCoordinationData) => {
    setData(nextData);
    onPaymentStatusChange?.(nextData.overallPaymentStatus);
    router.refresh();
  };

  const handleSavePaymentTerms = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMessage(null);
    setTermsSuccessMsg(null);

    const parsedAmount = agreedAmountInput.trim()
      ? Number(agreedAmountInput.trim())
      : null;

    if (
      parsedAmount !== null &&
      (!Number.isFinite(parsedAmount) || parsedAmount <= 0)
    ) {
      setErrorMessage(tPay("feedback.invalidAmountError"));
      return;
    }

    setIsSavingTerms(true);
    try {
      const result = await updateRequestPaymentTermsAction(
        {
          requestId,
          agreedAmount: parsedAmount,
          agreedCurrency: agreedCurrencyInput,
          paymentTiming: paymentTimingInput,
          paymentTermsNote: paymentTermsNoteInput.trim() || null,
        },
        locale,
      );

      if (!result.success) {
        setErrorMessage(result.error.message);
        return;
      }

      applyUpdatedData(result.data);
      setIsEditingTerms(false);
      setTermsSuccessMsg(tPay("feedback.termsSavedSuccess"));
    } finally {
      setIsSavingTerms(false);
    }
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    setErrorMessage(null);
    setUploadSuccessBanner(false);

    if (!file) {
      setSelectedFile(null);
      return;
    }

    const check = validateReceiptFileMetadata({
      type: file.type,
      size: file.size,
    });

    if (!check.valid) {
      setErrorMessage(
        check.code === PAYMENT_ERROR_CODES.FILE_TOO_LARGE
          ? tPay("feedback.fileTooLargeError")
          : tPay("feedback.invalidFileTypeError"),
      );
      event.target.value = "";
      setSelectedFile(null);
      return;
    }

    setSelectedFile(file);
  };

  const handleSelectMethodPreset = (methodId: string) => {
    setSelectedMethodId(methodId);
    const matched = data.availableMethods.find((m) => m.id === methodId);
    if (matched) {
      setTransferChannelName(matched.providerName);
      setReceiptCurrency(matched.currencyCode);
    }
  };

  const handleUploadReceipt = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMessage(null);
    setUploadSuccessBanner(false);

    if (!selectedFile) {
      setErrorMessage(tPay("feedback.fileRequiredError"));
      return;
    }

    const numericAmount = Number(transferredAmount.trim());
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setErrorMessage(tPay("feedback.invalidAmountError"));
      return;
    }

    if (transferChannelName.trim().length < 2) {
      setErrorMessage(tPay("feedback.channelRequiredError"));
      return;
    }

    if (senderName.trim().length < 2) {
      setErrorMessage(tPay("feedback.senderRequiredError"));
      return;
    }

    setIsUploading(true);
    try {
      const formData = new FormData();
      formData.set("requestId", requestId);
      formData.set("paymentMethodId", selectedMethodId);
      formData.set("transferredAmount", String(numericAmount));
      formData.set("currencyCode", receiptCurrency);
      formData.set("transferChannelName", transferChannelName.trim());
      formData.set("transferReference", transferReference.trim());
      formData.set("transferDate", transferDate);
      formData.set("senderName", senderName.trim());
      formData.set("customerNote", customerNote.trim());
      formData.set("receiptFile", selectedFile);

      const result = await uploadPaymentReceiptAction(formData, locale);
      if (!result.success) {
        setErrorMessage(result.error.message);
        return;
      }

      applyUpdatedData(result.data);
      setSelectedFile(null);
      setTransferReference("");
      setCustomerNote("");
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      setIsUploadFormOpen(false);
      setUploadSuccessBanner(true);
    } finally {
      setIsUploading(false);
    }
  };

  const handleOpenSignedPreview = async (receiptId: string) => {
    if (previewState?.receiptId === receiptId) {
      setPreviewState(null);
      return;
    }

    setErrorMessage(null);
    setLoadingPreviewId(receiptId);
    try {
      const result = await getPaymentReceiptSignedUrlAction(receiptId, locale);
      if (!result.success) {
        setErrorMessage(result.error.message);
        return;
      }
      setPreviewState({
        receiptId,
        signedUrl: result.data.signedUrl,
        mimeType: result.data.mimeType,
        fileName: result.data.fileName,
      });
    } finally {
      setLoadingPreviewId(null);
    }
  };

  const handleSubmitReview = async (
    receiptId: string,
    decision: "confirmed" | "rejected",
  ) => {
    setErrorMessage(null);
    setReviewSuccessMsg(null);

    if (
      decision === "rejected" &&
      rejectionReasonInput.trim().length < 3
    ) {
      setErrorMessage(tPay("feedback.rejectionReasonRequired"));
      return;
    }

    setIsSubmittingReview(true);
    try {
      const result = await reviewPaymentReceiptAction(
        {
          receiptId,
          decision,
          rejectionReason:
            decision === "rejected" ? rejectionReasonInput.trim() : null,
          providerReviewNote: providerReviewNoteInput.trim() || null,
        },
        locale,
      );

      if (!result.success) {
        setErrorMessage(result.error.message);
        return;
      }

      applyUpdatedData(result.data);
      setActiveReviewReceiptId(null);
      setActiveReviewMode(null);
      setRejectionReasonInput("");
      setProviderReviewNoteInput("");
      setReviewSuccessMsg(
        decision === "confirmed"
          ? tPay("feedback.receiptConfirmedSuccess")
          : tPay("feedback.receiptRejectedSuccess"),
      );
    } finally {
      setIsSubmittingReview(false);
    }
  };

  const latestRejectedReceipt = data.receipts.find(
    (r) => r.status === "rejected",
  );

  const confirmedEntries = Object.entries(data.confirmedTotalsByCurrency);

  return (
    <Card
      data-request-payment-panel="true"
      className="border border-border/85 bg-surface shadow-2xs"
    >
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-brand/25 bg-brand-subtle text-brand-text">
              <Receipt className="size-4.5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <CardTitle className="text-base font-bold text-foreground">
                {tPay("requestPanel.title")}
              </CardTitle>
              <CardDescription className="text-xs">
                {tPay("requestPanel.subtitle")}
              </CardDescription>
            </div>
          </div>

          <PaymentStatusBadge status={data.overallPaymentStatus} />
        </div>
      </CardHeader>

      <CardContent className="space-y-5">
        {/* Independent Track Notice */}
        <div className="flex items-start gap-2.5 rounded-lg border border-border/75 bg-card/75 p-3 text-xs leading-relaxed text-muted-foreground">
          <ShieldCheck
            className="mt-0.5 size-4 shrink-0 text-brand"
            aria-hidden="true"
          />
          <span>{tPay("requestPanel.independentTrackNotice")}</span>
        </div>

        {errorMessage && (
          <Alert variant="destructive">
            <AlertCircle className="size-4" aria-hidden="true" />
            <AlertDescription>{errorMessage}</AlertDescription>
          </Alert>
        )}

        {termsSuccessMsg && (
          <Alert variant="success">
            <CheckCircle2 className="size-4" aria-hidden="true" />
            <AlertDescription>{termsSuccessMsg}</AlertDescription>
          </Alert>
        )}

        {reviewSuccessMsg && (
          <Alert variant="success">
            <CheckCircle2 className="size-4" aria-hidden="true" />
            <AlertDescription>{reviewSuccessMsg}</AlertDescription>
          </Alert>
        )}

        {/* Post-Upload Confirmation Banner (Never claims payment is verified!) */}
        {uploadSuccessBanner && (
          <div
            data-receipt-upload-confirmation="true"
            className="rounded-xl border border-info/40 bg-info-subtle p-4 space-y-1"
          >
            <div className="flex items-center gap-2 text-xs font-bold text-info-subtle-foreground">
              <Clock className="size-4 shrink-0" aria-hidden="true" />
              <span>{tPay("upload.receivedBannerTitle")}</span>
            </div>
            <p className="text-xs leading-relaxed text-foreground/90">
              {tPay("upload.receivedBannerDesc")}
            </p>
          </div>
        )}

        {/* Case A: Request is still Pending Acceptance */}
        {requestStatus === "pending" && (
          <div className="rounded-xl border border-dashed border-border bg-card/60 p-4 text-xs leading-relaxed text-muted-foreground space-y-1.5">
            <p className="font-semibold text-foreground">
              {role === "customer"
                ? tPay("requestPanel.pendingCustomerTitle")
                : tPay("requestPanel.pendingProviderTitle")}
            </p>
            <p>
              {role === "customer"
                ? tPay("requestPanel.pendingCustomerDesc")
                : tPay("requestPanel.pendingProviderDesc")}
            </p>
          </div>
        )}

        {/* Case B: Request Rejected or Cancelled */}
        {(requestStatus === "rejected" || requestStatus === "cancelled") &&
          data.receipts.length === 0 && (
            <div className="rounded-xl border border-border/70 bg-muted/40 p-3.5 text-xs text-muted-foreground">
              {tPay("requestPanel.closedNoPaymentNotice")}
            </div>
          )}

        {/* Case C: Accepted / In-Progress / Completed Request */}
        {isEligibleRequestStatus && (
          <>
            {/* 1. Payment Agreement & Timing Box */}
            <div className="rounded-xl border border-border/80 bg-card p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Settings2
                    className="size-4 text-brand shrink-0"
                    aria-hidden="true"
                  />
                  <span className="text-xs font-bold text-foreground">
                    {tPay("terms.sectionTitle")}
                  </span>
                </div>

                {role === "provider" && requestStatus !== "completed" && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setIsEditingTerms((v) => !v)}
                    className="h-7 gap-1 px-2.5 text-xs"
                  >
                    <Edit3 className="size-3" aria-hidden="true" />
                    <span>
                      {isEditingTerms
                        ? tPay("common.cancel")
                        : tPay("terms.configureButton")}
                    </span>
                  </Button>
                )}
              </div>

              {!isEditingTerms ? (
                <div className="space-y-2.5 text-xs">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="rounded-lg border border-border/65 bg-surface/60 p-2.5 space-y-0.5">
                      <span className="text-[11px] text-muted-foreground block">
                        {tPay("terms.agreedAmountLabel")}
                      </span>
                      <span className="font-mono font-bold text-sm text-foreground">
                        {data.terms.agreedAmount !== null
                          ? formatTransferAmount(
                              data.terms.agreedAmount,
                              data.terms.agreedCurrency,
                              locale,
                            )
                          : serviceReferencePrice?.displayLabel ||
                            tPay("terms.amountByAgreement")}
                      </span>
                    </div>

                    <div className="rounded-lg border border-border/65 bg-surface/60 p-2.5 space-y-0.5">
                      <span className="text-[11px] text-muted-foreground block">
                        {tPay("terms.timingLabel")}
                      </span>
                      <span className="font-semibold text-foreground block">
                        {tPay(`timing.${data.terms.paymentTiming}`)}
                      </span>
                    </div>
                  </div>

                  {confirmedEntries.length > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-success/35 bg-success-subtle/60 px-3 py-2 text-xs">
                      <span className="font-medium text-success-subtle-foreground">
                        {tPay("terms.confirmedTotalLabel")}:
                      </span>
                      <span className="font-mono font-bold text-success-subtle-foreground">
                        {confirmedEntries
                          .map(([cur, amt]) =>
                            formatTransferAmount(amt, cur, locale),
                          )
                          .join(" + ")}
                      </span>
                    </div>
                  )}

                  {data.terms.paymentTermsNote && (
                    <p className="rounded-lg border border-border/60 bg-background/60 p-2.5 text-xs leading-relaxed text-foreground whitespace-pre-line">
                      {data.terms.paymentTermsNote}
                    </p>
                  )}
                </div>
              ) : (
                <form
                  onSubmit={handleSavePaymentTerms}
                  className="space-y-3 pt-1"
                >
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="space-y-1 sm:col-span-2">
                      <Label htmlFor="terms-amount" className="text-xs">
                        {tPay("terms.agreedAmountInputLabel")}
                      </Label>
                      <Input
                        id="terms-amount"
                        type="number"
                        min={1}
                        step="any"
                        dir="ltr"
                        value={agreedAmountInput}
                        onChange={(e) => setAgreedAmountInput(e.target.value)}
                        placeholder={tPay("terms.agreedAmountPlaceholder")}
                        disabled={isSavingTerms}
                      />
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor="terms-currency" className="text-xs">
                        {tPay("providerMethods.currencyLabel")}
                      </Label>
                      <select
                        id="terms-currency"
                        value={agreedCurrencyInput}
                        onChange={(e) =>
                          setAgreedCurrencyInput(
                            e.target.value as PaymentCurrencyCode,
                          )
                        }
                        disabled={isSavingTerms}
                        className="flex h-10 w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground"
                      >
                        {PAYMENT_CURRENCIES.map((cur) => (
                          <option key={cur} value={cur}>
                            {tPay(`currencies.${cur}`)}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label htmlFor="terms-timing" className="text-xs">
                      {tPay("terms.timingLabel")}
                    </Label>
                    <select
                      id="terms-timing"
                      value={paymentTimingInput}
                      onChange={(e) =>
                        setPaymentTimingInput(
                          e.target.value as PaymentTimingOption,
                        )
                      }
                      disabled={isSavingTerms}
                      className="flex h-10 w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground"
                    >
                      {PAYMENT_TIMING_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {tPay(`timing.${opt}`)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <Label htmlFor="terms-note" className="text-xs">
                      {tPay("terms.noteInputLabel")}
                    </Label>
                    <Textarea
                      id="terms-note"
                      rows={2}
                      value={paymentTermsNoteInput}
                      onChange={(e) => setPaymentTermsNoteInput(e.target.value)}
                      placeholder={tPay("terms.notePlaceholder")}
                      disabled={isSavingTerms}
                    />
                  </div>

                  <div className="flex justify-end gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={isSavingTerms}
                      onClick={() => setIsEditingTerms(false)}
                    >
                      {tPay("common.cancel")}
                    </Button>
                    <Button
                      type="submit"
                      size="sm"
                      variant="brand"
                      isLoading={isSavingTerms}
                    >
                      {tPay("terms.saveButton")}
                    </Button>
                  </div>
                </form>
              )}
            </div>

            {/* 2. Provider Receiving Methods Display */}
            {role === "customer" ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    {tPay("customerMethods.title")}
                  </h4>
                  <Badge variant="outline" className="text-[11px]">
                    {tPay("customerMethods.countBadge", {
                      count: data.availableMethods.length,
                    })}
                  </Badge>
                </div>

                {data.availableMethods.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-border bg-card/60 p-4 text-xs text-muted-foreground leading-relaxed">
                    {tPay("customerMethods.emptyNotice")}
                  </div>
                ) : (
                  <>
                    {/* Mandatory Beneficiary Verification Warning */}
                    <div className="flex items-start gap-2.5 rounded-xl border border-warning/40 bg-warning-subtle p-3.5 text-xs leading-relaxed text-foreground">
                      <AlertTriangle
                        className="mt-0.5 size-4 shrink-0 text-warning-subtle-foreground"
                        aria-hidden="true"
                      />
                      <span>
                        {tPay("customerMethods.verifyBeneficiaryWarning")}
                      </span>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      {data.availableMethods.map((method) => {
                        const Icon = getChannelIcon(method.methodType);
                        const copyIdKey = `acc-${method.id}`;
                        const copyNameKey = `ben-${method.id}`;

                        return (
                          <div
                            key={method.id}
                            data-customer-payment-method="true"
                            className="rounded-xl border border-border/85 bg-card p-3.5 space-y-2.5 shadow-2xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <Icon
                                  className="size-4 shrink-0 text-brand"
                                  aria-hidden="true"
                                />
                                <span className="truncate text-sm font-bold text-foreground">
                                  {method.providerName}
                                </span>
                              </div>
                              <Badge
                                variant="secondary"
                                className="font-mono text-[10px]"
                              >
                                {method.currencyCode}
                              </Badge>
                            </div>

                            <div className="space-y-1.5 rounded-lg border border-border/65 bg-surface/70 p-2.5 text-xs">
                              <div className="flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <span className="text-[11px] text-muted-foreground block">
                                    {tPay("providerMethods.beneficiaryLabel")}
                                  </span>
                                  <span className="font-semibold text-foreground block truncate">
                                    {method.beneficiaryName}
                                  </span>
                                </div>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-sm"
                                  onClick={() =>
                                    void handleCopy(
                                      copyNameKey,
                                      method.beneficiaryName,
                                    )
                                  }
                                  aria-label={tPay("common.copy")}
                                  className="size-7 shrink-0"
                                >
                                  {copiedKey === copyNameKey ? (
                                    <Check className="size-3.5 text-success" />
                                  ) : (
                                    <ClipboardCopy className="size-3.5" />
                                  )}
                                </Button>
                              </div>

                              <Separator />

                              <div className="flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <span className="text-[11px] text-muted-foreground block">
                                    {method.accountLabel ||
                                      tPay(
                                        "providerMethods.identifierDefaultLabel",
                                      )}
                                  </span>
                                  <span
                                    dir="ltr"
                                    className="font-mono font-bold text-foreground block truncate"
                                  >
                                    {method.accountIdentifier}
                                  </span>
                                </div>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon-sm"
                                  onClick={() =>
                                    void handleCopy(
                                      copyIdKey,
                                      method.accountIdentifier,
                                    )
                                  }
                                  aria-label={tPay("common.copy")}
                                  className="size-7 shrink-0"
                                >
                                  {copiedKey === copyIdKey ? (
                                    <Check className="size-3.5 text-success" />
                                  ) : (
                                    <ClipboardCopy className="size-3.5" />
                                  )}
                                </Button>
                              </div>
                            </div>

                            {method.instructions && (
                              <p className="text-[11px] text-muted-foreground leading-relaxed">
                                {method.instructions}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/80 bg-card p-3.5 text-xs">
                <div className="space-y-0.5">
                  <span className="font-semibold text-foreground block">
                    {tPay("providerRequestMethods.summaryTitle", {
                      count: data.availableMethods.length,
                    })}
                  </span>
                  <span className="text-muted-foreground">
                    {data.availableMethods.length === 0
                      ? tPay("providerRequestMethods.noneConfiguredHint")
                      : tPay("providerRequestMethods.activeVisibleHint")}
                  </span>
                </div>

                <Button asChild variant="outline" size="sm" className="gap-1.5">
                  <Link href={ROUTES.provider.paymentMethods}>
                    <Landmark className="size-3.5" aria-hidden="true" />
                    <span>
                      {tPay("providerRequestMethods.manageMethodsLink")}
                    </span>
                  </Link>
                </Button>
              </div>
            )}

            {/* 3. Customer Rejected Receipt Alert + Re-upload CTA */}
            {role === "customer" &&
              data.overallPaymentStatus === "rejected" &&
              latestRejectedReceipt?.rejectionReason && (
                <div className="rounded-xl border border-destructive/45 bg-destructive-subtle p-4 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-destructive-subtle-foreground">
                    <XCircle className="size-4 shrink-0" aria-hidden="true" />
                    <span>{tPay("upload.rejectedAlertTitle")}</span>
                  </div>
                  <p className="text-xs leading-relaxed text-foreground">
                    <span className="font-semibold">
                      {tPay("review.rejectionReasonLabel")}:{" "}
                    </span>
                    {latestRejectedReceipt.rejectionReason}
                  </p>
                  {!isUploadFormOpen && (
                    <Button
                      type="button"
                      size="sm"
                      variant="brand"
                      onClick={() => setIsUploadFormOpen(true)}
                      className="gap-1.5 mt-1"
                    >
                      <UploadCloud className="size-3.5" aria-hidden="true" />
                      <span>{tPay("upload.reuploadButton")}</span>
                    </Button>
                  )}
                </div>
              )}

            {/* 4. Customer «رفع إشعار التحويل» Action & Form */}
            {role === "customer" && (
              <div className="space-y-3">
                {!isUploadFormOpen ? (
                  <Button
                    type="button"
                    variant="brand"
                    onClick={() => {
                      setUploadSuccessBanner(false);
                      setIsUploadFormOpen(true);
                    }}
                    className="w-full gap-2"
                  >
                    {data.receipts.length > 0 ? (
                      <Plus className="size-4" aria-hidden="true" />
                    ) : (
                      <UploadCloud className="size-4" aria-hidden="true" />
                    )}
                    <span>
                      {data.receipts.length === 0
                        ? tPay("upload.sectionButton")
                        : data.overallPaymentStatus === "rejected"
                          ? tPay("upload.reuploadButton")
                          : tPay("upload.uploadAdditionalInstallment")}
                    </span>
                  </Button>
                ) : (
                  <form
                    onSubmit={handleUploadReceipt}
                    noValidate
                    data-upload-receipt-form="true"
                    className="rounded-xl border border-brand/35 bg-card p-4 sm:p-5 space-y-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="space-y-0.5">
                        <h4 className="text-sm font-bold text-foreground">
                          {tPay("upload.sectionButton")}
                        </h4>
                        <p className="text-xs text-muted-foreground">
                          {tPay("upload.formSubtitle")}
                        </p>
                      </div>

                      {data.receipts.length > 0 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          disabled={isUploading}
                          onClick={() => setIsUploadFormOpen(false)}
                          aria-label={tPay("common.cancel")}
                        >
                          <X className="size-4" />
                        </Button>
                      )}
                    </div>

                    {data.availableMethods.length > 0 && (
                      <div className="space-y-1.5">
                        <Label htmlFor="rcpt-method-preset" className="text-xs">
                          {tPay("upload.selectReceivingMethodLabel")}
                        </Label>
                        <select
                          id="rcpt-method-preset"
                          value={selectedMethodId}
                          onChange={(e) =>
                            handleSelectMethodPreset(e.target.value)
                          }
                          disabled={isUploading}
                          className="flex h-10 w-full rounded-md border border-input bg-surface px-3 py-2 text-sm text-foreground"
                        >
                          <option value="">
                            {tPay("upload.customMethodOption")}
                          </option>
                          {data.availableMethods.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.providerName} — {m.beneficiaryName} (
                              {m.currencyCode})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <div className="grid gap-3.5 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor="rcpt-amount" className="text-xs">
                          {tPay("upload.transferredAmountLabel")}
                        </Label>
                        <div className="flex gap-2">
                          <Input
                            id="rcpt-amount"
                            type="number"
                            min={1}
                            step="any"
                            dir="ltr"
                            value={transferredAmount}
                            onChange={(e) =>
                              setTransferredAmount(e.target.value)
                            }
                            placeholder="50000"
                            disabled={isUploading}
                            className="flex-1"
                          />
                          <select
                            aria-label={tPay("providerMethods.currencyLabel")}
                            value={receiptCurrency}
                            onChange={(e) =>
                              setReceiptCurrency(
                                e.target.value as PaymentCurrencyCode,
                              )
                            }
                            disabled={isUploading}
                            className="h-10 w-24 rounded-md border border-input bg-surface px-2 text-xs font-mono text-foreground"
                          >
                            {PAYMENT_CURRENCIES.map((cur) => (
                              <option key={cur} value={cur}>
                                {cur}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="rcpt-channel" className="text-xs">
                          {tPay("upload.transferChannelLabel")}
                        </Label>
                        <Input
                          id="rcpt-channel"
                          type="text"
                          value={transferChannelName}
                          onChange={(e) =>
                            setTransferChannelName(e.target.value)
                          }
                          placeholder={tPay("upload.transferChannelPlaceholder")}
                          disabled={isUploading}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="rcpt-sender" className="text-xs">
                          {tPay("upload.senderNameLabel")}
                        </Label>
                        <Input
                          id="rcpt-sender"
                          type="text"
                          value={senderName}
                          onChange={(e) => setSenderName(e.target.value)}
                          placeholder={tPay("upload.senderNamePlaceholder")}
                          disabled={isUploading}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="rcpt-date" className="text-xs">
                          {tPay("upload.transferDateLabel")}
                        </Label>
                        <Input
                          id="rcpt-date"
                          type="date"
                          dir="ltr"
                          value={transferDate}
                          onChange={(e) => setTransferDate(e.target.value)}
                          disabled={isUploading}
                        />
                      </div>

                      <div className="space-y-1.5 sm:col-span-2">
                        <Label htmlFor="rcpt-reference" className="text-xs">
                          {tPay("upload.referenceNumberLabel")}
                        </Label>
                        <Input
                          id="rcpt-reference"
                          type="text"
                          dir="ltr"
                          value={transferReference}
                          onChange={(e) => setTransferReference(e.target.value)}
                          placeholder={tPay(
                            "upload.referenceNumberPlaceholder",
                          )}
                          disabled={isUploading}
                        />
                      </div>

                      <div className="space-y-1.5 sm:col-span-2">
                        <Label htmlFor="rcpt-note" className="text-xs">
                          {tPay("upload.customerNoteLabel")}
                        </Label>
                        <Textarea
                          id="rcpt-note"
                          rows={2}
                          value={customerNote}
                          onChange={(e) => setCustomerNote(e.target.value)}
                          placeholder={tPay("upload.customerNotePlaceholder")}
                          disabled={isUploading}
                        />
                      </div>
                    </div>

                    {/* File Upload + Pre-Submission Live Preview */}
                    <div className="space-y-2">
                      <Label htmlFor="rcpt-file" className="text-xs">
                        {tPay("upload.fileInputLabel")}
                      </Label>
                      <Input
                        ref={fileInputRef}
                        id="rcpt-file"
                        type="file"
                        accept={ALLOWED_RECEIPT_MIME_TYPES.join(",")}
                        onChange={handleFileChange}
                        disabled={isUploading}
                        className="cursor-pointer"
                      />
                      <p className="text-[11px] text-muted-foreground">
                        {tPay("upload.fileInputHint")}
                      </p>

                      {selectedFile && localPreviewUrl && (
                        <div
                          data-receipt-pre-submit-preview="true"
                          className="rounded-xl border border-brand/30 bg-surface/80 p-3 space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-foreground truncate">
                              {tPay("upload.previewBeforeSendLabel")}:{" "}
                              {selectedFile.name} (
                              {formatFileSize(selectedFile.size)})
                            </span>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={isUploading}
                              onClick={() => {
                                setSelectedFile(null);
                                if (fileInputRef.current) {
                                  fileInputRef.current.value = "";
                                }
                              }}
                              className="h-7 px-2 text-xs text-destructive"
                            >
                              {tPay("upload.removeSelectedFile")}
                            </Button>
                          </div>

                          {selectedFile.type === "application/pdf" ? (
                            <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card p-3 text-xs">
                              <div className="flex items-center gap-2">
                                <FileText className="size-5 text-brand shrink-0" />
                                <span>{selectedFile.name}</span>
                              </div>
                              <a
                                href={localPreviewUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 font-semibold text-brand hover:underline"
                              >
                                <span>{tPay("upload.openPdfPreview")}</span>
                                <ExternalLink className="size-3.5" />
                              </a>
                            </div>
                          ) : (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                              src={localPreviewUrl}
                              alt={selectedFile.name}
                              className="max-h-64 w-full rounded-lg border border-border/70 bg-background object-contain"
                            />
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                        <Lock className="size-3.5 text-brand shrink-0" />
                        <span>{tPay("upload.privateStorageNotice")}</span>
                      </span>

                      <Button
                        type="submit"
                        variant="brand"
                        size="sm"
                        isLoading={isUploading}
                        disabled={isUploading}
                        className="gap-1.5"
                      >
                        <UploadCloud className="size-4" aria-hidden="true" />
                        <span>
                          {isUploading
                            ? tPay("upload.submittingButton")
                            : tPay("upload.submitButton")}
                        </span>
                      </Button>
                    </div>
                  </form>
                )}
              </div>
            )}
          </>
        )}

        {/* 5. Submitted Transfer Receipts List & Provider Review Controls */}
        {data.receipts.length > 0 && (
          <div className="space-y-3 pt-1">
            <Separator />

            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                {tPay("receiptsList.title", { count: data.receipts.length })}
              </h4>
              {role === "provider" && data.pendingReceiptsCount > 0 && (
                <Badge variant="warning" className="text-[11px]">
                  {tPay("receiptsList.pendingCountBadge", {
                    count: data.pendingReceiptsCount,
                  })}
                </Badge>
              )}
            </div>

            <div className="space-y-3">
              {data.receipts.map((receipt, index) => {
                const isPreviewOpen = previewState?.receiptId === receipt.id;
                const isReviewingThis = activeReviewReceiptId === receipt.id;
                const installmentNumber = data.receipts.length - index;

                return (
                  <div
                    key={receipt.id}
                    data-payment-receipt-card="true"
                    data-receipt-status={receipt.status}
                    className="rounded-xl border border-border/85 bg-card p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-bold text-muted-foreground font-mono">
                            #{installmentNumber}
                          </span>
                          <span className="text-sm font-bold text-foreground font-mono">
                            {formatTransferAmount(
                              receipt.transferredAmount,
                              receipt.currencyCode,
                              locale,
                            )}
                          </span>
                          <ReceiptItemStatusBadge status={receipt.status} />
                        </div>

                        <p className="text-xs text-muted-foreground">
                          {tPay("receiptsList.uploadedMeta", {
                            actor:
                              receipt.uploadedByName || receipt.senderName,
                            date: formatDateTime(receipt.createdAt, locale),
                          })}
                        </p>
                      </div>

                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        isLoading={loadingPreviewId === receipt.id}
                        onClick={() => void handleOpenSignedPreview(receipt.id)}
                        className="h-8 gap-1.5 text-xs"
                      >
                        <Eye className="size-3.5" aria-hidden="true" />
                        <span>
                          {isPreviewOpen
                            ? tPay("receiptsList.hidePreviewButton")
                            : tPay("receiptsList.viewReceiptButton")}
                        </span>
                      </Button>
                    </div>

                    {/* Transfer Details Grid */}
                    <div className="grid gap-2.5 sm:grid-cols-2 rounded-lg border border-border/65 bg-surface/65 p-3 text-xs">
                      <div>
                        <span className="text-muted-foreground">
                          {tPay("upload.transferChannelLabel")}:{" "}
                        </span>
                        <span className="font-semibold text-foreground">
                          {receipt.transferChannelName}
                        </span>
                      </div>

                      <div>
                        <span className="text-muted-foreground">
                          {tPay("upload.senderNameLabel")}:{" "}
                        </span>
                        <span className="font-semibold text-foreground">
                          {receipt.senderName}
                        </span>
                      </div>

                      <div>
                        <span className="text-muted-foreground">
                          {tPay("upload.transferDateLabel")}:{" "}
                        </span>
                        <span dir="ltr" className="font-mono text-foreground">
                          {receipt.transferDate}
                        </span>
                      </div>

                      {receipt.transferReference && (
                        <div>
                          <span className="text-muted-foreground">
                            {tPay("upload.referenceShortLabel")}:{" "}
                          </span>
                          <span
                            dir="ltr"
                            className="font-mono font-semibold text-foreground"
                          >
                            {receipt.transferReference}
                          </span>
                        </div>
                      )}
                    </div>

                    {receipt.customerNote && (
                      <p className="text-xs text-muted-foreground leading-relaxed">
                        <span className="font-semibold text-foreground">
                          {tPay("receiptsList.customerNotePrefix")}:{" "}
                        </span>
                        {receipt.customerNote}
                      </p>
                    )}

                    {/* Private Signed URL Preview */}
                    {isPreviewOpen && previewState && (
                      <div className="rounded-xl border border-brand/30 bg-surface p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-mono text-muted-foreground truncate">
                            {previewState.fileName}
                          </span>
                          <a
                            href={previewState.signedUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-brand hover:underline"
                          >
                            <span>{tPay("receiptsList.openFullFile")}</span>
                            <ExternalLink className="size-3.5" />
                          </a>
                        </div>

                        {previewState.mimeType === "application/pdf" ? (
                          <iframe
                            src={previewState.signedUrl}
                            title={previewState.fileName}
                            className="h-80 w-full rounded-lg border border-border bg-background"
                          />
                        ) : (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={previewState.signedUrl}
                            alt={previewState.fileName}
                            className="max-h-96 w-full rounded-lg border border-border bg-background object-contain"
                          />
                        )}
                      </div>
                    )}

                    {/* Review Outcome Info (when already reviewed) */}
                    {receipt.status === "confirmed" && receipt.reviewedAt && (
                      <div className="rounded-lg border border-success/35 bg-success-subtle/60 p-2.5 text-xs text-success-subtle-foreground space-y-1">
                        <p className="font-semibold">
                          {tPay("review.confirmedMeta", {
                            reviewer:
                              receipt.reviewedByName ||
                              tPay("review.providerRoleLabel"),
                            date: formatDateTime(receipt.reviewedAt, locale),
                          })}
                        </p>
                        {receipt.providerReviewNote && (
                          <p className="text-foreground/90">
                            {receipt.providerReviewNote}
                          </p>
                        )}
                      </div>
                    )}

                    {receipt.status === "rejected" && receipt.reviewedAt && (
                      <div className="rounded-lg border border-destructive/40 bg-destructive-subtle p-2.5 text-xs space-y-1">
                        <p className="font-semibold text-destructive-subtle-foreground">
                          {tPay("review.rejectedMeta", {
                            reviewer:
                              receipt.reviewedByName ||
                              tPay("review.providerRoleLabel"),
                            date: formatDateTime(receipt.reviewedAt, locale),
                          })}
                        </p>
                        {receipt.rejectionReason && (
                          <p className="text-foreground">
                            <span className="font-semibold">
                              {tPay("review.rejectionReasonLabel")}:{" "}
                            </span>
                            {receipt.rejectionReason}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Provider-Only Review Actions on `pending_review` Receipts */}
                    {role === "provider" &&
                      receipt.status === "pending_review" && (
                        <div className="pt-1 space-y-3">
                          {!isReviewingThis ? (
                            <div className="flex flex-wrap items-center gap-2">
                              <Button
                                type="button"
                                size="sm"
                                variant="brand"
                                onClick={() => {
                                  setActiveReviewReceiptId(receipt.id);
                                  setActiveReviewMode("confirm");
                                  setRejectionReasonInput("");
                                  setProviderReviewNoteInput("");
                                }}
                                className="gap-1.5"
                              >
                                <CheckCircle2
                                  className="size-4"
                                  aria-hidden="true"
                                />
                                <span>{tPay("review.confirmButton")}</span>
                              </Button>

                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setActiveReviewReceiptId(receipt.id);
                                  setActiveReviewMode("reject");
                                  setRejectionReasonInput("");
                                  setProviderReviewNoteInput("");
                                }}
                                className="gap-1.5 border-destructive/40 text-destructive-subtle-foreground hover:bg-destructive-subtle"
                              >
                                <XCircle
                                  className="size-4"
                                  aria-hidden="true"
                                />
                                <span>{tPay("review.rejectButton")}</span>
                              </Button>
                            </div>
                          ) : activeReviewMode === "confirm" ? (
                            <div className="rounded-xl border border-brand/35 bg-brand-subtle/35 p-3.5 space-y-3">
                              <p className="text-xs font-semibold text-foreground leading-relaxed">
                                {tPay("review.confirmWarningPrompt")}
                              </p>

                              <div className="space-y-1">
                                <Label
                                  htmlFor={`confirm-note-${receipt.id}`}
                                  className="text-xs"
                                >
                                  {tPay("review.optionalConfirmNoteLabel")}
                                </Label>
                                <Input
                                  id={`confirm-note-${receipt.id}`}
                                  type="text"
                                  value={providerReviewNoteInput}
                                  onChange={(e) =>
                                    setProviderReviewNoteInput(e.target.value)
                                  }
                                  placeholder={tPay(
                                    "review.optionalConfirmNotePlaceholder",
                                  )}
                                  disabled={isSubmittingReview}
                                />
                              </div>

                              <div className="flex justify-end gap-2">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  disabled={isSubmittingReview}
                                  onClick={() => {
                                    setActiveReviewReceiptId(null);
                                    setActiveReviewMode(null);
                                  }}
                                >
                                  {tPay("common.cancel")}
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="brand"
                                  isLoading={isSubmittingReview}
                                  onClick={() =>
                                    void handleSubmitReview(
                                      receipt.id,
                                      "confirmed",
                                    )
                                  }
                                >
                                  {tPay("review.confirmSubmitAction")}
                                </Button>
                              </div>
                            </div>
                          ) : (
                            <div className="rounded-xl border border-destructive/45 bg-destructive-subtle/65 p-3.5 space-y-3">
                              <div className="space-y-1">
                                <Label
                                  htmlFor={`reject-reason-${receipt.id}`}
                                  className="text-xs font-semibold"
                                >
                                  {tPay("review.rejectionReasonInputLabel")}
                                </Label>
                                <Textarea
                                  id={`reject-reason-${receipt.id}`}
                                  rows={2}
                                  value={rejectionReasonInput}
                                  onChange={(e) =>
                                    setRejectionReasonInput(e.target.value)
                                  }
                                  placeholder={tPay(
                                    "review.rejectionReasonPlaceholder",
                                  )}
                                  disabled={isSubmittingReview}
                                />
                              </div>

                              <div className="flex justify-end gap-2">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  disabled={isSubmittingReview}
                                  onClick={() => {
                                    setActiveReviewReceiptId(null);
                                    setActiveReviewMode(null);
                                  }}
                                >
                                  {tPay("common.cancel")}
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="destructive"
                                  isLoading={isSubmittingReview}
                                  onClick={() =>
                                    void handleSubmitReview(
                                      receipt.id,
                                      "rejected",
                                    )
                                  }
                                >
                                  {tPay("review.rejectSubmitAction")}
                                </Button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 6. Immutable Payment & Review Audit Log */}
        {data.auditLogs.length > 0 && (
          <div className="space-y-2.5 pt-1">
            <Separator />
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">
              <History className="size-3.5 text-brand" aria-hidden="true" />
              <span>{tPay("audit.title")}</span>
            </div>

            <div className="space-y-2">
              {data.auditLogs.map((log) => (
                <div
                  key={log.id}
                  data-payment-audit-row="true"
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 rounded-lg border border-border/65 bg-card/75 px-3 py-2 text-xs"
                >
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-foreground">
                        {tPay(`audit.actions.${log.action}`)}
                      </span>
                      <span className="text-muted-foreground">—</span>
                      <span className="font-mono font-semibold text-brand-text">
                        {formatTransferAmount(
                          log.amountSnapshot,
                          log.currencySnapshot,
                          locale,
                        )}
                      </span>
                      <span className="text-muted-foreground">
                        ({log.actorName || tPay(`audit.roles.${log.actorRole}`)})
                      </span>
                    </div>
                    {log.reason && (
                      <p className="text-[11px] text-muted-foreground">
                        {log.reason}
                      </p>
                    )}
                  </div>

                  <time
                    dateTime={log.createdAt}
                    className="shrink-0 text-[11px] text-muted-foreground font-mono"
                  >
                    {formatDateTime(log.createdAt, locale)}
                  </time>
                </div>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
