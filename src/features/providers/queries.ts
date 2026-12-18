import { cache } from "react";
import { unstable_cache } from "next/cache";

import {
  getCurrentAuthUser,
  requireAuthenticatedUser,
} from "@/features/authentication/queries";
import {
  IDENTITY_VERIFICATION_STATUSES,
  type IdentityVerificationStatus,
} from "@/features/identity-verification/constants";
import { getActiveCategoriesWithSubcategories } from "@/features/categories/queries";
import { getProviderOwnPaymentMethods } from "@/features/payments/actions/payment-method-actions";
import type { ProviderPaymentMethodItem } from "@/features/payments/types";
import {
  parseNormalizedSearchCriteria,
  sanitizeSearchQuery,
} from "@/features/search/utils";
import { PUBLIC_CACHE_TAGS } from "@/lib/cache/public-cache";
import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import {
  isLaravelAuthAdapterEnabled,
  isLaravelCatalogAdapterEnabled,
  isLaravelProviderAdapterEnabled,
  isSupabaseConfigured,
} from "@/lib/env";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
import {
  createSupabasePublicClient,
  createSupabaseServerClient,
} from "@/lib/supabase/server";
import type {
  Locale,
  PortfolioItemRow,
  ProfileRow,
  ProviderProfileRow,
  PublicProfileViewRow,
  PublicQualificationViewRow,
  QualificationRow,
  ReviewRow,
  ServiceRow,
} from "@/types";
import type { PortfolioItem } from "@/types/portfolio";
import type { PublicProviderTrustMetrics } from "@/types/trust";
import {
  DEFAULT_PROVIDERS_PAGE_SIZE,
  FOUNDATION_CATEGORIES_CATALOG,
  MAX_PROVIDERS_PAGE_SIZE,
} from "./constants";
import { evaluateProviderOnboardingReadiness } from "./onboarding";
import {
  getAuthoritativeProviderReadinessWithIdentityForUser,
} from "./server/readiness-server";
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

const PROVIDER_PUBLIC_COLUMNS =
  "id, user_id, slug, display_name, headline_ar, headline_en, bio_ar, bio_en, primary_category_id, primary_specialization, skills, years_of_experience, experience_summary, city, area, delivery_preference, verification_status, verified_at, is_available, is_published, created_at";

const PROVIDER_SERVICE_PUBLIC_COLUMNS =
  "id, slug, title_ar, title_en, description_ar, description_en, pricing_model, price_amount, currency_code, pricing_unit, delivery_mode, delivery_type, cover_image_url, city, area, status";

const PROVIDER_PORTFOLIO_PUBLIC_COLUMNS =
  "id, provider_id, title, description, image_url, is_published, created_at";

/**
 * Fetches active service categories for specialization selection by delegating
 * to the cached `getActiveCategoriesWithSubcategories()` query (zero duplicate
 * category database requests). Falls back cleanly to `FOUNDATION_CATEGORIES_CATALOG`
 * when offline/unconfigured.
 */
export async function getActiveProviderCategories(): Promise<
  readonly ProviderCategoryOption[]
