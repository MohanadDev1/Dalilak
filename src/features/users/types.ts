import type { Locale, PlatformRole } from "@/types";
import type {
  ALLOWED_AVATAR_MIME_TYPES,
  USER_PROFILE_ERROR_CODES,
} from "./constants";

export type AllowedAvatarMimeType = (typeof ALLOWED_AVATAR_MIME_TYPES)[number];

export type UserProfileErrorCode =
  (typeof USER_PROFILE_ERROR_CODES)[keyof typeof USER_PROFILE_ERROR_CODES];

export type ProfileCompletionStepKey =
  | "fullName"
  | "avatar"
  | "bio"
  | "location"
  | "contact";

export interface ProfileCompletionStep {
  key: ProfileCompletionStepKey;
  isComplete: boolean;
}

export type ProfileCompletionState = "incomplete" | "in_progress" | "complete";

export interface ProfileCompletionSummary {
  percentage: number;
  completedCount: number;
  totalCount: number;
  state: ProfileCompletionState;
  steps: readonly ProfileCompletionStep[];
}

export interface AreaCatalogItem {
  slug: string;
  nameAr: string;
  nameEn: string;
}

export interface CityCatalogItem {
  slug: string;
  nameAr: string;
  nameEn: string;
  areas: readonly AreaCatalogItem[];
}

/**
 * Authenticated user's personal profile view model.
 * Combines `public.profiles` fields with the server-verified auth email and
 * calculated profile completion status.
 */
export interface PersonalProfileViewModel {
  id: string;
  authEmail: string;
  fullName: string;
  avatarUrl: string | null;
  bio: string | null;
  city: string | null;
  area: string | null;
  locationId: string | null;
  phone: string | null;
  contactEmail: string | null;
  isPhoneVisible: boolean;
  isEmailVisible: boolean;
  role: PlatformRole;
  preferredLocale: Locale;
  createdAt: string;
  updatedAt: string;
  completion: ProfileCompletionSummary;
}

export interface ProfileValidationMessages {
  required: string;
  invalidEmail: string;
  fullNameMinLength: string;
  fullNameMaxLength: string;
  bioMaxLength: string;
  cityMinLength: string;
  cityMaxLength: string;
  areaMinLength: string;
  areaMaxLength: string;
  invalidPhone: string;
  avatarInvalidType: string;
  avatarTooLarge: string;
}
