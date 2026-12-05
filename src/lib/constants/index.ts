import type { Direction, Locale } from "@/types";

/**
 * Application-wide immutable constants.
 * Feature-specific constants belong inside `src/features/<feature>/constants.ts`.
 */

export const SUPPORTED_LOCALES: readonly Locale[] = ["ar", "en"] as const;

export const DEFAULT_LOCALE: Locale = "ar";

export const LOCALE_DIRECTIONS: Readonly<Record<Locale, Direction>> = {
  ar: "rtl",
  en: "ltr",
} as const;

export const DEFAULT_PAGE_SIZE = 12;
export const MAX_PAGE_SIZE = 50;

export const OFFICIAL_SUPPORT_EMAIL = "info.dalilak.softdevs@gmail.com" as const;

/**
 * Centralized top-level application route paths.
 * Route groups `(public)`, `(auth)`, `(customer)`, `(provider)`, and `(admin)`
 * organize layouts and access boundaries without polluting URL segments.
 */
export const ROUTES = {
  home: "/",
  search: "/search",
  assistant: "/assistant",
  categories: "/categories",
  providers: "/providers",
  services: "/services",
  about: "/about",
  terms: "/terms",
  privacy: "/privacy",
  servicePolicy: "/service-policy",
  paymentCancellationPolicy: "/payment-cancellation-policy",
  faq: "/faq",
  contact: "/contact",
  auth: {
    login: "/login",
    register: "/register",
    forgotPassword: "/forgot-password",
    resetPassword: "/reset-password",
    callback: "/auth/callback",
    signIn: "/login",
    signUp: "/register",
  },
  customer: {
    root: "/customer/dashboard",
    dashboard: "/customer/dashboard",
    account: "/account",
    requests: "/customer/requests",
    trustCenter: "/customer/trust-center",
    favorites: "/customer/favorites",
    profile: "/profile",
    profileEdit: "/profile/edit",
  },
  profile: {
    root: "/profile",
    edit: "/profile/edit",
  },
  provider: {
    root: "/provider/dashboard",
    dashboard: "/provider/dashboard",
    workspace: "/workspace",
    profile: "/workspace/profile",
    services: "/provider/services",
    serviceNew: "/provider/services/new",
    portfolio: "/provider/portfolio",
    requests: "/provider/requests",
    paymentMethods: "/provider/payment-methods",
    reviews: "/workspace/reviews",
  },
  admin: {
    root: "/admin",
    settings: "/admin/settings",
  },
} as const;

/**
 * Route prefixes (without locale prefix) that require an authenticated user session.
 */
export const PROTECTED_ROUTE_PREFIXES: readonly string[] = [
  "/account",
  "/customer",
  ROUTES.profile.root,
  "/workspace",
  "/provider",
  ROUTES.admin.root,
  "/dashboard",
] as const;

/**
 * Auth route paths (without locale prefix) meant exclusively for unauthenticated guests.
 * Authenticated users visiting these paths are redirected to their account workspace.
 */
export const GUEST_ONLY_AUTH_ROUTES: readonly string[] = [
  ROUTES.auth.login,
  ROUTES.auth.register,
  ROUTES.auth.forgotPassword,
] as const;
