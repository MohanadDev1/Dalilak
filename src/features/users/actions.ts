"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import { resolveActiveMutationUser } from "@/features/authentication/queries";
import {
  PUBLIC_CACHE_TAGS,
  revalidatePublicCatalogTags,
} from "@/lib/cache/public-cache";
import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import {
  isLaravelApiConfigured,
  isLaravelAuthAdapterEnabled,
  isSupabaseConfigured,
} from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
import {
  buildUuidStoragePath,
  createSupabaseServerClient,
  extractProjectStorageObjectPath,
  resolveCityLocationId,
  safeRemoveStoragePaths,
} from "@/lib/supabase";
import type { ActionResult, Locale, ProfileRow } from "@/types";
import {
  AVATARS_STORAGE_BUCKET,
  MIME_TYPE_TO_EXTENSION,
  USER_PROFILE_ERROR_CODES,
} from "./constants";
import {
  createUpdateUserProfileSchema,
  type UpdateUserProfileFormValues,
  validateAvatarFileMetadata,
} from "./schemas";
import type {
  PersonalProfileViewModel,
  ProfileValidationMessages,
} from "./types";
import {
  calculateProfileCompletion,
  formatProfileZodErrors,
  verifyImageMagicBytes,
} from "./utils";

function resolveSafeLocale(locale: string | undefined): Locale {
  return locale && isValidLocale(locale) ? locale : DEFAULT_LOCALE;
}

function revalidateUserProfileRoutes(): void {
  for (const loc of ["ar", "en"] as const) {
    revalidatePath(`/${loc}${ROUTES.profile.root}`);
    revalidatePath(`/${loc}${ROUTES.profile.edit}`);
    revalidatePath(`/${loc}/customer/dashboard`);
    revalidatePath(`/${loc}/account`);
    revalidatePath(`/${loc}/provider/dashboard`);
    revalidatePath(`/${loc}/workspace`);
  }
  revalidatePublicCatalogTags(
    PUBLIC_CACHE_TAGS.providers,
    PUBLIC_CACHE_TAGS.home,
  );
}

async function getLocalizedProfileValidationMessages(
  locale: Locale,
): Promise<ProfileValidationMessages> {
  const t = await getTranslations({ locale, namespace: "Validation" });

  return {
    required: t("required"),
    invalidEmail: t("invalidEmail"),
    fullNameMinLength: t("fullNameMinLength"),
    fullNameMaxLength: t("fullNameMaxLength"),
    bioMaxLength: t("bioMaxLength"),
    cityMinLength: t("cityMinLength"),
    cityMaxLength: t("cityMaxLength"),
    areaMinLength: t("areaMinLength"),
    areaMaxLength: t("areaMaxLength"),
    invalidPhone: t("invalidPhone"),
    avatarInvalidType: t("avatarInvalidType"),
    avatarTooLarge: t("avatarTooLarge"),
  };
}

/**
 * Server Action: Update the authenticated user's personal profile.
 *
 * Security & Privacy:
 * - Strictly authenticates the caller on the server via `getCurrentAuthUser()` (`supabase.auth.getUser()`).
 * - Rejects any attempt to modify another user's profile (`targetUserId !== user.id`).
 * - Updates only the row where `id = user.id` under Supabase Row Level Security.
 */
