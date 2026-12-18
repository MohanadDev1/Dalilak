"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import {
  ADMIN_PERMISSIONS,
  getAuthorizedAdminContext,
  hasAdminPermission,
} from "@/features/admin/lib/admin-permissions";
import {
  computeSignedUrlExpiry,
  isQualificationDocumentPathOwnedByUser,
} from "@/features/admin/providers/lib/provider-review-schemas";
import {
  getCurrentAuthUser,
  resolveActiveMutationUser,
} from "@/features/authentication/queries";
import { formatProfileZodErrors } from "@/features/users/utils";
import {
  PUBLIC_CACHE_TAGS,
  revalidatePublicCatalogTags,
} from "@/lib/cache/public-cache";
import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import {
  isLaravelProviderAdapterEnabled,
  isSupabaseConfigured,
} from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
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
  CategoryRow,
  Locale,
  ProfileRow,
  ProviderProfileRow,
  QualificationRow,
  ServiceRow,
} from "@/types";
import {
  DOCUMENT_MIME_TO_EXTENSION,
  PROVIDER_DOCUMENTS_BUCKET,
  PROVIDER_ERROR_CODES,
  QUALIFICATION_SIGNED_URL_TTL_SECONDS,
} from "./constants";
import {
  CURRENT_PROVIDER_TERMS_VERSION,
  evaluateProviderReadiness,
  parseProviderReadinessRpcPayload,
  type ProviderReadinessResult,
} from "./readiness";
import { getAuthoritativeProviderReadinessForUser } from "./server/readiness-server";
import {
  createAddQualificationSchema,
  createProviderOnboardingDraftSchema,
  createUpsertProviderProfileSchema,
  type ProviderOnboardingDraftInput,
  type UpsertProviderProfileFormValues,
  validateSupportingDocumentMetadata,
} from "./schemas";
import type {
  ProviderQualificationItem,
  ProviderValidationMessages,
} from "./types";
import { verifySupportingDocumentMagicBytes } from "./utils";

function resolveSafeLocale(locale: string | undefined): Locale {
  return locale && isValidLocale(locale) ? locale : DEFAULT_LOCALE;
}

