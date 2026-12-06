import type { IdentityVerificationStatus } from "@/features/identity-verification/constants";
import type { ServicePricingModel } from "@/types";
import {
  MIN_DISPLAY_NAME_LENGTH,
  MIN_HEADLINE_LENGTH,
  MIN_PROVIDER_BIO_LENGTH,
  MIN_SPECIALIZATION_LENGTH,
} from "./constants";

export type ProviderOnboardingStageId =
  | "basic"
  | "expertise"
  | "identity"
  | "terms"
  | "payment"
  | "optional"
  | "readiness"
  | "service";

export const PROVIDER_ONBOARDING_STAGES: readonly ProviderOnboardingStageId[] = [
  "basic",
  "expertise",
  "identity",
  "terms",
  "payment",
  "optional",
  "readiness",
  "service",
] as const;

/**
 * Maps current and legacy `?step=` query values cleanly to canonical onboarding stages.
 */
export function resolveOnboardingStageParam(
  rawStep?: string | null,
): ProviderOnboardingStageId | undefined {
  if (!rawStep) return undefined;
  const trimmed = rawStep.trim();
  if ((PROVIDER_ONBOARDING_STAGES as readonly string[]).includes(trimmed)) {
    return trimmed as ProviderOnboardingStageId;
  }
  if (trimmed === "experience" || trimmed === "portfolio") {
    return "optional";
  }
  return undefined;
}

/**
 * Sequential previous-stage helper. Uses canonical index order so no stage
 * (such as `identity`) is ever skipped when clicking Previous.
 */
export function getPreviousOnboardingStage(
  currentStage: ProviderOnboardingStageId,
): ProviderOnboardingStageId | null {
  const index = PROVIDER_ONBOARDING_STAGES.indexOf(currentStage);
  if (index <= 0) return null;
  return PROVIDER_ONBOARDING_STAGES[index - 1] ?? null;
}

export function getNextOnboardingStage(
  currentStage: ProviderOnboardingStageId,
): ProviderOnboardingStageId | null {
  const index = PROVIDER_ONBOARDING_STAGES.indexOf(currentStage);
  if (index < 0 || index >= PROVIDER_ONBOARDING_STAGES.length - 1) return null;
  return PROVIDER_ONBOARDING_STAGES[index + 1] ?? null;
}

export type ProviderRequiredFieldKey =
  | "displayName"
  | "location"
  | "primaryCategory"
  | "primarySpecialization"
  | "headline"
  | "bio"
  | "skills"
  | "identityDocument"
  | "providerTerms"
  | "paymentMethod";

const SUBMITTED_OR_APPROVED_IDENTITY_STATUSES = new Set<string>([
  "submitted",
  "screening_pending",
  "screening_completed",
  "under_review",
  "approved",
]);

export interface ProviderOnboardingFieldCheck {
  key: ProviderRequiredFieldKey;
  stage: ProviderOnboardingStageId;
  isComplete: boolean;
}

export interface ProviderOnboardingStageSummary {
  id: ProviderOnboardingStageId;
  isOptional: boolean;
  requiredTotal: number;
  requiredCompleted: number;
  isComplete: boolean;
  hasOptionalProgress: boolean;
}

export interface ProviderOnboardingReadiness {
  /** Strictly computed from mandatory profile onboarding fields: `Math.round((completedRequiredCount / totalRequiredCount) * 100)` */
  percentage: number;
  completedRequiredCount: number;
  totalRequiredCount: number;
  /** True when core basic + expertise profile fields are complete */
  isCoreProfileReady: boolean;
  /** True when all provider-controlled onboarding prerequisites (basic, expertise, identity submission, terms, payment) are complete — NEVER circularly blocked by `firstService` */
  isReadyToPublish: boolean;
  /** True when at least one publication-ready service exists (Stage 8, after readiness) */
  hasFirstService: boolean;
  /** True when authoritative WP02 service creation eligibility passes (approved identity + terms + payment + no restriction) */
  canCreateFirstService: boolean;
  fieldChecks: readonly ProviderOnboardingFieldCheck[];
  missingRequiredFields: readonly ProviderOnboardingFieldCheck[];
  stages: readonly ProviderOnboardingStageSummary[];
  optionalStatus: {
    hasExperienceDetails: boolean;
    qualificationsCount: number;
    portfolioCount: number;
  };
  recommendedNextStage: ProviderOnboardingStageId;
}

export interface ProviderServiceReadinessCandidate {
  titleAr?: string | null;
  descriptionAr?: string | null;
  categoryId?: string | null;
  pricingModel?: ServicePricingModel | null;
  priceAmount?: number | null;
}

