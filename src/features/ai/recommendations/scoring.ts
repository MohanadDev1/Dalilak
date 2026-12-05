import crypto from "node:crypto";

import { calculateProviderProfileCompletion } from "@/features/providers/utils";
import {
  getTokenMatchVariants,
  matchArea,
  matchLocation,
  normalizeSearchText,
  tokenizeSearchQuery,
} from "@/features/search/utils";
import type { Locale, ProviderDeliveryPreference } from "@/types";
import type {
  RankedRecommendationItem,
  RecommendationCandidate,
  RecommendationDifferenceCode,
  RecommendationEngineResult,
  RecommendationQueryCriteria,
  RecommendationReasonCode,
  RecommendationScoreBreakdown,
  RecommendationWeights,
} from "./types";

/**
 * Default configurable ranking weights (sum = 1.00).
 * Every factor is grounded strictly in real Dalilak PostgreSQL data.
 */
export const DEFAULT_RECOMMENDATION_WEIGHTS: Readonly<RecommendationWeights> = {
  serviceRelevance: 0.26,
  specializationSkills: 0.16,
  locationFit: 0.14,
  deliveryFit: 0.1,
  ratingBayesian: 0.1,
  verificationStatus: 0.06,
  profileCompleteness: 0.05,
  realDemand: 0.05,
  budgetFit: 0.05,
  availability: 0.03,
} as const;

/**
 * Bayesian rating smoothing constants:
 * Prevents a provider with a single 5-star review from automatically outranking
 * a provider with many high ratings (e.g. 15 reviews at 4.8 stars).
 */
export const BAYESIAN_PRIOR_MEAN = 3.5;
export const BAYESIAN_PRIOR_WEIGHT = 5;

/**
 * Minimum real database `service_requests` thresholds required before
 * granting a "High Demand / الأكثر طلباً" badge. Zero fabricated badges.
 */
export const HIGH_DEMAND_THRESHOLDS = {
  minTotalRequests: 3,
  minCompletedRequests: 1,
  minRecentRequests30d: 2,
} as const;

/**
 * Computes Bayesian-smoothed rating normalized to [0, 1].
 * Unrated providers (0 reviews) receive a neutral 0.50 baseline.
 */
export function computeBayesianRatingNormalized(
  averageRating: number | null,
  reviewCount: number,
): number {
  if (
    averageRating === null ||
    !Number.isFinite(averageRating) ||
    !Number.isFinite(reviewCount) ||
    reviewCount <= 0
  ) {
    return 0.5;
  }

  const clampedAvg = Math.min(5, Math.max(1, averageRating));
  const bayesian =
    (BAYESIAN_PRIOR_WEIGHT * BAYESIAN_PRIOR_MEAN + reviewCount * clampedAvg) /
    (BAYESIAN_PRIOR_WEIGHT + reviewCount);

  return Math.min(1, Math.max(0, (bayesian - 1) / 4));
}

/**
 * Determines whether a service/provider qualifies for the real-data High Demand badge.
 */
export function qualifiesForHighDemandBadge(demand: {
  serviceTotalRequests: number;
  serviceCompletedRequests: number;
  serviceRecentRequests30d: number;
  providerTotalRequests: number;
  providerCompletedRequests: number;
  providerRecentRequests30d: number;
}): boolean {
  const effectiveTotal = Math.max(
    demand.serviceTotalRequests,
    demand.providerTotalRequests,
  );
  const effectiveCompleted = Math.max(
    demand.serviceCompletedRequests,
    demand.providerCompletedRequests,
  );
  const effectiveRecent = Math.max(
    demand.serviceRecentRequests30d,
    demand.providerRecentRequests30d,
  );

  return (
    effectiveTotal >= HIGH_DEMAND_THRESHOLDS.minTotalRequests &&
    (effectiveCompleted >= HIGH_DEMAND_THRESHOLDS.minCompletedRequests ||
      effectiveRecent >= HIGH_DEMAND_THRESHOLDS.minRecentRequests30d)
  );
}

/**
 * Normalizes custom weights and dynamically redistributes irrelevant factor weights
 * (for example, redistributing `locationFit` when customer requested a `remote` service,
 * or `budgetFit` when customer did not specify a budget).
 */
export function resolveEffectiveWeights(
  criteria: RecommendationQueryCriteria,
  overrides?: Partial<RecommendationWeights>,
): RecommendationWeights {
  const merged: RecommendationWeights = {
    ...DEFAULT_RECOMMENDATION_WEIGHTS,
    ...overrides,
  };

  // Location does not constrain remote services
  if (criteria.deliveryType === "remote" || !criteria.city) {
    merged.locationFit = 0;
  }

  // Budget weight applies only when customer provided a maxBudget
  if (criteria.maxBudget === null || criteria.maxBudget === undefined || criteria.maxBudget <= 0) {
    merged.budgetFit = 0;
  }

  // Delivery weight applies when deliveryType preference was stated
  if (!criteria.deliveryType) {
    merged.deliveryFit = 0;
  }

  const total = Object.values(merged).reduce(
    (sum, v) => sum + (Number.isFinite(v) && v > 0 ? v : 0),
    0,
  );

  if (total <= 0) {
    return { ...DEFAULT_RECOMMENDATION_WEIGHTS };
  }

  return {
    serviceRelevance: merged.serviceRelevance / total,
    specializationSkills: merged.specializationSkills / total,
    locationFit: merged.locationFit / total,
    deliveryFit: merged.deliveryFit / total,
    ratingBayesian: merged.ratingBayesian / total,
    verificationStatus: merged.verificationStatus / total,
    profileCompleteness: merged.profileCompleteness / total,
    realDemand: merged.realDemand / total,
    budgetFit: merged.budgetFit / total,
    availability: merged.availability / total,
  };
}

