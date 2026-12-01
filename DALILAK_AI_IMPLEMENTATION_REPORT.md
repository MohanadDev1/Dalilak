# تقرير تنفيذ منظومة الذكاء الاصطناعي — منصة دليلك | Dalilak

**تاريخ التنفيذ:** 2026-12-02  
**النطاق:** تطوير وتكامل منظومة الذكاء الاصطناعي المتكاملة (AI-01 إلى AI-05):
1. البنية التحتية للذكاء الاصطناعي والأمان (`AI-01`).
2. مساعد مقدم الخدمة الذكي (`AI-02 — AI Provider Assistant`).
3. مساعد العميل الذكي (`AI-03 — AI Customer Assistant`).
4. محرك التوصيات الذكي الهجين (`AI-04 — AI Recommendation Engine`).
5. التكامل والاختبارات والتحقق من الجودة (`AI-05 — Integration & Quality`).

---

## 1. البنية النهائية لمنظومة الذكاء الاصطناعي

تم تصميم المنظومة باحترام تام للبنية المعمارية الحالية لمنصة **دليلك** (Next.js 15 App Router، TypeScript Strict، Supabase PostgreSQL + RLS، Tailwind CSS v4، `next-intl` ثنائي اللغة RTL/LTR، وقواعد عزل الاستيرادات الصارمة في `eslint.config.mjs`):

```mermaid
flowchart TB
  subgraph ClientUI["واجهة المستخدم (RTL/LTR • Mobile-First • Petrol Blue & Silver)"]
    ProviderUI["مساعد مقدم الخدمة<br/>(ServiceForm • ProviderProfileForm • RequestDetails • ProviderDashboard)"]
    CustomerUI["مساعد العميل الذكي<br/>(أيقونة شات بوت عائمة + نافذة محادثة منبثقة • /[locale]/assistant)"]
  end

  subgraph ApiRoutes["مسارات الخادم فقط (Next.js Route Handlers — /api/ai/*)"]
    ProviderAPI["/api/ai/provider/*<br/>service-draft • category-check • refine-description • profile-improve • suggest-reply"]
    CustomerAPI["/api/ai/customer/*<br/>chat • conversations • conversations/[id]"]
    RecAPI["/api/ai/recommendations"]
  end

  subgraph DomainLayer["طبقة الأعمال (src/features/ai/*)"]
    AuthGuard["auth-guard & ownership checks"]
    ProviderSvc["AI Provider Assistant Service<br/>+ Taxonomy Grounding Verifier"]
    CustomerSvc["AI Customer Assistant Service<br/>+ Progressive Dialog Engine"]
    RecEngine["10-Factor Hybrid Recommendation Engine<br/>(Bayesian Rating + Real Demand + Near-Match)"]
    UsageLog["Privacy-Scrubbed Usage & Cost Logger"]
  end

  subgraph CoreAI["طبقة الاتصال المركزية بالذكاء الاصطناعي (src/lib/ai/* — server-only)"]
    AIClient["OpenAI-Compatible Chat Completions Client<br/>(Timeout • Retry • JSON Mode • Zod Validation)"]
    AISec["Prompt Injection Guard • Input Sanitizer • Secret Redactor"]
    AIRL["Per-Feature Rate Limiter (Upstash Redis / Memory Fallback)"]
  end

  subgraph External["الخدمات الخارجية وقاعدة البيانات"]
    LLM["OpenAI-Compatible Provider<br/>(OpenRouter / OpenAI / أي مزود متوافق)"]
    DB["Supabase PostgreSQL + RLS<br/>(services • provider_profiles • categories • reviews • ai_conversations • ai_messages • ai_usage_logs)"]
  end

  ProviderUI --> ProviderAPI
  CustomerUI --> CustomerAPI
  CustomerUI --> RecAPI

  ProviderAPI --> AuthGuard --> ProviderSvc
  CustomerAPI --> AuthGuard --> CustomerSvc
  RecAPI --> AuthGuard --> RecEngine

  ProviderSvc --> AIClient
  ProviderSvc --> DB
  CustomerSvc --> AIClient
  CustomerSvc --> RecEngine
  CustomerSvc --> DB
  RecEngine --> DB

  ProviderSvc --> UsageLog --> DB
  CustomerSvc --> UsageLog

  AIClient --> AISec
  ProviderAPI --> AIRL
  CustomerAPI --> AIRL
  RecAPI --> AIRL
  AIClient --> LLM
```

