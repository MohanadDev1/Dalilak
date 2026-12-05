import type { SupabaseClient } from "@supabase/supabase-js";

import { evaluateRequestPaymentGate } from "@/features/payments/lib/payment-gates";
import type {
  DeliveryExternalLink,
  DeliveryMode,
  DeliveryReviewStatus,
  DisputeReasonCategory,
  DisputeResolutionOutcome,
  DisputeStatus,
  RequestDisputeItem,
} from "@/types";
import type { Database } from "@/types/database";
import type {
  AllowedReceiptMimeType,
  FinancialAgreementStatus,
  PaymentAuditActionType,
  PaymentCurrencyCode,
  PaymentReceiptStatus,
  PaymentTimingOption,
  ProviderPaymentMethodType,
} from "@/types/payment";
import {
  ADMIN_PAYMENTS_ERROR_CODES,
  ADMIN_PAYMENTS_PAGE_SIZE,
  evaluateReceiptDisputeTriage,
  maskAccountIdentifier,
  type AdminPaymentErrorCode,
} from "../lib/payment-admin-schemas";
import type {
  AdminPaymentAuditLogEntry,
  AdminPaymentDeliverySummary,
  AdminPaymentListFilters,
  AdminPaymentListResult,
  AdminPaymentMethodSummary,
  AdminPaymentReceiptDetail,
  AdminPaymentReceiptListItem,
  AdminPaymentRequestSummary,
  AdminPaymentSiblingReceiptSummary,
  AdminPaymentStats,
  AdminPaymentStatusHistoryEntry,
} from "../types";

/**
 * Safe column projection for `public.payment_receipts` that strictly omits
 * `receipt_storage_path` so private storage paths never enter list/detail models.
 */
const SAFE_RECEIPT_SELECT = [
  "id",
  "request_id",
  "customer_id",
  "provider_id",
  "payment_method_id",
  "uploaded_by",
  "transferred_amount",
  "currency_code",
  "transfer_channel_name",
  "transfer_reference",
  "transfer_date",
  "sender_name",
  "customer_note",
  "receipt_file_name",
  "receipt_mime_type",
  "receipt_file_size",
  "status",
  "reviewed_by",
  "reviewed_at",
  "rejection_reason",
  "provider_review_note",
  "created_at",
  "updated_at",
].join(", ");

const SAFE_RECEIPT_SELECT_WP03 = `${SAFE_RECEIPT_SELECT}, customer_transfer_confirmed_at`;

const BASE_REQUEST_SELECT =
  "id, status, agreed_amount, agreed_currency, payment_timing, service_id";

const EXTENDED_REQUEST_SELECT = [
  BASE_REQUEST_SELECT,
  "upfront_required_amount",
  "agreement_status",
  "agreement_version",
  "agreement_is_free",
  "agreement_approved_at",
  "completed_at",
  "has_active_dispute",
  "evidence_preservation_hold",
  "current_delivery_id",
].join(", ");

