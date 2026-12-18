"use server";

import { unstable_cache } from "next/cache";

import { getActiveCategoriesWithSubcategories } from "@/features/categories/queries";
import type { CategoryWithSubcategories } from "@/features/categories/types";
import type {
  ProviderCategoryOption,
  PublicProviderProfileViewModel,
} from "@/features/providers/types";
import type { SearchSuggestionChip } from "@/features/search/types";
import { buildSearchSuggestionChips } from "@/features/search/utils";
import { PUBLIC_CACHE_TAGS } from "@/lib/cache/public-cache";
import {
  isLaravelCatalogAdapterEnabled,
  isSupabaseConfigured,
} from "@/lib/env";
import { laravelFetch } from "@/lib/laravel/client";
import { createSupabasePublicClient } from "@/lib/supabase/server";
import type {
  ProviderDeliveryPreference,
  ProviderProfileRow,
  PublicProfileViewRow,
  ReviewRow,
  ServicePricingModel,
  ServiceRow,
} from "@/types";

export interface HomeShowcaseServiceCard {
  kind: "service";
  id: string;
  slug: string;
  titleAr: string;
  titleEn: string | null;
  descriptionAr: string;
  descriptionEn: string | null;
  coverImageUrl: string | null;
  pricingModel: ServicePricingModel;
  priceAmount: number | null;
  currencyCode: string;
  pricingUnit: string | null;
  deliveryType: ProviderDeliveryPreference;
  city: string | null;
  categoryNameAr: string | null;
  categoryNameEn: string | null;
  providerDisplayName: string;
  providerAvatarUrl: string | null;
  providerIsVerified: boolean;
  providerRating: number | null;
  providerReviewCount: number;
}

export interface HomeShowcaseProviderCard {
  kind: "provider";
  id: string;
  slug: string;
  displayName: string;
  avatarUrl: string | null;
  headlineAr: string | null;
  headlineEn: string | null;
  primarySpecialization: string | null;
  categoryNameAr: string | null;
  categoryNameEn: string | null;
  city: string | null;
  area: string | null;
  yearsOfExperience: number;
  isVerified: boolean;
  isAvailable: boolean;
  skills: readonly string[];
  rating: number | null;
  reviewCount: number;
}

export interface HomeShowcasePortfolioCard {
  kind: "portfolio";
  id: string;
  title: string;
  description: string | null;
  imageUrl: string;
  providerSlug: string;
  providerDisplayName: string;
  providerAvatarUrl: string | null;
  providerIsVerified: boolean;
  categoryNameAr: string | null;
  categoryNameEn: string | null;
}

export type HomeShowcaseCardItem =
  | HomeShowcaseServiceCard
  | HomeShowcaseProviderCard
  | HomeShowcasePortfolioCard;

export interface HomeLandingData {
  categories: readonly CategoryWithSubcategories[];
  searchSuggestions: readonly SearchSuggestionChip[];
  featuredProviders: readonly PublicProviderProfileViewModel[];
  showcaseItems: readonly HomeShowcaseCardItem[];
}

const MAX_FEATURED_PROVIDERS = 6;
const FEATURED_PROVIDERS_POOL_LIMIT = 24;
const MAX_SHOWCASE_ITEMS = 9;

interface RawPortfolioShowcaseRow {
  id: string;
  provider_id: string;
  title?: string | null;
  title_ar?: string | null;
  description?: string | null;
  description_ar?: string | null;
  image_url?: string | null;
  cover_image_url?: string | null;
  is_published: boolean;
  created_at: string;
}