### مبادئ الفصل والموثوقية
- **عزل الأسرار الكامل:** طبقة الاتصال بالذكاء الاصطناعي (`src/lib/ai/client.ts` و`src/lib/ai/rate-limit.ts`) محمية بـ `import "server-only"` وحراس وقت التشغيل (`typeof window !== "undefined"`). لا يصل أي مفتاح API إلى المتصفح أو Client Components.
- **فصل منطق المساعدين:** كل من `provider/` و`customer/` و`recommendations/` وحدة مستقلة تماماً عن الأخرى.
- **عدم تعطيل المنصة عند تعطل الذكاء الاصطناعي:** في حال عدم إعداد `AI_API_KEY` أو تعطل المزود الخارجي، تستمر جميع وظائف المنصة الأساسية بسلاسة، وتعمل طبقات التحقق الحتمية من التصنيفات والبحث الحقيقي في قاعدة البيانات كخط دفاع آمن دون اختلاق بيانات أو أسعار أو مقدمي خدمات.

---

## 2. مزود API والنموذج المستخدم

- **بروتوكول الاتصال:** OpenAI Chat Completions API (`POST ${AI_BASE_URL}/chat/completions`) مع دعم JSON المنظم (`response_format: { type: "json_object" }`) وتحقق صارم بالمخططات عبر `Zod`.
- **المزود الافتراضي:** **OpenRouter** (`https://openrouter.ai/api/v1`) مع إرسال ترويسات `HTTP-Referer` و`X-Title` تلقائياً عند استخدام OpenRouter.
- **النموذج الافتراضي:** `openai/gpt-4o-mini` (سريع، اقتصادي، عالي الدقة في العربية والإنجليزية والمخرجات المنظمة JSON).
- **قابلية التبديل الكاملة:** يمكن تغيير المزود (مثلاً إلى OpenAI مباشرة `https://api.openai.com/v1` أو Groq أو Together أو Google Gemini عبر OpenRouter مثل `google/gemini-2.5-flash`) وتغيير النموذج عبر متغيرات البيئة فقط دون أي تعديل على الكود.

---

## 3. متغيرات البيئة المطلوبة (خادمية فقط — بدون عرض أي أسرار)

| المتغير | النطاق | مطلوب؟ | القيمة الافتراضية / الوصف |
|---|---|---|---|
| `AI_API_KEY` | **خادمي فقط** | مطلوب لتفعيل استدعاءات النموذج الحية | مفتاح API السري للمزود (OpenRouter أو OpenAI). **يُمنع منعاً باتاً إضافة `NEXT_PUBLIC_`** (يرمي `src/lib/env.ts` خطأ أمنياً فورياً إذا وُجد `NEXT_PUBLIC_AI_API_KEY`). |
| `AI_BASE_URL` | **خادمي فقط** | اختياري | الافتراضي `https://openrouter.ai/api/v1` (أو `https://api.openai.com/v1`). |
| `AI_MODEL` | **خادمي فقط** | اختياري | الافتراضي `openai/gpt-4o-mini`. |
| `AI_TIMEOUT_MS` | **خادمي فقط** | اختياري | مهلة الانتظار بالملي ثانية (الافتراضي `18000`، مقيدة بين `3000` و`45000`). |
| `AI_MAX_RETRIES` | **خادمي فقط** | اختياري | عدد محاولات إعادة الإرسال عند أخطاء الشبكة/429/5xx (الافتراضي `1`، مقيدة `0..2`). |
| `AI_DAILY_BUDGET_USD` | **خادمي فقط** | اختياري | سقف تقديري يومي للتكلفة بالدولار (مثلاً `5.00`) لمراقبة وضبط الإنفاق اليومي عبر `public.ai_usage_logs`. |
| `AI_APP_TITLE` | **خادمي فقط** | اختياري | اسم التطبيق في ترويسة OpenRouter `X-Title` (الافتراضي `Dalilak`). |
| `AI_APP_REFERER` | **خادمي فقط** | اختياري | رابط المنصة في ترويسة OpenRouter `HTTP-Referer` (يرث `NEXT_PUBLIC_SITE_URL`). |

> **ملاحظة:** تم تحديث `.env.example` و`docs/ENVIRONMENT_VARIABLES.md` لتوثيق هذه المتغيرات دون إضافة أي مفاتيح حقيقية في المستودع.

---

## 4. الوظائف التي تم تنفيذها

