import { formatServicePrice } from "@/features/services/utils";
import type { Locale, ProviderDeliveryPreference, ServicePricingModel } from "@/types";
import type {
  DescriptionRefineAction,
  DescriptionRefineResult,
  ProfileImproveRequestInput,
  ProfileImproveResult,
  ReplySuggestResult,
} from "./schemas";

export interface RealServiceFactContext {
  id: string;
  titleAr: string;
  titleEn: string | null;
  descriptionAr: string;
  descriptionEn: string | null;
  pricingModel: ServicePricingModel;
  priceAmount: number | null;
  currencyCode: string;
  pricingUnit: string | null;
  deliveryType: ProviderDeliveryPreference;
  city: string | null;
  area: string | null;
  providerDisplayName: string;
  requestDescription?: string | null;
  requestDeliveryType?: string | null;
  requestLocation?: string | null;
}

/**
 * Deterministic, fact-preserving fallback for service description refinement
 * when an external LLM key is not configured. Never invents credentials,
 * years of experience, guarantees, or prices.
 */
export function buildDeterministicDescriptionRefinement(params: {
  action: DescriptionRefineAction;
  targetLanguage: "ar" | "en";
  currentTitle: string;
  currentDescription: string;
  locale: Locale;
}): DescriptionRefineResult {
  const { action, targetLanguage, currentTitle, currentDescription, locale } =
    params;

  const cleaned = currentDescription
    .replace(/\s+/g, " ")
    .replace(/\s+([،.,؛!?؟])/g, "$1")
    .trim();

  const sentences = cleaned
    .split(/(?<=[.!؟\n])\s+|،\s*/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4);

  const highlights = sentences.slice(0, 5);

  const suggestedTitles: string[] = [];
  if (action === "suggest_title") {
    const baseSnippet = (sentences[0] ?? cleaned)
      .replace(/^(أنا|انا|أقدم|اقدم|نقدم|i offer|i provide)\s+/i, "")
      .replace(/[.،!؟]+$/g, "")
      .trim()
      .slice(0, 75);
    if (baseSnippet.length >= 3) {
      suggestedTitles.push(baseSnippet);
    }
    if (currentTitle.trim().length >= 3 && !suggestedTitles.includes(currentTitle.trim())) {
      suggestedTitles.push(currentTitle.trim());
    }
  }

  let refinedText = cleaned;
  let summaryOfChanges =
    locale === "ar"
      ? "تم تنسيق النص مع الحفاظ الكامل على المعلومات الأصلية دون إضافة أي بيانات غير مذكورة."
      : "Formatted your text while preserving only your original stated facts.";

  if (action === "shorten") {
    refinedText =
      sentences.slice(0, 2).join(targetLanguage === "ar" ? "، " : ". ") ||
      cleaned.slice(0, 220);
    summaryOfChanges =
      locale === "ar"
        ? "تم اختصار الوصف إلى النقاط الأساسية المذكورة في نصك."
        : "Shortened the description to the core points stated in your text.";
  } else if (action === "expand" || action === "clarify") {
    const bulletLines =
      highlights.length > 1
        ? highlights.map((h) => `• ${h}`).join("\n")
        : `• ${cleaned}`;
    refinedText =
      targetLanguage === "ar"
        ? `${currentTitle ? `${currentTitle}\n\n` : ""}تفاصيل الخدمة:\n${bulletLines}`
        : `${currentTitle ? `${currentTitle}\n\n` : ""}Service Details:\n${bulletLines}`;
    summaryOfChanges =
      locale === "ar"
        ? "تم تنظيم الوصف في نقاط واضحة للعملاء بالاعتماد على نصك الأصلي فقط."
        : "Organized your description into clear bullet points using only your original text.";
  } else if (
    action === "rewrite_professional" ||
    action === "improve" ||
    action === "generate"
  ) {
    refinedText =
      targetLanguage === "ar"
        ? `نقدم لكم: ${cleaned}`
        : `Service overview: ${cleaned}`;
  } else if (action === "fix_spelling" || action === "fix_grammar") {
    refinedText = cleaned
      .replace(/\s{2,}/g, " ")
      .replace(/([،.,؛])([^\s])/g, "$1 $2");
    summaryOfChanges =
      locale === "ar"
        ? "تم تنظيف علامات الترقيم والمسافات دون تغيير المعنى."
        : "Cleaned punctuation and spacing without altering your meaning.";
  }

  return {
    action,
    targetLanguage,
    originalText: currentDescription,
    refinedText: action === "extract_highlights" || action === "suggest_title" ? "" : refinedText,
    highlights: action === "extract_highlights" ? highlights : [],
    suggestedTitles,
    summaryOfChanges,
    source: "fallback",
  };
}

/**
 * Deterministic profile analysis & improvement fallback.
 * Detects missing fields strictly from actual form inputs and never invents
 * degrees, certificates, or years of experience.
 */
