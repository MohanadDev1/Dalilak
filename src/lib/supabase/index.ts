export { createSupabaseBrowserClient } from "./browser";
export { createSupabaseServerClient } from "./server";
export {
  extractLocaleAndPath,
  isGuestOnlyAuthRoutePath,
  isProtectedRoutePath,
  resolveAuthRedirectReason,
  sanitizeRedirectPath,
  updateSessionAndEnforceAuth,
  type AuthRedirectReason,
} from "./middleware";
