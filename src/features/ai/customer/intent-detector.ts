import "server-only";

import type { CategoryWithSubcategories } from "@/features/categories/types";
import {
  extractCityAndAreaFromText,
  extractDeliveryTypeFromText,
  verifyTaxonomyAgainstCatalog,
} from "@/features/ai/provider/taxonomy-matcher";
import { normalizeSearchText } from "@/features/search/utils";
import {
  AI_CORE_SECURITY_SYSTEM_PREAMBLE,
  AiServiceError,
  callStructuredAi,
  isAiProviderConfigured,
  sanitizeAiUserInput,
  wrapUntrustedUserContent,
} from "@/lib/ai";
import type { Locale } from "@/types";
import type { AuthenticatedAiActor } from "../server/auth-guard";
import { checkDailyAiBudget, recordAiUsageLog } from "../server/usage-logger";
import {
  intentAnalysisAiOutputSchema,
  type ConversationContextState,
  type CustomerChatRequestInput,
  type CustomerIntentType,
  type IntentAnalysisResult,
} from "./schemas";

/**
 * Explicit service-hiring verbs / marketplace discovery intents (AR & EN).
 * Example: "أريد مدرس رياضيات", "أحتاج مبرمجاً يساعدني في مشكلة برمجية", "I need a math tutor".
 */
const EXPLICIT_SERVICE_HIRING_PATTERN =
  /(?:اريد|احتاج|ابحث\s+عن|ابغي|ابغى|مطلوب|دلني\s+علي|رشح\s+لي|اقترح\s+لي|ابغالي|ودي|هل\s+يوجد|في\s+عندكم|عندكم|ممكن\s+توفر|looking\s+for|i\s+need|i\s+want|need\s+a|want\s+a|hire|find\s+me|find\s+a|recommend\s+a|search\s+for)\s+(?:لي\s+|الي\s+)?(?:شخص|احد|واحد|مقدم\s*خدمه|خبير|مختص|متخصص|استاذ|مدرس|معلم|مدرب|مبرمج|مطور|مصمم|مهندس|معماري|كهربايي|كهربائي|سباك|مترجم|محاسب|مصور|فني|محرر|دروس|دوره|كورس|خدمه|tutor|teacher|coach|developer|programmer|engineer|designer|architect|electrician|plumber|translator|accountant|photographer|editor|specialist|freelancer|provider|service)/i;

/**
 * Direct standalone service/specialist request patterns (even without a leading verb),
 * e.g. "مدرس رياضيات", "كهربائي في تعز", "مصمم هوية بصرية", "تطوير موقع إلكتروني".
 */
const STANDALONE_SERVICE_REQUEST_PATTERN =
  /^(?:(?:اريد|احتاج|ابحث\s+عن|ابغي|ابغى|مطلوب|need|want|find)\s+)?(?:مدرس|معلم|استاذ|دروس\s*خصوصيه|مدرب\s*لغه|مبرمج|مطور\s*(?:مواقع|تطبيقات|ويب|اندرويد|ايفون)|مصمم\s*(?:شعار|شعارات|جرافيك|هويه|واجهات|مواقع)|تصميم\s*(?:شعار|هويه\s*بصريه|واجهات|موقع|مخطط)|تطوير\s*(?:موقع|تطبيق|متجر)|مهندس\s*معماري|كهربايي|كهربائي|سباك|مترجم|محاسب|مصور|مونتاج|مشروع\s*تخرج|private\s*tutor|math\s*tutor|web\s*developer|mobile\s*developer|logo\s*designer|graphic\s*designer|architect|electrician|plumber|translator|accountant)\b/i;

/**
 * Compound natural-language service requests that describe hiring someone to do a task.
 */
const COMPOUND_SERVICE_REQUEST_PATTERN =
  /(?:شخص(?:ا)?\s+يرسم\s+لي|احد\s+يرسم\s+لي|شخص\s+يصمم\s+لي|احد\s+يصلح\s+لي|شخص\s+يصلح\s+لي|شخص\s+يبرمج\s+لي|احد\s+يطور\s+لي|شخص\s+يدرسني|احد\s+يشرح\s+لي\s+دروس\s+خصوصيه|someone\s+to\s+(?:build|design|draw|fix|teach|tutor|develop|translate))/i;

/**
 * Comparison requests explicitly comparing platform providers/services.
 */
