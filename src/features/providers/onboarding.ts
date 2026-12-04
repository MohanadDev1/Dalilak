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
  | "experience"
  | "service"
  | "portfolio";

export const PROVIDER_ONBOARDING_STAGES: readonly ProviderOnboardingStageId[] = [
  "basic",
  "expertise",
  "identity",
  "experience",
  "service",
  "portfolio",
] as const;

export type ProviderRequiredFieldKey =
  | "displayName"
  | "location"
  | "primaryCategory"
  | "primarySpecialization"
  | "headline"
  | "bio"
  | "skills"
  | "identityDocument"
  | "firstService";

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
  /** Strictly computed from required fields: `Math.round((completedRequiredCount / totalRequiredCount) * 100)` */
  percentage: number;
  completedRequiredCount: number;
  totalRequiredCount: number;
  /** True when all 7 required provider profile fields are complete (required before publishing a service) */
  isCoreProfileReady: boolean;
  /** True when all 8 required fields (7 profile fields + at least 1 valid service) are complete */
  isReadyToPublish: boolean;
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
 * actual required fields (never from arbitrary step counts or fabricated values).
 *
 * Required fields (8 total):
 * - Stage 1 (`basic`): `displayName`, `location` (city + area)
 * - Stage 2 (`expertise`): `primaryCategory`, `primarySpecialization`, `headline`, `bio`, `skills`
 * - Stage 4 (`service`): `firstService` (at least 1 valid draft or published service)
 *
 * Optional / Recommended enhancements (per current Dalilak platform rules):
 * - Stage 3 (`experience`): `yearsOfExperience` / `experienceSummary` and `qualifications`
 * - Stage 5 (`portfolio`): `portfolio_items` showcase projects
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
    { key: "firstService", stage: "service", isComplete: hasFirstService },
  ];

  const totalRequiredCount = fieldChecks.length;
  const completedRequiredCount = fieldChecks.filter((f) => f.isComplete).length;
  const percentage = Math.round(
    (completedRequiredCount / totalRequiredCount) * 100,
  );

  const missingRequiredFields = fieldChecks.filter((f) => !f.isComplete);
  const isCoreProfileReady = fieldChecks
    .filter((f) => f.key !== "firstService" && f.key !== "identityDocument")
    .every((f) => f.isComplete);
  const isReadyToPublish = missingRequiredFields.length === 0;

  const qualificationsCount = input.qualificationsCount ?? 0;
  const portfolioCount = input.portfolioCount ?? 0;
  const hasExperienceDetails =
    (Number(input.yearsOfExperience) || 0) > 0 ||
    (input.experienceSummary?.trim().length ?? 0) >= 10 ||
    qualificationsCount > 0;

  const stages: readonly ProviderOnboardingStageSummary[] =
    PROVIDER_ONBOARDING_STAGES.map((stageId) => {
      const stageRequired = fieldChecks.filter((f) => f.stage === stageId);
      const requiredTotal = stageRequired.length;
      const requiredCompleted = stageRequired.filter((f) => f.isComplete).length;
      const isOptional = requiredTotal === 0;

      const hasOptionalProgress =
        stageId === "experience"
          ? hasExperienceDetails
          : stageId === "portfolio"
            ? portfolioCount > 0
            : false;

      return {
        id: stageId,
        isOptional,
        requiredTotal,
        requiredCompleted,
        isComplete: isOptional
          ? hasOptionalProgress
          : requiredCompleted === requiredTotal,
        hasOptionalProgress,
      };
    });

  const firstIncompleteRequired = missingRequiredFields[0]?.stage;
  const recommendedNextStage: ProviderOnboardingStageId =
    firstIncompleteRequired ?? "portfolio";

  return {
    percentage,
    completedRequiredCount,
    totalRequiredCount,
    isCoreProfileReady,
    isReadyToPublish,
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
