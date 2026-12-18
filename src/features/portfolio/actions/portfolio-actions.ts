"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getTranslations } from "next-intl/server";

import { resolveActiveMutationUser } from "@/features/authentication/queries";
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
import { isValidLocale } from "@/lib/i18n/routing";
import {
  buildUuidStoragePath,
  createSupabaseServerClient,
  extractProjectStorageObjectPath,
  isValidProjectStoragePublicUrl,
  safeRemoveStoragePaths,
} from "@/lib/supabase";
import type { ActionResult, Database, Locale, ProviderProfileRow } from "@/types";
import type {
  PortfolioItem,
  PortfolioValidationMessages,
} from "@/types/portfolio";
import {
  createPortfolioFormSchema,
  isAllowedPortfolioImageMimeType,
  MAX_PORTFOLIO_IMAGE_BYTES,
  PORTFOLIO_ERROR_CODES,
  PORTFOLIO_IMAGE_MIME_TO_EXT,
  PORTFOLIO_STORAGE_BUCKET,
  validatePortfolioImage,
  verifyPortfolioImageMagicBytes,
} from "../lib/portfolio-validation";

function getPortfolioTable(supabase: SupabaseClient<Database>) {
  return supabase.from("portfolio_items");
}

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

async function getServerPortfolioValidationMessages(
  locale: Locale,
): Promise<PortfolioValidationMessages> {
  const tVal = await getTranslations({ locale, namespace: "Validation" });

  return {
    required: tVal("required"),
    portfolioTitleRequired: tVal("portfolioTitleRequired"),
    portfolioTitleMinLength: tVal("portfolioTitleMinLength"),
    portfolioTitleMaxLength: tVal("portfolioTitleMaxLength"),
    portfolioDescMaxLength: tVal("portfolioDescMaxLength"),
    portfolioImageRequired: tVal("portfolioImageRequired"),
    portfolioImageInvalidType: tVal("portfolioImageInvalidType"),
    portfolioImageTooLarge: tVal("portfolioImageTooLarge"),
  };
}

function revalidatePortfolioRoutes(providerSlug?: string): void {
  revalidatePath("/ar/provider/dashboard");
  revalidatePath("/en/provider/dashboard");
  revalidatePath("/ar/workspace");
  revalidatePath("/en/workspace");
  revalidatePath("/ar/provider/portfolio");
  revalidatePath("/en/provider/portfolio");
  if (providerSlug) {
    revalidatePath(`/ar${ROUTES.providers}/${providerSlug}`);
    revalidatePath(`/en${ROUTES.providers}/${providerSlug}`);
  }
  revalidatePublicCatalogTags(
    PUBLIC_CACHE_TAGS.portfolio,
    PUBLIC_CACHE_TAGS.providers,
    PUBLIC_CACHE_TAGS.home,
  );
}

/**
 * Extracts and validates the storage relative path from a project-owned
 * Supabase Storage public URL for the `portfolio` bucket.
 */
function extractPortfolioStoragePath(imageUrl: string): string | null {
  return extractProjectStorageObjectPath(imageUrl, PORTFOLIO_STORAGE_BUCKET);
}

/**
 * Uploads an image file to the `portfolio` storage bucket securely using a
 * `crypto.randomUUID()` filename.
 */
async function uploadPortfolioImage(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  userId: string,
  file: File,
  messages: PortfolioValidationMessages,
  genericUploadErrorMessage: string,
): Promise<
  | { ok: true; publicUrl: string; storagePath: string }
  | { ok: false; code: string; message: string }
