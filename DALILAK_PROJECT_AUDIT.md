# التدقيق الهندسي الشامل وحالة المشروع — منصة دليلك | Dalilak

> **مرجع الوثيقة:** `DALILAK_PROJECT_AUDIT.md`
> **تاريخ التدقيق:** 2026-11-27
> **اسم المشروع المعتمد:** دليلك | Dalilak *(سابقاً: مسارك | Masarak / MASARIK)*
> **إصدار المشروع (`package.json`):** `0.1.0` *(الاسم التقني للحزمة ما زال `masarik`)*
> **الفرع النشط وآخر Commit مسجّل في Git:** `main` @ `bd44279` (`feat(home): upgrade floating glass nav, overlapping showcase carousel, and cinematic 3D hero`) — **مع وجود عشرات التعديلات المحلية غير المرفوعة بعد (Uncommitted Working Tree)** تشمل الدفع المحلي (T-050)، حراس السجل والتقييمات (T-051)، رمز التحقق ذي الـ 4 أرقام، توحيد الهوية إلى «دليلك»، إزالة مشاهد 3D، وإصلاح العرض الأولي.
> **بيئة التشغيل المفحوصة:** Next.js `15.5.29` | React `19.1.0` | TypeScript `5.x` | Node.js `v24.16.0` | npm `11.13.0` | مشروع Supabase الحي المرتبط (`ocokitggghbaienhgqgs`) | مشروع Vercel (`masarak` — نطاق الإنتاج العام `https://masarak-hm.vercel.app`).
> **طبيعة المهمة:** تدقيق قراءة وتحليل وتوثيق فقط (Read-Only Audit)؛ لم يتم تعديل الكود أو قاعدة البيانات أو إعدادات Supabase أثناء إعداد هذه الوثيقة.

---

## دليل تصنيفات الحالة المعتمدة في هذه الوثيقة

| التصنيف | الدلالة المعتمدة |
| --- | --- |
| `IMPLEMENTED & VERIFIED` | منفذة في الكود وتم التحقق من عملها فعلياً عبر التشغيل/البناء/المتصفح/قاعدة البيانات الحية. |
| `IMPLEMENTED BUT UNVERIFIED` | موجودة ومبنية في الكود ومتصلة بقاعدة البيانات، لكنها لم تُختبر تشغيلياً من البداية للنهاية (E2E) في هذه الجلسة. |
| `PARTIALLY IMPLEMENTED` | منفذة جزئياً (بعض الحالات أو الصلاحيات أو الفلاتر أو التغذية الراجعة ناقص أو محدود). |
| `MISSING` | غير موجودة فعلياً رغم ذكرها في وثائق المشروع أو ثوابت المسارات أو لوحة الإدارة. |
| `BROKEN` | موجودة في الكود لكنها لا تعمل فعلياً أو تتعطل عند التنفيذ بسبب خلل مؤكد بالأدلة. |
| `NEEDS DECISION` | متطلب غير محسوم أو متعارض يحتاج قراراً صريحاً من صاحب المشروع قبل التنفيذ أو التعديل. |

---

## 1. Executive Summary (الملخص التنفيذي)

تم إجراء تدقيق شامل متعدد التخصصات لمنصة **دليلك | Dalilak** شمل قراءة جميع ملفات التوثيق الـ 14 (`README.md`، `MASARAK_PROJECT_AUDIT.md`، و12 ملفاً في `docs/`)، وفحص الشيفرة المصدرية الكاملة (`src/`، `messages/`، `tests/`، `scripts/`، `public/`، `next.config.ts`)، ومطابقة الهجرات الـ 22 في `supabase/migrations/` مباشرة مع **قاعدة البيانات الحية ومستشاري الأمان والأداء في Supabase**.

### الخلاصة التنفيذية السريعة
- **نضج البناء والهوية والأساس المعماري:** المشروع مبني على معمارية Next.js App Router + Feature-Based Modular Architecture نظيفة جداً، مع دعم كامل للغتين العربية (RTL) والإنجليزية (LTR) بتطابق مفاتيح ترجمة **100%** (`2,111` مفتاحاً في `ar.json` و`en.json` دون أي مفاتيح ناقصة أو تسرّب اتجاهي `ml-/mr-`)، وهوية بصرية موحدة (**Petrol Blue & Silver** + خط **Cairo** مستضاف محلياً)، ونجاح كامل لـ `npm run verify` (`tsc --noEmit` + `eslint` + `next build` بـ **0 أخطاء** و**61/61 صفحة**).
- **الإنجازات الفعلية الكبرى منذ تدقيق `MASARAK_PROJECT_AUDIT.md` (2026-11-21):**
  - [x] توحيد الهوية الكامل إلى **دليلك | Dalilak** في الصفحات وملفات الترجمة والتوثيق (صفر إشارات ظاهرة للمستخدم بالاسم القديم).
  - [x] إصلاح اختفاء الصفحة الرئيسية والهيدر عند التحميل الأولي والتحقق من ذلك في المتصفح (`http://localhost:3006/ar` و`/en`).
  - [x] إزالة Three.js / React Three Fiber الثقيلة واستبدالها بخلفية 2D SVG خفيفة (`HeroVisualBackdrop`).
  - [x] تنفيذ نظام **رمز التحقق الرقمي المكوّن من 4 أرقام** عبر `email_otp_challenges` + Gmail SMTP (`SMTP_VERIFY_OK`) لتفعيل الحساب الجديد واستعادة كلمة المرور، مع جعل تسجيل الدخول بكلمة المرور والبريد فقط والتحقق حياً من استلام واستهلاك رمز الاستعادة (`consumed_at: 2026-11-27 11:24:32Z`).
  - [x] تنفيذ نظام **تنسيق الدفع بالتحويل المحلي ورفع/مراجعة الإيصالات** (T-050) بـ 3 جداول وحاوية تخزين خاصة (`payment-receipts`)، وتقوية **سجل حالات الطلبات وحراس التقييمات** (T-051) ودمج `RequestReviewSection` داخل تفاصيل الطلب.
- **حكم الجاهزية الحالي للإطلاق (Release Verdict):** **NO-GO (غير جاهز للإطلاق الفوري إلى الإنتاج قبل معالجة عوائق P0)** — على الرغم من اكتمال نحو **78%–82%** من الوظائف الأساسية ككود، كشف الفحص المتقاطع مع قاعدة البيانات الحية والكود عن **10 عوائق حرجة (P0)** تمنع التشغيل الآمن والسليم، أبرزها:
  1. **فجوة خطيرة بين الهجرات وقاعدة البيانات الحية:** هجرتا الإدارة **`024_admin_roles.sql`** (المكررة حرفياً مع `20261110000024_admin_roles.sql`) و**`025_user_account_status.sql`** **غير مطبّقتين أصلاً على Supabase الحي** (جدول `public.admin_roles` و`public.admin_audit_logs` وأعمدة `account_status` ودوال `admin_list_users` و`get_admin_platform_stats` **غير موجودة حياً**)، كما أن تطبيقهما كما هما سيكسر تصفح الزوار (`anon`) ويسبب تعارض overload في `public.is_admin()`.
  2. **عطل كامل في عرض التقييمات على صفحة مقدم الخدمة (`/providers/[slug]`):** استعلام `fetchReviews()` (`src/features/providers/queries.ts:380`) يربط `reviews` مع العرض `public_profiles` الذي لا يملك مفتاحاً أجنبياً في PostgREST فيفشل صمتاً ويعرض **0 تقييمات** دائماً.
  3. **عطل منهجي في ظهور بيانات الطرف المقابل والتواصل بسبب سياسة RLS لجدول `profiles`:** سياسة `profiles_select_own_or_staff` تمنع قراءة صف `profiles` للطرف الآخر، مما يجعل مقدم الخدمة يرى `request.customer = null` في صفحات الطلبات، ويمنع ظهور الهاتف/واتساب/البريد في `/providers/[slug]` و`/services/[id]` حتى عند تفعيل خيار الظهور العام!
  4. **حد 1 ميجابايت الافتراضي في Next.js Server Actions:** غياب `experimental.serverActions.bodySizeLimit` في `next.config.ts` يُسقط أي رفع صورة/مستند/إيصال دفع أكبر من `1 MB` بخطأ `HTTP 413` رغم أن الواجهة تسمح بـ `2–5 MB`.
  5. **ثغرات أمنية حرجة/عالية:** سباق TOCTOU غير ذري في عداد محاولات OTP (4 أرقام فقط)، تجاوز تعليق المدير في `checkUserIsAdmin()` و`is_admin(uuid)`، كشف مسارات ملفات المؤهلات الخاصة عبر RLS، دالتا `createNotificationAction` و`getServiceRequestInitData` مصدّرتان كـ Server Actions بدون تحقق هوية، وتحذيرات Live Supabase Security Advisors (`2` Security Definer Views بمستوى `ERROR` و`19` تحذير دوال `SECURITY DEFINER` قابلة للتنفيذ عبر RPC).
  6. **عيب تباين قاتل في الوضع الداكن (`1.42:1`):** `--destructive: #29434d` في `src/styles/globals.css:341,424` يجعل رسائل أخطاء النماذج وأزرار تسجيل الخروج/الحذف شبه غير مرئية في الوضع الداكن (127 موضعاً).
  7. **الإنتاج على Vercel متأخر عن النسخة المحلية:** `https://masarak-hm.vercel.app` ما زال يعمل على Commit قديم (`bd44279`) قبل كل إصلاحات T-050 وT-051 وT-060، ومتغيرات `SMTP_*` لم تُضَف في Vercel بعد.

---

## 2. Project Overview (نظرة عامة على المشروع)

- **الرؤية:** منصة رقمية ثنائية اللغة (عربي/إنجليزي) تعمل كسوق محلي للمهارات والخدمات في اليمن (مع قابلية التوسع الإقليمي)، تربط بين طالبي الخدمات (الطلاب، أولياء الأمور، الخريجين، الأفراد، والشركات) وبين مقدمي الخدمات المستقلين في 5 تصنيفات رئيسية (الخدمات التعليمية، التقنية، الأكاديمية، الإبداعية، والمهنية) و21 تخصصاً فرعياً.
- **المبدأ المعماري الأساسي (الهوية الموحدة — Single Account, Dual Mode):**
  - كل مستخدم يملك حساباً واحداً فقط (`auth.users` ↔ `public.profiles` بعلاقة `1:1`).
  - كل حساب يعمل تلقائياً كـ **طالب خدمة (Customer)**.
  - تفعيل وضع **مقدم الخدمة (Provider)** ينشئ صفاً اختيارياً مرتبطاً في `public.provider_profiles` (`1:0..1`) دون إنشاء حساب ثانٍ أو دور `provider` منفصل.
- **نموذج الدفع المحلي (Yemen-First):** بدلاً من بوابات الدفع الإلكتروني غير المتاحة محلياً، تنسّق المنصة التحويلات المحلية عبر الكريمي، البنوك اليمنية، شركات الصرافة، وشبكات التحويل المحلية بعملات (`YER` / `SAR` / `USD`) مع خصوصية تامة لبيانات الحسابات البنكية ورفع إيصالات التحويل في حاوية خاصة ومراجعتها حصرياً من مقدم الخدمة.
- **حالة البيانات الحية في Supabase (`ocokitggghbaienhgqgs`) بتاريخ 2026-11-27:**
  - `auth.users`: **13** مستخدماً (جميعهم مؤكدون) مقابل **12** صفاً في `public.profiles` *(مستخدم واحد في `auth.users` بلا ملف شخصي في `profiles`)*.
  - `locations`: 26 | `categories`: 11 | `subcategories`: 21 | `provider_profiles`: 6 | `services`: 12 | `qualifications`: 9 | `portfolio_items`: 7 | `reviews`: 4 | `service_requests`: 10 | `request_status_history`: 27 | `notifications`: 27 | `email_otp_challenges`: 2 | `provider_payment_methods`: **0** | `payment_receipts`: **0** | `payment_receipt_audit_logs`: **0**.

---

## 3. Technology Stack (التقنيات والأطر والاعتماديات وتقييمها)

### 3.1 التقنيات الأساسية الفعلية (`package.json`)

| الفئة | التقنية / المكتبة | الإصدار الفعلي | التقييم المعماري ومدى الاستقرار والملاءمة |
| --- | --- | --- | --- |
| إطار العمل | `next` (App Router + Server Actions) | `15.5.29` | **ممتاز ومناسب جداً.** مستقر في البناء (`61/61`). ملاحظة: ينقصه ضبط `experimental.serverActions.bodySizeLimit` وإعداد `images.remotePatterns`. |
| واجهة المستخدم | `react` / `react-dom` | `19.1.0` | **حديث ومستقر** مع Next.js 15 وRadix UI. |
| اللغة | `typescript` (`strict` mode) | `^5` | **قوي** (0 أخطاء `tsc`)، لكن `src/types/database.ts` متأخر بـ 7 جداول مما فرض `as never`/`as any` في عدة وحدات. |
| التصميم | `tailwindcss` + `@tailwindcss/postcss` | `^4` | **ممتاز** مع CSS Custom Properties و`@theme inline` وخصائص RTL المنطقية. |
| مكونات UI | `@radix-ui/react-*` (12 حزمة) + `cva` + `clsx` + `tailwind-merge` + `lucide-react` | متعددة | **ممتاز لإتاحة الوصول.** ملاحظة: `@radix-ui/react-checkbox` **غير مستخدم** خارج العرض المعطّل؛ ويوجد 13 `<select>` خام لم تستفد من Radix `<Select>`. |
| النماذج والتحقق | `react-hook-form` + `@hookform/resolvers` + `zod` | `7.91` / `7.0.5` / `3.25.76` | **ممتاز.** تحقق مزدوج عميل/خادم في أغلب التدفقات، لكن بعض أفعال المراجعة والطلبات ما زالت تتحقق يدوياً بدون Zod. |
| التدويل | `next-intl` | `^4.14.9` | **ممتاز.** `localePrefix: "always"` مع `ar` افتراضياً و100% تطابق مفاتيح بين اللغتين. |
| قاعدة البيانات والمصادقة | `@supabase/supabase-js` + `@supabase/ssr` | `2.119.0` / `0.12.7` | **مناسب جداً للمنصة.** إدارة الجلسات عبر كوكيز SSR و`getUser()` سليمة معمارياً، لكن توجد فجوات RLS وهجرات غير مطبقة. |
| إرسال البريد | `nodemailer` + `@types/nodemailer` (+ دعم Resend HTTP) | `^10.6.1` | **عملي ومستقر** ومُختبَر حياً عبر Gmail SMTP؛ للإنتاج طويل الأمد يُنصح بـ Resend/Brevo على نطاق مخصص بدلاً من Gmail الشخصي. |
| الحركة والتمرير | `motion` (`14.11.1`) + `gsap` (`3.15.1`) + `@gsap/react` (`2.1.2`) + `lenis` (`1.3.27`) | حديثة | **مفرط على مستوى الموقع الكامل.** تحميل `lenis` + `gsap` عبر `SmoothScrollProvider` في كل المسارات يفرض عبء JS/RAF على صفحات الدخول والإدارة ولوحات التحكم رغم أن GSAP يُستخدم فقط في الصفحة الرئيسية. |
| الاختبارات والجودة | `@playwright/test` (`1.65.1`) + `eslint` (`9`) + `eslint-config-next` (`15.5.29`) | حديثة | **جيد للـ E2E لكنه غير مكتمل:** لا يوجد إطار Unit Testing (Vitest/Jest)، وملف Chromium لـ Playwright غير مثبّت محلياً حالياً، و`.env.e2e` غير موجودة. |

### 3.2 إدارة الحالة، التوجيه، والاتصال بالخادم
- **إدارة الحالة:** لا تُستخدم مكتبات حالة عامة (لا Redux ولا Zustand) — اعتماد سليم على **Server Components + URL SearchParams + Server Actions + `revalidatePath` + React local state**.
- **نظام التوجيه:** App Router مع مجلد `[locale]` إلزامي (`ar`/`en`) + Middleware في `src/middleware.ts` يركّب `next-intl` → `updateSessionAndEnforceAuth` → `handleAdminProxy`.
- **الاتصال بقاعدة البيانات:** 3 عملاء Supabase منظمين (`browser.ts`، `server.ts`، `middleware.ts`) + عميل إداري محصور بالخادم (`src/lib/supabase/admin.ts` يستخدم `SUPABASE_SERVICE_ROLE_KEY` لخدمة OTP فقط).
- **النشر والبيئة:** `vercel` (`masarak` مربوط بـ `MohanadDev1/Masarak` فرع `main`، نطاق الإنتاج `https://masarak-hm.vercel.app`) + Supabase Cloud (`ocokitggghbaienhgqgs`). **تنبيه مهم:** `docs/ENVIRONMENT_VARIABLES.md` لا تزال تذكر خطأً أن `SUPABASE_SERVICE_ROLE_KEY` اختياري ولا توثّق متغيرات `SMTP_*` / `RESEND_*` / `OTP_HASH_SECRET`.

---

## 4. Architecture & Folder Structure (المعمارية وهيكل المجلدات)

### 4.1 النمط المعماري المتبع
يتبع المشروع معمارية **Feature-Sliced / Feature-Based Modular Architecture** داخل `src/features/`، بحيث يضم كل مجال (`actions`, `queries`, `schemas`, `constants`, `types`, `utils`, `components`)، مدعوماً بطبقات مشتركة في `src/lib/` و`src/components/` و`src/config/`.

### 4.2 هيكل المجلدات الفعلي وملاحظات التنظيم
```text
MASARIK/
├── docs/                          # 12 ملف توثيق (بعضها متأخر عن التنفيذ الحالي)
├── messages/                      # ar.json و en.json (2,111 مفتاحاً متطابقاً في كل منهما)
├── public/fonts/                  # 3 ملفات Cairo WOFF2 محلية (81.4 KB إجمالاً)
├── scripts/                       # seed-demo-data.mjs و cleanup-demo-data.mjs
├── supabase/
│   ├── config.toml                # إعدادات CLI المحلية (project_id = "masarik")
│   ├── full_setup.sql             # ملف فارغ 0 bytes (يجب حذفه أو توليده)
│   ├── migrations/                # 22 ملف SQL (منها نسخة مكررة وترتيب بادئات خاطئ 024/025)
│   └── templates/                 # confirm_signup.html و magic_link.html (غير مستخدمة مع 4-digit OTP)
├── tests/e2e/                     # 10 ملفات Playwright E2E + helpers.ts
└── src/
    ├── app/                       # 57 ملفاً: 36 page.tsx + 2 route.ts + layouts/loading/error/not-found
    │   ├── api/search/route.ts
    │   └── [locale]/
    │       ├── (auth)/            # login, register, forgot-password, reset-password, auth/callback
    │       ├── (public)/          # categories, providers, services, search, design-system(404)
    │       ├── (customer)/        # account, profile, profile/edit   [تشتيت مع customer/]
    │       ├── customer/          # dashboard, requests, requests/new, requests/[id]
    │       ├── (provider)/        # workspace, workspace/profile, provider/services/* [تشتيت مع provider/]
    │       ├── provider/          # dashboard, payment-methods, portfolio, requests, requests/[id]
    │       ├── (admin)/           # مجلد ميت يحتوي layout.tsx فقط دون أي صفحات!
    │       └── admin/             # page(redirect), dashboard, users, users/[id], categories
    ├── components/
    │   ├── layout/                # container.tsx (نشط) + public-header/footer (ميتة)
    │   ├── layouts/               # الأصداف النشطة: public/customer/provider + dashboard header/sidebar
    │   ├── navigation/            # header-search, language-switcher, mobile-navigation, user-menu
    │   ├── shared/                # theme, smooth-scroll, motion-primitives, media-lightbox + ملفات ميتة
    │   └── ui/                    # مكونات Radix/Tailwind الأساسية
    ├── config/                    # site.ts (يحوي ownerDemo)، theme.ts
    ├── features/                  # 18 مجلداً: 15 نشطاً + 3 فارغة (.gitkeep فقط: favorites, locations, moderation)
    ├── lib/                       # supabase/, email/otp-mailer.ts, i18n/, constants/, env.ts, fonts.ts, gsap.ts, motion.ts
    ├── styles/globals.css         # نظام ألوان Petrol Blue & Silver وخط Cairo
    └── types/                     # database.ts (ناقص 7 جداول), payment.ts, notification.ts, service-request.ts...
```

