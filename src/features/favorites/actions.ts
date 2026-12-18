"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import { resolveActiveMutationUser } from "@/features/authentication/queries";
import { DEFAULT_LOCALE } from "@/lib/constants";
import {
  isLaravelAuthAdapterEnabled,
  isLaravelCatalogAdapterEnabled,
  isSupabaseConfigured,
} from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
import { checkRateLimit } from "@/lib/security/rate-limit";
import {
  createSupabasePublicClient,
  createSupabaseServerClient,
} from "@/lib/supabase/server";
import type { ActionResult, Locale } from "@/types";
import {
  FAVORITE_ERROR_CODES,
  FAVORITES_RATE_LIMITS,
} from "./constants";
import { getUserProviderFavorites } from "./queries";
import { providerFavoriteMutationSchema } from "./schemas";
import type { FavoriteMutationResult, UserFavoritesPageData } from "./types";

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

function isMissingFavoritesTableError(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    Boolean(
      error.message?.includes("provider_favorites") &&
        (error.message.includes("does not exist") ||
          error.message.includes("schema cache")),
    )
  );
}

function revalidateFavoritesRoutes(): void {
  revalidatePath("/ar/customer/favorites");
  revalidatePath("/en/customer/favorites");
}

/**
 * Explicitly and idempotently adds a published, active service provider to the
 * authenticated active user's personal favorites list.
 *
 * Security guarantees:
 * - Never uses `service_role`; writes strictly via session-bound RLS client.
 * - Derives `user_id` exclusively from server auth (`user.id`), never client input.
 * - Blocks guests, suspended accounts, self-favoriting, and unpublished/suspended providers.
 * - Idempotent via `ON CONFLICT (user_id, provider_id) DO NOTHING` (no duplicate rows
 *   and no blind toggle race conditions on concurrent clicks or retries).
 */
