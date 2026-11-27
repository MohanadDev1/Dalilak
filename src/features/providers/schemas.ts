import { z } from "zod";

import {
  MAX_AREA_LENGTH,
  MAX_CITY_LENGTH,
  MIN_AREA_LENGTH,
  MIN_CITY_LENGTH,
} from "@/features/users/constants";
import {
  ALLOWED_DOCUMENT_MIME_TYPES,
  MAX_DISPLAY_NAME_LENGTH,
  MAX_DOCUMENT_SIZE_BYTES,
  MAX_EXPERIENCE_SUMMARY_LENGTH,
  MAX_EXPERIENCE_YEARS,
  MAX_HEADLINE_LENGTH,
  MAX_PROVIDER_BIO_LENGTH,
  MAX_QUALIFICATION_TITLE_LENGTH,
  MAX_SKILL_TAG_LENGTH,
  MAX_SKILLS_COUNT,
  MAX_SPECIALIZATION_LENGTH,
  MIN_DISPLAY_NAME_LENGTH,
  MIN_HEADLINE_LENGTH,
  MIN_PROVIDER_BIO_LENGTH,
  MIN_QUALIFICATION_TITLE_LENGTH,
  MIN_SPECIALIZATION_LENGTH,
  SLUG_REGEX,
} from "./constants";
import type {
  AllowedDocumentMimeType,
  ProviderValidationMessages,
} from "./types";

const DEFAULT_PROVIDER_VALIDATION_MESSAGES: ProviderValidationMessages = {
  required: "This field is required.",
  displayNameMinLength: `Professional display name must be at least ${MIN_DISPLAY_NAME_LENGTH} characters.`,
  displayNameMaxLength: `Professional display name cannot exceed ${MAX_DISPLAY_NAME_LENGTH} characters.`,
  slugInvalid:
    "Public profile slug must use lowercase letters, numbers, and hyphens only.",
  headlineMinLength: `Professional headline must be at least ${MIN_HEADLINE_LENGTH} characters.`,
  headlineMaxLength: `Professional headline cannot exceed ${MAX_HEADLINE_LENGTH} characters.`,
  providerBioMinLength: `Professional biography must be at least ${MIN_PROVIDER_BIO_LENGTH} characters.`,
  providerBioMaxLength: `Professional biography cannot exceed ${MAX_PROVIDER_BIO_LENGTH} characters.`,
  specializationMinLength: `Primary specialization must be at least ${MIN_SPECIALIZATION_LENGTH} characters.`,
  specializationMaxLength: `Primary specialization cannot exceed ${MAX_SPECIALIZATION_LENGTH} characters.`,
  experienceRange: `Years of experience must be between 0 and ${MAX_EXPERIENCE_YEARS}.`,
  experienceSummaryMaxLength: `Experience description cannot exceed ${MAX_EXPERIENCE_SUMMARY_LENGTH} characters.`,
  cityMinLength: `City name must be at least ${MIN_CITY_LENGTH} characters.`,
  cityMaxLength: `City name cannot exceed ${MAX_CITY_LENGTH} characters.`,
  areaMinLength: `Area name must be at least ${MIN_AREA_LENGTH} characters.`,
  areaMaxLength: `Area name cannot exceed ${MAX_AREA_LENGTH} characters.`,
  skillsLimit: `You can add up to ${MAX_SKILLS_COUNT} skills.`,
  qualificationTitleRequired: `Qualification title must be between ${MIN_QUALIFICATION_TITLE_LENGTH} and ${MAX_QUALIFICATION_TITLE_LENGTH} characters.`,
  institutionRequired: `Institution name must be between ${MIN_QUALIFICATION_TITLE_LENGTH} and ${MAX_QUALIFICATION_TITLE_LENGTH} characters.`,
  issueYearRange: "Issue year must be between 1950 and 2100.",
  documentInvalidType:
    "Unsupported document format. Upload a PDF, JPEG, PNG, or WebP file.",
  documentTooLarge: "Supporting document exceeds the 5 MB size limit.",
};

function resolveMessages(
  messages?: Partial<ProviderValidationMessages>,
): ProviderValidationMessages {
  return {
    ...DEFAULT_PROVIDER_VALIDATION_MESSAGES,
    ...messages,
  };
}

/**
 * Creates a localized Zod validation schema for creating or updating a Provider Profile.
 * Enforces T-008 rules including strictly supporting `"in_person" | "remote" | "both"` delivery preferences.
 */
