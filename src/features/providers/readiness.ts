import {
  IDENTITY_VERIFICATION_STATUSES,
  type IdentityVerificationStatus,
} from "@/features/identity-verification/constants";
import { ROUTES } from "@/lib/constants";
import {
  MIN_DISPLAY_NAME_LENGTH,
  MIN_HEADLINE_LENGTH,
  MIN_PROVIDER_BIO_LENGTH,
  MIN_SPECIALIZATION_LENGTH,
} from "./constants";

const PENDING_IDENTITY_STATUSES: ReadonlySet<IdentityVerificationStatus> =
  new Set<IdentityVerificationStatus>([
    "submitted",
    "screening_pending",
    "screening_completed",
    "under_review",
  ]);

export const CURRENT_PROVIDER_TERMS_VERSION = "2026-12-v1";

export const PROVIDER_READINESS_REQUIREMENT_KEYS = [
  "active_account",
  "personal_info",
  "professional_info",
  "specialization_category",
  "identity_verification",
  "provider_terms",
  "payment_method",
  "no_active_restriction",
] as const;

export type ProviderReadinessRequirementKey =
  (typeof PROVIDER_READINESS_REQUIREMENT_KEYS)[number];

export type ProviderReadinessRequirementStatus =
  | "completed"
  | "missing"
  | "pending_admin"
  | "blocked";

export type ProviderReadinessDetailCode =
  | "account_active"
  | "account_suspended"
  | "personal_info_complete"
  | "personal_info_incomplete"
  | "professional_info_complete"
  | "professional_info_incomplete"
  | "provider_profile_missing"
  | "specialization_category_complete"
  | "specialization_category_incomplete"
  | "category_inactive"
  | "identity_approved"
  | "identity_pending_review"
  | "identity_not_submitted"
  | "identity_resubmission_required"
  | "identity_rejected"
  | "terms_accepted"
  | "terms_not_accepted"
  | "terms_version_outdated"
  | "payment_method_active"
  | "payment_method_optional"
  | "payment_method_required"
  | "no_active_restriction"
  | "service_creation_restricted"
  | "service_publication_restricted"
  | "service_creation_and_publication_restricted";

export interface ProviderReadinessRequirement {
  key: ProviderReadinessRequirementKey;
  status: ProviderReadinessRequirementStatus;
  isMandatory: true;
  isBlockingCreate: boolean;
  isBlockingPublish: boolean;
  /**
   * Authorized route to fix a missing requirement.
   * Strictly `null` when `status` is `"completed"`, `"pending_admin"`, or `"blocked"`
   * so the UI NEVER directs providers to fix a requirement awaiting admin review.
   */
  actionHref: string | null;
  detailCode: ProviderReadinessDetailCode;
  /** Optional admin-supplied reason (rejection reason, resubmission instructions, or restriction reason). */
  reasonText: string | null;
}

export type ProviderOptionalEnhancementKey =
  | "qualifications"
  | "portfolio"
  | "experience";

export interface ProviderOptionalEnhancement {
  key: ProviderOptionalEnhancementKey;
  completed: boolean;
  count: number;
  actionHref: string;
}

export interface ProviderReadinessBlockingReason {
  code: ProviderReadinessDetailCode;
  requirementKey: ProviderReadinessRequirementKey;
  blocks: "create" | "publish" | "both";
  status: "missing" | "pending_admin" | "blocked";
  reasonText: string | null;
}

export interface ProviderAuthorizedNextActionRoute {
  requirementKey: ProviderReadinessRequirementKey;
  href: string;
  detailCode: ProviderReadinessDetailCode;
}

export interface ProviderReadinessNextAction {
  kind:
    | "complete_requirement"
    | "await_admin_review"
    | "restricted"
    | "ready";
  requirementKey: ProviderReadinessRequirementKey | null;
  href: string | null;
  detailCode: ProviderReadinessDetailCode | null;
}

export type ProviderLegacyTransitionState =
  | "none"
  | "compliant"
  | "legacy_needs_compliance";