/**
 * Computes a deterministic canonical fingerprint of ALL affecting search criteria.
 * Guarantees two searches with different criteria/intents never collide.
 */
export function buildRecommendationCriteriaFingerprint(
  criteria: RecommendationQueryCriteria,
): string {
  const canonical = {
    queryText: criteria.queryText.trim().toLowerCase(),
    categorySlug: criteria.categorySlug ?? null,
    subcategorySlug: criteria.subcategorySlug ?? null,
    keywords: [...(criteria.keywords ?? [])]
      .map((k) => k.trim().toLowerCase())
      .filter(Boolean)
      .sort(),
    deliveryType: criteria.deliveryType ?? null,
    city: criteria.deliveryType === "remote" ? null : (criteria.city ?? null),
    area: criteria.deliveryType === "remote" ? null : (criteria.area ?? null),
    maxBudget: criteria.maxBudget ?? null,
    currencyCode: criteria.currencyCode ?? null,
    limit: criteria.limit ?? 8,
  };
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(canonical))
    .digest("hex")
    .slice(0, 24);
}

/**
 * Bilingual conversational stopwords stripped before scoring AI search relevance
 * so filler words ("عندي", "مشكلة", "أريد", "في", "help", "problem") never match
 * unrelated service descriptions.
 */
export const AI_SEARCH_STOPWORDS: ReadonlySet<string> = new Set([
  // Arabic conversational filler, dialectal request verbs & prepositions
  "اريد",
  "احتاج",
  "ابحث",
  "ابغي",
  "ابغى",
  "اشتي",
  "باغي",
  "ابي",
  "عايز",
  "محتاج",
  "مطلوب",
  "عندي",
  "لدي",
  "مشكله",
  "مشاكل",
  "خطا",
  "في",
  "من",
  "علي",
  "الي",
  "عن",
  "مع",
  "او",
  "ام",
  "ثم",
  "هل",
  "كيف",
  "ما",
  "ماذا",
  "لماذا",
  "اين",
  "شخص",
  "شخصا",
  "احد",
  "حد",
  "واحد",
  "يسوي",
  "تسوي",
  "اسوي",
  "يسويلي",
  "يعمل",
  "تعمل",
  "يقدر",
  "تقدر",
  "ابني",
  "ولدي",
  "بنتي",
  "اخي",
  "يساعدني",
  "تساعدني",
  "ساعدني",
  "مساعده",
  "خدمه",
  "خدمات",
  "مقدم",
  "مقدمي",
  "ممكن",
  "لو",
  "سمحت",
  "منصه",
  "دليلك",
  "لي",
  "لك",
  "له",
  "لها",
  "هذا",
  "هذه",
  "ذلك",
  "التي",
  "الذي",
  "باستخدام",
  "استخدم",
  "ارغب",
  "افضل",
  "قريب",
  "قريبا",
  "مني",
  "جدا",
  "فقط",
  "بشكل",
  "تقديم",
  "تفضل",
  "لا",
  "يهم",
  "اي",
  "شي",
  "شيء",
  "متخصص",
  "متخصصا",
  "مختص",
  "مختصا",
  "محافظه",
  "مدينه",
  "غير",
  "مدعومه",
  "مدعوم",
  "الان",
  "حاليا",
  "مناسب",
  "مناسبه",
  "لميزانيتي",
  "ميزانيتي",
  "مشروع",
  "لمشروعي",
  "مشاريع",
  "اصلاح",
  "تصليح",
  "يصلح",
  "يفهم",
  "حقيقه",
  "الحقيقه",
  "عندكم",
  "تظهر",
  "المنزل",
  "منزل",
  "البيت",
  "بيت",
  // English conversational filler
  "i",
  "me",
  "my",
  "we",
  "you",
  "want",
  "need",
  "looking",
  "for",
  "find",
  "help",
  "with",
  "a",
  "an",
  "the",
  "to",
  "in",
  "on",
  "of",
  "at",
  "by",
  "or",
  "and",
  "is",
  "are",
  "am",
  "have",
  "has",
  "problem",
  "issue",
  "error",
  "bug",
  "using",
  "use",
  "someone",
  "best",
  "good",
  "service",
  "services",
  "provider",
  "providers",
  "please",
  "near",
]);

const SHORT_TECHNICAL_TOKENS = new Set([
  "ai",
  "ui",
  "ux",
  "js",
  "ts",
  "db",
  "cs",
  "pc",
  "cv",
  "ios",
  "api",
  "sql",
  "rls",
  "php",
  "css",
  "web",
  "app",
  "seo",
]);

/**
 * Extracts normalized, stopword-free domain/content tokens suitable for semantic
 * relevance scoring and strict anti-noise filtering.
 */
export function extractMeaningfulSearchTokens(text: string): string[] {
  const raw = tokenizeSearchQuery(text);
  const out: string[] = [];
  const seen = new Set<string>();

  for (const tok of raw) {
    if (seen.has(tok)) continue;
    if (AI_SEARCH_STOPWORDS.has(tok)) continue;
    if (tok.length < 2) continue;
    if (tok.length === 2 && !SHORT_TECHNICAL_TOKENS.has(tok) && !/[\u0600-\u06FF]/.test(tok)) {
      continue;
    }
    seen.add(tok);
    out.push(tok);
  }
  return out;
}