export function createUpsertProviderProfileSchema(
  messages?: Partial<ProviderValidationMessages>,
) {
  const m = resolveMessages(messages);

  return z
    .object({
      displayName: z
        .string()
        .trim()
        .min(MIN_DISPLAY_NAME_LENGTH, { message: m.displayNameMinLength })
        .max(MAX_DISPLAY_NAME_LENGTH, { message: m.displayNameMaxLength }),
      slug: z
        .string()
        .trim()
        .toLowerCase()
        .min(2, { message: m.slugInvalid })
        .max(80, { message: m.slugInvalid })
        .regex(SLUG_REGEX, { message: m.slugInvalid }),
      primaryCategoryId: z.string().trim(),
      primarySpecialization: z
        .string()
        .trim()
        .min(MIN_SPECIALIZATION_LENGTH, { message: m.specializationMinLength })
        .max(MAX_SPECIALIZATION_LENGTH, { message: m.specializationMaxLength }),
      headlineAr: z
        .string()
        .trim()
        .max(MAX_HEADLINE_LENGTH, { message: m.headlineMaxLength }),
      headlineEn: z
        .string()
        .trim()
        .max(MAX_HEADLINE_LENGTH, { message: m.headlineMaxLength }),
      bioAr: z
        .string()
        .trim()
        .max(MAX_PROVIDER_BIO_LENGTH, { message: m.providerBioMaxLength }),
      bioEn: z
        .string()
        .trim()
        .max(MAX_PROVIDER_BIO_LENGTH, { message: m.providerBioMaxLength }),
      yearsOfExperience: z
        .number({ invalid_type_error: m.experienceRange })
        .int({ message: m.experienceRange })
        .min(0, { message: m.experienceRange })
        .max(MAX_EXPERIENCE_YEARS, { message: m.experienceRange }),
      experienceSummary: z
        .string()
        .trim()
        .max(MAX_EXPERIENCE_SUMMARY_LENGTH, {
          message: m.experienceSummaryMaxLength,
        }),
      skills: z
        .array(z.string().trim().min(1).max(MAX_SKILL_TAG_LENGTH))
        .max(MAX_SKILLS_COUNT, { message: m.skillsLimit }),
      city: z
        .string()
        .trim()
        .min(MIN_CITY_LENGTH, { message: m.cityMinLength })
        .max(MAX_CITY_LENGTH, { message: m.cityMaxLength }),
      area: z
        .string()
        .trim()
        .min(MIN_AREA_LENGTH, { message: m.areaMinLength })
        .max(MAX_AREA_LENGTH, { message: m.areaMaxLength }),
      deliveryPreference: z.enum(["in_person", "remote", "both"]),
      isAvailable: z.boolean(),
      isPublished: z.boolean(),
    })
    .refine(
      (data) =>
        data.headlineAr.trim().length >= MIN_HEADLINE_LENGTH ||
        data.headlineEn.trim().length >= MIN_HEADLINE_LENGTH,
      {
        path: ["headlineAr"],
        message: m.headlineMinLength,
      },
    )
    .refine(
      (data) =>
        data.bioAr.trim().length >= MIN_PROVIDER_BIO_LENGTH ||
        data.bioEn.trim().length >= MIN_PROVIDER_BIO_LENGTH,
      {
        path: ["bioAr"],
        message: m.providerBioMinLength,
      },
    );
}

export const upsertProviderProfileSchema = createUpsertProviderProfileSchema();
export type UpsertProviderProfileFormValues = z.infer<
  typeof upsertProviderProfileSchema
>;

/**
 * Draft-safe Zod schema for incremental step-by-step onboarding saves.
 * Respects all PostgreSQL `CHECK` constraints while permitting unfinished
 * optional/later-stage fields to remain empty (`null` in DB) until ready to publish.
 */
