"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import { resolveActiveMutationUser } from "@/features/authentication";
import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import { isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { createSupabaseServerClient } from "@/lib/supabase";
import type { ActionResult, Locale, ProviderProfileRow } from "@/types";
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

// Helper to access `portfolio_items` table with PortfolioItem typing
// without conflicting with Database interface types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getPortfolioTable(supabase: any) {
  return supabase.from("portfolio_items");
}

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

async function getServerPortfolioValidationMessages(
  locale: Locale,
): Promise<PortfolioValidationMessages> {
  const [tVal, tPort] = await Promise.all([
    getTranslations({ locale, namespace: "Validation" }),
    getTranslations({ locale, namespace: "Portfolio" }),
  ]);

  return {
    required: tVal("required"),
    portfolioTitleRequired:
      tPort("titleLabel") + " - " + tVal("required"),
    portfolioTitleMinLength: tVal("minLength"),
    portfolioTitleMaxLength: tVal("maxLength"),
    portfolioDescMaxLength: tVal("maxLength"),
    portfolioImageRequired: tPort("imageLabel") + " - " + tVal("required"),
    portfolioImageInvalidType: tVal("avatarInvalidType"),
    portfolioImageTooLarge: tVal("avatarTooLarge"),
  };
}

function revalidatePortfolioRoutes(providerSlug?: string): void {
  revalidatePath("/ar/provider/portfolio");
  revalidatePath("/en/provider/portfolio");
  revalidatePath(`/ar${ROUTES.provider.root}`);
  revalidatePath(`/en${ROUTES.provider.root}`);
  if (providerSlug) {
    revalidatePath(`/ar${ROUTES.providers}/${providerSlug}`);
    revalidatePath(`/en${ROUTES.providers}/${providerSlug}`);
  }
}

/**
 * Extracts storage relative path from a Supabase Storage public URL.
 */
function extractPortfolioStoragePath(imageUrl: string): string | null {
  try {
    const bucketMarker = `/${PORTFOLIO_STORAGE_BUCKET}/`;
    const markerIndex = imageUrl.indexOf(bucketMarker);
    if (markerIndex === -1) {
      return null;
    }
    const pathPart = imageUrl.substring(markerIndex + bucketMarker.length);
    const cleanPath = pathPart.split("?")[0];
    return cleanPath ? decodeURIComponent(cleanPath) : null;
  } catch {
    return null;
  }
}

/**
 * Uploads an image file to the `portfolio` storage bucket securely.
 */
async function uploadPortfolioImage(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  userId: string,
  file: File,
  messages: PortfolioValidationMessages,
): Promise<
  | { ok: true; publicUrl: string }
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

  const ext =
    isAllowedPortfolioImageMimeType(file.type)
      ? PORTFOLIO_IMAGE_MIME_TO_EXT[file.type]
      : "jpg";
  const uniqueId = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  const storagePath = `${userId}/${uniqueId}.${ext}`;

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
      message: uploadError.message,
    };
  }

  const { data: publicUrlData } = supabase.storage
    .from(PORTFOLIO_STORAGE_BUCKET)
    .getPublicUrl(storagePath);

  return {
    ok: true,
    publicUrl: publicUrlData.publicUrl,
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

  // 2. Upload image if provided as File
  if (imageEntry instanceof File && imageEntry.size > 0) {
    const uploadRes = await uploadPortfolioImage(
      supabase,
      user.id,
      imageEntry,
      validationMessages,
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
  } else if (typeof existingImageUrl === "string" && existingImageUrl.trim().length > 0) {
    imageUrl = existingImageUrl.trim();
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
    return {
      success: false,
      error: {
        code: PORTFOLIO_ERROR_CODES.SAVE_FAILED,
        message: insertError?.message ?? tPort("feedback.genericError"),
      },
    };
  }

  revalidatePortfolioRoutes(provider.slug);

  return {
    success: true,
    data: createdItem,
  };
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
  const imageEntry = formData.get("image");

  if (imageEntry instanceof File && imageEntry.size > 0) {
    const uploadRes = await uploadPortfolioImage(
      supabase,
      user.id,
      imageEntry,
      validationMessages,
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

    // Remove old image from storage if stored in portfolio bucket
    const oldPath = extractPortfolioStoragePath(existingItem.image_url);
    if (oldPath && oldPath.startsWith(`${user.id}/`)) {
      void supabase.storage.from(PORTFOLIO_STORAGE_BUCKET).remove([oldPath]);
    }
  }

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
    return {
      success: false,
      error: {
        code: PORTFOLIO_ERROR_CODES.SAVE_FAILED,
        message: updateError?.message ?? tPort("feedback.genericError"),
      },
    };
  }

  revalidatePortfolioRoutes(provider.slug);

  return {
    success: true,
    data: updatedItem,
  };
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
        message: deleteError.message,
      },
    };
  }

  // 3. Remove storage object if stored in our portfolio bucket
  const storagePath = extractPortfolioStoragePath(itemToDelete.image_url);
  if (storagePath && storagePath.startsWith(`${user.id}/`)) {
    void supabase.storage.from(PORTFOLIO_STORAGE_BUCKET).remove([storagePath]);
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
        message: error?.message ?? tPort("feedback.genericError"),
      },
    };
  }

  revalidatePortfolioRoutes(provider.slug);

  return {
    success: true,
    data: updatedItem,
  };
}

/**
 * Helper to fetch portfolio items for a provider.
 */
export async function getProviderPortfolioItems(
  providerId: string,
  isOwner = false,
): Promise<PortfolioItem[]> {
  try {
    const supabase = await createSupabaseServerClient();
    const query = getPortfolioTable(supabase)
      .select("*")
      .eq("provider_id", providerId);

    if (!isOwner) {
      query.eq("is_published", true);
    }

    const { data } = await query.order("created_at", { ascending: false });

    return (data as PortfolioItem[]) ?? [];
  } catch {
    return [];
  }
}