/**
 * Generates bilingual morphological stem & derivation variants for a normalized token
 * using standard Arabic Sarf patterns (e.g. Form-II `تفعيل` <-> `مفعل`, quadriliteral
 * `مفعلل` <-> `فعلله`, `مفعل` <-> `مفاعل` plurals, regular feminine/plural suffixes)
 * and English derivational/inflectional suffixes (`-er`, `-ment`, `-ing`, `-s`).
 *
 * Strictly linguistic (zero hardcoded profession-to-category mappings).
 */
export function getSemanticStemVariants(normalizedToken: string): string[] {
  const baseVariants = getTokenMatchVariants(normalizedToken);
  const variants = new Set<string>(baseVariants);

  for (const raw of baseVariants) {
    let core = raw.trim();
    if (!core) continue;

    if (/[\u0600-\u06FF]/.test(core)) {
      // Strip leading `لل` or single proclitic (`و`, `ف`, `ب`, `ل`, `ك`) when stem stays >= 4 chars
      if (core.startsWith("لل") && core.length >= 6) {
        core = core.slice(2);
        variants.add(core);
      } else if (/^[وفبلك]/.test(core) && core.length >= 5) {
        const stripped = core.slice(1);
        const afterDef =
          stripped.startsWith("ال") && stripped.length >= 5
            ? stripped.slice(2)
            : stripped;
        if (afterDef.length >= 3) {
          variants.add(afterDef);
          core = afterDef;
        }
      }

      // Regular plural / feminine suffixes
      for (const suffix of ["يات", "ات", "يه", "ون", "ين", "ان", "ه"]) {
        if (core.endsWith(suffix) && core.length - suffix.length >= 3) {
          const stem = core.slice(0, core.length - suffix.length);
          if (stem.length >= 3) {
            variants.add(stem);
          }
        }
      }

      // Quadriliteral active participle `مفعلل` (len 5, e.g. مبرمج -> برمج/برمجه, مترجم -> ترجم, مهندس -> هندس)
      if (core.length === 5 && core.startsWith("م") && core[2] !== "ا") {
        const quadStem = core.slice(1);
        variants.add(quadStem);
        variants.add(`${quadStem}ه`);
      }

      // Form-II verbal noun `تفعيل` (len 5: ت + C1 + C2 + ي + C3) <-> active participle `مفعل`
      if (core.length === 5 && core.startsWith("ت") && core[3] === "ي") {
        const c1 = core[1]!;
        const c2 = core[2]!;
        const c3 = core[4]!;
        variants.add(`م${c1}${c2}${c3}`);
        variants.add(`${c1}${c2}و${c3}`);
      }

      // Form-II active participle `مفعل` / noun of place `مفعل` (len 4: م + C1 + C2 + C3)
      if (core.length === 4 && core.startsWith("م")) {
        const c1 = core[1]!;
        const c2 = core[2]!;
        const c3 = core[3]!;
        // Verbal noun `تفعيل` (مصمم -> تصميم, مطور -> تطوير, مدرس -> تدريس)
        variants.add(`ت${c1}${c2}ي${c3}`);
        // Broken plural `مفاعل` (متجر -> متاجر, موقع -> مواقع, مكتب -> مكاتب)
        variants.add(`م${c1}ا${c2}${c3}`);
        // Broken plural `فعول` (مدرس -> دروس)
        variants.add(`${c1}${c2}و${c3}`);
      }

      // Imperfect verb `يفعل` (len 4: ي + C1 + C2 + C3, e.g. يصمم -> تصميم/مصمم, يدرس -> تدريس/دروس)
      if (core.length === 4 && core.startsWith("ي")) {
        const c1 = core[1]!;
        const c2 = core[2]!;
        const c3 = core[3]!;
        variants.add(`ت${c1}${c2}ي${c3}`);
        variants.add(`م${c1}${c2}${c3}`);
        variants.add(`${c1}${c2}و${c3}`);
      }

      // Broken plural `مفاعل` -> singular `مفعل` (متاجر -> متجر, مواقع -> موقع)
      if (core.length === 5 && core.startsWith("م") && core[2] === "ا") {
        variants.add(`م${core[1]!}${core[3]!}${core[4]!}`);
        variants.add(`${core}ه`);
      }

      // Broken plural `فعول` -> `مفعل` / `تفعيل` (دروس -> مدرس/تدريس)
      if (core.length === 4 && core[2] === "و" && !core.startsWith("م")) {
        const c1 = core[0]!;
        const c2 = core[1]!;
        const c3 = core[3]!;
        variants.add(`م${c1}${c2}${c3}`);
        variants.add(`ت${c1}${c2}ي${c3}`);
      }
    } else if (/^[a-z0-9]+$/.test(core)) {
      for (const suffix of [
        "ments",
        "ment",
        "tions",
        "tion",
        "ings",
        "ing",
        "ers",
        "er",
        "ors",
        "or",
        "es",
        "s",
      ]) {
        if (core.endsWith(suffix) && core.length - suffix.length >= 4) {
          let stem = core.slice(0, core.length - suffix.length);
          variants.add(stem);
          // Handle doubled consonant before -er/-ing (e.g. programmer -> programm -> program)
          if (
            stem.length >= 5 &&
            stem[stem.length - 1] === stem[stem.length - 2]
          ) {
            stem = stem.slice(0, -1);
            variants.add(stem);
          }
        }
      }
    }
  }

  return Array.from(variants).filter((v) => v.length >= 2);
}

