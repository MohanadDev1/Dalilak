import { cache } from "react";
import { unstable_cache } from "next/cache";

import { getCurrentAuthUser } from "@/features/authentication/queries";
import {
  fetchPublicProviderTrustMetricsByIds,
  fetchVisibleReviewAggregatesByProviderIds,
} from "@/features/providers/queries";
import { PUBLIC_CACHE_TAGS } from "@/lib/cache/public-cache";
import {
  isLaravelCatalogAdapterEnabled,
  isSupabaseConfigured,
} from "@/lib/env";
import { laravelFetch } from "@/lib/laravel/client";
import {
  createSupabasePublicClient,
  createSupabaseServerClient,
} from "@/lib/supabase/server";
import type {
  CategoryRow,
  ProfileRow,
  ProviderProfileRow,
  PublicProfileViewRow,
  ServiceRow,
  SubcategoryRow,
} from "@/types";
import type {
  ServiceItemViewModel,
  ServiceProviderSummary,
} from "@/features/services/types";
import {
  INITIAL_CATEGORIES_SEED,
  INITIAL_SUBCATEGORIES_SEED,
} from "./constants";
import type {
  CategoryDetailViewModel,
  CategoryItem,
  CategoryProviderPreviewItem,
  CategoryWithSubcategories,
  SubcategoryItem,
} from "./types";
import {
  assembleCategoriesWithSubcategories,
  mapCategoryRowToItem,
  mapSubcategoryRowToItem,
} from "./utils";

const CATEGORY_SELECT_COLUMNS =
  "id, slug, name_ar, name_en, description_ar, description_en, icon_name, sort_order, is_active";

const SUBCATEGORY_SELECT_COLUMNS =
  "id, category_id, slug, name_ar, name_en, description_ar, description_en, sort_order, is_active";

const CATEGORY_PROVIDER_PREVIEW_COLUMNS =
  "id, user_id, slug, display_name, headline_ar, headline_en, primary_specialization, skills, city, area, years_of_experience, is_available, verification_status";

const CATEGORY_SERVICE_SELECT_COLUMNS =
  "id, slug, provider_id, category_id, subcategory_id, title_ar, title_en, description_ar, description_en, pricing_model, price_amount, currency_code, pricing_unit, delivery_mode, delivery_type, city, area, cover_image_url, status, is_active, created_at, updated_at";

const CATEGORY_SERVICE_PROVIDER_COLUMNS =
  "id, user_id, slug, display_name, headline_ar, headline_en, primary_specialization, city, area, years_of_experience, is_available, verification_status, is_published";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MAX_CATEGORY_SERVICE_PROVIDER_OR_IDS = 150;

interface CategoryServiceJoinRow extends ServiceRow {
  provider_profiles: ProviderProfileRow | ProviderProfileRow[] | null;
}

const getCrossRequestActiveCategories = unstable_cache(
  async (): Promise<readonly CategoryItem[]> => {
    const supabase = createSupabasePublicClient();
    const { data, error } = await supabase
      .from("categories")
      .select(CATEGORY_SELECT_COLUMNS)
      .eq("is_active", true)
      .order("sort_order", { ascending: true })
      .order("name_en", { ascending: true })
      .returns<CategoryRow[]>();

    if (error || !data || data.length === 0) {
      return INITIAL_CATEGORIES_SEED.filter((c) => c.isActive)
        .slice()
        .sort((a, b) => a.sortOrder - b.sortOrder);
    }

    return data.map(mapCategoryRowToItem);
  },
  ["public-active-categories-v1"],
  {
    revalidate: 300,
    tags: [PUBLIC_CACHE_TAGS.catalog, PUBLIC_CACHE_TAGS.categories],
  },
);

/**
 * Retrieves all active top-level service categories ordered by `sort_order ASC`.
 * Inactive categories (`is_active = false`) are never returned to public callers.
 */
