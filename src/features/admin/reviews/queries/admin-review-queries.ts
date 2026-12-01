import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/types/database";
import {
  ADMIN_REVIEWS_ERROR_CODES,
  ADMIN_REVIEWS_PAGE_SIZE,
  mapAdminReviewListRpcPayload,
  parseAdminReviewRpcError,
  type AdminReviewErrorCode,
} from "../lib/review-admin-schemas";
import type {
  AdminReviewCustomerOption,
  AdminReviewListFilters,
  AdminReviewListItem,
  AdminReviewListResult,
  AdminReviewProviderOption,
  AdminReviewStats,
} from "../types";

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

interface RawReviewFallbackRow {
  id: string;
  customer_id: string;
  provider_id: string;
  service_request_id: string;
  rating: number;
  comment: string;
  is_visible: boolean;
  created_at: string;
  updated_at: string;
}

interface RawProfileFallbackRow {
  id: string;
  full_name: string;
  email: string | null;
  avatar_url: string | null;
  account_status: string;
}

interface RawProviderFallbackRow {
  id: string;
  user_id: string;
  display_name: string;
  slug: string;
  verification_status: "unverified" | "pending" | "verified" | "rejected";
}

interface RawRequestFallbackRow {
  id: string;
  service_id: string;
}

interface RawServiceFallbackRow {
  id: string;
  slug: string;
  title_ar: string;
  title_en: string | null;
}

/**
 * Fallback query executed ONLY when migration 044 (`admin_list_reviews`) has
 * not yet been applied. Uses strictly authenticated user-scoped RLS queries
 * (never `service_role`) and never fabricates data.
 */
async function queryAdminReviewsFallback(
  supabase: SupabaseClient<Database>,
  filters: Required<
    Pick<AdminReviewListFilters, "page" | "pageSize" | "visibility">
  > &
    Omit<AdminReviewListFilters, "page" | "pageSize" | "visibility">,
): Promise<
  | { ok: true; data: AdminReviewListResult }
  | { ok: false; code: AdminReviewErrorCode }
