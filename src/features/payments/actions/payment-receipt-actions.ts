"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getTranslations } from "next-intl/server";

import { checkUserIsAdmin } from "@/features/admin/lib/admin-permissions";
import {
  getCurrentAuthUser,
  resolveActiveMutationUser,
} from "@/features/authentication/queries";
import { DEFAULT_LOCALE } from "@/lib/constants";
import {
  isLaravelRequestsAdapterEnabled,
  isSupabaseConfigured,
} from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
import {
  buildUuidStoragePath,
  createSupabaseServerClient,
  safeRemoveStoragePaths,
} from "@/lib/supabase";
import type { ActionResult, Database, Locale, ProfileRow } from "@/types";
import { normalizeRequestStatus } from "@/types/request-status";
import {
  PAYMENT_ERROR_CODES,
  PAYMENT_RECEIPTS_BUCKET,
  RECEIPT_MIME_TO_EXTENSION,
  RECEIPT_SIGNED_URL_TTL_SECONDS,
} from "../constants";
import {
  approveFinancialAgreementSchema,
  proposeFinancialAgreementSchema,
  reviewPaymentReceiptSchema,
  uploadPaymentReceiptFieldsSchema,
  validateReceiptFileMetadata,
} from "../schemas";
import type {
  AllowedReceiptMimeType,
  ApproveFinancialAgreementInput,
  ConfigurablePaymentTimingOption,
  FinancialAgreementStatus,
  PaymentAuditActionType,
  PaymentCurrencyCode,
  PaymentReceiptAuditLogItem,
  PaymentReceiptItem,
  PaymentReceiptStatus,
  PaymentTimingOption,
  ProposeFinancialAgreementInput,
  ProviderPaymentMethodItem,
  ProviderPaymentMethodType,
  RequestPaymentCoordinationData,
  ReviewPaymentReceiptInput,
  UpdateRequestPaymentTermsInput,
} from "../types";
import { evaluateRequestPaymentGate } from "../lib/payment-gates";
import {
  deriveOverallPaymentStatus,
  verifyReceiptFileMagicBytes,
} from "../utils";

interface RawRequestPaymentRow {
  id: string;
  customer_id: string;
  provider_id: string;
  service_id: string;
  status: string;
  agreed_amount: number | string | null;
  agreed_currency: PaymentCurrencyCode | null;
  payment_timing: PaymentTimingOption | null;
  payment_terms_note: string | null;
  upfront_required_amount?: number | string | null;
  agreement_status?: FinancialAgreementStatus | null;
  agreement_version?: number | null;
  agreement_is_free?: boolean | null;
  agreement_proposed_at?: string | null;
  agreement_approved_at?: string | null;
  agreed_execution_duration_hours?: number | null;
}

interface RawPaymentReceiptRow {
  id: string;
  request_id: string;
  customer_id: string;
  provider_id: string;
  payment_method_id: string | null;
  uploaded_by: string;
  agreement_version?: number | null;
  transferred_amount: number | string;
  currency_code: PaymentCurrencyCode;
  transfer_channel_name: string;
  transfer_reference: string | null;
  transfer_date: string;
  sender_name: string;
  customer_note: string | null;
  customer_transfer_confirmed_at?: string | null;
  receipt_storage_path: string;
  receipt_file_name: string;
  receipt_mime_type: AllowedReceiptMimeType;
  receipt_file_size: number;
  status: PaymentReceiptStatus;
  reviewed_by: string | null;
  reviewed_at: string | null;
  rejection_reason: string | null;
  provider_review_note: string | null;
  created_at: string;
  updated_at: string;
}

interface RawPaymentAuditRow {
  id: string;
  receipt_id: string;
  request_id: string;
  actor_id: string;
  actor_role: "customer" | "provider" | "admin";
  action: PaymentAuditActionType;
  previous_status: PaymentReceiptStatus | null;
  new_status: PaymentReceiptStatus;
  reason: string | null;
  amount_snapshot: number | string;
  currency_snapshot: PaymentCurrencyCode;
  created_at: string;
}

function getRequestsTable(supabase: SupabaseClient<Database>) {
  return supabase.from("service_requests");
}

function getPaymentMethodsTable(supabase: SupabaseClient<Database>) {
  return supabase.from("provider_payment_methods");
}

function getReceiptsTable(supabase: SupabaseClient<Database>) {
  return supabase.from("payment_receipts");
}

function getReceiptAuditTable(supabase: SupabaseClient<Database>) {
  return supabase.from("payment_receipt_audit_logs");
}

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

function revalidatePaymentRequestRoutes(requestId: string): void {
  revalidatePath("/ar/customer/dashboard");
  revalidatePath("/en/customer/dashboard");
  revalidatePath("/ar/account");
  revalidatePath("/en/account");
  revalidatePath("/ar/customer/requests");
  revalidatePath("/en/customer/requests");
  revalidatePath(`/ar/customer/requests/${requestId}`);
  revalidatePath(`/en/customer/requests/${requestId}`);

  revalidatePath("/ar/provider/dashboard");
  revalidatePath("/en/provider/dashboard");
  revalidatePath("/ar/workspace");
  revalidatePath("/en/workspace");
  revalidatePath("/ar/provider/requests");
  revalidatePath("/en/provider/requests");
  revalidatePath(`/ar/provider/requests/${requestId}`);
  revalidatePath(`/en/provider/requests/${requestId}`);
}

const ELIGIBLE_PAYMENT_REQUEST_STATUSES = new Set([
  "accepted",
  "in_progress",
  "delivered",
  "revision_requested",
  "completed",
]);

const UPLOADABLE_PAYMENT_REQUEST_STATUSES = new Set([
  "accepted",
  "in_progress",
  "delivered",
  "revision_requested",
]);

function isMissingColumnOrRpcError(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  return (
    error.code === "42703" ||
    error.code === "PGRST202" ||
    error.code === "42883" ||
    Boolean(error.message?.includes("Could not find the function"))
  );
}

function normalizeAgreementStatus(raw: unknown): FinancialAgreementStatus {
  if (raw === "proposed" || raw === "approved") return raw;
  return "not_set";
}

/**
 * Resolves whether the current authenticated user is an authorized participant
 * (customer, assigned provider, or staff) on the target request.
 */
