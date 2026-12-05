import "server-only";

import { z } from "zod";

import type {
  RecommendationEngineResult,
  RecommendationQueryCriteria,
} from "@/features/ai/recommendations/types";
import {
  extractMeaningfulSearchTokens,
  getSemanticStemVariants,
} from "@/features/ai/recommendations/scoring";
import { AiServiceError } from "@/lib/ai/client";
import { detectPromptInjection, sanitizeAiUserInput } from "@/lib/ai/security";
import type { AiActorScope, AiToolFunctionDefinition } from "@/lib/ai/types";
import type { Locale } from "@/types";
import {
  customerSearchSlotsSchema,
  type CustomerSearchSlots,
} from "./schemas";
import type { IsolatedServiceSearchOutput } from "./service-search";

/**
 * Canonical Backend Tool Registry for Dalilak AI Assistant (Section 8).
 *
 * Security & Separation of Concerns:
 * - The model NEVER generates SQL, NEVER guesses table names, and NEVER bypasses RLS.
 * - Every tool enforces:
 *   1. Strict Zod input validation + prompt/SQL injection rejection.
 *   2. Explicit authorization scope (`allowedScopes`), read-only guarantees, and confirmation policy.
 *   3. Per-turn call budget (`maxCallsPerTurn`) to prevent runaway loops or DB abuse.
 *   4. Structured, sanitized, public-only JSON outputs (private phones/emails are NEVER emitted).
 */
export const DALILAK_CUSTOMER_TOOL_NAMES = [
  "search_services",
  "search_providers",
  "get_service_details",
  "get_provider_profile",
  "compare_providers",
  "get_categories",
  "get_platform_help",
] as const;

export type DalilakCustomerToolName =
  (typeof DALILAK_CUSTOMER_TOOL_NAMES)[number];

export interface DalilakToolPolicy {
  name: DalilakCustomerToolName;
  description: string;
  allowedScopes: readonly AiActorScope[];
  mutatesData: false;
  requiresUserConfirmation: false;
  maxCallsPerTurn: number;
}

export const MAX_TOTAL_TOOL_CALLS_PER_TURN = 4;

export const DALILAK_AI_TOOL_POLICIES: Readonly<
  Record<DalilakCustomerToolName, DalilakToolPolicy>
> = {
  search_services: {
    name: "search_services",
    description:
      "Search real published services on Dalilak ranked by relevance, specialization, location, delivery mode, Bayesian rating, verification, real demand, budget, and availability.",
    allowedScopes: ["guest", "customer", "provider", "admin"],
    mutatesData: false,
    requiresUserConfirmation: false,
    maxCallsPerTurn: 2,
  },
  search_providers: {
    name: "search_providers",
    description:
      "Search real published provider profiles on Dalilak by query, specialty, or city (public fields only).",
    allowedScopes: ["guest", "customer", "provider", "admin"],
    mutatesData: false,
    requiresUserConfirmation: false,
    maxCallsPerTurn: 2,
  },
  get_service_details: {
    name: "get_service_details",
    description:
      "Retrieve sanitized public details for a single published service by UUID or slug.",
    allowedScopes: ["guest", "customer", "provider", "admin"],
    mutatesData: false,
    requiresUserConfirmation: false,
    maxCallsPerTurn: 2,
  },
  get_provider_profile: {
    name: "get_provider_profile",
    description:
      "Retrieve sanitized public profile details, skills, verification status, published services, and real review counts for a provider by slug.",
    allowedScopes: ["guest", "customer", "provider", "admin"],
    mutatesData: false,
    requiresUserConfirmation: false,
    maxCallsPerTurn: 2,
  },
  compare_providers: {
    name: "compare_providers",
    description:
      "Compare real published services/providers side-by-side on price, rating, review count, verification status, experience, and delivery fit.",
    allowedScopes: ["guest", "customer", "provider", "admin"],
    mutatesData: false,
    requiresUserConfirmation: false,
    maxCallsPerTurn: 1,
  },
  get_categories: {
    name: "get_categories",
    description:
      "List active Dalilak service categories and subcategories with Arabic/English labels and slugs.",
    allowedScopes: ["guest", "customer", "provider", "admin"],
    mutatesData: false,
    requiresUserConfirmation: false,
    maxCallsPerTurn: 1,
  },
  get_platform_help: {
    name: "get_platform_help",
    description:
      "Return official, accurate help instructions for using Dalilak (requesting services, registering as a provider, verification, reviews, account login, privacy).",
    allowedScopes: ["guest", "customer", "provider", "admin"],
    mutatesData: false,
    requiresUserConfirmation: false,
    maxCallsPerTurn: 2,
  },
};

/**
 * OpenAI-compatible Tool Definitions exposed ONLY to models whose capabilities
 * report `supportsToolCalling === true`.
 */
