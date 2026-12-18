import { cache } from "react";
import { unstable_cache } from "next/cache";

import {
  getCurrentAuthUser,
  requireAuthenticatedUser,
} from "@/features/authentication/queries";
import { getActiveCategoriesWithSubcategories } from "@/features/categories/queries";
import type { CategoryItem, SubcategoryItem } from "@/features/categories/types";
import { evaluateProviderReadiness } from "@/features/providers/readiness";
import { getAuthoritativeProviderReadinessForUser } from "@/features/providers/server/readiness-server";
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
  ProfileRow,
  ProviderProfileRow,
  PublicProfileViewRow,
  ReviewRow,
  ServiceRow,
} from "@/types";
import type {
  ProviderServicesWorkspaceViewModel,
  PublicServiceDetailViewModel,
  ServiceItemViewModel,
  ServiceProviderSummary,
} from "./types";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function buildCategoryLookupMaps(
  categoriesWithSubs: Awaited<
    ReturnType<typeof getActiveCategoriesWithSubcategories>
  >,
): {
  categoryById: Map<string, CategoryItem>;
  subcategoryById: Map<string, SubcategoryItem>;
} {
  const categoryById = new Map<string, CategoryItem>();
  const subcategoryById = new Map<string, SubcategoryItem>();

  for (const cat of categoriesWithSubs) {
    const categoryItem: CategoryItem = {
      id: cat.id,
      slug: cat.slug,
      nameAr: cat.nameAr,
      nameEn: cat.nameEn,
      descriptionAr: cat.descriptionAr,
      descriptionEn: cat.descriptionEn,
      iconName: cat.iconName,
      sortOrder: cat.sortOrder,
      isActive: cat.isActive,
    };
    categoryById.set(cat.id, categoryItem);
    categoryById.set(cat.slug, categoryItem);

    for (const sub of cat.subcategories) {
      subcategoryById.set(sub.id, sub);
      subcategoryById.set(sub.slug, sub);
    }
  }

  return { categoryById, subcategoryById };
}

function mapServiceRowToViewModel(
  row: ServiceRow,
  providerSummary: ServiceProviderSummary,
  categoryById: Map<string, CategoryItem>,
  subcategoryById: Map<string, SubcategoryItem>,
): ServiceItemViewModel {
  const resolvedStatus =
    row.status ?? (row.is_active ? "published" : "inactive");

  const resolvedDeliveryType =
    row.delivery_type ??
    (row.delivery_mode === "remote"
      ? "remote"
      : row.delivery_mode === "onsite"
        ? "in_person"
        : "both");

  return {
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
    category: categoryById.get(row.category_id) ?? null,
    subcategory: row.subcategory_id
      ? (subcategoryById.get(row.subcategory_id) ?? null)
      : null,
    provider: providerSummary,
  };
}

/**
 * Resolves the authenticated provider's services management workspace.
 * Enforces server-side authentication and scopes services strictly to
 * `provider_id = account.providerProfile.id`.
 */
