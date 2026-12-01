import type {
  CategoryWithSubcategories,
  SubcategoryItem,
} from "@/features/categories/types";
import { normalizeSearchText } from "@/features/search/utils";
import { YEMEN_CITIES_CATALOG } from "@/features/users/constants";
import type { Locale, ProviderDeliveryPreference, ServicePricingModel } from "@/types";
import type {
  CategoryCheckResult,
  ServiceDraftSuggestion,
} from "./schemas";

export const CATEGORY_MISMATCH_CONFIDENCE_THRESHOLD = 0.65;

/**
 * Curated bilingual domain lexicons mapped to Dalilak's real DB category &
 * subcategory slugs so deterministic taxonomy matching and post-LLM grounding
 * remain accurate across natural Arabic and English phrasing.
 */
const CATEGORY_DOMAIN_SIGNALS: Readonly<Record<string, readonly string[]>> = {
  "educational-services": [
    "مدرس",
    "معلم",
    "استاذ",
    "دروس",
    "درس",
    "خصوصي",
    "خصوصيه",
    "تدريس",
    "رياضيات",
    "فيزياء",
    "كيمياء",
    "احياء",
    "انجليزي",
    "لغه انجليزيه",
    "عربي",
    "ثانوي",
    "ثانويه",
    "اعدادي",
    "ابتدائي",
    "منهج",
    "مناهج",
    "اختبار",
    "اختبارات",
    "امتحان",
    "دوره",
    "دورات",
    "تاسيس",
    "توجيهي",
    "تحصيلي",
    "tutor",
    "tutoring",
    "teacher",
    "teaching",
    "math",
    "mathematics",
    "physics",
    "chemistry",
    "english",
    "course",
    "lesson",
    "exam",
    "high school",
  ],
  "technical-services": [
    "برمجه",
    "مبرمج",
    "مطور",
    "تطوير",
    "موقع",
    "مواقع",
    "تطبيق",
    "تطبيقات",
    "جوال",
    "اندرويد",
    "ايفون",
    "ويب",
    "واجهات",
    "تجربه المستخدم",
    "تحليل بيانات",
    "بيانات",
    "احصاء",
    "استشارات تقنيه",
    "سيرفر",
    "قواعد بيانات",
    "متجر الكتروني",
    "ووردبريس",
    "رياكت",
    "فلاتر",
    "بايثون",
    "software",
    "developer",
    "programming",
    "website",
    "web",
    "mobile app",
    "flutter",
    "react",
    "next",
    "ui",
    "ux",
    "data analysis",
    "python",
    "sql",
    "api",
  ],
  "academic-services": [
    "مشروع تخرج",
    "مشاريع تخرج",
    "تخرج",
    "بحث",
    "ابحاث",
    "رساله ماجستير",
    "ماجستير",
    "دكتوراه",
    "اكاديمي",
    "اكاديميه",
    "مراجعه مشروع",
    "خطه بحث",
    "منهجيه",
    "مراجع",
    "توثيق",
    "جامعي",
    "graduation project",
    "thesis",
    "dissertation",
    "research",
    "academic",
    "literature review",
    "citation",
    "project review",
  ],
  "creative-services": [
    "تصميم",
    "مصمم",
    "جرافيك",
    "غرافيك",
    "شعار",
    "شعارات",
    "لوجو",
    "هويه بصريه",
    "بوستر",
    "اعلان",
    "اعلانات",
    "مونتاج",
    "تحرير فيديو",
    "فيديو",
    "موشن",
    "تصوير",
    "مصور",
    "فوتوغرافي",
    "كتابه محتوى",
    "محتوى",
    "كووبيرايتنج",
    "فوتوشوب",
    "اليستريتور",
    "graphic",
    "design",
    "designer",
    "logo",
    "branding",
    "photoshop",
    "illustrator",
    "video editing",
    "motion",
    "photography",
    "photographer",
    "content writing",
    "copywriting",
  ],
  "professional-services": [
    "ترجمه",
    "مترجم",
    "محاسب",
    "محاسبه",
    "مالي",
    "ماليه",
    "ضرائب",
    "تدقيق",
    "اكسل",
    "ادخال بيانات",
    "تجهيز بيانات",
    "سيره ذاتيه",
    "دراسه جدوى",
    "قانوني",
    "استشاره",
    "اداره",
    "translation",
    "translator",
    "accounting",
    "accountant",
    "bookkeeping",
    "financial",
    "data entry",
    "excel",
    "resume",
    "cv",
    "feasibility",
  ],
};

