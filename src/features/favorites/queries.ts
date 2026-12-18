import "server-only";

import { getAuthenticatedAccountContext } from "@/features/authentication/queries";
import { getActiveCategoriesWithSubcategories } from "@/features/categories/queries";
import type {
  ProviderCategoryOption,
  PublicProviderProfileViewModel,
} from "@/features/providers/types";
import {
  isLaravelAuthAdapterEnabled,
  isLaravelCatalogAdapterEnabled,
  isSupabaseConfigured,
} from "@/lib/env";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
import {
  createSupabasePublicClient,
  createSupabaseServerClient,
} from "@/lib/supabase/server";
import type {
  ProviderProfileRow,
  PublicProfileViewRow,
  ReviewRow,
} from "@/types";
import {
  FAVORITES_DEFAULT_PAGE_SIZE,
  FAVORITES_MAX_PAGE_SIZE,
} from "./constants";
import {
  normalizeBatchProviderIds,
  reconcileFavoriteItems,
  userFavoritesPageParamsSchema,
} from "./schemas";
import type { FavoriteBatchContext, UserFavoritesPageData } from "./types";

const PROVIDER_PUBLIC_COLUMNS =
  "id, user_id, slug, display_name, headline_ar, headline_en, bio_ar, bio_en, primary_category_id, primary_specialization, skills, years_of_experience, experience_summary, city, area, delivery_preference, verification_status, verified_at, is_available, is_published, created_at";

function isMissingFavoritesTableError(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    Boolean(
      error.message?.includes("provider_favorites") &&
        (error.message.includes("does not exist") ||
          error.message.includes("schema cache")),
    )
  );
}

/**
 * Fetches favorite membership in ONE batched query strictly for the provided
 * page's provider IDs (`providerIds`) — eliminating N+1 queries and NEVER
 * touching shared `unstable_cache`.
 *
 * - For guests or inactive accounts: returns empty immediately with ZERO DB queries.
 * - Uses normal session-bound RLS client (`createSupabaseServerClient`), never `service_role`.
 */
export async function getFavoriteProviderIds(
  providerIds: readonly string[],
): Promise<FavoriteBatchContext> {
  if (isLaravelCatalogAdapterEnabled() || isLaravelAuthAdapterEnabled()) {
    try {
      const token = await getLaravelSessionToken();
      if (!token) {
        return {
          isAuthenticated: false,
          currentUserId: null,
          ownProviderId: null,
          favoriteIds: [],
        };
      }

      const rawAuthContext = await getAuthenticatedAccountContext();
      const authContext = rawAuthContext?.isAccountActive
        ? rawAuthContext
        : null;
      if (!authContext) {
        return {
          isAuthenticated: false,
          currentUserId: null,
          ownProviderId: null,
          favoriteIds: [],
        };
      }

      const ownProviderId = authContext.providerProfile?.id ?? null;
      const validIds = normalizeBatchProviderIds(providerIds);
      if (validIds.length === 0) {
        return {
          isAuthenticated: true,
          currentUserId: authContext.userId,
          ownProviderId,
          favoriteIds: [],
        };
      }

      const res = await laravelFetch<FavoriteBatchContext>(
        `/api/v1/favorites/providers?providerIds=${encodeURIComponent(validIds.join(","))}`,
        {
          method: "GET",
          bearerToken: token,
        },
      );

      if (!res.ok || !res.data) {
        return {
          isAuthenticated: true,
          currentUserId: authContext.userId,
          ownProviderId,
          favoriteIds: [],
        };
      }

      return {
        isAuthenticated: true,
        currentUserId: authContext.userId,
        ownProviderId: res.data.ownProviderId ?? ownProviderId,
        favoriteIds: Array.isArray(res.data.favoriteIds)
          ? res.data.favoriteIds
          : [],
      };
    } catch {
      return {
        isAuthenticated: false,
        currentUserId: null,
        ownProviderId: null,
        favoriteIds: [],
      };
    }
  }

  if (!isSupabaseConfigured()) {
    return {
      isAuthenticated: false,
      currentUserId: null,
      ownProviderId: null,
      favoriteIds: [],
    };
  }

  try {
    const rawAuthContext = await getAuthenticatedAccountContext();
    const authContext = rawAuthContext?.isAccountActive ? rawAuthContext : null;

    if (!authContext) {
      return {
        isAuthenticated: false,
        currentUserId: null,
        ownProviderId: null,
        favoriteIds: [],
      };
    }

    const ownProviderId = authContext.providerProfile?.id ?? null;
    const validIds = normalizeBatchProviderIds(providerIds);

    if (validIds.length === 0) {
      return {
        isAuthenticated: true,
        currentUserId: authContext.userId,
        ownProviderId,
        favoriteIds: [],
      };
    }

    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("provider_favorites")
      .select("provider_id")
      .eq("user_id", authContext.userId)
      .in("provider_id", validIds)
      .returns<Array<{ provider_id: string }>>();

    if (error || !data) {
      return {
        isAuthenticated: true,
        currentUserId: authContext.userId,
        ownProviderId,
        favoriteIds: [],
      };
    }

    return {
      isAuthenticated: true,
      currentUserId: authContext.userId,
      ownProviderId,
      favoriteIds: data.map((row) => row.provider_id),
    };
  } catch {
    return {
      isAuthenticated: false,
      currentUserId: null,
      ownProviderId: null,
      favoriteIds: [],
    };
  }
}

