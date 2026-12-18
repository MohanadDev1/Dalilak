import "server-only";

import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

import { getActiveCategoriesWithSubcategories } from "@/features/categories/queries";
import { parseProviderOwnIdentityStatusPayload } from "@/features/identity-verification/schemas";
import type { ProviderOwnIdentityStatus } from "@/features/identity-verification/types";
import {
  countValidActivePaymentMethods,
  type PaymentMethodEligibilityCandidate,
} from "@/features/payments/lib/payment-method-validation";
import {
  isLaravelProviderAdapterEnabled,
  isSupabaseConfigured,
} from "@/lib/env";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type {
  CategoryRow,
  Database,
  ProfileRow,
  ProviderProfileRow,
  ServiceRow,
} from "@/types";
import {
  CURRENT_PROVIDER_TERMS_VERSION,
  evaluateProviderReadiness,
  type ProviderReadinessResult,
} from "../readiness";

interface ReadinessPolicyConfig {
  currentTermsVersion: string;
  requirePaymentMethod: boolean;
}

const getPerRequestReadinessPolicy = cache(
  async (): Promise<ReadinessPolicyConfig> => {
    try {
      const supabase = await createSupabaseServerClient();
      const { data } = await supabase
        .from("platform_settings")
        .select("value")
        .eq("key", "provider_readiness_policy")
        .maybeSingle<{ value: unknown }>();

      if (
        data?.value &&
        typeof data.value === "object" &&
        !Array.isArray(data.value)
      ) {
        const rec = data.value as Record<string, unknown>;
        return {
          currentTermsVersion:
            typeof rec.current_terms_version === "string" &&
            rec.current_terms_version.trim()
              ? rec.current_terms_version.trim()
              : CURRENT_PROVIDER_TERMS_VERSION,
          requirePaymentMethod: rec.require_payment_method !== false,
        };
      }
    } catch {
      // Fall back safely to default platform policy
    }

    return {
      currentTermsVersion: CURRENT_PROVIDER_TERMS_VERSION,
      requirePaymentMethod: true,
    };
  },
);

async function resolveReadinessPolicy(
  supabase?: SupabaseClient<Database>,
): Promise<ReadinessPolicyConfig> {
  if (!supabase) {
    return getPerRequestReadinessPolicy();
  }
  return getPerRequestReadinessPolicy();
}

async function resolveIsPrimaryCategoryActive(
  primaryCategoryId: string | null | undefined,
  supabase: SupabaseClient<Database>,
): Promise<boolean> {
  if (!primaryCategoryId) {
    return false;
  }

  try {
    const cachedCategories = await getActiveCategoriesWithSubcategories();
    if (cachedCategories.length > 0) {
      return cachedCategories.some(
        (cat) => cat.id === primaryCategoryId || cat.slug === primaryCategoryId,
      );
    }
  } catch {
    // Fall back to direct query if cached catalog lookup fails
  }

  const { data } = await supabase
    .from("categories")
    .select("id, is_active")
    .eq("id", primaryCategoryId)
    .maybeSingle<Pick<CategoryRow, "id" | "is_active">>();

  return Boolean(data?.is_active);
}

export interface AuthoritativeProviderReadinessBundle {
  readiness: ProviderReadinessResult;
  ownIdentityStatus: ProviderOwnIdentityStatus | null;
}

export interface AuthoritativeProviderReadinessPreloaded {
  profile?:
    | Pick<ProfileRow, "id" | "full_name" | "is_active" | "account_status">
    | null;
  provider?: ProviderProfileRow | null;
  paymentMethods?: readonly PaymentMethodEligibilityCandidate[];
  qualificationsCount?: number;
  portfolioCount?: number;
  services?: ReadonlyArray<Pick<ServiceRow, "id" | "status" | "is_active">>;
}

/**
 * Authoritative server-side provider readiness + sanitized own identity status
 * evaluator for an authenticated user (single parallel DB round-trip when
 * account context or workspace collections are preloaded).
 */