async function verifyRequestPaymentParticipant(
  supabase: SupabaseClient<Database>,
  requestId: string,
  userId: string,
): Promise<{
  allowed: boolean;
  isCustomer: boolean;
  isAssignedProvider: boolean;
  isStaff: boolean;
  requestRow: RawRequestPaymentRow | null;
  providerUserId: string | null;
}> {
  const extendedRes = await getRequestsTable(supabase)
    .select(
      "id, customer_id, provider_id, service_id, status, agreed_amount, agreed_currency, payment_timing, payment_terms_note, upfront_required_amount, agreement_status, agreement_version, agreement_is_free, agreement_proposed_at, agreement_approved_at, agreed_execution_duration_hours",
    )
    .eq("id", requestId)
    .maybeSingle();

  let reqData: unknown = extendedRes.data;
  if (extendedRes.error && isMissingColumnOrRpcError(extendedRes.error)) {
    const wp03Fallback = await getRequestsTable(supabase)
      .select(
        "id, customer_id, provider_id, service_id, status, agreed_amount, agreed_currency, payment_timing, payment_terms_note, upfront_required_amount, agreement_status, agreement_version, agreement_is_free, agreement_proposed_at, agreement_approved_at",
      )
      .eq("id", requestId)
      .maybeSingle();
    if (!wp03Fallback.error && wp03Fallback.data) {
      reqData = wp03Fallback.data;
    } else {
      const legacyRes = await getRequestsTable(supabase)
        .select(
          "id, customer_id, provider_id, service_id, status, agreed_amount, agreed_currency, payment_timing, payment_terms_note",
        )
        .eq("id", requestId)
        .maybeSingle();
      reqData = legacyRes.data;
    }
  }

  if (!reqData) {
    return {
      allowed: false,
      isCustomer: false,
      isAssignedProvider: false,
      isStaff: false,
      requestRow: null,
      providerUserId: null,
    };
  }

  const requestRow = reqData as RawRequestPaymentRow;
  const isCustomer = requestRow.customer_id === userId;

  const [providerProfileRes, callerProfileRes, isAdmin] = await Promise.all([
    supabase
      .from("provider_profiles")
      .select("id, user_id")
      .eq("id", requestRow.provider_id)
      .maybeSingle(),
    supabase
      .from("profiles")
      .select("role, is_active, account_status")
      .eq("id", userId)
      .maybeSingle(),
    checkUserIsAdmin(userId),
  ]);

  const providerProfile = providerProfileRes.data as {
    id: string;
    user_id: string;
  } | null;
  const callerProfile = callerProfileRes.data as Pick<
    ProfileRow,
    "role" | "is_active" | "account_status"
  > | null;

  const providerUserId = providerProfile?.user_id ?? null;
  const isAssignedProvider = providerUserId === userId;
  const isActiveModerator = Boolean(
    callerProfile &&
      callerProfile.is_active === true &&
      callerProfile.account_status !== "suspended" &&
      callerProfile.role === "moderator",
  );
  const isStaff = Boolean(isAdmin || isActiveModerator);

  return {
    allowed: isCustomer || isAssignedProvider || isStaff,
    isCustomer,
    isAssignedProvider,
    isStaff,
    requestRow,
    providerUserId,
  };
}

/**
 * Fetches full local payment coordination data for a single service request.
 *
 * Strict Privacy & Business Rules:
 * - Only accessible to the request's customer, assigned provider, or staff.
 * - Provider receiving payment methods are returned ONLY when the request is
 *   in `accepted`, `in_progress`, or `completed` status (never on `pending`,
 *   `rejected`, or `cancelled` requests).
 * - Never exposes raw `receipt_storage_path` to the client; previews use
 *   server-verified short-lived Signed URLs via `getPaymentReceiptSignedUrlAction`.
 */
