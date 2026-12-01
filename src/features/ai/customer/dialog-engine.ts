import type { CategoryWithSubcategories } from "@/features/categories/types";
import {
  extractCityAndAreaFromText,
  extractDeliveryTypeFromText,
  scoreTaxonomyMatches,
  verifyTaxonomyAgainstCatalog,
} from "@/features/ai/provider/taxonomy-matcher";
import { extractMeaningfulSearchTokens } from "@/features/ai/recommendations/scoring";
import { normalizeSearchText } from "@/features/search/utils";
import { YEMEN_CITIES_CATALOG } from "@/features/users/constants";
import type { Locale, ProviderDeliveryPreference } from "@/types";
import {
  EMPTY_CUSTOMER_SLOTS,
  type CustomerQuickOption,
  type CustomerSearchSlots,
  type CustomerSlotQuestionKey,
} from "./schemas";

interface CompoundIntentRule {
  id: string;
  patterns: readonly RegExp[];
  needSummaryAr: string;
  needSummaryEn: string;
  categorySlug: string | null;
  subcategorySlug: string | null;
  keywords: readonly string[];
  requiresPhysicalLocation: boolean;
  inferredDeliveryType?: ProviderDeliveryPreference;
  needsSubjectDetail?: boolean;
}

/**
 * Compound & natural Arabic/English service discovery patterns mapping to verified
 * Dalilak taxonomy and clean semantic search keywords.
 */