interface RawSafeReceiptRow {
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
  customer_transfer_confirmed_at?: string | null;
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

interface RawProfileRow {
  id: string;
  full_name: string;
  email: string | null;
  account_status: string;
}

interface RawProviderRow {
  id: string;
  user_id: string;
  display_name: string;
  slug: string;
  verification_status: "unverified" | "pending" | "verified" | "rejected";
}

interface RawPaymentMethodRow {
  id: string;
  method_type: ProviderPaymentMethodType;
  provider_name: string;
  account_label: string | null;
  account_identifier: string;
  currency_code: PaymentCurrencyCode;
  is_active: boolean;
}

interface RawRequestRow {
  id: string;
  status: string;
  agreed_amount: number | string | null;
  agreed_currency: PaymentCurrencyCode;
  payment_timing: PaymentTimingOption;
  upfront_required_amount?: number | string | null;
  agreement_status?: FinancialAgreementStatus | null;
  agreement_version?: number | null;
  agreement_is_free?: boolean | null;
  agreement_approved_at?: string | null;
  completed_at?: string | null;
  has_active_dispute?: boolean | null;
  evidence_preservation_hold?: boolean | null;
  current_delivery_id?: string | null;
  service_id: string;
}

interface RawDeliveryRow {
  id: string;
  version_number: number;
  delivery_mode: string;
  summary: string;
  completion_proof_note: string | null;
  external_links: unknown;
  review_status: string;
  customer_feedback: string | null;
  submitted_by: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
}

interface RawDeliveryFileRow {
  id: string;
  delivery_id: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  created_at: string;
}

interface RawDisputeRow {
  id: string;
  request_id: string;
  opened_by: string;
  opened_by_role: string;
  reason_category: string;
  summary: string;
  status: string;
  preserve_evidence_hold: boolean;
  resolution_outcome: string | null;
  participant_visible_reason?: string | null;
  resolution_note?: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

interface RawStatusHistoryRow {
  id: string;
  previous_status: string | null;
  new_status: string;
  actor_type: string;
  changed_by: string | null;
  reason_code: string | null;
  reason: string | null;
  created_at: string;
}

function isMissingColumnOrTableError(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  return (
    error.code === "42703" ||
    error.code === "42P01" ||
    error.code === "PGRST204" ||
    error.code === "PGRST205" ||
    Boolean(error.message?.includes("does not exist"))
  );
}

function normalizeAgreementStatus(
  raw: string | null | undefined,
): FinancialAgreementStatus {
  if (raw === "proposed" || raw === "approved") return raw;
  return "not_set";
}

function normalizeDeliveryMode(raw: string): DeliveryMode {
  if (
    raw === "digital_files" ||
    raw === "external_links" ||
    raw === "in_person_proof" ||
    raw === "mixed"
  ) {
    return raw;
  }
  return "mixed";
}

function normalizeDeliveryReviewStatus(raw: string): DeliveryReviewStatus {
  if (raw === "accepted" || raw === "revision_requested") return raw;
  return "pending_review";
}

function parseExternalLinks(raw: unknown): DeliveryExternalLink[] {
  if (!Array.isArray(raw)) return [];
  const results: DeliveryExternalLink[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.url !== "string" || !rec.url.trim()) continue;
    results.push({
      label:
        typeof rec.label === "string" && rec.label.trim()
          ? rec.label.trim()
          : rec.url.trim(),
      url: rec.url.trim(),
    });
  }
  return results;
}

function normalizeDisputeCategory(raw: string): DisputeReasonCategory {
  if (
    raw === "delivery_quality" ||
    raw === "non_delivery" ||
    raw === "payment_disagreement" ||
    raw === "unresponsive_party" ||
    raw === "other"
  ) {
    return raw;
  }
  return "other";
}

function normalizeDisputeStatus(raw: string): DisputeStatus {
  if (
    raw === "submitted" ||
    raw === "open" ||
    raw === "awaiting_response" ||
    raw === "under_review" ||
    raw === "awaiting_evidence" ||
    raw === "resolved" ||
    raw === "resolved_resume" ||
    raw === "resolved_cancelled" ||
    raw === "resolved_completed" ||
    raw === "dismissed" ||
    raw === "appealed"
  ) {
    return raw;
  }
  return "open";
}

function normalizeDisputeOutcome(
  raw: string | null,
): DisputeResolutionOutcome | null {
  if (
    raw === "resume_normal_workflow" ||
    raw === "admin_cancel_order" ||
    raw === "exceptional_complete_order" ||
    raw === "dismiss_dispute"
  ) {
    return raw;
  }
  return null;
}

function normalizeHistoryActorType(
  raw: string,
): "customer" | "provider" | "admin" | "system" {
  if (raw === "provider" || raw === "admin" || raw === "system") return raw;
  return "customer";
}

interface RawServiceRow {
  id: string;
  title_ar: string;
  title_en: string | null;
}

interface RawAuditLogRow {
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

function toDayStartUtcMs(dateStr?: string): number | null {
  if (!dateStr) return null;
  const ms = Date.parse(`${dateStr}T00:00:00.000Z`);
  return Number.isFinite(ms) ? ms : null;
}

function toDayEndUtcMs(dateStr?: string): number | null {
  if (!dateStr) return null;
  const ms = Date.parse(`${dateStr}T23:59:59.999Z`);
  return Number.isFinite(ms) ? ms : null;
}

function mapPaymentMethodSummary(
  row: RawPaymentMethodRow | undefined,
  includeMaskedIdentifier: boolean,
): AdminPaymentMethodSummary | null {
  if (!row) return null;
  return {
    id: row.id,
    methodType: row.method_type,
    providerName: row.provider_name,
    accountLabel: row.account_label,
    maskedAccountIdentifier: includeMaskedIdentifier
      ? maskAccountIdentifier(row.account_identifier)
      : null,
    currencyCode: row.currency_code,
    isActive: Boolean(row.is_active),
  };
}

/**
 * Read-only administrative query for `/admin/payments` using the authenticated
 * user-scoped Supabase server client (strictly honors RLS; never bypasses RLS).
 */
export async function queryAdminPaymentReceiptsList(
  supabase: SupabaseClient<Database>,
  filters: AdminPaymentListFilters,
): Promise<
  | { ok: true; data: AdminPaymentListResult }
  | { ok: false; code: AdminPaymentErrorCode }
> {
  const page = Math.max(1, filters.page ?? 1);
  const pageSize = Math.min(
    100,
    Math.max(1, filters.pageSize ?? ADMIN_PAYMENTS_PAGE_SIZE),
  );
  const nowMs = Date.now();

  const { data: rawReceipts, error: receiptsErr } = await supabase
    .from("payment_receipts")
    .select(SAFE_RECEIPT_SELECT)
    .order("created_at", { ascending: false })
    .returns<RawSafeReceiptRow[]>();

  if (receiptsErr) {
    return {
      ok: false,
      code:
        receiptsErr.code === "42501"
          ? ADMIN_PAYMENTS_ERROR_CODES.FORBIDDEN
          : ADMIN_PAYMENTS_ERROR_CODES.OPERATION_FAILED,
    };
  }

  const rows = rawReceipts ?? [];

  // Count rejected receipts per request for dispute triage & compute global stats
  const rejectedCountByRequest = new Map<string, number>();
  const stats: AdminPaymentStats = {
    total: rows.length,
    pendingReview: 0,
    confirmed: 0,
    rejected: 0,
    overdue48h: 0,
  };

  for (const r of rows) {
    if (r.status === "pending_review") {
      stats.pendingReview += 1;
      const triage = evaluateReceiptDisputeTriage({
        status: r.status,
        createdAt: r.created_at,
        requestRejectedReceiptsCount: 0,
        nowMs,
      });
      if (triage.isOverdue48h) {
        stats.overdue48h += 1;
      }
    } else if (r.status === "confirmed") {
      stats.confirmed += 1;
    } else if (r.status === "rejected") {
      stats.rejected += 1;
      rejectedCountByRequest.set(
        r.request_id,
        (rejectedCountByRequest.get(r.request_id) ?? 0) + 1,
      );
    }
  }

  const customerIds = Array.from(new Set(rows.map((r) => r.customer_id)));
  const providerIds = Array.from(new Set(rows.map((r) => r.provider_id)));
  const methodIds = Array.from(
    new Set(
      rows
        .map((r) => r.payment_method_id)
        .filter((id): id is string => Boolean(id)),
    ),
  );
  const requestIds = Array.from(new Set(rows.map((r) => r.request_id)));

  const [customersRes, providersRes, methodsRes, requestsRes] =
    await Promise.all([
      customerIds.length > 0
        ? supabase
            .from("profiles")
            .select("id, full_name, email, account_status")
            .in("id", customerIds)
            .returns<RawProfileRow[]>()
        : Promise.resolve({ data: [] as RawProfileRow[] }),
      providerIds.length > 0
        ? supabase
            .from("provider_profiles")
            .select("id, user_id, display_name, slug, verification_status")
            .in("id", providerIds)
            .returns<RawProviderRow[]>()
        : Promise.resolve({ data: [] as RawProviderRow[] }),
      methodIds.length > 0
        ? supabase
            .from("provider_payment_methods")
            .select(
              "id, method_type, provider_name, account_label, account_identifier, currency_code, is_active",
            )
            .in("id", methodIds)
            .returns<RawPaymentMethodRow[]>()
        : Promise.resolve({ data: [] as RawPaymentMethodRow[] }),
      requestIds.length > 0
        ? (async () => {
            const ext = await supabase
              .from("service_requests")
              .select(EXTENDED_REQUEST_SELECT)
              .in("id", requestIds)
              .returns<RawRequestRow[]>();
            if (!ext.error) return ext;
            if (isMissingColumnOrTableError(ext.error)) {
              return supabase
                .from("service_requests")
                .select(BASE_REQUEST_SELECT)
                .in("id", requestIds)
                .returns<RawRequestRow[]>();
            }
            return ext;
          })()
        : Promise.resolve({ data: [] as RawRequestRow[] }),
    ]);

  const requestRows = requestsRes.data ?? [];
  const serviceIds = Array.from(new Set(requestRows.map((rq) => rq.service_id)));
  const servicesRes =
    serviceIds.length > 0
      ? await supabase
          .from("services")
          .select("id, title_ar, title_en")
          .in("id", serviceIds)
          .returns<RawServiceRow[]>()
      : { data: [] as RawServiceRow[] };

  const customerById = new Map(
    (customersRes.data ?? []).map((c) => [c.id, c]),
  );
  const providerById = new Map(
    (providersRes.data ?? []).map((p) => [p.id, p]),
  );
  const methodById = new Map((methodsRes.data ?? []).map((m) => [m.id, m]));
  const serviceById = new Map((servicesRes.data ?? []).map((s) => [s.id, s]));
  const requestById = new Map<string, AdminPaymentRequestSummary>();

  for (const rq of requestRows) {
    const svc = serviceById.get(rq.service_id);
    requestById.set(rq.id, {
      id: rq.id,
      status: rq.status,
      agreedAmount:
        rq.agreed_amount !== null && rq.agreed_amount !== undefined
          ? Number(rq.agreed_amount)
          : null,
      agreedCurrency: rq.agreed_currency,
      paymentTiming: rq.payment_timing,
      upfrontRequiredAmount:
        rq.upfront_required_amount !== null &&
        rq.upfront_required_amount !== undefined
          ? Number(rq.upfront_required_amount)
          : 0,
      agreementStatus: normalizeAgreementStatus(rq.agreement_status),
      agreementVersion: rq.agreement_version ?? 0,
      agreementIsFree: Boolean(rq.agreement_is_free),
      agreementApprovedAt: rq.agreement_approved_at ?? null,
      completedAt: rq.completed_at ?? null,
      hasActiveDispute: Boolean(rq.has_active_dispute),
      evidencePreservationHold: Boolean(rq.evidence_preservation_hold),
      currentDeliveryId: rq.current_delivery_id ?? null,
      serviceId: rq.service_id,
      serviceTitleAr: svc?.title_ar ?? null,
      serviceTitleEn: svc?.title_en ?? null,
    });
  }

  const mappedAll: AdminPaymentReceiptListItem[] = rows.map((r) => {
    const customer = customerById.get(r.customer_id);
    const provider = providerById.get(r.provider_id);
    const method = r.payment_method_id
      ? methodById.get(r.payment_method_id)
      : undefined;
    const triage = evaluateReceiptDisputeTriage({
      status: r.status,
      createdAt: r.created_at,
      requestRejectedReceiptsCount: rejectedCountByRequest.get(r.request_id) ?? 0,
      nowMs,
    });

    return {
      id: r.id,
      requestId: r.request_id,
      transferredAmount: Number(r.transferred_amount),
      currencyCode: r.currency_code,
      transferChannelName: r.transfer_channel_name,
      transferReference: r.transfer_reference,
      transferDate: r.transfer_date,
      senderName: r.sender_name,
      receiptFileName: r.receipt_file_name,
      receiptMimeType: r.receipt_mime_type,
      receiptFileSize: r.receipt_file_size,
      status: r.status,
      reviewedAt: r.reviewed_at,
      rejectionReason: r.rejection_reason,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      customer: {
        id: r.customer_id,
        fullName: customer?.full_name ?? "—",
        email: customer?.email ?? null,
        accountStatus:
          customer?.account_status === "suspended" ? "suspended" : "active",
      },
      provider: {
        id: r.provider_id,
        userId: provider?.user_id ?? "",
        displayName: provider?.display_name ?? "—",
        slug: provider?.slug ?? "",
        verificationStatus: provider?.verification_status ?? "unverified",
      },
      paymentMethod: mapPaymentMethodSummary(method, false),
      request: requestById.get(r.request_id) ?? null,
      triage,
    };
  });

  const normalizedSearch = filters.search?.trim().toLowerCase() ?? "";
  const fromMs = toDayStartUtcMs(filters.dateFrom);
  const toMs = toDayEndUtcMs(filters.dateTo);

  const filtered = mappedAll.filter((item) => {
    if (
      filters.status &&
      filters.status !== "all" &&
      item.status !== filters.status
    ) {
      return false;
    }
    if (
      filters.currency &&
      filters.currency !== "all" &&
      item.currencyCode !== filters.currency
    ) {
      return false;
    }
    if (filters.overdueOnly && !item.triage.isOverdue48h) {
      return false;
    }
    if (fromMs !== null || toMs !== null) {
      const createdMs = Date.parse(item.createdAt);
      if (Number.isFinite(createdMs)) {
        if (fromMs !== null && createdMs < fromMs) return false;
        if (toMs !== null && createdMs > toMs) return false;
      }
    }
    if (normalizedSearch) {
      const hay = [
        item.id,
        item.requestId,
        item.transferReference ?? "",
        item.transferChannelName,
        item.senderName,
        item.customer.fullName,
        item.customer.email ?? "",
        item.provider.displayName,
        item.paymentMethod?.providerName ?? "",
        item.request?.serviceTitleAr ?? "",
        item.request?.serviceTitleEn ?? "",
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(normalizedSearch)) return false;
    }
    return true;
  });

  // Prioritize overdue pending receipts at the top for dispute triage, then newest first
  filtered.sort((a, b) => {
    if (a.triage.isOverdue48h !== b.triage.isOverdue48h) {
      return a.triage.isOverdue48h ? -1 : 1;
    }
    return Date.parse(b.createdAt) - Date.parse(a.createdAt);
  });

  const totalCount = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const safePage = Math.min(page, totalPages);
  const offset = (safePage - 1) * pageSize;
  const items = filtered.slice(offset, offset + pageSize);

  return {
    ok: true,
    data: {
      items,
      totalCount,
      page: safePage,
      pageSize,
      totalPages,
      stats,
    },
  };
}

/**
 * Read-only detailed oversight query for a single payment receipt, including
 * linked request context, sibling receipt history, and full chronological
 * `payment_receipt_audit_logs`. Never exposes `receipt_storage_path`.
 */
export async function queryAdminPaymentReceiptDetail(
  supabase: SupabaseClient<Database>,
  receiptId: string,
): Promise<
  | { ok: true; data: AdminPaymentReceiptDetail }
  | { ok: false; code: AdminPaymentErrorCode }
> {
  let receiptQuery = await supabase
    .from("payment_receipts")
    .select(SAFE_RECEIPT_SELECT_WP03)
    .eq("id", receiptId)
    .maybeSingle<RawSafeReceiptRow>();

  if (receiptQuery.error && isMissingColumnOrTableError(receiptQuery.error)) {
    receiptQuery = await supabase
      .from("payment_receipts")
      .select(SAFE_RECEIPT_SELECT)
      .eq("id", receiptId)
      .maybeSingle<RawSafeReceiptRow>();
  }

  const { data: receipt, error: receiptErr } = receiptQuery;

  if (receiptErr) {
    return {
      ok: false,
      code:
        receiptErr.code === "42501"
          ? ADMIN_PAYMENTS_ERROR_CODES.FORBIDDEN
          : ADMIN_PAYMENTS_ERROR_CODES.OPERATION_FAILED,
    };
  }

  if (!receipt) {
    return {
      ok: false,
      code: ADMIN_PAYMENTS_ERROR_CODES.NOT_FOUND,
    };
  }

  const [
    providerRes,
    methodRes,
    requestRes,
    siblingsRes,
    auditRes,
    deliveriesRes,
    deliveryFilesRes,
    disputesRes,
    statusHistoryRes,
  ] = await Promise.all([
    supabase
      .from("provider_profiles")
      .select("id, user_id, display_name, slug, verification_status")
      .eq("id", receipt.provider_id)
      .maybeSingle<RawProviderRow>(),
    receipt.payment_method_id
      ? supabase
          .from("provider_payment_methods")
          .select(
            "id, method_type, provider_name, account_label, account_identifier, currency_code, is_active",
          )
          .eq("id", receipt.payment_method_id)
          .maybeSingle<RawPaymentMethodRow>()
      : Promise.resolve({ data: null as RawPaymentMethodRow | null }),
    (async () => {
      const ext = await supabase
        .from("service_requests")
        .select(EXTENDED_REQUEST_SELECT)
        .eq("id", receipt.request_id)
        .maybeSingle<RawRequestRow>();
      if (!ext.error) return ext;
      if (isMissingColumnOrTableError(ext.error)) {
        return supabase
          .from("service_requests")
          .select(BASE_REQUEST_SELECT)
          .eq("id", receipt.request_id)
          .maybeSingle<RawRequestRow>();
      }
      return ext;
    })(),
    supabase
      .from("payment_receipts")
      .select(
        "id, transferred_amount, currency_code, transfer_channel_name, transfer_reference, status, rejection_reason, created_at, reviewed_at",
      )
      .eq("request_id", receipt.request_id)
      .order("created_at", { ascending: false })
      .returns<
        Array<{
          id: string;
          transferred_amount: number | string;
          currency_code: PaymentCurrencyCode;
          transfer_channel_name: string;
          transfer_reference: string | null;
          status: PaymentReceiptStatus;
          rejection_reason: string | null;
          created_at: string;
          reviewed_at: string | null;
        }>
      >(),
    supabase
      .from("payment_receipt_audit_logs")
      .select(
        "id, receipt_id, request_id, actor_id, actor_role, action, previous_status, new_status, reason, amount_snapshot, currency_snapshot, created_at",
      )
      .eq("request_id", receipt.request_id)
      .order("created_at", { ascending: true })
      .returns<RawAuditLogRow[]>(),
    supabase
      .from("request_deliveries")
      .select(
        "id, version_number, delivery_mode, summary, completion_proof_note, external_links, review_status, customer_feedback, submitted_by, reviewed_by, reviewed_at, created_at",
      )
      .eq("request_id", receipt.request_id)
      .order("version_number", { ascending: false })
      .returns<RawDeliveryRow[]>(),
    supabase
      .from("request_delivery_files")
      .select("id, delivery_id, file_name, mime_type, file_size, created_at")
      .eq("request_id", receipt.request_id)
      .order("created_at", { ascending: true })
      .returns<RawDeliveryFileRow[]>(),
    supabase
      .from("request_disputes")
      .select(
        "id, request_id, opened_by, opened_by_role, reason_category, summary, status, preserve_evidence_hold, resolution_outcome, participant_visible_reason, resolved_by, resolved_at, created_at, updated_at",
      )
      .eq("request_id", receipt.request_id)
      .order("created_at", { ascending: false })
      .returns<RawDisputeRow[]>(),
    supabase
      .from("request_status_history")
      .select(
        "id, previous_status, new_status, actor_type, changed_by, reason_code, reason, created_at",
      )
      .eq("request_id", receipt.request_id)
      .order("created_at", { ascending: true })
      .returns<RawStatusHistoryRow[]>(),
  ]);

  const rawAudit = auditRes.data ?? [];
  const rawSiblings = siblingsRes.data ?? [];
  const rawDeliveries = deliveriesRes.error ? [] : (deliveriesRes.data ?? []);
  const rawDeliveryFiles = deliveryFilesRes.error
    ? []
    : (deliveryFilesRes.data ?? []);
  const rawDisputes = disputesRes.error ? [] : (disputesRes.data ?? []);
  const rawStatusHistory = statusHistoryRes.error
    ? []
    : (statusHistoryRes.data ?? []);

  const profileIds = new Set<string>([receipt.customer_id, receipt.uploaded_by]);
  if (receipt.reviewed_by) profileIds.add(receipt.reviewed_by);
  for (const a of rawAudit) {
    profileIds.add(a.actor_id);
  }
  for (const d of rawDeliveries) {
    profileIds.add(d.submitted_by);
    if (d.reviewed_by) profileIds.add(d.reviewed_by);
  }
  for (const dp of rawDisputes) {
    profileIds.add(dp.opened_by);
    if (dp.resolved_by) profileIds.add(dp.resolved_by);
  }
  for (const h of rawStatusHistory) {
    if (h.changed_by) profileIds.add(h.changed_by);
  }

  const [profilesRes, serviceRes] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, full_name, email, account_status")
      .in("id", Array.from(profileIds))
      .returns<RawProfileRow[]>(),
    requestRes.data?.service_id
      ? supabase
          .from("services")
          .select("id, title_ar, title_en")
          .eq("id", requestRes.data.service_id)
          .maybeSingle<RawServiceRow>()
      : Promise.resolve({ data: null as RawServiceRow | null }),
  ]);