export async function getRequestPaymentCoordinationData(
  requestId: string,
): Promise<RequestPaymentCoordinationData | null> {
  if (!requestId) {
    return null;
  }

  if (isLaravelRequestsAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return null;
    }
    const res = await laravelFetch<RequestPaymentCoordinationData>(
      `/api/v1/requests/${encodeURIComponent(requestId.trim())}/payments`,
      {
        method: "GET",
        bearerToken: token,
      },
    );
    return res.ok ? res.data : null;
  }

  if (!isSupabaseConfigured()) {
    return null;
  }

  try {
    const user = await getCurrentAuthUser();
    if (!user) {
      return null;
    }

    const supabase = await createSupabaseServerClient();
    const access = await verifyRequestPaymentParticipant(
      supabase,
      requestId.trim(),
      user.id,
    );

    if (!access.allowed || !access.requestRow) {
      return null;
    }

    const req = access.requestRow;
    const normalizedStatus = normalizeRequestStatus(req.status);
    const precheckAgreementStatus = normalizeAgreementStatus(
      req.agreement_status,
    );
    const precheckAgreementIsFree = Boolean(req.agreement_is_free);
    const customerCanViewPaymentInstructions =
      ELIGIBLE_PAYMENT_REQUEST_STATUSES.has(normalizedStatus) &&
      !precheckAgreementIsFree &&
      (precheckAgreementStatus === "approved" ||
        (precheckAgreementStatus === "not_set" &&
          normalizedStatus !== "accepted"));
    const canExposePaymentMethods =
      access.isAssignedProvider ||
      access.isStaff ||
      customerCanViewPaymentInstructions;

    const [methodsRes, receiptsRes, auditRes] = await Promise.all([
      canExposePaymentMethods
        ? getPaymentMethodsTable(supabase)
            .select("*")
            .eq("provider_id", req.provider_id)
            .eq("is_active", true)
            .order("sort_order", { ascending: true })
            .order("created_at", { ascending: true })
        : Promise.resolve({ data: [] }),
      getReceiptsTable(supabase)
        .select("*")
        .eq("request_id", req.id)
        .order("created_at", { ascending: false }),
      getReceiptAuditTable(supabase)
        .select("*")
        .eq("request_id", req.id)
        .order("created_at", { ascending: true }),
    ]);

    const rawMethods = (methodsRes.data ?? []) as Array<{
      id: string;
      provider_id: string;
      method_type: ProviderPaymentMethodType;
      provider_name: string;
      beneficiary_name: string;
      account_identifier: string;
      account_label: string | null;
      currency_code: PaymentCurrencyCode;
      instructions: string | null;
      is_active: boolean;
      sort_order: number;
      created_at: string;
      updated_at: string;
    }>;

    const rawReceipts = (receiptsRes.data ?? []) as RawPaymentReceiptRow[];
    const rawAudit = (auditRes.data ?? []) as RawPaymentAuditRow[];

    // Resolve human-readable display names for uploaders, reviewers, and audit actors
    const actorIds = new Set<string>();
    for (const r of rawReceipts) {
      actorIds.add(r.uploaded_by);
      if (r.reviewed_by) actorIds.add(r.reviewed_by);
    }
    for (const a of rawAudit) {
      actorIds.add(a.actor_id);
    }

    const actorNameMap = new Map<string, string | null>();
    if (actorIds.size > 0) {
      const { data: profiles } = await supabase
        .from("public_profiles")
        .select("id, full_name")
        .in("id", Array.from(actorIds));

      for (const p of (profiles ?? []) as Array<{
        id: string;
        full_name: string | null;
      }>) {
        actorNameMap.set(p.id, p.full_name);
      }
    }

    const availableMethods: ProviderPaymentMethodItem[] = rawMethods.map(
      (m) => ({
        id: m.id,
        providerId: m.provider_id,
        methodType: m.method_type,
        providerName: m.provider_name,
        beneficiaryName: m.beneficiary_name,
        accountIdentifier: m.account_identifier,
        accountLabel: m.account_label,
        currencyCode: m.currency_code,
        instructions: m.instructions,
        isActive: Boolean(m.is_active),
        sortOrder: m.sort_order ?? 0,
        createdAt: m.created_at,
        updatedAt: m.updated_at,
      }),
    );

    const receipts: PaymentReceiptItem[] = rawReceipts.map((r) => ({
      id: r.id,
      requestId: r.request_id,
      customerId: r.customer_id,
      providerId: r.provider_id,
      paymentMethodId: r.payment_method_id,
      uploadedBy: r.uploaded_by,
      uploadedByName: actorNameMap.get(r.uploaded_by) ?? null,
      transferredAmount: Number(r.transferred_amount),
      currencyCode: r.currency_code,
      transferChannelName: r.transfer_channel_name,
      transferReference: r.transfer_reference,
      transferDate: r.transfer_date,
      senderName: r.sender_name,
      customerNote: r.customer_note,
      customerTransferConfirmedAt:
        r.customer_transfer_confirmed_at ?? r.created_at,
      receiptFileName: r.receipt_file_name,
      receiptMimeType: r.receipt_mime_type,
      receiptFileSize: r.receipt_file_size,
      status: r.status,
      reviewedBy: r.reviewed_by,
      reviewedByName: r.reviewed_by
        ? (actorNameMap.get(r.reviewed_by) ?? null)
        : null,
      reviewedAt: r.reviewed_at,
      rejectionReason: r.rejection_reason,
      providerReviewNote: r.provider_review_note,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));

    const auditLogs: PaymentReceiptAuditLogItem[] = rawAudit.map((a) => ({
      id: a.id,
      receiptId: a.receipt_id,
      requestId: a.request_id,
      actorId: a.actor_id,
      actorName: actorNameMap.get(a.actor_id) ?? null,
      actorRole: a.actor_role,
      action: a.action,
      previousStatus: a.previous_status,
      newStatus: a.new_status,
      reason: a.reason,
      amountSnapshot: Number(a.amount_snapshot),
      currencySnapshot: a.currency_snapshot,
      createdAt: a.created_at,
    }));

    const confirmedTotalsByCurrency: Record<string, number> = {};
    let pendingReceiptsCount = 0;
    let confirmedReceiptsCount = 0;
    let rejectedReceiptsCount = 0;

    for (const r of receipts) {
      if (r.status === "pending_review") {
        pendingReceiptsCount += 1;
      } else if (r.status === "confirmed") {
        confirmedReceiptsCount += 1;
        confirmedTotalsByCurrency[r.currencyCode] =
          (confirmedTotalsByCurrency[r.currencyCode] ?? 0) + r.transferredAmount;
      } else if (r.status === "rejected") {
        rejectedReceiptsCount += 1;
      }
    }

    const agreedAmount =
      req.agreed_amount !== null && req.agreed_amount !== undefined
        ? Number(req.agreed_amount)
        : null;
    const agreedCurrency: PaymentCurrencyCode = req.agreed_currency ?? "YER";
    const paymentTiming: PaymentTimingOption =
      req.payment_timing ?? "agreed_with_provider";
    const upfrontRequiredAmount =
      req.upfront_required_amount !== null &&
      req.upfront_required_amount !== undefined
        ? Number(req.upfront_required_amount)
        : 0;
    const agreementStatus = normalizeAgreementStatus(req.agreement_status);
    const agreementVersion =
      typeof req.agreement_version === "number" ? req.agreement_version : 0;
    const agreementIsFree = Boolean(req.agreement_is_free);

    const paymentGate = evaluateRequestPaymentGate({
      requestId: req.id,
      agreedAmount,
      agreedCurrency,
      paymentTiming,
      upfrontRequiredAmount,
      agreementStatus,
      agreementVersion,
      agreementIsFree,
      receipts: rawReceipts.map((r) => ({
        requestId: r.request_id,
        status: r.status,
        transferredAmount: r.transferred_amount,
        currencyCode: r.currency_code,
        agreementVersion: r.agreement_version ?? null,
      })),
    });

    return {
      requestId: req.id,
      overallPaymentStatus: deriveOverallPaymentStatus(receipts),
      terms: {
        agreedAmount,
        agreedCurrency,
        paymentTiming,
        upfrontRequiredAmount: paymentGate.upfrontRequiredAmount,
        agreementStatus,
        agreementVersion,
        agreementIsFree,
        agreementProposedAt: req.agreement_proposed_at ?? null,
        agreementApprovedAt: req.agreement_approved_at ?? null,
        agreementLocked: paymentGate.agreementLocked,
        executionDurationHours:
          typeof req.agreed_execution_duration_hours === "number" &&
          req.agreed_execution_duration_hours > 0
            ? req.agreed_execution_duration_hours
            : null,
        paymentTermsNote: req.payment_terms_note ?? null,
      },
      paymentGate,
      availableMethods,
      receipts,
      auditLogs,
      confirmedTotalsByCurrency,
      pendingReceiptsCount,
      confirmedReceiptsCount,
      rejectedReceiptsCount,
    };
  } catch {
    return null;
  }
}

/**
 * Server Action: Assigned provider proposes the financial agreement terms
 * via atomic `propose_request_financial_agreement` RPC.
 *
 * Strictly locked once the customer approves OR once any confirmed receipt exists.
 */
