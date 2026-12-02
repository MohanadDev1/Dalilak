import "server-only";

import type { RecommendationEngineResult } from "@/features/ai/recommendations/types";
import { normalizeSearchText } from "@/features/search/utils";
import {
  AiServiceError,
  buildDalilakAiRequestMessages,
  callOpenAiCompatibleChat,
  DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
  isAiProviderConfigured,
  resolveAiProviderCapabilities,
  sanitizeAiUserInput,
  type ToolOutputMessageInput,
} from "@/lib/ai";
import { getAiRuntimeEnv } from "@/lib/env";
import type { Locale } from "@/types";
import type { AuthenticatedAiActor } from "../server/auth-guard";
import { checkDailyAiBudget, recordAiUsageLog } from "../server/usage-logger";
import { selectRelevantHistoryForModel } from "./context-manager";
import type {
  ConversationContextState,
  CustomerChatRequestInput,
  CustomerQuickOption,
  IntentAnalysisResult,
} from "./schemas";
import {
  resolveDalilakPlatformHelp,
  type PlatformHelpTopic,
  type ProviderSummaryToolItem,
} from "./tools";

interface GeneratedReplyResult {
  reply: string;
  quickOptions: CustomerQuickOption[];
  source: "ai" | "fallback";
}

/**
 * Infers the most relevant Dalilak platform help topic for `get_platform_help`.
 */
export function inferPlatformHelpTopic(message: string): PlatformHelpTopic {
  const norm = normalizeSearchText(message);
  if (/(اطلب\s+خدمه|احجز\s+خدمه|request\s+a?\s*service|book\s+a?\s*service)/i.test(norm)) {
    return "how_to_request_service";
  }
  if (/(اسجل\s+كمقدم|اصبح\s+مقدم|مقدم\s+خدمه|اضيف\s+خدمت|become\s+a?\s*provider|register\s+as\s+a?\s*provider)/i.test(norm)) {
    return "become_provider";
  }
  if (/(التوثيق|موثق|verification|verified)/i.test(norm)) {
    return "verification";
  }
  if (/(التقييم|التقييمات|مراجعات|review|rating)/i.test(norm)) {
    return "reviews_ratings";
  }
  if (/(تسجيل\s+الدخول|حساب|كلمه\s+المرور|login|sign\s*in|account)/i.test(norm)) {
    return "account_login";
  }
  if (/(الدفع|طرق\s+الدفع|الاسعار|payment|pricing)/i.test(norm)) {
    return "pricing_payment";
  }
  if (/(الخصوصيه|البيانات|privacy)/i.test(norm)) {
    return "privacy_ai";
  }
  return "general";
}

/**
 * High-quality multi-domain bilingual fallback knowledge & troubleshooting engine.
 * Guarantees genuinely helpful, non-repetitive, domain-accurate responses even when
 * `AI_API_KEY` is not yet configured or an external LLM call fails — with ZERO
 * unrelated service cards!
 */
