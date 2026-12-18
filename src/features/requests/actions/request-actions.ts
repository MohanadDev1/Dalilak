"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getTranslations } from "next-intl/server";

import {
  getAuthenticatedAccountContext,
  getCurrentAuthUser,
  resolveActiveMutationUser,
} from "@/features/authentication/queries";
import { getRequestPaymentCoordinationData } from "@/features/payments/actions/payment-receipt-actions";
import type {
  FinancialAgreementStatus,
  OverallRequestPaymentStatus,
  PaymentCurrencyCode,
  PaymentReceiptStatus,
  PaymentTimingOption,
} from "@/features/payments/types";
import { deriveOverallPaymentStatus } from "@/features/payments/utils";
import {
  getOrderChatInitialData,
  getOrderChatUnreadCountsMap,
} from "../chat/actions";
import { getRequestDeadlineData } from "../deadlines/actions";
import { getRequestDeliveriesData } from "../delivery/actions";
import { getRequestDisputesData } from "../disputes/actions";
import { evaluateUserTrustCapabilityServer } from "@/features/trust/server/enforcement-guard";
import { DEFAULT_LOCALE } from "@/lib/constants";
import {
  isLaravelRequestsAdapterEnabled,
  isSupabaseConfigured,
} from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
import { createSupabaseServerClient } from "@/lib/supabase";
import type {
  ActionResult,
  Database,
  Locale,
  ProfileRow,
  ProviderProfileRow,
  PublicProfileViewRow,
  ServiceRow,
} from "@/types";
import {
  ACTIVE_REQUEST_STATUSES,
  normalizeRequestStatus,
  type RequestStatus,
  type RequestStatusHistoryItem,
} from "@/types/request-status";
import type { Review } from "@/types/review";
import type {
  CreateServiceRequestInput,
  ServiceRequest,
  ServiceRequestCustomerSummary,
  ServiceRequestDeliveryType,
  ServiceRequestProviderSummary,
  ServiceRequestServiceSummary,
  ServiceRequestValidationMessages,
} from "@/types/service-request";
import {
  createServiceRequestFormSchema,
  extractDuplicateActiveRequestId,
  REQUEST_ERROR_CODES,
  type ServiceRequestFormValues,
} from "../lib/request-validation";
import {
  isUndefinedColumnError,
  mapRawStatusHistoryRows,
  STATUS_HISTORY_EXTENDED_COLUMNS,
  STATUS_HISTORY_LEGACY_COLUMNS,
  type RawStatusHistoryRow,
} from "../lib/status-history-mapper";

interface RawServiceRequestRow {
  id: string;
  customer_id: string;
  provider_id: string;
  service_id: string;
  description: string;
  location: string | null;
  delivery_type: ServiceRequestDeliveryType;
  status: string;
  created_at: string;
  updated_at: string;
  agreed_amount?: number | string | null;
  agreed_currency?: PaymentCurrencyCode | null;
  payment_timing?: PaymentTimingOption | null;
  upfront_required_amount?: number | string | null;
  agreement_status?: FinancialAgreementStatus | null;
  agreement_version?: number | null;
  agreement_is_free?: boolean | null;
  agreement_approved_at?: string | null;
  completed_at?: string | null;
  completed_by?: string | null;
  current_delivery_id?: string | null;
  has_active_dispute?: boolean | null;
  evidence_preservation_hold?: boolean | null;
  active_dispute_id?: string | null;
}

function getServiceRequestsTable(supabase: SupabaseClient<Database>) {
  return supabase.from("service_requests");
}

function getStatusHistoryTable(supabase: SupabaseClient<Database>) {
  return supabase.from("request_status_history");
}

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

async function getServerRequestValidationMessages(
  locale: Locale,
): Promise<ServiceRequestValidationMessages> {
  const [tVal, tReq] = await Promise.all([
    getTranslations({ locale, namespace: "Validation" }),
    getTranslations({ locale, namespace: "Requests" }),
  ]);

  return {
    required: tVal("required"),
    serviceRequired: tVal("required"),
    providerRequired: tVal("required"),
    descriptionRequired: tVal("required"),
    descriptionMinLength: tVal("serviceDescMinLength"),
    descriptionMaxLength: tVal("serviceDescMaxLength"),
    deliveryTypeRequired: tReq("deliveryModeLabel") + " - " + tVal("required"),
    locationRequired: tReq("locationRequiredError"),
    selfRequestError: tReq("feedback.selfRequestError"),
    duplicateRequestError: tReq("feedback.duplicateRequestError"),
  };
}

function revalidateRequestRoutes(requestId?: string): void {
  revalidatePath("/ar/customer/dashboard");
  revalidatePath("/en/customer/dashboard");
  revalidatePath("/ar/account");
  revalidatePath("/en/account");
  revalidatePath("/ar/customer/requests");
  revalidatePath("/en/customer/requests");
  revalidatePath("/ar/provider/dashboard");
  revalidatePath("/en/provider/dashboard");
  revalidatePath("/ar/workspace");
  revalidatePath("/en/workspace");
  revalidatePath("/ar/provider/requests");
  revalidatePath("/en/provider/requests");
  revalidatePath("/ar/admin/dashboard");
  revalidatePath("/en/admin/dashboard");

  if (requestId) {
    revalidatePath(`/ar/customer/requests/${requestId}`);
    revalidatePath(`/en/customer/requests/${requestId}`);
    revalidatePath(`/ar/provider/requests/${requestId}`);
    revalidatePath(`/en/provider/requests/${requestId}`);
  }
}

interface RequestCounterpartProfileRpcRow {
  user_id: string;
  counterpart_role: "customer" | "provider";
  full_name: string | null;
  avatar_url: string | null;
  city: string | null;
  area: string | null;
  phone: string | null;
  contact_email: string | null;
  is_phone_visible: boolean;
  is_email_visible: boolean;
}

/**
 * Fetches counterpart safe profile & permission-gated contact details for a single
 * service request using the tightly scoped `get_request_counterpart_profile` RPC.
 */
async function fetchRequestCounterpartProfile(
  supabase: SupabaseClient<Database>,
  requestId: string,
): Promise<RequestCounterpartProfileRpcRow | null> {
  try {
    const { data, error } = await supabase.rpc(
      "get_request_counterpart_profile",
      { p_request_id: requestId },
    );

    if (error || !data) {
      return null;
    }

    const row = Array.isArray(data)
      ? (data[0] as RequestCounterpartProfileRpcRow | undefined)
      : (data as RequestCounterpartProfileRpcRow);

    return row ?? null;
  } catch {
    return null;
  }
}

/**
 * Enriches a list of raw service_request rows with their related service,
 * provider, and customer summaries using `public.public_profiles` and the
 * tightly scoped `get_request_counterpart_profile` RPC (never querying raw
 * `public.profiles` rows belonging to other users).
 */
