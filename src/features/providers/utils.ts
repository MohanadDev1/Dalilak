import { YEMEN_CITIES_CATALOG } from "@/features/users/constants";
import { verifyImageMagicBytes } from "@/features/users/utils";
import type { Locale } from "@/types";
import {
  MIN_HEADLINE_LENGTH,
  MIN_PROVIDER_BIO_LENGTH,
  SLUG_REGEX,
} from "./constants";
import type {
  AllowedDocumentMimeType,
  ProviderCompletionState,
  ProviderCompletionStep,
  ProviderCompletionSummary,
} from "./types";

export interface ProviderCompletionInput {
  headlineAr: string | null | undefined;
  headlineEn: string | null | undefined;
  bioAr: string | null | undefined;
  bioEn: string | null | undefined;
  primarySpecialization: string | null | undefined;
  primaryCategoryId: string | null | undefined;
  skills: readonly string[];
  yearsOfExperience: number;
  experienceSummary: string | null | undefined;
  city: string | null | undefined;
  area: string | null | undefined;
  qualificationsCount: number;
}

/**
 * Computes the provider's professional profile completion progress across 7 core sections.
 */
export function calculateProviderProfileCompletion(
  input: ProviderCompletionInput,
): ProviderCompletionSummary {
  const hasHeadline =
    (input.headlineAr?.trim().length ?? 0) >= MIN_HEADLINE_LENGTH ||
    (input.headlineEn?.trim().length ?? 0) >= MIN_HEADLINE_LENGTH;

  const hasBio =
    (input.bioAr?.trim().length ?? 0) >= MIN_PROVIDER_BIO_LENGTH ||
    (input.bioEn?.trim().length ?? 0) >= MIN_PROVIDER_BIO_LENGTH;

  const hasSpecialization =
    (input.primarySpecialization?.trim().length ?? 0) >= 2 ||
    Boolean(input.primaryCategoryId?.trim());

  const hasSkills = input.skills.length > 0;

  const hasExperience =
    input.yearsOfExperience > 0 ||
    (input.experienceSummary?.trim().length ?? 0) >= 10;

  const hasLocation =
    (input.city?.trim().length ?? 0) >= 2 &&
    (input.area?.trim().length ?? 0) >= 2;

  const hasQualifications = input.qualificationsCount > 0;

  const steps: readonly ProviderCompletionStep[] = [
    { key: "headline", isComplete: hasHeadline },
    { key: "bio", isComplete: hasBio },
    { key: "specialization", isComplete: hasSpecialization },
    { key: "skills", isComplete: hasSkills },
    { key: "experience", isComplete: hasExperience },
    { key: "location", isComplete: hasLocation },
    { key: "qualifications", isComplete: hasQualifications },
  ];

  const totalCount = steps.length;
  const completedCount = steps.filter((step) => step.isComplete).length;
  const percentage = Math.round((completedCount / totalCount) * 100);

  let state: ProviderCompletionState = "incomplete";
  if (percentage === 100) {
    state = "complete";
  } else if (percentage >= 40) {
    state = "in_progress";
  }

  return {
    percentage,
    completedCount,
    totalCount,
    state,
    steps,
  };
}

/**
 * Generates a URL-safe lowercase kebab-case slug for a provider profile.
 */
export function generateProviderSlug(
  displayName: string,
  userIdFallback?: string,
): string {
  const asciiCandidate = displayName
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/[\s_-]+/g, "-")
    .replace(/^-+|-+$/g, "");

  const shortSuffix = userIdFallback
    ? userIdFallback.replace(/[^a-z0-9]/gi, "").slice(0, 6).toLowerCase()
    : "pro";

  if (asciiCandidate.length >= 2 && SLUG_REGEX.test(asciiCandidate)) {
    return shortSuffix
      ? `${asciiCandidate.slice(0, 50)}-${shortSuffix}`
      : asciiCandidate.slice(0, 60);
  }

  return `specialist-${shortSuffix || "member"}`;
}

/**
 * Verifies the binary file header (magic bytes) of a private supporting document
 * (`application/pdf` or `image/jpeg` / `image/png` / `image/webp`).
 */
export function verifySupportingDocumentMagicBytes(
  bytes: Uint8Array,
  expectedMimeType: AllowedDocumentMimeType,
): boolean {
  if (bytes.length < 12) {
    return false;
  }

  if (expectedMimeType === "application/pdf") {
    // %PDF- (25 50 44 46 2D)
    return (
      bytes[0] === 0x25 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x44 &&
      bytes[3] === 0x46 &&
      bytes[4] === 0x2d
    );
  }

  return verifyImageMagicBytes(bytes, expectedMimeType);
}

/**
 * Resolves a localized city and administrative area display string.
 * Matches known Yemeni cities/areas in `YEMEN_CITIES_CATALOG` to the active locale
 * while preserving custom user-entered strings.
 */
export function resolveLocalizedProviderLocation(
  city: string | null | undefined,
  area: string | null | undefined,
  locale: Locale,
): string {
  const rawCity = city?.trim() ?? "";
  const rawArea = area?.trim() ?? "";

  let localizedCity = rawCity;
  let localizedArea = rawArea;

  if (rawCity) {
    const cityKey = rawCity.toLowerCase();
    const matchedCity = YEMEN_CITIES_CATALOG.find(
      (c) =>
        c.slug.toLowerCase() === cityKey ||
        c.nameAr.toLowerCase() === cityKey ||
        c.nameEn.toLowerCase() === cityKey,
    );
    if (matchedCity) {
      localizedCity = locale === "ar" ? matchedCity.nameAr : matchedCity.nameEn;
    }
  }

  if (rawArea) {
    const areaKey = rawArea.toLowerCase();
    for (const c of YEMEN_CITIES_CATALOG) {
      const matchedArea = c.areas.find(
        (a) =>
          a.slug.toLowerCase() === areaKey ||
          a.nameAr.toLowerCase() === areaKey ||
          a.nameEn.toLowerCase() === areaKey,
      );
      if (matchedArea) {
        localizedArea =
          locale === "ar" ? matchedArea.nameAr : matchedArea.nameEn;
        break;
      }
    }
  }

  return [localizedCity, localizedArea].filter(Boolean).join(" — ");
}
