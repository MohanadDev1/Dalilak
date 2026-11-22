export { createSupabaseBrowserClient } from "./browser";
export { createSupabaseServerClient } from "./server";
export {
  extractLocaleAndPath,
  isGuestOnlyAuthRoutePath,
  isProtectedRoutePath,
  sanitizeRedirectPath,
  updateSessionAndEnforceAuth,
} from "./middleware";
