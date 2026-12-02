import "server-only";

import type { CategoryWithSubcategories } from "@/features/categories/types";
import {
  extractCityAndAreaFromText,
  extractDeliveryTypeFromText,
  verifyTaxonomyAgainstCatalog,
} from "@/features/ai/provider/taxonomy-matcher";
import { normalizeSearchText } from "@/features/search/utils";
import {
  AiServiceError,
  buildDalilakAiRequestMessages,
  callStructuredAi,
  DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
  isAiProviderConfigured,
  resolveAiProviderCapabilities,
  sanitizeAiUserInput,
} from "@/lib/ai";
import { getAiRuntimeEnv } from "@/lib/env";
import type { Locale } from "@/types";
import type { AuthenticatedAiActor } from "../server/auth-guard";
import { checkDailyAiBudget, recordAiUsageLog } from "../server/usage-logger";
import {
  intentAnalysisAiOutputSchema,
  type ConversationContextState,
  type CustomerChatRequestInput,
  type CustomerIntentType,
  type CustomerRequiredAction,
  type IntentAnalysisResult,
} from "./schemas";

/**
 * Explicit service-hiring verbs / marketplace discovery intents (AR including Yemeni/Gulf dialects & EN).
 * Supports optional adverbs between verb and specialist ("أريد الآن مهندساً معمارياً", "أحتاج حالياً مبرمجاً").
 */
const EXPLICIT_SERVICE_HIRING_PATTERN =
  /(?:اريد|احتاج|ابحث\s+عن|ابغي|ابغى|اشتي|باغي|مطلوب|دلني\s+علي|رشح\s+لي|اقترح\s+لي|ابغالي|ودي|هل\s+يوجد|في\s+عندكم|عندكم|ممكن\s+توفر|looking\s+for|i\s+need|i\s+want|need\s+a|want\s+a|hire|find\s+me|find\s+a|recommend\s+a|search\s+for)\s+(?:(?:الان|حاليا|فقط|فعلا|ممكن|لي|الي|من\s+فضلك|لو\s+سمحت|now|currently|just)\s+)*(?:شخص|شخصا|احد|واحد|مقدم\s*خدمه|خبير|مختص|متخصص|متخصصا|استاذ|مدرس|معلم|مدرب|مبرمج|مبرمجا|مطور|مصمم|مصمما|مهندس|مهندسا|معماري|معماريا|كهربايي|كهرباييا|كهربائي|كهربائيا|سباك|سباكا|مترجم|مترجما|محاسب|محاسبا|مصور|فني|محرر|مسوق|دروس|دوره|كورس|خدمه|tutor|teacher|coach|developer|programmer|engineer|designer|architect|electrician|plumber|translator|accountant|photographer|editor|marketer|specialist|freelancer|provider|service)/i;

/**
 * Direct standalone service/specialist request patterns (even without a leading verb),
 * e.g. "مدرس رياضيات", "كهربائي في تعز", "مصمم هوية بصرية", "تطوير موقع إلكتروني".
 */
const STANDALONE_SERVICE_REQUEST_PATTERN =
  /^(?:(?:اريد|احتاج|ابحث\s+عن|ابغي|ابغى|اشتي|مطلوب|need|want|find)\s+)?(?:(?:الان|حاليا|فقط)\s+)?(?:مدرس|معلم|استاذ|دروس\s*خصوصيه|مدرب\s*لغه|مبرمج|مطور\s*(?:مواقع|تطبيقات|ويب|اندرويد|ايفون)|مصمم\s*(?:شعار|شعارات|جرافيك|هويه|واجهات|مواقع)|تصميم\s*(?:شعار|هويه\s*بصريه|واجهات|موقع|مخطط)|تطوير\s*(?:موقع|تطبيق|متجر)|مهندس\s*معماري|كهربايي|كهربائي|سباك|مترجم|محاسب|مصور|مونتاج|مشروع\s*تخرج|اداره\s*حملات|تسويق\s*رقمي|private\s*tutor|math\s*tutor|web\s*developer|mobile\s*developer|logo\s*designer|graphic\s*designer|architect|electrician|plumber|translator|accountant)\b/i;

