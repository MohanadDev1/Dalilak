import { z } from "zod";

import {
  PAYMENT_CURRENCIES,
  PROVIDER_PAYMENT_METHOD_TYPES,
} from "@/features/payments/constants";
import type {
  PaymentCurrencyCode,
  ProviderPaymentMethodType,
} from "@/features/payments/types";
import type { RequestAutoCancelPolicySnapshot } from "./request-expiration-policy";

export const REQUEST_POLICY_SETTING_KEY = "request_policy" as const;
export const LOCAL_PAYMENT_POLICY_SETTING_KEY = "local_payment_policy" as const;
export const OPERATIONS_POLICY_SETTING_KEY = "operations_policy" as const;
export const TRANSACTION_DEADLINE_POLICY_SETTING_KEY =
  "transaction_deadline_policy" as const;
export const AUTO_CANCEL_LAST_RUN_SETTING_KEY =
  "request_auto_cancel_last_run" as const;

export const DEADLINE_POLICY_BOUNDS = {
  responseReminderHours: { min: 2, max: 336 },
  paymentWindowHours: { min: 6, max: 720 },
  paymentReviewTargetHours: { min: 4, max: 336 },
  deliveryReviewWindowHours: { min: 12, max: 720 },
  revisionDeliveryWindowHours: { min: 6, max: 720 },
  disputeHandlingTargetHours: { min: 6, max: 720 },
  reminderBeforeHours: { min: 1, max: 168 },
  maxExtensionsPerRequest: { min: 0, max: 5 },
  maxExtensionHours: { min: 6, max: 720 },
} as const;

export interface TransactionDeadlinePolicySettings {
  policyVersion: number;
  responseReminderHours: number;
  paymentWindowHours: number;
  paymentReviewTargetHours: number;
  deliveryReviewWindowHours: number;
  revisionDeliveryWindowHours: number;
  disputeHandlingTargetHours: number;
  reminderBeforeHours: number;
  maxExtensionsPerRequest: number;
  maxExtensionHours: number;
}

export const MIN_ACTIVE_REQUESTS_PER_CUSTOMER = 1;
export const MAX_ACTIVE_REQUESTS_PER_CUSTOMER = 100;
export const DEFAULT_MAX_ACTIVE_REQUESTS_PER_CUSTOMER = 10;

export const MIN_RECEIPT_SIZE_MB = 1;
export const MAX_RECEIPT_SIZE_MB = 20;
export const DEFAULT_MAX_RECEIPT_SIZE_MB = 5;

export interface RequestPolicySettings {
  autoCancelEnabled: boolean;
  maxActiveRequestsPerCustomer: number;
}

export interface LocalPaymentPolicySettings {
  defaultCurrency: PaymentCurrencyCode;
  enabledCurrencies: PaymentCurrencyCode[];
  maxReceiptSizeMb: number;
  allowedMethods: ProviderPaymentMethodType[];
}

export interface OperationsPolicySettings {
  announcementBannerEnabled: boolean;
  announcementBannerAr: string;
  announcementBannerEn: string;
  maintenanceMode: boolean;
  maintenanceMessageAr: string;
  maintenanceMessageEn: string;
}

export interface AutoCancelLastRunMeta {
  lastRunAt: string | null;
  lastCancelledCount: number;
  triggeredBy: string | null;
  triggeredByName: string | null;
  triggerSource: "cron" | "manual_admin" | null;
}

export interface AutoCancelDryRunItem {
  id: string;
  serviceTitleAr: string | null;
  serviceTitleEn: string | null;
  customerName: string | null;
  providerName: string | null;
  createdAt: string;
  daysPending: number;
}

export interface AutoCancelDryRunResult {
  dryRun: true;
  autoCancelEnabled: boolean;
  expirationDays: number;
  cutoffAt: string;
  evaluatedAt: string;
  totalEligibleCount: number;
  items: AutoCancelDryRunItem[];
}

export interface AutoCancelExecuteResult {
  cancelledCount: number;
  expirationDays: number;
  cutoffAt: string;
  hasMore: boolean;
  lastRunAt: string;
  triggeredBy: string;
  triggeredByName: string | null;
}

export type IntegrationHealthStatus =
  | "configured"
  | "not_configured"
  | "unavailable";