export function buildDeterministicGeneralOrProblemReply(params: {
  message: string;
  analysis: IntentAnalysisResult;
  context: ConversationContextState;
  locale: Locale;
}): { reply: string; quickOptions: CustomerQuickOption[] } {
  const { message, analysis, context, locale } = params;
  const rawNorm = normalizeSearchText(message);
  // If user follows up referring to "هذه المشكلة" / "it" inside an active topic, include activeTopic!
  const isContextualFollowUp =
    analysis.intent === "FOLLOW_UP" ||
    /(?:هذه\s+المشكله|نفس\s+المشكله|المشكله\s+هذه|this\s+(?:problem|issue|error))/i.test(
      rawNorm,
    );
  const norm =
    isContextualFollowUp && context.activeTopic
      ? normalizeSearchText(`${message} ${context.activeTopic}`)
      : rawNorm;
  const isAr = locale === "ar";

  // 0. Explicit New Topic Reset
  if (analysis.intent === "NEW_TOPIC") {
    return {
      reply: isAr
        ? "تم بدء موضوع جديد ومسح معايير البحث السابقة! تفضّل بطرح سؤالك في أي مجال أو أخبرني بالخدمة التي تبحث عنها في دليلك."
        : "Started a fresh topic and cleared previous search criteria! Ask me anything or tell me what service you're looking for on Dalilak.",
      quickOptions: [],
    };
  }

  // 0b. Dalilak Platform Support (strictly grounded in real Dalilak features)
  if (analysis.intent === "PLATFORM_SUPPORT") {
    const topic = inferPlatformHelpTopic(message);
    const help = resolveDalilakPlatformHelp(topic, locale);
    return {
      reply: help.answer,
      quickOptions: [],
    };
  }

  // 1. Tailored Clarifications for Greeting & Ambiguous / Colloquial Requests
  if (analysis.intent === "CLARIFICATION") {
    if (/(?:واحد\s+يفهم\s+في\s+(?:الكمبيوتر|الحاسوب|التقنيه))/i.test(rawNorm)) {
      return {
        reply: isAr
          ? "أكيد، سأساعدك بالوصول للشخص أو الحل المناسب! هل تحتاج:\n• صيانة وإصلاح جهاز كمبيوتر،\n• أم مبرمجاً لتطوير موقع أو تطبيق،\n• أم مساعدة تقنية سريعة لحل مشكلة حالياً؟"
          : "Sure! To point you to the right help, do you need:\n• Computer hardware/software repair,\n• A web/app developer, or\n• Quick live troubleshooting right now?",
        quickOptions: isAr
          ? [
              { label: "مبرمج مواقع / تطبيقات", value: "أريد مبرمجاً لتطوير موقع إلكتروني" },
              { label: "مشكلة تقنية أريد حلها الآن", value: "عندي مشكلة في البرمجة" },
              { label: "كيف أختار كمبيوتر مناسب؟", value: "كيف أختار جهاز كمبيوتر مناسباً؟" },
            ]
          : [
              { label: "Web / App Developer", value: "I need a web developer" },
              { label: "Troubleshoot a tech issue", value: "I have a coding bug" },
              { label: "Choose a laptop/PC", value: "How do I choose a good laptop?" },
            ],
      };
    }

    if (/(?:عندي\s+مشروع\s+واحتاج\s+احد\s+يصممه\s+لي)/i.test(rawNorm)) {
      return {
        reply: isAr
          ? "بالتأكيد! حتى أرشّح لك المختص الأنسب لمشروعك، ما نوع التصميم الذي تحتاجه تحديداً؟"
          : "Gladly! To find the exact specialist for your project, what type of design do you need?",
        quickOptions: isAr
          ? [
              { label: "شعار وهوية بصرية", value: "أحتاج مصمماً لتصميم شعار لمشروعي" },
              { label: "تصميم موقع أو تطبيق (UI/UX)", value: "أحتاج مصمم واجهات UI/UX" },
              { label: "تطوير موقع إلكتروني", value: "أريد مبرمجاً لتطوير موقع إلكتروني" },
              { label: "تصميم مخطط منزل معماري", value: "أحتاج مهندساً معمارياً لتصميم منزل" },
            ]
          : [
              { label: "Logo & Brand Identity", value: "I need a logo designer" },
              { label: "UI/UX App/Web Design", value: "I need a UI/UX designer" },
              { label: "Website Development", value: "I need a web developer" },
              { label: "Architectural House Plan", value: "I need an architect to design a house plan" },
            ],
      };
    }

    if (/(?:من\s+افضل\s+(?:واحد|شخص|مقدم)\s+عندكم|who\s+is\s+(?:your|the)\s+best)/i.test(rawNorm)) {
      return {
        reply: isAr
          ? "يعتمد اختيار الأفضل في دليلك على التخصص الذي تحتاجه (التقييمات الحقيقية والتوثيق والتخصص)! في أي مجال تبحث عن مقدم خدمة؟"
          : "The best specialist on Dalilak depends on the discipline you need (based on real ratings, verification, and specialty match). Which field are you looking for?",
        quickOptions: isAr
          ? [
              { label: "مدرس رياضيات", value: "أريد مدرس رياضيات" },
              { label: "مبرمج مواقع", value: "أريد مبرمجاً لتطوير موقع إلكتروني" },
              { label: "مصمم شعارات", value: "أحتاج مصمماً لتصميم شعار لمشروعي" },
              { label: "مهندس معماري", value: "أحتاج مهندساً معمارياً لتصميم منزل" },
            ]
          : [
              { label: "Math Tutor", value: "I need a math tutor" },
              { label: "Web Developer", value: "I need a web developer" },
              { label: "Logo Designer", value: "I need a logo designer" },
              { label: "Architect", value: "I need an architect" },
            ],
      };
    }

    if (/(?:مساعده\s+في\s+شيء?\s+تقني|help\s+with\s+something\s+technical)/i.test(rawNorm)) {
      return {
        reply: isAr
          ? "تفضّل، أخبرني أكثر! هل تواجه مشكلة تقنية أو برمجية تريد أن نصلحها معاً الآن، أم تبحث عن مختص تقني في منصة دليلك؟"
          : "I'd be glad to help! Are you troubleshooting a technical/coding issue we can solve together right now, or looking to hire a tech specialist on Dalilak?",
        quickOptions: isAr
          ? [
              { label: "لدي مشكلة برمجية أريد حلها", value: "عندي مشكلة في البرمجة" },
              { label: "أريد مبرمج مواقع", value: "أريد مبرمجاً لتطوير موقع إلكتروني" },
              { label: "أريد مبرمج تطبيقات جوال", value: "أريد مبرمج تطبيقات جوال" },
            ]
          : [
              { label: "Solve a coding issue now", value: "I have a coding bug" },
              { label: "Hire a Web Developer", value: "I need a web developer" },
              { label: "Hire a Mobile Developer", value: "I need a mobile app developer" },
            ],
      };
    }

    if (/(?:خدمه\s+مناسبه\s+لميزانيتي|service\s+(?:for|within)\s+my\s+budget)/i.test(rawNorm)) {
      return {
        reply: isAr
          ? "بالتأكيد! لأجد لك أفضل الخيارات المناسبة لميزانيتك من قاعدة بيانات دليلك، أخبرني بنقطتين:\n1. **ما نوع الخدمة التي تحتاجها؟** (تدريس، برمجة، تصميم، ترجمة، محاسبة...)\n2. **ما ميزانيتك التقريبية؟** (مثلاً: 10,000 ريال يمني أو 50 دولار)."
          : "Sure! To match you with real Dalilak options inside your budget, tell me:\n1. **Which service do you need?** (tutoring, development, design, translation, accounting...)\n2. **What is your approximate budget?**",
        quickOptions: isAr
          ? [
              { label: "مدرس رياضيات بميزانية 8000 ريال", value: "أريد مدرس رياضيات عن بُعد بميزانية 8000 ريال" },
              { label: "مصمم شعار بميزانية 20000 ريال", value: "أحتاج مصمم شعارات بميزانية 20000 ريال" },
              { label: "مطور موقع بميزانية 60000 ريال", value: "أريد مبرمجاً لتطوير موقع إلكتروني بميزانية 60000 ريال" },
            ]
          : [
              { label: "Math tutor under 8,000 YER", value: "I need a remote math tutor under 8000 YER" },
              { label: "Logo designer under 20,000 YER", value: "I need a logo designer under 20000 YER" },
            ],
      };
    }

    return {
      reply: isAr
        ? "أهلاً بك في مساعد دليلك الذكي! يمكنني الإجابة عن أسئلتك التقنية والتعليمية والمهنية والعامة، ومساعدتك في حل المشكلات خطوة بخطوة، أو البحث لك عن أفضل مقدمي الخدمات الحقيقيين في منصة دليلك. بماذا أساعدك اليوم؟"
        : "Welcome to Dalilak AI Assistant! I can answer general, technical, educational, and career questions, help troubleshoot problems step by step, or find verified service providers on Dalilak. How can I help you today?",
      quickOptions: isAr
        ? [
            { label: "ما الفرق بين React وNext.js؟", value: "ما الفرق بين React وNext.js؟" },
            { label: "اشرح قانون نيوتن الثاني", value: "اشرح لي قانون نيوتن الثاني" },
            { label: "أريد مدرس رياضيات", value: "أريد مدرس رياضيات" },
            { label: "أريد مبرمجاً", value: "أريد مبرمجاً" },
          ]
        : [
            { label: "React vs Next.js", value: "What is the difference between React and Next.js?" },
            { label: "Newton's Second Law", value: "Explain Newton's second law" },
            { label: "Find a Math Tutor", value: "I need a math tutor" },
            { label: "Find a Developer", value: "I need a web developer" },
          ],
    };
  }

  // 2. Politeness / Meta questions
  if (analysis.intent === "OTHER") {
    if (/(من\s+انت|قدراتك|تستطيع|who\s+are\s+you|what\s+can\s+you\s+do)/i.test(rawNorm)) {
      return {
        reply: isAr
          ? "أنا مساعد دليلك الذكي — مساعد محادثة متعدد المجالات. أستطيع:\n• الإجابة عن الأسئلة العامة، التقنية، البرمجية، التعليمية، والمهنية.\n• مساعدتك في تحليل المشكلات وخطوات حلها عملياً.\n• البحث عن مقدمي الخدمات الحقيقيين في منصة دليلك ومقارنة خياراتهم عندما تطلب خدمة.\n\nاكتب سؤالك أو الموضوع الذي تريده مباشرة!"
          : "I am Dalilak AI Assistant — a multi-domain conversational assistant. I can:\n• Answer general, technical, programming, educational, and career questions.\n• Help you troubleshoot issues step by step.\n• Search and compare real service providers on Dalilak whenever you ask for a service.\n\nJust ask your question directly!",
        quickOptions: [],
      };
    }

    return {
      reply: isAr
        ? "على الرحب والسعة! إذا كان لديك أي سؤال آخر في أي مجال، أو أردت البحث عن مقدم خدمة في دليلك، أخبرني في أي وقت."
        : "You're welcome! Let me know anytime if you have another question on any topic or want to find a service provider on Dalilak.",
      quickOptions: [],
    };
  }

  // 3. UI/UX Design Improvement Advice (check BEFORE login troubleshooting so
  // "أريد تحسين تصميم صفحة تسجيل الدخول في موقعي" gets real UI/UX design advice!)
  if (/(تحسين\s+تصميم|تصميم\s+صفحه\s+تسجيل\s+الدخول|improve\s+(?:the\s+)?design\s+of)/i.test(norm)) {
    return {
      reply: isAr
        ? "**أفضل خطوات عملية لتحسين تصميم صفحة تسجيل الدخول (UI/UX):**\n\n1. **تقليل الحقول والوضوح البصري:** اكتفِ بحقلين أساسيين فقط (البريد/الهاتف + كلمة المرور) داخل بطاقة نظيفة بمساحات بيضاء مريحة وعنوان واضح.\n2. **تسميات واضحة (Labels) فوق الحقول:** لا تعتمد على `placeholder` وحده لأنه يختفي عند الكتابة، وأضف أيقونة إظهار/إخفاء كلمة المرور.\n3. **رسائل خطأ فورية ومهذّبة:** اعرض الخطأ تحت الحقل مباشرة بلون وتباين واضحين دون مسح البريد الذي كتبه المستخدم.\n4. **تدرج واضح للأزرار:** زر «تسجيل الدخول» الأساسي بلون الهوية المميز وعرض كامل على الهاتف، ورابط «نسيت كلمة المرور؟» مباشرة أسفل حقل كلمة المرور.\n5. **تجاوب الهاتف ودعم RTL:** اجعل ارتفاع الحقول والأزرار لا يقل عن `44px` لمساً، وفعّل `autoComplete=\"email\"` و`current-password` لتسهيل الدخول.\n\nهل تستخدم CSS عادي أم Tailwind CSS أم إطار عمل معيّن لأقترح لك بنية مكونات مناسبة؟"
        : "**Practical UI/UX improvements for a login page:**\n\n1. **Minimal visual clutter:** Keep only essential fields (email/phone + password) inside a clean, well-spaced card.\n2. **Persistent visible labels + password toggle:** Never rely on placeholders alone; add a show/hide password eye toggle.\n3. **Inline, accessible validation:** Show clear field-level errors without clearing the user's entered email.\n4. **Clear CTA hierarchy:** Full-width high-contrast primary Login button, subtle Forgot Password link right below the password input.\n5. **Mobile & accessibility polish:** Minimum `44px` touch targets, proper `autoComplete` attributes, keyboard focus states, and full RTL/LTR support.\n\nWhich styling stack are you using (Tailwind, CSS, MUI)?",
      quickOptions: [],
    };
  }

  // 4. Technical, Programming & Practical Problem-Solving Topics
  // 4a. React State update error
  if (/(react.*(?:state|setstate|تحديث\s+state)|(?:state|تحديث\s+state).*react)/i.test(norm)) {
    return {
      reply: isAr
        ? "**أشهر أسباب أخطاء تحديث الـ State في React وكيفية إصلاحها:**\n\n1. **تعديل الـ State مباشرة (Direct Mutation):** لا تعدّل المصفوفة أو الكائن مباشرة (`items.push(...)` أو `user.name = ...`)؛ أنشئ نسخة جديدة دائماً: `setItems(prev => [...prev, newItem])` أو `setUser(prev => ({ ...prev, name }))`.\n2. **استدعاء `setState` أثناء التصيير (Render) مباشرة:** يسبب خطأ `Too many re-renders`. انقل التحديث داخل `useEffect` أو داخل دالة حدث مثل `onClick`.\n3. **الاعتماد على القيمة القديمة في تحديثات متتالية (Stale Closure):** استخدم الصيغة الدالية `setCount(prev => prev + 1)` بدلاً من `setCount(count + 1)`.\n4. **تحديث State بعد إزالة المكون أو داخل `useEffect` بدون مصفوفة تبعيات صحيحة:** تأكد من تمرير التبعيات الصحيحة `[dep]` وعدم تغيير التبعية بلا شرط داخل نفس الـ Effect.\n5. **توقّع تغيّر القيمة فوراً في السطر التالي:** تحديث State في React غير متزامن (Batched)، لذا القيمة الجديدة تظهر في التصيير التالي.\n\nشاركني نص رسالة الخطأ أو سطر `setState` الذي يسبب المشكلة لأعطيك الحل المباشر للكود!"
        : "**Most common causes of React state update errors & how to fix them:**\n\n1. **Mutating state directly:** Never mutate arrays/objects in place (`arr.push(...)`). Always return a new copy: `setItems(prev => [...prev, item])`.\n2. **Calling `setState` during render:** Triggers `Too many re-renders`. Move it into an event handler or a guarded `useEffect`.\n3. **Stale closures on consecutive updates:** Use functional updates: `setCount(prev => prev + 1)`.\n4. **Missing or infinite `useEffect` dependencies:** Check your dependency array so an effect doesn't unconditionally trigger itself.\n5. **Reading updated state immediately on the next line:** State updates are asynchronous/batched and apply on the next render.\n\nPaste the exact error message or your `useState`/`setState` snippet and I'll pinpoint the exact fix!",
      quickOptions: [],
    };
  }

  // 4b. Supabase Database Connection Error (distinct from Supabase Auth login!)
  if (
    /supabase/i.test(norm) &&
    /(اتصال|الاتصال|قاعده\s*بيانات|database|connect|connection|pooler)/i.test(norm) &&
    !/(تسجيل\s*الدخول|login|sign\s*in)/i.test(norm)
  ) {
    return {
      reply: isAr
        ? "**لحل مشكلة الاتصال بقاعدة بيانات Supabase، راجع هذه الخطوات بالترتيب:**\n\n1. **حالة المشروع (مهم جداً في الخطة المجانية):** افتح لوحة Supabase وتأكد أن المشروع في حالة `Active` وليس **Paused** (تتوقف مشاريع الخطة المجانية بعد 7 أيام دون نشاط).\n2. **متغيرات البيئة والمفاتيح:** تأكد من صحة `NEXT_PUBLIC_SUPABASE_URL` و`NEXT_PUBLIC_SUPABASE_ANON_KEY` (و`DATABASE_URL` إن كنت تتصل عبر Postgres/Prisma مباشرة) دون مسافات زائدة، ثم أعد تشغيل الخادم.\n3. **منفذ الاتصال (Connection Pooler vs Direct):** في بيئات Serverless مثل Vercel أو الشبكات التي لا تدعم IPv6، استخدم رابط **Transaction / Session Pooler** (المنفذ `6543`) بدلاً من الاتصال المباشر (`5432`) مع تفعيل `sslmode=require`.\n4. **سياسات RLS والصلاحيات:** إذا كان الاتصال يعمل لكن الاستعلام يُرجع `[]` أو `permission denied`، راجع سياسات Row Level Security على الجدول المطلوب.\n5. **الجدار الناري أو DNS:** جرّب `curl` أو فتح رابط المشروع في المتصفح للتأكد من عدم حجب الشبكة المحلية.\n\nما رسالة الخطأ الدقيقة التي تظهر لك (مثلاً `ENOTFOUND`، `ECONNREFUSED`، أم `401/403`)؟"
        : "**To fix a Supabase database connection issue, check these in order:**\n\n1. **Project status (Free Plan):** Check the Supabase Dashboard to confirm the project is `Active` and not **Paused** due to inactivity.\n2. **Env vars & credentials:** Verify `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, or `DATABASE_URL` (URL-encode special characters in the DB password) and restart your server.\n3. **Pooler vs Direct connection:** On IPv4-only networks or Serverless hosts (Vercel), use the **Supavisor Pooler** URI (port `6543`, `sslmode=require`) instead of direct port `5432`.\n4. **RLS policies:** If connection succeeds but queries return empty or `permission denied`, verify table grants and RLS policies.\n\nWhat exact error code/message are you seeing (`ENOTFOUND`, `ETIMEDOUT`, `28P01`, or `401`)?",
      quickOptions: [],
    };
  }

  // 4c. Login / Auth troubleshooting (distinguishes end-user / platform login vs developer/Supabase auth!)
  if (/(تسجيل\s*الدخول|لا\s*استطيع.*الدخول|مصادقه|login|sign\s*in|auth|كلمه\s*المرور)/i.test(norm)) {
    const mentionsSupabase = /supabase/i.test(norm);
    const mentionsDevStack =
      mentionsSupabase ||
      /(next|react|firebase|laravel|node|express|django|api|jwt|oauth|rls|middleware|كود|برمج|خادم|تطوير)/i.test(
        norm,
      );
    const isEndUserAccountHelp =
      !mentionsDevStack &&
      /(حسابي|لا\s*استطيع\s+تسجيل\s+الدخول|ما\s*اقدر\s+اسجل|عندي\s+مشكله\s+في\s+تسجيل\s+الدخول|my\s+account|can'?t\s+log\s*in|problem\s+logging\s+in|login\s+problem)/i.test(
        norm,
      );

    if (isEndUserAccountHelp) {
      return {
        reply: isAr
          ? "هل تظهر لك **رسالة خطأ معينة** أم أن **صفحة تسجيل الدخول لا تستجيب**؟ (وهل المشكلة في حسابك داخل منصة دليلك أم في موقع/تطبيق آخر؟)\n\n**خطوات سريعة يمكنك تجربتها الآن:**\n1. **التحقق من البريد وكلمة المرور:** تأكد من عدم وجود مسافات إضافية أو تفعيل زر `Caps Lock`.\n2. **إعادة تعيين كلمة المرور:** استخدم خيار **«نسيت كلمة المرور؟»** وتفقّد صندوق الوارد ومجلد **Spam** لرمز التحقق.\n3. **تأكيد تفعيل الحساب والكوكيز:** تأكد من تفعيل البريد للحسابات الجديدة، وجرّب الدخول من نافذة التصفح الخفي (Incognito).\n\nشاركني نص الرسالة التي تظهر لك لنحلها معاً مباشرة."
          : "Are you seeing a **specific error message**, or is **the login page not responding**? (And is this for your Dalilak account or a separate app/project?)\n\n**Quick checks you can try right now:**\n1. **Double-check email & password:** Watch for extra spaces, wrong keyboard layout, or `Caps Lock`.\n2. **Reset your password:** Click **Forgot Password** and check both Inbox and **Spam** for the verification code.\n3. **Email confirmation & cookies:** Confirm your email if it's a new account, or try an Incognito window to rule out stale cookies.\n\nShare the exact message you see so we can solve it directly.",
        quickOptions: [],
      };
    }

    if (isContextualFollowUp) {
      return {
        reply: isAr
          ? mentionsSupabase
            ? "لتطبيق الإصلاح عملياً لمشكلة تسجيل الدخول في **Supabase** الآن، اتبع هذه الخطوات التنفيذية مباشرة:\n\n1. **اطبع الخطأ الحرفي من استدعاء الدخول:**\n   ```ts\n   const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });\n   if (error) console.error(error.code, error.status, error.message);\n   ```\n2. **طبّق الإصلاح المناسب حسب الكود الظاهر:**\n   - **`email_not_confirmed`**: فعّل البريد من **Supabase Dashboard → Authentication → Users** (أو عطّل *Confirm email* مؤقتاً للتطوير).\n   - **`invalid_credentials`**: تأكد من صحة كلمة المرور وتطابق `NEXT_PUBLIC_SUPABASE_URL` في `.env.local` ثم أعد تشغيل الخادم.\n   - **الدخول ينجح (`200`) ثم تختفي الجلسة بعد التحديث**: تأكد من استدعاء `await supabase.auth.getUser()` داخل `middleware.ts` باستخدام `@supabase/ssr` مع تمرير `cookies.setAll` إلى الاستجابة.\n3. **تحقق من تبويب Network:** افحص طلب `POST /auth/v1/token` — إذا كان `200` وفشلت الصفحة التالية، راجع سياسات **RLS** على جدول `profiles`.\n\nما كود الخطأ أو رقم الحالة (`400` / `401` / `200`) الذي ظهر لك لنكتب الإصلاح المحدد؟"
            : "لتطبيق الإصلاح عملياً لمشكلة تسجيل الدخول الآن:\n\n1. **اعزل سبب الفشل في تبويب Network:** انسخ كود الاستجابة (`400`/`401`/`403`/`500`) ونص الـ JSON العائد من طلب تسجيل الدخول.\n2. **اختبر الجلسة والكوكيز:** تحقق في تبويب **Application → Cookies** هل يُحفظ كوكي الجلسة بعد نجاح الطلب؛ إذا اختفى فاضبط `SameSite=Lax` و`Path=/` وتجنّب `Secure` على `http://` المحلي.\n3. **افحص مسار ما بعد الدخول (Redirect / Middleware):** تأكد أن دالة التحقق من الجلسة تقرأ نفس اسم الكوكي ولا تُعيد توجيه المستخدم إلى `/login` في حلقة مفرغة.\n\nما كود الحالة أو رسالة الخطأ التي ظهرت في Network لنصلحها مباشرة؟"
          : mentionsSupabase
            ? "To apply the fix for your **Supabase** login issue right away:\n\n1. **Log the exact auth error code:**\n   ```ts\n   const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });\n   if (error) console.error(error.code, error.status, error.message);\n   ```\n2. **Apply the targeted fix by error code:**\n   - **`email_not_confirmed`**: Confirm the user in **Authentication → Users** (or disable email confirmation locally).\n   - **`invalid_credentials`**: Verify password & `.env.local` project keys, then restart the dev server.\n   - **Login returns `200` then session drops on reload**: Call `await supabase.auth.getUser()` inside `middleware.ts` via `@supabase/ssr` and forward `cookies.setAll` onto the `NextResponse`.\n3. **Check `POST /auth/v1/token` in DevTools Network**: If auth returns `200` but the page fails, inspect `profiles` `SELECT` RLS policies.\n\nWhich status code or `error.code` are you getting so we can write the exact patch?"
            : "To apply a concrete fix for the login issue now:\n\n1. **Inspect the Network response payload & status code** (`400`/`401`/`403`/`500`).\n2. **Verify cookie persistence under DevTools → Application → Cookies** (`Path=/`, `SameSite=Lax`, no `Secure` on plain `http://`).\n3. **Check post-login redirect/middleware** to ensure the session token is read with the same cookie/header name.\n\nShare the exact status code or error JSON and we'll patch it directly!",
        quickOptions: [],
      };
    }

    return {
      reply: isAr
        ? mentionsSupabase
          ? "لحل مشكلة تسجيل الدخول باستخدام **Supabase**، افحص هذه النقاط بالترتيب:\n\n1. **متغيرات البيئة:** تأكد من تطابق `NEXT_PUBLIC_SUPABASE_URL` و`NEXT_PUBLIC_SUPABASE_ANON_KEY` مع نفس المشروع في لوحة Supabase.\n2. **تأكيد البريد الإلكتروني ورسالة الخطأ الفعلية:** اطبع `error.message` و`error.code` من `supabase.auth.signInWithPassword()` — هل الخطأ `Email not confirmed` أم `Invalid login credentials`؟\n3. **الكوكيز والـ Middleware (مع Next.js):** تأكد من استخدام `@supabase/ssr` وتحديث الجلسة داخل `middleware.ts` مع تمرير الكوكيز (`cookies.setAll`) حتى لا تختفي الجلسة بعد إعادة التوجيه.\n4. **روابط إعادة التوجيه (Redirect URLs):** أضف `http://localhost:3000/**` ودومين الإنتاج في إعدادات **Authentication → URL Configuration**.\n5. **سياسات RLS وحالة الحساب:** إذا كان الدخول ينجح ثم يفشل جلب ملف المستخدم، راجع سياسة `SELECT` على جدول `profiles` وتأكد أن الحساب نشط.\n\nما رسالة الخطأ الدقيقة التي تظهر لك في الكونسول أو Network؟"
          : "هل تظهر لك رسالة خطأ معينة أم أن تسجيل الدخول لا يستجيب؟\n\nولمساعدتك فوراً، إليك أبرز نقاط الفحص خطوة بخطوة:\n1. **إن كانت المشكلة في حسابك بموقع أو منصة دليلك:** تأكد من البريد الإلكتروني وكلمة المرور، جرّب «نسيت كلمة المرور؟» وتفقد مجلد Spam، أو جرّب نافذة التصفح الخفي.\n2. **إن كانت المشكلة في مشروع برمجي تطوّره:** افتح تبويب **Network** في المتصفح وتحقّق من كود الاستجابة (`400` بيانات خاطئة، `401` غير مصرح، `403` محظور، `500` خطأ خادم)، وتأكد من إعدادات الكوكيز (`HttpOnly` / `SameSite` / `Secure`) وحالة تفعيل البريد.\n\nشاركني رسالة الخطأ الظاهرة أو هل المشكلة في حسابك في دليلك أم في كود مشروعك لأرشدك للحل المباشر!"
        : mentionsSupabase
          ? "To troubleshoot a **Supabase login issue**, check these steps in order:\n\n1. **Environment variables:** Verify `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` point to the exact project.\n2. **Inspect the real auth error:** Log `error.code` and `error.message` from `signInWithPassword()` (e.g., `email_not_confirmed` vs `invalid_credentials`).\n3. **SSR cookies & middleware:** In Next.js, make sure `@supabase/ssr` refreshes cookies inside `middleware.ts` so the session survives redirects.\n4. **Allowed Redirect URLs:** Add your local and production URLs under **Authentication → URL Configuration**.\n5. **Post-login RLS checks:** If auth succeeds but profile fetch fails, verify `profiles` `SELECT` RLS policies.\n\nWhat exact error message or HTTP status code are you seeing?"
          : "Do you see a specific error message, or is the login button/form not responding?\n\nQuick troubleshooting steps:\n1. **If signing in to your Dalilak/user account:** Double-check email & password, try **Forgot Password** (check Spam), or test in an incognito window.\n2. **If debugging login in a software project:** Check browser DevTools → **Network** (`400`, `401`, `403`, `500`), verify session cookie flags (`SameSite`, `Secure`, `Path`), and confirm email verification status.\n\nShare the exact error message or whether this is your account or a dev project so we can pinpoint the fix!",
      quickOptions: [],
    };
  }

  // 4d. Slow smartphone troubleshooting
  if (/(هاتفي.*بطي|موبايلي.*بطي|جوالي.*بطي|الهاتف.*بطي|phone.*slow|slow\s+phone)/i.test(norm)) {
    return {
      reply: isAr
        ? "**خطوات عملية وسريعة لحل مشكلة بطء الهاتف:**\n\n1. **تفريغ مساحة التخزين (أهم سبب للبطء):** حافظ على **15%–20% على الأقل** مساحة فارغة؛ احذف الفيديوهات المكررة والملفات الكبيرة ومجلد التنزيلات.\n2. **إعادة تشغيل الهاتف:** تُفرّغ الذاكرة المؤقتة (RAM) وتوقف العمليات العالقة في الخلفية.\n3. **مسح ذاكرة التخزين المؤقت (Cache) للتطبيقات الثقيلة:** مثل المتصفح وتطبيقات التواصل (دون حذف بياناتك).\n4. **حذف أو تعطيل التطبيقات غير المستخدمة:** خاصة تطبيقات «تنظيف الذاكرة» الوهمية التي تستهلك البطارية والمعالج في الخلفية.\n5. **تحديث النظام والتطبيقات وفحص البطارية:** تأكد من تحديث النظام، وافحص صحة البطارية لأن البطارية الضعيفة تجعل النظام يخفض سرعة المعالج.\n\nهل هاتفك Android أم iPhone وكم المساحة المتبقية لديك حالياً؟"
        : "**Practical steps to speed up a slow phone:**\n\n1. **Free up storage (most common cause):** Keep at least **15–20% free space** by removing large duplicate videos and downloads.\n2. **Restart the phone:** Clears stale background processes and frees RAM.\n3. **Clear cache on heavy apps** (browser, social media) and uninstall unused background-heavy apps.\n4. **Update OS & apps** to get performance patches.\n5. **Check battery health & heat:** Degraded batteries can trigger CPU throttling.\n\nIs your phone Android or iOS, and how much free storage is left?",
      quickOptions: [],
    };
  }

  // 4e. Programming vs Software Development
  if (/(الفرق\s+بين\s+البرمجه\s+وتطوير\s+البرمجيات|programming\s+(?:and|vs)\s+software\s+development)/i.test(norm)) {
    return {
      reply: isAr
        ? "**الفرق بين البرمجة (Programming) وتطوير البرمجيات (Software Development):**\n\n• **البرمجة (Programming / Coding):** هي الجزء التنفيذي المتمثل في **كتابة الكود البرمجي** بلغة مثل JavaScript أو Python لحل مشكلة محددة أو تنفيذ ميزة.\n• **تطوير البرمجيات (Software Development):** هو المظلة الأوسع التي تشمل **دورة حياة المنتج البرمجي بالكامل**:\n  1. تحليل متطلبات المستخدمين والمشكلة.\n  2. تصميم البنية المعمارية وقاعدة البيانات والواجهات.\n  3. **البرمجة** (كتابة الكود).\n  4. الاختبار وضمان الجودة (QA Testing) والأمان.\n  5. النشر (Deployment) والمراقبة والصيانة والتطوير المستمر.\n\n**باختصار:** كل مطوّر برمجيات يكتب كوداً، لكن تطوير البرمجيات يجمع بين البرمجة + التصميم الهندسي + الاختبار + تشغيل المنتج للمستخدمين."
        : "**Difference between Programming and Software Development:**\n\n• **Programming** is the focused act of **writing code** in a language (e.g., TypeScript, Python) to implement logic or solve a task.\n• **Software Development** covers the **entire end-to-end lifecycle** of building a reliable product: requirements analysis, system/database architecture, coding, automated QA testing, security, deployment, and ongoing maintenance.\n\nIn short: programming is one essential stage inside the broader discipline of software development.",
      quickOptions: [],
    };
  }

  // 4f. Artificial Intelligence explained simply
  if (/(الذكاء\s+الاصطناعي|artificial\s+intelligence|what\s+is\s+ai\b)/i.test(norm)) {
    return {
      reply: isAr
        ? "**ما هو الذكاء الاصطناعي (AI) ببساطة؟**\n\nالذكاء الاصطناعي هو قدرة برامج الكمبيوتر على أداء مهام كانت تحتاج سابقاً إلى ذكاء بشري — مثل **فهم اللغة، التعرّف على الصور، التنبؤ، واتخاذ القرارات** — عبر التعلّم من كميات كبيرة من الأمثلة والبيانات بدلاً من برمجة كل قاعدة يدوياً.\n\n**أمثلة يومية تستخدمها بالفعل:**\n• الترجمة الفورية وفهم المحادثات (مثل النماذج اللغوية).\n• اقتراح الفيديوهات أو الخدمات المناسبة لاهتماماتك.\n• التعرّف على الصوت والوجه والتدقيق الإملائي الذكي.\n\n**كيف يتعلّم؟** يُعرَض على النموذج ملايين الأمثلة فيكتشف الأنماط (تعلّم الآلة — Machine Learning)، ثم يستخدم هذه الأنماط للإجابة عن حالات جديدة لم يرها من قبل."
        : "**What is Artificial Intelligence (AI) simply?**\n\nAI is software designed to perform tasks that traditionally required human intelligence — such as **understanding language, recognizing images, making predictions, and solving problems** — by learning patterns from large datasets instead of following rigid hand-coded rules.\n\n**Everyday examples:** Smart assistants, instant translation, personalized recommendations, speech-to-text, and medical/image analysis.",
      quickOptions: [],
    };
  }

  // 4g. Architect vs Civil Engineer
  if (/(المهندس\s+المعماري.*المهندس\s+المدني|المهندس\s+المدني.*المهندس\s+المعماري|architect\s+(?:and|vs)\s+civil\s+engineer)/i.test(norm)) {
    return {
      reply: isAr
        ? "**الفرق بين المهندس المعماري والمهندس المدني:**\n\n• **المهندس المعماري (Architect):** يركز على **تصميم المبنى من الناحية الوظيفية والجمالية والإنسانية**:\n  - توزيع الغرف والمساحات الداخلية (المخطط المعماري).\n  - الواجهات، الإضاءة الطبيعية، التهوية، وتجربة السكان.\n\n• **المهندس المدني / الإنشائي (Civil / Structural Engineer):** يركز على **السلامة الإنشائية والتنفيذ على أرض الواقع**:\n  - حساب الأحمال والأعمدة والأساسات والخرسانة والحديد ليبقى المبنى آمناً وثابتاً.\n  - الإشراف على البناء، التربة، البنية التحتية، والتكاليف الهندسية.\n\n**باختصار:** المعماري يرسم *كيف سيبدو المبنى وكيف ستعيش فيه*، والمدني يضمن *كيف سيُبنى بقوة وأمان* — وكلاهما يتكاملان في أي مشروع بناء."
        : "**Difference between an Architect and a Civil Engineer:**\n\n• **Architect:** Focuses on **design, spatial layout, aesthetics, lighting, ventilation, and livability** — how the building looks and feels to use.\n• **Civil / Structural Engineer:** Focuses on **structural integrity, load calculations, foundations, steel/concrete specs, materials, and safe construction execution**.\n\nIn short: the architect designs the form and experience; the civil engineer ensures it stands safely and is built to code.",
      quickOptions: [],
    };
  }

  // 4h. React vs Next.js
  if (/(react.*next|next.*react|الفرق\s+بين\s+react)/i.test(norm)) {
    return {
      reply: isAr
        ? "**الفرق الأساسي بين React وNext.js:**\n\n• **React** هي **مكتبة واجهات مستخدم (UI Library)** لبناء المكونات وإدارة الحالة في المتصفح (Client-Side). لا تفرض عليك طريقة توجيه الصفحات (Routing) أو التعامل مع الخادم.\n• **Next.js** هو **إطار عمل كامل (Full-Stack Framework)** مبني فوق React ويضيف لك جاهزاً:\n  1. التوجيه المبني على الملفات (`App Router`).\n  2. تصيير الخادم (`SSR` / `RSC`) والتوليد الثابت (`SSG`) لتحسين السرعة و**SEO**.\n  3. مسارات الخادم (`API Routes` و`Server Actions`) لحماية المفاتيح والتعامل مع قواعد البيانات.\n  4. تحسين الصور والخطوط وتقسيم الحزم تلقائياً.\n\n**متى تختار كل واحد؟**\n- اختر **Next.js** لمعظم تطبيقات الويب والمواقع التجارية والمنصات التي تحتاج SEO وسرعة وأمان خادمي.\n- اختر **React** (مع Vite) إذا كنت تبني لوحة تحكم داخلية خالصة (SPA) لا تحتاج SEO أو خادماً مدمجاً."
        : "**Key difference between React and Next.js:**\n\n• **React** is a **UI library** for building interactive components and state in the browser. You choose routing, data fetching, and bundling yourself.\n• **Next.js** is a **full-stack framework built on top of React** that includes:\n  1. File-based routing (`App Router`).\n  2. Server Components (`RSC`), `SSR`, and `SSG` for strong SEO and fast initial loads.\n  3. Built-in server endpoints (`Route Handlers` & `Server Actions`) for secrets and database access.\n  4. Automatic image, font, and bundle optimization.\n\nUse **Next.js** for production web apps/marketplaces needing SEO and server logic; use **React + Vite** for pure client-side SPAs.",
      quickOptions: [],
    };
  }

  // 4i. What is React? (standalone)
  if (/(?:ما\s+هو\s+react|اشرح.*react|what\s+is\s+react)/i.test(norm)) {
    return {
      reply: isAr
        ? "**ما هو React؟**\n\n**React** هي مكتبة JavaScript مفتوحة المصدر (طورتها Meta) لبناء **واجهات المستخدم التفاعلية** لتطبيقات الويب.\n\n**أهم مميزاتها:**\n1. **البناء بالمكونات (Components):** تقسّم الواجهة إلى قطع صغيرة قابلة لإعادة الاستخدام (زر، بطاقة، قائمة).\n2. **إدارة الحالة التفاعلية (State):** عند تغيّر البيانات، يُحدّث React الجزء المتأثر من الصفحة تلقائياً وبسرعة عبر الـ Virtual DOM.\n3. **نظام بيئي ضخم:** يعمل بسلاسة مع TypeScript وTailwind CSS وإطارات كاملة مثل **Next.js**.\n\nهل ترغب بمعرفة كيفية البدء بتعلم React أو مثال بسيط لمكوّن؟"
        : "**What is React?**\n\n**React** is an open-source JavaScript library (created by Meta) for building **interactive user interfaces**.\n\n**Core concepts:**\n1. **Reusable Components:** Split UI into independent, composable building blocks.\n2. **Declarative State:** When state changes, React efficiently updates only the affected parts of the UI.\n3. **Rich Ecosystem:** Pairs seamlessly with TypeScript, Tailwind CSS, and full-stack frameworks like **Next.js**.\n\nWould you like a simple React component example or a learning roadmap?",
      quickOptions: [],
    };
  }

  // 3c. API concept explanation
  if (/(مفهوم\s+api|ما\s+هو\s+api|اشرح.*api|what\s+is\s+an?\s+api|explain\s+api)/i.test(norm)) {
    return {
      reply: isAr
        ? "**ما هو الـ API (واجهة برمجة التطبيقات)؟**\n\nالـ **API** هو حلقة وصل منظّمة تسمح لتطبيقين بالتواصل وتبادل البيانات دون أن يعرف أحدهما تفاصيل الكود الداخلي للآخر.\n\n**تشبيه بسيط:** تخيّل أنك في مطعم:\n• أنت = **الواجهة الأمامية (Frontend / المتصفح)**.\n• المطبخ = **الخادم وقاعدة البيانات (Backend / Database)**.\n• النادل الذي ينقل طلبك ويعود بالطعام = **الـ API**.\n\n**كيف يعمل عملياً في الويب (REST API)؟**\n1. يرسل العميل طلباً مثل `GET /api/services` أو `POST /api/login`.\n2. يتحقق الخادم من الصلاحيات والبيانات ثم ينفذ العملية.\n3. يرجع الرد عادةً بصيغة **JSON** مع كود حالة (`200` نجاح، `401` غير مصرح، `404` غير موجود)."
        : "**What is an API (Application Programming Interface)?**\n\nAn **API** is a structured contract that lets two software systems talk to each other without exposing their internal implementation.\n\n**Simple analogy:** Think of a restaurant:\n• You = **Frontend / Client**.\n• The kitchen = **Backend / Database**.\n• The waiter carrying orders and bringing dishes back = **The API**.\n\nOn the web, a **REST API** receives HTTP requests (`GET`, `POST`, `PUT`, `DELETE`), validates auth/data on the server, and returns structured **JSON** with HTTP status codes (`200`, `400`, `401`, `404`, `500`).",
      quickOptions: [],
    };
  }

  // 3d. Database design best practices
  if (/(تصميم\s+قاعده\s+بيانات|قواعد\s+البيانات|database\s+design|design\s+a?\s*database)/i.test(norm)) {
    return {
      reply: isAr
        ? "**أفضل خطوات تصميم قاعدة بيانات متينة وقابلة للتوسع:**\n\n1. **حدد الكيانات والعلاقات أولاً (ERD):** مثل المستخدمين، الخدمات، الطلبات، التقييمات — وحدد نوع العلاقة (`1:N` أو `N:M` عبر جدول وسيط).\n2. **التطبيع المتوازن (Normalization — حتى 3NF):** امنع تكرار البيانات المتغيرة في أكثر من جدول لتجنب التضارب.\n3. **اختر المفاتيح والأنواع بدقة:** استخدم مفاتيح أساسية واضحة (`UUID` أو `BIGINT`)، مفاتيح أجنبية (`FOREIGN KEY`) بقيود `ON DELETE` مدروسة، وقيود `CHECK` و`NOT NULL`.\n4. **الفهارس (Indexes):** أضف فهارس على المفاتيح الأجنبية وأعمدة البحث والترتيب المتكررة (`WHERE`, `ORDER BY`).\n5. **الأمان والصلاحيات (RLS):** افصل صلاحيات القراءة والكتابة لكل دور، ولا تعرض البيانات الحساسة في الاستعلامات العامة.\n\nهل تصمم قاعدة بيانات لمشروع معيّن؟ أخبرني بفكرته لأقترح لك الجداول والعلاقات."
        : "**Best practices for clean, scalable database design:**\n\n1. **Model entities & relationships first (ERD):** Identify core tables and cardinalities (`1:N`, `M:N` via join tables).\n2. **Normalize sensibly (up to 3NF):** Avoid duplicating mutable fields across tables to prevent data drift.\n3. **Enforce integrity in the DB:** Use explicit primary/foreign keys, `NOT NULL`, `UNIQUE`, and `CHECK` constraints.\n4. **Index query paths:** Index foreign keys and frequent `WHERE` / `ORDER BY` filter columns.\n5. **Design security upfront (RLS):** Scope read/write rules strictly by user ownership and role.\n\nAre you designing a schema for a specific app? Share the core features and I can help sketch the tables.",
      quickOptions: [],
    };
  }

  // 3e. General programming bug / problem solving
  if (
    analysis.domain === "programming" &&
    (analysis.intent === "PROBLEM_SOLVING" || analysis.helpType === "troubleshooting")
  ) {
    return {
      reply: isAr
        ? "أكيد، دعنا نحل المشكلة البرمجية خطوة بخطوة. لكي أساعدك بسرعة ودقة، شاركني:\n\n1. **اللغة أو إطار العمل** (مثل JavaScript/TypeScript، React/Next.js، Python، Flutter، أو SQL).\n2. **رسالة الخطأ الحرفية** (أو السلوك غير المتوقع مقارنة بما تريد حدوثه).\n3. **الجزء الصغير من الكود** الذي يظهر فيه الخطأ.\n\n**خطوات تشخيص سريعة يمكنك تجربتها الآن:**\n• اقرأ أول سطر وآخر ملف من الكود الخاص بك في الـ Stack Trace.\n• افحص تبويب **Console** و**Network** في المتصفح (أو سجلات الخادم في Terminal).\n• اختبر القيم الداخلة للدالة عبر `console.log` أو Debugger للتأكد من عدم وجود `undefined` أو `null`.\n\nما تفاصيل الخطأ الذي يواجهك حالياً؟"
        : "I'd be glad to help debug your programming issue! To pinpoint the root cause quickly, share:\n\n1. **Language / framework** (e.g., TypeScript, React/Next.js, Python, Flutter, SQL).\n2. **The exact error message** (or expected vs. actual behavior).\n3. **The relevant snippet** where it fails.\n\n**Quick triage checklist:**\n• Inspect the first line of your own file in the stack trace.\n• Check browser **Console** & **Network** (or server terminal logs).\n• Verify inputs aren't `null`/`undefined` or mismatched types.\n\nWhat exact error or behavior are you seeing?",
      quickOptions: [],
    };
  }

  // 4. Educational & Math/Physics Topics
  // 4a. Newton's second law
  if (/(قانون\s+نيوتن\s+الثاني|نيوتن\s+الثاني|newton'?s?\s+second\s+law)/i.test(norm)) {
    return {
      reply: isAr
        ? "**قانون نيوتن الثاني للحركة:**\n\nينص القانون على أن **القوة المحصلة** المؤثرة على جسم تساوي حاصل ضرب **كتلته** في **تسارعه**:\n\n`F = m × a`\n\n• **F**: القوة المحصلة وتُقاس بالنيوتن (`N`).\n• **m**: كتلة الجسم وتُقاس بالكيلوغرام (`kg`).\n• **a**: التسارع ويُقاس بالمتر لكل ثانية مربعة (`m/s²`).\n\n**المعنى الفيزيائي ببساطة:**\n- كلما زادت القوة المؤثرة على الجسم، زاد تسارعه (علاقة طردية).\n- كلما زادت كتلة الجسم، احتجت قوة أكبر لتحريكه بنفس التسارع (علاقة عكسية بين الكتلة والتسارع عند ثبات القوة).\n\n**مثال عملي:** إذا أثرت قوة على عربة كتلتها `5 kg` فأكسبتها تسارعاً `2 m/s²`، فإن القوة = `5 × 2 = 10 N`.\n\nهل تريد مسألة تطبيقية للتدريب عليها؟"
        : "**Newton's Second Law of Motion:**\n\nThe net force acting on an object equals its mass multiplied by its acceleration:\n\n`F = m × a`\n\n• **F**: Net force in Newtons (`N`).\n• **m**: Mass in kilograms (`kg`).\n• **a**: Acceleration in `m/s²`.\n\n**Intuition:** Greater force produces greater acceleration; greater mass requires more force to achieve the same acceleration.\n\n**Example:** A `5 kg` cart accelerating at `2 m/s²` experiences a net force of `F = 5 × 2 = 10 N`.\n\nWould you like a practice problem to try?",
      quickOptions: [],
    };
  }

  // 4b. Area of a triangle
  if (/(مساحه\s+المثلث|area\s+of\s+a?\s*triangle)/i.test(norm)) {
    return {
      reply: isAr
        ? "**قانون حساب مساحة المثلث:**\n\n**1) الطريقة الأساسية (القاعدة والارتفاع):**\n`المساحة = (1/2) × طول القاعدة × الارتفاع`\n• **مثال:** مثلث قاعدته `10 سم` وارتفاعه `6 سم` ← المساحة = `0.5 × 10 × 6 = 30 سم²`.\n\n**2) إذا عُرف ضلعان والزاوية المحصورة بينهما (`θ`):**\n`المساحة = (1/2) × a × b × sin(θ)`\n\n**3) إذا عُرفت أطوال الأضلاع الثلاثة (`a, b, c` — صيغة هيرون):**\nاحسب نصف المحيط `s = (a + b + c) / 2`، ثم:\n`المساحة = √(s × (s - a) × (s - b) × (s - c))`\n\nأرسل لي أرقام المثلث في مسألتك إذا أردت أن نحلها معاً!"
        : "**How to calculate the area of a triangle:**\n\n**1) Standard formula (base & height):**\n`Area = 1/2 × base × height`\n• **Example:** Base = `10 cm`, height = `6 cm` → `Area = 0.5 × 10 × 6 = 30 cm²`.\n\n**2) Two sides & included angle (`θ`):**\n`Area = 1/2 × a × b × sin(θ)`\n\n**3) Three sides (`a, b, c` — Heron's formula):**\nLet semi-perimeter `s = (a + b + c) / 2`, then:\n`Area = √(s × (s - a) × (s - b) × (s - c))`\n\nShare your triangle's measurements if you want to solve one together!",
      quickOptions: [],
    };
  }

  // 4c. Algebra vs Geometry
  if (/(الجبر\s+والهندسه|الفرق\s+بين\s+الجبر|algebra\s+and\s+geometry|algebra\s+vs\s+geometry)/i.test(norm)) {
    return {
      reply: isAr
        ? "**الفرق بين الجبر والهندسة:**\n\n• **الجبر (Algebra):** يركز على **المعادلات والرموز والمتغيرات** (`x, y`) لإيجاد القيم المجهولة ووصف العلاقات الرياضية والدوال (مثل: `2x + 5 = 15`).\n• **الهندسة (Geometry):** تركز على **الأشكال والمساحات والأحجام والزوايا والمواقع في الفضاء** (مثل: المثلثات، الدوائر، نظرية فيثاغورس).\n\n**كيف يلتقيان؟**\nيلتقيان في **الهندسة التحليلية** حيث تُمثَّل الأشكال الهندسية بمعادلات جبرية على المستوى الإحداثي `(x, y)` (مثل معادلة المستقيم `y = mx + b`)."
        : "**Difference between Algebra and Geometry:**\n\n• **Algebra** deals with **symbols, variables, equations, and functions** to solve for unknowns and express relationships (e.g., `2x + 5 = 15`).\n• **Geometry** deals with **shapes, angles, lengths, areas, volumes, and spatial properties** (triangles, circles, Pythagoras).\n\nThey connect in **Analytic Geometry**, where shapes are described using algebraic equations on the `(x, y)` coordinate plane.",
      quickOptions: [],
    };
  }

  // 4d. Learn English roadmap
  if (/(تعلم\s+اللغه\s+الانجليزيه|اتعلم\s+انجليزي|learn\s+english)/i.test(norm)) {
    return {
      reply: isAr
        ? "**خطة عملية فعّالة لتعلم اللغة الإنجليزية من البداية أو تطوير مستواك:**\n\n1. **الاستماع اليومي (20–30 دقيقة):** استمع لبودكاست أو فيديوهات مناسبة لمستواك مع ترجمة إنجليزية (وليس عربية) لتدريب الأذن.\n2. **المفردات داخل جمل:** احفظ 10–15 عبارة يومياً في سياق حقيقي (مثل تطبيق Anki للتكرار المتباعد) بدلاً من قوائم كلمات منفصلة.\n3. **القواعد الأساسية أولاً:** ركز على الأزمنة الأكثر استخداماً (المضارع البسيط، الماضي البسيط، المستقبل، المضارع المستمر).\n4. **التحدث والكتابة يومياً:** خصص 10 دقائق للحديث بصوت عالٍ (Shadowing) أو كتابة فقرة قصيرة عن يومك.\n\nما مستواك الحالي (مبتدئ / متوسط / متقدم) وما هدفك (دراسة، عمل، أم محادثة)؟"
        : "**Practical roadmap to learn English effectively:**\n\n1. **Daily listening (20–30 min):** Watch/listen to level-appropriate content with English subtitles to train ear & pronunciation.\n2. **Learn phrases in context:** Memorize 10–15 real sentences daily using spaced repetition (e.g., Anki) instead of isolated word lists.\n3. **Master core grammar first:** Start with high-frequency tenses (present simple/continuous, past simple, future).\n4. **Active output every day:** Practice 10 minutes of speaking aloud (shadowing) and writing a short daily journal.\n\nWhat is your current level (beginner, intermediate, advanced) and main goal?",
      quickOptions: [],
    };
  }

  // 4e. Math lesson / general math help
  if (/(فهم\s+درس\s+الرياضيات|درس\s+الرياضيات|مساله\s+رياضيات|قانون\s+رياضي|math\s+(?:lesson|formula|problem))/i.test(norm)) {
    return {
      reply: isAr
        ? "يسعدني مساعدتك في فهم درس الرياضيات! أخبرني:\n• **ما عنوان الدرس أو الموضوع؟** (مثلاً: المعادلات التربيعية، النهايات، التفاضل والتكامل، المصفوفات، أو حساب المثلثات).\n• **أو اكتب المسألة مباشرة** وسأشرح لك فكرة الحل والخطوات بالتفصيل وبأسلوب مبسّط."
        : "I'd be happy to help you understand your math lesson! Tell me:\n• **Which topic** you're studying (e.g., quadratic equations, derivatives, trigonometry, matrices), or\n• **Paste the exact problem** and I'll walk you through every step clearly.",
      quickOptions: [],
    };
  }

  // 5. Career & Freelancing Topics
  if (/(سيره\s+ذاتيه|write\s+a?\s*(?:cv|resume)|resume|cv\b)/i.test(norm)) {
    return {
      reply: isAr
        ? "**كيف تكتب سيرة ذاتية (CV) احترافية وجذابة:**\n\n1. **معلومات التواصل المختصرة في الأعلى:** الاسم، المسمى الوظيفي، البريد، الهاتف، ورابط LinkedIn أو معرض الأعمال.\n2. **ملخص مهني من 2–3 أسطر:** يبرز خبرتك ومهاراتك الأقوى والقيمة التي تقدمها.\n3. **الخبرات والمشاريع بالإنجازات لا المهام فقط:** استخدم أرقاماً ونتائج (مثلاً: *طوّرت متجراً إلكترونياً رفع سرعة التحميل بنسبة 40%*).\n4. **المهارات التقنية والعملية المنظمة:** خصصها لتطابق متطلبات الوظيفة (ATS-friendly).\n5. **التصميم البسيط:** صفحة واحدة (أو صفحتان لذوي الخبرة الطويلة)، خط واضح، وتصدير بصيغة PDF.\n\nما مجالك الوظيفي لأساعدك بصياغة ملخص مهني مناسب؟"
        : "**How to write a strong, ATS-friendly CV/Resume:**\n\n1. **Clean header:** Name, target role, email, phone, and LinkedIn/portfolio link.\n2. **2–3 line professional summary:** Highlight your core expertise and impact.\n3. **Achievement-driven bullets:** Quantify results (e.g., *Reduced API response time by 40%*) rather than listing generic duties.\n4. **Targeted skills section:** Group relevant tools/skills matching the job description.\n5. **Keep it concise:** 1 page (or 2 for senior roles), clean layout, exported as PDF.\n\nWhat role are you targeting? I can help draft your summary.",
      quickOptions: [],
    };
  }

  if (/(العمل\s+الحر|ابدا\s+العمل\s+الحر|start\s+freelancing|freelanc)/i.test(norm)) {
    return {
      reply: isAr
        ? "**خطوات عملية لبدء العمل الحر (Freelancing) بنجاح:**\n\n1. **اختر مهارة واحدة واضحة قابلة للبيع:** (برمجة، تصميم، ترجمة، كتابة، تدريس، محاسبة) وركز على حل مشكلة محددة للعميل.\n2. **ابنِ معرض أعمال (Portfolio) من 3–5 نماذج قوية:** حتى لو كانت مشاريع تدريبية متقنة تظهر جودة شغلك.\n3. **جهّز ملفاً مهنياً واضحاً وعرضاً مقنعاً:** اشرح ما ستقدمه للعميل، مدة التنفيذ، والنتيجة النهائية.\n4. **سعّر بواقعية وتدرّج:** ابدأ بعروض واضحة لبناء سمعة وتقييمات حقيقية ثم ارفع أسعارك مع تزايد الخبرة.\n5. **التزام التواصل والمواعيد:** الوضوح والتسليم في الوقت المحدد هما أسرع طريق للعملاء المتكررين."
        : "**Practical steps to start freelancing:**\n\n1. **Pick one clear, marketable skill** solving a specific client problem.\n2. **Build 3–5 strong portfolio pieces** (even self-initiated case studies) showcasing real quality.\n3. **Craft clear service offers** stating deliverables, timeline, and scope.\n4. **Price transparently** to earn your first genuine reviews, then raise rates as demand grows.\n5. **Over-communicate and deliver on time** — reliability drives repeat clients.",
      quickOptions: [],
    };
  }

  if (/(ملفي\s+المهني|احسن\s+ملفي|improve\s+my\s+profile|professional\s+profile)/i.test(norm)) {
    return {
      reply: isAr
        ? "**كيف تحسّن ملفك المهني ليجذب العملاء والفرص:**\n\n1. **عنوان مهني محدد:** بدلاً من «مصمم»، اكتب «مصمم هوية بصرية وشعارات للشركات الناشئة».\n2. **نبذة موجزة تركز على العميل:** اذكر خبرتك الفعلية، المشاكل التي تحلها، ومنهجية عملك.\n3. **نماذج أعمال حقيقية وموثّقة:** أضف صوراً وروابط لأفضل مشاريعك مع شرح مختصر لكل مشروع.\n4. **مهارات دقيقة ومنظمة:** أضف الأدوات والتقنيات التي تتقنها فعلياً فقط.\n5. **تحديث مستمر وتوثيق:** حافظ على استجابة سريعة واستكمال جميع حقول الملف والشهادات الحقيقية."
        : "**How to strengthen your professional profile:**\n\n1. **Specific headline:** Replace generic titles with your exact specialty and target audience.\n2. **Client-focused bio:** Summarize your real experience, problems you solve, and workflow.\n3. **Curated portfolio:** Showcase 3–6 strong projects with brief outcomes.\n4. **Accurate skills list:** Include only tools and specialties you truly deliver.\n5. **Complete details & credentials:** Fill every profile field and keep availability updated.",
      quickOptions: [],
    };
  }

  if (/(مقابله\s+عمل|استعد\s+لمقابله|job\s+interview|prepare\s+for\s+an?\s+interview)/i.test(norm)) {
    return {
      reply: isAr
        ? "**كيف تستعد لمقابلة عمل بثقة:**\n\n1. **ادرس الشركة والوظيفة:** افهم منتجاتها، تحدياتها، ومهارات الوصف الوظيفي.\n2. **حضّر إجاباتك بأسلوب STAR:** (الموقف – المهمة – الإجراء – النتيجة) لأهم 3 إنجازات في مسيرتك.\n3. **تدرّب على الأسئلة الشائعة والتقنية:** مثل «حدثني عن نفسك» في دقيقتين، ونقاط القوة ومواقف حل المشكلات.\n4. **جهّز 3 أسئلة ذكية للمُحاوِر:** عن توقعات أول 90 يوماً وطبيعة الفريق.\n5. **تفاصيل اليوم:** الوصول مبكراً (أو فحص الصوت والكاميرا قبل 15 دقيقة في المقابلات عن بُعد)."
        : "**How to prepare effectively for a job interview:**\n\n1. **Research the company & role:** Understand their product, team, and key job requirements.\n2. **Prepare STAR stories:** (Situation, Task, Action, Result) for 3–4 standout accomplishments.\n3. **Practice core & technical questions:** Rehearse a crisp 2-minute intro and domain-specific scenarios.\n4. **Bring 3 thoughtful questions:** Ask about 90-day goals, team workflow, and success metrics.\n5. **Check logistics early:** Test audio/camera or plan arrival 15 minutes ahead.",
      quickOptions: [],
    };
  }

  // 6. Everyday & Productivity Knowledge
  if (/(تنظيم\s+الوقت|انظم\s+وقتي|time\s+management|manage\s+my\s+time)/i.test(norm)) {
    return {
      reply: isAr
        ? "**أفضل 5 طرق عملية لتنظيم وقتك يومياً:**\n\n1. **قاعدة أهم 3 مهام (MIT):** حدّد 3 مهام أساسية فقط في بداية اليوم وأنجزها قبل المهام الثانوية.\n2. **مصفوفة أيزنهاور:** فرّق بين *المهم والعاجل* (افعل فوراً)، *المهم وغير العاجل* (جدوِله)، *وغير المهم* (أجّله أو احذفه).\n3. **تقنية بومودورو (25 دقيقة تركيز + 5 دقائق راحة):** تقضي على التسويف وتمنع الإرهاق.\n4. **حجز أوقات زمنية (Time Blocking):** خصص فترات محددة للمهام العميقة وأبعد الإشعارات خلالها.\n5. **مراجعة مسائية من 5 دقائق:** قيّم ما أنجزته وخطّط لليوم التالي قبل النوم."
        : "**5 practical ways to manage your time well:**\n\n1. **Top 3 priorities (MITs):** Pick 3 high-impact tasks each morning and finish them first.\n2. **Eisenhower Matrix:** Separate urgent/important tasks from distractions.\n3. **Time blocking + Pomodoro:** Work in focused 25–50 minute blocks with notifications silenced.\n4. **Batch small tasks:** Group messages and routine admin into fixed windows.\n5. **5-minute evening review:** Plan tomorrow's top priorities before ending your day.",
      quickOptions: [],
    };
  }

  if (/(فوائد\s+القراءه|benefits\s+of\s+reading)/i.test(norm)) {
    return {
      reply: isAr
        ? "**أهم فوائد القراءة المنتظمة:**\n\n• **توسيع المعرفة والمفردات:** تزيد حصيلتك اللغوية وقدرتك على التعبير والكتابة بوضوح.\n• **تحسين التركيز والذاكرة:** تدرب الدماغ على الانتباه العميق في زمن التشتت السريع.\n• **تقوية التفكير النقدي وحل المشكلات:** تعرّضك لأفكار وتجارب متنوعة.\n• **تقليل التوتر وتحسين جودة النوم:** القراءة 15–20 دقيقة قبل النوم تهدئ الذهن.\n• **تطوير التعاطف والفهم الاجتماعي:** عبر التعرّف على وجهات نظر وثقافات مختلفة."
        : "**Key benefits of regular reading:**\n\n• **Stronger vocabulary & communication:** Improves writing clarity and expression.\n• **Deeper focus & memory:** Trains sustained attention.\n• **Better critical thinking:** Exposes you to diverse frameworks and problem-solving approaches.\n• **Stress reduction:** 15–20 minutes of reading before bed helps calm the mind.\n• **Broader empathy and perspective:** Lets you learn from decades of others' experiences.",
      quickOptions: [],
    };
  }

  if (/(جهاز\s+كمبيوتر|اختار\s+كمبيوتر|اختار\s+لابتوب|choose\s+a?\s*(?:laptop|computer|pc))/i.test(norm)) {
    return {
      reply: isAr
        ? "**دليل سريع لاختيار جهاز كمبيوتر أو لابتوب مناسب لاستخدامك:**\n\n1. **للدراسة والتصفح والأعمال المكتبية:** معالج Core i5 / Ryzen 5 (جيل حديث)، ذاكرة **16GB RAM**، وقرص **SSD NVMe 512GB**.\n2. **للبرمجة وتطوير التطبيقات:** معالج Core i5/i7 أو Ryzen 5/7 أو Apple M-series، ذاكرة **16GB–32GB RAM**، وSSD سريع مع شاشة مريحة للعين (`1080p` أو أعلى).\n3. **للتصميم والمونتاج والألعاب:** أضف بطاقة رسوميات منفصلة (مثل NVIDIA RTX) وشاشة بدقة ألوان عالية (`100% sRGB`).\n4. **تفاصيل لا تهملها:** عمر البطارية، التبريد، سهولة الترقية، وتوفر الضمان.\n\nما ميزانيتك وطبيعة استخدامك الأساسي لأساعدك في تحديد المواصفات الأدق؟"
        : "**Quick guide to choosing the right computer/laptop:**\n\n1. **Study & office work:** Modern Core i5 / Ryzen 5, **16GB RAM**, **512GB NVMe SSD**.\n2. **Programming & development:** Core i5/i7, Ryzen 5/7, or Apple M-series, **16GB–32GB RAM**, fast SSD, sharp display.\n3. **Design, video editing, or gaming:** Dedicated GPU (e.g., NVIDIA RTX) + color-accurate display (`100% sRGB`).\n4. **Practical checks:** Battery life, cooling, port selection, and warranty.\n\nWhat's your budget and main workload?",
      quickOptions: [],
    };
  }

  if (/(انواع\s+الطابعات|الفرق\s+بين.*الطابعات|types\s+of\s+printers|printer\s+types)/i.test(norm)) {
    return {
      reply: isAr
        ? "**الفرق بين أشهر أنواع الطابعات:**\n\n1. **طابعات الحبر النفاث (Inkjet / EcoTank):**\n   - **الأفضل لـ:** طباعة الصور والألوان والاستخدام المنزلي الخفيف.\n   - **الميزة:** سعر شراء أقل وألوان ممتازة (وفئات خزانات الحبر EcoTank اقتصادية جداً).\n   - **العيب:** قد يجف الحبر إذا تُركت دون استخدام لفترة طويلة.\n\n2. **طابعات الليزر (Laser):**\n   - **الأفضل لـ:** المستندات النصية والمكاتب والطباعة الكثيفة.\n   - **الميزة:** سرعة عالية جداً، نص حاد، ولا يجف الحبر (بودرة Toner).\n   - **العيب:** طابعات الليزر الملونة أغلى سعراً وتكلفة أحبارها أعلى.\n\n3. **الطابعات الحرارية (Thermal):**\n   - **الأفضل لـ:** الفواتير والباركود ونقاط البيع (بدون حبر، تحتاج ورقاً حرارياً فقط)."
        : "**Main types of printers compared:**\n\n1. **Inkjet (and Ink Tank / EcoTank):** Best for photos, color graphics, and home use; affordable upfront (ink-tank models have very low per-page cost), though cartridges can dry if unused.\n2. **Laser:** Best for high-volume documents and offices; fast, crisp text, uses dry toner that doesn't dry out; color laser units cost more.\n3. **Thermal:** Best for receipts, shipping labels, and barcodes; ink-free and fast using thermal paper.",
      quickOptions: [],
    };
  }

  // 7. Tailored analytical response for any other general / problem-solving question
  if (analysis.intent === "PROBLEM_SOLVING" || analysis.helpType === "troubleshooting") {
    return {
      reply: isAr
        ? `فهمت أنك تواجه مشكلة تتعلق بـ «${message.slice(0, 100)}».\n\nلمساعدتك في حلها عملياً خطوة بخطوة، شاركني:\n1. ما الذي يحدث بالضبط الآن مقابل النتيجة التي تتوقعها؟\n2. هل يظهر لك رمز خطأ أو رسالة محددة؟\n3. ما الخطوات التي جرّبتها حتى الآن؟`
        : `I understand you're troubleshooting: "${message.slice(0, 100)}".\n\nTo help solve it step by step, please share:\n1. What is happening right now vs. what you expected?\n2. Any exact error message or code?\n3. What have you tried so far?`,
      quickOptions: [],
    };
  }

  return {
    reply: isAr
      ? `سؤال ممتاز حول «${message.slice(0, 100)}»! لتقديم إجابة أدق ومباشرة لك، هل تقصد شرح المفهوم الأساسي، أم خطوات تطبيقية عملية، أم مقارنة بين خيارات محددة؟\n\n(ملاحظة: لتفعيل الإجابات التوسّعية الحرة في كل المجالات عبر نموذج اللغة السحابي، تأكد من ضبط مفتاح \`AI_API_KEY\` في إعدادات الخادم — كما يمكنك في أي وقت طلب البحث عن مختص أو مقدم خدمة حقيقي في دليلك).`
      : `Great question about "${message.slice(0, 100)}"! To give you the most helpful answer, would you like a concise concept breakdown, practical step-by-step guidance, or a comparison?\n\n(Note: Configure \`AI_API_KEY\` on the server for full open-ended cloud LLM depth — and you can ask anytime if you'd like me to find a real Dalilak specialist.)`,
    quickOptions: [],
  };
}

/**
 * Response Generation Service — Path A:
 * Generates natural conversational answers for `GENERAL_QUESTION`, `PROBLEM_SOLVING`,
 * `CLARIFICATION`, and `OTHER` intents (NEVER attaches unrelated service cards!).
 */
export async function generateGeneralConversationReply(params: {
  message: string;
  analysis: IntentAnalysisResult;
  context: ConversationContextState;
  history: CustomerChatRequestInput["history"];
  topicChanged: boolean;
  locale: Locale;
  actor: AuthenticatedAiActor | null;
  toolOutputs?: readonly ToolOutputMessageInput[];
}): Promise<GeneratedReplyResult> {
  const {
    message,
    analysis,
    context,
    history,
    topicChanged,
    locale,
    actor,
    toolOutputs,
  } = params;

  // Use live cloud LLM when configured & within daily budget (except trivial greetings/resets)
  if (
    isAiProviderConfigured() &&
    analysis.intent !== "CLARIFICATION" &&
    analysis.intent !== "NEW_TOPIC" &&
    message.trim().length > 0
  ) {
    const budget = await checkDailyAiBudget();
    if (budget.withinBudget) {
      const relevantHistory = selectRelevantHistoryForModel(
        history,
        topicChanged,
        6,
      );
      const runtime = getAiRuntimeEnv();
      const capabilities = runtime
        ? resolveAiProviderCapabilities({
            providerName: runtime.providerName,
            model: runtime.model,
          })
        : undefined;

      const messagesForModel = buildDalilakAiRequestMessages({
        mode:
          toolOutputs && toolOutputs.length > 0
            ? "tool_grounded_response"
            : "general_conversation",
        locale,
        userMessage: message,
        contextSummary: context.conversationSummary,
        useContext: !topicChanged && analysis.should_use_conversation_context,
        recentHistory: relevantHistory.map((h) => ({
          role: h.role,
          content: sanitizeAiUserInput(h.content, 600),
        })),
        toolOutputs,
        capabilities,
      });

      try {
        const completion = await callOpenAiCompatibleChat({
          feature: "customer_chat",
          messages: messagesForModel,
          temperature: 0.45,
          maxTokens: 900,
          jsonMode: false,
          locale,
          instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
        });

        await recordAiUsageLog({
          userId: actor?.userId ?? null,
          actorScope: actor ? "customer" : "guest",
          feature: "customer_chat",
          status: "success",
          locale,
          usage: completion.usage,
          metadata: {
            stage: "response_generation",
            intent: analysis.intent,
            instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
          },
        });

        return {
          reply: completion.content.trim(),
          quickOptions: [],
          source: "ai",
        };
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
            stage: "response_generation",
            instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
            fallbackReason:
              err instanceof AiServiceError ? err.code : "UPSTREAM_ERROR",
          },
        });
      }
    }
  }

  const fallback = buildDeterministicGeneralOrProblemReply({
    message,
    analysis,
    context,
    locale,
  });

  return {
    reply: fallback.reply,
    quickOptions: fallback.quickOptions,
    source: "fallback",
  };
}