/**
 * Compound natural-language service requests that describe hiring someone to do a concrete task.
 */
const COMPOUND_SERVICE_REQUEST_PATTERN =
  /(?:شخص(?:ا)?\s+(?:يرسم|يصمم|يصلح|يبرمج|يطور|يدرسني|يشرح\s+لي\s+(?:الرياضيات|الفيزياء|الكيمياء|الانجليزي|دروس))|احد\s+(?:يرسم|يصلح|يطور|يشرح\s+لي\s+(?:الرياضيات|الفيزياء|الكيمياء|الانجليزي))|(?:يساعدني|تساعدني)\s+في\s+تصميم\s*(?:بيت|منزل|شعار|هويه|موقع|تطبيق)|someone\s+to\s+(?:build|design|draw|fix|teach|tutor|develop|translate))/i;

/**
 * Ambiguous / underspecified colloquial requests that MUST ask ONE clarifying question
 * rather than dumping random providers or falling into a generic knowledge reply.
 */
const AMBIGUOUS_CLARIFICATION_PATTERN =
  /(?:(?:اشتي|باغي|اريد|احتاج|ابغي|ابغى)\s+مساعد(?:ه|ة)?\s+(?:في\s+|ب)?(?:ال)?برمج(?:ه|ة)|(?:اشتي|باغي|اريد|احتاج|ابغي|ابغى)\s+واحد\s+يفهم\s+في\s+(?:الكمبيوتر|التقنيه|الحاسوب)|عندي\s+مشروع\s+واحتاج\s+احد\s+يصممه\s+لي|من\s+افضل\s+(?:واحد|شخص|مقدم)\s+عندكم|احتاج\s+مساعده\s+في\s+شيء?\s+تقني|(?:اريد|احتاج)\s+خدمه\s+مناسبه\s+لميزانيتي|who\s+is\s+(?:your|the)\s+best|need\s+help\s+with\s+something\s+technical|service\s+(?:for|within)\s+my\s+budget)/i;

/**
 * UI/UX design advice / self-improvement queries (NOT service hiring and NOT login errors!).
 */
const DESIGN_ADVICE_QUESTION_PATTERN =
  /(?:اريد\s+تحسين\s+تصميم|كيف\s+احسن\s+تصميم|نصايح\s+لتصميم|تحسين\s+واجهه|improve\s+(?:the\s+)?design\s+of|how\s+to\s+improve\s+.*design)/i;

/**
 * Comparison requests explicitly comparing platform providers/services.
 */
const SERVICE_COMPARISON_PATTERN =
  /(?:قارن|مقارنه|ايهما\s+افضل|ايهم\s+افضل|الفرق\s+في\s+السعر|الارخص|الاعلي\s+تقييما|compare|comparison|which\s+(?:one|provider|service)\s+is\s+better|cheapest\s+vs|best\s+rated)/i;

/**
 * Clear knowledge / educational / conceptual / career / everyday question patterns.
 */
const GENERAL_QUESTION_PATTERN =
  /(?:^(?:ما\s+هو|ما\s+هي|ما\s+معني|ما\s+قانون|ما\s+الفرق\s+بين|ما\s+افضل\s+طريقه|ما\s+فوائد|ما\s+انواع|اشرح\s+لي|اشرح|وضح\s+لي|عرفني\s+علي|كيف\s+احسب|كيف\s+اكتب|كيف\s+ابدا|كيف\s+اتعلم|كيف\s+احسن|كيف\s+استعد|كيف\s+انظم|كيف\s+اختار|لماذا|متي|what\s+is|what\s+are|what'?s\s+the\s+difference|difference\s+between|explain|how\s+do\s+i|how\s+to|how\s+can\s+i|why\s+does|benefits\s+of|best\s+way\s+to)\b|(?:قانون\s+نيوتن|مساحه\s+المثلث|سيره\s+ذاتيه|العمل\s+الحر|مقابله\s+عمل|تنظيم\s+الوقت|فوائد\s+القراءه|انواع\s+الطابعات|جهاز\s+كمبيوتر|مفهوم\s+api|تصميم\s+قاعده\s+بيانات|الفرق\s+بين\s+الجبر\s+والهندسه|الفرق\s+بين\s+react|الفرق\s+بين\s+البرمجه\s+وتطوير|الفرق\s+بين\s+المهندس\s+المعماري|الذكاء\s+الاصطناعي|تعلم\s+اللغه\s+الانجليزيه|ساعدني\s+في\s+فهم\s+درس|newton'?s?\s+second\s+law|area\s+of\s+a?\s*triangle|write\s+a\s+(?:cv|resume)|start\s+freelancing|job\s+interview|time\s+management|benefits\s+of\s+reading|choose\s+a?\s*(?:laptop|computer|pc)|types\s+of\s+printers|algebra\s+and\s+geometry|learn\s+english|database\s+design|artificial\s+intelligence))/i;

