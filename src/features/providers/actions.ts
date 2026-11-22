"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import { resolveActiveMutationUser } from "@/features/authentication";
import { formatProfileZodErrors } from "@/features/users";
import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import { isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { createSupabaseServerClient } from "@/lib/supabase";
import type {
  ActionResult,
  CategoryRow,
  Locale,
  LocationRow,
  ProviderProfileRow,
  QualificationRow,
} from "@/types";
import {
  DOCUMENT_MIME_TO_EXTENSION,
  PROVIDER_DOCUMENTS_BUCKET,
  PROVIDER_ERROR_CODES,
} from "./constants";
import {
  createAddQualificationSchema,
  createUpsertProviderProfileSchema,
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
    let resolvedLocationId: string | null = null;
    const normalizedCity = data.city.trim();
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

    let savedProviderId: string;

    if (existingProvider) {
      const { data: updated, error: updateError } = await supabase
        .from("provider_profiles")
        .update(payload as never)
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
        } as never)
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

    revalidatePath(`/${resolvedLocale}${ROUTES.provider.root}`);
    revalidatePath(`/${resolvedLocale}${ROUTES.provider.profile}`);
    revalidatePath(`/${resolvedLocale}${ROUTES.providers}/${normalizedSlug}`);
    revalidatePath(`/${resolvedLocale}${ROUTES.providers}`);
    revalidatePath(`/${resolvedLocale}${ROUTES.customer.root}`);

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
    const { data: updated, error } = await supabase
      .from("provider_profiles")
      .update({
        ...(typeof updates.isAvailable === "boolean"
          ? { is_available: updates.isAvailable }
          : {}),
        ...(typeof updates.isPublished === "boolean"
          ? { is_published: updates.isPublished }
          : {}),
      } as never)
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

    revalidatePath(`/${resolvedLocale}${ROUTES.provider.root}`);
    revalidatePath(`/${resolvedLocale}${ROUTES.provider.profile}`);
    revalidatePath(`/${resolvedLocale}${ROUTES.providers}/${updated.slug}`);
    revalidatePath(`/${resolvedLocale}${ROUTES.providers}`);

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
      // Owner-scoped private folder: `${user.id}/qualification-${timestamp}.${ext}`
      const storagePath = `${user.id}/qualification-${Date.now()}.${ext}`;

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
      } as never)
      .select("*")
      .single<QualificationRow>();

    if (insertError || !inserted) {
      return {
        success: false,
        error: {
          code: PROVIDER_ERROR_CODES.SAVE_FAILED,
          message: tProvider("feedback.genericError"),
        },
      };
    }

    revalidatePath(`/${resolvedLocale}${ROUTES.provider.root}`);
    revalidatePath(`/${resolvedLocale}${ROUTES.provider.profile}`);
    revalidatePath(`/${resolvedLocale}${ROUTES.providers}/${provider.slug}`);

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

    if (existingQual.document_storage_path) {
      await supabase.storage
        .from(PROVIDER_DOCUMENTS_BUCKET)
        .remove([existingQual.document_storage_path]);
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

    revalidatePath(`/${resolvedLocale}${ROUTES.provider.root}`);
    revalidatePath(`/${resolvedLocale}${ROUTES.provider.profile}`);
    revalidatePath(`/${resolvedLocale}${ROUTES.providers}/${provider.slug}`);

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