async function enrichServiceRequests(
  supabase: SupabaseClient<Database>,
  rows: RawServiceRequestRow[],
  options?: {
    includeCounterpartContact?: boolean;
    knownPublicAvatars?: ReadonlyMap<string, string | null>;
  },
): Promise<ServiceRequest[]> {
  if (rows.length === 0) {
    return [];
  }

  const includeCounterpartContact = Boolean(options?.includeCounterpartContact);
  const requestIds = rows.map((r) => r.id);
  const serviceIds = Array.from(new Set(rows.map((r) => r.service_id)));
  const providerIds = Array.from(new Set(rows.map((r) => r.provider_id)));
  const customerIds = Array.from(new Set(rows.map((r) => r.customer_id)));

  const [
    servicesRes,
    providersRes,
    customersPublicRes,
    receiptsRes,
    unreadChatMap,
  ] = await Promise.all([
    supabase
      .from("services")
      .select(
        "id, slug, title_ar, title_en, pricing_model, price_amount, currency_code, pricing_unit, cover_image_url",
      )
      .in("id", serviceIds),
    supabase
      .from("provider_profiles")
      .select("id, slug, display_name, headline_ar, headline_en, user_id")
      .in("id", providerIds),
    supabase
      .from("public_profiles")
      .select("id, full_name, avatar_url, city, area")
      .in("id", customerIds),
    supabase
      .from("payment_receipts")
      .select("request_id, status, created_at")
      .in("request_id", requestIds),
    getOrderChatUnreadCountsMap(supabase, requestIds),
  ]);

  const receiptsByRequestId = new Map<
    string,
    Array<{ status: PaymentReceiptStatus; createdAt: string }>
  >();
  for (const r of (receiptsRes?.data ?? []) as Array<{
    request_id: string;
    status: PaymentReceiptStatus;
    created_at: string;
  }>) {
    const arr = receiptsByRequestId.get(r.request_id) ?? [];
    arr.push({ status: r.status, createdAt: r.created_at });
    receiptsByRequestId.set(r.request_id, arr);
  }

  const serviceMap = new Map<string, ServiceRequestServiceSummary>();
  for (const s of (servicesRes.data ?? []) as Array<
    Pick<
      ServiceRow,
      | "id"
      | "slug"
      | "title_ar"
      | "title_en"
      | "pricing_model"
      | "price_amount"
      | "currency_code"
      | "pricing_unit"
      | "cover_image_url"
    >
  >) {
    serviceMap.set(s.id, {
      id: s.id,
      slug: s.slug,
      title_ar: s.title_ar,
      title_en: s.title_en,
      pricing_model: s.pricing_model,
      price_amount: s.price_amount,
      currency_code: s.currency_code,
      pricing_unit: s.pricing_unit,
      cover_image_url: s.cover_image_url,
    });
  }

  const providerRows = (providersRes.data ?? []) as Array<
    Pick<
      ProviderProfileRow,
      "id" | "slug" | "display_name" | "headline_ar" | "headline_en" | "user_id"
    >
  >;

  const providerRowById = new Map<
    string,
    Pick<
      ProviderProfileRow,
      "id" | "slug" | "display_name" | "headline_ar" | "headline_en" | "user_id"
    >
  >();
  for (const p of providerRows) {
    providerRowById.set(p.id, p);
  }

  const customerPublicMap = new Map<
    string,
    Pick<PublicProfileViewRow, "id" | "full_name" | "avatar_url" | "city" | "area">
  >();
  for (const c of (customersPublicRes.data ?? []) as Array<
    Pick<PublicProfileViewRow, "id" | "full_name" | "avatar_url" | "city" | "area">
  >) {
    customerPublicMap.set(c.id, c);
  }

  // Fetch provider user avatars from `public_profiles` (safe public projection),
  // reusing already-loaded avatars from `customerPublicMap` or `knownPublicAvatars`
  // to avoid an extra sequential round-trip when possible.
  const providerUserIds = Array.from(
    new Set(providerRows.map((p) => p.user_id)),
  );
  const providerPublicMap = new Map<
    string,
    Pick<PublicProfileViewRow, "id" | "avatar_url">
  >();
  for (const uid of providerUserIds) {
    const fromCustomers = customerPublicMap.get(uid);
    if (fromCustomers) {
      providerPublicMap.set(uid, {
        id: uid,
        avatar_url: fromCustomers.avatar_url,
      });
    } else if (options?.knownPublicAvatars?.has(uid)) {
      providerPublicMap.set(uid, {
        id: uid,
        avatar_url: options.knownPublicAvatars.get(uid) ?? null,
      });
    }
  }

  const missingProviderUserIds = providerUserIds.filter(
    (uid) => !providerPublicMap.has(uid),
  );
  if (missingProviderUserIds.length > 0) {
    const { data: providerPublicProfiles } = await supabase
      .from("public_profiles")
      .select("id, avatar_url")
      .in("id", missingProviderUserIds);
    for (const p of (providerPublicProfiles ?? []) as Array<
      Pick<PublicProfileViewRow, "id" | "avatar_url">
    >) {
      providerPublicMap.set(p.id, p);
    }
  }

  // Call `get_request_counterpart_profile` on detail views (for opt-in/status-gated
  // contact info) and as fallback for any list row whose counterpart is absent from
  // `public_profiles` (e.g., an account suspended after submitting the request).
  const counterpartByRequestId = new Map<string, RequestCounterpartProfileRpcRow>();
  const rowsNeedingRpc = rows.filter((row) => {
    if (includeCounterpartContact) return true;
    const hasCustomer = customerPublicMap.has(row.customer_id);
    const providerRow = providerRowById.get(row.provider_id);
    const hasProviderAvatar = providerRow
      ? providerPublicMap.has(providerRow.user_id)
      : true;
    return !hasCustomer || !hasProviderAvatar;
  });

  if (rowsNeedingRpc.length > 0) {
    const rpcEntries = await Promise.all(
      rowsNeedingRpc.map(async (row) => ({
        requestId: row.id,
        profile: await fetchRequestCounterpartProfile(supabase, row.id),
      })),
    );
    for (const entry of rpcEntries) {
      if (entry.profile) {
        counterpartByRequestId.set(entry.requestId, entry.profile);
      }
    }
  }

  return rows.map((row) => {
    const paymentStatus: OverallRequestPaymentStatus =
      deriveOverallPaymentStatus(receiptsByRequestId.get(row.id) ?? []);
    const counterpart = counterpartByRequestId.get(row.id) ?? null;

    const providerRow = providerRowById.get(row.provider_id);
    const providerPublic = providerRow
      ? providerPublicMap.get(providerRow.user_id)
      : undefined;
    const providerCounterpart =
      counterpart?.counterpart_role === "provider" ? counterpart : null;

    const providerSummary: ServiceRequestProviderSummary | null = providerRow
      ? {
          id: providerRow.id,
          slug: providerRow.slug,
          display_name: providerRow.display_name,
          headline_ar: providerRow.headline_ar,
          headline_en: providerRow.headline_en,
          avatar_url:
            providerCounterpart?.avatar_url ??
            providerPublic?.avatar_url ??
            null,
          phone: providerCounterpart?.phone ?? null,
          contact_email: providerCounterpart?.contact_email ?? null,
          is_phone_visible: Boolean(providerCounterpart?.is_phone_visible),
          is_email_visible: Boolean(providerCounterpart?.is_email_visible),
        }
      : null;

    const customerPublic = customerPublicMap.get(row.customer_id);
    const customerCounterpart =
      counterpart?.counterpart_role === "customer" ? counterpart : null;

    const customerSummary: ServiceRequestCustomerSummary | null =
      customerPublic || customerCounterpart
        ? {
            id: row.customer_id,
            full_name:
              customerCounterpart?.full_name ??
              customerPublic?.full_name ??
              null,
            avatar_url:
              customerCounterpart?.avatar_url ??
              customerPublic?.avatar_url ??
              null,
            city: customerCounterpart?.city ?? customerPublic?.city ?? null,
            area: customerCounterpart?.area ?? customerPublic?.area ?? null,
            phone: customerCounterpart?.phone ?? null,
            contact_email: customerCounterpart?.contact_email ?? null,
            is_phone_visible: Boolean(customerCounterpart?.is_phone_visible),
            is_email_visible: Boolean(customerCounterpart?.is_email_visible),
          }
        : null;

    return {
      id: row.id,
      customer_id: row.customer_id,
      provider_id: row.provider_id,
      service_id: row.service_id,
      description: row.description,
      location: row.location,
      delivery_type: row.delivery_type,
      status: normalizeRequestStatus(row.status),
      created_at: row.created_at,
      updated_at: row.updated_at,
      agreed_amount:
        row.agreed_amount !== null && row.agreed_amount !== undefined
          ? Number(row.agreed_amount)
          : null,
      agreed_currency: row.agreed_currency ?? undefined,
      payment_timing: row.payment_timing ?? undefined,
      upfront_required_amount:
        row.upfront_required_amount !== null &&
        row.upfront_required_amount !== undefined
          ? Number(row.upfront_required_amount)
          : undefined,
      agreement_status: row.agreement_status ?? undefined,
      agreement_version: row.agreement_version ?? undefined,
      agreement_is_free: row.agreement_is_free ?? undefined,
      agreement_approved_at: row.agreement_approved_at ?? null,
      completed_at: row.completed_at ?? null,
      completed_by: row.completed_by ?? null,
      current_delivery_id: row.current_delivery_id ?? null,
      has_active_dispute: Boolean(row.has_active_dispute),
      evidence_preservation_hold: Boolean(row.evidence_preservation_hold),
      active_dispute_id: row.active_dispute_id ?? null,
      service: serviceMap.get(row.service_id) ?? null,
      provider: providerSummary,
      customer: customerSummary,
      payment_status: paymentStatus,
      unread_chat_count: unreadChatMap.get(row.id) ?? 0,
    };
  });
}

