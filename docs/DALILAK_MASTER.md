# الدليل المرجعي الشامل لمنصة دليلك (DALILAK_MASTER)

> **تاريخ التحديث:** 2026-12-06  
> **المصدر الأساسي للحقيقة:** الكود المصدري الفعلي للمستودع (`src/`، `supabase/migrations/`، `tests/`، `.github/`، `messages/`، `package.json`، `next.config.ts`، `vercel.json`).  
> **ملاحظة التوثيق:** تم التحقق من الوثائق السابقة في `docs/` وتحديث الفجوات التاريخية (مثل أعداد الترحيلات والجداول والاختبارات) لتطابق الحالة الفعلية للكود المصدري.

---

## 1. نظرة عامة على المشروع، الأهداف، نموذج العمل، والمصطلحات

### 1.1 نظرة عامة والأهداف
**دليلك (Dalilak)** هي منصة سوق رقمي (Digital Marketplace) موجهة للسوق المحلي في **اليمن** (مع قابلية التوسع مستقبلاً)، تربط بين **طالبي الخدمة** (الطلاب، أولياء الأمور، الخريجين، العملاء) و**مقدمي الخدمات** (المستقلين، المعلمين، والمهنيين).

تتيح المنصة اكتشاف مقدمي الخدمات ومقارنتهم والتواصل معهم بناءً على:
- الفئة والتخصص (`categories` و`subcategories`).
- الموقع الجغرافي (`locations`: المحافظات/المدن والمديريات).
- المهارات والخبرات والمؤهلات (`qualifications`) ومعرض الأعمال (`portfolio_items`).
- التسعير (`pricing_model`: ثابت، بالساعة، يبدأ من، أو عرض سعر مخصص).
- التقييمات والمراجعات الموثقة (`reviews`) ومقاييس الثقة (`trust`).

### 1.2 نموذج العمل والقاعدة الجوهرية
- **الحساب الموحد (Single Account Dual-Role):** يمتلك المستخدم حساباً واحداً فقط (`profiles`) يمكنه من خلاله العمل كـ **طالب خدمة (Customer)** وفي الوقت نفسه إنشاء ملف **مقدم خدمة (Provider)** عبر `provider_profiles` دون الحاجة لحسابين منفصلين.
- **نموذج الدفع المحلي:** لا تعتمد المنصة حالياً على بوابات دفع إلكترونية عالمية؛ بل تدعم **التحويلات المالية المحلية في اليمن** (الكريمي، البنوك اليمنية، شركات الصرافة، الشبكات المحلية) بعملات `YER` و`SAR` و`USD` مع رفع إيصالات الدفع (`payment_receipts`) والتحقق منها عبر بوابات الدفع داخل دورة حياة الطلب.
- **البيئة المستهدفة:** محسّنة للعمل على الخطط المجانية/الاقتصادية (مثل Supabase Free Plan وVercel Hobby) مع تقليل استهلاك التخزين عبر المحادثات العابرة (Ephemeral Chat) وإيقاف حفظ محادثات الذكاء الاصطناعي في قاعدة البيانات.

### 1.3 المصطلحات الأساسية (Terminology)
| المصطلح | المعنى في النظام |
|---|---|
| **Customer / Seeker** | طالب الخدمة؛ أي مستخدم مسجل يطلب خدمة أو يبحث عنها. |
| **Provider** | مقدم الخدمة؛ مستخدم لديه سجل في `provider_profiles` واجتاز متطلبات الجاهزية. |
| **Provider Readiness** | جاهزية مقدم الخدمة (8 شروط إلزامية تشمل توثيق الهوية والموافقة على الشروط وطريقة دفع فعالة). |
| **Service Request (Order)** | طلب خدمة يمر بـ 8 حالات و6 مراحل تفاعلية بين العميل والمقدم. |
| **Financial Agreement** | الاتفاق المالي الموثق على الطلب (`agreed_amount`، `payment_timing`، `upfront_required_amount`). |
| **Payment Gate** | بوابة الدفع التي تحسب المبالغ المؤكدة بالوحدات الصغرى (`minor units`) لفتح التنفيذ أو الإكمال. |
| **Ephemeral Order Chat** | محادثة مرتبطة بالطلب تُفتح أثناء الحالات النشطة وتُحذف من قاعدة البيانات وذاكرة المتصفح عند إغلاق الطلب. |
| **Trust Engine** | محرك الثقة والمخالفات (`trust_violation_ledger`) الذي يفرض قيوداً تدريجية على مستوى المستخدم. |
| **Admin RBAC** | نظام صلاحيات الإدارة الموزع بين `super_admin` و`admin` و`support_admin` عبر `admin_roles`. |

---

## 2. جميع الميزات والوظائف وحالة تنفيذها الفعلية