> {
  const check = validatePortfolioImage(file, messages);
  if (!check.valid) {
    return {
      ok: false,
      code: PORTFOLIO_ERROR_CODES.IMAGE_INVALID_TYPE,
      message: check.error ?? messages.portfolioImageInvalidType,
    };
  }

  if (file.size > MAX_PORTFOLIO_IMAGE_BYTES) {
    return {
      ok: false,
      code: PORTFOLIO_ERROR_CODES.IMAGE_TOO_LARGE,
      message: messages.portfolioImageTooLarge,
    };
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const isValidMagic = verifyPortfolioImageMagicBytes(bytes, file.type);
  if (!isValidMagic) {
    return {
      ok: false,
      code: PORTFOLIO_ERROR_CODES.IMAGE_INVALID_TYPE,
      message: messages.portfolioImageInvalidType,
    };
  }

  const ext = isAllowedPortfolioImageMimeType(file.type)
    ? PORTFOLIO_IMAGE_MIME_TO_EXT[file.type]
    : "jpg";
  const storagePath = buildUuidStoragePath(userId, ext);

  const { error: uploadError } = await supabase.storage
    .from(PORTFOLIO_STORAGE_BUCKET)
    .upload(storagePath, bytes, {
      contentType: file.type,
      upsert: false,
    });

  if (uploadError) {
    return {
      ok: false,
      code: PORTFOLIO_ERROR_CODES.UPLOAD_FAILED,
      message: genericUploadErrorMessage,
    };
  }

  const { data: publicUrlData } = supabase.storage
    .from(PORTFOLIO_STORAGE_BUCKET)
    .getPublicUrl(storagePath);

  return {
    ok: true,
    publicUrl: publicUrlData.publicUrl,
    storagePath,
  };
}

interface LaravelPortfolioItemDto {
  id: string;
  providerId: string;
  title: string;
  description: string | null;
  imageUrl: string;
  isPublished: boolean;
  createdAt: string;
  updatedAt: string;
}

function mapLaravelPortfolioItem(item: LaravelPortfolioItemDto): PortfolioItem {
  return {
    id: item.id,
    provider_id: item.providerId,
    title: item.title,
    description: item.description,
    image_url: item.imageUrl,
    is_published: Boolean(item.isPublished),
    created_at: item.createdAt,
    updated_at: item.updatedAt,
  };
}

/**
 * Server Action: Create a new Portfolio Item.
 */
export async function createPortfolioItemAction(
  formData: FormData,
  localeInput?: Locale,
): Promise<ActionResult<PortfolioItem>> {
  const locale = resolveSafeLocale(localeInput);
  const [tPort, validationMessages] = await Promise.all([
    getTranslations({ locale, namespace: "Portfolio" }),
    getServerPortfolioValidationMessages(locale),
  ]);

  if (isLaravelProviderAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: PORTFOLIO_ERROR_CODES.UNAUTHORIZED,
          message: tPort("feedback.unauthorized"),
        },
      };
    }

    const forward = new FormData();
    forward.set("title", String(formData.get("title") ?? ""));
    const desc = formData.get("description");
    if (desc !== null) {
      forward.set("description", String(desc));
    }
    const rawPublished = formData.get("is_published") ?? formData.get("isPublished");
    const isPub =
      rawPublished === null
        ? true
        : rawPublished === "true" || rawPublished === "1" || rawPublished === "on";
    forward.set("isPublished", isPub ? "true" : "false");
    const imageEntry = formData.get("image");
    if (imageEntry instanceof File && imageEntry.size > 0) {
      forward.set("image", imageEntry);
    }

    const res = await laravelFetch<{
      item: LaravelPortfolioItemDto;
      providerSlug?: string | null;
    }>("/api/v1/provider/portfolio", {
      method: "POST",
      bearerToken: token,
      locale,
      body: forward,
    });

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code,
          message: res.error.message || tPort("feedback.genericError"),
        },
      };
    }

    revalidatePortfolioRoutes(res.data.providerSlug ?? undefined);
    return { success: true, data: mapLaravelPortfolioItem(res.data.item) };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: PORTFOLIO_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tPort("feedback.genericError"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    locale,
    PORTFOLIO_ERROR_CODES.UNAUTHORIZED,
    tPort("feedback.unauthorized"),
  );
  if (!auth.ok) {
    return auth.result;
  }
  const user = auth.user;

  const rawTitle = String(formData.get("title") ?? "");
  const rawDescription = formData.get("description");
  const rawPublished = formData.get("is_published");
  const isPublished =
    rawPublished === "true" ||
    rawPublished === "1" ||
    rawPublished === "on";

  const schema = createPortfolioFormSchema(validationMessages);
  const parsed = schema.safeParse({
    title: rawTitle,
    description: rawDescription ? String(rawDescription) : null,
    is_published: isPublished,
  });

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
        code: PORTFOLIO_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? tPort("feedback.genericError"),
        fieldErrors,
      },
    };
  }

  const imageEntry = formData.get("image");
  const existingImageUrl = formData.get("image_url");

  let imageUrl: string | null = null;
  const supabase = await createSupabaseServerClient();

  // 1. Get authenticated user's provider profile
  const { data: provider, error: providerError } = await supabase
    .from("provider_profiles")
    .select("id, slug, user_id")
    .eq("user_id", user.id)
    .maybeSingle<Pick<ProviderProfileRow, "id" | "slug" | "user_id">>();

  if (providerError || !provider) {
    return {
      success: false,
      error: {
        code: PORTFOLIO_ERROR_CODES.PROVIDER_REQUIRED,
        message: tPort("feedback.unauthorized"),
      },
    };
  }

  let uploadedStoragePath: string | null = null;

  // 2. Upload image if provided as File, or strictly validate existing storage URL
  if (imageEntry instanceof File && imageEntry.size > 0) {
    const uploadRes = await uploadPortfolioImage(
      supabase,
      user.id,
      imageEntry,
      validationMessages,
      tPort("feedback.genericError"),
    );
    if (!uploadRes.ok) {
      return {
        success: false,
        error: {
          code: uploadRes.code,
          message: uploadRes.message,
        },
      };
    }
    imageUrl = uploadRes.publicUrl;
    uploadedStoragePath = uploadRes.storagePath;
  } else if (
    typeof existingImageUrl === "string" &&
    existingImageUrl.trim().length > 0
  ) {
    const candidateUrl = existingImageUrl.trim();
    if (
      !isValidProjectStoragePublicUrl(
        candidateUrl,
        PORTFOLIO_STORAGE_BUCKET,
        `${user.id}/`,
      )
    ) {
      return {
        success: false,
        error: {
          code: PORTFOLIO_ERROR_CODES.IMAGE_INVALID_TYPE,
          message: validationMessages.portfolioImageInvalidType,
          fieldErrors: {
            image: [validationMessages.portfolioImageInvalidType],
          },
        },
      };
    }
    imageUrl = candidateUrl;
  }

  if (!imageUrl) {
    return {
      success: false,
      error: {
        code: PORTFOLIO_ERROR_CODES.IMAGE_REQUIRED,
        message: validationMessages.portfolioImageRequired,
        fieldErrors: {
          image: [validationMessages.portfolioImageRequired],
        },
      },
    };
  }

  // 3. Insert record into `public.portfolio_items`
  try {
    const { data: createdItem, error: insertError } = await getPortfolioTable(
      supabase,
    )
      .insert({
        provider_id: provider.id,
        title: parsed.data.title,
        description: parsed.data.description,
        image_url: imageUrl,
        is_published: parsed.data.is_published,
      })
      .select("*")
      .single();

    if (insertError || !createdItem) {
      await safeRemoveStoragePaths(supabase, PORTFOLIO_STORAGE_BUCKET, [
        uploadedStoragePath,
      ]);
      return {
        success: false,
        error: {
          code: PORTFOLIO_ERROR_CODES.SAVE_FAILED,
          message: tPort("feedback.genericError"),
        },
      };
    }

    revalidatePortfolioRoutes(provider.slug);

    return {
      success: true,
      data: createdItem,
    };
  } catch {
    await safeRemoveStoragePaths(supabase, PORTFOLIO_STORAGE_BUCKET, [
      uploadedStoragePath,
    ]);
    return {
      success: false,
      error: {
        code: PORTFOLIO_ERROR_CODES.SAVE_FAILED,
        message: tPort("feedback.genericError"),
      },
    };
  }
}