const COMPOUND_INTENT_RULES: readonly CompoundIntentRule[] = [
  {
    id: "house-blueprint-architect",
    patterns: [
      /(مخطط\s*بيت|مخطط\s*منزل|رسم\s*مخطط|تصميم\s*منزل|تصميم\s*بيت|مهندس\s*معماري|معماري|architect|house\s*plan|floor\s*plan|blueprint)/i,
    ],
    needSummaryAr: "تصميم مخطط معماري لمنزل",
    needSummaryEn: "Architectural house plan design",
    categorySlug: "creative-services",
    subcategorySlug: null,
    keywords: [
      "مهندس معماري",
      "مخطط معماري",
      "تصميم معماري",
      "تصميم منزل",
      "مخطط بيت",
      "architecture",
    ],
    requiresPhysicalLocation: false,
  },
  {
    id: "home-electrical-repair",
    patterns: [
      /(كهربايي|كهربائي|كهرباء\s*في\s*المنزل|مشكله\s*الكهرباء|تصليح\s*كهرباء|صيانه\s*كهرباييه|صيانه\s*كهربائيه|تمديدات\s*كهرباييه|تمديدات\s*كهربائيه|electrician|electrical\s*repair|home\s*wiring)/i,
    ],
    needSummaryAr: "كهربائي وصيانة كهربائية منزلية",
    needSummaryEn: "Electrician and home electrical maintenance",
    categorySlug: "professional-services",
    subcategorySlug: null,
    keywords: [
      "كهربائي",
      "صيانة كهربائية",
      "كهرباء منزلية",
      "تمديدات كهربائية",
      "electrician",
    ],
    requiresPhysicalLocation: true,
    inferredDeliveryType: "in_person",
  },
  {
    id: "plumbing-home-repair",
    patterns: [/(سباك|سباكه|تسريب\s*مياه|صيانه\s*منزليه|plumber|plumbing)/i],
    needSummaryAr: "سباكة وصيانة منزلية",
    needSummaryEn: "Plumbing and home maintenance",
    categorySlug: "professional-services",
    subcategorySlug: null,
    keywords: ["سباك", "سباكة", "صيانة منزلية", "plumber"],
    requiresPhysicalLocation: true,
    inferredDeliveryType: "in_person",
  },
  {
    id: "private-tutoring",
    patterns: [
      /(مدرس\s*خصوصي|معلم\s*خصوصي|استاذ\s*خصوصي|دروس\s*خصوصيه|مدرس\s*رياضيات|معلم\s*رياضيات|استاذ\s*رياضيات|مدرس\s*فيزياء|معلم\s*فيزياء|مدرس\s*انجليزي|مدرس\s*كيمياء|مدرس\s*احياء|اريد\s*مدرس|احتاج\s*مدرس|ابحث\s*عن\s*مدرس|private\s*tutor|tutoring|math\s*tutor|physics\s*tutor)/i,
    ],
    needSummaryAr: "دروس خصوصية",
    needSummaryEn: "Private tutoring",
    categorySlug: "educational-services",
    subcategorySlug: "private-tutoring",
    keywords: ["مدرس", "دروس خصوصية", "تدريس", "tutor"],
    requiresPhysicalLocation: false,
    needsSubjectDetail: true,
  },
  {
    id: "english-coach",
    patterns: [
      /(مدرب\s*لغه\s*انجليزيه|دوره\s*انجليزي|كورس\s*انجليزي|english\s*coach|english\s*course|english\s*tutor)/i,
    ],
    needSummaryAr: "تدريب لغة إنجليزية",
    needSummaryEn: "English language coaching",
    categorySlug: "educational-services",
    subcategorySlug: "educational-courses",
    keywords: ["لغة إنجليزية", "إنجليزي", "دورات", "تدريب", "english"],
    requiresPhysicalLocation: false,
  },
  {
    id: "mobile-developer",
    patterns: [
      /(تطبيق\s*جوال|برمجه\s*تطبيق|تطوير\s*تطبيق|تطبيق\s*اندرويد|تطبيق\s*ايفون|مبرمج\s*تطبيقات|مطور\s*تطبيقات|mobile\s*app|flutter|android|ios)/i,
    ],
    needSummaryAr: "تطوير تطبيقات الجوال",
    needSummaryEn: "Mobile application development",
    categorySlug: "technical-services",
    subcategorySlug: "mobile-application-development",
    keywords: ["تطوير تطبيقات", "تطبيقات جوال", "مبرمج", "أندرويد", "آيفون", "mobile app"],
    requiresPhysicalLocation: false,
  },
  {
    id: "web-developer",
    patterns: [
      /(مبرمج.*موقع|تطوير\s*موقع|تصميم\s*موقع|انشاء\s*موقع|موقع\s*الكتروني|متجر\s*الكتروني|مطور\s*مواقع|مطور\s*ويب|next[\s.]?js|nextjs|react|supabase|web\s*developer|website\s*development|build\s*a?\s*website)/i,
    ],
    needSummaryAr: "تطوير مواقع وتطبيقات ويب",
    needSummaryEn: "Web and full-stack development",
    categorySlug: "technical-services",
    subcategorySlug: "website-development",
    keywords: ["تطوير مواقع", "موقع إلكتروني", "مبرمج", "React", "Next.js", "ويب", "web development"],
    requiresPhysicalLocation: false,
  },
  {
    id: "general-programmer",
    patterns: [/(مبرمج|مبرمجا|مطور\s*برمجيات|programmer|software\s*developer|coder)/i],
    needSummaryAr: "برمجة وتطوير برمجيات",
    needSummaryEn: "Software programming and development",
    categorySlug: "technical-services",
    subcategorySlug: "website-development",
    keywords: ["مبرمج", "تطوير مواقع", "تطوير تطبيقات", "برمجة", "developer"],
    requiresPhysicalLocation: false,
    needsSubjectDetail: true,
  },
  {
    id: "ui-ux-designer",
    patterns: [/(مصمم\s*واجهات|تصميم\s*واجهات|تجربه\s*المستخدم|ui\s*\/?\s*ux)/i],
    needSummaryAr: "تصميم واجهات وتجربة المستخدم UI/UX",
    needSummaryEn: "UI/UX Interface Design",
    categorySlug: "technical-services",
    subcategorySlug: "ui-ux-design",
    keywords: ["UI/UX", "تصميم واجهات", "تجربة المستخدم", "interface design"],
    requiresPhysicalLocation: false,
  },
  {
    id: "logo-graphic-design",
    patterns: [
      /(مصمم\s*شعار|تصميم\s*شعار|شعارات|لوجو|هويه\s*بصريه|مصمم\s*جرافيك|مصمم|مصمما|logo\s*design|graphic\s*design|brand\s*identity|designer)/i,
    ],
    needSummaryAr: "تصميم شعارات وهوية بصرية",
    needSummaryEn: "Logo and graphic design",
    categorySlug: "creative-services",
    subcategorySlug: "graphic-design",
    keywords: ["تصميم شعارات", "لوجو", "جرافيك", "هوية بصرية", "logo", "graphic design"],
    requiresPhysicalLocation: false,
  },
  {
    id: "photography",
    patterns: [/(مصور|تصوير\s*فوتوغرافي|تصوير\s*منتجات|photographer|photography)/i],
    needSummaryAr: "تصوير فوتوغرافي ومنتجات",
    needSummaryEn: "Commercial photography",
    categorySlug: "creative-services",
    subcategorySlug: "photography",
    keywords: ["تصوير", "مصور", "تصوير منتجات", "photography"],
    requiresPhysicalLocation: true,
    inferredDeliveryType: "in_person",
  },
  {
    id: "video-editing",
    patterns: [/(مونتاج|تحرير\s*فيديو|فيديوهات\s*ترويجيه|video\s*edit)/i],
    needSummaryAr: "مونتاج وتحرير فيديو",
    needSummaryEn: "Video editing",
    categorySlug: "creative-services",
    subcategorySlug: "video-editing",
    keywords: ["مونتاج", "تحرير فيديو", "فيديو", "video editing"],
    requiresPhysicalLocation: false,
  },
  {
    id: "translation",
    patterns: [/(مترجم|ترجمه|translator|translation)/i],
    needSummaryAr: "ترجمة احترافية",
    needSummaryEn: "Professional translation",
    categorySlug: "professional-services",
    subcategorySlug: "translation",
    keywords: ["ترجمة", "مترجم", "translation"],
    requiresPhysicalLocation: false,
  },
  {
    id: "accounting",
    patterns: [/(محاسب|محاسبه|قوايم\s*ماليه|قوائم\s*ماليه|تنظيم\s*الحسابات|accountant|accounting|bookkeeping)/i],
    needSummaryAr: "محاسبة وقوائم مالية",
    needSummaryEn: "Accounting and financial statements",
    categorySlug: "professional-services",
    subcategorySlug: "accounting",
    keywords: ["محاسبة", "محاسب", "قوائم مالية", "accounting"],
    requiresPhysicalLocation: false,
  },
  {
    id: "graduation-project",
    patterns: [
      /(مشروع\s*تخرج|مشاريع\s*تخرج|بحث\s*علمي|رساله\s*ماجستير|graduation\s*project|thesis)/i,
    ],
    needSummaryAr: "التوجيه في مشروع التخرج",
    needSummaryEn: "Graduation project guidance",
    categorySlug: "academic-services",
    subcategorySlug: "graduation-project-guidance",
    keywords: ["مشروع تخرج", "بحث", "أكاديمي", "graduation project"],
    requiresPhysicalLocation: false,
  },
];