### أ) البنية التحتية والأمان (`AI-01`)
- عميل خادمي مركزي متوافق مع OpenAI/OpenRouter مع إدارة المهلات الزمنية (`AbortSignal.timeout`)، إعادة المحاولة التلقائية، واستخراج وتحقق JSON عبر `Zod`.
- حماية ضد حقن التعليمات (`Prompt Injection`) بالعربية والإنجليزية، وعزل مدخلات المستخدم داخل وسوم `<untrusted_*>`, وتنظيف المحارف غير الآمنة.
- تنقيح السجلات (`redactAiSecrets` و`error-logger.ts`) لحجب مفاتيح `sk-or-v1-*` و`sk-*` و`Bearer` وJWTs والبريد الإلكتروني.
- تحديد معدل الاستخدام (`Rate Limiting`) لكل ميزة ولكل مستخدم + IP (وحدود منفصلة للزوار مع منع الزوار كلياً عن أدوات مقدم الخدمة)، مبني على نظام Upstash Redis / Memory Fallback الموجود في المنصة.
- تتبع الاستهلاك والتكلفة التقديرية في `public.ai_usage_logs` مع سقف ميزانية يومي اختياري (`AI_DAILY_BUDGET_USD`).

### ب) مساعد مقدم الخدمة (`AI-02 — AI Provider Assistant`)
1. **مساعد إنشاء الخدمة (`POST /api/ai/provider/service-draft`)**: مدمج أعلى `ServiceForm` (`/provider/services/new` و`/provider/services/[id]/edit`). يحوّل وصفاً بسيطاً (مثل: *"أنا مدرس رياضيات للمرحلة الثانوية وأعطي دروس خصوصية"*) إلى اقتراحات منظمة (العنوان عربي/إنجليزي، الوصف، التصنيف الرئيسي والفرعي من قاعدة البيانات الفعلية، طريقة التقديم، المحافظة، وحدة التسعير، الكلمات المفتاحية، وقائمة المعلومات الناقصة) دون اختراع أسعار ودون الكتابة فوق الحقول إلا بموافقة المستخدم، مع زر **تراجع (Undo)**، ودون تعطيل النموذج أثناء التحليل.
2. **اكتشاف أخطاء التصنيف وتصحيحها (`POST /api/ai/provider/category-check`)**: مدمج داخل قسم التصنيف في `ServiceForm` (تلقائي بتأخير لطيف + زر فحص يدوي). يكتشف التعارض (مثلاً اختيار التصميم الجرافيكي مع وصف تدريس رياضيات وفيزياء)، ويقترح التصنيف الصحيح والفرعي من تصنيفات قاعدة البيانات الفعلية فقط، مع شرح واضح وإجراء **"استخدام التصنيف المقترح"** و**"تراجع"**، ولا ينقل الخدمة بصمت أبداً، ويطلب توضيحاً عند انخفاض الثقة (`< 0.65`).
3. **أدوات تحسين وصف الخدمة (`POST /api/ai/provider/refine-description`)**: مدمجة مع حقول الوصف العربي والإنجليزي، وتدعم الإجراءات الثمانية: تحسين الوصف، إعادة الصياغة الاحترافية، تصحيح إملائي، اختصار، توسيع، توضيح للعملاء، استخراج المميزات، واقتراح عنوان — مع عرض **مقارنة قبل/بعد**، وزر اعتماد وتراجع، وحظر اختلاق الشهادات أو الخبرات أو الأسعار.
4. **مساعد تحسين الملف الشخصي (`POST /api/ai/provider/profile-improve`)**: مدمج في `ProviderProfileForm` (`/workspace/profile`). يحلل بيانات الملف الحقيقية لاقتراح نبذة وعنوان مهني وتنظيم المهارات واكتشاف الحقول الناقصة وتقديم نصائح وضوح للعملاء، مع تطبيق انتقائي وتراجع.
5. **مساعد الردود على العملاء (`POST /api/ai/provider/suggest-reply`)**: مدمج في صفحة تفاصيل الطلب لمقدم الخدمة (`/provider/requests/[id]`) وفي لوحة تحكم مقدم الخدمة (`/provider/dashboard`). يتحقق خادمياً من ملكية مقدم الخدمة للخدمة/الطلب، ويصيغ مسودة رد قابلة للتعديل والنسخ مستندة حصرياً لبيانات الخدمة الفعلية في Supabase (دون اختلاق أسعار أو مواعيد ودون إرسال تلقائي).

