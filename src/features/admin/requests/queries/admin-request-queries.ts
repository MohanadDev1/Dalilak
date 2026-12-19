import { evaluateRequestPaymentGate } from "@/features/payments/lib/payment-gates";
import { deriveOverallPaymentStatus } from "@/features/payments/utils";
import type {
  FinancialAgreementStatus,
  PaymentCurrencyCode,
  PaymentReceiptStatus,
  PaymentTimingOption,
} from "@/features/payments/types";
import { isLaravelR08AdapterEnabled } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  buildAdminQueryString,
  laravelAdminFetch,
} from "@/features/admin/lib/laravel-admin-client";
import type {
  CategoryRow,
  PaymentReceiptRow,
  ProfileRow,
  ProviderDeliveryPreference,
  ProviderProfileRow,
  RequestStatusHistoryRow,
  ServiceRequestRow,
  ServiceRow,
} from "@/types";
import {
  ADMIN_REQUESTS_ERROR_CODES,
  canAdminForceCancelStatus,
  computePendingExpiryState,
  computeWarningHoursForPolicy,
  normalizeAdminRequestStatus,
  parseAdminRequestDetailRpcPayload,
  parseAdminRequestListRpcPayload,
  parseAdminRequestRpcError,
} from "../lib/request-admin-schemas";
import type {
  AdminRequestDetail,
  AdminRequestHistoryActorType,
  AdminRequestListItem,
  AdminRequestListResult,
} from "../types";

export interface ValidatedAdminRequestListQuery {
  search?: string;
  status:
    | "all"
    | "pending"
    | "accepted"
    | "in_progress"
    | "delivered"
    | "revision_requested"
    | "completed"
    | "rejected"
    | "cancelled";
  expiryState: "all" | "overdue" | "expiring_soon";
  customerId?: string;
  providerId?: string;
  dateFrom?: string;
  dateTo?: string;
  page: number;
  pageSize: number;
}

function isMissingRpcError(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    Boolean(error.message?.includes("Could not find the function"))
  );
}

function toUtcStartOfDay(dateStr?: string): string | null {
  if (!dateStr) return null;
  return `${dateStr}T00:00:00.000Z`;
}

function toUtcEndOfDay(dateStr?: string): string | null {
  if (!dateStr) return null;
  return `${dateStr}T23:59:59.999Z`;
}

function normalizePaymentTiming(raw: string | null | undefined): PaymentTimingOption {
  if (
    raw === "agreed_with_provider" ||
    raw === "upfront_full" ||
    raw === "partial_deposit" ||
    raw === "upon_completion" ||
    raw === "free_service" ||
    raw === "not_required_yet"
  ) {
    return raw;
  }
  return "agreed_with_provider";
}

function normalizeCurrencyCode(raw: string | null | undefined): PaymentCurrencyCode {
  if (raw === "SAR" || raw === "USD") return raw;
  return "YER";
}

function normalizeAgreementStatus(
  raw: string | null | undefined,
): FinancialAgreementStatus {
  if (raw === "proposed" || raw === "approved") return raw;
  return "not_set";
}

function normalizeDeliveryType(
  raw: string | null | undefined,
): ProviderDeliveryPreference {
  if (raw === "in_person" || raw === "remote" || raw === "both") {
    return raw;
  }
  return "in_person";
}

function normalizeActorType(
  raw: string | null | undefined,
): AdminRequestHistoryActorType {
  if (raw === "provider" || raw === "admin" || raw === "system") {
    return raw;
  }
  return "customer";
}

function normalizeReceiptStatus(
  raw: string | null | undefined,
): PaymentReceiptStatus {
  if (raw === "confirmed" || raw === "rejected") return raw;
  return "pending_review";
}