export async function getAuthoritativeProviderReadinessWithIdentityForUser(
  userId: string,
  supabaseClient?: SupabaseClient<Database>,
  preloaded?: AuthoritativeProviderReadinessPreloaded,
): Promise<AuthoritativeProviderReadinessBundle> {
  if (isLaravelProviderAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        readiness: evaluateProviderReadiness({
          hasProviderProfile: false,
          isAccountActive: false,
        }),
        ownIdentityStatus: null,
      };
    }

    const res = await laravelFetch<{
      readiness: ProviderReadinessResult;
      ownIdentityStatus: ProviderOwnIdentityStatus | null;
    }>("/api/v1/provider/readiness", {
      method: "GET",
      bearerToken: token,
    });

    if (!res.ok) {
      return {
        readiness: evaluateProviderReadiness({
          hasProviderProfile: false,
          isAccountActive: false,
        }),
        ownIdentityStatus: null,
      };
    }

    return {
      readiness: res.data.readiness,
      ownIdentityStatus: res.data.ownIdentityStatus ?? null,
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      readiness: evaluateProviderReadiness({
        hasProviderProfile: false,
        isAccountActive: false,
      }),
      ownIdentityStatus: null,
    };
  }

  const supabase = supabaseClient ?? (await createSupabaseServerClient());

  const hasPreloadedAccount =
    preloaded !== undefined &&
    "profile" in preloaded &&
    "provider" in preloaded;

  const [profileRes, providerRes, policy] = await Promise.all([
    hasPreloadedAccount
      ? Promise.resolve({ data: preloaded.profile ?? null })
      : supabase
          .from("profiles")
          .select("id, full_name, is_active, account_status")
          .eq("id", userId)
          .maybeSingle<
            Pick<ProfileRow, "id" | "full_name" | "is_active" | "account_status">
          >(),
    hasPreloadedAccount
      ? Promise.resolve({ data: preloaded.provider ?? null })
      : supabase
          .from("provider_profiles")
          .select("*")
          .eq("user_id", userId)
          .maybeSingle<ProviderProfileRow>(),
    resolveReadinessPolicy(supabase),
  ]);

  const profile = profileRes.data;
  const provider = providerRes.data;
  const isAccountActive = Boolean(
    profile &&
      profile.is_active === true &&
      profile.account_status !== "suspended",
  );

  if (!provider) {
    return {
      readiness: evaluateProviderReadiness({
        hasProviderProfile: false,
        providerId: null,
        isAccountActive,
        accountStatus: profile?.account_status ?? "suspended",
        fullName: profile?.full_name ?? null,
        currentTermsVersion: policy.currentTermsVersion,
        requirePaymentMethod: policy.requirePaymentMethod,
      }),
      ownIdentityStatus: {
        hasProviderProfile: false,
        providerId: null,
        status: "not_submitted",
        verifiedAt: null,
        totalVersions: 0,
        canSubmit: false,
        submission: null,
      },
    };
  }

  const [
    isPrimaryCategoryActive,
    paymentMethodsData,
    qualificationsCount,
    portfolioCount,
    serviceRows,
    identityOwnStatusRes,
  ] = await Promise.all([
    resolveIsPrimaryCategoryActive(provider.primary_category_id, supabase),
    preloaded?.paymentMethods !== undefined
      ? Promise.resolve(preloaded.paymentMethods)
      : supabase
          .from("provider_payment_methods")
          .select(
            "id, method_type, provider_name, beneficiary_name, account_identifier, is_active",
          )
          .eq("provider_id", provider.id)
          .eq("is_active", true)
          .then((res) => res.data ?? []),
    preloaded?.qualificationsCount !== undefined
      ? Promise.resolve(preloaded.qualificationsCount)
      : supabase
          .from("qualifications")
          .select("id", { count: "exact", head: true })
          .eq("provider_id", provider.id)
          .then((res) => res.count ?? 0),
    preloaded?.portfolioCount !== undefined
      ? Promise.resolve(preloaded.portfolioCount)
      : supabase
          .from("portfolio_items")
          .select("id", { count: "exact", head: true })
          .eq("provider_id", provider.id)
          .then((res) => res.count ?? 0),
    preloaded?.services !== undefined
      ? Promise.resolve(preloaded.services)
      : supabase
          .from("services")
          .select("id, status, is_active")
          .eq("provider_id", provider.id)
          .returns<Array<Pick<ServiceRow, "id" | "status" | "is_active">>>()
          .then((res) => res.data ?? []),
    supabase
      .rpc("get_provider_own_identity_status")
      .then((res) => res, () => ({ data: null, error: null })),
  ]);

  const parsedOwnIdentity = parseProviderOwnIdentityStatusPayload(
    identityOwnStatusRes.data,
  );

  let identityRejectionReason: string | null;
  let identityResubmissionInstructions: string | null;
  const ownIdentityPayload = identityOwnStatusRes.data as
    | {
        submission?: {
          rejection_reason?: string | null;
          resubmission_instructions?: string | null;
        } | null;
      }
    | null;

  if (ownIdentityPayload?.submission) {
    identityRejectionReason =
      ownIdentityPayload.submission.rejection_reason ?? null;
    identityResubmissionInstructions =
      ownIdentityPayload.submission.resubmission_instructions ?? null;
  } else {
    identityRejectionReason = null;
    identityResubmissionInstructions = null;
  }

  const publishedServicesCount = serviceRows.filter(
    (s) => (s.status ?? (s.is_active ? "published" : "inactive")) === "published",
  ).length;
  const draftServicesCount = serviceRows.filter(
    (s) => s.status === "draft",
  ).length;
  const inactiveServicesCount = serviceRows.filter(
    (s) => s.status === "inactive",
  ).length;

  const normalizedIdentityStatus =
    (provider.identity_verification_status as ProviderOwnIdentityStatus["status"]) ??
    "not_submitted";

  const fallbackOwnIdentity: ProviderOwnIdentityStatus = parsedOwnIdentity ?? {
    hasProviderProfile: true,
    providerId: provider.id,
    status: normalizedIdentityStatus,
    verifiedAt: provider.identity_verified_at ?? null,
    totalVersions: normalizedIdentityStatus === "not_submitted" ? 0 : 1,
    canSubmit:
      normalizedIdentityStatus === "not_submitted" ||
      normalizedIdentityStatus === "rejected" ||
      normalizedIdentityStatus === "resubmission_required",
    submission: null,
  };

  const readiness = evaluateProviderReadiness({
    hasProviderProfile: true,
    providerId: provider.id,
    isAccountActive,
    accountStatus: profile?.account_status ?? "suspended",
    fullName: profile?.full_name ?? null,
    displayName: provider.display_name,
    city: provider.city,
    area: provider.area,
    primaryCategoryId: provider.primary_category_id,
    isPrimaryCategoryActive,
    primarySpecialization: provider.primary_specialization,
    headlineAr: provider.headline_ar,
    headlineEn: provider.headline_en,
    bioAr: provider.bio_ar,
    bioEn: provider.bio_en,
    skills: Array.isArray(provider.skills) ? provider.skills : [],
    identityVerificationStatus:
      provider.identity_verification_status ?? "not_submitted",
    identityRejectionReason,
    identityResubmissionInstructions,
    providerTermsAcceptedAt: provider.provider_terms_accepted_at ?? null,
    providerTermsVersion: provider.provider_terms_version ?? null,
    currentTermsVersion: policy.currentTermsVersion,
    requirePaymentMethod: policy.requirePaymentMethod,
    activePaymentMethodsCount:
      countValidActivePaymentMethods(paymentMethodsData),
    serviceCreationRestricted: Boolean(provider.service_creation_restricted),
    servicePublicationRestricted: Boolean(
      provider.service_publication_restricted,
    ),
    serviceRestrictionReason: provider.service_restriction_reason ?? null,
    serviceRestrictedAt: provider.service_restricted_at ?? null,
    qualificationsCount,
    portfolioCount,
    yearsOfExperience: provider.years_of_experience,
    experienceSummary: provider.experience_summary,
    publishedServicesCount,
    draftServicesCount,
    inactiveServicesCount,
  });

  return {
    readiness,
    ownIdentityStatus: fallbackOwnIdentity,
  };
}