export async function requireProviderServicesWorkspace(
  locale: Locale = DEFAULT_LOCALE,
  redirectToPath: string = ROUTES.provider.services,
): Promise<ProviderServicesWorkspaceViewModel> {
  const account = await requireAuthenticatedUser(locale, redirectToPath);
  const provider = account.providerProfile;

  const readiness = await getAuthoritativeProviderReadinessForUser(
    account.userId,
  );

  if (!provider) {
    return {
      userId: account.userId,
      hasProviderProfile: false,
      providerId: null,
      providerDisplayName:
        account.profile?.full_name ?? account.email.split("@")[0] ?? "Provider",
      providerCity: account.profile?.city ?? "",
      providerArea: account.profile?.area ?? "",
      providerDeliveryPreference: "both",
      services: [],
      readiness,
    };
  }

  const providerSummary: ServiceProviderSummary = {
    id: provider.id,
    userId: provider.user_id,
    slug: provider.slug,
    displayName: provider.display_name,
    avatarUrl: account.profile?.avatar_url ?? null,
    headlineAr: provider.headline_ar,
    headlineEn: provider.headline_en,
    primarySpecialization: provider.primary_specialization,
    city: provider.city ?? account.profile?.city ?? null,
    area: provider.area ?? account.profile?.area ?? null,
    yearsOfExperience: provider.years_of_experience,
    isAvailable: provider.is_available,
    isVerified: provider.verification_status === "verified",
  };

  if (isLaravelProviderAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    const [svcRes, categoriesWithSubs] = await Promise.all([
      token
        ? laravelFetch<{
            services?: Array<{
              id: string;
              slug: string;
              providerId: string;
              categoryId: string;
              subcategoryId: string | null;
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
              city: string | null;
              area: string | null;
              coverImageUrl: string | null;
              status: ServiceRow["status"];
              createdAt: string;
              updatedAt: string;
            }>;
            readiness?: typeof readiness;
          }>("/api/v1/provider/services", { method: "GET", bearerToken: token, locale })
        : Promise.resolve(null),
      getActiveCategoriesWithSubcategories(),
    ]);

    const { categoryById, subcategoryById } =
      buildCategoryLookupMaps(categoriesWithSubs);

    const services: ServiceItemViewModel[] =
      svcRes && svcRes.ok && Array.isArray(svcRes.data.services)
        ? svcRes.data.services.map((row) => ({
            id: row.id,
            slug: row.slug,
            providerId: row.providerId,
            categoryId: row.categoryId,
            subcategoryId: row.subcategoryId,
            titleAr: row.titleAr,
            titleEn: row.titleEn,
            descriptionAr: row.descriptionAr,
            descriptionEn: row.descriptionEn,
            pricingModel: row.pricingModel,
            priceAmount: row.priceAmount,
            currencyCode: row.currencyCode || "YER",
            pricingUnit: row.pricingUnit ?? null,
            deliveryMode: row.deliveryMode,
            deliveryType: row.deliveryType ?? "both",
            city: row.city ?? providerSummary.city ?? null,
            area: row.area ?? providerSummary.area ?? null,
            coverImageUrl: row.coverImageUrl ?? null,
            status: row.status ?? "draft",
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
            category: categoryById.get(row.categoryId) ?? null,
            subcategory: row.subcategoryId
              ? (subcategoryById.get(row.subcategoryId) ?? null)
              : null,
            provider: providerSummary,
          }))
        : [];

    return {
      userId: account.userId,
      hasProviderProfile: true,
      providerId: provider.id,
      providerDisplayName: provider.display_name,
      providerCity: provider.city ?? account.profile?.city ?? "",
      providerArea: provider.area ?? account.profile?.area ?? "",
      providerDeliveryPreference: provider.delivery_preference ?? "both",
      services,
      readiness:
        svcRes && svcRes.ok && svcRes.data.readiness
          ? svcRes.data.readiness
          : readiness,
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      userId: account.userId,
      hasProviderProfile: true,
      providerId: provider.id,
      providerDisplayName: provider.display_name,
      providerCity: provider.city ?? account.profile?.city ?? "",
      providerArea: provider.area ?? account.profile?.area ?? "",
      providerDeliveryPreference: provider.delivery_preference ?? "both",
      services: [],
      readiness: evaluateProviderReadiness({
        hasProviderProfile: true,
        providerId: provider.id,
        isAccountActive: account.isAccountActive,
        fullName: account.profile?.full_name ?? null,
      }),
    };
  }

  try {
    const [supabase, categoriesWithSubs] = await Promise.all([
      createSupabaseServerClient(),
      getActiveCategoriesWithSubcategories(),
    ]);

    const { data: serviceRows } = await supabase
      .from("services")
      .select("*")
      .eq("provider_id", provider.id)
      .order("updated_at", { ascending: false })
      .returns<ServiceRow[]>();

    const { categoryById, subcategoryById } =
      buildCategoryLookupMaps(categoriesWithSubs);

    const services = (serviceRows ?? []).map((row) =>
      mapServiceRowToViewModel(
        row,
        providerSummary,
        categoryById,
        subcategoryById,
      ),
    );

    return {
      userId: account.userId,
      hasProviderProfile: true,
      providerId: provider.id,
      providerDisplayName: provider.display_name,
      providerCity: provider.city ?? account.profile?.city ?? "",
      providerArea: provider.area ?? account.profile?.area ?? "",
      providerDeliveryPreference: provider.delivery_preference ?? "both",
      services,
      readiness,
    };
  } catch {
    return {
      userId: account.userId,
      hasProviderProfile: true,
      providerId: provider.id,
      providerDisplayName: provider.display_name,
      providerCity: provider.city ?? account.profile?.city ?? "",
      providerArea: provider.area ?? account.profile?.area ?? "",
      providerDeliveryPreference: provider.delivery_preference ?? "both",
      services: [],
      readiness,
    };
  }
}