const SUBCATEGORY_DOMAIN_SIGNALS: Readonly<Record<string, readonly string[]>> = {
  "private-tutoring": [
    "خصوصي",
    "خصوصيه",
    "دروس خصوصيه",
    "مدرس خصوصي",
    "رياضيات",
    "فيزياء",
    "كيمياء",
    "ثانويه",
    "ثانوي",
    "اعدادي",
    "tutoring",
    "private tutor",
  ],
  "academic-teaching": [
    "تدريس اكاديمي",
    "مقررات جامعيه",
    "جامعه",
    "كليه",
    "محاضر",
    "academic teaching",
    "university",
  ],
  "educational-courses": [
    "دوره",
    "دورات",
    "كورس",
    "كورسات",
    "تدريب",
    "مدرب",
    "لغه انجليزيه",
    "course",
    "training",
    "bootcamp",
  ],
  "academic-support": [
    "دعم اكاديمي",
    "متابعه دراسيه",
    "تحضير للاختبارات",
    "واجبات",
    "academic support",
    "exam prep",
  ],
  "mobile-application-development": [
    "تطبيق",
    "تطبيقات",
    "جوال",
    "موبايل",
    "اندرويد",
    "ايفون",
    "فلاتر",
    "android",
    "ios",
    "flutter",
    "mobile app",
  ],
  "website-development": [
    "موقع",
    "مواقع",
    "ويب",
    "متجر الكتروني",
    "ووردبريس",
    "رياكت",
    "website",
    "web",
    "wordpress",
    "next",
    "react",
    "frontend",
    "backend",
  ],
  "ui-ux-design": [
    "واجهات",
    "تجربه المستخدم",
    "فيجما",
    "figma",
    "ui",
    "ux",
    "wireframe",
    "prototype",
  ],
  "data-analysis": [
    "تحليل البيانات",
    "تحليل بيانات",
    "احصاء",
    "لوحات معلومات",
    "power bi",
    "data analysis",
    "spss",
    "tableau",
  ],
  "technical-consulting": [
    "استشارات تقنيه",
    "بنيه تقنيه",
    "مشكله برمجيه",
    "technical consulting",
    "architecture",
  ],
  "graduation-project-guidance": [
    "مشروع تخرج",
    "مشاريع تخرج",
    "graduation project",
    "capstone",
  ],
  "academic-consulting": [
    "استشارات اكاديميه",
    "خطه بحث",
    "academic consulting",
  ],
  "project-review": ["مراجعه المشاريع", "مراجعه مشروع", "تقييم مشروع", "project review"],
  "research-guidance": ["ارشاد بحثي", "بحث علمي", "منهجيه البحث", "research", "thesis"],
  "graphic-design": [
    "جرافيك",
    "غرافيك",
    "شعار",
    "شعارات",
    "لوجو",
    "هويه بصريه",
    "فوتوشوب",
    "graphic",
    "logo",
    "branding",
  ],
  "video-editing": ["مونتاج", "تحرير فيديو", "فيديو", "موشن", "video editing", "premiere"],
  photography: ["تصوير", "مصور", "فوتوغرافي", "photography", "photographer"],
  "content-writing": ["كتابه محتوى", "صناعه محتوى", "مقالات", "content writing", "copywriting"],
  translation: ["ترجمه", "مترجم", "translation", "translator"],
  accounting: ["محاسب", "محاسبه", "ماليه", "قوائم ماليه", "accounting", "accountant"],
  "data-preparation": ["ادخال بيانات", "تجهيز بيانات", "تنسيق", "اكسل", "data entry", "excel"],
};

export interface VerifiedTaxonomyResolution {
  category: CategoryWithSubcategories | null;
  subcategory: SubcategoryItem | null;
}

/**
 * Verifies any proposed category/subcategory ID or slug strictly against
 * real active categories & subcategories fetched from Supabase.
 * Never fabricates IDs and never allows cross-category subcategory mismatches.
 */
