"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getTranslations } from "next-intl/server";

import { resolveActiveMutationUser } from "@/features/authentication/queries";
import { hasValidActivePaymentMethod } from "@/features/payments/lib/payment-method-validation";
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
import type { ActionResult, Database, Locale } from "@/types";
import {
  ALL_REQUEST_STATUSES,
  canTransitionRequestStatus,
  normalizeRequestStatus,
  type RequestActorRole,
  type RequestStatusHistoryItem,
  type UpdateRequestStatusInput,
} from "@/types/request-status";
import type {
  ServiceRequest,
  ServiceRequestDeliveryType,
} from "@/types/service-request";
import { REQUEST_ERROR_CODES } from "../lib/request-validation";
import {
  isUndefinedColumnError,
  mapRawStatusHistoryRows,
  STATUS_HISTORY_EXTENDED_COLUMNS,
  STATUS_HISTORY_LEGACY_COLUMNS,
  type RawStatusHistoryRow,
} from "../lib/status-history-mapper";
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

function getServiceRequestsTable(supabase: SupabaseClient<Database>) {
  return supabase.from("service_requests");
}

function getStatusHistoryTable(supabase: SupabaseClient<Database>) {
  return supabase.from("request_status_history");
}

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

function revalidateStatusRoutes(requestId: string): void {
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

  revalidatePath("/ar/admin/dashboard");
  revalidatePath("/en/admin/dashboard");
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

    const actionMap: Record<string, string | null> = {
      accepted: "accept",
      rejected: "reject",
      cancelled: "cancel",
      in_progress: "start_execution",
      delivered: "deliver",
      revision_requested: "request_revision",
      completed: "complete",
    };
    const explicitAction = actionMap[targetStatus] ?? null;
    if (!explicitAction) {
      return {
        success: false,
        error: {
          code: "REQUEST_INVALID_STATUS_TRANSITION",
          message: tReq("feedback.invalidTransitionError"),
        },
      };
    }

    const res = await laravelFetch<{
      requestId: string;
      previousStatus: string;
      status: string;
    }>(`/api/v1/requests/${encodeURIComponent(requestId)}/transition`, {
      method: "POST",
      bearerToken: token,
      locale,
      body: { action: explicitAction },
    });

    if (!res.ok) {
      const code = res.error.code;
      const mappedCode =
        code === "NOT_FOUND"
          ? "REQUEST_NOT_FOUND"
          : code === "INVALID_STATUS_TRANSITION" || code === "TERMINAL_STATUS_LOCKED"
            ? "REQUEST_INVALID_STATUS_TRANSITION"
            : code === "UNAUTHORIZED" || res.status === 401
              ? REQUEST_ERROR_CODES.UNAUTHORIZED
              : code || REQUEST_ERROR_CODES.SAVE_FAILED;
      return {
        success: false,
        error: {
          code: mappedCode,
          message: res.error.message || tReq("feedback.invalidTransitionError"),
        },
      };
    }

    revalidateStatusRoutes(requestId);
    const preferCustomer =
      expectedRole === "customer" || explicitAction === "cancel";
    const enriched = preferCustomer
      ? await getCustomerRequestById(requestId)
      : await getProviderRequestById(requestId);

    if (!enriched) {
      return {
        success: false,
        error: {
          code: REQUEST_ERROR_CODES.SAVE_FAILED,
          message: tReq("feedback.genericError"),
        },
      };
    }

    return {
      success: true,
      data: enriched,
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

  // WP-01 Security Invariant: Direct table status updates are strictly restricted
  // to initial `pending` responses (`accepted`, `rejected`, `cancelled`).
  // All post-acceptance transitions MUST execute through atomic SECURITY DEFINER RPCs
  // (`start_service_request_execution`, `submit_request_delivery`,
  // `request_delivery_revision`, `confirm_request_delivery_and_complete`).
  if (
    currentStatus !== "pending" ||
    !["accepted", "rejected", "cancelled"].includes(targetStatus)
  ) {
    return {
      success: false,
      error: {
        code: "REQUEST_INVALID_STATUS_TRANSITION",
        message:
          targetStatus === "completed"
            ? tReq("feedback.onlyCustomerCanCompleteError")
            : tReq("feedback.invalidTransitionError"),
      },
    };
  }

  if (!canTransitionRequestStatus(currentStatus, targetStatus, actorRole)) {
    return {
      success: false,
      error: {
        code: "REQUEST_INVALID_STATUS_TRANSITION",
        message: tReq("feedback.invalidTransitionError"),
      },
    };
  }

  // WP06: Centralized user-scoped progressive enforcement guard before accepting new orders.
  // Ongoing fulfillment of already-accepted orders is never blocked here.
  if (
    actorRole === "provider" &&
    currentStatus === "pending" &&
    targetStatus === "accepted"
  ) {
    const acceptCap = await evaluateUserTrustCapabilityServer(
      user.id,
      "accept_order",
    );
    if (!acceptCap.allowed) {
      return {
        success: false,
        error: {
          code: "TRUST_RESTRICTION_ACTIVE",
          message:
            acceptCap.reasonVisible || tReq("feedback.invalidTransitionError"),
        },
      };
    }
  }

  // WP03: Accepting a paid remote request requires at least one valid, active
  // payment-receiving method configured by the provider.
  if (
    actorRole === "provider" &&
    currentStatus === "pending" &&
    targetStatus === "accepted" &&
    existingRequest.delivery_type === "remote"
  ) {
    const [servicePriceRes, methodsRes] = await Promise.all([
      supabase
        .from("services")
        .select("price_amount")
        .eq("id", existingRequest.service_id)
        .maybeSingle<{ price_amount: number | null }>(),
      supabase
        .from("provider_payment_methods")
        .select(
          "method_type, provider_name, beneficiary_name, account_identifier, is_active",
        )
        .eq("provider_id", existingRequest.provider_id)
        .eq("is_active", true),
    ]);

    const servicePrice = servicePriceRes.data?.price_amount ?? null;
    const isPaidService = servicePrice === null || Number(servicePrice) > 0;
    if (isPaidService && !hasValidActivePaymentMethod(methodsRes.data ?? [])) {
      return {
        success: false,
        error: {
          code: "REMOTE_PAYMENT_METHOD_REQUIRED",
          message: tReq("feedback.remotePaymentMethodRequiredError"),
        },
      };
    }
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
    if (updateError?.message?.includes("TRUST_RESTRICTION_BLOCKED")) {
      return {
        success: false,
        error: {
          code: "TRUST_RESTRICTION_ACTIVE",
          message: tReq("feedback.invalidTransitionError"),
        },
      };
    }
    if (updateError?.message?.includes("REMOTE_PAYMENT_METHOD_REQUIRED")) {
      return {
        success: false,
        error: {
          code: "REMOTE_PAYMENT_METHOD_REQUIRED",
          message: tReq("feedback.remotePaymentMethodRequiredError"),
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

  // Status history and counterparty notification are recorded atomically by
  // database triggers `trg_service_requests_record_history` and `trg_service_requests_notify`.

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
 * Provider Action: Start execution (`accepted -> in_progress` gated by approved
 * financial agreement + upfront/deposit payment) OR resume execution after a
 * customer revision request (`revision_requested -> in_progress`).
 * Executes strictly via atomic `start_service_request_execution` RPC.
 */
export async function startProviderRequestProgressAction(
  requestId: string,
  localeInput?: Locale,
): Promise<ActionResult<ServiceRequest>> {
  const locale = resolveSafeLocale(localeInput);
  const tReq = await getTranslations({ locale, namespace: "Requests" });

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

    const trimmedId = requestId?.trim();
    if (!trimmedId) {
      return {
        success: false,
        error: {
          code: REQUEST_ERROR_CODES.VALIDATION_ERROR,
          message: tReq("feedback.invalidTransitionError"),
        },
      };
    }

    const res = await laravelFetch<{
      requestId: string;
      status: string;
    }>(`/api/v1/requests/${encodeURIComponent(trimmedId)}/transition`, {
      method: "POST",
      bearerToken: token,
      locale,
      body: { action: "start_execution" },
    });

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code || "REQUEST_INVALID_STATUS_TRANSITION",
          message: res.error.message || tReq("feedback.invalidTransitionError"),
        },
      };
    }

    revalidateStatusRoutes(trimmedId);
    const enriched = await getProviderRequestById(trimmedId);
    if (!enriched) {
      return {
        success: false,
        error: {
          code: REQUEST_ERROR_CODES.SAVE_FAILED,
          message: tReq("feedback.genericError"),
        },
      };
    }

    return {
      success: true,
      data: enriched,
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

  const trimmedId = requestId?.trim();
  if (!trimmedId) {
    return {
      success: false,
      error: {
        code: REQUEST_ERROR_CODES.VALIDATION_ERROR,
        message: tReq("feedback.invalidTransitionError"),
      },
    };
  }

  const supabase = await createSupabaseServerClient();
  const { error: rpcError } = await supabase.rpc(
    "start_service_request_execution",
    {
      p_request_id: trimmedId,
    },
  );

  if (rpcError) {
    const msg = rpcError.message ?? "";
    if (
      rpcError.code === "PGRST202" ||
      rpcError.code === "42883" ||
      msg.includes("Could not find the function")
    ) {
      return {
        success: false,
        error: {
          code: "MIGRATION_REQUIRED",
          message: tReq("delivery.feedback.migrationRequired"),
        },
      };
    }

    if (msg.includes("PAYMENT_GATE_BLOCKED:")) {
      const reason = msg.split("PAYMENT_GATE_BLOCKED:")[1]?.trim() ?? "";
      const gateMessage =
        reason.startsWith("agreement_not_configured") ||
        reason.startsWith("missing_agreed_amount")
          ? tReq("paymentGate.agreementNotConfigured")
          : reason.startsWith("agreement_pending_customer_approval")
            ? tReq("paymentGate.agreementPendingApproval")
            : reason.startsWith("deposit_payment_required")
              ? tReq("paymentGate.depositRequired")
              : tReq("paymentGate.upfrontRequired");

      return {
        success: false,
        error: {
          code: "PAYMENT_GATE_BLOCKED",
          message: gateMessage,
        },
      };
    }

    if (msg.includes("FORBIDDEN")) {
      return {
        success: false,
        error: {
          code: REQUEST_ERROR_CODES.UNAUTHORIZED,
          message: tReq("feedback.notFoundError"),
        },
      };
    }

    return {
      success: false,
      error: {
        code: "REQUEST_INVALID_STATUS_TRANSITION",
        message: tReq("feedback.invalidTransitionError"),
      },
    };
  }

  revalidateStatusRoutes(trimmedId);
  const enriched = await getProviderRequestById(trimmedId);
  if (!enriched) {
    return {
      success: false,
      error: {
        code: REQUEST_ERROR_CODES.SAVE_FAILED,
        message: tReq("feedback.genericError"),
      },
    };
  }

  return {
    success: true,
    data: enriched,
  };
}

/**
 * WP-01 Security Lock: Providers are NEVER permitted to mark orders completed
 * directly. Only the customer owner can confirm delivery receipt and complete
 * an order via `confirmDeliveryAndCompleteAction`.
 */
export async function completeProviderRequestAction(
  _requestId: string,
  localeInput?: Locale,
): Promise<ActionResult<ServiceRequest>> {
  const locale = resolveSafeLocale(localeInput);
  const tReq = await getTranslations({ locale, namespace: "Requests" });

  return {
    success: false,
    error: {
      code: "PROVIDER_CANNOT_COMPLETE_ORDER",
      message: tReq("feedback.onlyCustomerCanCompleteError"),
    },
  };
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
    const trimmedId = requestId?.trim();
    if (!trimmedId) {
      return {
        success: false,
        error: {
          code: "REQUEST_NOT_FOUND",
          message: tReq("feedback.notFoundError"),
        },
      };
    }

    const res = await laravelFetch<{
      request: ServiceRequest;
    }>(`/api/v1/requests/${encodeURIComponent(trimmedId)}`, {
      method: "GET",
      bearerToken: token,
      locale,
    });

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code === "NOT_FOUND" ? "REQUEST_NOT_FOUND" : res.error.code,
          message: res.error.message || tReq("feedback.notFoundError"),
        },
      };
    }

    return {
      success: true,
      data: res.data.request?.status_history ?? [],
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
    return {
      success: true,
      data: [],
    };
  }

  const typedHistory = historyRows;
  const actorIds = Array.from(
    new Set(
      typedHistory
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

  const items: RequestStatusHistoryItem[] = mapRawStatusHistoryRows(
    typedHistory,
    reqRow.customer_id,
    actorMap,
  );

  return {
    success: true,
    data: items,
  };
}