### 4.3 أبرز الاختلالات الهيكلية المؤكدة
1. **ازدواجية مجلدات المسارات والتخطيطات:** وجود `(customer)/` بجانب `customer/` و`(provider)/` بجانب `provider/` أدى عملياً إلى خلل حقيقي؛ إذ يفتقر `(customer)/layout.tsx:35-40` و`(provider)/layout.tsx:35-40` إلى تمرير `role` للمستخدم فتختفي قائمة الإدارة للمدير عند زيارة `/profile` أو `/workspace` أو `/provider/services`.
2. **مجلد `(admin)/` ميت تماماً:** `src/app/[locale]/(admin)/layout.tsx` يستدعي `requirePlatformRole(["admin", "moderator"])` ولا يحوي أي صفحة، بينما صفحات الإدارة الفعلية تعيش في `src/app/[locale]/admin/` تحت `requireAdminUser()` الذي يمنع `moderator`.
3. **وجود `src/components/layout/` و`src/components/layouts/` معاً** ووجود نسختين من `LanguageSwitcher` ونسختين من أفعال التصنيفات الإدارية (`src/features/categories/actions.ts` الميتة مقابل `src/features/admin/categories/actions/category-actions.ts` النشطة).

---

## 5. Pages & Routes Inventory (جرد جميع الصفحات والمسارات)

يحتوي التطبيق فعلياً على **36 ملف `page.tsx`** + **2 Route Handlers** (`GET /api/search` و`GET /[locale]/auth/callback`) + ملفات النظام (`not-found`, `[...rest]`). **4 مسارات فقط** تملك `loading.tsx` و`error.tsx` (`providers`, `providers/[slug]`, `search`, `services/[id]`) بينما بقية الـ 32 صفحة تفتقر لحدود التحميل والخطأ على مستوى المسار.

### 5.1 صفحات الزائر والصفحات العامة (Guest / Public)

| الصفحة | المسار | المستخدم المستهدف | الحالة | الملاحظات |
| --- | --- | --- | --- | --- |
| الصفحة الرئيسية | `/[locale]` (`src/app/[locale]/page.tsx`) | Guest / All | `IMPLEMENTED & VERIFIED` | فُحصت حياً على `/ar` و`/en` (HTTP 200، ظهور فوري، 0 أخطاء Console/Network). بيانات حقيقية مع fallback للتصنيفات. ينقصها `loading.tsx`/`error.tsx` وجرس الإشعارات في `PublicHeader` للمستخدم المسجّل. |
| دليل التصنيفات | `/[locale]/categories` | Guest / All | `IMPLEMENTED & VERIFIED` | فُحصت حياً على `/ar/categories` (HTTP 200، هوية دليلك سليمة). بحث عميل فوري؛ لا يوجد `loading.tsx`/`error.tsx`. |
| تفاصيل التصنيف | `/[locale]/categories/[slug]` | Guest / All | `PARTIALLY IMPLEMENTED` | تجلب حتى 12 مقدم خدمة فقط حسب `primary_category_id` (تفوّت من يقدم خدمة في التصنيف كتصنيف ثانوي)، ولا تعرض الخدمات ولا تدعم ترقيم الصفحات. |
| دليل مقدمي الخدمات | `/[locale]/providers` | Guest / All | `PARTIALLY IMPLEMENTED` | فُحصت حياً (HTTP 200، تملك `loading.tsx` و`error.tsx`). بيانات حقيقية، لكنها لا تحسب التقييمات (`rating: null, reviewCount: 0`) ومحدودة بـ 150 صفاً في الذاكرة. |
| الملف العام لمقدم الخدمة | `/[locale]/providers/[slug]` | Guest / All (+ معاينة المالك) | `BROKEN` | الصفحة نفسها تعمل وتملك `loading.tsx`/`error.tsx` ومعرض أعمال، لكن **قسم التقييمات معطل بالكامل** (`queries.ts:380` يعيد `[]` دائماً) و**بيانات التواصل (هاتف/واتساب/بريد) لا تظهر أبداً للزوار والعملاء** بسبب RLS `profiles` (`queries.ts:394`). كما يسرّب السطر `517` عبارة `"عميل موثق"` بالعربية داخل النسخة الإنجليزية. |
| البحث الشامل | `/[locale]/search` | Guest / All | `PARTIALLY IMPLEMENTED` | فُحصت حياً (HTTP 200، تملك `loading.tsx`/`error.tsx`). **عيوب مؤكدة:** بحث داخل الذاكرة بسقف 100 صف بدون Pagination؛ فلتر `deliveryType="both"` يُحذف من الرابط (`utils.ts:1794`)؛ فرز `newest` لمقدمي الخدمات وهمي يفرز حسب `isVerified` (`utils.ts:1752`)؛ فلتر وفرز التقييم معطّل (`hasRatings: false` في `utils.ts:1630`)؛ فلتر المنطقة في اللوحة يقارن الاسم بدلاً من `slug`. |
| دليل الخدمات | `/[locale]/services` | Guest / All | `PARTIALLY IMPLEMENTED` | فُحصت حياً (HTTP 200). بيانات حقيقية لكن بحد ثابت `.limit(48)` بلا Pagination ولا تقييمات ولا `loading.tsx`/`error.tsx`. |
| تفاصيل الخدمة | `/[locale]/services/[id]` | Guest / All (+ معاينة المالك) | `PARTIALLY IMPLEMENTED` | تملك `loading.tsx`/`error.tsx` وتقبل UUID و`slug` (تفاوت canonical URL)، وتكرر الجلب الكامل مرتين (`generateMetadata` + الصفحة). **بيانات التواصل لا تظهر للزوار/العملاء** بسبب RLS `profiles` (`services/queries.ts:411`). |
| عرض نظام التصميم | `/[locale]/design-system` | Disabled (404) | `IMPLEMENTED & VERIFIED` | معطّل قصداً ويعيد `notFound()` مع `noindex` (`page.tsx:16-18`). مكونه `design-system-showcase.tsx` (35.7 KB) ما زال كوداً ميتاً في المستودع. |
| تسجيل الدخول | `/[locale]/login` | Guest Only | `IMPLEMENTED & VERIFIED` | فُحصت حياً على `/ar/login` و`/en/login` (HTTP 200). بريد وكلمة مرور فقط (تمت إزالة تبويب OTP)، مع دعم تفعيل البريد غير المؤكد وزر المتابعة كزائر وإشعار سبب التوجيه. |
| إنشاء حساب جديد | `/[locale]/register` | Guest Only | `IMPLEMENTED BUT UNVERIFIED` | فُحصت الواجهة حياً (HTTP 200) وتم التحقق من اتصال Gmail SMTP (`SMTP_VERIFY_OK`)، لكن **دورة إنشاء حساب كامل + استلام رمز التفعيل 4 أرقام + التفعيل** لم تُنفَّذ E2E حياً بعد. رابط تسجيل الدخول يُسقط `nextPath` (`register-form.tsx:321`). |
| استعادة كلمة المرور | `/[locale]/forgot-password` | Guest Only | `IMPLEMENTED & VERIFIED` | **مُختبَرة حياً بالكامل:** إرسال رمز 4 أرقام عبر Gmail SMTP لـ `moha12nadd@gmail.com`، رفض الرمز الخاطئ (`0000`, `attempts: 1`)، قبول الرمز الصحيح واستهلاكه (`consumed_at`) والتوجيه داخل دليلك إلى `/reset-password` دون تحويل لـ Vercel. |
| تعيين كلمة مرور جديدة | `/[locale]/reset-password` | Recovery Session | `IMPLEMENTED BUT UNVERIFIED` | النموذج والفعل `updatePasswordAction` موجودان وصحيحان؛ لم يُختبر حفظ كلمة مرور جديدة فعلياً، ولا يتحقق المسار من وجود جلسة نشطة قبل عرض النموذج أو من `profiles.is_active`. |

### 5.2 صفحات العميل (Customer)

| الصفحة | المسار | المستخدم المستهدف | الحالة | الملاحظات |
| --- | --- | --- | --- | --- |
| نظرة عامة على الحساب | `/[locale]/account` | Customer (Auth) | `PARTIALLY IMPLEMENTED` | واجهة هوية بدائية مكررة مقابل `/customer/dashboard`، ولا تعرض رسائل الخطأ عند إعادة توجيه `?error=admin_access_denied`؛ بها عيب تباين أيقونة أبيض على فاتح في الوضع الفاتح (`page.tsx:156`)، ودور خام غير مترجم (`page.tsx:138`)، و`layout` يُسقط `role` للمدير. |
| عرض الملف الشخصي | `/[locale]/profile` | Customer (Auth) | `IMPLEMENTED BUT UNVERIFIED` | متصل حقيقياً بـ `profiles` مع مؤشر اكتمال وحماية كاملة، لم يُختبر runtime بعد. |
| تعديل الملف الشخصي | `/[locale]/profile/edit` | Customer (Auth) | `PARTIALLY IMPLEMENTED` | يحفظ البيانات ويرفع الصورة لـ `avatars`. **عيوب مؤكدة:** فشل رفع صورة `>1MB` بسبب حد Next.js 1MB، عدم حذف الصورة القديمة من Storage عند التغيير أو الإزالة، عدم تصفير `location_id` عند مسح المدينة، وحقن/كسر محتمل في `.or()` عند البحث عن المدينة (`users/actions.ts:137`). |
| لوحة تحكم العميل | `/[locale]/customer/dashboard` | Customer (Auth) | `IMPLEMENTED BUT UNVERIFIED` | إحصائيات حقيقية من DB وطلبات حديثة وإشعارات. **عيوب:** تسقط الأخطاء صمتاً لأصفار في SSR (`page.tsx:76-99`)، وتجلب `getCurrentAuthUser()` 3 مرات، وتجلب كل الطلبات التاريخية ثم تقص أول 5. |
| قائمة طلبات العميل | `/[locale]/customer/requests` | Customer (Auth) | `PARTIALLY IMPLEMENTED` | بيانات حقيقية وتبويبات حالة؛ لكنها بلا Pagination (`getCustomerRequests` يجلب كل الصفوف) وبلا `loading.tsx`/`error.tsx`. |
| إنشاء طلب خدمة جديد | `/[locale]/customer/requests/new` | Customer (Auth) | `PARTIALLY IMPLEMENTED` | يعمل ببيانات حقيقية ويمنع طلب النفس؛ لكنه يعرض نصاً خاطئاً عند غياب `serviceId` (`page.tsx:102`)، ولا يتحقق من `is_available`/`is_published`/`delivery_type` المدعوم للخدمة، ويخلط نصوصاً إنجليزية خام في رسائل التحقق (`request-form.tsx:78-82`). |
| تفاصيل طلب العميل | `/[locale]/customer/requests/[id]` | Customer (Owner) | `PARTIALLY IMPLEMENTED` | يجمع سجل الحالات (`RequestStatusHistory`) + لوحة الدفع المحلي (`RequestPaymentPanel`) + التقييم بعد الإكمال (`RequestReviewSection`). **عيوب:** لا تظهر بيانات تواصل/صورة مقدم الخدمة بسبب RLS `profiles` (`request-actions.ts:233`)، ورفع إيصال `>1MB` يفشل بـ HTTP 413؛ **لم يُختبر الدفع والتقييم حياً بعد** (0 صفوف دفع في DB). |
| المفضلة *(مسار معرّف فقط)* | `/[locale]/account/favorites` | Customer | `MISSING` | معرّف في `ROUTES.customer.favorites` ومجلد `src/features/favorites/.gitkeep` لكن لا يوجد ملف صفحة ولا جدول DB (مؤجل لما بعد MVP). |

### 5.3 صفحات مقدم الخدمة (Provider)

| الصفحة | المسار | المستخدم المستهدف | الحالة | الملاحظات |
| --- | --- | --- | --- | --- |
| مساحة عمل مقدم الخدمة | `/[locale]/workspace` | User / Provider | `PARTIALLY IMPLEMENTED` | تدعم رحلة التفعيل (5 مراحل) + تبديل التوفر والنشر + المؤهلات + وسائل الدفع. مكررة مع `/provider/dashboard`؛ تستخدم `YEMEN_CITIES_CATALOG` الثابت بدل DB؛ وتمنع نشر مقدم خدمة إذا كانت خدمته الأولى `custom_quote` (`onboarding.ts:93-106`)؛ ومفتاحا `Switch` بلا `aria-label`. |
| تحرير الملف المهني | `/[locale]/workspace/profile` | User / Provider | `PARTIALLY IMPLEMENTED` | متصلة بـ `provider_profiles`؛ لكنها غائبة عن قائمة الجوال و`UserMenu` لمقدم الخدمة النشط! وتستخدم `YEMEN_CITIES_CATALOG` الثابت و`.or()` غير مهرب (`providers/actions.ts:196`). |
| لوحة تحكم مقدم الخدمة | `/[locale]/provider/dashboard` | User / Provider | `IMPLEMENTED BUT UNVERIFIED` | إحصائيات حقيقية من DB وتُظهر بطاقة التفعيل إن لم يكن مقدم خدمة. تسقط أخطاء SSR صمتاً لأصفار (`page.tsx:62-73`) وتفتقد مفاتيح التوفر/النشر الموجودة في `/workspace`. |
| إدارة خدمات مقدم الخدمة | `/[locale]/provider/services` | Provider | `IMPLEMENTED BUT UNVERIFIED` | عرض وتبديل حالة وحذف خدمات المالك؛ `layout` يسقط `role` للمدير؛ لا يوجد `loading.tsx`/`error.tsx`. |
| إضافة خدمة جديدة | `/[locale]/provider/services/new` | Provider | `PARTIALLY IMPLEMENTED` | تفرض `pricing_model: "fixed"` ثابتاً (`services/actions.ts:393`) دون اختيار `hourly`/`starting_at`/`custom_quote` في النموذج؛ تسريب صورة الغلاف عند فشل الإدراج؛ وحد 1MB يكسر الرفع الأكبر. |
| تعديل خدمة | `/[locale]/provider/services/[id]/edit` | Provider (Owner) | `PARTIALLY IMPLEMENTED` | تحقق ملكية صارم (`notFound()` لغير المالك). **عيب حرج:** تحذف صورة الغلاف القديمة قبل التأكد من نجاح تحديث DB (`services/actions.ts:662-676`). |
| إدارة معرض الأعمال | `/[locale]/provider/portfolio` | Provider | `PARTIALLY IMPLEMENTED` | CRUD كاملة مع رفع صور. **عيوب:** تنبيه الخطأ ملوّن بالأخضر (`portfolio-manager.tsx:218`)، تقبل `image_url` نصي غير مُتحقق منه (`portfolio-actions.ts:268`)، تحذف الصورة القديمة قبل نجاح التحديث (`:451-480`)، ورسالة الحجم تقول 2MB بدل 5MB (`:55`). |
| الطلبات الواردة | `/[locale]/provider/requests` | Provider | `BROKEN` | تجلب الطلبات الحقيقية من DB، لكن بسبب RLS `profiles` (`request-actions.ts:160`) **تعود بيانات العميل `request.customer = null`** فلا يظهر اسم أو صورة أو مدينة العميل لمقدم الخدمة! وبلا Pagination. |
| تفاصيل الطلب لمقدم الخدمة | `/[locale]/provider/requests/[id]` | Provider (Assigned) | `BROKEN` | تضم انتقالات الحالة وشروط الدفع ومراجعة الإيصالات وسجل الحالات، لكن **ملف العميل ووسائل تواصله تعود `null`** بسبب RLS `profiles`؛ كما تتولد **إشعارات مكررة** عند كل تغيير حالة (`request-status-actions.ts:244` + DB trigger). |
| وسائل استقبال الدفع المحلي | `/[locale]/provider/payment-methods` | Provider | `IMPLEMENTED BUT UNVERIFIED` | CRUD كاملة لـ 4 قنوات تحويل محلية و3 عملات بحماية RLS ممتازة. **لم تُختبر حياً بعد (0 صفوف في DB)**، وغائبة عن `MobileNavigation` و`UserMenu`، ومفتاح التفعيل `<Switch>` بلا `aria-label`. |
| تقييمات مقدم الخدمة *(ثابت مسار فقط)* | `/[locale]/workspace/reviews` | Provider | `MISSING` | معرّف في `ROUTES.provider.reviews` فقط دون صفحة (مؤجل). |

### 5.4 صفحات مدير النظام (Admin)

| الصفحة | المسار | المستخدم المستهدف | الحالة | الملاحظات |
| --- | --- | --- | --- | --- |
| جذر الإدارة | `/[locale]/admin` | Admin | `IMPLEMENTED BUT UNVERIFIED` | يعيد التوجيه الفوري إلى `/admin/dashboard` بعد التحقق. |
| لوحة تحكم الإدارة | `/[locale]/admin/dashboard` | Admin | `PARTIALLY IMPLEMENTED` | الإحصائيات تستخدم استعلامات عدّ مباشرة حقيقية، لكن **الجدول `admin_roles` ودالة `get_admin_platform_stats` غير مطبّقين في DB الحي**؛ وتعرض 6 بطاقات ثابتة `"Foundation Ready"` قديمة تذكر `users` كـ placeholder وتتجاهل `categories` الحيّة (`admin-overview.tsx:100-143`)؛ وتسقط أخطاء SSR لأصفار. |
| إدارة المستخدمين | `/[locale]/admin/users` | Admin | `BROKEN` | يعتمد على `admin_list_users()` وأعمدة `account_status`/`email`/`suspended_at` من هجرة `025` **غير المطبّقة على Supabase الحي** (قد يلجأ للمسار الاحتياطي الذي يحمّل كل الصفوف في الذاكرة دون `account_status` ويفشل عند التعليق). ترقيم الصفحات يفتقد `...` و`aria-label`. |
| تفاصيل وتعليق مستخدم | `/[locale]/admin/users/[id]` | Admin | `BROKEN` | يعتمد على `admin_audit_logs` وأعمدة التعليق في هجرة `025` **غير الموجودة حياً في Supabase**؛ والمسار الاحتياطي يخترع معرّف تدقيق وهمي `audit-${Date.now()}` (`user-management-actions.ts:959`) عند فشل الإدراج! |
| إدارة التصنيفات | `/[locale]/admin/categories` | Admin | `IMPLEMENTED BUT UNVERIFIED` | CRUD كاملة للتصنيفات والتخصصات الفرعية وإعادة التوجيه الآمن قبل الحذف. تستخدم حلقات 1,000 صف لحساب العدادات في JS بدلاً من SQL `GROUP BY`. |
| إدارة/توثيق مقدمي الخدمات | `/[locale]/admin/providers` | Admin | `MISSING` | عنصر معطّل `"قريباً"` في `ADMIN_NAV_SECTIONS` (`admin/constants.ts:53-93`). لا توجد أي واجهة لتوثيق مقدمي الخدمات أو مراجعة مستندات المؤهلات الخاصة! |
| إدارة الخدمات / الطلبات / التقييمات / الإعدادات | `/[locale]/admin/{services,requests,reviews,settings}` | Admin | `MISSING` | 4 عناصر معطّلة `"قريباً"` في الشريط الجانبي دون صفحات أو أفعال. (ولا يوجد حتى رابط لإشراف/نزاعات الدفع أو إدارة `admin_roles`). |
| مسارات النظام وAPI | `GET /api/search`، `GET /[locale]/auth/callback` | System | `PARTIALLY IMPLEMENTED` | `/api/search` يعمل حقيقياً لكنه بلا Rate Limiting وبحد 100 صف في الذاكرة؛ `/auth/callback` لا يفحص `profiles.is_active` ويعتمد `request.nextUrl.origin`. |