export interface ProviderReadinessResult {
  hasProviderProfile: boolean;
  providerId: string | null;
  /** Strictly computed from mandatory requirements only (0..100). */
  completionPercentage: number;
  completedMandatoryCount: number;
  totalMandatoryCount: number;
  mandatoryRequirements: readonly ProviderReadinessRequirement[];
  optionalEnhancements: readonly ProviderOptionalEnhancement[];
  completedRequirements: readonly ProviderReadinessRequirementKey[];
  missingRequirements: readonly ProviderReadinessRequirementKey[];
  pendingAdminRequirements: readonly ProviderReadinessRequirementKey[];
  blockedRequirements: readonly ProviderReadinessRequirementKey[];
  blockingReasons: readonly ProviderReadinessBlockingReason[];
  authorizedNextActionRoutes: readonly ProviderAuthorizedNextActionRoute[];
  primaryNextAction: ProviderReadinessNextAction;
  canCreateService: boolean;
  canPublishService: boolean;
  /**
   * Active providers may always inspect and fulfill existing active orders even
   * when restricted from creating or publishing new services.
   */
  canAccessExistingOrders: boolean;
  identityStatus: IdentityVerificationStatus;
  policy: {
    currentTermsVersion: string;
    requirePaymentMethod: boolean;
  };
  terms: {
    acceptedAt: string | null;
    acceptedVersion: string | null;
    isCurrentVersionAccepted: boolean;
  };
  restrictions: {
    serviceCreationRestricted: boolean;
    servicePublicationRestricted: boolean;
    reason: string | null;
    restrictedAt: string | null;
  };
  activePaymentMethodsCount: number;
  legacy: {
    publishedServicesCount: number;
    draftServicesCount: number;
    inactiveServicesCount: number;
    hasLegacyPublishedServices: boolean;
    transitionState: ProviderLegacyTransitionState;
  };
}

export interface ProviderReadinessInput {
  hasProviderProfile: boolean;
  providerId?: string | null;
  // Account & Personal Profile
  isAccountActive: boolean;
  accountStatus?: "active" | "suspended" | string | null;
  fullName?: string | null;
  // Professional Profile
  displayName?: string | null;
  city?: string | null;
  area?: string | null;
  primaryCategoryId?: string | null;
  isPrimaryCategoryActive?: boolean;
  primarySpecialization?: string | null;
  headlineAr?: string | null;
  headlineEn?: string | null;
  bioAr?: string | null;
  bioEn?: string | null;
  skills?: readonly string[] | null;
  // Identity Verification (WP01)
  identityVerificationStatus?: IdentityVerificationStatus | string | null;
  identityRejectionReason?: string | null;
  identityResubmissionInstructions?: string | null;
  // Provider Terms Acceptance (WP02)
  providerTermsAcceptedAt?: string | null;
  providerTermsVersion?: string | null;
  currentTermsVersion?: string;
  // Payment Methods
  requirePaymentMethod?: boolean;
  activePaymentMethodsCount?: number;
  // Service Restrictions (WP02)
  serviceCreationRestricted?: boolean;
  servicePublicationRestricted?: boolean;
  serviceRestrictionReason?: string | null;
  serviceRestrictedAt?: string | null;
  // Optional Enhancements (NEVER mandatory!)
  qualificationsCount?: number;
  portfolioCount?: number;
  yearsOfExperience?: number | null;
  experienceSummary?: string | null;
  // Legacy Services Awareness
  publishedServicesCount?: number;
  draftServicesCount?: number;
  inactiveServicesCount?: number;
}

export function normalizeIdentityStatus(
  raw: unknown,
): IdentityVerificationStatus {
  if (
    typeof raw === "string" &&
    (IDENTITY_VERIFICATION_STATUSES as readonly string[]).includes(raw)
  ) {
    return raw as IdentityVerificationStatus;
  }
  return "not_submitted";
}

function resolveProfessionalInfoHref(input: {
  hasProviderProfile: boolean;
  hasDisplayName: boolean;
  hasLocation: boolean;
}): string {
  if (!input.hasProviderProfile || !input.hasDisplayName || !input.hasLocation) {
    return `${ROUTES.provider.profile}?step=basic`;
  }
  return `${ROUTES.provider.profile}?step=expertise`;
}