| الوحدة / الميزة | المسار الرئيسي | الحالة الفعلية | ملاحظات التحقق |
|---|---|---|---|
| **المصادقة وOTP البريدي** | `src/features/authentication/` | **مكتملة (Implemented)** | تسجيل، دخول، OTP من 4 أرقام، استعادة كلمة المرور، إبطال الجلسات عند التعليق. |
| **ملفات المستخدمين** | `src/features/users/` | **مكتملة (Implemented)** | عرض وتعديل الملف الشخصي، رفع الصورة الشخصية (`avatars`)، تغيير كلمة المرور. |
| **ملفات مقدمي الخدمات والجاهزية** | `src/features/providers/` | **مكتملة (Implemented)** | التأهيل من 8 مراحل، المؤهلات، الجاهزية الإلزامية (`readiness.ts`). |
| **توثيق الهوية (KYC)** | `src/features/identity-verification/` | **مكتملة (مع تقييد اختياري)** | الفحص المحلي، تنقية EXIF، المعاينة المؤمنة، الجدولة. **ملاحظة:** الفحص الخارجي عبر Vision AI معطّل افتراضياً (`IDENTITY_AI_EXTERNAL_ENABLED=false`). |
| **إدارة الخدمات والتصنيفات** | `src/features/services/`, `categories/` | **مكتملة (Implemented)** | إنشاء/تعديل/نشر الخدمات، التصنيفات والفرعيات، قيود الجاهزية. |
| **البحث الموحد والاكتشاف** | `src/features/search/` | **مكتملة (Implemented)** | بحث `pg_trgm`، فلاتر متقدمة، فرز، و`GET /api/search`. |
| **معرض الأعمال والمفضلة** | `src/features/portfolio/`, `favorites/` | **مكتملة (Implemented)** | إدارة أعمال المقدم، وحفظ المقدمين في المفضلة. |
| **دورة حياة الطلبات والتسليم** | `src/features/requests/`, `delivery/` | **مكتملة (Implemented)** | 8 حالات، 6 خطوات، تسليم ملفات وروابط، طلبات التعديل، الإكمال. |
| **المدفوعات المحلية والإيصالات** | `src/features/payments/` | **مكتملة (Implemented)** | طرق دفع المقدم، رفع الإيصالات، بوابات الدفع، مراجعة المقدم، رقابة الإدارة للقراءة فقط. |
| **المؤقتات والمواعيد النهائية** | `src/features/requests/deadlines/` | **مكتملة (Implemented)** | مؤقتات المراحل، طلبات التمديد، التذكيرات، مهام Cron اليومية. |
| **المحادثة العابرة للطلبات** | `src/features/requests/chat/` | **مكتملة (Implemented)** | محادثة نشطة أثناء الطلب، حذف تلقائي عند الإغلاق، بدون وصول إداري. |
| **النزاعات وبلاغات السلامة** | `src/features/requests/disputes/`, `safety-reports/` | **مكتملة (Implemented)** | فتح نزاع، تجميد المؤقتات، حفظ الأدلة، الاستئناف، بلاغات السلامة. |
| **محرك الثقة والقيود** | `src/features/trust/` | **مكتملة (Implemented)** | سجل المخالفات، النقاط، القيود التدريجية، الاستئنافات، المصالحة التلقائية. |
| **التقييمات والإشعارات** | `src/features/reviews/`, `notifications/` | **مكتملة (Implemented)** | تقييمات حقيقية بعد الإكمال، إشعارات ثنائية اللغة. |
| **المساعد الذكي والتوصيات** | `src/features/ai/` | **مكتملة (مع تعطيل الحفظ)** | مساعد العميل (7 أدوات للقراءة)، مساعد المقدم (5 مسارات)، إعادة ترتيب التوصيات. **ملاحظة:** حفظ محادثات العميل في DB معطّل عمداً لتوفير المساحة. |
| **لوحة الإدارة (Admin Console)** | `src/features/admin/` | **مكتملة (Implemented)** | 15 قسماً إدارياً نشطاً بصلاحيات RBAC دقيقة وسجل تدقيق غير قابل للتعديل. |
| **واجهة `/auth/callback` لـ OAuth** | `src/app/[locale]/(auth)/auth/callback/` | **غير مكتملة UI** | المعالج الخلفي يدعم `code` و`token_hash`، لكن لا توجد أزرار تسجيل دخول عبر OAuth في واجهة المستخدم. |
| **صفحة تقييمات المقدم `/workspace/reviews`** | `src/lib/constants/index.ts` | **ناقصة (Missing Route)** | الثابت `ROUTES.provider.reviews` معرّف، لكن لا يوجد ملف `page.tsx` مقابل له. |
| **صفحة `/design-system`** | `src/app/[locale]/(public)/design-system/` | **معطّلة عمداً** | تعيد `notFound()` (`404`) للزوار في الإنتاج. |

---

## 3. الحزمة التقنية الكاملة، المكتبات، التبعيات، الإصدارات، والأغراض

من ملف `package.json`:

### 3.1 التبعيات الأساسية (Dependencies)
| الحزمة | الإصدار | الغرض |
|---|---|---|
| `next` | `15.5.29` | إطار العمل الأساسي (App Router، Server Actions، SSR/Streaming). |
| `react` / `react-dom` | `19.1.0` | مكتبة بناء واجهات المستخدم. |
| `@supabase/supabase-js` | `^2.119.0` | عميل Supabase للتعامل مع قاعدة البيانات، المصادقة، والتخزين. |
| `@supabase/ssr` | `^0.12.7` | إدارة جلسات Supabase عبر الكوكيز في SSR وMiddleware. |
| `next-intl` | `^4.14.9` | التدويل (`ar`/`en`)، التوجيه، ودعم RTL/LTR. |
| `tailwindcss` / `@tailwindcss/postcss` | `^4` | نظام التصميم والتنسيق المبني على Tailwind CSS v4. |
| `tailwind-merge` / `clsx` / `class-variance-authority` | `^3.7.0` / `^2.1.1` / `^0.7.1` | دمج الأصناف وبناء متغيرات المكونات (Variants). |
| `@radix-ui/react-*` | `dialog`, `dropdown-menu`, `label`, `radio-group`, `select`, `separator`, `switch`, `tabs`, `tooltip` | مكونات واجهة مستخدم متاحة (Accessible Primitives). |
| `lucide-react` | `^1.70.0` | الأيقونات. |
| `motion` | `^14.11.1` | حركات الواجهة والتفاعلات الدقيقة (UI Micro-interactions). |
| `gsap` / `@gsap/react` | `^3.15.1` / `^2.1.2` | حركات التمرير في الصفحة الرئيسية فقط. |
| `lenis` | `^1.3.27` | التمرير السلس في الصفحة الرئيسية على أجهزة سطح المكتب. |
| `react-hook-form` / `@hookform/resolvers` | `^7.91.0` / `^7.0.5` | إدارة النماذج والتحقق منها. |
| `zod` | `^3.25.76` | التحقق من صحة البيانات والمخططات (Schemas). |
| `nodemailer` | `^10.6.1` | إرسال رسائل البريد الإلكتروني (OTP) عبر SMTP. |
| `@sentry/nextjs` | `^11.20.0` | مراقبة الأخطاء وتتبعها في الخادم والعميل والـ Edge. |
| `server-only` | `^0.0.1` | منع استيراد وحدات الخادم داخل مكونات العميل. |

### 3.2 تبعيات التطوير والاختبار (DevDependencies)
- `typescript` (`^5`), `@types/node` (`^20`), `@types/react` (`^19`), `@types/react-dom` (`^19`), `@types/nodemailer` (`^8.0.2`).
- `eslint` (`^9`), `@eslint/eslintrc` (`^3`), `eslint-config-next` (`15.5.29`).
- `@playwright/test` (`^1.65.1`) لاختبارات E2E.

---

## 4. معمارية النظام وهيكل المجلدات

يعتمد المشروع معمارية **Feature-Modular Next.js App Router**:
- **طبقة التوجيه (`src/app/`):** مسارات رفيعة (Thin Routes) مقسمة إلى `[locale]` مع مجموعات مسارات `(public)`، `(auth)`، `(customer)`، `(provider)`، `customer/`، `provider/`، `admin/`، و`api/`.
- **طبقة الميزات (`src/features/`):** تحتوي على 20 وحدة مستقلة ذاتياً؛ تضم كل وحدة `actions/` (Server Actions)، `queries.ts` (جلب البيانات)، `components/`، `schemas.ts`، `constants.ts`، و`lib/`.
- **طبقة البنية المشتركة (`src/lib/`):** عملاء Supabase، الذكاء الاصطناعي (`lib/ai/`)، البريد (`lib/email/`)، الأمان (`lib/security/`)، الأخطاء (`lib/errors/`)، التدويل (`lib/i18n/`)، والحركة (`lib/motion.ts`، `lib/gsap.ts`).
- **طبقة المكونات (`src/components/`):** مكونات التصميم الأساسية (`ui/`)، المكونات المشتركة (`shared/`)، وهياكل الصفحات (`layouts/`).
- **طبقة البيانات (`supabase/`):** 54 ملف ترحيل SQL، وقوالب البريد (`templates/`).