---

## 6. Features Implementation Audit (تدقيق الوظائف الأساسية)

### 6.1 الحسابات والمصادقة
- **التسجيل (`registerAction`):** `IMPLEMENTED BUT UNVERIFIED` — يتحقق بـ Zod، ينشئ مستخدماً غير مؤكد عبر `admin.auth.admin.createUser`، يخزن هاش HMAC-SHA256 لرمز 4 أرقام في `email_otp_challenges`، يرسله عبر Gmail SMTP، ويحذف الحساب غير المؤكد تلقائياً إذا فشل الإرسال. *(يتوقف على `SUPABASE_SERVICE_ROLE_KEY` + SMTP)*.
- **تسجيل الدخول (`loginAction`):** `IMPLEMENTED & VERIFIED` — بريد وكلمة مرور فقط (`signInWithPassword`)، يفحص `profiles.is_active` ويخرج الموقوف، ويحوّل الحساب غير المؤكد إلى شاشة تفعيل OTP (`mode="signup"`).
- **التحقق عبر البريد OTP (`verifyEmailOtpAction` + `forgotPasswordAction`):** `IMPLEMENTED & VERIFIED` (للاستعادة) / `PARTIALLY IMPLEMENTED` (ثغرة سباق محاولات غير ذري في `otp-service.ts:307-317` وفحص `sentAt` المعتمد على ساعة العميل في `actions.ts:657-671` وعدم منع إعادة إرسال `signup` لحساب مؤكد بالفعل).
- **تسجيل الخروج واستعادة/استمرار الجلسة:** `IMPLEMENTED & VERIFIED` — جلسة كوكيز `@supabase/ssr` تتجدد في `middleware.ts`. *(ملاحظة: 4 أزرار تسجيل خروج تستدعي `supabase.auth.signOut()` من العميل مباشرة بدلاً من `logoutAction`، و`admin-sidebar.tsx:115` لا يعيد تحقق التخطيط)*.
- **تصفح الزائر:** `IMPLEMENTED & VERIFIED` — يعمل بالكامل في المتصفح (بشرط عدم تطبيق هجرة `025` دون إصلاح صلاحيات `anon` على `is_active_admin`/`is_account_active`).

### 6.2 الملف الشخصي ومقدم الخدمة ومعرض الأعمال
- **إنشاء وتعديل الملف الشخصي:** `PARTIALLY IMPLEMENTED` — يعمل التعديل لكن مع تسرب الصور القديمة، وحد 1MB، وعدم تصفير `location_id`، و`.or()` غير مهرب.
- **إعدادات الخصوصية (`is_phone_visible`, `is_email_visible`):** `BROKEN` — الحفظ يعمل في `profiles` لكن العرض للزوار/العملاء مكسور تماماً بسبب `profiles_select_own_or_staff` RLS.
- **تفعيل وضع مقدم الخدمة للحساب نفسه (`ProviderOnboardingJourney`):** `PARTIALLY IMPLEMENTED` — رحلة 5 خطوات متقنة ومتصلة بـ DB، لكنها تمنع النشر لخدمات `custom_quote` (`onboarding.ts:93-106`) وتوجد 3 صيغ مختلفة لحساب نسبة اكتمال الملف عبر المنصة.
- **المؤهلات والمستندات:** `PARTIALLY IMPLEMENTED` — إضافة وحذف مع رفع إلى `provider-documents` الخاص، لكن لا يوجد تعديل، لا يوجد عرض/تحميل عبر Signed URL للمالك أو الإدارة، تسرب ملف عند فشل الإدراج، وكشف مسار الملف في RLS جدول `qualifications`.
- **معرض الأعمال:** `PARTIALLY IMPLEMENTED` — CRUD كاملة مع Lightbox، لكن بها خطأ `image_url` غير متحقق منه، وحذف مدمّر للصورة القديمة قبل نجاح تحديث DB، وتنبيه خطأ ملوّن أخضر.

### 6.3 اكتشاف الخدمات ومقدميها
- **البحث (`/search` و`/api/search`):** `PARTIALLY IMPLEMENTED` — يعمل فعلياً مع تطبيع عربي ومرادفات، لكنه يقرأ آخر 100 صف فقط في الذاكرة ويتجاهل فهارس `pg_trgm` وGIN الخمسة، وبلا Pagination.
- **الفلاتر والترتيب:** `BROKEN` جزئياً — `deliveryType="both"` مكسور، `sort="newest"` لمقدمي الخدمات وهمي، `minRating`/`sort="rating"` معطّلان (`hasRatings: false`)، وفلتر المنطقة يقارن الاسم بدلاً من `slug`.
- **صفحة مقدم الخدمة والتقييمات:** `BROKEN` — جدول `reviews` يحتوي 4 تقييمات حية لكن `fetchReviews()` يفشل صمتاً ويعرض **0 تقييمات**؛ وعمود رد مقدم الخدمة `provider_reply` يُعرض في الواجهة دون وجود عمود له في DB.
- **إدارة وتفاصيل الخدمات:** `PARTIALLY IMPLEMENTED` — تعمل، لكن `createServiceAction` يفرض `pricing_model: "fixed"` دائماً، مع حد 1MB للصور وغياب Pagination في `/services`.

### 6.4 الطلبات وسجل الحالات والإشعارات والتقييمات
- **إنشاء الطلب وآلة الحالات وسجل التغييرات:** `PARTIALLY IMPLEMENTED` — آلة الحالات (`pending → accepted|rejected|cancelled`, `accepted → in_progress|completed`, `in_progress → completed`) محصّنة بقفل تفاؤلي وTrigger في DB وسجل `request_status_history` غير قابل للتعديل. **لكن:** يعرض `request.customer = null` لمقدم الخدمة بسبب `profiles` RLS، ويسمح بإنشاء طلب لمقدم خدمة غير متاح/غير منشور أو بنوع تسليم غير مدعوم، ويولّد **إشعارين مكررين** عند كل انتقال حالة.
- **التقييم بعد اكتمال الخدمة (`RequestReviewSection`):** `IMPLEMENTED BUT UNVERIFIED` — محصّن على مستوى التطبيق وDB (`service_request_id NOT NULL UNIQUE`، مكتمل فقط، لا تقييم للنفس). **عيوب:** `deleteReviewAction` يمنع المدير خطأً (`review-actions.ts:493`)، `updateReviewAction` لا يتحقق من كون التقييم عدداً صحيحاً، ونصوص إنجليزية خام في `review-form.tsx`.

### 6.5 الدفع المحلي (Local Transfer Coordination — T-050)
- **طرق الدفع المحلية + شروط التحويل + رفع الإيصال + المراجعة + سجل التدقيق:** `IMPLEMENTED BUT UNVERIFIED` — تصميم أمني وقاعدة بيانات ممتازان (`provider_payment_methods`، `payment_receipts`، `payment_receipt_audit_logs`، وحاوية `payment-receipts` خاصة بـ Signed URLs لمدة 5 دقائق، وعدم قابلية تعديل الإيصال بعد مراجعته، وفصل تام بين حالة الدفع وحالة تنفيذ الطلب).
- **لماذا `UNVERIFIED` وملاحظاته:** **0 صفوف** في جميع جداول الدفع الثلاثة بقاعدة البيانات الحية؛ حد Next.js 1MB سيكسر رفع أي إيصال بين `1 MB` و`5 MB`؛ `verifyRequestPaymentParticipant` يتجاهل `admin_roles`؛ لا توجد صفحة سجل مدفوعات موحدة ولا واجهة إدارة لنزاعات الدفع؛ ومفقود من قائمة الجوال لمقدم الخدمة.

### 6.6 لوحتا مقدم الخدمة والإدارة
- **لوحة مقدم الخدمة والعميل:** `IMPLEMENTED BUT UNVERIFIED` — جميع الأرقام حقيقية من DB بدون بيانات وهمية، مع ازدواجية مسارات (`/account` vs `/customer/dashboard` و`/workspace` vs `/provider/dashboard`) ونقص `revalidatePath` بعد تحديث الطلبات والدفع.
- **لوحة الإدارة:** `PARTIALLY IMPLEMENTED` / `BROKEN` حياً — إدارة التصنيفات مكتملة الكود، وإدارة المستخدمين والنظرة العامة مكتوبة بالكامل لكنها **مكسورة/ناقصة على DB الحي بسبب عدم تطبيق هجرتَي `024` و`025`**؛ و5 أقسام أساسية (`providers/verification`, `services`, `requests`, `reviews`, `settings`) ما زالت **`MISSING`** (أزرار "قريباً" معطّلة).

---

## 7. User Roles & Permissions (أدوار المستخدمين ومصفوفة الصلاحيات)

| الصلاحية / الإجراء | الزائر (Guest) | العميل (Customer) | مقدم الخدمة (Provider) | المشرف (`moderator`) | المدير (`admin`) | حالة التنفيذ الفعلي |
| --- | :---: | :---: | :---: | :---: | :---: | --- |
| تصفح الرئيسية، البحث، التصنيفات، الخدمات، ومقدمي الخدمات المنشورين | نعم | نعم | نعم | نعم | نعم | `IMPLEMENTED & VERIFIED` *(تُكسر للزائر إذا طُبّقت `025` دون إصلاح!)* |
| عرض بيانات التواصل العامة لمقدم الخدمة (`is_phone/email_visible`) | مقصود: نعم | مقصود: نعم | نعم (لنفسه) | نعم | نعم | `BROKEN` (تمنعها RLS `profiles`) |
| تعديل الملف الشخصي ورفع الصورة | لا | نعم (لنفسه) | نعم (لنفسه) | نعم (لنفسه) | نعم | `PARTIALLY IMPLEMENTED` |
| تفعيل/تعديل الملف المهني، المؤهلات، الخدمات، المعرض، وسائل الدفع | لا | عند التفعيل | نعم (لملفه) | لا | قراءة/تعديل جزئي في DB | `PARTIALLY IMPLEMENTED` |
| إنشاء طلب خدمة لغيره وإلغاؤه وهو `pending` | لا | نعم | نعم (كعميل لغيره) | نعم (كعميل) | نعم (كعميل) | `PARTIALLY IMPLEMENTED` |
| قبول/رفض/بدء/إكمال الطلبات الواردة وتحديد شروط الدفع | لا | لا | نعم (للمسنَد له) | لا | لا | `PARTIALLY IMPLEMENTED` |
| عرض وسائل الدفع المحلية ورفع إيصال التحويل | لا | نعم (بعد قبول طلبه) | نعم (لعرض وسائله) | قراءة في DB | قراءة في DB | `IMPLEMENTED BUT UNVERIFIED` |
| تأكيد أو رفض إيصال التحويل | لا | لا (محظور) | نعم (للمسنَد له فقط) | لا | لا (قراءة فقط) | `IMPLEMENTED BUT UNVERIFIED` |
| كتابة تقييم على طلب مكتمل | لا | نعم (طلب مكتمل فقط) | لا (على نفسه) | لا | حذف محظور خطأً في Action | `PARTIALLY IMPLEMENTED` |
| دخول لوحة الإدارة (`/admin/*`) وإدارة المستخدمين والتصنيفات | لا | لا | لا | **مرفوض في `/admin`** *(تعارض مع RLS)* | نعم | `BROKEN` حياً (غياب `024`/`025`) + `NEEDS DECISION` للـ `moderator` |
| توثيق مقدمي الخدمات ومراجعة مستندات المؤهلات | لا | لا | لا | لا توجد واجهة | لا توجد واجهة | `MISSING` |

---

## 8. User Journeys (تحليل مسارات المستخدم الفعلية)

### 8.1 رحلة الزائر (Guest Journey)
- **نقطة البداية:** `/` → إعادة توجيه فورية إلى `/ar`.
- **الصفحات:** `/ar` → `/ar/categories` أو `/ar/search` أو `/ar/services` أو `/ar/providers` → `/ar/services/[id]` أو `/ar/providers/[slug]`.
- **عمليات DB:** قراءات `SELECT` عبر `anon` على `categories`, `subcategories`, `provider_profiles (is_published=true)`, `services (status='published')`, `public_profiles`, `portfolio_items`, `reviews`, `qualifications`.
- **نقاط التعطل والخطوات الناقصة:**
  - التقييمات على `/providers/[slug]` تظهر `0` دائماً بسبب خلل `reviewer:public_profiles`.
  - أزرار الهاتف/واتساب/البريد لا تظهر رغم تفعيلها من مقدم الخدمة بسبب `profiles` RLS.
  - الضغط على «إرشادات الأخصائيين» في الـ Footer يحوّله خطأً لصفحة تسجيل الدخول (`/provider/services`).
  - البحث لا يجد ما بعد أول 100 سجل وفلتر `both` وفرز التقييم معطّلان.
  - عند الضغط على «طلب الخدمة» يُحوَّل إلى `/ar/login?next=/customer/requests/new?serviceId=...&reason=request_service` بنجاح مع حفظ `serviceId` وإتاحة زر «المتابعة كزائر».

```mermaid
flowchart LR
  G1["/ -> /ar (الرئيسية)"] --> G2["/ar/search أو /ar/services أو /ar/providers"]
  G2 --> G3["/ar/services/[id] أو /ar/providers/[slug]"]
  G3 --> G4["عطل مؤكد: التقييمات 0 + التواصل مخفي (RLS)"]
  G3 --> G5["طلب الخدمة -> /ar/login?next=...&reason=request_service"]
```

### 8.2 رحلة العميل (Customer Journey)
- **نقطة البداية:** `/ar/register` (إنشاء حساب بـ 4-digit OTP) أو `/ar/login` (بريد + كلمة مرور؛ وعند نسيانها `/ar/forgot-password` بـ 4-digit OTP → `/ar/reset-password`).
- **الصفحات:** `/ar/account` (الوجهة الافتراضية الحالية) أو `/ar/customer/dashboard` → `/ar/services/[id]` → `/ar/customer/requests/new?serviceId=...` → `/ar/customer/requests/[id]`.
- **عمليات DB:** `INSERT service_requests` (`pending`) ← Trigger ينشئ صف `request_status_history` + `notifications` ← بعد قبول مقدم الخدمة: قراءة `provider_payment_methods` ← رفع إيصال إلى `payment-receipts` + `INSERT payment_receipts` + `payment_receipt_audit_logs` + `notifications` ← بعد `completed`: `INSERT reviews` + `review_received` notification.
- **نقاط التعطل:**
  - التوجيه بعد الدخول يذهب إلى `/account` الفقيرة بدلاً من `/customer/dashboard`.
  - رفع إيصال دفع أو صورة شخصية `> 1 MB` يفشل بـ `HTTP 413`.
  - بيانات تواصل وصورة مقدم الخدمة داخل الطلب مخفية بسبب `profiles` RLS.
  - دورة إنشاء الحساب والدفع المحلي والتقييم لم تُختبر E2E حياً بعد.

```mermaid
flowchart TD
  C1["/ar/register (4-digit OTP) أو /ar/login"] --> C2["/ar/account (تشتت مع /ar/customer/dashboard)"]
  C2 --> C3["/ar/services/[id] -> /ar/customer/requests/new"]
  C3 --> C4["INSERT service_requests (pending)"]
  C4 --> C5["قبول مقدم الخدمة (accepted)"]
  C5 --> C6["/ar/customer/requests/[id]: عرض وسائل الدفع ورفع إيصال (عطل >1MB)"]
  C6 --> C7["إكمال الخدمة (completed) -> RequestReviewSection (INSERT reviews)"]
```

### 8.3 رحلة العميل المتحول إلى مقدم خدمة (Customer → Provider Onboarding)
- **نقطة البداية:** `/ar/account` أو `/ar/customer/dashboard` أو زر «قدّم خدماتك الآن» → `/ar/workspace` (نفس الحساب الموحّد).
- **الصفحات:** `/ar/workspace` (`ProviderOnboardingJourney` من 5 مراحل) → `/ar/workspace/profile` → `/ar/provider/services/new` → `/ar/provider/payment-methods` → `/ar/provider/portfolio`.
- **عمليات DB:** `UPSERT provider_profiles` (`is_published: false` كمسودة) → `INSERT services` → `UPDATE provider_profiles (is_published: true)` → اختيارياً `INSERT qualifications` (`provider-documents`) و`provider_payment_methods` و`portfolio_items`.
- **نقاط التعطل:**
  - فشل النشر إذا كانت الخدمة الأولى `custom_quote` (`onboarding.ts:93-106`).
  - فشل رفع مستندات المؤهلات أو صور الخدمات/المعرض `> 1 MB`.
  - لا يوجد مسار إداري لمراجعة وتوثيق المؤهلات (`verification_status` يبقى `unverified` دائماً).

### 8.4 رحلة مقدم الخدمة (Provider Journey)
- **نقطة البداية:** `/ar/provider/dashboard` أو `/ar/workspace`.
- **الصفحات:** `/ar/provider/services`، `/ar/provider/portfolio`، `/ar/provider/payment-methods`، `/ar/provider/requests` → `/ar/provider/requests/[id]`.
- **عمليات DB:** قراءة `service_requests` ← `UPDATE service_requests.status` (`accepted`/`rejected`/`in_progress`/`completed`) ← `UPDATE agreed_amount/payment_timing` ← معاينة Signed URL لـ `payment-receipts` ← `UPDATE payment_receipts.status` (`confirmed`/`rejected`) ← Triggers تسجّل `request_status_history` و`payment_receipt_audit_logs` و`notifications`.
- **نقاط التعطل:**
  - **حرج:** في `/provider/requests` و`/provider/requests/[id]` يظهر العميل `null` بسبب `profiles` RLS.
  - **مكرر:** إرسال إشعارين مكررين عند كل انتقال حالة طلب.
  - **جوال:** غياب رابط `/provider/payment-methods` و`/workspace/profile` من قائمة الجوال و`UserMenu`.
  - **تعارض:** إذا عُلّق حساب العميل لاحقاً، هجرة `025` تمنع مقدم الخدمة النشط من إكمال أو إغلاق الطلب المفتوح.

### 8.5 رحلة الإدارة (Admin Journey)
- **نقطة البداية:** ترقية يدوية عبر SQL (`profiles.role = 'admin'`) → `/ar/login` → `/ar/admin` → `/ar/admin/dashboard`.
- **الصفحات:** `/ar/admin/dashboard` → `/ar/admin/users` → `/ar/admin/users/[id]` و`/ar/admin/categories`.
- **عمليات DB:** قراءة إحصائيات الجداول، استدعاء `admin_list_users` / `admin_get_user_detail` / `admin_set_user_account_status` + `admin_audit_logs`، وCRUD على `categories`/`subcategories`.
- **نقاط التعطل:**
  - **عائق P0 حي:** `admin_roles` و`admin_audit_logs` وأعمدة `account_status` ودوال `025` **غير موجودة أصلاً في قاعدة البيانات الحية!**
  - فقدان رابط لوحة الإدارة في `UserMenu` و`MobileNavigation` عند زيارة صفحات `(customer)` و`(provider)`.
  - غياب 5 وحدات إدارية كاملة (توثيق مقدمي الخدمات، إدارة الخدمات، الطلبات، التقييمات، الإعدادات) وإشراف نزاعات الدفع.

---

## 9. Database & Supabase Audit (تدقيق قاعدة البيانات وSupabase)