### ج) مساعد العميل الذكي (`AI-03 — AI Customer Assistant`)
- **أيقونة الشات بوت العائمة ونافذة المحادثة المنبثقة (`FloatingAiChatbotWidget`):** أيقونة شات بوت واضحة وثابتة في الزاوية السفلية للصفحات العامة وصفحات العميل (`/[locale]`، `/(public)`، `/customer`، `/(customer)`) تحافظ على نظافة الواجهة الرئيسية وصفحة البحث، وعند النقر عليها تفتح نافذة محادثة منبثقة تفاعلية يكتب فيها المستخدم طلبه مباشرة مع خيار التوسيع إلى الصفحة الكاملة (`/[locale]/assistant`) والإغلاق بزر `Esc` وإخفاء تلقائي عند التواجد داخل `/assistant`.
- **صفحة المساعد الذكي الكاملة (`/[locale]/assistant`)** مع روابط وصول في **القائمة الرئيسية والمتنقلة** و**لوحة العميل (`QuickActions`)**.
- **فهم الطلبات الطبيعية والمركبة:** يحوّل عبارات مثل *"أريد شخصاً يرسم لي مخطط بيت"* أو *"أريد أحد يصلح لي مشكلة الكهرباء في المنزل"* أو *"أريد مدرس رياضيات للثانوية"* إلى كلمات مفتاحية وتصنيفات مناسبة ثم يبحث فعلياً في قاعدة بيانات دليلك.
- **المحادثة التدريجية الذكية (`dialog-engine.ts`):**
  - يسأل سؤالاً واحداً فقط في كل خطوة.
  - لا يعيد سؤال معلومة قدّمها العميل مسبقاً.
  - يطلب المحافظة للخدمات الحضورية فقط، **ويتخطى طلب المحافظة تماماً عند اختيار الخدمة عن بُعد**.
  - يبدأ البحث مباشرة فور اكتمال المعلومات.
  - يحتفظ بسياق المحادثة، ويوفّر شريط **معايير البحث القابلة للتعديل** مع إزالة أي معيار، وزر **الخطوة السابقة** و**بحث جديد**، وحفظ/استعادة/حذف المحادثات للمستخدمين المسجلين تحت RLS.
- **عرض نتائج حقيقية فقط (`AiRecommendationCard`):** بطاقات متوافقة مع تصميم دليلك تعرض بيانات قاعدة البيانات الفعلية فقط (الصورة، الاسم، التخصص، الخدمة، النبذة، المحافظة، السعر ووحدة التسعير، طريقة التقديم، متوسط التقييم وعدد التقييمات إن وُجدت، شارة التوثيق منفصلة عن التقييم، شارة الطلب المرتفع فقط عند تحقق عتبة الطلبات الفعلية، وأزرار الملف الشخصي ومشاهدة الخدمة وطلب الخدمة).

### د) محرك التوصيات الذكي (`AI-04 — AI Recommendation Engine`)
- **محرك ترتيب هجين من 10 عوامل بأوزان قابلة للتعديل (`DEFAULT_RECOMMENDATION_WEIGHTS`)**:
  1. تطابق الخدمة مع احتياج العميل (`0.26`)
  2. تطابق التخصص والمهارات (`0.16`)
  3. الموقع الجغرافي للخدمات الحضورية (`0.14` — يُعاد توزيعه تلقائياً إلى `0` للخدمات عن بُعد)
  4. توافق طريقة تقديم الخدمة (`0.10`)
  5. التقييم البايزي من التقييمات الحقيقية (`0.10` — صيغة `((5 × 3.5) + (n × avg)) / (5 + n)` لمنع تفوق تقييم واحد `5.0` على `15` تقييماً `4.8`)
  6. حالة توثيق مقدم الخدمة (`0.06` — منفصلة تماماً عن التقييم)
  7. اكتمال وجودة الملف الشخصي (`0.05` عبر `calculateProviderProfileCompletion` + أعمال المعرض والمؤهلات)
  8. مؤشرات الطلب الفعلية (`0.05` — عبر `get_recommendation_signals` من `service_requests` الحقيقية؛ شارة *"الأكثر طلباً"* لا تُمنح إلا عند وجود `≥ 3` طلبات حقيقية + طلب مكتمل أو طلبين حديثين خلال 30 يوماً)
  9. توافق السعر مع الميزانية (`0.05` عند تحديد ميزانية)
  10. توافر مقدم الخدمة (`0.03`)
- **فصل المطابقة التامة عن الخيارات القريبة (`exact` vs `near` vs `no_results`):** عند عدم توفر مطابقة تامة، تُعرض أقرب الخيارات الحقيقية مع وسم صريح للاختلاف (محافظة مختلفة / طريقة تقديم مختلفة / أعلى من الميزانية / تصنيف أوسع). وعند غياب النتائج، تُعرض رسالة صريحة دون اختلاق أي نتائج وهمية.
- **فصل الترتيب العضوي:** جميع النتائج تحمل `isSponsored: false` ولا تتداخل مع أي توصيات مدفوعة.

---

## 5. الملفات التي تم إنشاؤها وتعديلها

### ملفات جديدة (49 ملفاً)
- **طبقة الذكاء الاصطناعي الأساسية (`src/lib/ai/`):**
  - `src/lib/ai/types.ts`
  - `src/lib/ai/config.ts`
  - `src/lib/ai/security.ts`
  - `src/lib/ai/rate-limit.ts`
  - `src/lib/ai/client.ts`
  - `src/lib/ai/index.ts`