export async function proposeRequestFinancialAgreementAction(
  rawInput: ProposeFinancialAgreementInput,
  localeInput?: Locale,
): Promise<ActionResult<RequestPaymentCoordinationData>> {
  const locale = resolveSafeLocale(localeInput);
  const tPay = await getTranslations({ locale, namespace: "Payments" });

  if (isLaravelRequestsAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: PAYMENT_ERROR_CODES.UNAUTHORIZED,
          message: tPay("feedback.unauthorizedError"),
        },
      };
    }

    const parsed = proposeFinancialAgreementSchema.safeParse(rawInput);
    if (!parsed.success) {
      const issueMsg = parsed.error.issues[0]?.message;
      const localizedMessage =
        issueMsg === "INVALID_DEPOSIT_AMOUNT"
          ? tPay("feedback.invalidDepositError")
          : issueMsg === "AGREED_AMOUNT_REQUIRED"
            ? tPay("feedback.invalidAmountError")
            : issueMsg === "FREE_SERVICE_EXPLICIT_FLAG_REQUIRED"
              ? tPay("feedback.freeServiceConfirmRequired")
              : tPay("feedback.validationError");

      return {
        success: false,
        error: {
          code:
            issueMsg === "INVALID_DEPOSIT_AMOUNT"
              ? PAYMENT_ERROR_CODES.INVALID_DEPOSIT_AMOUNT
              : PAYMENT_ERROR_CODES.VALIDATION_ERROR,
          message: localizedMessage,
        },
      };
    }

    const values = parsed.data;
    const res = await laravelFetch<RequestPaymentCoordinationData>(
      `/api/v1/requests/${encodeURIComponent(values.requestId)}/payments/agreement/propose`,
      {
        method: "POST",
        bearerToken: token,
        locale,
        body: {
          paymentTiming: values.paymentTiming,
          agreedAmount:
            values.paymentTiming === "free_service" ? 0 : values.agreedAmount,
          agreedCurrency: values.agreedCurrency,
          upfrontRequiredAmount:
            values.paymentTiming === "partial_deposit"
              ? values.upfrontRequiredAmount
              : values.paymentTiming === "upfront_full"
                ? (values.agreedAmount ?? 0)
                : 0,
          isFree: values.paymentTiming === "free_service" && values.isFree === true,
          executionDurationHours: values.executionDurationHours ?? null,
          paymentTermsNote: values.paymentTermsNote ?? null,
        },
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code || PAYMENT_ERROR_CODES.SAVE_FAILED,
          message: res.error.message || tPay("feedback.termsSaveError"),
        },
      };
    }

    revalidatePaymentRequestRoutes(values.requestId);
    return {
      success: true,
      data: res.data,
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tPay("feedback.genericError"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    locale,
    PAYMENT_ERROR_CODES.UNAUTHORIZED,
    tPay("feedback.unauthorizedError"),
  );
  if (!auth.ok) {
    return auth.result;
  }

  const parsed = proposeFinancialAgreementSchema.safeParse(rawInput);
  if (!parsed.success) {
    const issueMsg = parsed.error.issues[0]?.message;
    const localizedMessage =
      issueMsg === "INVALID_DEPOSIT_AMOUNT"
        ? tPay("feedback.invalidDepositError")
        : issueMsg === "AGREED_AMOUNT_REQUIRED"
          ? tPay("feedback.invalidAmountError")
          : issueMsg === "FREE_SERVICE_EXPLICIT_FLAG_REQUIRED"
            ? tPay("feedback.freeServiceConfirmRequired")
            : tPay("feedback.validationError");

    return {
      success: false,
      error: {
        code:
          issueMsg === "INVALID_DEPOSIT_AMOUNT"
            ? PAYMENT_ERROR_CODES.INVALID_DEPOSIT_AMOUNT
            : PAYMENT_ERROR_CODES.VALIDATION_ERROR,
        message: localizedMessage,
      },
    };
  }

  const values = parsed.data;
  const supabase = await createSupabaseServerClient();

  const { error: rpcError } = await supabase.rpc(
    "propose_request_financial_agreement",
    {
      p_request_id: values.requestId,
      p_payment_timing: values.paymentTiming,
      p_agreed_amount: values.paymentTiming === "free_service" ? 0 : values.agreedAmount,
      p_agreed_currency: values.agreedCurrency,
      p_upfront_required_amount:
        values.paymentTiming === "partial_deposit"
          ? values.upfrontRequiredAmount
          : values.paymentTiming === "upfront_full"
            ? (values.agreedAmount ?? 0)
            : 0,
      p_payment_terms_note: values.paymentTermsNote ?? null,
      p_is_free: values.paymentTiming === "free_service" && values.isFree === true,
      p_execution_duration_hours: values.executionDurationHours ?? null,
    },
  );

  if (rpcError) {
    if (isMissingColumnOrRpcError(rpcError)) {
      return {
        success: false,
        error: {
          code: PAYMENT_ERROR_CODES.MIGRATION_REQUIRED,
          message: tPay("feedback.migrationRequired"),
        },
      };
    }

    const msg = rpcError.message ?? "";
    if (msg.includes("AGREEMENT_ALREADY_APPROVED")) {
      return {
        success: false,
        error: {
          code: PAYMENT_ERROR_CODES.AGREEMENT_ALREADY_APPROVED,
          message: tPay("feedback.agreementAlreadyLockedError"),
        },
      };
    }
    if (
      msg.includes("CONFIRMED_RECEIPT_EXISTS") ||
      msg.includes("AGREEMENT_LOCKED_BY_CONFIRMED_RECEIPT")
    ) {
      return {
        success: false,
        error: {
          code: PAYMENT_ERROR_CODES.CONFIRMED_RECEIPT_EXISTS,
          message: tPay("feedback.agreementConfirmedReceiptLockedError"),
        },
      };
    }
    if (msg.includes("REMOTE_PAYMENT_METHOD_REQUIRED")) {
      return {
        success: false,
        error: {
          code: PAYMENT_ERROR_CODES.REMOTE_PAYMENT_METHOD_REQUIRED,
          message: tPay("feedback.remotePaymentMethodRequiredError"),
        },
      };
    }
    if (
      msg.includes("INVALID_DEPOSIT_AMOUNT") ||
      msg.includes("INVALID_DEPOSIT")
    ) {
      return {
        success: false,
        error: {
          code: PAYMENT_ERROR_CODES.INVALID_DEPOSIT_AMOUNT,
          message: tPay("feedback.invalidDepositError"),
        },
      };
    }
    if (msg.includes("FORBIDDEN")) {
      return {
        success: false,
        error: {
          code: PAYMENT_ERROR_CODES.FORBIDDEN,
          message: tPay("feedback.onlyProviderCanUpdateTerms"),
        },
      };
    }

    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.SAVE_FAILED,
        message: tPay("feedback.termsSaveError"),
      },
    };
  }

  revalidatePaymentRequestRoutes(values.requestId);
  const refreshed = await getRequestPaymentCoordinationData(values.requestId);
  if (!refreshed) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.SAVE_FAILED,
        message: tPay("feedback.genericError"),
      },
    };
  }

  return {
    success: true,
    data: refreshed,
  };
}

/**
 * Server Action: Customer owner explicitly approves the proposed financial
 * agreement version via atomic `approve_request_financial_agreement` RPC.
 */