export interface SystemHealthSnapshot {
  emailMailer: {
    status: IntegrationHealthStatus;
    provider: "smtp" | "resend" | "smtp_and_resend" | "none";
  };
  upstashRedis: {
    status: IntegrationHealthStatus;
  };
  cronSecret: {
    status: IntegrationHealthStatus;
  };
  sentry: {
    status: IntegrationHealthStatus;
  };
  migrations: {
    status: "available" | "unavailable";
    latestVersion: string | null;
    latestName: string | null;
    appliedCount: number;
  };
}

export interface PlatformSettingsWorkspaceData {
  autoCancel: RequestAutoCancelPolicySnapshot;
  requestPolicy: RequestPolicySettings;
  deadlinePolicy: TransactionDeadlinePolicySettings;
  localPaymentPolicy: LocalPaymentPolicySettings;
  operationsPolicy: OperationsPolicySettings;
  lastAutoCancelRun: AutoCancelLastRunMeta;
  systemHealth: SystemHealthSnapshot;
}

export const DEFAULT_REQUEST_POLICY: RequestPolicySettings = {
  autoCancelEnabled: true,
  maxActiveRequestsPerCustomer: DEFAULT_MAX_ACTIVE_REQUESTS_PER_CUSTOMER,
};

export const DEFAULT_TRANSACTION_DEADLINE_POLICY: TransactionDeadlinePolicySettings =
  {
    policyVersion: 1,
    responseReminderHours: 24,
    paymentWindowHours: 48,
    paymentReviewTargetHours: 24,
    deliveryReviewWindowHours: 72,
    revisionDeliveryWindowHours: 48,
    disputeHandlingTargetHours: 48,
    reminderBeforeHours: 12,
    maxExtensionsPerRequest: 2,
    maxExtensionHours: 168,
  };

export const DEFAULT_LOCAL_PAYMENT_POLICY: LocalPaymentPolicySettings = {
  defaultCurrency: "YER",
  enabledCurrencies: [...PAYMENT_CURRENCIES],
  maxReceiptSizeMb: DEFAULT_MAX_RECEIPT_SIZE_MB,
  allowedMethods: [...PROVIDER_PAYMENT_METHOD_TYPES],
};

export const DEFAULT_OPERATIONS_POLICY: OperationsPolicySettings = {
  announcementBannerEnabled: false,
  announcementBannerAr: "",
  announcementBannerEn: "",
  maintenanceMode: false,
  maintenanceMessageAr: "",
  maintenanceMessageEn: "",
};

export const DEFAULT_LAST_RUN_META: AutoCancelLastRunMeta = {
  lastRunAt: null,
  lastCancelledCount: 0,
  triggeredBy: null,
  triggeredByName: null,
  triggerSource: null,
};

export const requestPolicySchema = z.object({
  autoCancelEnabled: z.boolean(),
  maxActiveRequestsPerCustomer: z.coerce
    .number()
    .int()
    .min(MIN_ACTIVE_REQUESTS_PER_CUSTOMER)
    .max(MAX_ACTIVE_REQUESTS_PER_CUSTOMER),
});

export const localPaymentPolicySchema = z
  .object({
    defaultCurrency: z.enum(PAYMENT_CURRENCIES),
    enabledCurrencies: z.array(z.enum(PAYMENT_CURRENCIES)).min(1),
    maxReceiptSizeMb: z.coerce
      .number()
      .int()
      .min(MIN_RECEIPT_SIZE_MB)
      .max(MAX_RECEIPT_SIZE_MB),
    allowedMethods: z.array(z.enum(PROVIDER_PAYMENT_METHOD_TYPES)).min(1),
  })
  .superRefine((data, ctx) => {
    if (!data.enabledCurrencies.includes(data.defaultCurrency)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["defaultCurrency"],
        message: "Default currency must be included in enabled currencies.",
      });
    }
  });

export const operationsPolicySchema = z.object({
  announcementBannerEnabled: z.boolean(),
  announcementBannerAr: z.string().trim().max(300),
  announcementBannerEn: z.string().trim().max(300),
  maintenanceMode: z.boolean(),
  maintenanceMessageAr: z.string().trim().max(500),
  maintenanceMessageEn: z.string().trim().max(500),
});