```text
DALILAK_WEB/
├── .github/workflows/ci.yml       # بوابة الجودة CI
├── docs/                          # الوثائق التقنية والتقارير
├── messages/                      # ملفات الترجمة (ar.json, en.json)
├── public/                        # الأصول الثابتة (خطوط Cairo، شعارات)
├── scripts/                       # سكربتات البيانات التجريبية
├── src/
│   ├── app/                       # مسارات App Router وAPI Routes
│   ├── components/                # مكونات UI والهياكل المشتركة
│   ├── config/                    # إعدادات الموقع والثيم
│   ├── features/                  # 20 وحدة ميزات مستقلة
│   ├── hooks/                     # Hooks مشتركة
│   ├── lib/                       # مكتبات البنية التحتية والأمان وAI
│   ├── styles/globals.css         # متغيرات التصميم وTailwind v4
│   ├── types/                     # عقود TypeScript المشتركة
│   ├── instrumentation.ts         # تهيئة Sentry
│   ├── middleware.ts              # CSP + i18n + Supabase Auth + Admin Proxy
│   └── proxy.ts                   # حارس مسارات الإدارة (Admin RBAC)
├── supabase/migrations/           # 54 ملف ترحيل (001 إلى 063)
├── tests/                         # 43 ملف اختبار وحدة + 28 ملف E2E
├── next.config.ts                 # إعدادات Next.js وHeaders وSentry
├── playwright.config.ts           # إعدادات Playwright
└── vercel.json                    # جدولة 4 مهام Cron يومية
```

---

## 5. جميع الصفحات، المسارات، المكونات، الـ Hooks، والخدمات

### 5.1 مسارات الصفحات (`src/app/[locale]/`)
- **الجذر والعامة `(public)`:**
  - `/[locale]` (الرئيسية)، `/about`، `/assistant` (مساعد AI)، `/categories`، `/categories/[slug]`، `/contact`، `/faq`، `/payment-cancellation-policy`، `/privacy`، `/providers`، `/providers/[slug]`، `/search`، `/service-policy`، `/services`، `/services/[id]`، `/terms`، و`/[...rest]` (404 محلية).
  - `/design-system` (معطّلة وتعيد `404`).
- **المصادقة `(auth)`:**
  - `/login`، `/register`، `/forgot-password`، `/reset-password`، و`GET /auth/callback`.
- **مساحة طالب الخدمة `(customer)` و`customer/`:**
  - `/account` (إعادة توجيه إلى `/customer/dashboard`)، `/profile`، `/profile/edit`، `/customer/dashboard`، `/customer/favorites`، `/customer/requests`، `/customer/requests/new`، `/customer/requests/[id]`، `/customer/requests/[id]/chat`، `/customer/requests/[id]/disputes`، `/customer/trust-center`.
- **مساحة مقدم الخدمة `(provider)` و`provider/`:**
  - `/workspace` (توجيه ذكي إلى `/workspace/profile` أو `/provider/dashboard`)، `/workspace/profile` (التأهيل وتعديل الملف المهني)، `/provider/dashboard`، `/provider/services`، `/provider/services/new`، `/provider/services/[id]/edit`، `/provider/payment-methods`، `/provider/portfolio`، `/provider/requests`، `/provider/requests/[id]`، `/provider/requests/[id]/chat`، `/provider/requests/[id]/disputes`.
- **لوحة الإدارة `admin/`:**
  - `/admin` (توجيه إلى `/admin/dashboard`)، `/admin/dashboard`، `/admin/users`، `/admin/users/[id]`، `/admin/roles` (`super_admin` فقط)، `/admin/categories`، `/admin/locations`، `/admin/providers`، `/admin/providers/[id]`، `/admin/services`، `/admin/requests`، `/admin/requests/[id]`، `/admin/disputes`، `/admin/disputes/[id]`، `/admin/trust-safety`، `/admin/payments`، `/admin/payments/[id]`، `/admin/reviews`، `/admin/announcements`، `/admin/audit-logs`، `/admin/settings`، و`/admin/[...rest]`.

### 5.2 مسارات الـ API (`src/app/api/`)
- `GET /api/search` (بحث عام مقيد بمعدل 60 طلب/دقيقة).
- `GET /api/time` (توقيت الخادم UTC لمزامنة العدادات).
- `GET /api/provider/readiness` (حالة جاهزية مقدم الخدمة).
- `GET /api/admin/identity/documents/[submissionId]/[documentId]` (معاينة وثائق الهوية المسجلة في سجل التدقيق).
- **مسارات AI:** `POST /api/ai/customer/chat`، `GET /api/ai/customer/conversations` (معطّل)، `GET/DELETE /api/ai/customer/conversations/[id]` (معطّل)، `POST /api/ai/recommendations`، ومسارات المقدم (`service-draft`، `category-check`، `refine-description`، `profile-improve`، `suggest-reply`).
- **مسارات Cron (محمية بـ `CRON_SECRET`):** `/api/cron/cancel-expired-requests`، `/api/cron/process-identity-screening`، `/api/cron/process-transaction-deadlines`، `/api/cron/reconcile-trust-enforcement`.

