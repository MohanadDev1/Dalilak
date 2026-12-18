export const MIN_SEARCH_QUERY_LENGTH = 1;
export const MAX_SEARCH_QUERY_LENGTH = 120;
export const MAX_SEARCH_TOKENS = 10;
export const DEFAULT_SEARCH_PAGE_SIZE = 24;
export const MAX_SEARCH_PAGE_SIZE = 48;
export const DEFAULT_SEARCH_RESULTS_LIMIT = 36;
export const ALL_SCOPE_SECTION_LIMIT = 12;

export const SEARCH_SCOPES = ["all", "services", "providers"] as const;
export const DEFAULT_SEARCH_SCOPE = "all" as const;

export const SEARCH_SORT_OPTIONS = [
  "relevance",
  "price_asc",
  "price_desc",
  "experience",
  "rating",
  "newest",
] as const;
export const DEFAULT_SEARCH_SORT_OPTION = "relevance" as const;

export const EXPERIENCE_FILTER_OPTIONS = [1, 3, 5, 10] as const;

export const SEARCH_MATCH_REASONS = [
  "serviceName",
  "providerName",
  "specialty",
  "category",
  "subcategory",
  "keyword",
] as const;

export const SEARCH_FIELD_WEIGHTS = {
  serviceName: 45,
  providerName: 45,
  specialty: 36,
  subcategory: 32,
  category: 28,
  skill: 30,
  keyword: 18,
  location: 14,
} as const;

/**
 * Common Arabic and English connectors, honorifics, and generic marketplace nouns.
 * When a multi-word query contains both specific domain terms and generic words
 * (e.g., "خدمات الترجمة" or "Eng. Tariq" or "tutoring services"), core domain
 * tokens are required to match while generic terms contribute bonus relevance.
 */
export const SEARCH_STOP_WORDS: ReadonlySet<string> = new Set([
  // Arabic connectors, prepositions, and honorifics
  "في",
  "من",
  "على",
  "الي",
  "الى",
  "عن",
  "مع",
  "او",
  "ان",
  "ما",
  "هل",
  "هذا",
  "هذه",
  "م",
  "د",
  "ا",
  // Arabic generic marketplace nouns (normalized: ة -> ه, أ/إ -> ا, ى -> ي)
  "خدمه",
  "خدمات",
  "الخدمه",
  "الخدمات",
  "مقدم",
  "مقدمي",
  "مقدمو",
  "مختص",
  "مختصين",
  "خبير",
  "خبراء",
  // English connectors, prepositions, and honorifics
  "in",
  "for",
  "of",
  "and",
  "or",
  "the",
  "a",
  "an",
  "to",
  "with",
  "by",
  "at",
  "on",
  "eng",
  "dr",
  "mr",
  "ms",
  "prof",
  // English generic marketplace nouns
  "service",
  "services",
  "provider",
  "providers",
  "specialist",
  "specialists",
  "expert",
  "experts",
]);

/**
 * Explicit column projections for public search queries.
 * Ensures private account fields (`phone`, `contact_email`, `role`, `preferred_locale`,
 * or private qualification documents) are never requested from the database.
 */
export const PUBLIC_PROVIDER_SEARCH_COLUMNS =
  "id, user_id, slug, display_name, headline_ar, headline_en, bio_ar, bio_en, primary_category_id, primary_specialization, skills, years_of_experience, experience_summary, city, area, delivery_preference, location_id, verification_status, verified_at, is_available, is_published, created_at, updated_at" as const;

export const PUBLIC_SERVICE_SEARCH_COLUMNS =
  "id, provider_id, category_id, subcategory_id, location_id, slug, title_ar, title_en, description_ar, description_en, pricing_model, price_amount, currency_code, pricing_unit, delivery_mode, delivery_type, city, area, cover_image_url, status, is_active, created_at, updated_at" as const;

export const PUBLIC_PROFILE_SEARCH_COLUMNS =
  "id, full_name, avatar_url, bio, city, area, location_id, created_at" as const;

export const SEARCH_ERROR_CODES = {
  INVALID_QUERY: "INVALID_QUERY",
  RATE_LIMITED: "RATE_LIMITED",
  SEARCH_FAILED: "SEARCH_FAILED",
} as const;
