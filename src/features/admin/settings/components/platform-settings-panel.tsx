"use client";

import * as React from "react";
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Coins,
  Database,
  Eye,
  History,
  Info,
  Loader2,
  Lock,
  Mail,
  Play,
  Save,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Wrench,
} from "lucide-react";
import { useTranslations } from "next-intl";

import {
  FormFieldError,
  RequiredFieldsLegend,
} from "@/components/shared/form-field-error";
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
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  PAYMENT_CURRENCIES,
  PROVIDER_PAYMENT_METHOD_TYPES,
} from "@/features/payments/constants";
import type {
  PaymentCurrencyCode,
  ProviderPaymentMethodType,
} from "@/features/payments/types";
import { focusFirstInvalidField } from "@/lib/form-validation";
import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import {
  executeAutoCancelExpiredRequestsAction,
  previewAutoCancelExpiredRequestsAction,
  updateLocalPaymentPolicyAction,
  updateOperationsPolicyAction,
  updateRequestAutoCancelDaysAction,
  updateRequestPolicyAction,
  updateTransactionDeadlinePolicyAction,
} from "../actions/settings-actions";
import {
  DEADLINE_POLICY_BOUNDS,
  MAX_ACTIVE_REQUESTS_PER_CUSTOMER,
  MAX_RECEIPT_SIZE_MB,
  MIN_ACTIVE_REQUESTS_PER_CUSTOMER,
  MIN_RECEIPT_SIZE_MB,
  transactionDeadlinePolicySchema,
  type AutoCancelDryRunResult,
  type AutoCancelLastRunMeta,
  type IntegrationHealthStatus,
  type LocalPaymentPolicySettings,
  type OperationsPolicySettings,
  type PlatformSettingsWorkspaceData,
  type RequestPolicySettings,
  type SystemHealthSnapshot,
  type TransactionDeadlinePolicySettings,
} from "../lib/platform-settings-schemas";
import {
  createRequestAutoCancelSettingSchema,
  MAX_REQUEST_AUTO_CANCEL_DAYS,
  MIN_REQUEST_AUTO_CANCEL_DAYS,
  PRESET_REQUEST_AUTO_CANCEL_DAYS,
  type RequestAutoCancelPolicySnapshot,
} from "../lib/request-expiration-policy";

export interface PlatformSettingsPanelProps {
  initialWorkspace: PlatformSettingsWorkspaceData;
  locale: Locale;
}

const CURRENCY_LABEL_KEYS = {
  YER: "localPayment.currencies.YER",
  SAR: "localPayment.currencies.SAR",
  USD: "localPayment.currencies.USD",
} as const satisfies Record<PaymentCurrencyCode, string>;

const PAYMENT_METHOD_LABEL_KEYS = {
  kuraimi: "localPayment.methods.kuraimi",
  yemeni_bank: "localPayment.methods.yemeni_bank",
  exchange_company: "localPayment.methods.exchange_company",
  local_network: "localPayment.methods.local_network",
} as const satisfies Record<ProviderPaymentMethodType, string>;

const HEALTH_STATUS_KEYS = {
  configured: "systemHealth.statuses.configured",
  not_configured: "systemHealth.statuses.not_configured",
  unavailable: "systemHealth.statuses.unavailable",
} as const satisfies Record<IntegrationHealthStatus, string>;

const EMAIL_PROVIDER_KEYS = {
  smtp_and_resend: "systemHealth.emailProviders.smtp_and_resend",
  smtp: "systemHealth.emailProviders.smtp",
  resend: "systemHealth.emailProviders.resend",
  none: "systemHealth.emailProviders.none",
} as const satisfies Record<
  SystemHealthSnapshot["emailMailer"]["provider"],
  string
>;

const CONFIGURED_VERCEL_CRON_SNIPPET = JSON.stringify(
  {
    crons: [
      {
        path: "/api/cron/cancel-expired-requests",
        schedule: "0 3 * * *",
      },
    ],
  },
  null,
  2,
);