export async function addProviderFavoriteAction(
  providerId: string,
  locale: Locale = DEFAULT_LOCALE,
): Promise<ActionResult<FavoriteMutationResult>> {
  const safeLocale = resolveSafeLocale(locale);
  const tFav = await getTranslations({
    locale: safeLocale,
    namespace: "Favorites",
  });

  if (isLaravelCatalogAdapterEnabled() || isLaravelAuthAdapterEnabled()) {
    const parsed = providerFavoriteMutationSchema.safeParse({ providerId });
    if (!parsed.success) {
      return {
        success: false,
        error: {
          code: FAVORITE_ERROR_CODES.VALIDATION_ERROR,
          message: tFav("feedback.invalidProvider"),
        },
      };
    }

    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: FAVORITE_ERROR_CODES.UNAUTHENTICATED,
          message: tFav("feedback.unauthenticated"),
        },
      };
    }

    const res = await laravelFetch<FavoriteMutationResult>(
      `/api/v1/favorites/providers/${encodeURIComponent(parsed.data.providerId)}`,
      {
        method: "PUT",
        locale: safeLocale,
        bearerToken: token,
      },
    );

    if (res.ok) {
      revalidateFavoritesRoutes();
      return { success: true, data: res.data };
    }

    const upstreamCode = res.error.code;
    if (res.status === 401 || res.status === 403) {
      return {
        success: false,
        error: {
          code: FAVORITE_ERROR_CODES.UNAUTHENTICATED,
          message: tFav("feedback.unauthenticated"),
        },
      };
    }
    if (res.status === 429 || upstreamCode === "RATE_LIMITED") {
      return {
        success: false,
        error: {
          code: FAVORITE_ERROR_CODES.RATE_LIMITED,
          message: tFav("feedback.rateLimited"),
        },
      };
    }
    if (upstreamCode === FAVORITE_ERROR_CODES.SELF_FAVORITE_NOT_ALLOWED) {
      return {
        success: false,
        error: {
          code: FAVORITE_ERROR_CODES.SELF_FAVORITE_NOT_ALLOWED,
          message: tFav("feedback.selfFavoriteNotAllowed"),
        },
      };
    }
    if (
      upstreamCode === FAVORITE_ERROR_CODES.PROVIDER_UNAVAILABLE ||
      res.status === 404
    ) {
      return {
        success: false,
        error: {
          code: FAVORITE_ERROR_CODES.PROVIDER_UNAVAILABLE,
          message: tFav("feedback.providerUnavailable"),
        },
      };
    }
    if (upstreamCode === FAVORITE_ERROR_CODES.FAVORITES_LIMIT_REACHED) {
      return {
        success: false,
        error: {
          code: FAVORITE_ERROR_CODES.FAVORITES_LIMIT_REACHED,
          message: tFav("feedback.limitReached"),
        },
      };
    }

    return {
      success: false,
      error: {
        code: FAVORITE_ERROR_CODES.INTERNAL_ERROR,
        message: tFav("feedback.saveFailed"),
      },
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: FAVORITE_ERROR_CODES.SCHEMA_UNAVAILABLE,
        message: tFav("feedback.unavailable"),
      },
    };
  }

  const parsed = providerFavoriteMutationSchema.safeParse({ providerId });
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: FAVORITE_ERROR_CODES.VALIDATION_ERROR,
        message: tFav("feedback.invalidProvider"),
      },
    };
  }

  const activeUser = await resolveActiveMutationUser(
    safeLocale,
    FAVORITE_ERROR_CODES.UNAUTHENTICATED,
    tFav("feedback.unauthenticated"),
  );
  if (!activeUser.ok) {
    return activeUser.result;
  }

  const userId = activeUser.user.id;
  const targetProviderId = parsed.data.providerId;

  const [burstLimit, minuteLimit] = await Promise.all([
    checkRateLimit({
      key: `fav:burst:u:${userId}`,
      limit: FAVORITES_RATE_LIMITS.userBurst.limit,
      windowSeconds: FAVORITES_RATE_LIMITS.userBurst.windowSeconds,
    }),
    checkRateLimit({
      key: `fav:min:u:${userId}`,
      limit: FAVORITES_RATE_LIMITS.userPerMinute.limit,
      windowSeconds: FAVORITES_RATE_LIMITS.userPerMinute.windowSeconds,
    }),
  ]);

  if (!burstLimit.allowed || !minuteLimit.allowed) {
    return {
      success: false,
      error: {
        code: FAVORITE_ERROR_CODES.RATE_LIMITED,
        message: tFav("feedback.rateLimited"),
      },
    };
  }

  try {
    // Verify public eligibility & block self-favoriting clearly before insert
    // (PostgreSQL RLS enforces the exact same rule authoritatively at DB level)
    const publicSupabase = createSupabasePublicClient();
    const { data: targetProvider } = await publicSupabase
      .from("provider_profiles")
      .select("id, user_id, is_published")
      .eq("id", targetProviderId)
      .eq("is_published", true)
      .maybeSingle<{ id: string; user_id: string; is_published: boolean }>();

    if (!targetProvider) {
      return {
        success: false,
        error: {
          code: FAVORITE_ERROR_CODES.PROVIDER_UNAVAILABLE,
          message: tFav("feedback.providerUnavailable"),
        },
      };
    }

    if (targetProvider.user_id === userId) {
      return {
        success: false,
        error: {
          code: FAVORITE_ERROR_CODES.SELF_FAVORITE_NOT_ALLOWED,
          message: tFav("feedback.selfFavoriteNotAllowed"),
        },
      };
    }

    const sessionSupabase = await createSupabaseServerClient();
    const { error } = await sessionSupabase
      .from("provider_favorites")
      .upsert(
        {
          user_id: userId,
          provider_id: targetProviderId,
        },
        {
          onConflict: "user_id,provider_id",
          ignoreDuplicates: true,
        },
      );

    if (error) {
      if (isMissingFavoritesTableError(error)) {
        return {
          success: false,
          error: {
            code: FAVORITE_ERROR_CODES.SCHEMA_UNAVAILABLE,
            message: tFav("feedback.unavailable"),
          },
        };
      }

      if (error.message?.includes("FAVORITES_LIMIT_REACHED")) {
        return {
          success: false,
          error: {
            code: FAVORITE_ERROR_CODES.FAVORITES_LIMIT_REACHED,
            message: tFav("feedback.limitReached"),
          },
        };
      }

      if (error.code === "42501") {
        return {
          success: false,
          error: {
            code: FAVORITE_ERROR_CODES.PROVIDER_UNAVAILABLE,
            message: tFav("feedback.providerUnavailable"),
          },
        };
      }

      return {
        success: false,
        error: {
          code: FAVORITE_ERROR_CODES.INTERNAL_ERROR,
          message: tFav("feedback.saveFailed"),
        },
      };
    }

    revalidateFavoritesRoutes();

    return {
      success: true,
      data: {
        providerId: targetProviderId,
        isFavorited: true,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: FAVORITE_ERROR_CODES.INTERNAL_ERROR,
        message: tFav("feedback.saveFailed"),
      },
    };
  }
}

/**
 * Explicitly and idempotently removes a provider from the authenticated active
 * user's personal favorites list (works cleanly even if the provider became
 * unpublished/suspended or was already removed).
 */