export function buildDeterministicProfileImprovement(
  input: ProfileImproveRequestInput,
): ProfileImproveResult {
  const { locale } = input;
  const missingFields: string[] = [];
  const clarityTips: string[] = [];

  if (!input.primaryCategoryName && !input.primarySpecialization) {
    missingFields.push(
      locale === "ar"
        ? "التصنيف الرئيسي والتخصص الدقيق"
        : "Primary category and core specialization",
    );
  }
  if (!input.headlineAr.trim() && !input.headlineEn.trim()) {
    missingFields.push(
      locale === "ar"
        ? "العنوان المهني المختصر"
        : "Short professional headline",
    );
  }
  if (input.bioAr.trim().length < 25 && input.bioEn.trim().length < 25) {
    missingFields.push(
      locale === "ar"
        ? "نبذة تعريفية واضحة تشرح الخدمات التي تقدمها"
        : "A clear professional bio explaining what services you offer",
    );
  }
  if (input.skills.length < 3) {
    missingFields.push(
      locale === "ar"
        ? "مهارات وتخصصات إضافية لتسهيل وصول العملاء إليك في البحث"
        : "Additional skills to help clients discover your profile in search",
    );
  }
  if (!input.city.trim() || !input.area.trim()) {
    missingFields.push(
      locale === "ar"
        ? "المحافظة والمنطقة"
        : "City/Governorate and district",
    );
  }
  if (input.qualificationsCount === 0) {
    missingFields.push(
      locale === "ar"
        ? "المؤهلات أو الشهادات الداعمة (إن وجدت) لتعزيز الثقة والتوثيق"
        : "Supporting qualifications or certificates (if available) for verification",
    );
  }

  const normalizedSkills = Array.from(
    new Set(
      input.skills
        .map((s) => s.trim())
        .filter((s) => s.length >= 2),
    ),
  );

  const spec = input.primarySpecialization.trim();
  const cityText = [input.city.trim(), input.area.trim()].filter(Boolean).join(" — ");

  const suggestedHeadlineAr =
    input.headlineAr.trim() ||
    (spec
      ? `متخصص في ${spec}${input.city.trim() ? ` — ${input.city.trim()}` : ""}`
      : null);

  const bioPartsAr: string[] = [];
  if (input.bioAr.trim()) {
    bioPartsAr.push(input.bioAr.trim());
  } else if (spec) {
    bioPartsAr.push(`أقدم خدمات متخصصة في مجال ${spec}.`);
  }
  if (normalizedSkills.length > 0 && !input.bioAr.includes(normalizedSkills[0] ?? "")) {
    bioPartsAr.push(`أبرز المهارات: ${normalizedSkills.slice(0, 6).join("، ")}.`);
  }
  if (cityText && !input.bioAr.includes(input.city.trim())) {
    bioPartsAr.push(`نطاق التواجد: ${cityText}.`);
  }

  clarityTips.push(
    locale === "ar"
      ? "اذكر بوضوح نوع الخدمات التي تقدمها وطريقة التنفيذ (حضوري أو عن بُعد) دون مبالغة."
      : "Clearly state your core services and delivery mode (in-person or remote).",
    locale === "ar"
      ? "أضف كلمات مفتاحية دقيقة في قائمة المهارات يبحث بها العملاء في دليلك."
      : "Add specific skill tags that clients actually search for on Dalilak.",
  );

  return {
    headlineAr: suggestedHeadlineAr ? suggestedHeadlineAr.slice(0, 140) : null,
    headlineEn: input.headlineEn.trim() || null,
    bioAr: bioPartsAr.length > 0 ? bioPartsAr.join("\n").slice(0, 2000) : null,
    bioEn: input.bioEn.trim() || null,
    experienceSummary: input.experienceSummary.trim() || null,
    organizedSkills: normalizedSkills,
    missingFields,
    clarityTips,
    source: "fallback",
  };
}

/**
 * Deterministic customer reply generator strictly grounded in real DB service facts.
 * Never fabricates prices, schedules, or availability not stored in Dalilak.
 */