### 9.1 مطابقة الجداول والهجرات: الكود المحلي مقابل قاعدة البيانات الحية (`ocokitggghbaienhgqgs`)
- **في المستودع (`supabase/migrations/`):** 22 ملف SQL (منها `024_admin_roles.sql` نسخة مكررة حرفياً من `20261110000024_admin_roles.sql` ببصمة SHA-256 متطابقة، وملفان ببادئة 3 أرقام `024_` و`025_` يسبقان `20261110000001_` أبجدياً فيكسران `supabase db reset`/`push`!) + ملف `supabase/full_setup.sql` فارغ (`0 bytes`).
- **في قاعدة البيانات الحية:** توجد **16 جدولاً** و**2 Views** (`public_profiles`, `public_qualifications`) — و**يغيب جدولان كاملان** موجودان في الكود (`public.admin_roles` و`public.admin_audit_logs`) و**5 أعمدة على `profiles`** (`email`, `account_status`, `suspended_at`, `suspended_by`, `suspension_reason`) و**كل دوال وRPCs الهجرتين `024` و`025`**!
- **جدول سجل الهجرات (`supabase_migrations`):** يسجل فقط هجرتَين (`email_otp_challenges` و`email_otp_recovery_purpose`) لأن الهجرات السابقة طُبّقت يدوياً عبر SQL Editor.

### 9.2 جدول ربط الوظائف بقاعدة البيانات وحالة التنفيذ الفعلي

| الوظيفة | الجداول المرتبطة | الاتصال الفعلي | حالة التنفيذ | الملاحظات |
| --- | --- | --- | --- | --- |
| المصادقة ورمز OTP (4 أرقام) | `auth.users`, `public.profiles`, `public.email_otp_challenges` | متصل حياً (`service_role` + SSR) | `IMPLEMENTED & VERIFIED` | الجدول حي ومؤمَّن بـ RLS مغلق (2 صفوف مُختبرة حياً). يحتاج جعل عداد `attempts` ذرياً في SQL. |
| الملف الشخصي والخصوصية | `public.profiles`, `public.public_profiles`, `public.locations`, `storage.avatars` | متصل حياً (`12` صفاً، `26` موقعاً) | `PARTIALLY IMPLEMENTED` | عطل RLS يمنع إظهار `phone`/`contact_email` للآخرين؛ مستخدم واحد في `auth.users` (13) بلا صف في `profiles` (12). |
| الملف المهني والمؤهلات | `public.provider_profiles`, `public.qualifications`, `public.public_qualifications`, `storage.provider-documents` | متصل حياً (`6` مقدمين، `9` مؤهلات) | `PARTIALLY IMPLEMENTED` | سياسة `qualifications` تكشف `document_storage_path` للـ `anon`؛ `public_qualifications` View من نوع `SECURITY DEFINER` (`ERROR` في Advisor). |
| التصنيفات والمواقع | `public.categories`, `public.subcategories`, `public.locations` | متصل حياً (`11` تصنيفاً، `21` فرعياً) | `IMPLEMENTED & VERIFIED` | مفتاح مركب `(id, category_id)` يضمن اتساق التخصص الفرعي مع التصنيف. |
| الخدمات | `public.services`, `storage.service-images` | متصل حياً (`12` خدمة) | `PARTIALLY IMPLEMENTED` | أعمدة مكررة (`delivery_mode` + `delivery_type` و`location_id` + `city`/`area`)؛ `fk_services_subcategory_category` بلا فهرس؛ `sync_service_publication_status` بلا `SET search_path`. |
| معرض الأعمال | `public.portfolio_items`, `storage.portfolio` | متصل حياً (`7` أعمال) | `PARTIALLY IMPLEMENTED` | يعمل حياً؛ ينقصه فحص URL عند الإدراج وتنظيف آمن بعد تحديث DB. |
| البحث والاكتشاف | `provider_profiles`, `services`, `categories`, `public_profiles` | متصل حياً (بدون استخدام فهارس DB!) | `PARTIALLY IMPLEMENTED` | الفهارس الخمسة (`pg_trgm` و`GIN`) غير مستخدمة إطلاقاً لأن البحث يتم في الذاكرة لآخر 100 صف فقط. |
| الطلبات وسجل الحالات | `public.service_requests`, `public.request_status_history` | متصل حياً (`10` طلبات، `27` سجل حالة) | `PARTIALLY IMPLEMENTED` | تعليق الجدول ما زال يذكر `MASARIK`؛ `profiles` RLS يخفي العميل عن مقدم الخدمة؛ `as never` بسبب نقص `database.ts`. |
| التقييمات والمراجعات | `public.reviews` | متصل حياً (`4` تقييمات) | `BROKEN` (في العرض) / `PARTIALLY IMPLEMENTED` (في الإنشاء) | `fetchReviews()` في `/providers/[slug]` يفشل بسبب join مع View `public_profiles`؛ محصّنة بـ Trigger و`UNIQUE(service_request_id)` عند الإنشاء. |
| الإشعارات | `public.notifications` | متصل حياً (`27` إشعاراً) | `PARTIALLY IMPLEMENTED` | إشعارات مكررة عند تغيير حالة الطلب + ثغرة `createNotificationAction` + سياسة `INSERT` للطرف المشارك تسمح بتزوير العنوان والنوع. |
| الدفع المحلي والإيصالات | `provider_payment_methods`, `payment_receipts`, `payment_receipt_audit_logs`, `storage.payment-receipts` | الجداول والحاوية الخاصة موجودة حياً (`0` صفوف) | `IMPLEMENTED BUT UNVERIFIED` | لم يُختبر حياً بعد؛ سياساته تستدعي `public.is_admin()` ذات التعارض إذا طُبّقت `024`. |
| لوحة الإدارة وتعليق الحسابات | `public.admin_roles`, `public.admin_audit_logs`, `profiles.account_status` | **غير موجودة في Supabase الحي!** | `BROKEN` | الهجرتان `024` و`025` غير مطبّقتين حياً، وتطبيقهما كما هما يكسر `anon` ويسبب overload في `is_admin()`. |

### 9.3 حاويات التخزين الحية (Supabase Storage Buckets)

| الحاوية (Bucket) | النوع (`public`) | الحد الأقصى للحجم | الصيغ المسموحة | تقييم الأمان |
| --- | :---: | :---: | --- | --- |
| `avatars` | عام (`true`) | `2 MB` | `jpeg, png, webp` | جيد (مجلد لكل `auth.uid()`). ينقصه فحص `is_account_active` وحذف الصور القديمة. |
| `service-images` | عام (`true`) | `5 MB` | `jpeg, png, webp` | جيد. ينقصه فحص `is_account_active` وتنظيف الرفع الفاشل. |
| `portfolio` | عام (`true`) | `5 MB` | `jpeg, png, webp` | جيد. ينقصه فحص `is_account_active`. |
| `provider-documents` | **خاص (`false`)** | `5 MB` | `pdf, jpeg, png, webp` | **ممتاز كحاوية** (المالك والمشرف/المدير فقط)، لكن مساراته مسرّبة في RLS جدول `qualifications`. |
| `payment-receipts` | **خاص (`false`)** | `5 MB` | `jpeg, png, webp, pdf` | **ممتاز** (مقيّد بطرفي الطلب والمشرف/المدير، ويُعرض بـ Signed URL لمدة 5 دقائق). |

### 9.4 نتائج Supabase Advisors الحية (Security & Performance)
- **Security Advisors الحية:**
  - `2 × ERROR` (`security_definer_view`): العارضان `public.public_profiles` و`public.public_qualifications` معرّفان بـ `SECURITY DEFINER`.
  - `1 × WARN` (`function_search_path_mutable`): الدالة `public.sync_service_publication_status` تفتقد `SET search_path`.
  - `1 × WARN` (`extension_in_public`): الامتداد `pg_trgm` مثبّت في `public`.
  - `9 × WARN` (`anon_security_definer_function_executable`) و`10 × WARN` (`authenticated_security_definer_function_executable`): دوال `SECURITY DEFINER` (`check_service_request_eligibility`, `current_user_role`, `handle_new_auth_user`, `handle_service_request_notification`, `is_admin`, `is_moderator_or_admin`, `protect_*`, `is_account_active`) قابلة للاستدعاء عبر `/rest/v1/rpc/*`.
  - `1 × WARN` (`auth_leaked_password_protection`): حماية كلمات المرور المسربة (HaveIBeenPwned) معطّلة في Supabase Auth.
  - `1 × INFO` (`rls_enabled_no_policy`): مقصود وآمن على `public.email_otp_challenges` (مغلق لـ `service_role` فقط).
- **Performance Advisors الحية:**
  - `25 × WARN` (`auth_rls_initplan`): 25 سياسة RLS تعيد تقييم `auth.uid()` لكل صف بدلاً من `(select auth.uid())`.
  - `2 × INFO` (`unindexed_foreign_keys`): `qualifications.verified_by` و`services(subcategory_id, category_id)`.
  - `22 × INFO` (`unused_index`): متوقعة لقلة الصفوف حالياً + عدم استخدام فهارس البحث.

---

## 10. Authentication Audit (تدقيق المصادقة المتعمق)

| محور المصادقة | التنفيذ الفعلي | الحالة | الملاحظات والأدلة |
| --- | --- | --- | --- |
| تسجيل الدخول | بريد إلكتروني + كلمة مرور فقط (`loginAction` في `src/features/authentication/actions.ts:110-191`) | `IMPLEMENTED & VERIFIED` | تمت إزالة تبويب OTP بناءً على طلب المالك؛ يفحص `profiles.is_active` ويدعم تفعيل الحساب غير المؤكد. |
| إنشاء حساب + OTP 4 أرقام | `registerAction` (`actions.ts:201-307`) + `otp-service.ts` + `otp-mailer.ts` (Gmail SMTP / Resend) | `IMPLEMENTED BUT UNVERIFIED` | يستخدم `admin.auth.admin.createUser` ويحذف الحساب إذا فشل البريد. يتطلب `SUPABASE_SERVICE_ROLE_KEY` + `SMTP_*` أو `RESEND_API_KEY`. |
| نسيان كلمة المرور بـ OTP 4 أرقام | `forgotPasswordAction` (`actions.ts:310-377`) → `EmailOtpVerification` (`mode="recovery"`) → `verifyEmailOtpAction` → `/[locale]/reset-password` | `IMPLEMENTED & VERIFIED` | تم التحقق حياً من إرسال بريد دليلك بـ 4 أرقام بدون Magic Link أو Vercel، ورفض `0000`، وقبول الرمز الصحيح واستهلاكه (`consumed_at`). |
| قيد Supabase للـ 4 أرقام | Supabase يرفض `< 6` (`Must be greater or equal to 6`)؛ الحل: جدول `email_otp_challenges` المملّح + `generateLink` + SSR `verifyOtp` | `IMPLEMENTED & VERIFIED` | آمن معمارياً ومربوط بجلسة Supabase Auth حقيقية — لكنه يحتاج **إصلاحين أمنيين**: عداد محاولات ذري في SQL و`OTP_HASH_SECRET` مستقل. |
| الجلسة والاستمرار والتحديث | `@supabase/ssr` كوكيز HTTP + تجديد تلقائي في `src/lib/supabase/middleware.ts:187` | `IMPLEMENTED & VERIFIED` | يعتمد `getUser()` على الخادم وليس `getSession()` (أفضل ممارسة أمنية). |
| حماية المسارات والتعليق | `PROTECTED_ROUTE_PREFIXES` + `GUEST_ONLY_AUTH_ROUTES` + `sanitizeRedirectPath` | `PARTIALLY IMPLEMENTED` | حماية المسارات والـ Open Redirect قوية، لكن توجد 4 ثغرات في تطبيق `is_active = false` (الصفحات العامة، `/auth/callback`، `updatePasswordAction`، و`signOut()` الصامت داخل Server Component) وتنفيذ مزدوج في `middleware.ts` + `proxy.ts` على `/admin`. |
| إعدادات Supabase Dashboard | `Site URL = https://masarak-hm.vercel.app`، 9 Redirect URLs، `MAILER_OTP_LENGTH=6`، `MAILER_OTP_EXP=600` | `PARTIALLY IMPLEMENTED` | محفوظة وموثّقة بعد Reload؛ فقط `Custom SMTP` وقوالب `/auth/templates` في لوحة Supabase لم تُحفظ بسبب انتهاء جلسة اللوحة *(لا تؤثر على تدفق الـ 4 أرقام الذي يرسل مباشرة عبر خادم دليلك)*. |

---

## 11. UI/UX Audit (تدقيق تجربة المستخدم والهوية البصرية)

### 11.1 نقاط القوة المؤكدة
- **الهوية البصرية الحالية (Petrol Blue & Silver):** متماسكة وعصرية (`#102A36`, `#17485A`, `#34798A`, `#C5D4D9`, `#F4F7F8` في الفاتح؛ `#0A151B`, `#142B35`, `#34798A`, `#78B2BE` في الداكن)، ولا حاجة لتغييرها.
- **خط Cairo:** مستضاف محلياً بصيغة WOFF2 متغيرة (`81.4 KB` فقط)، ومضبوط بارتفاع سطر مثالي للعربية (`1.7`) مقابل الإنجليزية (`1.62`) و`letter-spacing: 0` في RTL.
- **ثنائية اللغة والاتجاه:** تطابق تام `2,111 / 2,111` مفتاحاً بين `ar.json` و`en.json`، وصفر أخطاء خصائص فيزيائية (`ml-/mr-/pl-/pr-`) في كامل المشروع.
- **منع وميض المظهر (No Background FOUC):** سكريبت `THEME_INIT_SCRIPT` في `src/app/[locale]/layout.tsx:27` يضبط `.dark` قبل الرسم الأولي.

### 11.2 مشكلات تجربة المستخدم والتصميم المؤكدة بالأدلة
1. **حرج (`P0`) — تباين `text-destructive` غير مقروء في الوضع الداكن (`1.42:1`):** `src/styles/globals.css:341, 419, 424` تضبط `--palette-error: #29434d` (نفس لون الحدود الداكنة!) فتظهر كل أخطاء النماذج وأزرار تسجيل الخروج والحذف بلون داكن فوق خلفية `#142b35` في **127 موضعاً**!
2. **أحادية ألوان الحالات الدلالية (`Semantic Colors`):** جميع حالات النجاح والتحذير والمعلومة والخطأ (`--success`, `--warning`, `--info`, `--destructive` في `globals.css:127-130, 339-342`) بدرجات البترولي والفضي فقط دون تمييز بصري واضح بين الأخضر والأصفر والأحمر.
3. **تنبيه الخطأ ملوّن بالأخضر في معرض الأعمال:** `src/features/portfolio/components/portfolio-manager.tsx:218-222` يفرض `border-success/40 bg-success-subtle` حتى عند `feedback.type === "error"`.
4. **أيقونة غير مرئية في الوضع الفاتح:** `src/app/[locale]/(customer)/account/page.tsx:156` يستخدم `bg-accent/20 text-accent-foreground` (أيقونة بيضاء على خلفية فاتحة `#D6E4E8` بتباين `~1.3:1`).
5. **تشتت نقاط الدخول (`IA / Navigation Split`):** العميل يُوجَّه بعد الدخول إلى `/account` بينما القوائم تقود إلى `/customer/dashboard`؛ ومقدم الخدمة تتوزع أدواته بين `/workspace` و`/provider/dashboard` (وتتكرر لوحة وسائل الدفع في `/workspace` و`/provider/payment-methods`).
6. **تسرّب نصوص خام/غير مترجمة:**
   - `"عميل موثق"` بالعربية داخل النسخة الإنجليزية (`src/features/providers/queries.ts:517`).
   - نصوص إنجليزية خام في `request-form.tsx:78-82`، `review-form.tsx:71,73,204`، أدوار خام `{role}` في `account/page.tsx:138` و`dashboard-sidebar.tsx:195` و`admin-header.tsx:65`، و`pagination.tsx:13,97,120,152`.
7. **غياب جرس الإشعارات في الصفحات العامة للمستخدم المسجّل:** `PublicHeader` (`public-header.tsx:161`) يقبل `notificationsSlot` لكن لا `page.tsx` ولا `(public)/layout.tsx` يمرّره.
8. **13 عنصر `<select>` خام** (في الدفع، التسجيل المهني، المؤهلات، والملف الشخصي) لا تتناسق مع مكونات Radix `<Select>` في الوضع الداكن؛ و`--font-mono` (`globals.css:254`) يعيد خط `Cairo` المتناسب بدلاً من خط أحادي العرض لأرقام الحسابات والرموز؛ ووميض أيقونة `ThemeToggle` في الوضع الفاتح (`theme-toggle.tsx:33`).

---

## 12. Responsive & Accessibility Audit (التوافق مع الشاشات وإتاحة الوصول WCAG 2.1)

### 12.1 التوافق مع الهاتف والكمبيوتر (Responsive Audit)
- **نقاط القوة:** جداول الإدارة تملك بديل بطاقات جوال + `overflow-x-auto`؛ قائمة الجوال تعمل عبر Portal مع قفل تمرير؛ الشبكات تتكيف بسلاسة إلى عمود واحد.
- **المشكلات المؤكدة:**
  - **تجاوز قائمة الإشعارات لعرض شاشة الجوال:** `src/features/notifications/components/notification-dropdown.tsx:195` يثبت `w-80` (`320px`) بدون `max-w-[calc(100vw-2rem)]` فيتجاوز حافة الشاشة في الهواتف الصغيرة (`320–375px`).
  - **فقدان روابط أساسية لمقدم الخدمة على الجوال:** لأن `DashboardSidebar` مخفي (`hidden lg:flex`)، و`MobileNavigation` (`mobile-navigation.tsx:323-389`) و`UserMenu` (`user-menu.tsx:188-225`) لا يحتويان على `/provider/payment-methods` أو `/workspace/profile` أو `/profile/edit`.
  - **أهداف لمس صغيرة (`< 40px`):** أزرار `size-7`/`h-7` (`28px`) في `category-table.tsx:730`، `request-payment-panel.tsx:871,909`، `request-review-section.tsx:150`، و`subcategory-manager.tsx:840`.
  - **جذر 404 (`src/app/not-found.tsx`):** يعمل بالوضع الفاتح وبالعربية فقط دون `THEME_INIT_SCRIPT`.

### 12.2 إتاحة الوصول (Accessibility — WCAG 2.1)
- **نقاط القوة:** حلقات `:focus-visible` عامة؛ دعم ممتاز لـ `prefers-reduced-motion` عبر CSS/Motion/Lenis/GSAP؛ جميع صور `<img>` تملك `alt`؛ لا توجد عناصر `div`/`span` قابلة للنقر بدون دلالة.
- **مخالفات WCAG المؤكدة بالأدلة:**
  1. **حرج (WCAG 1.4.3):** تباين `text-destructive` = `1.42:1` في الوضع الداكن (127 موضعاً) وتباين أيقونة `/account` = `1.3:1` في الوضع الفاتح.
  2. **حرج (WCAG 2.4.1 / HTML5):** **عناصر `<main>` متداخلة (`<main><main>`) في ~25 صفحة وحدود تحميل/خطأ** لأن `PublicLayout`/`CustomerLayout`/`ProviderLayout` تنشئ `<main>` بينما الصفحات الداخلية تعيد إنشاء `<Container as="main">`.
  3. **متوسط (WCAG 2.4.1):** **صفر روابط «تخطّ إلى المحتوى الرئيسي» (Skip to Content)** في كل التخطيطات.
  4. **متوسط (WCAG 2.4.3):** غياب **Focus Trap** فعلي عند الضغط على `Tab` داخل `MobileNavigation` (`mobile-navigation.tsx:148-160`) و`MediaLightbox` (`media-lightbox.tsx:162-166` رغم تعليق يدعي وجوده في السطر 47!).
  5. **متوسط (WCAG 2.4.3):** الشريط الجانبي للإدارة على الجوال (`admin-sidebar.tsx:162-168`) يُزاح خارج الشاشة بـ `-translate-x-full` دون `inert` أو `aria-hidden` فيبقى قابلاً للتركيز عبر لوحة المفاتيح وهو مغلق!
  6. **متوسط (WCAG 4.1.2):** 3 مفاتيح `<Switch>` بلا `aria-label` أو `<Label htmlFor>` (`provider-workspace-dashboard.tsx:335,356` و`provider-payment-methods-manager.tsx:403`)، و`role="dialog"` لقائمة الإشعارات بلا `aria-label` (`notification-dropdown.tsx:174-175`).
  7. **منخفض (WCAG 1.3.1):** `AlertTitle` (`alert.tsx:46`) يثبت `<h5>` مما يكسر تسلسل العناوين، و`admin-header.tsx:43` يضع `<h1>` في الرأس الثابت بينما عناوين صفحات الإدارة `<h2>`.