const SPECIFIC_SUBJECT_PATTERNS: readonly {
  pattern: RegExp;
  labelAr: string;
  labelEn: string;
  extraKeywords: readonly string[];
}[] = [
  {
    pattern: /(رياضيات|جبر|تفاضل|تكامل|هندسه\s*تحليليه|math|mathematics|calculus|algebra)/i,
    labelAr: "رياضيات",
    labelEn: "Mathematics",
    extraKeywords: ["رياضيات", "Mathematics"],
  },
  {
    pattern: /(فيزياء|physics)/i,
    labelAr: "فيزياء",
    labelEn: "Physics",
    extraKeywords: ["فيزياء", "Physics"],
  },
  {
    pattern: /(كيمياء|chemistry)/i,
    labelAr: "كيمياء",
    labelEn: "Chemistry",
    extraKeywords: ["كيمياء", "Chemistry"],
  },
  {
    pattern: /(احياء|biology)/i,
    labelAr: "أحياء",
    labelEn: "Biology",
    extraKeywords: ["أحياء", "Biology"],
  },
  {
    pattern: /(انجليزي|انجليزيه|english)/i,
    labelAr: "لغة إنجليزية",
    labelEn: "English",
    extraKeywords: ["لغة إنجليزية", "English"],
  },
  {
    pattern: /(عربي|نحو|لغه\s*عربيه|arabic)/i,
    labelAr: "لغة عربية",
    labelEn: "Arabic",
    extraKeywords: ["لغة عربية", "Arabic"],
  },
  {
    pattern: /(next[\s.]?js|nextjs)/i,
    labelAr: "Next.js",
    labelEn: "Next.js",
    extraKeywords: ["Next.js", "React", "تطوير المواقع", "مبرمج"],
  },
  {
    pattern: /(supabase|تسجيل\s*الدخول|مصادقه|auth|oauth)/i,
    labelAr: "Supabase والمصادقة وتطوير الويب",
    labelEn: "Supabase, Auth & Web Development",
    extraKeywords: ["Supabase", "تطوير المواقع", "قواعد البيانات", "React", "Next.js", "مبرمج"],
  },
  {
    pattern: /(react(?!\s*native))/i,
    labelAr: "React",
    labelEn: "React",
    extraKeywords: ["React", "Next.js", "تطوير المواقع", "مبرمج"],
  },
  {
    pattern: /(flutter|react\s*native|اندرويد|ايفون|android|ios)/i,
    labelAr: "تطبيقات الجوال",
    labelEn: "Mobile Apps",
    extraKeywords: ["تطبيقات جوال", "تطوير تطبيقات", "أندرويد", "iOS"],
  },
  {
    pattern: /(قواعد\s*البيانات|قاعده\s*بيانات|sql|postgres|database)/i,
    labelAr: "قواعد البيانات",
    labelEn: "Databases",
    extraKeywords: ["قواعد البيانات", "تطوير المواقع", "مبرمج"],
  },
];