### 5.3 المكونات والـ Hooks والخدمات الرئيسية
- **Hooks:** `src/hooks/use-prefers-reduced-motion.ts`، `src/features/users/hooks/use-avatar-upload.ts`، `src/features/ai/customer/components/use-customer-ai-chat.ts`.
- **المكونات الأساسية:** `src/components/ui/` (أزرار، حقول، نوافذ حوارية، تبويبات)، `src/components/layouts/` (`PublicLayout`، `CustomerLayout`، `ProviderLayout`، `AdminLayout`)، `src/components/shared/` (`ThemeProvider`، `SmoothScrollProvider`، `PlatformOperationsGuard`، `FloatingAiChatbotLauncher`).

---

## 6. جداول قاعدة البيانات، الأعمدة، العلاقات، الدوال، الـ Triggers، الترحيلات، وسياسات RLS

> **تصحيح مهم للوثائق القديمة:** تذكر `docs/DATABASE_SCHEMA.md` و`docs/ERD.md` وجود 26 ترحيلاً و18 جدولاً و5 حاويات تخزين. الكود الفعلي في `supabase/migrations/` يحتوي على **54 ملف ترحيل** (`20261110000001` إلى `20261205000063`)، و**41 جدولاً أساسياً** مفعّل عليها RLS، و**2 Views** (`security_invoker`)، و**9 أنواع ENUM**، و**8 حاويات تخزين (Storage Buckets)**.

### 6.1 الجداول الأساسية (41 جدولاً في `public`)
1. **الهوية والكتالوج والمواقع:** `locations` (هرمي `city`/`district`)، `categories`، `subcategories` (مفتاح مركب `(id, category_id)`)، `profiles` (مرتبط بـ `auth.users` مع حقول الموافقة على الشروط في `061`)، `provider_profiles` (مع حقول الهوية `053` والجاهزية والقيود `054`)، `provider_favorites` (`051`).
2. **وثائق المقدم والخدمات:** `qualifications`، `portfolio_items`، `services` (مرتبطة بـ `provider_profiles` و`categories` و`subcategories` و`locations`).
3. **الطلبات والمدفوعات والتسليم والمحادثة:** `service_requests` (تضم الاتفاق المالي، حالة التسليم، النزاعات، والمؤقتات)، `request_status_history`، `reviews` (تقييم واحد لكل طلب مكتمل)، `notifications`، `provider_payment_methods`، `payment_receipts`، `payment_receipt_audit_logs`، `request_deliveries`، `request_delivery_files`، `request_messages`، `request_chat_read_states`، `request_deadline_extensions`، `request_deadline_reminders`.
4. **النزاعات والسلامة والثقة:** `request_disputes` (`DSP-YYYY-NNNNNN`)، `dispute_case_entries`، `dispute_case_evidence`، `safety_reports` (`RPT-YYYY-NNNNNN`)، `safety_report_events`، `trust_violation_ledger` (`TVL-YYYY-NNNNNN`)، `user_trust_restrictions`.
5. **توثيق الهوية (`053`):** `provider_identity_submissions`، `provider_identity_documents`، `provider_identity_screening_jobs`، `provider_identity_audit_logs`.
6. **المصادقة والإدارة والنظام:** `email_otp_challenges` (`service_role` فقط)، `admin_roles` (`UNIQUE(user_id)`)، `admin_audit_logs`، `admin_activity_logs`، `platform_settings`، `platform_setting_audit_logs`، `system_announcements`، `ai_usage_logs`.

### 6.2 حاويات التخزين (8 Storage Buckets)
| الحاوية | الخصوصية | الحد الأقصى | الترحيل |
|---|---|---|---|
| `avatars` | عامة (`public`) | 2 MB | `006` |
| `service-images` | عامة (`public`) | 5 MB | `009` |
| `portfolio` | عامة (`public`) | 5 MB | `016` |
| `provider-documents` | خاصة (`private`) | 5 MB | `007` |
| `payment-receipts` | خاصة (`private`) | 5 MB (وليس 10 MB كما ذُكر قديماً) | `026` |
| `request-deliveries` | خاصة (`private`) | 10 MB | `049` |
| `provider-identity-documents` | خاصة (`private`) | 5 MB | `053` |
| `dispute-evidence` | خاصة (`private`) | 10 MB | `057` |

### 6.3 الدوال والـ Triggers وسياسات RLS
- **دوال RPC الرئيسية:** `search_marketplace` (مفهرسة بـ `pg_trgm`)، `compute_request_payment_gate`، `review_payment_receipt_atomic`، `submit_request_delivery`، `confirm_request_delivery_and_complete`، `send_order_chat_message`، `open_request_dispute`، `submit_safety_report`، `get_provider_readiness`، `verify_or_increment_otp_attempt`، `cancel_expired_pending_service_requests`، `process_transaction_deadlines_and_reminders`، و`reconcile_expired_trust_enforcements`.
- **الـ Triggers الأمنية:** حماية الأعمدة الحساسة (`trg_protect_profile_privileged_columns`، `trg_protect_provider_privileged_columns`، `trg_protect_service_request_columns`)، منع التكرار بأقفال استشارية (`pg_advisory_xact_lock` في `062` للطلبات و`063` للإيصالات)، ومنع التعديل/الحذف في جداول التدقيق والسجلات (`immutability triggers`).
- **سياسات RLS (`035`, `059`, `060`):** جميع الجداول الـ 41 محمية بـ RLS، مع تغليف `(select auth.uid())` لتحسين الأداء، وفحص `is_account_active` في سياسات التخزين (Fail-Closed)، وسحب صلاحيات `DELETE` المباشرة على `provider_profiles` و`service_requests` و`UPDATE` على `payment_receipts` (`060`).