export function createProviderOnboardingDraftSchema(
  messages?: Partial<ProviderValidationMessages>,
) {
  const m = resolveMessages(messages);

  return z.object({
    displayName: z
      .string()
      .trim()
      .min(MIN_DISPLAY_NAME_LENGTH, { message: m.displayNameMinLength })
      .max(MAX_DISPLAY_NAME_LENGTH, { message: m.displayNameMaxLength }),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .min(2, { message: m.slugInvalid })
      .max(80, { message: m.slugInvalid })
      .regex(SLUG_REGEX, { message: m.slugInvalid }),
    primaryCategoryId: z.string().trim().default(""),
    primarySpecialization: z
      .string()
      .trim()
      .max(MAX_SPECIALIZATION_LENGTH, { message: m.specializationMaxLength })
      .refine(
        (val) => val.length === 0 || val.length >= MIN_SPECIALIZATION_LENGTH,
        { message: m.specializationMinLength },
      )
      .default(""),
    headlineAr: z
      .string()
      .trim()
      .max(MAX_HEADLINE_LENGTH, { message: m.headlineMaxLength })
      .default(""),
    headlineEn: z
      .string()
      .trim()
      .max(MAX_HEADLINE_LENGTH, { message: m.headlineMaxLength })
      .default(""),
    bioAr: z
      .string()
      .trim()
      .max(MAX_PROVIDER_BIO_LENGTH, { message: m.providerBioMaxLength })
      .default(""),
    bioEn: z
      .string()
      .trim()
      .max(MAX_PROVIDER_BIO_LENGTH, { message: m.providerBioMaxLength })
      .default(""),
    yearsOfExperience: z.coerce
      .number({ invalid_type_error: m.experienceRange })
      .int({ message: m.experienceRange })
      .min(0, { message: m.experienceRange })
      .max(MAX_EXPERIENCE_YEARS, { message: m.experienceRange })
      .default(0),
    experienceSummary: z
      .string()
      .trim()
      .max(MAX_EXPERIENCE_SUMMARY_LENGTH, {
        message: m.experienceSummaryMaxLength,
      })
      .default(""),
    skills: z
      .array(z.string().trim().min(1).max(MAX_SKILL_TAG_LENGTH))
      .max(MAX_SKILLS_COUNT, { message: m.skillsLimit })
      .default([]),
    city: z
      .string()
      .trim()
      .max(MAX_CITY_LENGTH, { message: m.cityMaxLength })
      .refine((val) => val.length === 0 || val.length >= MIN_CITY_LENGTH, {
        message: m.cityMinLength,
      })
      .default(""),
    area: z
      .string()
      .trim()
      .max(MAX_AREA_LENGTH, { message: m.areaMaxLength })
      .refine((val) => val.length === 0 || val.length >= MIN_AREA_LENGTH, {
        message: m.areaMinLength,
      })
      .default(""),
    deliveryPreference: z.enum(["in_person", "remote", "both"]).default("both"),
    isAvailable: z.boolean().default(true),
  });
}

export const providerOnboardingDraftSchema =
  createProviderOnboardingDraftSchema();
export type ProviderOnboardingDraftInput = z.infer<
  typeof providerOnboardingDraftSchema
>;

/**
 * Creates a localized Zod validation schema for adding a provider qualification.
 */
export function createAddQualificationSchema(
  messages?: Partial<ProviderValidationMessages>,
) {
  const m = resolveMessages(messages);

  return z.object({
    title: z
      .string()
      .trim()
      .min(MIN_QUALIFICATION_TITLE_LENGTH, {
        message: m.qualificationTitleRequired,
      })
      .max(MAX_QUALIFICATION_TITLE_LENGTH, {
        message: m.qualificationTitleRequired,
      }),
    institutionName: z
      .string()
      .trim()
      .min(MIN_QUALIFICATION_TITLE_LENGTH, { message: m.institutionRequired })
      .max(MAX_QUALIFICATION_TITLE_LENGTH, { message: m.institutionRequired }),
    credentialType: z.enum([
      "academic_degree",
      "professional_license",
      "certificate",
      "training",
    ]),
    issueYear: z
      .string()
      .trim()
      .refine(
        (val) => {
          if (!val) return true;
          const num = Number(val);
          return Number.isInteger(num) && num >= 1950 && num <= 2100;
        },
        { message: m.issueYearRange },
      ),
  });
}

export const addQualificationSchema = createAddQualificationSchema();
export type AddQualificationFormValues = z.infer<typeof addQualificationSchema>;

/**
 * Validates private supporting document metadata (MIME type and byte size up to 5 MB).
 */
export function validateSupportingDocumentMetadata(
  file: { type: string; size: number },
  messages?: Partial<
    Pick<ProviderValidationMessages, "documentInvalidType" | "documentTooLarge">
  >,
):
  | { valid: true; mimeType: AllowedDocumentMimeType }
  | {
      valid: false;
      code: "DOCUMENT_INVALID_TYPE" | "DOCUMENT_TOO_LARGE";
      message: string;
    } {
  const m = resolveMessages(messages);

  if (
    !(ALLOWED_DOCUMENT_MIME_TYPES as readonly string[]).includes(file.type)
  ) {
    return {
      valid: false,
      code: "DOCUMENT_INVALID_TYPE",
      message: m.documentInvalidType,
    };
  }

  if (file.size <= 0 || file.size > MAX_DOCUMENT_SIZE_BYTES) {
    return {
      valid: false,
      code: "DOCUMENT_TOO_LARGE",
      message: m.documentTooLarge,
    };
  }

  return {
    valid: true,
    mimeType: file.type as AllowedDocumentMimeType,
  };
}