/**
 * Formats strictly grounded public provider directory results (`search_providers` tool).
 */
export function buildProviderDirectoryReply(params: {
  providers: readonly ProviderSummaryToolItem[];
  locale: Locale;
}): string {
  const { providers, locale } = params;
  const isAr = locale === "ar";

  if (providers.length === 0) {
    return isAr
      ? "لا يوجد حالياً مقدمو خدمات منشورون يطابقون معايير هذا البحث في منصة دليلك. يمكنك توسيع البحث أو تصفح دليل مقدمي الخدمات (`/ar/providers`)."
      : "No published service providers currently match this search on Dalilak. Try broadening your query or browsing `/en/providers`.";
  }

  const lines = providers.slice(0, 6).map((p, idx) => {
    const headline = isAr
      ? p.headlineAr || p.primarySpecialization || ""
      : p.headlineEn || p.primarySpecialization || p.headlineAr || "";
    const verified = p.isVerified
      ? isAr
        ? "موثّق"
        : "Verified"
      : isAr
        ? "غير موثّق"
        : "Unverified";
    const ratingStr =
      p.rating !== null && p.reviewCount > 0
        ? `${p.rating.toFixed(1)} (${p.reviewCount})`
        : isAr
          ? "بدون تقييمات بعد"
          : "No reviews yet";
    const cityStr = p.city ? ` | ${p.city}` : "";
    return `${idx + 1}. **${p.displayName}** (${verified})${headline ? ` — ${headline}` : ""}\n   • ${isAr ? "التقييم" : "Rating"}: ${ratingStr}${cityStr} | ${isAr ? "الخدمات المنشورة" : "Services"}: ${p.publishedServicesCount}`;
  });

  return isAr
    ? `إليك مقدمي الخدمات المنشورين المطابقين من قاعدة بيانات دليلك:\n\n${lines.join("\n")}`
    : `Here are the matching published providers from Dalilak:\n\n${lines.join("\n")}`;
}