export const transactionDeadlinePolicySchema = z.object({
  responseReminderHours: z.coerce
    .number()
    .int()
    .min(DEADLINE_POLICY_BOUNDS.responseReminderHours.min)
    .max(DEADLINE_POLICY_BOUNDS.responseReminderHours.max),
  paymentWindowHours: z.coerce
    .number()
    .int()
    .min(DEADLINE_POLICY_BOUNDS.paymentWindowHours.min)
    .max(DEADLINE_POLICY_BOUNDS.paymentWindowHours.max),
  paymentReviewTargetHours: z.coerce
    .number()
    .int()
    .min(DEADLINE_POLICY_BOUNDS.paymentReviewTargetHours.min)
    .max(DEADLINE_POLICY_BOUNDS.paymentReviewTargetHours.max),
  deliveryReviewWindowHours: z.coerce
    .number()
    .int()
    .min(DEADLINE_POLICY_BOUNDS.deliveryReviewWindowHours.min)
    .max(DEADLINE_POLICY_BOUNDS.deliveryReviewWindowHours.max),
  revisionDeliveryWindowHours: z.coerce
    .number()
    .int()
    .min(DEADLINE_POLICY_BOUNDS.revisionDeliveryWindowHours.min)
    .max(DEADLINE_POLICY_BOUNDS.revisionDeliveryWindowHours.max),
  disputeHandlingTargetHours: z.coerce
    .number()
    .int()
    .min(DEADLINE_POLICY_BOUNDS.disputeHandlingTargetHours.min)
    .max(DEADLINE_POLICY_BOUNDS.disputeHandlingTargetHours.max),
  reminderBeforeHours: z.coerce
    .number()
    .int()
    .min(DEADLINE_POLICY_BOUNDS.reminderBeforeHours.min)
    .max(DEADLINE_POLICY_BOUNDS.reminderBeforeHours.max),
  maxExtensionsPerRequest: z.coerce
    .number()
    .int()
    .min(DEADLINE_POLICY_BOUNDS.maxExtensionsPerRequest.min)
    .max(DEADLINE_POLICY_BOUNDS.maxExtensionsPerRequest.max),
  maxExtensionHours: z.coerce
    .number()
    .int()
    .min(DEADLINE_POLICY_BOUNDS.maxExtensionHours.min)
    .max(DEADLINE_POLICY_BOUNDS.maxExtensionHours.max),
});

export type TransactionDeadlinePolicyInput = z.infer<
  typeof transactionDeadlinePolicySchema
>;

function clampPolicyInt(
  raw: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    return fallback;
  }
  return n;
}