interface LaravelPublicSubcategoryDto {
  id: string;
  category_id?: string;
  categoryId?: string;
  slug: string;
  name_ar?: string;
  nameAr?: string;
  name_en?: string;
  nameEn?: string;
  description_ar?: string | null;
  descriptionAr?: string | null;
  description_en?: string | null;
  descriptionEn?: string | null;
  icon_name?: string | null;
  iconName?: string | null;
  sort_order?: number;
  sortOrder?: number;
}

interface LaravelPublicCategoryDto {
  id: string;
  slug: string;
  name_ar?: string;
  nameAr?: string;
  name_en?: string;
  nameEn?: string;
  description_ar?: string | null;
  descriptionAr?: string | null;
  description_en?: string | null;
  descriptionEn?: string | null;
  icon_name?: string | null;
  iconName?: string | null;
  sort_order?: number;
  sortOrder?: number;
  subcategories?: LaravelPublicSubcategoryDto[];
}

async function fetchLaravelActiveCategoriesWithSubcategories(): Promise<
  readonly CategoryWithSubcategories[]
> {
  try {
    const res = await laravelFetch<{ categories?: LaravelPublicCategoryDto[] }>(
      "/api/v1/public/categories",
      { method: "GET" },
    );

    if (
      !res.ok ||
      !Array.isArray(res.data?.categories) ||
      res.data.categories.length === 0
    ) {
      return assembleCategoriesWithSubcategories(
        INITIAL_CATEGORIES_SEED,
        INITIAL_SUBCATEGORIES_SEED,
        { activeOnly: true },
      );
    }

    return res.data.categories.map((cat) => ({
      id: String(cat.id),
      slug: String(cat.slug),
      nameAr: String(cat.nameAr ?? cat.name_ar ?? ""),
      nameEn: String(cat.nameEn ?? cat.name_en ?? ""),
      descriptionAr: cat.descriptionAr ?? cat.description_ar ?? null,
      descriptionEn: cat.descriptionEn ?? cat.description_en ?? null,
      iconName: cat.iconName ?? cat.icon_name ?? null,
      sortOrder: Number(cat.sortOrder ?? cat.sort_order ?? 0),
      isActive: true,
      subcategories: Array.isArray(cat.subcategories)
        ? cat.subcategories.map((sub) => ({
            id: String(sub.id),
            categoryId: String(sub.categoryId ?? sub.category_id ?? cat.id),
            slug: String(sub.slug),
            nameAr: String(sub.nameAr ?? sub.name_ar ?? ""),
            nameEn: String(sub.nameEn ?? sub.name_en ?? ""),
            descriptionAr: sub.descriptionAr ?? sub.description_ar ?? null,
            descriptionEn: sub.descriptionEn ?? sub.description_en ?? null,
            iconName: sub.iconName ?? sub.icon_name ?? null,
            sortOrder: Number(sub.sortOrder ?? sub.sort_order ?? 0),
            isActive: true,
          }))
        : [],
    }));
  } catch {
    return assembleCategoriesWithSubcategories(
      INITIAL_CATEGORIES_SEED,
      INITIAL_SUBCATEGORIES_SEED,
      { activeOnly: true },
    );
  }
}

export async function getActiveCategories(): Promise<readonly CategoryItem[]> {
  if (isLaravelCatalogAdapterEnabled()) {
    const all = await getActiveCategoriesWithSubcategories();
    return all.map((cat) => ({
      id: cat.id,
      slug: cat.slug,
      nameAr: cat.nameAr,
      nameEn: cat.nameEn,
      descriptionAr: cat.descriptionAr,
      descriptionEn: cat.descriptionEn,
      iconName: cat.iconName,
      sortOrder: cat.sortOrder,
      isActive: cat.isActive,
    }));
  }

  if (!isSupabaseConfigured()) {
    return INITIAL_CATEGORIES_SEED.filter((c) => c.isActive)
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder);
  }

  try {
    return await getCrossRequestActiveCategories();
  } catch {
    return INITIAL_CATEGORIES_SEED.filter((c) => c.isActive)
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder);
  }
}

/**
 * Retrieves all active subcategories for a given `categoryId`, ordered by `sort_order ASC`.
 * Handles categories without subcategories by returning an empty array `[]`.
 */
