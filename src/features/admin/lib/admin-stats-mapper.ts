import type { AdminOverviewStats } from "@/types";

function parseNonNegativeInteger(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number.parseInt(value.trim(), 10);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
  }
  return null;
}

/**
 * Strictly parses and validates the JSON payload returned by
 * `public.get_admin_platform_stats()`.
 *
 * Returns `null` if the payload is missing or malformed so callers surface an
 * explicit error state instead of silently masking backend failures as zeros.
 */
export function parseAdminOverviewStatsRpcPayload(
  raw: unknown,
): AdminOverviewStats | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }

  const payload = raw as Record<string, unknown>;

  const totalUsers = parseNonNegativeInteger(payload.total_users);
  const activeUsers = parseNonNegativeInteger(payload.active_users);
  const suspendedUsers = parseNonNegativeInteger(payload.suspended_users);
  const totalProviders = parseNonNegativeInteger(payload.total_providers);
  const verifiedProviders = parseNonNegativeInteger(payload.verified_providers);
  const pendingProviders = parseNonNegativeInteger(payload.pending_providers);
  const totalCategories = parseNonNegativeInteger(payload.total_categories);
  const activeCategories = parseNonNegativeInteger(payload.active_categories);
  const pendingQualifications = parseNonNegativeInteger(
    payload.pending_qualifications,
  );
  const totalServices = parseNonNegativeInteger(payload.total_services);
  const totalServiceRequests = parseNonNegativeInteger(
    payload.total_service_requests,
  );
  const pendingRequests = parseNonNegativeInteger(payload.pending_requests);
  const expiredPendingRequests = parseNonNegativeInteger(
    payload.expired_pending_requests,
  );
  const totalReviews = parseNonNegativeInteger(payload.total_reviews);
  const pendingPaymentReceipts = parseNonNegativeInteger(
    payload.pending_payment_receipts,
  );
  const newUsers7d = parseNonNegativeInteger(payload.new_users_7d);
  const newUsers30d = parseNonNegativeInteger(payload.new_users_30d);
  const newProviders7d = parseNonNegativeInteger(payload.new_providers_7d);
  const newProviders30d = parseNonNegativeInteger(payload.new_providers_30d);
  const newRequests7d = parseNonNegativeInteger(payload.new_requests_7d);
  const newRequests30d = parseNonNegativeInteger(payload.new_requests_30d);

  if (
    totalUsers === null ||
    activeUsers === null ||
    suspendedUsers === null ||
    totalProviders === null ||
    verifiedProviders === null ||
    pendingProviders === null ||
    totalCategories === null ||
    activeCategories === null ||
    pendingQualifications === null ||
    totalServices === null ||
    totalServiceRequests === null ||
    pendingRequests === null ||
    expiredPendingRequests === null ||
    totalReviews === null ||
    pendingPaymentReceipts === null ||
    newUsers7d === null ||
    newUsers30d === null ||
    newProviders7d === null ||
    newProviders30d === null ||
    newRequests7d === null ||
    newRequests30d === null
  ) {
    return null;
  }

  return {
    totalUsers,
    activeUsers,
    suspendedUsers,
    totalProviders,
    verifiedProviders,
    pendingProviders,
    totalCategories,
    activeCategories,
    pendingQualifications,
    totalServices,
    totalServiceRequests,
    pendingRequests,
    expiredPendingRequests,
    totalReviews,
    pendingPaymentReceipts,
    newUsers7d,
    newUsers30d,
    newProviders7d,
    newProviders30d,
    newRequests7d,
    newRequests30d,
  };
}
