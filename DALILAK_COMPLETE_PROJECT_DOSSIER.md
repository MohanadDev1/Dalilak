# الوثيقة الهندسية والتقنية الشاملة لمشروع «دليلك» (Dalilak)

> **ملف الوثيقة:** `DALILAK_COMPLETE_PROJECT_DOSSIER.md`
> **تاريخ الاستخراج:** `2026-11-29`
> **الجهة المستفيدة:** مراجعة برمجية وهندسية وأمنية شاملة (مستقلة بالكامل عن أي سياق محادثة سابقة)
> **نطاق الفحص:** فحص قراءة فقط (Read-Only) للشيفرة المصدرية، ملفات التهيئة، الهجرات SQL، الترجمات، الاختبارات، ومخرجات البناء المحلية داخل مستودع العمل. **لم يتم تعديل أي شيفرة أو إعدادات أو قاعدة بيانات.**
> **سياسة الأسرار:** خالية تماماً من أي مفاتيح API أو كلمات مرور أو رموز جلسات أو بيانات مستخدمين حقيقية.

---

## منهجية التصنيف والشفافية المعرفية المستخدمة في هذه الوثيقة

لضمان أعلى دقة لأدوات التدقيق الهندسي والأمني الخارجية، تميّز هذه الوثيقة بصراحة بين أربعة مستويات من التحقق:

| الرمز / التصنيف | المعنى الدقيق |
| :--- | :--- |
| **`[مؤكد من الكود]`** | حقيقة مستخرجة مباشرةً من ملفات المستودع الحالية أو مخرجات أوامر محلية موثقة (`typecheck`, `lint`, `build`, Playwright). |
| **`[مُستنتج تحليلياً]`** | ملاحظة هندسية أو أمنية أو أدائية مستخلصة من تحليل الشيفرة والمعمارية دون قياس مباشر على خادم الإنتاج الحي. |
| **`[مرجع تاريخي سابق]`** | رقم أو ملاحظة وردت في تقارير تدقيق أقدم داخل المستودع (`DALILAK_PROJECT_AUDIT.md` أو `DALILAK_PERFORMANCE_AUDIT.md`) مع توضيح ما تغيّر بعدها. |
| **`[غير مفحوص حياً]`** | حالة بيئة الإنتاج الحية (قاعدة بيانات Supabase الحية، لوحة Vercel وسجلاتها، قيم الأسرار، قياسات الأداء الحية بعد آخر التعديلات) التي لم يتم الاتصال بها مباشرةً أثناء إعداد هذه الوثيقة. |

---

## 1. معلومات المشروع العامة (General Project Information)

### 1.1 الهوية والغرض ونطاق العمل
- **اسم المنصة الرسمي:** **دليلك (Dalilak)** (`src/config/site.ts`: `name: "Dalilak"`، فريق التطوير: `سوفت ديفز / SoftDevs`).
- **الاسم التقني للحزمة في `package.json`:** `"masarik"` الإصدار `"0.1.0"` *(اسم تاريخي سابق قبل إعادة تسمية العلامة التجارية إلى Dalilak في Commit `2e86f52`؛ لا يزال اسم مجلد العمل `MASARIK` واسم الحزمة `masarik`)*.
- **المستودع الرسمي (`git remote`):** `https://github.com/MohanadDev1/Dalilak.git`.
- **النطاق المنشور حالياً (Production URL):** `https://dalilak-ye.vercel.app` *(مُستضاف على Vercel؛ حالة النشر الحية لم تُفحص مباشرةً في هذه الجلسة، وآخر Commit مرفوع لـ `origin/main` هو `031ee06`)*.
- **الوصف والهدف الأساسي:** سوق رقمي محلي ثنائي اللغة (العربية RTL افتراضياً `/ar` والإنجليزية LTR `/en`) للمهارات والخدمات المهنية في اليمن، يربط العملاء بمقدمي الخدمات الموثوقين عبر تصفح وبحث مفهرس، ملفات مهنية بمؤهلات ومعرض أعمال، دورة حياة متكاملة لطلبات الخدمة، تقييمات مرتبطة بالطلبات المكتملة، وتنسيق دفع محلي بالتحويلات اليمنية وإيصالاتها (الكريمي، البنوك اليمنية، شركات الصرافة، الشبكات المحلية) بدون بوابة دفع إلكترونية خارجية.
- **العملات والمواقع المستهدفة:** العملة الافتراضية `YER` مع دعم `SAR` و`USD` في تنسيق التحويلات المحلية (`src/features/payments/constants.ts`)؛ والمواقع مضبوطة افتراضياً على اليمن (`country_code = 'YE'`، كتالوج المدن اليمنية في `src/features/users/constants.ts` و`public.locations`).

### 1.2 الفئات المستهدفة وأنواع المستخدمين وصلاحياتهم
تعتمد المنصة مبدأ **الحساب الموحّد (Single Account, Dual Mode)**: كل مستخدم مسجل يمتلك هوية واحدة في `auth.users` ↔ `public.profiles` بصفة عميل افتراضياً، ويمكنه اختيارياً تفعيل ملف مقدم خدمة منفصل (`public.provider_profiles`, علاقة `1:0..1`) دون إنشاء حساب ثانٍ.

| نوع المستخدم | التمثيل في قاعدة البيانات | نطاق الصلاحيات الفعلي `[مؤكد من الكود]` |
| :--- | :--- | :--- |
| **زائر (Guest / `anon`)** | غير مصادق | تصفح الصفحة الرئيسية، التصنيفات النشطة، دليل الخدمات المنشورة، دليل مقدمي الخدمات المنشورين، البحث العام، عرض الملف العام لمقدم الخدمة ومعرض أعماله وتقييماته المرئية ومؤهلاته المعقّمة (`public_qualifications`) وبيانات التواصل التي اختار مقدم الخدمة إظهارها فقط عبر RPC `get_public_provider_contact`. محظور من المسارات المحمية والبيانات الخاصة. |
| **عميل (Customer / `authenticated`, `role = 'user'`)** | `public.profiles` نشط (`is_active = true`, `account_status = 'active'`) | كل صلاحيات الزائر + إدارة ملفه الشخصي وصورته وإعدادات خصوصية التواصل، إنشاء طلبات خدمة، متابعة الطلبات وإلغاء الطلبات المعلقة (`pending`), رفع إيصالات التحويل المالي على الطلبات المقبولة/قيد التنفيذ/المكتملة، كتابة/تعديل/حذف تقييماته للطلبات المكتملة (تقييم واحد لكل طلب)، قراءة وإدارة إشعاراته، وتفعيل ملف مقدم خدمة. |
| **مقدم خدمة (Provider)** | `public.profiles` نشط + سجل في `public.provider_profiles` | كل صلاحيات العميل + إدارة الملف المهني والتخصص والمهارات والتوفر والنشر، رفع وإدارة المؤهلات ومستنداتها الخاصة (`provider-documents`), إدارة الخدمات (`draft` / `published` / `inactive`) وصورها، إدارة معرض الأعمال (`portfolio_items`), إدارة وسائل استقبال الدفع المحلية (`provider_payment_methods`, حتى 12 وسيلة)، قبول/رفض/بدء/إكمال الطلبات الواردة، تحديد شروط الدفع المتفق عليها، ومراجعة/تأكيد/رفض إيصالات الدفع المرفوعة من العملاء. |
| **مشرف (Moderator)** | `public.profiles.role = 'moderator'` | مدعوم في تعداد SQL (`platform_role`) وسياسات RLS لقراءة العناصر غير المنشورة/المسودات ومراجعة مستندات المؤهلات وإيصالات الدفع، لكنه **لا يمتلك لوحة تحكم مخصصة منفصلة** في الواجهة الأمامية حالياً. |
| **مدير النظام (Admin / `super_admin` / `support_admin`)** | `public.profiles.role = 'admin'` أو سجل نشط في `public.admin_roles` | دخول `/admin/*` المحمي بـ Middleware و`requireAdminUser`: عرض الإحصائيات الشاملة، إدارة المستخدمين (قائمة، تفاصيل، تعليق/إعادة تفعيل مع إبطال فوري للجلسات وسجل تدقيق `admin_audit_logs`), إدارة التصنيفات والتصنيفات الفرعية وإعادة تعيين الخدمات، وإدارة إعدادات المنصة (`platform_settings` مثل مدة الإلغاء التلقائي للطلبات). |

### 1.3 خريطة الميزات الفعلية حسب الحالة الراهنة `[مؤكد من الكود]`

| التصنيف | الميزات والمكونات الفعلية |
| :--- | :--- |
| **1. منفّذة بالكامل (Implemented)** | • المصادقة الكاملة (تسجيل الدخول، إنشاء الحساب، استعادة وتعيين كلمة المرور، تسجيل الخروج) مع تحقق OTP من 4 أرقام مشفّر بـ HMAC-SHA256 ومخزن في `email_otp_challenges` مع إرسال عبر SMTP أو Resend.<br>• نظام الحساب الموحّد وإدارة الملف الشخصي والصورة الشخصية وإعدادات إظهار الهاتف/البريد.<br>• إدارة الخدمات لمقدم الخدمة (CRUD كامل، 4 نماذج تسعير، صور الغلاف، حالات المسودة/المنشور/المعطّل).<br>• إدارة معرض الأعمال (`portfolio_items`) والمؤهلات المهنية بمستندات خاصة (`provider-documents` + Signed URLs).<br>• البحث الشامل المفهرس في PostgreSQL (`search_marketplace` بـ `pg_trgm` وتطبيع العربية والفرز والترقيم + `/api/search`).<br>• دورة حياة طلبات الخدمة (إنشاء محسّن بتجربة T-065، قبول، رفض، بدء تنفيذ، إكمال، إلغاء العميل، سجل تغيّرات غير قابل للتعديل `request_status_history`).<br>• التقييمات المرتبطة بالطلبات المكتملة ومنع التقييم الذاتي على مستوى DB.<br>• نظام الإشعارات الداخلي (جرس إشعارات مؤجل التحميل، قراءة فردية وجماعية، مشغلات DB).<br>• نظام الدفع بالتحويلات المحلية وإيصالات الدفع (T-050: إدارة وسائل الدفع، تحديد شروط الدفع، رفع إيصال مع فحص Magic Bytes، مراجعة حصرية لمقدم الخدمة، سجل تدقيق غير قابل للتعديل `payment_receipt_audit_logs`، روابط معاينة مؤقتة 5 دقائق).<br>• لوحة تحكم العميل ولوحة تحكم مقدم الخدمة.<br>• لوحة الإدارة الأساسية: الإحصائيات العامة، إدارة المستخدمين (تعليق/تفعيل)، إدارة التصنيفات والتصنيفات الفرعية.<br>• نظام التحقق الموحد من الحقول المطلوبة والتوجيه البصري والتركيز التلقائي (T-064).<br>• الهوية البصرية الهندسية السداسية (T-067) وإعادة تصميم قسم «كيف يعمل دليلك» كرحلة متصلة من 4 خطوات.<br>• نظام معالجة أخطاء الواجهة الأمامية والاستعادة الشامل (T-071) — **منفّذ ومتحقق منه محلياً لكنه غير مرفوع إلى Git/Vercel بعد**. |
| **2. منفّذة جزئياً (Partially Implemented)** | • **الإلغاء التلقائي القابل للتخصيص للطلبات غير المقبولة (T-066):** الشيفرة، صفحة `/admin/settings`، نقطة `/api/cron/cancel-expired-requests`، والهجرة `20261129000036` مكتملة في المستودع، لكن **الهجرة لم تُطبَّق حياً بعد ولا يوجد جدول Cron مُفعّل في `vercel.json` أو `pg_cron`** بانتظار اعتماد المالك.<br>• **صفحة `/categories/[slug]`:** تصفّي مقدمي الخدمات حسب `primary_category_id` فقط ولا تعرض قائمة خدمات التصنيف.<br>• **دليل مقدمي الخدمات `/providers`:** يجلب بحد أقصى `.limit(150)` في الذاكرة ويثبّت `rating: null, reviewCount: 0` في بطاقات الدليل بدل تجميع التقييمات.<br>• **إحصائيات الطلبات في لوحتي العميل ومقدم الخدمة:** مقصوصة صمتاً عند 50 طلباً بسبب قيد `Math.min(pageSize, 50)` في `getPaginatedCustomerRequests`/`getPaginatedProviderRequests`.<br>• **صلاحيات مشرفي `admin_roles` في المدفوعات:** `verifyRequestPaymentParticipant` يفحص `profiles.role` فقط ويتجاهل جدول `admin_roles`. |
| **3. مخطط لها وغير منفّذة (Planned / Not Implemented)** | • **وحدات لوحة الإدارة المعلّمة بـ `isComingSoon: true`** (`src/features/admin/constants.ts`): `/admin/providers` (توثيق ومراجعة مقدمي الخدمات)، `/admin/services` (إدارة الخدمات)، `/admin/requests` (مراقبة الطلبات)، `/admin/reviews` (إدارة التقييمات).<br>• **المفضلة، المواقع المستقلة، والإشراف على المحتوى:** المجلدات `src/features/favorites`، `src/features/locations`، `src/features/moderation` تحتوي فقط على `.gitkeep`.<br>• **توثيق المؤهلات ومقدمي الخدمات من الواجهة:** أعمدة `verification_status` و`verified_by` و`verified_at` موجودة في SQL مع Triggers للحماية، لكن لا توجد شاشة إدارية لاعتمادها أو رفضها بعد.<br>• **نظام محادثة فورية (Real-time Chat)** أو بوابات دفع إلكترونية مدمجة (خارج نطاق MVP الحالي لصالح التحويل المحلي).<br>• **تتبع أخطاء خارجي (مثل Sentry)** و**محدد معدل موزع (Redis/Upstash)** و**Content-Security-Policy (CSP)**. |
| **4. معطّلة أو بها خلل مؤكد في الكود الحالي (Broken / Defective)** | • **خلل P0 مؤكد في معالج تفعيل مقدم الخدمة (`src/app/[locale]/(provider)/workspace/page.tsx:63-68`):** أي مستخدم يحفظ الخطوة 1 من معالج الـ 5 خطوات كمسودة (`hasProviderProfile === true` حتى مع `is_published === false`) يُعاد توجيهه فوراً إلى `/provider/dashboard` عند تحديث الصفحة، ما يقطعه عن استكمال المعالج.<br>• **خلل عرض سعر خدمات `custom_quote`:** كل من `service-card.tsx:76-81` و`public-provider-profile.tsx:644-649` ينسى تمرير `service.pricingModel` إلى `formatServicePrice`.<br>• **خطأ تطبيق عميل مُبلّغ عنه على `dalilak-ye.vercel.app`:** لم يُرفع بعد إصلاح منظومة معالجة الأخطاء T-071 إلى الإنتاج (موجود محلياً فقط غير مُثبّت في Git). |

### 1.4 حالة المستودع وبيئات النشر والـ Git `[مؤكد من الكود]`
- **الفرع النشط:** `main` (تتبع `origin/main`).
- **آخر Commit مسجّل (`HEAD`):** `031ee06` بتاريخ `2026-11-29` (`feat(dalilak): redesign how-it-works journey, geometric UI, UX fixes, and auto-expiry policy`).
- **تسلسل آخر Commits في المستودع:**
  - `031ee06` (`2026-11-29`) — إعادة تصميم «كيف يعمل دليلك»، الهوية الهندسية T-067، تحسينات T-064/T-065، وسياسة الإلغاء التلقائي T-066.
  - `ddf583c` (`2026-11-29`) — تحديث تدقيق المشروع V2.0 وتوثيق التحقق الحي من OTP SMTP.
  - `29b566b` (`2026-11-28`) — التحصين الأمني، الأداء، الوصولية، وتجربة الجوال والتحميل.
  - `96944cd` (`2026-11-27`) — دمج الشعار الرسمي لـ Dalilak.
  - `2e86f52` (`2026-11-27`) — إعادة التسمية إلى Dalilak، OTP من 4 أرقام، الدفع المحلي، التفعيل، والتدقيق.
- **حالة شجرة العمل المحلية (Working Tree):** تحتوي وقت استخراج هذه الوثيقة على **59 ملفاً مُعدّلاً/مُضافاً غير مُثبّت في Git (Uncommitted)** تمثّل تنفيذ المهمة **T-071 (منظومة معالجة أخطاء الواجهة الأمامية والاستعادة الشاملة)**، ولم تُدفع بعد إلى `origin/main` أو تُنشر على Vercel.
- **البيئات:** بيئة تطوير محلية (`localhost:3000` متصلة بمشروع Supabase عبر `.env.local`) وبيئة إنتاج منشورة على Vercel (`https://dalilak-ye.vercel.app`). لا توجد بيئة Staging منفصلة موثقة في المستودع حالياً.

---

## 2. المعمارية التقنية والتقنيات المستخدمة (Technical Architecture & Stack)

