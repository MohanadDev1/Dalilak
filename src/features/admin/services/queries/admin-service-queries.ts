import { isLaravelR08AdapterEnabled } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  buildAdminQueryString,
  laravelAdminFetch,
} from "@/features/admin/lib/laravel-admin-client";
import type {
  CategoryRow,
  ProfileRow,
  ProviderProfileRow,
  ServiceRequestRow,
  ServiceRow,
  SubcategoryRow,
} from "@/types";
import {
  ADMIN_SERVICES_ERROR_CODES,
  evaluateServiceReactivationEligibility,
  parseAdminServiceDetailRpcPayload,
  parseAdminServiceListRpcPayload,
  parseAdminServiceRpcError,
} from "../lib/service-admin-schemas";
import type {
  AdminServiceDetail,
  AdminServiceListItem,
  AdminServiceListResult,
} from "../types";

export interface ValidatedAdminServiceListQuery {
  search?: string;
  status: "all" | "published" | "draft" | "inactive";
  categoryId?: string;
  subcategoryId?: string;
  pricingModel: "all" | "fixed" | "starting_at" | "hourly" | "custom_quote";
  city?: string;
  providerId?: string;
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

const ACTIVE_REQUEST_STATUSES = new Set([
  "pending",
  "accepted",
  "in_progress",
  "delivered",
  "revision_requested",
]);

/**
 * Fallback query executed ONLY when migration 041 (`admin_list_services`)
 * has not yet been applied to the remote Supabase database. Preserves the
 * exact `AdminServiceListResult` contract and omits private provider fields.
 */
async function fallbackQueryAdminServicesList(
  filters: ValidatedAdminServiceListQuery,
): Promise<AdminServiceListResult> {
  const supabase = await createSupabaseServerClient();

  const [servicesRes, providersRes, categoriesRes, subcategoriesRes, requestsRes] =
    await Promise.all([
      supabase
        .from("services")
        .select(
          "id, slug, provider_id, category_id, subcategory_id, title_ar, title_en, description_ar, description_en, cover_image_url, pricing_model, price_amount, currency_code, pricing_unit, delivery_type, city, area, status, is_active, created_at, updated_at",
        )
        .order("created_at", { ascending: false })
        .returns<
          Pick<
            ServiceRow,
            | "id"
            | "slug"
            | "provider_id"
            | "category_id"
            | "subcategory_id"
            | "title_ar"
            | "title_en"
            | "description_ar"
            | "description_en"
            | "cover_image_url"
            | "pricing_model"
            | "price_amount"
            | "currency_code"
            | "pricing_unit"
            | "delivery_type"
            | "city"
            | "area"
            | "status"
            | "is_active"
            | "created_at"
            | "updated_at"
          >[]
        >(),
      supabase
        .from("provider_profiles")
        .select(
          "id, user_id, display_name, slug, verification_status, is_published, city, area",
        )
        .returns<
          Pick<
            ProviderProfileRow,
            | "id"
            | "user_id"
            | "display_name"
            | "slug"
            | "verification_status"
            | "is_published"
            | "city"
            | "area"
          >[]
        >(),
      supabase
        .from("categories")
        .select("id, name_ar, name_en, is_active, sort_order")
        .order("sort_order", { ascending: true })
        .returns<
          Pick<CategoryRow, "id" | "name_ar" | "name_en" | "is_active" | "sort_order">[]
        >(),
      supabase
        .from("subcategories")
        .select("id, category_id, name_ar, name_en, is_active, sort_order")
        .order("sort_order", { ascending: true })
        .returns<
          Pick<
            SubcategoryRow,
            "id" | "category_id" | "name_ar" | "name_en" | "is_active" | "sort_order"
          >[]
        >(),
      supabase
        .from("service_requests")
        .select("service_id, status")
        .returns<Pick<ServiceRequestRow, "service_id" | "status">[]>(),
    ]);

  if (servicesRes.error) {
    throw new Error(servicesRes.error.message);
  }

  const services = servicesRes.data ?? [];
  const providers = providersRes.data ?? [];
  const categories = categoriesRes.data ?? [];
  const subcategories = subcategoriesRes.data ?? [];
  const requests = requestsRes.data ?? [];

  const providerUserIds = [...new Set(providers.map((p) => p.user_id))];
  const profilesMap = new Map<
    string,
    Pick<ProfileRow, "id" | "account_status" | "is_active" | "avatar_url">
  >();

  if (providerUserIds.length > 0) {
    const profilesRes = await supabase
      .from("profiles")
      .select("id, account_status, is_active, avatar_url")
      .in("id", providerUserIds)
      .returns<
        Pick<ProfileRow, "id" | "account_status" | "is_active" | "avatar_url">[]
      >();

    for (const pr of profilesRes.data ?? []) {
      profilesMap.set(pr.id, pr);
    }
  }

  const providerIds = providers.map((p) => p.id);
  const providerReviewStats = new Map<
    string,
    { sum: number; count: number }
  >();
  if (providerIds.length > 0) {
    const provReviewsRes = await supabase
      .from("reviews")
      .select("provider_id, rating")
      .in("provider_id", providerIds)
      .eq("is_visible", true)
      .returns<{ provider_id: string; rating: number }[]>();

    for (const rev of provReviewsRes.data ?? []) {
      const prev = providerReviewStats.get(rev.provider_id) ?? {
        sum: 0,
        count: 0,
      };
      prev.sum += rev.rating;
      prev.count += 1;
      providerReviewStats.set(rev.provider_id, prev);
    }
  }

  const providerMap = new Map(providers.map((p) => [p.id, p]));
  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const subcategoryMap = new Map(subcategories.map((sc) => [sc.id, sc]));

  const reqCounts = new Map<
    string,
    { total: number; active: number; completed: number }
  >();
  for (const r of requests) {
    const entry = reqCounts.get(r.service_id) ?? {
      total: 0,
      active: 0,
      completed: 0,
    };
    entry.total += 1;
    if (ACTIVE_REQUEST_STATUSES.has(r.status)) entry.active += 1;
    if (r.status === "completed") entry.completed += 1;
    reqCounts.set(r.service_id, entry);
  }

  const allItems: AdminServiceListItem[] = [];
  const citiesSet = new Set<string>();
  const providerIdsWithServices = new Set<string>();

  for (const s of services) {
    const prov = providerMap.get(s.provider_id);
    const cat = categoryMap.get(s.category_id);
    if (!prov || !cat) continue;

    providerIdsWithServices.add(prov.id);
    const sub = s.subcategory_id ? (subcategoryMap.get(s.subcategory_id) ?? null) : null;
    const ownerProfile = profilesMap.get(prov.user_id);
    const ownerAccountStatus: "active" | "suspended" =
      ownerProfile?.account_status === "suspended" ? "suspended" : "active";
    const ownerIsActive = ownerProfile?.is_active ?? true;

    const effectiveCity = s.city?.trim() || prov.city?.trim() || null;
    const effectiveArea = s.area?.trim() || prov.area?.trim() || null;
    if (effectiveCity) citiesSet.add(effectiveCity);

    const counts = reqCounts.get(s.id) ?? { total: 0, active: 0, completed: 0 };
    const reactivation = evaluateServiceReactivationEligibility({
      status: s.status,
      providerAccountStatus: ownerAccountStatus,
      providerProfileIsActive: ownerIsActive,
      providerIsPublished: prov.is_published,
      categoryIsActive: cat.is_active,
      hasSubcategory: Boolean(s.subcategory_id),
      subcategoryIsActive: sub ? sub.is_active : null,
    });

    allItems.push({
      id: s.id,
      slug: s.slug,
      titleAr: s.title_ar,
      titleEn: s.title_en,
      descriptionAr: s.description_ar,
      descriptionEn: s.description_en,
      coverImageUrl: s.cover_image_url,
      pricingModel: s.pricing_model,
      priceAmount: s.price_amount,
      currencyCode: s.currency_code,
      pricingUnit: s.pricing_unit,
      deliveryType: s.delivery_type,
      city: effectiveCity,
      area: effectiveArea,
      status: s.status,
      isActive: s.is_active,
      createdAt: s.created_at,
      updatedAt: s.updated_at,
      provider: {
        id: prov.id,
        userId: prov.user_id,
        displayName: prov.display_name,
        slug: prov.slug,
        avatarUrl: ownerProfile?.avatar_url ?? null,
        verificationStatus: prov.verification_status,
        isPublished: prov.is_published,
        accountStatus: ownerAccountStatus,
        profileIsActive: ownerIsActive,
        averageRating: (() => {
          const stat = providerReviewStats.get(prov.id);
          return stat && stat.count > 0
            ? Math.round((stat.sum / stat.count) * 100) / 100
            : 0;
        })(),
        totalReviews: providerReviewStats.get(prov.id)?.count ?? 0,
      },
      category: {
        id: cat.id,
        nameAr: cat.name_ar,
        nameEn: cat.name_en,
        isActive: cat.is_active,
      },
      subcategory: sub
        ? {
            id: sub.id,
            nameAr: sub.name_ar,
            nameEn: sub.name_en,
            isActive: sub.is_active,
          }
        : null,
      requestsCount: counts.total,
      activeRequestsCount: counts.active,
      completedRequestsCount: counts.completed,
      canDelete: counts.total === 0,
      canReactivate: reactivation.canReactivate,
      reactivationBlockReason: reactivation.blockReason,
    });
  }

  const summary = {
    total: allItems.length,
    published: allItems.filter((i) => i.status === "published").length,
    draft: allItems.filter((i) => i.status === "draft").length,
    inactive: allItems.filter((i) => i.status === "inactive").length,
    withActiveRequests: allItems.filter((i) => i.activeRequestsCount > 0).length,
  };

  const searchLower = filters.search?.toLowerCase() ?? "";
  const cityLower = filters.city?.toLowerCase() ?? "";

  const filtered = allItems.filter((item) => {
    if (filters.status !== "all" && item.status !== filters.status) return false;
    if (filters.categoryId && item.category.id !== filters.categoryId) return false;
    if (filters.subcategoryId && item.subcategory?.id !== filters.subcategoryId) {
      return false;
    }
    if (
      filters.pricingModel !== "all" &&
      item.pricingModel !== filters.pricingModel
    ) {
      return false;
    }
    if (filters.providerId && item.provider.id !== filters.providerId) return false;
    if (cityLower && (item.city ?? "").toLowerCase() !== cityLower) return false;
    if (searchLower) {
      const haystack = [
        item.titleAr,
        item.titleEn ?? "",
        item.slug,
        item.provider.displayName,
        item.city ?? "",
        item.category.nameAr,
        item.category.nameEn,
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(searchLower)) return false;
    }
    return true;
  });

  const offset = (filters.page - 1) * filters.pageSize;
  const pageItems = filtered.slice(offset, offset + filters.pageSize);
  const totalPages = Math.max(1, Math.ceil(filtered.length / filters.pageSize));

  return {
    items: pageItems,
    totalCount: filtered.length,
    page: filters.page,
    pageSize: filters.pageSize,
    totalPages,
    summary,
    filterOptions: {
      categories: categories.map((c) => ({
        id: c.id,
        nameAr: c.name_ar,
        nameEn: c.name_en,
        isActive: c.is_active,
      })),
      subcategories: subcategories.map((sc) => ({
        id: sc.id,
        categoryId: sc.category_id,
        nameAr: sc.name_ar,
        nameEn: sc.name_en,
        isActive: sc.is_active,
      })),
      cities: [...citiesSet].sort((a, b) => a.localeCompare(b)),
      providers: providers
        .filter((p) => providerIdsWithServices.has(p.id))
        .map((p) => ({
          id: p.id,
          displayName: p.display_name,
          isPublished: p.is_published,
          verificationStatus: p.verification_status,
        }))
        .sort((a, b) => a.displayName.localeCompare(b.displayName)),
    },
  };
}

/**
 * Queries the administrative services directory via `admin_list_services` RPC,
 * transparently falling back to safe server-side PostgREST queries if migration
 * 041 has not been deployed yet.
 */
export async function queryAdminServicesList(
  filters: ValidatedAdminServiceListQuery,
): Promise<
  | { ok: true; data: AdminServiceListResult }
  | { ok: false; code: string }
> {
  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ payload: unknown }>(
      `/api/v1/admin/services${buildAdminQueryString({
        search: filters.search || undefined,
        status: filters.status,
        categoryId: filters.categoryId || undefined,
        subcategoryId: filters.subcategoryId || undefined,
        pricingModel: filters.pricingModel,
        city: filters.city || undefined,
        providerId: filters.providerId || undefined,
        page: filters.page,
        pageSize: filters.pageSize,
      })}`,
      { method: "GET" },
    );
    if (!res.ok) {
      const parsed = parseAdminServiceRpcError(res.error.code);
      return {
        ok: false,
        code:
          parsed.code === ADMIN_SERVICES_ERROR_CODES.ACTION_FAILED
            ? ADMIN_SERVICES_ERROR_CODES.QUERY_FAILED
            : parsed.code,
      };
    }
    const parsedPayload = parseAdminServiceListRpcPayload(
      res.data.payload,
      filters.page,
      filters.pageSize,
    );
    if (!parsedPayload) {
      return { ok: false, code: ADMIN_SERVICES_ERROR_CODES.QUERY_FAILED };
    }
    return { ok: true, data: parsedPayload };
  }

  const supabase = await createSupabaseServerClient();
  const offset = (filters.page - 1) * filters.pageSize;

  const { data, error } = await supabase.rpc("admin_list_services", {
    p_search: filters.search ?? null,
    p_status: filters.status,
    p_category_id: filters.categoryId ?? null,
    p_subcategory_id: filters.subcategoryId ?? null,
    p_pricing_model: filters.pricingModel,
    p_city: filters.city ?? null,
    p_provider_id: filters.providerId ?? null,
    p_limit: filters.pageSize,
    p_offset: offset,
  });

  if (error) {
    if (isMissingRpcError(error)) {
      try {
        const fallbackData = await fallbackQueryAdminServicesList(filters);
        return { ok: true, data: fallbackData };
      } catch {
        return { ok: false, code: ADMIN_SERVICES_ERROR_CODES.QUERY_FAILED };
      }
    }

    const parsed = parseAdminServiceRpcError(error.message);
    return {
      ok: false,
      code:
        parsed.code === ADMIN_SERVICES_ERROR_CODES.ACTION_FAILED
          ? ADMIN_SERVICES_ERROR_CODES.QUERY_FAILED
          : parsed.code,
    };
  }

  const parsedPayload = parseAdminServiceListRpcPayload(
    data,
    filters.page,
    filters.pageSize,
  );
  if (!parsedPayload) {
    return { ok: false, code: ADMIN_SERVICES_ERROR_CODES.QUERY_FAILED };
  }

  return { ok: true, data: parsedPayload };
}