export async function approveRequestFinancialAgreementAction(
  rawInput: ApproveFinancialAgreementInput,
  localeInput?: Locale,
): Promise<ActionResult<RequestPaymentCoordinationData>> {
  const locale = resolveSafeLocale(localeInput);
  const tPay = await getTranslations({ locale, namespace: "Payments" });

  if (isLaravelRequestsAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: PAYMENT_ERROR_CODES.UNAUTHORIZED,
          message: tPay("feedback.unauthorizedError"),
        },
      };
    }

    const parsed = approveFinancialAgreementSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        success: false,
        error: {
          code: PAYMENT_ERROR_CODES.VALIDATION_ERROR,
          message: tPay("feedback.validationError"),
        },
      };
    }

    const res = await laravelFetch<RequestPaymentCoordinationData>(
      `/api/v1/requests/${encodeURIComponent(parsed.data.requestId)}/payments/agreement/approve`,
      {
        method: "POST",
        bearerToken: token,
        locale,
        body: {
          expectedVersion: parsed.data.expectedVersion,
        },
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code || PAYMENT_ERROR_CODES.SAVE_FAILED,
          message: res.error.message || tPay("feedback.agreementApproveError"),
        },
      };
    }

    revalidatePaymentRequestRoutes(parsed.data.requestId);
    return {
      success: true,
      data: res.data,
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tPay("feedback.genericError"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    locale,
    PAYMENT_ERROR_CODES.UNAUTHORIZED,
    tPay("feedback.unauthorizedError"),
  );
  if (!auth.ok) {
    return auth.result;
  }

  const parsed = approveFinancialAgreementSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.VALIDATION_ERROR,
        message: tPay("feedback.validationError"),
      },
    };
  }

  const supabase = await createSupabaseServerClient();
  const { error: rpcError } = await supabase.rpc(
    "approve_request_financial_agreement",
    {
      p_request_id: parsed.data.requestId,
      p_expected_version: parsed.data.expectedVersion,
    },
  );

  if (rpcError) {
    if (isMissingColumnOrRpcError(rpcError)) {
      return {
        success: false,
        error: {
          code: PAYMENT_ERROR_CODES.MIGRATION_REQUIRED,
          message: tPay("feedback.migrationRequired"),
        },
      };
    }

    const msg = rpcError.message ?? "";
    if (msg.includes("AGREEMENT_VERSION_MISMATCH")) {
      return {
        success: false,
        error: {
          code: PAYMENT_ERROR_CODES.AGREEMENT_VERSION_MISMATCH,
          message: tPay("feedback.agreementVersionMismatchError"),
        },
      };
    }
    if (msg.includes("AGREEMENT_ALREADY_APPROVED")) {
      return {
        success: false,
        error: {
          code: PAYMENT_ERROR_CODES.AGREEMENT_ALREADY_APPROVED,
          message: tPay("feedback.agreementAlreadyApprovedError"),
        },
      };
    }
    if (msg.includes("FORBIDDEN")) {
      return {
        success: false,
        error: {
          code: PAYMENT_ERROR_CODES.FORBIDDEN,
          message: tPay("feedback.onlyCustomerCanApproveAgreement"),
        },
      };
    }

    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.SAVE_FAILED,
        message: tPay("feedback.agreementApproveError"),
      },
    };
  }

  revalidatePaymentRequestRoutes(parsed.data.requestId);
  const refreshed = await getRequestPaymentCoordinationData(parsed.data.requestId);
  if (!refreshed) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.SAVE_FAILED,
        message: tPay("feedback.genericError"),
      },
    };
  }

  return {
    success: true,
    data: refreshed,
  };
}

/**
 * Legacy-compatible wrapper delegating strictly to `proposeRequestFinancialAgreementAction`.
 * Never executes a direct `.update()` on `service_requests`.
 */
export async function updateRequestPaymentTermsAction(
  rawInput: UpdateRequestPaymentTermsInput,
  localeInput?: Locale,
): Promise<ActionResult<RequestPaymentCoordinationData>> {
  const mappedTiming: ConfigurablePaymentTimingOption =
    rawInput.paymentTiming === "upfront_full" ||
    rawInput.paymentTiming === "partial_deposit" ||
    rawInput.paymentTiming === "upon_completion" ||
    rawInput.paymentTiming === "free_service"
      ? rawInput.paymentTiming
      : "upfront_full";

  return proposeRequestFinancialAgreementAction(
    {
      requestId: rawInput.requestId,
      agreedAmount: rawInput.agreedAmount,
      agreedCurrency: rawInput.agreedCurrency,
      paymentTiming: mappedTiming,
      upfrontRequiredAmount: rawInput.upfrontRequiredAmount ?? 0,
      isFree: rawInput.isFree ?? mappedTiming === "free_service",
      paymentTermsNote: rawInput.paymentTermsNote ?? null,
    },
    localeInput,
  );
}

/**
 * Server Action: Customer uploads a local transfer receipt image or PDF to private
 * `payment-receipts` Storage and records an immutable `pending_review` submission.
 *
 * Security & Business Rules:
 * - Strictly customer owner of the target `service_requests` row.
 * - Request must be in `accepted`, `in_progress`, or `completed` status.
 * - Validates MIME type, 5 MB file size limit, AND binary magic bytes.
 * - Uploads to private bucket `<requestId>/<customerId>/<timestamp>-<uuid>.<ext>`.
 * - Does NOT mark payment as verified or change `service_requests.status`.
 */