function revalidateProviderRoutes(
  providerSlug?: string | null,
  options?: { includeServices?: boolean },
): void {
  for (const loc of ["ar", "en"] as const) {
    revalidatePath(`/${loc}/provider/dashboard`);
    revalidatePath(`/${loc}/workspace`);
    revalidatePath(`/${loc}${ROUTES.provider.profile}`);
    revalidatePath(`/${loc}/customer/dashboard`);
    revalidatePath(`/${loc}/account`);
    revalidatePath(`/${loc}${ROUTES.providers}`);
    revalidatePath(`/${loc}${ROUTES.search}`);
    revalidatePath(`/${loc}/admin/dashboard`);
    if (providerSlug) {
      revalidatePath(`/${loc}${ROUTES.providers}/${providerSlug}`);
    }
    if (options?.includeServices) {
      revalidatePath(`/${loc}${ROUTES.provider.services}`);
      revalidatePath(`/${loc}${ROUTES.provider.serviceNew}`);
      revalidatePath(`/${loc}${ROUTES.services}`);
    }
  }
  revalidatePublicCatalogTags(
    PUBLIC_CACHE_TAGS.providers,
    PUBLIC_CACHE_TAGS.home,
    ...(options?.includeServices ? [PUBLIC_CACHE_TAGS.services] : []),
  );
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function getLocalizedProviderValidationMessages(
  locale: Locale,
): Promise<ProviderValidationMessages> {
  const t = await getTranslations({ locale, namespace: "Validation" });

  return {
    required: t("required"),
    displayNameMinLength: t("displayNameMinLength"),
    displayNameMaxLength: t("displayNameMaxLength"),
    slugInvalid: t("slugInvalid"),
    headlineMinLength: t("headlineMinLength"),
    headlineMaxLength: t("headlineMaxLength"),
    providerBioMinLength: t("providerBioMinLength"),
    providerBioMaxLength: t("providerBioMaxLength"),
    specializationMinLength: t("specializationMinLength"),
    specializationMaxLength: t("specializationMaxLength"),
    experienceRange: t("experienceRange"),
    experienceSummaryMaxLength: t("experienceSummaryMaxLength"),
    cityMinLength: t("cityMinLength"),
    cityMaxLength: t("cityMaxLength"),
    areaMinLength: t("areaMinLength"),
    areaMaxLength: t("areaMaxLength"),
    skillsLimit: t("skillsLimit"),
    qualificationTitleRequired: t("qualificationTitleRequired"),
    institutionRequired: t("institutionRequired"),
    issueYearRange: t("issueYearRange"),
    documentInvalidType: t("documentInvalidType"),
    documentTooLarge: t("documentTooLarge"),
  };
}

/**
 * Server Action: Create ("Become a Provider") or Update the authenticated user's
 * professional provider profile (`public.provider_profiles`).
 *
 * Security & Business Rules:
 * - Links 1:1 to the existing user's `public.profiles(id)` via `user_id = user.id`.
 * - Never creates a duplicate authentication account.
 * - Rejects any attempt to modify another user's provider profile (`targetUserId !== user.id`).
 */
export async function upsertProviderProfileAction(
  rawInput: UpsertProviderProfileFormValues,
  locale?: Locale,
  targetUserId?: string,
): Promise<ActionResult<{ slug: string; providerId: string }>> {
  const resolvedLocale = resolveSafeLocale(locale);
  const [validationMessages, tProvider, tErrors] = await Promise.all([
    getLocalizedProviderValidationMessages(resolvedLocale),
    getTranslations({ locale: resolvedLocale, namespace: "ProviderProfile" }),
    getTranslations({ locale: resolvedLocale, namespace: "Errors" }),
  ]);

  const parsed =
    createUpsertProviderProfileSchema(validationMessages).safeParse(rawInput);

  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: PROVIDER_ERROR_CODES.VALIDATION_ERROR,
        message: validationMessages.required,
        fieldErrors: formatProfileZodErrors(parsed.error),
      },
    };
  }

  if (isLaravelProviderAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: PROVIDER_ERROR_CODES.UNAUTHORIZED,
          message: tErrors("unauthorized"),
        },
      };
    }

    const res = await laravelFetch<{
      provider: { id: string; slug: string; userId?: string };
    }>("/api/v1/provider/profile", {
      method: "PUT",
      bearerToken: token,
      locale: resolvedLocale,
      body: parsed.data,
    });

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code,
          message: res.error.message || tProvider("feedback.genericError"),
        },
      };
    }

    if (
      targetUserId &&
      res.data.provider.userId &&
      targetUserId !== res.data.provider.userId
    ) {
      return {
        success: false,
        error: {
          code: PROVIDER_ERROR_CODES.FORBIDDEN,
          message: tProvider("feedback.unauthorizedError"),
        },
      };
    }

    revalidateProviderRoutes(res.data.provider.slug);
    return {
      success: true,
      data: {
        slug: res.data.provider.slug,
        providerId: res.data.provider.id,
      },
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: PROVIDER_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tProvider("feedback.supabaseNotConfigured"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    resolvedLocale,
    PROVIDER_ERROR_CODES.UNAUTHORIZED,
    tErrors("unauthorized"),
  );
  if (!auth.ok) {
    return auth.result;
  }
  const user = auth.user;

  if (targetUserId && targetUserId !== user.id) {
    return {
      success: false,
      error: {
        code: PROVIDER_ERROR_CODES.FORBIDDEN,
        message: tProvider("feedback.unauthorizedError"),
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const data = parsed.data;
    const normalizedSlug = data.slug.trim().toLowerCase();

    // Check whether slug is already claimed by another user
    const { data: slugConflict } = await supabase
      .from("provider_profiles")
      .select("id, user_id")
      .eq("slug", normalizedSlug)
      .maybeSingle<Pick<ProviderProfileRow, "id" | "user_id">>();

    if (slugConflict && slugConflict.user_id !== user.id) {
      return {
        success: false,
        error: {
          code: PROVIDER_ERROR_CODES.SLUG_TAKEN,
          message: tProvider("feedback.slugTakenError"),
          fieldErrors: {
            slug: [tProvider("feedback.slugTakenError")],
          },
        },
      };
    }

    // Resolve category UUID if a category slug or UUID was selected
    let resolvedCategoryId: string | null = null;
    const rawCat = data.primaryCategoryId.trim();
    if (rawCat) {
      if (UUID_REGEX.test(rawCat)) {
        resolvedCategoryId = rawCat;
      } else {
        const { data: catRow } = await supabase
          .from("categories")
          .select("id")
          .eq("slug", rawCat)
          .maybeSingle<Pick<CategoryRow, "id">>();
        if (catRow?.id) {
          resolvedCategoryId = catRow.id;
        }
      }
    }

    // Resolve location UUID if city matches `public.locations`
    const normalizedCity = data.city.trim();
    const resolvedLocationId = await resolveCityLocationId(
      supabase,
      normalizedCity,
    );

    const sanitizedSkills = Array.from(
      new Set(data.skills.map((s) => s.trim()).filter(Boolean)),
    );

    const payload = {
      display_name: data.displayName.trim(),
      slug: normalizedSlug,
      primary_category_id: resolvedCategoryId,
      primary_specialization: data.primarySpecialization.trim(),
      headline_ar: data.headlineAr.trim() || null,
      headline_en: data.headlineEn.trim() || null,
      bio_ar: data.bioAr.trim() || null,
      bio_en: data.bioEn.trim() || null,
      years_of_experience: data.yearsOfExperience,
      experience_summary: data.experienceSummary.trim() || null,
      skills: sanitizedSkills,
      city: normalizedCity,
      area: data.area.trim(),
      location_id: resolvedLocationId,
      delivery_preference: data.deliveryPreference,
      is_available: data.isAvailable,
      is_published: data.isPublished,
    };

    const { data: existingProvider } = await supabase
      .from("provider_profiles")
      .select("id")
      .eq("user_id", user.id)
      .maybeSingle<Pick<ProviderProfileRow, "id">>();

    // Enforce centralized WP02 publish readiness rule: never publish a provider
    // profile unless all mandatory requirements (including approved identity,
    // current provider terms, active payment method when required, and no active
    // restriction) are satisfied using authoritative server data.
    if (data.isPublished) {
      const currentReadiness = await getAuthoritativeProviderReadinessForUser(
        user.id,
        supabase,
      );

      let isSelectedCategoryActive = false;
      if (payload.primary_category_id) {
        const { data: catCheck } = await supabase
          .from("categories")
          .select("is_active")
          .eq("id", payload.primary_category_id)
          .maybeSingle<Pick<CategoryRow, "is_active">>();
        isSelectedCategoryActive = Boolean(catCheck?.is_active);
      }

      const projectedReadiness = evaluateProviderReadiness({
        hasProviderProfile: true,
        providerId: existingProvider?.id ?? currentReadiness.providerId,
        isAccountActive: currentReadiness.canAccessExistingOrders || currentReadiness.completedRequirements.includes("active_account"),
        accountStatus: currentReadiness.blockedRequirements.includes("active_account")
          ? "suspended"
          : "active",
        fullName: currentReadiness.completedRequirements.includes("personal_info")
          ? "complete"
          : "",
        displayName: payload.display_name,
        city: payload.city,
        area: payload.area,
        primaryCategoryId: payload.primary_category_id,
        isPrimaryCategoryActive: isSelectedCategoryActive,
        primarySpecialization: payload.primary_specialization,
        headlineAr: payload.headline_ar,
        headlineEn: payload.headline_en,
        bioAr: payload.bio_ar,
        bioEn: payload.bio_en,
        skills: payload.skills,
        identityVerificationStatus: currentReadiness.identityStatus,
        providerTermsAcceptedAt: currentReadiness.terms.acceptedAt,
        providerTermsVersion: currentReadiness.terms.acceptedVersion,
        currentTermsVersion: currentReadiness.policy.currentTermsVersion,
        requirePaymentMethod: currentReadiness.policy.requirePaymentMethod,
        activePaymentMethodsCount: currentReadiness.activePaymentMethodsCount,
        serviceCreationRestricted:
          currentReadiness.restrictions.serviceCreationRestricted,
        servicePublicationRestricted:
          currentReadiness.restrictions.servicePublicationRestricted,
        serviceRestrictionReason: currentReadiness.restrictions.reason,
      });

      if (!projectedReadiness.canPublishService) {
        return {
          success: false,
          error: {
            code: PROVIDER_ERROR_CODES.PROFILE_INCOMPLETE_FOR_PUBLISH,
            message: tProvider("readiness.publishServiceBlockedMessage"),
          },
        };
      }
    }

    let savedProviderId: string;

    if (existingProvider) {
      const { data: updated, error: updateError } = await supabase
        .from("provider_profiles")
        .update(payload)
        .eq("user_id", user.id)
        .select("id")
        .single<Pick<ProviderProfileRow, "id">>();

      if (updateError || !updated) {
        return {
          success: false,
          error: {
            code: PROVIDER_ERROR_CODES.SAVE_FAILED,
            message: tProvider("feedback.genericError"),
          },
        };
      }
      savedProviderId = updated.id;
    } else {
      const { data: inserted, error: insertError } = await supabase
        .from("provider_profiles")
        .insert({
          user_id: user.id,
          ...payload,
        })
        .select("id")
        .single<Pick<ProviderProfileRow, "id">>();

      if (insertError || !inserted) {
        return {
          success: false,
          error: {
            code: PROVIDER_ERROR_CODES.SAVE_FAILED,
            message: tProvider("feedback.genericError"),
          },
        };
      }
      savedProviderId = inserted.id;
    }

    revalidateProviderRoutes(normalizedSlug);

    return {
      success: true,
      data: {
        slug: normalizedSlug,
        providerId: savedProviderId,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: PROVIDER_ERROR_CODES.SAVE_FAILED,
        message: tProvider("feedback.genericError"),
      },
    };
  }
}

/**
 * Server Action: Quick-toggle provider availability (`is_available`) and
 * profile visibility (`is_published`) from the Provider Workspace.
 */
export async function toggleProviderStatusAction(
  updates: { isAvailable?: boolean; isPublished?: boolean },
  locale?: Locale,
): Promise<ActionResult<{ isAvailable: boolean; isPublished: boolean }>> {
  const resolvedLocale = resolveSafeLocale(locale);
  const [tProvider, tErrors] = await Promise.all([
    getTranslations({ locale: resolvedLocale, namespace: "ProviderProfile" }),
    getTranslations({ locale: resolvedLocale, namespace: "Errors" }),
  ]);

  if (isLaravelProviderAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: PROVIDER_ERROR_CODES.UNAUTHORIZED,
          message: tErrors("unauthorized"),
        },
      };
    }

    const res = await laravelFetch<{
      provider: { isAvailable: boolean; isPublished: boolean; slug?: string };
    }>("/api/v1/provider/profile/status", {
      method: "PATCH",
      bearerToken: token,
      locale: resolvedLocale,
      body: updates,
    });

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code,
          message: res.error.message || tProvider("feedback.genericError"),
        },
      };
    }

    revalidateProviderRoutes(res.data.provider.slug);
    return {
      success: true,
      data: {
        isAvailable: Boolean(res.data.provider.isAvailable),
        isPublished: Boolean(res.data.provider.isPublished),
      },
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: PROVIDER_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tProvider("feedback.supabaseNotConfigured"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    resolvedLocale,
    PROVIDER_ERROR_CODES.UNAUTHORIZED,
    tErrors("unauthorized"),
  );
  if (!auth.ok) {
    return auth.result;
  }
  const user = auth.user;

  try {
    const supabase = await createSupabaseServerClient();

    if (updates.isPublished === true) {
      const readiness = await getAuthoritativeProviderReadinessForUser(
        user.id,
        supabase,
      );

      if (!readiness.hasProviderProfile) {
        return {
          success: false,
          error: {
            code: PROVIDER_ERROR_CODES.FORBIDDEN,
            message: tProvider("feedback.unauthorizedError"),
          },
        };
      }

      if (!readiness.canPublishService) {
        return {
          success: false,
          error: {
            code: PROVIDER_ERROR_CODES.PROFILE_INCOMPLETE_FOR_PUBLISH,
            message: tProvider("readiness.publishServiceBlockedMessage"),
          },
        };
      }
    }

    const { data: updated, error } = await supabase
      .from("provider_profiles")
      .update({
        ...(typeof updates.isAvailable === "boolean"
          ? { is_available: updates.isAvailable }
          : {}),
        ...(typeof updates.isPublished === "boolean"
          ? { is_published: updates.isPublished }
          : {}),
      })
      .eq("user_id", user.id)
      .select("slug, is_available, is_published")
      .single<
        Pick<ProviderProfileRow, "slug" | "is_available" | "is_published">
      >();

    if (error || !updated) {
      return {
        success: false,
        error: {
          code: PROVIDER_ERROR_CODES.SAVE_FAILED,
          message: tProvider("feedback.genericError"),
        },
      };
    }

    revalidateProviderRoutes(updated.slug, { includeServices: true });

    return {
      success: true,
      data: {
        isAvailable: updated.is_available,
        isPublished: updated.is_published,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: PROVIDER_ERROR_CODES.SAVE_FAILED,
        message: tProvider("feedback.genericError"),
      },
    };
  }
}