export function verifyTaxonomyAgainstCatalog(
  categories: readonly CategoryWithSubcategories[],
  candidate: {
    categoryId?: string | null;
    categorySlug?: string | null;
    subcategoryId?: string | null;
    subcategorySlug?: string | null;
  },
): VerifiedTaxonomyResolution {
  const activeCategories = categories.filter((c) => c.isActive);

  let matchedCategory: CategoryWithSubcategories | null = null;
  if (candidate.categoryId) {
    matchedCategory =
      activeCategories.find((c) => c.id === candidate.categoryId) ?? null;
  }
  if (!matchedCategory && candidate.categorySlug) {
    const slugNorm = candidate.categorySlug.trim().toLowerCase();
    matchedCategory =
      activeCategories.find(
        (c) =>
          c.slug.toLowerCase() === slugNorm ||
          normalizeSearchText(c.nameAr) === normalizeSearchText(slugNorm) ||
          normalizeSearchText(c.nameEn) === normalizeSearchText(slugNorm),
      ) ?? null;
  }

  let matchedSubcategory: SubcategoryItem | null = null;
  const subId = candidate.subcategoryId?.trim() || null;
  const subSlug = candidate.subcategorySlug?.trim().toLowerCase() || null;

  if (matchedCategory) {
    const subs = matchedCategory.subcategories.filter((s) => s.isActive);
    if (subId) {
      matchedSubcategory = subs.find((s) => s.id === subId) ?? null;
    }
    if (!matchedSubcategory && subSlug) {
      matchedSubcategory =
        subs.find(
          (s) =>
            s.slug.toLowerCase() === subSlug ||
            normalizeSearchText(s.nameAr) === normalizeSearchText(subSlug) ||
            normalizeSearchText(s.nameEn) === normalizeSearchText(subSlug),
        ) ?? null;
    }
  } else if (subId || subSlug) {
    // Recover parent category strictly from real DB catalog if only subcategory matched
    for (const cat of activeCategories) {
      const subs = cat.subcategories.filter((s) => s.isActive);
      const found =
        (subId ? subs.find((s) => s.id === subId) : undefined) ??
        (subSlug
          ? subs.find((s) => s.slug.toLowerCase() === subSlug)
          : undefined);
      if (found) {
        matchedCategory = cat;
        matchedSubcategory = found;
        break;
      }
    }
  }

  return {
    category: matchedCategory,
    subcategory: matchedSubcategory,
  };
}

export interface ScoredCategoryMatch {
  category: CategoryWithSubcategories;
  subcategory: SubcategoryItem | null;
  score: number;
  matchedTerms: string[];
}

function countPhraseHits(
  normalizedText: string,
  phrases: readonly string[],
): { hits: number; matched: string[] } {
  if (!normalizedText) return { hits: 0, matched: [] };
  const matched: string[] = [];
  let hits = 0;

  for (const rawPhrase of phrases) {
    const phrase = normalizeSearchText(rawPhrase);
    if (!phrase || phrase.length < 2) continue;

    // Avoid false substring matches on short Latin words like "ui" inside "guide"
    const isShortLatin = /^[a-z0-9]{2,3}$/.test(phrase);
    const found = isShortLatin
      ? new RegExp(`(?:^|\\s)${phrase}(?:$|\\s)`).test(normalizedText)
      : normalizedText.includes(phrase);

    if (found) {
      hits += phrase.includes(" ") ? 2 : 1;
      matched.push(rawPhrase);
    }
  }

  return { hits, matched };
}

/**
 * Scores every active DB category & subcategory against normalized service text.
 */