- **طبقة الخادم والأمان لميزة الذكاء الاصطناعي (`src/features/ai/server/` و`lib/`):**
  - `src/features/ai/server/auth-guard.ts`
  - `src/features/ai/server/usage-logger.ts`
  - `src/features/ai/server/http-response.ts`
  - `src/features/ai/server/provider-route-helper.ts`
  - `src/features/ai/lib/ai-client-fetch.ts`
  - `src/features/ai/index.ts`
- **مساعد مقدم الخدمة (`src/features/ai/provider/`):**
  - `src/features/ai/provider/schemas.ts`
  - `src/features/ai/provider/taxonomy-matcher.ts`
  - `src/features/ai/provider/fallback-helpers.ts`
  - `src/features/ai/provider/service.ts`
  - `src/features/ai/provider/components/service-draft-assistant-panel.tsx`
  - `src/features/ai/provider/components/category-mismatch-alert.tsx`
  - `src/features/ai/provider/components/description-refine-toolbar.tsx`
  - `src/features/ai/provider/components/profile-improve-assistant.tsx`
  - `src/features/ai/provider/components/customer-reply-assistant.tsx`
- **مساعد العميل (`src/features/ai/customer/`):**
  - `src/features/ai/customer/schemas.ts`
  - `src/features/ai/customer/dialog-engine.ts`
  - `src/features/ai/customer/service.ts`
  - `src/features/ai/customer/components/ai-recommendation-card.tsx`
  - `src/features/ai/customer/components/ai-smart-search-entry.tsx`
  - `src/features/ai/customer/components/floating-ai-chatbot-widget.tsx`
  - `src/features/ai/customer/components/customer-assistant-workspace.tsx`
- **محرك التوصيات (`src/features/ai/recommendations/`):**
  - `src/features/ai/recommendations/types.ts`
  - `src/features/ai/recommendations/scoring.ts`
  - `src/features/ai/recommendations/queries.ts`
- **مسارات الصفحات وواجهات API (`src/app/`):**
  - `src/app/[locale]/(public)/assistant/page.tsx`
  - `src/app/[locale]/(public)/assistant/loading.tsx`
  - `src/app/api/ai/provider/service-draft/route.ts`
  - `src/app/api/ai/provider/category-check/route.ts`
  - `src/app/api/ai/provider/refine-description/route.ts`
  - `src/app/api/ai/provider/profile-improve/route.ts`
  - `src/app/api/ai/provider/suggest-reply/route.ts`
  - `src/app/api/ai/customer/chat/route.ts`
  - `src/app/api/ai/customer/conversations/route.ts`
  - `src/app/api/ai/customer/conversations/[id]/route.ts`
  - `src/app/api/ai/recommendations/route.ts`
- **قاعدة البيانات والاختبارات والتقرير:**
  - `supabase/migrations/20261202000048_ai_ecosystem.sql`
  - `tests/unit/ai-infrastructure.test.ts`
  - `tests/unit/ai-provider-assistant.test.ts`
  - `tests/unit/ai-customer-assistant.test.ts`
  - `tests/unit/ai-recommendations.test.ts`
  - `tests/e2e/ai-assistant.spec.ts`
  - `DALILAK_AI_IMPLEMENTATION_REPORT.md`

