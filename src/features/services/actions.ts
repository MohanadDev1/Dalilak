"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import { resolveActiveMutationUser } from "@/features/authentication";
import { getActiveCategoriesWithSubcategories } from "@/features/categories";
import { evaluateProviderOnboardingReadiness } from "@/features/providers/onboarding";
import { verifyImageMagicBytes } from "@/features/users/utils";
import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import { isSupabaseConfigured } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase";
import type {
  ActionResult,
  Locale,
  LocationRow,
  ProviderProfileRow,
  ServicePublicationStatus,
  ServiceRow,
} from "@/types";
import {
  SERVICE_ERROR_CODES,
  SERVICE_IMAGE_MIME_TO_EXT,
  SERVICE_IMAGES_BUCKET,
} from "./constants";
import {
  createServiceFormSchema,
  isAllowedServiceImageMimeType,
  validateServiceCoverImageMetadata,
} from "./schemas";
import type { ServiceValidationMessages } from "./types";
import {
  extractServiceImageStoragePath,
  generateServiceSlug,
  mapDeliveryTypeToLegacyMode,
} from "./utils";

async function getServerServiceValidationMessages(
  locale: Locale,
): Promise<ServiceValidationMessages> {
  const tVal = await getTranslations({ locale, namespace: "Validation" });
  return {
    required: tVal("required"),
    serviceTitleMinLength: tVal("serviceTitleMinLength"),
    serviceTitleMaxLength: tVal("serviceTitleMaxLength"),
    serviceDescMinLength: tVal("serviceDescMinLength"),
    serviceDescMaxLength: tVal("serviceDescMaxLength"),
    serviceCategoryRequired: tVal("serviceCategoryRequired"),
    serviceSubcategoryMismatch: tVal("serviceSubcategoryMismatch"),
    servicePriceInvalid: tVal("servicePriceInvalid"),
    serviceCurrencyInvalid: tVal("serviceCurrencyInvalid"),
    servicePricingUnitMaxLength: tVal("servicePricingUnitMaxLength"),
    cityMinLength: tVal("cityMinLength"),
    cityMaxLength: tVal("cityMaxLength"),
    areaMinLength: tVal("areaMinLength"),
    areaMaxLength: tVal("areaMaxLength"),
    serviceImageInvalidType: tVal("serviceImageInvalidType"),
    serviceImageTooLarge: tVal("serviceImageTooLarge"),
  };
}

function revalidateServiceRoutes(
  serviceId?: string,
  providerSlug?: string,
): void {
  revalidatePath(`/ar${ROUTES.provider.services}`);
  revalidatePath(`/en${ROUTES.provider.services}`);
  revalidatePath(`/ar${ROUTES.services}`);
  revalidatePath(`/en${ROUTES.services}`);
  if (serviceId) {
    revalidatePath(`/ar${ROUTES.services}/${serviceId}`);
    revalidatePath(`/en${ROUTES.services}/${serviceId}`);
    revalidatePath(`/ar${ROUTES.provider.services}/${serviceId}/edit`);
    revalidatePath(`/en${ROUTES.provider.services}/${serviceId}/edit`);
  }
  if (providerSlug) {
    revalidatePath(`/ar${ROUTES.providers}/${providerSlug}`);
    revalidatePath(`/en${ROUTES.providers}/${providerSlug}`);
  }
}

async function uploadServiceCoverImageIfPresent(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  userId: string,
  file: File | null,
  validationMessages: ServiceValidationMessages,
): Promise<
  | { ok: true; publicUrl: string | null }
  | { ok: false; code: string; message: string }