function formatDateTime(isoDate: string | null, locale: Locale): string {
  if (!isoDate) return "";
  try {
    const date = new Date(isoDate);
    if (Number.isNaN(date.getTime())) return isoDate;
    return new Intl.DateTimeFormat(locale === "ar" ? "ar-YE" : "en-US", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(date);
  } catch {
    return isoDate;
  }
}

export function PlatformSettingsPanel({
  initialWorkspace,
  locale,
}: PlatformSettingsPanelProps) {
  const t = useTranslations("AdminSettings");

  const [activeTab, setActiveTab] = React.useState<string>("requests");
  const [snapshot, setSnapshot] =
    React.useState<RequestAutoCancelPolicySnapshot>(initialWorkspace.autoCancel);
  const [daysInput, setDaysInput] = React.useState<string>(
    String(initialWorkspace.autoCancel.expirationDays),
  );
  const [fieldError, setFieldError] = React.useState<string | null>(null);
  const [statusFeedback, setStatusFeedback] = React.useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [isSavingDays, setIsSavingDays] = React.useState(false);

  // Extended request policy
  const [requestPolicy, setRequestPolicy] =
    React.useState<RequestPolicySettings>(initialWorkspace.requestPolicy);
  const [savedRequestPolicy, setSavedRequestPolicy] =
    React.useState<RequestPolicySettings>(initialWorkspace.requestPolicy);
  const [maxActiveInput, setMaxActiveInput] = React.useState<string>(
    String(initialWorkspace.requestPolicy.maxActiveRequestsPerCustomer),
  );
  const [isSavingReqPolicy, setIsSavingReqPolicy] = React.useState(false);
  const [reqPolicyFeedback, setReqPolicyFeedback] = React.useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  // Transaction deadlines & stage timers policy (WP04)
  const [deadlinePolicy, setDeadlinePolicy] =
    React.useState<TransactionDeadlinePolicySettings>(
      initialWorkspace.deadlinePolicy,
    );
  const [savedDeadlinePolicy, setSavedDeadlinePolicy] =
    React.useState<TransactionDeadlinePolicySettings>(
      initialWorkspace.deadlinePolicy,
    );
  const [isSavingDeadlinePolicy, setIsSavingDeadlinePolicy] =
    React.useState(false);
  const [deadlinePolicyFeedback, setDeadlinePolicyFeedback] = React.useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  async function handleSaveDeadlinePolicy(event: React.FormEvent) {
    event.preventDefault();
    if (!snapshot.canEdit) return;
    setDeadlinePolicyFeedback(null);

    const parsed = transactionDeadlinePolicySchema.safeParse({
      responseReminderHours: deadlinePolicy.responseReminderHours,
      paymentWindowHours: deadlinePolicy.paymentWindowHours,
      paymentReviewTargetHours: deadlinePolicy.paymentReviewTargetHours,
      deliveryReviewWindowHours: deadlinePolicy.deliveryReviewWindowHours,
      revisionDeliveryWindowHours: deadlinePolicy.revisionDeliveryWindowHours,
      disputeHandlingTargetHours: deadlinePolicy.disputeHandlingTargetHours,
      reminderBeforeHours: deadlinePolicy.reminderBeforeHours,
      maxExtensionsPerRequest: deadlinePolicy.maxExtensionsPerRequest,
      maxExtensionHours: deadlinePolicy.maxExtensionHours,
    });

    if (!parsed.success) {
      setDeadlinePolicyFeedback({
        type: "error",
        message:
          parsed.error.issues[0]?.message ?? t("deadlines.validationError"),
      });
      return;
    }

    setIsSavingDeadlinePolicy(true);
    try {
      const result = await updateTransactionDeadlinePolicyAction(
        parsed.data,
        locale,
      );
      if (!result.success) {
        setDeadlinePolicyFeedback({
          type: "error",
          message: result.error.message,
        });
        return;
      }
      setDeadlinePolicy(result.data);
      setSavedDeadlinePolicy(result.data);
      setDeadlinePolicyFeedback({
        type: "success",
        message: t("deadlines.savedSuccess", {
          version: result.data.policyVersion,
        }),
      });
    } finally {
      setIsSavingDeadlinePolicy(false);
    }
  }

  // Manual auto-cancel Dry-Run + Execute state
  const [lastRunMeta, setLastRunMeta] = React.useState<AutoCancelLastRunMeta>(
    initialWorkspace.lastAutoCancelRun,
  );
  const [dryRunResult, setDryRunResult] =
    React.useState<AutoCancelDryRunResult | null>(null);
  const [isPreviewingDryRun, setIsPreviewingDryRun] = React.useState(false);
  const [isExecuteDialogOpen, setIsExecuteDialogOpen] = React.useState(false);
  const [isExecutingManualRun, setIsExecutingManualRun] = React.useState(false);
  const [manualRunFeedback, setManualRunFeedback] = React.useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  // Local payments & currencies policy
  const [paymentPolicy, setPaymentPolicy] =
    React.useState<LocalPaymentPolicySettings>(
      initialWorkspace.localPaymentPolicy,
    );
  const [savedPaymentPolicy, setSavedPaymentPolicy] =
    React.useState<LocalPaymentPolicySettings>(
      initialWorkspace.localPaymentPolicy,
    );
  const [receiptSizeInput, setReceiptSizeInput] = React.useState<string>(
    String(initialWorkspace.localPaymentPolicy.maxReceiptSizeMb),
  );
  const [isSavingPayments, setIsSavingPayments] = React.useState(false);
  const [paymentFeedback, setPaymentFeedback] = React.useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  // Operations & maintenance policy
  const [operationsPolicy, setOperationsPolicy] =
    React.useState<OperationsPolicySettings>(initialWorkspace.operationsPolicy);
  const [savedOperationsPolicy, setSavedOperationsPolicy] =
    React.useState<OperationsPolicySettings>(initialWorkspace.operationsPolicy);
  const [isSavingOperations, setIsSavingOperations] = React.useState(false);
  const [operationsFeedback, setOperationsFeedback] = React.useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const [systemHealth, setSystemHealth] = React.useState<SystemHealthSnapshot>(
    initialWorkspace.systemHealth,
  );

  const formRef = React.useRef<HTMLFormElement | null>(null);

  React.useEffect(() => {
    setSnapshot(initialWorkspace.autoCancel);
    setDaysInput(String(initialWorkspace.autoCancel.expirationDays));
    setRequestPolicy(initialWorkspace.requestPolicy);
    setSavedRequestPolicy(initialWorkspace.requestPolicy);
    setMaxActiveInput(
      String(initialWorkspace.requestPolicy.maxActiveRequestsPerCustomer),
    );
    setDeadlinePolicy(initialWorkspace.deadlinePolicy);
    setSavedDeadlinePolicy(initialWorkspace.deadlinePolicy);
    setLastRunMeta(initialWorkspace.lastAutoCancelRun);
    setPaymentPolicy(initialWorkspace.localPaymentPolicy);
    setSavedPaymentPolicy(initialWorkspace.localPaymentPolicy);
    setReceiptSizeInput(
      String(initialWorkspace.localPaymentPolicy.maxReceiptSizeMb),
    );
    setOperationsPolicy(initialWorkspace.operationsPolicy);
    setSavedOperationsPolicy(initialWorkspace.operationsPolicy);
    setSystemHealth(initialWorkspace.systemHealth);
  }, [initialWorkspace]);

  const isDaysDirty = daysInput.trim() !== String(snapshot.expirationDays);

  const isRequestPolicyDirty =
    requestPolicy.autoCancelEnabled !== savedRequestPolicy.autoCancelEnabled ||
    maxActiveInput.trim() !==
      String(savedRequestPolicy.maxActiveRequestsPerCustomer);

  const isDeadlinePolicyDirty =
    deadlinePolicy.responseReminderHours !==
      savedDeadlinePolicy.responseReminderHours ||
    deadlinePolicy.paymentWindowHours !==
      savedDeadlinePolicy.paymentWindowHours ||
    deadlinePolicy.paymentReviewTargetHours !==
      savedDeadlinePolicy.paymentReviewTargetHours ||
    deadlinePolicy.deliveryReviewWindowHours !==
      savedDeadlinePolicy.deliveryReviewWindowHours ||
    deadlinePolicy.revisionDeliveryWindowHours !==
      savedDeadlinePolicy.revisionDeliveryWindowHours ||
    deadlinePolicy.disputeHandlingTargetHours !==
      savedDeadlinePolicy.disputeHandlingTargetHours ||
    deadlinePolicy.reminderBeforeHours !==
      savedDeadlinePolicy.reminderBeforeHours ||
    deadlinePolicy.maxExtensionsPerRequest !==
      savedDeadlinePolicy.maxExtensionsPerRequest ||
    deadlinePolicy.maxExtensionHours !== savedDeadlinePolicy.maxExtensionHours;

  const isPaymentPolicyDirty =
    paymentPolicy.defaultCurrency !== savedPaymentPolicy.defaultCurrency ||
    receiptSizeInput.trim() !== String(savedPaymentPolicy.maxReceiptSizeMb) ||
    [...paymentPolicy.enabledCurrencies].sort().join(",") !==
      [...savedPaymentPolicy.enabledCurrencies].sort().join(",") ||
    [...paymentPolicy.allowedMethods].sort().join(",") !==
      [...savedPaymentPolicy.allowedMethods].sort().join(",");

  const isOperationsPolicyDirty =
    operationsPolicy.announcementBannerEnabled !==
      savedOperationsPolicy.announcementBannerEnabled ||
    operationsPolicy.announcementBannerAr !==
      savedOperationsPolicy.announcementBannerAr ||
    operationsPolicy.announcementBannerEn !==
      savedOperationsPolicy.announcementBannerEn ||
    operationsPolicy.maintenanceMode !== savedOperationsPolicy.maintenanceMode ||
    operationsPolicy.maintenanceMessageAr !==
      savedOperationsPolicy.maintenanceMessageAr ||
    operationsPolicy.maintenanceMessageEn !==
      savedOperationsPolicy.maintenanceMessageEn;

  const isRequestsTabDirty =
    isDaysDirty || isRequestPolicyDirty || isDeadlinePolicyDirty;
  const isPaymentsTabDirty = isPaymentPolicyDirty;
  const isOperationsTabDirty = isOperationsPolicyDirty;

  const isEditingDisabled =
    !snapshot.canEdit || snapshot.migrationPending || isSavingDays;

  const handleDaysSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isEditingDisabled) return;

    setStatusFeedback(null);

    const schema = createRequestAutoCancelSettingSchema({
      required: t("validation.daysRequired"),
      integer: t("validation.daysInteger"),
      min: t("validation.daysMin", { min: MIN_REQUEST_AUTO_CANCEL_DAYS }),
      max: t("validation.daysMax", { max: MAX_REQUEST_AUTO_CANCEL_DAYS }),
    });

    const parsed = schema.safeParse({ days: daysInput });
    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message ?? t("validation.daysRequired");
      setFieldError(msg);
      focusFirstInvalidField(formRef.current, ["setting-auto-cancel-days"], {
        requireAriaInvalid: true,
      });
      return;
    }

    setFieldError(null);
    setIsSavingDays(true);

    try {
      const res = await updateRequestAutoCancelDaysAction(
        { days: parsed.data.days },
        locale,
      );

      if (!res.success) {
        const nextFieldError = res.error.fieldErrors?.days?.[0] ?? null;
        if (nextFieldError) {
          setFieldError(nextFieldError);
          focusFirstInvalidField(
            formRef.current,
            ["setting-auto-cancel-days"],
            { requireAriaInvalid: true },
          );
        }
        setStatusFeedback({
          type: "error",
          message: res.error.message,
        });
        return;
      }

      setSnapshot(res.data);
      setDaysInput(String(res.data.expirationDays));
      setDryRunResult(null);
      setStatusFeedback({
        type: "success",
        message: t("feedback.saveSuccess", { days: res.data.expirationDays }),
      });
    } catch {
      setStatusFeedback({
        type: "error",
        message: t("feedback.saveError"),
      });
    } finally {
      setIsSavingDays(false);
    }
  };

  const handleSaveRequestPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!snapshot.canEdit || snapshot.migrationPending || isSavingReqPolicy) {
      return;
    }

    const parsedMax = Number(maxActiveInput.trim());
    if (
      !Number.isInteger(parsedMax) ||
      parsedMax < MIN_ACTIVE_REQUESTS_PER_CUSTOMER ||
      parsedMax > MAX_ACTIVE_REQUESTS_PER_CUSTOMER
    ) {
      setReqPolicyFeedback({
        type: "error",
        message: t("requestPolicy.maxActiveRangeError", {
          min: MIN_ACTIVE_REQUESTS_PER_CUSTOMER,
          max: MAX_ACTIVE_REQUESTS_PER_CUSTOMER,
        }),
      });
      return;
    }

    setReqPolicyFeedback(null);
    setIsSavingReqPolicy(true);
    try {
      const res = await updateRequestPolicyAction(
        {
          autoCancelEnabled: requestPolicy.autoCancelEnabled,
          maxActiveRequestsPerCustomer: parsedMax,
        },
        locale,
      );
      if (!res.success) {
        setReqPolicyFeedback({ type: "error", message: res.error.message });
        return;
      }
      setRequestPolicy(res.data);
      setSavedRequestPolicy(res.data);
      setMaxActiveInput(String(res.data.maxActiveRequestsPerCustomer));
      setReqPolicyFeedback({
        type: "success",
        message: t("requestPolicy.saveSuccess"),
      });
    } catch {
      setReqPolicyFeedback({ type: "error", message: t("feedback.saveError") });
    } finally {
      setIsSavingReqPolicy(false);
    }
  };

  const handleDryRunPreview = async () => {
    if (isPreviewingDryRun) return;
    setManualRunFeedback(null);
    setIsPreviewingDryRun(true);
    try {
      const res = await previewAutoCancelExpiredRequestsAction(locale);
      if (!res.success) {
        setManualRunFeedback({ type: "error", message: res.error.message });
        return;
      }
      setDryRunResult(res.data);
    } catch {
      setManualRunFeedback({
        type: "error",
        message: t("manualRun.previewError"),
      });
    } finally {
      setIsPreviewingDryRun(false);
    }
  };

  const handleExecuteManualAutoCancel = async () => {
    if (!snapshot.canEdit || isExecutingManualRun) return;
    setManualRunFeedback(null);
    setIsExecutingManualRun(true);
    try {
      const res = await executeAutoCancelExpiredRequestsAction(
        { confirmed: true },
        locale,
      );
      if (!res.success) {
        setManualRunFeedback({ type: "error", message: res.error.message });
        setIsExecuteDialogOpen(false);
        return;
      }
      setSnapshot(res.data.workspace.autoCancel);
      setLastRunMeta(res.data.workspace.lastAutoCancelRun);
      setSystemHealth(res.data.workspace.systemHealth);
      setDryRunResult(null);
      setIsExecuteDialogOpen(false);
      setManualRunFeedback({
        type: "success",
        message: res.data.execution.hasMore
          ? t("manualRun.executeSuccessHasMore", {
              count: res.data.execution.cancelledCount,
            })
          : t("manualRun.executeSuccess", {
              count: res.data.execution.cancelledCount,
            }),
      });
    } catch {
      setManualRunFeedback({
        type: "error",
        message: t("manualRun.executeError"),
      });
      setIsExecuteDialogOpen(false);
    } finally {
      setIsExecutingManualRun(false);
    }
  };

  const toggleCurrency = (code: PaymentCurrencyCode) => {
    setPaymentFeedback(null);
    setPaymentPolicy((prev) => {
      const exists = prev.enabledCurrencies.includes(code);
      if (exists && prev.enabledCurrencies.length <= 1) {
        return prev;
      }
      const nextCurrencies = exists
        ? prev.enabledCurrencies.filter((c) => c !== code)
        : [...prev.enabledCurrencies, code];
      const nextDefault = nextCurrencies.includes(prev.defaultCurrency)
        ? prev.defaultCurrency
        : (nextCurrencies[0] ?? "YER");
      return {
        ...prev,
        enabledCurrencies: nextCurrencies,
        defaultCurrency: nextDefault,
      };
    });
  };

  const togglePaymentMethod = (method: ProviderPaymentMethodType) => {
    setPaymentFeedback(null);
    setPaymentPolicy((prev) => {
      const exists = prev.allowedMethods.includes(method);
      if (exists && prev.allowedMethods.length <= 1) {
        return prev;
      }
      const nextMethods = exists
        ? prev.allowedMethods.filter((m) => m !== method)
        : [...prev.allowedMethods, method];
      return { ...prev, allowedMethods: nextMethods };
    });
  };

  const handleSavePaymentPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!snapshot.canEdit || snapshot.migrationPending || isSavingPayments) {
      return;
    }

    const parsedMb = Number(receiptSizeInput.trim());
    if (
      !Number.isInteger(parsedMb) ||
      parsedMb < MIN_RECEIPT_SIZE_MB ||
      parsedMb > MAX_RECEIPT_SIZE_MB
    ) {
      setPaymentFeedback({
        type: "error",
        message: t("localPayment.receiptSizeRangeError", {
          min: MIN_RECEIPT_SIZE_MB,
          max: MAX_RECEIPT_SIZE_MB,
        }),
      });
      return;
    }

    setPaymentFeedback(null);
    setIsSavingPayments(true);
    try {
      const res = await updateLocalPaymentPolicyAction(
        {
          ...paymentPolicy,
          maxReceiptSizeMb: parsedMb,
        },
        locale,
      );
      if (!res.success) {
        setPaymentFeedback({ type: "error", message: res.error.message });
        return;
      }
      setPaymentPolicy(res.data);
      setSavedPaymentPolicy(res.data);
      setReceiptSizeInput(String(res.data.maxReceiptSizeMb));
      setPaymentFeedback({
        type: "success",
        message: t("localPayment.saveSuccess"),
      });
    } catch {
      setPaymentFeedback({ type: "error", message: t("feedback.saveError") });
    } finally {
      setIsSavingPayments(false);
    }
  };

  const handleSaveOperationsPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!snapshot.canEdit || snapshot.migrationPending || isSavingOperations) {
      return;
    }

    setOperationsFeedback(null);
    setIsSavingOperations(true);
    try {
      const res = await updateOperationsPolicyAction(operationsPolicy, locale);
      if (!res.success) {
        setOperationsFeedback({ type: "error", message: res.error.message });
        return;
      }
      setOperationsPolicy(res.data);
      setSavedOperationsPolicy(res.data);
      setOperationsFeedback({
        type: "success",
        message: t("operations.saveSuccess"),
      });
    } catch {
      setOperationsFeedback({
        type: "error",
        message: t("feedback.saveError"),
      });
    } finally {
      setIsSavingOperations(false);
    }
  };

  return (
    <div className="space-y-6" data-admin-settings-panel="true">
      {/* Page Header */}
      <div className="flex flex-col gap-3 border-b border-border/80 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className="border-primary/35 bg-primary/10 text-[11px] font-semibold text-primary"
            >
              <ShieldCheck className="me-1 size-3" aria-hidden="true" />
              {t("securityBadge")}
            </Badge>
            {(isRequestsTabDirty ||
              isPaymentsTabDirty ||
              isOperationsTabDirty) && (
              <Badge variant="warning" className="text-[11px]">
                {t("unsavedChangesBadge")}
              </Badge>
            )}
          </div>
          <h2 className="font-heading text-xl font-bold tracking-tight text-foreground sm:text-2xl">
            {t("pageTitle")}
          </h2>
          <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground sm:text-sm">
            {t("pageSubtitle")}
          </p>
        </div>

        <div className="rounded-xl border border-brand/30 bg-emerald-card-gradient px-4 py-3 text-start shadow-2xs">
          <span className="block text-[11px] font-medium text-muted-foreground">
            {t("currentPolicyLabel")}
          </span>
          <div className="mt-0.5 flex items-baseline gap-1.5">
            <span
              className="font-heading text-2xl font-bold text-foreground font-numeric"
              data-current-expiration-days={snapshot.expirationDays}
            >
              {snapshot.expirationDays}
            </span>
            <span className="text-xs font-semibold text-primary">
              {t("daysUnit")}
            </span>
            {snapshot.isDefaultFallback && (
              <Badge variant="secondary" className="ms-1 text-[10px]">
                {t("defaultBadge")}
              </Badge>
            )}
          </div>
        </div>
      </div>

      {/* Pre-migration Notice */}
      {snapshot.migrationPending && (
        <Alert className="border-warning/40 bg-warning-subtle/40 text-foreground">
          <AlertTriangle className="size-4 text-warning" aria-hidden="true" />
          <AlertTitle className="text-sm font-semibold">
            {t("migrationPendingTitle")}
          </AlertTitle>
          <AlertDescription className="text-xs leading-relaxed text-foreground/90">
            {t("migrationPendingDesc", { days: snapshot.defaultDays })}
          </AlertDescription>
        </Alert>
      )}

      {/* Read-Only Permission Notice */}
      {!snapshot.canEdit && (
        <Alert className="border-border bg-muted/50">
          <Lock className="size-4 text-muted-foreground" aria-hidden="true" />
          <AlertTitle className="text-sm font-semibold">
            {t("readOnlyTitle")}
          </AlertTitle>
          <AlertDescription className="text-xs leading-relaxed">
            {t("readOnlyDesc")}
          </AlertDescription>
        </Alert>
      )}

      {/* 4 Organized Settings Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-5">
        <TabsList className="h-auto w-full flex-wrap justify-start gap-1 p-1.5">
          <TabsTrigger
            value="requests"
            className="gap-1.5 text-xs sm:text-sm"
            data-settings-tab="requests"
          >
            <Sliders className="size-3.5" aria-hidden="true" />
            <span>{t("tabs.requests")}</span>
            {isRequestsTabDirty && (
              <span
                aria-label={t("unsavedChangesBadge")}
                className="size-2 rounded-full bg-warning"
              />
            )}
          </TabsTrigger>
          <TabsTrigger
            value="payments"
            className="gap-1.5 text-xs sm:text-sm"
            data-settings-tab="payments"
          >
            <Coins className="size-3.5" aria-hidden="true" />
            <span>{t("tabs.payments")}</span>
            {isPaymentsTabDirty && (
              <span
                aria-label={t("unsavedChangesBadge")}
                className="size-2 rounded-full bg-warning"
              />
            )}
          </TabsTrigger>
          <TabsTrigger
            value="operations"
            className="gap-1.5 text-xs sm:text-sm"
            data-settings-tab="operations"
          >
            <Wrench className="size-3.5" aria-hidden="true" />
            <span>{t("tabs.operations")}</span>
            {isOperationsTabDirty && (
              <span
                aria-label={t("unsavedChangesBadge")}
                className="size-2 rounded-full bg-warning"
              />
            )}
          </TabsTrigger>
          <TabsTrigger
            value="health"
            className="gap-1.5 text-xs sm:text-sm"
            data-settings-tab="health"
          >
            <Activity className="size-3.5" aria-hidden="true" />
            <span>{t("tabs.health")}</span>
          </TabsTrigger>
        </TabsList>

        {/* ================================================================
            TAB 1: REQUEST POLICIES + MANUAL AUTO-CANCEL DRY-RUN / EXECUTE
        ================================================================ */}
        <TabsContent value="requests" className="space-y-6">
          {/* Live Read-Only Impact Overview Cards */}
          <div className="grid gap-4 sm:grid-cols-3">
            <Card className="border border-border/85 bg-emerald-card-gradient shadow-2xs">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-xs font-medium text-muted-foreground">
                  {t("metrics.activePeriodTitle")}
                </CardTitle>
                <div className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <CalendarClock className="size-4" aria-hidden="true" />
                </div>
              </CardHeader>
              <CardContent>
                <p className="font-heading text-2xl font-bold text-foreground font-numeric">
                  {t("daysValue", { days: snapshot.expirationDays })}
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {snapshot.updatedAt
                    ? t("metrics.lastUpdatedAt", {
                        date: formatDateTime(snapshot.updatedAt, locale),
                      })
                    : t("metrics.usingDefaultPolicy", {
                        days: snapshot.defaultDays,
                      })}
                </p>
              </CardContent>
            </Card>

            <Card className="border border-border/85 bg-emerald-card-gradient shadow-2xs">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-xs font-medium text-muted-foreground">
                  {t("metrics.pendingRequestsTitle")}
                </CardTitle>
                <div className="flex size-8 items-center justify-center rounded-lg bg-info-subtle text-info-subtle-foreground">
                  <Clock className="size-4" aria-hidden="true" />
                </div>
              </CardHeader>
              <CardContent>
                <p className="font-heading text-2xl font-bold text-foreground font-numeric">
                  {snapshot.pendingRequestsCount}
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {t("metrics.pendingRequestsDesc")}
                </p>
              </CardContent>
            </Card>

            <Card className="border border-border/85 bg-emerald-card-gradient shadow-2xs">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-xs font-medium text-muted-foreground">
                  {t("metrics.eligibleNowTitle")}
                </CardTitle>
                <div
                  className={cn(
                    "flex size-8 items-center justify-center rounded-lg",
                    snapshot.currentlyExpiredPendingCount > 0
                      ? "bg-warning-subtle text-warning-subtle-foreground"
                      : "bg-success-subtle text-success-subtle-foreground",
                  )}
                >
                  <AlertCircle className="size-4" aria-hidden="true" />
                </div>
              </CardHeader>
              <CardContent>
                <p className="font-heading text-2xl font-bold text-foreground font-numeric">
                  {snapshot.currentlyExpiredPendingCount}
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {t("metrics.eligibleNowDesc", {
                    days: snapshot.expirationDays,
                  })}
                </p>
              </CardContent>
            </Card>
          </div>

          {/* Group 1: Lifecycle & Stage Policies */}
          <div className="space-y-1 pt-1">
            <h3 className="text-sm font-bold text-foreground">
              {t("groups.lifecyclePoliciesTitle")}
            </h3>
            <p className="text-xs text-muted-foreground">
              {t("groups.lifecyclePoliciesDesc")}
            </p>
          </div>

          {/* Main Auto-Cancel Days Form & Policy Safeguards */}
          <div className="grid gap-6 lg:grid-cols-12 items-start">
            <Card className="lg:col-span-7 border border-border/85 bg-surface shadow-xs">
              <CardHeader className="border-b border-border/60 pb-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-base font-bold text-foreground">
                    {t("form.cardTitle")}
                  </CardTitle>
                  {isDaysDirty && (
                    <Badge variant="warning" className="text-[10px]">
                      {t("unsavedChangesBadge")}
                    </Badge>
                  )}
                </div>
                <CardDescription className="text-xs leading-relaxed">
                  {t("form.cardDescription")}
                </CardDescription>
              </CardHeader>

              <CardContent className="pt-5">
                <form
                  ref={formRef}
                  onSubmit={handleDaysSubmit}
                  noValidate
                  className="space-y-5"
                >
                  <RequiredFieldsLegend />

                  {statusFeedback && (
                    <Alert
                      variant={
                        statusFeedback.type === "error"
                          ? "destructive"
                          : "default"
                      }
                      className={cn(
                        statusFeedback.type === "success" &&
                          "border-success/40 bg-success-subtle/40 text-success-subtle-foreground",
                      )}
                    >
                      {statusFeedback.type === "success" ? (
                        <CheckCircle2 className="size-4" aria-hidden="true" />
                      ) : (
                        <AlertCircle className="size-4" aria-hidden="true" />
                      )}
                      <AlertDescription className="text-xs font-medium">
                        {statusFeedback.message}
                      </AlertDescription>
                    </Alert>
                  )}

                  <div className="space-y-2">
                    <Label
                      htmlFor="setting-auto-cancel-days"
                      required
                      className="text-sm font-semibold text-foreground"
                    >
                      {t("form.daysLabel")}
                    </Label>

                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <div className="relative flex-1 max-w-xs">
                        <Input
                          id="setting-auto-cancel-days"
                          name="days"
                          type="number"
                          inputMode="numeric"
                          min={snapshot.minDays}
                          max={snapshot.maxDays}
                          step={1}
                          value={daysInput}
                          disabled={isEditingDisabled}
                          aria-invalid={Boolean(fieldError)}
                          aria-describedby={
                            fieldError
                              ? "setting-auto-cancel-days-error setting-auto-cancel-days-hint"
                              : "setting-auto-cancel-days-hint"
                          }
                          onChange={(e) => {
                            setDaysInput(e.target.value);
                            if (fieldError) setFieldError(null);
                            if (statusFeedback) setStatusFeedback(null);
                          }}
                          className="pe-16 font-numeric"
                        />
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-y-0 end-3 flex items-center text-xs font-medium text-muted-foreground"
                        >
                          {t("daysUnit")}
                        </span>
                      </div>

                      <span
                        id="setting-auto-cancel-days-hint"
                        className="text-xs text-muted-foreground"
                      >
                        {t("form.daysRangeHint", {
                          min: snapshot.minDays,
                          max: snapshot.maxDays,
                          defaultDays: snapshot.defaultDays,
                        })}
                      </span>
                    </div>

                    <FormFieldError
                      id="setting-auto-cancel-days-error"
                      message={fieldError}
                    />
                  </div>

                  {/* Quick Preset Chips */}
                  <div className="space-y-2">
                    <span className="block text-xs font-medium text-muted-foreground">
                      {t("form.presetsLabel")}
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {PRESET_REQUEST_AUTO_CANCEL_DAYS.map((preset) => {
                        const isSelected = daysInput.trim() === String(preset);
                        return (
                          <Button
                            key={preset}
                            type="button"
                            size="sm"
                            variant={isSelected ? "default" : "outline"}
                            disabled={isEditingDisabled}
                            onClick={() => {
                              setDaysInput(String(preset));
                              setFieldError(null);
                              setStatusFeedback(null);
                            }}
                            className="h-8 px-3 text-xs font-numeric"
                          >
                            {t("daysValue", { days: preset })}
                          </Button>
                        );
                      })}
                    </div>
                  </div>

                  <Separator />

                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="text-[11px] text-muted-foreground">
                      {snapshot.updatedByName && snapshot.updatedAt ? (
                        <span>
                          {t("form.lastModifiedBy", {
                            admin: snapshot.updatedByName,
                            date: formatDateTime(snapshot.updatedAt, locale),
                          })}
                        </span>
                      ) : (
                        <span>
                          {t("form.defaultPolicyNotice", {
                            days: snapshot.defaultDays,
                          })}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {isDaysDirty && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={isSavingDays}
                          onClick={() => {
                            setDaysInput(String(snapshot.expirationDays));
                            setFieldError(null);
                            setStatusFeedback(null);
                          }}
                        >
                          {t("form.resetButton")}
                        </Button>
                      )}

                      <Button
                        type="submit"
                        disabled={isEditingDisabled}
                        className="gap-2"
                        data-save-auto-cancel-setting="true"
                      >
                        <Save className="size-4" aria-hidden="true" />
                        <span>
                          {isSavingDays
                            ? t("form.savingButton")
                            : t("form.saveButton")}
                        </span>
                      </Button>
                    </div>
                  </div>
                </form>
              </CardContent>
            </Card>

            {/* Extended Request Controls & Policy Rules */}
            <div className="lg:col-span-5 space-y-4">
              <Card className="border border-border/85 bg-surface shadow-2xs">
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="text-sm font-semibold text-foreground">
                      {t("requestPolicy.cardTitle")}
                    </CardTitle>
                    {isRequestPolicyDirty && (
                      <Badge variant="warning" className="text-[10px]">
                        {t("unsavedChangesBadge")}
                      </Badge>
                    )}
                  </div>
                  <CardDescription className="text-xs">
                    {t("requestPolicy.cardDescription")}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <form
                    onSubmit={handleSaveRequestPolicy}
                    className="space-y-4"
                  >
                    {reqPolicyFeedback && (
                      <Alert
                        variant={
                          reqPolicyFeedback.type === "error"
                            ? "destructive"
                            : "default"
                        }
                        className={cn(
                          reqPolicyFeedback.type === "success" &&
                            "border-success/40 bg-success-subtle/40 text-success-subtle-foreground",
                        )}
                      >
                        <AlertDescription className="text-xs">
                          {reqPolicyFeedback.message}
                        </AlertDescription>
                      </Alert>
                    )}

                    <div className="flex items-center justify-between gap-3 rounded-lg border border-border/70 bg-muted/20 p-3">
                      <div className="space-y-0.5">
                        <Label
                          htmlFor="setting-auto-cancel-enabled"
                          className="text-xs font-semibold text-foreground"
                        >
                          {t("requestPolicy.autoCancelEnabledLabel")}
                        </Label>
                        <p className="text-[11px] text-muted-foreground">
                          {t("requestPolicy.autoCancelEnabledHint")}
                        </p>
                      </div>
                      <Switch
                        id="setting-auto-cancel-enabled"
                        checked={requestPolicy.autoCancelEnabled}
                        disabled={
                          !snapshot.canEdit ||
                          snapshot.migrationPending ||
                          isSavingReqPolicy
                        }
                        onCheckedChange={(checked) => {
                          setRequestPolicy((prev) => ({
                            ...prev,
                            autoCancelEnabled: checked,
                          }));
                          setReqPolicyFeedback(null);
                        }}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label
                        htmlFor="setting-max-active-requests"
                        className="text-xs font-semibold text-foreground"
                      >
                        {t("requestPolicy.maxActiveLabel")}
                      </Label>
                      <Input
                        id="setting-max-active-requests"
                        type="number"
                        inputMode="numeric"
                        min={MIN_ACTIVE_REQUESTS_PER_CUSTOMER}
                        max={MAX_ACTIVE_REQUESTS_PER_CUSTOMER}
                        value={maxActiveInput}
                        disabled={
                          !snapshot.canEdit ||
                          snapshot.migrationPending ||
                          isSavingReqPolicy
                        }
                        onChange={(e) => {
                          setMaxActiveInput(e.target.value);
                          setReqPolicyFeedback(null);
                        }}
                        className="max-w-[160px] font-numeric"
                      />
                      <p className="text-[11px] text-muted-foreground">
                        {t("requestPolicy.maxActiveHint", {
                          min: MIN_ACTIVE_REQUESTS_PER_CUSTOMER,
                          max: MAX_ACTIVE_REQUESTS_PER_CUSTOMER,
                        })}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {isRequestPolicyDirty && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={isSavingReqPolicy}
                          onClick={() => {
                            setRequestPolicy(savedRequestPolicy);
                            setMaxActiveInput(
                              String(
                                savedRequestPolicy.maxActiveRequestsPerCustomer,
                              ),
                            );
                            setReqPolicyFeedback(null);
                          }}
                        >
                          {t("form.resetButton")}
                        </Button>
                      )}
                      <Button
                        type="submit"
                        size="sm"
                        disabled={
                          !snapshot.canEdit ||
                          snapshot.migrationPending ||
                          isSavingReqPolicy
                        }
                        className="gap-1.5"
                      >
                        <Save className="size-3.5" aria-hidden="true" />
                        <span>
                          {isSavingReqPolicy
                            ? t("form.savingButton")
                            : t("requestPolicy.saveButton")}
                        </span>
                      </Button>
                    </div>
                  </form>
                </CardContent>
              </Card>

              <Card className="border border-border/85 bg-surface shadow-2xs">
                <CardHeader className="pb-3">
                  <div className="flex items-center gap-2 text-primary">
                    <Info className="size-4 shrink-0" aria-hidden="true" />
                    <CardTitle className="text-sm font-semibold">
                      {t("policyRules.title")}
                    </CardTitle>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3 text-xs leading-relaxed text-muted-foreground">
                  <ul className="space-y-2 list-disc ps-4">
                    <li>{t("policyRules.ruleEligible")}</li>
                    <li>{t("policyRules.ruleProtected")}</li>
                    <li>{t("policyRules.ruleHistory")}</li>
                    <li>{t("policyRules.ruleNotifications")}</li>
                  </ul>
                </CardContent>
              </Card>
            </div>
          </div>

          {/* Transaction Deadlines & Stage Timers Policy Card (WP04) */}
          <Card
            className="border border-border/85 bg-surface shadow-xs"
            data-deadline-policy-card="true"
          >
            <CardHeader className="border-b border-border/60 pb-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-primary">
                    <Clock className="size-4 shrink-0" aria-hidden="true" />
                    <CardTitle className="text-base font-bold text-foreground">
                      {t("deadlines.title")}
                    </CardTitle>
                  </div>
                  <CardDescription className="text-xs leading-relaxed">
                    {t("deadlines.description")}
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {isDeadlinePolicyDirty && (
                    <Badge variant="warning" className="text-[10px]">
                      {t("unsavedChangesBadge")}
                    </Badge>
                  )}
                  <Badge variant="outline" className="font-numeric text-xs">
                    {t("deadlines.policyVersionBadge", {
                      version: deadlinePolicy.policyVersion,
                    })}
                  </Badge>
                </div>
              </div>
            </CardHeader>

            <CardContent className="space-y-4 pt-4">
              <Alert className="border-primary/25 bg-primary/5">
                <Info className="size-4 text-primary" aria-hidden="true" />
                <AlertDescription className="text-xs leading-relaxed">
                  {t("deadlines.nonRetroactiveNotice")}
                </AlertDescription>
              </Alert>

              {deadlinePolicyFeedback && (
                <Alert
                  variant={
                    deadlinePolicyFeedback.type === "error"
                      ? "destructive"
                      : "default"
                  }
                  className={cn(
                    deadlinePolicyFeedback.type === "success" &&
                      "border-success/40 bg-success-subtle/40 text-success-subtle-foreground",
                  )}
                >
                  {deadlinePolicyFeedback.type === "success" ? (
                    <CheckCircle2 className="size-4" aria-hidden="true" />
                  ) : (
                    <AlertCircle className="size-4" aria-hidden="true" />
                  )}
                  <AlertDescription className="text-xs">
                    {deadlinePolicyFeedback.message}
                  </AlertDescription>
                </Alert>
              )}

              <form onSubmit={handleSaveDeadlinePolicy} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {(
                    [
                      {
                        key: "responseReminderHours",
                        labelKey: "deadlines.fields.responseReminderHours",
                        bounds: DEADLINE_POLICY_BOUNDS.responseReminderHours,
                      },
                      {
                        key: "paymentWindowHours",
                        labelKey: "deadlines.fields.paymentWindowHours",
                        bounds: DEADLINE_POLICY_BOUNDS.paymentWindowHours,
                      },
                      {
                        key: "paymentReviewTargetHours",
                        labelKey: "deadlines.fields.paymentReviewTargetHours",
                        bounds: DEADLINE_POLICY_BOUNDS.paymentReviewTargetHours,
                      },
                      {
                        key: "deliveryReviewWindowHours",
                        labelKey: "deadlines.fields.deliveryReviewWindowHours",
                        bounds:
                          DEADLINE_POLICY_BOUNDS.deliveryReviewWindowHours,
                      },
                      {
                        key: "revisionDeliveryWindowHours",
                        labelKey:
                          "deadlines.fields.revisionDeliveryWindowHours",
                        bounds:
                          DEADLINE_POLICY_BOUNDS.revisionDeliveryWindowHours,
                      },
                      {
                        key: "disputeHandlingTargetHours",
                        labelKey: "deadlines.fields.disputeHandlingTargetHours",
                        bounds:
                          DEADLINE_POLICY_BOUNDS.disputeHandlingTargetHours,
                      },
                      {
                        key: "reminderBeforeHours",
                        labelKey: "deadlines.fields.reminderBeforeHours",
                        bounds: DEADLINE_POLICY_BOUNDS.reminderBeforeHours,
                      },
                      {
                        key: "maxExtensionsPerRequest",
                        labelKey: "deadlines.fields.maxExtensionsPerRequest",
                        bounds: DEADLINE_POLICY_BOUNDS.maxExtensionsPerRequest,
                      },
                      {
                        key: "maxExtensionHours",
                        labelKey: "deadlines.fields.maxExtensionHours",
                        bounds: DEADLINE_POLICY_BOUNDS.maxExtensionHours,
                      },
                    ] as const
                  ).map((field) => (
                    <div key={field.key} className="space-y-1.5">
                      <Label
                        htmlFor={`deadline-${field.key}`}
                        className="text-xs font-medium text-foreground"
                      >
                        {t(field.labelKey)}
                      </Label>
                      <Input
                        id={`deadline-${field.key}`}
                        type="number"
                        min={field.bounds.min}
                        max={field.bounds.max}
                        step={1}
                        disabled={!snapshot.canEdit || isSavingDeadlinePolicy}
                        value={deadlinePolicy[field.key]}
                        onChange={(e) => {
                          const num = Number(e.target.value);
                          setDeadlinePolicy((prev) => ({
                            ...prev,
                            [field.key]: Number.isFinite(num) ? num : 0,
                          }));
                        }}
                        className="font-numeric"
                      />
                      <p className="text-[11px] text-muted-foreground font-numeric">
                        {t("deadlines.boundsHint", {
                          min: field.bounds.min,
                          max: field.bounds.max,
                        })}
                      </p>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  {isDeadlinePolicyDirty && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={isSavingDeadlinePolicy}
                      onClick={() => {
                        setDeadlinePolicy(savedDeadlinePolicy);
                        setDeadlinePolicyFeedback(null);
                      }}
                    >
                      {t("form.resetButton")}
                    </Button>
                  )}
                  <Button
                    type="submit"
                    size="sm"
                    disabled={!snapshot.canEdit || isSavingDeadlinePolicy}
                    className="gap-1.5"
                    data-save-deadline-policy="true"
                  >
                    {isSavingDeadlinePolicy ? (
                      <Loader2
                        className="size-3.5 animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <Save className="size-3.5" aria-hidden="true" />
                    )}
                    <span>{t("deadlines.saveButton")}</span>
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>

          <Separator className="my-2" />

          {/* Group 2: Operational Tools & Audit History */}
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-foreground">
              {t("groups.operationalToolsTitle")}
            </h3>
            <p className="text-xs text-muted-foreground">
              {t("groups.operationalToolsDesc")}
            </p>
          </div>

          {/* Manual Auto-Cancel Operations Card (Dry-Run Preview + Controlled Execute) */}
          <Card
            className="border border-border/85 bg-surface shadow-xs"
            data-manual-auto-cancel-card="true"
          >
            <CardHeader className="border-b border-border/60 pb-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-primary">
                    <Play className="size-4 shrink-0" aria-hidden="true" />
                    <CardTitle className="text-base font-bold text-foreground">
                      {t("manualRun.title")}
                    </CardTitle>
                  </div>
                  <CardDescription className="text-xs leading-relaxed">
                    {t("manualRun.description")}
                  </CardDescription>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isPreviewingDryRun}
                    onClick={handleDryRunPreview}
                    className="gap-1.5"
                    data-dry-run-auto-cancel="true"
                  >
                    {isPreviewingDryRun ? (
                      <Loader2
                        className="size-3.5 animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <Eye className="size-3.5" aria-hidden="true" />
                    )}
                    <span>{t("manualRun.dryRunButton")}</span>
                  </Button>

                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    disabled={
                      !snapshot.canEdit ||
                      snapshot.migrationPending ||
                      !requestPolicy.autoCancelEnabled ||
                      isExecutingManualRun
                    }
                    onClick={() => setIsExecuteDialogOpen(true)}
                    className="gap-1.5"
                    data-execute-auto-cancel-trigger="true"
                  >
                    <Play className="size-3.5" aria-hidden="true" />
                    <span>{t("manualRun.executeButton")}</span>
                  </Button>
                </div>
              </div>
            </CardHeader>

            <CardContent className="space-y-4 pt-4">
              {/* Last Run Metadata */}
              <div className="grid gap-3 sm:grid-cols-3 rounded-xl border border-border/70 bg-muted/25 p-3.5 text-xs">
                <div>
                  <span className="block text-[11px] text-muted-foreground">
                    {t("manualRun.lastRunAtLabel")}
                  </span>
                  <span className="mt-0.5 block font-semibold text-foreground font-numeric">
                    {lastRunMeta.lastRunAt
                      ? formatDateTime(lastRunMeta.lastRunAt, locale)
                      : t("manualRun.neverExecuted")}
                  </span>
                </div>
                <div>
                  <span className="block text-[11px] text-muted-foreground">
                    {t("manualRun.lastCancelledCountLabel")}
                  </span>
                  <span className="mt-0.5 block font-semibold text-foreground font-numeric">
                    {lastRunMeta.lastRunAt
                      ? lastRunMeta.lastCancelledCount
                      : "—"}
                  </span>
                </div>
                <div>
                  <span className="block text-[11px] text-muted-foreground">
                    {t("manualRun.triggeredByLabel")}
                  </span>
                  <span className="mt-0.5 block font-semibold text-foreground">
                    {lastRunMeta.triggerSource === "cron"
                      ? t("manualRun.sourceCron")
                      : lastRunMeta.triggeredByName
                        ? lastRunMeta.triggeredByName
                        : lastRunMeta.lastRunAt
                          ? t("manualRun.sourceManualAdmin")
                          : "—"}
                  </span>
                </div>
              </div>

              {!requestPolicy.autoCancelEnabled && (
                <Alert className="border-warning/40 bg-warning-subtle/30">
                  <AlertTriangle
                    className="size-4 text-warning"
                    aria-hidden="true"
                  />
                  <AlertDescription className="text-xs">
                    {t("manualRun.disabledNotice")}
                  </AlertDescription>
                </Alert>
              )}

              {manualRunFeedback && (
                <Alert
                  variant={
                    manualRunFeedback.type === "error"
                      ? "destructive"
                      : "default"
                  }
                  className={cn(
                    manualRunFeedback.type === "success" &&
                      "border-success/40 bg-success-subtle/40 text-success-subtle-foreground",
                  )}
                >
                  {manualRunFeedback.type === "success" ? (
                    <CheckCircle2 className="size-4" aria-hidden="true" />
                  ) : (
                    <AlertCircle className="size-4" aria-hidden="true" />
                  )}
                  <AlertDescription className="text-xs font-medium">
                    {manualRunFeedback.message}
                  </AlertDescription>
                </Alert>
              )}

              {/* Dry-Run Preview Results */}
              {dryRunResult && (
                <div
                  className="space-y-3 rounded-xl border border-info/35 bg-info-subtle/20 p-4"
                  data-dry-run-result="true"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className="text-[11px]">
                        {t("manualRun.dryRunBadge")}
                      </Badge>
                      <span className="text-xs font-semibold text-foreground">
                        {t("manualRun.dryRunSummary", {
                          count: dryRunResult.totalEligibleCount,
                          days: dryRunResult.expirationDays,
                        })}
                      </span>
                    </div>
                    <span className="text-[11px] text-muted-foreground font-numeric">
                      {t("manualRun.cutoffLabel", {
                        date: formatDateTime(dryRunResult.cutoffAt, locale),
                      })}
                    </span>
                  </div>

                  <p className="text-[11px] text-muted-foreground">
                    {t("manualRun.dryRunReadOnlyNote")}
                  </p>

                  {dryRunResult.items.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-border/80 bg-background/60 px-3 py-4 text-center text-xs text-muted-foreground">
                      {t("manualRun.dryRunEmpty")}
                    </p>
                  ) : (
                    <>
                      {/* Desktop Table */}
                      <div className="hidden overflow-x-auto rounded-lg border border-border/70 bg-background md:block">
                        <table className="w-full text-start text-xs">
                          <thead>
                            <tr className="border-b border-border/70 bg-muted/30 text-muted-foreground">
                              <th className="px-3 py-2 text-start font-semibold">
                                {t("manualRun.colService")}
                              </th>
                              <th className="px-3 py-2 text-start font-semibold">
                                {t("manualRun.colCustomer")}
                              </th>
                              <th className="px-3 py-2 text-start font-semibold">
                                {t("manualRun.colProvider")}
                              </th>
                              <th className="px-3 py-2 text-start font-semibold">
                                {t("manualRun.colDaysPending")}
                              </th>
                              <th className="px-3 py-2 text-end font-semibold">
                                {t("manualRun.colAction")}
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border/50">
                            {dryRunResult.items.map((item) => {
                              const serviceTitle =
                                locale === "ar"
                                  ? (item.serviceTitleAr ??
                                    item.serviceTitleEn ??
                                    "—")
                                  : (item.serviceTitleEn ??
                                    item.serviceTitleAr ??
                                    "—");
                              return (
                                <tr key={item.id}>
                                  <td className="px-3 py-2 font-medium text-foreground">
                                    {serviceTitle}
                                  </td>
                                  <td className="px-3 py-2 text-muted-foreground">
                                    {item.customerName ?? "—"}
                                  </td>
                                  <td className="px-3 py-2 text-muted-foreground">
                                    {item.providerName ?? "—"}
                                  </td>
                                  <td className="px-3 py-2 font-numeric">
                                    <Badge
                                      variant="secondary"
                                      className="text-[10px]"
                                    >
                                      {t("daysValue", {
                                        days: item.daysPending,
                                      })}
                                    </Badge>
                                  </td>
                                  <td className="px-3 py-2 text-end">
                                    <Link
                                      href={`/admin/requests/${item.id}`}
                                      className="text-[11px] font-medium text-primary hover:underline"
                                    >
                                      {t("manualRun.viewRequest")}
                                    </Link>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>

                      {/* Mobile Cards */}
                      <div className="space-y-2.5 md:hidden">
                        {dryRunResult.items.map((item) => {
                          const serviceTitle =
                            locale === "ar"
                              ? (item.serviceTitleAr ??
                                item.serviceTitleEn ??
                                "—")
                              : (item.serviceTitleEn ??
                                item.serviceTitleAr ??
                                "—");
                          return (
                            <div
                              key={item.id}
                              className="space-y-2 rounded-lg border border-border/70 bg-background p-3 text-xs"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <p className="font-semibold text-foreground">
                                  {serviceTitle}
                                </p>
                                <Badge
                                  variant="secondary"
                                  className="shrink-0 font-numeric text-[10px]"
                                >
                                  {t("daysValue", { days: item.daysPending })}
                                </Badge>
                              </div>
                              <div className="grid grid-cols-2 gap-2 text-[11px] text-muted-foreground">
                                <div>
                                  <span className="block font-medium text-foreground">
                                    {t("manualRun.colCustomer")}
                                  </span>
                                  <span>{item.customerName ?? "—"}</span>
                                </div>
                                <div>
                                  <span className="block font-medium text-foreground">
                                    {t("manualRun.colProvider")}
                                  </span>
                                  <span>{item.providerName ?? "—"}</span>
                                </div>
                              </div>
                              <div className="border-t border-border/50 pt-2 text-end">
                                <Link
                                  href={`/admin/requests/${item.id}`}
                                  className="text-[11px] font-medium text-primary hover:underline"
                                >
                                  {t("manualRun.viewRequest")}
                                </Link>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Policy Change Audit History */}
          <Card className="border border-border/85 bg-surface shadow-2xs">
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-primary">
                  <History className="size-4 shrink-0" aria-hidden="true" />
                  <CardTitle className="text-sm font-semibold">
                    {t("audit.title")}
                  </CardTitle>
                </div>
                <Link
                  href="/admin/audit-logs"
                  className="text-xs font-medium text-primary hover:underline"
                >
                  {t("audit.openFullAuditCenter")}
                </Link>
              </div>
              <CardDescription className="text-xs">
                {t("audit.description")}
              </CardDescription>
            </CardHeader>

            <CardContent>
              {snapshot.auditLogs.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border/80 bg-muted/25 px-4 py-5 text-center text-xs text-muted-foreground">
                  {t("audit.empty")}
                </p>
              ) : (
                <>
                  {/* Desktop Table */}
                  <div className="hidden overflow-x-auto md:block">
                    <table className="w-full text-start text-xs">
                      <thead>
                        <tr className="border-b border-border/70 text-muted-foreground">
                          <th className="py-2.5 pe-4 font-semibold text-start">
                            {t("audit.colChange")}
                          </th>
                          <th className="py-2.5 px-4 font-semibold text-start">
                            {t("audit.colAdmin")}
                          </th>
                          <th className="py-2.5 ps-4 font-semibold text-start">
                            {t("audit.colDate")}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/50">
                        {snapshot.auditLogs.map((entry) => (
                          <tr key={entry.id}>
                            <td className="py-2.5 pe-4 font-medium text-foreground">
                              {entry.previousDays !== null
                                ? t("audit.changedFromTo", {
                                    from: entry.previousDays,
                                    to: entry.newDays,
                                  })
                                : t("audit.setTo", { to: entry.newDays })}
                            </td>
                            <td className="py-2.5 px-4 text-muted-foreground">
                              {entry.changedByName || t("audit.unknownAdmin")}
                            </td>
                            <td className="py-2.5 ps-4 text-muted-foreground font-numeric">
                              <time dateTime={entry.createdAt}>
                                {formatDateTime(entry.createdAt, locale)}
                              </time>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Cards */}
                  <div className="space-y-2.5 md:hidden">
                    {snapshot.auditLogs.map((entry) => (
                      <div
                        key={entry.id}
                        className="space-y-1.5 rounded-lg border border-border/70 bg-muted/15 p-3 text-xs"
                      >
                        <p className="font-semibold text-foreground">
                          {entry.previousDays !== null
                            ? t("audit.changedFromTo", {
                                from: entry.previousDays,
                                to: entry.newDays,
                              })
                            : t("audit.setTo", { to: entry.newDays })}
                        </p>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                          <span>
                            {entry.changedByName || t("audit.unknownAdmin")}
                          </span>
                          <time
                            dateTime={entry.createdAt}
                            className="font-numeric"
                          >
                            {formatDateTime(entry.createdAt, locale)}
                          </time>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ================================================================
            TAB 2: LOCAL PAYMENTS & CURRENCIES (NO WALLET / NO GATEWAY)
        ================================================================ */}
        <TabsContent value="payments" className="space-y-5">
          <Alert className="border-primary/30 bg-primary/5">
            <Info className="size-4 text-primary" aria-hidden="true" />
            <AlertTitle className="text-sm font-semibold">
              {t("localPayment.modelNoticeTitle")}
            </AlertTitle>
            <AlertDescription className="text-xs leading-relaxed">
              {t("localPayment.modelNoticeDesc")}
            </AlertDescription>
          </Alert>

          <Card className="border border-border/85 bg-surface shadow-xs">
            <CardHeader className="border-b border-border/60 pb-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-base font-bold text-foreground">
                  {t("localPayment.cardTitle")}
                </CardTitle>
                {isPaymentPolicyDirty && (
                  <Badge variant="warning" className="text-[10px]">
                    {t("unsavedChangesBadge")}
                  </Badge>
                )}
              </div>
              <CardDescription className="text-xs">
                {t("localPayment.cardDescription")}
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-5">
              <form
                onSubmit={handleSavePaymentPolicy}
                className="space-y-6 max-w-2xl"
              >
                {paymentFeedback && (
                  <Alert
                    variant={
                      paymentFeedback.type === "error"
                        ? "destructive"
                        : "default"
                    }
                    className={cn(
                      paymentFeedback.type === "success" &&
                        "border-success/40 bg-success-subtle/40 text-success-subtle-foreground",
                    )}
                  >
                    <AlertDescription className="text-xs font-medium">
                      {paymentFeedback.message}
                    </AlertDescription>
                  </Alert>
                )}

                {/* Enabled Currencies */}
                <div className="space-y-2.5">
                  <Label className="text-sm font-semibold text-foreground">
                    {t("localPayment.enabledCurrenciesLabel")}
                  </Label>
                  <div className="flex flex-wrap gap-2">
                    {PAYMENT_CURRENCIES.map((code) => {
                      const active =
                        paymentPolicy.enabledCurrencies.includes(code);
                      return (
                        <Button
                          key={code}
                          type="button"
                          size="sm"
                          variant={active ? "default" : "outline"}
                          disabled={
                            !snapshot.canEdit ||
                            snapshot.migrationPending ||
                            isSavingPayments
                          }
                          onClick={() => toggleCurrency(code)}
                          className="gap-1.5 text-xs"
                        >
                          <span className="font-mono font-bold">{code}</span>
                          <span>— {t(CURRENCY_LABEL_KEYS[code])}</span>
                        </Button>
                      );
                    })}
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {t("localPayment.enabledCurrenciesHint")}
                  </p>
                </div>

                {/* Default Currency */}
                <div className="space-y-2 max-w-xs">
                  <Label
                    htmlFor="setting-default-currency"
                    className="text-sm font-semibold text-foreground"
                  >
                    {t("localPayment.defaultCurrencyLabel")}
                  </Label>
                  <Select
                    value={paymentPolicy.defaultCurrency}
                    disabled={
                      !snapshot.canEdit ||
                      snapshot.migrationPending ||
                      isSavingPayments
                    }
                    onValueChange={(value) => {
                      setPaymentPolicy((prev) => ({
                        ...prev,
                        defaultCurrency: value as PaymentCurrencyCode,
                      }));
                      setPaymentFeedback(null);
                    }}
                  >
                    <SelectTrigger id="setting-default-currency">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {paymentPolicy.enabledCurrencies.map((code) => (
                        <SelectItem key={code} value={code}>
                          {code} — {t(CURRENCY_LABEL_KEYS[code])}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {/* Max Receipt Upload Size */}
                <div className="space-y-2 max-w-xs">
                  <Label
                    htmlFor="setting-max-receipt-size"
                    className="text-sm font-semibold text-foreground"
                  >
                    {t("localPayment.maxReceiptSizeLabel")}
                  </Label>
                  <div className="relative">
                    <Input
                      id="setting-max-receipt-size"
                      type="number"
                      inputMode="numeric"
                      min={MIN_RECEIPT_SIZE_MB}
                      max={MAX_RECEIPT_SIZE_MB}
                      value={receiptSizeInput}
                      disabled={
                        !snapshot.canEdit ||
                        snapshot.migrationPending ||
                        isSavingPayments
                      }
                      onChange={(e) => {
                        setReceiptSizeInput(e.target.value);
                        setPaymentFeedback(null);
                      }}
                      className="pe-14 font-numeric"
                    />
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 end-3 flex items-center text-xs font-medium text-muted-foreground"
                    >
                      {t("localPayment.mbUnit")}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {t("localPayment.maxReceiptSizeHint", {
                      min: MIN_RECEIPT_SIZE_MB,
                      max: MAX_RECEIPT_SIZE_MB,
                    })}
                  </p>
                </div>

                {/* Allowed Local Transfer Methods */}
                <div className="space-y-2.5">
                  <Label className="text-sm font-semibold text-foreground">
                    {t("localPayment.allowedMethodsLabel")}
                  </Label>
                  <div className="flex flex-wrap gap-2">
                    {PROVIDER_PAYMENT_METHOD_TYPES.map((method) => {
                      const active =
                        paymentPolicy.allowedMethods.includes(method);
                      return (
                        <Button
                          key={method}
                          type="button"
                          size="sm"
                          variant={active ? "default" : "outline"}
                          disabled={
                            !snapshot.canEdit ||
                            snapshot.migrationPending ||
                            isSavingPayments
                          }
                          onClick={() => togglePaymentMethod(method)}
                          className="text-xs"
                        >
                          {t(PAYMENT_METHOD_LABEL_KEYS[method])}
                        </Button>
                      );
                    })}
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {t("localPayment.allowedMethodsHint")}
                  </p>
                </div>

                <Separator />

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="submit"
                    disabled={
                      !snapshot.canEdit ||
                      snapshot.migrationPending ||
                      isSavingPayments
                    }
                    className="gap-2"
                  >
                    <Save className="size-4" aria-hidden="true" />
                    <span>
                      {isSavingPayments
                        ? t("form.savingButton")
                        : t("localPayment.saveButton")}
                    </span>
                  </Button>
                  {isPaymentPolicyDirty && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={isSavingPayments}
                      onClick={() => {
                        setPaymentPolicy(savedPaymentPolicy);
                        setReceiptSizeInput(
                          String(savedPaymentPolicy.maxReceiptSizeMb),
                        );
                        setPaymentFeedback(null);
                      }}
                    >
                      {t("form.resetButton")}
                    </Button>
                  )}
                </div>
              </form>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ================================================================
            TAB 3: OPERATIONS & MAINTENANCE
        ================================================================ */}
        <TabsContent value="operations" className="space-y-5">
          <Alert className="border-success/35 bg-success-subtle/30">
            <ShieldCheck className="size-4 text-success" aria-hidden="true" />
            <AlertTitle className="text-sm font-semibold">
              {t("operations.adminBypassTitle")}
            </AlertTitle>
            <AlertDescription className="text-xs leading-relaxed">
              {t("operations.adminBypassDesc")}
            </AlertDescription>
          </Alert>

          <Card className="border border-border/85 bg-surface shadow-xs">
            <CardHeader className="border-b border-border/60 pb-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-base font-bold text-foreground">
                  {t("operations.cardTitle")}
                </CardTitle>
                {isOperationsPolicyDirty && (
                  <Badge variant="warning" className="text-[10px]">
                    {t("unsavedChangesBadge")}
                  </Badge>
                )}
              </div>
              <CardDescription className="text-xs">
                {t("operations.cardDescription")}
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-5">
              <form
                onSubmit={handleSaveOperationsPolicy}
                className="space-y-6 max-w-3xl"
              >
                {operationsFeedback && (
                  <Alert
                    variant={
                      operationsFeedback.type === "error"
                        ? "destructive"
                        : "default"
                    }
                    className={cn(
                      operationsFeedback.type === "success" &&
                        "border-success/40 bg-success-subtle/40 text-success-subtle-foreground",
                    )}
                  >
                    <AlertDescription className="text-xs font-medium">
                      {operationsFeedback.message}
                    </AlertDescription>
                  </Alert>
                )}

                {/* Bilingual Site Announcement Banner */}
                <div className="space-y-4 rounded-xl border border-border/75 bg-muted/15 p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <Label
                        htmlFor="setting-banner-enabled"
                        className="text-sm font-semibold text-foreground"
                      >
                        {t("operations.bannerToggleLabel")}
                      </Label>
                      <p className="text-xs text-muted-foreground">
                        {t("operations.bannerToggleHint")}
                      </p>
                    </div>
                    <Switch
                      id="setting-banner-enabled"
                      checked={operationsPolicy.announcementBannerEnabled}
                      disabled={
                        !snapshot.canEdit ||
                        snapshot.migrationPending ||
                        isSavingOperations
                      }
                      onCheckedChange={(checked) => {
                        setOperationsPolicy((prev) => ({
                          ...prev,
                          announcementBannerEnabled: checked,
                        }));
                        setOperationsFeedback(null);
                      }}
                    />
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label
                        htmlFor="setting-banner-ar"
                        className="text-xs font-medium"
                      >
                        {t("operations.bannerArLabel")}
                      </Label>
                      <Textarea
                        id="setting-banner-ar"
                        dir="rtl"
                        rows={2}
                        maxLength={300}
                        value={operationsPolicy.announcementBannerAr}
                        disabled={
                          !snapshot.canEdit ||
                          snapshot.migrationPending ||
                          isSavingOperations
                        }
                        onChange={(e) =>
                          setOperationsPolicy((prev) => ({
                            ...prev,
                            announcementBannerAr: e.target.value,
                          }))
                        }
                        placeholder={t("operations.bannerArPlaceholder")}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label
                        htmlFor="setting-banner-en"
                        className="text-xs font-medium"
                      >
                        {t("operations.bannerEnLabel")}
                      </Label>
                      <Textarea
                        id="setting-banner-en"
                        dir="ltr"
                        rows={2}
                        maxLength={300}
                        value={operationsPolicy.announcementBannerEn}
                        disabled={
                          !snapshot.canEdit ||
                          snapshot.migrationPending ||
                          isSavingOperations
                        }
                        onChange={(e) =>
                          setOperationsPolicy((prev) => ({
                            ...prev,
                            announcementBannerEn: e.target.value,
                          }))
                        }
                        placeholder={t("operations.bannerEnPlaceholder")}
                      />
                    </div>
                  </div>
                </div>

                {/* Optional Maintenance Mode */}
                <div className="space-y-4 rounded-xl border border-warning/35 bg-warning-subtle/15 p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <Label
                        htmlFor="setting-maintenance-mode"
                        className="text-sm font-semibold text-foreground"
                      >
                        {t("operations.maintenanceToggleLabel")}
                      </Label>
                      <p className="text-xs text-muted-foreground">
                        {t("operations.maintenanceToggleHint")}
                      </p>
                    </div>
                    <Switch
                      id="setting-maintenance-mode"
                      checked={operationsPolicy.maintenanceMode}
                      disabled={
                        !snapshot.canEdit ||
                        snapshot.migrationPending ||
                        isSavingOperations
                      }
                      onCheckedChange={(checked) => {
                        setOperationsPolicy((prev) => ({
                          ...prev,
                          maintenanceMode: checked,
                        }));
                        setOperationsFeedback(null);
                      }}
                    />
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label
                        htmlFor="setting-maintenance-ar"
                        className="text-xs font-medium"
                      >
                        {t("operations.maintenanceArLabel")}
                      </Label>
                      <Textarea
                        id="setting-maintenance-ar"
                        dir="rtl"
                        rows={3}
                        maxLength={500}
                        value={operationsPolicy.maintenanceMessageAr}
                        disabled={
                          !snapshot.canEdit ||
                          snapshot.migrationPending ||
                          isSavingOperations
                        }
                        onChange={(e) =>
                          setOperationsPolicy((prev) => ({
                            ...prev,
                            maintenanceMessageAr: e.target.value,
                          }))
                        }
                        placeholder={t("operations.maintenanceArPlaceholder")}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label
                        htmlFor="setting-maintenance-en"
                        className="text-xs font-medium"
                      >
                        {t("operations.maintenanceEnLabel")}
                      </Label>
                      <Textarea
                        id="setting-maintenance-en"
                        dir="ltr"
                        rows={3}
                        maxLength={500}
                        value={operationsPolicy.maintenanceMessageEn}
                        disabled={
                          !snapshot.canEdit ||
                          snapshot.migrationPending ||
                          isSavingOperations
                        }
                        onChange={(e) =>
                          setOperationsPolicy((prev) => ({
                            ...prev,
                            maintenanceMessageEn: e.target.value,
                          }))
                        }
                        placeholder={t("operations.maintenanceEnPlaceholder")}
                      />
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="submit"
                    disabled={
                      !snapshot.canEdit ||
                      snapshot.migrationPending ||
                      isSavingOperations
                    }
                    className="gap-2"
                  >
                    <Save className="size-4" aria-hidden="true" />
                    <span>
                      {isSavingOperations
                        ? t("form.savingButton")
                        : t("operations.saveButton")}
                    </span>
                  </Button>
                  {isOperationsPolicyDirty && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={isSavingOperations}
                      onClick={() => {
                        setOperationsPolicy(savedOperationsPolicy);
                        setOperationsFeedback(null);
                      }}
                    >
                      {t("form.resetButton")}
                    </Button>
                  )}
                </div>
              </form>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ================================================================
            TAB 4: SYSTEM HEALTH & INTEGRATIONS (READ-ONLY, ZERO SECRETS)
        ================================================================ */}
        <TabsContent value="health" className="space-y-5">
          <Alert className="border-border bg-muted/40">
            <Lock className="size-4 text-muted-foreground" aria-hidden="true" />
            <AlertTitle className="text-sm font-semibold">
              {t("systemHealth.noSecretsTitle")}
            </AlertTitle>
            <AlertDescription className="text-xs leading-relaxed">
              {t("systemHealth.noSecretsDesc")}
            </AlertDescription>
          </Alert>

          <div
            className="grid gap-4 md:grid-cols-2"
            data-system-health-grid="true"
          >
            {/* Email Mailer */}
            <Card className="border border-border/85 bg-surface shadow-2xs">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <div className="flex items-center gap-2">
                  <Mail className="size-4 text-primary" aria-hidden="true" />
                  <CardTitle className="text-sm font-semibold">
                    {t("systemHealth.emailTitle")}
                  </CardTitle>
                </div>
                <Badge
                  variant={
                    systemHealth.emailMailer.status === "configured"
                      ? "success"
                      : "secondary"
                  }
                  className="text-[10px]"
                >
                  {t(HEALTH_STATUS_KEYS[systemHealth.emailMailer.status])}
                </Badge>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground space-y-1">
                <p>{t("systemHealth.emailDesc")}</p>
                <p className="font-medium text-foreground">
                  {t("systemHealth.emailProviderLabel")}:{" "}
                  {t(EMAIL_PROVIDER_KEYS[systemHealth.emailMailer.provider])}
                </p>
              </CardContent>
            </Card>

            {/* Upstash Redis */}
            <Card className="border border-border/85 bg-surface shadow-2xs">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <div className="flex items-center gap-2">
                  <Server className="size-4 text-primary" aria-hidden="true" />
                  <CardTitle className="text-sm font-semibold">
                    {t("systemHealth.redisTitle")}
                  </CardTitle>
                </div>
                <Badge
                  variant={
                    systemHealth.upstashRedis.status === "configured"
                      ? "success"
                      : "secondary"
                  }
                  className="text-[10px]"
                >
                  {t(HEALTH_STATUS_KEYS[systemHealth.upstashRedis.status])}
                </Badge>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                <p>{t("systemHealth.redisDesc")}</p>
              </CardContent>
            </Card>

            {/* CRON_SECRET */}
            <Card className="border border-border/85 bg-surface shadow-2xs">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <div className="flex items-center gap-2">
                  <Clock className="size-4 text-primary" aria-hidden="true" />
                  <CardTitle className="text-sm font-semibold">
                    {t("systemHealth.cronSecretTitle")}
                  </CardTitle>
                </div>
                <Badge
                  variant={
                    systemHealth.cronSecret.status === "configured"
                      ? "success"
                      : "secondary"
                  }
                  className="text-[10px]"
                >
                  {t(HEALTH_STATUS_KEYS[systemHealth.cronSecret.status])}
                </Badge>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                <p>{t("systemHealth.cronSecretDesc")}</p>
              </CardContent>
            </Card>

            {/* Sentry */}
            <Card className="border border-border/85 bg-surface shadow-2xs">
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <div className="flex items-center gap-2">
                  <ShieldAlert
                    className="size-4 text-primary"
                    aria-hidden="true"
                  />
                  <CardTitle className="text-sm font-semibold">
                    {t("systemHealth.sentryTitle")}
                  </CardTitle>
                </div>
                <Badge
                  variant={
                    systemHealth.sentry.status === "configured"
                      ? "success"
                      : "secondary"
                  }
                  className="text-[10px]"
                >
                  {t(HEALTH_STATUS_KEYS[systemHealth.sentry.status])}
                </Badge>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                <p>{t("systemHealth.sentryDesc")}</p>
              </CardContent>
            </Card>
          </div>

          {/* Latest Database Migrations (Read-Only) */}
          <Card className="border border-border/85 bg-surface shadow-2xs">
            <CardHeader className="flex flex-row items-center justify-between pb-2">
              <div className="flex items-center gap-2">
                <Database className="size-4 text-primary" aria-hidden="true" />
                <CardTitle className="text-sm font-semibold">
                  {t("systemHealth.migrationsTitle")}
                </CardTitle>
              </div>
              <Badge
                variant={
                  systemHealth.migrations.status === "available"
                    ? "success"
                    : "secondary"
                }
                className="text-[10px]"
              >
                {systemHealth.migrations.status === "available"
                  ? t("systemHealth.migrationsAvailable")
                  : t("systemHealth.statuses.unavailable")}
              </Badge>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground">
              {systemHealth.migrations.status === "available" ? (
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <span className="block text-[11px]">
                      {t("systemHealth.migrationsCountLabel")}
                    </span>
                    <span className="font-semibold text-foreground font-numeric">
                      {systemHealth.migrations.appliedCount}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[11px]">
                      {t("systemHealth.migrationsLatestVersion")}
                    </span>
                    <span className="font-mono font-semibold text-foreground">
                      {systemHealth.migrations.latestVersion ?? "—"}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[11px]">
                      {t("systemHealth.migrationsLatestName")}
                    </span>
                    <span className="font-mono text-foreground">
                      {systemHealth.migrations.latestName ?? "—"}
                    </span>
                  </div>
                </div>
              ) : (
                <p>{t("systemHealth.migrationsUnavailableDesc")}</p>
              )}
            </CardContent>
          </Card>

          {/* Configured Vercel Cron Schedule (Read-Only) */}
          <Card
            className="border border-primary/35 bg-surface shadow-2xs"
            data-cron-proposal-card="true"
          >
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-primary">
                  <CalendarClock
                    className="size-4 shrink-0"
                    aria-hidden="true"
                  />
                  <CardTitle className="text-sm font-semibold">
                    {t("cronProposal.title")}
                  </CardTitle>
                </div>
                <Badge
                  variant={
                    systemHealth.cronSecret.status === "configured"
                      ? "success"
                      : "outline"
                  }
                  className="text-[10px]"
                >
                  {t("cronProposal.pendingApprovalBadge")}
                </Badge>
              </div>
              <CardDescription className="text-xs leading-relaxed">
                {t("cronProposal.description")}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-xs text-muted-foreground">
              <div className="rounded-lg border border-border/70 bg-muted/40 p-3 font-mono text-[11px] text-foreground/90 overflow-x-auto" dir="ltr">
                <pre>{CONFIGURED_VERCEL_CRON_SNIPPET}</pre>
              </div>
              <p className="text-[11px] leading-relaxed">
                {t("cronProposal.note")}
              </p>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Execute Manual Auto-Cancel Confirmation Dialog */}
      <Dialog open={isExecuteDialogOpen} onOpenChange={setIsExecuteDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("manualRun.confirmTitle")}</DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              {t("manualRun.confirmDescription", {
                days: snapshot.expirationDays,
                eligible:
                  dryRunResult?.totalEligibleCount ??
                  snapshot.currentlyExpiredPendingCount,
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={isExecutingManualRun}
              onClick={() => setIsExecuteDialogOpen(false)}
            >
              {t("manualRun.confirmCancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={isExecutingManualRun}
              onClick={handleExecuteManualAutoCancel}
              className="gap-1.5"
              data-confirm-execute-auto-cancel="true"
            >
              {isExecutingManualRun && (
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              )}
              <span>{t("manualRun.confirmSubmit")}</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
