import type {
  CategoryItem,
  CategoryWithSubcategories,
  SubcategoryItem,
} from "@/features/categories/types";
import type {
  ServiceItemViewModel,
  ServiceProviderSummary,
} from "@/features/services/types";
import { ROUTES } from "@/lib/constants";
import type { ProviderProfileRow, ServiceRow } from "@/types";
import { YEMEN_CITIES_CATALOG } from "@/features/users/constants";
import {
  DEFAULT_SEARCH_PAGE_SIZE,
  DEFAULT_SEARCH_SCOPE,
  DEFAULT_SEARCH_SORT_OPTION,
  MAX_SEARCH_PAGE_SIZE,
  MAX_SEARCH_QUERY_LENGTH,
  MAX_SEARCH_TOKENS,
  SEARCH_FIELD_WEIGHTS,
  SEARCH_SCOPES,
  SEARCH_SORT_OPTIONS,
  SEARCH_STOP_WORDS,
} from "./constants";
import { searchCategorySlugSchema } from "./schemas";
import type {
  BuildSearchHrefParams,
  MarketplaceSearchMetadata,
  NormalizedSearchCriteria,
  SearchMatchReason,
  SearchProviderResultItem,
  SearchQueryParams,
  SearchScope,
  SearchServiceResultItem,
  SearchSortOption,
  SearchSuggestionChip,
} from "./types";

const ARABIC_DIACRITICS_AND_TATWEEL_REGEX =
  /[\u0640\u064B-\u065F\u0670\u06D6-\u06ED]/g;
const ARABIC_ALEF_VARIANTS_REGEX = /[\u0622\u0623\u0625\u0671]/g;
const CONTROL_CHARS_REGEX =
  /[\u0000-\u001F\u007F-\u009F\u200B-\u200D\uFEFF]/g;