  const profileById = new Map((profilesRes.data ?? []).map((p) => [p.id, p]));
  const customerProfile = profileById.get(receipt.customer_id);
  const provider = providerRes.data;

  const requestRejectedCount = rawSiblings.filter(
    (s) => s.status === "rejected",
  ).length;
  const triage = evaluateReceiptDisputeTriage({
    status: receipt.status,
    createdAt: receipt.created_at,
    requestRejectedReceiptsCount: requestRejectedCount,
  });

  const paymentGate = requestRes.data
    ? evaluateRequestPaymentGate({
        requestId: requestRes.data.id,
        agreedAmount: requestRes.data.agreed_amount,
        agreedCurrency: requestRes.data.agreed_currency,
        paymentTiming: requestRes.data.payment_timing,
        upfrontRequiredAmount: requestRes.data.upfront_required_amount ?? 0,
        agreementStatus: normalizeAgreementStatus(
          requestRes.data.agreement_status,
        ),
        agreementVersion: requestRes.data.agreement_version ?? 0,
        agreementIsFree: Boolean(requestRes.data.agreement_is_free),
        receipts: rawSiblings.map((s) => ({
          requestId: receipt.request_id,
          status: s.status,
          transferredAmount: s.transferred_amount,
          currencyCode: s.currency_code,
        })),
      })
    : null;

