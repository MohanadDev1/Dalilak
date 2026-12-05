import { ROUTES } from "./index";

export interface ProviderEnrollmentContext {
  isAuthenticated: boolean;
  hasProviderProfile: boolean;
  isProviderPublished?: boolean;
}

export type ProviderEnrollmentCtaVariant =
  | "guest_register"
  | "activate_profile"
  | "continue_setup"
  | "manage_workspace";

export interface ProviderEnrollmentTarget {
  href: string;
  variant: ProviderEnrollmentCtaVariant;
}

/**
 * Single authoritative resolver for provider enrollment CTA destinations
 * across the homepage, footer, and public discovery pages.
 *
 * - Guest: `/register?next=%2Fworkspace%2Fprofile` (register and land directly on provider activation)
 * - Authenticated without provider profile: `/workspace/profile`
 * - Authenticated with unpublished draft profile: `/workspace/profile`
 * - Authenticated with published provider profile: `/provider/dashboard`
 */
export function resolveProviderEnrollmentTarget({
  isAuthenticated,
  hasProviderProfile,
  isProviderPublished = false,
}: ProviderEnrollmentContext): ProviderEnrollmentTarget {
  if (!isAuthenticated) {
    return {
      href: `${ROUTES.auth.register}?next=${encodeURIComponent(ROUTES.provider.profile)}`,
      variant: "guest_register",
    };
  }

  if (!hasProviderProfile) {
    return {
      href: ROUTES.provider.profile,
      variant: "activate_profile",
    };
  }

  if (!isProviderPublished) {
    return {
      href: ROUTES.provider.profile,
      variant: "continue_setup",
    };
  }

  return {
    href: ROUTES.provider.dashboard,
    variant: "manage_workspace",
  };
}