/**
 * Fetches the authenticated user's paginated personal saved providers list
 * (`/[locale]/customer/favorites`) ordered chronologically (`created_at DESC`).
 *
 * Security & Privacy Guarantees:
 * - Reads `public.provider_favorites` via the user's normal RLS session client.
 * - Hydrates provider cards strictly through the **public anon RLS client**
 *   (`createSupabasePublicClient()`), ensuring unpublished or suspended
 *   providers NEVER leak private details (even if the viewer is an admin) and
 *   instead render cleanly as removable unavailable placeholders.
 * - Zero N+1 queries: loads page providers, avatars, categories, and review
 *   averages in batched parallel queries.
 */
export async function getUserProviderFavorites(params?: {
  page?: number;
  pageSize?: number;
}): Promise<UserFavoritesPageData> {
  const parsedParams = userFavoritesPageParamsSchema.safeParse({
    page: params?.page ?? 1,
    pageSize: params?.pageSize ?? FAVORITES_DEFAULT_PAGE_SIZE,
  });

  const page = parsedParams.success ? parsedParams.data.page : 1;
  const pageSize = parsedParams.success
    ? Math.min(parsedParams.data.pageSize, FAVORITES_MAX_PAGE_SIZE)
    : FAVORITES_DEFAULT_PAGE_SIZE;

  const emptyResult: UserFavoritesPageData = {
    items: [],
    totalCount: 0,
    page,
    pageSize,
    totalPages: 0,
    hasNextPage: false,
    hasPreviousPage: page > 1,
    isSchemaUnavailable: false,
  };

  if (isLaravelCatalogAdapterEnabled() || isLaravelAuthAdapterEnabled()) {
    try {
      const token = await getLaravelSessionToken();
      if (!token) {
        return emptyResult;
      }

      const qs = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
      });
      const res = await laravelFetch<UserFavoritesPageData>(
        `/api/v1/favorites/providers?${qs.toString()}`,
        {
          method: "GET",
          bearerToken: token,
        },
      );

      if (res.ok && res.data) {
        return res.data;
      }
      return emptyResult;
    } catch {
      return emptyResult;
    }
  }

  if (!isSupabaseConfigured()) {
    return emptyResult;
  }

  try {
    const rawAuthContext = await getAuthenticatedAccountContext();
    const authContext = rawAuthContext?.isAccountActive ? rawAuthContext : null;
    if (!authContext) {
      return emptyResult;
    }

    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    const sessionSupabase = await createSupabaseServerClient();
    const {
      data: favoriteRows,
      count,
      error: favoritesError,
    } = await sessionSupabase
      .from("provider_favorites")
      .select("provider_id, created_at", { count: "exact" })
      .eq("user_id", authContext.userId)
      .order("created_at", { ascending: false })
      .order("provider_id", { ascending: true })
      .range(from, to)
      .returns<Array<{ provider_id: string; created_at: string }>>();

    if (favoritesError) {
      if (isMissingFavoritesTableError(favoritesError)) {
        return { ...emptyResult, isSchemaUnavailable: true };
      }
      return emptyResult;
    }

    const rows = favoriteRows ?? [];
    const totalCount = Math.max(0, count ?? rows.length);
    const totalPages = totalCount > 0 ? Math.ceil(totalCount / pageSize) : 0;

    if (rows.length === 0) {
      return {
        items: [],
        totalCount,
        page,
        pageSize,
        totalPages,
        hasNextPage: false,
        hasPreviousPage: page > 1,
        isSchemaUnavailable: false,
      };
    }

    const pageProviderIds = rows.map((r) => r.provider_id);

    // Strictly hydrate through public anon client so unpublished or suspended
    // providers are NEVER revealed through personal favorites!
    const publicSupabase = createSupabasePublicClient();

    const [providersRes, reviewsRes, categoriesHierarchy] = await Promise.all([
      publicSupabase
        .from("provider_profiles")
        .select(PROVIDER_PUBLIC_COLUMNS)
        .in("id", pageProviderIds)
        .eq("is_published", true)
        .returns<ProviderProfileRow[]>(),
      publicSupabase
        .from("reviews")
        .select("provider_id, rating")
        .in("provider_id", pageProviderIds)
        .eq("is_visible", true)
        .returns<Array<Pick<ReviewRow, "provider_id" | "rating">>>(),
      getActiveCategoriesWithSubcategories(),
    ]);

    const publishedProviders = providersRes.data ?? [];
    const providerUserIds = Array.from(
      new Set(publishedProviders.map((p) => p.user_id)),
    );

    const avatarByUserId = new Map<string, string | null>();
    if (providerUserIds.length > 0) {
      const { data: publicProfiles } = await publicSupabase
        .from("public_profiles")
        .select("id, avatar_url")
        .in("id", providerUserIds)
        .returns<Array<Pick<PublicProfileViewRow, "id" | "avatar_url">>>();

      for (const pub of publicProfiles ?? []) {
        avatarByUserId.set(pub.id, pub.avatar_url);
      }
    }

    const categoryById = new Map<string, ProviderCategoryOption>();
    for (const cat of categoriesHierarchy) {
      const opt: ProviderCategoryOption = {
        id: cat.id,
        slug: cat.slug,
        nameAr: cat.nameAr,
        nameEn: cat.nameEn,
      };
      categoryById.set(cat.id, opt);
      categoryById.set(cat.slug, opt);
    }

    // Aggregate verified visible review averages per provider (single pass)
    const reviewTotals = new Map<string, { sum: number; count: number }>();
    for (const rev of reviewsRes.data ?? []) {
      const ratingVal = Number(rev.rating);
      if (!Number.isFinite(ratingVal) || ratingVal <= 0) continue;
      const prev = reviewTotals.get(rev.provider_id) ?? { sum: 0, count: 0 };
      prev.sum += ratingVal;
      prev.count += 1;
      reviewTotals.set(rev.provider_id, prev);
    }

    const publicProvidersById = new Map<string, PublicProviderProfileViewModel>();
    for (const provider of publishedProviders) {
      const revStats = reviewTotals.get(provider.id);
      const reviewCount = revStats?.count ?? 0;
      const rating =
        reviewCount > 0 && revStats
          ? Math.round((revStats.sum / reviewCount) * 10) / 10
          : null;

      publicProvidersById.set(provider.id, {
        id: provider.id,
        userId: provider.user_id,
        slug: provider.slug,
        displayName: provider.display_name,
        avatarUrl: avatarByUserId.get(provider.user_id) ?? null,
        headlineAr: provider.headline_ar,
        headlineEn: provider.headline_en,
        bioAr: provider.bio_ar,
        bioEn: provider.bio_en,
        primaryCategory: provider.primary_category_id
          ? (categoryById.get(provider.primary_category_id) ?? null)
          : null,
        primarySpecialization: provider.primary_specialization,
        skills: Array.isArray(provider.skills) ? provider.skills : [],
        yearsOfExperience: provider.years_of_experience,
        experienceSummary: provider.experience_summary,
        city: provider.city,
        area: provider.area,
        deliveryPreference: provider.delivery_preference ?? "both",
        verificationStatus: provider.verification_status,
        verifiedAt: provider.verified_at,
        isAvailable: provider.is_available,
        isPublished: provider.is_published,
        isOwnerPreview: false,
        createdAt: provider.created_at,
        qualifications: [],
        services: [],
        portfolioItems: [],
        reviews: [],
        rating,
        reviewCount,
      });
    }

    const items = reconcileFavoriteItems(rows, publicProvidersById);

    return {
      items,
      totalCount,
      page,
      pageSize,
      totalPages,
      hasNextPage: page < totalPages,
      hasPreviousPage: page > 1,
      isSchemaUnavailable: false,
    };
  } catch {
    return emptyResult;
  }
}