---

## 13. Security Audit (التدقيق الأمني الشامل)

> **التزام السرية:** تم التحقق من عزل أسرار الخادم ولم يتم تضمين أي مفاتيح API أو كلمات مرور أو قيم `.env.local` داخل هذه الوثيقة.

### 13.1 نقاط القوة الأمنية المؤكدة
- [x] **عزل الأسرار:** `SUPABASE_SERVICE_ROLE_KEY`، `SMTP_PASS`، `RESEND_API_KEY`، و`OTP_HASH_SECRET` محصورة بالخادم (`src/lib/env.ts`، `src/lib/supabase/admin.ts`، `src/lib/email/otp-mailer.ts`) مع فحص صريح يرمي خطأ إذا وُجد `NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY`، وملف `.env*` مستثنى في `.gitignore`.
- [x] **ترويسات HTTP الأساسية (`next.config.ts:47-62`):** مفعّلة بالكامل (`X-Content-Type-Options: nosniff`، `X-Frame-Options: SAMEORIGIN`، `Referrer-Policy: strict-origin-when-cross-origin`، `Permissions-Policy`، `Strict-Transport-Security`، و`poweredByHeader: false`).
- [x] **حماية Open Redirect:** دالة `sanitizeRedirectPath` (`src/lib/supabase/middleware.ts:97-136`) ترفض `http://` و`//` و`\` و`://` وتطبع المسار وتمنع حلقات التوجيه.
- [x] **فحص التوقيع الثنائي لرفع الملفات (`Magic Bytes`):** جميع معالجات الرفع الـ 5 تتحقق من MIME + الحجم + البايتات السحرية (JPEG/PNG/WebP/PDF)، كما أن حاويتي `payment-receipts` و`provider-documents` **خاصتان (`public = false`)**.
- [x] **RLS مفعّل على جميع الجداول الحية الـ 16** (بما فيها `email_otp_challenges` المغلق تماماً عن `anon`/`authenticated`).

### 13.2 الثغرات والمخاطر الأمنية المؤكدة بالأدلة

| # | الخطورة | الثغرة / المشكلة | الدليل (`file:line`) | التأثير والإصلاح المقترح |
| :---: | :---: | --- | --- | --- |
| **S-01** | **HIGH** | **سباق TOCTOU غير ذري في عداد محاولات OTP (4 أرقام) + تعداد الحسابات** | `src/features/authentication/otp-service.ts:267-324`، `constants.ts:14-20`، `actions.ts:248-257, 352-363` | زيادة `attempts` تتم بـ Read-Modify-Write في Node.js؛ طلبات متوازية على فضاء 10,000 رمز يمكنها تجاوز حد الـ 5 محاولات وتوليد جلسة `magiclink` كاملة! كما يقع `otp-service.ts:45` على `SUPABASE_SERVICE_ROLE_KEY` كمفتاح HMAC احتياطي، و`resendEmailOtpAction(signup)` لا يرفض الحساب المؤكد مسبقاً. **الحل:** دالة SQL ذرية `UPDATE ... SET attempts = attempts + 1 WHERE ... AND attempts < max_attempts` + `OTP_HASH_SECRET` إلزامي + Rate Limit حسب IP + مراجعة سياسة تعداد البريد (قرار المالك). |
| **S-02** | **HIGH** | **تجاوز تعليق المدير (`Suspended Admin Bypass`) في الكود وSQL** | `src/features/admin/lib/admin-permissions.ts:29-56`، `supabase/migrations/024_admin_roles.sql:62-82` | عند `profile.is_active === false` ينتقل الكود في السطر 47 لفحص `admin_roles.is_active = true` دون التحقق من `profile.is_active`! ونفس الثغرة في دالة SQL `public.is_admin(uuid)` بالسطر 76. **الحل:** إعادة `false` فوراً إذا كان `!profile?.is_active` في الكود وSQL وتوحيد الفحص على `is_active_admin()`. |
| **S-03** | **HIGH** | **دوال `"use server"` مكشوفة بلا تحقق هوية (تزوير إشعارات + تمرير `userId` من العميل)** | `src/features/notifications/actions/notification-actions.ts:270-536`، `src/features/requests/actions/request-actions.ts:742-789`، `src/features/portfolio/actions/portfolio-actions.ts:665-685` | `createNotificationAction` و`notifyRequestStatusChangedAction` مصدّرتان كـ Server Actions بدون `getCurrentAuthUser()`؛ أي مستخدم لديه طلب سابق مع طرف آخر يستطيع حقن إشعار مزور (مثلاً `payment_confirmed`) في صندوقه! كما تقبل `getServiceRequestInitData(serviceId, userId)` معرّف مستخدم من العميل. **الحل:** نقل الدوال المساعدة الداخلية خارج ملفات `"use server"` إلى ملفات `import "server-only"`، وإلغاء سياسة `INSERT` المباشرة على `notifications` لصالح Triggers/RPCs فقط. |
| **S-04** | **HIGH** | **كشف مسارات مستندات المؤهلات الخاصة عبر RLS الجدول الأساسي** | `supabase/migrations/20261110000007_provider_profile_management.sql:176-188` | سياسة `qualifications_select_published_provider_or_owner_or_staff` تسمح لـ `anon` بقراءة كل أعمدة `public.qualifications` (بما فيها `document_storage_path` و`document_file_name`) مباشرة عبر PostgREST رغم وجود العرض `public_qualifications`. *(ملفات البايتات نفسها محمية في bucket خاص)*. **الحل:** حصر SELECT على الجدول الأساسي بالمالك والموظفين فقط والاعتماد على العرض الآمن للعامة. |
| **S-05** | **HIGH** | **دوال `SECURITY DEFINER` مكشوفة عبر `/rest/v1/rpc/*` + `2 × ERROR` Security Definer Views + تعارض `is_admin()`** | Supabase Security Advisor الحي + `005:42-73`، `024:62-82, 136-184`، `025:302-319` | `public_profiles` و`public_qualifications` مبلَّغ عنهما كـ **`ERROR` (`security_definer_view`)**؛ و9–10 دوال `SECURITY DEFINER` (منها `is_account_active(uuid)` و`is_admin(uuid)`) قابلة للاستدعاء عبر RPC لتعداد المديرين أو الحسابات الموقوفة؛ وتعارض 0-arg و1-arg في `is_admin()` يجعل سياسات `026` و`027` تتجاهل `admin_roles`. **الحل:** `REVOKE ALL FROM PUBLIC, anon`، تحويل الـ Views إلى `security_invoker = true` مع سياسة أعمدة آمنة أو RPC محدد، وإزالة الازدواج في `is_admin`. |
| **S-06** | **MEDIUM** | **فجوات إنفاذ تعليق المستخدمين (`is_active = false`) ومنطق Fail-Open** | `src/lib/supabase/middleware.ts:194-219`، `src/proxy.ts:123`، `authentication/queries.ts:184-203`، `actions.ts:390-465`، `auth/callback/route.ts:55-72`، وهجرات التخزين `006/007/009/016` | عدة حراس تعتبر `profile === null` أو خطأ الاستعلام حساباً نشطاً (`fail-open`)؛ و`middleware` لا يفحص `is_active` في الصفحات العامة؛ و`updatePasswordAction` و`/auth/callback` لا يفحصانه؛ وحاويات التخزين الـ 4 وجدول `notifications` لا تمنع المستخدم الموقوف خلال صلاحية JWT (ساعة). **الحل:** اعتماد Fail-Closed، وإلغاء جلسات الموقوف فور التعليق (`admin.auth.admin.signOut` / `ban_duration`)، وإضافة `is_account_active` لسياسات التخزين. |
| **S-07** | **MEDIUM** | **حقن/كسر مرشّحات PostgREST `.or()` (5 مواضع)** | `users/actions.ts:137`، `providers/actions.ts:196,919`، `services/actions.ts:369,685` | إدراج نص المدينة من المستخدم مباشرة داخل `.or(\`name_ar.eq.${normalizedCity},name_en.eq.${normalizedCity}\`)` ينكسر مع الفواصل أو علامات الاقتباس (`Sana'a`) أو يسمح بتلاعب في المرشح. **الحل:** استعلام منفصل أو `in` أو مطابقة مع قاموس المدن المعتمد. |
| **S-08** | **MEDIUM** | **`image_url` نصي بلا تحقق في معرض الأعمال + أسماء ملفات غير مطهّرة + `Math.random()`** | `portfolio-actions.ts:131, 268-270`، `providers/actions.ts:622, 642`، `services/actions.ts:123` | قبول `existingImageUrl` من `FormData` بلا فحص بروتوكول/نطاق يسمح بحفظ روابط خارجية أو غير آمنة؛ واستخدام `Math.random()` بدل `crypto.randomUUID()`. |
| **S-09** | **MEDIUM** | **غياب Rate Limiting على `/api/search` + غياب `CSP` + الثقة بـ `request.nextUrl.origin` + تسريب `error.message` الخام** | `api/search/route.ts:25-117`، `next.config.ts:41-45`، `auth/callback/route.ts:37`، `portfolio/notification/request/review/admin actions` | `/api/search` مستثنى من الـ middleware وبدون Cache أو Rate Limit (عرضة لإغراق DB)؛ غياب Content-Security-Policy؛ تسريب رسائل Postgres الخام للعميل في 10+ مواضع؛ وتفعيل HaveIBeenPwned (Leaked Password Protection) معطّل في Supabase Auth. |
| **S-10** | **LOW** | **كود ميت يوسّع سطح الهجوم + بريد شخصي في القوالب** | `src/features/categories/actions.ts` (8 Server Actions ميتة)، `.env.example:44,46`، `supabase/config.toml:51,53`، `src/config/site.ts:19-23` | حذف الـ Server Actions الميتة واستبدال البريد الشخصي `moha12nadd@gmail.com` وبيانات `ownerDemo` بقيم عامة قبل الإطلاق. |

---

## 14. Performance Audit (تدقيق الأداء والتحميل)

| المجال | الملاحظة المؤكدة بالأدلة | الأثر الفعلي | التحسين المقترح |
| --- | --- | --- | --- |
| **الحزمة البرمجية و`SmoothScrollProvider`** | `src/app/[locale]/layout.tsx:120` يغلف **كل الصفحات** بـ `SmoothScrollProvider`، مما يحمّل `lenis` + `gsap` + `ScrollTrigger` ويشغّل حلقة `gsap.ticker` RAF دائمة على كل صفحة كمبيوتر (حتى `/login` و`/admin` ولوحات التحكم!) رغم أن GSAP مستخدم فقط في الرئيسية. إجمالي `.next/static/chunks` هو `2,751 KB` مع مكونات عميل ضخمة غير مقسّمة (`provider-onboarding-journey.tsx` 95.8 KB، `header-search.tsx` 78.3 KB، `request-payment-panel.tsx` 70.4 KB). | استهلاك CPU وJS غير مبرر على جميع الصفحات وتباطؤ TTI. | حصر `SmoothScrollProvider` في الصفحة الرئيسية فقط (`src/app/[locale]/page.tsx`) واستخدام `next/dynamic` للنماذج الثقيلة والـ Lightbox. |
| **تحسين الصور (`next/image`)** | **`0` استخدام لـ `next/image`** مقابل **`14` وسم `<img>` خام** في `src/`، وغياب `images.remotePatterns` في `next.config.ts`. | تحميل صور بأحجام أصلية (تصل إلى 5 MB) بدون تحويل WebP/AVIF أو `srcset` متجاوب أو منع CLS. | إضافة نطاق Supabase Storage في `next.config.ts` واستبدال `<img>` بـ `next/image` مع `sizes` مناسبة. |
| **استعلامات مكررة (`generateMetadata` + Auth Round-trips)** | `providers/[slug]/page.tsx:24,74` و`services/[id]/page.tsx:25,82` تستدعيان دالة الجلب الكاملة **مرتين** بلا `React.cache()` (~16–20 استعلاماً لكل زيارة). ومسارات `/admin/*` تكرر `getUser()` + `profiles` حتى **5 مرات** في الطلب الواحد (`middleware` → `proxy` → `admin/layout` → `page` → `action`)! و`customer/provider dashboard` تستدعي `getCurrentAuthUser()` 3 مرات. | زمن استجابة TTFB مرتفع وإهدار اتصالات Supabase Auth وPostgres. | تغليف دوال القراءة بـ `React.cache()`، منع تنفيذ `proxy.ts` بعد redirect، وتمرير السياق المُتحقَّق منه دون إعادة فحصه 5 مرات. |
| **الجلب المفرط والفهارس غير المستغلة** | **83 استدعاء `.select("*")`**, بحث داخل الذاكرة بسقف 100 صف يتجاهل 5 فهارس `pg_trgm`/`GIN`, استعلامات `getCustomerRequests`/`getProviderRequests` بلا `.limit()` (تُقص لاحقاً لـ 5 في اللوحات!), وحلقات 1,000 صف في `admin/categories/actions/category-actions.ts:309-371` لحساب العدادات في JS. | تدهور حاد في الأداء عند تجاوز 100–500 سجل وفقدان نتائج البحث الأقدم. | الانتقال لبحث SQL مفهرس مع `LIMIT/OFFSET`، تحديد الأعمدة المطلوبة، واستخدام `GROUP BY` / count RPC. |
| **سياسات RLS وPerformance Advisor** | **25 سياسة RLS** مبلَّغ عنها (`auth_rls_initplan`) تعيد تقييم `auth.uid()` لكل صف، ومفتاحان أجنبيان بلا فهرس (`qualifications.verified_by` و`services(subcategory_id, category_id)`). | بطء متصاعد في استعلامات Postgres مع نمو البيانات. | استبدال `auth.uid()` بـ `(select auth.uid())` في السياسات وإضافة الفهرسين الناقصين. |
| **التخزين المؤقت (SSR vs ISR) والأصول** | 6 مسارات ثابتة فقط في `.next/prerender-manifest.json` و`0` إعدادات `revalidate` لأن التخطيطات تقرأ `cookies()` في كل صفحة عامة. أما مجلد `public/` فممتاز وخفيف (`81.4 KB` لخط Cairo فقط؛ يمكن تحسين تحميل ملف الخط حسب اللغة). | إعادة بناء SSR كامل لكل زيارة عامة للصفحة الرئيسية والتصنيفات والدليل. | فصل جلب بيانات الكتالوج العامة عبر `unstable_cache` / `revalidateTag` مع إبقاء حالة المستخدم خفيفة في الرأس. |

---

## 15. Bugs & Technical Debt (سجل الأخطاء المؤكدة والديون التقنية)

### 15.1 أخطاء مؤكدة (Confirmed Bugs) مقابل ملاحظات تحتاج اختباراً (Needs Runtime Verification)

| المعرّف | التصنيف | الوصف والدليل (`file:line`) | التأكيد |
| --- | --- | --- | --- |
| **BUG-01** | `BROKEN` (P0) | هجرتا `024_admin_roles.sql` (مكررة مع `20261110000024_admin_roles.sql`) و`025_user_account_status.sql` غير مطبّقتين في DB الحي؛ وترتيب بادئتهما يكسر `supabase db reset`؛ و`024` تنشئ overload متعارض لـ `is_admin()`؛ و`025` تسحب `EXECUTE` من `anon` على دوال مستخدمة في سياسات SELECT العامة فتكسر تصفح الزوار! | **مؤكد 100%** (SQL حي + قراءة الهجرات) |
| **BUG-02** | `BROKEN` (P0) | `fetchReviews()` في `src/features/providers/queries.ts:380` يربط `reviews` مع العرض `public_profiles` بلا FK فيفشل صمتاً ويعرض `0` تقييمات في `/providers/[slug]` رغم وجود 4 تقييمات في DB الحي. | **مؤكد 100%** (قراءة الكود + Live DB) |
| **BUG-03** | `BROKEN` (P0) | `profiles_select_own_or_staff` RLS تكسر عرض بيانات التواصل العامة في `providers/queries.ts:394` و`services/queries.ts:411`، وتجعل `request.customer = null` لمقدم الخدمة وتخفي صورة/تواصل مقدم الخدمة للعميل في `request-actions.ts:160, 233`. | **مؤكد 100%** (قراءة الكود + Live RLS) |
| **BUG-04** | `BROKEN` (P0) | غياب `experimental.serverActions.bodySizeLimit` في `next.config.ts:61-69` يُسقط أي رفع صورة/مستند/إيصال أكبر من `1 MB` بـ HTTP 413 رغم حدود الواجهة (`2–5 MB`). | **مؤكد 100%** (قراءة `next.config.ts`) |
| **BUG-05** | `BROKEN` (P0) | تباين `--destructive: #29434d` في الوضع الداكن (`src/styles/globals.css:341, 424`) يساوي `1.42:1` (غير مقروء في 127 موضعاً)؛ وتباين أيقونة `/account` في الفاتح (`account/page.tsx:156`) يساوي `1.3:1`. | **مؤكد 100%** (قراءة CSS) |
| **BUG-06** | `BROKEN` (P1) | إشعارات مكررة مزدوجة عند كل تغيير حالة طلب (`request-status-actions.ts:244` + DB trigger `20261110000020:203` + RLS يخفي الصف عن التحقق المانع للتكرار في `notification-actions.ts:304-345`). | **مؤكد 100%** |
| **BUG-07** | `BROKEN` (P1) | في البحث: `deliveryType="both"` يُحذف من الرابط (`search/utils.ts:1794`)، `sort="newest"` لمقدمي الخدمات يفرز بـ `isVerified` (`:1752`)، `hasRatings: false` يعطّل فلتر/فرز التقييم (`:1630`)، وفلتر المنطقة يقارن الاسم بدلاً من `slug` (`search-filter-panel.tsx:90`). | **مؤكد 100%** |
| **BUG-08** | `BROKEN` (P1) | تفعيل مقدم الخدمة يمنع النشر إذا كانت الخدمة الأولى `custom_quote` (`onboarding.ts:93-106`)؛ ونموذج إضافة الخدمة يثبّت `pricing_model: "fixed"` (`services/actions.ts:393`). | **مؤكد 100%** |
| **BUG-09** | `BROKEN` (P1) | حذف الصورة القديمة قبل نجاح تحديث DB في `portfolio-actions.ts:451-480` و`services/actions.ts:662-676`، وتسريب ملفات يتيمة في `users/actions.ts:323-361, 416-432` و`providers/actions.ts:624-671` و`services/actions.ts:408-416`. | **مؤكد 100%** |
| **BUG-10** | `BROKEN` (P1) | `deleteReviewAction` يمنع المدير (`review-actions.ts:493-506`)؛ و`check_service_request_eligibility` (`025:656-663`) سيمنع مقدم الخدمة النشط من إكمال طلب مفتوح إذا عُلّق العميل لاحقاً. | **مؤكد 100%** |
| **BUG-11** | `BROKEN` (P1) | عيوب UI وتنقل محددة: تنبيه خطأ ملوّن أخضر (`portfolio-manager.tsx:218`)؛ رابط «إرشادات الأخصائيين» في Footer يحوّل الزائر لتسجيل الدخول (`public-footer.tsx:124`)؛ اختفاء رابط الإدارة للمدير في `(customer)` و`(provider)` layouts؛ بلع `?error=admin_access_denied` في `/account`؛ نص خاطئ عند غياب `serviceId` في `/customer/requests/new:102`؛ تسرب `"عميل موثق"` بالإنجليزية (`providers/queries.ts:517`)؛ `<main>` متداخل في ~25 صفحة؛ وتكرار عنوان الخطأ في 4 ملفات `error.tsx`. | **مؤكد 100%** |
| **BUG-12** | `NEEDS TESTING` | `verifyEmailOtpAction` يفحص `sentAt` المعتمد على ساعة جهاز العميل (`actions.ts:657-671`) — قد يرفض رمزاً صالحاً للأجهزة ذات الساعة المتأخرة/المتقدمة. | **يحتاج اختبار ساعة منحرفة** |
| **BUG-13** | `NEEDS TESTING` | سكريبت `scripts/cleanup-demo-data.mjs:52-120` سيتعطل عند وجود صفوف في `payment_receipts` / `provider_payment_methods` بسبب `ON DELETE RESTRICT`. | **يحتاج اختبار بعد وجود بيانات دفع** |
| **BUG-14** | `NEEDS TESTING` | يوجد مستخدم واحد في `auth.users` (13) بلا صف مقابل في `public.profiles` (12) في قاعدة البيانات الحية — يحتاج مراجعة لتأكيد سلامة Trigger `on_auth_user_created` وتنظيف الحساب اليتيم. | **مؤكد عددياً في DB الحي** |

