"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import {
  getCurrentAuthUser,
  resolveActiveMutationUser,
} from "@/features/authentication";
import { getRequestPaymentCoordinationData } from "@/features/payments/actions/payment-receipt-actions";
import type {
  OverallRequestPaymentStatus,
  PaymentReceiptStatus,
} from "@/features/payments/types";
import { deriveOverallPaymentStatus } from "@/features/payments/utils";
import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import { isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { createSupabaseServerClient } from "@/lib/supabase";
import type {
  ActionResult,
  Locale,
  ProfileRow,
  ProviderProfileRow,
  ServiceRow,
} from "@/types";
import {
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
  REQUEST_ERROR_CODES,
  type ServiceRequestFormValues,
} from "../lib/request-validation";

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
}

interface RawStatusHistoryRow {
  id: string;
  request_id: string;
  previous_status: string | null;
  new_status: string;
  changed_by: string;
  created_at: string;
}

// Helper to access `service_requests` table dynamically
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getServiceRequestsTable(supabase: any) {
  return supabase.from("service_requests");
}

// Helper to access `request_status_history` table dynamically
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getStatusHistoryTable(supabase: any) {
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
  revalidatePath(`/ar${ROUTES.customer.root}`);
  revalidatePath(`/en${ROUTES.customer.root}`);
  revalidatePath(`/ar${ROUTES.customer.requests}`);
  revalidatePath(`/en${ROUTES.customer.requests}`);
  revalidatePath("/ar/customer/requests");
  revalidatePath("/en/customer/requests");
  revalidatePath(`/ar${ROUTES.provider.root}`);
  revalidatePath(`/en${ROUTES.provider.root}`);
  revalidatePath(`/ar${ROUTES.provider.requests}`);
  revalidatePath(`/en${ROUTES.provider.requests}`);
  revalidatePath("/ar/provider/requests");
  revalidatePath("/en/provider/requests");

  if (requestId) {
    revalidatePath(`/ar/customer/requests/${requestId}`);
    revalidatePath(`/en/customer/requests/${requestId}`);
    revalidatePath(`/ar/provider/requests/${requestId}`);
    revalidatePath(`/en/provider/requests/${requestId}`);
  }
}

/**
 * Enriches a list of raw service_request rows with their related service,
 * provider, and customer summaries.
 */