function countMatchedTokens(
  tokens: readonly string[],
  targetText: string,
): number {
  if (tokens.length === 0) return 0;
  const normalizedTarget = normalizeSearchText(targetText);
  if (!normalizedTarget) return 0;

  let matchedCount = 0;
  for (const token of tokens) {
    const variants = getSemanticStemVariants(token);
    if (variants.some((v) => v.length >= 2 && normalizedTarget.includes(v))) {
      matchedCount += 1;
    }
  }
  return matchedCount;
}

function tokenMatchRatio(tokens: readonly string[], targetText: string): number {
  if (tokens.length === 0) return 0;
  return countMatchedTokens(tokens, targetText) / tokens.length;
}

/**
 * Domain sanity guard to prevent cross-discipline noise (for instance, a graphic
 * logo designer saved under `technical-services` showing up for a Next.js/Supabase
 * programmer search, or a mis-categorized web developer saved under
 * `educational-services` showing up for a math tutor search).
 */
function passesDomainSanityCheck(
  queryTokens: readonly string[],
  criteria: RecommendationQueryCriteria,
  candidate: RecommendationCandidate,
): boolean {
  if (queryTokens.length === 0) return true;

  const queryJoined = queryTokens.join(" ");
  // Check service-level text strictly so a multi-service provider's unrelated course
  // (e.g. English course owned by a Math+English tutor) never leaks into a Math search!
  const serviceOwnText = normalizeSearchText(
    [
      candidate.titleAr,
      candidate.titleEn,
      candidate.descriptionAr,
      candidate.descriptionEn,
      candidate.subcategoryNameAr,
      candidate.subcategoryNameEn,
      candidate.subcategorySlug,
    ]
      .filter(Boolean)
      .join(" "),
  );

  const hasExplicitDevWord =
    /(مبرمج|برمج|مطور|تطوير|next|nextjs|react|supabase|developer|programmer|software|coding|flutter|backend|frontend|database|قواعد\s*البيانات)/i.test(
      queryJoined,
    );
  const isProgrammingQuery =
    (hasExplicitDevWord ||
      /(تطبيقات|تطبيق\s*جوال|موقع\s*الكتروني|متجر\s*الكتروني|android|ios)/i.test(
        queryJoined,
      )) &&
    !(
      !hasExplicitDevWord &&
      /(شعار|لوجو|هويه|جرافيك|ui|ux|واجهات|تصميم|مصمم|logo|graphic|design)/i.test(
        queryJoined,
      )
    ) &&
    !/(شعار|لوجو|هويه\s*بصريه|هويه\s*تجاريه|جرافيك|logo|graphic)/i.test(
      queryJoined,
    );

  if (isProgrammingQuery) {
    // Reject pure UI/UX or logo/graphic/media services when user asked specifically for a programmer
    if (
      candidate.subcategorySlug === "ui-ux-design" ||
      candidate.subcategorySlug === "graphic-design" ||
      candidate.subcategorySlug === "photography" ||
      candidate.subcategorySlug === "video-editing"
    ) {
      return false;
    }
    const hasDevSignal =
      /(تطوير|مبرمج|برمج|react|next|supabase|تطبيقات|قواعد\s*البيانات|website-development|mobile-application-development|developer|programmer|software|web\s*development|mobile\s*app|android|ios|flutter)/i.test(
        serviceOwnText,
      );
    if (!hasDevSignal) {
      return false;
    }

    // Distinguish Web-only requests from Mobile-only requests!
    const asksSpecificallyWeb =
      /(موقع|مواقع|ويب|متجر\s*الكتروني|next|nextjs|react|website|web\s*development)/i.test(
        queryJoined,
      ) && !/(تطبيق\s*جوال|تطبيقات\s*جوال|flutter|اندرويد|ايفون|android|ios|mobile)/i.test(queryJoined);

    if (asksSpecificallyWeb) {
      if (candidate.subcategorySlug === "mobile-application-development") {
        return false;
      }
      const hasWebSignal =
        /(موقع|مواقع|ويب|متجر|react|next|supabase|website|web)/i.test(serviceOwnText);
      if (!hasWebSignal) {
        return false;
      }
    }

    const asksSpecificallyMobile =
      /(تطبيق\s*جوال|تطبيقات\s*جوال|flutter|اندرويد|ايفون|android|ios|mobile\s*app)/i.test(
        queryJoined,
      ) && !/(موقع\s*الكتروني|تطوير\s*مواقع|website)/i.test(queryJoined);

    if (asksSpecificallyMobile) {
      if (candidate.subcategorySlug === "website-development") {
        return false;
      }
      const hasMobileSignal =
        /(جوال|موبايل|تطبيقات\s*(?:الجوال|جوال|الهاتف|هاتف|الموبايل|موبايل)|flutter|react\s*native|اندرويد|ايفون|android|ios|swift|kotlin|mobile)/i.test(
          serviceOwnText,
        );
      if (!hasMobileSignal) {
        return false;
      }
    }
  }

  // Logo / Brand Identity / Graphic Design guard: NEVER leak Photography, Video Editing, or Architecture!
  const isLogoOrGraphicQuery =
    criteria.subcategorySlug === "graphic-design" ||
    /(شعار|شعارات|لوجو|هويه\s*بصريه|هويه\s*تجاريه|علامه\s*تجاريه|جرافيك|logo|brand\s*identity|graphic\s*design)/i.test(
      queryJoined,
    );

  if (isLogoOrGraphicQuery) {
    if (
      candidate.subcategorySlug === "photography" ||
      candidate.subcategorySlug === "video-editing"
    ) {
      return false;
    }
    const hasLogoOrBrandSignal =
      /(شعار|شعارات|لوجو|هويه|علامات\s*التجاريه|علامه\s*تجاريه|جرافيك|graphic-design|logo|brand|identity)/i.test(
        serviceOwnText,
      );
    if (!hasLogoOrBrandSignal) {
      return false;
    }
  }

  const isTutoringQuery =
    criteria.subcategorySlug === "private-tutoring" ||
    /(مدرس|معلم|استاذ|دروس|تدريس|رياضيات|فيزياء|كيمياء|احياء|tutor|math|physics|chemistry)/i.test(
      queryJoined,
    );

  if (isTutoringQuery) {
    const hasEducationSignal =
      /(دروس|مدرس|معلم|استاذ|تدريس|تعليم|دوره|دورات|كورس|منهج|طلاب|private-tutoring|educational-courses|tutor|teaching|course|lesson)/i.test(
        serviceOwnText,
      );
    if (!hasEducationSignal) {
      return false;
    }
    // Check specific subject against the SERVICE'S OWN title/description so a provider's
    // unrelated course (e.g. English course by a Math+English tutor, or Math course during an English search)
    // never leaks across subjects!
    if (/(رياضيات|جبر|تفاضل|math|mathematics|algebra|calculus)/i.test(queryJoined)) {
      if (!/(رياضيات|جبر|تفاضل|تكامل|math|mathematics|algebra|calculus)/i.test(serviceOwnText)) {
        return false;
      }
    }
    if (/(انجليزي|انجليزيه|english)/i.test(queryJoined)) {
      if (!/(انجليزي|انجليزيه|english)/i.test(serviceOwnText)) {
        return false;
      }
    }
    if (/(فيزياء|physics)/i.test(queryJoined) && !/(رياضيات|math)/i.test(queryJoined)) {
      if (!/(فيزياء|physics)/i.test(serviceOwnText)) {
        return false;
      }
    }
    if (/(كيمياء|chemistry)/i.test(queryJoined)) {
      if (!/(كيمياء|chemistry)/i.test(serviceOwnText)) {
        return false;
      }
    }
  }

  const isElectricianQuery = /(كهربايي|كهربائي|كهرباء|تمديدات\s*كهرباييه|تمديدات\s*كهربائيه|electrician|electrical)/i.test(
    queryJoined,
  );
  if (isElectricianQuery) {
    if (!/(كهربايي|كهربائي|كهرباء|كهرباييه|كهربائيه|electrician|electrical)/i.test(serviceOwnText)) {
      return false;
    }
  }

  const isPlumberQuery = /(سباك|سباكه|تسريب\s*مياه|plumber|plumbing)/i.test(queryJoined);
  if (isPlumberQuery) {
    if (!/(سباك|سباكه|مياه|plumber|plumbing)/i.test(serviceOwnText)) {
      return false;
    }
  }

  const isArchitectQuery = /(معماري|مخطط\s*بيت|مخطط\s*منزل|مخطط\s*معماري|architect|blueprint|floor\s*plan)/i.test(
    queryJoined,
  );
  if (isArchitectQuery) {
    if (!/(معماري|مخطط|هندسه\s*معماريه|architect|blueprint|floor\s*plan|cad|autocad|revit)/i.test(serviceOwnText)) {
      return false;
    }
  }

  return true;
}