---

## 7. واجهات برمجة التطبيقات (APIs)، التكاملات، وكلاء الذكاء الاصطناعي، والخدمات الخارجية

- **مزود الذكاء الاصطناعي (`src/lib/ai/`):** يعتمد افتراضياً على **OpenRouter** (`https://openrouter.ai/api/v1`) ونموذج `openai/gpt-4o-mini` مع مهلة `18000ms` وإعادة محاولة تلقائية، مع دعم خفض القدرات التلقائي (Capability Downgrade) عند استجابات `HTTP 400`.
- **مساعد العميل (`src/features/ai/customer/`):** منسق (`agent-orchestrator.ts`) يدير حتى 3 جولات أدوات و4 استدعاءات كحد أقصى في الدورة، باستخدام **7 أدوات قراءة فقط** (`search_services`، `search_providers`، `get_service_details`، `get_provider_profile`، `compare_providers`، `get_categories`، `get_platform_help`).
- **مساعد المقدم (`src/features/ai/provider/`):** 5 مسارات مساعدة (`service_draft`، `category-check`، `refine-description`، `profile-improve`، `suggest-reply`) مع التحقق من الملكية والجاهزية.
- **التكاملات الخارجية:**
  - **Supabase:** قاعدة البيانات، المصادقة، والتخزين.
  - **SMTP / Resend:** إرسال رموز OTP (`src/lib/email/otp-mailer.ts`).
  - **Upstash Redis:** تحديد المعدل الموزع عبر Lua (`src/lib/security/rate-limit.ts`) مع بديل في الذاكرة المحلية (`MAX_MEMORY_KEYS = 5000`).
  - **Sentry (`@sentry/nextjs`):** تتبع الأخطاء مع تنقية PII في `beforeSend` (`src/lib/errors/sentry-config.ts`).

---

## 8. أدوار المستخدمين، الصلاحيات (RBAC)، والمصادقة

- **أدوار المنصة (`profiles.role`):** `user`، `moderator`، `admin`.
- **نظام الصلاحيات الإدارية (`src/features/admin/lib/admin-permissions.ts`):**
  - `super_admin` (رتبة 3): صلاحيات كاملة بما فيها `roles:manage`.
  - `admin` (رتبة 2): صلاحيات تشغيلية، باستثناء الصلاحيات الحساسة (`identity:review`، `disputes:*`، `reports:*`، `trust:*`) التي تتطلب منحاً صريحاً.
  - `support_admin` (رتبة 1): صلاحيات مقيدة حسب المصفوفة الممنوحة.
  - إذا وُجد سجل معطل في `admin_roles`، يُمنع الرجوع إلى `profiles.role = 'admin'` (Fail-Closed).
- **المصادقة:** تسجيل بالبريد + كلمة المرور + الموافقة الإلزامية على الشروط + رمز OTP من 4 أرقام (صلاحية 5 دقائق، 5 محاولات كحد أقصى). يتم التحقق من الجلسة في الخادم عبر `supabase.auth.getUser()` وإبطالها فوراً عند تعليق الحساب.

---

## 9. قواعد العمل وسير العمليات (Business Rules & Workflows)

1. **الطلبات (`src/features/requests/`):** 8 حالات (`pending`, `accepted`, `in_progress`, `delivered`, `revision_requested`, `completed`, `rejected`, `cancelled`). لا يمكن لمقدم الخدمة إكمال الطلب ذاتياً؛ الإكمال حصري للعميل بعد التسليم.
2. **المدفوعات (`src/features/payments/`):** تحويل محلي + رفع إيصال. بوابة الدفع تحسب المبلغ المؤكد لفتح مرحلة التنفيذ (`canStartExecution`) أو الإكمال (`canCompleteOrder`). الإدارة تراقب فقط ولا تعتمد الإيصالات.
3. **التسليم (`src/features/requests/delivery/`):** يدعم الملفات (`10 MB` للملف، 5 ملفات، `25 MB` إجمالاً)، الروابط الخارجية (حد أقصى 5)، أو إثبات الحضور.
4. **المحادثة العابرة (`src/features/requests/chat/`):** بحد أقصى `2000` حرف/رسالة و`500` رسالة/طلب؛ تُحذف تلقائياً عند الوصول لحالة نهائية.
5. **توثيق الهوية والجاهزية (`src/features/identity-verification/`, `providers/readiness.ts`):** 8 متطلبات إلزامية قبل السماح بإنشاء أو نشر أي خدمة.
6. **المواعيد النهائية والنزاعات (`deadlines/`, `disputes/`):** فتح النزاع يجمّد المؤقتات تلقائياً (`hasActiveDispute`).
7. **محرك الثقة (`src/features/trust/`):** عتبات تصاعدية (`9` عادي، `19` تحذير، `39` تقييد مستهدف، `59` تقييد معاملات، `79` تعليق مؤقت، `80+` مراجعة مشددة).