/**
 * Server Action: Add a professional qualification (`public.qualifications`) with
 * optional private supporting document upload to the private `provider-documents` bucket.
 */
export async function addQualificationAction(
  formData: FormData,
  locale?: Locale,
): Promise<ActionResult<ProviderQualificationItem>> {
  const resolvedLocale = resolveSafeLocale(locale);
  const [validationMessages, tProvider, tErrors] = await Promise.all([
    getLocalizedProviderValidationMessages(resolvedLocale),
    getTranslations({ locale: resolvedLocale, namespace: "ProviderProfile" }),
    getTranslations({ locale: resolvedLocale, namespace: "Errors" }),
  ]);

  if (isLaravelProviderAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: PROVIDER_ERROR_CODES.UNAUTHORIZED,
          message: tErrors("unauthorized"),
        },
      };
    }

    const forward = new FormData();
    forward.set("title", String(formData.get("title") ?? ""));
    forward.set("institutionName", String(formData.get("institutionName") ?? ""));
    forward.set(
      "credentialType",
      String(formData.get("credentialType") ?? "certificate"),
    );
    const issueYear = String(formData.get("issueYear") ?? "").trim();
    if (issueYear) {
      forward.set("issueYear", issueYear);
    }
    const docEntry = formData.get("document");
    if (docEntry instanceof File && docEntry.size > 0) {
      forward.set("document", docEntry);
    }

    const res = await laravelFetch<{ qualification: ProviderQualificationItem }>(
      "/api/v1/provider/qualifications",
      {
        method: "POST",
        bearerToken: token,
        locale: resolvedLocale,
        body: forward,
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code,
          message: res.error.message || tProvider("feedback.genericError"),
        },
      };
    }

    revalidateProviderRoutes();
    return { success: true, data: res.data.qualification };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: PROVIDER_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tProvider("feedback.supabaseNotConfigured"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    resolvedLocale,
    PROVIDER_ERROR_CODES.UNAUTHORIZED,
    tErrors("unauthorized"),
  );
  if (!auth.ok) {
    return auth.result;
  }
  const user = auth.user;

  const rawValues = {
    title: String(formData.get("title") ?? ""),
    institutionName: String(formData.get("institutionName") ?? ""),
    credentialType: String(formData.get("credentialType") ?? "certificate"),
    issueYear: String(formData.get("issueYear") ?? ""),
  };

  const parsed =
    createAddQualificationSchema(validationMessages).safeParse(rawValues);

  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: PROVIDER_ERROR_CODES.VALIDATION_ERROR,
        message: validationMessages.required,
        fieldErrors: formatProfileZodErrors(parsed.error),
      },
    };
  }

  let uploadedStoragePath: string | null = null;
  let supabase: Awaited<ReturnType<typeof createSupabaseServerClient>> | null =
    null;

  try {
    supabase = await createSupabaseServerClient();

    const { data: provider } = await supabase
      .from("provider_profiles")
      .select("id, slug")
      .eq("user_id", user.id)
      .maybeSingle<Pick<ProviderProfileRow, "id" | "slug">>();

    if (!provider) {
      return {
        success: false,
        error: {
          code: PROVIDER_ERROR_CODES.FORBIDDEN,
          message: tProvider("feedback.unauthorizedError"),
        },
      };
    }

    let documentStoragePath: string | null = null;
    let documentFileName: string | null = null;

    const documentEntry = formData.get("document");
    if (documentEntry instanceof File && documentEntry.size > 0) {
      const metadataCheck = validateSupportingDocumentMetadata(
        { type: documentEntry.type, size: documentEntry.size },
        validationMessages,
      );

      if (!metadataCheck.valid) {
        return {
          success: false,
          error: {
            code: metadataCheck.code,
            message: metadataCheck.message,
          },
        };
      }

      const bytes = new Uint8Array(await documentEntry.arrayBuffer());
      if (!verifySupportingDocumentMagicBytes(bytes, metadataCheck.mimeType)) {
        return {
          success: false,
          error: {
            code: PROVIDER_ERROR_CODES.DOCUMENT_INVALID_TYPE,
            message: validationMessages.documentInvalidType,
          },
        };
      }

      const ext = DOCUMENT_MIME_TO_EXTENSION[metadataCheck.mimeType] ?? "pdf";
      // Owner-scoped private folder with unpredictable UUID filename
      const storagePath = buildUuidStoragePath(user.id, ext);

      const { error: uploadError } = await supabase.storage
        .from(PROVIDER_DOCUMENTS_BUCKET)
        .upload(storagePath, bytes, {
          contentType: metadataCheck.mimeType,
          upsert: false,
        });

      if (uploadError) {
        return {
          success: false,
          error: {
            code: PROVIDER_ERROR_CODES.SAVE_FAILED,
            message: tProvider("feedback.genericError"),
          },
        };
      }

      uploadedStoragePath = storagePath;
      documentStoragePath = storagePath;
      documentFileName = documentEntry.name.slice(0, 120);
    }

    const issueYearNum = parsed.data.issueYear
      ? Number(parsed.data.issueYear)
      : null;

    const { data: inserted, error: insertError } = await supabase
      .from("qualifications")
      .insert({
        provider_id: provider.id,
        title: parsed.data.title,
        institution_name: parsed.data.institutionName,
        credential_type: parsed.data.credentialType,
        issue_year: issueYearNum,
        document_storage_path: documentStoragePath,
        document_file_name: documentFileName,
      })
      .select("*")
      .single<QualificationRow>();

    if (insertError || !inserted) {
      await safeRemoveStoragePaths(supabase, PROVIDER_DOCUMENTS_BUCKET, [
        uploadedStoragePath,
      ]);
      uploadedStoragePath = null;
      return {
        success: false,
        error: {
          code: PROVIDER_ERROR_CODES.SAVE_FAILED,
          message: tProvider("feedback.genericError"),
        },
      };
    }

    revalidateProviderRoutes(provider.slug);

    return {
      success: true,
      data: {
        id: inserted.id,
        title: inserted.title,
        institutionName: inserted.institution_name,
        credentialType: inserted.credential_type,
        issueYear: inserted.issue_year,
        hasSupportingDocument: Boolean(inserted.document_storage_path),
        documentFileName: inserted.document_file_name,
        verificationStatus: inserted.verification_status,
        verifiedAt: inserted.verified_at,
        createdAt: inserted.created_at,
      },
    };
  } catch {
    if (supabase && uploadedStoragePath) {
      await safeRemoveStoragePaths(supabase, PROVIDER_DOCUMENTS_BUCKET, [
        uploadedStoragePath,
      ]);
    }
    return {
      success: false,
      error: {
        code: PROVIDER_ERROR_CODES.SAVE_FAILED,
        message: tProvider("feedback.genericError"),
      },
    };
  }
}