export async function uploadPaymentReceiptAction(
  formData: FormData,
  localeInput?: Locale,
): Promise<ActionResult<RequestPaymentCoordinationData>> {
  const locale = resolveSafeLocale(localeInput);
  const tPay = await getTranslations({ locale, namespace: "Payments" });

  if (isLaravelRequestsAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: PAYMENT_ERROR_CODES.UNAUTHORIZED,
          message: tPay("feedback.unauthorizedError"),
        },
      };
    }

    const rawRequestId = formData.get("requestId");
    const requestId =
      typeof rawRequestId === "string" ? rawRequestId.trim() : "";
    if (!PAYMENT_UUID_REGEX.test(requestId)) {
      return {
        success: false,
        error: {
          code: PAYMENT_ERROR_CODES.VALIDATION_ERROR,
          message: tPay("feedback.validationError"),
        },
      };
    }

    const res = await laravelFetch<{
      coordination: RequestPaymentCoordinationData;
    }>(
      `/api/v1/requests/${encodeURIComponent(requestId)}/payments/receipts`,
      {
        method: "POST",
        bearerToken: token,
        locale,
        body: formData,
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code || PAYMENT_ERROR_CODES.UPLOAD_FAILED,
          message: res.error.message || tPay("feedback.uploadFailedError"),
        },
      };
    }

    revalidatePaymentRequestRoutes(requestId);
    return {
      success: true,
      data: res.data.coordination,
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tPay("feedback.genericError"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    locale,
    PAYMENT_ERROR_CODES.UNAUTHORIZED,
    tPay("feedback.unauthorizedError"),
  );
  if (!auth.ok) {
    return auth.result;
  }
  const user = auth.user;

  const receiptFile = formData.get("receiptFile");
  if (!(receiptFile instanceof File) || receiptFile.size <= 0) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.VALIDATION_ERROR,
        message: tPay("feedback.fileRequiredError"),
      },
    };
  }

  const fileMeta = validateReceiptFileMetadata({
    type: receiptFile.type,
    size: receiptFile.size,
  });

  if (!fileMeta.valid) {
    return {
      success: false,
      error: {
        code: fileMeta.code,
        message:
          fileMeta.code === PAYMENT_ERROR_CODES.FILE_TOO_LARGE
            ? tPay("feedback.fileTooLargeError")
            : tPay("feedback.invalidFileTypeError"),
      },
    };
  }

  const parsedFields = uploadPaymentReceiptFieldsSchema.safeParse({
    requestId: String(formData.get("requestId") ?? ""),
    paymentMethodId: String(formData.get("paymentMethodId") ?? ""),
    transferredAmount: formData.get("transferredAmount"),
    currencyCode: String(formData.get("currencyCode") ?? "YER"),
    transferChannelName: String(formData.get("transferChannelName") ?? ""),
    transferReference: String(formData.get("transferReference") ?? ""),
    transferDate: String(formData.get("transferDate") ?? ""),
    senderName: String(formData.get("senderName") ?? ""),
    customerNote: String(formData.get("customerNote") ?? ""),
    transferSentConfirmed: formData.get("transferSentConfirmed") === "true",
  });

  if (!parsedFields.success) {
    const fieldErrors: Record<string, string[]> = {};
    const missingTransferConfirmation = parsedFields.error.issues.some(
      (issue) => issue.message === "TRANSFER_CONFIRMATION_REQUIRED",
    );
    for (const issue of parsedFields.error.issues) {
      const key = String(issue.path[0] ?? "root");
      if (!fieldErrors[key]) fieldErrors[key] = [];
      fieldErrors[key].push(
        issue.message === "TRANSFER_CONFIRMATION_REQUIRED"
          ? tPay("feedback.transferConfirmationRequiredError")
          : tPay("feedback.validationError"),
      );
    }
    return {
      success: false,
      error: {
        code: missingTransferConfirmation
          ? PAYMENT_ERROR_CODES.TRANSFER_CONFIRMATION_REQUIRED
          : PAYMENT_ERROR_CODES.VALIDATION_ERROR,
        message: missingTransferConfirmation
          ? tPay("feedback.transferConfirmationRequiredError")
          : tPay("feedback.validationError"),
        fieldErrors,
      },
    };
  }

  const bytes = new Uint8Array(await receiptFile.arrayBuffer());
  if (!verifyReceiptFileMagicBytes(bytes, fileMeta.mimeType)) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.INVALID_FILE_TYPE,
        message: tPay("feedback.invalidFileTypeError"),
      },
    };
  }

  const values = parsedFields.data;
  const supabase = await createSupabaseServerClient();
  const access = await verifyRequestPaymentParticipant(
    supabase,
    values.requestId,
    user.id,
  );

  if (!access.isCustomer || !access.requestRow) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.FORBIDDEN,
        message: tPay("feedback.onlyCustomerCanUpload"),
      },
    };
  }

  const normalizedStatus = normalizeRequestStatus(access.requestRow.status);
  if (!UPLOADABLE_PAYMENT_REQUEST_STATUSES.has(normalizedStatus)) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.REQUEST_NOT_ELIGIBLE,
        message: tPay("feedback.uploadRequiresAcceptedRequest"),
      },
    };
  }

  const agreementStatus = normalizeAgreementStatus(
    access.requestRow.agreement_status,
  );
  if (agreementStatus !== "approved") {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.AGREEMENT_NOT_APPROVED,
        message: tPay("feedback.uploadRequiresApprovedAgreement"),
      },
    };
  }

  if (access.requestRow.agreement_is_free === true) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.FREE_SERVICE_NO_RECEIPT,
        message: tPay("feedback.freeServiceNoReceiptError"),
      },
    };
  }

  // Server-side guard: block duplicate pending receipt OR already-settled obligation
  // BEFORE staging a file in private Storage (database trigger also enforces atomically).
  const initialReceiptsRes = await getReceiptsTable(supabase)
    .select("id, status, transferred_amount, currency_code, agreement_version")
    .eq("request_id", values.requestId);

  let existingReceiptsRaw: unknown[] = initialReceiptsRes.data ?? [];
  if (initialReceiptsRes.error && initialReceiptsRes.error.code === "42703") {
    const legacyReceiptsRes = await getReceiptsTable(supabase)
      .select("id, status, transferred_amount, currency_code")
      .eq("request_id", values.requestId);
    existingReceiptsRaw = legacyReceiptsRes.data ?? [];
  }

  const existingReceipts = existingReceiptsRaw as Array<{
    id: string;
    status: PaymentReceiptStatus;
    transferred_amount: number | string;
    currency_code: PaymentCurrencyCode;
    agreement_version?: number | null;
  }>;

  if (existingReceipts.some((r) => r.status === "pending_review")) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.PENDING_RECEIPT_EXISTS,
        message: tPay("feedback.pendingReceiptAlreadyExistsError"),
      },
    };
  }

  const paymentGateSnapshot = evaluateRequestPaymentGate({
    requestId: values.requestId,
    agreedAmount: access.requestRow.agreed_amount,
    agreedCurrency: access.requestRow.agreed_currency ?? "YER",
    paymentTiming: access.requestRow.payment_timing ?? "agreed_with_provider",
    upfrontRequiredAmount: access.requestRow.upfront_required_amount ?? 0,
    agreementStatus,
    agreementVersion: access.requestRow.agreement_version ?? 0,
    agreementIsFree: Boolean(access.requestRow.agreement_is_free),
    receipts: existingReceipts.map((r) => ({
      requestId: values.requestId,
      status: r.status,
      transferredAmount: r.transferred_amount,
      currencyCode: r.currency_code,
      agreementVersion: r.agreement_version ?? null,
    })),
  });

  if (
    paymentGateSnapshot.remainingAmount !== null &&
    paymentGateSnapshot.remainingAmount <= 0
  ) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.PAYMENT_ALREADY_SATISFIED,
        message: tPay("feedback.paymentAlreadySatisfiedError"),
      },
    };
  }

  const ext = RECEIPT_MIME_TO_EXTENSION[fileMeta.mimeType] ?? "jpg";
  const storagePath = buildUuidStoragePath(
    `${values.requestId}/${user.id}`,
    ext,
  );
  const safeFileName =
    receiptFile.name.replace(/[^\w.\-\u0600-\u06FF\s]/g, "_").slice(0, 140) ||
    `receipt.${ext}`;

  const { error: uploadError } = await supabase.storage
    .from(PAYMENT_RECEIPTS_BUCKET)
    .upload(storagePath, bytes, {
      contentType: fileMeta.mimeType,
      upsert: false,
    });

  if (uploadError) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.UPLOAD_FAILED,
        message: tPay("feedback.uploadFailedError"),
      },
    };
  }

  try {
    const baseReceiptPayload = {
      request_id: values.requestId,
      customer_id: user.id,
      provider_id: access.requestRow.provider_id,
      payment_method_id: values.paymentMethodId,
      uploaded_by: user.id,
      agreement_version:
        typeof access.requestRow.agreement_version === "number" &&
        access.requestRow.agreement_version > 0
          ? access.requestRow.agreement_version
          : null,
      transferred_amount: values.transferredAmount,
      currency_code: values.currencyCode,
      transfer_channel_name: values.transferChannelName,
      transfer_reference: values.transferReference,
      transfer_date: values.transferDate,
      sender_name: values.senderName,
      customer_note: values.customerNote,
      receipt_storage_path: storagePath,
      receipt_file_name: safeFileName,
      receipt_mime_type: fileMeta.mimeType,
      receipt_file_size: receiptFile.size,
      status: "pending_review" as const,
    };

    let { error: insertError } = await getReceiptsTable(supabase).insert({
      ...baseReceiptPayload,
      customer_transfer_confirmed_at: new Date().toISOString(),
    });

    // Backward-compatible fallback if migration `055` column is not yet deployed
    if (insertError && insertError.code === "42703") {
      const fallbackRes = await getReceiptsTable(supabase).insert(
        baseReceiptPayload,
      );
      insertError = fallbackRes.error;
    }

    if (insertError) {
      // Clean up orphan file if DB insert failed
      await safeRemoveStoragePaths(supabase, PAYMENT_RECEIPTS_BUCKET, [
        storagePath,
      ]);
      const errMsg = insertError.message ?? "";
      const isPendingReceiptExists =
        errMsg.includes("DUPLICATE_PENDING_RECEIPT") ||
        errMsg.includes("PENDING_RECEIPT_LIMIT_REACHED");
      const isPaymentAlreadySatisfied = errMsg.includes(
        "PAYMENT_ALREADY_SATISFIED",
      );
      const isDuplicateRef =
        !isPendingReceiptExists &&
        (insertError.code === "23505" ||
          errMsg.includes("idx_payment_receipts_unique_active_transfer_ref"));
      const isMissingStaged = errMsg.includes("STAGED_RECEIPT_MISSING");
      return {
        success: false,
        error: {
          code: isPendingReceiptExists
            ? PAYMENT_ERROR_CODES.PENDING_RECEIPT_EXISTS
            : isPaymentAlreadySatisfied
              ? PAYMENT_ERROR_CODES.PAYMENT_ALREADY_SATISFIED
              : isDuplicateRef
                ? PAYMENT_ERROR_CODES.DUPLICATE_TRANSFER_REFERENCE
                : isMissingStaged
                  ? PAYMENT_ERROR_CODES.STAGED_RECEIPT_MISSING
                  : PAYMENT_ERROR_CODES.SAVE_FAILED,
          message: isPendingReceiptExists
            ? tPay("feedback.pendingReceiptAlreadyExistsError")
            : isPaymentAlreadySatisfied
              ? tPay("feedback.paymentAlreadySatisfiedError")
              : isDuplicateRef
                ? tPay("feedback.duplicateTransferReferenceError")
                : tPay("feedback.uploadFailedError"),
        },
      };
    }
  } catch {
    await safeRemoveStoragePaths(supabase, PAYMENT_RECEIPTS_BUCKET, [
      storagePath,
    ]);
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.SAVE_FAILED,
        message: tPay("feedback.uploadFailedError"),
      },
    };
  }

  revalidatePaymentRequestRoutes(values.requestId);
  const refreshed = await getRequestPaymentCoordinationData(values.requestId);
  if (!refreshed) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.SAVE_FAILED,
        message: tPay("feedback.genericError"),
      },
    };
  }

  return {
    success: true,
    data: refreshed,
  };
}

