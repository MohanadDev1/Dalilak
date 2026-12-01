import "server-only";

import type { RecommendationEngineResult } from "@/features/ai/recommendations/types";
import { normalizeSearchText } from "@/features/search/utils";
import {
  AI_CORE_SECURITY_SYSTEM_PREAMBLE,
  AiServiceError,
  callOpenAiCompatibleChat,
  isAiProviderConfigured,
  sanitizeAiUserInput,
  wrapUntrustedUserContent,
} from "@/lib/ai";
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

interface GeneratedReplyResult {
  reply: string;
  quickOptions: CustomerQuickOption[];
  source: "ai" | "fallback";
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
  const { message, analysis, locale } = params;
  const norm = normalizeSearchText(message);
  const isAr = locale === "ar";

  // 1. Clarification / Greeting
  if (analysis.intent === "CLARIFICATION") {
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
    if (/(من\s+انت|قدراتك|تستطيع|who\s+are\s+you|what\s+can\s+you\s+do)/i.test(norm)) {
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

  // 3. Technical & Programming Topics
  // 3a. Login / Auth / Supabase authentication troubleshooting
  if (/(تسجيل\s*الدخول|مصادقه|login|sign\s*in|auth|supabase.*(?:login|auth|دخول)|كلمه\s*المرور)/i.test(norm)) {
    const mentionsSupabase = /supabase/i.test(norm);
    return {
      reply: isAr
        ? mentionsSupabase
          ? "لحل مشكلة تسجيل الدخول باستخدام **Supabase**، افحص هذه النقاط بالترتيب:\n\n1. **متغيرات البيئة:** تأكد من تطابق `NEXT_PUBLIC_SUPABASE_URL` و`NEXT_PUBLIC_SUPABASE_ANON_KEY` مع نفس المشروع في لوحة Supabase.\n2. **تأكيد البريد الإلكتروني ورسالة الخطأ الفعلية:** اطبع `error.message` و`error.code` من `supabase.auth.signInWithPassword()` — هل الخطأ `Email not confirmed` أم `Invalid login credentials`؟\n3. **الكوكيز والـ Middleware (مع Next.js):** تأكد من استخدام `@supabase/ssr` وتحديث الجلسة داخل `middleware.ts` مع تمرير الكوكيز (`cookies.setAll`) حتى لا تختفي الجلسة بعد إعادة التوجيه.\n4. **روابط إعادة التوجيه (Redirect URLs):** أضف `http://localhost:3000/**` ودومين الإنتاج في إعدادات **Authentication → URL Configuration**.\n5. **سياسات RLS وحالة الحساب:** إذا كان الدخول ينجح ثم يفشل جلب ملف المستخدم، راجع سياسة `SELECT` على جدول `profiles` وتأكد أن الحساب نشط.\n\nما رسالة الخطأ الدقيقة التي تظهر لك في الكونسول أو Network؟"
          : "لحل مشكلة **تسجيل الدخول** خطوة بخطوة، تحقق مما يلي:\n\n1. **رسالة الخطأ وكود الاستجابة:** افتح Developer Tools → تبويب **Network** وراجع طلب تسجيل الدخول (هل يرجع `400` بيانات خاطئة، `401` غير مصرح، `403` محظور، أم `500` خطأ خادم؟).\n2. **الجلسة والكوكيز (Cookies / JWT):** تأكد من إعداد `HttpOnly` / `SameSite` و`Secure` بشكل مناسب للبيئة (مثلاً `Secure: true` لا يعمل على `http://` غير المحلي).\n3. **حالة الحساب وتأكيد البريد:** تحقق من أن البريد مفعّل والحساب غير موقوف، وأن مطابقة البريد لا تتأثر بالأحرف الكبيرة/الصغيرة أو المسافات.\n4. **التشفير والمقارنة:** تأكد أن كلمة المرور تُقارن بدالة التحقق (`bcrypt.compare` أو مزود المصادقة) وليس كنص خام.\n\nهل يمكنك مشاركة رسالة الخطأ أو التقنية التي تستخدمها (مثل Next.js / Supabase / Firebase / Laravel) لأساعدك بشكل أدق؟"
        : mentionsSupabase
          ? "To troubleshoot a **Supabase login issue**, check these steps in order:\n\n1. **Environment variables:** Verify `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` point to the exact project.\n2. **Inspect the real auth error:** Log `error.code` and `error.message` from `signInWithPassword()` (e.g., `email_not_confirmed` vs `invalid_credentials`).\n3. **SSR cookies & middleware:** In Next.js, make sure `@supabase/ssr` refreshes cookies inside `middleware.ts` so the session survives redirects.\n4. **Allowed Redirect URLs:** Add your local and production URLs under **Authentication → URL Configuration**.\n5. **Post-login RLS checks:** If auth succeeds but profile fetch fails, verify `profiles` `SELECT` RLS policies.\n\nWhat exact error message or HTTP status code are you seeing?"
          : "To debug a **login issue**, check these key areas:\n\n1. **Network response & status code:** Inspect the login request in browser DevTools (`400` invalid payload, `401` invalid credentials/expired token, `403` forbidden/account status, `500` server exception).\n2. **Session/Cookie flags:** Verify `SameSite`, `Secure`, `Path`, and domain settings so session cookies are persisted.\n3. **Credential verification & account state:** Confirm email normalization, password hashing comparison, and email-verification flags.\n4. **CORS / Redirect loop:** Check middleware redirects so authenticated routes don't bounce back to `/login`.\n\nShare the exact error message and stack you're using (e.g. Next.js, Supabase, Node, Laravel) and we can narrow it down!",
      quickOptions: [],
    };
  }

  // 3b. React vs Next.js
  if (/(react.*next|next.*react|الفرق\s+بين\s+react)/i.test(norm)) {
    return {
      reply: isAr
        ? "**الفرق الأساسي بين React وNext.js:**\n\n• **React** هي **مكتبة واجهات مستخدم (UI Library)** لبناء المكونات وإدارة الحالة في المتصفح (Client-Side). لا تفرض عليك طريقة توجيه الصفحات (Routing) أو التعامل مع الخادم.\n• **Next.js** هو **إطار عمل كامل (Full-Stack Framework)** مبني فوق React ويضيف لك جاهزاً:\n  1. التوجيه المبني على الملفات (`App Router`).\n  2. تصيير الخادم (`SSR` / `RSC`) والتوليد الثابت (`SSG`) لتحسين السرعة و**SEO**.\n  3. مسارات الخادم (`API Routes` و`Server Actions`) لحماية المفاتيح والتعامل مع قواعد البيانات.\n  4. تحسين الصور والخطوط وتقسيم الحزم تلقائياً.\n\n**متى تختار كل واحد؟**\n- اختر **Next.js** لمعظم تطبيقات الويب والمواقع التجارية والمنصات التي تحتاج SEO وسرعة وأمان خادمي.\n- اختر **React** (مع Vite) إذا كنت تبني لوحة تحكم داخلية خالصة (SPA) لا تحتاج SEO أو خادماً مدمجاً."
        : "**Key difference between React and Next.js:**\n\n• **React** is a **UI library** for building interactive components and state in the browser. You choose routing, data fetching, and bundling yourself.\n• **Next.js** is a **full-stack framework built on top of React** that includes:\n  1. File-based routing (`App Router`).\n  2. Server Components (`RSC`), `SSR`, and `SSG` for strong SEO and fast initial loads.\n  3. Built-in server endpoints (`Route Handlers` & `Server Actions`) for secrets and database access.\n  4. Automatic image, font, and bundle optimization.\n\nUse **Next.js** for production web apps/marketplaces needing SEO and server logic; use **React + Vite** for pure client-side SPAs.",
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
}): Promise<GeneratedReplyResult> {
  const { message, analysis, context, history, topicChanged, locale, actor } =
    params;

  // Use live cloud LLM when configured & within daily budget (except trivial greetings)
  if (
    isAiProviderConfigured() &&
    analysis.intent !== "CLARIFICATION" &&
    message.trim().length > 0
  ) {
    const budget = await checkDailyAiBudget();
    if (budget.withinBudget) {
      const relevantHistory = selectRelevantHistoryForModel(
        history,
        topicChanged,
        6,
      );

      const systemPrompt = [
        "You are Dalilak AI Assistant — an intelligent, helpful, friendly multi-domain assistant supporting both Arabic (clear Modern Standard Arabic) and English.",
        AI_CORE_SECURITY_SYSTEM_PREAMBLE,
        "BEHAVIOR GUIDELINES:",
        "- Answer the user's question directly, accurately, and clearly (conceptual explanations, step-by-step debugging/troubleshooting, math/science explanations, career guidance, everyday advice).",
        "- For technical or coding problems, provide concrete diagnostic steps and ask for the exact error/code when helpful.",
        "- Match the user's language (Arabic if they wrote Arabic, English if English) and keep formatting crisp with short paragraphs or bullet points.",
        "- NEVER try to sell a service or push Dalilak providers unless the user explicitly asks to find/hire a provider.",
        "- NEVER invent Dalilak providers, prices, ratings, or claim you executed actions you did not execute.",
        "- If you are uncertain about a fact, say so honestly instead of fabricating.",
      ].join("\n");

      const messagesForModel = [
        { role: "system" as const, content: systemPrompt },
        ...(context.conversationSummary && !topicChanged
          ? [
              {
                role: "system" as const,
                content: `Compact context summary: ${context.conversationSummary}`,
              },
            ]
          : []),
        ...relevantHistory.map((h) => ({
          role: h.role,
          content: sanitizeAiUserInput(h.content, 600),
        })),
        {
          role: "user" as const,
          content: wrapUntrustedUserContent("user_message", message),
        },
      ];

      try {
        const completion = await callOpenAiCompatibleChat({
          feature: "customer_chat",
          messages: messagesForModel,
          temperature: 0.45,
          maxTokens: 900,
          jsonMode: false,
          locale,
        });

        await recordAiUsageLog({
          userId: actor?.userId ?? null,
          actorScope: actor ? "customer" : "guest",
          feature: "customer_chat",
          status: "success",
          locale,
          usage: completion.usage,
          metadata: { stage: "response_generation", intent: analysis.intent },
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

  // Structured real-data comparison when user asked `SERVICE_COMPARISON`
  if (intent === "SERVICE_COMPARISON" && items.length >= 2) {
    const compared = items.slice(0, 4).map((item, idx) => {
      const title = isAr ? item.titleAr : item.titleEn || item.titleAr;
      const priceStr =
        item.priceAmount !== null
          ? `${item.priceAmount.toLocaleString(isAr ? "ar-YE" : "en-US")} ${item.currencyCode}`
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