export function scoreTaxonomyMatches(
  rawText: string,
  categories: readonly CategoryWithSubcategories[],
): ScoredCategoryMatch[] {
  const normalized = normalizeSearchText(rawText);
  if (!normalized) return [];

  const activeCategories = categories.filter((c) => c.isActive);
  const scored: ScoredCategoryMatch[] = [];

  for (const cat of activeCategories) {
    const catKeywords = [
      cat.nameAr,
      cat.nameEn,
      ...(CATEGORY_DOMAIN_SIGNALS[cat.slug] ?? []),
    ];
    const catHit = countPhraseHits(normalized, catKeywords);
    let score = catHit.hits * 10;
    const matchedTerms = [...catHit.matched];

    let bestSub: SubcategoryItem | null = null;
    let bestSubScore = 0;

    for (const sub of cat.subcategories.filter((s) => s.isActive)) {
      const subKeywords = [
        sub.nameAr,
        sub.nameEn,
        ...(SUBCATEGORY_DOMAIN_SIGNALS[sub.slug] ?? []),
      ];
      const subHit = countPhraseHits(normalized, subKeywords);
      const subScore = subHit.hits * 12;
      if (subScore > bestSubScore) {
        bestSubScore = subScore;
        bestSub = sub;
        matchedTerms.push(...subHit.matched);
      }
    }

    score += bestSubScore;
    if (score > 0) {
      scored.push({
        category: cat,
        subcategory: bestSub,
        score,
        matchedTerms: Array.from(new Set(matchedTerms)).slice(0, 6),
      });
    }
  }

  return scored.sort((a, b) => b.score - a.score);
}

/**
 * Deterministic taxonomy mismatch detector (also used to verify LLM outputs
 * and provide safe offline fallback when no external AI key is configured).
 */
