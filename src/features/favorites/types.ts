import type { PublicProviderProfileViewModel } from "@/features/providers/types";

/**
 * Provider Favorites Domain View Models (WP-03).
 */

export interface FavoriteBatchContext {
  isAuthenticated: boolean;
  currentUserId: string | null;
  ownProviderId: string | null;
  favoriteIds: string[];
}

export interface AvailableFavoriteProviderItem {
  kind: "available";
  providerId: string;
  savedAt: string;
  provider: PublicProviderProfileViewModel;
}

/**
 * Privacy-preserving placeholder when a previously favorited provider becomes
 * unpublished or suspended. Intentionally exposes ZERO private provider fields.
 */
export interface UnavailableFavoriteProviderItem {
  kind: "unavailable";
  providerId: string;
  savedAt: string;
}

export type UserFavoriteProviderItem =
  | AvailableFavoriteProviderItem
  | UnavailableFavoriteProviderItem;

export interface UserFavoritesPageData {
  items: UserFavoriteProviderItem[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
  isSchemaUnavailable: boolean;
}

export interface FavoriteMutationResult {
  providerId: string;
  isFavorited: boolean;
}