async function enrichServiceRequests(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  rows: RawServiceRequestRow[],
): Promise<ServiceRequest[]> {
  if (rows.length === 0) {
    return [];
  }

  const requestIds = rows.map((r) => r.id);
  const serviceIds = Array.from(new Set(rows.map((r) => r.service_id)));
  const providerIds = Array.from(new Set(rows.map((r) => r.provider_id)));
  const customerIds = Array.from(new Set(rows.map((r) => r.customer_id)));

  const [servicesRes, providersRes, customersRes, receiptsRes] = await Promise.all([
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
      .from("profiles")
      .select(
        "id, full_name, avatar_url, city, area, phone, contact_email, is_phone_visible, is_email_visible",
      )
      .in("id", customerIds),
    supabase
      .from("payment_receipts")
      .select("request_id, status, created_at")
      .in("request_id", requestIds),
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

  // Also fetch provider user avatars from `profiles`
  const providerUserIds = Array.from(
    new Set(
      ((providersRes.data ?? []) as Array<{ user_id: string }>).map(
        (p) => p.user_id,
      ),
    ),
  );
  const providerUserContactMap = new Map<
    string,
    {
      avatar_url: string | null;
      phone: string | null;
      contact_email: string | null;
      is_phone_visible: boolean;
      is_email_visible: boolean;
    }
  >();
  if (providerUserIds.length > 0) {
    const { data: providerUserProfiles } = await supabase
      .from("profiles")
      .select(
        "id, avatar_url, phone, contact_email, is_phone_visible, is_email_visible",
      )
      .in("id", providerUserIds);
    for (const p of (providerUserProfiles ?? []) as Array<
      Pick<
        ProfileRow,
        | "id"
        | "avatar_url"
        | "phone"
        | "contact_email"
        | "is_phone_visible"
        | "is_email_visible"
      >
    >) {
      const isPhoneVisible = Boolean(p.is_phone_visible);
      const isEmailVisible = Boolean(p.is_email_visible);
      providerUserContactMap.set(p.id, {
        avatar_url: p.avatar_url,
        phone: isPhoneVisible ? p.phone : null,
        contact_email: isEmailVisible ? p.contact_email : null,
        is_phone_visible: isPhoneVisible,
        is_email_visible: isEmailVisible,
      });
    }
  }

  const providerMap = new Map<string, ServiceRequestProviderSummary>();
  for (const p of (providersRes.data ?? []) as Array<
    Pick<
      ProviderProfileRow,
      "id" | "slug" | "display_name" | "headline_ar" | "headline_en" | "user_id"
    >
  >) {
    const userContact = providerUserContactMap.get(p.user_id);
    providerMap.set(p.id, {
      id: p.id,
      slug: p.slug,
      display_name: p.display_name,
      headline_ar: p.headline_ar,
      headline_en: p.headline_en,
      avatar_url: userContact?.avatar_url ?? null,
      phone: userContact?.phone ?? null,
      contact_email: userContact?.contact_email ?? null,
      is_phone_visible: userContact?.is_phone_visible ?? false,
      is_email_visible: userContact?.is_email_visible ?? false,
    });
  }

  const customerMap = new Map<string, ServiceRequestCustomerSummary>();
  for (const c of (customersRes.data ?? []) as Array<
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
  >) {
    const isPhoneVisible = Boolean(c.is_phone_visible);
    const isEmailVisible = Boolean(c.is_email_visible);
    customerMap.set(c.id, {
      id: c.id,
      full_name: c.full_name,
      avatar_url: c.avatar_url,
      city: c.city,
      area: c.area,
      phone: isPhoneVisible ? c.phone : null,
      contact_email: isEmailVisible ? c.contact_email : null,
      is_phone_visible: isPhoneVisible,
      is_email_visible: isEmailVisible,
    });
  }

  return rows.map((row) => {
    const paymentStatus: OverallRequestPaymentStatus =
      deriveOverallPaymentStatus(receiptsByRequestId.get(row.id) ?? []);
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
      service: serviceMap.get(row.service_id) ?? null,
      provider: providerMap.get(row.provider_id) ?? null,
      customer: customerMap.get(row.customer_id) ?? null,
      payment_status: paymentStatus,
    };
  });
}

/**
 * Fetches and enriches the status history timeline for a given request.
 */
async function fetchRequestHistory(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  requestId: string,
  customerId: string,
): Promise<RequestStatusHistoryItem[]> {
  try {
    const { data: historyRows, error } = await getStatusHistoryTable(supabase)
      .select("id, request_id, previous_status, new_status, changed_by, created_at")
      .eq("request_id", requestId)
      .order("created_at", { ascending: true });

    if (error || !historyRows) {
      return [];
    }

    const typedRows = historyRows as RawStatusHistoryRow[];
    const actorIds = Array.from(new Set(typedRows.map((h) => h.changed_by)));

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

    return typedRows.map((row) => {
      const actorProfile = actorMap.get(row.changed_by);
      return {
        id: row.id,
        request_id: row.request_id,
        previous_status: row.previous_status
          ? normalizeRequestStatus(row.previous_status)
          : null,
        new_status: normalizeRequestStatus(row.new_status),
        changed_by: row.changed_by,
        created_at: row.created_at,
        actor: {
          id: row.changed_by,
          full_name: actorProfile?.full_name ?? null,
          avatar_url: actorProfile?.avatar_url ?? null,
          role: row.changed_by === customerId ? "customer" : "provider",
        },
      };
    });
  } catch {
    return [];
  }
}

/**
 * Fetches the verified review linked to a completed service request, if submitted.
 */
async function fetchRequestReview(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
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
      customer: reviewerProfile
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

  // Ensure the target provider's account is active (not suspended)
  const { data: providerOwnerProfile } = await supabase
    .from("profiles")
    .select("is_active")
    .eq("id", provider.user_id)
    .maybeSingle<Pick<ProfileRow, "is_active">>();

  if (providerOwnerProfile && !providerOwnerProfile.is_active) {
    return {
      success: false,
      error: {
        code: REQUEST_ERROR_CODES.PROVIDER_NOT_FOUND,
        message: tReq("feedback.serviceUnavailableError"),
      },
    };
  }

  // 2. Validate Service
  const { data: service, error: serviceError } = await supabase
    .from("services")
    .select(
      "id, slug, title_ar, title_en, pricing_model, price_amount, currency_code, pricing_unit, is_active, provider_id",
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
        | "is_active"
        | "provider_id"
      >
    >();

  if (
    serviceError ||
    !service ||
    !service.is_active ||
    service.provider_id !== provider.id
  ) {
    return {
      success: false,
      error: {
        code: REQUEST_ERROR_CODES.SERVICE_NOT_FOUND,
        message: tReq("feedback.serviceUnavailableError"),
      },
    };
  }

  // 3. Prevent accidental duplicate submissions (within 2 minutes)
  const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000).toISOString();
  const { data: recentDuplicate } = await getServiceRequestsTable(supabase)
    .select("id")
    .eq("customer_id", user.id)
    .eq("service_id", values.service_id)
    .eq("status", "pending")
    .gte("created_at", twoMinutesAgo)
    .maybeSingle();

  if (recentDuplicate) {
    return {
      success: false,
      error: {
        code: REQUEST_ERROR_CODES.DUPLICATE_SUBMISSION,
        message: tReq("feedback.duplicateRequestError"),
      },
    };
  }

  // 4. Insert request with initial status 'pending'
  const { data: createdRow, error: insertError } = await getServiceRequestsTable(
    supabase,
  )
    .insert({
      customer_id: user.id,
      provider_id: provider.id,
      service_id: service.id,
      description: values.description,
      delivery_type: values.delivery_type,
      location: values.location,
      status: "pending",
    })
    .select("*")
    .single();

  if (insertError || !createdRow) {
    return {
      success: false,
      error: {
        code: REQUEST_ERROR_CODES.SAVE_FAILED,
        message: insertError?.message ?? tReq("feedback.genericError"),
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
    delivery_type: createdRow.delivery_type,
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

/**
 * Query helper to prepare the request form page data.
 */
export async function getServiceRequestInitData(
  serviceId: string,
  userId: string,
) {
  try {
    const supabase = await createSupabaseServerClient();

    const [serviceRes, profileRes] = await Promise.all([
      supabase
        .from("services")
        .select(
          "id, slug, title_ar, title_en, description_ar, description_en, pricing_model, price_amount, currency_code, pricing_unit, delivery_type, city, area, cover_image_url, is_active, provider_id",
        )
        .eq("id", serviceId)
        .maybeSingle<ServiceRow>(),
      supabase
        .from("profiles")
        .select("id, full_name, avatar_url, city, area, phone")
        .eq("id", userId)
        .maybeSingle<ProfileRow>(),
    ]);

    const service = serviceRes.data;
    if (!service || !service.is_active) {
      return null;
    }

    const { data: provider } = await supabase
      .from("provider_profiles")
      .select(
        "id, slug, display_name, headline_ar, headline_en, user_id, is_available",
      )
      .eq("id", service.provider_id)
      .maybeSingle<ProviderProfileRow>();

    if (!provider) {
      return null;
    }

    return {
      service,
      provider,
      customerProfile: profileRes.data ?? null,
    };
  } catch {
    return null;
  }
}

/**
 * Fetches all service requests submitted by the currently authenticated customer.
 */
export async function getCustomerRequests(
  statusFilter?: RequestStatus | "all",
): Promise<ServiceRequest[]> {
  if (!isSupabaseConfigured()) {
    return [];
  }

  try {
    const user = await getCurrentAuthUser();
    if (!user) {
      return [];
    }

    const supabase = await createSupabaseServerClient();
    let query = getServiceRequestsTable(supabase)
      .select("*")
      .eq("customer_id", user.id)
      .order("created_at", { ascending: false });

    if (statusFilter && statusFilter !== "all") {
      query = query.eq("status", statusFilter);
    }

    const { data, error } = await query;
    if (error || !data) {
      return [];
    }

    return await enrichServiceRequests(supabase, data as RawServiceRequestRow[]);
  } catch {
    return [];
  }
}

/**
 * Fetches all incoming service requests assigned to the currently authenticated provider.
 */
export async function getProviderRequests(
  statusFilter?: RequestStatus | "all",
): Promise<{
  hasProviderProfile: boolean;
  providerId: string | null;
  requests: ServiceRequest[];
}> {
  if (!isSupabaseConfigured()) {
    return { hasProviderProfile: false, providerId: null, requests: [] };
  }

  try {
    const user = await getCurrentAuthUser();
    if (!user) {
      return { hasProviderProfile: false, providerId: null, requests: [] };
    }

    const supabase = await createSupabaseServerClient();
    const { data: providerProfile } = await supabase
      .from("provider_profiles")
      .select("id")
      .eq("user_id", user.id)
      .maybeSingle<{ id: string }>();

    if (!providerProfile) {
      return { hasProviderProfile: false, providerId: null, requests: [] };
    }

    let query = getServiceRequestsTable(supabase)
      .select("*")
      .eq("provider_id", providerProfile.id)
      .order("created_at", { ascending: false });

    if (statusFilter && statusFilter !== "all") {
      query = query.eq("status", statusFilter);
    }

    const { data, error } = await query;
    if (error || !data) {
      return {
        hasProviderProfile: true,
        providerId: providerProfile.id,
        requests: [],
      };
    }

    const requests = await enrichServiceRequests(
      supabase,
      data as RawServiceRequestRow[],
    );

    return {
      hasProviderProfile: true,
      providerId: providerProfile.id,
      requests,
    };
  } catch {
    return { hasProviderProfile: false, providerId: null, requests: [] };
  }
}

/**
 * Fetches a single service request by ID for the authenticated customer,
 * enforcing strict customer ownership (`customer_id === user.id`).
 */
export async function getCustomerRequestById(
  requestId: string,
): Promise<ServiceRequest | null> {
  if (!isSupabaseConfigured() || !requestId) {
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
    const [enrichedList, history, paymentCoordination, review] =
      await Promise.all([
        enrichServiceRequests(supabase, [typedRow]),
        fetchRequestHistory(supabase, typedRow.id, typedRow.customer_id),
        getRequestPaymentCoordinationData(typedRow.id),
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
  if (!isSupabaseConfigured() || !requestId) {
    return null;
  }

  try {
    const user = await getCurrentAuthUser();
    if (!user) {
      return null;
    }

    const supabase = await createSupabaseServerClient();
    const { data: providerProfile } = await supabase
      .from("provider_profiles")
      .select("id")
      .eq("user_id", user.id)
      .maybeSingle<{ id: string }>();

    if (!providerProfile) {
      return null;
    }

    const { data: row, error } = await getServiceRequestsTable(supabase)
      .select("*")
      .eq("id", requestId)
      .eq("provider_id", providerProfile.id)
      .maybeSingle();

    if (error || !row) {
      return null;
    }

    const typedRow = row as RawServiceRequestRow;
    const [enrichedList, history, paymentCoordination, review] =
      await Promise.all([
        enrichServiceRequests(supabase, [typedRow]),
        fetchRequestHistory(supabase, typedRow.id, typedRow.customer_id),
        getRequestPaymentCoordinationData(typedRow.id),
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
      review,
    };
  } catch {
    return null;
  }
}