export async function getActiveSubcategoriesByCategoryId(
  categoryId: string,
): Promise<readonly SubcategoryItem[]> {
  if (isLaravelCatalogAdapterEnabled()) {
    const allCategories = await getActiveCategoriesWithSubcategories();
    const matched = allCategories.find((c) => c.id === categoryId);
    return matched ? matched.subcategories : [];
  }

  if (!isSupabaseConfigured()) {
    const parent = INITIAL_CATEGORIES_SEED.find(
      (c) => c.id === categoryId && c.isActive,
    );
    if (!parent) {
      return [];
    }
    return INITIAL_SUBCATEGORIES_SEED.filter(
      (s) => s.categoryId === categoryId && s.isActive,
    )
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder);
  }

  try {
    const allCategories = await getActiveCategoriesWithSubcategories();
    const matched = allCategories.find((c) => c.id === categoryId);
    if (matched) {
      return matched.subcategories;
    }

    const supabase = createSupabasePublicClient();
    const { data, error } = await supabase
      .from("subcategories")
      .select(SUBCATEGORY_SELECT_COLUMNS)
      .eq("category_id", categoryId)
      .eq("is_active", true)
      .order("sort_order", { ascending: true })
      .order("name_en", { ascending: true })
      .returns<SubcategoryRow[]>();

    if (error || !data) {
      return INITIAL_SUBCATEGORIES_SEED.filter(
        (s) => s.categoryId === categoryId && s.isActive,
      )
        .slice()
        .sort((a, b) => a.sortOrder - b.sortOrder);
    }

    return data.map(mapSubcategoryRowToItem);
  } catch {
    return INITIAL_SUBCATEGORIES_SEED.filter(
      (s) => s.categoryId === categoryId && s.isActive,
    )
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder);
  }
}

const getCrossRequestActiveCategoriesWithSubcategories = unstable_cache(
  async (): Promise<readonly CategoryWithSubcategories[]> => {
    const supabase = createSupabasePublicClient();
    const [categoriesRes, subcategoriesRes] = await Promise.all([
      supabase
        .from("categories")
        .select(CATEGORY_SELECT_COLUMNS)
        .eq("is_active", true)
        .order("sort_order", { ascending: true })
        .order("name_en", { ascending: true })
        .returns<CategoryRow[]>(),
      supabase
        .from("subcategories")
        .select(SUBCATEGORY_SELECT_COLUMNS)
        .eq("is_active", true)
        .order("sort_order", { ascending: true })
        .order("name_en", { ascending: true })
        .returns<SubcategoryRow[]>(),
    ]);

    if (
      categoriesRes.error ||
      !categoriesRes.data ||
      categoriesRes.data.length === 0
    ) {
      return assembleCategoriesWithSubcategories(
        INITIAL_CATEGORIES_SEED,
        INITIAL_SUBCATEGORIES_SEED,
        { activeOnly: true },
      );
    }

    const categories = categoriesRes.data.map(mapCategoryRowToItem);
    const subcategories = (subcategoriesRes.data ?? []).map(
      mapSubcategoryRowToItem,
    );

    // If the database has active categories but subcategories migration 000008
    // has not been executed yet, merge seed subcategories for matching slugs
    const effectiveSubcategories =
      subcategories.length > 0
        ? subcategories
        : INITIAL_SUBCATEGORIES_SEED.map((seedSub) => {
            const seedCat = INITIAL_CATEGORIES_SEED.find(
              (c) => c.id === seedSub.categoryId,
            );
            const dbCat = seedCat
              ? categories.find((c) => c.slug === seedCat.slug)
              : undefined;
            return dbCat ? { ...seedSub, categoryId: dbCat.id } : seedSub;
          });

    return assembleCategoriesWithSubcategories(
      categories,
      effectiveSubcategories,
      { activeOnly: true },
    );
  },
  ["public-active-categories-with-subcategories-v1"],
  {
    revalidate: 300,
    tags: [PUBLIC_CACHE_TAGS.catalog, PUBLIC_CACHE_TAGS.categories],
  },
);