const SERVICE_COMPARISON_PATTERN =
  /(?:قارن|مقارنه|ايهما\s+افضل|ايهم\s+افضل|الفرق\s+في\s+السعر|الارخص|الاعلي\s+تقييما|compare|comparison|which\s+(?:one|provider|service)\s+is\s+better|cheapest\s+vs|best\s+rated)/i;

/**
 * Clear knowledge / educational / conceptual / career / everyday question patterns.
 */
const GENERAL_QUESTION_PATTERN =
  /(?:^(?:ما\s+هو|ما\s+هي|ما\s+معني|ما\s+الفرق\s+بين|ما\s+افضل\s+طريقه|ما\s+فوائد|ما\s+انواع|اشرح\s+لي|اشرح|وضح\s+لي|عرفني\s+علي|كيف\s+احسب|كيف\s+اكتب|كيف\s+ابدا|كيف\s+اتعلم|كيف\s+احسن|كيف\s+استعد|كيف\s+انظم|كيف\s+اختار|لماذا|متي|what\s+is|what\s+are|what'?s\s+the\s+difference|difference\s+between|explain|how\s+do\s+i|how\s+to|how\s+can\s+i|why\s+does|benefits\s+of|best\s+way\s+to)\b|(?:قانون\s+نيوتن|مساحه\s+المثلث|سيره\s+ذاتيه|العمل\s+الحر|مقابله\s+عمل|تنظيم\s+الوقت|فوائد\s+القراءه|انواع\s+الطابعات|جهاز\s+كمبيوتر|مفهوم\s+api|تصميم\s+قاعده\s+بيانات|الفرق\s+بين\s+الجبر\s+والهندسه|الفرق\s+بين\s+react|تعلم\s+اللغه\s+الانجليزيه|ساعدني\s+في\s+فهم\s+درس|newton'?s?\s+second\s+law|area\s+of\s+a?\s*triangle|write\s+a\s+(?:cv|resume)|start\s+freelancing|job\s+interview|time\s+management|benefits\s+of\s+reading|choose\s+a?\s*(?:laptop|computer|pc)|types\s+of\s+printers|algebra\s+and\s+geometry|learn\s+english|database\s+design))/i;

/**
 * Problem-solving / debugging / troubleshooting patterns (when NOT asking to hire a provider).
 */