const STAGE_PATTERNS: readonly { pattern: RegExp; labelAr: string; labelEn: string }[] = [
  { pattern: /(ثانوي|ثانويه|توجيهي|high\s*school)/i, labelAr: "للمرحلة الثانوية", labelEn: "High School" },
  { pattern: /(اعدادي|متوسط|middle\s*school)/i, labelAr: "للمرحلة الإعدادية", labelEn: "Middle School" },
  { pattern: /(ابتدايي|ابتدائي|تاسيس|elementary|primary)/i, labelAr: "للمرحلة الابتدائية", labelEn: "Elementary" },
  { pattern: /(جامعي|جامعه|بكالوريوس|university|college)/i, labelAr: "للمرحلة الجامعية", labelEn: "University" },
  { pattern: /(مبتدي|مبتديين|مبتدئ|مبتدئين|beginner)/i, labelAr: "للمبتدئين", labelEn: "Beginners" },
  { pattern: /(متقدم|advanced)/i, labelAr: "للمستوى المتقدم", labelEn: "Advanced" },
];

const GREETING_ONLY_PATTERN =
  /^(?:(?:السلام\s*عليكم|مرحبا|اهلا|هلا|صباح\s*الخير|مساء\s*الخير|hi|hello|hey)\s*)*(?:(?:احتاج|اريد|ابغى|ابغي|ممكن|لو\s*سمحت)?\s*(?:مساعده|تساعدني|ساعدني|استفسار|خدمه)|help|i\s*need\s*help|can\s*you\s*help)?[!.\s؟?,،]*$/i;

function extractBudgetFromMessage(text: string): {
  maxBudget: number | null;
  currencyCode: "YER" | "USD" | "SAR" | null;
} {
  const norm = normalizeSearchText(text);
  const budgetRegex =
    /(?:ميزانيه|ميزانيتي|حد\s*اقصي|بحدود|لا\s*يتجاوز|اقل\s*من|budget|under|max|up\s*to)\s*[:\-]?\s*(\d{1,7})|(\d{2,7})\s*(?:ريال|دولار|سعودي|يمني|yer|usd|sar|\$)/i;
  const match = norm.match(budgetRegex);
  const rawNum = match?.[1] ?? match?.[2];
  if (!rawNum) return { maxBudget: null, currencyCode: null };

  const amount = Number(rawNum);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { maxBudget: null, currencyCode: null };
  }

  let currencyCode: "YER" | "USD" | "SAR" = "YER";
  if (/(دولار|usd|\$)/i.test(norm)) currencyCode = "USD";
  else if (/(سعودي|sar)/i.test(norm)) currencyCode = "SAR";

  return { maxBudget: amount, currencyCode };
}

function extractSubjectAndStage(
  text: string,
  locale: Locale,
): { subjectOrSpecialty: string | null; extraKeywords: string[] } {
  const norm = normalizeSearchText(text);
  const subjects: string[] = [];
  const extraKeywords: string[] = [];

  for (const s of SPECIFIC_SUBJECT_PATTERNS) {
    if (s.pattern.test(norm)) {
      const label = locale === "ar" ? s.labelAr : s.labelEn;
      if (!subjects.includes(label)) {
        subjects.push(label);
      }
      extraKeywords.push(...s.extraKeywords);
    }
  }

  let stage: string | null = null;
  for (const st of STAGE_PATTERNS) {
    if (st.pattern.test(norm)) {
      stage = locale === "ar" ? st.labelAr : st.labelEn;
      extraKeywords.push(st.labelAr);
      break;
    }
  }

  if (subjects.length === 0) {
    return { subjectOrSpecialty: null, extraKeywords: [] };
  }

  const combined = stage ? `${subjects.join(" / ")} ${stage}` : subjects.join(" / ");
  return {
    subjectOrSpecialty: combined,
    extraKeywords,
  };
}