const getCachedActiveCategoriesWithSubcategories = cache(
  async (): Promise<readonly CategoryWithSubcategories[]> =>
    fetchActiveCategoriesWithSubcategories(),
);

/**
 * Retrieves all active categories together with their associated active subcategories,
 * ordered by `sort_order ASC`. Memoized per request via `React.cache()` and cached
 * across requests via `unstable_cache` (`revalidate: 300`, invalidated by admin actions).
 * Strictly excludes inactive categories and inactive subcategories.
 */
export async function getActiveCategoriesWithSubcategories(): Promise<
  readonly CategoryWithSubcategories[]
> {
  return getCachedActiveCategoriesWithSubcategories();
}

async function fetchActiveCategoriesWithSubcategories(): Promise<
  readonly CategoryWithSubcategories[]
> {
  if (isLaravelCatalogAdapterEnabled()) {
    return fetchLaravelActiveCategoriesWithSubcategories();
  }

  if (!isSupabaseConfigured()) {
    return assembleCategoriesWithSubcategories(
      INITIAL_CATEGORIES_SEED,
      INITIAL_SUBCATEGORIES_SEED,
      { activeOnly: true },
    );
  }

  try {
    return await getCrossRequestActiveCategoriesWithSubcategories();
  } catch {
    return assembleCategoriesWithSubcategories(
      INITIAL_CATEGORIES_SEED,
      INITIAL_SUBCATEGORIES_SEED,
      { activeOnly: true },
    );
  }
}

const getCrossRequestCategoryProvidersPage = unstable_cache(
  async (
    categoryId: string,
    page: number,
    pageSize: number,
  ): Promise<{
    providers: CategoryProviderPreviewItem[];
    totalProviders: number;
  }> => {
    const supabase = createSupabasePublicClient();
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    // Include providers whose primary category matches OR who offer at least one
    // active published service in this category.
    const { data: categoryServiceProviders } = await supabase
      .from("services")
      .select("provider_id")
      .eq("category_id", categoryId)
      .eq("status", "published")
      .eq("is_active", true)
      .returns<Array<Pick<ServiceRow, "provider_id">>>();

    const safeServiceProviderIds = Array.from(
      new Set(
        (categoryServiceProviders ?? [])
          .map((row) => row.provider_id)
          .filter((id): id is string => typeof id === "string" && UUID_REGEX.test(id)),
      ),
    ).slice(0, MAX_CATEGORY_SERVICE_PROVIDER_OR_IDS);

    let providersQuery = supabase
      .from("provider_profiles")
      .select(CATEGORY_PROVIDER_PREVIEW_COLUMNS, { count: "exact" })
      .eq("is_published", true);

    if (UUID_REGEX.test(categoryId) && safeServiceProviderIds.length > 0) {
      providersQuery = providersQuery.or(
        `primary_category_id.eq.${categoryId},id.in.(${safeServiceProviderIds.join(",")})`,
      );
    } else {
      providersQuery = providersQuery.eq("primary_category_id", categoryId);
    }

    const { data: providerRows, count } = await providersQuery
      .order("created_at", { ascending: false })
      .range(from, to)
      .returns<ProviderProfileRow[]>();

    const totalProviders = count ?? 0;
    if (!providerRows || providerRows.length === 0) {
      return { providers: [], totalProviders };
    }

    const userIds = Array.from(new Set(providerRows.map((p) => p.user_id)));
    const providerIds = providerRows.map((p) => p.id);

    const [publicProfilesRes, reviewStatsByProviderId, trustMetricsByProviderId] =
      await Promise.all([
        supabase
          .from("public_profiles")
          .select("id, avatar_url")
          .in("id", userIds)
          .returns<Array<Pick<PublicProfileViewRow, "id" | "avatar_url">>>(),
        fetchVisibleReviewAggregatesByProviderIds(supabase, providerIds),
        fetchPublicProviderTrustMetricsByIds(supabase, providerIds),
      ]);

    const avatarByUserId = new Map<string, string | null>();
    for (const pub of publicProfilesRes.data ?? []) {
      avatarByUserId.set(pub.id, pub.avatar_url);
    }

    const providers: CategoryProviderPreviewItem[] = providerRows.map((p) => {
      const reviewStats = reviewStatsByProviderId.get(p.id);
      return {
        id: p.id,
        slug: p.slug,
        displayName: p.display_name,
        avatarUrl: avatarByUserId.get(p.user_id) ?? null,
        headlineAr: p.headline_ar,
        headlineEn: p.headline_en,
        primarySpecialization: p.primary_specialization,
        skills: Array.isArray(p.skills) ? p.skills : [],
        city: p.city,
        area: p.area,
        yearsOfExperience: p.years_of_experience,
        isAvailable: p.is_available,
        isVerified: p.verification_status === "verified",
        rating: reviewStats?.rating ?? null,
        reviewCount: reviewStats?.reviewCount ?? 0,
        trustMetrics: trustMetricsByProviderId.get(p.id) ?? null,
      };
    });

    return { providers, totalProviders };
  },
  ["public-category-providers-page-v3"],
  {
    revalidate: 60,
    tags: [
      PUBLIC_CACHE_TAGS.catalog,
      PUBLIC_CACHE_TAGS.categories,
      PUBLIC_CACHE_TAGS.providers,
      PUBLIC_CACHE_TAGS.services,
    ],
  },
);