export interface ProviderOnboardingReadinessInput {
  displayName: string | null | undefined;
  city: string | null | undefined;
  area: string | null | undefined;
  primaryCategoryId: string | null | undefined;
  primarySpecialization: string | null | undefined;
  headlineAr: string | null | undefined;
  headlineEn: string | null | undefined;
  bioAr: string | null | undefined;
  bioEn: string | null | undefined;
  skills: readonly string[] | null | undefined;
  yearsOfExperience?: number | null;
  experienceSummary?: string | null;
  qualificationsCount?: number;
  services?: readonly ProviderServiceReadinessCandidate[];
  validServicesCount?: number;
  portfolioCount?: number;
  /** Provider identity verification status (`not_submitted` -> requires upload during onboarding). */
  identityVerificationStatus?: IdentityVerificationStatus | string | null;
  /** Whether current provider terms version has been accepted (optional for backward compatibility). */
  providerTermsAccepted?: boolean;
  /** Whether platform policy requires an active payment-receiving method. */
  requirePaymentMethod?: boolean;
  /** Count of active valid payment-receiving methods (optional for backward compatibility). */
  activePaymentMethodsCount?: number;
  /** Whether the provider profile has already been published. */
  isPublished?: boolean;
  /** Authoritative WP02 `canCreateService` flag when available. */
  canCreateService?: boolean;
}

/**
 * Checks whether an individual service meets minimum publication-ready data fields
 * (title >= 3 chars, description >= 15 chars, category selected, and valid pricing —
 * allowing `custom_quote` services with or without a numeric `priceAmount`).
 */
export function isServiceCandidateReady(
  service: ProviderServiceReadinessCandidate,
): boolean {
  const titleLen = service.titleAr?.trim().length ?? 0;
  const descLen = service.descriptionAr?.trim().length ?? 0;
  const hasCategory = Boolean(service.categoryId?.trim());
  const isCustomQuote = service.pricingModel === "custom_quote";
  const hasNumericPrice =
    service.priceAmount !== null &&
    service.priceAmount !== undefined &&
    Number.isFinite(Number(service.priceAmount)) &&
    Number(service.priceAmount) >= 0;
  const hasValidPrice = isCustomQuote
    ? service.priceAmount === null ||
      service.priceAmount === undefined ||
      hasNumericPrice
    : hasNumericPrice;

  return titleLen >= 3 && descLen >= 15 && hasCategory && hasValidPrice;
}

/**
 * Deterministically evaluates provider onboarding completion strictly from
 * actual dependency order without circular requirements:
 *
 * 1. `basic`: `displayName`, `location` (city + area)
 * 2. `expertise`: `primaryCategory`, `primarySpecialization`, `headline`, `bio`, `skills`
 * 3. `identity`: `identityDocument` (submitted or approved)
 * 4. `terms`: `providerTerms` (mandatory server-side acceptance)
 * 5. `payment`: `paymentMethod` (active payment-receiving method when required by policy)
 * 6. `optional`: optional qualifications, experience, and portfolio (never blocks readiness)
 * 7. `readiness`: profile readiness review & publication (does NOT require a service first!)
 * 8. `service`: first service creation (unlocked once WP02 `canCreateService` is true)
 */