  const requestSummary: AdminPaymentRequestSummary | null = requestRes.data
    ? {
        id: requestRes.data.id,
        status: requestRes.data.status,
        agreedAmount:
          requestRes.data.agreed_amount !== null &&
          requestRes.data.agreed_amount !== undefined
            ? Number(requestRes.data.agreed_amount)
            : null,
        agreedCurrency: requestRes.data.agreed_currency,
        paymentTiming: requestRes.data.payment_timing,
        upfrontRequiredAmount:
          requestRes.data.upfront_required_amount !== null &&
          requestRes.data.upfront_required_amount !== undefined
            ? Number(requestRes.data.upfront_required_amount)
            : 0,
        agreementStatus: normalizeAgreementStatus(
          requestRes.data.agreement_status,
        ),
        agreementVersion: requestRes.data.agreement_version ?? 0,
        agreementIsFree: Boolean(requestRes.data.agreement_is_free),
        agreementApprovedAt: requestRes.data.agreement_approved_at ?? null,
        completedAt: requestRes.data.completed_at ?? null,
        hasActiveDispute: Boolean(requestRes.data.has_active_dispute),
        evidencePreservationHold: Boolean(
          requestRes.data.evidence_preservation_hold,
        ),
        currentDeliveryId: requestRes.data.current_delivery_id ?? null,
        paymentGate,
        serviceId: requestRes.data.service_id,
        serviceTitleAr: serviceRes.data?.title_ar ?? null,
        serviceTitleEn: serviceRes.data?.title_en ?? null,
      }
    : null;