const UNSAFE_QUERY_CHARS_REGEX = /[<>\\;]/g;
const PUNCTUATION_SEPARATOR_REGEX =
  /[.,/#!$%^&*;:{}=\-_`~()?"'،؛؟«»[\]\\|<>+]+/g;

/**
 * Converts Eastern Arabic-Indic (`٠-٩`) and Extended Arabic-Indic (`۰-۹`) digits
 * to standard Western ASCII digits (`0-9`).
 */
export function normalizeDigits(input: string): string {
  return input
    .replace(/[\u0660-\u0669]/g, (char) =>
      String(char.charCodeAt(0) - 0x0660),
    )
    .replace(/[\u06F0-\u06F9]/g, (char) =>
      String(char.charCodeAt(0) - 0x06f0),
    );
}

/**
 * Sanitizes raw user search input by removing control characters, unsafe markup/SQL
 * characters, collapsing whitespace, and enforcing maximum query length.
 */
export function sanitizeSearchQuery(rawInput: unknown): string {
  if (typeof rawInput !== "string") {
    return "";
  }

  return rawInput
    .replace(CONTROL_CHARS_REGEX, "")
    .replace(UNSAFE_QUERY_CHARS_REGEX, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_SEARCH_QUERY_LENGTH);
}

/**
 * Normalizes Arabic and English text for resilient bilingual matching:
 * - Lowercases Latin characters
 * - Normalizes Arabic-Indic digits to ASCII digits
 * - Strips Arabic tashkeel (diacritics) and tatweel (kashida)
 * - Unifies Alef variants (`أ`, `إ`, `آ`, `ٱ` -> `ا`)
 * - Unifies Hamza on Waw (`ؤ` -> `و`), Hamza on Yeh (`ئ` -> `ي`), and Alef Maksura (`ى` -> `ي`)
 * - Unifies Teh Marbuta (`ة` -> `ه`)
 * - Replaces punctuation separators (`/`, `-`, `_`, etc.) with spaces
 */
export function normalizeSearchText(
  input: string | null | undefined,
): string {
  if (!input) {
    return "";
  }

  return normalizeDigits(input)
    .toLowerCase()
    .replace(CONTROL_CHARS_REGEX, "")
    .replace(ARABIC_DIACRITICS_AND_TATWEEL_REGEX, "")
    .replace(ARABIC_ALEF_VARIANTS_REGEX, "\u0627")
    .replace(/\u0624/g, "\u0648")
    .replace(/[\u0626\u0649]/g, "\u064A")
    .replace(/\u0629/g, "\u0647")
    .replace(PUNCTUATION_SEPARATOR_REGEX, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Returns candidate root variants for a single normalized search token.
 * Handles the Arabic definite article (`ال`) so `"الرياضيات"` matches `"رياضيات"`
 * and vice versa.
 */
export function getTokenMatchVariants(
  normalizedToken: string,
): readonly string[] {
  const trimmed = normalizedToken.trim();
  if (!trimmed) {
    return [];
  }

  const variants = new Set<string>([trimmed]);

  // Strip leading Arabic definite article "ال" when the remaining stem is >= 3 chars
  if (trimmed.startsWith("\u0627\u0644") && trimmed.length >= 5) {
    variants.add(trimmed.slice(2));
  }

  return Array.from(variants);
}

/**
 * Tokenizes a search query into normalized, deduplicated search terms.
 */
export function tokenizeSearchQuery(query: string): readonly string[] {
  const normalized = normalizeSearchText(query);
  if (!normalized) {
    return [];
  }

  const rawParts = normalized.split(" ").filter(Boolean);
  const uniqueTokens: string[] = [];
  const seen = new Set<string>();

  for (const part of rawParts) {
    if (seen.has(part)) {
      continue;
    }
    seen.add(part);
    uniqueTokens.push(part);
    if (uniqueTokens.length >= MAX_SEARCH_TOKENS) {
      break;
    }
  }

  return uniqueTokens;
}

/**
 * Resolves a valid `SearchScope` (`"all" | "services" | "providers"`).
 */
export function parseSearchScope(rawScope: unknown): SearchScope {
  if (
    typeof rawScope === "string" &&
    (SEARCH_SCOPES as readonly string[]).includes(rawScope)
  ) {
    return rawScope as SearchScope;
  }
  return DEFAULT_SEARCH_SCOPE;
}

/**
 * Resolves a valid `SearchSortOption`.
 */
export function parseSearchSortOption(rawSort: unknown): SearchSortOption {
  if (
    typeof rawSort === "string" &&
    (SEARCH_SORT_OPTIONS as readonly string[]).includes(rawSort)
  ) {
    return rawSort as SearchSortOption;
  }
  return DEFAULT_SEARCH_SORT_OPTION;
}

/**
 * Matches a candidate city against target criteria, cross-referencing bilingual catalogs.
 */
export function matchLocation(
  candidateCity: string | null | undefined,
  targetCity: string | null | undefined,
): boolean {
  if (!targetCity) return true;
  if (!candidateCity) return false;

  const normTarget = normalizeSearchText(targetCity);
  const normCandidate = normalizeSearchText(candidateCity);
  if (!normTarget || !normCandidate) return true;

  if (normCandidate.includes(normTarget) || normTarget.includes(normCandidate)) {
    return true;
  }

  // Cross-reference with YEMEN_CITIES_CATALOG
  const catalogMatch = YEMEN_CITIES_CATALOG.find((c) => {
    const normSlug = normalizeSearchText(c.slug);
    const normAr = normalizeSearchText(c.nameAr);
    const normEn = normalizeSearchText(c.nameEn);
    return (
      normTarget === normSlug ||
      normTarget === normAr ||
      normTarget === normEn
    );
  });

  if (catalogMatch) {
    const normSlug = normalizeSearchText(catalogMatch.slug);
    const normAr = normalizeSearchText(catalogMatch.nameAr);
    const normEn = normalizeSearchText(catalogMatch.nameEn);
    return (
      normCandidate === normSlug ||
      normCandidate === normAr ||
      normCandidate === normEn ||
      normCandidate.includes(normAr) ||
      normCandidate.includes(normEn)
    );
  }

  return false;
}

/**
 * Matches a candidate area/district against target criteria.
 */
export function matchArea(
  candidateArea: string | null | undefined,
  targetArea: string | null | undefined,
): boolean {
  if (!targetArea) return true;
  if (!candidateArea) return false;

  const normTarget = normalizeSearchText(targetArea);
  const normCandidate = normalizeSearchText(candidateArea);
  if (!normTarget || !normCandidate) return true;

  if (
    normCandidate.includes(normTarget) ||
    normTarget.includes(normCandidate)
  ) {
    return true;
  }

  // Cross-reference with YEMEN_CITIES_CATALOG areas for bilingual matching
  for (const city of YEMEN_CITIES_CATALOG) {
    for (const area of city.areas) {
      const normSlug = normalizeSearchText(area.slug);
      const normAr = normalizeSearchText(area.nameAr);
      const normEn = normalizeSearchText(area.nameEn);

      const targetMatches =
        normTarget === normSlug ||
        normTarget === normAr ||
        normTarget === normEn ||
        normTarget.includes(normAr) ||
        normAr.includes(normTarget) ||
        normTarget.includes(normEn) ||
        normEn.includes(normTarget);

      if (targetMatches) {
        if (
          normCandidate === normSlug ||
          normCandidate === normAr ||
          normCandidate === normEn ||
          normCandidate.includes(normAr) ||
          normAr.includes(normCandidate) ||
          normCandidate.includes(normEn) ||
          normEn.includes(normCandidate)
        ) {
          return true;
        }
      }
    }
  }

  return false;
}

/**
 * Normalizes and validates raw `SearchQueryParams` into a structured
 * `NormalizedSearchCriteria` object supporting all T-013 filters and sorting.
 */
export function parseNormalizedSearchCriteria(
  params: SearchQueryParams,
): NormalizedSearchCriteria {
  const rawQuery =
    typeof params.query === "string"
      ? params.query
      : typeof params.q === "string"
        ? params.q
        : "";
  const sanitizedQuery = sanitizeSearchQuery(rawQuery);
  const normalizedQuery = normalizeSearchText(sanitizedQuery);
  const tokens = tokenizeSearchQuery(sanitizedQuery);

  const nonStopTokens = tokens.filter(
    (token) => !SEARCH_STOP_WORDS.has(token) && token.length >= 2,
  );
  const coreTokens = nonStopTokens.length > 0 ? nonStopTokens : tokens;

  const scope = parseSearchScope(params.scope ?? params.type);

  const rawCat = params.categorySlug ?? params.category;
  const parsedCategory = rawCat
    ? searchCategorySlugSchema.safeParse(rawCat)
    : null;
  const categorySlug = parsedCategory?.success ? parsedCategory.data : null;

  const rawSub = params.subcategorySlug ?? params.subcategory;
  const parsedSubcategory = rawSub
    ? searchCategorySlugSchema.safeParse(rawSub)
    : null;
  const subcategorySlug = parsedSubcategory?.success
    ? parsedSubcategory.data
    : null;

  const city =
    typeof params.city === "string" && params.city.trim()
      ? params.city.trim().slice(0, 80)
      : null;

  const area =
    typeof params.area === "string" && params.area.trim()
      ? params.area.trim().slice(0, 80)
      : null;

  const deliveryType =
    params.deliveryType === "in_person" ||
    params.deliveryType === "remote" ||
    params.deliveryType === "both"
      ? params.deliveryType
      : null;

  const parsePositiveInt = (v: unknown): number | null => {
    if (typeof v === "number" && !isNaN(v) && v > 0) return Math.floor(v);
    if (
      typeof v === "string" &&
      v.trim() &&
      !isNaN(Number(v)) &&
      Number(v) > 0
    ) {
      return Math.floor(Number(v));
    }
    return null;
  };

  const parsePositiveNumber = (v: unknown): number | null => {
    if (typeof v === "number" && !isNaN(v) && v >= 0) return v;
    if (
      typeof v === "string" &&
      v.trim() &&
      !isNaN(Number(v)) &&
      Number(v) >= 0
    ) {
      return Number(v);
    }
    return null;
  };

  const minExperience = parsePositiveInt(params.minExperience ?? params.minExp);
  const minPrice = parsePositiveNumber(params.minPrice);
  const maxPrice = parsePositiveNumber(params.maxPrice);
  const minRating = parsePositiveNumber(params.minRating);
  const sort = parseSearchSortOption(params.sort);
  const page = Math.max(1, parsePositiveInt(params.page) ?? 1);
  const pageSize = Math.min(
    MAX_SEARCH_PAGE_SIZE,
    Math.max(1, parsePositiveInt(params.pageSize) ?? DEFAULT_SEARCH_PAGE_SIZE),
  );

  const hasActiveSearch = Boolean(
    normalizedQuery.length > 0 ||
      categorySlug ||
      subcategorySlug ||
      city ||
      area ||
      deliveryType ||
      minExperience !== null ||
      minPrice !== null ||
      maxPrice !== null ||
      minRating !== null ||
      sort !== "relevance",
  );

  return {
    rawQuery,
    sanitizedQuery,
    normalizedQuery,
    tokens,
    coreTokens,
    scope,
    categorySlug,
    subcategorySlug,
    city,
    area,
    deliveryType,
    minExperience,
    minPrice,
    maxPrice,
    minRating,
    sort,
    page,
    pageSize,
    hasActiveSearch,
  };
}

/**
 * Evaluates whether a single normalized field matches a token (or its stem variants).
 */
export function doesNormalizedFieldMatchToken(
  normalizedField: string,
  normalizedToken: string,
): boolean {
  if (!normalizedField || !normalizedToken) {
    return false;
  }

  const variants = getTokenMatchVariants(normalizedToken);
  return variants.some((variant) => normalizedField.includes(variant));
}

/**
 * Evaluates a single text field against the normalized full query and tokens,
 * returning a numeric field score and the set of matched tokens.
 */
function scoreFieldAgainstCriteria(
  rawFieldText: string | null | undefined,
  baseWeight: number,
  criteria: NormalizedSearchCriteria,
  matchedTokensAccumulator: Set<string>,
): number {
  const normalizedField = normalizeSearchText(rawFieldText);
  if (!normalizedField || !criteria.normalizedQuery) {
    return 0;
  }

  let score = 0;

  // 1. Full-phrase match bonus
  if (normalizedField === criteria.normalizedQuery) {
    score += baseWeight * 2.2;
  } else if (normalizedField.startsWith(criteria.normalizedQuery)) {
    score += baseWeight * 1.65;
  } else if (normalizedField.includes(criteria.normalizedQuery)) {
    score += baseWeight * 1.35;
  }

  // 2. Individual token matches
  const fieldWords = normalizedField.split(" ");
  let tokenHitsInField = 0;

  for (const token of criteria.tokens) {
    const variants = getTokenMatchVariants(token);
    let tokenMatchedHere = false;

    for (const variant of variants) {
      if (fieldWords.includes(variant)) {
        score += baseWeight * 0.9;
        tokenMatchedHere = true;
        break;
      }
      if (fieldWords.some((word) => word.startsWith(variant))) {
        score += baseWeight * 0.7;
        tokenMatchedHere = true;
        break;
      }
      if (normalizedField.includes(variant)) {
        score += baseWeight * 0.5;
        tokenMatchedHere = true;
        break;
      }
    }

    if (tokenMatchedHere) {
      tokenHitsInField += 1;
      matchedTokensAccumulator.add(token);
    }
  }

  // Bonus when multiple tokens co-occur in the same field
  if (tokenHitsInField > 1) {
    score += baseWeight * 0.35 * tokenHitsInField;
  }

  return Math.round(score);
}

/**
 * Checks if enough core tokens matched across all fields of an item to qualify
 * as a relevant result.
 */
function meetsTokenCoverageThreshold(
  criteria: NormalizedSearchCriteria,
  matchedTokens: ReadonlySet<string>,
): boolean {
  if (!criteria.normalizedQuery || criteria.tokens.length === 0) {
    return true;
  }

  const coreTokens = criteria.coreTokens ?? criteria.tokens ?? [];
  if (coreTokens.length === 0) {
    return matchedTokens.size > 0;
  }

  let matchedCoreCount = 0;
  for (const token of coreTokens) {
    if (matchedTokens.has(token)) {
      matchedCoreCount += 1;
    }
  }

  if (coreTokens.length <= 2) {
    return matchedCoreCount === coreTokens.length;
  }

  // For queries with 3+ core tokens, require at least 70% core token coverage
  return matchedCoreCount >= Math.ceil(coreTokens.length * 0.7);
}

/**
 * Finds active categories and subcategories that match the current search criteria.
 */
export function matchCategoriesAndSubcategories(
  categoriesWithSubs: readonly CategoryWithSubcategories[],
  criteria: NormalizedSearchCriteria,
): {
  matchedCategories: readonly CategoryItem[];
  matchedSubcategories: readonly SubcategoryItem[];
} {
  const matchedCategories: CategoryItem[] = [];
  const matchedSubcategories: SubcategoryItem[] = [];

  for (const cat of categoriesWithSubs) {
    if (!cat.isActive) {
      continue;
    }

    const categoryItem: CategoryItem = {
      id: cat.id,
      slug: cat.slug,
      nameAr: cat.nameAr,
      nameEn: cat.nameEn,
      descriptionAr: cat.descriptionAr,
      descriptionEn: cat.descriptionEn,
      iconName: cat.iconName,
      sortOrder: cat.sortOrder,
      isActive: cat.isActive,
    };

    const matchesExplicitCategorySlug =
      Boolean(criteria.categorySlug) && cat.slug === criteria.categorySlug;

    let matchesQueryText = false;
    if (criteria.normalizedQuery) {
      const catTokens = new Set<string>();
      const catScore =
        scoreFieldAgainstCriteria(
          cat.nameAr,
          SEARCH_FIELD_WEIGHTS.category,
          criteria,
          catTokens,
        ) +
        scoreFieldAgainstCriteria(
          cat.nameEn,
          SEARCH_FIELD_WEIGHTS.category,
          criteria,
          catTokens,
        );

      matchesQueryText =
        catScore > 0 && meetsTokenCoverageThreshold(criteria, catTokens);
    }

    if (matchesExplicitCategorySlug || matchesQueryText) {
      matchedCategories.push(categoryItem);
    }

    for (const sub of cat.subcategories) {
      if (!sub.isActive) {
        continue;
      }

      const matchesExplicitSubSlug =
        Boolean(criteria.subcategorySlug) &&
        sub.slug === criteria.subcategorySlug;

      let subMatchesQueryText = false;
      if (criteria.normalizedQuery) {
        const subTokens = new Set<string>();
        const subScore =
          scoreFieldAgainstCriteria(
            sub.nameAr,
            SEARCH_FIELD_WEIGHTS.subcategory,
            criteria,
            subTokens,
          ) +
          scoreFieldAgainstCriteria(
            sub.nameEn,
            SEARCH_FIELD_WEIGHTS.subcategory,
            criteria,
            subTokens,
          );

        subMatchesQueryText =
          subScore > 0 && meetsTokenCoverageThreshold(criteria, subTokens);
      }

      if (matchesExplicitSubSlug || subMatchesQueryText) {
        matchedSubcategories.push(sub);
      }
    }
  }

  return {
    matchedCategories,
    matchedSubcategories,
  };
}

/**
 * Generates quick-search suggestion chips from active categories and subcategories.
 */
export function buildSearchSuggestionChips(
  categoriesWithSubs: readonly CategoryWithSubcategories[],
  maxChips = 8,
): readonly SearchSuggestionChip[] {
  const chips: SearchSuggestionChip[] = [];

  // Prioritize the first subcategory of each active category for diverse coverage
  for (const cat of categoriesWithSubs) {
    if (!cat.isActive) {
      continue;
    }
    const firstActiveSub = cat.subcategories.find((s) => s.isActive);
    if (firstActiveSub) {
      chips.push({
        id: `sub-${firstActiveSub.id}`,
        labelAr: firstActiveSub.nameAr,
        labelEn: firstActiveSub.nameEn,
        query: firstActiveSub.nameAr,
        categorySlug: cat.slug,
        subcategorySlug: firstActiveSub.slug,
      });
    }
  }

  // Fill remaining slots with second subcategories
  for (const cat of categoriesWithSubs) {
    if (chips.length >= maxChips) {
      break;
    }
    if (!cat.isActive) {
      continue;
    }
    const secondActiveSub = cat.subcategories.filter((s) => s.isActive)[1];
    if (secondActiveSub) {
      chips.push({
        id: `sub-${secondActiveSub.id}`,
        labelAr: secondActiveSub.nameAr,
        labelEn: secondActiveSub.nameEn,
        query: secondActiveSub.nameAr,
        categorySlug: cat.slug,
        subcategorySlug: secondActiveSub.slug,
      });
    }
  }

  return chips.slice(0, maxChips);
}

/**
 * Scores a single `ServiceItemViewModel` against the normalized search criteria.
 * Supports matching by:
 * - Service name (`titleAr`, `titleEn`)
 * - Provider name (`provider.displayName`)
 * - Specialty (`provider.primarySpecialization`, `provider.headlineAr`, `provider.headlineEn`)
 * - Category & Subcategory (`category.nameAr/En`, `subcategory.nameAr/En`, or explicit slug filters)
 * - Relevant keywords (`descriptionAr`, `descriptionEn`, `pricingUnit`, `city`, `area`, `providerSkills`)
 */
export function scoreServiceItemForSearch(
  service: ServiceItemViewModel,
  providerSkills: readonly string[],
  criteria: NormalizedSearchCriteria,
): SearchServiceResultItem | null {
  // Enforce strict public visibility invariants
  if (service.status !== "published") {
    return null;
  }

  // Filter 1: Category
  if (
    criteria.categorySlug &&
    service.category?.slug !== criteria.categorySlug
  ) {
    return null;
  }

  // Filter 2: Subcategory
  if (
    criteria.subcategorySlug &&
    service.subcategory?.slug !== criteria.subcategorySlug
  ) {
    return null;
  }

  // Filter 3: City
  if (criteria.city) {
    const cityMatches =
      matchLocation(service.city, criteria.city) ||
      matchLocation(service.provider.city, criteria.city);
    if (!cityMatches) {
      return null;
    }
  }

  // Filter 4: Area / District
  if (criteria.area) {
    const areaMatches =
      matchArea(service.area, criteria.area) ||
      matchArea(service.provider.area, criteria.area);
    if (!areaMatches) {
      return null;
    }
  }

  // Filter 5: Service Delivery Mode
  if (criteria.deliveryType) {
    const sType = service.deliveryType;
    if (criteria.deliveryType === "remote") {
      if (sType !== "remote" && sType !== "both") {
        return null;
      }
    } else if (criteria.deliveryType === "in_person") {
      if (sType !== "in_person" && sType !== "both") {
        return null;
      }
    } else if (criteria.deliveryType === "both") {
      if (sType !== "both") {
        return null;
      }
    }
  }

  // Filter 6: Price Range
  if (criteria.minPrice !== null && criteria.minPrice > 0) {
    if (service.priceAmount === null || service.priceAmount < criteria.minPrice) {
      return null;
    }
  }

  if (criteria.maxPrice !== null && criteria.maxPrice > 0) {
    if (service.priceAmount === null || service.priceAmount > criteria.maxPrice) {
      return null;
    }
  }

  // Filter 7: Minimum Experience
  if (criteria.minExperience !== null && criteria.minExperience > 0) {
    if (service.provider.yearsOfExperience < criteria.minExperience) {
      return null;
    }
  }

  // Filter-only browse (no text query)
  if (!criteria.normalizedQuery) {
    const reasons: SearchMatchReason[] = [];
    if (criteria.subcategorySlug) {
      reasons.push("subcategory");
    }
    if (criteria.categorySlug) {
      reasons.push("category");
    }
    return {
      service,
      relevanceScore: service.provider.isVerified ? 110 : 100,
      matchedReasons: reasons.length > 0 ? reasons : ["category"],
    };
  }

  const matchedTokens = new Set<string>();
  const matchedReasons = new Set<SearchMatchReason>();
  let totalScore = 0;

  // 1. Service Name (titleAr, titleEn)
  const serviceNameScore =
    scoreFieldAgainstCriteria(
      service.titleAr,
      SEARCH_FIELD_WEIGHTS.serviceName,
      criteria,
      matchedTokens,
    ) +
    scoreFieldAgainstCriteria(
      service.titleEn,
      SEARCH_FIELD_WEIGHTS.serviceName,
      criteria,
      matchedTokens,
    );
  if (serviceNameScore > 0) {
    totalScore += serviceNameScore;
    matchedReasons.add("serviceName");
  }

  // 2. Provider Name
  const providerNameScore = scoreFieldAgainstCriteria(
    service.provider.displayName,
    SEARCH_FIELD_WEIGHTS.providerName,
    criteria,
    matchedTokens,
  );
  if (providerNameScore > 0) {
    totalScore += providerNameScore;
    matchedReasons.add("providerName");
  }

  // 3. Specialty (provider primarySpecialization & headlines)
  const specialtyScore =
    scoreFieldAgainstCriteria(
      service.provider.primarySpecialization,
      SEARCH_FIELD_WEIGHTS.specialty,
      criteria,
      matchedTokens,
    ) +
    scoreFieldAgainstCriteria(
      service.provider.headlineAr,
      SEARCH_FIELD_WEIGHTS.specialty,
      criteria,
      matchedTokens,
    ) +
    scoreFieldAgainstCriteria(
      service.provider.headlineEn,
      SEARCH_FIELD_WEIGHTS.specialty,
      criteria,
      matchedTokens,
    );
  if (specialtyScore > 0) {
    totalScore += specialtyScore;
    matchedReasons.add("specialty");
  }

  // 4. Subcategory
  if (service.subcategory) {
    const subcategoryScore =
      scoreFieldAgainstCriteria(
        service.subcategory.nameAr,
        SEARCH_FIELD_WEIGHTS.subcategory,
        criteria,
        matchedTokens,
      ) +
      scoreFieldAgainstCriteria(
        service.subcategory.nameEn,
        SEARCH_FIELD_WEIGHTS.subcategory,
        criteria,
        matchedTokens,
      ) +
      scoreFieldAgainstCriteria(
        service.subcategory.descriptionAr,
        SEARCH_FIELD_WEIGHTS.keyword,
        criteria,
        matchedTokens,
      ) +
      scoreFieldAgainstCriteria(
        service.subcategory.descriptionEn,
        SEARCH_FIELD_WEIGHTS.keyword,
        criteria,
        matchedTokens,
      );
    if (subcategoryScore > 0) {
      totalScore += subcategoryScore;
      matchedReasons.add("subcategory");
    }
  }

  // 5. Category
  if (service.category) {
    const categoryScore =
      scoreFieldAgainstCriteria(
        service.category.nameAr,
        SEARCH_FIELD_WEIGHTS.category,
        criteria,
        matchedTokens,
      ) +
      scoreFieldAgainstCriteria(
        service.category.nameEn,
        SEARCH_FIELD_WEIGHTS.category,
        criteria,
        matchedTokens,
      ) +
      scoreFieldAgainstCriteria(
        service.category.descriptionAr,
        SEARCH_FIELD_WEIGHTS.keyword,
        criteria,
        matchedTokens,
      ) +
      scoreFieldAgainstCriteria(
        service.category.descriptionEn,
        SEARCH_FIELD_WEIGHTS.keyword,
        criteria,
        matchedTokens,
      );
    if (categoryScore > 0) {
      totalScore += categoryScore;
      matchedReasons.add("category");
    }
  }

  // 6. Relevant Keywords (service descriptions, provider skills, location, pricing unit)
  const keywordScore =
    scoreFieldAgainstCriteria(
      service.descriptionAr,
      SEARCH_FIELD_WEIGHTS.keyword,
      criteria,
      matchedTokens,
    ) +
    scoreFieldAgainstCriteria(
      service.descriptionEn,
      SEARCH_FIELD_WEIGHTS.keyword,
      criteria,
      matchedTokens,
    ) +
    scoreFieldAgainstCriteria(
      providerSkills.join(" "),
      SEARCH_FIELD_WEIGHTS.skill,
      criteria,
      matchedTokens,
    ) +
    scoreFieldAgainstCriteria(
      service.city,
      SEARCH_FIELD_WEIGHTS.location,
      criteria,
      matchedTokens,
    ) +
    scoreFieldAgainstCriteria(
      service.area,
      SEARCH_FIELD_WEIGHTS.location,
      criteria,
      matchedTokens,
    ) +
    scoreFieldAgainstCriteria(
      service.pricingUnit,
      SEARCH_FIELD_WEIGHTS.location,
      criteria,
      matchedTokens,
    );
  if (keywordScore > 0) {
    totalScore += keywordScore;
    matchedReasons.add("keyword");
  }

  if (totalScore <= 0 || !meetsTokenCoverageThreshold(criteria, matchedTokens)) {
    return null;
  }

  // Full token coverage bonus & verified provider tie-break boost
  if (
    criteria.coreTokens.length > 1 &&
    criteria.coreTokens.every((t) => matchedTokens.has(t))
  ) {
    totalScore += 20;
  }
  if (service.provider.isVerified) {
    totalScore += 5;
  }

  return {
    service,
    relevanceScore: totalScore,
    matchedReasons: Array.from(matchedReasons),
  };
}

export interface ProviderSearchScoringCandidate {
  row: ProviderProfileRow;
  avatarUrl: string | null;
  fallbackCity: string | null;
  fallbackArea: string | null;
  primaryCategory: CategoryItem | null;
  publishedServices: readonly ServiceItemViewModel[];
}

/**
 * Scores a single published provider candidate against the normalized search criteria.
 * Supports matching by:
 * - Provider name (`display_name`)
 * - Specialty (`primary_specialization`, `headline_ar`, `headline_en`, `skills`)
 * - Service name (any of the provider's published services)
 * - Category & Subcategory (`primaryCategory` or any category/subcategory of the provider's published services)
 * - Relevant keywords (`bio_ar`, `bio_en`, `experience_summary`, `city`, `area`, service descriptions)
 */
export function scoreProviderForSearch(
  candidate: ProviderSearchScoringCandidate,
  criteria: NormalizedSearchCriteria,
): SearchProviderResultItem | null {
  const { row, primaryCategory, publishedServices } = candidate;

  // Enforce strict public visibility invariant
  if (!row.is_published) {
    return null;
  }

  const matchesCategoryFilter =
    !criteria.categorySlug ||
    primaryCategory?.slug === criteria.categorySlug ||
    publishedServices.some(
      (svc) => svc.category?.slug === criteria.categorySlug,
    );

  if (!matchesCategoryFilter) {
    return null;
  }

  const matchesSubcategoryFilter =
    !criteria.subcategorySlug ||
    publishedServices.some(
      (svc) => svc.subcategory?.slug === criteria.subcategorySlug,
    );

  if (!matchesSubcategoryFilter) {
    return null;
  }

  const skills = Array.isArray(row.skills) ? row.skills : [];
  const resolvedCity = row.city ?? candidate.fallbackCity ?? null;
  const resolvedArea = row.area ?? candidate.fallbackArea ?? null;
  const isVerified = row.verification_status === "verified";

  // Filter 3: City
  if (criteria.city && !matchLocation(resolvedCity, criteria.city)) {
    return null;
  }

  // Filter 4: Area / District
  if (criteria.area && !matchArea(resolvedArea, criteria.area)) {
    return null;
  }

  // Filter 5: Service Delivery Mode
  if (criteria.deliveryType) {
    const pPref = row.delivery_preference;
    if (criteria.deliveryType === "remote") {
      if (pPref !== "remote" && pPref !== "both") {
        return null;
      }
    } else if (criteria.deliveryType === "in_person") {
      if (pPref !== "in_person" && pPref !== "both") {
        return null;
      }
    } else if (criteria.deliveryType === "both") {
      if (pPref !== "both") {
        return null;
      }
    }
  }

  // Filter 6: Minimum Experience
  if (
    criteria.minExperience !== null &&
    criteria.minExperience > 0 &&
    row.years_of_experience < criteria.minExperience
  ) {
    return null;
  }

  // Filter 7: Price Range (must have at least one published service in price range)
  if (
    (criteria.minPrice !== null && criteria.minPrice > 0) ||
    (criteria.maxPrice !== null && criteria.maxPrice > 0)
  ) {
    const hasMatchingPrice = publishedServices.some((svc) => {
      if (svc.priceAmount === null) return false;
      if (criteria.minPrice !== null && svc.priceAmount < criteria.minPrice)
        return false;
      if (criteria.maxPrice !== null && svc.priceAmount > criteria.maxPrice)
        return false;
      return true;
    });
    if (!hasMatchingPrice) {
      return null;
    }
  }

  // Filter-only browse (no text query)
  if (!criteria.normalizedQuery) {
    const reasons: SearchMatchReason[] = [];
    if (criteria.subcategorySlug) {
      reasons.push("subcategory");
    }
    if (criteria.categorySlug) {
      reasons.push("category");
    }

    return {
      id: row.id,
      userId: row.user_id,
      slug: row.slug,
      displayName: row.display_name,
      avatarUrl: candidate.avatarUrl,
      headlineAr: row.headline_ar,
      headlineEn: row.headline_en,
      bioAr: row.bio_ar,
      bioEn: row.bio_en,
      primaryCategory,
      primarySpecialization: row.primary_specialization,
      skills,
      yearsOfExperience: row.years_of_experience,
      experienceSummary: row.experience_summary,
      city: resolvedCity,
      area: resolvedArea,
      deliveryPreference: row.delivery_preference ?? "both",
      verificationStatus: row.verification_status,
      isVerified,
      isAvailable: row.is_available,
      publishedServicesCount: publishedServices.length,
      matchingServices: publishedServices.slice(0, 2).map((s) => ({
        id: s.id,
        slug: s.slug,
        titleAr: s.titleAr,
        titleEn: s.titleEn,
      })),
      relevanceScore: isVerified ? 110 : 100,
      createdAt: row.created_at,
      matchedReasons: reasons.length > 0 ? reasons : ["category"],
    };
  }

  const matchedTokens = new Set<string>();
  const matchedReasons = new Set<SearchMatchReason>();
  let totalScore = 0;

  // 1. Provider Name
  const nameScore = scoreFieldAgainstCriteria(
    row.display_name,
    SEARCH_FIELD_WEIGHTS.providerName,
    criteria,
    matchedTokens,
  );
  if (nameScore > 0) {
    totalScore += nameScore;
    matchedReasons.add("providerName");
  }

  // 2. Specialty (primary_specialization, headline_ar, headline_en, skills)
  const specialtyScore =
    scoreFieldAgainstCriteria(
      row.primary_specialization,
      SEARCH_FIELD_WEIGHTS.specialty,
      criteria,
      matchedTokens,
    ) +
    scoreFieldAgainstCriteria(
      row.headline_ar,
      SEARCH_FIELD_WEIGHTS.specialty,
      criteria,
      matchedTokens,
    ) +
    scoreFieldAgainstCriteria(
      row.headline_en,
      SEARCH_FIELD_WEIGHTS.specialty,
      criteria,
      matchedTokens,
    ) +
    scoreFieldAgainstCriteria(
      skills.join(" "),
      SEARCH_FIELD_WEIGHTS.skill,
      criteria,
      matchedTokens,
    );
  if (specialtyScore > 0) {
    totalScore += specialtyScore;
    matchedReasons.add("specialty");
  }

  // 3. Primary Category
  if (primaryCategory) {
    const primaryCatScore =
      scoreFieldAgainstCriteria(
        primaryCategory.nameAr,
        SEARCH_FIELD_WEIGHTS.category,
        criteria,
        matchedTokens,
      ) +
      scoreFieldAgainstCriteria(
        primaryCategory.nameEn,
        SEARCH_FIELD_WEIGHTS.category,
        criteria,
        matchedTokens,
      ) +
      scoreFieldAgainstCriteria(
        primaryCategory.descriptionAr,
        SEARCH_FIELD_WEIGHTS.keyword,
        criteria,
        matchedTokens,
      ) +
      scoreFieldAgainstCriteria(
        primaryCategory.descriptionEn,
        SEARCH_FIELD_WEIGHTS.keyword,
        criteria,
        matchedTokens,
      );
    if (primaryCatScore > 0) {
      totalScore += primaryCatScore;
      matchedReasons.add("category");
    }
  }

  // 4. Published Services offered by this provider (Service name, Category, Subcategory, Keywords)
  const matchingServices: {
    id: string;
    slug: string;
    titleAr: string;
    titleEn: string | null;
    score: number;
  }[] = [];

  for (const svc of publishedServices) {
    const svcTokens = new Set<string>();
    const svcTitleScore =
      scoreFieldAgainstCriteria(
        svc.titleAr,
        SEARCH_FIELD_WEIGHTS.serviceName,
        criteria,
        svcTokens,
      ) +
      scoreFieldAgainstCriteria(
        svc.titleEn,
        SEARCH_FIELD_WEIGHTS.serviceName,
        criteria,
        svcTokens,
      );

    const svcSubScore = svc.subcategory
      ? scoreFieldAgainstCriteria(
          svc.subcategory.nameAr,
          SEARCH_FIELD_WEIGHTS.subcategory,
          criteria,
          svcTokens,
        ) +
        scoreFieldAgainstCriteria(
          svc.subcategory.nameEn,
          SEARCH_FIELD_WEIGHTS.subcategory,
          criteria,
          svcTokens,
        )
      : 0;

    const svcCatScore = svc.category
      ? scoreFieldAgainstCriteria(
          svc.category.nameAr,
          SEARCH_FIELD_WEIGHTS.category,
          criteria,
          svcTokens,
        ) +
        scoreFieldAgainstCriteria(
          svc.category.nameEn,
          SEARCH_FIELD_WEIGHTS.category,
          criteria,
          svcTokens,
        )
      : 0;

    const svcDescScore =
      scoreFieldAgainstCriteria(
        svc.descriptionAr,
        SEARCH_FIELD_WEIGHTS.keyword,
        criteria,
        svcTokens,
      ) +
      scoreFieldAgainstCriteria(
        svc.descriptionEn,
        SEARCH_FIELD_WEIGHTS.keyword,
        criteria,
        svcTokens,
      );

    for (const tok of svcTokens) {
      matchedTokens.add(tok);
    }

    if (svcTitleScore > 0) {
      matchedReasons.add("serviceName");
    }
    if (svcSubScore > 0) {
      matchedReasons.add("subcategory");
    }
    if (svcCatScore > 0) {
      matchedReasons.add("category");
    }
    if (svcDescScore > 0) {
      matchedReasons.add("keyword");
    }

    const combinedSvcScore =
      svcTitleScore + svcSubScore + svcCatScore + svcDescScore;
    if (combinedSvcScore > 0) {
      matchingServices.push({
        id: svc.id,
        slug: svc.slug,
        titleAr: svc.titleAr,
        titleEn: svc.titleEn,
        score: combinedSvcScore,
      });
    }
  }

  if (matchingServices.length > 0) {
    matchingServices.sort((a, b) => b.score - a.score);
    // Add top matching service contribution to provider score
    totalScore += Math.round((matchingServices[0]?.score ?? 0) * 0.75);
  }

  // 5. Provider Bio, Experience Summary, and Location Keywords
  const bioAndLocationScore =
    scoreFieldAgainstCriteria(
      row.bio_ar,
      SEARCH_FIELD_WEIGHTS.keyword,
      criteria,
      matchedTokens,
    ) +
    scoreFieldAgainstCriteria(
      row.bio_en,
      SEARCH_FIELD_WEIGHTS.keyword,
      criteria,
      matchedTokens,
    ) +
    scoreFieldAgainstCriteria(
      row.experience_summary,
      SEARCH_FIELD_WEIGHTS.keyword,
      criteria,
      matchedTokens,
    ) +
    scoreFieldAgainstCriteria(
      resolvedCity,
      SEARCH_FIELD_WEIGHTS.location,
      criteria,
      matchedTokens,
    ) +
    scoreFieldAgainstCriteria(
      resolvedArea,
      SEARCH_FIELD_WEIGHTS.location,
      criteria,
      matchedTokens,
    );
  if (bioAndLocationScore > 0) {
    totalScore += bioAndLocationScore;
    matchedReasons.add("keyword");
  }

  if (totalScore <= 0 || !meetsTokenCoverageThreshold(criteria, matchedTokens)) {
    return null;
  }

  if (
    criteria.coreTokens.length > 1 &&
    criteria.coreTokens.every((t) => matchedTokens.has(t))
  ) {
    totalScore += 20;
  }
  if (isVerified) {
    totalScore += 5;
  }

  return {
    id: row.id,
    userId: row.user_id,
    slug: row.slug,
    displayName: row.display_name,
    avatarUrl: candidate.avatarUrl,
    headlineAr: row.headline_ar,
    headlineEn: row.headline_en,
    bioAr: row.bio_ar,
    bioEn: row.bio_en,
    primaryCategory,
    primarySpecialization: row.primary_specialization,
    skills,
    yearsOfExperience: row.years_of_experience,
    experienceSummary: row.experience_summary,
    city: resolvedCity,
    area: resolvedArea,
    deliveryPreference: row.delivery_preference ?? "both",
    verificationStatus: row.verification_status,
    isVerified,
    isAvailable: row.is_available,
    publishedServicesCount: publishedServices.length,
    matchingServices: matchingServices.slice(0, 2).map((s) => ({
      id: s.id,
      slug: s.slug,
      titleAr: s.titleAr,
      titleEn: s.titleEn,
    })),
    relevanceScore: totalScore,
    createdAt: row.created_at,
    matchedReasons: Array.from(matchedReasons),
  };
}

/**
 * Pure orchestrator that joins published `ProviderProfileRow`s and `ServiceRow`s
 * with active categories/subcategories, enforces visibility rules, scores items,
 * and returns sorted service and provider results.
 */
export function rankAndFilterMarketplaceCatalog(params: {
  providerRows: readonly ProviderProfileRow[];
  serviceRows: readonly ServiceRow[];
  categoriesWithSubs: readonly CategoryWithSubcategories[];
  avatarByUserId: ReadonlyMap<string, string | null>;
  cityByUserId?: ReadonlyMap<string, string | null>;
  areaByUserId?: ReadonlyMap<string, string | null>;
  criteria: NormalizedSearchCriteria;
  /** Whether visible reviews exist in the catalog (enables rating filter/sort). */
  hasRatings?: boolean;
}): {
  services: readonly SearchServiceResultItem[];
  providers: readonly SearchProviderResultItem[];
  metadata: MarketplaceSearchMetadata;
} {
  const {
    providerRows,
    serviceRows,
    categoriesWithSubs,
    avatarByUserId,
    cityByUserId,
    areaByUserId,
    criteria,
  } = params;

  const categoryByIdOrSlug = new Map<string, CategoryItem>();
  const subcategoryByIdOrSlug = new Map<string, SubcategoryItem>();

  for (const cat of categoriesWithSubs) {
    if (!cat.isActive) {
      continue;
    }
    const categoryItem: CategoryItem = {
      id: cat.id,
      slug: cat.slug,
      nameAr: cat.nameAr,
      nameEn: cat.nameEn,
      descriptionAr: cat.descriptionAr,
      descriptionEn: cat.descriptionEn,
      iconName: cat.iconName,
      sortOrder: cat.sortOrder,
      isActive: cat.isActive,
    };
    categoryByIdOrSlug.set(cat.id, categoryItem);
    categoryByIdOrSlug.set(cat.slug, categoryItem);

    for (const sub of cat.subcategories) {
      if (!sub.isActive) {
        continue;
      }
      subcategoryByIdOrSlug.set(sub.id, sub);
      subcategoryByIdOrSlug.set(sub.slug, sub);
    }
  }

  // Index ONLY published providers (`is_published === true`)
  const publishedProviderById = new Map<string, ProviderProfileRow>();
  const providerSummaryById = new Map<string, ServiceProviderSummary>();

  for (const provider of providerRows) {
    if (!provider.is_published) {
      continue;
    }
    publishedProviderById.set(provider.id, provider);
    providerSummaryById.set(provider.id, {
      id: provider.id,
      userId: provider.user_id,
      slug: provider.slug,
      displayName: provider.display_name,
      avatarUrl: avatarByUserId.get(provider.user_id) ?? null,
      headlineAr: provider.headline_ar,
      headlineEn: provider.headline_en,
      primarySpecialization: provider.primary_specialization,
      city: provider.city ?? cityByUserId?.get(provider.user_id) ?? null,
      area: provider.area ?? areaByUserId?.get(provider.user_id) ?? null,
      yearsOfExperience: provider.years_of_experience,
      isAvailable: provider.is_available,
      isVerified: provider.verification_status === "verified",
    });
  }

  // Assemble published services belonging to published providers and active categories
  const publishedServicesByProviderId = new Map<
    string,
    ServiceItemViewModel[]
  >();
  const allPublishedServiceViewModels: {
    viewModel: ServiceItemViewModel;
    providerSkills: readonly string[];
  }[] = [];

  for (const row of serviceRows) {
    const resolvedStatus =
      row.status ?? (row.is_active ? "published" : "inactive");
    if (resolvedStatus !== "published" || !row.is_active) {
      continue;
    }

    const providerRow = publishedProviderById.get(row.provider_id);
    const providerSummary = providerSummaryById.get(row.provider_id);
    if (!providerRow || !providerSummary) {
      continue;
    }

    const category = categoryByIdOrSlug.get(row.category_id) ?? null;
    if (!category || !category.isActive) {
      continue;
    }

    const subcategory = row.subcategory_id
      ? (subcategoryByIdOrSlug.get(row.subcategory_id) ?? null)
      : null;

    if (row.subcategory_id && (!subcategory || !subcategory.isActive)) {
      continue;
    }

    const resolvedDeliveryType =
      row.delivery_type ??
      (row.delivery_mode === "remote"
        ? "remote"
        : row.delivery_mode === "onsite"
          ? "in_person"
          : "both");

    const serviceVm: ServiceItemViewModel = {
      id: row.id,
      slug: row.slug,
      providerId: row.provider_id,
      categoryId: row.category_id,
      subcategoryId: row.subcategory_id,
      titleAr: row.title_ar,
      titleEn: row.title_en,
      descriptionAr: row.description_ar,
      descriptionEn: row.description_en,
      pricingModel: row.pricing_model,
      priceAmount:
        row.price_amount !== null && row.price_amount !== undefined
          ? Number(row.price_amount)
          : null,
      currencyCode: row.currency_code?.trim() || "YER",
      pricingUnit: row.pricing_unit ?? null,
      deliveryMode: row.delivery_mode,
      deliveryType: resolvedDeliveryType,
      city: row.city ?? providerSummary.city ?? null,
      area: row.area ?? providerSummary.area ?? null,
      coverImageUrl: row.cover_image_url ?? null,
      status: "published",
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      category,
      subcategory,
      provider: providerSummary,
    };

    const existingList =
      publishedServicesByProviderId.get(row.provider_id) ?? [];
    existingList.push(serviceVm);
    publishedServicesByProviderId.set(row.provider_id, existingList);

    allPublishedServiceViewModels.push({
      viewModel: serviceVm,
      providerSkills: Array.isArray(providerRow.skills)
        ? providerRow.skills
        : [],
    });
  }

  // Compute catalog metadata to support data-driven filter suppression
  let minPriceInCatalog: number | null = null;
  let maxPriceInCatalog: number | null = null;
  for (const s of allPublishedServiceViewModels) {
    if (s.viewModel.priceAmount !== null && s.viewModel.priceAmount > 0) {
      if (minPriceInCatalog === null || s.viewModel.priceAmount < minPriceInCatalog) {
        minPriceInCatalog = s.viewModel.priceAmount;
      }
      if (maxPriceInCatalog === null || s.viewModel.priceAmount > maxPriceInCatalog) {
        maxPriceInCatalog = s.viewModel.priceAmount;
      }
    }
  }

  let maxExperienceInCatalog = 0;
  const cityCountMap = new Map<string, { slug: string; nameAr: string; nameEn: string; count: number }>();
  const areaList: { slug: string; nameAr: string; nameEn: string; citySlug: string }[] = [];

  for (const p of publishedProviderById.values()) {
    if (p.years_of_experience > maxExperienceInCatalog) {
      maxExperienceInCatalog = p.years_of_experience;
    }
    const pCity = p.city ?? cityByUserId?.get(p.user_id);
    if (pCity) {
      const cityItem = YEMEN_CITIES_CATALOG.find(
        (c) =>
          normalizeSearchText(c.slug) === normalizeSearchText(pCity) ||
          normalizeSearchText(c.nameAr) === normalizeSearchText(pCity) ||
          normalizeSearchText(c.nameEn) === normalizeSearchText(pCity),
      );
      const slug = cityItem?.slug ?? normalizeSearchText(pCity);
      const existing = cityCountMap.get(slug);
      if (existing) {
        existing.count += 1;
      } else {
        cityCountMap.set(slug, {
          slug,
          nameAr: cityItem?.nameAr ?? pCity,
          nameEn: cityItem?.nameEn ?? pCity,
          count: 1,
        });
      }
    }
  }

  // Populate all catalog cities and areas if available
  for (const city of YEMEN_CITIES_CATALOG) {
    if (!cityCountMap.has(city.slug)) {
      cityCountMap.set(city.slug, {
        slug: city.slug,
        nameAr: city.nameAr,
        nameEn: city.nameEn,
        count: 0,
      });
    }
    for (const a of city.areas) {
      areaList.push({
        slug: a.slug,
        nameAr: a.nameAr,
        nameEn: a.nameEn,
        citySlug: city.slug,
      });
    }
  }

  const metadata: MarketplaceSearchMetadata = {
    hasRatings: params.hasRatings ?? false,
    minPriceInCatalog,
    maxPriceInCatalog,
    availableCities: Array.from(cityCountMap.values()),
    availableAreas: areaList,
    maxExperienceInCatalog: Math.max(maxExperienceInCatalog, 15),
  };

  // Score & sort services
  const scoredServices: SearchServiceResultItem[] = [];
  for (const item of allPublishedServiceViewModels) {
    const scored = scoreServiceItemForSearch(
      item.viewModel,
      item.providerSkills,
      criteria,
    );
    if (scored) {
      scoredServices.push(scored);
    }
  }

  const sort = criteria.sort;

  scoredServices.sort((a, b) => {
    if (sort === "price_asc") {
      const priceA = a.service.priceAmount ?? Infinity;
      const priceB = b.service.priceAmount ?? Infinity;
      if (priceA !== priceB) return priceA - priceB;
      return b.relevanceScore - a.relevanceScore;
    }
    if (sort === "price_desc") {
      const priceA = a.service.priceAmount ?? -Infinity;
      const priceB = b.service.priceAmount ?? -Infinity;
      if (priceA !== priceB) return priceB - priceA;
      return b.relevanceScore - a.relevanceScore;
    }
    if (sort === "experience") {
      const expA = a.service.provider.yearsOfExperience;
      const expB = b.service.provider.yearsOfExperience;
      if (expA !== expB) return expB - expA;
      return b.relevanceScore - a.relevanceScore;
    }
    if (sort === "newest") {
      return (
        new Date(b.service.createdAt).getTime() -
        new Date(a.service.createdAt).getTime()
      );
    }
    // "relevance" (default)
    if (b.relevanceScore !== a.relevanceScore) {
      return b.relevanceScore - a.relevanceScore;
    }
    return (
      new Date(b.service.createdAt).getTime() -
      new Date(a.service.createdAt).getTime()
    );
  });

  // Score & sort providers
  const scoredProviders: SearchProviderResultItem[] = [];
  for (const providerRow of publishedProviderById.values()) {
    const primaryCategory = providerRow.primary_category_id
      ? (categoryByIdOrSlug.get(providerRow.primary_category_id) ?? null)
      : null;

    const scored = scoreProviderForSearch(
      {
        row: providerRow,
        avatarUrl: avatarByUserId.get(providerRow.user_id) ?? null,
        fallbackCity: cityByUserId?.get(providerRow.user_id) ?? null,
        fallbackArea: areaByUserId?.get(providerRow.user_id) ?? null,
        primaryCategory,
        publishedServices:
          publishedServicesByProviderId.get(providerRow.id) ?? [],
      },
      criteria,
    );

    if (scored) {
      scoredProviders.push(scored);
    }
  }

  scoredProviders.sort((a, b) => {
    if (sort === "experience") {
      if (b.yearsOfExperience !== a.yearsOfExperience) {
        return b.yearsOfExperience - a.yearsOfExperience;
      }
      return b.relevanceScore - a.relevanceScore;
    }
    if (sort === "price_asc") {
      const minPriceA =
        publishedServicesByProviderId.get(a.id)?.reduce((min, s) => {
          return s.priceAmount !== null && s.priceAmount < min
            ? s.priceAmount
            : min;
        }, Infinity) ?? Infinity;
      const minPriceB =
        publishedServicesByProviderId.get(b.id)?.reduce((min, s) => {
          return s.priceAmount !== null && s.priceAmount < min
            ? s.priceAmount
            : min;
        }, Infinity) ?? Infinity;
      if (minPriceA !== minPriceB) return minPriceA - minPriceB;
      return b.relevanceScore - a.relevanceScore;
    }
    if (sort === "price_desc") {
      const maxPriceA =
        publishedServicesByProviderId.get(a.id)?.reduce((max, s) => {
          return s.priceAmount !== null && s.priceAmount > max
            ? s.priceAmount
            : max;
        }, -Infinity) ?? -Infinity;
      const maxPriceB =
        publishedServicesByProviderId.get(b.id)?.reduce((max, s) => {
          return s.priceAmount !== null && s.priceAmount > max
            ? s.priceAmount
            : max;
        }, -Infinity) ?? -Infinity;
      if (maxPriceA !== maxPriceB) return maxPriceB - maxPriceA;
      return b.relevanceScore - a.relevanceScore;
    }
    if (sort === "newest") {
      return (
        new Date(b.createdAt ?? 0).getTime() -
        new Date(a.createdAt ?? 0).getTime()
      );
    }
    // "relevance" (default)
    if (b.relevanceScore !== a.relevanceScore) {
      return b.relevanceScore - a.relevanceScore;
    }
    return Number(b.isVerified) - Number(a.isVerified);
  });

  return {
    services: scoredServices,
    providers: scoredProviders,
    metadata,
  };
}

/**
 * Constructs a clean URL path for `/search` with only active parameters and filters.
 */
export function buildSearchHref(params: BuildSearchHrefParams): string {
  const searchParams = new URLSearchParams();
  const sanitized = sanitizeSearchQuery(params.query ?? "");

  if (sanitized) {
    searchParams.set("q", sanitized);
  }
  if (params.scope && params.scope !== DEFAULT_SEARCH_SCOPE) {
    searchParams.set("type", params.scope);
  }
  if (params.categorySlug) {
    searchParams.set("category", params.categorySlug);
  }
  if (params.subcategorySlug) {
    searchParams.set("subcategory", params.subcategorySlug);
  }
  if (params.city) {
    searchParams.set("city", params.city);
  }
  if (params.area) {
    searchParams.set("area", params.area);
  }
  if (params.deliveryType) {
    searchParams.set("deliveryType", params.deliveryType);
  }
  if (params.minExperience && params.minExperience > 0) {
    searchParams.set("minExp", String(params.minExperience));
  }
  if (
    params.minPrice !== null &&
    params.minPrice !== undefined &&
    params.minPrice > 0
  ) {
    searchParams.set("minPrice", String(params.minPrice));
  }
  if (
    params.maxPrice !== null &&
    params.maxPrice !== undefined &&
    params.maxPrice > 0
  ) {
    searchParams.set("maxPrice", String(params.maxPrice));
  }
  if (params.minRating && params.minRating > 0) {
    searchParams.set("minRating", String(params.minRating));
  }
  if (params.sort && params.sort !== DEFAULT_SEARCH_SORT_OPTION) {
    searchParams.set("sort", params.sort);
  }
  if (params.page && params.page > 1) {
    searchParams.set("page", String(Math.floor(params.page)));
  }

  const queryString = searchParams.toString();
  return queryString ? `${ROUTES.search}?${queryString}` : ROUTES.search;
}

/**
 * Resolves a city filter value (slug, Arabic name, or English name) into the
 * canonical catalog slug, or `null` when it is not part of the catalog.
 */
export function resolveCitySlug(value: string | null | undefined): string | null {
  const norm = normalizeSearchText(value);
  if (!norm) return null;
  const match = YEMEN_CITIES_CATALOG.find(
    (c) =>
      normalizeSearchText(c.slug) === norm ||
      normalizeSearchText(c.nameAr) === norm ||
      normalizeSearchText(c.nameEn) === norm,
  );
  return match?.slug ?? null;
}

function stripLocationNoise(normalized: string): string {
  return normalized
    .replace(/^\u0645\u062F\u064A\u0631\u064A\u0647\s+/, "")
    .replace(/\s+district$/, "")
    .trim();
}

/**
 * Expands a city/area filter (catalog slug, Arabic name, or English name) into
 * normalized aliases (`slug`, `nameAr`, `nameEn` + noise-stripped variants) so
 * the database can match the stored free-text city/area in any of those forms.
 */
export function resolveLocationAliases(
  value: string | null | undefined,
  kind: "city" | "area",
): string[] {
  const norm = normalizeSearchText(value);
  if (!norm) return [];

  const aliases = new Set<string>([norm, stripLocationNoise(norm)]);

  const register = (slug: string, nameAr: string, nameEn: string) => {
    for (const raw of [slug, nameAr, nameEn]) {
      const n = normalizeSearchText(raw);
      if (n) {
        aliases.add(n);
        aliases.add(stripLocationNoise(n));
      }
    }
  };

  if (kind === "city") {
    for (const city of YEMEN_CITIES_CATALOG) {
      const names = [city.slug, city.nameAr, city.nameEn].map(normalizeSearchText);
      if (names.includes(norm)) {
        register(city.slug, city.nameAr, city.nameEn);
      }
    }
  } else {
    for (const city of YEMEN_CITIES_CATALOG) {
      for (const area of city.areas) {
        const names = [area.slug, area.nameAr, area.nameEn].map(normalizeSearchText);
        if (names.includes(norm)) {
          register(area.slug, area.nameAr, area.nameEn);
        }
      }
    }
  }

  return Array.from(aliases).filter((a) => a.length >= 2);
}

/**
 * Builds catalog metadata (filter suppression data) from database aggregates.
 */
export function buildMarketplaceSearchMetadata(input: {
  hasRatings: boolean;
  minPrice: number | null;
  maxPrice: number | null;
  maxExperience: number;
  cityCounts: readonly { city: string; count: number }[];
}): MarketplaceSearchMetadata {
  const cityCountMap = new Map<
    string,
    { slug: string; nameAr: string; nameEn: string; count: number }
  >();

  for (const entry of input.cityCounts) {
    const slug = resolveCitySlug(entry.city);
    const catalogCity = slug
      ? YEMEN_CITIES_CATALOG.find((c) => c.slug === slug)
      : undefined;
    const key = slug ?? normalizeSearchText(entry.city);
    const existing = cityCountMap.get(key);
    if (existing) {
      existing.count += entry.count;
    } else {
      cityCountMap.set(key, {
        slug: key,
        nameAr: catalogCity?.nameAr ?? entry.city,
        nameEn: catalogCity?.nameEn ?? entry.city,
        count: entry.count,
      });
    }
  }

  const areaList: MarketplaceSearchMetadata["availableAreas"][number][] = [];
  for (const city of YEMEN_CITIES_CATALOG) {
    if (!cityCountMap.has(city.slug)) {
      cityCountMap.set(city.slug, {
        slug: city.slug,
        nameAr: city.nameAr,
        nameEn: city.nameEn,
        count: 0,
      });
    }
    for (const a of city.areas) {
      areaList.push({
        slug: a.slug,
        nameAr: a.nameAr,
        nameEn: a.nameEn,
        citySlug: city.slug,
      });
    }
  }

  return {
    hasRatings: input.hasRatings,
    minPriceInCatalog: input.minPrice,
    maxPriceInCatalog: input.maxPrice,
    availableCities: Array.from(cityCountMap.values()),
    availableAreas: areaList,
    maxExperienceInCatalog: Math.max(input.maxExperience, 15),
  };
}
