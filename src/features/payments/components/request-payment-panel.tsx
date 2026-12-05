"use client";

import * as React from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeftRight,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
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
  FileAttachmentField,
  type FileUploadStatus,
} from "@/components/shared/file-attachment-field";
import {
  FormFieldError,
  RequiredFieldsLegend,
} from "@/components/shared/form-field-error";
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
import { ROUTES } from "@/lib/constants";
import { logFrontendError, resolveUserFacingErrorMessage } from "@/lib/errors";
import { focusFirstInvalidField } from "@/lib/form-validation";
import { Link, useRouter } from "@/lib/i18n/navigation";
import type { OrderStepId } from "@/features/requests/lib/order-steps";
import type { Locale } from "@/types";
import type { RequestActorRole, RequestStatus } from "@/types/request-status";
import {
  approveRequestFinancialAgreementAction,
  getPaymentReceiptSignedUrlAction,
  proposeRequestFinancialAgreementAction,
  reviewPaymentReceiptAction,
  uploadPaymentReceiptAction,
} from "../actions/payment-receipt-actions";
import {
  ALLOWED_RECEIPT_MIME_TYPES,
  CONFIGURABLE_PAYMENT_TIMING_OPTIONS,
  PAYMENT_CURRENCIES,
  PAYMENT_ERROR_CODES,
} from "../constants";
import { validateReceiptFileMetadata } from "../schemas";
import type {
  AllowedReceiptMimeType,
  ConfigurablePaymentTimingOption,
  OverallRequestPaymentStatus,
  PaymentCurrencyCode,
  ProviderPaymentMethodType,
  RequestPaymentCoordinationData,
} from "../types";
import { formatTransferAmount } from "../utils";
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
  section?: "all" | "agreement" | "payment";
  onNavigateStep?: (step: OrderStepId) => void;
  onPaymentStatusChange?: (status: OverallRequestPaymentStatus) => void;
  onCoordinationDataChange?: (data: RequestPaymentCoordinationData) => void;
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
    upfrontRequiredAmount: 0,
    agreementStatus: "not_set",
    agreementVersion: 0,
    agreementIsFree: false,
    agreementProposedAt: null,
    agreementApprovedAt: null,
    agreementLocked: false,
    paymentTermsNote: null,
  },
  paymentGate: {
    agreementStatus: "not_set",
    agreementVersion: 0,
    agreementIsFree: false,
    agreementLocked: false,
    paymentTiming: "agreed_with_provider",
    agreedCurrency: "YER",
    totalAgreedAmount: null,
    upfrontRequiredAmount: 0,
    confirmedAmount: 0,
    pendingReviewAmount: 0,
    remainingAmount: null,
    remainingBeforeStart: 0,
    mismatchedCurrencyConfirmedCount: 0,
    canStartExecution: false,
    startBlockReason: "agreement_not_configured",
    canCompleteOrder: false,
    completeBlockReason: "agreement_not_configured",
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
  section = "all",
  onNavigateStep,
  onPaymentStatusChange,
  onCoordinationDataChange,
}: RequestPaymentPanelProps) {
  const tPay = useTranslations("Payments");
  const tReq = useTranslations("Requests");
  const router = useRouter();
  const showAgreementSection = section === "all" || section === "agreement";
  const showPaymentSection = section === "all" || section === "payment";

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
    requestStatus === "delivered" ||
    requestStatus === "revision_requested" ||
    requestStatus === "completed";

  const hasPendingReceipt =
    data.pendingReceiptsCount > 0 ||
    data.overallPaymentStatus === "pending_review";

  const hasOutstandingObligation =
    !data.terms.agreementIsFree &&
    (data.paymentGate.remainingAmount === null ||
      data.paymentGate.remainingAmount > 0);

  const canUploadReceiptNow =
    role === "customer" &&
    (requestStatus === "accepted" ||
      requestStatus === "in_progress" ||
      requestStatus === "delivered" ||
      requestStatus === "revision_requested") &&
    data.terms.agreementStatus === "approved" &&
    hasOutstandingObligation &&
    !hasPendingReceipt;

  // Copy-to-clipboard feedback (with mobile fallback when navigator.clipboard is unavailable)
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null);
  const handleCopy = async (key: string, text: string) => {
    let copied = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied && typeof document !== "undefined") {
      try {
        const tempInput = document.createElement("textarea");
        tempInput.value = text;
        tempInput.setAttribute("readonly", "");
        tempInput.style.position = "fixed";
        tempInput.style.opacity = "0";
        document.body.appendChild(tempInput);
        tempInput.select();
        copied = document.execCommand("copy");
        document.body.removeChild(tempInput);
      } catch {
        copied = false;
      }
    }

    if (copied) {
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2000);
    }
  };

  // Provider financial agreement proposal state (auto-open right after acceptance when not yet configured)
  const [isEditingTerms, setIsEditingTerms] = React.useState(
    () =>
      role === "provider" &&
      requestStatus === "accepted" &&
      data.terms.agreementStatus === "not_set" &&
      !data.terms.agreementLocked,
  );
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
    React.useState<ConfigurablePaymentTimingOption>(() =>
      data.terms.paymentTiming === "upfront_full" ||
      data.terms.paymentTiming === "partial_deposit" ||
      data.terms.paymentTiming === "upon_completion" ||
      data.terms.paymentTiming === "free_service"
        ? data.terms.paymentTiming
        : "upfront_full",
    );
  const [upfrontAmountInput, setUpfrontAmountInput] = React.useState<string>(
    () =>
      data.terms.upfrontRequiredAmount > 0
        ? String(data.terms.upfrontRequiredAmount)
        : "",
  );
  const [isFreeConfirmed, setIsFreeConfirmed] = React.useState<boolean>(
    data.terms.agreementIsFree,
  );
  const [executionDurationHoursInput, setExecutionDurationHoursInput] =
    React.useState<string>(() =>
      data.terms.executionDurationHours
        ? String(data.terms.executionDurationHours)
        : "",
    );
  const [paymentTermsNoteInput, setPaymentTermsNoteInput] =
    React.useState<string>(data.terms.paymentTermsNote ?? "");
  const [isSavingTerms, setIsSavingTerms] = React.useState(false);
  const [isApprovingAgreement, setIsApprovingAgreement] = React.useState(false);
  const [termsSuccessMsg, setTermsSuccessMsg] = React.useState<string | null>(
    null,
  );

  // Customer receipt upload form state
  const [isUploadFormOpen, setIsUploadFormOpen] = React.useState<boolean>(
    canUploadReceiptNow &&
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
  const [transferSentConfirmed, setTransferSentConfirmed] =
    React.useState(false);
  const [selectedFile, setSelectedFile] = React.useState<File | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = React.useState<string | null>(
    null,
  );
  const [fileUploadStatus, setFileUploadStatus] =
    React.useState<FileUploadStatus>("idle");
  const [fileUploadError, setFileUploadError] = React.useState<string | null>(
    null,
  );
  const [isUploading, setIsUploading] = React.useState(false);
  const [showAuditLogs, setShowAuditLogs] = React.useState(false);

  React.useEffect(() => {
    if (hasPendingReceipt || !canUploadReceiptNow) {
      setIsUploadFormOpen(false);
    }
  }, [hasPendingReceipt, canUploadReceiptNow]);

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
  const [termsAmountError, setTermsAmountError] = React.useState<string | null>(
    null,
  );
  const [receiptErrors, setReceiptErrors] = React.useState<{
    transferredAmount?: string;
    transferChannelName?: string;
    senderName?: string;
    transferDate?: string;
    transferSentConfirmed?: string;
    file?: string;
  }>({});
  const [reviewError, setReviewError] = React.useState<string | null>(null);
  const termsFormRef = React.useRef<HTMLFormElement | null>(null);
  const receiptFormRef = React.useRef<HTMLFormElement | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  const clearReceiptFieldError = (
    field:
      | "transferredAmount"
      | "transferChannelName"
      | "senderName"
      | "transferDate"
      | "transferSentConfirmed"
      | "file",
  ) => {
    setReceiptErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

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
    onCoordinationDataChange?.(nextData);
    router.refresh();
  };

  const handleSavePaymentTerms = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMessage(null);
    setTermsAmountError(null);
    setTermsSuccessMsg(null);

    const isFree = paymentTimingInput === "free_service";
    const parsedAmount = isFree
      ? 0
      : agreedAmountInput.trim()
        ? Number(agreedAmountInput.trim())
        : null;

    if (
      !isFree &&
      (parsedAmount === null || !Number.isFinite(parsedAmount) || parsedAmount <= 0)
    ) {
      setTermsAmountError(tPay("feedback.invalidAmountError"));
      focusFirstInvalidField(termsFormRef.current, ["terms-amount"], {
        requireAriaInvalid: true,
      });
      return;
    }

    if (isFree && !isFreeConfirmed) {
      setTermsAmountError(tPay("feedback.freeServiceConfirmRequired"));
      return;
    }

    const parsedUpfront =
      paymentTimingInput === "partial_deposit"
        ? Number(upfrontAmountInput.trim())
        : paymentTimingInput === "upfront_full"
          ? (parsedAmount ?? 0)
          : 0;

    if (
      paymentTimingInput === "partial_deposit" &&
      (!Number.isFinite(parsedUpfront) ||
        parsedUpfront <= 0 ||
        (parsedAmount !== null && parsedUpfront >= parsedAmount))
    ) {
      setTermsAmountError(tPay("feedback.invalidDepositError"));
      return;
    }

    const parsedExecutionHours = executionDurationHoursInput.trim()
      ? Number(executionDurationHoursInput.trim())
      : null;

    if (
      parsedExecutionHours !== null &&
      (!Number.isInteger(parsedExecutionHours) ||
        parsedExecutionHours < 1 ||
        parsedExecutionHours > 4320)
    ) {
      setTermsAmountError(tPay("terms.executionDurationInvalidError"));
      return;
    }

    if (isSavingTerms) return;
    setIsSavingTerms(true);
    try {
      const result = await proposeRequestFinancialAgreementAction(
        {
          requestId,
          agreedAmount: parsedAmount,
          agreedCurrency: agreedCurrencyInput,
          paymentTiming: paymentTimingInput,
          upfrontRequiredAmount: parsedUpfront,
          isFree: isFree && isFreeConfirmed,
          executionDurationHours: parsedExecutionHours,
          paymentTermsNote: paymentTermsNoteInput.trim() || null,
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

      applyUpdatedData(result.data);
      setIsEditingTerms(false);
      setTermsSuccessMsg(tPay("feedback.agreementProposedSuccess"));
    } catch (err) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "RequestPaymentPanel.saveTerms",
      });
      setErrorMessage(resolveUserFacingErrorMessage(err, locale));
    } finally {
      setIsSavingTerms(false);
    }
  };

  const handleApproveAgreement = async () => {
    if (isApprovingAgreement) return;
    setErrorMessage(null);
    setTermsSuccessMsg(null);
    setIsApprovingAgreement(true);
    try {
      const result = await approveRequestFinancialAgreementAction(
        {
          requestId,
          expectedVersion: data.terms.agreementVersion,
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

      applyUpdatedData(result.data);
      setTermsSuccessMsg(tPay("feedback.agreementApprovedSuccess"));
    } catch (err) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "RequestPaymentPanel.approveAgreement",
      });
      setErrorMessage(resolveUserFacingErrorMessage(err, locale));
    } finally {
      setIsApprovingAgreement(false);
    }
  };

  const handleFileSelect = (file: File | null) => {
    setErrorMessage(null);
    clearReceiptFieldError("file");

    if (!file) {
      setSelectedFile(null);
      setFileUploadStatus("idle");
      setFileUploadError(null);
      return;
    }

    const check = validateReceiptFileMetadata({
      type: file.type,
      size: file.size,
    });

    if (!check.valid) {
      const isTooLarge = check.code === PAYMENT_ERROR_CODES.FILE_TOO_LARGE;
      const msg = isTooLarge
        ? tPay("feedback.fileTooLargeError")
        : tPay("feedback.invalidFileTypeError");
      setSelectedFile(null);
      setFileUploadStatus(isTooLarge ? "error_too_large" : "error_invalid_type");
      setFileUploadError(msg);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      return;
    }

    setSelectedFile(file);
    setFileUploadStatus("selected");
    setFileUploadError(null);
  };

  const handleRemoveSelectedFile = () => {
    setSelectedFile(null);
    setFileUploadStatus("idle");
    setFileUploadError(null);
    setErrorMessage(null);
    clearReceiptFieldError("file");
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleSelectMethodPreset = (methodId: string) => {
    setSelectedMethodId(methodId);
    const matched = data.availableMethods.find((m) => m.id === methodId);
    if (matched) {
      setTransferChannelName(matched.providerName);
      setReceiptCurrency(matched.currencyCode);
      clearReceiptFieldError("transferChannelName");
    }
  };

  const receiptUploadLockRef = React.useRef(false);

  const handleUploadReceipt = async (event: React.FormEvent) => {
    event.preventDefault();
    if (
      isUploading ||
      receiptUploadLockRef.current ||
      hasPendingReceipt ||
      !canUploadReceiptNow
    ) {
      return;
    }
    setErrorMessage(null);
    setReceiptErrors({});

    const nextErrors: {
      transferredAmount?: string;
      transferChannelName?: string;
      senderName?: string;
      transferDate?: string;
      transferSentConfirmed?: string;
      file?: string;
    } = {};

    const numericAmount = Number(transferredAmount.trim());
    if (
      !transferredAmount.trim() ||
      !Number.isFinite(numericAmount) ||
      numericAmount <= 0
    ) {
      nextErrors.transferredAmount = tPay("feedback.invalidAmountError");
    }

    if (transferChannelName.trim().length < 2) {
      nextErrors.transferChannelName = tPay("feedback.channelRequiredError");
    }

    if (senderName.trim().length < 2) {
      nextErrors.senderName = tPay("feedback.senderRequiredError");
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(transferDate.trim())) {
      nextErrors.transferDate = tPay("feedback.transferDateRequired");
    }

    if (!transferSentConfirmed) {
      nextErrors.transferSentConfirmed = tPay(
        "feedback.transferConfirmationRequiredError",
      );
    }

    if (!selectedFile) {
      const msg = tPay("feedback.fileRequiredError");
      nextErrors.file = msg;
      setFileUploadStatus("error_upload_failed");
      setFileUploadError(msg);
    }

    if (Object.keys(nextErrors).length > 0) {
      setReceiptErrors(nextErrors);
      focusFirstInvalidField(
        receiptFormRef.current,
        [
          "rcpt-amount",
          "rcpt-channel",
          "rcpt-sender",
          "rcpt-date",
          "rcpt-file",
          "rcpt-transfer-confirmed",
        ],
        { requireAriaInvalid: true },
      );
      return;
    }

    receiptUploadLockRef.current = true;
    setIsUploading(true);
    setFileUploadStatus("uploading");
    setFileUploadError(null);
    try {
      const formData = new FormData();
      formData.set("requestId", requestId);
      formData.set("paymentMethodId", selectedMethodId);
      formData.set("transferredAmount", String(numericAmount));
      formData.set("currencyCode", receiptCurrency);
      formData.set("transferChannelName", transferChannelName.trim());
      formData.set("transferReference", transferReference.trim());
      formData.set("transferDate", transferDate.trim());
      formData.set("senderName", senderName.trim());
      formData.set("customerNote", customerNote.trim());
      formData.set("transferSentConfirmed", transferSentConfirmed ? "true" : "false");
      if (selectedFile) {
        formData.set("receiptFile", selectedFile);
      }

      const result = await uploadPaymentReceiptAction(formData, locale);
      if (!result.success) {
        const msg = resolveUserFacingErrorMessage(result.error, locale, {
          domainMessage: result.error.message,
          fallback: tPay("feedback.uploadFailedError"),
        });
        setErrorMessage(msg);
        setFileUploadStatus("error_upload_failed");
        setFileUploadError(msg);
        if (
          result.error.code === PAYMENT_ERROR_CODES.PENDING_RECEIPT_EXISTS ||
          result.error.code === PAYMENT_ERROR_CODES.PAYMENT_ALREADY_SATISFIED
        ) {
          setIsUploadFormOpen(false);
          router.refresh();
        }
        return;
      }

      applyUpdatedData(result.data);
      setSelectedFile(null);
      setFileUploadStatus("success");
      setFileUploadError(null);
      setReceiptErrors({});
      setTransferReference("");
      setCustomerNote("");
      setTransferSentConfirmed(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      setIsUploadFormOpen(false);
    } catch (err) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "RequestPaymentPanel.uploadReceipt",
      });
      const fallbackMsg = resolveUserFacingErrorMessage(err, locale, {
        fallback: tPay("feedback.uploadFailedError"),
      });
      setErrorMessage(fallbackMsg);
      setFileUploadStatus("error_upload_failed");
      setFileUploadError(fallbackMsg);
    } finally {
      receiptUploadLockRef.current = false;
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
        setErrorMessage(
          resolveUserFacingErrorMessage(result.error, locale, {
            domainMessage: result.error.message,
          }),
        );
        return;
      }
      setPreviewState({
        receiptId,
        signedUrl: result.data.signedUrl,
        mimeType: result.data.mimeType,
        fileName: result.data.fileName,
      });
    } catch (err) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "RequestPaymentPanel.signedPreview",
      });
      setErrorMessage(resolveUserFacingErrorMessage(err, locale));
    } finally {
      setLoadingPreviewId(null);
    }
  };

  const handleSubmitReview = async (
    receiptId: string,
    decision: "confirmed" | "rejected",
  ) => {
    if (isSubmittingReview) return;
    setErrorMessage(null);
    setReviewError(null);
    setReviewSuccessMsg(null);

    if (
      decision === "rejected" &&
      rejectionReasonInput.trim().length < 3
    ) {
      setReviewError(tPay("feedback.rejectionReasonRequired"));
      focusFirstInvalidField(document, [`reject-reason-${receiptId}`], {
        requireAriaInvalid: true,
      });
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
        setErrorMessage(
          resolveUserFacingErrorMessage(result.error, locale, {
            domainMessage: result.error.message,
          }),
        );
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
    } catch (err) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "RequestPaymentPanel.reviewReceipt",
      });
      setErrorMessage(resolveUserFacingErrorMessage(err, locale));
    } finally {
      setIsSubmittingReview(false);
    }
  };

  const latestRejectedReceipt = data.receipts.find(
    (r) => r.status === "rejected",
  );

  const orderedReceipts = React.useMemo(() => {
    if (role !== "provider") return data.receipts;
    return [...data.receipts].sort((a, b) => {
      if (a.status === "pending_review" && b.status !== "pending_review") {
        return -1;
      }
      if (a.status !== "pending_review" && b.status === "pending_review") {
        return 1;
      }
      return 0;
    });
  }, [data.receipts, role]);

  const handleOpenUploadForm = () => {
    if (!canUploadReceiptNow) return;
    setErrorMessage(null);
    setFileUploadStatus(selectedFile ? "selected" : "idle");
    setFileUploadError(null);
    if (
      data.paymentGate.remainingAmount !== null &&
      data.paymentGate.remainingAmount > 0
    ) {
      setTransferredAmount(String(data.paymentGate.remainingAmount));
    }
    setIsUploadFormOpen(true);
  };

  const confirmedEntries = Object.entries(data.confirmedTotalsByCurrency);

  return (
    <Card
      data-request-payment-panel="true"
      data-payment-section={section}
      className="min-w-0 overflow-hidden border border-border/85 bg-surface shadow-2xs"
    >
      <CardHeader className="px-4 pt-4 pb-3 sm:px-6 sm:pt-5">
        <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <div className="flex size-8 sm:size-9 shrink-0 items-center justify-center rounded-lg border border-brand/25 bg-brand-subtle text-brand-text">
              {section === "agreement" ? (
                <Settings2 className="size-4" aria-hidden="true" />
              ) : (
                <Receipt className="size-4" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0 space-y-0.5">
              <CardTitle className="text-sm sm:text-base font-bold text-foreground break-words">
                {section === "agreement"
                  ? tPay("terms.sectionTitle")
                  : tPay("requestPanel.title")}
              </CardTitle>
              {section === "all" && (
                <CardDescription className="text-xs leading-relaxed">
                  {tPay("requestPanel.subtitle")}
                </CardDescription>
              )}
            </div>
          </div>

          {section === "agreement" ? (
            <Badge
              variant="outline"
              className={
                data.terms.agreementStatus === "approved"
                  ? "border-success/40 bg-success-subtle text-success-subtle-foreground text-[11px]"
                  : data.terms.agreementStatus === "proposed"
                    ? "border-warning/45 bg-warning-subtle text-warning-subtle-foreground text-[11px]"
                    : "border-border bg-muted/60 text-muted-foreground text-[11px]"
              }
            >
              {tPay(`agreementStatuses.${data.terms.agreementStatus}`)}
            </Badge>
          ) : (
            <PaymentStatusBadge status={data.overallPaymentStatus} />
          )}
        </div>
      </CardHeader>

      <CardContent className="px-4 pb-4 sm:px-6 sm:pb-6 space-y-4">
        {/* Essential Financial Disclaimer (Direct Local Transfer — Non-Escrow) */}
        <div className="flex items-start gap-2 rounded-lg border border-border/75 bg-card/75 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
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
            {/* Compact Balance Strip when viewing Payment Step only */}
            {section === "payment" && (
              <div className="grid gap-2 sm:grid-cols-3 rounded-xl border border-border/75 bg-card p-3 text-xs">
                <div className="min-w-0">
                  <span className="text-[11px] text-muted-foreground block">
                    {tPay("terms.agreedAmountLabel")}
                  </span>
                  <span className="font-mono font-bold text-foreground">
                    {data.terms.agreementIsFree
                      ? tPay("timing.free_service")
                      : data.terms.agreedAmount !== null
                        ? formatTransferAmount(
                            data.terms.agreedAmount,
                            data.terms.agreedCurrency,
                            locale,
                          )
                        : tPay("terms.amountByAgreement")}
                  </span>
                </div>
                <div className="min-w-0">
                  <span className="text-[11px] text-muted-foreground block">
                    {tPay("terms.confirmedTotalLabel")}
                  </span>
                  <span className="font-mono font-bold text-success-subtle-foreground">
                    {formatTransferAmount(
                      data.paymentGate.confirmedAmount,
                      data.terms.agreedCurrency,
                      locale,
                    )}
                  </span>
                </div>
                <div className="min-w-0">
                  <span className="text-[11px] text-muted-foreground block">
                    {tPay("terms.remainingBalanceLabel")}
                  </span>
                  <span className="font-mono font-bold text-foreground">
                    {data.paymentGate.remainingAmount !== null
                      ? formatTransferAmount(
                          data.paymentGate.remainingAmount,
                          data.terms.agreedCurrency,
                          locale,
                        )
                      : "—"}
                  </span>
                </div>
              </div>
            )}

            {/* 1. Financial Agreement & Payment Gate Summary Box (WP-01) */}
            {showAgreementSection && (
            <div className="rounded-xl border border-border/80 bg-card p-4 space-y-3.5">
              {(section === "all" ||
                data.terms.agreementVersion > 0 ||
                data.terms.agreementLocked ||
                (role === "provider" &&
                  (requestStatus === "accepted" ||
                    requestStatus === "in_progress") &&
                  !data.terms.agreementLocked)) && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {section === "all" && (
                    <>
                      <Settings2
                        className="size-4 text-brand shrink-0"
                        aria-hidden="true"
                      />
                      <span className="text-xs font-bold text-foreground">
                        {tPay("terms.sectionTitle")}
                      </span>
                      <Badge
                        variant="outline"
                        className={
                          data.terms.agreementStatus === "approved"
                            ? "border-success/40 bg-success-subtle text-success-subtle-foreground text-[10px]"
                            : data.terms.agreementStatus === "proposed"
                              ? "border-warning/45 bg-warning-subtle text-warning-subtle-foreground text-[10px]"
                              : "border-border bg-muted/60 text-muted-foreground text-[10px]"
                        }
                      >
                        {tPay(`agreementStatuses.${data.terms.agreementStatus}`)}
                      </Badge>
                    </>
                  )}
                  {data.terms.agreementVersion > 0 && (
                    <span className="font-mono text-[11px] text-muted-foreground">
                      v{data.terms.agreementVersion}
                    </span>
                  )}
                </div>

                {role === "provider" &&
                  (requestStatus === "accepted" ||
                    requestStatus === "in_progress") &&
                  !data.terms.agreementLocked && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setIsEditingTerms((v) => !v)}
                      className="min-h-11 sm:min-h-8 gap-1.5 px-3 text-xs"
                    >
                      <Edit3 className="size-3.5" aria-hidden="true" />
                      <span>
                        {isEditingTerms
                          ? tPay("common.cancel")
                          : tPay("terms.configureButton")}
                      </span>
                    </Button>
                  )}

                {data.terms.agreementLocked && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                    <Lock className="size-3" aria-hidden="true" />
                    <span>{tPay("terms.lockedLabel")}</span>
                  </span>
                )}
              </div>
              )}

              {!isEditingTerms ? (
                <div className="space-y-3 text-xs">
                  {/* Customer Acceptance Status & Top Financial Agreement Approval Action */}
                  {role === "customer" &&
                    data.terms.agreementStatus === "proposed" &&
                    (requestStatus === "accepted" ||
                      requestStatus === "in_progress") && (
                      <div
                        data-approve-agreement-banner="true"
                        className="rounded-xl border border-brand/45 bg-brand-subtle/45 p-3.5 space-y-2.5"
                      >
                        {requestStatus === "accepted" && (
                          <div className="inline-flex items-center gap-1.5 rounded-full border border-success/35 bg-success-subtle px-2.5 py-0.5 text-[11px] font-semibold text-success-subtle-foreground">
                            <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
                            <span>{tPay("terms.requestAcceptedBadge")}</span>
                          </div>
                        )}
                        <div className="space-y-1">
                          <p className="text-xs sm:text-sm font-bold text-foreground">
                            {tPay("terms.customerApprovalTitle")}
                          </p>
                          <p className="text-xs leading-relaxed text-muted-foreground">
                            {tPay("terms.customerApprovalCompactWarning")}
                          </p>
                        </div>
                        <Button
                          type="button"
                          variant="brand"
                          size="sm"
                          isLoading={isApprovingAgreement}
                          onClick={handleApproveAgreement}
                          className="w-full sm:w-auto min-h-10 gap-1.5"
                        >
                          <CheckCircle2 className="size-4" aria-hidden="true" />
                          <span>{tPay("terms.approveAgreementButton")}</span>
                        </Button>
                      </div>
                    )}

                  {role === "customer" &&
                    requestStatus === "accepted" &&
                    data.terms.agreementStatus === "not_set" && (
                      <div
                        data-request-accepted-banner="true"
                        className="flex items-start gap-2 rounded-xl border border-success/35 bg-success-subtle/45 p-3 text-xs font-medium text-foreground"
                      >
                        <CheckCircle2
                          className="mt-0.5 size-4 shrink-0 text-success-subtle-foreground"
                          aria-hidden="true"
                        />
                        <span>{tPay("terms.customerAwaitingProposalNotice")}</span>
                      </div>
                    )}

                  {role === "provider" &&
                    data.terms.agreementStatus === "proposed" && (
                      <div className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning-subtle/60 p-3 text-xs font-medium text-foreground">
                        <Clock
                          className="mt-0.5 size-4 shrink-0 text-warning-subtle-foreground"
                          aria-hidden="true"
                        />
                        <span>{tPay("terms.providerAwaitingApprovalNotice")}</span>
                      </div>
                    )}

                  <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="rounded-lg border border-border/65 bg-surface/60 p-2.5 space-y-0.5">
                      <span className="text-[11px] text-muted-foreground block">
                        {tPay("terms.agreedAmountLabel")}
                      </span>
                      <span className="font-mono font-bold text-sm text-foreground">
                        {data.terms.agreementIsFree
                          ? tPay("timing.free_service")
                          : data.terms.agreedAmount !== null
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

                    <div className="rounded-lg border border-border/65 bg-surface/60 p-2.5 space-y-0.5">
                      <span className="text-[11px] text-muted-foreground block">
                        {tPay("terms.upfrontRequiredLabel")}
                      </span>
                      <span className="font-mono font-bold text-sm text-foreground">
                        {formatTransferAmount(
                          data.paymentGate.upfrontRequiredAmount,
                          data.terms.agreedCurrency,
                          locale,
                        )}
                      </span>
                    </div>

                    <div className="rounded-lg border border-border/65 bg-surface/60 p-2.5 space-y-0.5">
                      <span className="text-[11px] text-muted-foreground block">
                        {tPay("terms.remainingBalanceLabel")}
                      </span>
                      <span className="font-mono font-bold text-sm text-foreground">
                        {data.paymentGate.remainingAmount !== null
                          ? formatTransferAmount(
                              data.paymentGate.remainingAmount,
                              data.terms.agreedCurrency,
                              locale,
                            )
                          : "—"}
                      </span>
                    </div>

                    {typeof data.terms.executionDurationHours === "number" &&
                      data.terms.executionDurationHours > 0 && (
                        <div className="rounded-lg border border-border/65 bg-surface/60 p-2.5 space-y-0.5 sm:col-span-2">
                          <span className="text-[11px] text-muted-foreground block">
                            {tPay("terms.executionDurationLabel")}
                          </span>
                          <span className="font-semibold text-xs text-foreground font-numeric">
                            {tPay("terms.executionDurationHoursValue", {
                              hours: data.terms.executionDurationHours,
                            })}
                          </span>
                        </div>
                      )}
                  </div>

                  {data.paymentGate.mismatchedCurrencyConfirmedCount > 0 && (
                    <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-subtle p-2.5 text-xs text-foreground">
                      <AlertTriangle
                        className="mt-0.5 size-4 shrink-0 text-warning-subtle-foreground"
                        aria-hidden="true"
                      />
                      <span>{tPay("terms.mismatchedCurrencyWarning")}</span>
                    </div>
                  )}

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
                  ref={termsFormRef}
                  onSubmit={handleSavePaymentTerms}
                  noValidate
                  className="space-y-3 pt-1"
                >
                  <div className="space-y-1">
                    <Label htmlFor="terms-timing" className="text-xs">
                      {tPay("terms.timingLabel")}
                    </Label>
                    <Select
                      value={paymentTimingInput}
                      onValueChange={(value) => {
                        const next = value as ConfigurablePaymentTimingOption;
                        setPaymentTimingInput(next);
                        if (next !== "free_service") {
                          setIsFreeConfirmed(false);
                        }
                        if (termsAmountError) setTermsAmountError(null);
                      }}
                      disabled={isSavingTerms}
                    >
                      <SelectTrigger
                        id="terms-timing"
                        className="min-h-11 sm:min-h-10"
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {CONFIGURABLE_PAYMENT_TIMING_OPTIONS.map((opt) => (
                          <SelectItem key={opt} value={opt}>
                            {tPay(`timing.${opt}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  {paymentTimingInput !== "free_service" ? (
                    <>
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
                            onChange={(e) => {
                              setAgreedAmountInput(e.target.value);
                              if (termsAmountError) setTermsAmountError(null);
                            }}
                            placeholder={tPay("terms.agreedAmountPlaceholder")}
                            disabled={isSavingTerms}
                            aria-invalid={Boolean(termsAmountError)}
                            aria-describedby={
                              termsAmountError ? "terms-amount-error" : undefined
                            }
                          />
                        </div>

                        <div className="space-y-1">
                          <Label htmlFor="terms-currency" className="text-xs">
                            {tPay("providerMethods.currencyLabel")}
                          </Label>
                          <Select
                            value={agreedCurrencyInput}
                            onValueChange={(value) =>
                              setAgreedCurrencyInput(value as PaymentCurrencyCode)
                            }
                            disabled={isSavingTerms}
                          >
                            <SelectTrigger
                              id="terms-currency"
                              className="min-h-11 sm:min-h-10"
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {PAYMENT_CURRENCIES.map((cur) => (
                                <SelectItem key={cur} value={cur}>
                                  {tPay(`currencies.${cur}`)}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      </div>

                      {paymentTimingInput === "partial_deposit" && (
                        <div className="space-y-1">
                          <Label htmlFor="terms-upfront" className="text-xs">
                            {tPay("terms.depositAmountInputLabel")}
                          </Label>
                          <Input
                            id="terms-upfront"
                            type="number"
                            min={1}
                            step="any"
                            dir="ltr"
                            value={upfrontAmountInput}
                            onChange={(e) => {
                              setUpfrontAmountInput(e.target.value);
                              if (termsAmountError) setTermsAmountError(null);
                            }}
                            placeholder={tPay("terms.depositAmountPlaceholder")}
                            disabled={isSavingTerms}
                          />
                        </div>
                      )}
                    </>
                  ) : (
                    <label className="flex items-start gap-2 rounded-lg border border-border/70 bg-surface/60 p-3 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isFreeConfirmed}
                        onChange={(e) => {
                          setIsFreeConfirmed(e.target.checked);
                          if (termsAmountError) setTermsAmountError(null);
                        }}
                        className="mt-0.5 size-4"
                      />
                      <span className="leading-relaxed text-foreground">
                        {tPay("terms.freeServiceConfirmCheckbox")}
                      </span>
                    </label>
                  )}

                  <FormFieldError
                    id="terms-amount-error"
                    message={termsAmountError}
                  />

                  <div className="space-y-1">
                    <Label htmlFor="terms-execution-hours" className="text-xs">
                      {tPay("terms.executionDurationInputLabel")}
                    </Label>
                    <Input
                      id="terms-execution-hours"
                      type="number"
                      min={1}
                      max={4320}
                      step={1}
                      value={executionDurationHoursInput}
                      onChange={(e) =>
                        setExecutionDurationHoursInput(e.target.value)
                      }
                      placeholder={tPay("terms.executionDurationPlaceholder")}
                      disabled={isSavingTerms}
                      className="font-numeric"
                    />
                    <p className="text-[11px] text-muted-foreground">
                      {tPay("terms.executionDurationHint")}
                    </p>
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

                  <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={isSavingTerms}
                      onClick={() => setIsEditingTerms(false)}
                      className="w-full sm:w-auto min-h-11 sm:min-h-9"
                    >
                      {tPay("common.cancel")}
                    </Button>
                    <Button
                      type="submit"
                      size="sm"
                      variant="brand"
                      isLoading={isSavingTerms}
                      className="w-full sm:w-auto min-h-11 sm:min-h-9"
                    >
                      {tPay("terms.proposeAgreementButton")}
                    </Button>
                  </div>
                </form>
              )}
            </div>
            )}

            {/* Next-Step Action Shortcut in Focused Agreement View */}
            {section === "agreement" &&
              onNavigateStep &&
              data.terms.agreementStatus === "approved" && (
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {!data.terms.agreementIsFree &&
                  !data.paymentGate.canStartExecution ? (
                    <Button
                      type="button"
                      variant="brand"
                      size="sm"
                      onClick={() => onNavigateStep("payment")}
                      className="min-h-10 gap-1.5 text-xs"
                    >
                      <span>{tReq("steps.actions.goToPayment")}</span>
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="brand"
                      size="sm"
                      onClick={() => onNavigateStep("execution")}
                      className="min-h-10 gap-1.5 text-xs"
                    >
                      <span>{tReq("steps.actions.goToExecution")}</span>
                    </Button>
                  )}
                </div>
              )}

            {/* 2. Top-Prioritized Payment Status Callouts & Actions */}
            {showPaymentSection && (
            <>
            {/* Top Status Callout: Pending / Confirmed / Rejected */}
            {hasPendingReceipt && (
              <div
                data-payment-status-callout="pending_review"
                data-payment-pending-confirmation={
                  role === "customer" ? "true" : undefined
                }
                className="rounded-xl border border-info/45 bg-info-subtle/80 p-3.5 sm:p-4"
              >
                <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-info-subtle-foreground">
                  <Clock className="size-4 shrink-0" aria-hidden="true" />
                  <span>
                    {role === "provider"
                      ? tPay("requestPanel.statusPendingProviderTitle", {
                          count: Math.max(1, data.pendingReceiptsCount),
                        })
                      : tPay("upload.submittedAwaitingProviderBanner")}
                  </span>
                </div>
              </div>
            )}

            {!hasPendingReceipt &&
              data.overallPaymentStatus === "confirmed" &&
              !hasOutstandingObligation && (
                <div
                  data-payment-status-callout="confirmed"
                  className="rounded-xl border border-success/40 bg-success-subtle/75 p-3.5 sm:p-4 space-y-1"
                >
                  <div className="flex items-center gap-2 text-xs font-bold text-success-subtle-foreground">
                    <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
                    <span>{tPay("requestPanel.statusConfirmedTitle")}</span>
                  </div>
                  <p className="text-xs leading-relaxed text-foreground/90">
                    {tPay("requestPanel.statusConfirmedDesc")}
                  </p>
                </div>
              )}

            {!hasPendingReceipt &&
              data.overallPaymentStatus === "confirmed" &&
              hasOutstandingObligation && (
                <div
                  data-payment-status-callout="partial_confirmed"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand/40 bg-brand-subtle/45 p-3.5 sm:p-4"
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-xs font-bold text-foreground">
                      <CheckCircle2
                        className="size-4 shrink-0 text-success"
                        aria-hidden="true"
                      />
                      <span>
                        {tPay("requestPanel.statusPartialConfirmedTitle")}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {tPay("requestPanel.statusPartialConfirmedDesc", {
                        remaining: formatTransferAmount(
                          data.paymentGate.remainingAmount ?? 0,
                          data.terms.agreedCurrency,
                          locale,
                        ),
                      })}
                    </p>
                  </div>

                  {canUploadReceiptNow && !isUploadFormOpen && (
                    <Button
                      type="button"
                      size="sm"
                      variant="brand"
                      onClick={handleOpenUploadForm}
                      className="w-full sm:w-auto min-h-10 gap-1.5 shrink-0 text-xs"
                      data-upload-installment-cta="true"
                    >
                      <Plus className="size-4" aria-hidden="true" />
                      <span>{tPay("upload.uploadAdditionalInstallment")}</span>
                    </Button>
                  )}
                </div>
              )}

            {!hasPendingReceipt &&
              canUploadReceiptNow &&
              data.receipts.length === 0 && (
                <div
                  data-payment-status-callout="payment_required"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand/40 bg-brand-subtle/40 p-3.5 sm:p-4 text-xs"
                >
                  <div className="space-y-0.5 min-w-0 flex-1">
                    <p className="font-bold text-foreground">
                      {tPay("requestPanel.customerActionRequiredTitle")}
                    </p>
                    <p className="text-muted-foreground leading-relaxed">
                      {tPay("requestPanel.customerActionRequiredDesc", {
                        amount: formatTransferAmount(
                          data.paymentGate.remainingBeforeStart !== null &&
                            data.paymentGate.remainingBeforeStart > 0
                            ? data.paymentGate.remainingBeforeStart
                            : (data.paymentGate.remainingAmount ?? 0),
                          data.terms.agreedCurrency,
                          locale,
                        ),
                      })}
                    </p>
                  </div>
                </div>
              )}

            {role === "provider" &&
              !hasPendingReceipt &&
              data.terms.agreementStatus === "approved" &&
              hasOutstandingObligation &&
              data.overallPaymentStatus !== "confirmed" && (
                <div
                  data-payment-status-callout="awaiting_customer_receipt"
                  className="flex items-center gap-2 rounded-xl border border-border/80 bg-card px-4 py-3 text-xs text-muted-foreground"
                >
                  <Clock className="size-4 shrink-0 text-primary" aria-hidden="true" />
                  <span>
                    {tPay("requestPanel.providerAwaitingCustomerReceiptNotice")}
                  </span>
                </div>
              )}

            {role === "customer" &&
              !hasPendingReceipt &&
              data.overallPaymentStatus === "rejected" && (
                <div
                  data-payment-status-callout="rejected"
                  className="rounded-xl border border-destructive/45 bg-destructive-subtle p-3.5 sm:p-4 space-y-2.5"
                >
                  <div className="flex items-center gap-2 text-xs font-bold text-destructive-subtle-foreground">
                    <XCircle className="size-4 shrink-0" aria-hidden="true" />
                    <span>{tPay("upload.rejectedAlertTitle")}</span>
                  </div>
                  {latestRejectedReceipt?.rejectionReason && (
                    <p className="text-xs leading-relaxed text-foreground break-words">
                      <span className="font-semibold">
                        {tPay("review.rejectionReasonLabel")}:{" "}
                      </span>
                      {latestRejectedReceipt.rejectionReason}
                    </p>
                  )}
                  {canUploadReceiptNow && !isUploadFormOpen && (
                    <Button
                      type="button"
                      size="sm"
                      variant="brand"
                      onClick={handleOpenUploadForm}
                      className="w-full sm:w-auto min-h-11 gap-2 mt-1"
                    >
                      <UploadCloud className="size-4" aria-hidden="true" />
                      <span>{tPay("upload.reuploadButton")}</span>
                    </Button>
                  )}
                </div>
              )}

            {/* Free Service Notice inside Payment Step */}
            {section === "payment" && data.terms.agreementIsFree && (
              <div className="rounded-xl border border-success/35 bg-success-subtle/40 p-3.5 text-xs text-foreground">
                {tReq("steps.paymentFreeServiceNotice")}
              </div>
            )}

            {/* Smart Next-Step CTA inside Payment Step */}
            {section === "payment" && onNavigateStep && (
              <>
                {requestStatus === "accepted" &&
                  data.paymentGate.canStartExecution && (
                    <div className="flex justify-end">
                      <Button
                        type="button"
                        variant="brand"
                        size="sm"
                        onClick={() => onNavigateStep("execution")}
                        className="min-h-10 gap-1.5 text-xs"
                      >
                        <span>{tReq("steps.actions.goToExecution")}</span>
                      </Button>
                    </div>
                  )}
                {requestStatus === "delivered" &&
                  data.paymentGate.canCompleteOrder && (
                    <div className="flex justify-end">
                      <Button
                        type="button"
                        variant="brand"
                        size="sm"
                        onClick={() => onNavigateStep("receipt")}
                        className="min-h-10 gap-1.5 text-xs"
                      >
                        <span>{tReq("steps.actions.goToReceipt")}</span>
                      </Button>
                    </div>
                  )}
              </>
            )}

            {/* Customer Stage-Locked Notice when Financial Agreement Not Yet Approved */}
            {role === "customer" &&
              requestStatus !== "completed" &&
              !data.terms.agreementIsFree &&
              data.terms.agreementStatus !== "approved" && (
                <div
                  data-payment-instructions-stage-locked="true"
                  className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-dashed border-brand/30 bg-brand-subtle/25 p-3.5 text-xs leading-relaxed text-muted-foreground"
                >
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <Lock
                      className="mt-0.5 size-4 shrink-0 text-brand"
                      aria-hidden="true"
                    />
                    <span>
                      {tPay("customerMethods.stageLockedUntilApprovalNotice")}
                    </span>
                  </div>
                  {onNavigateStep && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => onNavigateStep("agreement")}
                      className="h-8 shrink-0 text-xs"
                    >
                      {tReq("steps.actions.goToAgreement")}
                    </Button>
                  )}
                </div>
              )}

            {/* Customer Receiving Methods (shown before upload when customer can transfer now) */}
            {role === "customer" && canUploadReceiptNow && (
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

                            <div className="space-y-2 rounded-lg border border-border/65 bg-surface/70 p-2.5 sm:p-3 text-xs">
                              <div className="flex items-center justify-between gap-2">
                                <div className="min-w-0 flex-1">
                                  <span className="text-[11px] text-muted-foreground block">
                                    {tPay("providerMethods.beneficiaryLabel")}
                                  </span>
                                  <span className="font-semibold text-foreground block break-words">
                                    {method.beneficiaryName}
                                  </span>
                                </div>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() =>
                                    void handleCopy(
                                      copyNameKey,
                                      method.beneficiaryName,
                                    )
                                  }
                                  aria-live="polite"
                                  className="min-h-11 shrink-0 gap-1.5 px-3 text-xs font-medium"
                                >
                                  {copiedKey === copyNameKey ? (
                                    <>
                                      <Check
                                        className="size-3.5 text-success shrink-0"
                                        aria-hidden="true"
                                      />
                                      <span className="text-success-subtle-foreground">
                                        {tPay("common.copied")}
                                      </span>
                                    </>
                                  ) : (
                                    <>
                                      <ClipboardCopy
                                        className="size-3.5 shrink-0"
                                        aria-hidden="true"
                                      />
                                      <span>{tPay("common.copy")}</span>
                                    </>
                                  )}
                                </Button>
                              </div>

                              <Separator />

                              <div className="flex items-center justify-between gap-2">
                                <div className="min-w-0 flex-1">
                                  <span className="text-[11px] text-muted-foreground block">
                                    {method.accountLabel ||
                                      tPay(
                                        "providerMethods.identifierDefaultLabel",
                                      )}
                                  </span>
                                  <span
                                    dir="ltr"
                                    className="font-mono font-bold text-foreground block break-all text-start"
                                  >
                                    {method.accountIdentifier}
                                  </span>
                                </div>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() =>
                                    void handleCopy(
                                      copyIdKey,
                                      method.accountIdentifier,
                                    )
                                  }
                                  aria-live="polite"
                                  className="min-h-11 shrink-0 gap-1.5 px-3 text-xs font-medium"
                                >
                                  {copiedKey === copyIdKey ? (
                                    <>
                                      <Check
                                        className="size-3.5 text-success shrink-0"
                                        aria-hidden="true"
                                      />
                                      <span className="text-success-subtle-foreground">
                                        {tPay("common.copied")}
                                      </span>
                                    </>
                                  ) : (
                                    <>
                                      <ClipboardCopy
                                        className="size-3.5 shrink-0"
                                        aria-hidden="true"
                                      />
                                      <span>{tPay("common.copy")}</span>
                                    </>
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
            )}

            {/* 4. Customer «رفع إشعار التحويل» Action & Form (hidden while pending review or fully settled) */}
            {canUploadReceiptNow && (
              <div className="space-y-3">
                {!isUploadFormOpen ? (
                  <Button
                    type="button"
                    variant="brand"
                    onClick={handleOpenUploadForm}
                    className="w-full min-h-11 gap-2"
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
                    ref={receiptFormRef}
                    onSubmit={handleUploadReceipt}
                    noValidate
                    data-upload-receipt-form="true"
                    className="min-w-0 rounded-xl border border-brand/35 bg-card p-3.5 sm:p-5 space-y-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="space-y-1">
                        <h4 className="text-sm font-bold text-foreground">
                          {tPay("upload.sectionButton")}
                        </h4>
                        <RequiredFieldsLegend />
                      </div>

                      {data.receipts.length > 0 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          disabled={isUploading}
                          onClick={() => setIsUploadFormOpen(false)}
                          aria-label={tPay("common.cancel")}
                          className="size-11 shrink-0"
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
                        <Select
                          value={selectedMethodId ? selectedMethodId : "__custom__"}
                          onValueChange={(value) =>
                            handleSelectMethodPreset(
                              value === "__custom__" ? "" : value,
                            )
                          }
                          disabled={isUploading}
                        >
                          <SelectTrigger
                            id="rcpt-method-preset"
                            className="min-h-11 bg-surface"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="__custom__">
                              {tPay("upload.customMethodOption")}
                            </SelectItem>
                            {data.availableMethods.map((m) => (
                              <SelectItem key={m.id} value={m.id}>
                                {m.providerName} — {m.beneficiaryName} (
                                {m.currencyCode})
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}

                    <div className="grid gap-3.5 sm:grid-cols-2">
                      <div className="min-w-0 space-y-1.5">
                        <Label
                          htmlFor="rcpt-amount"
                          required
                          className="text-xs"
                        >
                          {tPay("upload.transferredAmountLabel")}
                        </Label>
                        <div className="flex min-w-0 gap-2">
                          <Input
                            id="rcpt-amount"
                            type="number"
                            min={1}
                            step="any"
                            dir="ltr"
                            value={transferredAmount}
                            onChange={(e) => {
                              setTransferredAmount(e.target.value);
                              clearReceiptFieldError("transferredAmount");
                            }}
                            placeholder="50000"
                            disabled={isUploading}
                            aria-required="true"
                            aria-invalid={Boolean(
                              receiptErrors.transferredAmount,
                            )}
                            aria-describedby={
                              receiptErrors.transferredAmount
                                ? "rcpt-amount-error"
                                : undefined
                            }
                            className="min-h-11 min-w-0 flex-1"
                          />
                          <Select
                            value={receiptCurrency}
                            onValueChange={(value) =>
                              setReceiptCurrency(value as PaymentCurrencyCode)
                            }
                            disabled={isUploading}
                          >
                            <SelectTrigger
                              aria-label={tPay("providerMethods.currencyLabel")}
                              className="min-h-11 w-24 shrink-0 bg-surface px-2.5 text-xs font-mono"
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {PAYMENT_CURRENCIES.map((cur) => (
                                <SelectItem
                                  key={cur}
                                  value={cur}
                                  className="font-mono text-xs"
                                >
                                  {cur}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <FormFieldError
                          id="rcpt-amount-error"
                          message={receiptErrors.transferredAmount}
                        />
                        {receiptCurrency !== data.terms.agreedCurrency && (
                          <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-warning-subtle-foreground">
                            <AlertTriangle
                              className="mt-0.5 size-3.5 shrink-0"
                              aria-hidden="true"
                            />
                            <span>
                              {tPay("upload.currencyMismatchInlineWarning", {
                                agreedCurrency: data.terms.agreedCurrency,
                              })}
                            </span>
                          </p>
                        )}
                      </div>

                      <div className="min-w-0 space-y-1.5">
                        <Label
                          htmlFor="rcpt-channel"
                          required
                          className="text-xs"
                        >
                          {tPay("upload.transferChannelLabel")}
                        </Label>
                        <Input
                          id="rcpt-channel"
                          type="text"
                          value={transferChannelName}
                          onChange={(e) => {
                            setTransferChannelName(e.target.value);
                            clearReceiptFieldError("transferChannelName");
                          }}
                          placeholder={tPay("upload.transferChannelPlaceholder")}
                          disabled={isUploading}
                          className="min-h-11"
                          aria-required="true"
                          aria-invalid={Boolean(
                            receiptErrors.transferChannelName,
                          )}
                          aria-describedby={
                            receiptErrors.transferChannelName
                              ? "rcpt-channel-error"
                              : undefined
                          }
                        />
                        <FormFieldError
                          id="rcpt-channel-error"
                          message={receiptErrors.transferChannelName}
                        />
                      </div>

                      <div className="min-w-0 space-y-1.5">
                        <Label
                          htmlFor="rcpt-sender"
                          required
                          className="text-xs"
                        >
                          {tPay("upload.senderNameLabel")}
                        </Label>
                        <Input
                          id="rcpt-sender"
                          type="text"
                          value={senderName}
                          onChange={(e) => {
                            setSenderName(e.target.value);
                            clearReceiptFieldError("senderName");
                          }}
                          placeholder={tPay("upload.senderNamePlaceholder")}
                          disabled={isUploading}
                          className="min-h-11"
                          aria-required="true"
                          aria-invalid={Boolean(receiptErrors.senderName)}
                          aria-describedby={
                            receiptErrors.senderName
                              ? "rcpt-sender-error"
                              : undefined
                          }
                        />
                        <FormFieldError
                          id="rcpt-sender-error"
                          message={receiptErrors.senderName}
                        />
                      </div>

                      <div className="min-w-0 space-y-1.5">
                        <Label htmlFor="rcpt-date" required className="text-xs">
                          {tPay("upload.transferDateLabel")}
                        </Label>
                        <Input
                          id="rcpt-date"
                          type="date"
                          dir="ltr"
                          value={transferDate}
                          onChange={(e) => {
                            setTransferDate(e.target.value);
                            clearReceiptFieldError("transferDate");
                          }}
                          disabled={isUploading}
                          className="min-h-11"
                          aria-required="true"
                          aria-invalid={Boolean(receiptErrors.transferDate)}
                          aria-describedby={
                            receiptErrors.transferDate
                              ? "rcpt-date-error"
                              : undefined
                          }
                        />
                        <FormFieldError
                          id="rcpt-date-error"
                          message={receiptErrors.transferDate}
                        />
                      </div>

                      {/* Transfer Reference & Optional Customer Note */}
                      <div className="min-w-0 space-y-1.5 sm:col-span-2">
                        <Label htmlFor="rcpt-reference" className="text-xs">
                          {tPay("upload.referenceNumberLabel")}
                        </Label>
                        <Input
                          id="rcpt-reference"
                          type="text"
                          dir="ltr"
                          value={transferReference}
                          onChange={(e) => setTransferReference(e.target.value)}
                          placeholder={tPay("upload.referenceNumberPlaceholder")}
                          disabled={isUploading}
                          className="min-h-11"
                        />
                      </div>

                      <div className="min-w-0 space-y-1.5 sm:col-span-2">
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

                    {/* Explicit Customer Transfer Declaration Checkbox (Distinct from Provider Confirmation) */}
                    <div className="space-y-1.5 rounded-xl border border-border/80 bg-surface/60 p-3">
                      <label className="flex items-start gap-2.5 text-xs leading-relaxed text-foreground cursor-pointer">
                        <input
                          id="rcpt-transfer-confirmed"
                          type="checkbox"
                          checked={transferSentConfirmed}
                          onChange={(e) => {
                            setTransferSentConfirmed(e.target.checked);
                            clearReceiptFieldError("transferSentConfirmed");
                          }}
                          disabled={isUploading}
                          aria-required="true"
                          aria-invalid={Boolean(
                            receiptErrors.transferSentConfirmed,
                          )}
                          aria-describedby={
                            receiptErrors.transferSentConfirmed
                              ? "rcpt-transfer-confirmed-error"
                              : undefined
                          }
                          className="mt-0.5 size-4 shrink-0 accent-primary"
                        />
                        <span>{tPay("upload.confirmTransferSentCheckbox")}</span>
                      </label>
                      <FormFieldError
                        id="rcpt-transfer-confirmed-error"
                        message={receiptErrors.transferSentConfirmed}
                      />
                    </div>

                    {/* File Upload + Constrained Pre-Submission Preview & Inline States */}
                    <div className="min-w-0 space-y-2">
                      <Label htmlFor="rcpt-file" required className="text-xs">
                        {tPay("upload.fileInputLabel")}
                      </Label>
                      <FileAttachmentField
                        id="rcpt-file"
                        inputRef={fileInputRef}
                        accept={ALLOWED_RECEIPT_MIME_TYPES.join(",")}
                        selectedFile={selectedFile}
                        previewUrl={localPreviewUrl}
                        previewAlt={selectedFile?.name}
                        status={fileUploadStatus}
                        statusMessage={
                          fileUploadError ?? receiptErrors.file ?? null
                        }
                        hintText={tPay("upload.fileInputHint")}
                        disabled={isUploading}
                        allowPdf
                        openPdfLabel={tPay("upload.openPdfPreview")}
                        removeLabel={tPay("upload.removeSelectedFile")}
                        onFileSelect={handleFileSelect}
                        onRemove={handleRemoveSelectedFile}
                        previewTestAttr="data-receipt-pre-submit-preview"
                      />
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-border/70 pt-3">
                      <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground min-w-0">
                        <Lock className="size-3.5 text-brand shrink-0" aria-hidden="true" />
                        <span>{tPay("upload.privateStorageNotice")}</span>
                      </span>

                      <Button
                        type="submit"
                        variant="brand"
                        size="lg"
                        isLoading={isUploading}
                        disabled={isUploading}
                        data-receipt-submit-button="true"
                        className="w-full sm:w-auto min-h-11 shrink-0 gap-2"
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
          </>
        )}

        {/* 5. Submitted Transfer Receipts List & Provider Review Controls (Prioritized Top for Providers) */}
        {showPaymentSection && data.receipts.length > 0 && (
          <div className="space-y-3 pt-1">
            {role !== "provider" && <Separator />}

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
              {orderedReceipts.map((receipt) => {
                const isPreviewOpen = previewState?.receiptId === receipt.id;
                const isReviewingThis = activeReviewReceiptId === receipt.id;
                const originalIndex = data.receipts.findIndex(
                  (r) => r.id === receipt.id,
                );
                const installmentNumber =
                  data.receipts.length - (originalIndex >= 0 ? originalIndex : 0);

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
                        {receipt.customerTransferConfirmedAt && (
                          <p className="text-[11px] font-medium text-info-subtle-foreground">
                            {tPay("receiptsList.customerDeclaredSentMeta", {
                              date: formatDateTime(
                                receipt.customerTransferConfirmedAt,
                                locale,
                              ),
                            })}
                          </p>
                        )}
                      </div>

                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        isLoading={loadingPreviewId === receipt.id}
                        onClick={() => void handleOpenSignedPreview(receipt.id)}
                        className="w-full sm:w-auto min-h-11 sm:min-h-9 gap-1.5 text-xs"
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
                      <div className="min-w-0 break-words">
                        <span className="text-muted-foreground">
                          {tPay("upload.transferChannelLabel")}:{" "}
                        </span>
                        <span className="font-semibold text-foreground">
                          {receipt.transferChannelName}
                        </span>
                      </div>

                      <div className="min-w-0 break-words">
                        <span className="text-muted-foreground">
                          {tPay("upload.senderNameLabel")}:{" "}
                        </span>
                        <span className="font-semibold text-foreground">
                          {receipt.senderName}
                        </span>
                      </div>

                      <div className="min-w-0">
                        <span className="text-muted-foreground">
                          {tPay("upload.transferDateLabel")}:{" "}
                        </span>
                        <span dir="ltr" className="font-mono text-foreground">
                          {receipt.transferDate}
                        </span>
                      </div>

                      {receipt.transferReference && (
                        <div className="min-w-0 break-all">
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
                      <p className="text-xs text-muted-foreground leading-relaxed break-words">
                        <span className="font-semibold text-foreground">
                          {tPay("receiptsList.customerNotePrefix")}:{" "}
                        </span>
                        {receipt.customerNote}
                      </p>
                    )}

                    {/* Private Signed URL Preview */}
                    {isPreviewOpen && previewState && (
                      <div className="min-w-0 overflow-hidden rounded-xl border border-brand/30 bg-surface p-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="min-w-0 flex-1 font-mono text-muted-foreground truncate">
                            {previewState.fileName}
                          </span>
                          <a
                            href={previewState.signedUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex shrink-0 items-center gap-1 font-semibold text-brand hover:underline"
                          >
                            <span>{tPay("receiptsList.openFullFile")}</span>
                            <ExternalLink className="size-3.5" />
                          </a>
                        </div>

                        {previewState.mimeType === "application/pdf" ? (
                          <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-border bg-background/90 p-6 text-center">
                            <FileText className="size-8 text-brand" aria-hidden="true" />
                            <p className="text-xs font-medium text-foreground">
                              {previewState.fileName}
                            </p>
                            <a
                              href={previewState.signedUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand/90"
                            >
                              <span>{tPay("receiptsList.openFullFile")}</span>
                              <ExternalLink className="size-3.5" aria-hidden="true" />
                            </a>
                          </div>
                        ) : (
                          <div className="flex h-60 sm:h-72 w-full max-w-full items-center justify-center overflow-hidden rounded-lg border border-border bg-background/90 p-2">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={previewState.signedUrl}
                              alt={previewState.fileName}
                              className="max-h-full max-w-full h-auto w-auto rounded object-contain"
                            />
                          </div>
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
                            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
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
                                className="w-full sm:w-auto min-h-11 gap-1.5"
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
                                  setReviewError(null);
                                }}
                                className="w-full sm:w-auto min-h-11 gap-1.5 border-destructive/40 text-destructive-subtle-foreground hover:bg-destructive-subtle"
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
                                  className="min-h-11"
                                />
                              </div>

                              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  disabled={isSubmittingReview}
                                  onClick={() => {
                                    setActiveReviewReceiptId(null);
                                    setActiveReviewMode(null);
                                    setReviewError(null);
                                  }}
                                  className="w-full sm:w-auto min-h-11 sm:min-h-9"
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
                                  className="w-full sm:w-auto min-h-11 sm:min-h-9"
                                >
                                  {tPay("review.confirmSubmitAction")}
                                </Button>
                              </div>
                            </div>
                          ) : (
                            <div className="rounded-xl border border-destructive/45 bg-destructive-subtle/65 p-3.5 space-y-3">
                              <div className="space-y-1.5">
                                <Label
                                  htmlFor={`reject-reason-${receipt.id}`}
                                  required
                                  className="text-xs font-semibold"
                                >
                                  {tPay("review.rejectionReasonInputLabel")}
                                </Label>
                                <Textarea
                                  id={`reject-reason-${receipt.id}`}
                                  rows={2}
                                  value={rejectionReasonInput}
                                  onChange={(e) => {
                                    setRejectionReasonInput(e.target.value);
                                    if (reviewError) setReviewError(null);
                                  }}
                                  placeholder={tPay(
                                    "review.rejectionReasonPlaceholder",
                                  )}
                                  disabled={isSubmittingReview}
                                  aria-required="true"
                                  aria-invalid={Boolean(reviewError)}
                                  aria-describedby={
                                    reviewError
                                      ? `reject-reason-${receipt.id}-error`
                                      : undefined
                                  }
                                />
                                <FormFieldError
                                  id={`reject-reason-${receipt.id}-error`}
                                  message={reviewError}
                                />
                              </div>

                              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  disabled={isSubmittingReview}
                                  onClick={() => {
                                    setActiveReviewReceiptId(null);
                                    setActiveReviewMode(null);
                                    setReviewError(null);
                                  }}
                                  className="w-full sm:w-auto min-h-11 sm:min-h-9"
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
                                  className="w-full sm:w-auto min-h-11 sm:min-h-9"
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

        {/* Secondary Provider Receiving Methods Summary (Placed Below Pending Receipt Review) */}
        {showPaymentSection &&
          isEligibleRequestStatus &&
          role === "provider" && (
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

              <Button
                asChild
                variant="outline"
                size="sm"
                className="w-full sm:w-auto min-h-11 sm:min-h-9 gap-1.5"
              >
                <Link href={ROUTES.provider.paymentMethods}>
                  <Landmark className="size-3.5" aria-hidden="true" />
                  <span>
                    {tPay("providerRequestMethods.manageMethodsLink")}
                  </span>
                </Link>
              </Button>
            </div>
          )}

        {/* 6. Immutable Payment & Review Audit Log (Collapsible Secondary History) */}
        {showPaymentSection && data.auditLogs.length > 0 && (
          <div className="space-y-2.5 pt-1">
            <Separator />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setShowAuditLogs((v) => !v)}
              aria-expanded={showAuditLogs}
              data-toggle-payment-audit="true"
              className="w-full justify-between rounded-lg border border-border/70 bg-card/70 px-3 py-2 text-xs text-muted-foreground hover:text-foreground"
            >
              <span className="inline-flex items-center gap-2 font-semibold">
                <History className="size-3.5 text-brand shrink-0" aria-hidden="true" />
                <span>
                  {tPay("audit.toggleButton", { count: data.auditLogs.length })}
                </span>
              </span>
              {showAuditLogs ? (
                <ChevronUp className="size-4 shrink-0" aria-hidden="true" />
              ) : (
                <ChevronDown className="size-4 shrink-0" aria-hidden="true" />
              )}
            </Button>

            {showAuditLogs && (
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
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