export const DALILAK_AI_TOOL_DEFINITIONS: readonly AiToolFunctionDefinition[] = [
  {
    type: "function",
    function: {
      name: "search_services",
      description: DALILAK_AI_TOOL_POLICIES.search_services.description,
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            maxLength: 200,
            description:
              "Concise description of the service or specialist requested (e.g., 'مدرس رياضيات للثانوية', 'تطوير موقع Next.js', 'كهربائي في تعز', 'مصمم شعارات').",
          },
          categorySlug: {
            type: "string",
            description:
              "Optional verified Dalilak category slug from the active catalog (e.g. 'educational-services', 'technical-services', 'creative-services', 'professional-services', 'academic-services').",
          },
          subcategorySlug: {
            type: "string",
            description:
              "Optional verified Dalilak subcategory slug from the active catalog.",
          },
          subjectOrSpecialty: {
            type: "string",
            description:
              "Optional specific subject, academic stage, or tech stack stated by the user (e.g., 'رياضيات للثانوية', 'Next.js', 'Flutter'). Leave omitted for broad requests.",
          },
          keywords: {
            type: "array",
            items: { type: "string" },
            maxItems: 8,
            description:
              "Optional 2-5 semantic search keywords in Arabic/English matching marketplace service titles/specialties (especially helpful for dialectal or English queries against an Arabic-primary catalog).",
          },
          deliveryType: {
            type: "string",
            enum: ["in_person", "remote", "both"],
            description:
              "Preferred delivery mode: 'in_person', 'remote', or 'both'.",
          },
          city: {
            type: "string",
            description:
              "Yemeni governorate/city name when in-person or requested (e.g., 'صنعاء', 'تعز', 'عدن', 'إب'). Omit for remote.",
          },
          maxBudget: {
            type: "number",
            minimum: 0,
            description: "Optional maximum budget amount if stated by the user.",
          },
          currencyCode: {
            type: "string",
            enum: ["YER", "USD", "SAR"],
          },
          locale: { type: "string", enum: ["ar", "en"] },
          limit: { type: "integer", minimum: 1, maximum: 12 },
        },
        required: ["query", "locale"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_providers",
      description: DALILAK_AI_TOOL_POLICIES.search_providers.description,
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", maxLength: 160 },
          city: { type: "string", maxLength: 80 },
          verifiedOnly: { type: "boolean" },
          limit: { type: "integer", minimum: 1, maximum: 12 },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_service_details",
      description: DALILAK_AI_TOOL_POLICIES.get_service_details.description,
      parameters: {
        type: "object",
        properties: {
          serviceIdOrSlug: { type: "string", minLength: 2, maxLength: 140 },
        },
        required: ["serviceIdOrSlug"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_provider_profile",
      description: DALILAK_AI_TOOL_POLICIES.get_provider_profile.description,
      parameters: {
        type: "object",
        properties: {
          slug: { type: "string", minLength: 2, maxLength: 140 },
        },
        required: ["slug"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "compare_providers",
      description: DALILAK_AI_TOOL_POLICIES.compare_providers.description,
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            maxLength: 200,
            description:
              "Service or specialty to compare providers for (e.g., 'تطوير مواقع', 'مدرس رياضيات').",
          },
          categorySlug: { type: "string" },
          subcategorySlug: { type: "string" },
          subjectOrSpecialty: { type: "string" },
          keywords: {
            type: "array",
            items: { type: "string" },
            maxItems: 8,
          },
          deliveryType: { type: "string", enum: ["in_person", "remote", "both"] },
          city: { type: "string" },
          maxBudget: { type: "number", minimum: 0 },
          currencyCode: { type: "string", enum: ["YER", "USD", "SAR"] },
          focus: { type: "string", enum: ["price", "rating", "verified", "overall"] },
          locale: { type: "string", enum: ["ar", "en"] },
          limit: { type: "integer", minimum: 2, maximum: 6 },
        },
        required: ["query", "locale"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_categories",
      description: DALILAK_AI_TOOL_POLICIES.get_categories.description,
      parameters: {
        type: "object",
        properties: {
          locale: { type: "string", enum: ["ar", "en"] },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_platform_help",
      description: DALILAK_AI_TOOL_POLICIES.get_platform_help.description,
      parameters: {
        type: "object",
        properties: {
          topic: {
            type: "string",
            enum: [
              "how_to_request_service",
              "become_provider",
              "verification",
              "reviews_ratings",
              "account_login",
              "pricing_payment",
              "privacy_ai",
              "general",
            ],
          },
          locale: { type: "string", enum: ["ar", "en"] },
        },
        required: ["topic", "locale"],
      },
    },
  },
];

// ---------------------------------------------------------------------------
// Strict Zod Input Schemas (one per tool)
// ---------------------------------------------------------------------------

const safeIdentifierString = z
  .string()
  .trim()
  .min(2)
  .max(140)
  .regex(/^[a-zA-Z0-9_-]+$/, "Identifier must be a safe slug or UUID.");

const flatServiceToolArgsSchema = z.object({
  query: z.string().trim().max(240).optional().default(""),
  categorySlug: z.string().trim().max(120).nullish().transform((v) => v || null),
  subcategorySlug: z.string().trim().max(120).nullish().transform((v) => v || null),
  subjectOrSpecialty: z.string().trim().max(160).nullish().transform((v) => v || null),
  keywords: z.array(z.string().trim().min(1).max(60)).max(12).optional(),
  deliveryType: z
    .enum(["in_person", "remote", "both"])
    .nullish()
    .transform((v) => v ?? null),
  city: z.string().trim().max(80).nullish().transform((v) => v || null),
  area: z.string().trim().max(100).nullish().transform((v) => v || null),
  maxBudget: z
    .number()
    .min(0)
    .max(999_999_999)
    .nullish()
    .transform((v) => (typeof v === "number" && Number.isFinite(v) ? v : null)),
  currencyCode: z
    .enum(["YER", "USD", "SAR"])
    .nullish()
    .transform((v) => v ?? null),
});

export const searchServicesToolInputSchema = z.union([
  z.object({
    slots: customerSearchSlotsSchema,
    locale: z.enum(["ar", "en"]).default("ar"),
    limit: z.number().int().min(1).max(12).default(8),
  }),
  flatServiceToolArgsSchema.extend({
    locale: z.enum(["ar", "en"]).default("ar"),
    limit: z.number().int().min(1).max(12).default(8),
  }),
]);

export const searchProvidersToolInputSchema = z.object({
  query: z.string().trim().max(160).nullish().transform((v) => v ?? ""),
  city: z.string().trim().max(80).nullish().transform((v) => v || null),
  verifiedOnly: z.boolean().nullish().transform((v) => v === true),
  limit: z.number().int().min(1).max(12).default(6),
});

export const getServiceDetailsToolInputSchema = z.object({
  serviceIdOrSlug: safeIdentifierString,
});

export const getProviderProfileToolInputSchema = z.object({
  slug: safeIdentifierString,
});

export const compareProvidersToolInputSchema = z.union([
  z.object({
    slots: customerSearchSlotsSchema,
    focus: z.enum(["price", "rating", "verified", "overall"]).default("overall"),
    locale: z.enum(["ar", "en"]).default("ar"),
    limit: z.number().int().min(2).max(6).default(4),
  }),
  flatServiceToolArgsSchema.extend({
    focus: z.enum(["price", "rating", "verified", "overall"]).default("overall"),
    locale: z.enum(["ar", "en"]).default("ar"),
    limit: z.number().int().min(2).max(6).default(4),
  }),
]);

export const getCategoriesToolInputSchema = z.object({
  locale: z.enum(["ar", "en"]).default("ar"),
});

export const PLATFORM_HELP_TOPICS = [
  "how_to_request_service",
  "become_provider",
  "verification",
  "reviews_ratings",
  "account_login",
  "pricing_payment",
  "privacy_ai",
  "general",
] as const;

export type PlatformHelpTopic = (typeof PLATFORM_HELP_TOPICS)[number];

export const getPlatformHelpToolInputSchema = z.object({
  topic: z.enum(PLATFORM_HELP_TOPICS).default("general"),
  locale: z.enum(["ar", "en"]).default("ar"),
});

// ---------------------------------------------------------------------------
// Structured Tool Output Types & Execution Envelope
// ---------------------------------------------------------------------------

export interface ToolExecutionError {
  code:
    | "TOOL_UNAUTHORIZED"
    | "TOOL_INVALID_INPUT"
    | "TOOL_RATE_LIMITED"
    | "TOOL_INJECTION_BLOCKED"
    | "TOOL_NOT_FOUND"
    | "TOOL_DATABASE_ERROR"
    | "TOOL_EXECUTION_FAILED";
  message: string;
}

export interface ToolExecutionResult<TData = unknown> {
  ok: boolean;
  toolName: DalilakCustomerToolName;
  latencyMs: number;
  data: TData | null;
  error: ToolExecutionError | null;
}

export interface AiToolTurnBudget {
  totalCalls: number;
  callsByTool: Partial<Record<DalilakCustomerToolName, number>>;
  executedTools: DalilakCustomerToolName[];
}

export function createAiToolTurnBudget(): AiToolTurnBudget {
  return {
    totalCalls: 0,
    callsByTool: {},
    executedTools: [],
  };
}

export interface PlatformHelpOutput {
  topic: PlatformHelpTopic;
  title: string;
  answer: string;
  relatedRoutes: string[];
}

/**
 * Pure, grounded Dalilak platform support knowledge resolver (`get_platform_help`).
 * Strictly reflects real Dalilak routes and implemented features — zero fabricated policies.
 */
export function resolveDalilakPlatformHelp(
  topic: PlatformHelpTopic,
  locale: Locale,
): PlatformHelpOutput {
  const isAr = locale === "ar";
  const prefix = isAr ? "/ar" : "/en";

  switch (topic) {
    case "how_to_request_service":
      return {
        topic,
        title: isAr ? "كيفية طلب خدمة في منصة دليلك" : "How to request a service on Dalilak",
        answer: isAr
          ? "**خطوات طلب خدمة في منصة دليلك:**\n\n1. **ابحث عن الخدمة المناسبة** من صفحة [الخدمات](/ar/services) أو [البحث الذكي](/ar/search) أو عبر هذا المساعد.\n2. **افتح صفحة الخدمة أو ملف مقدم الخدمة** لمراجعة الوصف والسعر وطريقة التقديم (حضوري/عن بُعد) والتقييمات الحقيقية وحالة التوثيق.\n3. **اضغط «طلب الخدمة»** (يتطلب تسجيل الدخول بحسابك)، ثم اكتب تفاصيل احتياجك بوضوح وأرسل الطلب.\n4. **تابع حالة الطلب** من لوحة العميل (`/ar/customer/requests`) حتى يقبله مقدم الخدمة أو يرد عليك."
          : "**How to request a service on Dalilak:**\n\n1. **Find a matching service** via Services (`/en/services`), Search (`/en/search`), or this assistant.\n2. **Review the service & provider profile** (pricing, delivery mode, real reviews, and verification status).\n3. **Click Request Service** (sign in required), enter your project/need details, and submit.\n4. **Track request status** from your Customer Dashboard (`/en/customer/requests`).",
        relatedRoutes: [`${prefix}/services`, `${prefix}/search`, `${prefix}/customer/requests`],
      };

    case "become_provider":
      return {
        topic,
        title: isAr ? "التسجيل والعمل كمقدم خدمة في دليلك" : "Becoming a service provider on Dalilak",
        answer: isAr
          ? "**كيف تصبح مقدم خدمة في منصة دليلك:**\n\n1. **أنشئ حساباً أو سجّل الدخول** عبر صفحة [التسجيل](/ar/register).\n2. **انتقل إلى مساحة مقدم الخدمة** (`/ar/workspace`) وأكمل ملفك المهني (التخصص، النبذة، المهارات، المدينة، وطريقة التقديم).\n3. **أضف خدماتك** من (`/ar/provider/services/new`) — ويمكنك الاستفادة من **مساعد مقدم الخدمة الذكي** لصياغة عنوان ووصف احترافيين والتحقق من التصنيف.\n4. **ارفع نماذج أعمالك ومؤهلاتك** لزيادة اكتمال الملف وثقة العملاء، ثم انشر ملفك ليظهر في نتائج البحث."
          : "**How to join Dalilak as a service provider:**\n\n1. **Create an account or sign in** at `/en/register`.\n2. **Open Provider Workspace** (`/en/workspace`) and complete your profile (specialty, bio, skills, city, delivery preference).\n3. **Publish your services** at `/en/provider/services/new` (you can use the built-in AI Provider Assistant to draft and refine descriptions).\n4. **Add portfolio items & qualifications** to strengthen your profile and appear in marketplace search.",
        relatedRoutes: [`${prefix}/register`, `${prefix}/workspace`, `${prefix}/provider/services/new`],
      };

    case "verification":
      return {
        topic,
        title: isAr ? "التوثيق والفرق بينه وبين التقييمات" : "Provider verification vs. ratings",
        answer: isAr
          ? "**التوثيق في دليلك:**\n\n• **شارة «موثّق» (Verified):** تعني أن إدارة منصة دليلك راجعت بيانات ومؤهلات مقدم الخدمة واعتمدت توثيق حسابه.\n• **التقييمات (Ratings):** تعكس آراء العملاء الفعليين الذين طلبوا الخدمة وأكملوها، مع عرض عدد التقييمات الحقيقي بوضوح.\n• **مهم:** دليلك يفصل دائماً بين التوثيق والتقييم — فقد يكون مقدم الخدمة موثّقاً بدون تقييمات بعد (حساب جديد)، أو ذا تقييم مرتفع وغير موثّق بعد."
          : "**Verification on Dalilak:**\n\n• **Verified badge:** Indicates Dalilak administrators have reviewed and verified the provider's credentials.\n• **Ratings & Reviews:** Reflect genuine completed customer requests, always shown with real review counts.\n• **Important:** Verification and ratings are strictly separate signals and are never mixed.",
        relatedRoutes: [`${prefix}/providers`, `${prefix}/workspace/profile`],
      };

    case "reviews_ratings":
      return {
        topic,
        title: isAr ? "نظام التقييمات والمراجعات في دليلك" : "Reviews & ratings on Dalilak",
        answer: isAr
          ? "تعتمد التقييمات في منصة دليلك على **الطلبات الفعلية المكتملة فقط**؛ لا توجد تقييمات وهمية أو مدفوعة، ويستخدم محرك التوصيات متوسطاً إحصائياً متوازناً (Bayesian Smoothing) حتى لا يتفوّق تقييم واحد بـ 5 نجوم تلقائياً على مقدم خدمة لديه عدد كبير من التقييمات الممتازة."
          : "Reviews on Dalilak are tied strictly to real completed service requests. Our recommendation engine uses Bayesian smoothing so a single 5-star review does not unfairly outrank a provider with many strong reviews.",
        relatedRoutes: [`${prefix}/services`, `${prefix}/customer/requests`],
      };

    case "account_login":
      return {
        topic,
        title: isAr ? "مساعدة تسجيل الدخول وحسابك في دليلك" : "Dalilak account & login support",
        answer: isAr
          ? "**لحل مشكلة تسجيل الدخول إلى حسابك في دليلك:**\n\n1. هل تظهر لك رسالة خطأ محددة أم أن الصفحة لا تستجيب؟\n2. تأكد من كتابة البريد الإلكتروني وكلمة المرور بشكل صحيح دون مسافات زائدة.\n3. إذا نسيت كلمة المرور، استخدم رابط **استعادة كلمة المرور** (`/ar/forgot-password`) وتفقد مجلد البريد غير المرغوب فيه (**Spam**) لرمز التحقق.\n4. إذا كان حسابك جديداً، تأكد من إتمام التحقق من البريد الإلكتروني أولاً، وجرّب نافذة التصفح الخفي إذا استمر الخطأ."
          : "**To troubleshoot signing in to your Dalilak account:**\n\n1. Do you see a specific error message, or does the login form not respond?\n2. Double-check your email & password (watch for spaces or keyboard layout).\n3. Use **Forgot Password** (`/en/forgot-password`) if needed and check your Spam folder for the verification code.\n4. Confirm your email address for new accounts, or try an incognito window to rule out stale cookies.",
        relatedRoutes: [`${prefix}/login`, `${prefix}/forgot-password`, `${prefix}/register`],
      };

    case "pricing_payment":
      return {
        topic,
        title: isAr ? "الأسعار وطرق الدفع في دليلك" : "Pricing & payment methods on Dalilak",
        answer: isAr
          ? "يحدد كل مقدم خدمة سعر خدمته بشفافية في صفحتها (سعر ثابت، بالساعة، أو حسب الاتفاق بعملات مثل `YER` أو `USD` أو `SAR`)، كما يعرض طرق الدفع المعتمدة لديه في ملفه. لا يختلق المساعد الذكي أي أسعار غير مذكورة في قاعدة بيانات المنصة."
          : "Each provider sets transparent pricing on their service listing (fixed, hourly, or custom quote in `YER`, `USD`, or `SAR`) and lists their accepted payment methods in their profile. The assistant never invents prices absent from the database.",
        relatedRoutes: [`${prefix}/services`, `${prefix}/provider/payment-methods`],
      };

    case "privacy_ai":
      return {
        topic,
        title: isAr ? "الخصوصية وكيفية عمل مساعد دليلك الذكي" : "Privacy & how Dalilak AI works",
        answer: isAr
          ? "يعمل مساعد دليلك الذكي بشكل آمن ومحترم للخصوصية: لا يتم تخزين محادثاتك في قاعدة بيانات المنصة، ولا يُكشف أي بريد أو رقم هاتف خاص لأي نموذج خارجي، وجميع ترشيحات الخدمات تأتي حصرياً من الخدمات المنشورة فعلياً في دليلك."
          : "Dalilak AI is privacy-first: chat transcripts are not stored in the database, private contact details are never exposed to external models, and all recommendations are strictly grounded in published Dalilak services.",
        relatedRoutes: [`${prefix}/assistant`],
      };

    case "general":
    default:
      return {
        topic: "general",
        title: isAr ? "عن منصة دليلك | Dalilak" : "About Dalilak Platform",
        answer: isAr
          ? "**منصة دليلك | Dalilak** تربط العملاء بأفضل مقدمي الخدمات الموثّقين في مجالات التعليم والتدريس، البرمجة والتقنية، التصميم والإبداع، الخدمات المهنية، والخدمات الأكاديمية — حضورياً في المحافظات اليمنية أو عن بُعد.\n\nيمكنك عبر المنصة:\n• استعراض [التصنيفات](/ar/categories) و[الخدمات](/ar/services) و[مقدمي الخدمات](/ar/providers).\n• استخدام هذا المساعد للأسئلة العامة أو حل المشكلات أو البحث الذكي والمقارنة بين الخيارات الحقيقية.\n• التسجيل كعميل لطلب الخدمات أو كمقدم خدمة لعرض مهاراتك."
          : "**Dalilak** connects customers with real service providers across education, tech/programming, creative design, professional, and academic fields — both in-person and remotely.\n\nYou can browse Categories (`/en/categories`), Services (`/en/services`), Providers (`/en/providers`), or use this assistant for general questions, troubleshooting, and smart service matching.",
        relatedRoutes: [`${prefix}/categories`, `${prefix}/services`, `${prefix}/providers`, `${prefix}/assistant`],
      };
  }
}

export interface ProviderSummaryToolItem {
  id: string;
  slug: string;
  displayName: string;
  headlineAr: string | null;
  headlineEn: string | null;
  primarySpecialization: string | null;
  skills: readonly string[];
  yearsOfExperience: number;
  city: string | null;
  area: string | null;
  deliveryPreference: string;
  isVerified: boolean;
  isAvailable: boolean;
  rating: number | null;
  reviewCount: number;
  publishedServicesCount: number;
}

export interface SearchServicesToolOutput extends IsolatedServiceSearchOutput {
  slotsUsed: CustomerSearchSlots;
}

export interface CompareProvidersToolOutput {
  focus: "price" | "rating" | "verified" | "overall";
  matchStatus: RecommendationEngineResult["matchStatus"];
  searchId: string;
  criteriaFingerprint: string;
  criteriaUsed: RecommendationQueryCriteria;
  recommendations: RecommendationEngineResult;
  slotsUsed: CustomerSearchSlots;
  comparisonRows: Array<{
    providerName: string;
    providerSlug: string;
    serviceId: string;
    serviceTitle: string;
    priceAmount: number | null;
    currencyCode: string;
    pricingModel: string;
    deliveryType: string;
    city: string | null;
    averageRating: number | null;
    reviewCount: number;
    isVerified: boolean;
    yearsOfExperience: number;
    matchTier: "exact" | "near";
    differences: string[];
  }>;
}

type FlatServiceToolArgs = z.infer<typeof flatServiceToolArgsSchema>;

async function resolveToolSearchSlots(params: {
  parsed:
    | { slots: CustomerSearchSlots; locale: Locale }
    | (FlatServiceToolArgs & { locale: Locale });
}): Promise<CustomerSearchSlots> {
  if ("slots" in params.parsed) {
    return params.parsed.slots;
  }
  const flat = params.parsed;
  const { getActiveCategoriesWithSubcategories } = await import(
    "@/features/categories/queries"
  );
  const categories = await getActiveCategoriesWithSubcategories();
  const activeCategories = categories.filter((c) => c.isActive);

  // Verify categorySlug and subcategorySlug strictly against the live catalog (never invent unrequested narrowing!)
  let verifiedCategorySlug: string | null = null;
  let verifiedSubcategorySlug: string | null = null;

  if (flat.subcategorySlug) {
    for (const cat of activeCategories) {
      const sub = cat.subcategories.find(
        (s) => s.isActive && s.slug === flat.subcategorySlug,
      );
      if (sub) {
        verifiedSubcategorySlug = sub.slug;
        verifiedCategorySlug = cat.slug;
        break;
      }
    }
  }
  if (!verifiedCategorySlug && flat.categorySlug) {
    const cat = activeCategories.find((c) => c.slug === flat.categorySlug);
    if (cat) {
      verifiedCategorySlug = cat.slug;
    }
  }

  const cleanNeed = sanitizeAiUserInput(flat.query ?? "", 240) || null;
  const cleanSubject = flat.subjectOrSpecialty
    ? sanitizeAiUserInput(flat.subjectOrSpecialty, 160) || null
    : null;
  const cleanCity =
    flat.deliveryType === "remote" || !flat.city
      ? null
      : sanitizeAiUserInput(flat.city, 80) || null;
  const cleanArea =
    flat.deliveryType === "remote" || !flat.area
      ? null
      : sanitizeAiUserInput(flat.area, 100) || null;

  const mergedKeywords = Array.from(
    new Set(
      [
        ...(flat.keywords ?? []).map((k) => sanitizeAiUserInput(k, 60)),
        ...extractMeaningfulSearchTokens(
          [cleanNeed, cleanSubject].filter(Boolean).join(" "),
        ),
      ]
        .map((k) => k.trim())
        .filter(Boolean),
    ),
  ).slice(0, 12);

  return {
    needSummary: cleanNeed ?? cleanSubject,
    categorySlug: verifiedCategorySlug,
    subcategorySlug: verifiedSubcategorySlug,
    subjectOrSpecialty: cleanSubject,
    keywords: mergedKeywords,
    deliveryType: flat.deliveryType ?? null,
    city: cleanCity,
    area: cleanArea,
    maxBudget: flat.maxBudget ?? null,
    currencyCode:
      flat.maxBudget !== null && flat.maxBudget !== undefined
        ? (flat.currencyCode ?? "YER")
        : null,
    additionalNotes: null,
    requiresPhysicalLocation: flat.deliveryType === "in_person",
    needsSubjectDetail: false,
  };
}

/**
 * Central Server-Enforced Backend Tool Executor (Section 8, 10, 11).
 * Validates caller scope, per-turn budgets, input schemas, and injection safety
 * before invoking any real Dalilak backend query service.
 */
export async function executeCustomerAiTool<TResult = unknown>(params: {
  toolName: DalilakCustomerToolName;
  rawInput: unknown;
  actorScope: AiActorScope;
  budget: AiToolTurnBudget;
}): Promise<ToolExecutionResult<TResult>> {
  const { toolName, rawInput, actorScope, budget } = params;
  const startedAt = Date.now();
  const policy = DALILAK_AI_TOOL_POLICIES[toolName];

  // 1. Authorization scope check
  if (!policy.allowedScopes.includes(actorScope)) {
    return {
      ok: false,
      toolName,
      latencyMs: Math.max(1, Date.now() - startedAt),
      data: null,
      error: {
        code: "TOOL_UNAUTHORIZED",
        message: `Scope '${actorScope}' is not authorized to invoke '${toolName}'.`,
      },
    };
  }

  // 2. Per-turn total and per-tool call budget checks
  const toolCount = budget.callsByTool[toolName] ?? 0;
  if (
    budget.totalCalls >= MAX_TOTAL_TOOL_CALLS_PER_TURN ||
    toolCount >= policy.maxCallsPerTurn
  ) {
    return {
      ok: false,
      toolName,
      latencyMs: Math.max(1, Date.now() - startedAt),
      data: null,
      error: {
        code: "TOOL_RATE_LIMITED",
        message: `Tool execution limit reached for '${toolName}' in this turn.`,
      },
    };
  }

  // 3. Injection guard across serialized string inputs
  try {
    const serialized = JSON.stringify(rawInput ?? {});
    if (detectPromptInjection(serialized).flagged) {
      return {
        ok: false,
        toolName,
        latencyMs: Math.max(1, Date.now() - startedAt),
        data: null,
        error: {
          code: "TOOL_INJECTION_BLOCKED",
          message: "Suspicious instruction or SQL pattern rejected in tool arguments.",
        },
      };
    }
  } catch {
    return {
      ok: false,
      toolName,
      latencyMs: Math.max(1, Date.now() - startedAt),
      data: null,
      error: {
        code: "TOOL_INVALID_INPUT",
        message: "Tool input must be JSON-serializable.",
      },
    };
  }

  budget.totalCalls += 1;
  budget.callsByTool[toolName] = toolCount + 1;
  if (!budget.executedTools.includes(toolName)) {
    budget.executedTools.push(toolName);
  }

  try {
    switch (toolName) {
      case "search_services": {
        const parsed = searchServicesToolInputSchema.safeParse(rawInput);
        if (!parsed.success) {
          return {
            ok: false,
            toolName,
            latencyMs: Math.max(1, Date.now() - startedAt),
            data: null,
            error: {
              code: "TOOL_INVALID_INPUT",
              message: "Invalid search_services arguments.",
            },
          };
        }
        const resolvedSlots = await resolveToolSearchSlots({
          parsed: parsed.data,
        });
        const { executeIsolatedServiceSearch } = await import("./service-search");
        const result: IsolatedServiceSearchOutput =
          await executeIsolatedServiceSearch({
            slots: resolvedSlots,
            locale: parsed.data.locale,
            limit: parsed.data.limit,
            useAuthenticatedClient: actorScope !== "guest",
          });
        const output: SearchServicesToolOutput = {
          ...result,
          slotsUsed: resolvedSlots,
        };
        return {
          ok: true,
          toolName,
          latencyMs: Math.max(1, Date.now() - startedAt),
          data: output as TResult,
          error: null,
        };
      }

      case "search_providers": {
        const parsed = searchProvidersToolInputSchema.safeParse(rawInput);
        if (!parsed.success) {
          return {
            ok: false,
            toolName,
            latencyMs: Math.max(1, Date.now() - startedAt),
            data: null,
            error: {
              code: "TOOL_INVALID_INPUT",
              message: "Invalid search_providers arguments.",
            },
          };
        }
        const cleanQuery = sanitizeAiUserInput(parsed.data.query, 160);
        const cleanCity = parsed.data.city
          ? sanitizeAiUserInput(parsed.data.city, 80)
          : undefined;
        const {
          isIsolatedTestCatalogEnabled,
          queryIsolatedProvidersFixture,
        } = await import("@/features/ai/testing/isolated-catalog-fixture");
        if (isIsolatedTestCatalogEnabled()) {
          const providers = queryIsolatedProvidersFixture({
            query: cleanQuery,
            city: cleanCity ?? null,
            verifiedOnly: parsed.data.verifiedOnly,
            limit: parsed.data.limit,
          });
          return {
            ok: true,
            toolName,
            latencyMs: Math.max(1, Date.now() - startedAt),
            data: {
              totalCount: providers.length,
              providers,
            } as TResult,
            error: null,
          };
        }
        const { isSupabaseConfigured } = await import("@/lib/env");
        if (!isSupabaseConfigured()) {
          return {
            ok: false,
            toolName,
            latencyMs: Math.max(1, Date.now() - startedAt),
            data: null,
            error: {
              code: "TOOL_DATABASE_ERROR",
              message: "Marketplace database connection is not configured.",
            },
          };
        }
        const { executeMarketplaceSearch } = await import(
          "@/features/search/queries"
        );

        const queryTerms = [cleanQuery];
        for (const tok of extractMeaningfulSearchTokens(cleanQuery).slice(0, 3)) {
          queryTerms.push(tok);
          for (const stem of getSemanticStemVariants(tok)) {
            if (stem.length >= 3 && !queryTerms.includes(stem)) {
              queryTerms.push(stem);
            }
          }
        }
        const uniqueTerms = Array.from(new Set(queryTerms)).slice(0, 4);

        const searchRuns = await Promise.all(
          (uniqueTerms.length > 0 ? uniqueTerms : [""]).map((qTerm) =>
            executeMarketplaceSearch(
              {
                query: qTerm,
                scope: "all",
                city: cleanCity,
                page: 1,
                pageSize: Math.min(16, Math.max(parsed.data.limit * 2, 10)),
              },
              {
                allowEmptyCriteria: true,
                useAuthenticatedClient: actorScope !== "guest",
              },
            ),
          ),
        );

        if (searchRuns.length > 0 && searchRuns.every((r) => Boolean(r.error))) {
          return {
            ok: false,
            toolName,
            latencyMs: Math.max(1, Date.now() - startedAt),
            data: null,
            error: {
              code: "TOOL_DATABASE_ERROR",
              message: "Marketplace provider search failed due to a database error.",
            },
          };
        }

        const providerMap = new Map<string, ProviderSummaryToolItem>();
        for (const run of searchRuns) {
          for (const p of run.providers) {
            if (parsed.data.verifiedOnly && p.verificationStatus !== "verified") {
              continue;
            }
            if (!providerMap.has(p.id)) {
              providerMap.set(p.id, {
                id: p.id,
                slug: p.slug,
                displayName: p.displayName,
                headlineAr: p.headlineAr,
                headlineEn: p.headlineEn,
                primarySpecialization: p.primarySpecialization,
                skills: p.skills,
                yearsOfExperience: p.yearsOfExperience,
                city: p.city,
                area: p.area,
                deliveryPreference: p.deliveryPreference,
                isVerified: p.verificationStatus === "verified",
                isAvailable: p.isAvailable,
                rating: p.averageRating ?? null,
                reviewCount: p.reviewCount ?? 0,
                publishedServicesCount: p.publishedServicesCount,
              });
            }
          }
        }

        const providers = Array.from(providerMap.values()).slice(
          0,
          parsed.data.limit,
        );

        return {
          ok: true,
          toolName,
          latencyMs: Math.max(1, Date.now() - startedAt),
          data: {
            totalCount: providers.length,
            providers,
          } as TResult,
          error: null,
        };
      }

      case "get_service_details": {
        const parsed = getServiceDetailsToolInputSchema.safeParse(rawInput);
        if (!parsed.success) {
          return {
            ok: false,
            toolName,
            latencyMs: Math.max(1, Date.now() - startedAt),
            data: null,
            error: {
              code: "TOOL_INVALID_INPUT",
              message: "Invalid serviceIdOrSlug format.",
            },
          };
        }
        const {
          ISOLATED_SYNTHETIC_CANDIDATES,
          isIsolatedTestCatalogEnabled,
        } = await import("@/features/ai/testing/isolated-catalog-fixture");
        if (isIsolatedTestCatalogEnabled()) {
          const found = ISOLATED_SYNTHETIC_CANDIDATES.find(
            (c) =>
              c.serviceId === parsed.data.serviceIdOrSlug ||
              c.serviceSlug === parsed.data.serviceIdOrSlug,
          );
          if (!found) {
            return {
              ok: false,
              toolName,
              latencyMs: Math.max(1, Date.now() - startedAt),
              data: null,
              error: {
                code: "TOOL_NOT_FOUND",
                message: "Published service not found.",
              },
            };
          }
          return {
            ok: true,
            toolName,
            latencyMs: Math.max(1, Date.now() - startedAt),
            data: {
              id: found.serviceId,
              slug: found.serviceSlug,
              titleAr: found.titleAr,
              titleEn: found.titleEn,
              descriptionAr: found.descriptionAr,
              descriptionEn: found.descriptionEn,
              pricingModel: found.pricingModel,
              priceAmount: found.priceAmount,
              currencyCode: found.currencyCode,
              pricingUnit: found.pricingUnit,
              deliveryType: found.deliveryType,
              city: found.city,
              area: found.area,
              categorySlug: found.categorySlug,
              subcategorySlug: found.subcategorySlug,
              providerDisplayName: found.provider.displayName,
              providerSlug: found.provider.slug,
              providerVerified: found.provider.isVerified,
              providerRating: found.averageRating,
              providerReviewCount: found.reviewCount,
            } as TResult,
            error: null,
          };
        }
        const { getPublicServiceDetailById } = await import(
          "@/features/services/queries"
        );
        const detail = await getPublicServiceDetailById(
          parsed.data.serviceIdOrSlug,
        );
        if (!detail || detail.service.status !== "published") {
          return {
            ok: false,
            toolName,
            latencyMs: Math.max(1, Date.now() - startedAt),
            data: null,
            error: {
              code: "TOOL_NOT_FOUND",
              message: "Published service not found.",
            },
          };
        }
        // Strictly sanitize — never leak private contactPhone/contactEmail/userId to LLM!
        return {
          ok: true,
          toolName,
          latencyMs: Math.max(1, Date.now() - startedAt),
          data: {
            id: detail.service.id,
            slug: detail.service.slug,
            titleAr: detail.service.titleAr,
            titleEn: detail.service.titleEn,
            descriptionAr: detail.service.descriptionAr,
            descriptionEn: detail.service.descriptionEn,
            pricingModel: detail.service.pricingModel,
            priceAmount: detail.service.priceAmount,
            currencyCode: detail.service.currencyCode,
            pricingUnit: detail.service.pricingUnit,
            deliveryType: detail.service.deliveryType,
            city: detail.service.city,
            area: detail.service.area,
            categorySlug: detail.service.category?.slug ?? null,
            subcategorySlug: detail.service.subcategory?.slug ?? null,
            providerDisplayName: detail.service.provider.displayName,
            providerSlug: detail.service.provider.slug,
            providerVerified: detail.service.provider.isVerified,
            providerRating: detail.providerRating,
            providerReviewCount: detail.providerReviewCount,
          } as TResult,
          error: null,
        };
      }

      case "get_provider_profile": {
        const parsed = getProviderProfileToolInputSchema.safeParse(rawInput);
        if (!parsed.success) {
          return {
            ok: false,
            toolName,
            latencyMs: Math.max(1, Date.now() - startedAt),
            data: null,
            error: {
              code: "TOOL_INVALID_INPUT",
              message: "Invalid provider slug format.",
            },
          };
        }
        const {
          ISOLATED_SYNTHETIC_CANDIDATES,
          isIsolatedTestCatalogEnabled,
        } = await import("@/features/ai/testing/isolated-catalog-fixture");
        if (isIsolatedTestCatalogEnabled()) {
          const owned = ISOLATED_SYNTHETIC_CANDIDATES.filter(
            (c) => c.provider.slug === parsed.data.slug,
          );
          if (owned.length === 0) {
            return {
              ok: false,
              toolName,
              latencyMs: Math.max(1, Date.now() - startedAt),
              data: null,
              error: {
                code: "TOOL_NOT_FOUND",
                message: "Published provider profile not found.",
              },
            };
          }
          const p = owned[0]!.provider;
          return {
            ok: true,
            toolName,
            latencyMs: Math.max(1, Date.now() - startedAt),
            data: {
              id: p.id,
              slug: p.slug,
              displayName: p.displayName,
              headlineAr: p.headlineAr,
              headlineEn: p.headlineEn,
              bioAr: p.bioAr,
              bioEn: p.bioEn,
              primarySpecialization: p.primarySpecialization,
              skills: p.skills,
              yearsOfExperience: p.yearsOfExperience,
              city: p.city,
              area: p.area,
              deliveryPreference: p.deliveryPreference,
              isVerified: p.isVerified,
              isAvailable: p.isAvailable,
              rating: owned[0]!.averageRating,
              reviewCount: owned[0]!.reviewCount,
              qualificationsCount: owned[0]!.demand.qualificationsCount,
              portfolioCount: owned[0]!.demand.portfolioCount,
              publishedServices: owned.map((s) => ({
                id: s.serviceId,
                slug: s.serviceSlug,
                titleAr: s.titleAr,
                titleEn: s.titleEn,
                priceAmount: s.priceAmount,
                currencyCode: s.currencyCode,
                pricingModel: s.pricingModel,
                deliveryType: s.deliveryType,
              })),
            } as TResult,
            error: null,
          };
        }
        const { getPublicProviderProfileBySlug } = await import(
          "@/features/providers/queries"
        );
        const profile = await getPublicProviderProfileBySlug(parsed.data.slug);
        if (!profile || !profile.isPublished) {
          return {
            ok: false,
            toolName,
            latencyMs: Math.max(1, Date.now() - startedAt),
            data: null,
            error: {
              code: "TOOL_NOT_FOUND",
              message: "Published provider profile not found.",
            },
          };
        }
        // Strictly sanitized public profile (zero email/phone/private docs)
        return {
          ok: true,
          toolName,
          latencyMs: Math.max(1, Date.now() - startedAt),
          data: {
            id: profile.id,
            slug: profile.slug,
            displayName: profile.displayName,
            headlineAr: profile.headlineAr,
            headlineEn: profile.headlineEn,
            bioAr: profile.bioAr,
            bioEn: profile.bioEn,
            primarySpecialization: profile.primarySpecialization,
            skills: profile.skills,
            yearsOfExperience: profile.yearsOfExperience,
            city: profile.city,
            area: profile.area,
            deliveryPreference: profile.deliveryPreference,
            isVerified: profile.verificationStatus === "verified",
            isAvailable: profile.isAvailable,
            rating: profile.rating,
            reviewCount: profile.reviewCount,
            qualificationsCount: profile.qualifications.length,
            portfolioCount: profile.portfolioItems.length,
            publishedServices: profile.services.slice(0, 8).map((s) => ({
              id: s.id,
              slug: s.slug,
              titleAr: s.titleAr,
              titleEn: s.titleEn,
              priceAmount: s.priceAmount,
              currencyCode: s.currencyCode,
              pricingModel: s.pricingModel,
              deliveryType: s.deliveryType ?? "both",
            })),
          } as TResult,
          error: null,
        };
      }

      case "compare_providers": {
        const parsed = compareProvidersToolInputSchema.safeParse(rawInput);
        if (!parsed.success) {
          return {
            ok: false,
            toolName,
            latencyMs: Math.max(1, Date.now() - startedAt),
            data: null,
            error: {
              code: "TOOL_INVALID_INPUT",
              message: "Invalid compare_providers arguments.",
            },
          };
        }
        const resolvedSlots = await resolveToolSearchSlots({
          parsed: parsed.data,
        });
        const { executeIsolatedServiceSearch } = await import("./service-search");
        const searchExecution = await executeIsolatedServiceSearch({
          slots: resolvedSlots,
          locale: parsed.data.locale,
          limit: parsed.data.limit,
          useAuthenticatedClient: actorScope !== "guest",
        });

        const sortedItems = [...searchExecution.recommendations.items];
        if (parsed.data.focus === "price") {
          sortedItems.sort((a, b) => {
            const pa = a.priceAmount ?? Number.MAX_SAFE_INTEGER;
            const pb = b.priceAmount ?? Number.MAX_SAFE_INTEGER;
            return pa - pb;
          });
        } else if (parsed.data.focus === "rating") {
          sortedItems.sort((a, b) => {
            const ra = a.averageRating ?? 0;
            const rb = b.averageRating ?? 0;
            return rb - ra || b.reviewCount - a.reviewCount;
          });
        } else if (parsed.data.focus === "verified") {
          sortedItems.sort(
            (a, b) =>
              Number(b.provider.isVerified) - Number(a.provider.isVerified) ||
              b.totalScore - a.totalScore,
          );
        }

        const reorderedRecommendations: RecommendationEngineResult = {
          ...searchExecution.recommendations,
          items: sortedItems,
        };

        const output: CompareProvidersToolOutput = {
          focus: parsed.data.focus,
          matchStatus: reorderedRecommendations.matchStatus,
          searchId: searchExecution.searchId,
          criteriaFingerprint: searchExecution.criteriaFingerprint,
          criteriaUsed: searchExecution.criteriaUsed,
          recommendations: reorderedRecommendations,
          slotsUsed: resolvedSlots,
          comparisonRows: sortedItems.map((item) => ({
            providerName: item.provider.displayName,
            providerSlug: item.provider.slug,
            serviceId: item.serviceId,
            serviceTitle:
              parsed.data.locale === "ar"
                ? item.titleAr
                : item.titleEn || item.titleAr,
            priceAmount: item.priceAmount,
            currencyCode: item.currencyCode,
            pricingModel: item.pricingModel,
            deliveryType: item.deliveryType,
            city: item.city,
            averageRating: item.averageRating,
            reviewCount: item.reviewCount,
            isVerified: item.provider.isVerified,
            yearsOfExperience: item.provider.yearsOfExperience,
            matchTier: item.matchTier,
            differences: [...item.differences],
          })),
        };

        return {
          ok: true,
          toolName,
          latencyMs: Math.max(1, Date.now() - startedAt),
          data: output as TResult,
          error: null,
        };
      }

      case "get_categories": {
        const parsed = getCategoriesToolInputSchema.safeParse(rawInput ?? {});
        if (!parsed.success) {
          return {
            ok: false,
            toolName,
            latencyMs: Math.max(1, Date.now() - startedAt),
            data: null,
            error: {
              code: "TOOL_INVALID_INPUT",
              message: "Invalid get_categories arguments.",
            },
          };
        }
        const { getActiveCategoriesWithSubcategories } = await import(
          "@/features/categories/queries"
        );
        const cats = await getActiveCategoriesWithSubcategories();
        return {
          ok: true,
          toolName,
          latencyMs: Math.max(1, Date.now() - startedAt),
          data: cats
            .filter((c) => c.isActive)
            .map((c) => ({
              slug: c.slug,
              nameAr: c.nameAr,
              nameEn: c.nameEn,
              subcategories: c.subcategories
                .filter((s) => s.isActive)
                .map((s) => ({
                  slug: s.slug,
                  nameAr: s.nameAr,
                  nameEn: s.nameEn,
                })),
            })) as TResult,
          error: null,
        };
      }

      case "get_platform_help": {
        const parsed = getPlatformHelpToolInputSchema.safeParse(rawInput ?? {});
        if (!parsed.success) {
          return {
            ok: false,
            toolName,
            latencyMs: Math.max(1, Date.now() - startedAt),
            data: null,
            error: {
              code: "TOOL_INVALID_INPUT",
              message: "Invalid get_platform_help arguments.",
            },
          };
        }
        const help = resolveDalilakPlatformHelp(
          parsed.data.topic,
          parsed.data.locale,
        );
        return {
          ok: true,
          toolName,
          latencyMs: Math.max(1, Date.now() - startedAt),
          data: help as TResult,
          error: null,
        };
      }
    }
  } catch (err) {
    const isDatabaseError =
      err instanceof AiServiceError && err.code === "AI_DATABASE_ERROR";
    return {
      ok: false,
      toolName,
      latencyMs: Math.max(1, Date.now() - startedAt),
      data: null,
      error: {
        code: isDatabaseError ? "TOOL_DATABASE_ERROR" : "TOOL_EXECUTION_FAILED",
        message: isDatabaseError
          ? `Marketplace database error while executing '${toolName}'.`
          : `Backend tool '${toolName}' failed safely without exposing internals.`,
      },
    };
  }
}