/**
 * Problem-solving / debugging / troubleshooting patterns (when NOT asking to hire a provider).
 */
const PROBLEM_SOLVING_PATTERN =
  /(?:عندي\s+مشكله|اواجه\s+مشكله|لدي\s+مشكله|لدي\s+خطا|عندي\s+خطا|تظهر\s+لي\s+مشكله|يظهر\s+لي\s+خطا|مشكله\s+في|مشكله\s+عند|خطا\s+في|كيف\s+اصلح|كيف\s+استطيع\s+اصلاح|كيف\s+احل|لا\s+استطيع\s+تسجيل\s+الدخول|لا\s+استطيع\s+الدخول|ما\s+اقدر\s+اسجل|لا\s+يعمل|ما\s+يشتغل|توقف\s+عن\s+العمل|اصبح\s+بطيي?ا|بطيء\s+جدا|عطل\s+في|فشل\s+تسجيل\s+الدخول|مشكله\s+تسجيل\s+الدخول|خطا\s+تسجيل\s+الدخول|مشكله\s+برمجيه|ماذا\s+افعل|i\s+have\s+a\s+(?:problem|bug|error|issue)|facing\s+an?\s+(?:issue|error|bug)|can'?t\s+log\s*in|cannot\s+sign\s*in|how\s+(?:do\s+i|can\s+i|to)\s+(?:fix|solve|debug)|doesn'?t\s+work|not\s+working|became\s+very\s+slow|login\s+(?:error|issue|problem|bug)|auth\s+(?:error|issue|problem)|error\s+in|bug\s+in)/i;

/**
 * Pure greetings or vague help messages requiring clarification.
 */
const GREETING_OR_VAGUE_PATTERN =
  /^(?:(?:السلام\s*عليكم|مرحبا|اهلا|هلا|صباح\s*الخير|مساء\s*الخير|hi|hello|hey|good\s*(?:morning|evening))\s*)*(?:(?:احتاج|اريد|ابغى|ابغي|ممكن|لو\s*سمحت)?\s*(?:مساعده|تساعدني|ساعدني|استفسار|خدمه)|help|i\s*need\s*help|can\s*you\s*help)?[!.\s؟?,،]*$/i;

/**
 * Explicit standalone topic-reset commands (e.g., "اترك هذا الموضوع", "موضوع جديد").
 * Multi-clause pivots like "اترك هذا الموضوع، أريد مدرس رياضيات" do NOT match this ^...$ pattern
 * so they jump directly into the new topic's intent (`SERVICE_DISCOVERY` with `isTopicChange: true`).
 */
const NEW_TOPIC_ONLY_PATTERN =
  /^(?:اترك\s+هذا\s+الموضوع|غير\s+الموضوع|نغير\s+الموضوع|موضوع\s+جديد|ابدا\s+من\s+جديد|نبدا\s+من\s+جديد|انسى?\s+الموضوع|new\s+topic|change\s+topic|start\s+over|reset\s+conversation|forget\s+that)[!.\s؟?,،]*$/i;

/**
 * Platform-usage and Dalilak-support questions (routed to `PLATFORM_SUPPORT` -> `get_platform_help` / `get_categories`).
 */
