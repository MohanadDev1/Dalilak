import { z } from "zod";

import type { PublicProviderProfileViewModel } from "@/features/providers/types";
import { ROUTES } from "@/lib/constants";
import { sanitizeRedirectPath } from "@/lib/supabase/middleware";
import {
  FAVORITES_DEFAULT_PAGE_SIZE,
  FAVORITES_MAX_BATCH_IDS,
  FAVORITES_MAX_PAGE_SIZE,
} from "./constants";
import type { UserFavoriteProviderItem } from "./types";

const UUID_SCHEMA = z.string().uuid("INVALID_PROVIDER_ID");

export const providerFavoriteMutationSchema = z.object({
  providerId: UUID_SCHEMA,
});

export const batchFavoriteProviderIdsSchema = z
  .array(UUID_SCHEMA)
  .max(FAVORITES_MAX_BATCH_IDS);

export const userFavoritesPageParamsSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce
    .number()
    .int()
    .min(1)
    .max(FAVORITES_MAX_PAGE_SIZE)
    .default(FAVORITES_DEFAULT_PAGE_SIZE),
});

/**
 * Deduplicates and validates an array of candidate provider IDs for batched
 * favorite lookups (preventing invalid UUID errors and bounding batch size).
 */
export function normalizeBatchProviderIds(
  providerIds: readonly string[],
): string[] {
  const unique: string[] = [];
  const seen = new Set<string>();

  for (const raw of providerIds) {
    if (unique.length >= FAVORITES_MAX_BATCH_IDS) break;
    const trimmed = typeof raw === "string" ? raw.trim() : "";
    if (!trimmed || seen.has(trimmed)) continue;
    if (UUID_SCHEMA.safeParse(trimmed).success) {
      seen.add(trimmed);
      unique.push(trimmed);
    }
  }

  return unique;
}

/**
 * Builds a safe, Open-Redirect-proof login URL for guests clicking a favorite
 * button, preserving their current internal path + query parameters so they
 * return directly to the original page after signing in.
 */
export function buildFavoriteLoginRedirectHref(
  currentPathWithSearch: string | null | undefined,
): string {
  const safeNext = sanitizeRedirectPath(
    currentPathWithSearch,
    ROUTES.providers,
  );
  const params = new URLSearchParams({
    reason: "favorite_provider",
    next: safeNext,
  });
  return `${ROUTES.auth.login}?${params.toString()}`;
}

/**
 * Reconciles a user's paginated `provider_favorites` rows with the publicly
 * eligible provider map while:
 *  - preserving chronological `savedAt DESC` order,
 *  - never leaking private fields for unpublished/suspended providers,
 *  - never dropping other valid favorites if one provider became unavailable.
 */
export function reconcileFavoriteItems(
  favoriteRows: ReadonlyArray<{ provider_id: string; created_at: string }>,
  publicProvidersById: ReadonlyMap<string, PublicProviderProfileViewModel>,
): UserFavoriteProviderItem[] {
  return favoriteRows.map((row) => {
    const provider = publicProvidersById.get(row.provider_id);
    if (provider && provider.isPublished) {
      return {
        kind: "available",
        providerId: row.provider_id,
        savedAt: row.created_at,
        provider,
      };
    }

    return {
      kind: "unavailable",
      providerId: row.provider_id,
      savedAt: row.created_at,
    };
  });
}
