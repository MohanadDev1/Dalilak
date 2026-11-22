"use server";

import { getActiveCategoriesWithSubcategories } from "@/features/categories";
import type { CategoryWithSubcategories } from "@/features/categories/types";
import type {
  ProviderCategoryOption,
  PublicProviderProfileViewModel,
} from "@/features/providers/types";
import { buildSearchSuggestionChips } from "@/features/search";
import type { SearchSuggestionChip } from "@/features/search/types";
import { isSupabaseConfigured } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type {
  ProviderProfileRow,
  PublicProfileViewRow,
  ReviewRow,
} from "@/types";

export interface HomeLandingData {
  categories: readonly CategoryWithSubcategories[];
  searchSuggestions: readonly SearchSuggestionChip[];
  featuredProviders: readonly PublicProviderProfileViewModel[];
}

const MAX_FEATURED_PROVIDERS = 6;
const FEATURED_PROVIDERS_POOL_LIMIT = 24;

/**
 * Fetches real published provider profiles (`is_published = true`) using only
 * sanitized public projections (`public_profiles`, active `categories`, visible `reviews`).
 * Returns an empty array when Supabase is unconfigured or no providers are published.
 */
export async function getFeaturedProvidersAction(): Promise<
  readonly PublicProviderProfileViewModel[]
> {
  if (!isSupabaseConfigured()) {
    return [];
  }

  try {
    const [supabase, categories] = await Promise.all([
      createSupabaseServerClient(),
      getActiveCategoriesWithSubcategories(),
    ]);

    const { data: providerRows, error } = await supabase
      .from("provider_profiles")
      .select(
        "id, user_id, slug, display_name, headline_ar, headline_en, bio_ar, bio_en, primary_category_id, primary_specialization, skills, years_of_experience, experience_summary, city, area, delivery_preference, verification_status, verified_at, is_available, is_published, created_at",
      )
      .eq("is_published", true)
      .order("created_at", { ascending: false })
      .limit(FEATURED_PROVIDERS_POOL_LIMIT)
      .returns<ProviderProfileRow[]>();

    if (error || !providerRows || providerRows.length === 0) {
      return [];
    }

    const userIds = Array.from(new Set(providerRows.map((p) => p.user_id)));
    const providerIds = providerRows.map((p) => p.id);

    const [publicProfilesRes, reviewsRes] = await Promise.all([
      supabase
        .from("public_profiles")
        .select("id, avatar_url, city, area")
        .in("id", userIds)
        .returns<Array<Pick<PublicProfileViewRow, "id" | "avatar_url" | "city" | "area">>>(),
      supabase
        .from("reviews")
        .select("provider_id, rating")
        .in("provider_id", providerIds)
        .eq("is_visible", true)
        .returns<Array<Pick<ReviewRow, "provider_id" | "rating">>>(),
    ]);

    const profileMap = new Map<
      string,
      Pick<PublicProfileViewRow, "id" | "avatar_url" | "city" | "area">
    >();
    for (const pub of publicProfilesRes.data ?? []) {
      profileMap.set(pub.id, pub);
    }

    const reviewStatsByProvider = new Map<
      string,
      { sum: number; count: number }
    >();
    for (const review of reviewsRes.data ?? []) {
      const numericRating = Number(review.rating);
      if (!Number.isFinite(numericRating) || numericRating <= 0) continue;
      const existing = reviewStatsByProvider.get(review.provider_id);
      if (existing) {
        existing.sum += numericRating;
        existing.count += 1;
      } else {
        reviewStatsByProvider.set(review.provider_id, {
          sum: numericRating,
          count: 1,
        });
      }
    }

    const categoryMap = new Map<string, ProviderCategoryOption>();
    for (const cat of categories) {
      const option: ProviderCategoryOption = {
        id: cat.id,
        slug: cat.slug,
        nameAr: cat.nameAr,
        nameEn: cat.nameEn,
      };
      categoryMap.set(cat.id, option);
      categoryMap.set(cat.slug, option);
    }

    const activeProviderRows = !publicProfilesRes.error
      ? providerRows.filter((p) => profileMap.has(p.user_id))
      : providerRows;

    const viewModels: PublicProviderProfileViewModel[] =
      activeProviderRows.map((provider) => {
        const pub = profileMap.get(provider.user_id);
        const reviewStats = reviewStatsByProvider.get(provider.id);
        const rating =
          reviewStats && reviewStats.count > 0
            ? Math.round((reviewStats.sum / reviewStats.count) * 10) / 10
            : null;
        const reviewCount = reviewStats?.count ?? 0;

        const primaryCategory = provider.primary_category_id
          ? (categoryMap.get(provider.primary_category_id) ?? null)
          : null;

        return {
          id: provider.id,
          userId: provider.user_id,
          slug: provider.slug,
          displayName: provider.display_name,
          avatarUrl: pub?.avatar_url ?? null,
          headlineAr: provider.headline_ar,
          headlineEn: provider.headline_en,
          bioAr: provider.bio_ar,
          bioEn: provider.bio_en,
          primaryCategory,
          primarySpecialization: provider.primary_specialization,
          skills: Array.isArray(provider.skills) ? provider.skills : [],
          yearsOfExperience: provider.years_of_experience,
          experienceSummary: provider.experience_summary,
          city: provider.city ?? pub?.city ?? null,
          area: provider.area ?? pub?.area ?? null,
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
        };
      },
    );

    // Prioritize verified, available, reviewed, and experienced real providers
    viewModels.sort((a, b) => {
      const verifiedDiff =
        Number(b.verificationStatus === "verified") -
        Number(a.verificationStatus === "verified");
      if (verifiedDiff !== 0) return verifiedDiff;

      const availableDiff = Number(b.isAvailable) - Number(a.isAvailable);
      if (availableDiff !== 0) return availableDiff;

      const ratingA = a.rating ?? 0;
      const ratingB = b.rating ?? 0;
      if (ratingB !== ratingA) return ratingB - ratingA;

      if (b.yearsOfExperience !== a.yearsOfExperience) {
        return b.yearsOfExperience - a.yearsOfExperience;
      }

      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

    return viewModels.slice(0, MAX_FEATURED_PROVIDERS);
  } catch {
    return [];
  }
}

/**
 * Loads genuine public marketplace data for the landing page:
 * active categories, category-derived search suggestions, and published providers.
 */
export async function getHomeLandingDataAction(): Promise<HomeLandingData> {
  const [categories, featuredProviders] = await Promise.all([
    getActiveCategoriesWithSubcategories(),
    getFeaturedProvidersAction(),
  ]);

  const searchSuggestions = buildSearchSuggestionChips(categories, 6);

  return {
    categories,
    searchSuggestions,
    featuredProviders,
  };
}
