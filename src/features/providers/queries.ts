import {
  getCurrentAuthUser,
  requireAuthenticatedUser,
} from "@/features/authentication";
import { getActiveCategoriesWithSubcategories } from "@/features/categories";
import { getProviderOwnPaymentMethods } from "@/features/payments/actions/payment-method-actions";
import type { ProviderPaymentMethodItem } from "@/features/payments/types";
import {
  parseNormalizedSearchCriteria,
  sanitizeSearchQuery,
  scoreProviderForSearch,
} from "@/features/search";
import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import { isSupabaseConfigured } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase";
import type {
  CategoryRow,
  Locale,
  PortfolioItemRow,
  ProfileRow,
  ProviderProfileRow,
  PublicProfileViewRow,
  QualificationRow,
  ReviewRow,
  ServiceRow,
} from "@/types";
import type { PortfolioItem } from "@/types/portfolio";
import {
  DEFAULT_PROVIDERS_PAGE_SIZE,
  FOUNDATION_CATEGORIES_CATALOG,
  MAX_PROVIDERS_PAGE_SIZE,
} from "./constants";
import { evaluateProviderOnboardingReadiness } from "./onboarding";
import type {
  GetPublishedProvidersParams,
  ProviderCategoryOption,
  ProviderPortfolioItem,
  ProviderQualificationItem,
  ProviderReviewItem,
  ProviderServiceSummaryItem,
  ProviderWorkspaceViewModel,
  PublishedProvidersDirectoryData,
  PublicProviderProfileViewModel,
} from "./types";
import {
  calculateProviderProfileCompletion,
  generateProviderSlug,
} from "./utils";

/**
 * Fetches active service categories for specialization selection.
 * Falls back cleanly to `FOUNDATION_CATEGORIES_CATALOG` when offline/unconfigured.
 */
export async function getActiveProviderCategories(): Promise<
  readonly ProviderCategoryOption[]
> {
  if (!isSupabaseConfigured()) {
    return FOUNDATION_CATEGORIES_CATALOG;
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("categories")
      .select("*")
      .eq("is_active", true)
      .order("sort_order", { ascending: true })
      .returns<CategoryRow[]>();

    if (error || !data || data.length === 0) {
      return FOUNDATION_CATEGORIES_CATALOG;
    }

    return data.map((row) => ({
      id: row.id,
      slug: row.slug,
      nameAr: row.name_ar,
      nameEn: row.name_en,
    }));
  } catch {
    return FOUNDATION_CATEGORIES_CATALOG;
  }
}

/**
 * Resolves the authenticated user's Provider Workspace view model.
 *
 * Business Rule:
 * Uses the existing user's authenticated account (`auth.users` + `public.profiles`)
 * and pre-fills defaults from their general profile if they are activating their
 * provider profile for the first time.
 */