export function evaluateProviderOnboardingReadiness(
  input: ProviderOnboardingReadinessInput,
): ProviderOnboardingReadiness {
  const cleanSkills = Array.isArray(input.skills)
    ? input.skills.map((s) => s.trim()).filter(Boolean)
    : [];

  const computedValidServicesCount =
    typeof input.validServicesCount === "number"
      ? input.validServicesCount
      : (input.services ?? []).filter(isServiceCandidateReady).length;

  const hasDisplayName =
    (input.displayName?.trim().length ?? 0) >= MIN_DISPLAY_NAME_LENGTH;

  const hasLocation =
    (input.city?.trim().length ?? 0) >= 2 &&
    (input.area?.trim().length ?? 0) >= 2;

  const hasPrimaryCategory = Boolean(input.primaryCategoryId?.trim());

  const hasPrimarySpecialization =
    (input.primarySpecialization?.trim().length ?? 0) >=
    MIN_SPECIALIZATION_LENGTH;

  const hasHeadline =
    (input.headlineAr?.trim().length ?? 0) >= MIN_HEADLINE_LENGTH ||
    (input.headlineEn?.trim().length ?? 0) >= MIN_HEADLINE_LENGTH;

  const hasBio =
    (input.bioAr?.trim().length ?? 0) >= MIN_PROVIDER_BIO_LENGTH ||
    (input.bioEn?.trim().length ?? 0) >= MIN_PROVIDER_BIO_LENGTH;

  const hasSkills = cleanSkills.length >= 1;

  const hasIdentityDocument =
    input.identityVerificationStatus === undefined
      ? true
      : SUBMITTED_OR_APPROVED_IDENTITY_STATUSES.has(
          String(input.identityVerificationStatus ?? "not_submitted"),
        );

  const hasProviderTerms =
    input.providerTermsAccepted === undefined
      ? true
      : Boolean(input.providerTermsAccepted);

  const requirePayment = input.requirePaymentMethod !== false;
  const hasPaymentMethod =
    input.activePaymentMethodsCount === undefined
      ? true
      : !requirePayment || input.activePaymentMethodsCount > 0;

  const hasFirstService = computedValidServicesCount >= 1;

  const fieldChecks: readonly ProviderOnboardingFieldCheck[] = [
    { key: "displayName", stage: "basic", isComplete: hasDisplayName },
    { key: "location", stage: "basic", isComplete: hasLocation },
    {
      key: "primaryCategory",
      stage: "expertise",
      isComplete: hasPrimaryCategory,
    },
    {
      key: "primarySpecialization",
      stage: "expertise",
      isComplete: hasPrimarySpecialization,
    },
    { key: "headline", stage: "expertise", isComplete: hasHeadline },
    { key: "bio", stage: "expertise", isComplete: hasBio },
    { key: "skills", stage: "expertise", isComplete: hasSkills },
    {
      key: "identityDocument",
      stage: "identity",
      isComplete: hasIdentityDocument,
    },
    {
      key: "providerTerms",
      stage: "terms",
      isComplete: hasProviderTerms,
    },
    {
      key: "paymentMethod",
      stage: "payment",
      isComplete: hasPaymentMethod,
    },
  ];

  const totalRequiredCount = fieldChecks.length;
  const completedRequiredCount = fieldChecks.filter((f) => f.isComplete).length;
  const percentage = Math.round(
    (completedRequiredCount / totalRequiredCount) * 100,
  );

  const missingRequiredFields = fieldChecks.filter((f) => !f.isComplete);
  const isCoreProfileReady = fieldChecks
    .filter((f) => f.stage === "basic" || f.stage === "expertise")
    .every((f) => f.isComplete);
  const isReadyToPublish = missingRequiredFields.length === 0;

  const canCreateFirstService =
    typeof input.canCreateService === "boolean"
      ? input.canCreateService
      : isReadyToPublish &&
        (input.identityVerificationStatus === undefined ||
          input.identityVerificationStatus === "approved");

  const qualificationsCount = input.qualificationsCount ?? 0;
  const portfolioCount = input.portfolioCount ?? 0;
  const hasExperienceDetails =
    (Number(input.yearsOfExperience) || 0) > 0 ||
    (input.experienceSummary?.trim().length ?? 0) >= 10 ||
    qualificationsCount > 0;
  const hasOptionalProgress = hasExperienceDetails || portfolioCount > 0;

  const stages: readonly ProviderOnboardingStageSummary[] =
    PROVIDER_ONBOARDING_STAGES.map((stageId) => {
      if (stageId === "optional") {
        return {
          id: stageId,
          isOptional: true,
          requiredTotal: 0,
          requiredCompleted: 0,
          isComplete: hasOptionalProgress,
          hasOptionalProgress,
        };
      }

      if (stageId === "readiness") {
        const readinessDone = isReadyToPublish && Boolean(input.isPublished);
        return {
          id: stageId,
          isOptional: false,
          requiredTotal: 1,
          requiredCompleted: readinessDone ? 1 : 0,
          isComplete: readinessDone,
          hasOptionalProgress: isReadyToPublish,
        };
      }

      if (stageId === "service") {
        return {
          id: stageId,
          isOptional: false,
          requiredTotal: 1,
          requiredCompleted: hasFirstService ? 1 : 0,
          isComplete: hasFirstService,
          hasOptionalProgress: false,
        };
      }

      const stageRequired = fieldChecks.filter((f) => f.stage === stageId);
      const requiredTotal = stageRequired.length;
      const requiredCompleted = stageRequired.filter((f) => f.isComplete).length;

      return {
        id: stageId,
        isOptional: false,
        requiredTotal,
        requiredCompleted,
        isComplete: requiredCompleted === requiredTotal,
        hasOptionalProgress: false,
      };
    });

  const firstIncompleteRequired = missingRequiredFields[0]?.stage;
  const recommendedNextStage: ProviderOnboardingStageId =
    firstIncompleteRequired ??
    (!input.isPublished
      ? "readiness"
      : !hasFirstService
        ? "service"
        : "readiness");

  return {
    percentage,
    completedRequiredCount,
    totalRequiredCount,
    isCoreProfileReady,
    isReadyToPublish,
    hasFirstService,
    canCreateFirstService,
    fieldChecks,
    missingRequiredFields,
    stages,
    optionalStatus: {
      hasExperienceDetails,
      qualificationsCount,
      portfolioCount,
    },
    recommendedNextStage,
  };
}