function isDeliveryCompatible(
  serviceDelivery: ProviderDeliveryPreference,
  requestedDelivery: ProviderDeliveryPreference,
): boolean {
  if (requestedDelivery === "both") {
    return true;
  }
  return serviceDelivery === requestedDelivery || serviceDelivery === "both";
}

function computeBudgetScore(
  priceAmount: number | null,
  pricingModel: string,
  maxBudget: number | null | undefined,
): { score: number; exceedsBudget: boolean; withinBudget: boolean } {
  if (!maxBudget || maxBudget <= 0) {
    return { score: 0.5, exceedsBudget: false, withinBudget: false };
  }

  if (priceAmount === null || pricingModel === "custom_quote") {
    // Unknown/custom price is neutral, not flagged as exceeding budget
    return { score: 0.55, exceedsBudget: false, withinBudget: false };
  }

  if (priceAmount <= maxBudget) {
    // Reward prices comfortably inside budget
    const utilization = priceAmount / maxBudget;
    const score = utilization >= 0.35 ? 1.0 : 0.9;
    return { score, exceedsBudget: false, withinBudget: true };
  }

  // Above budget: decay smoothly, mark as exceeding budget
  const overrunRatio = (priceAmount - maxBudget) / maxBudget;
  const score = Math.max(0.05, 0.45 - overrunRatio * 0.4);
  return { score, exceedsBudget: true, withinBudget: false };
}

/**
 * Pure, auditable, 10-factor Recommendation Ranking Engine.
 * Operates strictly on real database candidates and separates exact matches from
 * near matches with explicit difference codes.
 */