/**
 * Fetches a single service strictly owned by the authenticated provider.
 * Returns `null` if the service does not exist or belongs to another provider.
 */
export async function requireProviderOwnedServiceById(
  serviceId: string,
  locale: Locale = DEFAULT_LOCALE,
): Promise<{
  workspace: ProviderServicesWorkspaceViewModel;
  service: ServiceItemViewModel | null;
}> {
  const workspace = await requireProviderServicesWorkspace(
    locale,
    `${ROUTES.provider.services}/${serviceId}/edit`,
  );

  const matched =
    workspace.services.find((item) => item.id === serviceId) ?? null;

  return {
    workspace,
    service: matched,
  };
}

const SERVICE_DETAIL_COLUMNS =
  "id, provider_id, category_id, subcategory_id, slug, title_ar, title_en, description_ar, description_en, pricing_model, price_amount, currency_code, pricing_unit, delivery_mode, delivery_type, city, area, cover_image_url, status, is_active, created_at, updated_at";

const PROVIDER_SUMMARY_COLUMNS =
  "id, user_id, slug, display_name, headline_ar, headline_en, primary_specialization, city, area, years_of_experience, is_available, is_published, verification_status";

type PublicProviderContactRow = Pick<
  ProfileRow,
  "phone" | "contact_email" | "is_phone_visible" | "is_email_visible"
>;