### 15.2 المكونات والملفات الميتة والديون التقنية
- **حزمة غير مستخدمة:** `@radix-ui/react-checkbox` (`package.json:24`) + `src/components/ui/checkbox.tsx`.
- **ملفات ميتة (0 استيرادات نشطة):** `src/components/shared/design-system-showcase.tsx` (35.7 KB)، `src/components/shared/scroll-choreography.tsx` (7.1 KB)، `src/components/layout/public-header.tsx`، `src/components/layout/public-footer.tsx`، `src/features/categories/actions.ts` (13.8 KB — 8 Server Actions ميتة!)، `src/features/providers/components/provider-portfolio.tsx`، `src/features/providers/components/provider-reviews.tsx`، `src/features/reviews/components/{review-card,review-list,review-summary}.tsx`، `src/features/authentication/components/sign-out-button.tsx`، `src/app/[locale]/(admin)/layout.tsx`، `supabase/full_setup.sql` (0 bytes)، و19 ملف `.gitkeep` داخل مجلدات غير فارغة، إضافة إلى `MASARAK_PROJECT_AUDIT.md` القديم.
- **تكرار الكود:** نسختان من `LanguageSwitcher`؛ نسختان متطابقتان من `CustomerLayout` و`ProviderLayout`؛ تكرار منطق `signOut()` 4 مرات و`getInitials()` 5 مرات؛ 3 صيغ مختلفة لحساب نسبة اكتمال الملف المهني؛ 3 تطبيقات متباينة لفحص صلاحية المدير؛ نقص `src/types/database.ts` لـ 7 جداول (يضطر الكود لـ `as never`).
- **فجوة `revalidatePath`:** 8 وحدات Server Actions تنسى إعادة تحقق `/customer/dashboard` و`/provider/dashboard` و`/` أو اللغة الأخرى بعد التعديلات، كما أن 4 صفحات لمقدم الخدمة تقرأ `YEMEN_CITIES_CATALOG` الثابت بدل جدول `locations`.

---

## 16. Missing Requirements (المتطلبات الناقصة — فصل صارم بين MVP والمستقبل)

### 16.1 نواقص لازمة لإغلاق النسخة الأولية (MVP Gaps)
1. **مزامنة قاعدة البيانات الحية مع الكود (تطبيق هجرات الإدارة المصحّحة):** تطبيق نسخة مُصلَّحة من `admin_roles` و`user_account_status` (`admin_audit_logs` + `account_status` + RPCs) دون كسر `anon` ودون تعارض `is_admin()`.
2. **نشر النسخة المحدّثة على Vercel وضبط متغيرات الإنتاج:** رفع التعديلات المحلية إلى `main`، وضبط `NEXT_PUBLIC_SITE_URL=https://masarak-hm.vercel.app` و`SUPABASE_SERVICE_ROLE_KEY` ومتغيرات البريد الإنتاجية (`SMTP_*` أو `RESEND_*`) و`OTP_HASH_SECRET`.
3. **إصلاح العرض الفعلي للتقييمات وبيانات التواصل وطرفي الطلب** (عبر إصلاح استعلام `fetchReviews()` وإنشاء دالة/عرض آمن لملخص الطرف المقابل والتواصل المفعّل اختيارياً).
4. **اختبار التشغيل الفعلي E2E لمسارات MVP الحيوية غير المُختبرة بعد:** التسجيل بـ 4 أرقام OTP، تعيين كلمة المرور الجديدة، دورة الدفع المحلي الكاملة (إضافة وسيلة دفع ← رفع إيصال ← معاينة ← تأكيد/رفض)، والتقييم بعد الإكمال.
5. **اختيار نموذج تسعير الخدمة (`pricing_model`)** في نموذج إضافة/تعديل الخدمة (الموثّق والمُعرَض في تفاصيل الخدمة لكنه مفقود في النموذج)، **ومعاينة مستندات المؤهلات** عبر Signed URL.
6. **توحيد وجهة المستخدم ومسارات التنقل في الجوال** (إضافة روابط `/provider/payment-methods` و`/workspace/profile` في `MobileNavigation`/`UserMenu`، وإصلاح رابط «إرشادات الأخصائيين» في الـ Footer).
7. **تحديث التوثيق التقني المتأخر** (`ENVIRONMENT_VARIABLES.md`، `DATABASE_SCHEMA.md`، `ERD.md`، `AUTHENTICATION.md`، `DESIGN_SYSTEM.md`، `DEPLOYMENT.md`، `TECH_STACK.md`) حتى لا ينشر الفريق إعدادات خاطئة.

### 16.2 ميزات مؤجلة وموثّقة صراحةً لما بعد MVP (ليست عيباً في MVP الحالي)
- **المفضلة (`public.favorites`، `/account/favorites`)** — مؤجلة لما بعد MVP.
- **البلاغات ووحدة المشرفين (`public.reports`، Moderator UI)** — مؤجلة لما بعد MVP.
- **جدول المهارات المعياري (`public.skills`, `public.provider_skills`)** — MVP يكتفي بـ `provider_profiles.skills text[]`.
- **رد مقدم الخدمة على التقييمات (`provider_reply`)** — مؤجل (يجب فقط إخفاء كتلة عرضه الفارغة أو تأكيد إضافته لاحقاً).
- **الخرائط التفاعلية (Leaflet/OSM)**، **المحادثة الفورية داخل المنصة**، **إشعارات البريد/Push/WhatsApp لحالات الطلب**، **بوابات الدفع الإلكتروني**، و**أقسام الإدارة التوسعية** (`/admin/services`, `/admin/requests`, `/admin/reviews`, `/admin/settings`) — كلها توسعات ما بعد MVP *(أما `/admin/providers` لتوثيق مقدمي الخدمات فمطلوب قرار من المالك: هل يدخل MVP أم المرحلة الثانية؟)*.

---

## 17. Conflicts & Unclear Requirements (التعارضات بين الوثائق والتنفيذ)

| # | المجال | ما تقوله الوثائق | الواقع الفعلي في الكود / قاعدة البيانات |
| :---: | --- | --- | --- |
| **C-01** | **متغيرات البيئة (خطير!)** | `docs/ENVIRONMENT_VARIABLES.md:15-23` و`DEPLOYMENT.md:199` و`PRODUCTION_CHECKLIST.md:44` تصرح أن `SUPABASE_SERVICE_ROLE_KEY` «غير مستخدم إطلاقاً ويمكن النشر بدونه»، ولا تذكر أياً من متغيرات `SMTP_*`/`RESEND_*`/`OTP_HASH_SECRET`. | `SUPABASE_SERVICE_ROLE_KEY` و`SMTP_*`/`RESEND_API_KEY` **إلزامية تماماً في الإنتاج**؛ بدونها يتعطل التسجيل واستعادة كلمة المرور بالكامل (`src/lib/supabase/admin.ts`, `actions.ts:234`). |
| **C-02** | **آلية المصادقة وOTP** | `docs/AUTHENTICATION.md:38-41` يصف روابط التفعيل والاستعادة عبر `/auth/callback` و`resetPasswordForEmail`؛ و`docs/EMAIL_OTP_AND_SMTP_SETUP.md:39-42` ينصح بـ Custom SMTP في Supabase لاستعادة كلمة المرور؛ و`supabase/templates/magic_link.html` يصف تسجيل دخول بـ OTP. | تسجيل الدخول بكلمة مرور فقط؛ التسجيل والاستعادة يعملان برمز **4 أرقام** عبر `nodemailer`/Resend داخل دليلك مباشرة دون `resetPasswordForEmail` أو قوالب Supabase. |
| **C-03** | **الهوية اللونية والخط و3D** | `MASARAK_PROJECT_AUDIT.md` يوثّق Warm Earth + Lemonada؛ `docs/DESIGN_SYSTEM.md` يوثّق Dark Emerald + Turquoise (T-030) مع بقايا Terracotta/Brown في سطور 112،120، ويوثّق Three.js / R3F (T-034) كنظام نشط؛ `docs/TECH_STACK.md` يذكر Lemonada ويقول GSAP/Playwright «مخطط» وLenis «غير معتمد». | الكود الفعلي هو **Petrol Blue & Silver (T-049)** + خط **Cairo** محلي + **صفر Three.js** (2D SVG) + **GSAP وLenis وPlaywright وNodemailer مثبّتة ونشطة**. |
| **C-04** | **مخطط قاعدة البيانات وERD** | `DATABASE_SCHEMA.md` و`ERD.md` و`DEPLOYMENT.md` و`PRODUCTION_CHECKLIST.md` توثّق 6–14 جدولاً و4 حاويات تخزين و17 هجرة، وبأسماء أعمدة مختلفة تماماً (`reviewer_id` بدل `customer_id`, `declined` بدل `rejected`, عناوين ثنائية اللغة في `portfolio_items`/`notifications`). | يوجد 22 ملف هجرة (18 جدولاً بالمخطط، 16 جدولاً حياً في Supabase) و5 حاويات تخزين تشمل 3 جداول الدفع المحلي و`email_otp_challenges` و`payment-receipts` غير الموثقة إطلاقاً في `DATABASE_SCHEMA.md`/`ERD.md`. |
| **C-05** | **دور `moderator` وصلاحيات `/admin`** | سياسات RLS (`is_moderator_or_admin()`) وتخطيط `(admin)/layout.tsx` الميت يسمحان لـ `moderator`. | `src/proxy.ts` و`src/app/[locale]/admin/layout.tsx` (`requireAdminUser`) يرفضان `moderator` بالكامل. |
| **C-06** | **تعارض وجهة ما بعد تعيين كلمة المرور** | `MASARAK_PROJECT_AUDIT.md:336` يذكر التوجيه إلى `/login?status=password_updated`. | `actions.ts:456` يوجّه مباشرة إلى `/account`. |
| **C-07** | **تعارض بيانات البذرة عند النشر** | `DEPLOYMENT.md:171-173` يذكر أن القاعدة تبدأ فارغة من التصنيفات. | هجرة `20261110000008` تبذر 5 تصنيفات و21 تخصصاً فرعياً تلقائياً وهجرة `000002` تبذر المواقع، كما يوجد `scripts/seed-demo-data.mjs`. |

---

## 18. Prioritized Development Backlog (قائمة الأعمال المتبقية المرتبة)

> كل مهمة مصاغة لتكون **قابلة للتحويل مباشرة إلى Prompt مستقل للتنفيذ** مع معايير قبول قابلة للاختبار.

---

### المرحلة الأولى — P0: Critical Blockers (عوائق حرجة تمنع الإطلاق)

#### - [ ] `DAL-001` — إصلاح وترتيب وتطبيق هجرات الإدارة وتعليق الحسابات (`024` و`025`) على قاعدة البيانات الحية
- **الأولوية:** `P0`
- **المشكلة الحالية:** `024_admin_roles.sql` مكررة مع `20261110000024_admin_roles.sql`، وبادئتا `024_` و`025_` تسبقان `20261110000001_` فتكسران `supabase db reset`، ولم تُطبَّق أي منهما على Supabase الحي (`admin_roles`, `admin_audit_logs`, `account_status`, `admin_list_users` غير موجودة حياً). كما تنشئ `024` تعارض overload في `public.is_admin()`، وتسحب `025` صلاحية `anon` على `is_active_admin()`/`is_account_active()` رغم استخدامهما في سياسات SELECT العامة للزوار! كما تمنع `check_service_request_eligibility` مقدم الخدمة من إكمال طلب إذا عُلّق العميل لاحقاً.
- **المطلوب تنفيذه:**
  1. حذف المكررة `024_admin_roles.sql` والملف الفارغ `supabase/full_setup.sql`، وإعادة تسمية `025_user_account_status.sql` ببادئة زمنية صحيحة (أو إنشاء هجرة توحيدية نظيفة).
  2. إزالة overload `is_admin()` وتوحيد الفحص على `is_active_admin()` (مع التحقق من `profiles.is_active = true` في كلا الفرعين `profiles` و`admin_roles`).
  3. تقييد سياسات `RESTRICTIVE` في `025` بـ `TO authenticated` أو ضمان عدم كسر قراءة `anon` لـ `provider_profiles` و`services`، والسماح لمقدم الخدمة بتحديث حالة طلب قائم حتى لو عُلّق العميل (فحص نشاط العميل عند `INSERT` فقط)، وتغيير fallback `'MASARIK User'` إلى `'Dalilak User'`.
  4. تطبيق الهجرة على Supabase الحي والتحقق من عمل `/admin/dashboard` و`/admin/users` وتصفح الزائر `anon`.
- **سبب الأهمية:** لوحة إدارة المستخدمين وتعليق الحسابات وسجل التدقيق الإداري معطلة حياً الآن، وتطبيق الهجرة غير المصحّحة سيُسقط الموقع للزوار!
- **الملفات المتأثرة:** `supabase/migrations/024_admin_roles.sql`, `20261110000024_admin_roles.sql`, `025_user_account_status.sql`, `supabase/full_setup.sql`, `src/features/admin/lib/admin-permissions.ts`.
- **معايير القبول:**
  - وجود الجداول `admin_roles` و`admin_audit_logs` وأعمدة `account_status` حياً في Supabase.
  - استدعاء `/ar/providers` و`/ar/services` كزائر `anon` يعيد `200` ويعرض البيانات بدون أخطاء RLS.
  - المدير الموقوف (`profiles.is_active = false`) يُرفض في `checkUserIsAdmin()` و`is_active_admin()` حتى لو كان في `admin_roles`.
  - عمل `/ar/admin/users` وتعليق/إعادة تفعيل حساب تجريبي مع تسجيل صف حقيقي في `admin_audit_logs`.

#### - [ ] `DAL-002` — إصلاح عطل عرض التقييمات (`reviews`) في صفحة مقدم الخدمة (`/providers/[slug]`)
- **الأولوية:** `P0`
- **المشكلة الحالية:** `fetchReviews()` في `src/features/providers/queries.ts:380` يستخدم embedded join مع العرض `public_profiles` (`reviewer:public_profiles(...)`) الذي لا يملك Foreign Key في PostgREST، فيفشل الاستعلام صمتاً وتظهر جميع صفحات مقدمي الخدمات بـ **0 تقييمات ومتوسط `null`** رغم وجود 4 تقييمات حية.
- **المطلوب تنفيذه:** استبدال الـ embedded join بجلب صفوف `reviews` ثم جلب بيانات المقيّمين بدفعة واحدة (`IN`) من `public_profiles` وربطها في خريطة `Map`، وإزالة النص العربي الثابت `"عميل موثق"` من `queries.ts:517` لصالح الترجمة المحلية في الواجهة، وإزالة/إخفاء كتلة `providerReply` غير المدعومة في DB.
- **سبب الأهمية:** التقييمات عنصر ثقة أساسي في السوق وهي موجودة في قاعدة البيانات ولا تظهر للزوار إطلاقاً.
- **الملفات المتأثرة:** `src/features/providers/queries.ts:376-389,517`, `src/features/providers/components/public-provider-profile.tsx:905-1017`.
- **معايير القبول:**
  - ظهور التقييمات الحقيقية ومتوسط النجوم وعدد المراجعات في `/ar/providers/[slug]` و`/en/providers/[slug]`.
  - عدم تسرب أي نص عربي داخل النسخة الإنجليزية.

#### - [ ] `DAL-003` — إصلاح عطل `profiles` RLS الذي يخفي بيانات العميل في الطلبات ووسائل التواصل المفعّلة
- **الأولوية:** `P0`
- **المشكلة الحالية:** سياسة `profiles_select_own_or_staff` تمنع أي مستخدم من قراءة صف `profiles` لمستخدم آخر، ما يؤدي إلى: (1) رؤية مقدم الخدمة `request.customer = null` في `/provider/requests` و`/provider/requests/[id]`؛ (2) اختفاء صورة وتواصل مقدم الخدمة في `/customer/requests/[id]`؛ (3) اختفاء الهاتف/واتساب/البريد في `/providers/[slug]` و`/services/[id]` حتى عند تفعيل `is_phone_visible = true` / `is_email_visible = true`.
- **المطلوب تنفيذه:**
  1. استخدام `public_profiles` لقراءة الاسم/الصورة/المدينة الآمنة للطرف المقابل.
  2. إنشاء دالة `SECURITY DEFINER` محكمة (أو عرض آمن) تعيد `phone` فقط عندما `is_phone_visible = true` و`contact_email` فقط عندما `is_email_visible = true` للعرض العام (ومعلومات التواصل المصرّح بها لطرفي طلب `accepted`/`in_progress`/`completed`) مع مراعاة قرار المالك في القسم 19.
  3. تحديث `providers/queries.ts:391-402` و`services/queries.ts:409-424` و`requests/actions/request-actions.ts:159-164, 231-237` لاستخدامها.
- **سبب الأهمية:** مقدم الخدمة حالياً لا يرى اسم العميل أو بيانات تواصله في الطلبات الواردة، ولا يمكن للزوار التواصل مع مقدم الخدمة حتى بعد موافقته.
- **الملفات المتأثرة:** هجرة SQL جديدة، `src/features/providers/queries.ts`, `src/features/services/queries.ts`, `src/features/requests/actions/request-actions.ts`.
- **معايير القبول:**
  - ظهور اسم وصورة ومدينة العميل لمقدم الخدمة في `/ar/provider/requests` و`/ar/provider/requests/[id]`.
  - ظهور الهاتف/واتساب/البريد فقط عند تفعيل `is_phone_visible` / `is_email_visible` واختفاؤها تماماً عند تعطيلها (مع عدم كشف أي حقل غير مصرّح به عبر PostgREST).