/**
 * Server Action: Assigned provider reviews a pending transfer receipt and either:
 * - Confirms actual receipt of funds (`confirmed`), OR
 * - Rejects the receipt with a mandatory clear reason (`rejected`).
 *
 * Security & Business Rules:
 * - Strictly restricted to the assigned provider (`provider_profiles.user_id === user.id`).
 * - Customers can NEVER call this action to self-confirm.
 * - Reviewed receipts become permanently immutable; rejection preserves history
 *   and allows the customer to submit a new receipt.
 * - Does NOT automatically complete or change `service_requests.status`.
 */
export async function reviewPaymentReceiptAction(
  rawInput: ReviewPaymentReceiptInput,
  localeInput?: Locale,
): Promise<ActionResult<RequestPaymentCoordinationData>> {
  const locale = resolveSafeLocale(localeInput);
  const tPay = await getTranslations({ locale, namespace: "Payments" });

  if (isLaravelRequestsAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: PAYMENT_ERROR_CODES.UNAUTHORIZED,
          message: tPay("feedback.unauthorizedError"),
        },
      };
    }

    const parsed = reviewPaymentReceiptSchema.safeParse(rawInput);
    if (!parsed.success) {
      const isMissingReason = parsed.error.issues.some(
        (i) => i.message === "REJECTION_REASON_REQUIRED",
      );
      return {
        success: false,
        error: {
          code: PAYMENT_ERROR_CODES.VALIDATION_ERROR,
          message: isMissingReason
            ? tPay("feedback.rejectionReasonRequired")
            : tPay("feedback.validationError"),
        },
      };
    }

    const values = parsed.data;
    const res = await laravelFetch<RequestPaymentCoordinationData>(
      `/api/v1/payments/receipts/${encodeURIComponent(values.receiptId)}/review`,
      {
        method: "POST",
        bearerToken: token,
        locale,
        body: {
          decision: values.decision,
          rejectionReason:
            values.decision === "rejected" ? values.rejectionReason : null,
          providerReviewNote: values.providerReviewNote ?? null,
        },
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code || PAYMENT_ERROR_CODES.SAVE_FAILED,
          message: res.error.message || tPay("feedback.reviewSaveError"),
        },
      };
    }

    if (res.data.requestId) {
      revalidatePaymentRequestRoutes(res.data.requestId);
    }
    return {
      success: true,
      data: res.data,
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tPay("feedback.genericError"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    locale,
    PAYMENT_ERROR_CODES.UNAUTHORIZED,
    tPay("feedback.unauthorizedError"),
  );
  if (!auth.ok) {
    return auth.result;
  }
  const user = auth.user;

  const parsed = reviewPaymentReceiptSchema.safeParse(rawInput);
  if (!parsed.success) {
    const isMissingReason = parsed.error.issues.some(
      (i) => i.message === "REJECTION_REASON_REQUIRED",
    );
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.VALIDATION_ERROR,
        message: isMissingReason
          ? tPay("feedback.rejectionReasonRequired")
          : tPay("feedback.validationError"),
      },
    };
  }

  const values = parsed.data;
  const supabase = await createSupabaseServerClient();

  const { data: rawReceipt } = await getReceiptsTable(supabase)
    .select("id, request_id, customer_id, provider_id, status")
    .eq("id", values.receiptId)
    .maybeSingle();

  if (!rawReceipt) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.NOT_FOUND,
        message: tPay("feedback.receiptNotFound"),
      },
    };
  }

  const receipt = rawReceipt as {
    id: string;
    request_id: string;
    customer_id: string;
    provider_id: string;
    status: PaymentReceiptStatus;
  };

  const { data: providerProfile } = await supabase
    .from("provider_profiles")
    .select("id, user_id")
    .eq("id", receipt.provider_id)
    .maybeSingle<{ id: string; user_id: string }>();

  if (!providerProfile || providerProfile.user_id !== user.id) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.FORBIDDEN,
        message: tPay("feedback.onlyProviderCanReview"),
      },
    };
  }

  if (receipt.status !== "pending_review") {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.ALREADY_REVIEWED,
        message: tPay("feedback.alreadyReviewedError"),
      },
    };
  }

  const { error: rpcError } = await supabase.rpc("review_payment_receipt_atomic", {
    p_receipt_id: receipt.id,
    p_decision: values.decision,
    p_rejection_reason:
      values.decision === "rejected" ? values.rejectionReason : null,
    p_provider_review_note: values.providerReviewNote,
  });

  if (rpcError) {
    if (isMissingColumnOrRpcError(rpcError)) {
      return {
        success: false,
        error: {
          code: PAYMENT_ERROR_CODES.MIGRATION_REQUIRED,
          message: tPay("feedback.migrationRequired"),
        },
      };
    }
    const msg = rpcError.message ?? "";
    if (msg.includes("RECEIPT_ALREADY_REVIEWED")) {
      return {
        success: false,
        error: {
          code: PAYMENT_ERROR_CODES.ALREADY_REVIEWED,
          message: tPay("feedback.alreadyReviewedError"),
        },
      };
    }
    if (msg.includes("FORBIDDEN")) {
      return {
        success: false,
        error: {
          code: PAYMENT_ERROR_CODES.FORBIDDEN,
          message: tPay("feedback.onlyProviderCanReview"),
        },
      };
    }
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.SAVE_FAILED,
        message: tPay("feedback.reviewSaveError"),
      },
    };
  }

  revalidatePaymentRequestRoutes(receipt.request_id);
  const refreshed = await getRequestPaymentCoordinationData(receipt.request_id);
  if (!refreshed) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.SAVE_FAILED,
        message: tPay("feedback.genericError"),
      },
    };
  }

  return {
    success: true,
    data: refreshed,
  };
}