const PROBLEM_SOLVING_PATTERN =
  /(?:عندي\s+مشكله|اواجه\s+مشكله|لدي\s+مشكله|مشكله\s+في|يظهر\s+لي\s+خطا|خطا\s+في|كيف\s+اصلح|كيف\s+احل|لا\s+يعمل|ما\s+يشتغل|توقف\s+عن\s+العمل|عطل\s+في|فشل\s+تسجيل\s+الدخول|مشكله\s+تسجيل\s+الدخول|خطا\s+تسجيل\s+الدخول|مشكله\s+برمجيه|i\s+have\s+a\s+(?:problem|bug|error|issue)|facing\s+an?\s+(?:issue|error|bug)|how\s+(?:do\s+i|to)\s+(?:fix|solve|debug)|doesn'?t\s+work|not\s+working|login\s+(?:error|issue|problem|bug)|auth\s+(?:error|issue|problem)|error\s+in|bug\s+in)/i;

/**
 * Pure greetings or vague help messages requiring clarification.
 */
const GREETING_OR_VAGUE_PATTERN =
  /^(?:(?:السلام\s*عليكم|مرحبا|اهلا|هلا|صباح\s*الخير|مساء\s*الخير|hi|hello|hey|good\s*(?:morning|evening))\s*)*(?:(?:احتاج|اريد|ابغى|ابغي|ممكن|لو\s*سمحت)?\s*(?:مساعده|تساعدني|ساعدني|استفسار|خدمه)|help|i\s*need\s*help|can\s*you\s*help)?[!.\s؟?,،]*$/i;

/**
 * Politeness, thanks, farewells, and assistant capability meta-questions.
 */
const OTHER_META_OR_THANKS_PATTERN =
  /^(?:(?:شكرا|شكراً|جزاك\s+الله|يعطيك\s+العافيه|ممتاز|تمام|حسنا|مع\s+السلامه|وداعا|thanks|thank\s+you|bye|goodbye|ok|okay|great)[!.\s؟?,،]*$|(?:من\s+انت|ما\s+هي\s+قدراتك|ماذا\s+تستطيع|كيف\s+تعمل|who\s+are\s+you|what\s+can\s+you\s+do))/i;

/**
 * Tech stack / refinement cues that act as follow-ups inside an active programming thread.
 */
const PROGRAMMING_DETAIL_PATTERN =
  /(?:next[\s.]?js|nextjs|react|supabase|typescript|javascript|node[\s.]?js|python|flutter|laravel|django|php|html|css|tailwind|sql|postgres|postgresql|firebase|api|auth|oauth|jwt|rls|تسجيل\s*الدخول|مصادقه|قاعده\s*بيانات|موقع\s*الكتروني|متجر\s*الكتروني|تطبيق\s*جوال|اندرويد|ايفون|واجهه|باك\s*اند|فرونت\s*اند|backend|frontend|fullstack)/i;

/**
 * Detects fine-grained domain and domain family to accurately identify topic shifts.
 */
export function detectMessageDomain(text: string): {
  domain: string | null;
  family: string | null;
} {
  const norm = normalizeSearchText(text);
  if (!norm) return { domain: null, family: null };

  // Math / Physics / Chemistry / Biology / Arabic / English tutoring & education
  if (/(رياضيات|جبر|تفاضل|تكامل|مثلث|هندسه\s*تحليليه|math|mathematics|algebra|geometry|calculus|triangle)/i.test(norm)) {
    return { domain: "education_math", family: "education" };
  }
  if (/(فيزياء|نيوتن|قانون\s*نيوتن|physics|newton)/i.test(norm)) {
    return { domain: "education_physics", family: "education" };
  }
  if (/(كيمياء|احياء|chemistry|biology)/i.test(norm)) {
    return { domain: "education_science", family: "education" };
  }
  if (/(انجليزي|انجليزيه|english)/i.test(norm)) {
    return { domain: "education_english", family: "education" };
  }
  if (/(مدرس|معلم|استاذ|دروس\s*خصوصيه|تدريس|درس|tutor|tutoring|teacher)/i.test(norm)) {
    return { domain: "education_general", family: "education" };
  }

  // Programming / Software / Auth / Databases
  if (
    /(برمجه|برمجيه|مبرمج|مطور|كود|تطبيق|تطبيقات|موقع\s*الكتروني|متجر\s*الكتروني|تسجيل\s*الدخول|مصادقه|قاعده\s*بيانات|react|next|nextjs|supabase|api|typescript|javascript|python|flutter|android|ios|programming|developer|programmer|coding|login|auth|database|website|mobile\s*app|software)/i.test(
      norm,
    )
  ) {
    return { domain: "programming", family: "programming" };
  }

  // Architecture / Blueprints
  if (/(مخطط\s*بيت|مخطط\s*منزل|رسم\s*مخطط|مهندس\s*معماري|معماري|architect|floor\s*plan|blueprint|house\s*plan)/i.test(norm)) {
    return { domain: "architecture", family: "architecture" };
  }

  // Design / Branding / Photography / Video
  if (/(مصمم|تصميم|شعار|شعارات|لوجو|هويه\s*بصريه|جرافيك|ui\/ux|واجهات|logo|graphic\s*design|brand\s*identity|designer|ui\s*ux)/i.test(norm)) {
    return { domain: "design", family: "creative" };
  }
  if (/(تصوير|مصور|فوتوغرافي|photography|photographer)/i.test(norm)) {
    return { domain: "photography", family: "creative" };
  }
  if (/(مونتاج|تحرير\s*فيديو|video\s*edit)/i.test(norm)) {
    return { domain: "video_editing", family: "creative" };
  }

  // Home physical services
  if (/(كهربايي|كهربائي|كهرباء|تمديدات\s*كهرباييه|تمديدات\s*كهربائيه|electrician|electrical)/i.test(norm)) {
    return { domain: "home_electrical", family: "home_services" };
  }
  if (/(سباك|سباكه|تسريب\s*مياه|plumber|plumbing)/i.test(norm)) {
    return { domain: "home_plumbing", family: "home_services" };
  }

  // Professional & Academic services
  if (/(مترجم|ترجمه|translator|translation)/i.test(norm)) {
    return { domain: "translation", family: "professional" };
  }
  if (/(محاسب|محاسبه|قوائم\s*ماليه|accountant|accounting|bookkeeping)/i.test(norm)) {
    return { domain: "accounting", family: "professional" };
  }
  if (/(مشروع\s*تخرج|بحث\s*علمي|رساله\s*ماجستير|graduation\s*project|thesis|research)/i.test(norm)) {
    return { domain: "academic", family: "academic" };
  }

  // Career & Everyday knowledge domains
  if (/(سيره\s*ذاتيه|عمل\s*حر|ملفي\s*المهني|مقابله\s*عمل|resume|cv|freelanc|interview|career)/i.test(norm)) {
    return { domain: "career", family: "career" };
  }
  if (/(تنظيم\s*الوقت|انظم\s*وقتي|قراءه|time\s*management|reading|productivity)/i.test(norm)) {
    return { domain: "productivity", family: "general" };
  }
  if (/(كمبيوتر|لابتوب|طابعه|طابعات|laptop|computer|pc|printer)/i.test(norm)) {
    return { domain: "hardware", family: "general" };
  }

  return { domain: null, family: null };
}

export function getDomainFamily(domain: string | null | undefined): string | null {
  if (!domain) return null;
  if (domain.startsWith("education_")) return "education";
  if (domain.startsWith("home_")) return "home_services";
  if (domain === "design" || domain === "photography" || domain === "video_editing") {
    return "creative";
  }
  if (domain === "translation" || domain === "accounting") return "professional";
  return domain;
}

/**
 * Checks whether a short message is clearly answering the assistant's active slot question
 * (e.g., "حضوري", "عن بُعد", "تعز", "رياضيات للثانوية", "أستخدم Next.js").
 */
function isDirectSlotAnswer(
  trimmed: string,
  norm: string,
  previousContext: ConversationContextState,
): boolean {
  if (
    previousContext.activeMode !== "service_discovery" &&
    previousContext.activeMode !== "service_comparison"
  ) {
    return false;
  }

  // Delivery mode reply
  if (
    extractDeliveryTypeFromText(trimmed) !== null ||
    /^(?:حضوري|عن\s*بعد|كلاهما|لا\s*يهم|اي\s*شي|remote|in[\s-]?person|online|both|either|any)[!.\s؟?]*$/i.test(
      norm,
    )
  ) {
    return true;
  }

  // City / Governorate reply
  if (extractCityAndAreaFromText(trimmed).city !== null && trimmed.length <= 45) {
    return true;
  }
  if (
    previousContext.lastAskedSlot === "city" &&
    trimmed.length >= 2 &&
    trimmed.length <= 40 &&
    !GENERAL_QUESTION_PATTERN.test(norm) &&
    !PROBLEM_SOLVING_PATTERN.test(norm)
  ) {
    return true;
  }

  // Budget refinement reply
  if (/^(?:ميزانيتي|حد\s*اقصي|اقل\s*من|بحدود|budget|under|max)?\s*\d{2,7}/i.test(norm)) {
    return true;
  }

  // Subject / tech stack detail reply when assistant just asked for it
  if (
    previousContext.lastAskedSlot === "subjectOrSpecialty" &&
    trimmed.length >= 2 &&
    trimmed.length <= 140 &&
    !GENERAL_QUESTION_PATTERN.test(norm)
  ) {
    return true;
  }

  // Technical stack follow-up inside an active programming service discovery
  if (
    previousContext.activeDomain === "programming" &&
    PROGRAMMING_DETAIL_PATTERN.test(norm) &&
    !GENERAL_QUESTION_PATTERN.test(norm)
  ) {
    return true;
  }

  return false;
}

/**
 * Deterministic, auditable bilingual NLU classifier.
 * Works standalone (when `AI_API_KEY` is absent) AND serves as a safety verifier
 * alongside LLM structured NLU.
 */
export function classifyCustomerIntentDeterministic(params: {
  message: string;
  previousContext: ConversationContextState;
  locale: Locale;
}): IntentAnalysisResult {
  const { message, previousContext } = params;
  const trimmed = message.trim();
  const norm = normalizeSearchText(trimmed);

  const prevMode = previousContext.activeMode;
  const prevDomain = previousContext.activeDomain;
  const prevFamily = getDomainFamily(prevDomain);
  const { domain: msgDomain, family: msgFamily } = detectMessageDomain(trimmed);

  // 1. Empty, pure greeting, or vague help
  if (!trimmed || GREETING_OR_VAGUE_PATTERN.test(norm)) {
    return intentAnalysisAiOutputSchema.parse({
      intent: "CLARIFICATION",
      confidence: 0.95,
      topic: null,
      domain: null,
      helpType: "clarify",
      isTopicChange: false,
      continuesPreviousTopic: false,
      needsClarification: true,
      wantsServiceSearch: false,
      reasoning: "Greeting or vague request requiring brief clarification.",
    });
  }

  // 2. Thanks / meta questions about the assistant
  if (OTHER_META_OR_THANKS_PATTERN.test(norm)) {
    return intentAnalysisAiOutputSchema.parse({
      intent: "OTHER",
      confidence: 0.92,
      topic: trimmed.slice(0, 120),
      domain: "general",
      helpType: "conversation",
      isTopicChange: false,
      continuesPreviousTopic: false,
      needsClarification: false,
      wantsServiceSearch: false,
      reasoning: "Politeness or meta question about assistant capabilities.",
    });
  }

  const hasExplicitServiceHire =
    EXPLICIT_SERVICE_HIRING_PATTERN.test(norm) ||
    STANDALONE_SERVICE_REQUEST_PATTERN.test(norm) ||
    COMPOUND_SERVICE_REQUEST_PATTERN.test(norm);

  const hasComparisonCue =
    SERVICE_COMPARISON_PATTERN.test(norm) &&
    /(?:مقدم|خدم|مدرس|معلم|مبرمج|مطور|مصمم|كهربائي|سعر|تقييم|نتائج|الخيارات|provider|service|tutor|developer|designer|price|rating|option)/i.test(
      norm,
    );

  const hasGeneralQuestionCue = GENERAL_QUESTION_PATTERN.test(norm);
  const hasProblemSolvingCue = PROBLEM_SOLVING_PATTERN.test(norm);

  // 3. Explicit service comparison request
  if (hasComparisonCue) {
    const focus = /(?:سعر|ارخص|ميزانيه|price|cheap|cost)/i.test(norm)
      ? "price"
      : /(?:تقييم|اعلي|rating|review|best\s*rated)/i.test(norm)
        ? "rating"
        : /(?:موثق|توثيق|verif)/i.test(norm)
          ? "verified"
          : "overall";

    const isTopicChange =
      Boolean(msgFamily && prevFamily && msgFamily !== prevFamily) ||
      (prevMode !== "idle" &&
        prevMode !== "service_discovery" &&
        prevMode !== "service_comparison");

    return intentAnalysisAiOutputSchema.parse({
      intent: "SERVICE_COMPARISON",
      confidence: 0.9,
      topic: trimmed.slice(0, 160),
      domain: msgDomain ?? prevDomain,
      helpType: "compare_providers",
      isTopicChange,
      continuesPreviousTopic: !isTopicChange && prevMode === "service_discovery",
      needsClarification: false,
      wantsServiceSearch: true,
      comparisonFocus: focus,
      reasoning: "User asked to compare platform services/providers.",
    });
  }

  // 4. Explicit request to find/hire a service or provider
  // Note: "أريد تعلم اللغة الإنجليزية" is self-learning (GENERAL_QUESTION),
  // whereas "أريد مدرب لغة إنجليزية" or "أبحث عن دورة إنجليزية" is SERVICE_DISCOVERY.
  const isSelfLearningEnglish =
    /(?:اريد\s+تعلم|كيف\s+اتعلم|want\s+to\s+learn|how\s+to\s+learn)/i.test(norm) &&
    !/(?:مدرب|مدرس|معلم|دوره|كورس|tutor|coach|teacher|course)/i.test(norm);

  if (hasExplicitServiceHire && !isSelfLearningEnglish) {
    // Switching from another mode OR switching to a different service domain/subcategory = Topic Change!
    const domainSwitched = Boolean(
      prevDomain &&
        msgDomain &&
        (prevFamily !== msgFamily ||
          (msgDomain !== prevDomain && prevDomain !== "education_general")),
    );
    const modeSwitched =
      prevMode !== "idle" &&
      prevMode !== "service_discovery" &&
      prevMode !== "service_comparison";

    // Even within the same domain, an explicit new hire statement (e.g. "أريد كهربائياً" after "أريد مصمماً"
    // or "أريد مدرس رياضيات" after "أريد مبرمجاً" or "أريد مدرس فيزياء" after "أريد مدرس رياضيات") starts a new search!
    const isTopicChange =
      modeSwitched ||
      domainSwitched ||
      (prevMode === "service_discovery" &&
        previousContext.activeSearchId !== null &&
        EXPLICIT_SERVICE_HIRING_PATTERN.test(norm));

    return intentAnalysisAiOutputSchema.parse({
      intent: "SERVICE_DISCOVERY",
      confidence: 0.93,
      topic: trimmed.slice(0, 160),
      domain: msgDomain ?? "general",
      helpType: "hire_provider",
      isTopicChange,
      continuesPreviousTopic: !isTopicChange && prevMode === "service_discovery",
      needsClarification: false,
      wantsServiceSearch: true,
      reasoning:
        "Explicit request to find or hire a service provider on Dalilak.",
    });
  }

  // 5. Direct follow-up inside an active service_discovery conversation
  // Example A: "أريد مدرس خصوصي" -> "حضوري" -> "تعز" -> "رياضيات للثانوية"
  // Example B: "أريد مبرمجاً" -> "أستخدم Next.js"
  // Example C: "أريد مبرمجاً يساعدني في مشكلة برمجية" -> "مشكلة في تسجيل الدخول باستخدام Supabase"
  if (isDirectSlotAnswer(trimmed, norm, previousContext)) {
    // Check if the user switched to a completely different domain (e.g. from math to programming error)
    const switchedToDifferentFamily = Boolean(
      prevFamily && msgFamily && prevFamily !== msgFamily,
    );

    if (!switchedToDifferentFamily) {
      return intentAnalysisAiOutputSchema.parse({
        intent: "FOLLOW_UP",
        confidence: 0.9,
        topic: previousContext.activeTopic ?? trimmed.slice(0, 160),
        domain: msgDomain ?? prevDomain,
        helpType: "hire_provider",
        isTopicChange: false,
        continuesPreviousTopic: true,
        needsClarification: false,
        wantsServiceSearch: true,
        reasoning:
          "Follow-up providing slot details or stack context for the active service search.",
      });
    }
  }

  // 6. General knowledge / educational / conceptual / career / everyday questions
  // NEVER triggers service search!
  if (hasGeneralQuestionCue || isSelfLearningEnglish) {
    const isTopicChange =
      prevMode === "service_discovery" ||
      prevMode === "service_comparison" ||
      Boolean(prevFamily && msgFamily && prevFamily !== msgFamily);

    return intentAnalysisAiOutputSchema.parse({
      intent: "GENERAL_QUESTION",
      confidence: 0.91,
      topic: trimmed.slice(0, 160),
      domain: msgDomain ?? "general",
      helpType: "explanation",
      isTopicChange,
      continuesPreviousTopic:
        !isTopicChange &&
        (prevMode === "general" || prevMode === "problem_solving"),
      needsClarification: false,
      wantsServiceSearch: false,
      reasoning:
        "General knowledge, educational, career, or conceptual question — answer directly without service cards.",
    });
  }

  // 7. Problem solving / debugging / troubleshooting (WITHOUT explicit request to hire a provider)
  // Example: "عندي مشكلة في البرمجة", "مشكلة في تسجيل الدخول", "كيف أصلح خطأ تسجيل الدخول؟"
  // NEVER triggers service search!
  if (hasProblemSolvingCue) {
    const isTopicChange =
      prevMode === "service_discovery" ||
      prevMode === "service_comparison" ||
      Boolean(prevFamily && msgFamily && prevFamily !== msgFamily);

    return intentAnalysisAiOutputSchema.parse({
      intent: "PROBLEM_SOLVING",
      confidence: 0.91,
      topic: trimmed.slice(0, 160),
      domain: msgDomain ?? prevDomain ?? "general",
      helpType: "troubleshooting",
      isTopicChange,
      continuesPreviousTopic:
        !isTopicChange && prevMode === "problem_solving",
      needsClarification: false,
      wantsServiceSearch: false,
      reasoning:
        "User is asking for help troubleshooting a problem — provide practical guidance without random provider cards.",
    });
  }

  // 8. Follow-up inside an ongoing general or problem_solving discussion
  if (prevMode === "problem_solving" || prevMode === "general") {
    const isTopicChange = Boolean(
      prevFamily && msgFamily && prevFamily !== msgFamily,
    );
    const nextIntent: CustomerIntentType = isTopicChange
      ? "GENERAL_QUESTION"
      : "FOLLOW_UP";

    return intentAnalysisAiOutputSchema.parse({
      intent: nextIntent,
      confidence: 0.8,
      topic: isTopicChange
        ? trimmed.slice(0, 160)
        : (previousContext.activeTopic ?? trimmed.slice(0, 160)),
      domain: msgDomain ?? (isTopicChange ? "general" : prevDomain),
      helpType:
        prevMode === "problem_solving" && !isTopicChange
          ? "troubleshooting"
          : "explanation",
      isTopicChange,
      continuesPreviousTopic: !isTopicChange,
      needsClarification: false,
      wantsServiceSearch: false,
      reasoning:
        "Continuing non-service conversational or troubleshooting thread.",
    });
  }

  // 9. Short/unclear input without any active topic -> ask clarifying question rather than dumping random services!
  if (trimmed.length < 4) {
    return intentAnalysisAiOutputSchema.parse({
      intent: "CLARIFICATION",
      confidence: 0.75,
      topic: null,
      domain: null,
      helpType: "clarify",
      isTopicChange: false,
      continuesPreviousTopic: false,
      needsClarification: true,
      wantsServiceSearch: false,
      reasoning: "Very short ambiguous input requiring clarification.",
    });
  }

  // 10. Default safe classification for arbitrary open-ended questions -> GENERAL_QUESTION (never force-search!)
  return intentAnalysisAiOutputSchema.parse({
    intent: "GENERAL_QUESTION",
    confidence: 0.72,
    topic: trimmed.slice(0, 160),
    domain: msgDomain ?? "general",
    helpType: "explanation",
    isTopicChange: prevMode === "service_discovery",
    continuesPreviousTopic: false,
    needsClarification: false,
    wantsServiceSearch: false,
    reasoning:
      "Open-ended user question without explicit provider-hiring intent — treat as general conversation.",
  });
}

/**
 * Stage 1 & 2 Intent Detection Service:
 * Uses structured LLM NLU (when configured & within budget) cross-verified with
 * deterministic safety invariants and real DB taxonomy validation.
 */
export async function detectCustomerIntent(params: {
  message: string;
  previousContext: ConversationContextState;
  history: CustomerChatRequestInput["history"];
  categories: readonly CategoryWithSubcategories[];
  locale: Locale;
  actor: AuthenticatedAiActor | null;
}): Promise<{
  analysis: IntentAnalysisResult;
  source: "ai" | "fallback";
}> {
  const { message, previousContext, history, categories, locale, actor } = params;

  const deterministic = classifyCustomerIntentDeterministic({
    message,
    previousContext,
    locale,
  });

  // Skip LLM call for empty/trivial greetings or when AI_API_KEY is not configured
  if (
    !message.trim() ||
    !isAiProviderConfigured() ||
    (deterministic.intent === "CLARIFICATION" && deterministic.confidence >= 0.94)
  ) {
    return { analysis: deterministic, source: "fallback" };
  }

  const budget = await checkDailyAiBudget();
  if (!budget.withinBudget) {
    return { analysis: deterministic, source: "fallback" };
  }

  const taxonomyJson = JSON.stringify(
    categories
      .filter((c) => c.isActive)
      .map((c) => ({
        slug: c.slug,
        nameAr: c.nameAr,
        nameEn: c.nameEn,
        subcategories: c.subcategories
          .filter((s) => s.isActive)
          .map((s) => ({ slug: s.slug, nameAr: s.nameAr, nameEn: s.nameEn })),
      })),
  );

  const systemPrompt = [
    "You are the Intent Detection & Understanding Engine for Dalilak AI Assistant — a general-purpose multi-domain conversational assistant that ALSO helps users find real service providers on the Dalilak marketplace.",
    AI_CORE_SECURITY_SYSTEM_PREAMBLE,
    "CRITICAL RULES:",
    "1. Distinguish strictly between:",
    "   - GENERAL_QUESTION: knowledge, science, math, coding concepts, career advice, everyday questions (wantsServiceSearch MUST be false).",
    "   - PROBLEM_SOLVING: user has a coding bug, login error, math problem, or practical issue and wants troubleshooting help (wantsServiceSearch MUST be false unless they explicitly asked to hire a provider!).",
    "   - SERVICE_DISCOVERY: user explicitly wants to find/hire a service or provider (tutor, programmer, designer, architect, electrician, etc.) -> wantsServiceSearch = true.",
    "   - SERVICE_COMPARISON: user wants to compare platform providers/services -> wantsServiceSearch = true.",
    "   - FOLLOW_UP: user continues the CURRENT active thread (if activeMode is service_discovery and user gives delivery/city/subject/tech stack -> wantsServiceSearch = true; if activeMode is problem_solving or general -> wantsServiceSearch = false).",
    "   - CLARIFICATION: message is too vague or greeting-only -> wantsServiceSearch = false.",
    "   - OTHER: thanks, meta questions, chitchat -> wantsServiceSearch = false.",
    "2. TOPIC SHIFT DETECTION: If the user changes topic or asks for a DIFFERENT service/field than activeDomain/activeTopic (e.g. programming -> login error -> math tutor, or designer -> electrician), set isTopicChange = true and continuesPreviousTopic = false!",
    "3. NEVER invent categorySlug or subcategorySlug outside the platform taxonomy JSON below (return null if none applies or when wantsServiceSearch is false).",
    "AVAILABLE PLATFORM TAXONOMY:",
    taxonomyJson,
    "Return ONLY valid JSON matching: { intent, confidence, topic, domain, helpType, isTopicChange, continuesPreviousTopic, needsClarification, wantsServiceSearch, comparisonFocus, needSummary, categorySlug, subcategorySlug, subjectOrSpecialty, keywords, deliveryType, city, area, maxBudget, currencyCode, requiresPhysicalLocation, needsSubjectDetail, friendlyAck, reasoning }.",
  ].join("\n\n");

  const compactHistory = history
    .slice(-4)
    .map((h) => `${h.role}: ${sanitizeAiUserInput(h.content, 220)}`)
    .join("\n");

  const userPrompt = [
    `Locale: ${locale}`,
    `Previous context: ${JSON.stringify({
      activeMode: previousContext.activeMode,
      activeIntent: previousContext.activeIntent,
      activeTopic: previousContext.activeTopic,
      activeDomain: previousContext.activeDomain,
      lastAskedSlot: previousContext.lastAskedSlot,
      activeSlots: previousContext.activeSlots,
    })}`,
    compactHistory
      ? wrapUntrustedUserContent("recent_turns", compactHistory)
      : "",
    wrapUntrustedUserContent("user_message", message),
  ]
    .filter(Boolean)
    .join("\n");

  try {
    const completion = await callStructuredAi(
      {
        feature: "customer_chat",
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        temperature: 0.1,
        maxTokens: 650,
        locale,
      },
      intentAnalysisAiOutputSchema,
    );

    await recordAiUsageLog({
      userId: actor?.userId ?? null,
      actorScope: actor ? "customer" : "guest",
      feature: "customer_chat",
      status: "success",
      locale,
      usage: completion.usage,
      metadata: { stage: "intent_detection", intent: completion.data.intent },
    });

    const aiData = { ...completion.data };

    // Grounding invariant 1: Verify category/subcategory slugs strictly against real catalog
    if (aiData.categorySlug || aiData.subcategorySlug) {
      const verified = verifyTaxonomyAgainstCatalog(categories, {
        categorySlug: aiData.categorySlug,
        subcategorySlug: aiData.subcategorySlug,
      });
      aiData.categorySlug = verified.category?.slug ?? null;
      aiData.subcategorySlug = verified.subcategory?.slug ?? null;
    }

    // Grounding invariant 2: Non-service intents MUST NEVER trigger service search
    if (
      aiData.intent === "GENERAL_QUESTION" ||
      aiData.intent === "PROBLEM_SOLVING" ||
      aiData.intent === "CLARIFICATION" ||
      aiData.intent === "OTHER"
    ) {
      aiData.wantsServiceSearch = false;
    } else if (
      aiData.intent === "SERVICE_DISCOVERY" ||
      aiData.intent === "SERVICE_COMPARISON"
    ) {
      aiData.wantsServiceSearch = true;
    } else if (aiData.intent === "FOLLOW_UP") {
      aiData.wantsServiceSearch =
        previousContext.activeMode === "service_discovery" ||
        previousContext.activeMode === "service_comparison";
    }

    // Grounding invariant 3: Enforce deterministic topic-shift detection when domains diverge
    if (deterministic.isTopicChange && !aiData.isTopicChange) {
      const prevFam = getDomainFamily(previousContext.activeDomain);
      const nextFam = getDomainFamily(aiData.domain ?? deterministic.domain);
      if (prevFam && nextFam && prevFam !== nextFam) {
        aiData.isTopicChange = true;
        aiData.continuesPreviousTopic = false;
      }
    }

    return { analysis: aiData, source: "ai" };
  } catch (err) {
    await recordAiUsageLog({
      userId: actor?.userId ?? null,
      actorScope: actor ? "customer" : "guest",
      feature: "customer_chat",
      status:
        err instanceof AiServiceError && err.code === "AI_TIMEOUT"
          ? "timeout"
          : "error",
      locale,
      usage: err instanceof AiServiceError ? err.usage : undefined,
      metadata: {
        stage: "intent_detection",
        fallbackReason:
          err instanceof AiServiceError ? err.code : "UPSTREAM_ERROR",
      },
    });

    return { analysis: deterministic, source: "fallback" };
  }
}