/**
 * Authoritative server-side provider readiness evaluator for an authenticated user.
 *
 * Security:
 * - Always derives profile, provider, category active state, identity status,
 *   provider terms acceptance, active payment methods, and administrative
 *   restrictions directly from the database (never trusts client flags).
 * - Gracefully handles environments where migration `054` is not yet applied
 *   (fail-closed on missing terms/identity rather than silently passing!).
 */
export async function getAuthoritativeProviderReadinessForUser(
  userId: string,
  supabaseClient?: SupabaseClient<Database>,
): Promise<ProviderReadinessResult> {
  const { readiness } = await getAuthoritativeProviderReadinessWithIdentityForUser(
    userId,
    supabaseClient,
  );
  return readiness;
}

/**
 * Authoritative server-side readiness evaluator by `providerId` for administrative
 * inspection (`providers:read`). Uses the SQL `get_provider_readiness` RPC when
 * available and falls back safely to direct authorized queries.
 */
export async function getAuthoritativeProviderReadinessForAdmin(
  providerId: string,
  supabaseClient?: SupabaseClient<Database>,
): Promise<ProviderReadinessResult | null> {
  if (!isSupabaseConfigured()) {
    return null;
  }

  const supabase = supabaseClient ?? (await createSupabaseServerClient());

  const { data: provider } = await supabase
    .from("provider_profiles")
    .select("*")
    .eq("id", providerId)
    .maybeSingle<ProviderProfileRow>();

  if (!provider) {
    return null;
  }

  const [
    profileRes,
    categoryRes,
    paymentMethodsCountRes,
    qualificationsCountRes,
    portfolioCountRes,
    servicesRes,
    policy,
  ] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, full_name, is_active, account_status")
      .eq("id", provider.user_id)
      .maybeSingle<
        Pick<ProfileRow, "id" | "full_name" | "is_active" | "account_status">
      >(),
    provider.primary_category_id
      ? supabase
          .from("categories")
          .select("id, is_active")
          .eq("id", provider.primary_category_id)
          .maybeSingle<Pick<CategoryRow, "id" | "is_active">>()
      : Promise.resolve({ data: null }),
    supabase
      .from("provider_payment_methods")
      .select(
        "id, method_type, provider_name, beneficiary_name, account_identifier, is_active",
      )
      .eq("provider_id", provider.id)
      .eq("is_active", true),
    supabase
      .from("qualifications")
      .select("id", { count: "exact", head: true })
      .eq("provider_id", provider.id),
    supabase
      .from("portfolio_items")
      .select("id", { count: "exact", head: true })
      .eq("provider_id", provider.id),
    supabase
      .from("services")
      .select("id, status, is_active")
      .eq("provider_id", provider.id)
      .returns<Array<Pick<ServiceRow, "id" | "status" | "is_active">>>(),
    resolveReadinessPolicy(supabase),
  ]);

  const profile = profileRes.data;
  const serviceRows = servicesRes.data ?? [];

  return evaluateProviderReadiness({
    hasProviderProfile: true,
    providerId: provider.id,
    isAccountActive: Boolean(
      profile &&
        profile.is_active === true &&
        profile.account_status !== "suspended",
    ),
    accountStatus: profile?.account_status ?? "suspended",
    fullName: profile?.full_name ?? null,
    displayName: provider.display_name,
    city: provider.city,
    area: provider.area,
    primaryCategoryId: provider.primary_category_id,
    isPrimaryCategoryActive: Boolean(categoryRes.data?.is_active),
    primarySpecialization: provider.primary_specialization,
    headlineAr: provider.headline_ar,
    headlineEn: provider.headline_en,
    bioAr: provider.bio_ar,
    bioEn: provider.bio_en,
    skills: Array.isArray(provider.skills) ? provider.skills : [],
    identityVerificationStatus:
      provider.identity_verification_status ?? "not_submitted",
    providerTermsAcceptedAt: provider.provider_terms_accepted_at ?? null,
    providerTermsVersion: provider.provider_terms_version ?? null,
    currentTermsVersion: policy.currentTermsVersion,
    requirePaymentMethod: policy.requirePaymentMethod,
    activePaymentMethodsCount: countValidActivePaymentMethods(
      paymentMethodsCountRes.data ?? [],
    ),
    serviceCreationRestricted: Boolean(provider.service_creation_restricted),
    servicePublicationRestricted: Boolean(
      provider.service_publication_restricted,
    ),
    serviceRestrictionReason: provider.service_restriction_reason ?? null,
    serviceRestrictedAt: provider.service_restricted_at ?? null,
    qualificationsCount: qualificationsCountRes.count ?? 0,
    portfolioCount: portfolioCountRes.count ?? 0,
    yearsOfExperience: provider.years_of_experience,
    experienceSummary: provider.experience_summary,
    publishedServicesCount: serviceRows.filter(
      (s) => (s.status ?? (s.is_active ? "published" : "inactive")) === "published",
    ).length,
    draftServicesCount: serviceRows.filter((s) => s.status === "draft").length,
    inactiveServicesCount: serviceRows.filter((s) => s.status === "inactive")
      .length,
  });
}