> {
  if (!isLaravelCatalogAdapterEnabled() && !isSupabaseConfigured()) {
    return FOUNDATION_CATEGORIES_CATALOG;
  }

  try {
    const categories = await getActiveCategoriesWithSubcategories();
    if (categories.length === 0) {
      return FOUNDATION_CATEGORIES_CATALOG;
    }

    return categories.map((cat) => ({
      id: cat.id,
      slug: cat.slug,
      nameAr: cat.nameAr,
      nameEn: cat.nameEn,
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
  let rawServiceRows: ServiceRow[] = [];
  let portfolioItems: PortfolioItem[] = [];

  if (isLaravelProviderAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (token) {
      const [wsRes, payRes, svcRes, portRes] = await Promise.all([
        laravelFetch<{
          qualifications?: Array<{
            id: string;
            title: string;
            institutionName: string;
            credentialType: QualificationRow["credential_type"];
            issueYear: number | null;
            hasSupportingDocument: boolean;
            documentFileName: string | null;
            verificationStatus: QualificationRow["verification_status"];
            verifiedAt: string | null;
            createdAt: string;
          }>;
        }>("/api/v1/provider/workspace", { method: "GET", bearerToken: token, locale }),
        laravelFetch<{ methods?: ProviderPaymentMethodItem[] }>(
          "/api/v1/provider/payment-methods",
          { method: "GET", bearerToken: token, locale },
        ),
        laravelFetch<{
          services?: Array<{
            id: string;
            slug: string;
            categoryId: string;
            titleAr: string;
            titleEn: string | null;
            descriptionAr: string;
            descriptionEn: string | null;
            pricingModel: ServiceRow["pricing_model"];
            priceAmount: number | null;
            currencyCode: string;
            pricingUnit: string | null;
            deliveryMode: ServiceRow["delivery_mode"];
            deliveryType: ServiceRow["delivery_type"];
            coverImageUrl: string | null;
            city: string | null;
            area: string | null;
            status: ServiceRow["status"];
          }>;
        }>("/api/v1/provider/services", { method: "GET", bearerToken: token, locale }),
        laravelFetch<{
          items?: Array<{
            id: string;
            providerId: string;
            title: string;
            description: string | null;
            imageUrl: string;
            isPublished: boolean;
            createdAt: string;
            updatedAt: string;
          }>;
        }>("/api/v1/provider/portfolio", { method: "GET", bearerToken: token, locale }),
      ]);

      if (wsRes.ok && Array.isArray(wsRes.data.qualifications)) {
        qualifications = wsRes.data.qualifications.map((q) => ({
          id: q.id,
          title: q.title,
          institutionName: q.institutionName,
          credentialType: q.credentialType,
          issueYear: q.issueYear,
          hasSupportingDocument: Boolean(q.hasSupportingDocument),
          documentFileName: q.documentFileName,
          verificationStatus: q.verificationStatus,
          verifiedAt: q.verifiedAt,
          createdAt: q.createdAt,
        }));
      }

      if (payRes.ok && Array.isArray(payRes.data.methods)) {
        paymentMethods = payRes.data.methods;
      }

      if (svcRes.ok && Array.isArray(svcRes.data.services)) {
        services = svcRes.data.services.map((s) => ({
          id: s.id,
          slug: s.slug,
          categoryId: s.categoryId,
          titleAr: s.titleAr,
          titleEn: s.titleEn,
          descriptionAr: s.descriptionAr,
          descriptionEn: s.descriptionEn,
          pricingModel: s.pricingModel,
          priceAmount: s.priceAmount,
          currencyCode: s.currencyCode || "YER",
          pricingUnit: s.pricingUnit,
          deliveryMode: s.deliveryMode,
          deliveryType: s.deliveryType ?? "both",
          coverImageUrl: s.coverImageUrl,
          city: s.city,
          area: s.area,
          status: s.status ?? "draft",
        }));
      }

      if (portRes.ok && Array.isArray(portRes.data.items)) {
        portfolioItems = portRes.data.items.map((item) => ({
          id: item.id,
          provider_id: item.providerId,
          title: item.title,
          description: item.description,
          image_url: item.imageUrl,
          is_published: Boolean(item.isPublished),
          created_at: item.createdAt,
          updated_at: item.updatedAt,
        }));
      }
    }
  } else if (provider && isSupabaseConfigured()) {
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
      supabase
        .from("portfolio_items")
        .select("*")
        .eq("provider_id", provider.id)
        .order("created_at", { ascending: false })
        .returns<PortfolioItemRow[]>(),
    ]);

    paymentMethods = fetchedMethods;
    rawServiceRows = serviceRows ?? [];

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
      portfolioItems = portfolioRows.map((item) => ({
        id: item.id,
        provider_id: item.provider_id,
        title: item.title,
        description: item.description,
        image_url: item.image_url,
        is_published: Boolean(item.is_published),
        created_at: item.created_at,
        updated_at: item.updated_at,
      }));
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
  const rawIdentityStatus = provider?.identity_verification_status ?? "not_submitted";
  const identityVerificationStatus: IdentityVerificationStatus = (
    IDENTITY_VERIFICATION_STATUSES as readonly string[]
  ).includes(rawIdentityStatus)
    ? (rawIdentityStatus as IdentityVerificationStatus)
    : "not_submitted";
  const identityVerifiedAt = provider?.identity_verified_at ?? null;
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

  const { readiness, ownIdentityStatus } =
    await getAuthoritativeProviderReadinessWithIdentityForUser(
      accountContext.userId,
      undefined,
      provider
        ? {
            profile,
            provider,
            paymentMethods,
            qualificationsCount: qualifications.length,
            portfolioCount: portfolioItems.length,
            services: rawServiceRows,
          }
        : {
            profile,
            provider: null,
          },
    );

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
    identityVerificationStatus,
    providerTermsAccepted: readiness.terms.isCurrentVersionAccepted,
    requirePaymentMethod: readiness.policy.requirePaymentMethod,
    activePaymentMethodsCount: readiness.activePaymentMethodsCount,
    isPublished,
    canCreateService: readiness.canCreateService,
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
    identityVerificationStatus,
    identityVerifiedAt,
    ownIdentityStatus,
    isAvailable,
    isPublished,
    qualifications,
    paymentMethods,
    services,
    portfolioItems,
    completion,
    onboardingReadiness,
    readiness,
  };
}

async function assembleProviderProfileFromClient(
  supabase: ReturnType<typeof createSupabasePublicClient>,
  normalizedSlug: string,
  currentUserId: string | null,
): Promise<PublicProviderProfileViewModel | null> {
  const { data: provider, error } = await supabase
    .from("provider_profiles")
    .select(PROVIDER_PUBLIC_COLUMNS)
    .eq("slug", normalizedSlug)
    .maybeSingle<ProviderProfileRow>();

  if (error || !provider) {
    return null;
  }

  const isOwner = Boolean(currentUserId && currentUserId === provider.user_id);

  if (!provider.is_published && !isOwner) {
    return null;
  }

  const servicesQuery = supabase
    .from("services")
    .select(PROVIDER_SERVICE_PUBLIC_COLUMNS)
    .eq("provider_id", provider.id)
    .eq("is_active", true);

  if (!isOwner) {
    servicesQuery.eq("status", "published");
  }

  const fetchPortfolio = async (): Promise<PortfolioItemRow[]> => {
    try {
      const { data } = await supabase
        .from("portfolio_items")
        .select(PROVIDER_PORTFOLIO_PUBLIC_COLUMNS)
        .eq("provider_id", provider.id)
        .eq("is_published", true)
        .order("created_at", { ascending: false })
        .returns<PortfolioItemRow[]>();
      return data ?? [];
    } catch {
      return [];
    }
  };

  type ReviewWithReviewer = ReviewRow & {
    reviewer?: { full_name: string | null; avatar_url: string | null } | null;
  };

  const fetchReviews = async (): Promise<ReviewWithReviewer[]> => {
    try {
      const { data: rawReviews, error: reviewsError } = await supabase
        .from("reviews")
        .select(
          "id, customer_id, provider_id, service_request_id, rating, comment, is_visible, created_at, updated_at",
        )
        .eq("provider_id", provider.id)
        .eq("is_visible", true)
        .order("created_at", { ascending: false })
        .returns<ReviewRow[]>();

      if (reviewsError || !rawReviews || rawReviews.length === 0) {
        return [];
      }

      const customerIds = Array.from(
        new Set(
          rawReviews
            .map((review) => review.customer_id)
            .filter((id): id is string => Boolean(id)),
        ),
      );

      const reviewerById = new Map<
        string,
        { full_name: string | null; avatar_url: string | null }
      >();

      if (customerIds.length > 0) {
        const { data: reviewerProfiles } = await supabase
          .from("public_profiles")
          .select("id, full_name, avatar_url")
          .in("id", customerIds)
          .returns<
            Pick<PublicProfileViewRow, "id" | "full_name" | "avatar_url">[]
          >();

        for (const reviewerProfile of reviewerProfiles ?? []) {
          reviewerById.set(reviewerProfile.id, {
            full_name: reviewerProfile.full_name,
            avatar_url: reviewerProfile.avatar_url,
          });
        }
      }

      return rawReviews.map((review) => ({
        ...review,
        reviewer: reviewerById.get(review.customer_id) ?? null,
      }));
    } catch {
      return [];
    }
  };

  type PublicProviderContactRow = Pick<
    ProfileRow,
    "phone" | "contact_email" | "is_phone_visible" | "is_email_visible"
  >;

  const fetchContactProfile =
    async (): Promise<PublicProviderContactRow | null> => {
      try {
        if (isOwner) {
          const { data } = await supabase
            .from("profiles")
            .select("phone, contact_email, is_phone_visible, is_email_visible")
            .eq("id", provider.user_id)
            .maybeSingle<PublicProviderContactRow>();
          return data ?? null;
        }

        const { data, error: rpcError } = await supabase.rpc(
          "get_public_provider_contact",
          { p_provider_user_id: provider.user_id },
        );

        if (rpcError || !data) {
          return null;
        }

        const row = Array.isArray(data)
          ? (data[0] as PublicProviderContactRow | undefined)
          : (data as PublicProviderContactRow);

        return row ?? null;
      } catch {
        return null;
      }
    };

  const fetchQualifications = async (): Promise<
    ProviderQualificationItem[]
  > => {
    try {
      if (isOwner) {
        const { data } = await supabase
          .from("qualifications")
          .select(
            "id, provider_id, title, institution_name, credential_type, issue_year, document_storage_path, verification_status, verified_at, created_at",
          )
          .eq("provider_id", provider.id)
          .order("created_at", { ascending: false })
          .returns<QualificationRow[]>();

        return (data ?? []).map((q: QualificationRow) => ({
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
      }

      // Public visitors strictly read the sanitized `public_qualifications` view
      // which omits `document_storage_path`, `document_file_name`, and `verified_by`.
      const { data } = await supabase
        .from("public_qualifications")
        .select(
          "id, provider_id, title, institution_name, credential_type, issue_year, has_supporting_document, verification_status, verified_at, created_at",
        )
        .eq("provider_id", provider.id)
        .order("created_at", { ascending: false })
        .returns<PublicQualificationViewRow[]>();

      return (data ?? []).map((q: PublicQualificationViewRow) => ({
        id: q.id,
        title: q.title,
        institutionName: q.institution_name,
        credentialType: q.credential_type,
        issueYear: q.issue_year,
        hasSupportingDocument: Boolean(q.has_supporting_document),
        verificationStatus: q.verification_status,
        verifiedAt: q.verified_at,
        createdAt: q.created_at,
      }));
    } catch {
      return [];
    }
  };

  const [
    publicProfileRes,
    categories,
    sanitizedQualifications,
    servicesRes,
    portfolioRows,
    reviewRows,
    contactRow,
    trustMetricsMap,
  ] = await Promise.all([
    supabase
      .from("public_profiles")
      .select("id, avatar_url, city, area")
      .eq("id", provider.user_id)
      .maybeSingle<
        Pick<PublicProfileViewRow, "id" | "avatar_url" | "city" | "area">
      >(),
    getActiveProviderCategories(),
    fetchQualifications(),
    servicesQuery
      .order("created_at", { ascending: false })
      .returns<ServiceRow[]>(),
    fetchPortfolio(),
    fetchReviews(),
    fetchContactProfile(),
    fetchPublicProviderTrustMetricsByIds(supabase, [provider.id]),
  ]);

  const matchedCategory =
    categories.find(
      (cat: ProviderCategoryOption) =>
        cat.id === provider.primary_category_id ||
        cat.slug === provider.primary_category_id,
    ) ?? null;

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
    (item: PortfolioItemRow, index: number) => ({
      id: item.id,
      providerId: item.provider_id,
      serviceId: null,
      categoryId: null,
      titleAr: item.title,
      titleEn: item.title,
      descriptionAr: item.description ?? "",
      descriptionEn: item.description ?? null,
      coverImageUrl: item.image_url,
      projectUrl: null,
      completedAt: null,
      sortOrder: index,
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
      createdAt: r.created_at,
      reviewerName: r.reviewer?.full_name?.trim() || null,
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
    isOwner,
    isOwnerPreview: isOwner && !provider.is_published,
    createdAt: provider.created_at,
    qualifications: sanitizedQualifications,
    services: activeServices,
    portfolioItems,
    reviews,
    rating: averageRating,
    reviewCount,
    trustMetrics: trustMetricsMap.get(provider.id) ?? null,
    contactPhone,
    contactEmail,
    isPhoneVisible,
    isEmailVisible,
  };
}

const getCrossRequestPublishedProviderProfileBySlug = unstable_cache(
  async (
    normalizedSlug: string,
  ): Promise<PublicProviderProfileViewModel | null> => {
    const supabase = createSupabasePublicClient();
    return assembleProviderProfileFromClient(supabase, normalizedSlug, null);
  },
  ["public-provider-profile-by-slug-v1"],
  {
    revalidate: 60,
    tags: [
      PUBLIC_CACHE_TAGS.catalog,
      PUBLIC_CACHE_TAGS.providers,
      PUBLIC_CACHE_TAGS.services,
      PUBLIC_CACHE_TAGS.portfolio,
      PUBLIC_CACHE_TAGS.reviews,
      PUBLIC_CACHE_TAGS.categories,
    ],
  },
);

const getCachedPublicProviderProfileBySlug = cache(
  async (
    normalizedSlug: string,
  ): Promise<PublicProviderProfileViewModel | null> =>
    fetchPublicProviderProfileBySlug(normalizedSlug),
);

/**
 * Fetches a sanitized public provider profile by `slug`.
 * Deduplicated per HTTP request via `React.cache()` so `generateMetadata` and
 * the page component share a single database fetch.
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
  return getCachedPublicProviderProfileBySlug(slug.trim().toLowerCase());
}

async function fetchPublicProviderProfileBySlug(
  slug: string,
): Promise<PublicProviderProfileViewModel | null> {
  if (isLaravelCatalogAdapterEnabled()) {
    try {
      const normalizedSlug = slug.trim().toLowerCase();
      const bearerToken = isLaravelAuthAdapterEnabled()
        ? await getLaravelSessionToken()
        : null;
      const res = await laravelFetch<{
        provider?: PublicProviderProfileViewModel;
      }>(`/api/v1/public/providers/${encodeURIComponent(normalizedSlug)}`, {
        method: "GET",
        ...(bearerToken ? { bearerToken } : {}),
      });
      return res.ok && res.data?.provider ? res.data.provider : null;
    } catch {
      return null;
    }
  }

  if (!isSupabaseConfigured()) {
    return null;
  }

  try {
    const normalizedSlug = slug.trim().toLowerCase();
    const currentUser = await getCurrentAuthUser();

    const cachedPublic =
      await getCrossRequestPublishedProviderProfileBySlug(normalizedSlug);
    if (!currentUser) {
      return cachedPublic;
    }

    if (cachedPublic && cachedPublic.userId !== currentUser.id) {
      return cachedPublic;
    }

    // Authenticated owner preview (draft profile or private contact/qualifications):
    // always run directly against the user-scoped server client (never cached).
    const supabase = await createSupabaseServerClient();
    return await assembleProviderProfileFromClient(
      supabase,
      normalizedSlug,
      currentUser.id,
    );
  } catch {
    return null;
  }
}

interface RpcProviderSearchItem {
  id: string;
  score: number;
  avg_rating: number | string | null;
  review_count: number;
  reasons: string[] | null;
}

interface RpcProviderSearchPayload {
  page: number;
  page_size: number;
  providers?: {
    total?: number;
    items?: RpcProviderSearchItem[];
  };
}

export async function fetchPublicProviderTrustMetricsByIds(
  supabase: ReturnType<typeof createSupabasePublicClient>,
  providerIds: readonly string[],
): Promise<Map<string, PublicProviderTrustMetrics>> {
  const result = new Map<string, PublicProviderTrustMetrics>();
  if (providerIds.length === 0) {
    return result;
  }

  try {
    const { data, error } = await supabase.rpc(
      "get_public_provider_trust_metrics",
      {
        p_provider_ids: [...providerIds],
      },
    );

    if (error || !Array.isArray(data)) {
      return result;
    }

    for (const row of data) {
      if (!row || typeof row.provider_id !== "string") continue;
      const rateRaw = row.success_rate_percent;
      const rateNum =
        rateRaw !== null && rateRaw !== undefined ? Number(rateRaw) : null;
      result.set(row.provider_id, {
        providerId: row.provider_id,
        successfulCount: Math.max(0, Number(row.successful_count ?? 0) || 0),
        providerFailureCount: Math.max(
          0,
          Number(row.provider_failure_count ?? 0) || 0,
        ),
        eligibleFinalizedCount: Math.max(
          0,
          Number(row.eligible_finalized_count ?? 0) || 0,
        ),
        successRatePercent:
          rateNum !== null && Number.isFinite(rateNum) ? rateNum : null,
        minSampleSize: Math.max(3, Number(row.min_sample_size ?? 10) || 10),
        hasSufficientSample: Boolean(row.has_sufficient_sample),
        calculationPeriod: String(row.calculation_period ?? "all_time"),
        identityVerificationStatus: String(
          row.identity_verification_status ?? "not_submitted",
        ),
      });
    }
  } catch {
    // Graceful fallback when migration 058 RPC is not yet applied
  }

  return result;
}

export async function fetchVisibleReviewAggregatesByProviderIds(
  supabase: ReturnType<typeof createSupabasePublicClient>,
  providerIds: readonly string[],
): Promise<Map<string, { rating: number | null; reviewCount: number }>> {
  const result = new Map<
    string,
    { rating: number | null; reviewCount: number }
  >();
  if (providerIds.length === 0) {
    return result;
  }

  const { data: reviewRows } = await supabase
    .from("reviews")
    .select("provider_id, rating")
    .in("provider_id", [...providerIds])
    .eq("is_visible", true)
    .returns<Array<Pick<ReviewRow, "provider_id" | "rating">>>();

  const totalsByProvider = new Map<string, { sum: number; count: number }>();
  for (const row of reviewRows ?? []) {
    const ratingValue = Number(row.rating);
    if (!Number.isFinite(ratingValue) || ratingValue <= 0) {
      continue;
    }
    const existing = totalsByProvider.get(row.provider_id);
    if (existing) {
      existing.sum += ratingValue;
      existing.count += 1;
    } else {
      totalsByProvider.set(row.provider_id, { sum: ratingValue, count: 1 });
    }
  }

  for (const [providerId, stats] of totalsByProvider.entries()) {
    result.set(providerId, {
      rating:
        stats.count > 0
          ? Math.round((stats.sum / stats.count) * 10) / 10
          : null,
      reviewCount: stats.count,
    });
  }

  return result;
}

const getCrossRequestPublishedProvidersBrowsePage = unstable_cache(
  async (
    page: number,
    pageSize: number,
  ): Promise<PublishedProvidersDirectoryData> => {
    const supabase = createSupabasePublicClient();
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    const [categoriesHierarchy, providersRes] = await Promise.all([
      getActiveCategoriesWithSubcategories(),
      supabase
        .from("provider_profiles")
        .select(PROVIDER_PUBLIC_COLUMNS, { count: "exact" })
        .eq("is_published", true)
        .order("created_at", { ascending: false })
        .range(from, to)
        .returns<ProviderProfileRow[]>(),
    ]);

    const { data: providerRows, count, error } = providersRes;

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

    const categoryMap = new Map<string, ProviderCategoryOption>();
    for (const cat of categoriesHierarchy) {
      const option: ProviderCategoryOption = {
        id: cat.id,
        slug: cat.slug,
        nameAr: cat.nameAr,
        nameEn: cat.nameEn,
      };
      categoryMap.set(cat.id, option);
      categoryMap.set(cat.slug, option);
    }

    const totalCount = count ?? providerRows.length;
    const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

    const providers: PublicProviderProfileViewModel[] = providerRows.map(
      (provider) => {
        const reviewStats = reviewStatsByProviderId.get(provider.id);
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
          primaryCategory: provider.primary_category_id
            ? (categoryMap.get(provider.primary_category_id) ?? null)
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
          rating: reviewStats?.rating ?? null,
          reviewCount: reviewStats?.reviewCount ?? 0,
          trustMetrics: trustMetricsByProviderId.get(provider.id) ?? null,
        };
      },
    );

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
  },
  ["public-providers-directory-browse-v2"],
  {
    revalidate: 60,
    tags: [
      PUBLIC_CACHE_TAGS.catalog,
      PUBLIC_CACHE_TAGS.providers,
      PUBLIC_CACHE_TAGS.categories,
      PUBLIC_CACHE_TAGS.reviews,
    ],
  },
);

/**
 * Fetches paginated published provider profiles (`is_published = true`) for the public directory.
 * Connects directly to the indexed `search_marketplace` PostgreSQL RPC for bilingual normalized
 * queries, server-side pagination, and real aggregated ratings without in-memory row caps.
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

  if (isLaravelCatalogAdapterEnabled()) {
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
      });
      if (sanitizedQuery) {
        qs.set("q", sanitizedQuery);
      }
      const res = await laravelFetch<PublishedProvidersDirectoryData>(
        `/api/v1/public/providers?${qs.toString()}`,
        { method: "GET" },
      );
      if (res.ok && res.data) {
        return res.data;
      }
    } catch {
      // Never silently fall back to Supabase
    }

    return {
      providers: [],
      totalCount: 0,
      page,
      pageSize,
      totalPages: 0,
      hasNextPage: false,
      hasPreviousPage: page > 1,
      query: sanitizedQuery,
    };
  }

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
    // Fast-path: When browsing without a search query, serve from cross-request cache
    // backed by an index-backed range query (single categories fetch, zero cookies).
    if (!sanitizedQuery) {
      return await getCrossRequestPublishedProvidersBrowsePage(page, pageSize);
    }

    const supabase = createSupabasePublicClient();

    // Query path: Delegate bilingual search, ranking, ratings aggregation, and pagination
    // directly to the indexed `public.search_marketplace` RPC (no 150-row in-memory cap).
    const criteria = parseNormalizedSearchCriteria({
      query: sanitizedQuery,
      scope: "providers",
    });

    const [categoriesHierarchy, rpcRes] = await Promise.all([
      getActiveCategoriesWithSubcategories(),
      supabase.rpc("search_marketplace", {
        p_scope: "providers",
        p_tokens: [...criteria.tokens],
        p_core_tokens: [...criteria.coreTokens],
        p_normalized_query: criteria.normalizedQuery,
        p_sort: "relevance",
        p_page: page,
        p_page_size: pageSize,
      }),
    ]);

    const payload = rpcRes.data as unknown as RpcProviderSearchPayload | null;
    const rpcItems = payload?.providers?.items ?? [];
    const totalCount = Math.max(0, Number(payload?.providers?.total ?? 0) || 0);
    const totalPages = totalCount > 0 ? Math.ceil(totalCount / pageSize) : 0;

    if (rpcRes.error || !payload || rpcItems.length === 0) {
      return {
        providers: [],
        totalCount,
        page,
        pageSize,
        totalPages,
        hasNextPage: false,
        hasPreviousPage: page > 1,
        query: sanitizedQuery,
      };
    }

    const providerIds = rpcItems.map((item) => item.id);
    const { data: providerRows, error: providersError } = await supabase
      .from("provider_profiles")
      .select(PROVIDER_PUBLIC_COLUMNS)
      .in("id", providerIds)
      .eq("is_published", true)
      .returns<ProviderProfileRow[]>();

    if (providersError || !providerRows || providerRows.length === 0) {
      return {
        providers: [],
        totalCount: 0,
        page,
        pageSize,
        totalPages: 0,
        hasNextPage: false,
        hasPreviousPage: page > 1,
        query: sanitizedQuery,
      };
    }

    const userIds = Array.from(new Set(providerRows.map((p) => p.user_id)));
    const [publicProfilesRes, trustMetricsByProviderId] = await Promise.all([
      supabase
        .from("public_profiles")
        .select("id, avatar_url")
        .in("id", userIds)
        .returns<Array<Pick<PublicProfileViewRow, "id" | "avatar_url">>>(),
      fetchPublicProviderTrustMetricsByIds(supabase, providerIds),
    ]);
    const publicProfiles = publicProfilesRes.data;

    const avatarByUserId = new Map<string, string | null>();
    for (const pub of publicProfiles ?? []) {
      avatarByUserId.set(pub.id, pub.avatar_url);
    }

    const categoryCatalogMap = new Map<string, ProviderCategoryOption>();
    for (const cat of categoriesHierarchy) {
      const option: ProviderCategoryOption = {
        id: cat.id,
        slug: cat.slug,
        nameAr: cat.nameAr,
        nameEn: cat.nameEn,
      };
      categoryCatalogMap.set(cat.id, option);
      categoryCatalogMap.set(cat.slug, option);
    }

    const providerById = new Map<string, ProviderProfileRow>();
    for (const row of providerRows) {
      providerById.set(row.id, row);
    }

    const providers: PublicProviderProfileViewModel[] = [];
    for (const rpcItem of rpcItems) {
      const provider = providerById.get(rpcItem.id);
      if (!provider) {
        continue;
      }

      const reviewCount = Math.max(0, Number(rpcItem.review_count ?? 0) || 0);
      const parsedRating =
        rpcItem.avg_rating !== null && rpcItem.avg_rating !== undefined
          ? Number(rpcItem.avg_rating)
          : null;
      const rating =
        reviewCount > 0 &&
        parsedRating !== null &&
        Number.isFinite(parsedRating) &&
        parsedRating > 0
          ? Math.round(parsedRating * 10) / 10
          : null;

      providers.push({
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
          ? (categoryCatalogMap.get(provider.primary_category_id) ?? null)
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
        trustMetrics: trustMetricsByProviderId.get(provider.id) ?? null,
      });
    }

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