export function evaluateCategoryMismatchDeterministic(params: {
  titleAr: string;
  titleEn: string;
  descriptionAr: string;
  descriptionEn: string;
  selectedCategoryId: string;
  categories: readonly CategoryWithSubcategories[];
  locale: Locale;
}): CategoryCheckResult {
  const {
    titleAr,
    titleEn,
    descriptionAr,
    descriptionEn,
    selectedCategoryId,
    categories,
    locale,
  } = params;

  const selectedCategory =
    categories.find(
      (c) => c.id === selectedCategoryId || c.slug === selectedCategoryId,
    ) ?? null;

  const combinedText = [titleAr, titleEn, descriptionAr, descriptionEn]
    .filter(Boolean)
    .join(" ");

  const ranked = scoreTaxonomyMatches(combinedText, categories);
  const top = ranked[0] ?? null;
  const second = ranked[1] ?? null;

  if (!top || top.score < 10) {
    return {
      isMismatch: false,
      confidence: 0.3,
      selectedCategoryId,
      selectedCategoryNameAr: selectedCategory?.nameAr ?? null,
      selectedCategoryNameEn: selectedCategory?.nameEn ?? null,
      suggestedCategoryId: null,
      suggestedCategoryNameAr: null,
      suggestedCategoryNameEn: null,
      suggestedSubcategoryId: null,
      suggestedSubcategoryNameAr: null,
      suggestedSubcategoryNameEn: null,
      reason:
        locale === "ar"
          ? "النص قصير أو عام ولا يكفي لتحديد التصنيف بثقة عالية."
          : "The text is too brief or general to verify the category with high confidence.",
      needsClarification: combinedText.trim().length > 0,
      clarificationQuestion:
        locale === "ar"
          ? "هل يمكنك إضافة تفاصيل أكثر عن نوع الخدمة والمهام التي تقدمها للعميل؟"
          : "Could you add a few more details about the exact service deliverables?",
      source: "fallback",
    };
  }

  const selectedEntry =
    ranked.find((r) => r.category.id === selectedCategory?.id) ?? null;
  const selectedScore = selectedEntry?.score ?? 0;

  // Compute calibrated confidence from margin over selected & runner-up
  const ratioOverSecond = second ? top.score / Math.max(1, top.score + second.score) : 0.92;
  const strengthFactor = Math.min(1, top.score / 36);
  const confidence = Number(
    Math.min(0.97, Math.max(0.4, 0.45 * strengthFactor + 0.55 * ratioOverSecond)).toFixed(2),
  );

  const isDifferentCategory =
    selectedCategory !== null && top.category.id !== selectedCategory.id;
  const isClearMismatch =
    isDifferentCategory &&
    top.score >= 20 &&
    top.score >= selectedScore * 1.8 &&
    confidence >= CATEGORY_MISMATCH_CONFIDENCE_THRESHOLD;

  if (isClearMismatch) {
    const selectedLabel =
      locale === "ar" ? selectedCategory.nameAr : selectedCategory.nameEn;
    const suggestedLabel =
      locale === "ar" ? top.category.nameAr : top.category.nameEn;
    const subLabel = top.subcategory
      ? locale === "ar"
        ? top.subcategory.nameAr
        : top.subcategory.nameEn
      : null;

    const reason =
      locale === "ar"
        ? `لاحظنا أن محتوى خدمتك يرتبط بـ "${suggestedLabel}"${subLabel ? ` (${subLabel})` : ""} وليس "${selectedLabel}". التصنيف الأنسب هو ${suggestedLabel}.`
        : `Your service content appears related to "${suggestedLabel}"${subLabel ? ` (${subLabel})` : ""} rather than "${selectedLabel}". The most suitable category is ${suggestedLabel}.`;

    return {
      isMismatch: true,
      confidence,
      selectedCategoryId,
      selectedCategoryNameAr: selectedCategory.nameAr,
      selectedCategoryNameEn: selectedCategory.nameEn,
      suggestedCategoryId: top.category.id,
      suggestedCategoryNameAr: top.category.nameAr,
      suggestedCategoryNameEn: top.category.nameEn,
      suggestedSubcategoryId: top.subcategory?.id ?? null,
      suggestedSubcategoryNameAr: top.subcategory?.nameAr ?? null,
      suggestedSubcategoryNameEn: top.subcategory?.nameEn ?? null,
      reason,
      needsClarification: false,
      clarificationQuestion: null,
      source: "fallback",
    };
  }

  // Ambiguous difference -> ask clarification instead of guessing
  if (isDifferentCategory && top.score > selectedScore) {
    return {
      isMismatch: false,
      confidence: Math.min(confidence, 0.58),
      selectedCategoryId,
      selectedCategoryNameAr: selectedCategory.nameAr,
      selectedCategoryNameEn: selectedCategory.nameEn,
      suggestedCategoryId: null,
      suggestedCategoryNameAr: null,
      suggestedCategoryNameEn: null,
      suggestedSubcategoryId: null,
      suggestedSubcategoryNameAr: null,
      suggestedSubcategoryNameEn: null,
      reason:
        locale === "ar"
          ? "المحتوى يحتمل أكثر من تصنيف ولا توجد ثقة كافية لاقتراح تغييره."
          : "The service content could fit multiple categories, so confidence is too low to recommend switching.",
      needsClarification: true,
      clarificationQuestion:
        locale === "ar"
          ? `هل خدمتك الأساسية أقرب إلى "${top.category.nameAr}" أم "${selectedCategory.nameAr}"؟`
          : `Is your core offering closer to "${top.category.nameEn}" or "${selectedCategory.nameEn}"?`,
      source: "fallback",
    };
  }

  return {
    isMismatch: false,
    confidence: Math.max(confidence, 0.78),
    selectedCategoryId,
    selectedCategoryNameAr: selectedCategory?.nameAr ?? null,
    selectedCategoryNameEn: selectedCategory?.nameEn ?? null,
    suggestedCategoryId: selectedCategory?.id ?? null,
    suggestedCategoryNameAr: selectedCategory?.nameAr ?? null,
    suggestedCategoryNameEn: selectedCategory?.nameEn ?? null,
    suggestedSubcategoryId: top.subcategory?.id ?? null,
    suggestedSubcategoryNameAr: top.subcategory?.nameAr ?? null,
    suggestedSubcategoryNameEn: top.subcategory?.nameEn ?? null,
    reason:
      locale === "ar"
        ? "التصنيف المختار متوافق مع محتوى الخدمة."
        : "Your selected category matches your service content.",
    needsClarification: false,
    clarificationQuestion: null,
    source: "fallback",
  };
}

/**
 * Extracts a Yemeni city and district from text strictly using Dalilak's catalog.
 */
export function extractCityAndAreaFromText(text: string): {
  city: string | null;
  area: string | null;
} {
  const normalized = normalizeSearchText(text);
  if (!normalized) return { city: null, area: null };

  for (const city of YEMEN_CITIES_CATALOG) {
    const cityVariants = [
      normalizeSearchText(city.nameAr),
      normalizeSearchText(city.nameEn),
      normalizeSearchText(city.slug),
    ];

    let matchedArea: string | null = null;
    for (const area of city.areas) {
      const areaAr = normalizeSearchText(area.nameAr);
      const areaEn = normalizeSearchText(area.nameEn);
      if (
        (areaAr.length >= 3 && normalized.includes(areaAr)) ||
        (areaEn.length >= 3 && normalized.includes(areaEn))
      ) {
        matchedArea = area.nameAr;
        break;
      }
    }

    const cityMatched = cityVariants.some(
      (v) => v.length >= 2 && new RegExp(`(?:^|\\s)${v}(?:$|\\s)`).test(normalized),
    );

    if (cityMatched || matchedArea) {
      return { city: city.nameAr, area: matchedArea };
    }
  }

  return { city: null, area: null };
}