#### - [ ] `DAL-004` — رفع حد حجم جسم Server Actions في `next.config.ts` لدعم رفع الصور والمستندات والإيصالات (حتى 5–6 MB)
- **الأولوية:** `P0`
- **المشكلة الحالية:** غياب `experimental.serverActions.bodySizeLimit` يترك Next.js 15 على الحد الافتراضي `1 MB`، مما يُفشل رفع أي صورة شخصية (`2 MB`) أو صورة خدمة/معرض/مستند مؤهل/إيصال تحويل (`5 MB`) بخطأ `HTTP 413`.
- **المطلوب تنفيذه:** إضافة `experimental: { serverActions: { bodySizeLimit: "6mb" }, optimizePackageImports: [...] }` في `next.config.ts` مع الحفاظ على فحص الحجم الدقيق (`2 MB` للصور الشخصية و`5 MB` لباقي المرفقات) داخل كل Server Action.
- **سبب الأهمية:** أغلب صور الهواتف لإيصالات التحويل البنكي والخدمات تتراوح بين `1.5 MB` و`4.5 MB` وستفشل جميعها بدون هذا التعديل.
- **الملفات المتأثرة:** `next.config.ts:61-69`.
- **معايير القبول:** نجاح رفع صورة `2.5 MB` في إيصال دفع وصورة خدمة ومعرض أعمال ورفض ملف `6 MB` برسالة خطأ مترجمة واضحة.

#### - [ ] `DAL-005` — تحصين أمان OTP (عداد محاولات ذري في SQL + `OTP_HASH_SECRET` مستقل + إصلاحات التحقق)
- **الأولوية:** `P0`
- **المشكلة الحالية:** عداد `attempts` في `otp-service.ts:307-317` غير ذري (ثغرة brute-force متوازية على 4 أرقام)، ومفتاح HMAC يسقط على `SUPABASE_SERVICE_ROLE_KEY`، و`verifyEmailOtpAction` يعتمد ساعة العميل `sentAt` (`actions.ts:657-671`)، و`resendEmailOtpAction(signup)` يسمح بإصدار OTP لحساب مؤكد بالفعل.
- **المطلوب تنفيذه:**
  1. دالة SQL ذرية `consume_or_increment_otp_attempt` (مقصورة على `service_role`) تنفّذ زيادة `attempts` والتحقق من `expires_at` و`max_attempts` و`consumed_at` في عملية `UPDATE ... RETURNING` واحدة.
  2. إزالة فحص ساعة العميل `sentAt` والاعتماد الكامل على `expires_at` في Postgres.
  3. رفض `resendEmailOtpAction` بوضع `signup` إذا كان `email_confirmed_at IS NOT NULL`، ورفض الحسابات الموقوفة (`is_active = false`).
  4. إلزام وجود `OTP_HASH_SECRET` في الإنتاج وعدم إعادة استخدام `SUPABASE_SERVICE_ROLE_KEY`، وإضافة Rate Limit حسب IP.
- **سبب الأهمية:** رمز 4 أرقام فضاء بحثه 10,000 احتمال فقط؛ بدون قفل ذري صارم يسهل كسره بطلبات متوازية.
- **الملفات المتأثرة:** هجرة SQL جديدة، `src/features/authentication/otp-service.ts`, `src/features/authentication/actions.ts`.
- **معايير القبول:** إرسال 10 طلبات تحقق متوازية برمز خاطئ يغلق التحدي بدقة عند المحاولة الخامسة (`attempts = 5, consumed_at IS NOT NULL`)؛ والرمز الصحيح ينجح حتى مع تقديم/تأخير ساعة جهاز العميل 10 دقائق.

#### - [ ] `DAL-006` — إغلاق الثغرات الأمنية العالية في Server Actions وقاعدة البيانات (`notifications`، `qualifications`، `SECURITY DEFINER`)
- **الأولوية:** `P0`
- **المشكلة الحالية:** (1) `createNotificationAction` و`notifyNewRequestReceivedAction` و`notifyRequestStatusChangedAction` و`getServiceRequestInitData` و`getProviderPortfolioItems` مصدّرة في ملفات `"use server"` بلا تحقق هوية (تزوير إشعارات)؛ (2) `src/features/categories/actions.ts` تحوي 8 Server Actions ميتة؛ (3) RLS `qualifications` يكشف `document_storage_path` لـ `anon`؛ (4) تحذيرات Supabase Security Advisor: عارضان `SECURITY DEFINER` (`ERROR`) و10 دوال `SECURITY DEFINER` قابلة للتنفيذ عبر `/rest/v1/rpc/*` و`sync_service_publication_status` بلا `search_path`.
- **المطلوب تنفيذه:**
  1. نقل الدوال الداخلية (`createNotification`, `getServiceRequestInitData`, `getProviderPortfolioItems`) خارج `"use server"` إلى وحدات `server-only`، وحذف `src/features/categories/actions.ts` الميتة، وإلغاء سياسة `notifications_insert_participant` لصالح Triggers فقط (مما يصلح أيضاً عطل الإشعارات المكررة!).
  2. تقييد SELECT على `public.qualifications` بالمالك والموظفين فقط وجعل القراءة العامة عبر `public.public_qualifications`.
  3. معالجة تحذيرات Security Advisor: `REVOKE ALL FROM PUBLIC, anon` على الدوال الإدارية/الداخلية، تثبيت `SET search_path = public` على `sync_service_publication_status`، معالجة `security_definer_view` على `public_profiles` و`public_qualifications`، وتفعيل **Leaked Password Protection** في Supabase Auth.
- **سبب الأهمية:** يمنع تزوير إشعارات تأكيد الدفع، وكشف مسارات الوثائق الخاصة، وتعداد المديرين/الحسابات عبر RPC.
- **الملفات المتأثرة:** `src/features/notifications/actions/notification-actions.ts`, `src/features/requests/actions/request-actions.ts`, `src/features/requests/actions/request-status-actions.ts`, `src/features/portfolio/actions/portfolio-actions.ts`, `src/features/categories/actions.ts`, هجرة تحصين SQL.
- **معايير القبول:** انخفاض `ERROR` في `get_advisors(security)` إلى `0`؛ استحالة استدعاء `createNotificationAction` من عميل خارجي؛ عدم ظهور إشعارات مكررة عند تغيير حالة الطلب؛ وعدم قدرة `anon` على قراءة `document_storage_path`.

#### - [ ] `DAL-007` — إصلاح عيب التباين الحرج في الوضع الداكن (`--destructive`) والوضع الفاتح (`/account`)
- **الأولوية:** `P0`
- **المشكلة الحالية:** `--palette-error: #29434d` في `.dark` (`src/styles/globals.css:341, 419, 424`) يعطي تباين `1.42:1` غير مقروء في 127 موضعاً (كل أخطاء النماذج وتسجيل الخروج والحذف)؛ وأيقونة `/account` (`account/page.tsx:156`) بتباين `1.3:1` في الوضع الفاتح؛ وتنبيه خطأ `portfolio-manager.tsx:218` ملوّن بالأخضر!
- **المطلوب تنفيذه:** تعديل `--palette-error` في `.dark` (مثلاً أحمر دلالي متزن `#ef6461` / `#f87171` أو لون تباين ≥ `4.5:1` مع `#142b35`، وتقييم تمييز `--success` و`--warning` الدلالية بالتوافق مع Petrol Blue & Silver)، وإصلاح أيقونة `account/page.tsx:156` وتلوين تنبيه الخطأ في `portfolio-manager.tsx:218`.
- **سبب الأهمية:** المستخدم في الوضع الداكن لا يستطيع قراءة رسائل أخطاء تسجيل الدخول أو الحقول المطلوبة أو زر تسجيل الخروج!
- **الملفات المتأثرة:** `src/styles/globals.css`, `src/app/[locale]/(customer)/account/page.tsx`, `src/features/portfolio/components/portfolio-manager.tsx`.
- **معايير القبول:** نسبة تباين WCAG AA (`>= 4.5:1`) لكل رسائل `text-destructive` وأزرار الحذف وتسجيل الخروج في الوضعين الداكن والفاتح.

#### - [ ] `DAL-008` — نشر النسخة المحدّثة على Vercel وضبط متغيرات الإنتاج والتوثيق الحرج
- **الأولوية:** `P0`
- **المشكلة الحالية:** `https://masarak-hm.vercel.app` يعمل على Commit `bd44279` القديم؛ وVercel يفتقر لمتغيرات `SMTP_*`/`RESEND_*` و`OTP_HASH_SECRET` وتأكيد `NEXT_PUBLIC_SITE_URL=https://masarak-hm.vercel.app`؛ و`docs/ENVIRONMENT_VARIABLES.md` يضلل المطورين بأن `SUPABASE_SERVICE_ROLE_KEY` غير مستخدم.
- **المطلوب تنفيذه:** بعد إغلاق `DAL-001`–`DAL-007`، ضبط المتغيرات في Vercel Production (مع مزود بريد إنتاجي موثوق)، وتحديث `docs/ENVIRONMENT_VARIABLES.md` و`.env.example` (إزالة البريد الشخصي و`ownerDemo`)، وعمل Commit منظم ورفع إلى `origin/main` والتحقق من الموقع المنشور حياً.
- **سبب الأهمية:** لا فائدة من الإصلاحات المحلية ما لم تُنشر ببيئة صحيحة على نطاق الإنتاج العام.
- **الملفات المتأثرة:** Vercel Environment Variables، `.env.example`، `src/config/site.ts`، `docs/ENVIRONMENT_VARIABLES.md`، `docs/DEPLOYMENT.md`.
- **معايير القبول:** فتح `https://masarak-hm.vercel.app/ar` و`/en` يعرض «دليلك» فورياً بدون أخطاء، واختبار التسجيل واستعادة كلمة المرور بـ 4 أرقام يعمل على الإنتاج دون تحويل إلى `vercel.com/login`.

---

### المرحلة الثانية — P1: MVP Essentials (استكمال الوظائف الأساسية قبل الإطلاق)

#### - [ ] `DAL-009` — إصلاح فلاتر وترتيب وبحث السوق (الانتقال لبحث SQL مفهرس مع Pagination)
- **الأولوية:** `P1`
- **المشكلة الحالية:** البحث يقرأ 100 صف فقط في الذاكرة ويتجاهل فهارس `pg_trgm`/`GIN`، وفلتر `deliveryType="both"` يُحذف (`search/utils.ts:1794`)، وفرز `newest` لمقدمي الخدمات وهمي (`:1752`)، وفلتر/فرز التقييم معطّل (`hasRatings: false` في `:1630`)، وفلتر المنطقة يقارن الاسم بدل `slug` (`search-filter-panel.tsx:90`)، و`/services` محدود بـ 48 صفاً و`/categories/[slug]` بـ 12 مقدم خدمة فقط.
- **المطلوب تنفيذه:** إصلاح الفلاتر المكسورة (`both`, `newest`, `area`, `minRating`/`sort="rating"` بتجميع حقيقي من `reviews`)، وتنفيذ بحث وترقيم صفحات (Pagination) على مستوى PostgreSQL RPC باستخدام الفهارس الموجودة، وإضافة Pagination لـ `/services` و`/categories/[slug]` و`/customer/requests` و`/provider/requests`.
- **الملفات المتأثرة:** `src/features/search/queries.ts`, `src/features/search/utils.ts`, `src/features/search/components/search-filter-panel.tsx`, `src/features/services/queries.ts`, `src/features/categories/queries.ts`, `src/features/providers/queries.ts`.
- **معايير القبول:** فلتر `both` وفرز `newest` وفرز/فلتر التقييم وفلتر المنطقة تعمل بدقة؛ والبحث يجد عنصراً ترتيبه #120 مع Pagination صحيح.

#### - [ ] `DAL-010` — استكمال صلاحيات الإنفاذ للمستخدم الموقوف وتنظيف أخطاء التوجيه في الـ Middleware
- **الأولوية:** `P1`
- **المشكلة الحالية:** إنفاذ `is_active = false` به 4 ثغرات (الصفحات العامة، `/auth/callback`، `updatePasswordAction`، `signOut()` الصامت في Server Component) ومنطق Fail-Open؛ و`middleware.ts` يشغّل `handleAdminProxy` حتى بعد Redirect فيُسقط `?error=account_deactivated`؛ و`storage` لا يفحص `is_account_active`.
- **المطلوب تنفيذه:** تحويل الفحوصات إلى Fail-Closed، منع تنفيذ `handleAdminProxy` عند وجود `Location` header، فحص `is_active` في `/auth/callback` و`updatePasswordAction`، استدعاء `admin.auth.admin.signOut` عند تعليق حساب، وإضافة `is_account_active` لسياسات Storage و`notifications`.
- **الملفات المتأثرة:** `src/middleware.ts`, `src/proxy.ts`, `src/lib/supabase/middleware.ts`, `src/app/[locale]/(auth)/auth/callback/route.ts`, `src/features/authentication/actions.ts`, `src/features/authentication/queries.ts`, `src/features/admin/users/actions/user-management-actions.ts`.
- **معايير القبول:** بمجرد تعليق مستخدم، تُرفض كل طلباته وعمليات الرفع والكتابة فوراً ويُحوَّل إلى `/login?error=account_deactivated`.

#### - [ ] `DAL-011` — إصلاح أخطاء التحقق والملفات اليتيمة في الملف الشخصي والخدمات والطلبات والمعرض والتقييمات
- **الأولوية:** `P1`
- **المشكلة الحالية:** (1) `.or()` غير مهرب في 5 مواضع (`users/actions.ts:137`, `providers/actions.ts:196,919`, `services/actions.ts:369,685`)؛ (2) حذف الصور القديمة قبل نجاح تحديث DB (`portfolio-actions.ts:451`, `services/actions.ts:662`) وتسرب صور يتيمة في `avatars`/`provider-documents`/`services`/`portfolio`؛ (3) `existingImageUrl` غير متحقق منه في `portfolio-actions.ts:268`؛ (4) `onboarding.ts:93-106` يمنع نشر `custom_quote`؛ (5) `service-form.tsx` لا يتيح اختيار `pricing_model`؛ (6) `createServiceRequestAction` لا يفحص `is_available`/`is_published`/`delivery_type`؛ (7) `deleteReviewAction` يمنع المدير و`updateReviewAction` لا يفحص `Number.isInteger`؛ (8) تسريب `error.message` الخام للعميل في عدة أفعال.
- **المطلوب تنفيذه:** معالجة كل النقاط الـ 8 أعلاه، إضافة زر معاينة Signed URL للمؤهلات في مساحة مقدم الخدمة، واستخدام `crypto.randomUUID()` لأسماء الملفات.
- **الملفات المتأثرة:** `src/features/users/actions.ts`, `src/features/providers/actions.ts`, `src/features/providers/onboarding.ts`, `src/features/services/actions.ts`, `src/features/services/components/service-form.tsx`, `src/features/portfolio/actions/portfolio-actions.ts`, `src/features/requests/actions/request-actions.ts`, `src/features/requests/components/request-form.tsx`, `src/features/reviews/actions/review-actions.ts`.
- **معايير القبول:** مدخل مدينة يحتوي فاصلة/اقتباس (`Sana'a, Center`) لا يكسر الحفظ؛ فشل تحديث DB لا يحذف الصورة القديمة؛ إنشاء خدمة `custom_quote` ونشر مقدم الخدمة ينجحان؛ ولا تظهر أي رسائل Postgres خام في الواجهة.

#### - [ ] `DAL-012` — توحيد مسارات التنقل وإصلاح روابط الجوال والمدير و`revalidatePath`
- **الأولوية:** `P1`
- **المشكلة الحالية:** تشتت بين `/account` و`/customer/dashboard` وبين `/workspace` و`/provider/dashboard`؛ غياب `/provider/payment-methods` و`/workspace/profile` و`/profile/edit` في `MobileNavigation`/`UserMenu`؛ اختفاء رابط الإدارة للمدير في `(customer)` و`(provider)` layouts؛ رابط «إرشادات الأخصائيين» في `public-footer.tsx:124` يوجّه إلى `/provider/services` المحمية؛ تجاهل `?error=admin_access_denied` في `/account`؛ غياب جرس الإشعارات في `PublicHeader`؛ بطاقات `admin-overview.tsx:100-143` قديمة؛ نقص `revalidatePath` للوحات التحكم بعد تغييرات الطلبات والدفع والخدمات.
- **المطلوب تنفيذه:** تمرير `role` في جميع التخطيطات، إضافة الروابط الناقصة في الجوال و`UserMenu`، إصلاح رابط الـ Footer، عرض تنبيه رفض الصلاحية، تمرير `NotificationBell` في `PublicHeader` للمستخدم المسجّل، تحديث بطاقات `admin-overview.tsx`، وإضافة `revalidatePath` الناقصة (مع توحيد `/account` و`/workspace` بعد موافقة المالك).
- **الملفات المتأثرة:** `src/app/[locale]/(customer)/layout.tsx`, `(provider)/layout.tsx`, `(customer)/account/page.tsx`, `(public)/layout.tsx`, `src/components/navigation/{mobile-navigation,user-menu}.tsx`, `src/components/layouts/public-footer.tsx`, `src/features/admin/components/admin-overview.tsx`, وملفات Actions.
- **معايير القبول:** مقدم الخدمة على شاشة 375px يصل لكل صفحاته بما فيها وسائل الدفع وتعديل الملف المهني؛ المدير يرى رابط الإدارة في كل صفحة؛ وتحديث طلب/دفع ينعكس فوراً في لوحات التحكم.

#### - [ ] `DAL-013` — تثبيت Playwright Chromium وإعداد `.env.e2e` وتنفيذ حزمة اختبارات E2E الحية (بما فيها التسجيل والدفع المحلي والتقييم)
- **الأولوية:** `P1`
- **المشكلة الحالية:** فشل 80 اختباراً محلياً لغياب ثنائي Chromium؛ لا يوجد `.env.e2e`؛ ولا توجد اختبارات E2E لـ OTP الـ 4 أرقام أو الدفع المحلي (`payment-methods` + `payment_receipts`) أو تعليق المستخدمين؛ واختبار التقييم في `tests/e2e/service-requests.spec.ts:148` يبحث عن زر التقييم في `/providers/[slug]` بدل `/customer/requests/[id]`.
- **المطلوب تنفيذه:** تثبيت Chromium (`npm run test:e2e:install`)، إعداد حسابات اختبار في staging داخل `.env.e2e`، تحديث `service-requests.spec.ts`، وإضافة specs لتدفق الدفع المحلي الكامل، OTP التسجيل/الاستعادة، وأمان رفع الملفات وOpen Redirect بعد الدخول.
- **الملفات المتأثرة:** `tests/e2e/*`, `scripts/cleanup-demo-data.mjs` (دعم حذف جداول الدفع).
- **معايير القبول:** مرور 100% من اختبارات `npm run test:e2e` (ديسكتوب وجوال) على بيئة Staging بحسابات Customer/Provider/Admin حقيقية.

---

### المرحلة الثالثة — P2: Quality Improvements (تحسينات الجودة والتصميم والأداء والاستقرار)

#### - [ ] `DAL-014` — معالجة مخالفات إتاحة الوصول (WCAG 2.1) وتجربة الجوال والترجمة
- **الأولوية:** `P2`
- **المشكلة الحالية:** `<main>` متداخل في ~25 صفحة؛ غياب Skip-to-Content؛ غياب Focus Trap في `MobileNavigation` و`MediaLightbox`؛ `AdminSidebar` قابل للتركيز وهو مخفي على الجوال؛ 3 مفاتيح `<Switch>` و`NotificationDropdown` بلا `aria-label`؛ تجاوز `NotificationDropdown` عرض 320px؛ 13 `<select>` خام؛ نصوص خام غير مترجمة في `request-form.tsx`, `review-form.tsx`, `pagination.tsx`, `account/page.tsx`, `dashboard-sidebar.tsx`؛ خطأ نسخ مكرر في 4 ملفات `error.tsx`؛ وغياب `loading.tsx`/`error.tsx` في 32 صفحة.
- **المطلوب تنفيذه:** إزالة `<Container as="main">` المكررة داخل الصفحات، إضافة Skip Link وFocus Trap و`inert` و`aria-label`، إصلاح عرض `NotificationDropdown` بـ `max-w-[calc(100vw-2rem)]`، ترجمة كل النصوص الخام، وتوفير `loading.tsx`/`error.tsx` للوحات التحكم والطلبات والإدارة.
- **معايير القبول:** نجاح فحص Lighthouse Accessibility ≥ 95 و0 أخطاء HTML landmark و0 نصوص إنجليزية داخل `/ar` أو عربية داخل `/en`.