const getCrossRequestCategoryServicesPage = unstable_cache(
  async (
    categoryId: string,
    page: number,
    pageSize: number,
  ): Promise<{
    services: ServiceItemViewModel[];
    totalServices: number;
  }> => {
    const supabase = createSupabasePublicClient();
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    const { data: serviceRows, count, error } = await supabase
      .from("services")
      .select(
        `${CATEGORY_SERVICE_SELECT_COLUMNS}, provider_profiles!inner(${CATEGORY_SERVICE_PROVIDER_COLUMNS})`,
        { count: "exact" },
      )
      .eq("category_id", categoryId)
      .eq("status", "published")
      .eq("is_active", true)
      .eq("provider_profiles.is_published", true)
      .order("created_at", { ascending: false })
      .range(from, to)
      .returns<CategoryServiceJoinRow[]>();

    const totalServices = count ?? 0;
    if (error || !serviceRows || serviceRows.length === 0) {
      return { services: [], totalServices };
    }

    const providerUserIds = Array.from(
      new Set(
        serviceRows
          .map((row) => {
            const prov = Array.isArray(row.provider_profiles)
              ? row.provider_profiles[0]
              : row.provider_profiles;
            return prov?.user_id;
          })
          .filter((uid): uid is string => Boolean(uid)),
      ),
    );

    const avatarByUserId = new Map<string, string | null>();
    if (providerUserIds.length > 0) {
      const { data: publicProfiles } = await supabase
        .from("public_profiles")
        .select("id, avatar_url")
        .in("id", providerUserIds)
        .returns<Array<Pick<PublicProfileViewRow, "id" | "avatar_url">>>();

      for (const pub of publicProfiles ?? []) {
        avatarByUserId.set(pub.id, pub.avatar_url);
      }
    }

    const services: ServiceItemViewModel[] = [];
    for (const row of serviceRows) {
      const providerRow = Array.isArray(row.provider_profiles)
        ? row.provider_profiles[0]
        : row.provider_profiles;

      if (!providerRow) {
        continue;
      }

      const providerSummary: ServiceProviderSummary = {
        id: providerRow.id,
        userId: providerRow.user_id,
        slug: providerRow.slug,
        displayName: providerRow.display_name,
        avatarUrl: avatarByUserId.get(providerRow.user_id) ?? null,
        headlineAr: providerRow.headline_ar,
        headlineEn: providerRow.headline_en,
        primarySpecialization: providerRow.primary_specialization,
        city: providerRow.city,
        area: providerRow.area,
        yearsOfExperience: providerRow.years_of_experience,
        isAvailable: providerRow.is_available,
        isVerified: providerRow.verification_status === "verified",
      };

      const resolvedStatus =
        row.status ?? (row.is_active ? "published" : "inactive");

      const resolvedDeliveryType =
        row.delivery_type ??
        (row.delivery_mode === "remote"
          ? "remote"
          : row.delivery_mode === "onsite"
            ? "in_person"
            : "both");

      services.push({
        id: row.id,
        slug: row.slug,
        providerId: row.provider_id,
        categoryId: row.category_id,
        subcategoryId: row.subcategory_id,
        titleAr: row.title_ar,
        titleEn: row.title_en,
        descriptionAr: row.description_ar,
        descriptionEn: row.description_en,
        pricingModel: row.pricing_model,
        priceAmount:
          row.price_amount !== null && row.price_amount !== undefined
            ? Number(row.price_amount)
            : null,
        currencyCode: row.currency_code?.trim() || "YER",
        pricingUnit: row.pricing_unit ?? null,
        deliveryMode: row.delivery_mode,
        deliveryType: resolvedDeliveryType,
        city: row.city ?? providerSummary.city ?? null,
        area: row.area ?? providerSummary.area ?? null,
        coverImageUrl: row.cover_image_url ?? null,
        status: resolvedStatus,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        category: null,
        subcategory: null,
        provider: providerSummary,
      });
    }

    return { services, totalServices };
  },
  ["public-category-services-page-v1"],
  {
    revalidate: 60,
    tags: [
      PUBLIC_CACHE_TAGS.catalog,
      PUBLIC_CACHE_TAGS.categories,
      PUBLIC_CACHE_TAGS.services,
      PUBLIC_CACHE_TAGS.providers,
    ],
  },
);