async function fallbackQueryAdminServiceDetail(
  serviceId: string,
): Promise<AdminServiceDetail | null> {
  const supabase = await createSupabaseServerClient();

  const serviceRes = await supabase
    .from("services")
    .select(
      "id, slug, provider_id, category_id, subcategory_id, title_ar, title_en, description_ar, description_en, cover_image_url, pricing_model, price_amount, currency_code, pricing_unit, delivery_type, city, area, status, is_active, created_at, updated_at",
    )
    .eq("id", serviceId)
    .maybeSingle<
      Pick<
        ServiceRow,
        | "id"
        | "slug"
        | "provider_id"
        | "category_id"
        | "subcategory_id"
        | "title_ar"
        | "title_en"
        | "description_ar"
        | "description_en"
        | "cover_image_url"
        | "pricing_model"
        | "price_amount"
        | "currency_code"
        | "pricing_unit"
        | "delivery_type"
        | "city"
        | "area"
        | "status"
        | "is_active"
        | "created_at"
        | "updated_at"
      >
    >();

  if (serviceRes.error || !serviceRes.data) {
    return null;
  }

  const s = serviceRes.data;
  const [providerRes, catRes, subRes, reqsRes, provReviewsRes] = await Promise.all([
    supabase
      .from("provider_profiles")
      .select(
        "id, user_id, display_name, slug, verification_status, is_published, city, area",
      )
      .eq("id", s.provider_id)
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
          | "area"
        >
      >(),
    supabase
      .from("categories")
      .select("id, name_ar, name_en, is_active")
      .eq("id", s.category_id)
      .maybeSingle<Pick<CategoryRow, "id" | "name_ar" | "name_en" | "is_active">>(),
    s.subcategory_id
      ? supabase
          .from("subcategories")
          .select("id, name_ar, name_en, is_active")
          .eq("id", s.subcategory_id)
          .maybeSingle<
            Pick<SubcategoryRow, "id" | "name_ar" | "name_en" | "is_active">
          >()
      : Promise.resolve({ data: null, error: null }),
    supabase
      .from("service_requests")
      .select("id, status")
      .eq("service_id", s.id)
      .returns<Pick<ServiceRequestRow, "id" | "status">[]>(),
    supabase
      .from("reviews")
      .select("rating")
      .eq("provider_id", s.provider_id)
      .eq("is_visible", true)
      .returns<{ rating: number }[]>(),
  ]);

  const prov = providerRes.data;
  const cat = catRes.data;
  if (!prov || !cat) return null;

  const ownerProfileRes = await supabase
    .from("profiles")
    .select("id, account_status, is_active, avatar_url")
    .eq("id", prov.user_id)
    .maybeSingle<
      Pick<ProfileRow, "id" | "account_status" | "is_active" | "avatar_url">
    >();

  const provRatings = provReviewsRes.data ?? [];
  const providerTotalReviews = provRatings.length;
  const providerAverageRating =
    providerTotalReviews > 0
      ? Math.round(
          (provRatings.reduce((acc, item) => acc + item.rating, 0) /
            providerTotalReviews) *
            100,
        ) / 100
      : 0;

  const ownerStatus: "active" | "suspended" =
    ownerProfileRes.data?.account_status === "suspended" ? "suspended" : "active";
  const ownerIsActive = ownerProfileRes.data?.is_active ?? true;

  const requests = reqsRes.data ?? [];
  const breakdown = {
    total: requests.length,
    active: requests.filter((r) => ACTIVE_REQUEST_STATUSES.has(r.status)).length,
    pending: requests.filter((r) => r.status === "pending").length,
    accepted: requests.filter((r) => r.status === "accepted").length,
    inProgress: requests.filter((r) => r.status === "in_progress").length,
    completed: requests.filter((r) => r.status === "completed").length,
    cancelled: requests.filter((r) => r.status === "cancelled").length,
    declined: requests.filter((r) => r.status === "rejected" || r.status === "declined").length,
  };

  let serviceAverageRating = 0;
  let serviceReviewsCount = 0;
  const reqIds = requests.map((r) => r.id);
  if (reqIds.length > 0) {
    const reviewsRes = await supabase
      .from("reviews")
      .select("rating")
      .in("service_request_id", reqIds)
      .eq("is_visible", true)
      .returns<{ rating: number }[]>();

    const visibleRatings = reviewsRes.data ?? [];
    serviceReviewsCount = visibleRatings.length;
    if (serviceReviewsCount > 0) {
      const sum = visibleRatings.reduce((acc, item) => acc + item.rating, 0);
      serviceAverageRating = Math.round((sum / serviceReviewsCount) * 100) / 100;
    }
  }

  const sub = subRes.data ?? null;
  const reactivation = evaluateServiceReactivationEligibility({
    status: s.status,
    providerAccountStatus: ownerStatus,
    providerProfileIsActive: ownerIsActive,
    providerIsPublished: prov.is_published,
    categoryIsActive: cat.is_active,
    hasSubcategory: Boolean(s.subcategory_id),
    subcategoryIsActive: sub ? sub.is_active : null,
  });

  return {
    id: s.id,
    slug: s.slug,
    titleAr: s.title_ar,
    titleEn: s.title_en,
    descriptionAr: s.description_ar,
    descriptionEn: s.description_en,
    coverImageUrl: s.cover_image_url,
    pricingModel: s.pricing_model,
    priceAmount: s.price_amount,
    currencyCode: s.currency_code,
    pricingUnit: s.pricing_unit,
    deliveryType: s.delivery_type,
    city: s.city?.trim() || prov.city?.trim() || null,
    area: s.area?.trim() || prov.area?.trim() || null,
    status: s.status,
    isActive: s.is_active,
    createdAt: s.created_at,
    updatedAt: s.updated_at,
    provider: {
      id: prov.id,
      userId: prov.user_id,
      displayName: prov.display_name,
      slug: prov.slug,
      avatarUrl: ownerProfileRes.data?.avatar_url ?? null,
      verificationStatus: prov.verification_status,
      isPublished: prov.is_published,
      accountStatus: ownerStatus,
      profileIsActive: ownerIsActive,
      averageRating: providerAverageRating,
      totalReviews: providerTotalReviews,
    },
    category: {
      id: cat.id,
      nameAr: cat.name_ar,
      nameEn: cat.name_en,
      isActive: cat.is_active,
    },
    subcategory: sub
      ? {
          id: sub.id,
          nameAr: sub.name_ar,
          nameEn: sub.name_en,
          isActive: sub.is_active,
        }
      : null,
    requests: breakdown,
    ratings: {
      serviceAverageRating,
      serviceReviewsCount,
      providerAverageRating,
      providerTotalReviews,
    },
    canDelete: breakdown.total === 0,
    canReactivate: reactivation.canReactivate,
    reactivationBlockReason: reactivation.blockReason,
    canReadAudit: false,
    auditLogs: [],
  };
}