/**
 * Server Action: Delete one of the authenticated provider's qualifications
 * and remove its private supporting document from `provider-documents` if present.
 */
export async function deleteQualificationAction(
  qualificationId: string,
  locale?: Locale,
): Promise<ActionResult<void>> {
  const resolvedLocale = resolveSafeLocale(locale);
  const [tProvider, tErrors] = await Promise.all([
    getTranslations({ locale: resolvedLocale, namespace: "ProviderProfile" }),
    getTranslations({ locale: resolvedLocale, namespace: "Errors" }),
  ]);

  if (isLaravelProviderAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: PROVIDER_ERROR_CODES.UNAUTHORIZED,
          message: tErrors("unauthorized"),
        },
      };
    }

    const res = await laravelFetch<{ deletedId: string }>(
      `/api/v1/provider/qualifications/${encodeURIComponent(qualificationId.trim())}`,
      {
        method: "DELETE",
        bearerToken: token,
        locale: resolvedLocale,
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code,
          message: res.error.message || tProvider("feedback.genericError"),
        },
      };
    }

    revalidateProviderRoutes();
    return { success: true, data: undefined };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: PROVIDER_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tProvider("feedback.supabaseNotConfigured"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    resolvedLocale,
    PROVIDER_ERROR_CODES.UNAUTHORIZED,
    tErrors("unauthorized"),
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
          code: PROVIDER_ERROR_CODES.FORBIDDEN,
          message: tProvider("feedback.unauthorizedError"),
        },
      };
    }

    const { data: existingQual } = await supabase
      .from("qualifications")
      .select("id, provider_id, document_storage_path")
      .eq("id", qualificationId)
      .eq("provider_id", provider.id)
      .maybeSingle<
        Pick<QualificationRow, "id" | "provider_id" | "document_storage_path">
      >();

    if (!existingQual) {
      return {
        success: false,
        error: {
          code: PROVIDER_ERROR_CODES.FORBIDDEN,
          message: tProvider("feedback.unauthorizedError"),
        },
      };
    }

    const { error: deleteError } = await supabase
      .from("qualifications")
      .delete()
      .eq("id", existingQual.id)
      .eq("provider_id", provider.id);

    if (deleteError) {
      return {
        success: false,
        error: {
          code: PROVIDER_ERROR_CODES.SAVE_FAILED,
          message: tProvider("feedback.genericError"),
        },
      };
    }

    // DB delete succeeded — now remove private supporting document from storage
    if (existingQual.document_storage_path) {
      await safeRemoveStoragePaths(supabase, PROVIDER_DOCUMENTS_BUCKET, [
        existingQual.document_storage_path,
      ]);
    }

    revalidateProviderRoutes(provider.slug);

    return {
      success: true,
      data: undefined,
    };
  } catch {
    return {
      success: false,
      error: {
        code: PROVIDER_ERROR_CODES.SAVE_FAILED,
        message: tProvider("feedback.genericError"),
      },
    };
  }
}