/**
 * Extracts explicit delivery preference only when stated in user text.
 */
export function extractDeliveryTypeFromText(
  text: string,
): ProviderDeliveryPreference | null {
  const norm = normalizeSearchText(text);
  const mentionsRemote =
    /(عن بعد|اونلاين|أونلاين|عبر الانترنت|انترنت|online|remote)/i.test(norm);
  const mentionsInPerson =
    /(حضوري|حضوريا|ميداني|في المنزل|في البيت|منزلي|مباشر|في المكتب|in person|onsite|in-person)/i.test(
      norm,
    );

  if (mentionsRemote && mentionsInPerson) return "both";
  if (mentionsRemote) return "remote";
  if (mentionsInPerson) return "in_person";
  return null;
}

/**
 * Extracts explicit price & pricing unit ONLY when explicitly stated in the text.
 * Never fabricates a price when omitted.
 */
export function extractExplicitPricingFromText(text: string): {
  priceAmount: number | null;
  currencyCode: "YER" | "USD" | "SAR" | null;
  pricingModel: ServicePricingModel | null;
  pricingUnit: string | null;
} {
  const norm = normalizeSearchText(text);

  let pricingUnit: string | null = null;
  let pricingModel: ServicePricingModel | null = null;

  if (/(بالساعه|للساعه|ساعه|hourly|per hour)/i.test(norm)) {
    pricingUnit = "ساعة";
    pricingModel = "hourly";
  } else if (/(بالجلسه|للجلسه|حصه|بالحصه|session|lesson)/i.test(norm)) {
    pricingUnit = "جلسة";
    pricingModel = "fixed";
  } else if (/(بالمشروع|للمشروع|مشروع|project)/i.test(norm)) {
    pricingUnit = "مشروع";
    pricingModel = "starting_at";
  } else if (/(بالدوره|للدوره|كورس|course)/i.test(norm)) {
    pricingUnit = "دورة";
    pricingModel = "fixed";
  }

  // Only capture a number when accompanied by a currency or pricing cue
  const priceRegex =
    /(?:سعر|السعر|بـ|ب|تكلفه|مقابل|price|cost|usd|sar|yer|\$|ريال|دولار)\s*[:\-]?\s*(\d{1,7})|(\d{1,7})\s*(?:ريال|دولار|سعودي|يمني|yer|usd|sar|\$)/i;
  const match = norm.match(priceRegex);
  const rawNum = match?.[1] ?? match?.[2];
  const priceAmount = rawNum ? Number(rawNum) : null;

  let currencyCode: "YER" | "USD" | "SAR" | null = null;
  if (priceAmount !== null) {
    if (/(دولار|usd|\$)/i.test(norm)) currencyCode = "USD";
    else if (/(سعودي|sar)/i.test(norm)) currencyCode = "SAR";
    else currencyCode = "YER";
  }

  return {
    priceAmount:
      priceAmount !== null && Number.isFinite(priceAmount) && priceAmount >= 0
        ? priceAmount
        : null,
    currencyCode,
    pricingModel,
    pricingUnit,
  };
}

/**
 * Builds a truthful, grounded service draft when the external LLM is unconfigured,
 * strictly using real DB categories and only information present in the provider's text.
 */
