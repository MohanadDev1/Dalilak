import { z } from "zod";

import {
  ALLOWED_AVATAR_MIME_TYPES,
  MAX_AREA_LENGTH,
  MAX_AVATAR_SIZE_BYTES,
  MAX_BIO_LENGTH,
  MAX_CITY_LENGTH,
  MAX_FULL_NAME_LENGTH,
  MIN_AREA_LENGTH,
  MIN_CITY_LENGTH,
  MIN_FULL_NAME_LENGTH,
  PHONE_REGEX,
} from "./constants";
import type { AllowedAvatarMimeType, ProfileValidationMessages } from "./types";

const DEFAULT_PROFILE_VALIDATION_MESSAGES: ProfileValidationMessages = {
  required: "This field is required.",
  invalidEmail: "Please enter a valid email address.",
  fullNameMinLength: `Full name must be at least ${MIN_FULL_NAME_LENGTH} characters.`,
  fullNameMaxLength: `Full name cannot exceed ${MAX_FULL_NAME_LENGTH} characters.`,
  bioMaxLength: `Short biography cannot exceed ${MAX_BIO_LENGTH} characters.`,
  cityMinLength: `City name must be at least ${MIN_CITY_LENGTH} characters.`,
  cityMaxLength: `City name cannot exceed ${MAX_CITY_LENGTH} characters.`,
  areaMinLength: `Area name must be at least ${MIN_AREA_LENGTH} characters.`,
  areaMaxLength: `Area name cannot exceed ${MAX_AREA_LENGTH} characters.`,
  invalidPhone:
    "Please enter a valid phone number (7 to 15 digits, optional leading +).",
  avatarInvalidType:
    "Unsupported file format. Please upload a JPEG, PNG, or WebP image.",
  avatarTooLarge: "Profile image exceeds the 2 MB size limit.",
};

function resolveMessages(
  messages?: Partial<ProfileValidationMessages>,
): ProfileValidationMessages {
  return {
    ...DEFAULT_PROFILE_VALIDATION_MESSAGES,
    ...messages,
  };
}

/**
 * Creates a localized Zod validation schema for updating a personal user profile.
 * Shared between the client `ProfileEditForm` and the server `updateUserProfileAction`.
 */
export function createUpdateUserProfileSchema(
  messages?: Partial<ProfileValidationMessages>,
) {
  const m = resolveMessages(messages);

  return z.object({
    fullName: z
      .string()
      .trim()
      .min(1, { message: m.required })
      .min(MIN_FULL_NAME_LENGTH, { message: m.fullNameMinLength })
      .max(MAX_FULL_NAME_LENGTH, { message: m.fullNameMaxLength }),
    bio: z
      .string()
      .trim()
      .max(MAX_BIO_LENGTH, { message: m.bioMaxLength }),
    city: z
      .string()
      .trim()
      .max(MAX_CITY_LENGTH, { message: m.cityMaxLength })
      .refine((val) => val.length === 0 || val.length >= MIN_CITY_LENGTH, {
        message: m.cityMinLength,
      }),
    area: z
      .string()
      .trim()
      .max(MAX_AREA_LENGTH, { message: m.areaMaxLength })
      .refine((val) => val.length === 0 || val.length >= MIN_AREA_LENGTH, {
        message: m.areaMinLength,
      }),
    phone: z
      .string()
      .trim()
      .refine((val) => val.length === 0 || PHONE_REGEX.test(val), {
        message: m.invalidPhone,
      }),
    contactEmail: z
      .string()
      .trim()
      .refine(
        (val) => val.length === 0 || z.string().email().safeParse(val).success,
        {
          message: m.invalidEmail,
        },
      ),
    isPhoneVisible: z.boolean(),
    isEmailVisible: z.boolean(),
    preferredLocale: z.enum(["ar", "en"]),
  });
}

export const updateUserProfileSchema = createUpdateUserProfileSchema();
export type UpdateUserProfileFormValues = z.infer<
  typeof updateUserProfileSchema
>;

/**
 * Validates profile image file metadata (MIME type and byte size) on both client and server.
 */
export function validateAvatarFileMetadata(
  file: { type: string; size: number },
  messages?: Partial<
    Pick<ProfileValidationMessages, "avatarInvalidType" | "avatarTooLarge">
  >,
): { valid: true; mimeType: AllowedAvatarMimeType } | { valid: false; code: "AVATAR_INVALID_TYPE" | "AVATAR_TOO_LARGE"; message: string } {
  const m = resolveMessages(messages);

  if (
    !(ALLOWED_AVATAR_MIME_TYPES as readonly string[]).includes(file.type)
  ) {
    return {
      valid: false,
      code: "AVATAR_INVALID_TYPE",
      message: m.avatarInvalidType,
    };
  }

  if (file.size <= 0 || file.size > MAX_AVATAR_SIZE_BYTES) {
    return {
      valid: false,
      code: "AVATAR_TOO_LARGE",
      message: m.avatarTooLarge,
    };
  }

  return {
    valid: true,
    mimeType: file.type as AllowedAvatarMimeType,
  };
}