/**
 * Fetches and enriches the status history timeline for a given request.
 */
async function fetchRequestHistory(
  supabase: SupabaseClient<Database>,
  requestId: string,
  customerId: string,
): Promise<RequestStatusHistoryItem[]> {
  try {
    const extendedRes = await getStatusHistoryTable(supabase)
      .select(STATUS_HISTORY_EXTENDED_COLUMNS)
      .eq("request_id", requestId)
      .order("created_at", { ascending: true });

    let historyRows: RawStatusHistoryRow[] | null =
      (extendedRes.data as RawStatusHistoryRow[] | null) ?? null;
    let error = extendedRes.error;

    if (error && isUndefinedColumnError(error)) {
      const legacyRes = await getStatusHistoryTable(supabase)
        .select(STATUS_HISTORY_LEGACY_COLUMNS)
        .eq("request_id", requestId)
        .order("created_at", { ascending: true });
      historyRows = (legacyRes.data as RawStatusHistoryRow[] | null) ?? null;
      error = legacyRes.error;
    }

    if (error || !historyRows) {
      return [];
    }

    const typedRows = historyRows;
    const actorIds = Array.from(
      new Set(
        typedRows
          .map((h) => h.changed_by)
          .filter((id): id is string => Boolean(id)),
      ),
    );

    const actorMap = new Map<
      string,
      { id: string; full_name: string | null; avatar_url: string | null }
    >();

    if (actorIds.length > 0) {
      const { data: profiles } = await supabase
        .from("public_profiles")
        .select("id, full_name, avatar_url")
        .in("id", actorIds);

      for (const p of (profiles ?? []) as Array<{
        id: string;
        full_name: string | null;
        avatar_url: string | null;
      }>) {
        actorMap.set(p.id, p);
      }
    }

    return mapRawStatusHistoryRows(typedRows, customerId, actorMap);
  } catch {
    return [];
  }
}

/**
 * Fetches the verified review linked to a completed service request, if submitted.
 */
async function fetchRequestReview(
  supabase: SupabaseClient<Database>,
  requestId: string,
): Promise<Review | null> {
  try {
    const { data: rawReview, error } = await supabase
      .from("reviews")
      .select("*")
      .eq("service_request_id", requestId)
      .maybeSingle();

    if (error || !rawReview) {
      return null;
    }

    const { data: reviewerProfile } = await supabase
      .from("public_profiles")
      .select("id, full_name, avatar_url")
      .eq("id", rawReview.customer_id)
      .maybeSingle();

    return {
      id: rawReview.id,
      customer_id: rawReview.customer_id,
      provider_id: rawReview.provider_id,
      service_request_id: rawReview.service_request_id,
      rating: rawReview.rating,
      comment: rawReview.comment,
      is_visible: rawReview.is_visible,
      created_at: rawReview.created_at,
      updated_at: rawReview.updated_at,
      customer: reviewerProfile?.id
        ? {
            id: reviewerProfile.id,
            full_name: reviewerProfile.full_name,
            avatar_url: reviewerProfile.avatar_url,
          }
        : null,
    };
  } catch {
    return null;
  }
}

/**
 * Server Action: Submit a new Service Request (Customer -> Provider).
 */