export async function updateUserProfileAction(
  rawInput: UpdateUserProfileFormValues,
  locale?: Locale,
  targetUserId?: string,
): Promise<ActionResult<PersonalProfileViewModel>> {
  const resolvedLocale = resolveSafeLocale(locale);
  const [validationMessages, tProfile, tErrors] = await Promise.all([
    getLocalizedProfileValidationMessages(resolvedLocale),
    getTranslations({ locale: resolvedLocale, namespace: "UserProfile" }),
    getTranslations({ locale: resolvedLocale, namespace: "Errors" }),
  ]);

  const parsed =
    createUpdateUserProfileSchema(validationMessages).safeParse(rawInput);

  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: USER_PROFILE_ERROR_CODES.VALIDATION_ERROR,
        message: validationMessages.required,
        fieldErrors: formatProfileZodErrors(parsed.error),
      },
    };
  }

  if (isLaravelAuthAdapterEnabled()) {
    if (!isLaravelApiConfigured()) {
      return {
        success: false,
        error: {
          code: USER_PROFILE_ERROR_CODES.STORAGE_NOT_CONFIGURED,
          message: tProfile("feedback.storageNotConfigured"),
        },
      };
    }

    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: USER_PROFILE_ERROR_CODES.UNAUTHORIZED,
          message: tErrors("unauthorized"),
        },
      };
    }

    const auth = await resolveActiveMutationUser(
      resolvedLocale,
      USER_PROFILE_ERROR_CODES.UNAUTHORIZED,
      tErrors("unauthorized"),
    );
    if (!auth.ok) {
      return auth.result;
    }
    if (targetUserId && targetUserId !== auth.user.id) {
      return {
        success: false,
        error: {
          code: USER_PROFILE_ERROR_CODES.FORBIDDEN,
          message: tProfile("feedback.unauthorizedError"),
        },
      };
    }

    const res = await laravelFetch<{ profile: PersonalProfileViewModel }>(
      "/api/v1/me/profile",
      {
        method: "PATCH",
        locale: resolvedLocale,
        bearerToken: token,
        body: {
          fullName: parsed.data.fullName.trim(),
          bio: parsed.data.bio.trim(),
          city: parsed.data.city.trim(),
          area: parsed.data.area.trim(),
          phone: parsed.data.phone.trim(),
          contactEmail: parsed.data.contactEmail.trim(),
          isPhoneVisible: parsed.data.isPhoneVisible,
          isEmailVisible: parsed.data.isEmailVisible,
          preferredLocale: parsed.data.preferredLocale,
          ...(targetUserId ? { targetUserId } : {}),
        },
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code:
            res.error.code === "ACCOUNT_DEACTIVATED"
              ? "ACCOUNT_SUSPENDED"
              : res.error.code || USER_PROFILE_ERROR_CODES.UPDATE_FAILED,
          message: res.error.message || tProfile("feedback.genericUpdateError"),
          ...(res.error.fieldErrors ? { fieldErrors: res.error.fieldErrors } : {}),
        },
      };
    }

    revalidateUserProfileRoutes();

    return {
      success: true,
      data: res.data.profile,
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: USER_PROFILE_ERROR_CODES.STORAGE_NOT_CONFIGURED,
        message: tProfile("feedback.storageNotConfigured"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    resolvedLocale,
    USER_PROFILE_ERROR_CODES.UNAUTHORIZED,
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
        code: USER_PROFILE_ERROR_CODES.FORBIDDEN,
        message: tProfile("feedback.unauthorizedError"),
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();

    const normalizedCity = parsed.data.city.trim() || null;
    const normalizedArea = normalizedCity
      ? parsed.data.area.trim() || null
      : null;
    const normalizedBio = parsed.data.bio.trim() || null;
    const normalizedPhone = parsed.data.phone.trim() || null;
    const normalizedContactEmail = parsed.data.contactEmail.trim() || null;

    // Link `location_id` when the city matches a row in `public.locations`, and
    // explicitly reset `location_id` (and `area`) to `null` whenever the city is cleared (`BUG-04`).
    const resolvedLocationId = normalizedCity
      ? await resolveCityLocationId(supabase, normalizedCity)
      : null;

    const updatePayload: DatabaseProfileUpdate = {
      full_name: parsed.data.fullName.trim(),
      bio: normalizedBio,
      city: normalizedCity,
      area: normalizedArea,
      location_id: resolvedLocationId,
      phone: normalizedPhone,
      contact_email: normalizedContactEmail,
      is_phone_visible: parsed.data.isPhoneVisible,
      is_email_visible: parsed.data.isEmailVisible,
      preferred_locale: parsed.data.preferredLocale,
    };

    const { data: updatedRow, error } = await supabase
      .from("profiles")
      .update(updatePayload)
      .eq("id", user.id)
      .select("*")
      .single<ProfileRow>();

    if (error || !updatedRow) {
      return {
        success: false,
        error: {
          code: USER_PROFILE_ERROR_CODES.UPDATE_FAILED,
          message: tProfile("feedback.genericUpdateError"),
        },
      };
    }

    revalidateUserProfileRoutes();

    const completion = calculateProfileCompletion({
      fullName: updatedRow.full_name,
      avatarUrl: updatedRow.avatar_url,
      bio: updatedRow.bio,
      city: updatedRow.city,
      area: updatedRow.area,
      phone: updatedRow.phone,
      contactEmail: updatedRow.contact_email,
    });

    return {
      success: true,
      data: {
        id: updatedRow.id,
        authEmail: user.email ?? "",
        fullName: updatedRow.full_name,
        avatarUrl: updatedRow.avatar_url,
        bio: updatedRow.bio,
        city: updatedRow.city,
        area: updatedRow.area,
        locationId: updatedRow.location_id,
        phone: updatedRow.phone,
        contactEmail: updatedRow.contact_email,
        isPhoneVisible: updatedRow.is_phone_visible,
        isEmailVisible: updatedRow.is_email_visible,
        role: updatedRow.role,
        preferredLocale: updatedRow.preferred_locale,
        createdAt: updatedRow.created_at,
        updatedAt: updatedRow.updated_at,
        completion,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: USER_PROFILE_ERROR_CODES.UPDATE_FAILED,
        message: tProfile("feedback.genericUpdateError"),
      },
    };
  }
}