/**
 * Server Action: Update an existing Portfolio Item.
 */
export async function updatePortfolioItemAction(
  id: string,
  formData: FormData,
  localeInput?: Locale,
): Promise<ActionResult<PortfolioItem>> {
  const locale = resolveSafeLocale(localeInput);
  const [tPort, validationMessages] = await Promise.all([
    getTranslations({ locale, namespace: "Portfolio" }),
    getServerPortfolioValidationMessages(locale),
  ]);

  if (isLaravelProviderAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: PORTFOLIO_ERROR_CODES.UNAUTHORIZED,
          message: tPort("feedback.unauthorized"),
        },
      };
    }

    const forward = new FormData();
    if (formData.has("title")) {
      forward.set("title", String(formData.get("title") ?? ""));
    }
    if (formData.has("description")) {
      forward.set("description", String(formData.get("description") ?? ""));
    }
    const rawPublished = formData.get("is_published") ?? formData.get("isPublished");
    if (rawPublished !== null) {
      const isPub =
        rawPublished === "true" || rawPublished === "1" || rawPublished === "on";
      forward.set("isPublished", isPub ? "true" : "false");
    }
    const imageEntry = formData.get("image");
    if (imageEntry instanceof File && imageEntry.size > 0) {
      forward.set("image", imageEntry);
    }

    const res = await laravelFetch<{
      item: LaravelPortfolioItemDto;
      providerSlug?: string | null;
    }>(`/api/v1/provider/portfolio/${encodeURIComponent(id.trim())}`, {
      method: "POST",
      bearerToken: token,
      locale,
      body: forward,
    });

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code,
          message: res.error.message || tPort("feedback.genericError"),
        },
      };
    }

    revalidatePortfolioRoutes(res.data.providerSlug ?? undefined);
    return { success: true, data: mapLaravelPortfolioItem(res.data.item) };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: PORTFOLIO_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tPort("feedback.genericError"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    locale,
    PORTFOLIO_ERROR_CODES.UNAUTHORIZED,
    tPort("feedback.unauthorized"),
  );
  if (!auth.ok) {
    return auth.result;
  }
  const user = auth.user;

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
        code: PORTFOLIO_ERROR_CODES.PROVIDER_REQUIRED,
        message: tPort("feedback.unauthorized"),
      },
    };
  }

  // Verify item exists and belongs to this provider
  const { data: existingItem, error: findError } = await getPortfolioTable(
    supabase,
  )
    .select("*")
    .eq("id", id)
    .eq("provider_id", provider.id)
    .maybeSingle();

  if (findError || !existingItem) {
    return {
      success: false,
      error: {
        code: PORTFOLIO_ERROR_CODES.NOT_FOUND,
        message: tPort("feedback.notFound"),
      },
    };
  }

  const rawTitle = String(formData.get("title") ?? existingItem.title);
  const rawDescription = formData.get("description");
  const rawPublished = formData.get("is_published");

  const isPublished =
    rawPublished !== null && rawPublished !== undefined
      ? rawPublished === "true" ||
        rawPublished === "1" ||
        rawPublished === "on"
      : existingItem.is_published;

  const schema = createPortfolioFormSchema(validationMessages);
  const parsed = schema.safeParse({
    title: rawTitle,
    description:
      rawDescription !== null && rawDescription !== undefined
        ? String(rawDescription)
        : existingItem.description,
    is_published: isPublished,
  });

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
        code: PORTFOLIO_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? tPort("feedback.genericError"),
        fieldErrors,
      },
    };
  }

  let finalImageUrl = existingItem.image_url;
  let uploadedStoragePath: string | null = null;
  const imageEntry = formData.get("image");

  if (imageEntry instanceof File && imageEntry.size > 0) {
    const uploadRes = await uploadPortfolioImage(
      supabase,
      user.id,
      imageEntry,
      validationMessages,
      tPort("feedback.genericError"),
    );
    if (!uploadRes.ok) {
      return {
        success: false,
        error: {
          code: uploadRes.code,
          message: uploadRes.message,
        },
      };
    }
    finalImageUrl = uploadRes.publicUrl;
    uploadedStoragePath = uploadRes.storagePath;
  }

  try {
    const { data: updatedItem, error: updateError } = await getPortfolioTable(
      supabase,
    )
      .update({
        title: parsed.data.title,
        description: parsed.data.description,
        image_url: finalImageUrl,
        is_published: parsed.data.is_published,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .eq("provider_id", provider.id)
      .select("*")
      .single();

    if (updateError || !updatedItem) {
      await safeRemoveStoragePaths(supabase, PORTFOLIO_STORAGE_BUCKET, [
        uploadedStoragePath,
      ]);
      return {
        success: false,
        error: {
          code: PORTFOLIO_ERROR_CODES.SAVE_FAILED,
          message: tPort("feedback.genericError"),
        },
      };
    }

    // DB update succeeded — now safely remove the replaced image from storage
    if (uploadedStoragePath) {
      const oldPath = extractPortfolioStoragePath(existingItem.image_url);
      if (
        oldPath &&
        oldPath.startsWith(`${user.id}/`) &&
        oldPath !== uploadedStoragePath
      ) {
        await safeRemoveStoragePaths(supabase, PORTFOLIO_STORAGE_BUCKET, [
          oldPath,
        ]);
      }
    }

    revalidatePortfolioRoutes(provider.slug);

    return {
      success: true,
      data: updatedItem,
    };
  } catch {
    await safeRemoveStoragePaths(supabase, PORTFOLIO_STORAGE_BUCKET, [
      uploadedStoragePath,
    ]);
    return {
      success: false,
      error: {
        code: PORTFOLIO_ERROR_CODES.SAVE_FAILED,
        message: tPort("feedback.genericError"),
      },
    };
  }
}

/**
 * Server Action: Delete a Portfolio Item.
 */
export async function deletePortfolioItemAction(
  id: string,
  localeInput?: Locale,
): Promise<ActionResult<void>> {
  const locale = resolveSafeLocale(localeInput);
  const tPort = await getTranslations({ locale, namespace: "Portfolio" });

  if (isLaravelProviderAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: PORTFOLIO_ERROR_CODES.UNAUTHORIZED,
          message: tPort("feedback.unauthorized"),
        },
      };
    }

    const res = await laravelFetch<{
      deletedId: string;
      providerSlug?: string | null;
    }>(`/api/v1/provider/portfolio/${encodeURIComponent(id.trim())}`, {
      method: "DELETE",
      bearerToken: token,
      locale,
    });

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code,
          message: res.error.message || tPort("feedback.genericError"),
        },
      };
    }

    revalidatePortfolioRoutes(res.data.providerSlug ?? undefined);
    return { success: true, data: undefined };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: PORTFOLIO_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tPort("feedback.genericError"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    locale,
    PORTFOLIO_ERROR_CODES.UNAUTHORIZED,
    tPort("feedback.unauthorized"),
  );
  if (!auth.ok) {
    return auth.result;
  }
  const user = auth.user;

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
        code: PORTFOLIO_ERROR_CODES.PROVIDER_REQUIRED,
        message: tPort("feedback.unauthorized"),
      },
    };
  }

  // 1. Get existing item to extract image URL for cleanup
  const { data: itemToDelete } = await getPortfolioTable(supabase)
    .select("id, image_url")
    .eq("id", id)
    .eq("provider_id", provider.id)
    .maybeSingle();

  if (!itemToDelete) {
    return {
      success: false,
      error: {
        code: PORTFOLIO_ERROR_CODES.NOT_FOUND,
        message: tPort("feedback.notFound"),
      },
    };
  }

  // 2. Delete database row
  const { error: deleteError } = await getPortfolioTable(supabase)
    .delete()
    .eq("id", id)
    .eq("provider_id", provider.id);

  if (deleteError) {
    return {
      success: false,
      error: {
        code: PORTFOLIO_ERROR_CODES.DELETE_FAILED,
        message: tPort("feedback.genericError"),
      },
    };
  }

  // 3. Remove storage object if stored in our portfolio bucket
  const storagePath = extractPortfolioStoragePath(itemToDelete.image_url);
  if (storagePath && storagePath.startsWith(`${user.id}/`)) {
    await safeRemoveStoragePaths(supabase, PORTFOLIO_STORAGE_BUCKET, [
      storagePath,
    ]);
  }

  revalidatePortfolioRoutes(provider.slug);

  return {
    success: true,
    data: undefined,
  };
}