---

## 10. واجهة المستخدم وتجربة المستخدم (UI/UX)، نظام التصميم، والتوطين

- **نظام التصميم (`src/styles/globals.css`, `docs/DESIGN_SYSTEM.md`):** هوية "الأزرق البترولي والفضي" (`#102A36`, `#17485A`, `#34798A`, `#C5D4D9`, `#F4F7F8`). وضع نهاري (`Petrol Daylight`) ووضع ليلي افتراضي (`Deep Petrol`).
- **الخطوط والحركة:** خط **Cairo** المستضاف ذاتياً (`300-800`) مع `letter-spacing: 0 !important` للعربية. **Motion** لتفاعلات الواجهة، و**GSAP + Lenis** للصفحة الرئيسية فقط على سطح المكتب، مع احترام `prefers-reduced-motion`.
- **التوطين (`messages/ar.json`, `messages/en.json`):** 45 مساحة اسم (Namespace) و5,743 مفتاح ترجمة متطابق بنسبة 100% بين العربية (`rtl` افتراضي) والإنجليزية (`ltr`) عبر `next-intl` و`pickMessages()` لتقليل حجم حمولة RSC.

---

## 11. الآليات الأمنية والثغرات/الملاحظات المعروفة

- **الآليات المطبقة:** CSP ديناميكي بـ `nonce` في `src/middleware.ts`، رؤوس أمان في `next.config.ts`، حماية `CRON_SECRET` بتوقيت ثابت، منع كشف المفاتيح عبر `NEXT_PUBLIC_` في `src/lib/env.ts`، فحص Magic Bytes والملفات المتعددة الصيغ وإزالة EXIF، حماية ضد حقن الأوامر (Prompt Injection) في AI، وأقفال التزامن في PostgreSQL.
- **ملاحظات وتوصيات مفتوحة (من تقارير التدقيق):**
  - 4 ثغرات عابرة في `npm audit --omit=dev` (`postcss`, `zod`, `next`, `minimatch`؛ 0 حرجة) تتطلب ترقيات رئيسية (`Next 16` / `Zod 4`).
  - رمز OTP للاستعادة من 4 أرقام (يُوصى بترقيته مستقبلاً إلى 6 أرقام).
  - عدم وجود فحص فيروسات (ClamAV) على الخادم لملفات `.zip` وOffice في التسليمات.

---

## 12. البنية التحتية للاختبارات وتغطية الاختبارات الحالية

- **اختبارات الوحدة (`tests/unit/`):** **43 ملف اختبار** (`*.test.ts`) تعمل عبر مشغل Node.js الأصلي (`npm run test:unit`). تغطي الأمان، الصلاحيات، الذكاء الاصطناعي، حزم الأعمال (`WP01`–`WP07`)، وتجربة المستخدم (`UX01`–`UX09`). (سجلت تقارير CI الأخيرة نجاح `440/440` اختباراً).
- **اختبارات E2E (`tests/e2e/`):** **28 ملف مواصفات** (`*.spec.ts`) عبر Playwright (`desktop-chromium` و`mobile-chromium`). الاختبارات الكتابية مقيدة بمتغير `E2E_ALLOW_WRITES=1` وتُتخطى تلقائياً عند غياب بيانات الاعتماد.

---

## 13. الاستضافة، النشر، CI/CD، وأسماء متغيرات البيئة