  const filesByDelivery = new Map<string, RawDeliveryFileRow[]>();
  for (const f of rawDeliveryFiles) {
    const bucket = filesByDelivery.get(f.delivery_id) ?? [];
    bucket.push(f);
    filesByDelivery.set(f.delivery_id, bucket);
  }

  const deliveries: AdminPaymentDeliverySummary[] = rawDeliveries.map((d) => ({
    id: d.id,
    versionNumber: d.version_number,
    deliveryMode: normalizeDeliveryMode(d.delivery_mode),
    summary: d.summary,
    completionProofNote: d.completion_proof_note,
    externalLinks: parseExternalLinks(d.external_links),
    reviewStatus: normalizeDeliveryReviewStatus(d.review_status),
    customerFeedback: d.customer_feedback,
    submittedByName: profileById.get(d.submitted_by)?.full_name ?? null,
    reviewedByName: d.reviewed_by
      ? (profileById.get(d.reviewed_by)?.full_name ?? null)
      : null,
    reviewedAt: d.reviewed_at,
    createdAt: d.created_at,
    files: (filesByDelivery.get(d.id) ?? []).map((f) => ({
      id: f.id,
      fileName: f.file_name,
      mimeType: f.mime_type,
      fileSize: f.file_size,
      createdAt: f.created_at,
    })),
  }));