export function parseTransactionDeadlinePolicyValue(
  raw: unknown,
): TransactionDeadlinePolicySettings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_TRANSACTION_DEADLINE_POLICY };
  }
  const r = raw as Record<string, unknown>;
  const policyVersion = Number(r.policy_version);
  return {
    policyVersion:
      Number.isInteger(policyVersion) && policyVersion >= 1
        ? policyVersion
        : DEFAULT_TRANSACTION_DEADLINE_POLICY.policyVersion,
    responseReminderHours: clampPolicyInt(
      r.response_reminder_hours,
      DEFAULT_TRANSACTION_DEADLINE_POLICY.responseReminderHours,
      DEADLINE_POLICY_BOUNDS.responseReminderHours.min,
      DEADLINE_POLICY_BOUNDS.responseReminderHours.max,
    ),
    paymentWindowHours: clampPolicyInt(
      r.payment_window_hours,
      DEFAULT_TRANSACTION_DEADLINE_POLICY.paymentWindowHours,
      DEADLINE_POLICY_BOUNDS.paymentWindowHours.min,
      DEADLINE_POLICY_BOUNDS.paymentWindowHours.max,
    ),
    paymentReviewTargetHours: clampPolicyInt(
      r.payment_review_target_hours,
      DEFAULT_TRANSACTION_DEADLINE_POLICY.paymentReviewTargetHours,
      DEADLINE_POLICY_BOUNDS.paymentReviewTargetHours.min,
      DEADLINE_POLICY_BOUNDS.paymentReviewTargetHours.max,
    ),
    deliveryReviewWindowHours: clampPolicyInt(
      r.delivery_review_window_hours,
      DEFAULT_TRANSACTION_DEADLINE_POLICY.deliveryReviewWindowHours,
      DEADLINE_POLICY_BOUNDS.deliveryReviewWindowHours.min,
      DEADLINE_POLICY_BOUNDS.deliveryReviewWindowHours.max,
    ),
    revisionDeliveryWindowHours: clampPolicyInt(
      r.revision_delivery_window_hours,
      DEFAULT_TRANSACTION_DEADLINE_POLICY.revisionDeliveryWindowHours,
      DEADLINE_POLICY_BOUNDS.revisionDeliveryWindowHours.min,
      DEADLINE_POLICY_BOUNDS.revisionDeliveryWindowHours.max,
    ),
    disputeHandlingTargetHours: clampPolicyInt(
      r.dispute_handling_target_hours,
      DEFAULT_TRANSACTION_DEADLINE_POLICY.disputeHandlingTargetHours,
      DEADLINE_POLICY_BOUNDS.disputeHandlingTargetHours.min,
      DEADLINE_POLICY_BOUNDS.disputeHandlingTargetHours.max,
    ),
    reminderBeforeHours: clampPolicyInt(
      r.reminder_before_hours,
      DEFAULT_TRANSACTION_DEADLINE_POLICY.reminderBeforeHours,
      DEADLINE_POLICY_BOUNDS.reminderBeforeHours.min,
      DEADLINE_POLICY_BOUNDS.reminderBeforeHours.max,
    ),
    maxExtensionsPerRequest: clampPolicyInt(
      r.max_extensions_per_request,
      DEFAULT_TRANSACTION_DEADLINE_POLICY.maxExtensionsPerRequest,
      DEADLINE_POLICY_BOUNDS.maxExtensionsPerRequest.min,
      DEADLINE_POLICY_BOUNDS.maxExtensionsPerRequest.max,
    ),
    maxExtensionHours: clampPolicyInt(
      r.max_extension_hours,
      DEFAULT_TRANSACTION_DEADLINE_POLICY.maxExtensionHours,
      DEADLINE_POLICY_BOUNDS.maxExtensionHours.min,
      DEADLINE_POLICY_BOUNDS.maxExtensionHours.max,
    ),
  };
}

/**
 * Guarantees maintenance mode can never lock out authorized administrators
 * or block access to `/admin/*` and authentication login routes.
 */
export function shouldBypassMaintenanceMode(params: {
  isActiveAdmin: boolean;
  pathnameWithoutLocale: string;
}): boolean {
  if (params.isActiveAdmin) return true;
  const p = params.pathnameWithoutLocale;
  return (
    p === "/admin" ||
    p.startsWith("/admin/") ||
    p === "/login" ||
    p.startsWith("/auth/")
  );
}

export function parseRequestPolicyValue(raw: unknown): RequestPolicySettings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_REQUEST_POLICY };
  }
  const r = raw as Record<string, unknown>;
  const autoCancelEnabled =
    typeof r.auto_cancel_enabled === "boolean"
      ? r.auto_cancel_enabled
      : DEFAULT_REQUEST_POLICY.autoCancelEnabled;
  const maxActive = Number(r.max_active_requests_per_customer);
  return {
    autoCancelEnabled,
    maxActiveRequestsPerCustomer:
      Number.isInteger(maxActive) &&
      maxActive >= MIN_ACTIVE_REQUESTS_PER_CUSTOMER &&
      maxActive <= MAX_ACTIVE_REQUESTS_PER_CUSTOMER
        ? maxActive
        : DEFAULT_MAX_ACTIVE_REQUESTS_PER_CUSTOMER,
  };
}