- **الاستضافة والجدولة (`vercel.json`):** Vercel مع 4 مهام Cron يومية (`0 3 * * *`، `0 4 * * *`، `0 6 * * *`، `0 7 * * *`).
- **CI/CD (`.github/workflows/ci.yml`):** يعمل عند `push` إلى `main` و`pull_request` على Node.js 24: فحص تطابق مفاتيح i18n، `typecheck`، `lint`، `test:unit`، و`build`.
- **متغيرات البيئة (الأسماء فقط):**
  - **عامة:** `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SENTRY_DSN`, `NEXT_PUBLIC_APP_VERSION`, `NEXT_PUBLIC_VERCEL_ENV`.
  - **خادم أساسية:** `SUPABASE_SERVICE_ROLE_KEY`, `OTP_HASH_SECRET`, `CRON_SECRET`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`.
  - **بريد إلكتروني:** `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM_EMAIL`, `SMTP_FROM_NAME`, `RESEND_API_KEY`, `RESEND_FROM_EMAIL`.
  - **ذكاء اصطناعي وهوية:** `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL`, `AI_TIMEOUT_MS`, `AI_MAX_RETRIES`, `AI_DAILY_BUDGET_USD`, `AI_APP_TITLE`, `AI_APP_REFERER`, `IDENTITY_AI_EXTERNAL_ENABLED`, `IDENTITY_AI_PRIVACY_APPROVED`, `IDENTITY_AI_ZDR_REQUIRED`, `IDENTITY_AI_MODEL`, `IDENTITY_AI_BASE_URL`, `IDENTITY_AI_API_KEY`, `IDENTITY_AI_TIMEOUT_MS`, `IDENTITY_SCREENING_DAILY_LIMIT`, `IDENTITY_SCREENING_DAILY_BUDGET_USD`, `IDENTITY_SCREENING_BATCH_SIZE`, `IDENTITY_RETENTION_APPROVED_DAYS`, `IDENTITY_RETENTION_REJECTED_DAYS`.
  - **Sentry وCI/E2E:** `SENTRY_DSN`, `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN`, `PLAYWRIGHT_BASE_URL`, `PLAYWRIGHT_PORT`, `PLAYWRIGHT_CHANNEL`, `E2E_CUSTOMER_EMAIL`, `E2E_CUSTOMER_PASSWORD`, `E2E_PROVIDER_EMAIL`, `E2E_PROVIDER_PASSWORD`, `E2E_ADMIN_EMAIL`, `E2E_ADMIN_PASSWORD`, `E2E_SERVICE_ID`, `E2E_REMOTE_SERVICE_ID`, `E2E_PAYMENT_REQUEST_ID`, `E2E_ALLOW_WRITES`, `AI_TEST_ISOLATED_CATALOG`.

---

## 14. الميزات المكتملة، غير المكتملة، والمخططة

- **مكتملة:** جميع الوحدات الـ 20 في `src/features/`، لوحة الإدارة بـ 15 قسماً، نظام الثقة، النزاعات، التوثيق، الدفع المحلي، المحادثة العابرة، والذكاء الاصطناعي.
- **غير مكتملة / معطلة جزئياً:** واجهة OAuth في `(auth)`، مسار `/workspace/reviews` المفقود، حفظ محادثات AI في DB (معطّل عمداً)، وفحص Vision AI الخارجي للهوية (معطّل افتراضياً).
- **مخططة / غير منجزة تشغيلياً:** بيئة Staging منفصلة في Supabase، تشغيل اختبارات E2E الكتابية (`E2E_ALLOW_WRITES=1`) على بيئة Staging، وترقية Cron إلى وتيرة ساعية (تتطلب Vercel Pro).

---

## 15. الأخطاء المعروفة، القيود، الديون التقنية، وجاهزية الإنتاج

- **جاهزية الإنتاج:** `PARTIAL PASS` — البنية الأساسية جاهزة ومختبرة على مستوى الوحدة، لكن قائمة التحقق الإنتاجية (`docs/PRODUCTION_CHECKLIST.md`) لا تزال تنتظر تشغيل اختبارات E2E الكتابية على Staging والتحقق النهائي من إعدادات الإنتاج.
- **قيود المنصة:** حد جسم الطلب في Vercel Serverless (`4.5 MB` رغم ضبط `26mb` في `next.config.ts`)، عدم توفر Redis في حال غياب Upstash (يعود للذاكرة المحلية)، وإرجاع `HTTP 200` أثناء Streaming عند استدعاء `notFound()` في المسارات التي تحتوي على `loading.tsx`.
- **ديون تقنية وUX:** ترقيم الصفحات في ذاكرة الخادم لـ `queryAdminPaymentReceiptsList`، غياب ترقيم الصفحات في بعض جداول الإدارة، نصوص إنجليزية خام في بعض واجهات الإدارة، وبعض تخطيطات `(customer)`/`customer` المكررة.

---

## 16. سياق أساسي للمطورين المستقبليين ووكلاء البرمجة بالذكاء الاصطناعي

1. **لا تفترض وجود حسابات منفصلة:** العميل والمقدم يشتركان في `profiles.id`، والقدرات المهنية تُقرأ من `provider_profiles`.
2. **التزم ببوابة الجاهزية:** أي تعديل على إنشاء الخدمات أو الذكاء الاصطناعي للمقدم يجب أن يمر عبر `getAuthoritativeProviderReadinessForUser`.
3. **احترم قيود الخطة المجانية:** لا تُعد تفعيل حفظ محادثات AI أو المحادثات الدائمة للطلبات دون مراجعة حدود التخزين.
4. **تحقق من الترحيلات أولاً:** اعتمد على `supabase/migrations/` (54 ملفاً) وليس `docs/DATABASE_SCHEMA.md` القديم.
5. **أوامر التحقق القياسية:** `npm run verify` (`typecheck && lint && build`) و`npm run test:unit`.