  const disputes: RequestDisputeItem[] = rawDisputes.map((dp) => ({
    id: dp.id,
    requestId: dp.request_id,
    openedBy: dp.opened_by,
    openedByName: profileById.get(dp.opened_by)?.full_name ?? null,
    openedByRole: dp.opened_by_role === "provider" ? "provider" : "customer",
    reasonCategory: normalizeDisputeCategory(dp.reason_category),
    summary: dp.summary,
    status: normalizeDisputeStatus(dp.status),
    preserveEvidenceHold: Boolean(dp.preserve_evidence_hold),
    resolutionOutcome: normalizeDisputeOutcome(dp.resolution_outcome),
    resolutionNote: dp.participant_visible_reason ?? dp.resolution_note ?? null,
    resolvedBy: dp.resolved_by,
    resolvedByName: dp.resolved_by
      ? (profileById.get(dp.resolved_by)?.full_name ?? null)
      : null,
    resolvedAt: dp.resolved_at,
    createdAt: dp.created_at,
    updatedAt: dp.updated_at,
  }));

  const statusHistory: AdminPaymentStatusHistoryEntry[] = rawStatusHistory.map(
    (h) => ({
      id: h.id,
      previousStatus: h.previous_status,
      newStatus: h.new_status,
      actorType: normalizeHistoryActorType(h.actor_type),
      actorName: h.changed_by
        ? (profileById.get(h.changed_by)?.full_name ?? null)
        : null,
      reasonCode: h.reason_code,
      reason: h.reason,
      createdAt: h.created_at,
    }),
  );