/**
 * Server Action: Generates a short-lived (5-minute) private Signed URL to preview
 * a qualification's supporting document stored in the private `provider-documents` bucket.
 *
 * Security:
 * - Strictly requires an authenticated user who is either the owning provider
 *   OR an active administrator/moderator.
 * - Never exposes raw `document_storage_path` to the client.
 */
export async function getQualificationDocumentSignedUrlAction(
  qualificationId: string,
  locale?: Locale,
): Promise<
  ActionResult<{
    signedUrl: string;
    fileName: string;
    mimeType: "application/pdf" | "image/jpeg" | "image/png" | "image/webp";
    expiresInSeconds: number;
    expiresAt: string;
  }>
> {
  const resolvedLocale = resolveSafeLocale(locale);
  const [tProvider, tErrors] = await Promise.all([
    getTranslations({ locale: resolvedLocale, namespace: "ProviderProfile" }),
    getTranslations({ locale: resolvedLocale, namespace: "Errors" }),
  ]);

  if (isLaravelProviderAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: PROVIDER_ERROR_CODES.UNAUTHORIZED,
          message: tErrors("unauthorized"),
        },
      };
    }

    const res = await laravelFetch<{
      signedUrl: string;
      fileName: string;
      mimeType: "application/pdf" | "image/jpeg" | "image/png" | "image/webp";
      expiresInSeconds: number;
      expiresAt: string;
    }>(
      `/api/v1/provider/qualifications/${encodeURIComponent(qualificationId.trim())}/document-url`,
      {
        method: "POST",
        bearerToken: token,
        locale: resolvedLocale,
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code,
          message: res.error.message || tProvider("feedback.unauthorizedError"),
        },
      };
    }

    return {
      success: true,
      data: {
        signedUrl: res.data.signedUrl,
        fileName: res.data.fileName,
        mimeType: res.data.mimeType,
        expiresInSeconds: res.data.expiresInSeconds,
        expiresAt: res.data.expiresAt,
      },
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: PROVIDER_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tProvider("feedback.supabaseNotConfigured"),
      },
    };
  }

  const user = await getCurrentAuthUser();
  if (!user) {
    return {
      success: false,
      error: {
        code: PROVIDER_ERROR_CODES.UNAUTHORIZED,
        message: tErrors("unauthorized"),
      },
    };
  }

  const trimmedId = qualificationId?.trim();
  if (!trimmedId || !UUID_REGEX.test(trimmedId)) {
    return {
      success: false,
      error: {
        code: PROVIDER_ERROR_CODES.NOT_FOUND,
        message: tProvider("feedback.genericError"),
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();

    const { data: qual } = await supabase
      .from("qualifications")
      .select("id, provider_id, document_storage_path, document_file_name")
      .eq("id", trimmedId)
      .maybeSingle<
        Pick<
          QualificationRow,
          "id" | "provider_id" | "document_storage_path" | "document_file_name"
        >
      >();

    if (!qual || !qual.document_storage_path) {
      return {
        success: false,
        error: {
          code: PROVIDER_ERROR_CODES.NOT_FOUND,
          message: tProvider("qualifications.documentPreviewUnavailable"),
        },
      };
    }

    const { data: ownerProfile } = await supabase
      .from("provider_profiles")
      .select("user_id")
      .eq("id", qual.provider_id)
      .maybeSingle<Pick<ProviderProfileRow, "user_id">>();

    if (!ownerProfile?.user_id) {
      return {
        success: false,
        error: {
          code: PROVIDER_ERROR_CODES.NOT_FOUND,
          message: tProvider("qualifications.documentPreviewUnavailable"),
        },
      };
    }

    const isOwner = ownerProfile.user_id === user.id;
    let isAuthorizedStaff = false;

    if (!isOwner) {
      const adminAuth = await getAuthorizedAdminContext();
      if (
        adminAuth.ok &&
        hasAdminPermission(adminAuth.admin, ADMIN_PERMISSIONS.PROVIDERS_READ)
      ) {
        isAuthorizedStaff = true;
      } else {
        const { data: callerProfile } = await supabase
          .from("profiles")
          .select("role, is_active, account_status")
          .eq("id", user.id)
          .maybeSingle<
            Pick<ProfileRow, "role" | "is_active" | "account_status">
          >();
        isAuthorizedStaff = Boolean(
          callerProfile?.is_active &&
            callerProfile.account_status !== "suspended" &&
            callerProfile.role === "moderator",
        );
      }
    }

    if (!isOwner && !isAuthorizedStaff) {
      return {
        success: false,
        error: {
          code: PROVIDER_ERROR_CODES.FORBIDDEN,
          message: tProvider("feedback.unauthorizedError"),
        },
      };
    }

    // Verify the document storage path is strictly scoped to the owning provider's folder
    if (
      !isQualificationDocumentPathOwnedByUser(
        qual.document_storage_path,
        ownerProfile.user_id,
      )
    ) {
      return {
        success: false,
        error: {
          code: PROVIDER_ERROR_CODES.NOT_FOUND,
          message: tProvider("qualifications.documentPreviewUnavailable"),
        },
      };
    }

    const { data: signed, error: signError } = await supabase.storage
      .from(PROVIDER_DOCUMENTS_BUCKET)
      .createSignedUrl(
        qual.document_storage_path,
        QUALIFICATION_SIGNED_URL_TTL_SECONDS,
      );

    if (signError || !signed?.signedUrl) {
      return {
        success: false,
        error: {
          code: PROVIDER_ERROR_CODES.NOT_FOUND,
          message: tProvider("qualifications.documentPreviewUnavailable"),
        },
      };
    }

    const lowerPath = qual.document_storage_path.toLowerCase();
    const mimeType:
      | "application/pdf"
      | "image/jpeg"
      | "image/png"
      | "image/webp" = lowerPath.endsWith(".pdf")
      ? "application/pdf"
      : lowerPath.endsWith(".png")
        ? "image/png"
        : lowerPath.endsWith(".webp")
          ? "image/webp"
          : "image/jpeg";

    const expiry = computeSignedUrlExpiry(QUALIFICATION_SIGNED_URL_TTL_SECONDS);

    return {
      success: true,
      data: {
        signedUrl: signed.signedUrl,
        fileName: qual.document_file_name || "document",
        mimeType,
        expiresInSeconds: expiry.expiresInSeconds,
        expiresAt: expiry.expiresAt,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: PROVIDER_ERROR_CODES.NOT_FOUND,
        message: tProvider("qualifications.documentPreviewUnavailable"),
      },
    };
  }
}

/**
 * Server Action: Save incremental draft progress during the guided Provider Onboarding
 * Journey (`public.provider_profiles` with `is_published = false` unless already published).
 *
 * - Never fabricates dummy data; leaves unfinished columns as `null` / empty.
 * - Syncs newly entered `city` & `area` to `public.profiles` only if empty there,
 *   avoiding duplicate personal-profile entry.
 */
export async function saveProviderOnboardingDraftAction(
  rawInput: ProviderOnboardingDraftInput,
  locale?: Locale,
): Promise<ActionResult<{ providerId: string; slug: string; isPublished: boolean }>> {
  const resolvedLocale = resolveSafeLocale(locale);
  const [validationMessages, tProvider, tErrors] = await Promise.all([
    getLocalizedProviderValidationMessages(resolvedLocale),
    getTranslations({ locale: resolvedLocale, namespace: "ProviderProfile" }),
    getTranslations({ locale: resolvedLocale, namespace: "Errors" }),
  ]);

  const parsed =
    createProviderOnboardingDraftSchema(validationMessages).safeParse(rawInput);

  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: PROVIDER_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? validationMessages.required,
        fieldErrors: formatProfileZodErrors(parsed.error),
      },
    };
  }

  if (isLaravelProviderAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: PROVIDER_ERROR_CODES.UNAUTHORIZED,
          message: tErrors("unauthorized"),
        },
      };
    }

    const res = await laravelFetch<{
      provider: { id: string; slug: string; isPublished: boolean };
    }>("/api/v1/provider/profile/draft", {
      method: "POST",
      bearerToken: token,
      locale: resolvedLocale,
      body: parsed.data,
    });

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code,
          message: res.error.message || tProvider("feedback.genericError"),
        },
      };
    }

    revalidateProviderRoutes(res.data.provider.slug);
    return {
      success: true,
      data: {
        providerId: res.data.provider.id,
        slug: res.data.provider.slug,
        isPublished: Boolean(res.data.provider.isPublished),
      },
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: PROVIDER_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tProvider("feedback.supabaseNotConfigured"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    resolvedLocale,
    PROVIDER_ERROR_CODES.UNAUTHORIZED,
    tErrors("unauthorized"),
  );
  if (!auth.ok) {
    return auth.result;
  }
  const user = auth.user;

  try {
    const supabase = await createSupabaseServerClient();
    const data = parsed.data;
    const normalizedSlug = data.slug.trim().toLowerCase();

    const { data: slugConflict } = await supabase
      .from("provider_profiles")
      .select("id, user_id")
      .eq("slug", normalizedSlug)
      .maybeSingle<Pick<ProviderProfileRow, "id" | "user_id">>();

    if (slugConflict && slugConflict.user_id !== user.id) {
      return {
        success: false,
        error: {
          code: PROVIDER_ERROR_CODES.SLUG_TAKEN,
          message: tProvider("feedback.slugTakenError"),
          fieldErrors: {
            slug: [tProvider("feedback.slugTakenError")],
          },
        },
      };
    }

    let resolvedCategoryId: string | null = null;
    const rawCat = data.primaryCategoryId.trim();
    if (rawCat) {
      if (UUID_REGEX.test(rawCat)) {
        resolvedCategoryId = rawCat;
      } else {
        const { data: catRow } = await supabase
          .from("categories")
          .select("id")
          .eq("slug", rawCat)
          .maybeSingle<Pick<CategoryRow, "id">>();
        if (catRow?.id) {
          resolvedCategoryId = catRow.id;
        }
      }
    }

    const normalizedCity = data.city.trim();
    const normalizedArea = data.area.trim();
    const resolvedLocationId = await resolveCityLocationId(
      supabase,
      normalizedCity,
    );

    const sanitizedSkills = Array.from(
      new Set(data.skills.map((s) => s.trim()).filter(Boolean)),
    );

    const { data: existingProvider } = await supabase
      .from("provider_profiles")
      .select("id, is_published")
      .eq("user_id", user.id)
      .maybeSingle<Pick<ProviderProfileRow, "id" | "is_published">>();

    const payload = {
      display_name: data.displayName.trim(),
      slug: normalizedSlug,
      primary_category_id: resolvedCategoryId,
      primary_specialization: data.primarySpecialization.trim() || null,
      headline_ar: data.headlineAr.trim() || null,
      headline_en: data.headlineEn.trim() || null,
      bio_ar: data.bioAr.trim() || null,
      bio_en: data.bioEn.trim() || null,
      years_of_experience: data.yearsOfExperience,
      experience_summary: data.experienceSummary.trim() || null,
      skills: sanitizedSkills,
      city: normalizedCity || null,
      area: normalizedArea || null,
      location_id: resolvedLocationId,
      delivery_preference: data.deliveryPreference,
      is_available: data.isAvailable,
      is_published: existingProvider ? existingProvider.is_published : false,
    };

    let savedProviderId: string;
    let savedIsPublished = payload.is_published;

    if (existingProvider) {
      const { data: updated, error: updateError } = await supabase
        .from("provider_profiles")
        .update(payload)
        .eq("user_id", user.id)
        .select("id, is_published")
        .single<Pick<ProviderProfileRow, "id" | "is_published">>();

      if (updateError || !updated) {
        return {
          success: false,
          error: {
            code: PROVIDER_ERROR_CODES.SAVE_FAILED,
            message: tProvider("feedback.genericError"),
          },
        };
      }
      savedProviderId = updated.id;
      savedIsPublished = updated.is_published;
    } else {
      const { data: inserted, error: insertError } = await supabase
        .from("provider_profiles")
        .insert({
          user_id: user.id,
          ...payload,
        })
        .select("id, is_published")
        .single<Pick<ProviderProfileRow, "id" | "is_published">>();

      if (insertError || !inserted) {
        return {
          success: false,
          error: {
            code: PROVIDER_ERROR_CODES.SAVE_FAILED,
            message: tProvider("feedback.genericError"),
          },
        };
      }
      savedProviderId = inserted.id;
      savedIsPublished = inserted.is_published;
    }

    // Fill empty city/area on the user's shared `profiles` row so they never enter location twice
    if (normalizedCity || normalizedArea) {
      const { data: baseProfile } = await supabase
        .from("profiles")
        .select("city, area")
        .eq("id", user.id)
        .maybeSingle<Pick<ProfileRow, "city" | "area">>();

      const profileBackfill: { city?: string | null; area?: string | null } = {};
      if (normalizedCity && !baseProfile?.city) {
        profileBackfill.city = normalizedCity;
      }
      if (normalizedArea && !baseProfile?.area) {
        profileBackfill.area = normalizedArea;
      }
      if (Object.keys(profileBackfill).length > 0) {
        await supabase
          .from("profiles")
          .update(profileBackfill)
          .eq("id", user.id);
      }
    }

    revalidateProviderRoutes(normalizedSlug);

    return {
      success: true,
      data: {
        providerId: savedProviderId,
        slug: normalizedSlug,
        isPublished: savedIsPublished,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: PROVIDER_ERROR_CODES.SAVE_FAILED,
        message: tProvider("feedback.genericError"),
      },
    };
  }
}

