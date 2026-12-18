"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import { resolveActiveMutationUser } from "@/features/authentication/queries";
import { getActiveCategoriesWithSubcategories } from "@/features/categories/queries";
import { isPaidRemoteCapableService } from "@/features/payments/lib/payment-method-validation";
import { parseServiceEligibilityDbError } from "@/features/providers/readiness";
import { getAuthoritativeProviderReadinessForUser } from "@/features/providers/server/readiness-server";
import { evaluateUserTrustCapabilityServer } from "@/features/trust/server/enforcement-guard";
import { verifyImageMagicBytes } from "@/features/users/utils";
import {
  PUBLIC_CACHE_TAGS,
  revalidatePublicCatalogTags,
} from "@/lib/cache/public-cache";
import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import {
  isLaravelProviderAdapterEnabled,
  isSupabaseConfigured,
} from "@/lib/env";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
import {
  buildUuidStoragePath,
  createSupabaseServerClient,
  resolveCityLocationId,
  safeRemoveStoragePaths,
} from "@/lib/supabase";
import type {
  ActionResult,
  Locale,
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
  parseServicePriceAmount,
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
  revalidatePath("/ar/provider/dashboard");
  revalidatePath("/en/provider/dashboard");
  revalidatePath("/ar/workspace");
  revalidatePath("/en/workspace");
  revalidatePath(`/ar${ROUTES.provider.services}`);
  revalidatePath(`/en${ROUTES.provider.services}`);
  revalidatePath(`/ar${ROUTES.services}`);
  revalidatePath(`/en${ROUTES.services}`);
  revalidatePath(`/ar${ROUTES.search}`);
  revalidatePath(`/en${ROUTES.search}`);
  revalidatePath("/ar/admin/dashboard");
  revalidatePath("/en/admin/dashboard");
  revalidatePath("/ar");
  revalidatePath("/en");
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
  revalidatePublicCatalogTags(
    PUBLIC_CACHE_TAGS.services,
    PUBLIC_CACHE_TAGS.home,
    PUBLIC_CACHE_TAGS.providers,
  );
}

async function uploadServiceCoverImageIfPresent(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  userId: string,
  file: File | null,
  validationMessages: ServiceValidationMessages,
  genericErrorMessage: string,
): Promise<
  | { ok: true; publicUrl: string | null; storagePath: string | null }
  | { ok: false; code: string; message: string }