export async function requireProviderWorkspaceContext(
  locale: Locale = DEFAULT_LOCALE,
  redirectToPath: string = ROUTES.provider.root,
): Promise<ProviderWorkspaceViewModel> {
  const accountContext = await requireAuthenticatedUser(locale, redirectToPath);
  const profile = accountContext.profile;
  const provider = accountContext.providerProfile;

  const accountFullName =
    profile?.full_name ??
    (accountContext.email.split("@")[0] || "Dalilak Specialist");

  let qualifications: ProviderQualificationItem[] = [];
  let paymentMethods: ProviderPaymentMethodItem[] = [];
  let services: ProviderServiceSummaryItem[] = [];
  let portfolioItems: PortfolioItem[] = [];

  if (provider && isSupabaseConfigured()) {
    const supabase = await createSupabaseServerClient();
    const [
      { data: qualRows },
      fetchedMethods,
      { data: serviceRows },
      { data: portfolioRows },
    ] = await Promise.all([
      supabase
        .from("qualifications")
        .select("*")
        .eq("provider_id", provider.id)
        .order("created_at", { ascending: false })
        .returns<QualificationRow[]>(),
      getProviderOwnPaymentMethods(),
      supabase
        .from("services")
        .select("*")
        .eq("provider_id", provider.id)
        .order("updated_at", { ascending: false })
        .returns<ServiceRow[]>(),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase as any)
        .from("portfolio_items")
        .select("*")
        .eq("provider_id", provider.id)
        .order("created_at", { ascending: false }),
    ]);

    paymentMethods = fetchedMethods;

    if (qualRows) {
      qualifications = qualRows.map((q) => ({
        id: q.id,
        title: q.title,
        institutionName: q.institution_name,
        credentialType: q.credential_type,
        issueYear: q.issue_year,
        hasSupportingDocument: Boolean(q.document_storage_path),
        documentFileName: q.document_file_name,
        verificationStatus: q.verification_status,
        verifiedAt: q.verified_at,
        createdAt: q.created_at,
      }));
    }

    if (serviceRows) {
      services = serviceRows.map((s) => ({
        id: s.id,
        slug: s.slug,
        categoryId: s.category_id,
        titleAr: s.title_ar,
        titleEn: s.title_en,
        descriptionAr: s.description_ar,
        descriptionEn: s.description_en,
        pricingModel: s.pricing_model,
        priceAmount:
          s.price_amount !== null && s.price_amount !== undefined
            ? Number(s.price_amount)
            : null,
        currencyCode: s.currency_code?.trim() || "YER",
        pricingUnit: s.pricing_unit ?? null,
        deliveryMode: s.delivery_mode,
        deliveryType: s.delivery_type ?? "both",
        coverImageUrl: s.cover_image_url ?? null,
        city: s.city ?? null,
        area: s.area ?? null,
        status: s.status ?? (s.is_active ? "published" : "draft"),
      }));
    }

    if (Array.isArray(portfolioRows)) {
      portfolioItems = portfolioRows.map(
        (item: {
          id: string;
          provider_id: string;
          title?: string | null;
          title_ar?: string | null;
          description?: string | null;
          description_ar?: string | null;
          image_url?: string | null;
          cover_image_url?: string | null;
          is_published?: boolean;
          created_at: string;
          updated_at?: string;
        }) => ({
          id: item.id,
          provider_id: item.provider_id,
          title: item.title ?? item.title_ar ?? "",
          description: item.description ?? item.description_ar ?? null,
          image_url: item.image_url ?? item.cover_image_url ?? "",
          is_published: Boolean(item.is_published),
          created_at: item.created_at,
          updated_at: item.updated_at ?? item.created_at,
        }),
      );
    }
  }

  const displayName = provider?.display_name ?? accountFullName;
  const slug =
    provider?.slug ?? generateProviderSlug(accountFullName, accountContext.userId);
  const headlineAr = provider?.headline_ar ?? "";
  const headlineEn = provider?.headline_en ?? "";
  const bioAr = provider?.bio_ar ?? "";
  const bioEn = provider?.bio_en ?? "";
  const primaryCategoryId = provider?.primary_category_id ?? "";
  const primarySpecialization = provider?.primary_specialization ?? "";
  const skills = Array.isArray(provider?.skills) ? provider.skills : [];
  const yearsOfExperience = provider?.years_of_experience ?? 0;
  const experienceSummary = provider?.experience_summary ?? "";
  const city = provider?.city ?? profile?.city ?? "";
  const area = provider?.area ?? profile?.area ?? "";
  const deliveryPreference = provider?.delivery_preference ?? "both";
  const verificationStatus = provider?.verification_status ?? "unverified";
  const verifiedAt = provider?.verified_at ?? null;
  const isAvailable = provider?.is_available ?? true;
  const isPublished = provider?.is_published ?? false;

  const completion = calculateProviderProfileCompletion({
    headlineAr,
    headlineEn,
    bioAr,
    bioEn,
    primarySpecialization,
    primaryCategoryId,
    skills,
    yearsOfExperience,
    experienceSummary,
    city,
    area,
    qualificationsCount: qualifications.length,
  });

  const onboardingReadiness = evaluateProviderOnboardingReadiness({
    displayName,
    city,
    area,
    primaryCategoryId,
    primarySpecialization,
    headlineAr,
    headlineEn,
    bioAr,
    bioEn,
    skills,
    yearsOfExperience,
    experienceSummary,
    qualificationsCount: qualifications.length,
    services,
    portfolioCount: portfolioItems.length,
  });

  return {
    userId: accountContext.userId,
    accountFullName,
    accountAvatarUrl: profile?.avatar_url ?? null,
    accountPhone: profile?.phone ?? null,
    accountCity: profile?.city ?? null,
    accountArea: profile?.area ?? null,
    hasProviderProfile: Boolean(provider),
    providerId: provider?.id ?? null,
    slug,
    displayName,
    headlineAr,
    headlineEn,
    bioAr,
    bioEn,
    primaryCategoryId,
    primarySpecialization,
    skills,
    yearsOfExperience,
    experienceSummary,
    city,
    area,
    deliveryPreference,
    verificationStatus,
    verifiedAt,
    isAvailable,
    isPublished,
    qualifications,
    paymentMethods,
    services,
    portfolioItems,
    completion,
    onboardingReadiness,
  };
}