/**
 * Server Action: Finalizes provider profile publication once ALL required
 * onboarding fields and at least one valid service are verified on the server.
 */
export async function publishProviderOnboardingAction(
  options?: { publishDraftServices?: boolean },
  locale?: Locale,
): Promise<ActionResult<{ slug: string; publishedServicesCount: number }>> {
  const resolvedLocale = resolveSafeLocale(locale);
  const [tProvider, tErrors] = await Promise.all([
    getTranslations({ locale: resolvedLocale, namespace: "ProviderProfile" }),
    getTranslations({ locale: resolvedLocale, namespace: "Errors" }),
  ]);

  if (isLaravelProviderAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: PROVIDER_ERROR_CODES.UNAUTHORIZED,
          message: tErrors("unauthorized"),
        },
      };
    }

    const res = await laravelFetch<{
      provider: { slug: string };
      publishedDraftServicesCount?: number;
    }>("/api/v1/provider/profile/publish", {
      method: "POST",
      bearerToken: token,
      locale: resolvedLocale,
      body: { publishDraftServices: Boolean(options?.publishDraftServices) },
    });

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code,
          message: res.error.message || tProvider("feedback.genericError"),
        },
      };
    }

    revalidateProviderRoutes(res.data.provider.slug);
    return {
      success: true,
      data: {
        slug: res.data.provider.slug,
        publishedServicesCount: res.data.publishedDraftServicesCount ?? 0,
      },
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: PROVIDER_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tProvider("feedback.supabaseNotConfigured"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    resolvedLocale,
    PROVIDER_ERROR_CODES.UNAUTHORIZED,
    tErrors("unauthorized"),
  );
  if (!auth.ok) {
    return auth.result;
  }
  const user = auth.user;

  try {
    const supabase = await createSupabaseServerClient();

    const { data: provider } = await supabase
      .from("provider_profiles")
      .select("*")
      .eq("user_id", user.id)
      .maybeSingle<ProviderProfileRow>();

    if (!provider) {
      return {
        success: false,
        error: {
          code: PROVIDER_ERROR_CODES.PROFILE_INCOMPLETE_FOR_PUBLISH,
          message: tProvider("onboarding.publishBlockedError"),
        },
      };
    }

    const { data: providerServices } = await supabase
      .from("services")
      .select(
        "id, status, title_ar, description_ar, category_id, pricing_model, price_amount",
      )
      .eq("provider_id", provider.id)
      .returns<
        Pick<
          ServiceRow,
          | "id"
          | "status"
          | "title_ar"
          | "description_ar"
          | "category_id"
          | "pricing_model"
          | "price_amount"
        >[]
      >();

    const readiness = await getAuthoritativeProviderReadinessForUser(
      user.id,
      supabase,
    );

    if (!readiness.canPublishService) {
      return {
        success: false,
        error: {
          code: PROVIDER_ERROR_CODES.PROFILE_INCOMPLETE_FOR_PUBLISH,
          message: tProvider("readiness.publishServiceBlockedMessage"),
        },
      };
    }

    const { error: publishErr } = await supabase
      .from("provider_profiles")
      .update({ is_published: true })
      .eq("id", provider.id)
      .eq("user_id", user.id);

    if (publishErr) {
      return {
        success: false,
        error: {
          code: PROVIDER_ERROR_CODES.SAVE_FAILED,
          message: tProvider("feedback.genericError"),
        },
      };
    }

    let publishedServicesCount = (providerServices ?? []).filter(
      (s) => s.status === "published",
    ).length;

    if (options?.publishDraftServices !== false && readiness.canPublishService) {
      const draftIds = (providerServices ?? [])
        .filter((s) => s.status === "draft")
        .map((s) => s.id);

      if (draftIds.length > 0) {
        const { error: svcPubErr } = await supabase
          .from("services")
          .update({ status: "published", is_active: true })
          .in("id", draftIds)
          .eq("provider_id", provider.id);

        if (!svcPubErr) {
          publishedServicesCount += draftIds.length;
        }
      }
    }

    revalidateProviderRoutes(provider.slug, { includeServices: true });

    return {
      success: true,
      data: {
        slug: provider.slug,
        publishedServicesCount,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: PROVIDER_ERROR_CODES.SAVE_FAILED,
        message: tProvider("feedback.genericError"),
      },
    };
  }
}