const PAYMENT_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Server Action: Generates a short-lived (5-minute) private Signed URL to preview
 * a transfer receipt. Enforces both explicit server-side participant verification
 * AND Supabase Storage RLS (`payment-receipts` private bucket).
 */
export async function getPaymentReceiptSignedUrlAction(
  receiptId: string,
  localeInput?: Locale,
): Promise<
  ActionResult<{
    signedUrl: string;
    mimeType: AllowedReceiptMimeType;
    fileName: string;
  }>
> {
  const locale = resolveSafeLocale(localeInput);
  const tPay = await getTranslations({ locale, namespace: "Payments" });

  if (isLaravelRequestsAdapterEnabled()) {
    const normalizedReceiptId =
      typeof receiptId === "string" ? receiptId.trim() : "";
    if (!PAYMENT_UUID_REGEX.test(normalizedReceiptId)) {
      return {
        success: false,
        error: {
          code: PAYMENT_ERROR_CODES.VALIDATION_ERROR,
          message: tPay("feedback.receiptNotFound"),
        },
      };
    }

    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: PAYMENT_ERROR_CODES.UNAUTHORIZED,
          message: tPay("feedback.unauthorizedError"),
        },
      };
    }

    const res = await laravelFetch<{
      signedUrl: string;
      mimeType: AllowedReceiptMimeType;
      fileName: string;
    }>(
      `/api/v1/payments/receipts/${encodeURIComponent(normalizedReceiptId)}/file-url`,
      {
        method: "GET",
        bearerToken: token,
        locale,
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code || PAYMENT_ERROR_CODES.NOT_FOUND,
          message: res.error.message || tPay("feedback.previewFailedError"),
        },
      };
    }

    return {
      success: true,
      data: {
        signedUrl: res.data.signedUrl,
        mimeType: res.data.mimeType,
        fileName: res.data.fileName,
      },
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tPay("feedback.genericError"),
      },
    };
  }

  const normalizedReceiptId =
    typeof receiptId === "string" ? receiptId.trim() : "";
  if (!PAYMENT_UUID_REGEX.test(normalizedReceiptId)) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.VALIDATION_ERROR,
        message: tPay("feedback.receiptNotFound"),
      },
    };
  }

  const user = await getCurrentAuthUser();
  if (!user) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.UNAUTHORIZED,
        message: tPay("feedback.unauthorizedError"),
      },
    };
  }

  const supabase = await createSupabaseServerClient();
  const { data: rawReceipt } = await getReceiptsTable(supabase)
    .select(
      "id, request_id, receipt_storage_path, receipt_mime_type, receipt_file_name",
    )
    .eq("id", normalizedReceiptId)
    .maybeSingle();

  if (!rawReceipt) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.NOT_FOUND,
        message: tPay("feedback.receiptNotFound"),
      },
    };
  }

  const receipt = rawReceipt as {
    id: string;
    request_id: string;
    receipt_storage_path: string;
    receipt_mime_type: AllowedReceiptMimeType;
    receipt_file_name: string;
  };

  const access = await verifyRequestPaymentParticipant(
    supabase,
    receipt.request_id,
    user.id,
  );

  if (!access.allowed) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.FORBIDDEN,
        message: tPay("feedback.unauthorizedError"),
      },
    };
  }

  const isPdfReceipt = receipt.receipt_mime_type === "application/pdf";
  const { data: signed, error: signError } = await supabase.storage
    .from(PAYMENT_RECEIPTS_BUCKET)
    .createSignedUrl(
      receipt.receipt_storage_path,
      RECEIPT_SIGNED_URL_TTL_SECONDS,
      isPdfReceipt
        ? {
            download:
              receipt.receipt_file_name.replace(/[\x00-\x1f"\\/]+/g, "_") ||
              "receipt.pdf",
          }
        : undefined,
    );

  if (signError || !signed?.signedUrl) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.NOT_FOUND,
        message: tPay("feedback.previewFailedError"),
      },
    };
  }

  return {
    success: true,
    data: {
      signedUrl: signed.signedUrl,
      mimeType: receipt.receipt_mime_type,
      fileName: receipt.receipt_file_name,
    },
  };
}