/**
 * Fetches a sanitized public provider profile by `slug`.
 *
 * Security & Privacy:
 * - Unpublished profiles (`is_published = false`) are visible ONLY to the owning user
 *   in private preview mode; all other visitors receive `null` (404).
 * - Never exposes private phone numbers, emails, or private qualification document paths.
 * - Queries real database rows for services and qualifications without fabricating data.
 */
export async function getPublicProviderProfileBySlug(
  slug: string,
): Promise<PublicProviderProfileViewModel | null> {
  if (!isSupabaseConfigured()) {
    return null;
  }

  try {
    const normalizedSlug = slug.trim().toLowerCase();
    const [supabase, currentUser] = await Promise.all([
      createSupabaseServerClient(),
      getCurrentAuthUser(),
    ]);

    const { data: provider, error } = await supabase
      .from("provider_profiles")
      .select("*")
      .eq("slug", normalizedSlug)
      .maybeSingle<ProviderProfileRow>();

    if (error || !provider) {
      return null;
    }

    const isOwner = Boolean(currentUser && currentUser.id === provider.user_id);

    if (!provider.is_published && !isOwner) {
      return null;
    }

    const servicesQuery = supabase
      .from("services")
      .select("*")
      .eq("provider_id", provider.id)
      .eq("is_active", true);

    if (!isOwner) {
      servicesQuery.eq("status", "published");
    }

    type LivePortfolioRow = Partial<PortfolioItemRow> & {
      id: string;
      provider_id: string;
      title?: string | null;
      description?: string | null;
      image_url?: string | null;
      is_published: boolean;
      created_at: string;
    };

    const fetchPortfolio = async (): Promise<LivePortfolioRow[]> => {
      try {
        const { data } = await supabase
          .from("portfolio_items")
          .select("*")
          .eq("provider_id", provider.id)
          .eq("is_published", true)
          .order("created_at", { ascending: false })
          .returns<LivePortfolioRow[]>();
        return data ?? [];
      } catch {
        return [];
      }
    };

    type ReviewWithReviewer = ReviewRow & {
      reviewer?: { full_name: string | null; avatar_url: string | null };
    };

    const fetchReviews = async (): Promise<ReviewWithReviewer[]> => {
      try {
        const { data } = await supabase
          .from("reviews")
          .select("*, reviewer:public_profiles(full_name, avatar_url)")
          .eq("provider_id", provider.id)
          .eq("is_visible", true)
          .order("created_at", { ascending: false })
          .returns<ReviewWithReviewer[]>();
        return data ?? [];
      } catch {
        return [];
      }
    };

    const fetchContactProfile = async (): Promise<ProfileRow | null> => {
      try {
        const { data } = await supabase
          .from("profiles")
          .select("phone, contact_email, is_phone_visible, is_email_visible")
          .eq("id", provider.user_id)
          .maybeSingle<ProfileRow>();
        return data ?? null;
      } catch {
        return null;
      }
    };

    const [
      publicProfileRes,
      categories,
      qualRes,
      servicesRes,
      portfolioRows,
      reviewRows,
      contactRow,
    ] = await Promise.all([
      supabase
        .from("public_profiles")
        .select("*")
        .eq("id", provider.user_id)
        .maybeSingle<PublicProfileViewRow>(),
      getActiveProviderCategories(),
      supabase
        .from("qualifications")
        .select(
          "id, provider_id, title, institution_name, credential_type, issue_year, document_storage_path, verification_status, verified_at, created_at",
        )
        .eq("provider_id", provider.id)
        .order("created_at", { ascending: false })
        .returns<QualificationRow[]>(),
      servicesQuery
        .order("created_at", { ascending: false })
        .returns<ServiceRow[]>(),
      fetchPortfolio(),
      fetchReviews(),
      fetchContactProfile(),
    ]);

    const matchedCategory =
      categories.find(
        (cat: ProviderCategoryOption) =>
          cat.id === provider.primary_category_id ||
          cat.slug === provider.primary_category_id,
      ) ?? null;

    // Sanitize qualifications: NEVER expose `document_storage_path` or `document_file_name` publicly
    const sanitizedQualifications: ProviderQualificationItem[] = (
      qualRes.data ?? []
    ).map((q: QualificationRow) => ({
      id: q.id,
      title: q.title,
      institutionName: q.institution_name,
      credentialType: q.credential_type,
      issueYear: q.issue_year,
      hasSupportingDocument: Boolean(q.document_storage_path),
      verificationStatus: q.verification_status,
      verifiedAt: q.verified_at,
      createdAt: q.created_at,
    }));

    const activeServices: ProviderServiceSummaryItem[] = (
      servicesRes.data ?? []
    ).map((s: ServiceRow) => ({
      id: s.id,
      slug: s.slug,
      titleAr: s.title_ar,
      titleEn: s.title_en,
      descriptionAr: s.description_ar,
      descriptionEn: s.description_en,
      pricingModel: s.pricing_model,
      priceAmount: s.price_amount,
      currencyCode: s.currency_code,
      pricingUnit: s.pricing_unit,
      deliveryMode: s.delivery_mode,
      deliveryType: s.delivery_type,
      coverImageUrl: s.cover_image_url,
      city: s.city,
      area: s.area,
      status: s.status,
    }));

    // Process real portfolio items (empty array if none exist)
    const portfolioItems: ProviderPortfolioItem[] = portfolioRows.map(
      (item: LivePortfolioRow, index: number) => ({
        id: item.id,
        providerId: item.provider_id,
        serviceId: item.service_id ?? null,
        categoryId: item.category_id ?? null,
        titleAr: item.title_ar ?? item.title ?? "",
        titleEn: item.title_en ?? item.title ?? null,
        descriptionAr: item.description_ar ?? item.description ?? "",
        descriptionEn: item.description_en ?? item.description ?? null,
        coverImageUrl: item.cover_image_url ?? item.image_url ?? "",
        projectUrl: item.project_url ?? null,
        completedAt: item.completed_at ?? null,
        sortOrder: item.sort_order ?? index,
        isPublished: item.is_published,
      }),
    );

    // Process real verified customer reviews (never fabricated)
    const reviewCount = reviewRows.length;
    let averageRating: number | null = null;
    if (reviewCount > 0) {
      const ratingSum = reviewRows.reduce(
        (sum: number, rev: ReviewWithReviewer) =>
          sum + (Number(rev.rating) || 0),
        0,
      );
      averageRating = Math.round((ratingSum / reviewCount) * 10) / 10;
    }

    const reviews: ProviderReviewItem[] = reviewRows.map(
      (r: ReviewWithReviewer) => ({
        id: r.id,
        rating: r.rating,
        comment: r.comment,
        providerReply: r.provider_reply,
        providerRepliedAt: r.provider_replied_at,
        createdAt: r.created_at,
        reviewerName: r.reviewer?.full_name ?? "عميل موثق",
        reviewerAvatarUrl: r.reviewer?.avatar_url ?? null,
      }),
    );

    // Respect user privacy settings: only expose contact info if explicitly authorized or if owner
    const isPhoneVisible = Boolean(contactRow?.is_phone_visible);
    const isEmailVisible = Boolean(contactRow?.is_email_visible);

    const contactPhone =
      isOwner || isPhoneVisible ? (contactRow?.phone ?? null) : null;
    const contactEmail =
      isOwner || isEmailVisible ? (contactRow?.contact_email ?? null) : null;

    return {
      id: provider.id,
      userId: provider.user_id,
      slug: provider.slug,
      displayName: provider.display_name,
      avatarUrl: publicProfileRes.data?.avatar_url ?? null,
      headlineAr: provider.headline_ar,
      headlineEn: provider.headline_en,
      bioAr: provider.bio_ar,
      bioEn: provider.bio_en,
      primaryCategory: matchedCategory,
      primarySpecialization: provider.primary_specialization,
      skills: Array.isArray(provider.skills) ? provider.skills : [],
      yearsOfExperience: provider.years_of_experience,
      experienceSummary: provider.experience_summary,
      city: provider.city ?? publicProfileRes.data?.city ?? null,
      area: provider.area ?? publicProfileRes.data?.area ?? null,
      deliveryPreference: provider.delivery_preference ?? "both",
      verificationStatus: provider.verification_status,
      verifiedAt: provider.verified_at,
      isAvailable: provider.is_available,
      isPublished: provider.is_published,
      isOwnerPreview: isOwner && !provider.is_published,
      createdAt: provider.created_at,
      qualifications: sanitizedQualifications,
      services: activeServices,
      portfolioItems,
      reviews,
      rating: averageRating,
      reviewCount,
      contactPhone,
      contactEmail,
      isPhoneVisible,
      isEmailVisible,
    };
  } catch {
    return null;
  }
}