async function assembleServiceDetailFromClient(
  supabase: ReturnType<typeof createSupabasePublicClient>,
  trimmed: string,
  currentUserId: string | null,
): Promise<PublicServiceDetailViewModel | null> {
  const [categoriesWithSubs, serviceRes] = await Promise.all([
    getActiveCategoriesWithSubcategories(),
    (UUID_REGEX.test(trimmed)
      ? supabase
          .from("services")
          .select(SERVICE_DETAIL_COLUMNS)
          .eq("id", trimmed)
      : supabase
          .from("services")
          .select(SERVICE_DETAIL_COLUMNS)
          .eq("slug", trimmed.toLowerCase())
    ).maybeSingle<ServiceRow>(),
  ]);

  const serviceRow = serviceRes.data;
  if (serviceRes.error || !serviceRow) {
    return null;
  }

  // Tier 2 (parallel): Fetch the service's provider AND related services in the same category concurrently.
  const [providerRes, relatedRes] = await Promise.all([
    supabase
      .from("provider_profiles")
      .select(PROVIDER_SUMMARY_COLUMNS)
      .eq("id", serviceRow.provider_id)
      .maybeSingle<ProviderProfileRow>(),
    supabase
      .from("services")
      .select(SERVICE_DETAIL_COLUMNS)
      .eq("status", "published")
      .eq("category_id", serviceRow.category_id)
      .neq("id", serviceRow.id)
      .order("created_at", { ascending: false })
      .limit(3)
      .returns<ServiceRow[]>(),
  ]);

  const providerRow = providerRes.data;
  if (!providerRow) {
    return null;
  }

  const isOwner = Boolean(
    currentUserId && currentUserId === providerRow.user_id,
  );
  const effectiveStatus =
    serviceRow.status ?? (serviceRow.is_active ? "published" : "inactive");

  if (
    (effectiveStatus !== "published" || !providerRow.is_published) &&
    !isOwner
  ) {
    return null;
  }

  const fetchProviderContact =
    async (): Promise<PublicProviderContactRow | null> => {
      try {
        if (isOwner) {
          const { data } = await supabase
            .from("profiles")
            .select("phone, contact_email, is_phone_visible, is_email_visible")
            .eq("id", providerRow.user_id)
            .maybeSingle<PublicProviderContactRow>();
          return data ?? null;
        }

        const { data, error: rpcError } = await supabase.rpc(
          "get_public_provider_contact",
          { p_provider_user_id: providerRow.user_id },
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

  const relatedRows = relatedRes.data ?? [];
  const relProviderIds = Array.from(
    new Set(
      relatedRows
        .map((r) => r.provider_id)
        .filter((pid) => pid !== providerRow.id),
    ),
  );

  // Tier 3 (parallel): Fetch provider public profile, contact, reviews, AND related providers together.
  const [publicProfileRes, contactProfile, reviewRes, relProvidersRes] =
    await Promise.all([
      supabase
        .from("public_profiles")
        .select("id, avatar_url, city, area")
        .eq("id", providerRow.user_id)
        .maybeSingle<
          Pick<PublicProfileViewRow, "id" | "avatar_url" | "city" | "area">
        >(),
      fetchProviderContact(),
      supabase
        .from("reviews")
        .select("rating")
        .eq("provider_id", providerRow.id)
        .eq("is_visible", true)
        .returns<Array<Pick<ReviewRow, "rating">>>(),
      relProviderIds.length > 0
        ? supabase
            .from("provider_profiles")
            .select(PROVIDER_SUMMARY_COLUMNS)
            .in("id", relProviderIds)
            .eq("is_published", true)
            .returns<ProviderProfileRow[]>()
        : Promise.resolve({ data: [] as ProviderProfileRow[], error: null }),
    ]);

  const publicProfile = publicProfileRes.data;
  const isPhoneVisible = Boolean(contactProfile?.is_phone_visible);
  const isEmailVisible = Boolean(contactProfile?.is_email_visible);
  const contactPhone =
    isOwner || isPhoneVisible ? (contactProfile?.phone ?? null) : null;
  const contactEmail =
    isOwner || isEmailVisible ? (contactProfile?.contact_email ?? null) : null;

  let providerRating: number | null = null;
  let providerReviewCount = 0;
  const reviewRows = reviewRes.data ?? [];
  if (reviewRows.length > 0) {
    providerReviewCount = reviewRows.length;
    const sum = reviewRows.reduce(
      (acc, r) => acc + (Number(r.rating) || 0),
      0,
    );
    providerRating = Math.round((sum / providerReviewCount) * 10) / 10;
  }

  const providerSummary: ServiceProviderSummary = {
    id: providerRow.id,
    userId: providerRow.user_id,
    slug: providerRow.slug,
    displayName: providerRow.display_name,
    avatarUrl: publicProfile?.avatar_url ?? null,
    headlineAr: providerRow.headline_ar,
    headlineEn: providerRow.headline_en,
    primarySpecialization: providerRow.primary_specialization,
    city: providerRow.city ?? publicProfile?.city ?? null,
    area: providerRow.area ?? publicProfile?.area ?? null,
    yearsOfExperience: providerRow.years_of_experience,
    isAvailable: providerRow.is_available,
    isVerified: providerRow.verification_status === "verified",
    rating: providerRating,
    reviewCount: providerReviewCount,
    contactPhone,
    contactEmail,
  };

  const { categoryById, subcategoryById } =
    buildCategoryLookupMaps(categoriesWithSubs);

  const viewModel = mapServiceRowToViewModel(
    serviceRow,
    providerSummary,
    categoryById,
    subcategoryById,
  );

  // Hydrate related services (Tier 4 only when related services belong to other providers)
  const relatedServices: ServiceItemViewModel[] = [];
  if (relatedRows.length > 0) {
    const relProviderRows = relProvidersRes.data ?? [];
    const relUserIds = Array.from(
      new Set(
        relProviderRows
          .map((p) => p.user_id)
          .filter((uid) => uid !== providerRow.user_id),
      ),
    );

    const relAvatarMap = new Map<string, string | null>([
      [providerRow.user_id, publicProfile?.avatar_url ?? null],
    ]);

    if (relUserIds.length > 0) {
      const { data: relPublicProfiles } = await supabase
        .from("public_profiles")
        .select("id, avatar_url")
        .in("id", relUserIds)
        .returns<Array<Pick<PublicProfileViewRow, "id" | "avatar_url">>>();

      for (const pub of relPublicProfiles ?? []) {
        relAvatarMap.set(pub.id, pub.avatar_url);
      }
    }

    const relProviderMap = new Map<string, ServiceProviderSummary>();
    if (providerRow.is_published) {
      relProviderMap.set(providerRow.id, providerSummary);
    }
    for (const p of relProviderRows) {
      relProviderMap.set(p.id, {
        id: p.id,
        userId: p.user_id,
        slug: p.slug,
        displayName: p.display_name,
        avatarUrl: relAvatarMap.get(p.user_id) ?? null,
        headlineAr: p.headline_ar,
        headlineEn: p.headline_en,
        primarySpecialization: p.primary_specialization,
        city: p.city,
        area: p.area,
        yearsOfExperience: p.years_of_experience,
        isAvailable: p.is_available,
        isVerified: p.verification_status === "verified",
      });
    }

    for (const row of relatedRows) {
      const relProv = relProviderMap.get(row.provider_id);
      if (relProv) {
        relatedServices.push(
          mapServiceRowToViewModel(
            row,
            relProv,
            categoryById,
            subcategoryById,
          ),
        );
      }
    }
  }

  return {
    service: viewModel,
    isOwner,
    isOwnerPreview: isOwner && effectiveStatus !== "published",
    relatedServices,
    providerRating,
    providerReviewCount,
    contactPhone,
    contactEmail,
    isPhoneVisible,
    isEmailVisible,
  };
}

const getCrossRequestPublishedServiceDetailById = unstable_cache(
  async (
    normalizedIdOrSlug: string,
  ): Promise<PublicServiceDetailViewModel | null> => {
    const supabase = createSupabasePublicClient();
    return assembleServiceDetailFromClient(supabase, normalizedIdOrSlug, null);
  },
  ["public-service-detail-v1"],
  {
    revalidate: 60,
    tags: [
      PUBLIC_CACHE_TAGS.catalog,
      PUBLIC_CACHE_TAGS.services,
      PUBLIC_CACHE_TAGS.providers,
      PUBLIC_CACHE_TAGS.reviews,
      PUBLIC_CACHE_TAGS.categories,
    ],
  },
);

const getCachedPublicServiceDetailById = cache(
  async (
    normalizedIdOrSlug: string,
  ): Promise<PublicServiceDetailViewModel | null> =>
    fetchPublicServiceDetailById(normalizedIdOrSlug),
);

/**
 * Retrieves a single service detail view model by its `id` (or `slug`).
 * Deduplicated per HTTP request via `React.cache()` so `generateMetadata` and
 * the page component share a single database fetch.
 *
 * Security & Visibility:
 * - Public visitors can view the service ONLY when `status === 'published'`.
 * - Draft or Inactive services return `null` (404) for everyone except the
 *   owning provider (`provider.userId === currentUser.id`).
 */
export async function getPublicServiceDetailById(
  idOrSlug: string,
): Promise<PublicServiceDetailViewModel | null> {
  return getCachedPublicServiceDetailById(idOrSlug.trim());
}

async function fetchPublicServiceDetailById(
  idOrSlug: string,
): Promise<PublicServiceDetailViewModel | null> {
  if (isLaravelCatalogAdapterEnabled()) {
    try {
      const trimmed = idOrSlug.trim();
      const bearerToken = isLaravelAuthAdapterEnabled()
        ? await getLaravelSessionToken()
        : null;
      const res = await laravelFetch<PublicServiceDetailViewModel>(
        `/api/v1/public/services/${encodeURIComponent(trimmed)}`,
        {
          method: "GET",
          ...(bearerToken ? { bearerToken } : {}),
        },
      );
      return res.ok && res.data ? res.data : null;
    } catch {
      return null;
    }
  }

  if (!isSupabaseConfigured()) {
    return null;
  }

  try {
    const trimmed = idOrSlug.trim();
    const currentUser = await getCurrentAuthUser();

    // Fast cached path for public visitors and non-owner authenticated viewers.
    const cachedPublic = await getCrossRequestPublishedServiceDetailById(trimmed);
    if (!currentUser) {
      return cachedPublic;
    }

    if (cachedPublic && cachedPublic.service.provider.userId !== currentUser.id) {
      return cachedPublic;
    }

    // Authenticated owner preview (draft/inactive or private owner contact fields):
    // always run directly against the user-scoped server client (never cached).
    const supabase = await createSupabaseServerClient();
    return await assembleServiceDetailFromClient(
      supabase,
      trimmed,
      currentUser.id,
    );
  } catch {
    return null;
  }
}