async function resolveConfiguredAutoCancelDays(): Promise<number> {
  try {
    const supabase = await createSupabaseServerClient();
    const res = await supabase
      .from("platform_settings")
      .select("value")
      .eq("key", "request_auto_cancel_days")
      .maybeSingle<{ value: unknown }>();

    const val = res.data?.value;
    if (val && typeof val === "object" && !Array.isArray(val)) {
      const days = Number((val as Record<string, unknown>).days);
      if (Number.isInteger(days) && days >= 1 && days <= 365) {
        return days;
      }
    }
  } catch {
    // Default platform policy fallback (30 days)
  }
  return 30;
}

/**
 * Fallback query executed ONLY when migration 042 (`admin_list_service_requests`)
 * has not yet been applied to the remote Supabase database.
 */
async function fallbackQueryAdminRequestsList(
  filters: ValidatedAdminRequestListQuery,
): Promise<AdminRequestListResult> {
  const supabase = await createSupabaseServerClient();
  const autoCancelDays = await resolveConfiguredAutoCancelDays();
  const warningHours = computeWarningHoursForPolicy(autoCancelDays);

  const [reqsRes, receiptsRes] = await Promise.all([
    supabase
      .from("service_requests")
      .select("*")
      .order("created_at", { ascending: false })
      .returns<ServiceRequestRow[]>(),
    supabase
      .from("payment_receipts")
      .select("id, request_id, status, created_at")
      .returns<
        Pick<PaymentReceiptRow, "id" | "request_id" | "status" | "created_at">[]
      >(),
  ]);

  if (reqsRes.error) {
    throw new Error(reqsRes.error.message);
  }

  const reqs = reqsRes.data ?? [];
  const receipts = receiptsRes.data ?? [];

  const customerIds = [...new Set(reqs.map((r) => r.customer_id))];
  const providerIds = [...new Set(reqs.map((r) => r.provider_id))];
  const serviceIds = [...new Set(reqs.map((r) => r.service_id))];

  const [providersRes, servicesRes] = await Promise.all([
    providerIds.length > 0
      ? supabase
          .from("provider_profiles")
          .select("id, user_id, display_name, slug, verification_status, is_published")
          .in("id", providerIds)
          .returns<
            Pick<
              ProviderProfileRow,
              | "id"
              | "user_id"
              | "display_name"
              | "slug"
              | "verification_status"
              | "is_published"
            >[]
          >()
      : Promise.resolve({ data: [], error: null }),
    serviceIds.length > 0
      ? supabase
          .from("services")
          .select("id, slug, title_ar, title_en")
          .in("id", serviceIds)
          .returns<Pick<ServiceRow, "id" | "slug" | "title_ar" | "title_en">[]>()
      : Promise.resolve({ data: [], error: null }),
  ]);

  const providers = providersRes.data ?? [];
  const services = servicesRes.data ?? [];
  const allUserIds = [
    ...new Set([
      ...customerIds,
      ...providers.map((p) => p.user_id),
    ]),
  ];

  const profilesRes =
    allUserIds.length > 0
      ? await supabase
          .from("profiles")
          .select("id, full_name, email, avatar_url, account_status")
          .in("id", allUserIds)
          .returns<
            Pick<
              ProfileRow,
              "id" | "full_name" | "email" | "avatar_url" | "account_status"
            >[]
          >()
      : { data: [], error: null };

  const profileMap = new Map((profilesRes.data ?? []).map((p) => [p.id, p]));
  const providerMap = new Map(providers.map((p) => [p.id, p]));
  const serviceMap = new Map(services.map((s) => [s.id, s]));

  const receiptsByReq = new Map<
    string,
    Array<{ status: PaymentReceiptStatus; createdAt: string }>
  >();
  for (const r of receipts) {
    const list = receiptsByReq.get(r.request_id) ?? [];
    list.push({
      status: normalizeReceiptStatus(r.status),
      createdAt: r.created_at,
    });
    receiptsByReq.set(r.request_id, list);
  }

  const nowMs = Date.now();
  const allItems: AdminRequestListItem[] = [];

  for (const sr of reqs) {
    const customer = profileMap.get(sr.customer_id);
    const provider = providerMap.get(sr.provider_id);
    const service = serviceMap.get(sr.service_id);
    if (!customer || !provider || !service) continue;

    const providerUser = profileMap.get(provider.user_id);
    const reqReceipts = receiptsByReq.get(sr.id) ?? [];
    const normalizedStatus = normalizeAdminRequestStatus(sr.status);
    const expiry = computePendingExpiryState({
      status: normalizedStatus,
      createdAt: sr.created_at,
      autoCancelDays,
      nowMs,
    });

    allItems.push({
      id: sr.id,
      status: normalizedStatus,
      deliveryType: normalizeDeliveryType(sr.delivery_type),
      location: sr.location,
      description: sr.description.slice(0, 220),
      agreedAmount: sr.agreed_amount,
      agreedCurrency: sr.agreed_currency,
      paymentTiming: normalizePaymentTiming(sr.payment_timing),
      agreementStatus: normalizeAgreementStatus(sr.agreement_status),
      paymentStatus: deriveOverallPaymentStatus(reqReceipts),
      receiptsCount: reqReceipts.length,
      pendingReceiptsCount: reqReceipts.filter(
        (item) => item.status === "pending_review",
      ).length,
      hasActiveDispute: Boolean(sr.has_active_dispute),
      evidencePreservationHold: Boolean(sr.evidence_preservation_hold),
      createdAt: sr.created_at,
      updatedAt: sr.updated_at,
      autoCancelAt: expiry.autoCancelAt,
      expiryState: expiry.expiryState,
      canForceCancel: canAdminForceCancelStatus(normalizedStatus),
      customer: {
        id: customer.id,
        fullName: customer.full_name,
        email: customer.email,
        avatarUrl: customer.avatar_url,
        accountStatus:
          customer.account_status === "suspended" ? "suspended" : "active",
      },
      provider: {
        id: provider.id,
        userId: provider.user_id,
        displayName: provider.display_name,
        slug: provider.slug,
        verificationStatus: provider.verification_status,
        avatarUrl: providerUser?.avatar_url ?? null,
      },
      service: {
        id: service.id,
        slug: service.slug,
        titleAr: service.title_ar,
        titleEn: service.title_en,
      },
    });
  }

  const stats = {
    total: allItems.length,
    pending: allItems.filter((i) => i.status === "pending").length,
    accepted: allItems.filter((i) => i.status === "accepted").length,
    inProgress: allItems.filter((i) => i.status === "in_progress").length,
    delivered: allItems.filter((i) => i.status === "delivered").length,
    revisionRequested: allItems.filter((i) => i.status === "revision_requested")
      .length,
    completed: allItems.filter((i) => i.status === "completed").length,
    rejected: allItems.filter((i) => i.status === "rejected").length,
    cancelled: allItems.filter((i) => i.status === "cancelled").length,
    activeDisputes: allItems.filter((i) => i.hasActiveDispute).length,
    evidenceHolds: allItems.filter((i) => i.evidencePreservationHold).length,
    overduePending: allItems.filter((i) => i.expiryState === "overdue").length,
    expiringSoonPending: allItems.filter(
      (i) => i.expiryState === "expiring_soon",
    ).length,
  };

  const searchLower = filters.search?.toLowerCase() ?? "";
  const dateFromMs = filters.dateFrom
    ? new Date(toUtcStartOfDay(filters.dateFrom) ?? "").getTime()
    : null;
  const dateToMs = filters.dateTo
    ? new Date(toUtcEndOfDay(filters.dateTo) ?? "").getTime()
    : null;

  const filtered = allItems
    .filter((item) => {
      if (filters.status !== "all" && item.status !== filters.status) return false;
      if (
        filters.expiryState !== "all" &&
        item.expiryState !== filters.expiryState
      ) {
        return false;
      }
      if (filters.customerId && item.customer.id !== filters.customerId) {
        return false;
      }
      if (filters.providerId && item.provider.id !== filters.providerId) {
        return false;
      }
      const createdMs = new Date(item.createdAt).getTime();
      if (dateFromMs !== null && Number.isFinite(dateFromMs) && createdMs < dateFromMs) {
        return false;
      }
      if (dateToMs !== null && Number.isFinite(dateToMs) && createdMs > dateToMs) {
        return false;
      }
      if (searchLower) {
        const haystack = [
          item.id,
          item.customer.fullName,
          item.customer.email ?? "",
          item.provider.displayName,
          item.service.titleAr,
          item.service.titleEn ?? "",
          item.location ?? "",
          item.description,
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(searchLower)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const rank = (s: string) =>
        s === "overdue" ? 0 : s === "expiring_soon" ? 1 : 2;
      const diff = rank(a.expiryState) - rank(b.expiryState);
      if (diff !== 0) return diff;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

  const offset = (filters.page - 1) * filters.pageSize;
  const pageItems = filtered.slice(offset, offset + filters.pageSize);
  const totalPages = Math.max(1, Math.ceil(filtered.length / filters.pageSize));

  const customerOptionsMap = new Map<
    string,
    { id: string; fullName: string; email: string | null }
  >();
  const providerOptionsMap = new Map<
    string,
    { id: string; displayName: string }
  >();
  for (const item of allItems) {
    customerOptionsMap.set(item.customer.id, {
      id: item.customer.id,
      fullName: item.customer.fullName,
      email: item.customer.email,
    });
    providerOptionsMap.set(item.provider.id, {
      id: item.provider.id,
      displayName: item.provider.displayName,
    });
  }

  return {
    items: pageItems,
    totalCount: filtered.length,
    page: filters.page,
    pageSize: filters.pageSize,
    totalPages,
    autoCancelDays,
    warningHours,
    stats,
    filterOptions: {
      customers: [...customerOptionsMap.values()].sort((a, b) =>
        a.fullName.localeCompare(b.fullName),
      ),
      providers: [...providerOptionsMap.values()].sort((a, b) =>
        a.displayName.localeCompare(b.displayName),
      ),
    },
  };
}

export async function queryAdminRequestsList(
  filters: ValidatedAdminRequestListQuery,
): Promise<
  | { ok: true; data: AdminRequestListResult }
  | { ok: false; code: string }
> {
  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ payload: unknown }>(
      `/api/v1/admin/requests${buildAdminQueryString({
        search: filters.search || undefined,
        status: filters.status,
        expiryState: filters.expiryState,
        customerId: filters.customerId || undefined,
        providerId: filters.providerId || undefined,
        dateFrom: toUtcStartOfDay(filters.dateFrom) || undefined,
        dateTo: toUtcEndOfDay(filters.dateTo) || undefined,
        page: filters.page,
        pageSize: filters.pageSize,
      })}`,
      { method: "GET" },
    );
    if (!res.ok) {
      const parsed = parseAdminRequestRpcError(res.error.code);
      return {
        ok: false,
        code:
          parsed.code === ADMIN_REQUESTS_ERROR_CODES.ACTION_FAILED
            ? ADMIN_REQUESTS_ERROR_CODES.QUERY_FAILED
            : parsed.code,
      };
    }
    const parsedPayload = parseAdminRequestListRpcPayload(
      res.data.payload,
      filters.page,
      filters.pageSize,
    );
    if (!parsedPayload) {
      return { ok: false, code: ADMIN_REQUESTS_ERROR_CODES.QUERY_FAILED };
    }
    return { ok: true, data: parsedPayload };
  }

  const supabase = await createSupabaseServerClient();
  const offset = (filters.page - 1) * filters.pageSize;

  const { data, error } = await supabase.rpc("admin_list_service_requests", {
    p_search: filters.search ?? null,
    p_status: filters.status,
    p_expiry_state: filters.expiryState,
    p_customer_id: filters.customerId ?? null,
    p_provider_id: filters.providerId ?? null,
    p_date_from: toUtcStartOfDay(filters.dateFrom),
    p_date_to: toUtcEndOfDay(filters.dateTo),
    p_limit: filters.pageSize,
    p_offset: offset,
  });

  if (error) {
    if (isMissingRpcError(error)) {
      try {
        const fallback = await fallbackQueryAdminRequestsList(filters);
        return { ok: true, data: fallback };
      } catch {
        return { ok: false, code: ADMIN_REQUESTS_ERROR_CODES.QUERY_FAILED };
      }
    }
    const parsed = parseAdminRequestRpcError(error.message);
    return {
      ok: false,
      code:
        parsed.code === ADMIN_REQUESTS_ERROR_CODES.ACTION_FAILED
          ? ADMIN_REQUESTS_ERROR_CODES.QUERY_FAILED
          : parsed.code,
    };
  }

  const parsedPayload = parseAdminRequestListRpcPayload(
    data,
    filters.page,
    filters.pageSize,
  );
  if (!parsedPayload) {
    return { ok: false, code: ADMIN_REQUESTS_ERROR_CODES.QUERY_FAILED };
  }

  return { ok: true, data: parsedPayload };
}

async function fallbackQueryAdminRequestDetail(
  requestId: string,
): Promise<AdminRequestDetail | null> {
  const supabase = await createSupabaseServerClient();
  const autoCancelDays = await resolveConfiguredAutoCancelDays();

  const reqRes = await supabase
    .from("service_requests")
    .select("*")
    .eq("id", requestId)
    .maybeSingle<ServiceRequestRow>();

  if (reqRes.error || !reqRes.data) return null;
  const sr = reqRes.data;

  const [providerRes, serviceRes, historyRes, receiptsRes] = await Promise.all([
    supabase
      .from("provider_profiles")
      .select(
        "id, user_id, display_name, slug, verification_status, is_published, city",
      )
      .eq("id", sr.provider_id)
      .maybeSingle<
        Pick<
          ProviderProfileRow,
          | "id"
          | "user_id"
          | "display_name"
          | "slug"
          | "verification_status"
          | "is_published"
          | "city"
        >
      >(),
    supabase
      .from("services")
      .select(
        "id, slug, category_id, title_ar, title_en, pricing_model, price_amount, currency_code, pricing_unit, status",
      )
      .eq("id", sr.service_id)
      .maybeSingle<
        Pick<
          ServiceRow,
          | "id"
          | "slug"
          | "category_id"
          | "title_ar"
          | "title_en"
          | "pricing_model"
          | "price_amount"
          | "currency_code"
          | "pricing_unit"
          | "status"
        >
      >(),
    supabase
      .from("request_status_history")
      .select("*")
      .eq("request_id", sr.id)
      .order("created_at", { ascending: true })
      .returns<RequestStatusHistoryRow[]>(),
    supabase
      .from("payment_receipts")
      .select(
        "id, sender_name, transfer_channel_name, transferred_amount, currency_code, transfer_reference, transfer_date, customer_note, receipt_file_name, receipt_mime_type, receipt_file_size, status, reviewed_at, reviewed_by, provider_review_note, rejection_reason, created_at",
      )
      .eq("request_id", sr.id)
      .order("created_at", { ascending: false })
      .returns<
        Omit<
          PaymentReceiptRow,
          | "receipt_storage_path"
          | "customer_id"
          | "provider_id"
          | "payment_method_id"
          | "request_id"
          | "updated_at"
          | "uploaded_by"
        >[]
      >(),
  ]);

  const provider = providerRes.data;
  const service = serviceRes.data;
  if (!provider || !service) return null;

  const historyRows = historyRes.data ?? [];
  const receiptRows = receiptsRes.data ?? [];

  const profileIds = [
    ...new Set(
      [
        sr.customer_id,
        provider.user_id,
        ...historyRows.map((h) => h.changed_by),
        ...receiptRows.map((r) => r.reviewed_by),
      ].filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ];

  const [profilesRes, categoryRes] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, full_name, email, avatar_url, account_status, city")
      .in("id", profileIds)
      .returns<
        Pick<
          ProfileRow,
          "id" | "full_name" | "email" | "avatar_url" | "account_status" | "city"
        >[]
      >(),
    supabase
      .from("categories")
      .select("id, name_ar, name_en")
      .eq("id", service.category_id)
      .maybeSingle<Pick<CategoryRow, "id" | "name_ar" | "name_en">>(),
  ]);

  const profileMap = new Map((profilesRes.data ?? []).map((p) => [p.id, p]));
  const customer = profileMap.get(sr.customer_id);
  const providerUser = profileMap.get(provider.user_id);
  if (!customer) return null;

  const normalizedStatus = normalizeAdminRequestStatus(sr.status);
  const expiry = computePendingExpiryState({
    status: normalizedStatus,
    createdAt: sr.created_at,
    autoCancelDays,
  });

  const mappedReceipts = receiptRows.map((r) => ({
    id: r.id,
    senderName: r.sender_name,
    transferChannelName: r.transfer_channel_name,
    transferredAmount: r.transferred_amount,
    currencyCode: r.currency_code,
    transferReference: r.transfer_reference,
    transferDate: r.transfer_date,
    customerNote: r.customer_note,
    receiptFileName: r.receipt_file_name,
    receiptMimeType: r.receipt_mime_type,
    receiptFileSize: r.receipt_file_size,
    status: normalizeReceiptStatus(r.status),
    reviewedAt: r.reviewed_at,
    reviewerName: r.reviewed_by
      ? (profileMap.get(r.reviewed_by)?.full_name ?? null)
      : null,
    providerReviewNote: r.provider_review_note,
    rejectionReason: r.rejection_reason,
    createdAt: r.created_at,
  }));

  const normalizedCurrency = normalizeCurrencyCode(sr.agreed_currency);
  const normalizedTiming = normalizePaymentTiming(sr.payment_timing);
  const normalizedAgreementStatus = normalizeAgreementStatus(sr.agreement_status);
  const paymentGate = evaluateRequestPaymentGate({
    requestId: sr.id,
    agreedAmount: sr.agreed_amount,
    agreedCurrency: normalizedCurrency,
    paymentTiming: normalizedTiming,
    upfrontRequiredAmount: sr.upfront_required_amount ?? 0,
    agreementStatus: normalizedAgreementStatus,
    agreementVersion: sr.agreement_version ?? 0,
    agreementIsFree: Boolean(sr.agreement_is_free),
    receipts: mappedReceipts.map((r) => ({
      requestId: sr.id,
      status: r.status,
      transferredAmount: r.transferredAmount,
      currencyCode: normalizeCurrencyCode(r.currencyCode),
    })),
  });

  return {
    id: sr.id,
    status: normalizedStatus,
    description: sr.description,
    location: sr.location,
    deliveryType: normalizeDeliveryType(sr.delivery_type),
    createdAt: sr.created_at,
    updatedAt: sr.updated_at,
    completedAt: sr.completed_at ?? null,
    completedBy: sr.completed_by ?? null,
    completedByName: sr.completed_by
      ? (profileMap.get(sr.completed_by)?.full_name ?? null)
      : null,
    hasActiveDispute: Boolean(sr.has_active_dispute),
    evidencePreservationHold: Boolean(sr.evidence_preservation_hold),
    activeDisputeId: sr.active_dispute_id ?? null,
    autoCancelDays,
    warningHours: expiry.warningHours,
    autoCancelAt: expiry.autoCancelAt,
    expiryState: expiry.expiryState,
    canForceCancel: canAdminForceCancelStatus(normalizedStatus),
    customer: {
      id: customer.id,
      fullName: customer.full_name,
      email: customer.email,
      avatarUrl: customer.avatar_url,
      accountStatus:
        customer.account_status === "suspended" ? "suspended" : "active",
      city: customer.city,
    },
    provider: {
      id: provider.id,
      userId: provider.user_id,
      displayName: provider.display_name,
      slug: provider.slug,
      verificationStatus: provider.verification_status,
      isPublished: provider.is_published,
      avatarUrl: providerUser?.avatar_url ?? null,
      accountStatus:
        providerUser?.account_status === "suspended" ? "suspended" : "active",
      city: provider.city,
    },
    service: {
      id: service.id,
      slug: service.slug,
      titleAr: service.title_ar,
      titleEn: service.title_en,
      pricingModel: service.pricing_model,
      priceAmount: service.price_amount,
      currencyCode: service.currency_code,
      pricingUnit: service.pricing_unit,
      status: service.status,
      categoryNameAr: categoryRes.data?.name_ar ?? null,
      categoryNameEn: categoryRes.data?.name_en ?? null,
    },
    payment: {
      agreedAmount: sr.agreed_amount,
      agreedCurrency: normalizedCurrency,
      paymentTiming: normalizedTiming,
      upfrontRequiredAmount: sr.upfront_required_amount ?? 0,
      agreementStatus: normalizedAgreementStatus,
      agreementVersion: sr.agreement_version ?? 0,
      agreementIsFree: Boolean(sr.agreement_is_free),
      agreementApprovedAt: sr.agreement_approved_at ?? null,
      paymentTermsNote: sr.payment_terms_note,
      overallStatus: deriveOverallPaymentStatus(mappedReceipts),
      paymentGate,
      receipts: mappedReceipts,
    },
    disputes: [],
    history: historyRows.map((h) => ({
      id: h.id,
      previousStatus: h.previous_status
        ? normalizeAdminRequestStatus(h.previous_status)
        : null,
      newStatus: normalizeAdminRequestStatus(h.new_status),
      actorType: normalizeActorType(h.actor_type),
      changedBy: h.changed_by,
      actorName: h.changed_by
        ? (profileMap.get(h.changed_by)?.full_name ?? null)
        : null,
      reasonCode: h.reason_code,
      reason: h.reason,
      metadata:
        h.metadata && typeof h.metadata === "object" && !Array.isArray(h.metadata)
          ? (h.metadata as Record<string, unknown>)
          : null,
      createdAt: h.created_at,
    })),
    canReadAudit: false,
    auditLogs: [],
  };
}

export async function queryAdminRequestDetail(
  requestId: string,
): Promise<
  | { ok: true; data: AdminRequestDetail }
  | { ok: false; code: string }
> {
  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ detail: unknown }>(
      `/api/v1/admin/requests/${encodeURIComponent(requestId)}`,
      { method: "GET" },
    );
    if (!res.ok) {
      return {
        ok: false,
        code:
          res.status === 404
            ? ADMIN_REQUESTS_ERROR_CODES.NOT_FOUND
            : ADMIN_REQUESTS_ERROR_CODES.QUERY_FAILED,
      };
    }
    const parsedDetail = parseAdminRequestDetailRpcPayload(res.data.detail);
    if (!parsedDetail) {
      return { ok: false, code: ADMIN_REQUESTS_ERROR_CODES.QUERY_FAILED };
    }
    return { ok: true, data: parsedDetail };
  }

  const supabase = await createSupabaseServerClient();

  const { data, error } = await supabase.rpc("admin_get_request_detail", {
    p_request_id: requestId,
  });

  if (error) {
    if (isMissingRpcError(error)) {
      try {
        const fallback = await fallbackQueryAdminRequestDetail(requestId);
        if (!fallback) {
          return { ok: false, code: ADMIN_REQUESTS_ERROR_CODES.NOT_FOUND };
        }
        return { ok: true, data: fallback };
      } catch {
        return { ok: false, code: ADMIN_REQUESTS_ERROR_CODES.QUERY_FAILED };
      }
    }
    const parsed = parseAdminRequestRpcError(error.message);
    return {
      ok: false,
      code:
        parsed.code === ADMIN_REQUESTS_ERROR_CODES.ACTION_FAILED
          ? ADMIN_REQUESTS_ERROR_CODES.QUERY_FAILED
          : parsed.code,
    };
  }

  const parsedDetail = parseAdminRequestDetailRpcPayload(data);
  if (!parsedDetail) {
    return { ok: false, code: ADMIN_REQUESTS_ERROR_CODES.QUERY_FAILED };
  }

  return { ok: true, data: parsedDetail };
}