const getCachedActiveCategoryDetailBySlug = cache(
  async (
    normalizedSlug: string,
    servicesPage: number,
    providersPage: number,
    pageSize: number,
  ): Promise<CategoryDetailViewModel | null> => {
    if (isLaravelCatalogAdapterEnabled()) {
      const qs = new URLSearchParams({
        servicesPage: String(servicesPage),
        providersPage: String(providersPage),
        pageSize: String(pageSize),
      });
      const res = await laravelFetch<CategoryDetailViewModel>(
        `/api/v1/public/categories/${encodeURIComponent(normalizedSlug)}?${qs.toString()}`,
        { method: "GET" },
      );
      if (!res.ok || !res.data) {
        return null;
      }
      return res.data;
    }

    const allCategoriesWithSubs = await getActiveCategoriesWithSubcategories();

    const matchedCategory =
      allCategoriesWithSubs.find(
        (c) => c.slug === normalizedSlug && c.isActive,
      ) ?? null;

    if (!matchedCategory) {
      return null;
    }

    const allCategories: CategoryItem[] = allCategoriesWithSubs.map((cat) => ({
      id: cat.id,
      slug: cat.slug,
      nameAr: cat.nameAr,
      nameEn: cat.nameEn,
      descriptionAr: cat.descriptionAr,
      descriptionEn: cat.descriptionEn,
      iconName: cat.iconName,
      sortOrder: cat.sortOrder,
      isActive: cat.isActive,
    }));

    const categoryMeta: CategoryItem = {
      id: matchedCategory.id,
      slug: matchedCategory.slug,
      nameAr: matchedCategory.nameAr,
      nameEn: matchedCategory.nameEn,
      descriptionAr: matchedCategory.descriptionAr,
      descriptionEn: matchedCategory.descriptionEn,
      iconName: matchedCategory.iconName,
      sortOrder: matchedCategory.sortOrder,
      isActive: matchedCategory.isActive,
    };

    const subcategoryById = new Map<string, SubcategoryItem>();
    for (const sub of matchedCategory.subcategories) {
      subcategoryById.set(sub.id, sub);
    }

    let providers: CategoryProviderPreviewItem[] = [];
    let totalProviders = 0;
    let services: ServiceItemViewModel[] = [];
    let totalServices = 0;

    if (isSupabaseConfigured()) {
      try {
        const [providersResult, servicesResult] = await Promise.all([
          getCrossRequestCategoryProvidersPage(
            matchedCategory.id,
            providersPage,
            pageSize,
          ),
          getCrossRequestCategoryServicesPage(
            matchedCategory.id,
            servicesPage,
            pageSize,
          ),
        ]);
        providers = providersResult.providers;
        totalProviders = providersResult.totalProviders;
        services = servicesResult.services.map((service) => ({
          ...service,
          category: categoryMeta,
          subcategory: service.subcategoryId
            ? (subcategoryById.get(service.subcategoryId) ?? null)
            : null,
        }));
        totalServices = servicesResult.totalServices;
      } catch {
        providers = [];
        totalProviders = 0;
        services = [];
        totalServices = 0;
      }
    }

    const servicesTotalPages = Math.max(1, Math.ceil(totalServices / pageSize));
    const providersTotalPages = Math.max(
      1,
      Math.ceil(totalProviders / pageSize),
    );
    const totalPages = Math.max(servicesTotalPages, providersTotalPages);

    return {
      category: matchedCategory,
      allCategories,
      providers,
      services,
      page: servicesPage,
      servicesPage,
      providersPage,
      pageSize,
      totalProviders,
      totalServices,
      totalPages,
      servicesTotalPages,
      providersTotalPages,
    };
  },
);