### 2.1 النمط المعماري العام
يعتمد المشروع على معمارية **Full-Stack Monolith باستخدام Next.js 15 App Router** مع فصل طبقي صارم على مستوى الميزات (**Feature-Sliced / Feature-First Architecture**) ومراقب آلياً بقواعد `eslint-config` (`no-restricted-imports`):
- **واجهة العرض (Presentation / Routing):** `src/app/[locale]/*` (Server Components افتراضياً لجلب البيانات والتحقق من الجلسة، مع Client Components مخصصة للتفاعل والنماذج).
- **طبقة الميزات (Domain Features):** `src/features/<domain>/*` تضم كل ميزة استعلاماتها (`queries.ts`)، أفعال الخادم (`actions.ts` بـ `"use server"`)، مخططات التحقق (`schemas.ts`)، ثوابتها، ومكوناتها.
- **الطبقة الخلفية (Backend):** مزيج من **Next.js Server Actions (78 دالة عبر 18 ملفاً)** + **3 Route Handlers** (`/api/search`, `/api/cron/cancel-expired-requests`, `/[locale]/auth/callback`) + **PostgreSQL/Supabase RPCs & Triggers & RLS**.
- **قيود الاستيراد المعمارية المفروضة في `eslint.config.mjs`:**
  - يُمنع على الطبقات المشتركة (`src/components/*`, `src/lib/*`, `src/hooks/*`, `src/types/*`, `src/config/*`) استيراد أي وحدة من `@/features/*` أو `@/app/*`.
  - يُمنع على `src/features/*` استيراد أي ملف من `@/app/*`.

### 2.2 التقنيات والمكتبات والإصدارات الدقيقة (`package.json`) `[مؤكد من الكود]`

| الطبقة / الوظيفة | الحزمة / التقنية | الإصدار في `package.json` | الملاحظة الهندسية |
| :--- | :--- | :--- | :--- |
| **إطار العمل** | `next` | `15.5.29` | App Router، Server Actions (`bodySizeLimit: "6mb"`), `poweredByHeader: false`, Middleware. |
| **مكتبة الواجهة** | `react` / `react-dom` | `19.1.0` | React Server Components + `React.cache()` لتفادي تكرار الاستعلامات في نفس الطلب. |
| **اللغة والأنواع** | `typescript` | `^5` | وضع صارم: `strict: true`, `noUncheckedIndexedAccess: true`, `noImplicitOverride: true`. |
| **حماية الخادم** | `server-only` | `^0.0.1` | يمنع تسرب وحدات الخادم الحساسة (مثل `otp-service`, `create-notification`, `auto-cancel`) لحزمة العميل. |
| **التنسيق (Styling)** | `tailwindcss` + `@tailwindcss/postcss` | `^4` / `^4` | Tailwind CSS v4 (بناءً على CSS tokens في `src/styles/globals.css` بدون `tailwind.config.js`). |
| **أدوات الفئات** | `class-variance-authority`, `clsx`, `tailwind-merge` | `^0.7.1`, `^2.1.1`, `^3.4.0` | بناء مكونات UI متعددة الأنماط بدمج فئات آمن. |
| **مكونات UI الأساسية** | `@radix-ui/react-*` (9 حزم) | `dialog ^1.1.15`, `dropdown-menu ^2.1.16`, `label ^2.1.8`, `radio-group ^1.3.8`, `select ^2.2.6`, `separator ^1.1.8`, `switch ^1.2.6`, `tabs ^1.1.13`, `tooltip ^1.2.8`, `slot ^1.2.4` | أساس مكونات `src/components/ui/*` القابلة للوصولية (نمط shadcn/ui). |
| **الأيقونات** | `lucide-react` | `^1.70.0` | مكتبة الأيقونات الموحّدة في التطبيق. |
| **النماذج والتحقق** | `react-hook-form` + `@hookform/resolvers` + `zod` | `^7.91.0`, `^7.0.5`, `^3.25.76` | تحقق مزدوج (العميل + الخادم) مدعوم بـ `src/lib/form-validation.ts` (T-064). |
| **قاعدة البيانات والمصادقة والتخزين** | `@supabase/supabase-js` + `@supabase/ssr` | `^2.119.0` / `^0.12.7` | عملاء ثلاثة: `createSupabaseServerClient` (كوكيز + RLS)، `createSupabasePublicClient` (مجهول بلا كوكيز لـ `unstable_cache`)، `createSupabaseAdminClient` (`service_role` خادمي حصراً). |
| **التدويل (i18n)** | `next-intl` | `^4.14.9` | توجيه مسبوق باللغة `/ar` و`/en` مع `ScopedIntlProvider` لتقليص حزمة العميل. |
| **البريد الإلكتروني (OTP)** | `nodemailer` (+ Resend HTTP عبر `fetch`) | `^10.6.1` | إرسال رموز OTP الـ 4 أرقام عبر SMTP أو Resend (`src/lib/email/otp-mailer.ts`). |
| **الحركة والتمرير** | `motion` + `gsap` + `@gsap/react` + `lenis` | `^14.11.1`, `^3.15.1`, `^2.1.2`, `^1.3.27` | **تداخل ملحوظ في التبعيات (3 مكتبات حركة/تمرير!)** — جرى تخفيف أثرها بتحميل `gsap` و`lenis` ديناميكياً في الصفحة الرئيسية فقط، وبقاء `motion` في 13 ملفاً. |
| **الجودة والاختبارات** | `eslint` + `eslint-config-next` + `@playwright/test` | `^9`, `15.5.29`, `^1.65.1` | لا توجد مكتبة اختبارات وحدة (مثل Vitest/Jest) مثبّتة في `package.json`. |
| **أدوات النشر والمراقبة** | Vercel (منصة النشر) — **بلا SDK مراقبة خارجي** | غير مثبّت | تم بناء مسجّل أخطاء داخلي خفيف (`src/lib/errors/error-logger.ts` في T-071) قابل للربط المستقبلي بـ Sentry/Logtail. |

### 2.3 إدارة الحالة والـ Caching
- **إدارة الحالة (State Management):** لا توجد مكتبة حالة عالمية (لا Redux ولا Zustand). الاعتماد على حالة الخادم (RSC + URL SearchParams + Server Actions مع `revalidatePath`/`revalidateTag`) وحالة React المحلية (`useState`/`useRef`/Context خفيف للثيم `ThemeProvider` والتمرير `SmoothScrollContext`).
- **التخزين المؤقت (Caching):** `unstable_cache` عبر 6 ملفات عامة (`categories`, `home`, `providers`, `search`, `services`) مقترنة بـ `createSupabasePublicClient()` (خالي الكوكيز لتجنب تسرب بيانات الجلسات) ووسوم إبطال محددة في `src/lib/cache/public-cache.ts` (`PUBLIC_CACHE_TAGS`)، إلى جانب `React.cache()` لمنع تكرار استدعاءات `getUser()` وبيانات الصفحات ضمن نفس الطلب.

---

## 3. بنية المشروع والملفات الأساسية (Project Structure & Key Files)

### 3.1 الخريطة الهيكلية للمستودع `[مؤكد من الكود]`
يحتوي مجلد `src/` على **369 ملف TypeScript/TSX** (**134** Client Component و**235** ملف Server/Shared) موزّعة على البنية التالية:

```text
MASARIK/
├── messages/
│   ├── ar.json                  # 27 نطاق ترجمة، 2,390 مفتاحاً (211,089 بايت)
│   └── en.json                  # 27 نطاق ترجمة، 2,390 مفتاحاً (159,720 بايت)
├── public/
│   ├── brand/                   # أصول الشعار الرسمي لـ Dalilak (PNG)
│   └── fonts/                   # خط Cairo المحلي (cairo-arabic.woff2, cairo-latin.woff2)
├── supabase/
│   └── migrations/              # 27 ملف هجرة SQL مرتّبة زمنياً (000001 إلى 000036)
├── tests/e2e/                   # 10 ملفات اختبار Playwright (69 حالة اختبار) + helpers.ts
├── scripts/                     # 4 سكربتات مساعدة (تنظيف بيانات تجريبية، فحوص مساعدة)
├── docs/                        # 12 وثيقة تقنية وتشغيلية (بعضها قديم — راجع §12 و§15)
├── next.config.ts               # ترويسات الأمان، الصور، حد 6mb لـ Server Actions، next-intl
├── tsconfig.json                # تهيئة TypeScript الصارمة مع alias `@/* -> ./src/*`
├── eslint.config.mjs            # قواعد Next/TS + حدود المعمارية بين الطبقات
├── playwright.config.ts         # مشروعا desktop-chromium و mobile-chromium
└── src/
    ├── middleware.ts            # سلسلة next-intl -> updateSessionAndEnforceAuth -> handleAdminProxy
    ├── proxy.ts                 # حارس Middleware لمسارات `/admin/*`
    ├── app/                     # App Router (37 page.tsx, 3 route.ts, 9 layout.tsx, 13 error, 10 loading, 2 not-found)
    ├── components/              # 57 مكوناً مشتركاً (19 ui/, 23 shared/, 8 layout+layouts/, 7 navigation/)
    ├── config/                  # 2 ملفات: site.ts, theme.ts
    ├── features/                # 18 مجلد ميزة (15 نشطة بـ 108 مكونات TSX و18 ملف Server Actions + 3 فارغة)
    │   ├── admin/               # الإحصائيات + categories/ + users/ + settings/ + lib/admin-permissions.ts
    │   ├── authentication/      # actions, otp-service, queries, schemas, 7 مكونات
    │   ├── categories/          # queries, 7 مكونات (بينها honeycomb-category-grid)
    │   ├── customer-dashboard/  # actions, 5 مكونات
    │   ├── home/                # actions, 9 مكونات (Hero, Carousel, Category, Featured, HowItWorks, CTA)
    │   ├── notifications/       # actions, server/create-notification.ts, 6 مكونات
    │   ├── payments/            # payment-method-actions, payment-receipt-actions, utils, 3 مكونات
    │   ├── portfolio/           # actions, queries, 4 مكونات
    │   ├── provider-dashboard/  # actions, 6 مكونات
    │   ├── providers/           # actions, queries, 13 مكوناً (منها معالج الـ 5 خطوات والملف العام)
    │   ├── requests/            # request-actions, request-status-actions, server/auto-cancel, 12 مكوناً
    │   ├── reviews/             # review-actions, 4 مكونات (3 منها ميتة — راجع §12)
    │   ├── search/              # queries, 9 مكونات
    │   ├── services/            # actions, queries, 8 مكونات
    │   ├── users/               # actions, constants (YEMEN_CITIES_CATALOG), 4 مكونات
    │   └── favorites/, locations/, moderation/  # مجلدات محجوزة (.gitkeep فقط)
    ├── hooks/                   # 1 Hook: use-prefers-reduced-motion.ts
    ├── lib/                     # 30 وحدة أساسية (supabase/, errors/, i18n/, email/, cache/, utils/, env.ts, constants/)
    ├── styles/                  # globals.css (متغيرات Tailwind v4 والثيمين الفاتح والداكن)
    └── types/                   # 14 ملف أنواع (بينها database.ts المولّد من المخطط)
```

### 3.2 الملفات المركزية ذات التأثير الواسع (High-Impact Shared Files)
- **`src/middleware.ts` + `src/lib/supabase/middleware.ts` + `src/proxy.ts`:** بوابة كل طلب HTTP؛ مسؤولة عن توجيه اللغة، تحديث جلسة Supabase، حظر الحسابات الموقوفة (Fail-Closed)، وحماية `/admin/*`.
- **`src/lib/env.ts`:** نقطة التحقق الصارمة من متغيرات البيئة (ترفض تسرب أسرار الخادم إلى `NEXT_PUBLIC_*` وتفرض `OTP_HASH_SECRET` في الإنتاج).
- **`src/lib/supabase/{server,admin,browser,storage-utils}.ts`:** إنشاء عملاء Supabase الثلاثة وأدوات مسارات التخزين الآمنة بـ UUID.
- **`src/features/authentication/queries.ts`:** الدوال المحورية `getCurrentAuthUser`, `getAuthenticatedAccountContext`, `requireAuthenticatedUser`, `resolveActiveMutationUser` المعتمدة في جميع الصفحات المحمية وأغلب أفعال الخادم.
- **`src/features/admin/lib/admin-permissions.ts`:** `requireAdminUser`, `getAuthorizedAdminContext`, `hasAdminPermission`, `checkUserIsAdmin`.
- **`src/app/[locale]/layout.tsx` + `src/lib/i18n/messages.ts` + `src/components/shared/scoped-intl-provider.tsx`:** القالب الجذري لكل الصفحات المترجمة، سكربت الثيم الفوري، تحميل الخطوط، مراقب أخطاء العميل (`ClientErrorObserver`), وتقليص حزم الترجمة.
- **`src/lib/errors/{types,classify-error,error-logger,safe-fetch}.ts` + `src/components/shared/{route-error-boundary,component-error-boundary,client-error-observer}.tsx`:** منظومة T-071 الكاملة لتصنيف الأخطاء وتسجيلها واستعادة الواجهة (محلياً قبل الدفع).
- **`src/lib/form-validation.ts` + `src/components/shared/form-field-error.tsx`:** محرك التحقق والتركيز التلقائي الموحد للنماذج (T-064).
- **`src/components/shared/geometric/{hex-surface,two-hex-shortcuts}.tsx`:** اللبنات الهندسية السداسية المشتركة (T-067).
- **`src/types/database.ts`:** تعريفات الجداول والـ Views والـ RPCs المستخدمة في كافة استعلامات الخادم.

---

## 4. جرد كامل للصفحات والمسارات (Complete Page & Route Inventory)

يحتوي التطبيق على **37 ملف `page.tsx`** (منها 1 مسار التقاط عام `[...rest]`، و1 صفحة معطّلة `/design-system`، و2 صفحتا إعادة توجيه `/account` و`/admin`، أي **33 صفحة فعلية معروضة**) + **3 Route Handlers (`route.ts`)** + **9 ملفات `layout.tsx`** + **13 حد خطأ** (`12 error.tsx` + `1 global-error.tsx`) + **10 ملفات `loading.tsx`** + **2 ملف `not-found.tsx`**.

### 4.1 الصفحات العامة (Public Routes — 9 `page.tsx` + `[...rest]`)

| الصفحة | المسار | الدور | الغرض والمكونات الرئيسية | مصادر البيانات والعمليات | حالات Loading / Empty / Error | الملف المسؤول | الحالة |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **الرئيسية** | `/[locale]` | الكل | عرض الهيرو، المعرض العائم، شبكة التصنيفات السداسية، مقدمي الخدمات المميزين، رحلة «كيف يعمل دليلك» (4 خطوات)، وCTA (`HeroSection`, `FloatingShowcaseCarousel`, `CategorySection`, `FeaturedProviders`, `HowItWorks`, `CallToAction`) | `getHomeLandingDataAction` (`unstable_cache`) + `getAuthenticatedAccountContext` | `<Suspense>` مع `HomeDynamicSectionsFallback` + `RefreshableSectionBoundary` لكل قسم + `[locale]/error.tsx` | `src/app/[locale]/page.tsx` | مكتملة (T-071 محلي) |
| **دليل التصنيفات** | `/[locale]/categories` | الكل | استعراض كافة التصنيفات النشطة والفرعية مع تصفية فورية (`CategoriesDirectory`, `HoneycombCategoryGrid`) | `getActiveCategoriesWithSubcategories` (`unstable_cache`) | `(public)/loading.tsx`، حالة فارغة، `(public)/error.tsx` | `src/app/[locale]/(public)/categories/page.tsx` | مكتملة |
| **تفاصيل التصنيف** | `/[locale]/categories/[slug]` | الكل | عرض تصنيف محدد وتصنيفاته الفرعية ومقدمي الخدمات المرتبطين مع ترقيم (`CategoryDetailView`, `PaginationNav`) | `getCategoryDetailBySlug` | `(public)/loading.tsx`، `notFound()`، حالة فارغة، `(public)/error.tsx` | `src/app/[locale]/(public)/categories/[slug]/page.tsx` | **جزئية** (تصفّي على `primary_category_id` فقط بلا خدمات) |
| **دليل مقدمي الخدمات** | `/[locale]/providers` | الكل | تصفح وتصفية مقدمي الخدمات المنشورين (`PublicProvidersDirectory`, `ProviderCard`) | `getPublicProvidersDirectory` | `providers/loading.tsx`، حالة فارغة، `providers/error.tsx` | `src/app/[locale]/(public)/providers/page.tsx` | **جزئية** (حد 150 في الذاكرة + التقييم `null`) |
| **ملف مقدم الخدمة** | `/[locale]/providers/[slug]` | الكل (+ المالك) | عرض الهوية المهنية، الخدمات، معرض الأعمال (`MediaLightbox`)، المؤهلات المعقّمة، التقييمات، وأزرار التواصل (`PublicProviderProfile`) | `getPublicProviderProfileBySlug`, `get_public_provider_contact`, `public_qualifications`, `reviews` | `providers/[slug]/loading.tsx`، `notFound()`، `providers/[slug]/error.tsx` | `src/app/[locale]/(public)/providers/[slug]/page.tsx` | **بها خلل عرض** (`custom_quote` في بطاقات الخدمات) |
| **دليل الخدمات** | `/[locale]/services` | الكل | استعراض الخدمات المنشورة مع ترقيم خادمي وفلاتر (`PublicServicesDirectory`, `ServiceCard`, `PaginationNav`) | `executeMarketplaceSearch` (`search_marketplace` RPC) | `(public)/loading.tsx`، حالة فارغة، `(public)/error.tsx` | `src/app/[locale]/(public)/services/page.tsx` | **بها خلل عرض** (`custom_quote` في `ServiceCard`) |
| **تفاصيل الخدمة** | `/[locale]/services/[id]` | الكل (+ المالك) | عرض وصف الخدمة، التسعير، التوصيل، بطاقة مقدم الخدمة، أزرار التواصل، وزر «اطلب الخدمة» (`PublicServiceDetail`, `RequestServiceButton`) | `getPublicServiceDetailById`, `get_public_provider_contact` | `services/[id]/loading.tsx`، `notFound()`، `services/[id]/error.tsx` | `src/app/[locale]/(public)/services/[id]/page.tsx` | مكتملة |
| **البحث الشامل** | `/[locale]/search` | الكل | بحث موحّد للخدمات ومقدمي الخدمات مع فلاتر متعددة (التصنيف، المدينة، الحي، التوصيل، السعر، الخبرة، التقييم، الفرز) (`UnifiedSearchView`, `SearchFilterPanel`/`Drawer`) | `executeMarketplaceSearch` + `/api/search` (GET) عبر `safeFetch` | `search/loading.tsx`، `SearchEmptyState`، بانر استعادة الشبكة، `search/error.tsx` | `src/app/[locale]/(public)/search/page.tsx` | مكتملة (ملحوظة: الفلاتر تعرض slug الخام أحياناً) |
| **نظام التصميم** | `/[locale]/design-system` | معطّل | صفحة داخلية سابقة تم تعطيلها أمنياً وفق T-030 (`noindex, nofollow`) | لا يوجد — تستدعي `notFound()` مباشرة | صفحة 404 المترجمة | `src/app/[locale]/(public)/design-system/page.tsx` | معطّلة عمداً (404) |
| **مسار 404 الشامل** | `/[locale]/[...rest]` | الكل | التقاط المسارات غير المعرّفة داخل اللغة لإظهار 404 مترجمة | تستدعي `notFound()` | `src/app/[locale]/not-found.tsx` | `src/app/[locale]/[...rest]/page.tsx` | مكتملة |

### 4.2 صفحات المصادقة (Auth Routes — 4 `page.tsx` + 1 `route.ts`)

| الصفحة | المسار | الدور | الغرض والمكونات الرئيسية | الأفعال / العمليات | حالات Loading / Error | الملف المسؤول | الحالة |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **تسجيل الدخول** | `/[locale]/login` | زائر (يُحوّل المسجل) | دخول بالبريد وكلمة المرور مع معالجة رسائل `next`/`reason`/`error` (`AuthShell`, `LoginForm`) | `loginAction` | حالة تحميل في الزر، أخطاء حقول Inline، `(auth)/error.tsx` | `src/app/[locale]/(auth)/login/page.tsx` | مكتملة |
| **إنشاء حساب** | `/[locale]/register` | زائر | تسجيل حساب موحّد + شاشة إدخال رمز OTP من 4 أرقام وإعادة الإرسال (`RegisterForm`, `EmailOtpVerification`) | `registerAction`, `verifyEmailOtpAction`, `resendEmailOtpAction` | تحميل + عداد إعادة إرسال 60 ثانية + `(auth)/error.tsx` | `src/app/[locale]/(auth)/register/page.tsx` | مكتملة (تتطلب `OTP_HASH_SECRET` + SMTP/Resend) |
| **استعادة كلمة المرور** | `/[locale]/forgot-password` | زائر | إرسال رمز OTP من 4 أرقام لغرض `recovery` ثم التحقق منه والتحويل لـ `/reset-password` (`ForgotPasswordForm`, `EmailOtpVerification`) | `forgotPasswordAction`, `verifyEmailOtpAction`, `resendEmailOtpAction` | تحميل + أخطاء Inline + `(auth)/error.tsx` | `src/app/[locale]/(auth)/forgot-password/page.tsx` | مكتملة |
| **تعيين كلمة مرور جديدة** | `/[locale]/reset-password` | جلسة استعادة نشطة | تعيين كلمة مرور جديدة للحساب بعد التحقق (`ResetPasswordForm`) | `updatePasswordAction` | تحميل + التحقق من الجلسة عند الإرسال + `(auth)/error.tsx` | `src/app/[locale]/(auth)/reset-password/page.tsx` | **ملحوظة UX** (تعرض النموذج قبل التحقق المسبق من وجود جلسة) |
| **معالج Callback** | `/[locale]/auth/callback` | Auth Callback | تبادل `code` (PKCE) أو `token_hash` مع Supabase Auth وفحص Fail-Closed لـ `is_active` | `GET` handler | تحويل إلى `/login?error=...` عند الفشل | `src/app/[locale]/(auth)/auth/callback/route.ts` | مكتملة (ملحوظة Origin في §7) |

### 4.3 صفحات العميل والحساب (Customer Routes — 7 `page.tsx`)

| الصفحة | المسار | الدور | الغرض والمكونات الرئيسية | مصادر البيانات والأفعال | حالات Loading / Empty / Error | الملف المسؤول | الحالة |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **بوابة الحساب** | `/[locale]/account` | مصادق | إعادة توجيه نظيفة وموحدة إلى `/[locale]/customer/dashboard` مع تمرير `?error=` | `requireAuthenticatedUser` + `redirect` | `(customer)/loading.tsx`، `(customer)/error.tsx` | `src/app/[locale]/(customer)/account/page.tsx` | مكتملة (Redirect) |
| **الملف الشخصي** | `/[locale]/profile` | مصادق | عرض بيانات الحساب الشخصي، نسبة الإكمال، إعدادات الخصوصية، وربط التفعيل كمقدم خدمة (`ProfileView`, `ProfileCompletionCard`) | `getCurrentUserProfile` | `(customer)/loading.tsx`، `(customer)/error.tsx` | `src/app/[locale]/(customer)/profile/page.tsx` | مكتملة |
| **تعديل الملف الشخصي** | `/[locale]/profile/edit` | مصادق | تعديل الاسم، النبذة، المدينة/الحي، الهاتف، البريد، مفاتيح الظهور، اللغة، ورفع/حذف الصورة (`ProfileEditForm`, `AvatarUploadField`) | `updateUserProfileAction`, `uploadProfileAvatarAction`, `removeProfileAvatarAction` | تحميل، تحقق T-064، `(customer)/error.tsx` | `src/app/[locale]/(customer)/profile/edit/page.tsx` | **خلل طفيف** (مسح المدينة يبقي `location_id` القديم) |
| **لوحة تحكم العميل** | `/[locale]/customer/dashboard` | مصادق | إحصائيات الطلبات، آخر الطلبات، اختصارات سريعة، تنبيه `admin_access_denied` (`CustomerDashboard`, `CustomerStats`, `RecentRequests`, `QuickActions`) | `getCustomerDashboardDataAction` | `customer/loading.tsx`، حالة فارغة، `customer/error.tsx` | `src/app/[locale]/customer/dashboard/page.tsx` | **جزئية** (الإحصائيات مقصوصة عند 50 طلباً) |
| **قائمة طلبات العميل** | `/[locale]/customer/requests` | مصادق | عرض جميع طلبات العميل مع تصفية الحالة وترقيم الصفحات (`RequestList`, `RequestCard`, `PaginationNav`) | `getPaginatedCustomerRequests`, `get_request_counterpart_profile` | `customer/loading.tsx`، حالة فارغة، `customer/error.tsx` | `src/app/[locale]/customer/requests/page.tsx` | مكتملة |
| **إنشاء طلب خدمة جديد** | `/[locale]/customer/requests/new` | مصادق | رحلة طلب الخدمة المحسّنة (T-065) مرتبطة بـ `?serviceId=` (`RequestForm`, `RequestSummary`, `RequestConfirmation`) | `getServiceRequestInitData`, `createServiceRequestAction` | `customer/loading.tsx`، حالة غياب/عدم أهلية الخدمة، `customer/error.tsx` | `src/app/[locale]/customer/requests/new/page.tsx` | **خلل نصي طفيف** (يعرض `tServ("publicEmptyDesc")` عند غياب `serviceId`) |
| **تفاصيل طلب العميل** | `/[locale]/customer/requests/[id]` | مالك الطلب | متابعة الحالة والخط الزمني (`RequestStatusTimeline`)، بيانات التواصل بعد القبول، إلغاء الطلب المعلّق، لوحة الدفع ورفع الإيصالات (`RequestPaymentPanel`)، والتقييم بعد الإكمال (`RequestReviewSection`) | `getCustomerRequestById`, `cancelCustomerRequestAction`, `getRequestPaymentCoordinationData`, `uploadPaymentReceiptAction`, `getPaymentReceiptSignedUrlAction`, `createReviewAction` | `customer/loading.tsx`، `notFound()`، `customer/error.tsx` | `src/app/[locale]/customer/requests/[id]/page.tsx` | مكتملة (دورة الدفع لم تُختبر حياً ببيانات فعلية بعد) |

### 4.4 صفحات مقدم الخدمة (Provider Routes — 10 `page.tsx`)

| الصفحة | المسار | الدور | الغرض والمكونات الرئيسية | مصادر البيانات والأفعال | حالات Loading / Empty / Error | الملف المسؤول | الحالة |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **مساحة العمل / التفعيل** | `/[locale]/workspace` | مصادق / مقدم خدمة | معالج التفعيل الموجه من 5 خطوات لإنشاء ملف مقدم الخدمة (`ProviderWorkspaceDashboard`, `ProviderOnboardingJourney`) أو التحويل للوحة مقدم الخدمة | `requireProviderWorkspaceContext`, `saveProviderOnboardingDraftAction`, `publishProviderOnboardingAction` | `(provider)/loading.tsx`، `(provider)/error.tsx` | `src/app/[locale]/(provider)/workspace/page.tsx` | **معطّلة جزئياً — خلل P0** (تطرد المسودات `is_published: false` فور الخطوة 1!) |
| **إدارة الملف المهني والمؤهلات** | `/[locale]/workspace/profile` | مصادق / مقدم خدمة | تعديل البيانات المهنية، المهارات، التوفر/النشر، وإضافة/حذف المؤهلات ومعاينة مستنداتها (`ProviderProfileExperience`, `ProviderProfileForm`, `ProviderQualificationsManager`) | `upsertProviderProfileAction`, `toggleProviderStatusAction`, `addQualificationAction`, `deleteQualificationAction`, `getQualificationDocumentSignedUrlAction` | `(provider)/loading.tsx`، تحقق T-064، `(provider)/error.tsx` | `src/app/[locale]/(provider)/workspace/profile/page.tsx` | مكتملة |
| **لوحة تحكم مقدم الخدمة** | `/[locale]/provider/dashboard` | مقدم خدمة | مؤشرات الأداء، اكتمال الملف، مفاتيح التوفر/النشر، ملخص الخدمات، أحدث الطلبات الواردة (`ProviderDashboard`, `ProviderStats`, `ProfileCompletion`, `ServiceOverview`) | `getProviderDashboardDataAction`, `toggleProviderStatusAction` | `provider/loading.tsx`، حالة فارغة، `provider/error.tsx` | `src/app/[locale]/provider/dashboard/page.tsx` | **جزئية** (الإحصائيات مقصوصة عند 50 طلباً) |
| **إدارة الخدمات** | `/[locale]/provider/services` | مقدم خدمة | عرض وإدارة خدمات مقدم الخدمة وتبديل حالتها وحذفها (`ProviderServicesManager`) | `getProviderOwnedServices`, `updateServiceStatusAction`, `deleteServiceAction` | `(provider)/loading.tsx`، حالة فارغة، `(provider)/error.tsx` | `src/app/[locale]/(provider)/provider/services/page.tsx` | **بها خلل عرض** (`custom_quote` في تنسيق السعر) |
| **إضافة خدمة جديدة** | `/[locale]/provider/services/new` | مقدم خدمة | نموذج إنشاء خدمة كاملة مع صورة الغلاف ونماذج التسعير (`ServiceForm`) | `createServiceAction`, `getActiveCategoriesWithSubcategories` | `(provider)/loading.tsx`، تحقق T-064، `(provider)/error.tsx` | `src/app/[locale]/(provider)/provider/services/new/page.tsx` | مكتملة |
| **تعديل خدمة** | `/[locale]/provider/services/[id]/edit` | مالك الخدمة | تعديل خدمة قائمة (`ServiceForm`) | `getProviderOwnedServiceById`, `updateServiceAction` | `(provider)/loading.tsx`، `notFound()`، `(provider)/error.tsx` | `src/app/[locale]/(provider)/provider/services/[id]/edit/page.tsx` | مكتملة |
| **إدارة معرض الأعمال** | `/[locale]/provider/portfolio` | مقدم خدمة | إضافة/تعديل/نشر/حذف أعمال المعرض (`PortfolioManager`, `PortfolioForm`, `PortfolioGrid`) | `createPortfolioItemAction`, `updatePortfolioItemAction`, `deletePortfolioItemAction`, `togglePortfolioItemPublishAction` | `provider/loading.tsx`، حالة فارغة، `provider/error.tsx` | `src/app/[locale]/provider/portfolio/page.tsx` | **خلل رسائل** (رسالة حجم 2MB بدل 5MB + نص إنجليزي بالعميل) |
| **وسائل استقبال الدفع** | `/[locale]/provider/payment-methods` | مقدم خدمة | إضافة/تعديل/تفعيل/حذف حسابات الاستلام اليمنية (حتى 12 وسيلة) (`ProviderPaymentMethodsManager`) | `getProviderOwnPaymentMethods`, `upsertProviderPaymentMethodAction`, `toggleProviderPaymentMethodActiveAction`, `deleteProviderPaymentMethodAction` | `provider/loading.tsx`، حالة فارغة، `provider/error.tsx` | `src/app/[locale]/provider/payment-methods/page.tsx` | مكتملة |
| **الطلبات الواردة** | `/[locale]/provider/requests` | مقدم خدمة | قائمة الطلبات الواردة مع تصفية الحالة وترقيم (`RequestList`, `PaginationNav`) | `getPaginatedProviderRequests`, `get_request_counterpart_profile` | `provider/loading.tsx`، حالة فارغة، `provider/error.tsx` | `src/app/[locale]/provider/requests/page.tsx` | مكتملة |
| **تفاصيل الطلب الوارد** | `/[locale]/provider/requests/[id]` | مقدم الخدمة المعيّن | قبول/رفض/بدء/إكمال الطلب، تحديث شروط الدفع، مراجعة وتأكيد/رفض إيصالات العميل (`RequestDetails`, `RequestActions`, `RequestPaymentPanel`) | `getProviderRequestById`, `accept/reject/start/completeProviderRequestAction`, `updateRequestPaymentTermsAction`, `reviewPaymentReceiptAction`, `getPaymentReceiptSignedUrlAction` | `provider/loading.tsx`، `notFound()`، `provider/error.tsx` | `src/app/[locale]/provider/requests/[id]/page.tsx` | مكتملة |

### 4.5 صفحات مدير النظام ونقاط API (Admin & System — 6 `page.tsx` + 2 API `route.ts`)

| الصفحة / المسار | المسار | الدور | الغرض والمكونات الرئيسية | مصادر البيانات والأفعال | حالات Loading / Error | الملف المسؤول | الحالة |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **جذر الإدارة** | `/[locale]/admin` | Admin | إعادة توجيه إلى `/[locale]/admin/dashboard` | `requireAdminUser` | `admin/loading.tsx`، `admin/error.tsx` | `src/app/[locale]/admin/page.tsx` | مكتملة (Redirect) |
| **لوحة تحكم الإدارة** | `/[locale]/admin/dashboard` | Admin | إحصائيات المنصة وبطاقات الوحدات الإدارية (`AdminOverview`) | `getAdminOverviewStatsAction` (`get_admin_platform_stats` RPC) | `admin/loading.tsx`، `admin/error.tsx` | `src/app/[locale]/admin/dashboard/page.tsx` | مكتملة (4 وحدات "قريباً" معطّلة + شارة Role إنجليزية) |
| **إدارة التصنيفات** | `/[locale]/admin/categories` | Admin | CRUD التصنيفات والتصنيفات الفرعية وتفعيلها وإعادة تعيين الخدمات قبل الحذف (`CategoryTable`, `CategoryForm`, `SubcategoryManager`) | 10 أفعال في `category-actions.ts` | `admin/loading.tsx`، `admin/error.tsx` | `src/app/[locale]/admin/categories/page.tsx` | مكتملة (تجميع العدادات بحلقات JS) |
| **إدارة المستخدمين** | `/[locale]/admin/users` | Admin | جدول المستخدمين مع البحث والتصفية وتعليق/تفعيل الحسابات (`UserTable`, `UserStatusControl`) | `listAdminUsersAction` (`admin_list_users`), `updateUserAccountStatusAction` | `admin/loading.tsx`، حالة فارغة، `admin/error.tsx` | `src/app/[locale]/admin/users/page.tsx` | مكتملة (اعتماد إبطال الجلسات على تطبيق الهجرة `034`) |
| **تفاصيل المستخدم** | `/[locale]/admin/users/[id]` | Admin | ملف المستخدم الكامل، سجل التدقيق الإداري، أداة التعليق/التفعيل (`UserDetails`, `UserStatusControl`) | `getAdminUserDetailAction` (`admin_get_user_detail`), `updateUserAccountStatusAction` | `admin/loading.tsx`، `notFound()`، `admin/error.tsx` | `src/app/[locale]/admin/users/[id]/page.tsx` | مكتملة |
| **إعدادات المنصة** | `/[locale]/admin/settings` | Admin (`settings:manage`) | ضبط مدة الإلغاء التلقائي للطلبات غير المقبولة (1–365 يوماً، افتراضي 30) وسجل تدقيق التعديلات (`PlatformSettingsPanel`) | `getRequestAutoCancelSettingsAction`, `updateRequestAutoCancelDaysAction` | `admin/loading.tsx`، تنبيه `MIGRATION_REQUIRED`، `admin/error.tsx` | `src/app/[locale]/admin/settings/page.tsx` | **بانتظار تطبيق الهجرة `036` حياً** |
| **API البحث العام** | `GET /api/search` | عام | واجهة JSON للبحث المفهرس مع تقييد معدل (60/دقيقة في الذاكرة) و`Cache-Control: s-maxage=30` | `executeMarketplaceSearch` (`search_marketplace` RPC) | 200 JSON / 429 / 500 JSON | `src/app/api/search/route.ts` | مكتملة (Rate Limit غير موزع) |
| **API Cron الإلغاء التلقائي** | `GET/POST /api/cron/cancel-expired-requests` | خادم (`Bearer CRON_SECRET`) | تنفيذ الإلغاء التلقائي بدفعات محمية بـ `FOR UPDATE SKIP LOCKED` وتخويل Fail-Closed | `runAutoCancelExpiredRequestsJob` (`cancel_expired_pending_service_requests` RPC) | 200 / 401 / 500 / 503 (`MIGRATION_REQUIRED`) | `src/app/api/cron/cancel-expired-requests/route.ts` | **بانتظار تطبيق `036` وتفعيل Cron** |

---

## 5. الميزات الأساسية وسير عمل المستخدم (Core Features & End-to-End User Journeys)

### 5.1 المصادقة والتسجيل ورمز التحقق OTP (4 أرقام)
- **نقطة البداية:** `/[locale]/register`، `/[locale]/login`، `/[locale]/forgot-password`.
- **مسار التسجيل بـ OTP:**
  1. يدخل المستخدم الاسم الكامل والبريد وكلمة المرور (`>=8` أحرف، حرف واحد + رقم واحد على الأقل).
  2. يتحقق `registerAction` بـ Zod، ثم يستدعي `lookupAuthUserByEmail` (عبر `get_auth_user_for_otp` بـ `service_role`). إذا وجد البريد يعيد `EMAIL_ALREADY_REGISTERED`.
  3. ينشئ `admin.auth.admin.createUser({ email_confirm: false })` → يشغّل Trigger `on_auth_user_created` لإنشاء صف في `public.profiles`.
  4. يستدعي `issueAndSendFourDigitOtp`: يولّد 4 أرقام بـ `crypto.randomInt`, وملح 16 بايت، ويخزن فقط `HMAC-SHA256(OTP_HASH_SECRET, salt:email:purpose:code)` في `public.email_otp_challenges` بمدة صلاحية **5 دقائق** (`OTP_DEFAULT_EXPIRY_MINUTES = 5`) وحد أقصى **5 محاولات** (`OTP_MAX_ATTEMPTS = 5`) وفترة انتظار إعادة إرسال **60 ثانية** وسقف **5 رسائل/ساعة**.
  5. يُرسل البريد عبر `sendDalilakOtpEmail` (SMTP أو Resend). إذا فشل الإرسال يتم حذف التحدي **وحذف الحساب غير المؤكد** (Rollback نظيف).
  6. يُدخل المستخدم الرمز في `EmailOtpVerification` → `verifyEmailOtpAction` → يستدعي RPC الذري `verify_or_increment_otp_attempt` (يمنع TOCTOU بقفل الصف). عند التطابق يؤكّد البريد بـ `updateUserById({ email_confirm: true })`, يولّد `hashed_token` أحادي الاستخدام بـ `admin.auth.admin.generateLink({ type: "magiclink" })`, ثم يستدعي `supabase.auth.verifyOtp({ token_hash, type: "magiclink" })` على عميل SSR لإصدار كوكيز الجلسة الفعلية.
- **استعادة كلمة المرور:** نفس آلية الـ 4 أرقام بـ `purpose = 'recovery'`، وبعد التحقق يُحوّل المستخدم مباشرة إلى `/[locale]/reset-password` لتحديث كلمة المرور عبر `updatePasswordAction`.
- **حالات حدّية ونقاط فشل:** غياب `OTP_HASH_SECRET` في الإنتاج يرمي خطأ فورياً؛ إظهار `USER_NOT_FOUND`/`EMAIL_ALREADY_REGISTERED`/`ACCOUNT_DEACTIVATED` يسمح بتعداد الحسابات (انظر §7).

### 5.2 تفعيل مقدم الخدمة والملف المهني والخدمات ومعرض الأعمال
- **التفعيل الموحّد:** المستخدم المسجل ينتقل إلى `/[locale]/workspace` لبدء معالج الـ 5 خطوات (`ProviderOnboardingJourney`: الهوية المهنية، التخصص والمهارات، الموقع والتوصيل، المؤهلات، النشر).
- **الخلل الحرج في المسار (P0):** استدعاء `saveProviderOnboardingDraftAction` في الخطوة 1 يُنشئ صفاً في `public.provider_profiles` (`is_published = false`)؛ وعند إعادة التحميل يقوم `workspace/page.tsx:63-68` بالتحويل الفوري إلى `/provider/dashboard` بدلاً من التحقق من `is_published === true`.
- **إدارة الخدمات:** عبر `/provider/services/new` و`/[id]/edit` (`createServiceAction`, `updateServiceAction`, `updateServiceStatusAction`, `deleteServiceAction`). يدعم 4 نماذج تسعير (`fixed`, `hourly`, `starting_at`, `custom_quote`) و3 حالات نشر (`draft`, `published`, `inactive`) متزامنة مع `is_active` عبر Trigger `sync_service_publication_status`.
- **معرض الأعمال والمؤهلات:** صور معرض الأعمال في حاوية عامة `portfolio` (5MB)، بينما مستندات المؤهلات في حاوية **خاصة** `provider-documents` (5MB, PDF/Images) وتُعايَن فقط للمالك والمشرف/المدير عبر `getQualificationDocumentSignedUrlAction`.

### 5.3 البحث الشامل والاكتشاف
- **المسار:** شريط البحث في الرأس (`HeaderSearch` → `/[locale]/search?q=...`) أو التصفية التفاعلية في `/[locale]/search` عبر `GET /api/search`.
- **المعالجة الخلفية:** يستدعي `executeMarketplaceSearch` الدالة المفهرسة `public.search_marketplace` (المهاجرة `033`) التي تعمل بـ `SECURITY INVOKER` (فتلتزم تلقائياً بـ RLS للزوار) مع تطبيع العربية (إزالة التشكيل وتوحيد الألف والهاء/التاء والأرقام العربية وحذف `الـ` التعريف)، وفهارس `pg_trgm` GIN، وتجميع التقييمات الحقيقية من `public.reviews`، وحساب نقاط الملاءمة والترقيم الدقيق.

### 5.4 رحلة طلب الخدمة ودورة حياتها والإلغاء التلقائي (T-065 + T-066)
- **نقطة البداية:** زر «اطلب الخدمة» في `/[locale]/services/[id]` → `/[locale]/customer/requests/new?serviceId=<uuid>` (الزوار يُحوّلون لـ `/login?next=...&reason=request_service`).
- **إنشاء الطلب:** يتحقق الخادم وTrigger `check_service_request_eligibility` أن الخدمة منشورة ومقدمها منشور ومتاح وحسابا الطرفين نشطان، ويمنع الطلب الذاتي (`customer_id <> provider.user_id`).
- **آلة الحالات الصارمة (مفروضة في Trigger `validate_service_request_status_transition`):**
  - `pending` → `accepted` (مقدم الخدمة) | `rejected` (مقدم الخدمة) | `cancelled` (العميل أو النظام تلقائياً في T-066).
  - `accepted` → `in_progress` (مقدم الخدمة) | `completed` (مقدم الخدمة).
  - `in_progress` → `completed` (مقدم الخدمة).
  - `rejected` / `completed` / `cancelled` حالات نهائية مغلقة.
  - **ملاحظة بيانات التواصل:** لا تظهر بيانات التواصل المتبادلة عبر `get_request_counterpart_profile` إلا بعد انتقال الطلب إلى `accepted`/`in_progress`/`completed`.
  - **التتبع والإشعارات:** كل انتقال يسجّل تلقائياً صفاً غير قابل للتعديل في `request_status_history` ويُنشئ إشعاراً غير مكرر في `notifications` عبر Trigger `handle_service_request_notification`.
- **الإلغاء التلقائي (T-066 — جاهز في الكود وبانتظار تطبيق الهجرة `036`):**
  - يضبط المدير مدة الانتظار بالأيام (`1..365`, الافتراضي `30`) في `/admin/settings` → تُحفظ في `platform_settings` (`key = 'request_auto_cancel_days'`) مع سجل تدقيق في `platform_setting_audit_logs`.
  - يستدعي Cron نقطة `/api/cron/cancel-expired-requests` (بـ `Authorization: Bearer <CRON_SECRET>`) → `runAutoCancelExpiredRequestsJob` → RPC `cancel_expired_pending_service_requests(p_batch_limit)` الذي يقفل الطلبات المعلقة الأقدم من المدة بـ `FOR UPDATE SKIP LOCKED`، يحوّلها إلى `cancelled` فقط (دون المساس بـ `accepted`/`in_progress`/`completed`)، يسجّل `actor_type = 'system'` و`reason_code = 'auto_cancelled_unaccepted'`، ويرسل إشعاراً مترجماً لكل من العميل (`request_auto_cancelled`) ومقدم الخدمة (`request_cancelled`) مع منع التكرار الدائم.

### 5.5 نظام الدفع بالتحويلات المحلية ومراجعة الإيصالات (T-050)
- **المبدأ:** الدفع مفصول تماماً عن حالة تنفيذ الطلب (`service_requests.status`)؛ لا يتغير الطلب تلقائياً إلى `completed` عند تأكيد الدفع ولا يُعتمد أي إيصال تلقائياً بمجرد الرفع.
- **المسار الكامل:**
  1. يضيف مقدم الخدمة وسائل الاستلام في `/provider/payment-methods` (`kuraimi`, `yemeni_bank`, `exchange_company`, `local_network` بحد أقصى 12 وسيلة) في `provider_payment_methods`.
  2. بعد قبول الطلب (`accepted`/`in_progress`/`completed`), تظهر وسائل الدفع النشطة للعميل فقط (محجوبة في `pending`/`rejected`/`cancelled`)، ويمكن لمقدم الخدمة تحديد المبلغ المتفق عليه وتوقيت الدفع (`updateRequestPaymentTermsAction`).
  3. يرفع العميل صورة أو PDF للإيصال (`<= 5MB`) عبر `uploadPaymentReceiptAction`: فحص MIME والحجم + **فحص البايتات السحرية (Magic Bytes)** (`verifyReceiptFileMagicBytes`) + الرفع لحاوية **خاصة** `payment-receipts` باسم UUID (`<requestId>/<customerId>/<ts>-<uuid>.<ext>`) + تسجيل صف `pending_review` في `payment_receipts` مع تنظيف الملف تلقائياً لو فشل الإدراج في DB.
  4. يُنشئ Trigger `record_payment_receipt_audit_and_notify` سجل تدقيق غير قابل للتعديل في `payment_receipt_audit_logs` وإشعاراً لمقدم الخدمة.
  5. يعاين الطرفان الإيصال عبر روابط موقّعة قصيرة العمر (**300 ثانية = 5 دقائق**، `getPaymentReceiptSignedUrlAction`).
  6. يراجع مقدم الخدمة المعيّن الإيصال حصراً عبر `reviewPaymentReceiptAction` ليختار `confirmed` أو `rejected` (مع سبب إلزامي عند الرفض). الإيصالات المراجَعة تصبح غير قابلة للتعديل نهائياً (بـ Trigger `validate_payment_receipt_lifecycle`)، ويمكن للعميل رفع إيصال جديد إذا رُفض السابق.

### 5.6 التقييمات ولوحة الإدارة
- **التقييمات:** متاحة للعميل فقط بعد وصول الطلب إلى `completed` (تقييم واحد لكل طلب `uq_reviews_service_request_id`، منع التقييم الذاتي بـ Trigger `check_review_eligibility`، إشعار لمقدم الخدمة عند التقييم عبر Trigger `handle_review_created_notification`).
- **الإدارة:** إحصائيات حية عبر `get_admin_platform_stats`، إدارة المستخدمين (`admin_list_users`, `admin_get_user_detail`, `admin_set_user_account_status` الذي يوقف الحساب ويلغي جلساته في `auth.sessions`/`auth.refresh_tokens` عبر `revoke_user_auth_sessions` في الهجرة `034` ويدوّن في `admin_audit_logs`)، إدارة التصنيفات والفرعيات مع نقل الخدمات المرتبطة قبل الحذف، وإدارة إعدادات المنصة.


---

## 6. قاعدة البيانات و Supabase (Database & Supabase Architecture)

> [!IMPORTANT]
> **إفصاح معرفي حرج `[غير مفحوص حياً]`:** تم استخراج كافة تفاصيل هذا القسم من ملفات الهجرات الـ **27** في `supabase/migrations/` ومن `src/types/database.ts` داخل المستودع فقط. **لم يتم الاتصال المباشر بقاعدة بيانات Supabase الحية أثناء إعداد هذه الوثيقة**، وبالتالي فإن مطابقة تطبيق الهجرات المتأخرة (`034`، `035`، `036`) وحالة البيانات الحية تتطلب تحققاً مباشراً على المشروع الحي.

### 6.1 الجداول الكاملة في المخطط `public` (20 جدولاً — RLS مفعّل على 20/20) `[مؤكد من الكود]`

| # | الجدول | الأعمدة الرئيسية (بما فيها المضافة بـ `ALTER TABLE`) | العلاقات (FKs) والقيود البارزة | الغرض |
| :-: | :--- | :--- | :--- | :--- |
| 1 | `locations` | `id`, `parent_id`, `level` (`city`\|`district`), `slug`, `name_ar`, `name_en`, `country_code` (`'YE'`), `latitude`, `longitude`, `sort_order`, `is_active` | ذاتي `parent_id -> locations(id)` (`ON DELETE RESTRICT`)، قيد هرمية المدينة/الحي، `UNIQUE(slug)` | كتالوج المدن والأحياء اليمنية |
| 2 | `categories` | `id`, `slug`, `name_ar`, `name_en`, `description_ar`, `description_en`, `icon_name`, `sort_order`, `is_active` | `UNIQUE(slug)`, `UNIQUE(name_ar)`, `UNIQUE(name_en)` | التصنيفات الرئيسية للخدمات |
| 3 | `subcategories` | `id`, `category_id`, `slug`, `name_ar`, `name_en`, `description_ar`, `description_en`, `icon_name`, `sort_order`, `is_active` | `category_id -> categories(id)` (`RESTRICT`), `UNIQUE(id, category_id)` للربط المركّب | التصنيفات الفرعية |
| 4 | `profiles` | `id` (`= auth.users.id`), `full_name`, `email`, `avatar_url`, `phone`, `contact_email`, `bio`, `city`, `area`, `location_id`, `role` (`platform_role`), `preferred_locale` (`ar`\|`en`), `is_phone_visible`, `is_email_visible`, `is_active`, `account_status` (`active`\|`suspended`), `suspended_at`, `suspended_by`, `suspension_reason` | `id -> auth.users(id)` (`CASCADE`), `location_id -> locations(id)` (`SET NULL`), Trigger `protect_profile_privileged_columns` يمنع تعديل `role`/`is_active`/`account_status` لغير المدير | الهوية الموحدة لكل مستخدم |
| 5 | `provider_profiles` | `id`, `user_id` (`UNIQUE`), `slug` (`UNIQUE`), `display_name`, `headline_ar/en`, `bio_ar/en`, `primary_category_id`, `primary_specialization`, `skills text[]`, `experience_summary`, `location_id`, `city`, `area`, `delivery_preference`, `years_of_experience`, `verification_status`, `verified_at`, `is_available`, `is_published` | `user_id -> profiles(id)` (`CASCADE`), `primary_category_id -> categories(id)` (`SET NULL`), Trigger `protect_provider_privileged_columns` | الملف المهني لمقدم الخدمة (`1:0..1`) |
| 6 | `services` | `id`, `provider_id`, `category_id`, `subcategory_id`, `location_id`, `slug` (`UNIQUE`), `title_ar/en`, `description_ar/en`, `pricing_model`, `price_amount numeric(12,2)`, `pricing_unit`, `currency_code` (`YER`), `delivery_mode`, `delivery_type`, `city`, `area`, `cover_image_url`, `status` (`draft`\|`published`\|`inactive`), `is_active` | `provider_id -> provider_profiles(id)` (`CASCADE`), FK مركّب `(subcategory_id, category_id) -> subcategories(id, category_id)`, Trigger يزامن `is_active = (status = 'published')` | خدمات مقدمي الخدمات |
| 7 | `qualifications` | `id`, `provider_id`, `verified_by`, `title`, `institution_name`, `credential_type`, `issue_year`, `document_storage_path`, `document_file_name`, `verification_status`, `verified_at` | `provider_id -> provider_profiles(id)` (`CASCADE`), محجوبة بالكامل عن `anon` منذ الهجرة `032` وتُعرض عامّياً عبر View `public_qualifications` فقط | الشهادات والمؤهلات المهنية ومستنداتها |
| 8 | `portfolio_items` | `id`, `provider_id`, `title`, `description`, `image_url`, `is_published` | `provider_id -> provider_profiles(id)` (`CASCADE`) | معرض أعمال مقدم الخدمة |
| 9 | `reviews` | `id`, `customer_id`, `provider_id`, `service_request_id` (`UNIQUE`), `rating` (`1..5`), `comment` (`5..2000`), `is_visible` | `customer_id -> profiles(id)`, `provider_id -> provider_profiles(id)`, Trigger يمنع التقييم الذاتي ويشترط طلباً `completed` | تقييمات العملاء المرتبطة بالطلبات |
| 10 | `service_requests` | `id`, `customer_id`, `provider_id`, `service_id`, `description` (`10..3000`), `location`, `delivery_type`, `status` (`pending`\|`accepted`\|`rejected`/`declined`\|`in_progress`\|`completed`\|`cancelled`), `agreed_amount numeric(12,2)`, `agreed_currency`, `payment_timing`, `payment_terms_note` | `service_id -> services(id)` (`RESTRICT`), Triggers للتحقق من الأهلية، منع الطلب الذاتي، حماية الأعمدة، والتحقق من انتقالات الحالة | طلبات الخدمة بين العميل ومقدم الخدمة |
| 11 | `request_status_history` | `id`, `request_id`, `previous_status`, `new_status`, `changed_by` (`NULL` في `system` منذ `036`), `actor_type` (`customer`\|`provider`\|`admin`\|`system`), `reason_code`, `reason`, `metadata jsonb`, `created_at` | `request_id -> service_requests(id)` (`CASCADE`), جدول Append-Only غير قابل للتعديل أو الحذف بـ Trigger `prevent_request_status_history_mutation` | سجل تاريخي غير قابل للتعديل لحالات الطلب |
| 12 | `notifications` | `id`, `recipient_id`, `type` (15 نوعاً تشمل الطلبات والمدفوعات والتقييمات والإلغاء التلقائي), `title`, `message`, `related_entity_id`, `is_read`, `created_at` | `recipient_id -> profiles(id)` (`CASCADE`), حُرم `INSERT` المباشر على `anon`/`authenticated` في الهجرة `032` | الإشعارات الداخلية للمستخدمين |
| 13 | `admin_roles` | `id`, `user_id`, `role` (`admin`\|`super_admin`\|`support_admin`), `permissions text[]`, `is_active`, `notes`, `assigned_by` | `UNIQUE(user_id, role)`, Trigger `guard_admin_role_assignment` | صلاحيات وأدوار المدراء الدقيقة |
| 14 | `admin_audit_logs` | `id`, `admin_id`, `target_user_id`, `action_type` (`suspend_user`\|`reactivate_user`), `previous_status`, `new_status`, `reason`, `created_at` | `admin_id -> profiles(id)` (`RESTRICT`), `target_user_id -> profiles(id)` (`CASCADE`) | سجل تدقيق إجراءات الإدارة على المستخدمين |
| 15 | `provider_payment_methods` | `id`, `provider_id`, `method_type` (`kuraimi`\|`yemeni_bank`\|`exchange_company`\|`local_network`), `provider_name`, `beneficiary_name`, `account_identifier`, `account_label`, `currency_code` (`YER`\|`SAR`\|`USD`), `instructions`, `is_active`, `sort_order` | `provider_id -> provider_profiles(id)` (`CASCADE`), RLS تتيح القراءة للعميل فقط في الطلبات المؤهلة (`accepted`/`in_progress`/`completed`) | وسائل استلام التحويلات المحلية لمقدم الخدمة |
| 16 | `payment_receipts` | `id`, `request_id`, `customer_id`, `provider_id`, `payment_method_id`, `uploaded_by`, `transferred_amount`, `currency_code`, `transfer_channel_name`, `transfer_reference`, `transfer_date`, `sender_name`, `customer_note`, `receipt_storage_path`, `receipt_file_name`, `receipt_mime_type`, `receipt_file_size`, `status` (`pending_review`\|`confirmed`\|`rejected`), `reviewed_by`, `reviewed_at`, `rejection_reason`, `provider_review_note` | `request_id -> service_requests(id)` (`RESTRICT`), Trigger `validate_payment_receipt_lifecycle` يمنع تعديل الإيصال بعد مراجعته | إيصالات التحويلات المالية المرفوعة من العملاء |
| 17 | `payment_receipt_audit_logs` | `id`, `receipt_id`, `request_id`, `actor_id`, `actor_role`, `action` (`receipt_uploaded`\|`payment_confirmed`\|`receipt_rejected`), `previous_status`, `new_status`, `reason`, `amount_snapshot`, `currency_snapshot`, `created_at` | غير قابل للتعديل/الحذف (`prevent_payment_audit_mutation`)، يُكتب تلقائياً عبر Trigger فقط | سجل تدقيق غير قابل للتلاعب لعمليات الإيصالات |
| 18 | `email_otp_challenges` | `id`, `email`, `purpose` (`login`\|`signup`\|`recovery`), `code_hash`, `salt`, `attempts`, `max_attempts` (`5`), `expires_at`, `consumed_at`, `created_at` | **صفر سياسات RLS مسموحة + سحب جميع الصلاحيات من `PUBLIC`/`anon`/`authenticated`** (وصول حصري لـ `service_role`) | تحديات OTP المشفّرة بـ HMAC-SHA256 |
| 19 | `platform_settings` *(الهجرة `036`)* | `key` (PK), `value jsonb`, `description`, `updated_by`, `created_at`, `updated_at` | تحقق JSON الصارم لـ `request_auto_cancel_days` (`1..365`)، Trigger `guard_platform_settings_mutation` | إعدادات السياسات التشغيلية القابلة للتخصيص |
| 20 | `platform_setting_audit_logs` *(الهجرة `036`)* | `id`, `setting_key`, `previous_value jsonb`, `new_value jsonb`, `changed_by`, `created_at` | غير قابل للتعديل/الحذف (`prevent_platform_setting_audit_mutation`) | سجل تدقيق تغييرات إعدادات المنصة |

### 6.2 التعدادات (Enums)، المناظير (Views)، وحاويات التخزين (Storage Buckets)
- **التعدادات (9 Enums متميزة):** `platform_role` (`user`, `moderator`, `admin`), `location_level` (`city`, `district`), `provider_verification_status` (`unverified`, `pending`, `verified`, `rejected`), `service_pricing_model` (`fixed`, `hourly`, `starting_at`, `custom_quote`), `service_delivery_mode` (`onsite`, `remote`, `office`, `hybrid`), `provider_delivery_preference` (`in_person`, `remote`, `both`), `qualification_type` (`academic_degree`, `professional_license`, `certificate`, `training`), `qualification_verification_status` (`pending`, `verified`, `rejected`), `service_publication_status` (`draft`, `published`, `inactive`).
- **المناظير الآمنة (2 Views مع `security_invoker = true` منذ الهجرة `032`):**
  - `public.public_profiles` ← تستدعي `app_private.list_public_profiles()` (مخطط داخلي غير معرّض لـ PostgREST) وتُظهر فقط `id, full_name, avatar_url, location_id, created_at, bio, city, area` للحسابات النشطة دون أي هاتف أو بريد أو دور.
  - `public.public_qualifications` ← تستدعي `app_private.list_public_qualifications()` وتُخفي تماماً `document_storage_path`, `document_file_name`, `verified_by`.
- **حاويات التخزين (`storage.buckets` — 5 حاويات):**

| الحاوية | العامة/الخاصة | الحد الأقصى | الأنواع المسموحة | سياسة الوصول والتعديل (بعد الهجرة `034`) |
| :--- | :---: | :---: | :--- | :--- |
| `avatars` | عامة (`public = true`) | `2 MB` | `image/jpeg`, `image/png`, `image/webp` | قراءة عامة؛ كتابة/تعديل/حذف للمالك في مجلد `<uid>/...` بشرط `is_account_active(auth.uid())`. |
| `service-images` | عامة (`public = true`) | `5 MB` | `image/jpeg`, `image/png`, `image/webp` | قراءة عامة؛ كتابة/تعديل للمالك وحذف للمالك أو المدير بشرط `is_account_active`. |
| `portfolio` | عامة (`public = true`) | `5 MB` | `image/jpeg`, `image/png`, `image/webp` | قراءة عامة؛ كتابة/تعديل للمالك وحذف للمالك أو المدير بشرط `is_account_active`. |
| `provider-documents` | **خاصة (`public = false`)** | `5 MB` | `application/pdf`, `image/jpeg`, `image/png`, `image/webp` | قراءة حصرية للمالك أو المشرف/المدير عبر Signed URLs؛ كتابة للمالك النشط فقط. |
| `payment-receipts` | **خاصة (`public = false`)** | `5 MB` | `image/jpeg`, `image/png`, `image/webp`, `application/pdf` | قراءة حصرية لأطراف الطلب أو الإدارة عبر Signed URL (5 دقائق)؛ رفع للعميل النشط فقط؛ الحذف ممنوع إلا لتنظيف ملف يتيم أو للمدير النشط. |

### 6.3 الفهارس والمشغّلات والدوال وسياسات RLS
- **الفهارس (91 فهرساً مُعرّفاً في الهجرات):** تشمل فهارس B-Tree لجميع المفاتيح الأجنبية (أُكملت في الهجرة `035`)، فهارس جزئية للخدمات المنشورة والتقييمات المرئية والطلبات المعلقة، و**6 فهارس `pg_trgm` GIN** على وثائق البحث المطبّعة (`services`, `provider_profiles`, `categories`, `subcategories`) في الهجرة `033`.
- **المشغّلات (39 تعريف Trigger) والدوال (59 تعريف Function، نحو 40+ دالة نشطة):** أبرزها:
  - **المصادقة وOTP:** `handle_new_auth_user`, `handle_auth_user_email_updated`, `get_auth_user_for_otp` (`service_role`), `verify_or_increment_otp_attempt` (`service_role` — ذرية قافلة للصف), `revoke_user_auth_sessions` (`service_role`).
  - **الأدوار والحماية:** `is_account_active`, `is_active_admin`, `is_admin`, `is_moderator_or_admin`, `can_manage_platform_settings`, `protect_profile_privileged_columns`, `protect_provider_privileged_columns`, `protect_qualification_privileged_columns`, `protect_service_request_columns`, `guard_admin_role_assignment`, `guard_platform_settings_mutation`.
  - **الأعمال والبحث:** `search_marketplace` (`SECURITY INVOKER`), `get_public_provider_contact`, `get_request_counterpart_profile`, `check_service_request_eligibility`, `validate_service_request_status_transition`, `check_review_eligibility`, `validate_payment_receipt_lifecycle`, `cancel_expired_pending_service_requests` (`service_role`, `FOR UPDATE SKIP LOCKED`), `get_request_auto_cancel_days`.
  - **الإدارة والتدقيق والإشعارات:** `get_admin_platform_stats`, `admin_list_users`, `admin_get_user_detail`, `admin_set_user_account_status`, `record_service_request_status_history`, `handle_service_request_notification`, `handle_review_created_notification`, `record_payment_receipt_audit_and_notify`, `record_platform_setting_audit_log`, و3 مشغلات `prevent_*_mutation` لجعل جداول السجلات التاريخية Append-Only.
- **سياسات RLS (174 إعلان سياسة عبر الهجرات التراكمية على 20 جدولاً + `storage.objects`):** تعتمد منذ الهجرتين `032` و`035` على فصل سياسات `TO anon` عن `TO authenticated`، وتغليف `(select auth.uid())` لتحسين InitPlan، وتقييد الحسابات الموقوفة بـ Restrictive Policies (`*_restrict_suspended_*`).

### 6.4 سجل الهجرات الـ 27 بالترتيب الزمني وحالة المزامنة الحية

| # | ملف الهجرة (`supabase/migrations/`) | الملخص وحالة المزامنة المعروفة |
| :-: | :--- | :--- |
| 01–05 | `20261110000001` إلى `000005` (`foundation_*`) | الإضافات (`pgcrypto`, `pg_trgm`)، التعدادات، المواقع، التصنيفات، الملفات، الخدمات، RLS الأساسي |
| 06–10 | `20261110000006` إلى `000010` | ملف المستخدم + `avatars`، ملف مقدم الخدمة والمؤهلات + `provider-documents`، التصنيفات، إدارة الخدمات + `service-images`، أساس البحث |
| 11–16 | `20261110000016` إلى `000024` | `portfolio_items`، `reviews`، `service_requests`، `request_status_history`، `notifications`، `admin_roles` |
| 17–21 | `20261126000026` إلى `20261127000030` | نظام التحويلات والإيصالات (T-050)، حراس السجل والتقييمات، `email_otp_challenges` + غرض `recovery`، تعليق الحسابات و`admin_audit_logs` |
| 22–24 | `20261128000031` إلى `000033` | دوال التواصل وطرفَي الطلب، تحصين OTP/Views/Notifications (`app_private`), البحث المفهرس `search_marketplace` |
| 25 | `20261128000034_fail_closed_storage_and_session_revocation.sql` | سياسات كتابة Storage الصارمة + `revoke_user_auth_sessions` — **[مرجع تاريخي `2026-11-28`: كانت غير مطبّقة حياً (`PGRST202`)؛ حالة اليوم غير مفحوصة حياً]** |
| 26 | `20261128000035_performance_fk_indexes_and_rls_initplan.sql` | فهارس المفاتيح الأجنبية وتحسين `auth.uid()` InitPlan — **[غير مفحوص حياً هل طُبّقت]** |
| 27 | `20261129000036_request_auto_cancellation_policy.sql` | جداول `platform_settings` و`platform_setting_audit_logs` وRPC الإلغاء التلقائي (T-066) — **[مؤكد أنها لم تُطبّق حياً بعد بانتظار اعتماد المالك]** |

---

## 7. الأمان والتحصين السيبراني (Security & Hardening Analysis)

> يهدف هذا القسم إلى تقديم صورة متوازنة وموضوعية لأداة التدقيق السيبراني: الضوابط المثبتة فعلياً في الشيفرة **مقابل** الثغرات والفجوات الأمنية الحقيقية المرصودة في الكود الحالي.

### 7.1 الضوابط الأمنية المثبتة في الشيفرة `[مؤكد من الكود]`
1. **التحقق الخادمي من الجلسات (No Trust in Client):** جميع الحراس (`middleware.ts`, `queries.ts`, `admin-permissions.ts`, `auth/callback`) يستخدمون `supabase.auth.getUser()` للتحقق التشفيري من JWT لدى خادم Supabase Auth وليس `getSession()` القابلة للتلاعب في الكوكي، ولا يثقون بأي `userId` قادم من العميل.
2. **نهج الفشل المغلق لتعليق الحسابات (Fail-Closed):** عند فقدان صف `profiles` أو فشل الاستعلام أو كون `is_active !== true` أو `account_status === 'suspended'`، يتم إغلاق الجلسة فوراً (`signOut()`) في Middleware و`requireAuthenticatedUser` و`loginAction` و`verifyEmailOtpAction` و`updatePasswordAction` و`resolveActiveMutationUser`، مع تعزيز ذلك بسياسات RLS Restrictive وحظر الكتابة في Storage (الهجرة `034`).
3. **حماية مسارات الإدارة المزدوجة:** Middleware (`src/proxy.ts`) + `requireAdminUser()` في كل Layout/Page + تحقق صلاحيات خادمي داخل كل Server Action + دوال RLS وTriggers في PostgreSQL (`is_active_admin()`, `can_manage_platform_settings()`, `guard_admin_role_assignment`).
4. **تحصين OTP من 4 أرقام:** تخزين `HMAC-SHA256` مملّح بـ `OTP_HASH_SECRET` (إلزامي بطول `>=16` حرفاً في الإنتاج عبر `src/lib/env.ts`)، عدم تخزين الرمز الصريح أبداً، جدول `email_otp_challenges` بلا أي صلاحيات لـ `anon`/`authenticated`، صلاحية 5 دقائق، 5 محاولات، وRPC ذري قافل للصف `verify_or_increment_otp_attempt` يُغلق سباق TOCTOU.
5. **منع تصعيد الامتيازات وحماية البيانات:** Triggers على `profiles`, `provider_profiles`, `qualifications`, `service_requests` تمنع تعديل الأعمدة الحساسة (`role`, `is_active`, `verification_status`, `customer_id`, إلخ) من غير المخوّلين؛ إخفاء `qualifications.document_storage_path` تماماً عن `anon`؛ منع إدراج الإشعارات المباشر من العميل؛ منع التقييم الذاتي والطلب الذاتي على مستوى DB.
6. **عزل مفاتيح `service_role`:** `src/lib/env.ts` يرمي خطأ فورياً عند الاستيراد إذا عُرّف `NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY` أو `NEXT_PUBLIC_OTP_HASH_SECRET` أو `NEXT_PUBLIC_CRON_SECRET`. استخدام `createSupabaseAdminClient()` محصور في **5 ملفات خادم فقط**: `otp-service.ts`, `authentication/actions.ts`, `admin/users/actions/user-management-actions.ts`, `notifications/server/create-notification.ts`, `requests/server/auto-cancel-expired-requests.ts`. كما أثبت الفحص الآلي لـ `src/`, `scripts/`, `docs/`, `supabase/`, `tests/` وجود **0 تطابقات لأسرار مسربة** (JWT / Resend / PAT / Private Key / AWS).
7. **حماية التحويل المفتوح (Open Redirect):** `sanitizeRedirectPath` يرفض `//` و`://` و`\` وأي مسار لا يبدأ بـ `/`.
8. **أمان رفع الملفات والتخزين الخاص:** رفع إيصالات الدفع في `payment-receipt-actions.ts` يجمع بين فحص MIME، الحد الأقصى `5MB`، **فحص البايتات السحرية (Magic Bytes)** (`verifyReceiptFileMagicBytes`)، تعقيم اسم الملف، التسمية بـ UUID (`buildUuidStoragePath`)، التخزين في حاوية خاصة `payment-receipts`، ومعاينة بـ Signed URL لمدة **5 دقائق فقط** (`300s`).
9. **أمان نقطة Cron (`T-066`):** `src/app/api/cron/cancel-expired-requests/route.ts` تفشل مغلقاً إذا غاب `CRON_SECRET` وتستخدم مقارنة ثابتة الزمن (`verifyCronBearerToken`) على `Authorization: Bearer`.
10. **ترويسات HTTP الأساسية (`next.config.ts`):** `poweredByHeader: false`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `Strict-Transport-Security: max-age=63072000; includeSubDomains`.
11. **أمان رسائل الخطأ (T-071 — محلياً):** `src/lib/errors/error-logger.ts` يُعقّم مسارات الملفات والرموز والأسرار قبل التسجيل، وتعرض واجهات الاستعادة معرف خطأ قصيراً (`DLK-...`) فقط دون كشف Stack Traces أو أخطاء SQL للمستخدم.

### 7.2 الفجوات الأمنية الحقيقية ونقاط التدقيق الحرجة (Security Gaps for Auditor)

| الخطورة | الفجوة / نقطة التدقيق | الدليل الدقيق في الكود `[مؤكد من الكود]` | الأثر المحتمل والتوصية |
| :---: | :--- | :--- | :--- |
| **عالية (High)** | **غياب ترويسة `Content-Security-Policy (CSP)`** + وجود Inline Script وحيد | `next.config.ts` يخلو من `CSP`؛ `src/app/[locale]/layout.tsx:117` يحقن `<script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />` (الاستخدام الوحيد لـ `dangerouslySetInnerHTML` في المشروع). | غياب دفاع عميق ضد XSS وحقن السكربتات الخارجية. يُوصى بـ Nonce CSP ديناميكي في Middleware. |
| **عالية (High)** | **غياب محدد معدل (Rate Limiter) موزع ومبني على IP** + ثغرة DoS في RPC البحث | 1) `/api/search` يعتمد على `Map` في الذاكرة (`searchRateLimitStore`) يُصفَّر في Cold Starts ولا يُشارك بين حاويات Vercel.<br>2) لا يوجد IP Rate Limit على Server Actions للمصادقة/OTP.<br>3) دالة `public.search_marketplace` في الهجرة `033` قابلة للاستدعاء المباشر من `anon` عبر Supabase REST API دون قيد على طول `p_tokens` أو `p_city_aliases`! | إمكانية تجاوز تقييد `/api/search` واستنزاف CPU قاعدة البيانات بـ Cross-Join `unnest` لمصفوفات كبيرة، أو إغراق البريد/تعداد الحسابات من IP واحد. يُوصى بـ Upstash/Redis Rate Limit + وضع حد صارم (`cardinality(p_tokens) <= 12`) داخل SQL. |
| **عالية (High)** | **مخاطر عدم تزامن الإنتاج (Deployment/Migration Drift)** | الهجرة `034` (`revoke_user_auth_sessions` وحظر كتابة Storage للموقوفين) كانت غير مطبّقة حياً في تدقيق `2026-11-28`؛ والهجرة `036` غير مطبّقة؛ ومنظومة T-071 غير مدفوعة لـ Vercel بعد. | بقاء جلسات المستخدم الموقوف صالحة في Auth لفترة، وإمكانية كتابة Storage للموقوف، واستمرار عرض أخطاء عميل خام على `dalilak-ye.vercel.app`. |
| **متوسطة (Medium)** | **تعداد الحسابات (Account Enumeration) عبر رسائل المصادقة وOTP** | `registerAction` يعيد `EMAIL_ALREADY_REGISTERED`؛ `forgotPasswordAction` و`resendEmailOtpAction` يعيدان `USER_NOT_FOUND` و`ACCOUNT_DEACTIVATED` (`authentication/actions.ts`, `otp-service.ts:135-144`). | يسمح لمهاجم بفحص أي بريد لمعرفة هل هو مسجل أو موقوف في المنصة. يُوصى بردود موحّدة حيادية في استعادة كلمة المرور مع Rate Limit على IP. |
| **متوسطة (Medium)** | **كشف حالة الحسابات الموقوفة عبر `public.is_account_active(uuid)`** | دالة `is_account_active(uuid)` مخصصة لفحوص RLS لكنها قابلة للاستدعاء عبر RPC من أي مستخدم مصادق بتمرير أي `uuid` عشوائي *(ورد في `DALILAK_PROJECT_AUDIT.md` ويتسق مع الهجرة `030`)*. | تسريب معلومات عن حالة تعليق حسابات مستخدمين آخرين. يُوصى بقصر الفحص على `auth.uid()` أو `is_active_admin()`. |
| **متوسطة (Medium)** | **فجوة صلاحيات في المدفوعات مع `admin_roles`** | `verifyRequestPaymentParticipant` في `src/features/payments/actions/payment-receipt-actions.ts:218-221` يفحص `callerProfile.role === "admin" \|\| "moderator"` فقط ولا يفحص جدول `admin_roles`. | مدير مُعيّن عبر `admin_roles` فقط (دون `profiles.role = 'admin'`) يُرفض من معاينة إيصالات النزاعات. |
| **متوسطة (Medium)** | **الاعتماد على `request.nextUrl.origin` في `auth/callback`** | `src/app/[locale]/(auth)/auth/callback/route.ts` يبني روابط التحويل من `request.nextUrl.origin` بدل قفلها على `NEXT_PUBLIC_SITE_URL` في الإنتاج. | خطر Host-Header / Origin mismatch خلف وسطاء عكسيين إن أُسيئ ضبطها. |
| **منخفضة (Low)** | **غياب Timeout في طلب Resend HTTP وتسجيل جسم الاستجابة** | `src/lib/email/otp-mailer.ts:231` يستدعي `fetch("https://api.resend.com/emails", ...)` بدون `AbortSignal.timeout(...)` ويسجل `response.text()` عبر `console.error`. | إمكانية تعليق Serverless Function عند بطء Resend أو تسجيل تفاصيل زائدة في سجلات الخادم. |
| **منخفضة (Low)** | **فجوة فحص `is_account_active` في بعض قراءات DB** | استعلامات قراءة `get_request_counterpart_profile` و`notifications` وقراءة Storage الخاص تعتمد على Middleware/RLS دون إعادة تحقق فوري من `is_account_active` داخل كل استدعاء قراءة عند بقاء JWT نشطاً قبل تطبيق الهجرة `034`. | إغلاق كامل يتطلب تطبيق الهجرة `034` حياً لإبطال JWT/Refresh Tokens فور التعليق. |
| **تحتاج فحصاً** | **تنبيهات `npm audit` للاعتماديات الفرعية** | أشار `docs/PRODUCTION_CHECKLIST.md:113` لوجود 9 تنبيهات سابقة (7 moderate, 2 high) مرتبطة بـ `@playwright/test` وحزم فرعية *(لم يُعَد تشغيل `npm audit` في هذه الجلسة)*. | يلزم تشغيل `npm audit --omit=dev` للتحقق من عدم وجود ثغرات في حزم الإنتاج. |

---

## 8. تحليل الأداء (Performance Analysis)

### 8.1 القياسات الفعلية لبناء الإنتاج المحلي (`next build` — `2026-11-29` بعد T-061 وT-067 وT-071) `[مؤكد من الكود]`
تم التحقق محلياً من بناء Next.js `15.5.29` لـ **65/65** مساراً بدون أخطاء أو تحذيرات:

| المسار | حجم حزمة First Load JS المقاس | الملاحظة |
| :--- | :---: | :--- |
| **Shared JS Chunk (`chunks/...`)** | **`103 kB`** | الحزمة المشتركة الأساسية لكل المسارات (React 19 + Next.js + الأساسيات). |
| **الصفحة الرئيسية `/[locale]`** | **`203 kB`** | انخفاض كبير جداً مقارنة بأساس ما قبل T-061 (`393 KB` gzip)! نتيجة `ScopedIntlProvider` وعزل وتحميل `gsap`/`lenis` المؤجل. |
| **تسجيل الدخول `/[locale]/login`** | **`180 kB`** | خفيف ومناسب للجوال. |
| **دليل مقدمي الخدمات `/[locale]/providers`** | **`242 kB`** | معقول لكنه يحمل منطق تصفية عميل. |
| **دليل الخدمات `/[locale]/services`** | **`243 kB`** | معقول مع ترقيم خادمي. |
| **البحث الشامل `/[locale]/search`** | **`290 kB`** | الأثقل بين المسارات العامة بسبب لوحة ودرج الفلاتر المتعددة وحركات `motion`. |
| **إدارة التصنيفات `/[locale]/admin/categories`** | **`283 kB`** | ثقيل نسبياً بسبب جداول الإدارة والنماذج المتداخلة. |

### 8.2 مقارنة مع القياس المرجعي التاريخي السابق (`DALILAK_PERFORMANCE_AUDIT.md` — T-060) `[مرجع تاريخي سابق]`
قبل تحسينات T-061، سجّل تدقيق الأداء T-060 على الإنتاج: حجم الصفحة الرئيسية `393 KB` مضغوطاً (`1,290 KB` خام)، وسيط SSR غير مخبأ `3.98s`، وتمرير كافة الـ 26 نطاق ترجمة (~197 KB) في HTML. عولجت هذه النقاط في الشيفرة عبر:
1. `ScopedIntlProvider` + `BASE_CLIENT_NAMESPACES` (`src/lib/i18n/messages.ts`) لاقتصار الرسائل الممررة للعميل على نطاقات كل صفحة فقط.
2. `unstable_cache` عبر 6 ملفات عامة + `createSupabasePublicClient()` الخالي من الكوكيز + `<Suspense>` streaming على الرئيسية.
3. التحميل الديناميكي (`next/dynamic` / `import()`) في **13 ملفاً** يشمل `gsap`، `lenis`، `NotificationBellLazy`، `MediaLightbox`، `HeaderSearchPanel`، `MobileNavigationDrawer`، `UserMenu`، و`AdminSidebar`/`DashboardSidebar`.
4. تحميل مسبق للخط المحلي (`cairo-arabic.woff2` / `cairo-latin.woff2` بحجم إجمالي ~81.4 KB) بدل Google Fonts الخارجية.

### 8.3 ملاحظات الأداء المستنتجة من الشيفرة `[مُستنتج تحليلياً]`
- **توزيع Client vs Server Components:** `134` ملف Client Component (`36.3%`) مقابل `235` ملف Server/Shared (`63.7%`). التوازن جيد عموماً.
- **الصور (`next/image` vs `<img>`):** استُخدم `next/image` في **11 ملفاً** مع `formats: ["image/avif", "image/webp"]`. وبقيت **4 ملفات فقط** تستخدم `<img>` خام لأسباب مبررة تقنياً (معاينات `blob:` المحلية في `file-attachment-field.tsx`، الروابط الموقّعة القصيرة في `request-payment-panel.tsx` و`provider-qualifications-manager.tsx`، وبديل في `avatar.tsx`).
- **الاختناقات المتبقية فعلياً في الكود:**
  1. **تداخل 3 مكتبات حركة/تمرير:** لا يزال المشروع يشحن `motion` (في 13 ملفاً) + `gsap` + `lenis` (المؤجلين على الرئيسية). يمكن توحيد الحركات البسيطة بـ CSS/Tailwind لتقليل JS أكثر.
  2. **استدعاء مزدوج لـ `getUser()` و`profiles` في Middleware على `/admin/*`:** تقوم `updateSessionAndEnforceAuth` ثم `handleAdminProxy` بإنشاء عميل Supabase مستقل واستدعاء `getUser()` + `profiles` مرتين متتاليتين في كل طلب إداري!
  3. **جلب إضافي للإشعارات من العميل على الرئيسية:** `src/app/[locale]/page.tsx` لا يمرّر `initialNotifications` لـ `NotificationBellSlot`، مما يطلق Server Action إضافياً بعد التحميل لكل مستخدم مسجل.
  4. **حلقات عدّ JS في `/admin/categories` و`.limit(150)` في `/providers`:** الأول يسحب الصفوف على دفعات 1,000 صف لحساب العدادات في JS بدل `GROUP BY` في SQL؛ والثاني يجلب 150 مقدم خدمة ويصفّيهم في الذاكرة.
  5. **تكلفة `search_marketplace` عند نمو البيانات:** تستخدم `CROSS JOIN LATERAL` مع تطبيع نصوص وتقييمات حية؛ ممتازة لعشرات/مئات الصفوف، وستحتاج عند الآلاف إلى أعمدة مولّدة مخزنة (`GENERATED ALWAYS AS ... STORED`) أو Materialized View لمتوسط التقييمات.

### 8.4 ما يحتاج اختباراً حياً بعد النشر `[غير مفحوص حياً]`
لم تُقَس مؤشرات Core Web Vitals الحية (TTFB, FCP, LCP, INP, CLS) على `https://dalilak-ye.vercel.app` بعد تطبيق تحسينات T-061 وT-067 وT-071؛ يُوصى بإجراء قياس Lighthouse / Real-User Monitoring فور نشر آخر التعديلات.

---

## 9. نظام التصميم وتجربة المستخدم (Design System & UX)

### 9.1 الهوية البصرية ونظام الألوان (`src/config/theme.ts` و`src/styles/globals.css`) `[مؤكد من الكود]`
تعتمد «دليلك» هوية **Petrol Blue & Silver (الأزرق البترولي والفضي)** المبنية على متغيرات CSS دلالية في Tailwind CSS v4 (مصدر حقيقة واحد لـ `:root` الفاتح و`.dark` الداكن):

| الدور البصري | الوضع الفاتح (`Petrol Daylight & Silver`) | الوضع الداكن (`Deep Petrol & Luminous Silver`) |
| :--- | :--- | :--- |
| **الخلفية الرئيسية (`--background`)** | `#F4F7F8` (Cool White) | `#0A151B` (Deep Ocean Petrol) |
| **الخلفية الثانوية (`--surface`)** | `#EAF0F2` (Cool Mist) | `#10232C` (Petrol Night) |
| **البطاقات (`--card`)** | `#FFFFFF` (Pure White) | `#142B35` (Petrol Slate) / مرتفع `#193744` |
| **النص الأساسي / الثانوي** | `#102A36` (Deep Petrol) / `#52666F` | `#F4F7F8` / `#B1C2C9` |
| **العلامة الأساسية / الثانوية** | `#17485A` (Primary Petrol) / `#34798A` | `#34798A` / `#4B91A1` / لمسة `#78B2BE` |
| **الحدود والفضي (`--border` / Silver)** | `#D5E0E4` / `#C5D4D9` | `#29434D` |

- **الخطوط:** خط **Cairo** محلياً (`public/fonts/cairo-arabic.woff2` و`cairo-latin.woff2`) مع تحميل مسبق (`preload`) للخط المطابق للغة الصفحة، وبدون اعتماد على CDN خارجي.
- **التبديل بين Light / Dark بدون وميض (Zero-FOUC):** سكربت متزامن في `<head>` يقرأ `localStorage` (`dalilak-theme` مع توافق عكسي لـ `masarak-theme`) أو `prefers-color-scheme` قبل أول رسم.

### 9.2 الهوية الهندسية السداسية (T-067) ورحلة «كيف يعمل دليلك»
- أُنشئت لبنات هندسية خفيفة خالية من JS العميل في `src/components/shared/geometric/hex-surface.tsx` و`two-hex-shortcuts.tsx` (`HexIconBadge`, `HexNumberStamp`, `TwoHexShortcuts`) مبنية بـ SVG غير متدرّج التشويه (`vectorEffect="non-scaling-stroke"`) متماثل في RTL وLTR.
- **شبكة التصنيفات السداسية (`HoneycombCategoryGrid`):** تستبدل البطاقات المستطيلة التقليدية بتكوين هندسي مضغوط يناسب شاشات الجوال.
- **قسم «كيف يعمل دليلك» (`HowItWorks`):** أُعيد تصميمه بالكامل إلى رحلة بصرية متصلة من 4 خطوات (`01` إلى `04`) بمسارات ربط واضحة وشارات سداسية، مع إبقاء أزرار الهيرو الأساسية («استكشاف الخدمات» + «قدّم خدماتك الآن») وتقليص بطاقة الدعوة الختامية (`CallToAction`) بناءً على ملاحظات المالك.

### 9.3 تجربة النماذج والتحقق والتوجيه البصري (T-064 + T-065)
- **التحقق الموحد من الحقول المطلوبة (T-064):** عبر `src/lib/form-validation.ts` (`focusInvalidElement`, `focusFirstInvalidField`, `createRhfInvalidHandler`) و`src/components/shared/form-field-error.tsx`: نجمة واضحة للحقول المطلوبة فقط، رسائل Inline ثنائية اللغة أسفل الحقل، حدود خطأ واضحة، **تمرير سلس وتلقائي لمنتصف الشاشة** (`block: "center"`) لتجنب اختفاء الحقل خلف الشريط العلوي الثابت، والحفاظ على مدخلات المستخدم عند الخطأ.
- **تبسيط رحلة طلب الخدمة (T-065):** تحسين نموذج `/customer/requests/new` لتقليل التكرار وتوضيح الحقول المطلوبة والاختيارية وعرض ملخص الخدمة بوضوح.

### 9.4 تقييم تجربة الجوال مقابل سطح المكتب `[مؤكد من الكود + مُستنتج]`
- **نقاط القوة:** شريط تنقل عائم ودرج جوال (`MobileNavigationDrawer`)، درج فلاتر بحث مخصص للجوال (`SearchFilterDrawer`)، إثبات صفر تجاوز أفقي (Zero Horizontal Overflow) عبر اختبارات Playwright على `393×851` و`360px` و`1280×800`.
- **نقاط الضعف المتبقية:**
  - صفحات لوحة الإدارة (`UserTable`, `CategoryTable`) لا تزال ذات طابع **Desktop-First** بجدول عريض يعتمد على التمرير الأفقي في الجوال.
  - لا يزال هناك ~13 عنصر `<select>` خام في بعض النماذج مقابل `Radix Select` في غيرها، ما يسبب تفاوتاً طفيفاً في مظهر القوائم المنسدلة بين المتصفحات.
  - مسار `/workspace` يعاني من خلل P0 يقطع تجربة تفعيل مقدم الخدمة الجديد بعد حفظ المسودة الأولى.

---

## 10. التدويل والوصولية (i18n & Accessibility)

### 10.1 التدويل واللغات (`next-intl ^4.14.9`) `[مؤكد من الكود]`
- **اللغات والاتجاهات:** العربية (`ar` — افتراضي، `dir="rtl"`) والإنجليزية (`en` — `dir="ltr"`). جميع المسارات مسبوقة باللغة، والجذر `/` يحوّل تلقائياً إلى `/ar`.
- **التطابق التام في ملفات الترجمة:**
  - `messages/ar.json`: **27 نطاقاً**، **2,390 مفتاحاً** (`211,089` بايت).
  - `messages/en.json`: **27 نطاقاً**، **2,390 مفتاحاً** (`159,720` بايت).
  - **المفاتيح المفقودة في EN:** `0` | **المفاتيح المفقودة في AR:** `0` | **القيم الفارغة:** `0`.
- **النطاقات الـ 27:** `Common`, `Navigation`, `Authentication`, `Errors`, `Validation`, `ProviderProfile`, `UserProfile`, `Dashboard`, `Categories`, `Services`, `Profile`, `DesignSystem`, `Pagination`, `Search`, `Portfolio`, `Reviews`, `Requests`, `Notifications`, `CustomerDashboard`, `ProviderDashboard`, `Admin`, `AdminUsers`, `AdminCategories`, `Home`, `ContactActions`, `Payments`, `AdminSettings`.
- **نصوص ثابتة غير مترجمة مرصودة في الكود الحالي:**
  1. `src/features/admin/components/admin-header.tsx:66`: يعرض `{admin.role.toUpperCase()}` بالإنجليزية الخام داخل الواجهة العربية.
  2. `src/features/portfolio/components/portfolio-form.tsx`: بعض رسائل التحقق في العميل ما زالت بنصوص إنجليزية ثابتة.
  3. شريط الفلاتر النشطة في البحث قد يعرض `slug` المدينة/المنطقة الخام أحياناً.
  4. الإشعارات المولّدة في بعض مشغلات SQL القديمة للطلبات (غير `request_auto_cancelled`) مكتوبة بالعربية فقط بغض النظر عن `preferred_locale` (بينما الهجرة `036` دعمت اللغتين في الإلغاء التلقائي).

### 10.2 الوصولية (Accessibility — WCAG 2.1) `[مؤكد من الكود]`
- **الضوابط المطبقة:**
  - خصائص CSS المنطقية (`ms-`/`me-`/`ps-`/`pe-`/`start`/`end`) بدلاً من الفيزيائية لتوافق RTL/LTR التام.
  - مصيدة التركيز (`src/lib/utils/focus-trap.ts`) وسمة `inert` للأدراج والنوافذ المنبثقة.
  - رابط التخطي للمحتوى (`SkipToContentLink`) في التخطيطات العامة ولوحات التحكم.
  - هيكل دلالي سليم (`<header>`, `<nav>`, `<main>` واحد غير متداخل، `<footer>`) وأسماء وصولية للأزرار الأيقونية وجميع مفاتيح `<Switch>` (16/16 مُسمّاة).
  - تباين ألوان الوضع الداكن للأخطاء (`--destructive`) تم رفعه إلى `5.65:1–7.09:1` (AA/AAA).
  - احترام كامل لـ `prefers-reduced-motion: reduce` عبر `use-prefers-reduced-motion.ts`، `<MotionConfig reducedMotion="user">`، وإيقاف التمرير السلس (`lenis`/`gsap`) تلقائياً.
- **نقاط تحسين وصولية متبقية:**
  - `AuthShell` (صفحات الدخول والتسجيل واستعادة كلمة المرور) لا يضم `SkipToContentLink` حتى الآن.
  - زر الحذف في `category-table.tsx` سجّل سابقاً تباين hover مقداره `4.28:1` (أقل بقليل من عتبة `4.5:1` لنص AA الصغير).
  - استخدام `<select>` خام في بعض المواضع بدلاً من مكون موحّد.


---

## 11. الاختبارات وجودة الكود (Testing & Code Quality)

### 11.1 أوامر التحقق والجودة (`package.json`) `[مؤكد من الكود]`
| الأمر | الأداة | ما يتحقق منه | آخر نتيجة محلية موثّقة (`2026-11-29`) |
| :--- | :--- | :--- | :--- |
| `npm run typecheck` | `tsc --noEmit` | فحص TypeScript الصارم (`strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`) | **نجح — 0 أخطاء** |
| `npm run lint` | `eslint` (v9 + قواعد الحدود المعمارية) | جودة Next.js/React/TS + منع انتهاك حدود الاستيراد بين الطبقات | **نجح — 0 أخطاء، 0 تحذيرات** |
| `npm run build` | `next build` | بناء الإنتاج الكامل لجميع المسارات والمكونات | **نجح — 65/65 مساراً** |
| `npm run verify` | تسلسل `typecheck && lint && build` | بوابة الجودة الكاملة قبل الدمج/النشر | **نجح بالكامل (2026-11-29 بعد T-071)** |
| `npm run test:e2e` | `playwright test` | اختبارات E2E على مشروعي `desktop-chromium` (`1280×800`) و`mobile-chromium` (`393×851`) | **نجحت الاختبارات العامة: 59 ناجحاً، 0 فاشل** *(مع تخطّي الاختبارات التي تتطلب بيانات اعتماد `.env.e2e`)* |

### 11.2 جرد ملفات اختبارات Playwright (`tests/e2e/` — 10 ملفات Spec، 69 حالة `test()`) `[مؤكد من الكود]`

| ملف الاختبار | عدد `test()` | التغطية | شرط التخطي (Skip Guard) |
| :--- | :---: | :--- | :--- |
| `accessibility-responsive.spec.ts` | 11 | ملاءمة العرض، RTL/LTR، توجيه الجذر، `Tab`/Focus، بحث الهيدر و`Escape`، أسماء الأزرار الأيقونية، `alt` الصور، `reduced-motion`، 404 المترجم | عام (بعض الفحوص تعتمد على توفر عناصر معروضة) |
| `admin-access.spec.ts` | 9 | منع الزوار والعملاء من `/admin/*`، حفظ `next`، تحميل لوحة الإدارة والمستخدمين والتصنيفات و`/admin/settings` | اختبارات دخول العميل والمدير تتطلب `E2E_CUSTOMER_*` / `E2E_ADMIN_*` |
| `auth.spec.ts` | 8 | تسميات حقول الدخول والتسجيل، التحقق من الحقول الفارغة، رفض بيانات خاطئة، تحويل الزوار للمحميات، تسجيل الدخول والخروج | اختبار تسجيل الدخول الكامل يتطلب `E2E_CUSTOMER_*` |
| `customer-dashboard.spec.ts` | 5 | منع الزائر، عرض اللوحة والطلبات والملف الشخصي باللغتين بلا تجاوز أفقي | يتطلب `E2E_CUSTOMER_*` |
| `notifications.spec.ts` | 4 | إخفاء الجرس للزائر، إظهاره للعميل ومقدم الخدمة وبالعربية | اختبارات المسجلين تتطلب `E2E_*` |
| `provider-dashboard.spec.ts` | 7 | منع الزائر، لوحة مقدم الخدمة، الطلبات الواردة، المعرض، الخدمات، الملف المهني، RTL | يتطلب `E2E_PROVIDER_*` |
| `provider-discovery.spec.ts` | 9 | الرئيسية، البحث، دليل مقدمي الخدمات، الملف العام، سلامة روابط التواصل، 404 لـ slug مجهول، التصنيفات | جزئي (يعتمد على وجود مقدم خدمة منشور) |
| `security.spec.ts` | 5 | ترويسات الأمان، خلو HTML و`/_next/static/*.js` من `service_role`، رفض `/.env*` بـ 404، منع Open Redirect، رفض `/api/cron/cancel-expired-requests` بدون توثيق | عام (يفحص `SUPABASE_SERVICE_ROLE_KEY` إن وُجد) |
| `service-details.spec.ts` | 6 | دليل الخدمات، صفحة التفاصيل، خصوصية التواصل، تحويل الزائر عند طلب الخدمة، 404 لمعرّف غير موجود أو مشوّه | جزئي (يعتمد على وجود خدمة منشورة) |
| `service-requests.spec.ts` | 5 | منع الزائر، قائمة الطلبات، التحقق من النموذج، دورة كاملة: طلب ← إكمال ← إشعار ← تقييم | الاختبار الكتابي الكامل يتطلب `E2E_ALLOW_WRITES=1` + `E2E_SERVICE_ID` + حسابي عميل ومقدم خدمة |

### 11.3 فجوات الاختبار وجودة التغطية `[مؤكد من الكود]`
- **غياب إطار اختبارات وحدة وتكامل (Unit/Integration Framework):** لا يوجد `vitest` أو `jest` في `package.json`. تم التحقق من منطق T-071 محلياً بـ `5/5` اختبارات وحدة نصية و`33/33` تحقق متصفح حي لـ 13 سيناريو خطأ، لكنها ليست مدمجة كـ `npm run test:unit` مستمر في CI.
- **غياب ملفات CI/CD في المستودع:** لا يوجد مجلد `.github/workflows/` لتشغيل `npm run verify` أو Playwright تلقائياً على Pull Requests.
- **الاختبارات الكتابية والمصادقة (Authenticated & Write E2E):** غير مُشغّلة ضد بيئة Staging لأن المستودع لا يحتوي على بيانات اعتماد اختبار مخصصة أو بيئة Staging معزولة، وبالتالي **دورة الدفع المحلية كاملة (رفع إيصال ← معاينة ← تأكيد/رفض) ودورة الطلب والتقييم الكاملة وإجراءات تعليق المدير لم تُختبر E2E آلياً بعد**.
- **نقاط انتباه في نوعية الشيفرة:** توجد ~19 دالة مساعدة في ميزات متفرقة تستخدم `supabase: any` (مثل `getRequestsTable(supabase: any)` في `payment-receipt-actions.ts` و`portfolio-actions.ts`) مع تعطيل موضعي لقاعدة `no-explicit-any` رغم تحديث `src/types/database.ts`.

---

## 12. الأخطاء والمشاكل المعروفة والديون التقنية (Known Bugs, Issues & Tech Debt)

- **فحص `TODO` / `FIXME` / `HACK` في `src/`:** **`0` تعليقات** `[مؤكد من الكود]`.

### 12.1 سجل الأخطاء والمشاكل المؤكدة في الشيفرة الحالية `[مؤكد من الكود]`

| الأولوية | المشكلة | الموقع الدقيق | الحالة الراهنة |
| :---: | :--- | :--- | :--- |
| **P0 (حرج)** | **طرد مقدم الخدمة الجديد من معالج التفعيل بعد الخطوة الأولى:** أي مستخدم يحفظ الخطوة 1 كمسودة ينشئ صفاً في `provider_profiles` (`is_published: false`)، فيطرده الشرط `if (workspace.hasProviderProfile)` فوراً إلى `/provider/dashboard`. | `src/app/[locale]/(provider)/workspace/page.tsx:63-68` | **مفتوح — مؤكد في الكود اليوم** |
| **P1 (عالي)** | **خطأ العميل في الإنتاج (`dalilak-ye.vercel.app`) لم يُنشر إصلاحه بعد:** منظومة T-071 لمعالجة الأخطاء والاستعادة جاهزة ومتحقق منها محلياً (`59` ملفاً)، لكنها **غير مُثبّتة في Git ولم تُدفع إلى Vercel بعد**. | شجرة العمل المحلية (59 ملفاً غير مثبت فوق `031ee06`) | **جاهز محلياً — بانتظار المراجعة والدفع** |
| **P1 (عالي)** | **عدم تزامن الهجرات المتأخرة مع Supabase الحي:** الهجرة `036` (سياسة الإلغاء التلقائي T-066) غير مطبّقة حياً ولا يوجد Cron مفعّل؛ والهجرة `034` (إبطال جلسات الموقوفين وStorage) كانت غير مطبّقة في تدقيق `2026-11-28` (`035` كذلك لم يُؤكد تطبيقها حياً). | `supabase/migrations/20261128000034`, `000035`, `20261129000036` | **مفتوح — يحتاج فحصاً وتطبيقاً حياً** |
| **P1 (عالي)** | **الفجوات الأمنية الأربع الأساسية:** غياب `CSP`؛ غياب Rate Limit موزع وIP-based + عدم تحديد طول `p_tokens` في `search_marketplace`؛ تعداد الحسابات في `register`/`forgotPassword`/`resendOtp`؛ وقابلية استدعاء `is_account_active(uuid)` عشوائياً. | `next.config.ts`, `api/search`, `migration 033`, `authentication/actions.ts`, `otp-service.ts`, `migration 030` | **مفتوح — للتدقيق والمعالجة** |
| **P2 (متوسط)** | **قصّ إحصائيات الطلبات صمتاً عند 50 طلباً:** `getCustomerRequests` و`getProviderRequests` يمرّران `pageSize: 1000` لكن الدالة المقسّمة تفرض `Math.min(pageSize, 50)`. | `src/features/requests/actions/request-actions.ts:910, 979, 1034` | **مفتوح — مؤكد في الكود اليوم** |
| **P2 (متوسط)** | **إغفال `pricingModel` عند عرض سعر الخدمات:** بطاقات الخدمات لا تمرر `service.pricingModel` إلى `formatServicePrice`، ما يسيء عرض خدمات `custom_quote`. | `src/features/services/components/service-card.tsx:76-81`, `src/features/providers/components/public-provider-profile.tsx:644-649`, `provider-services-manager.tsx` | **مفتوح — مؤكد في الكود اليوم** |
| **P2 (متوسط)** | **مسح المدينة يترك `location_id` القديم:** عند إفراغ حقل المدينة، لا يُعاد تعيين `location_id: null` في `profiles`. | `src/features/users/actions.ts:171-173` | **مفتوح — مؤكد في الكود اليوم** |
| **P2 (متوسط)** | **`verifyRequestPaymentParticipant` يتجاهل جدول `admin_roles`:** يفحص فقط `profiles.role === 'admin' \|\| 'moderator'`. | `src/features/payments/actions/payment-receipt-actions.ts:218-221` | **مفتوح — مؤكد في الكود اليوم** |
| **P2 (متوسط)** | **اكتمال جزئي في الاكتشاف:** `/categories/[slug]` لا تعرض خدمات التصنيف؛ و`/providers` يحدّ النتائج بـ `.limit(150)` في الذاكرة ويثبّت التقييم `null`. | `src/features/categories/queries.ts`, `src/features/providers/queries.ts` | **مفتوح — دين وظيفي** |
| **P2 (متوسط)** | **تضاعف استدعاءات Auth في Middleware على `/admin/*`** وحلقات عدّ JS (دفعات 1,000) في `/admin/categories`. | `src/middleware.ts` + `src/proxy.ts`, `category-actions.ts` | **مفتوح — دين أدائي** |
| **P3 (منخفض)** | **رسالة حجم خاطئة في معرض الأعمال:** تستخدم `tVal("avatarTooLarge")` (2 MB) بدل حد المعرض الفعلي (5 MB) + نصوص عميل إنجليزية في `portfolio-form.tsx`. | `src/features/portfolio/actions/portfolio-actions.ts:65`, `portfolio-form.tsx` | **مفتوح — مؤكد في الكود اليوم** |
| **P3 (منخفض)** | **نصوص/واجهات طفيفة غير متسقة:** `{admin.role.toUpperCase()}` بالإنجليزية الخام في `admin-header.tsx:66`؛ نص `tServ("publicEmptyDesc")` عند غياب `serviceId` في `customer/requests/new/page.tsx:102`؛ توليد معرّف وهمي `audit-${Date.now()}` في مسار fallback بـ `user-management-actions.ts:1000`؛ وغياب `SkipToContentLink` في `AuthShell`. | المواقع المذكورة أعلاه | **مفتوح — مؤكد في الكود اليوم** |
| **P3 (دين كود)** | **كود ميت ومكرر متبقٍ:** 3 مكونات مراجعات غير مستخدمة (`review-card`, `review-list`, `review-summary`), نسخة ثانية مكررة من `src/components/shared/language-switcher.tsx`, مجلدات فارغة (`favorites`, `locations`, `moderation`, `(admin)`), و4 وحدات إدارة معطّلة بـ `isComingSoon: true`. | `src/features/reviews/components/`, `src/components/shared/`, `src/features/admin/constants.ts` | **مفتوح — تنظيف لاحق** |

### 12.2 تضارب الوثائق القديمة في المستودع مع الشيفرة الحالية (Doc-vs-Code Drift) `[مؤكد من الكود]`
يجب على أي أداة تدقيق خارجية عدم الاعتماد الأعمى على الوثائق الأقدم في المستودع، للأسباب المؤكدة التالية:
- **`docs/PRODUCTION_CHECKLIST.md` (قديم منذ T-029):** يدّعي وجود 14 جدولاً فقط (الفعلي 20)، و4 حاويات تخزين فقط (الفعلي 5 مع `payment-receipts`)، ويزعم أن `SUPABASE_SERVICE_ROLE_KEY` غير مستخدمة في `src/` (بينما تُستخدم الآن في 5 ملفات خادم)، ويشير إلى ملفات محذوفة (`024_admin_roles.sql`, `025_user_account_status.sql`, `supabase/full_setup.sql`)، وإلى `58/58` مساراً (الفعلي `65/65`).
- **`DALILAK_PROJECT_AUDIT.md` (مؤرّخ `2026-11-28` عند Commit `29b566b`):** أُعدّ قبل مهام T-061 وT-064 وT-065 وT-066 وT-067 وإعادة تصميم «كيف يعمل دليلك» وT-071؛ ولذا يذكر أن `/admin/settings` مفقودة (بينما صارت منفّذة في T-066) وأن مفاتيح الترجمة `2,181` (بينما صارت `2,390`).
- **`DALILAK_PERFORMANCE_AUDIT.md` (T-060):** يوثّق أرقام ما قبل تحسينات T-061 (`393 KB` gzip للرئيسية)، بينما حجم الحزمة المقاس حالياً في البناء انخفض إلى `203 kB` First Load JS.

---

## 13. النشر والبيئات والإعدادات (Deployment, Environments & Configuration)

### 13.1 ملفات التهيئة الأساسية `[مؤكد من الكود]`
- **`next.config.ts`:** يدمج `createNextIntlPlugin("./src/lib/i18n/request.ts")`، يضبط `poweredByHeader: false`، يفعّل `experimental.serverActions.bodySizeLimit: "6mb"`، يضبط `images` (`formats: ["image/avif", "image/webp"]` + `remotePatterns` لنطاق مشروع Supabase)، ويحقن ترويسات الأمان على `/(.*)`.
- **`tsconfig.json`:** `target: ES2017`, `moduleResolution: bundler`, `strict: true`, `noUncheckedIndexedAccess: true`, `noImplicitOverride: true`, مسار `@/* -> ./src/*`.
- **`postcss.config.mjs`:** مكوّن إضافي واحد `"@tailwindcss/postcss"`.
- **`eslint.config.mjs`:** قواعد `next/core-web-vitals`, `next/typescript` + قواعد `no-restricted-imports` لفرض المعمارية الطبقية.
- **`playwright.config.ts`:** `baseURL` افتراضي `http://localhost:3000` (قابل للتجاوز عبر `PLAYWRIGHT_BASE_URL`)، مشروعا `desktop-chromium` و`mobile-chromium`.
- **`vercel.json`:** **غير موجود حالياً في المستودع** (النشر يتم بإعدادات Vercel الافتراضية لـ Next.js، ولم يُضَف جدول Cron بعد).

### 13.2 جدول متغيرات البيئة المطلوبة والاختيارية (الأسماء والأغراض فقط — صفر قيم!) `[مؤكد من الكود]`

| المتغير | النطاق | الإلزامية | الغرض التقني | الحالة في `.env.local` المحلي (Boolean فقط) |
| :--- | :---: | :---: | :--- | :---: |
| `NEXT_PUBLIC_SITE_URL` | عام + خادم | إلزامي | الرابط الأساسي للمنصة (`metadataBase`, روابط SEO, `og:image`, مرجع المصادقة) | `SET` |
| `NEXT_PUBLIC_SUPABASE_URL` | عام + خادم | إلزامي | رابط مشروع Supabase + توليد `remotePatterns` للصور | `SET` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | عام + خادم | إلزامي | مفتاح Supabase العام المقيد بـ RLS | `SET` |
| `SUPABASE_SERVICE_ROLE_KEY` | **خادم فقط** | إلزامي لـ OTP/إدارة/Cron | مفتاح الإدارة الخادمي لـ OTP وتأكيد الحسابات وإبطال الجلسات والإشعارات والـ Cron (`env.ts` يمنع `NEXT_PUBLIC_`) | `SET` |
| `OTP_HASH_SECRET` | **خادم فقط** | **إلزامي بالإنتاج (`>=16` حرفاً)** | مفتاح HMAC-SHA256 لرموز OTP (يرمي خطأ في `NODE_ENV=production` إن غاب) | `SET` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM_EMAIL`, `SMTP_FROM_NAME` | **خادم فقط** | إلزامي (أو Resend) | ناقل SMTP الأساسي لإرسال رسائل OTP الـ 4 أرقام عبر `nodemailer` | `SET` (كافة الـ 7) |
| `RESEND_API_KEY`, `OTP_EMAIL_FROM` | **خادم فقط** | بديل لـ SMTP | ناقل احتياطي عبر Resend HTTP API في حال عدم ضبط SMTP | غير مضبوط (مكتفٍ بـ SMTP) |
| `CRON_SECRET` | **خادم فقط** | إلزامي لتشغيل Cron T-066 | رمز Bearer مصادَق بمقارنة ثابتة الزمن لنقطة `/api/cron/cancel-expired-requests` | غير مضبوط بعد |
| `E2E_CUSTOMER_EMAIL/PASSWORD`, `E2E_PROVIDER_*`, `E2E_ADMIN_*`, `E2E_SERVICE_ID`, `E2E_ALLOW_WRITES`, `PLAYWRIGHT_BASE_URL`, `PLAYWRIGHT_CHANNEL` | اختبار محلي فقط | اختيارية للاختبار | تشغيل اختبارات Playwright المصادَقة والكتابية (يُمنع وضعها في Vercel Production) | غير مضبوطة في `.env.local` |

### 13.3 الخدمات الخارجية ومتطلبات التشغيل المحلي
- **الخدمات الخارجية المعتمدة:** Supabase (PostgreSQL + Auth + Storage + RPCs)، Vercel (استضافة Next.js SSR/Edge Middleware)، خادم بريد SMTP (أو Resend API كبديل) لإرسال رموز OTP.
- **متطلبات التطوير المحلي:** Node.js (`v24.x` موثق محلياً) + `npm install` + تعبئة `.env.local` (وفق `.env.example`) + ربط مشروع Supabase مطبَّق عليه الهجرات الـ 27 بالترتيب + `npm run dev`.

---

## 14. خريطة التبعيات ونطاق التأثير (Dependency & Blast-Radius Map)

### 14.1 تدفق الطلبات والتبعيات عبر الطبقات

```text
[Browser / Client]
   │  (HTTP Request: /ar/... أو /en/... أو /api/...)
   ▼
[src/middleware.ts]
   ├── 1. next-intl (Locale routing & redirection)
   ├── 2. src/lib/supabase/middleware.ts (getUser() + Fail-Closed is_active/suspended check)
   └── 3. src/proxy.ts (فحص مزدوج لـ /admin/*: profiles.role / admin_roles)
   │
   ▼
[src/app/[locale]/layout.tsx] ──► ThemeProvider + ClientErrorObserver + ScopedIntlProvider + Fonts
   │
   ├──► [Pages (37 page.tsx — RSC)] ──► Queries (React.cache / unstable_cache + Public/Server Supabase Client)
   │        └──► [UI & Feature Components (165 .tsx: 57 Shared + 108 Feature)]
   │                 ├──► Server Actions (18 ملفاً / 78 دالة بـ "use server")
   │                 └──► Route Handlers: /api/search | /[locale]/auth/callback | /api/cron/cancel-expired-requests
   │
   ▼
[External & Data Layer]
   ├──► Supabase PostgreSQL (20 Tables + RLS + 39 Triggers + RPCs + 2 Views + app_private)
   ├──► Supabase Auth (JWT + SSR Cookies + Admin API لـ OTP وتعليق الجلسات)
   ├──► Supabase Storage (3 حاويات عامة + 2 خاصتان مع Signed URLs)
   └──► Email Transport (Nodemailer SMTP أو Resend HTTP لرموز OTP)
```

### 14.2 جرد مكونات الواجهة وأفعال الخادم (Summary Inventory) `[مؤكد من الكود]`
- **إجمالي مكونات الواجهة (`.tsx` خارج `src/app/`): `165` مكوناً:**
  - **57 مكوناً مشتركاً (`src/components/`):** `19` في `ui/`، `23` في `shared/`، `8` في `layout/` و`layouts/`، `7` في `navigation/`.
  - **108 مكونات ميزات (`src/features/`):** `providers` (13)، `requests` (12)، `admin` (11)، `home` (9)، `search` (9)، `services` (8)، `authentication` (7)، `categories` (7)، `notifications` (6)، `provider-dashboard` (6)، `customer-dashboard` (5)، `portfolio` (4)، `reviews` (4)، `users` (4)، `payments` (3).
- **إجمالي أفعال الخادم (`"use server"`): `18` ملفاً تُصدّر `78` دالة Server Action:**
  - `admin/categories/actions/category-actions.ts` (10) | `authentication/actions.ts` (7) | `providers/actions.ts` (7) | `requests/actions/request-actions.ts` (7) | `requests/actions/request-status-actions.ts` (7) | `payments/actions/payment-receipt-actions.ts` (5) | `reviews/actions/review-actions.ts` (5) | `notifications/actions/notification-actions.ts` (4) | `payments/actions/payment-method-actions.ts` (4) | `portfolio/actions/portfolio-actions.ts` (4) | `services/actions.ts` (4) | `admin/users/actions/user-management-actions.ts` (3) | `users/actions.ts` (3) | `admin/actions/admin-actions.ts` (2) | `admin/settings/actions/settings-actions.ts` (2) | `home/actions/home-actions.ts` (2) | `customer-dashboard/actions/dashboard-actions.ts` (1) | `provider-dashboard/actions/dashboard-actions.ts` (1).

### 14.3 مصفوفة نطاق التأثير للمحاور المركزية (Blast-Radius Matrix)

| المحور / الملف | المعتمدون عليه مباشرةً | أثر أي خلل أو تعديل خاطئ (Blast Radius) |
| :--- | :--- | :--- |
| **`src/middleware.ts` + `lib/supabase/middleware.ts` + `proxy.ts`** | **100% من مسارات التطبيق** | تعطل التوجيه اللغوي، أو حلقات Redirect لانهائية، أو تجاوز حماية المسارات المحمية والإدارية، أو طرد جميع المستخدمين عند خطأ استعلام `profiles`. |
| **`src/lib/env.ts`** | كافة عملاء Supabase، البريد، Cron، والـ Metadata | انهيار فوري على مستوى الخادم إذا غاب `OTP_HASH_SECRET` أو `SUPABASE_*` أو عُرّف سر ببادئة `NEXT_PUBLIC_`. |
| **`src/features/authentication/queries.ts`** | كل الصفحات المحمية وأغلب الـ 78 Server Actions | كسر التحقق من الجلسة أو السماح لحساب موقوف بتنفيذ عمليات كتابية أو كسر `React.cache()`. |
| **`src/app/[locale]/layout.tsx` + `lib/i18n/messages.ts`** | جميع الـ 37 صفحة المترجمة | كسر الترجمة في العميل (`MISSING_MESSAGE`)، وميض الثيم (FOUC)، تعطل مراقب أخطاء العميل، أو تضخم فوري في حزمة JS لكل الصفحات. |
| **`src/lib/cache/public-cache.ts` + `lib/supabase/server.ts`** | الرئيسية، التصنيفات، الخدمات، مقدمي الخدمات، البحث | خطر كارثي إذا أُدخل عميل يحمل كوكيز داخل `unstable_cache` (تسرب بيانات جلسة بين المستخدمين)، أو بقاء بيانات قديمة إذا نُسي إبطال الوسم عند التعديل. |
| **`src/types/database.ts`** | جميع الاستعلامات والـ RPCs والأفعال | انحراف الأنواع عن المخطط الفعلي في Supabase يسبب أخطاء وقت التشغيل (`PGRST202` / عمود غير موجود) رغم نجاح `tsc`. |
| **`src/lib/errors/*` + `RouteErrorBoundary` + `ComponentErrorBoundary`** | كل حدود الأخطاء الـ 13 وأقسام الرئيسية و`safeFetch` | تعطل واجهة الاستعادة عند أخطاء الإنتاج أو تسريب تفاصيل تقنية غير معقّمة. |
| **`src/lib/form-validation.ts` + `messages/{ar,en}.json`** | كافة النماذج في المصادقة والملف والخدمات والطلبات والدفع والإدارة | كسر التركيز التلقائي أو اختلال تطابق مفاتيح الترجمة بين العربية والإنجليزية. |

---

## 15. الشفافية المعرفية وحدود التحليل (Epistemic Transparency & Limitations)

لضمان أعلى موثوقية لأداة المراجعة الهندسية والأمنية المستقبِلة لهذه الوثيقة، نوضّح الحدود الصريحة لما تم التحقق منه وما لم يتم:

### 15.1 ما تم فحصه والتحقق منه مباشرةً `[مؤكد من الكود]`
- قراءة وفحص الشيفرة المصدرية، ملفات التهيئة (`package.json`, `next.config.ts`, `tsconfig.json`, `eslint.config.mjs`, `postcss.config.mjs`, `playwright.config.ts`, `.env.example`)، كافة مسارات `src/app/` (37 صفحة + 3 API/Callback + 9 Layouts + 13 Error + 10 Loading)، وكافة المكونات الـ 165 وأفعال الخادم الـ 78.
- تحليل جميع ملفات الهجرات الـ 27 في `supabase/migrations/` (الجداول الـ 20، التعدادات، المناظير، الحاويات الـ 5، الفهارس الـ 91، المشغلات الـ 39، الدوال، وسياسات RLS).
- التحقق الآلي من تطابق ملفَي الترجمة (`2,390 / 2,390` مفتاحاً)، وخلو الملفات المتتبّعة في المستودع من الأسرار المسربة (`0` تطابقات)، وخلو `src/` من `TODO`/`FIXME`/`HACK` (`0`)، وحالة Git الفعلية (`HEAD = 031ee06` + `59` ملف T-071 غير مثبت محلياً).
- نتائج بوابة الجودة المحلية (`npm run verify`: `typecheck`, `lint`, `build 65/65` وأحجام حزم First Load JS) ونتائج اختبارات Playwright العامة (`59 passed, 0 failed`) وفحوص T-071 المحلية بتاريخ `2026-11-29`.

### 15.2 ما لم يُفحص حياً ولا يمكن الجزم بحالته التشغيلية الآن `[غير مفحوص حياً]`
1. **قاعدة بيانات Supabase الحية:** لم يتم تنفيذ أي استعلام SQL مباشر ضد المشروع الحي في هذه الجلسة؛ لذا فإن حالة تطبيق الهجرات `034` و`035` و`036` حياً، وأعداد الصفوف الحالية، وتكوينات Supabase Auth Dashboard الفعلية (Site URL، Redirect URLs، إعدادات SMTP الحية) **غير مُتحقق منها مباشرةً اليوم**.
2. **لوحة تحكم Vercel وبيئة الإنتاج الحية (`https://dalilak-ye.vercel.app`):** لم تُفحص سجلات أخطاء التشغيل (Runtime Logs)، ولا متغيرات البيئة المضبوطة فعلياً على Vercel Production، ولا السبب الجذري الحي لرسالة `Application error` الأخيرة في متصفح الإنتاج (إذ يتطلب ذلك Console/Stack Trace من المتصفح الحي أو Vercel Logs).
3. **أداء الإنتاج الحي بعد التحسينات (Core Web Vitals):** لم تُجرَ قياسات Lighthouse/CrUX حية بعد نشر T-061/T-067/T-071.
4. **اختبارات التدفقات المصادَقة والكتابية (Authenticated Write E2E) و`npm audit` الحي:** لم تُشغّل اختبارات الكتابة على بيئة Staging (`E2E_ALLOW_WRITES=1`)، ولم يُعَد تشغيل `npm audit` المباشر ضد سجل npm في هذه الجلسة.
5. **بيانات المستخدمين الحقيقية وصناديق البريد:** لم يُطّلع على أي بيانات شخصية (PII) أو إيصالات فعلية أو رسائل بريد واردة.

### 15.3 توصيات أولوية فورية لما بعد هذه الوثيقة (للمراجع والمالك)
1. **مراجعة ودفع منظومة T-071 (59 ملفاً محلياً)** ثم إعادة فحص سبب خطأ العميل الحي على `dalilak-ye.vercel.app` بالاستفادة من معرّفات الخطأ (`DLK-...`) وConsole/Vercel Logs.
2. **إصلاح خلل P0 في `workspace/page.tsx:63-68`** (قصر التحويل على `is_published === true` أو السماح باستكمال المسودة في معالج التفعيل).
3. **التحقق الحي من تطبيق الهجرات `034` و`035` و`036`** على Supabase الإنتاجي، وضبط `CRON_SECRET` وجدول Cron عند اعتماد تفعيل الإلغاء التلقائي.
4. **معالجة أولويات التحصين السيبراني الأربع:** إضافة Nonce `CSP`، وضع سقف لطول مصفوفات `search_marketplace` + Rate Limit موزع (Redis/Upstash)، تخفيف تعداد الحسابات في Auth/OTP و`is_account_active(uuid)`، وإضافة فحص `admin_roles` داخل `verifyRequestPaymentParticipant`.
5. **تحديث الوثائق القديمة (`docs/PRODUCTION_CHECKLIST.md`)** وإضافة بيئة Staging لتشغيل اختبارات Playwright الكتابية الكاملة (`E2E_ALLOW_WRITES=1`) وإطار اختبارات وحدة (`Vitest`).