/**
 * Single centralized, deterministic Provider Readiness Engine for Dalilak.
 *
 * Distinguishes strictly between:
 * - 8 mandatory requirements determining `completionPercentage`,
 *   `canCreateService`, and `canPublishService`
 * - Optional enhancements (qualifications, portfolio, experience) which NEVER
 *   inflate mandatory progress or block service creation/publication.
 * - Actionable `missing` requirements vs `pending_admin` requirements awaiting
 *   administrative review (for which `actionHref` is ALWAYS `null`) vs
 *   `blocked` account/restriction states.
 */
export function evaluateProviderReadiness(
  input: ProviderReadinessInput,
): ProviderReadinessResult {
  const currentTermsVersion =
    input.currentTermsVersion?.trim() || CURRENT_PROVIDER_TERMS_VERSION;
  const requirePaymentMethod = input.requirePaymentMethod !== false;
  const hasProviderProfile = Boolean(input.hasProviderProfile);

  // 1. Active account
  const isAccountActive =
    Boolean(input.isAccountActive) &&
    (input.accountStatus === undefined ||
      input.accountStatus === null ||
      input.accountStatus === "active");

  // 2. Personal info
  const hasPersonalInfo = (input.fullName?.trim().length ?? 0) >= 2;

  // 3. Professional info
  const cleanSkills = Array.isArray(input.skills)
    ? input.skills.map((s) => s.trim()).filter(Boolean)
    : [];
  const hasDisplayName =
    (input.displayName?.trim().length ?? 0) >= MIN_DISPLAY_NAME_LENGTH;
  const hasLocation =
    (input.city?.trim().length ?? 0) >= 2 &&
    (input.area?.trim().length ?? 0) >= 2;
  const hasHeadline =
    (input.headlineAr?.trim().length ?? 0) >= MIN_HEADLINE_LENGTH ||
    (input.headlineEn?.trim().length ?? 0) >= MIN_HEADLINE_LENGTH;
  const hasBio =
    (input.bioAr?.trim().length ?? 0) >= MIN_PROVIDER_BIO_LENGTH ||
    (input.bioEn?.trim().length ?? 0) >= MIN_PROVIDER_BIO_LENGTH;
  const hasSkills = cleanSkills.length >= 1;
  const hasProfessionalInfo =
    hasProviderProfile &&
    hasDisplayName &&
    hasLocation &&
    hasHeadline &&
    hasBio &&
    hasSkills;

  // 4. Valid specialization and active category
  const hasPrimaryCategoryId = Boolean(input.primaryCategoryId?.trim());
  const isPrimaryCategoryActive =
    input.isPrimaryCategoryActive === undefined
      ? hasPrimaryCategoryId
      : Boolean(input.isPrimaryCategoryActive);
  const hasPrimarySpecialization =
    (input.primarySpecialization?.trim().length ?? 0) >=
    MIN_SPECIALIZATION_LENGTH;
  const hasValidSpecializationCategory =
    hasProviderProfile &&
    hasPrimaryCategoryId &&
    isPrimaryCategoryActive &&
    hasPrimarySpecialization;
  const specializationDetailCode: ProviderReadinessDetailCode =
    hasValidSpecializationCategory
      ? "specialization_category_complete"
      : hasPrimaryCategoryId && !isPrimaryCategoryActive
        ? "category_inactive"
        : "specialization_category_incomplete";

  // 5. Approved identity verification
  const identityStatus = normalizeIdentityStatus(
    input.identityVerificationStatus,
  );
  let identityReqStatus: ProviderReadinessRequirementStatus;
  let identityDetailCode: ProviderReadinessDetailCode;
  let identityReasonText: string | null = null;
  let identityActionHref: string | null = null;

  if (identityStatus === "approved") {
    identityReqStatus = "completed";
    identityDetailCode = "identity_approved";
  } else if (PENDING_IDENTITY_STATUSES.has(identityStatus)) {
    identityReqStatus = "pending_admin";
    identityDetailCode = "identity_pending_review";
    // NEVER provide a misleading action link when awaiting administrative review
    identityActionHref = null;
  } else if (identityStatus === "resubmission_required") {
    identityReqStatus = "missing";
    identityDetailCode = "identity_resubmission_required";
    identityReasonText =
      input.identityResubmissionInstructions?.trim() || null;
    identityActionHref = `${ROUTES.provider.profile}?step=identity`;
  } else if (identityStatus === "rejected") {
    identityReqStatus = "missing";
    identityDetailCode = "identity_rejected";
    identityReasonText = input.identityRejectionReason?.trim() || null;
    identityActionHref = `${ROUTES.provider.profile}?step=identity`;
  } else {
    identityReqStatus = "missing";
    identityDetailCode = "identity_not_submitted";
    identityActionHref = `${ROUTES.provider.profile}?step=identity`;
  }

  // 6. Acceptance of current provider terms
  const acceptedAt = input.providerTermsAcceptedAt?.trim() || null;
  const acceptedVersion = input.providerTermsVersion?.trim() || null;
  const isCurrentVersionAccepted = Boolean(
    hasProviderProfile && acceptedAt && acceptedVersion === currentTermsVersion,
  );
  const termsDetailCode: ProviderReadinessDetailCode = isCurrentVersionAccepted
    ? "terms_accepted"
    : acceptedAt
      ? "terms_version_outdated"
      : "terms_not_accepted";

  // 7. Eligible active payment method where required
  const activePaymentMethodsCount = Math.max(
    0,
    Math.floor(Number(input.activePaymentMethodsCount) || 0),
  );
  const hasEligiblePaymentMethod =
    !requirePaymentMethod || activePaymentMethodsCount >= 1;
  const paymentDetailCode: ProviderReadinessDetailCode = !requirePaymentMethod
    ? "payment_method_optional"
    : hasEligiblePaymentMethod
      ? "payment_method_active"
      : "payment_method_required";

  // 8. Absence of active service creation / publication restriction
  const serviceCreationRestricted = Boolean(input.serviceCreationRestricted);
  const servicePublicationRestricted = Boolean(
    input.servicePublicationRestricted,
  );
  const hasNoRestriction =
    !serviceCreationRestricted && !servicePublicationRestricted;
  const restrictionDetailCode: ProviderReadinessDetailCode = hasNoRestriction
    ? "no_active_restriction"
    : serviceCreationRestricted && servicePublicationRestricted
      ? "service_creation_and_publication_restricted"
      : serviceCreationRestricted
        ? "service_creation_restricted"
        : "service_publication_restricted";
  const restrictionReason = !hasNoRestriction
    ? input.serviceRestrictionReason?.trim() || null
    : null;

  const mandatoryRequirements: ProviderReadinessRequirement[] = [
    {
      key: "active_account",
      status: isAccountActive ? "completed" : "blocked",
      isMandatory: true,
      isBlockingCreate: !isAccountActive,
      isBlockingPublish: !isAccountActive,
      actionHref: null,
      detailCode: isAccountActive ? "account_active" : "account_suspended",
      reasonText: null,
    },
    {
      key: "personal_info",
      status: hasPersonalInfo ? "completed" : "missing",
      isMandatory: true,
      isBlockingCreate: !hasPersonalInfo,
      isBlockingPublish: !hasPersonalInfo,
      actionHref: hasPersonalInfo ? null : ROUTES.profile.edit,
      detailCode: hasPersonalInfo
        ? "personal_info_complete"
        : "personal_info_incomplete",
      reasonText: null,
    },
    {
      key: "professional_info",
      status: hasProfessionalInfo ? "completed" : "missing",
      isMandatory: true,
      isBlockingCreate: !hasProfessionalInfo,
      isBlockingPublish: !hasProfessionalInfo,
      actionHref: hasProfessionalInfo
        ? null
        : resolveProfessionalInfoHref({
            hasProviderProfile,
            hasDisplayName,
            hasLocation,
          }),
      detailCode: hasProfessionalInfo
        ? "professional_info_complete"
        : hasProviderProfile
          ? "professional_info_incomplete"
          : "provider_profile_missing",
      reasonText: null,
    },
    {
      key: "specialization_category",
      status: hasValidSpecializationCategory ? "completed" : "missing",
      isMandatory: true,
      isBlockingCreate: !hasValidSpecializationCategory,
      isBlockingPublish: !hasValidSpecializationCategory,
      actionHref: hasValidSpecializationCategory
        ? null
        : `${ROUTES.provider.profile}?step=expertise`,
      detailCode: specializationDetailCode,
      reasonText: null,
    },
    {
      key: "identity_verification",
      status: identityReqStatus,
      isMandatory: true,
      isBlockingCreate: identityReqStatus !== "completed",
      isBlockingPublish: identityReqStatus !== "completed",
      actionHref: identityActionHref,
      detailCode: identityDetailCode,
      reasonText: identityReasonText,
    },
    {
      key: "provider_terms",
      status: isCurrentVersionAccepted ? "completed" : "missing",
      isMandatory: true,
      isBlockingCreate: !isCurrentVersionAccepted,
      isBlockingPublish: !isCurrentVersionAccepted,
      actionHref: isCurrentVersionAccepted
        ? null
        : `${ROUTES.provider.profile}#provider-terms`,
      detailCode: termsDetailCode,
      reasonText: null,
    },
    {
      key: "payment_method",
      status: hasEligiblePaymentMethod ? "completed" : "missing",
      isMandatory: true,
      isBlockingCreate: !hasEligiblePaymentMethod,
      isBlockingPublish: !hasEligiblePaymentMethod,
      actionHref: hasEligiblePaymentMethod
        ? null
        : ROUTES.provider.paymentMethods,
      detailCode: paymentDetailCode,
      reasonText: null,
    },
    {
      key: "no_active_restriction",
      status: hasNoRestriction ? "completed" : "blocked",
      isMandatory: true,
      isBlockingCreate: serviceCreationRestricted,
      isBlockingPublish: servicePublicationRestricted,
      actionHref: null,
      detailCode: restrictionDetailCode,
      reasonText: restrictionReason,
    },
  ];

  const completedRequirements: ProviderReadinessRequirementKey[] = [];
  const missingRequirements: ProviderReadinessRequirementKey[] = [];
  const pendingAdminRequirements: ProviderReadinessRequirementKey[] = [];
  const blockedRequirements: ProviderReadinessRequirementKey[] = [];
  const blockingReasons: ProviderReadinessBlockingReason[] = [];
  const authorizedNextActionRoutes: ProviderAuthorizedNextActionRoute[] = [];

  for (const req of mandatoryRequirements) {
    if (req.status === "completed") {
      completedRequirements.push(req.key);
      continue;
    }

    if (req.status === "missing") {
      missingRequirements.push(req.key);
      if (req.actionHref) {
        authorizedNextActionRoutes.push({
          requirementKey: req.key,
          href: req.actionHref,
          detailCode: req.detailCode,
        });
      }
    } else if (req.status === "pending_admin") {
      pendingAdminRequirements.push(req.key);
    } else {
      blockedRequirements.push(req.key);
    }

    if (req.isBlockingCreate || req.isBlockingPublish) {
      const blocks: "create" | "publish" | "both" =
        req.isBlockingCreate && req.isBlockingPublish
          ? "both"
          : req.isBlockingCreate
            ? "create"
            : "publish";
      blockingReasons.push({
        code: req.detailCode,
        requirementKey: req.key,
        blocks,
        status: req.status,
        reasonText: req.reasonText,
      });
    }
  }

  const totalMandatoryCount = mandatoryRequirements.length;
  const completedMandatoryCount = completedRequirements.length;
  const completionPercentage = Math.round(
    (completedMandatoryCount / totalMandatoryCount) * 100,
  );

  const canCreateService = mandatoryRequirements.every(
    (req) => !req.isBlockingCreate,
  );
  const canPublishService = mandatoryRequirements.every(
    (req) => !req.isBlockingPublish,
  );

  // Authorized active providers can always access and fulfill existing orders
  const canAccessExistingOrders = hasProviderProfile && isAccountActive;

  // Determine single primary next action (never points to admin-pending/blocked items)
  let primaryNextAction: ProviderReadinessNextAction;
  if (!isAccountActive) {
    primaryNextAction = {
      kind: "restricted",
      requirementKey: "active_account",
      href: null,
      detailCode: "account_suspended",
    };
  } else if (authorizedNextActionRoutes.length > 0) {
    const first = authorizedNextActionRoutes[0]!;
    primaryNextAction = {
      kind: "complete_requirement",
      requirementKey: first.requirementKey,
      href: first.href,
      detailCode: first.detailCode,
    };
  } else if (pendingAdminRequirements.length > 0) {
    const firstPendingKey = pendingAdminRequirements[0]!;
    const pendingReq = mandatoryRequirements.find(
      (r) => r.key === firstPendingKey,
    );
    primaryNextAction = {
      kind: "await_admin_review",
      requirementKey: firstPendingKey,
      href: null,
      detailCode: pendingReq?.detailCode ?? "identity_pending_review",
    };
  } else if (blockedRequirements.length > 0) {
    const firstBlockedKey = blockedRequirements[0]!;
    const blockedReq = mandatoryRequirements.find(
      (r) => r.key === firstBlockedKey,
    );
    primaryNextAction = {
      kind: "restricted",
      requirementKey: firstBlockedKey,
      href: null,
      detailCode: blockedReq?.detailCode ?? restrictionDetailCode,
    };
  } else {
    primaryNextAction = {
      kind: "ready",
      requirementKey: null,
      href: ROUTES.provider.serviceNew,
      detailCode: null,
    };
  }

  // Optional enhancements (explicitly decoupled from mandatory percentage & gating)
  const qualificationsCount = Math.max(
    0,
    Math.floor(Number(input.qualificationsCount) || 0),
  );
  const portfolioCount = Math.max(
    0,
    Math.floor(Number(input.portfolioCount) || 0),
  );
  const yearsOfExperience = Math.max(
    0,
    Math.floor(Number(input.yearsOfExperience) || 0),
  );
  const hasExperience =
    yearsOfExperience > 0 || (input.experienceSummary?.trim().length ?? 0) >= 10;

  const optionalEnhancements: ProviderOptionalEnhancement[] = [
    {
      key: "qualifications",
      completed: qualificationsCount > 0,
      count: qualificationsCount,
      actionHref: `${ROUTES.provider.profile}?step=experience`,
    },
    {
      key: "portfolio",
      completed: portfolioCount > 0,
      count: portfolioCount,
      actionHref: ROUTES.provider.portfolio,
    },
    {
      key: "experience",
      completed: hasExperience,
      count: yearsOfExperience,
      actionHref: `${ROUTES.provider.profile}?step=experience`,
    },
  ];

  const publishedServicesCount = Math.max(
    0,
    Math.floor(Number(input.publishedServicesCount) || 0),
  );
  const draftServicesCount = Math.max(
    0,
    Math.floor(Number(input.draftServicesCount) || 0),
  );
  const inactiveServicesCount = Math.max(
    0,
    Math.floor(Number(input.inactiveServicesCount) || 0),
  );
  const hasLegacyPublishedServices = publishedServicesCount > 0;
  const transitionState: ProviderLegacyTransitionState =
    !hasLegacyPublishedServices
      ? "none"
      : canCreateService && canPublishService
        ? "compliant"
        : "legacy_needs_compliance";

  return {
    hasProviderProfile,
    providerId: input.providerId ?? null,
    completionPercentage,
    completedMandatoryCount,
    totalMandatoryCount,
    mandatoryRequirements,
    optionalEnhancements,
    completedRequirements,
    missingRequirements,
    pendingAdminRequirements,
    blockedRequirements,
    blockingReasons,
    authorizedNextActionRoutes,
    primaryNextAction,
    canCreateService,
    canPublishService,
    canAccessExistingOrders,
    identityStatus,
    policy: {
      currentTermsVersion,
      requirePaymentMethod,
    },
    terms: {
      acceptedAt,
      acceptedVersion,
      isCurrentVersionAccepted,
    },
    restrictions: {
      serviceCreationRestricted,
      servicePublicationRestricted,
      reason: restrictionReason,
      restrictedAt: input.serviceRestrictedAt ?? null,
    },
    activePaymentMethodsCount,
    legacy: {
      publishedServicesCount,
      draftServicesCount,
      inactiveServicesCount,
      hasLegacyPublishedServices,
      transitionState,
    },
  };
}

