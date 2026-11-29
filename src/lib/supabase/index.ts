export { createSupabaseBrowserClient } from "./browser";
export {
  createSupabasePublicClient,
  createSupabaseServerClient,
} from "./server";
export { resolveCityLocationId } from "./resolve-city-location";
export {
  buildUuidStoragePath,
  extractProjectStorageObjectPath,
  isValidProjectStoragePublicUrl,
  safeRemoveStoragePaths,
} from "./storage-utils";
export {
  extractLocaleAndPath,
  isGuestOnlyAuthRoutePath,
  isProtectedRoutePath,
  resolveAuthRedirectReason,
  sanitizeRedirectPath,
  updateSessionAndEnforceAuth,
  type AuthRedirectReason,
} from "./middleware";