/**
 * Server Action: Toggle Portfolio Item Published Status.
 */
export async function togglePortfolioItemPublishAction(
  id: string,
  isPublished: boolean,
  localeInput?: Locale,
): Promise<ActionResult<PortfolioItem>> {
  const locale = resolveSafeLocale(localeInput);
  const tPort = await getTranslations({ locale, namespace: "Portfolio" });

  if (isLaravelProviderAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: PORTFOLIO_ERROR_CODES.UNAUTHORIZED,
          message: tPort("feedback.unauthorized"),
        },
      };
    }

    const res = await laravelFetch<{
      item: LaravelPortfolioItemDto;
      providerSlug?: string | null;
    }>(`/api/v1/provider/portfolio/${encodeURIComponent(id.trim())}`, {
      method: "PATCH",
      bearerToken: token,
      locale,
      body: { isPublished: Boolean(isPublished) },
    });

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code,
          message: res.error.message || tPort("feedback.genericError"),
        },
      };
    }

    revalidatePortfolioRoutes(res.data.providerSlug ?? undefined);
    return { success: true, data: mapLaravelPortfolioItem(res.data.item) };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: PORTFOLIO_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tPort("feedback.genericError"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    locale,
    PORTFOLIO_ERROR_CODES.UNAUTHORIZED,
    tPort("feedback.unauthorized"),
  );
  if (!auth.ok) {
    return auth.result;
  }
  const user = auth.user;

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
        code: PORTFOLIO_ERROR_CODES.PROVIDER_REQUIRED,
        message: tPort("feedback.unauthorized"),
      },
    };
  }

  const { data: updatedItem, error } = await getPortfolioTable(supabase)
    .update({
      is_published: isPublished,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("provider_id", provider.id)
    .select("*")
    .single();

  if (error || !updatedItem) {
    return {
      success: false,
      error: {
        code: PORTFOLIO_ERROR_CODES.SAVE_FAILED,
        message: tPort("feedback.genericError"),
      },
    };
  }

  revalidatePortfolioRoutes(provider.slug);

  return {
    success: true,
    data: updatedItem,
  };
}
