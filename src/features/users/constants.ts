import type { CityCatalogItem } from "./types";

/**
 * User Profile & Storage constants.
 * Aligned with `20261110000003_foundation_profiles_and_providers.sql` and
 * `20261110000006_user_profile_management_and_storage.sql`.
 */

export const AVATARS_STORAGE_BUCKET = "avatars";

export const MAX_AVATAR_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB

export const ALLOWED_AVATAR_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export const MIME_TYPE_TO_EXTENSION: Readonly<Record<string, string>> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
} as const;

export const MIN_FULL_NAME_LENGTH = 2;
export const MAX_FULL_NAME_LENGTH = 120;

export const MAX_BIO_LENGTH = 500;

export const MIN_CITY_LENGTH = 2;
export const MAX_CITY_LENGTH = 80;

export const MIN_AREA_LENGTH = 2;
export const MAX_AREA_LENGTH = 100;

export const PHONE_REGEX = /^\+?[0-9]{7,15}$/;

export const USER_PROFILE_ERROR_CODES = {
  VALIDATION_ERROR: "VALIDATION_ERROR",
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  AVATAR_INVALID_TYPE: "AVATAR_INVALID_TYPE",
  AVATAR_TOO_LARGE: "AVATAR_TOO_LARGE",
  STORAGE_NOT_CONFIGURED: "STORAGE_NOT_CONFIGURED",
  UPDATE_FAILED: "UPDATE_FAILED",
} as const;

/**
 * Bilingual catalog of Yemeni Cities (Governorates) and Administrative Areas (Districts).
 * Used alongside `public.locations` rows for structured geographic selection.
 */
export const YEMEN_CITIES_CATALOG: readonly CityCatalogItem[] = [
  {
    slug: "sanaa",
    nameAr: "صنعاء",
    nameEn: "Sana'a",
    areas: [
      { slug: "sanaa-al-sabeen", nameAr: "مديرية السبعين", nameEn: "Al-Sabeen District" },
      { slug: "sanaa-maeen", nameAr: "مديرية معين", nameEn: "Ma'een District" },
      { slug: "sanaa-al-wahdah", nameAr: "مديرية الوحدة", nameEn: "Al-Wahdah District" },
      { slug: "sanaa-al-tahrir", nameAr: "مديرية التحرير", nameEn: "Al-Tahrir District" },
      { slug: "sanaa-shuub", nameAr: "مديرية شعوب", nameEn: "Shu'ub District" },
    ],
  },
  {
    slug: "aden",
    nameAr: "عدن",
    nameEn: "Aden",
    areas: [
      { slug: "aden-khormaksar", nameAr: "خور مكسر", nameEn: "Khormaksar" },
      { slug: "aden-al-mansoora", nameAr: "المنصورة", nameEn: "Al-Mansoora" },
      { slug: "aden-crater", nameAr: "كريتر (صيرة)", nameEn: "Crater (Sirah)" },
      { slug: "aden-al-mualla", nameAr: "المعلا", nameEn: "Al-Mualla" },
      { slug: "aden-sheikh-othman", nameAr: "الشيخ عثمان", nameEn: "Sheikh Othman" },
    ],
  },
  {
    slug: "taiz",
    nameAr: "تعز",
    nameEn: "Taiz",
    areas: [
      { slug: "taiz-al-qahirah", nameAr: "مديرية القاهرة", nameEn: "Al-Qahirah District" },
      { slug: "taiz-al-mudhaffar", nameAr: "مديرية المظفر", nameEn: "Al-Mudhaffar District" },
      { slug: "taiz-salh", nameAr: "مديرية صالة", nameEn: "Salh District" },
    ],
  },
  {
    slug: "hadramaut",
    nameAr: "حضرموت",
    nameEn: "Hadramaut",
    areas: [
      { slug: "hadramaut-mukalla", nameAr: "المكلا", nameEn: "Al-Mukalla" },
      { slug: "hadramaut-seiyun", nameAr: "سيئون", nameEn: "Seiyun" },
      { slug: "hadramaut-tarim", nameAr: "تريم", nameEn: "Tarim" },
    ],
  },
  {
    slug: "ibb",
    nameAr: "إب",
    nameEn: "Ibb",
    areas: [
      { slug: "ibb-al-dhihar", nameAr: "مديرية الظهار", nameEn: "Al-Dhihar District" },
      { slug: "ibb-al-mashannah", nameAr: "مديرية المشنة", nameEn: "Al-Mashannah District" },
    ],
  },
  {
    slug: "hudaydah",
    nameAr: "الحديدة",
    nameEn: "Al Hudaydah",
    areas: [
      { slug: "hudaydah-al-hali", nameAr: "مديرية الحالي", nameEn: "Al-Hali District" },
      { slug: "hudaydah-al-mina", nameAr: "مديرية الميناء", nameEn: "Al-Mina District" },
      { slug: "hudaydah-al-hawak", nameAr: "مديرية الحوك", nameEn: "Al-Hawak District" },
    ],
  },
  {
    slug: "marib",
    nameAr: "مأرب",
    nameEn: "Marib",
    areas: [
      { slug: "marib-city", nameAr: "مدينة مأرب", nameEn: "Marib City" },
      { slug: "marib-al-wadi", nameAr: "مديرية الوادي", nameEn: "Al-Wadi District" },
    ],
  },
  {
    slug: "dhamar",
    nameAr: "ذمار",
    nameEn: "Dhamar",
    areas: [
      { slug: "dhamar-city", nameAr: "مدينة ذمار", nameEn: "Dhamar City" },
      { slug: "dhamar-ans", nameAr: "مديرية عنس", nameEn: "Ans District" },
    ],
  },
] as const;
