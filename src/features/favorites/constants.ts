/**
 * Provider Favorites Constants & Limits (WP-03).
 *
 * Scoped strictly to authenticated users saving published service providers.
 */

export const FAVORITES_DEFAULT_PAGE_SIZE = 12;
export const FAVORITES_MAX_PAGE_SIZE = 24;
export const FAVORITES_MAX_BATCH_IDS = 60;
export const FAVORITES_MAX_PER_USER = 500;

export const FAVORITES_RATE_LIMITS = {
  /** Short burst guard per authenticated user */
  userBurst: { limit: 15, windowSeconds: 10 },
  /** Sustained mutation guard per authenticated user */
  userPerMinute: { limit: 60, windowSeconds: 60 },
} as const;

export const FAVORITE_ERROR_CODES = {
  UNAUTHENTICATED: "UNAUTHENTICATED",
  ACCOUNT_SUSPENDED: "ACCOUNT_SUSPENDED",
  VALIDATION_ERROR: "VALIDATION_ERROR",
  SELF_FAVORITE_NOT_ALLOWED: "SELF_FAVORITE_NOT_ALLOWED",
  PROVIDER_UNAVAILABLE: "PROVIDER_UNAVAILABLE",
  FAVORITES_LIMIT_REACHED: "FAVORITES_LIMIT_REACHED",
  RATE_LIMITED: "RATE_LIMITED",
  SCHEMA_UNAVAILABLE: "SCHEMA_UNAVAILABLE",
  INTERNAL_ERROR: "INTERNAL_ERROR",
} as const;

export type FavoriteErrorCode =
  (typeof FAVORITE_ERROR_CODES)[keyof typeof FAVORITE_ERROR_CODES];