export async function createServiceRequestAction(
  input: CreateServiceRequestInput | FormData,
  localeInput?: Locale,
): Promise<ActionResult<ServiceRequest>> {
  const locale = resolveSafeLocale(localeInput);
  const [tReq, validationMessages] = await Promise.all([
    getTranslations({ locale, namespace: "Requests" }),
    getServerRequestValidationMessages(locale),
  ]);

  if (isLaravelRequestsAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: REQUEST_ERROR_CODES.UNAUTHORIZED,
          message: tReq("feedback.unauthorizedError"),
        },
      };
    }

    const rawServiceId =
      input instanceof FormData ? input.get("service_id") : input.service_id;
    const rawProviderId =
      input instanceof FormData ? input.get("provider_id") : input.provider_id;
    const rawDescription =
      input instanceof FormData ? input.get("description") : input.description;
    const rawDeliveryType =
      input instanceof FormData
        ? input.get("delivery_type")
        : input.delivery_type;
    const rawLocation =
      input instanceof FormData ? input.get("location") : input.location;

    const deliveryType =
      typeof rawDeliveryType === "string"
        ? rawDeliveryType.trim().toLowerCase()
        : "";
    const location =
      deliveryType === "remote"
        ? null
        : typeof rawLocation === "string"
          ? rawLocation.trim()
          : null;

    const res = await laravelFetch<{
      id: string;
      request: ServiceRequest;
    }>("/api/v1/requests", {
      method: "POST",
      bearerToken: token,
      locale,
      body: {
        serviceId: typeof rawServiceId === "string" ? rawServiceId.trim() : "",
        providerId:
          typeof rawProviderId === "string" ? rawProviderId.trim() : "",
        description:
          typeof rawDescription === "string" ? rawDescription.trim() : "",
        deliveryType,
        location,
      },
    });

    if (!res.ok) {
      const code = res.error.code;
      const mappedCode =
        code === "SELF_REQUEST_FORBIDDEN"
          ? REQUEST_ERROR_CODES.SELF_REQUEST
          : code === "ACTIVE_REQUEST_EXISTS"
            ? REQUEST_ERROR_CODES.ACTIVE_REQUEST_EXISTS
            : code === "PROVIDER_UNAVAILABLE"
              ? REQUEST_ERROR_CODES.PROVIDER_UNAVAILABLE
              : code === "SERVICE_UNAVAILABLE"
                ? REQUEST_ERROR_CODES.SERVICE_UNAVAILABLE
                : code === "TRUST_RESTRICTION_BLOCKED"
                  ? "TRUST_RESTRICTION_ACTIVE"
                  : code === "UNAUTHORIZED" || res.status === 401
                    ? REQUEST_ERROR_CODES.UNAUTHORIZED
                    : code || REQUEST_ERROR_CODES.SAVE_FAILED;
      return {
        success: false,
        error: {
          code: mappedCode,
          message: res.error.message || tReq("feedback.genericError"),
        },
      };
    }

    revalidatePath("/ar/customer/dashboard");
    revalidatePath("/en/customer/dashboard");
    revalidatePath("/ar/account");
    revalidatePath("/en/account");
    revalidatePath("/ar/customer/requests");
    revalidatePath("/en/customer/requests");
    revalidatePath("/ar/provider/dashboard");
    revalidatePath("/en/provider/dashboard");
    revalidatePath("/ar/workspace");
    revalidatePath("/en/workspace");
    revalidatePath("/ar/provider/requests");
    revalidatePath("/en/provider/requests");

    return {
      success: true,
      data: res.data.request,
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: REQUEST_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tReq("feedback.genericError"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    locale,
    REQUEST_ERROR_CODES.UNAUTHORIZED,
    tReq("feedback.unauthorizedError"),
  );
  if (!auth.ok) {
    return auth.result;
  }
  const user = auth.user;

  // Centralized WP06 trust restriction gate (user-scoped — blocks mode-switching evasion)
  const trustCheck = await evaluateUserTrustCapabilityServer(
    user.id,
    "create_service_request",
  );
  if (!trustCheck.allowed) {
    return {
      success: false,
      error: {
        code: "TRUST_RESTRICTION_ACTIVE",
        message:
          trustCheck.reasonVisible || tReq("feedback.unauthorizedError"),
      },
    };
  }

  // Parse input fields
  const rawServiceId =
    input instanceof FormData ? input.get("service_id") : input.service_id;
  const rawProviderId =
    input instanceof FormData ? input.get("provider_id") : input.provider_id;
  const rawDescription =
    input instanceof FormData ? input.get("description") : input.description;
  const rawDeliveryType =
    input instanceof FormData ? input.get("delivery_type") : input.delivery_type;
  const rawLocation =
    input instanceof FormData ? input.get("location") : input.location;

  const schema = createServiceRequestFormSchema(validationMessages);
  const parsed = schema.safeParse({
    service_id: rawServiceId,
    provider_id: rawProviderId,
    description: rawDescription,
    delivery_type: rawDeliveryType,
    location: rawLocation || null,
  });

  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "root");
      if (!fieldErrors[key]) fieldErrors[key] = [];
      fieldErrors[key].push(issue.message);
    }
    return {
      success: false,
      error: {
        code: REQUEST_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? tReq("feedback.genericError"),
        fieldErrors,
      },
    };
  }

  const values: ServiceRequestFormValues = parsed.data;
  const supabase = await createSupabaseServerClient();

  // 1. Validate Provider and prevent self-request
  const { data: provider, error: providerError } = await supabase
    .from("provider_profiles")
    .select("id, slug, display_name, user_id, is_available, is_published")
    .eq("id", values.provider_id)
    .maybeSingle<
      Pick<
        ProviderProfileRow,
        | "id"
        | "slug"
        | "display_name"
        | "user_id"
        | "is_available"
        | "is_published"
      >
    >();

  if (providerError || !provider) {
    return {
      success: false,
      error: {
        code: REQUEST_ERROR_CODES.PROVIDER_NOT_FOUND,
        message: tReq("feedback.genericError"),
      },
    };
  }

  if (provider.user_id === user.id) {
    return {
      success: false,
      error: {
        code: REQUEST_ERROR_CODES.SELF_REQUEST,
        message: tReq("feedback.selfRequestError"),
      },
    };
  }

  if (!provider.is_published || !provider.is_available) {
    return {
      success: false,
      error: {
        code: REQUEST_ERROR_CODES.PROVIDER_UNAVAILABLE,
        message: tReq("feedback.providerUnavailableError"),
      },
    };
  }

  // Ensure the target provider's account is active (not suspended) via safe `public_profiles` view
  const { data: activeProviderOwner } = await supabase
    .from("public_profiles")
    .select("id")
    .eq("id", provider.user_id)
    .maybeSingle<Pick<PublicProfileViewRow, "id">>();

  if (!activeProviderOwner) {
    return {
      success: false,
      error: {
        code: REQUEST_ERROR_CODES.PROVIDER_NOT_FOUND,
        message: tReq("feedback.serviceUnavailableError"),
      },
    };
  }

  // 2. Validate Service publication status, ownership, and delivery mode compatibility
  const { data: service, error: serviceError } = await supabase
    .from("services")
    .select(
      "id, slug, title_ar, title_en, pricing_model, price_amount, currency_code, pricing_unit, delivery_type, status, is_active, provider_id",
    )
    .eq("id", values.service_id)
    .maybeSingle<
      Pick<
        ServiceRow,
        | "id"
        | "slug"
        | "title_ar"
        | "title_en"
        | "pricing_model"
        | "price_amount"
        | "currency_code"
        | "pricing_unit"
        | "delivery_type"
        | "status"
        | "is_active"
        | "provider_id"
      >
    >();

  if (
    serviceError ||
    !service ||
    !service.is_active ||
    service.status !== "published" ||
    service.provider_id !== provider.id
  ) {
    return {
      success: false,
      error: {
        code: REQUEST_ERROR_CODES.SERVICE_UNAVAILABLE,
        message: tReq("feedback.serviceUnavailableError"),
      },
    };
  }

  const serviceDeliveryType = service.delivery_type ?? "both";
  const isDeliveryCompatible =
    serviceDeliveryType === "both" ||
    serviceDeliveryType === values.delivery_type;

  if (!isDeliveryCompatible) {
    return {
      success: false,
      error: {
        code: REQUEST_ERROR_CODES.VALIDATION_ERROR,
        message: tReq("feedback.deliveryTypeMismatchError"),
        fieldErrors: {
          delivery_type: [tReq("feedback.deliveryTypeMismatchError")],
        },
      },
    };
  }

  // 3. Prevent duplicate active requests for the same (customer, provider, service)
  // Covers all non-terminal lifecycle stages (pending, accepted, in_progress,
  // delivered, revision_requested) plus any request with an active dispute.
  // Uses `.limit(1)` instead of `.maybeSingle()` so legacy duplicate rows are
  // handled safely without throwing PGRST116 or modifying existing records.
  const activeStatusFilter = `status.in.(${ACTIVE_REQUEST_STATUSES.join(",")}),has_active_dispute.eq.true`;
  const { data: existingActiveRows } = await getServiceRequestsTable(supabase)
    .select("id")
    .eq("customer_id", user.id)
    .eq("provider_id", provider.id)
    .eq("service_id", service.id)
    .or(activeStatusFilter)
    .order("created_at", { ascending: false })
    .limit(1);

  const existingActiveId =
    Array.isArray(existingActiveRows) && existingActiveRows.length > 0
      ? existingActiveRows[0]?.id ?? null
      : null;

  if (existingActiveId) {
    return {
      success: false,
      error: {
        code: REQUEST_ERROR_CODES.ACTIVE_REQUEST_EXISTS,
        message: tReq("feedback.activeRequestExistsError"),
        metadata: { existingRequestId: existingActiveId },
      },
    };
  }

  // 4. Insert request with initial status 'pending'
  // WP03: Store absent location strictly as NULL for remote requests
  const storedLocation =
    values.delivery_type === "remote" ? null : values.location;

  const { data: createdRow, error: insertError } = await getServiceRequestsTable(
    supabase,
  )
    .insert({
      customer_id: user.id,
      provider_id: provider.id,
      service_id: service.id,
      description: values.description,
      delivery_type: values.delivery_type,
      location: storedLocation,
      status: "pending",
    })
    .select("*")
    .single();

  if (insertError || !createdRow) {
    const dbDuplicateId = extractDuplicateActiveRequestId(insertError?.message);
    if (dbDuplicateId || insertError?.code === "23505") {
      let resolvedExistingId = dbDuplicateId;
      if (!resolvedExistingId) {
        const { data: fallbackRows } = await getServiceRequestsTable(supabase)
          .select("id")
          .eq("customer_id", user.id)
          .eq("provider_id", provider.id)
          .eq("service_id", service.id)
          .or(activeStatusFilter)
          .order("created_at", { ascending: false })
          .limit(1);
        resolvedExistingId =
          Array.isArray(fallbackRows) && fallbackRows.length > 0
            ? fallbackRows[0]?.id ?? null
            : null;
      }

      return {
        success: false,
        error: {
          code: REQUEST_ERROR_CODES.ACTIVE_REQUEST_EXISTS,
          message: tReq("feedback.activeRequestExistsError"),
          metadata: resolvedExistingId
            ? { existingRequestId: resolvedExistingId }
            : undefined,
        },
      };
    }

    if (insertError?.message?.includes("LOCATION_REQUIRED_FOR_ONSITE")) {
      return {
        success: false,
        error: {
          code: REQUEST_ERROR_CODES.VALIDATION_ERROR,
          message: tReq("locationRequiredError"),
          fieldErrors: {
            location: [tReq("locationRequiredError")],
          },
        },
      };
    }
    return {
      success: false,
      error: {
        code: REQUEST_ERROR_CODES.SAVE_FAILED,
        message: tReq("feedback.genericError"),
      },
    };
  }

  // Initial status history row is recorded atomically by database trigger `trg_service_requests_record_history`.

  // 5. Fetch customer profile for complete response
  const { data: customerProfile } = await supabase
    .from("profiles")
    .select(
      "id, full_name, avatar_url, city, area, phone, contact_email, is_phone_visible, is_email_visible",
    )
    .eq("id", user.id)
    .maybeSingle<
      Pick<
        ProfileRow,
        | "id"
        | "full_name"
        | "avatar_url"
        | "city"
        | "area"
        | "phone"
        | "contact_email"
        | "is_phone_visible"
        | "is_email_visible"
      >
    >();

  revalidateRequestRoutes(createdRow.id);

  const responseRequest: ServiceRequest = {
    id: createdRow.id,
    customer_id: createdRow.customer_id,
    provider_id: createdRow.provider_id,
    service_id: createdRow.service_id,
    description: createdRow.description,
    location: createdRow.location,
    delivery_type: createdRow.delivery_type as ServiceRequestDeliveryType,
    status: normalizeRequestStatus(createdRow.status),
    created_at: createdRow.created_at,
    updated_at: createdRow.updated_at,
    service: {
      id: service.id,
      slug: service.slug,
      title_ar: service.title_ar,
      title_en: service.title_en,
      pricing_model: service.pricing_model,
      price_amount: service.price_amount,
      currency_code: service.currency_code,
      pricing_unit: service.pricing_unit,
    },
    provider: {
      id: provider.id,
      slug: provider.slug,
      display_name: provider.display_name,
    },
    customer: customerProfile
      ? {
          id: customerProfile.id,
          full_name: customerProfile.full_name,
          avatar_url: customerProfile.avatar_url,
          city: customerProfile.city,
          area: customerProfile.area,
          phone: customerProfile.is_phone_visible
            ? customerProfile.phone
            : null,
          contact_email: customerProfile.is_email_visible
            ? customerProfile.contact_email
            : null,
          is_phone_visible: Boolean(customerProfile.is_phone_visible),
          is_email_visible: Boolean(customerProfile.is_email_visible),
        }
      : null,
  };

  return {
    success: true,
    data: responseRequest,
  };
}