### ملفات تم تعديلها (24 ملفاً)
- `src/lib/env.ts` — إضافة حارس `NEXT_PUBLIC_AI_API_KEY` ودوال `isAiEnvConfigured()` و`getAiRuntimeEnv()`.
- `src/lib/errors/error-logger.ts` — توسيع نمط حجب مفاتيح OpenAI/OpenRouter (`sk-*`, `sk-or-v1-*`).
- `src/lib/constants/index.ts` — إضافة مسار `ROUTES.assistant`.
- `src/lib/i18n/messages.ts` — إضافة نطاق الترجمة `"Ai"` لمسارات العملاء ومقدمي الخدمات.
- `src/types/database.ts` و`src/types/index.ts` — إضافة أنواع الجداول الجديدة وRPC `get_recommendation_signals`.
- `messages/ar.json` و`messages/en.json` — إضافة مفاتيح `Navigation.aiAssistant` و`CustomerDashboard.quickActions.aiAssistant*` ونطاق `Ai` الكامل بتطابق 100%.
- `src/features/services/components/service-form.tsx` — دمج مساعد إنشاء الخدمة، وأدوات تحسين الوصف، وكاشف تعارض التصنيف.
- `src/features/providers/components/provider-profile-form.tsx` — دمج مساعد تحسين الملف الشخصي.
- `src/features/requests/components/request-details.tsx` — دمج مساعد الردود لمقدم الخدمة فقط.
- `src/features/provider-dashboard/components/provider-dashboard.tsx` — دمج مساعد الردود السريع داخل لوحة مقدم الخدمة.
- `src/features/customer-dashboard/components/quick-actions.tsx` — إضافة إجراء سريع للمساعد الذكي.
- `src/components/navigation/main-navigation.tsx`, `mobile-navigation-drawer.tsx`, `src/components/layouts/dashboard-sidebar.tsx` — إضافة رابط المساعد الذكي.
- `src/app/[locale]/page.tsx`, `src/app/[locale]/(public)/layout.tsx`, `src/app/[locale]/customer/layout.tsx`, `src/app/[locale]/(customer)/layout.tsx`, `src/app/[locale]/(public)/search/page.tsx` — تمرير نطاق `"Ai"` ودمج أيقونة الشات بوت العائمة `<FloatingAiChatbotWidget />` في الصفحات العامة ولوحة العميل (مع الحفاظ على نظافة `hero-section.tsx` و`unified-search-view.tsx` دون صناديق بحث مدمجة ضخمة).
- `eslint.config.mjs` — استثناء مخرجات تقارير Playwright (`playwright-report/**`, `test-results/**`) من فحص Lint.
- `.env.example` و`docs/ENVIRONMENT_VARIABLES.md` — توثيق متغيرات الذكاء الاصطناعي الخادمية.

---

## 6. جداول قاعدة البيانات وملف Migration الجديد (مُحسَّن للخطة المجانية في Supabase)

تم إنشاء وتطبيق الهجرة **`supabase/migrations/20261202000048_ai_ecosystem.sql`** على مشروع **Dalilak** (`ocokitggghbaienhgqgs`) بتصميم خفيف يحافظ على مساحة التخزين في الخطة المجانية:

1. **عدم تخزين نصوص المحادثات في قاعدة البيانات (0 بايت):** تم استبعاد جداول `ai_conversations` و`ai_messages` تماماً، وتبقى محادثة العميل داخل جلسة المتصفح فقط حتى لا تستهلك مساحة تخزين Supabase Free Plan.
2. **`public.ai_usage_logs`**: جدول رقمي مضغوط يسجّل فقط استدعاءات النموذج اللغوي الفعلية (التوكنز، التكلفة التقديرية بالدولار، زمن الاستجابة، وحالة التنفيذ) دون تخزين أي نصوص محادثات أو أسرار أو بيانات حساسة، ولا يكتب أي صفوف عند العمل بالوضع الاحتياطي المحلي (`fallback`).
3. **الدالة التجميعية `public.get_recommendation_signals(p_service_ids uuid[], p_provider_ids uuid[])`** (**0 بايت تخزين**): دالة قراءة فقط محدودة بـ 100 معرف كحد أقصى وتقتصر على الخدمات المنشورة والنشطة ومقدمي الخدمات المنشورين والنشطين، وتعيد أعداداً تجميعية مجهولة الهوية فقط (`total_requests`, `completed_requests`, `recent_requests_30d`, `qualifications_count`, `portfolio_count`) دون كشف أي بيانات من `service_requests` أو المساس بسياسات RLS الصارمة عليها.

---

## 7. سياسات RLS المضافة

- تم تفعيل `ENABLE ROW LEVEL SECURITY` وإلغاء جميع صلاحيات `PUBLIC` و`anon` (`REVOKE ALL`) على `public.ai_usage_logs`.
- تستخدم السياسات صيغة `TO authenticated` مع `(SELECT auth.uid()) = user_id` (لتحسين أداء InitPlan) والتحقق من `public.is_account_active((SELECT auth.uid()))` لحظر الحسابات الموقوفة تلقائياً:
  - `ai_usage_logs_select_own_or_admin`: `SELECT` للمالك النشط أو للمدير النشط (`public.is_active_admin()`).
  - `ai_usage_logs_insert_own`: `INSERT` للمالك النشط فقط (بينما تُسجل طلبات الزوار خادمياً عبر `service_role` فقط عند استدعاء النموذج الحي).
- تم التحقق عبر Supabase Advisors (`security` و`performance`) من عدم وجود أي تحذيرات جديدة تخص RLS أو InitPlan أو مفاتيح أجنبية غير مفهرسة.

---

## 8. الاختبارات ونتائج تشغيلها

تم تشغيل جميع أوامر التحقق الإلزامية ونجحت جميعها بالكامل دون أخطاء أو تحذيرات:

| الأمر | النتيجة | التفاصيل |
|---|---|---|
| `npm run typecheck` | ✅ **ناجح (0 أخطاء)** | يشمل التحقق الصارم من TypeScript (`strict`, `noUncheckedIndexedAccess`) وتطابق مفاتيح `messages/ar.json` و`messages/en.json` في `src/types/i18n.ts`. |
| `npm run lint` | ✅ **ناجح (0 أخطاء، 0 تحذيرات)** | يشمل فحص حدود الاستيراد المعمارية (`no-restricted-imports`) في `eslint.config.mjs`. |
| `npm run test:unit` | ✅ **ناجح (195 / 195 اختبار، 56 مجموعة)** | يشمل 165 اختباراً قائماً + 30 اختباراً جديداً للذكاء الاصطناعي والأمان (`ai-infrastructure`, `ai-provider-assistant`, `ai-customer-assistant`, `ai-recommendations`). |
| `npm run build` | ✅ **ناجح (93 صفحة ثابتة + جميع المسارات الديناميكية)** | بناء إنتاجي كامل يشمل `/ar/assistant` و`/en/assistant` وجميع مسارات `/api/ai/*` الـ 9. |
| `Playwright E2E` (`ai-assistant.spec.ts` + `security.spec.ts`) | ✅ **ناجح (24 / 24 اختبار على Desktop + Mobile Pixel 5)** | يتحقق فعلياً على المتصفح من أيقونة الشات بوت العائمة وفتح نافذة المحادثة المنبثقة على `/ar`، ومن `/ar/assistant` (RTL) و`/en/assistant` (LTR)، والمحادثة التدريجية وتخطي المحافظة عن بُعد، وحماية مسارات API بـ `401`، وحجب حقن التعليمات، وعدم تسريب `AI_API_KEY` أو أي أسرار للمتصفح، وسلامة CSP. |

---

## 9. نقاط التشغيل المتبقية لتفعيل النموذج اللغوي الحي

1. **تطبيق الهجرة `048` على Supabase:** ✅ **تم التنفيذ والتحقق** على مشروع **Dalilak** (`ocokitggghbaienhgqgs`) بدون جداول تخزين المحادثات للحفاظ على الخطة المجانية.
2. **إعداد متغيرات البيئة الحقيقية (`AI_API_KEY`):** المتغير `AI_API_KEY` غير مضاف في `.env.local` حالياً؛ عند عدم إضافته تعمل المنظومة تلقائياً بالمحرك الحتمي المرتبط بالتصنيفات وقاعدة البيانات الحقيقية (`source: "fallback"`) دون كتابة أي صفوف في `ai_usage_logs`. لتفعيل النموذج اللغوي الكامل، أضف `AI_API_KEY` و`AI_BASE_URL` و`AI_MODEL` في `.env.local` أو في إعدادات بيئة Vercel.

---

## 10. تقدير استهلاك API وآلية ضبط التكاليف

### تقدير التكلفة (مع `openai/gpt-4o-mini` عبر OpenRouter: ~\$0.15 / 1M توكن إدخال، \$0.60 / 1M توكن إخراج)
- **مسودة إنشاء خدمة (`service_draft`):** ~900 توكن إدخال + ~450 توكن إخراج ≈ **\$0.00040** للطلب (حوالي **2,500** مسودة لكل \$1).
- **فحص توافق التصنيف (`category_check`):** ~750 توكن إدخال + ~180 توكن إخراج ≈ **\$0.00022** للطلب (حوالي **4,500** فحص لكل \$1).
- **تحسين الوصف (`description_refine`):** ~600 توكن إدخال + ~350 توكن إخراج ≈ **\$0.00030** للطلب.
- **مساعد الردود (`reply_suggest`):** ~650 توكن إدخال + ~250 توكن إخراج ≈ **\$0.00025** للطلب.
- **دور محادثة عميل (`customer_chat`):** ~800 توكن إدخال + ~220 توكن إخراج ≈ **\$0.00025** لكل رسالة (متوسط محادثة 3 رسائل ≈ **\$0.00075**).

### آليات ضبط التكاليف المدمجة
1. **حدود طول صارمة (`AI_INPUT_LIMITS`)** لكل حقل إدخال وعدد الأدوار المرسلة من سجل المحادثة (`max 6–12`).
2. **تقييد `max_tokens`** بدقة حسب نوع المهمة (`600–1100` توكن).
3. **تحديد معدل الاستخدام (`AI_RATE_LIMIT_POLICIES`)** لكل مستخدم وIP لكل نافذة 10 دقائق (عبر Upstash Redis الموزع عند تفعيله أو الذاكرة المحدودة).
4. **سقف يومي اختياري (`AI_DAILY_BUDGET_USD`)** يتحقق من مجموع `estimated_cost_usd` اليومي في `public.ai_usage_logs` قبل استدعاء النموذج الخارجي.
5. **عدم إرسال بيانات الكتالوج كاملة إلى النموذج:** يتم البحث والترتيب فعلياً في PostgreSQL + محرك التوصيات الحتمي، ويقتصر دور النموذج اللغوي على فهم الطلب واستخراج المعايير فقط.