> {
  if (!file || file.size === 0) {
    return { ok: true, publicUrl: null };
  }

  const metaCheck = validateServiceCoverImageMetadata(file, validationMessages);
  if (!metaCheck.valid) {
    return {
      ok: false,
      code: SERVICE_ERROR_CODES.IMAGE_INVALID_TYPE,
      message: metaCheck.error,
    };
  }

  if (!isAllowedServiceImageMimeType(file.type)) {
    return {
      ok: false,
      code: SERVICE_ERROR_CODES.IMAGE_INVALID_TYPE,
      message: validationMessages.serviceImageInvalidType,
    };
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const isValidMagic = verifyImageMagicBytes(bytes, file.type);
  if (!isValidMagic) {
    return {
      ok: false,
      code: SERVICE_ERROR_CODES.IMAGE_INVALID_TYPE,
      message: validationMessages.serviceImageInvalidType,
    };
  }

  const ext = SERVICE_IMAGE_MIME_TO_EXT[file.type] ?? "jpg";
  const storagePath = `${userId}/service-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

  const { error: uploadError } = await supabase.storage
    .from(SERVICE_IMAGES_BUCKET)
    .upload(storagePath, bytes, {
      contentType: file.type,
      upsert: false,
    });

  if (uploadError) {
    return {
      ok: false,
      code: SERVICE_ERROR_CODES.SAVE_FAILED,
      message: validationMessages.serviceImageInvalidType,
    };
  }

  const { data: publicUrlData } = supabase.storage
    .from(SERVICE_IMAGES_BUCKET)
    .getPublicUrl(storagePath);

  return {
    ok: true,
    publicUrl: publicUrlData.publicUrl,
  };
}

/**
 * Server Action: Create a new Service owned by the authenticated provider.
 *
 * Security:
 * - Derives user identity strictly from `supabase.auth.getUser()`.
 * - Verifies the user has an active `provider_profiles` record and sets
 *   `provider_id = provider.id` on the server (never trusting client IDs).
 * - Validates category and optional subcategory association.
 * - Validates cover image MIME type, size (`<= 5 MB`), and magic bytes.
 */
export async function createServiceAction(
  formData: FormData,
  locale: Locale = DEFAULT_LOCALE,
): Promise<ActionResult<{ serviceId: string }>> {
  const [tServices, validationMessages] = await Promise.all([
    getTranslations({ locale, namespace: "Services" }),
    getServerServiceValidationMessages(locale),
  ]);

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: SERVICE_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tServices("feedback.supabaseNotConfigured"),
      },
    };
  }

  const rawValues = {
    titleAr: String(formData.get("titleAr") ?? ""),
    titleEn: String(formData.get("titleEn") ?? ""),
    descriptionAr: String(formData.get("descriptionAr") ?? ""),
    descriptionEn: String(formData.get("descriptionEn") ?? ""),
    categoryId: String(formData.get("categoryId") ?? ""),
    subcategoryId: String(formData.get("subcategoryId") ?? ""),
    priceAmount: formData.get("priceAmount") ?? 0,
    currencyCode: String(formData.get("currencyCode") ?? "YER"),
    pricingUnit: String(formData.get("pricingUnit") ?? ""),
    deliveryType: String(formData.get("deliveryType") ?? "both"),
    city: String(formData.get("city") ?? ""),
    area: String(formData.get("area") ?? ""),
    status: String(formData.get("status") ?? "draft"),
  };

  const schema = createServiceFormSchema(validationMessages);
  const parsed = schema.safeParse(rawValues);

  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "root");
      if (!fieldErrors[key]) {
        fieldErrors[key] = [];
      }
      fieldErrors[key].push(issue.message);
    }
    return {
      success: false,
      error: {
        code: SERVICE_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? tServices("feedback.genericError"),
        fieldErrors,
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    locale,
    SERVICE_ERROR_CODES.UNAUTHORIZED,
    tServices("feedback.unauthorizedError"),
  );
  if (!auth.ok) {
    return auth.result;
  }
  const user = auth.user;

  try {
    const [supabase, categoriesWithSubs] = await Promise.all([
      createSupabaseServerClient(),
      getActiveCategoriesWithSubcategories(),
    ]);

    const { data: provider } = await supabase
      .from("provider_profiles")
      .select(
        "id, slug, user_id, display_name, city, area, primary_category_id, primary_specialization, headline_ar, headline_en, bio_ar, bio_en, skills",
      )
      .eq("user_id", user.id)
      .maybeSingle<
        Pick<
          ProviderProfileRow,
          | "id"
          | "slug"
          | "user_id"
          | "display_name"
          | "city"
          | "area"
          | "primary_category_id"
          | "primary_specialization"
          | "headline_ar"
          | "headline_en"
          | "bio_ar"
          | "bio_en"
          | "skills"
        >
      >();

    if (!provider) {
      return {
        success: false,
        error: {
          code: SERVICE_ERROR_CODES.PROVIDER_REQUIRED,
          message: tServices("feedback.providerRequiredError"),
        },
      };
    }

    const values = parsed.data;

    // Enforce T-054: a service may always be saved as `draft`,
    // but cannot be `published` until the provider's core profile requirements are met.
    if (values.status === "published") {
      const readiness = evaluateProviderOnboardingReadiness({
        displayName: provider.display_name,
        city: provider.city,
        area: provider.area,
        primaryCategoryId: provider.primary_category_id,
        primarySpecialization: provider.primary_specialization,
        headlineAr: provider.headline_ar,
        headlineEn: provider.headline_en,
        bioAr: provider.bio_ar,
        bioEn: provider.bio_en,
        skills: Array.isArray(provider.skills) ? provider.skills : [],
      });

      if (!readiness.isCoreProfileReady) {
        const tProvider = await getTranslations({
          locale,
          namespace: "ProviderProfile",
        });
        return {
          success: false,
          error: {
            code: SERVICE_ERROR_CODES.PROVIDER_REQUIRED,
            message: tProvider("onboarding.servicePublishBlockedError"),
          },
        };
      }
    }

    // Validate category & optional subcategory consistency
    const matchedCategory = categoriesWithSubs.find(
      (cat) => cat.id === values.categoryId || cat.slug === values.categoryId,
    );

    if (!matchedCategory) {
      return {
        success: false,
        error: {
          code: SERVICE_ERROR_CODES.VALIDATION_ERROR,
          message: validationMessages.serviceCategoryRequired,
          fieldErrors: {
            categoryId: [validationMessages.serviceCategoryRequired],
          },
        },
      };
    }

    let resolvedSubcategoryId: string | null = null;
    if (values.subcategoryId && values.subcategoryId !== "none") {
      const matchedSub = matchedCategory.subcategories.find(
        (sub) =>
          sub.id === values.subcategoryId || sub.slug === values.subcategoryId,
      );
      if (!matchedSub) {
        return {
          success: false,
          error: {
            code: SERVICE_ERROR_CODES.VALIDATION_ERROR,
            message: validationMessages.serviceSubcategoryMismatch,
            fieldErrors: {
              subcategoryId: [validationMessages.serviceSubcategoryMismatch],
            },
          },
        };
      }
      resolvedSubcategoryId = matchedSub.id;
    }

    // Upload optional cover image
    const rawFile = formData.get("coverImage");
    const coverFile = rawFile instanceof File ? rawFile : null;
    const uploadResult = await uploadServiceCoverImageIfPresent(
      supabase,
      user.id,
      coverFile,
      validationMessages,
    );

    if (!uploadResult.ok) {
      return {
        success: false,
        error: {
          code: uploadResult.code,
          message: uploadResult.message,
        },
      };
    }

    // Resolve optional location_id from city
    let resolvedLocationId: string | null = null;
    const normalizedCity = values.city.trim();
    if (normalizedCity) {
      const { data: locRow } = await supabase
        .from("locations")
        .select("id")
        .eq("level", "city")
        .or(`name_ar.eq.${normalizedCity},name_en.eq.${normalizedCity}`)
        .maybeSingle<Pick<LocationRow, "id">>();
      if (locRow?.id) {
        resolvedLocationId = locRow.id;
      }
    }

    const slug = generateServiceSlug(
      values.titleEn || values.titleAr,
      `${provider.id.slice(0, 4)}${Date.now().toString(36).slice(-4)}`,
    );

    const { data: created, error: insertError } = await supabase
      .from("services")
      .insert({
        provider_id: provider.id,
        category_id: matchedCategory.id,
        subcategory_id: resolvedSubcategoryId,
        location_id: resolvedLocationId,
        slug,
        title_ar: values.titleAr,
        title_en: values.titleEn || null,
        description_ar: values.descriptionAr,
        description_en: values.descriptionEn || null,
        pricing_model: "fixed",
        price_amount: values.priceAmount,
        currency_code: values.currencyCode,
        pricing_unit: values.pricingUnit || null,
        delivery_mode: mapDeliveryTypeToLegacyMode(values.deliveryType),
        delivery_type: values.deliveryType,
        city: normalizedCity || null,
        area: values.area.trim() || null,
        cover_image_url: uploadResult.publicUrl,
        status: values.status,
        is_active: values.status === "published",
      } as never)
      .select("id")
      .single<Pick<ServiceRow, "id">>();

    if (insertError || !created) {
      return {
        success: false,
        error: {
          code: SERVICE_ERROR_CODES.SAVE_FAILED,
          message: tServices("feedback.genericError"),
        },
      };
    }

    revalidateServiceRoutes(created.id, provider.slug);

    return {
      success: true,
      data: { serviceId: created.id },
    };
  } catch {
    return {
      success: false,
      error: {
        code: SERVICE_ERROR_CODES.SAVE_FAILED,
        message: tServices("feedback.genericError"),
      },
    };
  }
}

/**
 * Server Action: Update an existing Service owned by the authenticated provider.
 *
 * Security:
 * - Verifies on the server that the target service belongs to the authenticated
 *   user's `provider_profiles.id` before applying any update.
 */
export async function updateServiceAction(
  serviceId: string,
  formData: FormData,
  locale: Locale = DEFAULT_LOCALE,
): Promise<ActionResult<{ serviceId: string }>> {
  const [tServices, validationMessages] = await Promise.all([
    getTranslations({ locale, namespace: "Services" }),
    getServerServiceValidationMessages(locale),
  ]);

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: SERVICE_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tServices("feedback.supabaseNotConfigured"),
      },
    };
  }

  const rawValues = {
    titleAr: String(formData.get("titleAr") ?? ""),
    titleEn: String(formData.get("titleEn") ?? ""),
    descriptionAr: String(formData.get("descriptionAr") ?? ""),
    descriptionEn: String(formData.get("descriptionEn") ?? ""),
    categoryId: String(formData.get("categoryId") ?? ""),
    subcategoryId: String(formData.get("subcategoryId") ?? ""),
    priceAmount: formData.get("priceAmount") ?? 0,
    currencyCode: String(formData.get("currencyCode") ?? "YER"),
    pricingUnit: String(formData.get("pricingUnit") ?? ""),
    deliveryType: String(formData.get("deliveryType") ?? "both"),
    city: String(formData.get("city") ?? ""),
    area: String(formData.get("area") ?? ""),
    status: String(formData.get("status") ?? "draft"),
  };

  const schema = createServiceFormSchema(validationMessages);
  const parsed = schema.safeParse(rawValues);

  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "root");
      if (!fieldErrors[key]) {
        fieldErrors[key] = [];
      }
      fieldErrors[key].push(issue.message);
    }
    return {
      success: false,
      error: {
        code: SERVICE_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? tServices("feedback.genericError"),
        fieldErrors,
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    locale,
    SERVICE_ERROR_CODES.UNAUTHORIZED,
    tServices("feedback.unauthorizedError"),
  );
  if (!auth.ok) {
    return auth.result;
  }
  const user = auth.user;

  try {
    const [supabase, categoriesWithSubs] = await Promise.all([
      createSupabaseServerClient(),
      getActiveCategoriesWithSubcategories(),
    ]);

    const { data: provider } = await supabase
      .from("provider_profiles")
      .select(
        "id, slug, user_id, display_name, city, area, primary_category_id, primary_specialization, headline_ar, headline_en, bio_ar, bio_en, skills",
      )
      .eq("user_id", user.id)
      .maybeSingle<
        Pick<
          ProviderProfileRow,
          | "id"
          | "slug"
          | "user_id"
          | "display_name"
          | "city"
          | "area"
          | "primary_category_id"
          | "primary_specialization"
          | "headline_ar"
          | "headline_en"
          | "bio_ar"
          | "bio_en"
          | "skills"
        >
      >();

    if (!provider) {
      return {
        success: false,
        error: {
          code: SERVICE_ERROR_CODES.FORBIDDEN,
          message: tServices("feedback.unauthorizedError"),
        },
      };
    }

    // Strict server-side ownership check
    const { data: existingService } = await supabase
      .from("services")
      .select("id, provider_id, cover_image_url")
      .eq("id", serviceId)
      .maybeSingle<Pick<ServiceRow, "id" | "provider_id" | "cover_image_url">>();

    if (!existingService || existingService.provider_id !== provider.id) {
      return {
        success: false,
        error: {
          code: SERVICE_ERROR_CODES.FORBIDDEN,
          message: tServices("feedback.unauthorizedError"),
        },
      };
    }

    const values = parsed.data;

    if (values.status === "published") {
      const readiness = evaluateProviderOnboardingReadiness({
        displayName: provider.display_name,
        city: provider.city,
        area: provider.area,
        primaryCategoryId: provider.primary_category_id,
        primarySpecialization: provider.primary_specialization,
        headlineAr: provider.headline_ar,
        headlineEn: provider.headline_en,
        bioAr: provider.bio_ar,
        bioEn: provider.bio_en,
        skills: Array.isArray(provider.skills) ? provider.skills : [],
      });

      if (!readiness.isCoreProfileReady) {
        const tProvider = await getTranslations({
          locale,
          namespace: "ProviderProfile",
        });
        return {
          success: false,
          error: {
            code: SERVICE_ERROR_CODES.PROVIDER_REQUIRED,
            message: tProvider("onboarding.servicePublishBlockedError"),
          },
        };
      }
    }

    const matchedCategory = categoriesWithSubs.find(
      (cat) => cat.id === values.categoryId || cat.slug === values.categoryId,
    );

    if (!matchedCategory) {
      return {
        success: false,
        error: {
          code: SERVICE_ERROR_CODES.VALIDATION_ERROR,
          message: validationMessages.serviceCategoryRequired,
          fieldErrors: {
            categoryId: [validationMessages.serviceCategoryRequired],
          },
        },
      };
    }

    let resolvedSubcategoryId: string | null = null;
    if (values.subcategoryId && values.subcategoryId !== "none") {
      const matchedSub = matchedCategory.subcategories.find(
        (sub) =>
          sub.id === values.subcategoryId || sub.slug === values.subcategoryId,
      );
      if (!matchedSub) {
        return {
          success: false,
          error: {
            code: SERVICE_ERROR_CODES.VALIDATION_ERROR,
            message: validationMessages.serviceSubcategoryMismatch,
            fieldErrors: {
              subcategoryId: [validationMessages.serviceSubcategoryMismatch],
            },
          },
        };
      }
      resolvedSubcategoryId = matchedSub.id;
    }

    const removeCoverImage = formData.get("removeCoverImage") === "true";
    const rawFile = formData.get("coverImage");
    const coverFile = rawFile instanceof File ? rawFile : null;

    let nextCoverImageUrl: string | null = existingService.cover_image_url;

    if (coverFile && coverFile.size > 0) {
      const uploadResult = await uploadServiceCoverImageIfPresent(
        supabase,
        user.id,
        coverFile,
        validationMessages,
      );
      if (!uploadResult.ok) {
        return {
          success: false,
          error: {
            code: uploadResult.code,
            message: uploadResult.message,
          },
        };
      }
      nextCoverImageUrl = uploadResult.publicUrl;

      const oldPath = extractServiceImageStoragePath(
        existingService.cover_image_url,
      );
      if (oldPath && oldPath.startsWith(`${user.id}/`)) {
        await supabase.storage.from(SERVICE_IMAGES_BUCKET).remove([oldPath]);
      }
    } else if (removeCoverImage) {
      nextCoverImageUrl = null;
      const oldPath = extractServiceImageStoragePath(
        existingService.cover_image_url,
      );
      if (oldPath && oldPath.startsWith(`${user.id}/`)) {
        await supabase.storage.from(SERVICE_IMAGES_BUCKET).remove([oldPath]);
      }
    }

    let resolvedLocationId: string | null = null;
    const normalizedCity = values.city.trim();
    if (normalizedCity) {
      const { data: locRow } = await supabase
        .from("locations")
        .select("id")
        .eq("level", "city")
        .or(`name_ar.eq.${normalizedCity},name_en.eq.${normalizedCity}`)
        .maybeSingle<Pick<LocationRow, "id">>();
      if (locRow?.id) {
        resolvedLocationId = locRow.id;
      }
    }

    const { error: updateError } = await supabase
      .from("services")
      .update({
        category_id: matchedCategory.id,
        subcategory_id: resolvedSubcategoryId,
        location_id: resolvedLocationId,
        title_ar: values.titleAr,
        title_en: values.titleEn || null,
        description_ar: values.descriptionAr,
        description_en: values.descriptionEn || null,
        price_amount: values.priceAmount,
        currency_code: values.currencyCode,
        pricing_unit: values.pricingUnit || null,
        delivery_mode: mapDeliveryTypeToLegacyMode(values.deliveryType),
        delivery_type: values.deliveryType,
        city: normalizedCity || null,
        area: values.area.trim() || null,
        cover_image_url: nextCoverImageUrl,
        status: values.status,
        is_active: values.status === "published",
      } as never)
      .eq("id", serviceId)
      .eq("provider_id", provider.id);

    if (updateError) {
      return {
        success: false,
        error: {
          code: SERVICE_ERROR_CODES.SAVE_FAILED,
          message: tServices("feedback.genericError"),
        },
      };
    }

    revalidateServiceRoutes(serviceId, provider.slug);

    return {
      success: true,
      data: { serviceId },
    };
  } catch {
    return {
      success: false,
      error: {
        code: SERVICE_ERROR_CODES.SAVE_FAILED,
        message: tServices("feedback.genericError"),
      },
    };
  }
}

/**
 * Server Action: Update the publication status ('draft' | 'published' | 'inactive')
 * of a provider-owned service.
 */
export async function updateServiceStatusAction(
  serviceId: string,
  nextStatus: ServicePublicationStatus,
  locale: Locale = DEFAULT_LOCALE,
): Promise<ActionResult<{ status: ServicePublicationStatus }>> {
  const tServices = await getTranslations({ locale, namespace: "Services" });

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: SERVICE_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tServices("feedback.supabaseNotConfigured"),
      },
    };
  }

  if (!["draft", "published", "inactive"].includes(nextStatus)) {
    return {
      success: false,
      error: {
        code: SERVICE_ERROR_CODES.VALIDATION_ERROR,
        message: tServices("feedback.genericError"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    locale,
    SERVICE_ERROR_CODES.UNAUTHORIZED,
    tServices("feedback.unauthorizedError"),
  );
  if (!auth.ok) {
    return auth.result;
  }
  const user = auth.user;

  try {
    const supabase = await createSupabaseServerClient();

    const { data: provider } = await supabase
      .from("provider_profiles")
      .select(
        "id, slug, display_name, city, area, primary_category_id, primary_specialization, headline_ar, headline_en, bio_ar, bio_en, skills",
      )
      .eq("user_id", user.id)
      .maybeSingle<
        Pick<
          ProviderProfileRow,
          | "id"
          | "slug"
          | "display_name"
          | "city"
          | "area"
          | "primary_category_id"
          | "primary_specialization"
          | "headline_ar"
          | "headline_en"
          | "bio_ar"
          | "bio_en"
          | "skills"
        >
      >();

    if (!provider) {
      return {
        success: false,
        error: {
          code: SERVICE_ERROR_CODES.FORBIDDEN,
          message: tServices("feedback.unauthorizedError"),
        },
      };
    }

    if (nextStatus === "published") {
      const readiness = evaluateProviderOnboardingReadiness({
        displayName: provider.display_name,
        city: provider.city,
        area: provider.area,
        primaryCategoryId: provider.primary_category_id,
        primarySpecialization: provider.primary_specialization,
        headlineAr: provider.headline_ar,
        headlineEn: provider.headline_en,
        bioAr: provider.bio_ar,
        bioEn: provider.bio_en,
        skills: Array.isArray(provider.skills) ? provider.skills : [],
      });

      if (!readiness.isCoreProfileReady) {
        const tProvider = await getTranslations({
          locale,
          namespace: "ProviderProfile",
        });
        return {
          success: false,
          error: {
            code: SERVICE_ERROR_CODES.PROVIDER_REQUIRED,
            message: tProvider("onboarding.servicePublishBlockedError"),
          },
        };
      }
    }

    const { data: updated, error } = await supabase
      .from("services")
      .update({
        status: nextStatus,
        is_active: nextStatus === "published",
      } as never)
      .eq("id", serviceId)
      .eq("provider_id", provider.id)
      .select("id, status")
      .maybeSingle<Pick<ServiceRow, "id" | "status">>();

    if (error || !updated) {
      return {
        success: false,
        error: {
          code: SERVICE_ERROR_CODES.FORBIDDEN,
          message: tServices("feedback.unauthorizedError"),
        },
      };
    }

    revalidateServiceRoutes(serviceId, provider.slug);

    return {
      success: true,
      data: { status: updated.status },
    };
  } catch {
    return {
      success: false,
      error: {
        code: SERVICE_ERROR_CODES.SAVE_FAILED,
        message: tServices("feedback.genericError"),
      },
    };
  }
}

/**
 * Server Action: Permanently delete a provider-owned service and clean up its
 * cover image in `service-images` storage.
 */
export async function deleteServiceAction(
  serviceId: string,
  locale: Locale = DEFAULT_LOCALE,
): Promise<ActionResult> {
  const tServices = await getTranslations({ locale, namespace: "Services" });

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: SERVICE_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tServices("feedback.supabaseNotConfigured"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    locale,
    SERVICE_ERROR_CODES.UNAUTHORIZED,
    tServices("feedback.unauthorizedError"),
  );
  if (!auth.ok) {
    return auth.result;
  }
  const user = auth.user;

  try {
    const supabase = await createSupabaseServerClient();

    const { data: provider } = await supabase
      .from("provider_profiles")
      .select("id, slug")
      .eq("user_id", user.id)
      .maybeSingle<Pick<ProviderProfileRow, "id" | "slug">>();

    if (!provider) {
      return {
        success: false,
        error: {
          code: SERVICE_ERROR_CODES.FORBIDDEN,
          message: tServices("feedback.unauthorizedError"),
        },
      };
    }

    const { data: existingService } = await supabase
      .from("services")
      .select("id, provider_id, cover_image_url")
      .eq("id", serviceId)
      .maybeSingle<Pick<ServiceRow, "id" | "provider_id" | "cover_image_url">>();

    if (!existingService || existingService.provider_id !== provider.id) {
      return {
        success: false,
        error: {
          code: SERVICE_ERROR_CODES.FORBIDDEN,
          message: tServices("feedback.unauthorizedError"),
        },
      };
    }

    const { error: deleteError } = await supabase
      .from("services")
      .delete()
      .eq("id", serviceId)
      .eq("provider_id", provider.id);

    if (deleteError) {
      return {
        success: false,
        error: {
          code: SERVICE_ERROR_CODES.SAVE_FAILED,
          message: tServices("feedback.genericError"),
        },
      };
    }

    const storagePath = extractServiceImageStoragePath(
      existingService.cover_image_url,
    );
    if (storagePath && storagePath.startsWith(`${user.id}/`)) {
      await supabase.storage.from(SERVICE_IMAGES_BUCKET).remove([storagePath]);
    }

    revalidateServiceRoutes(serviceId, provider.slug);

    return {
      success: true,
      data: undefined,
    };
  } catch {
    return {
      success: false,
      error: {
        code: SERVICE_ERROR_CODES.SAVE_FAILED,
        message: tServices("feedback.genericError"),
      },
    };
  }
}