/**
 * Queries full service preview details via `admin_get_service_detail` RPC with
 * safe pre-migration fallback.
 */
export async function queryAdminServiceDetail(
  serviceId: string,
): Promise<
  | { ok: true; data: AdminServiceDetail }
  | { ok: false; code: string }
> {
  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ detail: unknown }>(
      `/api/v1/admin/services/${encodeURIComponent(serviceId)}`,
      { method: "GET" },
    );
    if (!res.ok) {
      return {
        ok: false,
        code:
          res.status === 404
            ? ADMIN_SERVICES_ERROR_CODES.NOT_FOUND
            : ADMIN_SERVICES_ERROR_CODES.QUERY_FAILED,
      };
    }
    const parsedDetail = parseAdminServiceDetailRpcPayload(res.data.detail);
    if (!parsedDetail) {
      return { ok: false, code: ADMIN_SERVICES_ERROR_CODES.QUERY_FAILED };
    }
    return { ok: true, data: parsedDetail };
  }

  const supabase = await createSupabaseServerClient();

  const { data, error } = await supabase.rpc("admin_get_service_detail", {
    p_service_id: serviceId,
  });

  if (error) {
    if (isMissingRpcError(error)) {
      try {
        const fallbackDetail = await fallbackQueryAdminServiceDetail(serviceId);
        if (!fallbackDetail) {
          return { ok: false, code: ADMIN_SERVICES_ERROR_CODES.NOT_FOUND };
        }
        return { ok: true, data: fallbackDetail };
      } catch {
        return { ok: false, code: ADMIN_SERVICES_ERROR_CODES.QUERY_FAILED };
      }
    }

    const parsed = parseAdminServiceRpcError(error.message);
    return {
      ok: false,
      code:
        parsed.code === ADMIN_SERVICES_ERROR_CODES.ACTION_FAILED
          ? ADMIN_SERVICES_ERROR_CODES.QUERY_FAILED
          : parsed.code,
    };
  }

  const parsedDetail = parseAdminServiceDetailRpcPayload(data);
  if (!parsedDetail) {
    return { ok: false, code: ADMIN_SERVICES_ERROR_CODES.QUERY_FAILED };
  }

  return { ok: true, data: parsedDetail };
}
