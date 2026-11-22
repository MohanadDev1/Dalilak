import {
  getCurrentAuthUser,
  requireAuthenticatedUser,
} from "@/features/authentication";
import {
  type CategoryItem,
  getActiveCategoriesWithSubcategories,
  type SubcategoryItem,
} from "@/features/categories";
import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import { isSupabaseConfigured } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase";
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

/**
 * Lists published services (`status = 'published'`) for `/[locale]/services`.
 * Never fabricates services, ratings, or order counts.
 */
export async function listPublishedServices(): Promise<
  readonly ServiceItemViewModel[]
> {
  if (!isSupabaseConfigured()) {
    return [];
  }

  try {
    const [supabase, categoriesWithSubs] = await Promise.all([
      createSupabaseServerClient(),
      getActiveCategoriesWithSubcategories(),
    ]);

    const { data: serviceRows, error } = await supabase
      .from("services")
      .select("*")
      .eq("status", "published")
      .order("created_at", { ascending: false })
      .limit(48)
      .returns<ServiceRow[]>();

    if (error || !serviceRows || serviceRows.length === 0) {
      return [];
    }

    const providerIds = Array.from(
      new Set(serviceRows.map((s) => s.provider_id)),
    );

    const { data: providerRows } = await supabase
      .from("provider_profiles")
      .select("*")
      .in("id", providerIds)
      .eq("is_published", true)
      .returns<ProviderProfileRow[]>();

    if (!providerRows || providerRows.length === 0) {
      return [];
    }

    const userIds = Array.from(new Set(providerRows.map((p) => p.user_id)));
    const { data: publicProfiles } = await supabase
      .from("public_profiles")
      .select("*")
      .in("id", userIds)
      .returns<PublicProfileViewRow[]>();

    const avatarByUserId = new Map<string, string | null>();
    for (const pub of publicProfiles ?? []) {
      avatarByUserId.set(pub.id, pub.avatar_url);
    }

    const providerById = new Map<string, ServiceProviderSummary>();
    for (const p of providerRows) {
      providerById.set(p.id, {
        id: p.id,
        userId: p.user_id,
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
      });
    }

    const { categoryById, subcategoryById } =
      buildCategoryLookupMaps(categoriesWithSubs);

    const publishedItems: ServiceItemViewModel[] = [];

    for (const row of serviceRows) {
      const providerSummary = providerById.get(row.provider_id);
      if (!providerSummary) {
        continue;
      }
      publishedItems.push(
        mapServiceRowToViewModel(
          row,
          providerSummary,
          categoryById,
          subcategoryById,
        ),
      );
    }

    return publishedItems;
  } catch {
    return [];
  }
}

/**
 * Retrieves a single service detail view model by its `id` (or `slug`).
 *
 * Security & Visibility:
 * - Public visitors can view the service ONLY when `status === 'published'`.
 * - Draft or Inactive services return `null` (404) for everyone except the
 *   owning provider (`provider.userId === currentUser.id`).
 */
export async function getPublicServiceDetailById(
  idOrSlug: string,
): Promise<PublicServiceDetailViewModel | null> {
  if (!isSupabaseConfigured()) {
    return null;
  }

  try {
    const trimmed = idOrSlug.trim();
    const [supabase, currentUser, categoriesWithSubs] = await Promise.all([
      createSupabaseServerClient(),
      getCurrentAuthUser(),
      getActiveCategoriesWithSubcategories(),
    ]);

    const query = supabase.from("services").select("*");
    const { data: serviceRow, error } = await (UUID_REGEX.test(trimmed)
      ? query.eq("id", trimmed)
      : query.eq("slug", trimmed.toLowerCase())
    ).maybeSingle<ServiceRow>();

    if (error || !serviceRow) {
      return null;
    }

    const { data: providerRow } = await supabase
      .from("provider_profiles")
      .select("*")
      .eq("id", serviceRow.provider_id)
      .maybeSingle<ProviderProfileRow>();

    if (!providerRow) {
      return null;
    }

    const isOwner = Boolean(
      currentUser && currentUser.id === providerRow.user_id,
    );
    const effectiveStatus =
      serviceRow.status ?? (serviceRow.is_active ? "published" : "inactive");

    if (
      (effectiveStatus !== "published" || !providerRow.is_published) &&
      !isOwner
    ) {
      return null;
    }

    const [{ data: publicProfile }, { data: contactProfile }] =
      await Promise.all([
        supabase
          .from("public_profiles")
          .select("*")
          .eq("id", providerRow.user_id)
          .maybeSingle<PublicProfileViewRow>(),
        supabase
          .from("profiles")
          .select("phone, contact_email, is_phone_visible, is_email_visible")
          .eq("id", providerRow.user_id)
          .maybeSingle<ProfileRow>(),
      ]);

    const isPhoneVisible = Boolean(contactProfile?.is_phone_visible);
    const isEmailVisible = Boolean(contactProfile?.is_email_visible);
    const contactPhone =
      isOwner || isPhoneVisible ? (contactProfile?.phone ?? null) : null;
    const contactEmail =
      isOwner || isEmailVisible
        ? (contactProfile?.contact_email ?? null)
        : null;

    let providerRating: number | null = null;
    let providerReviewCount = 0;
    try {
      const { data: reviewRows } = await supabase
        .from("reviews")
        .select("rating")
        .eq("provider_id", providerRow.id)
        .eq("is_visible", true)
        .returns<ReviewRow[]>();

      if (reviewRows && reviewRows.length > 0) {
        providerReviewCount = reviewRows.length;
        const sum = reviewRows.reduce(
          (acc, r) => acc + (Number(r.rating) || 0),
          0,
        );
        providerRating = Math.round((sum / providerReviewCount) * 10) / 10;
      }
    } catch {
      providerRating = null;
      providerReviewCount = 0;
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

    let relatedServices: ServiceItemViewModel[] = [];
    try {
      const { data: relatedRows } = await supabase
        .from("services")
        .select("*")
        .eq("status", "published")
        .eq("category_id", serviceRow.category_id)
        .neq("id", serviceRow.id)
        .order("created_at", { ascending: false })
        .limit(3)
        .returns<ServiceRow[]>();

      if (relatedRows && relatedRows.length > 0) {
        const relProviderIds = Array.from(
          new Set(relatedRows.map((r) => r.provider_id)),
        );
        const { data: relProviderRows } = await supabase
          .from("provider_profiles")
          .select("*")
          .in("id", relProviderIds)
          .eq("is_published", true)
          .returns<ProviderProfileRow[]>();

        if (relProviderRows && relProviderRows.length > 0) {
          const relUserIds = Array.from(
            new Set(relProviderRows.map((p) => p.user_id)),
          );
          const { data: relPublicProfiles } = await supabase
            .from("public_profiles")
            .select("*")
            .in("id", relUserIds)
            .returns<PublicProfileViewRow[]>();

          const relAvatarMap = new Map<string, string | null>();
          for (const pub of relPublicProfiles ?? []) {
            relAvatarMap.set(pub.id, pub.avatar_url);
          }

          const relProviderMap = new Map<string, ServiceProviderSummary>();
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
      }
    } catch {
      relatedServices = [];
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
  } catch {
    return null;
  }
}