async function assembleFeaturedProviders(
  supabase: ReturnType<typeof createSupabasePublicClient>,
  categories: readonly CategoryWithSubcategories[],
  providerRows: ProviderProfileRow[] | null,
): Promise<readonly PublicProviderProfileViewModel[]> {
  if (!providerRows || providerRows.length === 0) {
    return [];
  }

  const userIds = Array.from(new Set(providerRows.map((p) => p.user_id)));
  const providerIds = providerRows.map((p) => p.id);

  const [publicProfilesRes, reviewsRes] = await Promise.all([
    supabase
      .from("public_profiles")
      .select("id, avatar_url, city, area")
      .in("id", userIds)
      .returns<
        Array<Pick<PublicProfileViewRow, "id" | "avatar_url" | "city" | "area">>
      >(),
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

  const viewModels: PublicProviderProfileViewModel[] = activeProviderRows.map(
    (provider) => {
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
}

const getCachedFeaturedProviders = unstable_cache(
  async (): Promise<readonly PublicProviderProfileViewModel[]> => {
    const supabase = createSupabasePublicClient();
    const [categories, providerRes] = await Promise.all([
      getActiveCategoriesWithSubcategories(),
      supabase
        .from("provider_profiles")
        .select(
          "id, user_id, slug, display_name, headline_ar, headline_en, bio_ar, bio_en, primary_category_id, primary_specialization, skills, years_of_experience, experience_summary, city, area, delivery_preference, verification_status, verified_at, is_available, is_published, created_at",
        )
        .eq("is_published", true)
        .order("created_at", { ascending: false })
        .limit(FEATURED_PROVIDERS_POOL_LIMIT)
        .returns<ProviderProfileRow[]>(),
    ]);

    if (providerRes.error) {
      return [];
    }

    return assembleFeaturedProviders(supabase, categories, providerRes.data);
  },
  ["public-home-featured-providers-v1"],
  {
    revalidate: 60,
    tags: [
      PUBLIC_CACHE_TAGS.catalog,
      PUBLIC_CACHE_TAGS.home,
      PUBLIC_CACHE_TAGS.providers,
      PUBLIC_CACHE_TAGS.categories,
      PUBLIC_CACHE_TAGS.reviews,
    ],
  },
);

/**
 * Fetches real published provider profiles (`is_published = true`) using only
 * sanitized public projections (`public_profiles`, active `categories`, visible `reviews`).
 * Returns an empty array when Supabase is unconfigured or no providers are published.
 */
export async function getFeaturedProvidersAction(): Promise<
  readonly PublicProviderProfileViewModel[]
> {
  if (isLaravelCatalogAdapterEnabled()) {
    try {
      const res = await laravelFetch<HomeLandingData>("/api/v1/public/home", {
        method: "GET",
      });
      return res.ok && Array.isArray(res.data?.featuredProviders)
        ? res.data.featuredProviders
        : [];
    } catch {
      return [];
    }
  }

  if (!isSupabaseConfigured()) {
    return [];
  }

  try {
    return await getCachedFeaturedProviders();
  } catch {
    return [];
  }
}

/**
 * Assembles a balanced showcase carousel from already-fetched real services,
 * featured specialists, and published portfolio items across active categories.
 * Strictly returns only real database records (never fabricates items or ratings).
 */
function assembleHomepageShowcaseItems(
  categories: readonly CategoryWithSubcategories[],
  featuredProviders: readonly PublicProviderProfileViewModel[],
  serviceRows: readonly ServiceRow[],
  portfolioRows: readonly RawPortfolioShowcaseRow[],
): readonly HomeShowcaseCardItem[] {
  const providerById = new Map<string, PublicProviderProfileViewModel>();
  for (const provider of featuredProviders) {
    providerById.set(provider.id, provider);
  }

  const categoryById = new Map<string, { nameAr: string; nameEn: string }>();
  for (const cat of categories) {
    categoryById.set(cat.id, { nameAr: cat.nameAr, nameEn: cat.nameEn });
    categoryById.set(cat.slug, { nameAr: cat.nameAr, nameEn: cat.nameEn });
  }

  // Select diverse published services (preferring 1 per category first, then filling remaining)
  const publishedServices = serviceRows.filter((svc) =>
    providerById.has(svc.provider_id),
  );
  const pickedServices: HomeShowcaseServiceCard[] = [];
  const seenCategories = new Set<string>();
  const remainingServices: ServiceRow[] = [];

  for (const svc of publishedServices) {
    if (!seenCategories.has(svc.category_id) && pickedServices.length < 5) {
      seenCategories.add(svc.category_id);
      const prov = providerById.get(svc.provider_id);
      if (!prov) continue;
      const cat = categoryById.get(svc.category_id);
      const resolvedDeliveryType: ProviderDeliveryPreference =
        svc.delivery_type ??
        (svc.delivery_mode === "remote"
          ? "remote"
          : svc.delivery_mode === "onsite"
            ? "in_person"
            : "both");
      pickedServices.push({
        kind: "service",
        id: svc.id,
        slug: svc.slug,
        titleAr: svc.title_ar,
        titleEn: svc.title_en,
        descriptionAr: svc.description_ar,
        descriptionEn: svc.description_en,
        coverImageUrl: svc.cover_image_url ?? null,
        pricingModel: svc.pricing_model,
        priceAmount:
          svc.price_amount !== null && svc.price_amount !== undefined
            ? Number(svc.price_amount)
            : null,
        currencyCode: svc.currency_code?.trim() || "YER",
        pricingUnit: svc.pricing_unit ?? null,
        deliveryType: resolvedDeliveryType,
        city: svc.city ?? prov.city ?? null,
        categoryNameAr: cat?.nameAr ?? null,
        categoryNameEn: cat?.nameEn ?? null,
        providerDisplayName: prov.displayName,
        providerAvatarUrl: prov.avatarUrl,
        providerIsVerified: prov.verificationStatus === "verified",
        providerRating: prov.rating,
        providerReviewCount: prov.reviewCount,
      });
    } else {
      remainingServices.push(svc);
    }
  }

  // Build provider showcase cards from top featured providers
  const providerCards: HomeShowcaseProviderCard[] = featuredProviders
    .slice(0, 3)
    .map((p) => ({
      kind: "provider",
      id: p.id,
      slug: p.slug,
      displayName: p.displayName,
      avatarUrl: p.avatarUrl,
      headlineAr: p.headlineAr,
      headlineEn: p.headlineEn,
      primarySpecialization: p.primarySpecialization,
      categoryNameAr: p.primaryCategory?.nameAr ?? null,
      categoryNameEn: p.primaryCategory?.nameEn ?? null,
      city: p.city,
      area: p.area,
      yearsOfExperience: p.yearsOfExperience,
      isVerified: p.verificationStatus === "verified",
      isAvailable: p.isAvailable,
      skills: p.skills.slice(0, 3),
      rating: p.rating,
      reviewCount: p.reviewCount,
    }));

  // Build portfolio highlight cards (deduplicating by provider so variety stays high)
  const portfolioCards: HomeShowcasePortfolioCard[] = [];
  const seenPortfolioProviders = new Set<string>();
  for (const row of portfolioRows) {
    if (portfolioCards.length >= 2) break;
    const prov = providerById.get(row.provider_id);
    const imageUrl = row.image_url ?? row.cover_image_url ?? "";
    const title = row.title ?? row.title_ar ?? "";
    if (!prov || !imageUrl || !title) continue;
    if (seenPortfolioProviders.has(row.provider_id)) continue;
    seenPortfolioProviders.add(row.provider_id);

    portfolioCards.push({
      kind: "portfolio",
      id: row.id,
      title,
      description: row.description ?? row.description_ar ?? null,
      imageUrl,
      providerSlug: prov.slug,
      providerDisplayName: prov.displayName,
      providerAvatarUrl: prov.avatarUrl,
      providerIsVerified: prov.verificationStatus === "verified",
      categoryNameAr: prov.primaryCategory?.nameAr ?? null,
      categoryNameEn: prov.primaryCategory?.nameEn ?? null,
    });
  }

  // Interleave service -> provider -> service -> portfolio for an engaging, balanced showcase deck
  const interleaved: HomeShowcaseCardItem[] = [];
  let sIdx = 0;
  let pIdx = 0;
  let fIdx = 0;

  while (
    interleaved.length < MAX_SHOWCASE_ITEMS &&
    (sIdx < pickedServices.length ||
      pIdx < providerCards.length ||
      fIdx < portfolioCards.length)
  ) {
    if (sIdx < pickedServices.length) {
      const item = pickedServices[sIdx++];
      if (item) interleaved.push(item);
    }
    if (interleaved.length < MAX_SHOWCASE_ITEMS && pIdx < providerCards.length) {
      const item = providerCards[pIdx++];
      if (item) interleaved.push(item);
    }
    if (interleaved.length < MAX_SHOWCASE_ITEMS && sIdx < pickedServices.length) {
      const item = pickedServices[sIdx++];
      if (item) interleaved.push(item);
    }
    if (interleaved.length < MAX_SHOWCASE_ITEMS && fIdx < portfolioCards.length) {
      const item = portfolioCards[fIdx++];
      if (item) interleaved.push(item);
    }
  }

  // If very few providers/portfolios exist, top up from remaining real published services
  for (const svc of remainingServices) {
    if (interleaved.length >= MAX_SHOWCASE_ITEMS) break;
    const prov = providerById.get(svc.provider_id);
    if (!prov) continue;
    const cat = categoryById.get(svc.category_id);
    const resolvedDeliveryType: ProviderDeliveryPreference =
      svc.delivery_type ??
      (svc.delivery_mode === "remote"
        ? "remote"
        : svc.delivery_mode === "onsite"
          ? "in_person"
          : "both");
    interleaved.push({
      kind: "service",
      id: svc.id,
      slug: svc.slug,
      titleAr: svc.title_ar,
      titleEn: svc.title_en,
      descriptionAr: svc.description_ar,
      descriptionEn: svc.description_en,
      coverImageUrl: svc.cover_image_url ?? null,
      pricingModel: svc.pricing_model,
      priceAmount:
        svc.price_amount !== null && svc.price_amount !== undefined
          ? Number(svc.price_amount)
          : null,
      currencyCode: svc.currency_code?.trim() || "YER",
      pricingUnit: svc.pricing_unit ?? null,
      deliveryType: resolvedDeliveryType,
      city: svc.city ?? prov.city ?? null,
      categoryNameAr: cat?.nameAr ?? null,
      categoryNameEn: cat?.nameEn ?? null,
      providerDisplayName: prov.displayName,
      providerAvatarUrl: prov.avatarUrl,
      providerIsVerified: prov.verificationStatus === "verified",
      providerRating: prov.rating,
      providerReviewCount: prov.reviewCount,
    });
  }

  return interleaved;
}

const getCachedHomeLandingData = unstable_cache(
  async (): Promise<HomeLandingData> => {
    const supabase = createSupabasePublicClient();

    // Tier 1: Fetch categories, published providers, published services, and
    // published portfolio items concurrently (flattening the old 3-tier waterfall).
    const [categories, providerRes, servicesRes, portfolioRes] =
      await Promise.all([
        getActiveCategoriesWithSubcategories(),
        supabase
          .from("provider_profiles")
          .select(
            "id, user_id, slug, display_name, headline_ar, headline_en, bio_ar, bio_en, primary_category_id, primary_specialization, skills, years_of_experience, experience_summary, city, area, delivery_preference, verification_status, verified_at, is_available, is_published, created_at",
          )
          .eq("is_published", true)
          .order("created_at", { ascending: false })
          .limit(FEATURED_PROVIDERS_POOL_LIMIT)
          .returns<ProviderProfileRow[]>(),
        supabase
          .from("services")
          .select(
            "id, provider_id, category_id, slug, title_ar, title_en, description_ar, description_en, pricing_model, price_amount, currency_code, pricing_unit, delivery_mode, delivery_type, city, cover_image_url, status, is_active, created_at",
          )
          .eq("status", "published")
          .eq("is_active", true)
          .order("created_at", { ascending: false })
          .limit(16)
          .returns<ServiceRow[]>(),
        supabase
          .from("portfolio_items")
          .select(
            "id, provider_id, title, description, image_url, is_published, created_at",
          )
          .eq("is_published", true)
          .order("created_at", { ascending: false })
          .limit(6)
          .returns<RawPortfolioShowcaseRow[]>(),
      ]);

    // Tier 2: Enrich providers with public_profiles + visible reviews in parallel.
    const featuredProviders = providerRes.error
      ? []
      : await assembleFeaturedProviders(supabase, categories, providerRes.data);

    const searchSuggestions = buildSearchSuggestionChips(categories, 6);
    const showcaseItems = assembleHomepageShowcaseItems(
      categories,
      featuredProviders,
      servicesRes.data ?? [],
      portfolioRes.data ?? [],
    );

    return {
      categories,
      searchSuggestions,
      featuredProviders,
      showcaseItems,
    };
  },
  ["public-home-landing-data-v1"],
  {
    revalidate: 60,
    tags: [
      PUBLIC_CACHE_TAGS.catalog,
      PUBLIC_CACHE_TAGS.home,
      PUBLIC_CACHE_TAGS.categories,
      PUBLIC_CACHE_TAGS.providers,
      PUBLIC_CACHE_TAGS.services,
      PUBLIC_CACHE_TAGS.portfolio,
      PUBLIC_CACHE_TAGS.reviews,
    ],
  },
);

/**
 * Loads genuine public marketplace data for the landing page:
 * active categories, category-derived search suggestions, published providers,
 * and balanced real showcase cards (services, providers, portfolios).
 */
export async function getHomeLandingDataAction(): Promise<HomeLandingData> {
  if (isLaravelCatalogAdapterEnabled()) {
    try {
      const res = await laravelFetch<HomeLandingData>("/api/v1/public/home", {
        method: "GET",
      });
      if (res.ok && res.data) {
        const categories = Array.isArray(res.data.categories)
          ? res.data.categories
          : [];
        return {
          categories,
          searchSuggestions: Array.isArray(res.data.searchSuggestions)
            ? res.data.searchSuggestions
            : buildSearchSuggestionChips(categories, 6),
          featuredProviders: Array.isArray(res.data.featuredProviders)
            ? res.data.featuredProviders
            : [],
          showcaseItems: Array.isArray(res.data.showcaseItems)
            ? res.data.showcaseItems
            : [],
        };
      }
    } catch {
      // Fail gracefully without silently falling back to Supabase
    }

    const categories = await getActiveCategoriesWithSubcategories();
    return {
      categories,
      searchSuggestions: buildSearchSuggestionChips(categories, 6),
      featuredProviders: [],
      showcaseItems: [],
    };
  }

  if (!isSupabaseConfigured()) {
    const categories = await getActiveCategoriesWithSubcategories();
    return {
      categories,
      searchSuggestions: buildSearchSuggestionChips(categories, 6),
      featuredProviders: [],
      showcaseItems: [],
    };
  }

  try {
    return await getCachedHomeLandingData();
  } catch {
    const categories = await getActiveCategoriesWithSubcategories();
    return {
      categories,
      searchSuggestions: buildSearchSuggestionChips(categories, 6),
      featuredProviders: [],
      showcaseItems: [],
    };
  }
}