export type RequestFilterGroup =
  | "all"
  | "active"
  | "action_required"
  | "closed";

export interface GetCustomerRequestsOptions {
  status?: RequestStatus | "all";
  group?: RequestFilterGroup;
  page?: number;
  pageSize?: number;
}

export interface PaginatedCustomerRequestsResult {
  requests: ServiceRequest[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  statusCounts: Record<RequestStatus | "all", number>;
}

export interface GetProviderRequestsOptions {
  status?: RequestStatus | "all";
  page?: number;
  pageSize?: number;
}

export interface PaginatedProviderRequestsResult {
  hasProviderProfile: boolean;
  providerId: string | null;
  requests: ServiceRequest[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  statusCounts: Record<RequestStatus | "all", number>;
}

const FAST_STATUS_COUNT_SCAN_CAP = 1000;

/**
 * Computes exact per-status request counts in a single lightweight `select("status")`
 * round-trip for accounts below `FAST_STATUS_COUNT_SCAN_CAP` rows, falling back to
 * exact per-status PostgreSQL `HEAD` counts when row count reaches the scan cap (`BUG-02`).
 */
async function fetchRequestStatusCounts(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  filterColumn: "customer_id" | "provider_id",
  filterValue: string,
): Promise<Record<RequestStatus | "all", number>> {
  const {
    data: scannedRows,
    count: exactTotalCount,
    error: scanError,
  } = await getServiceRequestsTable(supabase)
    .select("status", { count: "exact" })
    .eq(filterColumn, filterValue)
    .limit(FAST_STATUS_COUNT_SCAN_CAP);

  if (
    !scanError &&
    Array.isArray(scannedRows) &&
    scannedRows.length < FAST_STATUS_COUNT_SCAN_CAP &&
    (typeof exactTotalCount !== "number" ||
      scannedRows.length >= exactTotalCount)
  ) {
    const counts: Record<RequestStatus | "all", number> = {
      all: 0,
      pending: 0,
      accepted: 0,
      in_progress: 0,
      delivered: 0,
      revision_requested: 0,
      completed: 0,
      rejected: 0,
      cancelled: 0,
    };

    for (const row of scannedRows as Array<{ status?: string | null }>) {
      const normalized = normalizeRequestStatus(row.status ?? "pending");
      counts[normalized] += 1;
      counts.all += 1;
    }

    return counts;
  }

  const [
    pendingRes,
    acceptedRes,
    inProgressRes,
    deliveredRes,
    revisionRequestedRes,
    completedRes,
    rejectedRes,
    cancelledRes,
  ] = await Promise.all([
    getServiceRequestsTable(supabase)
      .select("id", { count: "exact", head: true })
      .eq(filterColumn, filterValue)
      .eq("status", "pending"),
    getServiceRequestsTable(supabase)
      .select("id", { count: "exact", head: true })
      .eq(filterColumn, filterValue)
      .eq("status", "accepted"),
    getServiceRequestsTable(supabase)
      .select("id", { count: "exact", head: true })
      .eq(filterColumn, filterValue)
      .eq("status", "in_progress"),
    getServiceRequestsTable(supabase)
      .select("id", { count: "exact", head: true })
      .eq(filterColumn, filterValue)
      .eq("status", "delivered"),
    getServiceRequestsTable(supabase)
      .select("id", { count: "exact", head: true })
      .eq(filterColumn, filterValue)
      .eq("status", "revision_requested"),
    getServiceRequestsTable(supabase)
      .select("id", { count: "exact", head: true })
      .eq(filterColumn, filterValue)
      .eq("status", "completed"),
    getServiceRequestsTable(supabase)
      .select("id", { count: "exact", head: true })
      .eq(filterColumn, filterValue)
      .in("status", ["rejected", "declined"]),
    getServiceRequestsTable(supabase)
      .select("id", { count: "exact", head: true })
      .eq(filterColumn, filterValue)
      .eq("status", "cancelled"),
  ]);

  const pending = typeof pendingRes.count === "number" ? pendingRes.count : 0;
  const accepted =
    typeof acceptedRes.count === "number" ? acceptedRes.count : 0;
  const in_progress =
    typeof inProgressRes.count === "number" ? inProgressRes.count : 0;
  const delivered =
    typeof deliveredRes.count === "number" ? deliveredRes.count : 0;
  const revision_requested =
    typeof revisionRequestedRes.count === "number"
      ? revisionRequestedRes.count
      : 0;
  const completed =
    typeof completedRes.count === "number" ? completedRes.count : 0;
  const rejected =
    typeof rejectedRes.count === "number" ? rejectedRes.count : 0;
  const cancelled =
    typeof cancelledRes.count === "number" ? cancelledRes.count : 0;

  return {
    all:
      pending +
      accepted +
      in_progress +
      delivered +
      revision_requested +
      completed +
      rejected +
      cancelled,
    pending,
    accepted,
    in_progress,
    delivered,
    revision_requested,
    completed,
    rejected,
    cancelled,
  };
}

/**
 * Fetches paginated service requests submitted by the currently authenticated customer,
 * including exact per-status counts from PostgreSQL.
 */
export async function getPaginatedCustomerRequests(
  options?: GetCustomerRequestsOptions,
): Promise<PaginatedCustomerRequestsResult> {
  const defaultCounts: Record<RequestStatus | "all", number> = {
    all: 0,
    pending: 0,
    accepted: 0,
    in_progress: 0,
    delivered: 0,
    revision_requested: 0,
    completed: 0,
    rejected: 0,
    cancelled: 0,
  };

  const emptyResult: PaginatedCustomerRequestsResult = {
    requests: [],
    totalCount: 0,
    page: 1,
    pageSize: 10,
    totalPages: 1,
    statusCounts: defaultCounts,
  };

  if (isLaravelRequestsAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return emptyResult;
    }

    const page = Math.max(1, options?.page ?? 1);
    const pageSize = Math.max(1, Math.min(options?.pageSize ?? 10, 50));
    const params = new URLSearchParams({
      role: "customer",
      status: options?.status ?? "all",
      group: options?.group ?? "all",
      page: String(page),
      pageSize: String(pageSize),
    });

    const res = await laravelFetch<PaginatedCustomerRequestsResult>(
      `/api/v1/requests?${params.toString()}`,
      {
        method: "GET",
        bearerToken: token,
      },
    );

    if (!res.ok) {
      return emptyResult;
    }

    return {
      requests: Array.isArray(res.data.requests) ? res.data.requests : [],
      totalCount: Number(res.data.totalCount ?? 0),
      page: Number(res.data.page ?? page),
      pageSize: Number(res.data.pageSize ?? pageSize),
      totalPages: Math.max(1, Number(res.data.totalPages ?? 1)),
      statusCounts: { ...defaultCounts, ...(res.data.statusCounts ?? {}) },
    };
  }