export function rankRecommendationCandidates(params: {
  candidates: readonly RecommendationCandidate[];
  criteria: RecommendationQueryCriteria;
  locale: Locale;
  weightsOverride?: Partial<RecommendationWeights>;
}): RecommendationEngineResult {
  const { candidates, criteria, locale, weightsOverride } = params;
  const weights = resolveEffectiveWeights(criteria, weightsOverride);
  const limit = Math.max(1, Math.min(criteria.limit ?? 8, 24));

  const combinedQuery = [criteria.queryText, ...(criteria.keywords ?? [])]
    .filter(Boolean)
    .join(" ");
  const queryTokens = extractMeaningfulSearchTokens(combinedQuery);

  const rankedItems: RankedRecommendationItem[] = [];

  for (const candidate of candidates) {
    if (!passesDomainSanityCheck(queryTokens, criteria, candidate)) {
      continue;
    }

    const differences: RecommendationDifferenceCode[] = [];
    const matchReasons: RecommendationReasonCode[] = [];

    // 1. Service Relevance (content doc intentionally excludes broad parent category name
    // so unrelated services in the same parent category never pass on category text alone!)
    const contentDoc = [
      candidate.titleAr,
      candidate.titleEn,
      candidate.descriptionAr,
      candidate.descriptionEn,
      candidate.subcategoryNameAr,
      candidate.subcategoryNameEn,
    ]
      .filter(Boolean)
      .join(" ");

    const titleDoc = [candidate.titleAr, candidate.titleEn]
      .filter(Boolean)
      .join(" ");

    const matchedTitleTokens = countMatchedTokens(queryTokens, titleDoc);
    const matchedContentTokens = countMatchedTokens(queryTokens, contentDoc);
    const titleRatio =
      queryTokens.length > 0 ? matchedTitleTokens / queryTokens.length : 0;
    const serviceDocRatio =
      queryTokens.length > 0 ? matchedContentTokens / queryTokens.length : 0;
    const categoryExact =
      Boolean(criteria.categorySlug) &&
      candidate.categorySlug === criteria.categorySlug;
    const subcategoryExact =
      Boolean(criteria.subcategorySlug) &&
      candidate.subcategorySlug === criteria.subcategorySlug;

    let serviceRelevance = 0;
    if (queryTokens.length > 0) {
      serviceRelevance = Math.min(
        1,
        titleRatio * 0.55 +
          serviceDocRatio * 0.35 +
          (categoryExact && (titleRatio > 0 || serviceDocRatio > 0) ? 0.15 : 0) +
          (subcategoryExact ? 0.2 : 0),
      );
    } else if (subcategoryExact) {
      serviceRelevance = 1.0;
    } else if (categoryExact) {
      serviceRelevance = 0.85;
    } else {
      serviceRelevance = 0.5;
    }

    if (
      criteria.categorySlug &&
      candidate.categorySlug &&
      candidate.categorySlug !== criteria.categorySlug &&
      titleRatio < 0.2 &&
      serviceDocRatio < 0.2
    ) {
      differences.push("broader_category");
    }

    if (serviceRelevance >= 0.35) {
      matchReasons.push("service_match");
    }

    // 2. Provider Specialization & Skills Match
    const skillsDoc = [
      candidate.provider.primarySpecialization,
      candidate.provider.headlineAr,
      candidate.provider.headlineEn,
      ...candidate.provider.skills,
    ]
      .filter(Boolean)
      .join(" ");

    const skillsRatio =
      queryTokens.length > 0
        ? tokenMatchRatio(queryTokens, skillsDoc)
        : candidate.provider.skills.length > 0
          ? 0.65
          : 0.35;

    const specializationSkills = Math.min(
      1,
      skillsRatio * 0.85 + (candidate.provider.yearsOfExperience > 0 ? 0.15 : 0),
    );

    if (skillsRatio >= 0.35) {
      matchReasons.push("specialty_match");
    }

    // 3. Geographic Location Fit (enforced for in_person/unspecified when city is given; ignored for remote!)
    let locationFit = 0.5;
    const effectiveCity = candidate.city ?? candidate.provider.city;
    const effectiveArea = candidate.area ?? candidate.provider.area;

    if (criteria.deliveryType !== "remote" && criteria.city) {
      const cityMatched = matchLocation(effectiveCity, criteria.city);
      const areaMatched = criteria.area
        ? matchArea(effectiveArea, criteria.area)
        : false;

      if (cityMatched && areaMatched) {
        locationFit = 1.0;
        matchReasons.push("location_match");
      } else if (cityMatched) {
        locationFit = 0.88;
        matchReasons.push("location_match");
      } else {
        locationFit = 0.0;
        differences.push("different_city");
      }
    }

    // 4. Delivery Mode Fit
    let deliveryFit = 0.7;
    if (criteria.deliveryType) {
      if (isDeliveryCompatible(candidate.deliveryType, criteria.deliveryType)) {
        deliveryFit =
          candidate.deliveryType === criteria.deliveryType ? 1.0 : 0.9;
        matchReasons.push("delivery_match");
      } else {
        deliveryFit = 0.0;
        differences.push("different_delivery_mode");
      }
    }

    // 5. Bayesian Real Rating (strictly separated from verification!)
    const ratingBayesian = computeBayesianRatingNormalized(
      candidate.averageRating,
      candidate.reviewCount,
    );
    if (
      candidate.averageRating !== null &&
      candidate.reviewCount >= 2 &&
      candidate.averageRating >= 4.2
    ) {
      matchReasons.push("strong_rating");
    }

    // 6. Verification Status (distinct from rating)
    const verificationStatus = candidate.provider.isVerified ? 1.0 : 0.0;
    if (candidate.provider.isVerified) {
      matchReasons.push("verified_provider");
    }

    // 7. Profile Completeness (using Dalilak's canonical completion calculator)
    const completion = calculateProviderProfileCompletion({
      headlineAr: candidate.provider.headlineAr,
      headlineEn: candidate.provider.headlineEn,
      bioAr: candidate.provider.bioAr,
      bioEn: candidate.provider.bioEn,
      primarySpecialization: candidate.provider.primarySpecialization,
      primaryCategoryId: candidate.provider.primaryCategoryId,
      skills: candidate.provider.skills,
      yearsOfExperience: candidate.provider.yearsOfExperience,
      experienceSummary: candidate.provider.experienceSummary,
      city: candidate.provider.city,
      area: candidate.provider.area,
      qualificationsCount: candidate.demand.qualificationsCount,
    });
    const profileCompleteness = Math.min(
      1,
      completion.percentage / 100 +
        (candidate.demand.portfolioCount > 0 ? 0.1 : 0),
    );
    if (completion.percentage >= 80) {
      matchReasons.push("complete_profile");
    }

    // 8. Real Demand Signals (log-scaled from real service_requests only)
    const realRequestCount = Math.max(
      candidate.demand.serviceTotalRequests,
      candidate.demand.providerTotalRequests,
    );
    const hasHighDemandBadge = qualifiesForHighDemandBadge(candidate.demand);
    const realDemand =
      realRequestCount > 0
        ? Math.min(
            1,
            Math.log1p(realRequestCount) / Math.log1p(15) * 0.7 +
              Math.min(1, candidate.demand.providerCompletedRequests / 5) * 0.3,
          )
        : 0;
    if (hasHighDemandBadge) {
      matchReasons.push("high_demand");
    }

    // 9. Budget Fit
    const budgetEval = computeBudgetScore(
      candidate.priceAmount,
      candidate.pricingModel,
      criteria.maxBudget,
    );
    const budgetFit = budgetEval.score;
    if (budgetEval.exceedsBudget) {
      differences.push("above_budget");
    } else if (budgetEval.withinBudget) {
      matchReasons.push("within_budget");
    }

    // 10. Real Availability
    const availability = candidate.provider.isAvailable ? 1.0 : 0.2;
    if (candidate.provider.isAvailable) {
      matchReasons.push("available_now");
    }

    const breakdown: RecommendationScoreBreakdown = {
      serviceRelevance: Number((serviceRelevance * weights.serviceRelevance * 100).toFixed(2)),
      specializationSkills: Number(
        (specializationSkills * weights.specializationSkills * 100).toFixed(2),
      ),
      locationFit: Number((locationFit * weights.locationFit * 100).toFixed(2)),
      deliveryFit: Number((deliveryFit * weights.deliveryFit * 100).toFixed(2)),
      ratingBayesian: Number((ratingBayesian * weights.ratingBayesian * 100).toFixed(2)),
      verificationStatus: Number(
        (verificationStatus * weights.verificationStatus * 100).toFixed(2),
      ),
      profileCompleteness: Number(
        (profileCompleteness * weights.profileCompleteness * 100).toFixed(2),
      ),
      realDemand: Number((realDemand * weights.realDemand * 100).toFixed(2)),
      budgetFit: Number((budgetFit * weights.budgetFit * 100).toFixed(2)),
      availability: Number((availability * weights.availability * 100).toFixed(2)),
    };

    const totalScore = Number(
      Object.values(breakdown)
        .reduce((acc, val) => acc + val, 0)
        .toFixed(2),
    );

    // Strict service-level relevance gate:
    // 1. Broad parent `categoryExact` alone is NEVER allowed to pass an unrelated service.
    // 2. Shared provider profile skills NEVER pass a service whose own title/description/subcategory
    //    has ZERO token overlap (prevents a multi-service provider's unrelated services from leaking!).
    // 3. Compound unrecognized queries (e.g. "محركات الطائرات" with no matched category/subcategory)
    //    and description-only matches with 0 title hits MUST match >= 2 meaningful tokens so a single
    //    homonym word buried in a description (e.g. "محركات البحث" SEO) NEVER triggers a false match!
    const isUncategorizedMultiToken =
      !criteria.categorySlug && !criteria.subcategorySlug && queryTokens.length >= 2;
    // Allow bilingual/role queries (e.g. "software developer", "مبرمج") when provider specialization
    // or title strongly matches AND `passesDomainSanityCheck` already validated service-level discipline,
    // while still blocking single-homonym false positives (like "محركات البحث" for "محركات الطائرات")!
    const hasStrongDomainRoleAlignment =
      /(مبرمج|برمج|مطور|تطوير|مدرس|معلم|تدريس|مصمم|تصميم|developer|programmer|software|tutor|designer)/i.test(
        combinedQuery,
      ) &&
      ((matchedTitleTokens >= 1 && titleRatio >= 0.45) ||
        (queryTokens.length === 1 && skillsRatio >= 0.8));

    const hasServiceContentHit = isUncategorizedMultiToken
      ? (matchedContentTokens >= 2 && (titleRatio > 0 || serviceDocRatio >= 0.5)) ||
        hasStrongDomainRoleAlignment
      : queryTokens.length >= 2 && matchedTitleTokens === 0 && !subcategoryExact
        ? matchedContentTokens >= 2 && serviceDocRatio >= 0.18
        : titleRatio > 0 || serviceDocRatio >= 0.18 || hasStrongDomainRoleAlignment;
    const hasRelevantSignal =
      queryTokens.length === 0 ||
      hasServiceContentHit ||
      (subcategoryExact && (serviceDocRatio > 0 || skillsRatio >= 0.2));

    if (!hasRelevantSignal) {
      continue;
    }

    const matchTier: "exact" | "near" =
      differences.length === 0 ? "exact" : "near";

    // Prioritize explicit customer-filter match reasons so budget/location/delivery
    // matches are never truncated ahead of generic profile badges.
    const REASON_PRIORITY: Readonly<Record<RecommendationReasonCode, number>> = {
      service_match: 1,
      specialty_match: 2,
      location_match: 3,
      delivery_match: 4,
      within_budget: 5,
      strong_rating: 6,
      verified_provider: 7,
      high_demand: 8,
      complete_profile: 9,
      available_now: 10,
    };
    const prioritizedReasons = [...matchReasons]
      .sort((a, b) => REASON_PRIORITY[a] - REASON_PRIORITY[b])
      .slice(0, 6);

    rankedItems.push({
      serviceId: candidate.serviceId,
      serviceSlug: candidate.serviceSlug,
      titleAr: candidate.titleAr,
      titleEn: candidate.titleEn,
      descriptionAr: candidate.descriptionAr,
      descriptionEn: candidate.descriptionEn,
      categoryNameAr: candidate.categoryNameAr,
      categoryNameEn: candidate.categoryNameEn,
      subcategoryNameAr: candidate.subcategoryNameAr,
      subcategoryNameEn: candidate.subcategoryNameEn,
      pricingModel: candidate.pricingModel,
      priceAmount: candidate.priceAmount,
      currencyCode: candidate.currencyCode,
      pricingUnit: candidate.pricingUnit,
      deliveryType: candidate.deliveryType,
      city: effectiveCity,
      area: effectiveArea,
      coverImageUrl: candidate.coverImageUrl,
      provider: {
        id: candidate.provider.id,
        slug: candidate.provider.slug,
        displayName: candidate.provider.displayName,
        avatarUrl: candidate.provider.avatarUrl,
        headlineAr: candidate.provider.headlineAr,
        headlineEn: candidate.provider.headlineEn,
        primarySpecialization: candidate.provider.primarySpecialization,
        city: candidate.provider.city,
        area: candidate.provider.area,
        yearsOfExperience: candidate.provider.yearsOfExperience,
        isVerified: candidate.provider.isVerified,
        isAvailable: candidate.provider.isAvailable,
      },
      averageRating: candidate.averageRating,
      reviewCount: candidate.reviewCount,
      hasHighDemandBadge,
      realRequestCount,
      profileCompletionPercent: completion.percentage,
      isSponsored: false,
      matchTier,
      totalScore,
      breakdown,
      matchReasons: prioritizedReasons,
      differences,
    });
  }

  // Exact matches ALWAYS outrank near matches; within same tier sort by score DESC
  rankedItems.sort((a, b) => {
    if (a.matchTier !== b.matchTier) {
      return a.matchTier === "exact" ? -1 : 1;
    }
    if (b.totalScore !== a.totalScore) {
      return b.totalScore - a.totalScore;
    }
    if (b.reviewCount !== a.reviewCount) {
      return b.reviewCount - a.reviewCount;
    }
    if (a.provider.isVerified !== b.provider.isVerified) {
      return a.provider.isVerified ? -1 : 1;
    }
    return a.serviceId.localeCompare(b.serviceId);
  });

  const exactItems = rankedItems.filter((item) => item.matchTier === "exact");
  const nearItems = rankedItems.filter((item) => item.matchTier === "near");

  // Prefer returning exact matches when available; fall back transparently to near matches only if 0 exact matches exist
  const finalItems =
    exactItems.length > 0
      ? exactItems.slice(0, limit)
      : nearItems.slice(0, limit);

  const matchStatus: "exact" | "near" | "no_results" =
    exactItems.length > 0
      ? "exact"
      : nearItems.length > 0
        ? "near"
        : "no_results";

  let notice: string | null = null;
  if (matchStatus === "near") {
    notice =
      locale === "ar"
        ? "لم نجد نتائج مطابقة لجميع الشروط بدقة، لكن هذه أقرب الخيارات المتاحة حالياً في دليلك مع توضيح الاختلافات."
        : "We did not find exact matches for every criterion, so here are the closest available options on Dalilak with differences clearly marked.";
  } else if (matchStatus === "no_results") {
    notice =
      locale === "ar"
        ? "لا توجد حالياً خدمات أو مقدمو خدمات مطابقون لهذا الطلب في منصة دليلك. يمكنك تعديل معايير البحث أو استعراض التصنيفات المتاحة."
        : "No services or providers currently match this request on Dalilak. You can adjust your criteria or browse available categories.";
  }

  return {
    matchStatus,
    items: finalItems,
    exactCount: exactItems.length,
    nearCount: nearItems.length,
    weightsUsed: weights,
    notice,
    locale,
  };
}