> {
  if (!file || file.size === 0) {
    return { ok: true, publicUrl: null, storagePath: null };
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
  const storagePath = buildUuidStoragePath(userId, ext);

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
      message: genericErrorMessage,
    };
  }

  const { data: publicUrlData } = supabase.storage
    .from(SERVICE_IMAGES_BUCKET)
    .getPublicUrl(storagePath);

  return {
    ok: true,
    publicUrl: publicUrlData.publicUrl,
    storagePath,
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

  if (isLaravelProviderAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: SERVICE_ERROR_CODES.UNAUTHORIZED,
          message: tServices("feedback.unauthorizedError"),
        },
      };
    }

    const res = await laravelFetch<{ service: { id: string } }>(
      "/api/v1/provider/services",
      {
        method: "POST",
        bearerToken: token,
        locale,
        body: formData,
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code,
          message: res.error.message || tServices("feedback.genericError"),
        },
      };
    }

    revalidateServiceRoutes(res.data.service.id);
    return { success: true, data: { serviceId: res.data.service.id } };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: SERVICE_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tServices("feedback.supabaseNotConfigured"),
      },
    };
  }

  const rawPriceEntry = formData.get("priceAmount");
  const rawValues = {
    titleAr: String(formData.get("titleAr") ?? ""),
    titleEn: String(formData.get("titleEn") ?? ""),
    descriptionAr: String(formData.get("descriptionAr") ?? ""),
    descriptionEn: String(formData.get("descriptionEn") ?? ""),
    categoryId: String(formData.get("categoryId") ?? ""),
    subcategoryId: String(formData.get("subcategoryId") ?? ""),
    pricingModel: String(formData.get("pricingModel") ?? "fixed"),
    priceAmount:
      typeof rawPriceEntry === "string"
        ? rawPriceEntry
        : rawPriceEntry === null
          ? ""
          : String(rawPriceEntry),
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

  if (parsed.data.status === "published") {
    const pubCap = await evaluateUserTrustCapabilityServer(
      user.id,
      "publish_service",
    );
    if (!pubCap.allowed) {
      return {
        success: false,
        error: {
          code: "TRUST_RESTRICTION_ACTIVE",
          message: pubCap.reasonVisible || tServices("feedback.genericError"),
        },
      };
    }
  }

  let uploadedStoragePath: string | null = null;
  let supabase: Awaited<ReturnType<typeof createSupabaseServerClient>> | null =
    null;

  try {
    const [supabaseClient, categoriesWithSubs] = await Promise.all([
      createSupabaseServerClient(),
      getActiveCategoriesWithSubcategories(),
    ]);
    supabase = supabaseClient;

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

    // WP06 Centralized Trust Enforcement: block creating new services while
    // user-scoped `create_service` restriction is active.
    const createCap = await evaluateUserTrustCapabilityServer(
      user.id,
      "create_service",
    );
    if (!createCap.allowed) {
      return {
        success: false,
        error: {
          code: "TRUST_RESTRICTION_ACTIVE",
          message: createCap.reasonVisible || tServices("feedback.genericError"),
        },
      };
    }

    // WP02 Authoritative Server-Side Readiness Enforcement:
    // Block ALL new service creation (draft, published, or inactive) whenever
    // mandatory provider requirements are incomplete or restricted.
    // Never trust client-provided completion flags or percentages.
    const readiness = await getAuthoritativeProviderReadinessForUser(
      user.id,
      supabase,
    );

    if (!readiness.canCreateService) {
      const tProvider = await getTranslations({
        locale,
        namespace: "ProviderProfile",
      });
      return {
        success: false,
        error: {
          code: SERVICE_ERROR_CODES.SERVICE_READINESS_BLOCKED,
          message: tProvider("readiness.createServiceBlockedMessage"),
        },
      };
    }

    const parsedPriceAmount = parseServicePriceAmount(values.priceAmount);
    const normalizedPriceAmount =
      parsedPriceAmount !== null && !Number.isNaN(parsedPriceAmount)
        ? parsedPriceAmount
        : null;

    if (values.status === "published" && !readiness.canPublishService) {
      const tProvider = await getTranslations({
        locale,
        namespace: "ProviderProfile",
      });
      return {
        success: false,
        error: {
          code: SERVICE_ERROR_CODES.SERVICE_PUBLICATION_BLOCKED,
          message: tProvider("readiness.publishServiceBlockedMessage"),
        },
      };
    }

    // WP03: Paid remote-capable services ALWAYS require at least one valid active payment method
    if (
      values.status === "published" &&
      isPaidRemoteCapableService(values.deliveryType, normalizedPriceAmount) &&
      readiness.activePaymentMethodsCount < 1
    ) {
      const tProvider = await getTranslations({
        locale,
        namespace: "ProviderProfile",
      });
      return {
        success: false,
        error: {
          code: SERVICE_ERROR_CODES.SERVICE_PUBLICATION_BLOCKED,
          message: tProvider("readiness.remotePaymentMethodRequiredMessage"),
        },
      };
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
      tServices("feedback.genericError"),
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

    uploadedStoragePath = uploadResult.storagePath;

    // Resolve optional location_id from city via parameterized `.eq()` lookups
    const normalizedCity = values.city.trim();
    const resolvedLocationId = await resolveCityLocationId(
      supabase,
      normalizedCity,
    );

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
        pricing_model: values.pricingModel,
        price_amount: normalizedPriceAmount,
        currency_code: values.currencyCode,
        pricing_unit: values.pricingUnit || null,
        delivery_mode: mapDeliveryTypeToLegacyMode(values.deliveryType),
        delivery_type: values.deliveryType,
        city: normalizedCity || null,
        area: values.area.trim() || null,
        cover_image_url: uploadResult.publicUrl,
        status: values.status,
        is_active: values.status === "published",
      })
      .select("id")
      .single<Pick<ServiceRow, "id">>();

    if (insertError || !created) {
      await safeRemoveStoragePaths(supabase, SERVICE_IMAGES_BUCKET, [
        uploadedStoragePath,
      ]);
      uploadedStoragePath = null;
      const eligibilityErr = parseServiceEligibilityDbError(insertError?.message);
      if (
        eligibilityErr.code === "PROVIDER_NOT_ELIGIBLE_CREATE" ||
        eligibilityErr.code === "PROVIDER_NOT_ELIGIBLE_PUBLISH"
      ) {
        const tProvider = await getTranslations({
          locale,
          namespace: "ProviderProfile",
        });
        return {
          success: false,
          error: {
            code:
              eligibilityErr.code === "PROVIDER_NOT_ELIGIBLE_PUBLISH"
                ? SERVICE_ERROR_CODES.SERVICE_PUBLICATION_BLOCKED
                : SERVICE_ERROR_CODES.SERVICE_READINESS_BLOCKED,
            message:
              eligibilityErr.reasonCode === "remote_payment_method_required"
                ? tProvider("readiness.remotePaymentMethodRequiredMessage")
                : eligibilityErr.code === "PROVIDER_NOT_ELIGIBLE_PUBLISH"
                  ? tProvider("readiness.publishServiceBlockedMessage")
                  : tProvider("readiness.createServiceBlockedMessage"),
          },
        };
      }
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
    if (supabase && uploadedStoragePath) {
      await safeRemoveStoragePaths(supabase, SERVICE_IMAGES_BUCKET, [
        uploadedStoragePath,
      ]);
    }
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

  if (isLaravelProviderAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: SERVICE_ERROR_CODES.UNAUTHORIZED,
          message: tServices("feedback.unauthorizedError"),
        },
      };
    }

    const res = await laravelFetch<{ service: { id: string } }>(
      `/api/v1/provider/services/${encodeURIComponent(serviceId.trim())}`,
      {
        method: "POST",
        bearerToken: token,
        locale,
        body: formData,
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code,
          message: res.error.message || tServices("feedback.genericError"),
        },
      };
    }

    revalidateServiceRoutes(res.data.service.id);
    return { success: true, data: { serviceId: res.data.service.id } };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: SERVICE_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tServices("feedback.supabaseNotConfigured"),
      },
    };
  }

  const rawPriceEntry = formData.get("priceAmount");
  const rawValues = {
    titleAr: String(formData.get("titleAr") ?? ""),
    titleEn: String(formData.get("titleEn") ?? ""),
    descriptionAr: String(formData.get("descriptionAr") ?? ""),
    descriptionEn: String(formData.get("descriptionEn") ?? ""),
    categoryId: String(formData.get("categoryId") ?? ""),
    subcategoryId: String(formData.get("subcategoryId") ?? ""),
    pricingModel: String(formData.get("pricingModel") ?? "fixed"),
    priceAmount:
      typeof rawPriceEntry === "string"
        ? rawPriceEntry
        : rawPriceEntry === null
          ? ""
          : String(rawPriceEntry),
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

  if (parsed.data.status === "published") {
    const pubCap = await evaluateUserTrustCapabilityServer(
      user.id,
      "publish_service",
    );
    if (!pubCap.allowed) {
      return {
        success: false,
        error: {
          code: "TRUST_RESTRICTION_ACTIVE",
          message: pubCap.reasonVisible || tServices("feedback.genericError"),
        },
      };
    }
  }

  let uploadedStoragePath: string | null = null;
  let supabase: Awaited<ReturnType<typeof createSupabaseServerClient>> | null =
    null;

  try {
    const [supabaseClient, categoriesWithSubs] = await Promise.all([
      createSupabaseServerClient(),
      getActiveCategoriesWithSubcategories(),
    ]);
    supabase = supabaseClient;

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

    // Strict server-side ownership check (also loads current status & delivery type for transition gating)
    const { data: existingService } = await supabase
      .from("services")
      .select("id, provider_id, cover_image_url, status, is_active, delivery_type")
      .eq("id", serviceId)
      .maybeSingle<
        Pick<
          ServiceRow,
          | "id"
          | "provider_id"
          | "cover_image_url"
          | "status"
          | "is_active"
          | "delivery_type"
        >
      >();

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
    const currentStatus =
      existingService.status ??
      (existingService.is_active ? "published" : "inactive");
    const isTransitioningToPublished =
      currentStatus !== "published" && values.status === "published";

    const parsedPriceAmount = parseServicePriceAmount(values.priceAmount);
    const normalizedPriceAmount =
      parsedPriceAmount !== null && !Number.isNaN(parsedPriceAmount)
        ? parsedPriceAmount
        : null;

    // WP02 & WP03 Authoritative Publication / Reactivation / Remote-Conversion Gate:
    if (isTransitioningToPublished || values.status === "published") {
      const readiness = await getAuthoritativeProviderReadinessForUser(
        user.id,
        supabase,
      );

      if (
        (isTransitioningToPublished && !readiness.canPublishService) ||
        (currentStatus === "published" &&
          values.status === "published" &&
          readiness.restrictions.servicePublicationRestricted)
      ) {
        const tProvider = await getTranslations({
          locale,
          namespace: "ProviderProfile",
        });
        return {
          success: false,
          error: {
            code: SERVICE_ERROR_CODES.SERVICE_PUBLICATION_BLOCKED,
            message: tProvider("readiness.publishServiceBlockedMessage"),
          },
        };
      }

      if (
        (isTransitioningToPublished ||
          existingService.status === "published") &&
        isPaidRemoteCapableService(values.deliveryType, normalizedPriceAmount) &&
        readiness.activePaymentMethodsCount < 1
      ) {
        const tProvider = await getTranslations({
          locale,
          namespace: "ProviderProfile",
        });
        return {
          success: false,
          error: {
            code: SERVICE_ERROR_CODES.SERVICE_PUBLICATION_BLOCKED,
            message: tProvider("readiness.remotePaymentMethodRequiredMessage"),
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
    let shouldDeleteOldCover = false;

    if (coverFile && coverFile.size > 0) {
      const uploadResult = await uploadServiceCoverImageIfPresent(
        supabase,
        user.id,
        coverFile,
        validationMessages,
        tServices("feedback.genericError"),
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
      uploadedStoragePath = uploadResult.storagePath;
      shouldDeleteOldCover = true;
    } else if (removeCoverImage) {
      nextCoverImageUrl = null;
      shouldDeleteOldCover = true;
    }

    const normalizedCity = values.city.trim();
    const resolvedLocationId = await resolveCityLocationId(
      supabase,
      normalizedCity,
    );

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
        pricing_model: values.pricingModel,
        price_amount: normalizedPriceAmount,
        currency_code: values.currencyCode,
        pricing_unit: values.pricingUnit || null,
        delivery_mode: mapDeliveryTypeToLegacyMode(values.deliveryType),
        delivery_type: values.deliveryType,
        city: normalizedCity || null,
        area: values.area.trim() || null,
        cover_image_url: nextCoverImageUrl,
        status: values.status,
        is_active: values.status === "published",
      })
      .eq("id", serviceId)
      .eq("provider_id", provider.id);

    if (updateError) {
      // DB update failed: roll back the newly uploaded file and preserve the old image
      await safeRemoveStoragePaths(supabase, SERVICE_IMAGES_BUCKET, [
        uploadedStoragePath,
      ]);
      uploadedStoragePath = null;
      const eligibilityErr = parseServiceEligibilityDbError(updateError.message);
      if (eligibilityErr.code === "PROVIDER_NOT_ELIGIBLE_PUBLISH") {
        const tProvider = await getTranslations({
          locale,
          namespace: "ProviderProfile",
        });
        return {
          success: false,
          error: {
            code: SERVICE_ERROR_CODES.SERVICE_PUBLICATION_BLOCKED,
            message:
              eligibilityErr.reasonCode === "remote_payment_method_required"
                ? tProvider("readiness.remotePaymentMethodRequiredMessage")
                : tProvider("readiness.publishServiceBlockedMessage"),
          },
        };
      }
      return {
        success: false,
        error: {
          code: SERVICE_ERROR_CODES.SAVE_FAILED,
          message: tServices("feedback.genericError"),
        },
      };
    }

    // DB update succeeded — now safely remove the replaced or removed old cover image
    if (shouldDeleteOldCover) {
      const oldPath = extractServiceImageStoragePath(
        existingService.cover_image_url,
      );
      if (
        oldPath &&
        oldPath.startsWith(`${user.id}/`) &&
        oldPath !== uploadedStoragePath
      ) {
        await safeRemoveStoragePaths(supabase, SERVICE_IMAGES_BUCKET, [
          oldPath,
        ]);
      }
    }

    revalidateServiceRoutes(serviceId, provider.slug);

    return {
      success: true,
      data: { serviceId },
    };
  } catch {
    if (supabase && uploadedStoragePath) {
      await safeRemoveStoragePaths(supabase, SERVICE_IMAGES_BUCKET, [
        uploadedStoragePath,
      ]);
    }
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

  if (isLaravelProviderAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: SERVICE_ERROR_CODES.UNAUTHORIZED,
          message: tServices("feedback.unauthorizedError"),
        },
      };
    }

    const res = await laravelFetch<{
      service: { id: string; status: ServicePublicationStatus };
    }>(
      `/api/v1/provider/services/${encodeURIComponent(serviceId.trim())}/status`,
      {
        method: "PATCH",
        bearerToken: token,
        locale,
        body: { status: nextStatus },
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code,
          message: res.error.message || tServices("feedback.genericError"),
        },
      };
    }

    revalidateServiceRoutes(res.data.service.id);
    return { success: true, data: { status: res.data.service.status } };
  }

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
      const [readiness, targetServiceRes] = await Promise.all([
        getAuthoritativeProviderReadinessForUser(user.id, supabase),
        supabase
          .from("services")
          .select("delivery_type, price_amount")
          .eq("id", serviceId)
          .eq("provider_id", provider.id)
          .maybeSingle<Pick<ServiceRow, "delivery_type" | "price_amount">>(),
      ]);

      if (!readiness.canPublishService) {
        const tProvider = await getTranslations({
          locale,
          namespace: "ProviderProfile",
        });
        return {
          success: false,
          error: {
            code: SERVICE_ERROR_CODES.SERVICE_PUBLICATION_BLOCKED,
            message: tProvider("readiness.publishServiceBlockedMessage"),
          },
        };
      }

      if (
        targetServiceRes.data &&
        isPaidRemoteCapableService(
          targetServiceRes.data.delivery_type,
          targetServiceRes.data.price_amount,
        ) &&
        readiness.activePaymentMethodsCount < 1
      ) {
        const tProvider = await getTranslations({
          locale,
          namespace: "ProviderProfile",
        });
        return {
          success: false,
          error: {
            code: SERVICE_ERROR_CODES.SERVICE_PUBLICATION_BLOCKED,
            message: tProvider("readiness.remotePaymentMethodRequiredMessage"),
          },
        };
      }
    }

    const { data: updated, error } = await supabase
      .from("services")
      .update({
        status: nextStatus,
        is_active: nextStatus === "published",
      })
      .eq("id", serviceId)
      .eq("provider_id", provider.id)
      .select("id, status")
      .maybeSingle<Pick<ServiceRow, "id" | "status">>();

    if (error || !updated) {
      const eligibilityErr = parseServiceEligibilityDbError(error?.message);
      if (eligibilityErr.code === "PROVIDER_NOT_ELIGIBLE_PUBLISH") {
        const tProvider = await getTranslations({
          locale,
          namespace: "ProviderProfile",
        });
        return {
          success: false,
          error: {
            code: SERVICE_ERROR_CODES.SERVICE_PUBLICATION_BLOCKED,
            message:
              eligibilityErr.reasonCode === "remote_payment_method_required"
                ? tProvider("readiness.remotePaymentMethodRequiredMessage")
                : tProvider("readiness.publishServiceBlockedMessage"),
          },
        };
      }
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

  if (isLaravelProviderAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: SERVICE_ERROR_CODES.UNAUTHORIZED,
          message: tServices("feedback.unauthorizedError"),
        },
      };
    }

    const res = await laravelFetch<{ deletedId: string }>(
      `/api/v1/provider/services/${encodeURIComponent(serviceId.trim())}`,
      {
        method: "DELETE",
        bearerToken: token,
        locale,
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code,
          message: res.error.message || tServices("feedback.genericError"),
        },
      };
    }

    revalidateServiceRoutes(serviceId);
    return { success: true, data: undefined };
  }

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
      await safeRemoveStoragePaths(supabase, SERVICE_IMAGES_BUCKET, [
        storagePath,
      ]);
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