/**
 * Retrieves the detail view model for a single active category by its `slug`.
 * Supports independent pagination for services (`servicesPage`) and providers
 * (`providersPage`) while remaining backward compatible with legacy `page`.
 * Deduplicated per HTTP request via `React.cache()` so `generateMetadata` and
 * the page share a single lookup, and cached across requests via `unstable_cache`.
 * Returns `null` if the category does not exist or is inactive (`is_active = false`).
 */
export async function getActiveCategoryDetailBySlug(
  slug: string,
  pagination?: {
    page?: number;
    servicesPage?: number;
    providersPage?: number;
    pageSize?: number;
  },
): Promise<CategoryDetailViewModel | null> {
  const normalizedSlug = slug.trim().toLowerCase();
  const servicesPage = Math.max(
    1,
    pagination?.servicesPage ?? pagination?.page ?? 1,
  );
  const providersPage = Math.max(1, pagination?.providersPage ?? 1);
  const pageSize = Math.max(1, Math.min(pagination?.pageSize ?? 12, 48));
  return getCachedActiveCategoryDetailBySlug(
    normalizedSlug,
    servicesPage,
    providersPage,
    pageSize,
  );
}

/**
 * Administrative query foundation: retrieves all categories and subcategories
 * (including inactive ones) strictly for authorized platform administrators.
 * Throws an error if invoked by an unauthenticated or non-admin user.
 */
export async function getAllCategoriesForAdmin(): Promise<
  readonly CategoryWithSubcategories[]
> {
  if (!isSupabaseConfigured()) {
    throw new Error("UNAUTHORIZED_OR_UNCONFIGURED");
  }

  const [supabase, authUser] = await Promise.all([
    createSupabaseServerClient(),
    getCurrentAuthUser(),
  ]);

  if (!authUser) {
    throw new Error("UNAUTHORIZED");
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, is_active")
    .eq("id", authUser.id)
    .maybeSingle<Pick<ProfileRow, "role" | "is_active">>();

  if (!profile || !profile.is_active || profile.role !== "admin") {
    throw new Error("UNAUTHORIZED");
  }

  const [categoriesRes, subcategoriesRes] = await Promise.all([
    supabase
      .from("categories")
      .select("*")
      .order("sort_order", { ascending: true })
      .order("name_en", { ascending: true })
      .returns<CategoryRow[]>(),
    supabase
      .from("subcategories")
      .select("*")
      .order("sort_order", { ascending: true })
      .order("name_en", { ascending: true })
      .returns<SubcategoryRow[]>(),
  ]);

  return assembleCategoriesWithSubcategories(
    (categoriesRes.data ?? []).map(mapCategoryRowToItem),
    (subcategoriesRes.data ?? []).map(mapSubcategoryRowToItem),
    { activeOnly: false },
  );
}
