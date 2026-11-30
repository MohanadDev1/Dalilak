"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import { checkUserIsAdmin } from "@/features/admin/lib/admin-permissions";
import {
  getCurrentAuthUser,
  resolveActiveMutationUser,
} from "@/features/authentication/queries";
import { createNotification } from "@/features/notifications/server/create-notification";
import { DEFAULT_LOCALE } from "@/lib/constants";
import { isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import {
  buildUuidStoragePath,
  createSupabaseServerClient,
  safeRemoveStoragePaths,
} from "@/lib/supabase";
import type { ActionResult, Locale, ProfileRow } from "@/types";
import { normalizeRequestStatus } from "@/types/request-status";
import {
  PAYMENT_ERROR_CODES,
  PAYMENT_RECEIPTS_BUCKET,
  RECEIPT_MIME_TO_EXTENSION,
  RECEIPT_SIGNED_URL_TTL_SECONDS,
} from "../constants";
import {
  reviewPaymentReceiptSchema,
  updateRequestPaymentTermsSchema,
  uploadPaymentReceiptFieldsSchema,
  validateReceiptFileMetadata,
} from "../schemas";
import type {
  AllowedReceiptMimeType,
  PaymentAuditActionType,
  PaymentCurrencyCode,
  PaymentReceiptAuditLogItem,
  PaymentReceiptItem,
  PaymentReceiptStatus,
  PaymentTimingOption,
  ProviderPaymentMethodItem,
  ProviderPaymentMethodType,
  RequestPaymentCoordinationData,
  ReviewPaymentReceiptInput,
  UpdateRequestPaymentTermsInput,
} from "../types";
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
}

interface RawPaymentReceiptRow {
  id: string;
  request_id: string;
  customer_id: string;
  provider_id: string;
  payment_method_id: string | null;
  uploaded_by: string;
  transferred_amount: number | string;
  currency_code: PaymentCurrencyCode;
  transfer_channel_name: string;
  transfer_reference: string | null;
  transfer_date: string;
  sender_name: string;
  customer_note: string | null;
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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getRequestsTable(supabase: any) {
  return supabase.from("service_requests");
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getPaymentMethodsTable(supabase: any) {
  return supabase.from("provider_payment_methods");
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getReceiptsTable(supabase: any) {
  return supabase.from("payment_receipts");
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getReceiptAuditTable(supabase: any) {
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
  "completed",
]);

/**
 * Resolves whether the current authenticated user is an authorized participant
 * (customer, assigned provider, or staff) on the target request.
 */
async function verifyRequestPaymentParticipant(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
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
  const { data: reqData } = await getRequestsTable(supabase)
    .select(
      "id, customer_id, provider_id, service_id, status, agreed_amount, agreed_currency, payment_timing, payment_terms_note",
    )
    .eq("id", requestId)
    .maybeSingle();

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
  if (!isSupabaseConfigured() || !requestId) {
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
    const canExposePaymentMethods =
      access.isAssignedProvider ||
      access.isStaff ||
      ELIGIBLE_PAYMENT_REQUEST_STATUSES.has(normalizedStatus);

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

    return {
      requestId: req.id,
      overallPaymentStatus: deriveOverallPaymentStatus(receipts),
      terms: {
        agreedAmount:
          req.agreed_amount !== null && req.agreed_amount !== undefined
            ? Number(req.agreed_amount)
            : null,
        agreedCurrency: req.agreed_currency ?? "YER",
        paymentTiming: req.payment_timing ?? "agreed_with_provider",
        paymentTermsNote: req.payment_terms_note ?? null,
      },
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
 * Server Action: Assigned provider configures or updates the agreed payment amount,
 * timing (upfront, partial installments, upon completion, or as agreed), and notes
 * on an accepted/active service request — strictly decoupled from `service_requests.status`.
 */
export async function updateRequestPaymentTermsAction(
  rawInput: UpdateRequestPaymentTermsInput,
  localeInput?: Locale,
): Promise<ActionResult<RequestPaymentCoordinationData>> {
  const locale = resolveSafeLocale(localeInput);
  const tPay = await getTranslations({ locale, namespace: "Payments" });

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

  const parsed = updateRequestPaymentTermsSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.VALIDATION_ERROR,
        message: tPay("feedback.validationError"),
      },
    };
  }

  const values = parsed.data;
  const supabase = await createSupabaseServerClient();
  const access = await verifyRequestPaymentParticipant(
    supabase,
    values.requestId,
    auth.user.id,
  );

  if (!access.isAssignedProvider || !access.requestRow) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.FORBIDDEN,
        message: tPay("feedback.onlyProviderCanUpdateTerms"),
      },
    };
  }

  const normalizedStatus = normalizeRequestStatus(access.requestRow.status);
  if (!ELIGIBLE_PAYMENT_REQUEST_STATUSES.has(normalizedStatus)) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.REQUEST_NOT_ELIGIBLE,
        message: tPay("feedback.termsRequireAcceptedRequest"),
      },
    };
  }

  const { error: updateError } = await getRequestsTable(supabase)
    .update({
      agreed_amount: values.agreedAmount,
      agreed_currency: values.agreedCurrency,
      payment_timing: values.paymentTiming,
      payment_terms_note: values.paymentTermsNote,
    })
    .eq("id", values.requestId)
    .eq("provider_id", access.requestRow.provider_id);

  if (updateError) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.SAVE_FAILED,
        message: tPay("feedback.termsSaveError"),
      },
    };
  }

  // Notify customer that payment terms / amount agreement was updated
  try {
    await createNotification(
      {
        recipient_id: access.requestRow.customer_id,
        type: "payment_terms_updated",
        title: tPay("notifications.termsUpdatedTitle"),
        message: tPay("notifications.termsUpdatedMessage"),
        related_entity_id: values.requestId,
      },
      locale,
    );
  } catch {
    // Non-fatal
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
  });

  if (!parsedFields.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsedFields.error.issues) {
      const key = String(issue.path[0] ?? "root");
      if (!fieldErrors[key]) fieldErrors[key] = [];
      fieldErrors[key].push(tPay("feedback.validationError"));
    }
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.VALIDATION_ERROR,
        message: tPay("feedback.validationError"),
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
  if (!ELIGIBLE_PAYMENT_REQUEST_STATUSES.has(normalizedStatus)) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.REQUEST_NOT_ELIGIBLE,
        message: tPay("feedback.uploadRequiresAcceptedRequest"),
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
    const { error: insertError } = await getReceiptsTable(supabase).insert({
      request_id: values.requestId,
      customer_id: user.id,
      provider_id: access.requestRow.provider_id,
      payment_method_id: values.paymentMethodId,
      uploaded_by: user.id,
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
      status: "pending_review",
    });

    if (insertError) {
      // Clean up orphan file if DB insert failed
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

  const { data: updated, error: updateError } = await getReceiptsTable(supabase)
    .update({
      status: values.decision,
      reviewed_by: user.id,
      reviewed_at: new Date().toISOString(),
      rejection_reason:
        values.decision === "rejected" ? values.rejectionReason : null,
      provider_review_note: values.providerReviewNote,
    })
    .eq("id", receipt.id)
    .eq("status", "pending_review")
    .select("id")
    .maybeSingle();

  if (updateError || !updated) {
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

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tPay("feedback.genericError"),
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
    .eq("id", receiptId.trim())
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

  const { data: signed, error: signError } = await supabase.storage
    .from(PAYMENT_RECEIPTS_BUCKET)
    .createSignedUrl(receipt.receipt_storage_path, RECEIPT_SIGNED_URL_TTL_SECONDS);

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
