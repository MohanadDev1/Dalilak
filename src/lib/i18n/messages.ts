import type { AbstractIntlMessages } from "next-intl";

/**
 * Minimal globally shared translation namespaces needed on every localized
 * route (root layout, navigation shell, progress bar, error/not-found fallbacks,
 * and pagination controls).
 */
export const BASE_CLIENT_NAMESPACES = [
  "Common",
  "Navigation",
  "Errors",
  "Pagination",
  "Favorites",
] as const;

export const AUTH_ROUTE_NAMESPACES = [
  ...BASE_CLIENT_NAMESPACES,
  "Authentication",
  "Validation",
] as const;

export const CUSTOMER_ROUTE_NAMESPACES = [
  ...BASE_CLIENT_NAMESPACES,
  "Ai",
  "Authentication",
  "Notifications",
  "CustomerDashboard",
  "Dashboard",
  "Requests",
  "Payments",
  "Reviews",
  "ContactActions",
  "UserProfile",
  "Profile",
  "Validation",
  "Services",
  "ProviderProfile",
  "IdentityVerification",
  "SafetyReports",
  "TrustCenter",
] as const;

export const PROVIDER_ROUTE_NAMESPACES = [
  ...BASE_CLIENT_NAMESPACES,
  "Ai",
  "Authentication",
  "Notifications",
  "ProviderDashboard",
  "Dashboard",
  "ProviderProfile",
  "IdentityVerification",
  "Services",
  "Categories",
  "Portfolio",
  "Requests",
  "Payments",
  "Reviews",
  "ContactActions",
  "UserProfile",
  "Profile",
  "Validation",
] as const;

export const ADMIN_ROUTE_NAMESPACES = [
  ...BASE_CLIENT_NAMESPACES,
  "Authentication",
  "Notifications",
  "Admin",
  "AdminCategories",
  "AdminProviders",
  "AdminIdentity",
  "AdminServices",
  "AdminRequests",
  "AdminDisputes",
  "AdminTrust",
  "AdminPayments",
  "AdminReviews",
  "AdminRoles",
  "AdminUsers",
  "AdminAuditLogs",
  "AdminLocations",
  "AdminAnnouncements",
  "AdminSettings",
  "Dashboard",
  "Validation",
  "ProviderProfile",
  "UserProfile",
  "SafetyReports",
  "TrustCenter",
] as const;

/**
 * Picks only the requested top-level translation namespaces from the full
 * message dictionary so Server Components do not serialize unused namespaces
 * (e.g. `AdminCategories`, `AdminUsers`, `Payments`, `DesignSystem`) into
 * public or unrelated route HTML/RSC payloads.
 */
export function pickMessages(
  messages: AbstractIntlMessages,
  namespaces: readonly string[],
): AbstractIntlMessages {
  const picked: AbstractIntlMessages = {};
  for (const ns of namespaces) {
    if (Object.prototype.hasOwnProperty.call(messages, ns)) {
      const value = messages[ns];
      if (value !== undefined) {
        picked[ns] = value;
      }
    }
  }
  return picked;
}