export function buildDeterministicGroundedReply(params: {
  customerMessage: string;
  service: RealServiceFactContext;
  locale: Locale;
  tone: "professional" | "friendly" | "concise";
}): ReplySuggestResult {
  const { customerMessage, service, locale, tone } = params;
  const normalizedMsg = customerMessage.toLowerCase();

  const serviceTitle =
    locale === "ar"
      ? service.titleAr
      : service.titleEn || service.titleAr;

  const formattedPrice = formatServicePrice(
    service.priceAmount,
    service.currencyCode,
    service.pricingUnit,
    locale,
    service.pricingModel,
  );

  const usedFacts: string[] = [];
  const lines: string[] = [];

  // Greeting
  if (locale === "ar") {
    lines.push(
      tone === "friendly"
        ? "أهلاً بك، شكراً لتواصلك معي بخصوص الخدمة!"
        : "مرحباً بك، شكراً لتواصلك واستفسارك.",
    );
  } else {
    lines.push(
      tone === "friendly"
        ? "Hello! Thank you for reaching out about my service."
        : "Hello, thank you for your inquiry.",
    );
  }

  // Delivery mode check
  const asksRemote = /(عن بعد|اونلاين|أونلاين|انترنت|remote|online)/i.test(normalizedMsg);
  const asksInPerson = /(حضوري|في المنزل|في البيت|ميداني|مباشر|in person|onsite)/i.test(normalizedMsg);

  if (asksRemote || asksInPerson || tone !== "concise") {
    if (service.deliveryType === "both") {
      lines.push(
        locale === "ar"
          ? `أقدم خدمة "${serviceTitle}" حضورياً وعن بُعد${service.city ? ` (متواجد حضورياً في ${service.city}${service.area ? ` — ${service.area}` : ""})` : ""}.`
          : `I offer "${serviceTitle}" both in-person and remotely${service.city ? ` (in-person in ${service.city})` : ""}.`,
      );
      usedFacts.push(
        locale === "ar" ? "طريقة التقديم: حضوري وعن بُعد" : "Delivery: in-person & remote",
      );
    } else if (service.deliveryType === "remote") {
      lines.push(
        locale === "ar"
          ? `نعم، أقدم خدمة "${serviceTitle}" عن بُعد.`
          : `I offer "${serviceTitle}" remotely.`,
      );
      usedFacts.push(locale === "ar" ? "طريقة التقديم: عن بُعد" : "Delivery: remote");
    } else {
      lines.push(
        locale === "ar"
          ? `أقدم خدمة "${serviceTitle}" حضورياً${service.city ? ` في ${service.city}${service.area ? ` — ${service.area}` : ""}` : ""} (حالياً لا تتوفر عن بُعد ضمن تفاصيل الخدمة).`
          : `I currently offer "${serviceTitle}" in-person${service.city ? ` in ${service.city}` : ""}.`,
      );
      usedFacts.push(
        locale === "ar"
          ? `طريقة التقديم: حضوري${service.city ? ` (${service.city})` : ""}`
          : `Delivery: in-person${service.city ? ` (${service.city})` : ""}`,
      );
    }
  }

  // Pricing check — strictly from DB
  const asksPrice = /(سعر|كم|تكلف|بكم|مبلغ|price|cost|rate|how much)/i.test(normalizedMsg);
  if (asksPrice || service.priceAmount !== null) {
    if (service.pricingModel === "custom_quote" && service.priceAmount === null) {
      lines.push(
        locale === "ar"
          ? "التسعير يتم حسب تفاصيل المطلوب (عرض سعر مخصص)؛ يسعدني تزويدك بالتكلفة الدقيقة بعد توضيح متطلباتك."
          : "Pricing is based on a custom quote; I will be happy to provide an exact quote once you share your requirements.",
      );
      usedFacts.push(locale === "ar" ? "التسعير: عرض سعر مخصص" : "Pricing: custom quote");
    } else {
      lines.push(
        locale === "ar"
          ? `السعر المسجل للخدمة هو ${formattedPrice}.`
          : `The listed rate for this service is ${formattedPrice}.`,
      );
      usedFacts.push(
        locale === "ar" ? `السعر المسجل: ${formattedPrice}` : `Listed price: ${formattedPrice}`,
      );
    }
  }

  // Schedule / timing — never fabricate!
  const asksSchedule = /(موعد|متى|وقت|جدول|اليوم|غدا|غداً|when|schedule|available|time)/i.test(
    normalizedMsg,
  );
  let missingDetailsNote: string | null = null;
  if (asksSchedule) {
    lines.push(
      locale === "ar"
        ? "يمكننا التنسيق على الموعد المناسب لكلينا بعد تأكيد التفاصيل."
        : "We can coordinate a mutually convenient time once we confirm the details.",
    );
    missingDetailsNote =
      locale === "ar"
        ? "لم يتم تحديد موعد محدد تلقائياً لعدم توفر جدول مواعيد في بيانات الخدمة؛ يمكنك إضافة الوقت المناسب لك قبل الإرسال."
        : "No specific date or time was invented because schedule slots are not stored on the service; add your availability before sending.";
  }

  lines.push(
    locale === "ar"
      ? "يسعدني الإجابة عن أي تفاصيل إضافية تحتاجها."
      : "Please let me know if you have any additional details or questions.",
  );

  return {
    suggestedReply: lines.join("\n"),
    usedFacts,
    missingDetailsNote,
    serviceTitle,
    source: "fallback",
  };
}