export function parseLocalPaymentPolicyValue(
  raw: unknown,
): LocalPaymentPolicySettings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_LOCAL_PAYMENT_POLICY };
  }
  const r = raw as Record<string, unknown>;
  const enabledCurrencies = Array.isArray(r.enabled_currencies)
    ? r.enabled_currencies.filter((c): c is PaymentCurrencyCode =>
        (PAYMENT_CURRENCIES as readonly string[]).includes(String(c)),
      )
    : [...PAYMENT_CURRENCIES];
  const safeCurrencies: PaymentCurrencyCode[] =
    enabledCurrencies.length > 0 ? enabledCurrencies : ["YER"];
  const rawDefault = String(r.default_currency ?? "YER") as PaymentCurrencyCode;
  const defaultCurrency: PaymentCurrencyCode = safeCurrencies.includes(rawDefault)
    ? rawDefault
    : (safeCurrencies[0] ?? "YER");

  const allowedMethods = Array.isArray(r.allowed_methods)
    ? r.allowed_methods.filter((m): m is ProviderPaymentMethodType =>
        (PROVIDER_PAYMENT_METHOD_TYPES as readonly string[]).includes(String(m)),
      )
    : [...PROVIDER_PAYMENT_METHOD_TYPES];
  const safeMethods: ProviderPaymentMethodType[] =
    allowedMethods.length > 0
      ? allowedMethods
      : [...PROVIDER_PAYMENT_METHOD_TYPES];

  const maxSize = Number(r.max_receipt_size_mb);
  return {
    defaultCurrency,
    enabledCurrencies: Array.from(new Set(safeCurrencies)),
    maxReceiptSizeMb:
      Number.isInteger(maxSize) &&
      maxSize >= MIN_RECEIPT_SIZE_MB &&
      maxSize <= MAX_RECEIPT_SIZE_MB
        ? maxSize
        : DEFAULT_MAX_RECEIPT_SIZE_MB,
    allowedMethods: Array.from(new Set(safeMethods)),
  };
}

export function parseOperationsPolicyValue(
  raw: unknown,
): OperationsPolicySettings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_OPERATIONS_POLICY };
  }
  const r = raw as Record<string, unknown>;
  return {
    announcementBannerEnabled: Boolean(r.announcement_banner_enabled),
    announcementBannerAr:
      typeof r.announcement_banner_ar === "string"
        ? r.announcement_banner_ar
        : "",
    announcementBannerEn:
      typeof r.announcement_banner_en === "string"
        ? r.announcement_banner_en
        : "",
    maintenanceMode: Boolean(r.maintenance_mode),
    maintenanceMessageAr:
      typeof r.maintenance_message_ar === "string"
        ? r.maintenance_message_ar
        : "",
    maintenanceMessageEn:
      typeof r.maintenance_message_en === "string"
        ? r.maintenance_message_en
        : "",
  };
}

export function parseAutoCancelLastRunValue(raw: unknown): AutoCancelLastRunMeta {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_LAST_RUN_META };
  }
  const r = raw as Record<string, unknown>;
  const rawSource = r.trigger_source;
  const triggerSource =
    rawSource === "cron" || rawSource === "manual_admin" ? rawSource : null;
  return {
    lastRunAt: typeof r.last_run_at === "string" ? r.last_run_at : null,
    lastCancelledCount: Number(r.last_cancelled_count ?? 0) || 0,
    triggeredBy: typeof r.triggered_by === "string" ? r.triggered_by : null,
    triggeredByName:
      typeof r.triggered_by_name === "string" ? r.triggered_by_name : null,
    triggerSource,
  };
}

export function parseAutoCancelDryRunPayload(
  raw: unknown,
): AutoCancelDryRunResult | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const p = raw as Record<string, unknown>;
  const rawItems = Array.isArray(p.items)
    ? (p.items as Record<string, unknown>[])
    : [];
  return {
    dryRun: true,
    autoCancelEnabled: p.auto_cancel_enabled !== false,
    expirationDays: Number(p.expiration_days ?? 30) || 30,
    cutoffAt: String(p.cutoff_at ?? ""),
    evaluatedAt: String(p.evaluated_at ?? new Date().toISOString()),
    totalEligibleCount: Number(p.total_eligible_count ?? 0) || 0,
    items: rawItems.map((row) => ({
      id: String(row.id ?? ""),
      serviceTitleAr: row.service_title_ar ? String(row.service_title_ar) : null,
      serviceTitleEn: row.service_title_en ? String(row.service_title_en) : null,
      customerName: row.customer_name ? String(row.customer_name) : null,
      providerName: row.provider_name ? String(row.provider_name) : null,
      createdAt: String(row.created_at ?? ""),
      daysPending: Number(row.days_pending ?? 0) || 0,
    })),
  };
}