  if (!isSupabaseConfigured()) {
    return emptyResult;
  }

  try {
    const user = await getCurrentAuthUser();
    if (!user) {
      return emptyResult;
    }

    const page = Math.max(1, options?.page ?? 1);
    const pageSize = Math.max(1, Math.min(options?.pageSize ?? 10, 50));
    const effectiveStatus = options?.status ?? "all";
    const effectiveGroup: RequestFilterGroup = options?.group ?? "all";

    const supabase = await createSupabaseServerClient();

    // 1. Fetch exact per-status counts & paginated slice in parallel
    let query = getServiceRequestsTable(supabase)
      .select("*", { count: "exact" })
      .eq("customer_id", user.id)
      .order("created_at", { ascending: false });

    if (effectiveStatus === "rejected") {
      query = query.in("status", ["rejected", "declined"]);
    } else if (effectiveStatus !== "all") {
      query = query.eq("status", effectiveStatus);
    } else if (effectiveGroup === "active") {
      query = query.in("status", [
        "pending",
        "accepted",
        "in_progress",
        "delivered",
        "revision_requested",
      ]);
    } else if (effectiveGroup === "action_required") {
      query = query.in("status", ["accepted", "delivered"]);
    } else if (effectiveGroup === "closed") {
      query = query.in("status", [
        "completed",
        "rejected",
        "declined",
        "cancelled",
      ]);
    }

    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    const [statusCounts, sliceRes] = await Promise.all([
      fetchRequestStatusCounts(supabase, "customer_id", user.id),
      query.range(from, to),
    ]);

    const { data, count, error } = sliceRes;

    if (error || !data) {
      return {
        ...emptyResult,
        statusCounts,
      };
    }

    const totalCount = count ?? statusCounts[effectiveStatus] ?? 0;
    const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
    const requests = await enrichServiceRequests(
      supabase,
      data as RawServiceRequestRow[],
    );

    return {
      requests,
      totalCount,
      page,
      pageSize,
      totalPages,
      statusCounts,
    };
  } catch {
    return emptyResult;
  }
}

/**
 * Fetches recent service requests submitted by the currently authenticated customer.
 * For full statistics across >50 requests, use `getPaginatedCustomerRequests` and
 * read its exact `statusCounts`.
 */
export async function getCustomerRequests(
  statusFilter?: RequestStatus | "all",
  limit: number = 50,
): Promise<ServiceRequest[]> {
  const result = await getPaginatedCustomerRequests({
    status: statusFilter,
    page: 1,
    pageSize: Math.max(1, Math.min(limit, 50)),
  });
  return result.requests;
}

/**
 * Fetches paginated incoming service requests assigned to the currently authenticated provider,
 * including exact per-status counts from PostgreSQL.
 */
export async function getPaginatedProviderRequests(
  options?: GetProviderRequestsOptions,
): Promise<PaginatedProviderRequestsResult> {
  const defaultCounts: Record<RequestStatus | "all", number> = {
    all: 0,
    pending: 0,
    accepted: 0,
    in_progress: 0,
    delivered: 0,
    revision_requested: 0,
    completed: 0,
    rejected: 0,
    cancelled: 0,
  };

  const emptyResult: PaginatedProviderRequestsResult = {
    hasProviderProfile: false,
    providerId: null,
    requests: [],
    totalCount: 0,
    page: 1,
    pageSize: 10,
    totalPages: 1,
    statusCounts: defaultCounts,
  };

  if (isLaravelRequestsAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return emptyResult;
    }

    const page = Math.max(1, options?.page ?? 1);
    const pageSize = Math.max(1, Math.min(options?.pageSize ?? 10, 50));
    const params = new URLSearchParams({
      role: "provider",
      status: options?.status ?? "all",
      page: String(page),
      pageSize: String(pageSize),
    });

    const res = await laravelFetch<PaginatedProviderRequestsResult>(
      `/api/v1/requests?${params.toString()}`,
      {
        method: "GET",
        bearerToken: token,
      },
    );

    if (!res.ok) {
      return emptyResult;
    }

    return {
      hasProviderProfile: Boolean(res.data.hasProviderProfile),
      providerId: res.data.providerId ?? null,
      requests: Array.isArray(res.data.requests) ? res.data.requests : [],
      totalCount: Number(res.data.totalCount ?? 0),
      page: Number(res.data.page ?? page),
      pageSize: Number(res.data.pageSize ?? pageSize),
      totalPages: Math.max(1, Number(res.data.totalPages ?? 1)),
      statusCounts: { ...defaultCounts, ...(res.data.statusCounts ?? {}) },
    };
  }