#### - [ ] `DAL-015` — تحسينات الأداء (`next/image`، عزل `SmoothScrollProvider`، `React.cache()`، وتقليل استعلامات DB)
- **الأولوية:** `P2`
- **المشكلة الحالية:** `SmoothScrollProvider` يشغّل Lenis+GSAP في كل المسارات؛ `0` استخدام لـ `next/image` مقابل 14 `<img>`؛ استدعاءات مكررة في `generateMetadata` والـ middleware و5x auth في `/admin`؛ 83 `.select("*")`؛ 25 سياسة `auth_rls_initplan` وفهرسان ناقصان؛ وغياب caching للكتالوج العام.
- **المطلوب تنفيذه:** نقل `SmoothScrollProvider` للرئيسية فقط، اعتماد `next/image` مع `remotePatterns`، تغليف دوال الجلب بـ `React.cache()`، استبدال `select("*")` بأعمدة محددة، تحسين الـ 25 سياسة بـ `(select auth.uid())` وإضافة فهرسي `qualifications.verified_by` و`services(subcategory_id, category_id)`، وإضافة Rate Limiting لـ `/api/search` وCSP مع nonce/hash.
- **معايير القبول:** اختفاء تحذيرات `auth_rls_initplan` و`unindexed_foreign_keys` في Supabase Advisor؛ وتقليص استعلامات `/providers/[slug]` و`/admin/dashboard` بأكثر من 50%.

#### - [ ] `DAL-016` — تنظيف الديون التقنية وتوليد `src/types/database.ts` وتحديث جميع الوثائق
- **الأولوية:** `P2`
- **المشكلة الحالية:** `src/types/database.ts` ناقص 7 جداول؛ وجود ~15 ملفاً ميتاً ومكرراً (`design-system-showcase.tsx`, `scroll-choreography.tsx`, `components/layout/public-*`, `(admin)/layout.tsx`, `provider-reviews.tsx`, `sign-out-button.tsx`, `@radix-ui/react-checkbox`, إلخ)؛ وتعارضات واسعة في 10 ملفات داخل `docs/`.
- **المطلوب تنفيذه:** توليد `src/types/database.ts` تلقائياً عبر Supabase CLI وإزالة `as never`؛ حذف الملفات والحزمة الميتة وتوحيد `LanguageSwitcher` و`Customer/ProviderLayout` و`SignOutButton`؛ وتحديث جميع ملفات `docs/` لتعكس الواقع الفعلي (Petrol Blue & Silver، Cairo، 4-digit OTP، الدفع المحلي T-050، المخطط الفعلي، و`TESTING.md`)، بالإضافة إلى إعداد Vitest لاختبارات الوحدة للوظائف الحساسة.
- **معايير القبول:** 0 جداول ناقصة في `database.ts`، 0 تعارضات بين `docs/` والكود، واجتياز `npm run verify` واختبارات الوحدة.

---

### المرحلة الرابعة — P3: Future Enhancements (توسعات ما بعد MVP)

- [ ] **`DAL-017` — وحدة توثيق مقدمي الخدمات ومراجعة المؤهلات في لوحة الإدارة (`/admin/providers`):** عرض مقدمي الخدمات بحالة `pending/unverified`، معاينة مستندات `provider-documents` عبر Signed URL، واعتماد/رفض التوثيق مع سجل تدقيق وإشعار *(قد ترتقي إلى P1 حسب قرار المالك في القسم 19)*.
- [ ] **`DAL-018` — بقية وحدات لوحة الإدارة (`/admin/services`, `/admin/requests`, `/admin/reviews`, `/admin/settings`، وإشراف نزاعات الدفع المحلي، وإدارة `admin_roles` ودور `moderator`)**.
- [ ] **`DAL-019` — صفحة سجل المدفوعات الموحد للعميل ومقدم الخدمة** (عرض كل إيصالات التحويل عبر جميع الطلبات في صفحة واحدة).
- [ ] **`DAL-020` — الميزات المؤجلة الموثّقة في خطة المنتج:** المفضلة (`favorites` / `/account/favorites`)، نظام البلاغات والإشراف (`reports`)، رد مقدم الخدمة على التقييمات (`provider_reply`)، الخرائط التفاعلية (Leaflet/OSM)، إشعارات البريد/Push/WhatsApp لحالات الطلب، وتوسّع الإشعارات الفورية (Supabase Realtime).

---

## 19. Owner Decisions Required (قرارات تحتاج موافقة صاحب المشروع)

القرارات التالية لا يمكن حسمها تلقائياً من الكود أو الوثائق، وتحتاج توجيهاً صريحاً من صاحب المشروع:

1. **سياسة ظهور بيانات التواصل (الهاتف/واتساب/البريد):**
   - هل يُسمح للزائر غير المسجّل برؤية هاتف وبريد مقدم الخدمة على `/providers/[slug]` و`/services/[id]` متى فعّل مقدم الخدمة خيار الظهور العام (`is_phone_visible` / `is_email_visible`)؟ أم تُظهر فقط للمستخدم المسجّل أو بعد قبول الطلب (`accepted`)؟
   - وبالنسبة لرقم وبريد العميل: هل يظهر لمقدم الخدمة فقط بعد قبول الطلب (`accepted`) أم أيضاً في حالة `pending`؟
2. **توقيت بناء وحدة توثيق مقدمي الخدمات (`/admin/providers`):**
   - هل يكفي في إطلاق MVP أن ينشر مقدم الخدمة ملفه فور اكتماله بنسبة 100% بشارة «غير موثّق» على أن تُبنى واجهة توثيق الإدارة في المرحلة الثانية، أم يشترط الإطلاق وجود لوحة مراجعة المؤهلات ومنح شارة التوثيق؟
3. **سياسة نزاعات الدفع المحلي (T-050):**
   - إذا رفع العميل إيصال تحويل حقيقي ورفضه مقدم الخدمة تعسفاً أو تأخر في مراجعته، هل يُسمح للمدير (`admin`) بتجاوز القرار أو فتح نزاع، أم يقتصر دور المنصة على التوثيق فقط دون تدخل مالي؟
   - وهل يُسمح بإكمال الطلب (`completed`) مع وجود إيصال مرفوض/غير مؤكد، وهل يُسمح بتعدد العملات (`YER`/`SAR`/`USD`) داخل نفس الطلب؟
4. **توحيد نقاط الدخول للعميل ومقدم الخدمة:**
   - هل توافق على تحويل `/account` إلى Redirect نحو `/customer/dashboard` وتحويل `/workspace` إلى Redirect نحو `/provider/dashboard` (بعد نقل مفاتيح التوفر والنشر إليها) لإلغاء الازدواجية؟
5. **سياسة تعداد الحسابات (`Account Enumeration`) في «نسيت كلمة المرور»:**
   - حالياً يخبر النظام المستخدم صراحةً `لا يوجد حساب مسجّل بهذا البريد` (أسهل للمستخدم، لكنه يكشف هل البريد مسجل أم لا). هل تفضل الإبقاء على الوضوح أم استخدام رسالة عامة محايدة أمنياً؟
6. **مزود البريد الرسمي للإنتاج وطول رمز OTP:**
   - Gmail SMTP ممتاز ومجاني للتجربة والانطلاق المبدئي (500 رسالة/يوم)، لكن للإنتاج التجاري يُفضَّل **Resend** أو **Brevo** على نطاق رسمي (مثل `no-reply@dalilak.ye`). أي مزود تعتمد للإنتاج؟ وهل توافق على حذف `moha12nadd@gmail.com` و`siteConfig.ownerDemo` من ملفات المستودع؟
7. **سياسة دور المشرف (`moderator`):**
   - هل يُمنح `moderator` صلاحيات محددة داخل `/admin/*` أم يبقى معطلاً حتى مرحلة الإشراف المستقبلية؟
8. **مصير `src/app/[locale]/(auth)/auth/callback/route.ts` و`supabase/templates/*.html`:**
   - بعد انتقال التسجيل واستعادة كلمة المرور بالكامل إلى رمز 4 أرقام داخل دليلك، هل نحتفظ بـ `/auth/callback` كمسار احتياطي أم نوقفه؟

---

## 20. QA & Testing Plan (خطة الاختبار العملية)

> علامة `- [x]` تُستخدم **فقط** لما تم اختباره والتحقق منه فعلياً، وعلامة `- [ ]` لما يحتاج تنفيذاً لاحقاً.

### 20.1 البناء والفحص الساكن (Static Checks)
- [x] `npm run typecheck` (`tsc --noEmit`) — اجتاز بـ **0 أخطاء**.
- [x] `npm run lint` (`eslint`) — اجتاز بـ **0 أخطاء و0 تحذيرات**.
- [x] `npm run build` (`next build`) — اجتاز وبنى **61/61 صفحة**.
- [x] مطابقة مفاتيح الترجمة `messages/ar.json` vs `messages/en.json` — تطابق **100%** (`2,111 / 2,111`).
- [x] فحص الهوية القديمة (`مسارك`/`Masarak`/`MASARIK`) في `src/`, `messages/`, `public/` — **`0` إشارات ظاهرة للمستخدم**.

### 20.2 اختبارات الصفحات والتوجيه (Public & Routes)
- [x] اختبار `/ar` و`/en` و`/ar/categories` و`/ar/providers` و`/ar/services` و`/ar/search` و`/ar/login` و`/en/login` و`/ar/register` و`/ar/forgot-password` على `http://localhost:3006` — كلها HTTP `200` بظهور فوري و`0` أخطاء Console/4xx/5xx.
- [ ] اختبار صفحات التفاصيل (`/providers/[slug]`، `/services/[id]`، `/categories/[slug]`) بعد إصلاح `DAL-002` و`DAL-003` للتحقق من ظهور التقييمات والتواصل.
- [ ] اختبار `404` للمسارات غير الموجودة والمسارات غير الموطّنة (في الوضعين الفاتح والداكن).

### 20.3 اختبارات التسجيل والدخول وOTP والجلسات
- [x] اختبار صفحة الدخول `/ar/login` و`/en/login`: حقول بريد + كلمة مرور فقط (صفر تبويب OTP).
- [x] اختبار اتصال Gmail SMTP (`SMTP_VERIFY_OK`).
- [x] اختبار استعادة كلمة المرور بـ 4 أرقام (`/ar/forgot-password`): وصول البريد، رفض الرمز الخاطئ (`0000`، `attempts: 1`)، قبول الرمز الصحيح واستهلاكه (`consumed_at`) دون تحويل لـ Vercel.
- [ ] اختبار **إنشاء حساب جديد كامل** (`/ar/register`) → وصول رمز 4 أرقام → رفض خاطئ → إدخال الصحيح → تأكيد التفعيل والدخول → تحديث الصفحة للتأكد من استمرار الجلسة.
- [ ] اختبار حفظ كلمة المرور الجديدة في `/ar/reset-password` ثم تسجيل الدخول بها.
- [ ] اختبار تسجيل الدخول بكلمة مرور خاطئة، وبحساب غير مؤكد، وبحساب موقوف (`is_active = false`).
- [ ] اختبار انتهاء صلاحية رمز OTP (بعد 5 دقائق)، وحد الـ 5 محاولات المتوازية (بعد `DAL-005`)، وزر إعادة الإرسال بعد 60 ثانية.

### 20.4 اختبارات الصلاحيات والعميل ومقدم الخدمة والطلبات والدفع ورفع الملفات
- [ ] اختبار وصول الزائر لـ 12+ مساراً محمياً وإعادة التوجيه مع حفظ `next` و`?serviceId=...`.
- [ ] اختبار منع العميل العادي من `/admin/*` ومنع المدير الموقوف بعد `DAL-001`.
- [ ] اختبار تعديل الملف الشخصي ورفع/تغيير/حذف صورة `> 1 MB` (بعد `DAL-004`).
- [ ] اختبار رحلة تفعيل مقدم الخدمة (5 مراحل) بما فيها خدمة `custom_quote` وإضافة/حذف مؤهل ومعرض أعمال.
- [ ] اختبار دورة الطلب الكاملة: إنشاء طلب → قبول → بدء تنفيذ → إكمال → التحقق من عدم تكرار الإشعارات → التحقق من سجل `request_status_history` → كتابة تقييم وتعديله ومنع التقييم المكرر وتقييم النفس.
- [ ] اختبار دورة الدفع المحلي الكاملة: إضافة/تفعيل وسيلة دفع في `/provider/payment-methods` → تحقق أن الزائر لا يراها → قبول الطلب → تحديد شروط الدفع → رفع العميل إيصال PDF/صورة `> 1 MB` → معاينة Signed URL → رفض إيصال أول (بسبب) → رفع إيصال ثانٍ وتأكيده → التحقق من `payment_receipt_audit_logs` وعدم قابلية تعديل الإيصال بعد المراجعة.

### 20.5 اختبارات الشاشات واللغة وقاعدة البيانات والأمان والأداء
- [ ] تشغيل حزمة Playwright الكاملة (`desktop-chromium` 1280×800 و`mobile-chromium` 390×844) بعد `npm run test:e2e:install` وإعداد `.env.e2e`.
- [ ] اختبار التباين في الوضعين الفاتح والداكن (خاصة `text-destructive` بعد `DAL-007`) والتنقل بلوحة المفاتيح (`Tab` / `Escape`).
- [ ] اختبار `supabase db reset` نظيف على قاعدة بيانات تجريبية بعد `DAL-001` وفحص `get_advisors(security)` و`get_advisors(performance)`.
- [ ] فحص أمني: اختبار IDOR على الطلبات والإيصالات والمؤهلات والخدمات، واختبار استدعاء PostgREST المباشر على `qualifications` و`notifications` و`profiles` و`email_otp_challenges`.
- [ ] قياس Lighthouse (Performance / Accessibility / Best Practices / SEO) على نسخة Vercel الإنتاجية بعد النشر.

---

## 21. Release Readiness Assessment (تقييم جاهزية الإطلاق — MVP Go / No-Go)

| محور الجاهزية | التقييم الحالي | الحالة | سبب التقييم |
| --- | :---: | :---: | --- |
| البناء، TypeScript، ESLint، والهوية البصرية «دليلك» | **95%** | `GO` | `npm run verify` ناجح (`61/61`)، 0 أخطاء، هوية موحدة 100%، تطابق ترجمة 100%. |
| المصادقة ورمز OTP ذي الـ 4 أرقام | **80%** | `CONDITIONAL` | يعمل حياً بالبريد الفعلي؛ يحتاج `DAL-005` (عداد محاولات ذري + `OTP_HASH_SECRET`) واختبار التسجيل E2E. |
| قاعدة البيانات وRLS ومزامنة الهجرات الحية | **55%** | `NO-GO` | غياب `024`/`025` عن Supabase الحي، عطل `profiles` RLS و`fetchReviews()`، و`2 × ERROR` في Security Advisor. |
| الوظائف الأساسية (الطلبات، الدفع المحلي، التقييمات، رفع الملفات) | **70%** | `NO-GO` | الكود غني ومبني جيداً، لكن حد 1MB في `next.config.ts` وعطل RLS للعميل والتقييمات وغياب اختبار الدفع الحي تمنع الإطلاق. |
| تجربة المستخدم والوضع الداكن وإتاحة الوصول | **72%** | `NO-GO` | التصميم جميل ومتناسق، لكن تباين `text-destructive` (`1.42:1`) في الوضع الداكن عائق واضح مع روابط جوال ناقصة. |
| الأمان التطبيقي | **68%** | `NO-GO` | يحتاج إغلاق `S-01`–`S-06` (سباق OTP، تجاوز تعليق المدير، `createNotificationAction`، كشف مسار المؤهلات). |
| النشر الإنتاجي (Vercel) والاختبارات الآلية | **45%** | `NO-GO` | الإنتاج على Commit قديم، متغيرات SMTP لم تُضَف في Vercel، وPlaywright يحتاج تشغيل حزمة E2E الكاملة. |

**الحكم النهائي:** **NO-GO مؤقتاً** — المنصة قطعت شوطاً هندسياً ممتازاً ولا تحتاج إعادة بناء، بل تحتاج **سباق إغلاق مركز (Sprint 1: مهام P0 `DAL-001` إلى `DAL-008`)** لتنتقل مباشرة إلى حالة **GO للإطلاق التجريبي (MVP Beta)**، تليها مهام **P1 (`DAL-009` إلى `DAL-013`)** لإطلاق الإنتاج العام بثقة كاملة.

---

## 22. Final Recommendations (التوصيات النهائية وخارطة الطريق المرتبة)

1. **الأولوية القصوى الفورية (إغلاق P0 — المقدر: 2–3 أيام عمل مركزة):**
   - حسم قرارات المالك الحرجة أولاً (خاصة **القرار 1** لسياسة ظهور التواصل و**القرار 5/6** لمزود البريد الإنتاجي).
   - تنفيذ `DAL-001` (تصحيح وتطبيق هجرات الإدارة على Supabase الحي) + `DAL-002` (إصلاح عرض التقييمات) + `DAL-003` (إصلاح `profiles` RLS للتواصل وطرفي الطلب) + `DAL-004` (رفع `bodySizeLimit` إلى `6mb`).
   - تنفيذ `DAL-005` + `DAL-006` (تحصين OTP الذري وإغلاق ثغرات الإشعارات و`qualifications` والمدير الموقوف وSecurity Advisors) + `DAL-007` (إصلاح تباين الوضع الداكن).
   - تنفيذ `DAL-008` (ضبط متغيرات Vercel Production ورفع التعديلات على `origin/main` والتحقق من `https://masarak-hm.vercel.app`).
2. **استكمال جودة MVP قبل الفتح للجمهور (إغلاق P1 — 2–4 أيام عمل):**
   - تنفيذ `DAL-009` (إصلاح الفلاتر والانتقال لبحث SQL مفهرس مع Pagination) + `DAL-010` (إغلاق فجوات تعليق الحساب) + `DAL-011` (إصلاح التحقق والملفات اليتيمة و`pricing_model`) + `DAL-012` (توحيد التنقل وروابط الجوال و`revalidatePath`) + `DAL-013` (تشغيل Playwright E2E الكامل شاملاً التسجيل والدفع المحلي).
3. **التلميع والأداء والتوثيق (إغلاق P2 — أسبوع لاحق):**
   - تنفيذ `DAL-014` (WCAG 2.1 و`loading/error.tsx`) + `DAL-015` (عزل `SmoothScrollProvider` واعتماد `next/image` و`React.cache()` وتحسين سياسات RLS الـ 25) + `DAL-016` (توليد `database.ts` وحذف الكود الميت وتحديث `docs/` وإضافة Vitest).
4. **التوسع المنظم لما بعد MVP (P3):**
   - البدء بـ `DAL-017` (واجهة توثيق مقدمي الخدمات والمؤهلات للإدارة) ثم بقية وحدات الإدارة والمفضلة والبلاغات حسب أولويات النمو الفعلي للسوق.

---
*أُعدّت هذه الوثيقة بناءً على الفحص المباشر للكود المصدري، وملفات التوثيق، وبيئة التشغيل، وقاعدة البيانات الحية في Supabase دون تعديل أي ملفات برمجية أو إعدادات.*