export async function removeProviderFavoriteAction(
  providerId: string,
  locale: Locale = DEFAULT_LOCALE,
): Promise<ActionResult<FavoriteMutationResult>> {
  const safeLocale = resolveSafeLocale(locale);
  const tFav = await getTranslations({
    locale: safeLocale,
    namespace: "Favorites",
  });

  if (isLaravelCatalogAdapterEnabled() || isLaravelAuthAdapterEnabled()) {
    const parsed = providerFavoriteMutationSchema.safeParse({ providerId });
    if (!parsed.success) {
      return {
        success: false,
        error: {
          code: FAVORITE_ERROR_CODES.VALIDATION_ERROR,
          message: tFav("feedback.invalidProvider"),
        },
      };
    }

    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: FAVORITE_ERROR_CODES.UNAUTHENTICATED,
          message: tFav("feedback.unauthenticated"),
        },
      };
    }

    const res = await laravelFetch<FavoriteMutationResult>(
      `/api/v1/favorites/providers/${encodeURIComponent(parsed.data.providerId)}`,
      {
        method: "DELETE",
        locale: safeLocale,
        bearerToken: token,
      },
    );

    if (res.ok) {
      revalidateFavoritesRoutes();
      return { success: true, data: res.data };
    }

    if (res.status === 401 || res.status === 403) {
      return {
        success: false,
        error: {
          code: FAVORITE_ERROR_CODES.UNAUTHENTICATED,
          message: tFav("feedback.unauthenticated"),
        },
      };
    }
    if (res.status === 429 || res.error.code === "RATE_LIMITED") {
      return {
        success: false,
        error: {
          code: FAVORITE_ERROR_CODES.RATE_LIMITED,
          message: tFav("feedback.rateLimited"),
        },
      };
    }

    return {
      success: false,
      error: {
        code: FAVORITE_ERROR_CODES.INTERNAL_ERROR,
        message: tFav("feedback.removeFailed"),
      },
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: FAVORITE_ERROR_CODES.SCHEMA_UNAVAILABLE,
        message: tFav("feedback.unavailable"),
      },
    };
  }

  const parsed = providerFavoriteMutationSchema.safeParse({ providerId });
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: FAVORITE_ERROR_CODES.VALIDATION_ERROR,
        message: tFav("feedback.invalidProvider"),
      },
    };
  }

  const activeUser = await resolveActiveMutationUser(
    safeLocale,
    FAVORITE_ERROR_CODES.UNAUTHENTICATED,
    tFav("feedback.unauthenticated"),
  );
  if (!activeUser.ok) {
    return activeUser.result;
  }

  const userId = activeUser.user.id;
  const targetProviderId = parsed.data.providerId;

  const [burstLimit, minuteLimit] = await Promise.all([
    checkRateLimit({
      key: `fav:burst:u:${userId}`,
      limit: FAVORITES_RATE_LIMITS.userBurst.limit,
      windowSeconds: FAVORITES_RATE_LIMITS.userBurst.windowSeconds,
    }),
    checkRateLimit({
      key: `fav:min:u:${userId}`,
      limit: FAVORITES_RATE_LIMITS.userPerMinute.limit,
      windowSeconds: FAVORITES_RATE_LIMITS.userPerMinute.windowSeconds,
    }),
  ]);

  if (!burstLimit.allowed || !minuteLimit.allowed) {
    return {
      success: false,
      error: {
        code: FAVORITE_ERROR_CODES.RATE_LIMITED,
        message: tFav("feedback.rateLimited"),
      },
    };
  }

  try {
    const sessionSupabase = await createSupabaseServerClient();
    const { error } = await sessionSupabase
      .from("provider_favorites")
      .delete()
      .eq("user_id", userId)
      .eq("provider_id", targetProviderId);

    if (error) {
      if (isMissingFavoritesTableError(error)) {
        return {
          success: false,
          error: {
            code: FAVORITE_ERROR_CODES.SCHEMA_UNAVAILABLE,
            message: tFav("feedback.unavailable"),
          },
        };
      }

      return {
        success: false,
        error: {
          code: FAVORITE_ERROR_CODES.INTERNAL_ERROR,
          message: tFav("feedback.removeFailed"),
        },
      };
    }

    revalidateFavoritesRoutes();

    return {
      success: true,
      data: {
        providerId: targetProviderId,
        isFavorited: false,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: FAVORITE_ERROR_CODES.INTERNAL_ERROR,
        message: tFav("feedback.removeFailed"),
      },
    };
  }
}

/**
 * Server Action wrapper to reload the authenticated user's favorites page.
 */
export async function getUserProviderFavoritesAction(
  params?: { page?: number; pageSize?: number },
  locale: Locale = DEFAULT_LOCALE,
): Promise<ActionResult<UserFavoritesPageData>> {
  const safeLocale = resolveSafeLocale(locale);
  const tFav = await getTranslations({
    locale: safeLocale,
    namespace: "Favorites",
  });

  const activeUser = await resolveActiveMutationUser(
    safeLocale,
    FAVORITE_ERROR_CODES.UNAUTHENTICATED,
    tFav("feedback.unauthenticated"),
  );
  if (!activeUser.ok) {
    return activeUser.result;
  }

  try {
    const data = await getUserProviderFavorites(params);
    return { success: true, data };
  } catch {
    return {
      success: false,
      error: {
        code: FAVORITE_ERROR_CODES.INTERNAL_ERROR,
        message: tFav("feedback.loadFailed"),
      },
    };
  }
}