/**
 * Server Action: Records explicit acceptance of the current Dalilak Provider
 * Terms via `public.accept_provider_terms(p_terms_version)` (server-timestamped,
 * tamper-resistant, never accepted from client timestamps).
 */
export async function acceptProviderTermsAction(
  termsVersion: string = CURRENT_PROVIDER_TERMS_VERSION,
  locale?: Locale,
): Promise<
  ActionResult<{
    termsVersion: string;
    acceptedAt: string;
    readiness: ProviderReadinessResult;
  }>
> {
  const resolvedLocale = resolveSafeLocale(locale);
  const [tProvider, tErrors] = await Promise.all([
    getTranslations({ locale: resolvedLocale, namespace: "ProviderProfile" }),
    getTranslations({ locale: resolvedLocale, namespace: "Errors" }),
  ]);

  if (isLaravelProviderAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: PROVIDER_ERROR_CODES.UNAUTHORIZED,
          message: tErrors("unauthorized"),
        },
      };
    }

    const res = await laravelFetch<{
      termsVersion: string;
      acceptedAt: string;
      readiness: ProviderReadinessResult;
    }>("/api/v1/provider/terms/accept", {
      method: "POST",
      bearerToken: token,
      locale: resolvedLocale,
      body: { termsVersion },
    });

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code,
          message: res.error.message || tProvider("feedback.genericError"),
        },
      };
    }

    revalidateProviderRoutes();
    return {
      success: true,
      data: {
        termsVersion: res.data.termsVersion,
        acceptedAt: res.data.acceptedAt,
        readiness: res.data.readiness,
      },
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: PROVIDER_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tProvider("feedback.supabaseNotConfigured"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    resolvedLocale,
    PROVIDER_ERROR_CODES.UNAUTHORIZED,
    tErrors("unauthorized"),
  );
  if (!auth.ok) {
    return auth.result;
  }
  const user = auth.user;

  try {
    const supabase = await createSupabaseServerClient();
    const trimmedVersion = termsVersion.trim() || CURRENT_PROVIDER_TERMS_VERSION;

    const { data, error } = await supabase.rpc("accept_provider_terms", {
      p_terms_version: trimmedVersion,
    });

    if (error) {
      const msg = error.message ?? "";
      if (msg.includes("PROVIDER_PROFILE_REQUIRED:")) {
        return {
          success: false,
          error: {
            code: PROVIDER_ERROR_CODES.PROVIDER_PROFILE_REQUIRED,
            message: tProvider("readiness.termsProfileRequiredError"),
          },
        };
      }
      if (msg.includes("TERMS_VERSION_MISMATCH:")) {
        return {
          success: false,
          error: {
            code: PROVIDER_ERROR_CODES.TERMS_VERSION_MISMATCH,
            message: tProvider("readiness.termsVersionOutdatedError"),
          },
        };
      }
      return {
        success: false,
        error: {
          code: PROVIDER_ERROR_CODES.SAVE_FAILED,
          message: tProvider("feedback.genericError"),
        },
      };
    }

    const payload =
      data && typeof data === "object" && !Array.isArray(data)
        ? (data as Record<string, unknown>)
        : null;

    const parsedReadiness =
      parseProviderReadinessRpcPayload(payload?.readiness) ??
      (await getAuthoritativeProviderReadinessForUser(user.id, supabase));

    const { data: providerRow } = await supabase
      .from("provider_profiles")
      .select("slug")
      .eq("user_id", user.id)
      .maybeSingle<Pick<ProviderProfileRow, "slug">>();

    revalidateProviderRoutes(providerRow?.slug, { includeServices: true });

    return {
      success: true,
      data: {
        termsVersion:
          typeof payload?.terms_version === "string"
            ? payload.terms_version
            : trimmedVersion,
        acceptedAt:
          typeof payload?.accepted_at === "string"
            ? payload.accepted_at
            : new Date().toISOString(),
        readiness: parsedReadiness,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: PROVIDER_ERROR_CODES.SAVE_FAILED,
        message: tProvider("feedback.genericError"),
      },
    };
  }
}
