"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import { resolveActiveMutationUser } from "@/features/authentication";
import { notifyRequestStatusChangedAction } from "@/features/notifications/actions/notification-actions";
import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import { isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { createSupabaseServerClient } from "@/lib/supabase";
import type { ActionResult, Locale } from "@/types";
import {
  ALL_REQUEST_STATUSES,
  canTransitionRequestStatus,
  normalizeRequestStatus,
  type RequestActorRole,
  type RequestStatus,
  type RequestStatusHistoryItem,
  type UpdateRequestStatusInput,
} from "@/types/request-status";
import type {
  ServiceRequest,
  ServiceRequestDeliveryType,
} from "@/types/service-request";
import { REQUEST_ERROR_CODES } from "../lib/request-validation";
import {
  getCustomerRequestById,
  getProviderRequestById,
} from "./request-actions";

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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getServiceRequestsTable(supabase: any) {
  return supabase.from("service_requests");
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getStatusHistoryTable(supabase: any) {
  return supabase.from("request_status_history");
}

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

function revalidateStatusRoutes(requestId: string): void {
  revalidatePath(`/ar${ROUTES.customer.root}`);
  revalidatePath(`/en${ROUTES.customer.root}`);
  revalidatePath(`/ar${ROUTES.customer.requests}`);
  revalidatePath(`/en${ROUTES.customer.requests}`);
  revalidatePath("/ar/customer/requests");
  revalidatePath("/en/customer/requests");
  revalidatePath(`/ar/customer/requests/${requestId}`);
  revalidatePath(`/en/customer/requests/${requestId}`);

  revalidatePath(`/ar${ROUTES.provider.root}`);
  revalidatePath(`/en${ROUTES.provider.root}`);
  revalidatePath(`/ar${ROUTES.provider.requests}`);
  revalidatePath(`/en${ROUTES.provider.requests}`);
  revalidatePath("/ar/provider/requests");
  revalidatePath("/en/provider/requests");
  revalidatePath(`/ar/provider/requests/${requestId}`);
  revalidatePath(`/en/provider/requests/${requestId}`);
}

/**
 * Core Server Action to validate and execute a status transition on a service request,
 * recording the transition in `request_status_history`.
 */
export async function updateRequestStatusAction(
  input: UpdateRequestStatusInput,
  localeInput?: Locale,
  expectedRole?: RequestActorRole,
): Promise<ActionResult<ServiceRequest>> {
  const locale = resolveSafeLocale(localeInput);
  const tReq = await getTranslations({ locale, namespace: "Requests" });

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

  const requestId = input.request_id?.trim();
  const targetStatus = input.new_status;

  if (
    !requestId ||
    !targetStatus ||
    !(ALL_REQUEST_STATUSES as readonly string[]).includes(targetStatus)
  ) {
    return {
      success: false,
      error: {
        code: REQUEST_ERROR_CODES.VALIDATION_ERROR,
        message: tReq("feedback.invalidTransitionError"),
      },
    };
  }

  const supabase = await createSupabaseServerClient();

  // 1. Fetch existing request
  const { data: rawRequest, error: fetchError } = await getServiceRequestsTable(
    supabase,
  )
    .select("*")
    .eq("id", requestId)
    .maybeSingle();

  if (fetchError || !rawRequest) {
    return {
      success: false,
      error: {
        code: "REQUEST_NOT_FOUND",
        message: tReq("feedback.notFoundError"),
      },
    };
  }

  const existingRequest = rawRequest as RawServiceRequestRow;

  // 2. Verify authorization and resolve actor role
  const isCustomer = existingRequest.customer_id === user.id;

  const { data: providerProfile } = await supabase
    .from("provider_profiles")
    .select("id, user_id")
    .eq("id", existingRequest.provider_id)
    .maybeSingle<{ id: string; user_id: string }>();

  const isAssignedProvider =
    Boolean(providerProfile) && providerProfile?.user_id === user.id;

  if (!isCustomer && !isAssignedProvider) {
    return {
      success: false,
      error: {
        code: REQUEST_ERROR_CODES.UNAUTHORIZED,
        message: tReq("feedback.notFoundError"),
      },
    };
  }

  let actorRole: RequestActorRole;
  if (expectedRole) {
    if (expectedRole === "customer" && !isCustomer) {
      return {
        success: false,
        error: {
          code: REQUEST_ERROR_CODES.UNAUTHORIZED,
          message: tReq("feedback.notFoundError"),
        },
      };
    }
    if (expectedRole === "provider" && !isAssignedProvider) {
      return {
        success: false,
        error: {
          code: REQUEST_ERROR_CODES.UNAUTHORIZED,
          message: tReq("feedback.notFoundError"),
        },
      };
    }
    actorRole = expectedRole;
  } else {
    actorRole = isAssignedProvider ? "provider" : "customer";
  }

  // 3. Validate status transition server-side
  const currentStatus = normalizeRequestStatus(existingRequest.status);
  if (!canTransitionRequestStatus(currentStatus, targetStatus, actorRole)) {
    return {
      success: false,
      error: {
        code: "REQUEST_INVALID_STATUS_TRANSITION",
        message: tReq("feedback.invalidTransitionError"),
      },
    };
  }

  // 4. Perform optimistic status update
  const { data: updatedRow, error: updateError } = await getServiceRequestsTable(
    supabase,
  )
    .update({
      status: targetStatus,
      updated_at: new Date().toISOString(),
    })
    .eq("id", existingRequest.id)
    .eq("status", existingRequest.status)
    .select("*")
    .maybeSingle();

  if (updateError || !updatedRow) {
    return {
      success: false,
      error: {
        code: REQUEST_ERROR_CODES.SAVE_FAILED,
        message: updateError?.message ?? tReq("feedback.genericError"),
      },
    };
  }

  // 5. Record status history if not already inserted by the database trigger
  try {
    const twoSecondsAgo = new Date(Date.now() - 2500).toISOString();
    const { data: recentHistory } = await getStatusHistoryTable(supabase)
      .select("id")
      .eq("request_id", existingRequest.id)
      .eq("new_status", targetStatus)
      .gte("created_at", twoSecondsAgo)
      .maybeSingle();

    if (!recentHistory) {
      await getStatusHistoryTable(supabase).insert({
        request_id: existingRequest.id,
        previous_status: currentStatus,
        new_status: targetStatus,
        changed_by: user.id,
      });
    }
  } catch {
    // Non-fatal if DB trigger already recorded the audit row
  }

  // 6. Create deduplicated in-app notification for the counterparty
  try {
    await notifyRequestStatusChangedAction({
      requestId: existingRequest.id,
      newStatus: targetStatus,
      customerId: existingRequest.customer_id,
      providerProfileId: existingRequest.provider_id,
      serviceId: existingRequest.service_id,
      locale,
    });
  } catch {
    // Non-fatal if notification creation is handled by DB trigger
  }

  revalidateStatusRoutes(existingRequest.id);

  // 6. Return enriched request with updated status and timeline
  const enriched =
    actorRole === "customer"
      ? await getCustomerRequestById(existingRequest.id)
      : await getProviderRequestById(existingRequest.id);

  const typedUpdated = updatedRow as RawServiceRequestRow;

  return {
    success: true,
    data: enriched ?? {
      id: typedUpdated.id,
      customer_id: typedUpdated.customer_id,
      provider_id: typedUpdated.provider_id,
      service_id: typedUpdated.service_id,
      description: typedUpdated.description,
      location: typedUpdated.location,
      delivery_type: typedUpdated.delivery_type,
      status: normalizeRequestStatus(typedUpdated.status),
      created_at: typedUpdated.created_at,
      updated_at: typedUpdated.updated_at,
    },
  };
}

/**
 * Customer Action: Cancel a pending service request (`pending` -> `cancelled`).
 */
export async function cancelCustomerRequestAction(
  requestId: string,
  localeInput?: Locale,
): Promise<ActionResult<ServiceRequest>> {
  return updateRequestStatusAction(
    { request_id: requestId, new_status: "cancelled" },
    localeInput,
    "customer",
  );
}

/**
 * Provider Action: Accept a pending incoming request (`pending` -> `accepted`).
 */
export async function acceptProviderRequestAction(
  requestId: string,
  localeInput?: Locale,
): Promise<ActionResult<ServiceRequest>> {
  return updateRequestStatusAction(
    { request_id: requestId, new_status: "accepted" },
    localeInput,
    "provider",
  );
}

/**
 * Provider Action: Reject a pending incoming request (`pending` -> `rejected`).
 */
export async function rejectProviderRequestAction(
  requestId: string,
  localeInput?: Locale,
): Promise<ActionResult<ServiceRequest>> {
  return updateRequestStatusAction(
    { request_id: requestId, new_status: "rejected" },
    localeInput,
    "provider",
  );
}

/**
 * Provider Action: Mark an accepted request as in-progress (`accepted` -> `in_progress`).
 */
export async function startProviderRequestProgressAction(
  requestId: string,
  localeInput?: Locale,
): Promise<ActionResult<ServiceRequest>> {
  return updateRequestStatusAction(
    { request_id: requestId, new_status: "in_progress" },
    localeInput,
    "provider",
  );
}

/**
 * Provider Action: Mark an eligible request as completed (`accepted` | `in_progress` -> `completed`).
 */
export async function completeProviderRequestAction(
  requestId: string,
  localeInput?: Locale,
): Promise<ActionResult<ServiceRequest>> {
  return updateRequestStatusAction(
    { request_id: requestId, new_status: "completed" },
    localeInput,
    "provider",
  );
}

/**
 * Fetches the status history timeline for a request, enforcing ownership authorization.
 */
export async function getRequestStatusHistoryAction(
  requestId: string,
  localeInput?: Locale,
): Promise<ActionResult<RequestStatusHistoryItem[]>> {
  const locale = resolveSafeLocale(localeInput);
  const tReq = await getTranslations({ locale, namespace: "Requests" });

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

  const supabase = await createSupabaseServerClient();

  const { data: rawRequest } = await getServiceRequestsTable(supabase)
    .select("id, customer_id, provider_id")
    .eq("id", requestId)
    .maybeSingle();

  if (!rawRequest) {
    return {
      success: false,
      error: {
        code: "REQUEST_NOT_FOUND",
        message: tReq("feedback.notFoundError"),
      },
    };
  }

  const reqRow = rawRequest as {
    id: string;
    customer_id: string;
    provider_id: string;
  };

  const isCustomer = reqRow.customer_id === user.id;
  let isProvider = false;
  if (!isCustomer) {
    const { data: pp } = await supabase
      .from("provider_profiles")
      .select("id")
      .eq("id", reqRow.provider_id)
      .eq("user_id", user.id)
      .maybeSingle();
    isProvider = Boolean(pp);
  }

  if (!isCustomer && !isProvider) {
    return {
      success: false,
      error: {
        code: REQUEST_ERROR_CODES.UNAUTHORIZED,
        message: tReq("feedback.notFoundError"),
      },
    };
  }

  const { data: historyRows, error } = await getStatusHistoryTable(supabase)
    .select("id, request_id, previous_status, new_status, changed_by, created_at")
    .eq("request_id", requestId)
    .order("created_at", { ascending: true });

  if (error || !historyRows) {
    return {
      success: true,
      data: [],
    };
  }

  const typedHistory = historyRows as RawStatusHistoryRow[];
  const actorIds = Array.from(new Set(typedHistory.map((h) => h.changed_by)));
  const actorMap = new Map<
    string,
    { id: string; full_name: string | null; avatar_url: string | null }
  >();

  if (actorIds.length > 0) {
    const { data: profiles } = await supabase
      .from("profiles")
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

  const items: RequestStatusHistoryItem[] = typedHistory.map((row) => {
    const actorProfile = actorMap.get(row.changed_by);
    return {
      id: row.id,
      request_id: row.request_id,
      previous_status: row.previous_status
        ? (normalizeRequestStatus(row.previous_status) as RequestStatus)
        : null,
      new_status: normalizeRequestStatus(row.new_status),
      changed_by: row.changed_by,
      created_at: row.created_at,
      actor: {
        id: row.changed_by,
        full_name: actorProfile?.full_name ?? null,
        avatar_url: actorProfile?.avatar_url ?? null,
        role: row.changed_by === reqRow.customer_id ? "customer" : "provider",
      },
    };
  });

  return {
    success: true,
    data: items,
  };
}