/**
 * Extracts structured search slots for `SERVICE_DISCOVERY` turns.
 *
 * CRITICAL ANTI-STALE RULE:
 * When `resetOnTopicChange` is `true` (or when a brand-new compound service intent
 * differs from `previousSlots.categorySlug`), starts from `EMPTY_CUSTOMER_SLOTS`
 * so ZERO old keywords, categories, cities, or specialties leak across requests!
 */
export function extractAndMergeCustomerSlots(params: {
  message: string;
  previousSlots: CustomerSearchSlots;
  categories: readonly CategoryWithSubcategories[];
  locale: Locale;
  lastAskedSlot?: CustomerSlotQuestionKey | null;
  aiPatch?: Partial<CustomerSearchSlots> | null;
  resetOnTopicChange?: boolean;
}): CustomerSearchSlots {
  const {
    message,
    previousSlots,
    categories,
    locale,
    lastAskedSlot,
    aiPatch,
    resetOnTopicChange = false,
  } = params;

  const trimmed = message.trim();
  const norm = normalizeSearchText(trimmed);

  // Detect compound service rule early so we can also auto-reset if user explicitly
  // switched to a different service category mid-chat
  let matchedCompound: CompoundIntentRule | null = null;
  for (const rule of COMPOUND_INTENT_RULES) {
    if (rule.patterns.some((p) => p.test(norm))) {
      matchedCompound = rule;
      break;
    }
  }

  const switchedCategory = Boolean(
    matchedCompound?.categorySlug &&
      previousSlots.categorySlug &&
      matchedCompound.categorySlug !== previousSlots.categorySlug,
  );
  const switchedSubcategory = Boolean(
    matchedCompound?.subcategorySlug &&
      previousSlots.subcategorySlug &&
      matchedCompound.subcategorySlug !== previousSlots.subcategorySlug &&
      lastAskedSlot !== "subjectOrSpecialty",
  );

  const shouldStartFresh =
    resetOnTopicChange || switchedCategory || switchedSubcategory;

  const next: CustomerSearchSlots = shouldStartFresh
    ? { ...EMPTY_CUSTOMER_SLOTS, keywords: [] }
    : {
        ...EMPTY_CUSTOMER_SLOTS,
        ...previousSlots,
        keywords: [...(previousSlots.keywords ?? [])],
      };

  if (!trimmed || GREETING_ONLY_PATTERN.test(norm)) {
    return next;
  }

  // 1. Delivery type extraction
  const detDelivery = extractDeliveryTypeFromText(trimmed);
  const resolvedDelivery = detDelivery ?? aiPatch?.deliveryType ?? null;
  if (resolvedDelivery) {
    next.deliveryType = resolvedDelivery;
    if (resolvedDelivery === "remote" && !extractCityAndAreaFromText(trimmed).city) {
      next.city = null;
      next.area = null;
    }
  } else if (
    lastAskedSlot === "deliveryType" &&
    /(لا\s*يهم|اي\s*شي|كلاهما|both|either|any)/i.test(norm)
  ) {
    next.deliveryType = "both";
  }

  // 2. City & area extraction (Yemen governorates catalog)
  const detLoc = extractCityAndAreaFromText(trimmed);
  if (detLoc.city) {
    next.city = detLoc.city;
    if (detLoc.area) next.area = detLoc.area;
  } else if (aiPatch?.city) {
    const aiLoc = extractCityAndAreaFromText(aiPatch.city);
    next.city = aiLoc.city ?? aiPatch.city;
    if (aiPatch.area) next.area = aiPatch.area;
  } else if (lastAskedSlot === "city" && trimmed.length >= 2 && trimmed.length <= 50) {
    next.city = trimmed;
  }

  // 3. Budget extraction
  const detBudget = extractBudgetFromMessage(trimmed);
  if (detBudget.maxBudget !== null) {
    next.maxBudget = detBudget.maxBudget;
    next.currencyCode = detBudget.currencyCode;
  } else if (aiPatch?.maxBudget !== null && aiPatch?.maxBudget !== undefined) {
    next.maxBudget = aiPatch.maxBudget;
    if (aiPatch.currencyCode) next.currencyCode = aiPatch.currencyCode;
  }

  // 4. Apply compound intent rule
  if (matchedCompound) {
    next.needSummary =
      locale === "ar"
        ? matchedCompound.needSummaryAr
        : matchedCompound.needSummaryEn;
    if (matchedCompound.requiresPhysicalLocation) {
      next.requiresPhysicalLocation = true;
      if (!next.deliveryType && matchedCompound.inferredDeliveryType) {
        next.deliveryType = matchedCompound.inferredDeliveryType;
      }
    }
    if (matchedCompound.needsSubjectDetail) {
      next.needsSubjectDetail = true;
    }

    const verified = verifyTaxonomyAgainstCatalog(categories, {
      categorySlug: matchedCompound.categorySlug,
      subcategorySlug: matchedCompound.subcategorySlug,
    });
    if (verified.category) next.categorySlug = verified.category.slug;
    if (verified.subcategory) next.subcategorySlug = verified.subcategory.slug;

    next.keywords = Array.from(
      new Set([...next.keywords, ...matchedCompound.keywords]),
    ).slice(0, 12);
  }

  // 5. Subject, educational stage, or technical stack extraction
  const subjectInfo = extractSubjectAndStage(trimmed, locale);
  if (subjectInfo.subjectOrSpecialty) {
    next.subjectOrSpecialty = subjectInfo.subjectOrSpecialty;
    next.keywords = Array.from(
      new Set([...next.keywords, ...subjectInfo.extraKeywords]),
    ).slice(0, 12);
  } else if (
    lastAskedSlot === "subjectOrSpecialty" &&
    trimmed.length >= 2 &&
    !detDelivery &&
    !detLoc.city
  ) {
    next.subjectOrSpecialty = trimmed.slice(0, 140);
    const cleanTokens = extractMeaningfulSearchTokens(trimmed);
    next.keywords = Array.from(
      new Set([...next.keywords, ...cleanTokens]),
    ).slice(0, 12);
  }

  // 6. Merge AI-provided structured extraction (strictly verified against real DB taxonomy)
  if (aiPatch) {
    if (aiPatch.needSummary && !matchedCompound && (!next.needSummary || shouldStartFresh)) {
      next.needSummary = aiPatch.needSummary;
    }
    if (aiPatch.subjectOrSpecialty && !next.subjectOrSpecialty) {
      next.subjectOrSpecialty = aiPatch.subjectOrSpecialty;
    }
    if (aiPatch.requiresPhysicalLocation) {
      next.requiresPhysicalLocation = true;
      if (!next.deliveryType) {
        next.deliveryType = "in_person";
      }
    }
    if (aiPatch.needsSubjectDetail) {
      next.needsSubjectDetail = true;
    }

    if (aiPatch.categorySlug || aiPatch.subcategorySlug) {
      const verifiedAiTax = verifyTaxonomyAgainstCatalog(categories, {
        categorySlug: aiPatch.categorySlug,
        subcategorySlug: aiPatch.subcategorySlug,
      });
      if (verifiedAiTax.category && (!next.categorySlug || shouldStartFresh)) {
        next.categorySlug = verifiedAiTax.category.slug;
      }
      if (verifiedAiTax.subcategory && (!next.subcategorySlug || shouldStartFresh)) {
        next.subcategorySlug = verifiedAiTax.subcategory.slug;
      }
    }

    if (Array.isArray(aiPatch.keywords) && aiPatch.keywords.length > 0) {
      const cleanedAiKws = aiPatch.keywords.filter(
        (kw) => extractMeaningfulSearchTokens(kw).length > 0,
      );
      next.keywords = Array.from(
        new Set([...next.keywords, ...cleanedAiKws]),
      ).slice(0, 12);
    }
  }

  // 7. Fallback taxonomy scoring from real DB categories if no category matched yet
  if (!next.categorySlug) {
    const scored = scoreTaxonomyMatches(trimmed, categories);
    const best = scored[0];
    if (best && best.score >= 12) {
      next.categorySlug = best.category.slug;
      if (best.subcategory) {
        next.subcategorySlug = best.subcategory.slug;
      }
      if (best.subcategory?.slug === "private-tutoring") {
        next.needsSubjectDetail = true;
      }
      next.keywords = Array.from(
        new Set([...next.keywords, ...best.matchedTerms]),
      ).slice(0, 12);
    }
  }

  // 8. If customer provided a substantive service need without matching a preset rule
  if (
    !next.needSummary &&
    !detDelivery &&
    !detLoc.city &&
    lastAskedSlot !== "deliveryType" &&
    lastAskedSlot !== "city"
  ) {
    const meaningfulTokens = extractMeaningfulSearchTokens(trimmed);
    if (meaningfulTokens.length > 0) {
      next.needSummary = trimmed.slice(0, 180);
      next.keywords = Array.from(
        new Set([...next.keywords, ...meaningfulTokens]),
      ).slice(0, 12);
    }
  }

  return next;
}

