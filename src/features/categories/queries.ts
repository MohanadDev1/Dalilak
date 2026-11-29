import { cache } from "react";
import { unstable_cache } from "next/cache";

import { getCurrentAuthUser } from "@/features/authentication/queries";
import { PUBLIC_CACHE_TAGS } from "@/lib/cache/public-cache";
import { isSupabaseConfigured } from "@/lib/env";
import {
  createSupabasePublicClient,
  createSupabaseServerClient,
} from "@/lib/supabase/server";
import type {
  CategoryRow,
  ProfileRow,
  ProviderProfileRow,
  PublicProfileViewRow,
  SubcategoryRow,
} from "@/types";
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
  "id, user_id, slug, display_name, headline_ar, headline_en, primary_specialization, city, area, years_of_experience, is_available, verification_status";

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
export async function getActiveCategories(): Promise<readonly CategoryItem[]> {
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

    const { data: providerRows, count } = await supabase
      .from("provider_profiles")
      .select(CATEGORY_PROVIDER_PREVIEW_COLUMNS, { count: "exact" })
      .eq("is_published", true)
      .eq("primary_category_id", categoryId)
      .order("created_at", { ascending: false })
      .range(from, to)
      .returns<ProviderProfileRow[]>();

    const totalProviders = count ?? 0;
    if (!providerRows || providerRows.length === 0) {
      return { providers: [], totalProviders };
    }

    const userIds = providerRows.map((p) => p.user_id);
    const { data: publicProfiles } = await supabase
      .from("public_profiles")
      .select("id, avatar_url")
      .in("id", userIds)
      .returns<Array<Pick<PublicProfileViewRow, "id" | "avatar_url">>>();

    const avatarByUserId = new Map<string, string | null>();
    for (const pub of publicProfiles ?? []) {
      avatarByUserId.set(pub.id, pub.avatar_url);
    }

    const providers: CategoryProviderPreviewItem[] = providerRows.map((p) => ({
      id: p.id,
      slug: p.slug,
      displayName: p.display_name,
      avatarUrl: avatarByUserId.get(p.user_id) ?? null,
      headlineAr: p.headline_ar,
      headlineEn: p.headline_en,
      primarySpecialization: p.primary_specialization,
      city: p.city,
      area: p.area,
      yearsOfExperience: p.years_of_experience,
      isAvailable: p.is_available,
      isVerified: p.verification_status === "verified",
    }));

    return { providers, totalProviders };
  },
  ["public-category-providers-page-v1"],
  {
    revalidate: 60,
    tags: [
      PUBLIC_CACHE_TAGS.catalog,
      PUBLIC_CACHE_TAGS.categories,
      PUBLIC_CACHE_TAGS.providers,
    ],
  },
);

const getCachedActiveCategoryDetailBySlug = cache(
  async (
    normalizedSlug: string,
    page: number,
    pageSize: number,
  ): Promise<CategoryDetailViewModel | null> => {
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

    let providers: CategoryProviderPreviewItem[] = [];
    let totalProviders = 0;

    if (isSupabaseConfigured()) {
      try {
        const result = await getCrossRequestCategoryProvidersPage(
          matchedCategory.id,
          page,
          pageSize,
        );
        providers = result.providers;
        totalProviders = result.totalProviders;
      } catch {
        providers = [];
        totalProviders = 0;
      }
    }

    const totalPages = Math.max(1, Math.ceil(totalProviders / pageSize));

    return {
      category: matchedCategory,
      allCategories,
      providers,
      page,
      pageSize,
      totalProviders,
      totalPages,
    };
  },
);

/**
 * Retrieves the detail view model for a single active category by its `slug`.
 * Deduplicated per HTTP request via `React.cache()` so `generateMetadata` and
 * the page share a single lookup, and cached across requests via `unstable_cache`.
 * Returns `null` if the category does not exist or is inactive (`is_active = false`).
 */
export async function getActiveCategoryDetailBySlug(
  slug: string,
  pagination?: { page?: number; pageSize?: number },
): Promise<CategoryDetailViewModel | null> {
  const normalizedSlug = slug.trim().toLowerCase();
  const page = Math.max(1, pagination?.page ?? 1);
  const pageSize = Math.max(1, Math.min(pagination?.pageSize ?? 12, 48));
  return getCachedActiveCategoryDetailBySlug(normalizedSlug, page, pageSize);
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