/**
 * Safely hydrates a `ProviderReadinessResult` from the JSONB payload returned by
 * `public.get_provider_readiness` or `public.admin_get_provider_detail`.
 */
export function parseProviderReadinessRpcPayload(
  raw: unknown,
): ProviderReadinessResult | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }

  const rec = raw as Record<string, unknown>;
  const hasProviderProfile = Boolean(rec.has_provider_profile);
  const providerId =
    typeof rec.provider_id === "string" && rec.provider_id.trim()
      ? rec.provider_id
      : null;

  const rawMandatory = Array.isArray(rec.mandatory_requirements)
    ? (rec.mandatory_requirements as Record<string, unknown>[])
    : [];

  const statusByKey = new Map<
    string,
    { status: string; detailCode: string; reasonText: string | null }
  >();
  for (const item of rawMandatory) {
    if (item && typeof item === "object" && typeof item.key === "string") {
      statusByKey.set(item.key, {
        status: String(item.status ?? "missing"),
        detailCode: String(item.detail_code ?? ""),
        reasonText:
          typeof item.reason_text === "string" && item.reason_text.trim()
            ? item.reason_text.trim()
            : null,
      });
    }
  }

  const rawOptional = Array.isArray(rec.optional_enhancements)
    ? (rec.optional_enhancements as Record<string, unknown>[])
    : [];
  const optMap = new Map<string, { completed: boolean; count: number }>();
  for (const opt of rawOptional) {
    if (opt && typeof opt === "object" && typeof opt.key === "string") {
      optMap.set(opt.key, {
        completed: Boolean(opt.completed),
        count: Math.max(0, Math.floor(Number(opt.count) || 0)),
      });
    }
  }

  const activeAccountEntry = statusByKey.get("active_account");
  const personalEntry = statusByKey.get("personal_info");
  const profEntry = statusByKey.get("professional_info");
  const specEntry = statusByKey.get("specialization_category");
  const identityEntry = statusByKey.get("identity_verification");
  const restrictionEntry = statusByKey.get("no_active_restriction");

  const currentTermsVersion =
    typeof rec.current_terms_version === "string" &&
    rec.current_terms_version.trim()
      ? rec.current_terms_version.trim()
      : CURRENT_PROVIDER_TERMS_VERSION;
  const acceptedVersion =
    typeof rec.accepted_terms_version === "string" &&
    rec.accepted_terms_version.trim()
      ? rec.accepted_terms_version.trim()
      : null;
  const acceptedAt =
    typeof rec.terms_accepted_at === "string" && rec.terms_accepted_at.trim()
      ? rec.terms_accepted_at.trim()
      : null;

  const identityStatus = normalizeIdentityStatus(
    rec.identity_verification_status,
  );

  // Delegate to `evaluateProviderReadiness` using the authoritative boolean/enum outcomes
  // from Postgres so route resolution, blocking structure, and nextAction are 100% unified.
  return evaluateProviderReadiness({
    hasProviderProfile,
    providerId,
    isAccountActive: activeAccountEntry
      ? activeAccountEntry.status === "completed"
      : hasProviderProfile,
    accountStatus:
      activeAccountEntry?.status === "completed" ? "active" : "suspended",
    fullName: personalEntry?.status === "completed" ? "ok" : "",
    displayName: profEntry?.status === "completed" ? "ok" : "",
    city: profEntry?.status === "completed" ? "ok" : "",
    area: profEntry?.status === "completed" ? "ok" : "",
    headlineAr: profEntry?.status === "completed" ? "valid headline" : "",
    bioAr:
      profEntry?.status === "completed"
        ? "valid professional bio exceeding twenty characters"
        : "",
    skills: profEntry?.status === "completed" ? ["skill"] : [],
    primaryCategoryId:
      specEntry?.status === "completed"
        ? "active-category"
        : specEntry?.detailCode === "category_inactive"
          ? "inactive-category"
          : "",
    isPrimaryCategoryActive: specEntry?.status === "completed",
    primarySpecialization:
      specEntry?.status === "completed" ? "specialization" : "",
    identityVerificationStatus: identityStatus,
    identityRejectionReason:
      identityEntry?.detailCode === "identity_rejected"
        ? identityEntry.reasonText
        : null,
    identityResubmissionInstructions:
      identityEntry?.detailCode === "identity_resubmission_required"
        ? identityEntry.reasonText
        : null,
    providerTermsAcceptedAt: acceptedAt,
    providerTermsVersion: acceptedVersion,
    currentTermsVersion,
    requirePaymentMethod: rec.require_payment_method !== false,
    activePaymentMethodsCount: Number(rec.active_payment_methods_count ?? 0),
    serviceCreationRestricted: Boolean(rec.service_creation_restricted),
    servicePublicationRestricted: Boolean(rec.service_publication_restricted),
    serviceRestrictionReason:
      (typeof rec.service_restriction_reason === "string"
        ? rec.service_restriction_reason
        : null) ?? restrictionEntry?.reasonText ?? null,
    serviceRestrictedAt:
      typeof rec.service_restricted_at === "string"
        ? rec.service_restricted_at
        : null,
    qualificationsCount: optMap.get("qualifications")?.count ?? 0,
    portfolioCount: optMap.get("portfolio")?.count ?? 0,
    yearsOfExperience: optMap.get("experience")?.count ?? 0,
    experienceSummary: optMap.get("experience")?.completed
      ? "configured experience summary"
      : "",
    publishedServicesCount: Number(rec.published_services_count ?? 0),
    draftServicesCount: Number(rec.draft_services_count ?? 0),
    inactiveServicesCount: Number(rec.inactive_services_count ?? 0),
  });
}