type DatabaseProfileUpdate = {
  full_name: string;
  bio: string | null;
  city: string | null;
  area: string | null;
  phone: string | null;
  contact_email: string | null;
  is_phone_visible: boolean;
  is_email_visible: boolean;
  preferred_locale: Locale;
  location_id?: string | null;
};

/**
 * Server Action: Validate and upload a profile picture to Supabase Storage (`avatars` bucket),
 * then persist the public URL on the authenticated user's `public.profiles` row.
 */
export async function uploadProfileAvatarAction(
  formData: FormData,
  locale?: Locale,
): Promise<ActionResult<{ avatarUrl: string }>> {
  const resolvedLocale = resolveSafeLocale(locale);
  const [validationMessages, tProfile, tErrors] = await Promise.all([
    getLocalizedProfileValidationMessages(resolvedLocale),
    getTranslations({ locale: resolvedLocale, namespace: "UserProfile" }),
    getTranslations({ locale: resolvedLocale, namespace: "Errors" }),
  ]);

  if (isLaravelAuthAdapterEnabled()) {
    if (!isLaravelApiConfigured()) {
      return {
        success: false,
        error: {
          code: USER_PROFILE_ERROR_CODES.STORAGE_NOT_CONFIGURED,
          message: tProfile("feedback.storageNotConfigured"),
        },
      };
    }

    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: USER_PROFILE_ERROR_CODES.UNAUTHORIZED,
          message: tErrors("unauthorized"),
        },
      };
    }

    const auth = await resolveActiveMutationUser(
      resolvedLocale,
      USER_PROFILE_ERROR_CODES.UNAUTHORIZED,
      tErrors("unauthorized"),
    );
    if (!auth.ok) {
      return auth.result;
    }

    const targetUserId = formData.get("userId");
    if (typeof targetUserId === "string" && targetUserId !== auth.user.id) {
      return {
        success: false,
        error: {
          code: USER_PROFILE_ERROR_CODES.FORBIDDEN,
          message: tProfile("feedback.unauthorizedError"),
        },
      };
    }

    const fileEntry = formData.get("avatar");
    if (!(fileEntry instanceof File)) {
      return {
        success: false,
        error: {
          code: USER_PROFILE_ERROR_CODES.AVATAR_INVALID_TYPE,
          message: validationMessages.avatarInvalidType,
        },
      };
    }

    const metadataCheck = validateAvatarFileMetadata(
      { type: fileEntry.type, size: fileEntry.size },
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

    const bytes = new Uint8Array(await fileEntry.arrayBuffer());
    if (!verifyImageMagicBytes(bytes, metadataCheck.mimeType)) {
      return {
        success: false,
        error: {
          code: USER_PROFILE_ERROR_CODES.AVATAR_INVALID_TYPE,
          message: validationMessages.avatarInvalidType,
        },
      };
    }

    const upstreamForm = new FormData();
    const safeExtension = MIME_TYPE_TO_EXTENSION[metadataCheck.mimeType] ?? "png";
    upstreamForm.append(
      "avatar",
      new Blob([bytes], { type: metadataCheck.mimeType }),
      `avatar.${safeExtension}`,
    );

    const res = await laravelFetch<{ avatarUrl: string }>("/api/v1/me/avatar", {
      method: "POST",
      locale: resolvedLocale,
      bearerToken: token,
      body: upstreamForm,
      timeoutMs: 15_000,
    });

    if (!res.ok) {
      return {
        success: false,
        error: {
          code:
            res.error.code === "ACCOUNT_DEACTIVATED"
              ? "ACCOUNT_SUSPENDED"
              : res.error.code || USER_PROFILE_ERROR_CODES.UPDATE_FAILED,
          message: res.error.message || tProfile("feedback.genericUpdateError"),
        },
      };
    }

    revalidateUserProfileRoutes();

    return {
      success: true,
      data: {
        avatarUrl: res.data.avatarUrl,
      },
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: USER_PROFILE_ERROR_CODES.STORAGE_NOT_CONFIGURED,
        message: tProfile("feedback.storageNotConfigured"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    resolvedLocale,
    USER_PROFILE_ERROR_CODES.UNAUTHORIZED,
    tErrors("unauthorized"),
  );
  if (!auth.ok) {
    return auth.result;
  }
  const user = auth.user;

  const targetUserId = formData.get("userId");
  if (typeof targetUserId === "string" && targetUserId !== user.id) {
    return {
      success: false,
      error: {
        code: USER_PROFILE_ERROR_CODES.FORBIDDEN,
        message: tProfile("feedback.unauthorizedError"),
      },
    };
  }

  const fileEntry = formData.get("avatar");
  if (!(fileEntry instanceof File)) {
    return {
      success: false,
      error: {
        code: USER_PROFILE_ERROR_CODES.AVATAR_INVALID_TYPE,
        message: validationMessages.avatarInvalidType,
      },
    };
  }

  const metadataCheck = validateAvatarFileMetadata(
    { type: fileEntry.type, size: fileEntry.size },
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

  let uploadedStoragePath: string | null = null;
  let supabase: Awaited<ReturnType<typeof createSupabaseServerClient>> | null =
    null;

  try {
    const bytes = new Uint8Array(await fileEntry.arrayBuffer());

    if (!verifyImageMagicBytes(bytes, metadataCheck.mimeType)) {
      return {
        success: false,
        error: {
          code: USER_PROFILE_ERROR_CODES.AVATAR_INVALID_TYPE,
          message: validationMessages.avatarInvalidType,
        },
      };
    }

    const extension = MIME_TYPE_TO_EXTENSION[metadataCheck.mimeType] ?? "jpg";
    const storagePath = buildUuidStoragePath(user.id, extension);

    supabase = await createSupabaseServerClient();

    // Capture current avatar URL before DB update so old file is only removed after DB succeeds
    const { data: existingProfile } = await supabase
      .from("profiles")
      .select("avatar_url")
      .eq("id", user.id)
      .maybeSingle<Pick<ProfileRow, "avatar_url">>();

    const { error: uploadError } = await supabase.storage
      .from(AVATARS_STORAGE_BUCKET)
      .upload(storagePath, bytes, {
        contentType: metadataCheck.mimeType,
        upsert: false,
      });

    if (uploadError) {
      return {
        success: false,
        error: {
          code: USER_PROFILE_ERROR_CODES.UPDATE_FAILED,
          message: tProfile("feedback.genericUpdateError"),
        },
      };
    }

    uploadedStoragePath = storagePath;

    const {
      data: { publicUrl },
    } = supabase.storage.from(AVATARS_STORAGE_BUCKET).getPublicUrl(storagePath);

    const { error: profileUpdateError } = await supabase
      .from("profiles")
      .update({ avatar_url: publicUrl })
      .eq("id", user.id);

    if (profileUpdateError) {
      await safeRemoveStoragePaths(supabase, AVATARS_STORAGE_BUCKET, [
        uploadedStoragePath,
      ]);
      uploadedStoragePath = null;
      return {
        success: false,
        error: {
          code: USER_PROFILE_ERROR_CODES.UPDATE_FAILED,
          message: tProfile("feedback.genericUpdateError"),
        },
      };
    }

    // DB update succeeded — safely remove previous avatar file if stored in our bucket
    const oldAvatarPath = extractProjectStorageObjectPath(
      existingProfile?.avatar_url,
      AVATARS_STORAGE_BUCKET,
    );
    if (
      oldAvatarPath &&
      oldAvatarPath.startsWith(`${user.id}/`) &&
      oldAvatarPath !== storagePath
    ) {
      await safeRemoveStoragePaths(supabase, AVATARS_STORAGE_BUCKET, [
        oldAvatarPath,
      ]);
    }

    revalidateUserProfileRoutes();

    return {
      success: true,
      data: {
        avatarUrl: publicUrl,
      },
    };
  } catch {
    if (supabase && uploadedStoragePath) {
      await safeRemoveStoragePaths(supabase, AVATARS_STORAGE_BUCKET, [
        uploadedStoragePath,
      ]);
    }
    return {
      success: false,
      error: {
        code: USER_PROFILE_ERROR_CODES.UPDATE_FAILED,
        message: tProfile("feedback.genericUpdateError"),
      },
    };
  }
}

/**
 * Server Action: Remove the authenticated user's current profile picture.
 */
export async function removeProfileAvatarAction(
  locale?: Locale,
): Promise<ActionResult<void>> {
  const resolvedLocale = resolveSafeLocale(locale);
  const [tProfile, tErrors] = await Promise.all([
    getTranslations({ locale: resolvedLocale, namespace: "UserProfile" }),
    getTranslations({ locale: resolvedLocale, namespace: "Errors" }),
  ]);

  if (isLaravelAuthAdapterEnabled()) {
    if (!isLaravelApiConfigured()) {
      return {
        success: false,
        error: {
          code: USER_PROFILE_ERROR_CODES.STORAGE_NOT_CONFIGURED,
          message: tProfile("feedback.storageNotConfigured"),
        },
      };
    }

    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: USER_PROFILE_ERROR_CODES.UNAUTHORIZED,
          message: tErrors("unauthorized"),
        },
      };
    }

    const auth = await resolveActiveMutationUser(
      resolvedLocale,
      USER_PROFILE_ERROR_CODES.UNAUTHORIZED,
      tErrors("unauthorized"),
    );
    if (!auth.ok) {
      return auth.result;
    }

    const res = await laravelFetch<{ removed: boolean }>("/api/v1/me/avatar", {
      method: "DELETE",
      locale: resolvedLocale,
      bearerToken: token,
    });

    if (!res.ok) {
      return {
        success: false,
        error: {
          code:
            res.error.code === "ACCOUNT_DEACTIVATED"
              ? "ACCOUNT_SUSPENDED"
              : res.error.code || USER_PROFILE_ERROR_CODES.UPDATE_FAILED,
          message: res.error.message || tProfile("feedback.genericUpdateError"),
        },
      };
    }

    revalidateUserProfileRoutes();

    return {
      success: true,
      data: undefined,
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: USER_PROFILE_ERROR_CODES.STORAGE_NOT_CONFIGURED,
        message: tProfile("feedback.storageNotConfigured"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    resolvedLocale,
    USER_PROFILE_ERROR_CODES.UNAUTHORIZED,
    tErrors("unauthorized"),
  );
  if (!auth.ok) {
    return auth.result;
  }
  const user = auth.user;

  try {
    const supabase = await createSupabaseServerClient();

    const { data: existingProfile } = await supabase
      .from("profiles")
      .select("avatar_url")
      .eq("id", user.id)
      .maybeSingle<Pick<ProfileRow, "avatar_url">>();

    const { error } = await supabase
      .from("profiles")
      .update({ avatar_url: null })
      .eq("id", user.id);

    if (error) {
      return {
        success: false,
        error: {
          code: USER_PROFILE_ERROR_CODES.UPDATE_FAILED,
          message: tProfile("feedback.genericUpdateError"),
        },
      };
    }

    // DB update succeeded — clean up removed avatar from storage
    const oldAvatarPath = extractProjectStorageObjectPath(
      existingProfile?.avatar_url,
      AVATARS_STORAGE_BUCKET,
    );
    if (oldAvatarPath && oldAvatarPath.startsWith(`${user.id}/`)) {
      await safeRemoveStoragePaths(supabase, AVATARS_STORAGE_BUCKET, [
        oldAvatarPath,
      ]);
    }

    revalidateUserProfileRoutes();

    return {
      success: true,
      data: undefined,
    };
  } catch {
    return {
      success: false,
      error: {
        code: USER_PROFILE_ERROR_CODES.UPDATE_FAILED,
        message: tProfile("feedback.genericUpdateError"),
      },
    };
  }
}