export interface NextDialogStepDecision {
  readyToSearch: boolean;
  nextQuestionSlot: CustomerSlotQuestionKey | null;
  questionText: string;
  quickOptions: CustomerQuickOption[];
}

/**
 * Pure progressive conversation controller for `SERVICE_DISCOVERY`:
 * - Asks strictly ONE question per turn.
 * - Never asks for already supplied information.
 * - NEVER asks for governorate/city when deliveryType is `remote`.
 * - Triggers fresh real-DB search immediately once required slots are complete.
 */
export function decideNextCustomerDialogStep(params: {
  slots: CustomerSearchSlots;
  locale: Locale;
  friendlyAck?: string | null;
}): NextDialogStepDecision {
  const { slots, locale, friendlyAck } = params;

  const hasCoreNeed = Boolean(
    slots.needSummary ||
      slots.categorySlug ||
      slots.subjectOrSpecialty ||
      slots.keywords.length > 0,
  );

  // Step 1: Clarify what service the customer needs
  if (!hasCoreNeed) {
    return {
      readyToSearch: false,
      nextQuestionSlot: "need",
      questionText:
        locale === "ar"
          ? "أهلاً بك في مساعد دليلك الذكي! يمكنك سؤالي عن أي موضوع عام أو تقني أو تعليمي، أو إخباري بالخدمة التي تبحث عنها (مثل: مدرس رياضيات، مبرمج، مصمم شعارات، أو كهربائي)."
          : "Welcome to Dalilak AI Assistant! Ask me any general, technical, or educational question, or tell me what service you are looking for (e.g., math tutor, developer, logo designer, or electrician).",
      quickOptions:
        locale === "ar"
          ? [
              { label: "مدرس خصوصي", value: "أريد مدرس خصوصي" },
              { label: "مبرمج مواقع أو تطبيقات", value: "أريد مبرمجاً" },
              { label: "مصمم شعارات", value: "أحتاج مصمم شعارات" },
              { label: "ما الفرق بين React وNext.js؟", value: "ما الفرق بين React وNext.js؟" },
            ]
          : [
              { label: "Private Tutor", value: "I need a private tutor" },
              { label: "Web / App Developer", value: "I need a programmer" },
              { label: "Logo Designer", value: "I need a logo designer" },
              { label: "React vs Next.js", value: "What is the difference between React and Next.js?" },
            ],
    };
  }

  // Step 2: Ask delivery preference for services where in-person vs remote meaningfully changes results
  const shouldAskDelivery =
    !slots.deliveryType &&
    !slots.requiresPhysicalLocation &&
    (slots.categorySlug === "educational-services" ||
      slots.categorySlug === "academic-services" ||
      slots.subcategorySlug === "private-tutoring" ||
      slots.subcategorySlug === "educational-courses" ||
      slots.subcategorySlug === "technical-consulting");

  if (shouldAskDelivery) {
    const ack =
      friendlyAck?.trim() ||
      (locale === "ar"
        ? "أكيد، أستطيع مساعدتك في العثور على أفضل خيار مناسب."
        : "Sure, I can help you find the right specialist.");

    const q =
      slots.categorySlug === "educational-services"
        ? locale === "ar"
          ? `${ack} هل تفضل الدروس عن بُعد أم حضورياً؟`
          : `${ack} Would you prefer remote lessons or in-person?`
        : locale === "ar"
          ? `${ack} هل تفضل تقديم الخدمة عن بُعد أم حضورياً؟`
          : `${ack} Would you prefer the service remotely or in-person?`;

    return {
      readyToSearch: false,
      nextQuestionSlot: "deliveryType",
      questionText: q,
      quickOptions:
        locale === "ar"
          ? [
              { label: "حضوري", value: "حضوري", slotPatch: { deliveryType: "in_person" } },
              { label: "عن بُعد", value: "عن بُعد", slotPatch: { deliveryType: "remote", city: null, area: null } },
              { label: "كلاهما / لا يهم", value: "كلاهما", slotPatch: { deliveryType: "both" } },
            ]
          : [
              { label: "In-person", value: "in-person", slotPatch: { deliveryType: "in_person" } },
              { label: "Remote", value: "remote", slotPatch: { deliveryType: "remote", city: null, area: null } },
              { label: "Either / Both", value: "both", slotPatch: { deliveryType: "both" } },
            ],
    };
  }

  // Step 3: Ask governorate/city ONLY when in-person (or inherently physical) — NEVER when remote!
  const needsCity =
    (slots.deliveryType === "in_person" || slots.requiresPhysicalLocation) &&
    !slots.city;

  if (needsCity) {
    return {
      readyToSearch: false,
      nextQuestionSlot: "city",
      questionText:
        locale === "ar"
          ? "في أي محافظة تبحث عن مقدم الخدمة؟"
          : "Which governorate/city are you looking in?",
      quickOptions: YEMEN_CITIES_CATALOG.map((city) => ({
        label: locale === "ar" ? city.nameAr : city.nameEn,
        value: locale === "ar" ? city.nameAr : city.nameEn,
        slotPatch: { city: city.nameAr },
      })),
    };
  }

  // Step 4: Ask ONE clarifying specialty/stack question when tutoring OR generic programmer was asked broadly
  const isGenericProgrammer =
    slots.categorySlug === "technical-services" &&
    slots.needsSubjectDetail &&
    !slots.subjectOrSpecialty;

  if (isGenericProgrammer) {
    return {
      readyToSearch: false,
      nextQuestionSlot: "subjectOrSpecialty",
      questionText:
        locale === "ar"
          ? "ما نوع المشروع أو المشكلة البرمجية والتقنية التي تستخدمها (مثلاً: موقع Next.js، تطبيق جوال، أو مشكلة تسجيل دخول Supabase)؟"
          : "What type of project, tech stack, or programming issue do you need help with (e.g., Next.js website, mobile app, or Supabase auth)?",
      quickOptions:
        locale === "ar"
          ? [
              { label: "Next.js / React", value: "أستخدم Next.js" },
              { label: "مشكلة تسجيل دخول Supabase", value: "مشكلة في تسجيل الدخول باستخدام Supabase" },
              { label: "تطبيق جوال", value: "تطبيق جوال أندرويد وآيفون" },
              { label: "متجر أو موقع إلكتروني", value: "تطوير موقع إلكتروني" },
            ]
          : [
              { label: "Next.js / React", value: "I use Next.js" },
              { label: "Supabase Login / Auth", value: "Login issue with Supabase" },
              { label: "Mobile App", value: "Android & iOS mobile app" },
              { label: "Business Website", value: "Website development" },
            ],
    };
  }

  const needsTutoringSubject =
    (slots.needsSubjectDetail || slots.subcategorySlug === "private-tutoring") &&
    slots.categorySlug === "educational-services" &&
    !slots.subjectOrSpecialty;

  if (needsTutoringSubject) {
    return {
      readyToSearch: false,
      nextQuestionSlot: "subjectOrSpecialty",
      questionText:
        locale === "ar"
          ? "ما المادة والمرحلة الدراسية التي تحتاجها؟"
          : "Which subject and grade/academic level do you need?",
      quickOptions:
        locale === "ar"
          ? [
              { label: "رياضيات للثانوية", value: "رياضيات للثانوية" },
              { label: "فيزياء للثانوية", value: "فيزياء للثانوية" },
              { label: "لغة إنجليزية", value: "لغة إنجليزية" },
              { label: "مقررات جامعية", value: "مقررات جامعية" },
            ]
          : [
              { label: "High School Math", value: "High school mathematics" },
              { label: "High School Physics", value: "High school physics" },
              { label: "English Language", value: "English language" },
              { label: "University Subjects", value: "University courses" },
            ],
    };
  }

  // All required slots collected -> ready for fresh isolated DB search!
  return {
    readyToSearch: true,
    nextQuestionSlot: null,
    questionText:
      locale === "ar"
        ? "ممتاز! إليك أفضل النتائج المطابقة لاحتياجك من منصة دليلك:"
        : "Great! Here are the best matching results from Dalilak:",
    quickOptions: [],
  };
}