  const siblingReceipts: AdminPaymentSiblingReceiptSummary[] = rawSiblings.map(
    (s) => ({
      id: s.id,
      transferredAmount: Number(s.transferred_amount),
      currencyCode: s.currency_code,
      transferChannelName: s.transfer_channel_name,
      transferReference: s.transfer_reference,
      status: s.status,
      rejectionReason: s.rejection_reason,
      createdAt: s.created_at,
      reviewedAt: s.reviewed_at,
    }),
  );

  const auditLogs: AdminPaymentAuditLogEntry[] = rawAudit.map((a) => ({
    id: a.id,
    receiptId: a.receipt_id,
    requestId: a.request_id,
    actorId: a.actor_id,
    actorName: profileById.get(a.actor_id)?.full_name ?? null,
    actorRole: a.actor_role,
    action: a.action,
    previousStatus: a.previous_status,
    newStatus: a.new_status,
    reason: a.reason,
    amountSnapshot: Number(a.amount_snapshot),
    currencySnapshot: a.currency_snapshot,
    createdAt: a.created_at,
  }));

  return {
    ok: true,
    data: {
      id: receipt.id,
      requestId: receipt.request_id,
      transferredAmount: Number(receipt.transferred_amount),
      currencyCode: receipt.currency_code,
      transferChannelName: receipt.transfer_channel_name,
      transferReference: receipt.transfer_reference,
      transferDate: receipt.transfer_date,
      senderName: receipt.sender_name,
      customerNote: receipt.customer_note,
      customerTransferConfirmedAt: receipt.customer_transfer_confirmed_at ?? null,
      receiptFileName: receipt.receipt_file_name,
      receiptMimeType: receipt.receipt_mime_type,
      receiptFileSize: receipt.receipt_file_size,
      status: receipt.status,
      uploadedBy: receipt.uploaded_by,
      uploadedByName: profileById.get(receipt.uploaded_by)?.full_name ?? null,
      reviewedBy: receipt.reviewed_by,
      reviewedByName: receipt.reviewed_by
        ? (profileById.get(receipt.reviewed_by)?.full_name ?? null)
        : null,
      reviewedAt: receipt.reviewed_at,
      rejectionReason: receipt.rejection_reason,
      providerReviewNote: receipt.provider_review_note,
      createdAt: receipt.created_at,
      updatedAt: receipt.updated_at,
      customer: {
        id: receipt.customer_id,
        fullName: customerProfile?.full_name ?? "—",
        email: customerProfile?.email ?? null,
        accountStatus:
          customerProfile?.account_status === "suspended"
            ? "suspended"
            : "active",
      },
      provider: {
        id: receipt.provider_id,
        userId: provider?.user_id ?? "",
        displayName: provider?.display_name ?? "—",
        slug: provider?.slug ?? "",
        verificationStatus: provider?.verification_status ?? "unverified",
      },
      paymentMethod: mapPaymentMethodSummary(
        methodRes.data ?? undefined,
        true,
      ),
      request: requestSummary,
      triage,
      siblingReceipts,
      deliveries,
      disputes,
      statusHistory,
      auditLogs,
    },
  };
}