export type ServiceEligibilityDbErrorCode =
  | "PROVIDER_NOT_ELIGIBLE_CREATE"
  | "PROVIDER_NOT_ELIGIBLE_PUBLISH"
  | "PROVIDER_ACCOUNT_SUSPENDED"
  | "CATEGORY_INACTIVE"
  | "SUBCATEGORY_INACTIVE"
  | null;

/**
 * Safely classifies deterministic PostgreSQL trigger/RLS errors from WP02
 * enforcement without leaking internal SQL details.
 */
export function parseServiceEligibilityDbError(
  rawMessage?: string | null,
): { code: ServiceEligibilityDbErrorCode; reasonCode: string | null } {
  const msg = String(rawMessage ?? "");

  const createMatch = msg.match(/PROVIDER_NOT_ELIGIBLE_CREATE:([a-z0-9_]+)/i);
  if (createMatch) {
    return {
      code: "PROVIDER_NOT_ELIGIBLE_CREATE",
      reasonCode: createMatch[1] ?? null,
    };
  }

  const publishMatch = msg.match(/PROVIDER_NOT_ELIGIBLE_PUBLISH:([a-z0-9_]+)/i);
  if (publishMatch) {
    return {
      code: "PROVIDER_NOT_ELIGIBLE_PUBLISH",
      reasonCode: publishMatch[1] ?? null,
    };
  }

  if (msg.includes("PROVIDER_ACCOUNT_SUSPENDED:")) {
    return { code: "PROVIDER_ACCOUNT_SUSPENDED", reasonCode: "account_suspended" };
  }
  if (msg.includes("CATEGORY_INACTIVE:")) {
    return { code: "CATEGORY_INACTIVE", reasonCode: "category_inactive" };
  }
  if (msg.includes("SUBCATEGORY_INACTIVE:")) {
    return {
      code: "SUBCATEGORY_INACTIVE",
      reasonCode: "subcategory_inactive",
    };
  }

  return { code: null, reasonCode: null };
}