/**
 * Fetches paginated published provider profiles (`is_published = true`) for the public directory.
 * Connects directly to the core search foundation for bilingual normalized queries and ranking.
 * Never fabricates provider profiles, reviews, or ratings.
 */
export async function getPublishedProvidersDirectory(
  params?: GetPublishedProvidersParams,
): Promise<PublishedProvidersDirectoryData> {
  const rawPage = Number(params?.page);
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const rawPageSize = Number(params?.pageSize);
  const pageSize =
    Number.isInteger(rawPageSize) && rawPageSize > 0
      ? Math.min(rawPageSize, MAX_PROVIDERS_PAGE_SIZE)
      : DEFAULT_PROVIDERS_PAGE_SIZE;

  const rawQuery = params?.query?.trim() ?? "";
  const sanitizedQuery = sanitizeSearchQuery(rawQuery);

  if (!isSupabaseConfigured()) {
    return {
      providers: [],
      totalCount: 0,
      page,
      pageSize,
      totalPages: 0,
      hasNextPage: false,
      hasPreviousPage: false,
      query: sanitizedQuery,
    };
  }

  try {
    const [supabase, categoriesHierarchy, categoriesCatalog] = await Promise.all([
      createSupabaseServerClient(),
      getActiveCategoriesWithSubcategories(),
      getActiveProviderCategories(),
    ]);

    // Fast-path: When browsing without a search query, execute an index-backed range query.
    if (!sanitizedQuery) {
      const from = (page - 1) * pageSize;
      const to = from + pageSize - 1;

      const { data: providerRows, count, error } = await supabase
        .from("provider_profiles")
        .select("*", { count: "exact" })
        .eq("is_published", true)
        .order("created_at", { ascending: false })
        .range(from, to)
        .returns<ProviderProfileRow[]>();

      if (error || !providerRows || providerRows.length === 0) {
        return {
          providers: [],
          totalCount: count ?? 0,
          page,
          pageSize,
          totalPages: count ? Math.ceil(count / pageSize) : 0,
          hasNextPage: false,
          hasPreviousPage: page > 1,
          query: "",
        };
      }

      const userIds = providerRows.map((p) => p.user_id);
      const { data: publicProfiles } = await supabase
        .from("public_profiles")
        .select("*")
        .in("id", userIds)
        .returns<PublicProfileViewRow[]>();

      const avatarByUserId = new Map<string, string | null>();
      for (const pub of publicProfiles ?? []) {
        avatarByUserId.set(pub.id, pub.avatar_url);
      }

      const totalCount = count ?? providerRows.length;
      const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

      const providers: PublicProviderProfileViewModel[] = providerRows.map((provider) => {
        const matchedCategory =
          categoriesCatalog.find(
            (cat) =>
              cat.id === provider.primary_category_id ||
              cat.slug === provider.primary_category_id,
          ) ?? null;

        return {
          id: provider.id,
          userId: provider.user_id,
          slug: provider.slug,
          displayName: provider.display_name,
          avatarUrl: avatarByUserId.get(provider.user_id) ?? null,
          headlineAr: provider.headline_ar,
          headlineEn: provider.headline_en,
          bioAr: provider.bio_ar,
          bioEn: provider.bio_en,
          primaryCategory: matchedCategory,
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
          rating: null,
          reviewCount: 0,
        };
      });

      return {
        providers,
        totalCount,
        page,
        pageSize,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
        query: "",
      };
    }

    // Query path: Score all published providers against normalized query criteria
    const criteria = parseNormalizedSearchCriteria({
      query: sanitizedQuery,
      scope: "providers",
    });

    const { data: allPublishedProviders, error } = await supabase
      .from("provider_profiles")
      .select("*")
      .eq("is_published", true)
      .order("created_at", { ascending: false })
      .limit(150)
      .returns<ProviderProfileRow[]>();

    if (error || !allPublishedProviders || allPublishedProviders.length === 0) {
      return {
        providers: [],
        totalCount: 0,
        page,
        pageSize,
        totalPages: 0,
        hasNextPage: false,
        hasPreviousPage: false,
        query: sanitizedQuery,
      };
    }

    const userIds = allPublishedProviders.map((p) => p.user_id);
    const { data: publicProfiles } = await supabase
      .from("public_profiles")
      .select("*")
      .in("id", userIds)
      .returns<PublicProfileViewRow[]>();

    const avatarByUserId = new Map<string, string | null>();
    const cityByUserId = new Map<string, string | null>();
    const areaByUserId = new Map<string, string | null>();
    for (const pub of publicProfiles ?? []) {
      avatarByUserId.set(pub.id, pub.avatar_url);
      cityByUserId.set(pub.id, pub.city);
      areaByUserId.set(pub.id, pub.area);
    }

    const categoryHierarchyMap = new Map<string, (typeof categoriesHierarchy)[number]>();
    for (const cat of categoriesHierarchy) {
      categoryHierarchyMap.set(cat.id, cat);
      categoryHierarchyMap.set(cat.slug, cat);
    }

    const categoryCatalogMap = new Map<string, ProviderCategoryOption>();
    for (const cat of categoriesCatalog) {
      categoryCatalogMap.set(cat.id, cat);
      categoryCatalogMap.set(cat.slug, cat);
    }

    const scoredProviders = allPublishedProviders
      .map((provider) => {
        const primaryCatHier = provider.primary_category_id
          ? categoryHierarchyMap.get(provider.primary_category_id) ?? null
          : null;
        const matchedCatalogCat = provider.primary_category_id
          ? categoryCatalogMap.get(provider.primary_category_id) ?? null
          : null;

        const candidate = {
          row: provider,
          avatarUrl: avatarByUserId.get(provider.user_id) ?? null,
          fallbackCity: cityByUserId.get(provider.user_id) ?? null,
          fallbackArea: areaByUserId.get(provider.user_id) ?? null,
          primaryCategory: primaryCatHier,
          publishedServices: [],
        };

        const result = scoreProviderForSearch(candidate, criteria);
        if (!result) {
          return null;
        }

        return {
          provider,
          matchedCategory: matchedCatalogCat,
          avatarUrl: avatarByUserId.get(provider.user_id) ?? null,
          relevanceScore: result.relevanceScore,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .sort((a, b) => b.relevanceScore - a.relevanceScore);

    const totalCount = scoredProviders.length;
    const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
    const from = (page - 1) * pageSize;
    const pageItems = scoredProviders.slice(from, from + pageSize);

    const providers: PublicProviderProfileViewModel[] = pageItems.map(
      ({ provider, matchedCategory, avatarUrl }) => ({
        id: provider.id,
        userId: provider.user_id,
        slug: provider.slug,
        displayName: provider.display_name,
        avatarUrl,
        headlineAr: provider.headline_ar,
        headlineEn: provider.headline_en,
        bioAr: provider.bio_ar,
        bioEn: provider.bio_en,
        primaryCategory: matchedCategory,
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
        rating: null,
        reviewCount: 0,
      }),
    );

    return {
      providers,
      totalCount,
      page,
      pageSize,
      totalPages,
      hasNextPage: page < totalPages,
      hasPreviousPage: page > 1,
      query: sanitizedQuery,
    };
  } catch {
    return {
      providers: [],
      totalCount: 0,
      page,
      pageSize,
      totalPages: 0,
      hasNextPage: false,
      hasPreviousPage: false,
      query: sanitizedQuery,
    };
  }
}

/**
 * Lists published provider profiles (`is_published = true`) for the public directory.
 * Preserved for backwards compatibility.
 */
export async function listPublishedProviders(): Promise<
  readonly PublicProviderProfileViewModel[]
> {
  const result = await getPublishedProvidersDirectory({ pageSize: 24 });
  return result.providers;
}