const PLATFORM_SUPPORT_PATTERN =
  /(?:كيف\s+(?:اطلب|احجز)\s+خدمه\s+في\s+دليلك|كيف\s+(?:اسجل|اصبح|اعمل)\s+(?:كمقدم|مقدم)\s+خدمه|كيف\s+اضيف\s+(?:خدمه|خدمتي)\s+(?:في\s+)?دليلك|كيف\s+(?:يتم|اعمل|احصل\s+علي)\s+التوثيق\s+(?:في\s+)?دليلك|ما\s+(?:هي|هو)\s+منصه\s+دليلك|كيف\s+تعمل\s+منصه\s+دليلك|ما\s+(?:هي\s+)?التصنيفات\s+(?:المتاحه\s+)?في\s+دليلك|التقييمات\s+في\s+دليلك|الخصوصيه\s+في\s+دليلك|طرق\s+الدفع\s+في\s+دليلك|how\s+(?:do\s+i|to)\s+(?:request|book)\s+a?\s*service\s+on\s+dalilak|how\s+(?:do\s+i|to)\s+(?:become|register\s+as)\s+a?\s*provider|how\s+does\s+(?:dalilak|verification)\s+work|what\s+(?:is|categories\s+are\s+on)\s+dalilak)/i;

/**
 * Explicit provider directory / profile discovery queries (routed to `PROVIDER_DISCOVERY` -> `search_providers`).
 */
const PROVIDER_DISCOVERY_PATTERN =
  /(?:(?:ابحث\s+عن|ارني|اعرض\s+لي|قائمه|دليل)\s+مقدم(?:ي)?\s+الخدمات|(?:ابحث\s+عن|ملف)\s+مقدم\s+الخدمه\s+\S+|list\s+providers|browse\s+providers|find\s+provider\s+\S+|show\s+me\s+providers)/i;

/**
 * Contextual price / details follow-up inside an active service/provider search
 * (e.g., "وماذا عن سعر الساعة؟", "كم السعر؟", "what about hourly rate?").
 */
const SERVICE_CONTEXT_FOLLOWUP_PATTERN =
  /(?:(?:و)?ماذا\s+عن\s+(?:السعر|سعر\s+الساعه|التكلفه|التقييم|الموقع|التوثيق)|كم\s+(?:السعر|سعر\s+الساعه|يكلف|التكلفه)|هل\s+يوجد\s+(?:ارخص|موثق|حضوري|عن\s+بعد)|what\s+about\s+(?:the\s+)?(?:price|hourly\s+rate|cost|rating|location)|how\s+much\s+(?:does\s+it|is\s+the)\s+(?:cost|hourly\s+rate))/i;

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
    previousContext.activeMode !== "service_comparison" &&
    previousContext.activeMode !== "provider_discovery"
  ) {
    return false;
  }

  // Contextual price / rate / verification follow-up (e.g. "وماذا عن سعر الساعة؟")
  if (SERVICE_CONTEXT_FOLLOWUP_PATTERN.test(norm)) {
    return true;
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
  // ONLY when NOT expressing a standalone problem pivot (e.g. "في الحقيقة عندي مشكلة في...")!
  if (
    previousContext.activeDomain === "programming" &&
    PROGRAMMING_DETAIL_PATTERN.test(norm) &&
    !GENERAL_QUESTION_PATTERN.test(norm) &&
    !/(?:في\s+الحقيقه|عندي\s+مشكله|اواجه\s+مشكله|لدي\s+مشكله|كيف\s+(?:اصلح|استطيع\s+اصلاح|احل))/i.test(
      norm,
    )
  ) {
    return true;
  }

  return false;
}

function deriveRequiredAction(
  intent: CustomerIntentType,
  wantsServiceSearch: boolean,
): CustomerRequiredAction {
  switch (intent) {
    case "GENERAL_QUESTION":
      return "answer_directly";
    case "PROBLEM_SOLVING":
      return "troubleshoot_problem";
    case "PLATFORM_SUPPORT":
      return "platform_help";
    case "SERVICE_DISCOVERY":
      return "search_services";
    case "PROVIDER_DISCOVERY":
      return "search_providers";
    case "SERVICE_COMPARISON":
      return "compare_providers";
    case "NEW_TOPIC":
      return "reset_topic";
    case "CLARIFICATION":
      return "ask_clarification";
    case "OTHER":
      return "chitchat";
    case "FOLLOW_UP":
      return wantsServiceSearch ? "search_services" : "answer_directly";
  }
}