> {
  const { data: allReviews, error: reviewsErr } = await supabase
    .from("reviews")
    .select(
      "id, customer_id, provider_id, service_request_id, rating, comment, is_visible, created_at, updated_at",
    )
    .order("created_at", { ascending: false })
    .returns<RawReviewFallbackRow[]>();

  if (reviewsErr) {
    return {
      ok: false,
      code: parseAdminReviewRpcError(reviewsErr.message),
    };
  }

  const rows = allReviews ?? [];

  const stats: AdminReviewStats = {
    total: rows.length,
    visible: 0,
    hidden: 0,
    averageVisibleRating: 0,
    ratingDistribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
  };
  let visibleRatingSum = 0;
  const provRatingMap = new Map<string, { sum: number; count: number }>();

  for (const r of rows) {
    const star = Math.min(5, Math.max(1, Math.round(r.rating))) as
      | 1
      | 2
      | 3
      | 4
      | 5;
    stats.ratingDistribution[star] += 1;
    if (r.is_visible) {
      stats.visible += 1;
      visibleRatingSum += star;
      const prev = provRatingMap.get(r.provider_id) ?? { sum: 0, count: 0 };
      prev.sum += star;
      prev.count += 1;
      provRatingMap.set(r.provider_id, prev);
    } else {
      stats.hidden += 1;
    }
  }
  stats.averageVisibleRating =
    stats.visible > 0
      ? Math.round((visibleRatingSum / stats.visible) * 100) / 100
      : 0;

  const customerIds = Array.from(new Set(rows.map((r) => r.customer_id)));
  const providerIds = Array.from(new Set(rows.map((r) => r.provider_id)));
  const requestIds = Array.from(new Set(rows.map((r) => r.service_request_id)));

  const [customersRes, providersRes, requestsRes] = await Promise.all([
    customerIds.length > 0
      ? supabase
          .from("profiles")
          .select("id, full_name, email, avatar_url, account_status")
          .in("id", customerIds)
          .returns<RawProfileFallbackRow[]>()
      : Promise.resolve({ data: [] as RawProfileFallbackRow[] }),
    providerIds.length > 0
      ? supabase
          .from("provider_profiles")
          .select("id, user_id, display_name, slug, verification_status")
          .in("id", providerIds)
          .returns<RawProviderFallbackRow[]>()
      : Promise.resolve({ data: [] as RawProviderFallbackRow[] }),
    requestIds.length > 0
      ? supabase
          .from("service_requests")
          .select("id, service_id")
          .in("id", requestIds)
          .returns<RawRequestFallbackRow[]>()
      : Promise.resolve({ data: [] as RawRequestFallbackRow[] }),
  ]);

  const providerRows = providersRes.data ?? [];
  const providerUserIds = Array.from(
    new Set(providerRows.map((p) => p.user_id)),
  );
  const requestRows = requestsRes.data ?? [];
  const serviceIds = Array.from(new Set(requestRows.map((rq) => rq.service_id)));

  const [providerUsersRes, servicesRes] = await Promise.all([
    providerUserIds.length > 0
      ? supabase
          .from("profiles")
          .select("id, avatar_url")
          .in("id", providerUserIds)
          .returns<Array<{ id: string; avatar_url: string | null }>>()
      : Promise.resolve({
          data: [] as Array<{ id: string; avatar_url: string | null }>,
        }),
    serviceIds.length > 0
      ? supabase
          .from("services")
          .select("id, slug, title_ar, title_en")
          .in("id", serviceIds)
          .returns<RawServiceFallbackRow[]>()
      : Promise.resolve({ data: [] as RawServiceFallbackRow[] }),
  ]);

  const customerById = new Map(
    (customersRes.data ?? []).map((c) => [c.id, c]),
  );
  const providerById = new Map(providerRows.map((p) => [p.id, p]));
  const providerAvatarByUserId = new Map(
    (providerUsersRes.data ?? []).map((u) => [u.id, u.avatar_url]),
  );
  const serviceById = new Map((servicesRes.data ?? []).map((s) => [s.id, s]));
  const serviceByRequestId = new Map<string, RawServiceFallbackRow>();
  for (const rq of requestRows) {
    const svc = serviceById.get(rq.service_id);
    if (svc) serviceByRequestId.set(rq.id, svc);
  }

  const providerOptions: AdminReviewProviderOption[] = providerRows
    .map((p) => ({ id: p.id, displayName: p.display_name }))
    .sort((a, b) => a.displayName.localeCompare(b.displayName));

  const customerOptions: AdminReviewCustomerOption[] = (
    customersRes.data ?? []
  )
    .map((c) => ({ id: c.id, fullName: c.full_name, email: c.email }))
    .sort((a, b) => a.fullName.localeCompare(b.fullName));

  const normalizedSearch = filters.search?.trim().toLowerCase() ?? "";

  const mappedAll: AdminReviewListItem[] = rows.map((r) => {
    const customer = customerById.get(r.customer_id);
    const provider = providerById.get(r.provider_id);
    const svc = serviceByRequestId.get(r.service_request_id);
    const ratingAgg = provRatingMap.get(r.provider_id);
    const provAvg =
      ratingAgg && ratingAgg.count > 0
        ? Math.round((ratingAgg.sum / ratingAgg.count) * 100) / 100
        : 0;

    return {
      id: r.id,
      rating: r.rating,
      comment: r.comment,
      isVisible: r.is_visible,
      serviceRequestId: r.service_request_id,
      moderatedBy: null,
      moderatedByName: null,
      moderatedAt: null,
      moderationReason: null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      customer: {
        id: r.customer_id,
        fullName: customer?.full_name ?? "—",
        email: customer?.email ?? null,
        avatarUrl: customer?.avatar_url ?? null,
        accountStatus:
          customer?.account_status === "suspended" ? "suspended" : "active",
      },
      provider: {
        id: r.provider_id,
        userId: provider?.user_id ?? "",
        displayName: provider?.display_name ?? "—",
        slug: provider?.slug ?? "",
        avatarUrl: provider
          ? (providerAvatarByUserId.get(provider.user_id) ?? null)
          : null,
        verificationStatus: provider?.verification_status ?? "unverified",
        averageRating: provAvg,
        visibleReviewsCount: ratingAgg?.count ?? 0,
      },
      service: svc
        ? {
            id: svc.id,
            slug: svc.slug,
            titleAr: svc.title_ar,
            titleEn: svc.title_en,
          }
        : null,
    };
  });

  const filtered = mappedAll.filter((item) => {
    if (filters.rating && item.rating !== filters.rating) return false;
    if (filters.visibility === "visible" && !item.isVisible) return false;
    if (filters.visibility === "hidden" && item.isVisible) return false;
    if (filters.providerId && item.provider.id !== filters.providerId) {
      return false;
    }
    if (filters.customerId && item.customer.id !== filters.customerId) {
      return false;
    }
    if (normalizedSearch) {
      const hay = [
        item.comment,
        item.customer.fullName,
        item.customer.email ?? "",
        item.provider.displayName,
        item.service?.titleAr ?? "",
        item.service?.titleEn ?? "",
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(normalizedSearch)) return false;
    }
    return true;
  });

  const totalCount = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / filters.pageSize));
  const offset = (filters.page - 1) * filters.pageSize;
  const items = filtered.slice(offset, offset + filters.pageSize);

  return {
    ok: true,
    data: {
      items,
      totalCount,
      page: filters.page,
      pageSize: filters.pageSize,
      totalPages,
      stats,
      filterOptions: {
        providers: providerOptions,
        customers: customerOptions,
      },
    },
  };
}

/**
 * Fetches paginated administrative reviews list, visibility & star distribution
 * stats, and filter dropdown options via `public.admin_list_reviews`.
 */
export async function queryAdminReviewsList(
  supabase: SupabaseClient<Database>,
  filters: AdminReviewListFilters,
): Promise<
  | { ok: true; data: AdminReviewListResult }
  | { ok: false; code: AdminReviewErrorCode }
> {
  const page = Math.max(1, filters.page ?? 1);
  const pageSize = Math.min(
    100,
    Math.max(1, filters.pageSize ?? ADMIN_REVIEWS_PAGE_SIZE),
  );
  const visibility = filters.visibility ?? "all";
  const offset = (page - 1) * pageSize;

  const { data, error } = await supabase.rpc("admin_list_reviews", {
    p_search: filters.search?.trim() || null,
    p_rating: filters.rating ?? null,
    p_visibility: visibility,
    p_provider_id: filters.providerId?.trim() || null,
    p_customer_id: filters.customerId?.trim() || null,
    p_limit: pageSize,
    p_offset: offset,
  });

  if (error) {
    if (isMissingRpcError(error)) {
      return queryAdminReviewsFallback(supabase, {
        ...filters,
        page,
        pageSize,
        visibility,
      });
    }
    return {
      ok: false,
      code: parseAdminReviewRpcError(error.message),
    };
  }

  const mapped = mapAdminReviewListRpcPayload(data, page, pageSize);
  if (!mapped) {
    return {
      ok: false,
      code: ADMIN_REVIEWS_ERROR_CODES.OPERATION_FAILED,
    };
  }

  return { ok: true, data: mapped };
}