  if (!isSupabaseConfigured()) {
    return emptyResult;
  }

  try {
    const [authContext, supabase] = await Promise.all([
      getAuthenticatedAccountContext(),
      createSupabaseServerClient(),
    ]);

    let userId = authContext?.userId ?? null;
    let providerProfileId = authContext?.providerProfile?.id ?? null;
    const knownPublicAvatars = new Map<string, string | null>();
    if (authContext?.userId && authContext.profile) {
      knownPublicAvatars.set(
        authContext.userId,
        authContext.profile.avatar_url ?? null,
      );
    }

    if (!authContext) {
      const user = await getCurrentAuthUser();
      if (!user) {
        return emptyResult;
      }
      userId = user.id;
      const { data: fallbackProvider } = await supabase
        .from("provider_profiles")
        .select("id")
        .eq("user_id", user.id)
        .maybeSingle<{ id: string }>();
      providerProfileId = fallbackProvider?.id ?? null;
    }

    if (!userId || !providerProfileId) {
      return emptyResult;
    }

    const providerProfile = { id: providerProfileId };

    const page = Math.max(1, options?.page ?? 1);
    const pageSize = Math.max(1, Math.min(options?.pageSize ?? 10, 50));
    const effectiveStatus = options?.status ?? "all";

    // 1. Fetch exact per-status counts & paginated slice in parallel
    let query = getServiceRequestsTable(supabase)
      .select("*", { count: "exact" })
      .eq("provider_id", providerProfile.id)
      .order("created_at", { ascending: false });

    if (effectiveStatus === "rejected") {
      query = query.in("status", ["rejected", "declined"]);
    } else if (effectiveStatus !== "all") {
      query = query.eq("status", effectiveStatus);
    }

    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    const [statusCounts, sliceRes] = await Promise.all([
      fetchRequestStatusCounts(supabase, "provider_id", providerProfile.id),
      query.range(from, to),
    ]);

    const { data, count, error } = sliceRes;

    if (error || !data) {
      return {
        ...emptyResult,
        hasProviderProfile: true,
        providerId: providerProfile.id,
        statusCounts,
      };
    }

    const totalCount = count ?? statusCounts[effectiveStatus] ?? 0;
    const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
    const requests = await enrichServiceRequests(
      supabase,
      data as RawServiceRequestRow[],
      { knownPublicAvatars },
    );

    return {
      hasProviderProfile: true,
      providerId: providerProfile.id,
      requests,
      totalCount,
      page,
      pageSize,
      totalPages,
      statusCounts,
    };
  } catch {
    return emptyResult;
  }
}