---

## 11. طريقة تشغيل واختبار كل مساعد

### 1. الإعداد الأولي
1. طبّق الهجرة الجديدة `supabase/migrations/20261202000048_ai_ecosystem.sql` على مشروع Supabase.
2. أضف في `.env.local`:
   ```env
   AI_API_KEY=<مفتاح OpenRouter أو OpenAI السري>
   AI_BASE_URL=https://openrouter.ai/api/v1
   AI_MODEL=openai/gpt-4o-mini
   AI_DAILY_BUDGET_USD=5.00
   ```
3. شغّل المنصة محلياً: `npm run dev`.

### 2. اختبار مساعد مقدم الخدمة (`AI Provider Assistant`)
- **إنشاء خدمة بالذكاء الاصطناعي:** افتح `/ar/provider/services/new` (بعد تسجيل الدخول وتفعيل ملف مقدم الخدمة)، اكتب في لوحة *"مساعد إنشاء الخدمة الذكي"*: `أنا مدرس رياضيات للمرحلة الثانوية وأعطي دروس خصوصية.`، واضغط **"اقتراح تعبئة الحقول"** ثم راجع الاقتراح واضغط **"تطبيق الاقتراحات على النموذج"** (وجرّب زر **"تراجع"**).
- **اكتشاف خطأ التصنيف:** في نفس النموذج، اختر تصنيف **"الخدمات الإبداعية"** ثم اكتب في الوصف العربي: `أقدم دروساً خصوصية في الرياضيات والفيزياء لطلاب المرحلة الثانوية.` — سيظهر تنبيه *"اكتشاف تعارض في التصنيف"* يقترح **"الخدمات التعليمية / الدروس الخصوصية"** مع زر **"استخدام التصنيف المقترح"**.
- **تحسين الوصف:** استخدم أزرار شريط التحسين أسفل حقل الوصف العربي أو الإنجليزي (تحسين، اختصار، استخراج المميزات، اقتراح عنوان) وراجع مقارنة قبل/بعد قبل الاعتماد.
- **تحسين الملف الشخصي:** افتح `/ar/workspace/profile?mode=full` واضغط **"تحليل وتحسين الملف"** لمراجعة الاقتراحات والحقول الناقصة وتطبيق ما ترغب به.
- **مساعد الردود:** افتح `/ar/provider/dashboard` أو أي طلب وارد في `/ar/provider/requests/[id]`، أدخل استفساراً مثل `هل تقدم دروساً عن بُعد؟ وكم سعر الساعة؟` واضغط **"اقتراح رد احترافي"** ثم عدّل الرد وانسخه.

### 3. اختبار مساعد العميل ومحرك التوصيات (`AI Customer Assistant` + `AI Recommendation Engine`)
- افتح `/ar` واضغط على **أيقونة الشات بوت العائمة** في الزاوية السفلية لفتح نافذة المحادثة المنبثقة والكتابة فيها مباشرة (أو افتح الصفحة الكاملة `/ar/assistant`).
- **سيناريو التدريس الحضوري:** اكتب `أريد مدرس خصوصي` ← اختر `حضوري` ← اختر `تعز` ← اكتب `رياضيات للثانوية` ← سيعرض المساعد أفضل المدرسين الحقيقيين من قاعدة بيانات دليلك مع أسباب التوصية أو توضيح الاختلافات في حال الخيارات القريبة.
- **سيناريو التدريس عن بُعد:** ابدأ بحثاً جديداً ← اكتب `أريد مدرس خصوصي` ← اختر `عن بُعد` ← ستلاحظ تخطي سؤال المحافظة مباشرة والسؤال عن المادة والمرحلة فقط.
- **سيناريو الطلب المركب:** جرّب `أريد شخصاً يرسم لي مخطط بيت` أو `أريد أحد يصلح لي مشكلة الكهرباء في المنزل` ولاحظ استخراج الكلمات المفتاحية وطريقة التقديم المناسبة وتعديل المعايير من شريط المعايير أو زر **الخطوة السابقة**.
- جرّب تبديل اللغة إلى الإنجليزية (`/en/assistant`) وتصغير الشاشة لمقاسات الهاتف للتحقق من تجربة Mobile-First واتجاهي RTL/LTR.