/**
 * Synchronizes Section 3 structured orchestration fields (`extracted_entities`,
 * `missing_information`, `required_action`, `should_search_services`,
 * `should_use_conversation_context`) deterministically on every `IntentAnalysisResult`.
 */
export function normalizeStructuredIntentResult(
  raw: IntentAnalysisResult,
  rawMessage: string,
  previousContext: ConversationContextState,
): IntentAnalysisResult {
  const delivery =
    raw.deliveryType ??
    raw.extracted_entities.deliveryType ??
    extractDeliveryTypeFromText(rawMessage);
  const loc = extractCityAndAreaFromText(rawMessage);
  const city = raw.city ?? raw.extracted_entities.city ?? loc.city;
  const area = raw.area ?? raw.extracted_entities.area ?? loc.area;

  const shouldSearch =
    raw.intent === "SERVICE_DISCOVERY" ||
    raw.intent === "PROVIDER_DISCOVERY" ||
    raw.intent === "SERVICE_COMPARISON" ||
    (raw.intent === "FOLLOW_UP" &&
      (previousContext.activeMode === "service_discovery" ||
        previousContext.activeMode === "provider_discovery" ||
        previousContext.activeMode === "service_comparison"));

  const shouldUseContext =
    !raw.isTopicChange &&
    raw.intent !== "NEW_TOPIC" &&
    (raw.continuesPreviousTopic || raw.intent === "FOLLOW_UP");

  const missingInfo = new Set<string>(raw.missing_information);
  if (raw.intent === "CLARIFICATION") {
    missingInfo.add("service_or_goal");
  } else if (raw.intent === "PROBLEM_SOLVING") {
    missingInfo.add("error_or_context_details");
  } else if (raw.intent === "SERVICE_DISCOVERY") {
    if (!delivery && /(مدرس|معلم|استاذ|دروس|tutor)/i.test(normalizeSearchText(rawMessage))) {
      missingInfo.add("deliveryType");
    }
    if (
      !city &&
      (delivery === "in_person" ||
        /(كهربايي|كهربائي|سباك|electrician|plumber)/i.test(normalizeSearchText(rawMessage)))
    ) {
      missingInfo.add("city");
    }
  }

  const requiredAction =
    raw.intent === "FOLLOW_UP" && previousContext.activeMode === "problem_solving"
      ? "troubleshoot_problem"
      : raw.intent === "FOLLOW_UP" && previousContext.activeMode === "provider_discovery"
        ? "search_providers"
        : raw.intent === "FOLLOW_UP" && previousContext.activeMode === "service_comparison"
          ? "compare_providers"
          : deriveRequiredAction(raw.intent, shouldSearch);

  const inferredComparisonFocus =
    raw.comparisonFocus ??
    (SERVICE_CONTEXT_FOLLOWUP_PATTERN.test(normalizeSearchText(rawMessage)) &&
    /(?:سعر|تكلفه|ارخص|price|cost|rate)/i.test(normalizeSearchText(rawMessage))
      ? ("price" as const)
      : null);

  return intentAnalysisAiOutputSchema.parse({
    ...raw,
    comparisonFocus: inferredComparisonFocus,
    wantsServiceSearch: shouldSearch,
    should_search_services: shouldSearch,
    should_use_conversation_context: shouldUseContext,
    required_action: requiredAction,
    missing_information: [...missingInfo].slice(0, 8),
    extracted_entities: {
      serviceType: raw.extracted_entities.serviceType ?? raw.needSummary ?? null,
      specialty:
        raw.extracted_entities.specialty ?? raw.subjectOrSpecialty ?? raw.domain ?? null,
      deliveryType: delivery ?? null,
      city: city ?? null,
      area: area ?? null,
      maxBudget: raw.maxBudget ?? raw.extracted_entities.maxBudget ?? null,
      currencyCode: raw.currencyCode ?? raw.extracted_entities.currencyCode ?? null,
      providerNameOrSlug: raw.extracted_entities.providerNameOrSlug ?? null,
      keywords:
        raw.extracted_entities.keywords.length > 0
          ? raw.extracted_entities.keywords
          : raw.keywords,
    },
  });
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

  const finalize = (rawInput: Record<string, unknown>): IntentAnalysisResult =>
    normalizeStructuredIntentResult(
      intentAnalysisAiOutputSchema.parse(rawInput),
      trimmed,
      previousContext,
    );

  // 0. Explicit standalone topic reset ("اترك هذا الموضوع" / "موضوع جديد")
  if (trimmed && NEW_TOPIC_ONLY_PATTERN.test(norm)) {
    return finalize({
      intent: "NEW_TOPIC",
      confidence: 0.96,
      topic: null,
      domain: null,
      helpType: "conversation",
      isTopicChange: true,
      continuesPreviousTopic: false,
      needsClarification: false,
      wantsServiceSearch: false,
      reasoning: "User explicitly requested starting a new topic.",
    });
  }

  // 0b. Dalilak platform usage / support questions (routed to get_platform_help / get_categories)
  if (trimmed && PLATFORM_SUPPORT_PATTERN.test(norm)) {
    return finalize({
      intent: "PLATFORM_SUPPORT",
      confidence: 0.94,
      topic: trimmed.slice(0, 160),
      domain: "platform_support",
      helpType: "platform_support",
      isTopicChange: prevMode !== "idle" && prevMode !== "platform_support",
      continuesPreviousTopic: prevMode === "platform_support",
      needsClarification: false,
      wantsServiceSearch: false,
      reasoning: "User asked how to use a Dalilak platform feature or policy.",
    });
  }

  // 1. Empty, pure greeting, or vague/ambiguous colloquial request needing clarification
  if (
    !trimmed ||
    GREETING_OR_VAGUE_PATTERN.test(norm) ||
    AMBIGUOUS_CLARIFICATION_PATTERN.test(norm)
  ) {
    return finalize({
      intent: "CLARIFICATION",
      confidence: 0.94,
      topic: trimmed ? trimmed.slice(0, 140) : null,
      domain: msgDomain,
      helpType: "clarify",
      isTopicChange: prevMode === "service_discovery",
      continuesPreviousTopic: false,
      needsClarification: true,
      wantsServiceSearch: false,
      reasoning: "Greeting or underspecified request requiring a crisp clarifying question.",
    });
  }

  // 1b. Self-improvement UI/UX design advice (e.g. "أريد تحسين تصميم صفحة تسجيل الدخول في موقعي")
  if (DESIGN_ADVICE_QUESTION_PATTERN.test(norm)) {
    return finalize({
      intent: "PROBLEM_SOLVING",
      confidence: 0.92,
      topic: trimmed.slice(0, 160),
      domain: "design",
      helpType: "troubleshooting",
      isTopicChange: prevMode === "service_discovery",
      continuesPreviousTopic: false,
      needsClarification: false,
      wantsServiceSearch: false,
      reasoning: "User wants practical UI/UX design guidance rather than hiring a provider.",
    });
  }

  // 2. Thanks / meta questions about the assistant
  if (OTHER_META_OR_THANKS_PATTERN.test(norm)) {
    return finalize({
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

  // 2b. Explicit Provider Directory / Provider Profile Discovery
  if (PROVIDER_DISCOVERY_PATTERN.test(norm)) {
    return finalize({
      intent: "PROVIDER_DISCOVERY",
      confidence: 0.92,
      topic: trimmed.slice(0, 160),
      domain: msgDomain ?? "general",
      helpType: "hire_provider",
      isTopicChange:
        prevMode !== "idle" &&
        prevMode !== "provider_discovery" &&
        prevMode !== "service_discovery",
      continuesPreviousTopic: false,
      needsClarification: false,
      wantsServiceSearch: true,
      reasoning: "User explicitly asked to discover or browse provider profiles on Dalilak.",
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

    return finalize({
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

    return finalize({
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

  // 5. Direct follow-up inside an active service_discovery / provider_discovery / comparison conversation
  if (isDirectSlotAnswer(trimmed, norm, previousContext)) {
    const switchedToDifferentFamily = Boolean(
      prevFamily && msgFamily && prevFamily !== msgFamily,
    );

    if (!switchedToDifferentFamily) {
      return finalize({
        intent: "FOLLOW_UP",
        confidence: 0.9,
        topic: previousContext.activeTopic ?? trimmed.slice(0, 160),
        domain: msgDomain ?? prevDomain,
        helpType: "hire_provider",
        isTopicChange: false,
        continuesPreviousTopic: true,
        needsClarification: false,
        wantsServiceSearch: true,
        comparisonFocus: SERVICE_CONTEXT_FOLLOWUP_PATTERN.test(norm) && /(?:سعر|تكلفه|ارخص|price|cost|rate)/i.test(norm)
          ? "price"
          : null,
        reasoning:
          "Follow-up providing slot details, pricing inquiry, or stack context for the active search.",
      });
    }
  }

  // 6. Problem solving / debugging / troubleshooting
  if (hasProblemSolvingCue) {
    const isTopicChange =
      prevMode === "service_discovery" ||
      prevMode === "provider_discovery" ||
      prevMode === "service_comparison" ||
      Boolean(prevFamily && msgFamily && prevFamily !== msgFamily);

    const isBackReference =
      prevMode === "problem_solving" &&
      /(?:هذه\s+المشكله|نفس\s+المشكله|المشكله\s+هذه|المشكله\b|this\s+(?:problem|issue|error))/i.test(
        norm,
      );

    return finalize({
      intent: isBackReference ? "FOLLOW_UP" : "PROBLEM_SOLVING",
      confidence: 0.92,
      topic: isBackReference
        ? (previousContext.activeTopic ?? trimmed.slice(0, 160))
        : trimmed.slice(0, 160),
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

  // 7. General knowledge / educational / conceptual / career / everyday questions
  if (hasGeneralQuestionCue || isSelfLearningEnglish) {
    const isTopicChange =
      prevMode === "service_discovery" ||
      prevMode === "provider_discovery" ||
      prevMode === "service_comparison" ||
      Boolean(prevFamily && msgFamily && prevFamily !== msgFamily);

    return finalize({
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

  // 8. Follow-up inside an ongoing general, platform_support, or problem_solving discussion
  if (
    prevMode === "problem_solving" ||
    prevMode === "general" ||
    prevMode === "platform_support"
  ) {
    const isTopicChange = Boolean(
      prevFamily && msgFamily && prevFamily !== msgFamily,
    );
    const nextIntent: CustomerIntentType = isTopicChange
      ? "GENERAL_QUESTION"
      : "FOLLOW_UP";

    return finalize({
      intent: nextIntent,
      confidence: 0.8,
      topic: isTopicChange
        ? trimmed.slice(0, 160)
        : (previousContext.activeTopic ?? trimmed.slice(0, 160)),
      domain: msgDomain ?? (isTopicChange ? "general" : prevDomain),
      helpType:
        prevMode === "problem_solving" && !isTopicChange
          ? "troubleshooting"
          : prevMode === "platform_support" && !isTopicChange
            ? "platform_support"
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
    return finalize({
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
  return finalize({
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

  // Skip LLM call ONLY for empty input or when AI_API_KEY is not configured
  if (!message.trim() || !isAiProviderConfigured()) {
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

  const runtime = getAiRuntimeEnv();
  const capabilities = runtime
    ? resolveAiProviderCapabilities({
        providerName: runtime.providerName,
        model: runtime.model,
      })
    : undefined;

  const taskDirective = [
    "INTENT TAXONOMY (choose exactly one):",
    "- GENERAL_QUESTION: knowledge, science, math, coding concepts, career advice, everyday questions (should_search_services MUST be false).",
    "- PROBLEM_SOLVING: user has a coding bug, login error, math problem, or practical issue and wants troubleshooting help (should_search_services MUST be false unless they explicitly asked to hire a provider).",
    "- PLATFORM_SUPPORT: question about using Dalilak itself (requesting a service, registering as provider, verification, reviews, categories, privacy) -> should_search_services = false.",
    "- SERVICE_DISCOVERY: user explicitly wants to find/hire a service -> should_search_services = true.",
    "- PROVIDER_DISCOVERY: user explicitly wants to search or browse provider profiles -> should_search_services = true.",
    "- SERVICE_COMPARISON: user wants to compare platform providers/services -> should_search_services = true.",
    "- FOLLOW_UP: user continues the CURRENT active thread (set should_use_conversation_context = true).",
    "- NEW_TOPIC: user explicitly asks to drop the current topic and start fresh (set isTopicChange = true, should_use_conversation_context = false).",
    "- CLARIFICATION: message is too vague or greeting-only -> should_search_services = false.",
    "- OTHER: thanks, farewells, meta chitchat -> should_search_services = false.",
    "TOPIC SHIFT RULE: If the user changes topic or asks for a DIFFERENT service/field than activeDomain/activeTopic, set isTopicChange = true, continuesPreviousTopic = false, and should_use_conversation_context = false.",
    "NEVER invent categorySlug or subcategorySlug outside the platform taxonomy JSON below (return null if none applies or when should_search_services is false).",
    "ALLOWED ENUM VALUES (MUST use exact English enum tokens, NEVER Arabic translations):",
    '- required_action: "answer_directly" | "troubleshoot_problem" | "platform_help" | "ask_clarification" | "search_services" | "search_providers" | "compare_providers" | "reset_topic" | "chitchat"',
    '- helpType: "explanation" | "troubleshooting" | "hire_provider" | "compare_providers" | "platform_support" | "clarify" | "conversation"',
    '- comparisonFocus: "price" | "rating" | "verified" | "overall" | null',
    '- deliveryType: "in_person" | "remote" | "both" | null',
    '- currencyCode: "YER" | "USD" | "SAR" | null',
    "- needSummary: string | null (NEVER boolean).",
    "AVAILABLE PLATFORM TAXONOMY:",
    taxonomyJson,
    "Return ONLY valid JSON matching: { intent, confidence, topic, domain, extracted_entities: { serviceType, specialty, deliveryType, city, area, maxBudget, currencyCode, providerNameOrSlug, keywords }, missing_information, required_action, should_search_services, should_use_conversation_context, helpType, isTopicChange, continuesPreviousTopic, needsClarification, wantsServiceSearch, comparisonFocus, needSummary, categorySlug, subcategorySlug, subjectOrSpecialty, keywords, deliveryType, city, area, maxBudget, currencyCode, requiresPhysicalLocation, needsSubjectDetail, friendlyAck, reasoning }.",
  ].join("\n\n");

  const contextSummary = JSON.stringify({
    locale,
    activeMode: previousContext.activeMode,
    activeIntent: previousContext.activeIntent,
    activeTopic: previousContext.activeTopic,
    activeDomain: previousContext.activeDomain,
    lastAskedSlot: previousContext.lastAskedSlot,
    activeSlots: previousContext.activeSlots,
  });

  const messagesForModel = buildDalilakAiRequestMessages({
    mode: "intent_routing",
    locale,
    userMessage: message,
    contextSummary,
    useContext: true,
    recentHistory: history.slice(-4).map((h) => ({
      role: h.role,
      content: sanitizeAiUserInput(h.content, 240),
    })),
    taskDirective,
    capabilities,
  });

  try {
    const completion = await callStructuredAi(
      {
        feature: "customer_chat",
        messages: messagesForModel,
        temperature: 0.1,
        maxTokens: 750,
        locale,
        instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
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
      metadata: {
        stage: "intent_detection",
        intent: completion.data.intent,
        instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
      },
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

    // Grounding invariant 2: Enforce deterministic topic-shift detection when domains diverge
    if (deterministic.isTopicChange && !aiData.isTopicChange) {
      const prevFam = getDomainFamily(previousContext.activeDomain);
      const nextFam = getDomainFamily(aiData.domain ?? deterministic.domain);
      if (prevFam && nextFam && prevFam !== nextFam) {
        aiData.isTopicChange = true;
        aiData.continuesPreviousTopic = false;
      }
    }

    // Grounding invariant 3: Normalize & cross-validate all Section 3 fields server-side
    const normalized = normalizeStructuredIntentResult(
      aiData,
      message,
      previousContext,
    );

    return { analysis: normalized, source: "ai" };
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