export function buildDeterministicServiceDraft(params: {
  prompt: string;
  categories: readonly CategoryWithSubcategories[];
  locale: Locale;
  providerCity?: string;
  providerArea?: string;
  providerDeliveryPreference?: ProviderDeliveryPreference;
}): ServiceDraftSuggestion {
  const {
    prompt,
    categories,
    locale,
    providerCity,
    providerArea,
    providerDeliveryPreference,
  } = params;

  const trimmed = prompt.trim();
  const ranked = scoreTaxonomyMatches(trimmed, categories);
  const best = ranked[0] ?? null;
  const extractedLocation = extractCityAndAreaFromText(trimmed);
  const extractedDelivery = extractDeliveryTypeFromText(trimmed);
  const extractedPricing = extractExplicitPricingFromText(trimmed);

  const city = extractedLocation.city ?? (providerCity?.trim() || null);
  const area = extractedLocation.area ?? (providerArea?.trim() || null);
  const deliveryType = extractedDelivery ?? providerDeliveryPreference ?? null;

  const isTooShort = trimmed.length < 10 && !best;

  const cleanTopic = trimmed
    .replace(/^(أنا|انا|أقدم|اقدم|أعمل|اعمل|متخصص في|متخصصه في)\s+/i, "")
    .replace(/[.،!؟]+$/g, "")
    .trim();

  const titleAr = best?.subcategory
    ? `${best.subcategory.nameAr}: ${cleanTopic.slice(0, 72)}`
    : cleanTopic.slice(0, 90) || (best?.category.nameAr ?? "خدمة متخصصة");

  const titleEn = best?.subcategory
    ? `${best.subcategory.nameEn}`
    : best?.category.nameEn ?? "";

  const descriptionAr = [
    `تقديم خدمة متخصصة وفقاً لتفاصيل مقدم الخدمة: ${trimmed}`,
    best?.category ? `التصنيف المناسب: ${best.category.nameAr}${best.subcategory ? ` — ${best.subcategory.nameAr}` : ""}.` : "",
    deliveryType === "remote"
      ? "طريقة التقديم: عن بُعد."
      : deliveryType === "in_person"
        ? `طريقة التقديم: حضورياً${city ? ` في ${city}` : ""}.`
        : deliveryType === "both"
          ? `طريقة التقديم: حضورياً وعن بُعد${city ? ` (${city})` : ""}.`
          : "",
  ]
    .filter(Boolean)
    .join("\n");

  const missingInfoHints: string[] = [];
  if (extractedPricing.priceAmount === null) {
    missingInfoHints.push(
      locale === "ar"
        ? "أضف السعر ونموذج التسعير (ثابت، بالساعة، أو عرض مخصص)."
        : "Add your price and pricing model (fixed, hourly, or custom quote).",
    );
  }
  if (!extractedDelivery) {
    missingInfoHints.push(
      locale === "ar"
        ? "حدد طريقة تقديم الخدمة (حضوري، عن بُعد، أو كلاهما)."
        : "Specify how the service is delivered (in-person, remote, or both).",
    );
  }
  if (!city && deliveryType !== "remote") {
    missingInfoHints.push(
      locale === "ar"
        ? "حدد المحافظة والمنطقة للخدمات الحضورية."
        : "Specify the governorate/city and district for in-person services.",
    );
  }
  missingInfoHints.push(
    locale === "ar"
      ? "أضف صورة غلاف واضحة تعبر عن خدمتك لزيادة ثقة العملاء."
      : "Upload a clear cover image representing your service to build client trust.",
  );

  return {
    titleAr: titleAr.slice(0, 160),
    titleEn: titleEn.slice(0, 160),
    descriptionAr: descriptionAr.slice(0, 3000),
    descriptionEn: "",
    categoryId: best?.category.id ?? null,
    categoryNameAr: best?.category.nameAr ?? null,
    categoryNameEn: best?.category.nameEn ?? null,
    subcategoryId: best?.subcategory?.id ?? null,
    subcategoryNameAr: best?.subcategory?.nameAr ?? null,
    subcategoryNameEn: best?.subcategory?.nameEn ?? null,
    pricingModel: extractedPricing.pricingModel,
    priceAmount: extractedPricing.priceAmount,
    currencyCode: extractedPricing.currencyCode,
    pricingUnit: extractedPricing.pricingUnit,
    deliveryType,
    city,
    area,
    specialization: best?.subcategory?.nameAr ?? best?.category.nameAr ?? null,
    keywords: best?.matchedTerms ?? [],
    missingInfoHints,
    confidence: best ? Math.min(0.85, 0.55 + best.score / 80) : 0.35,
    needsClarification: isTooShort,
    clarificationQuestion: isTooShort
      ? locale === "ar"
        ? "هل يمكنك توضيح نوع الخدمة والجمهور المستهدف وطريقة تقديمها؟"
        : "Could you clarify what service you offer, who it is for, and whether it is in-person or remote?"
      : null,
    source: "fallback",
  };
}