/**
 * Response Generation Service — Path B:
 * Crafts an honest, transparent, strictly DB-grounded summary or comparison
 * from real `RecommendationEngineResult` items (never inventing providers/prices/ratings).
 */
export function buildServiceSearchReply(params: {
  recommendations: RecommendationEngineResult;
  intent: IntentAnalysisResult["intent"];
  comparisonFocus: IntentAnalysisResult["comparisonFocus"];
  locale: Locale;
}): string {
  const { recommendations, intent, comparisonFocus, locale } = params;
  const isAr = locale === "ar";
  const items = recommendations.items;

  if (recommendations.matchStatus === "no_results" || items.length === 0) {
    return (
      recommendations.notice ??
      (isAr
        ? "لا توجد حالياً خدمات أو مقدمو خدمات مطابقون لهذا الطلب في منصة دليلك. يمكنك توسيع معايير البحث (مثل تغيير المحافظة أو طريقة التقديم أو الميزانية) أو استعراض التصنيفات المتاحة."
        : "No matching services or providers are currently listed on Dalilak for this request. Try broadening your search criteria (city, delivery mode, or budget) or browsing available categories.")
    );
  }

  // Structured real-data comparison or price follow-up summary (strictly DB-grounded!)
  if (
    (intent === "SERVICE_COMPARISON" && items.length >= 2) ||
    (comparisonFocus === "price" && items.length >= 1)
  ) {
    const compared = items.slice(0, 4).map((item, idx) => {
      const title = isAr ? item.titleAr : item.titleEn || item.titleAr;
      const unitSuffix = item.pricingUnit ? ` / ${item.pricingUnit}` : "";
      const priceStr =
        item.priceAmount !== null
          ? `${item.priceAmount.toLocaleString(isAr ? "ar-YE" : "en-US")} ${item.currencyCode}${unitSuffix}`
          : isAr
            ? "حسب الاتفاق"
            : "Custom quote";
      const ratingStr =
        item.averageRating !== null && item.reviewCount > 0
          ? `${item.averageRating.toFixed(1)} (${item.reviewCount})`
          : isAr
            ? "بدون تقييمات بعد"
            : "No reviews yet";
      const verifiedStr = item.provider.isVerified
        ? isAr
          ? "موثق"
          : "Verified"
        : isAr
          ? "غير موثق"
          : "Unverified";

      return `${idx + 1}. **${item.provider.displayName}** (${verifiedStr}) — ${title}\n   • ${isAr ? "السعر" : "Price"}: ${priceStr} | ${isAr ? "التقييم" : "Rating"}: ${ratingStr}${item.city ? ` | ${item.city}` : ""}`;
    });

    const focusNote =
      comparisonFocus === "price"
        ? isAr
          ? "بناءً على بيانات دليلك الفعلية مع التركيز على الأسعار:"
          : "Based on real Dalilak data with a focus on pricing:"
        : comparisonFocus === "rating"
          ? isAr
            ? "بناءً على بيانات دليلك الفعلية مع التركيز على التقييمات:"
            : "Based on real Dalilak data with a focus on ratings:"
          : isAr
            ? "إليك مقارنة سريعة بين الخيارات الفعلية المتاحة في منصة دليلك:"
            : "Here is a quick comparison of the matching real providers on Dalilak:";

    return `${focusNote}\n\n${compared.join("\n")}`;
  }

  if (recommendations.matchStatus === "near") {
    return (
      recommendations.notice ??
      (isAr
        ? "لم نجد مطابقة كاملة لجميع الشروط، وإليك أقرب الخيارات المتاحة حالياً في دليلك مع توضيح الاختلافات:"
        : "No exact match met every constraint — here are the closest real options on Dalilak with differences clearly noted:")
    );
  }

  return isAr
    ? `عثرت على ${items.length} ${items.length === 1 ? "نتيجة مطابقة" : "نتائج مطابقة"} لاحتياجك في منصة دليلك، مرتبة حسب التوافق والتقييمات والتوثيق والبيانات الفعلية:`
    : `I found ${items.length} matching ${items.length === 1 ? "result" : "results"} on Dalilak, ranked by relevance, verified status, ratings, and real platform data:`;
}