/**
 * Fetches recent incoming service requests assigned to the currently authenticated provider.
 * For full statistics across >50 requests, use `getPaginatedProviderRequests` and
 * read its exact `statusCounts`.
 */
export async function getProviderRequests(
  statusFilter?: RequestStatus | "all",
  limit: number = 50,
): Promise<{
  hasProviderProfile: boolean;
  providerId: string | null;
  requests: ServiceRequest[];
}> {
  const result = await getPaginatedProviderRequests({
    status: statusFilter,
    page: 1,
    pageSize: Math.max(1, Math.min(limit, 50)),
  });
  return {
    hasProviderProfile: result.hasProviderProfile,
    providerId: result.providerId,
    requests: result.requests,
  };
}

/**
 * Fetches a single service request by ID for the authenticated customer,
 * enforcing strict customer ownership (`customer_id === user.id`).
 */
export async function getCustomerRequestById(
  requestId: string,
): Promise<ServiceRequest | null> {
  if (!requestId) {
    return null;
  }

  if (isLaravelRequestsAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return null;
    }
    const res = await laravelFetch<{ request: ServiceRequest }>(
      `/api/v1/requests/${encodeURIComponent(requestId.trim())}?role=customer`,
      {
        method: "GET",
        bearerToken: token,
      },
    );
    if (!res.ok || !res.data?.request) {
      return null;
    }
    return {
      ...res.data.request,
      deliveries_data: res.data.request.deliveries_data ?? null,
      disputes_data: res.data.request.disputes_data ?? null,
      deadline_data: res.data.request.deadline_data ?? null,
      chat_data: res.data.request.chat_data ?? null,
    };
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
    const { data: row, error } = await getServiceRequestsTable(supabase)
      .select("*")
      .eq("id", requestId)
      .eq("customer_id", user.id)
      .maybeSingle();

    if (error || !row) {
      return null;
    }

    const typedRow = row as RawServiceRequestRow;
    const [
      enrichedList,
      history,
      paymentCoordination,
      deliveriesData,
      disputesData,
      deadlineData,
      chatData,
      review,
    ] = await Promise.all([
      enrichServiceRequests(supabase, [typedRow], {
        includeCounterpartContact: true,
      }),
      fetchRequestHistory(supabase, typedRow.id, typedRow.customer_id),
      getRequestPaymentCoordinationData(typedRow.id),
      getRequestDeliveriesData(typedRow.id),
      getRequestDisputesData(typedRow.id),
      getRequestDeadlineData(typedRow.id),
      getOrderChatInitialData(typedRow.id),
      fetchRequestReview(supabase, typedRow.id),
    ]);

    const enriched = enrichedList[0];
    if (!enriched) {
      return null;
    }

    return {
      ...enriched,
      status_history: history,
      payment_coordination: paymentCoordination,
      deliveries_data: deliveriesData,
      disputes_data: disputesData,
      deadline_data: deadlineData,
      chat_data: chatData,
      review,
    };
  } catch {
    return null;
  }
}

/**
 * Fetches a single service request by ID for the authenticated provider,
 * enforcing strict provider assignment (`provider_id === providerProfile.id`).
 */
export async function getProviderRequestById(
  requestId: string,
): Promise<ServiceRequest | null> {
  if (!requestId) {
    return null;
  }

  if (isLaravelRequestsAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return null;
    }
    const res = await laravelFetch<{ request: ServiceRequest }>(
      `/api/v1/requests/${encodeURIComponent(requestId.trim())}?role=provider`,
      {
        method: "GET",
        bearerToken: token,
      },
    );
    if (!res.ok || !res.data?.request) {
      return null;
    }
    return {
      ...res.data.request,
      deliveries_data: res.data.request.deliveries_data ?? null,
      disputes_data: res.data.request.disputes_data ?? null,
      deadline_data: res.data.request.deadline_data ?? null,
      chat_data: res.data.request.chat_data ?? null,
    };
  }

  if (!isSupabaseConfigured()) {
    return null;
  }

  try {
    const [authContext, supabase] = await Promise.all([
      getAuthenticatedAccountContext(),
      createSupabaseServerClient(),
    ]);

    let providerProfileId = authContext?.providerProfile?.id ?? null;
    const knownPublicAvatars = new Map<string, string | null>();
    if (authContext?.userId && authContext.profile) {
      knownPublicAvatars.set(
        authContext.userId,
        authContext.profile.avatar_url ?? null,
      );
    }

    if (!authContext) {
      const user = await getCurrentAuthUser();
      if (!user) {
        return null;
      }
      const { data: fallbackProvider } = await supabase
        .from("provider_profiles")
        .select("id")
        .eq("user_id", user.id)
        .maybeSingle<{ id: string }>();
      providerProfileId = fallbackProvider?.id ?? null;
    }

    if (!providerProfileId) {
      return null;
    }

    const { data: row, error } = await getServiceRequestsTable(supabase)
      .select("*")
      .eq("id", requestId)
      .eq("provider_id", providerProfileId)
      .maybeSingle();

    if (error || !row) {
      return null;
    }

    const typedRow = row as RawServiceRequestRow;
    const [
      enrichedList,
      history,
      paymentCoordination,
      deliveriesData,
      disputesData,
      deadlineData,
      chatData,
      review,
    ] = await Promise.all([
      enrichServiceRequests(supabase, [typedRow], {
        includeCounterpartContact: true,
        knownPublicAvatars,
      }),
      fetchRequestHistory(supabase, typedRow.id, typedRow.customer_id),
      getRequestPaymentCoordinationData(typedRow.id),
      getRequestDeliveriesData(typedRow.id),
      getRequestDisputesData(typedRow.id),
      getRequestDeadlineData(typedRow.id),
      getOrderChatInitialData(typedRow.id),
      fetchRequestReview(supabase, typedRow.id),
    ]);

    const enriched = enrichedList[0];
    if (!enriched) {
      return null;
    }

    return {
      ...enriched,
      status_history: history,
      payment_coordination: paymentCoordination,
      deliveries_data: deliveriesData,
      disputes_data: disputesData,
      deadline_data: deadlineData,
      chat_data: chatData,
      review,
    };
  } catch {
    return null;
  }
}
