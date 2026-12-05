# الوثيقة الهندسية والتقنية الشاملة لمشروع «دليلك» (Dalilak)

> **ملف الوثيقة:** `DALILAK_COMPLETE_PROJECT_DOSSIER.md`
> **تاريخ التحديث الشامل:** `2026-12-05` *(محدّث ليشمل حزم الثقة والمعاملات `WP01`–`WP06` (الهجرات `053`–`058`)، وإعادة هندسة الذكاء الاصطناعي الحقيقي `v4.0.0` بالبث الحي Streaming (الهجرة `059`)، والتدقيق الأمني وتكامل النظام المستقل `WP07` وهجرة التحصين التراكمية `060` — مُحقّقة بالكامل عبر `375/375` اختبار وحدة، و`51/51` هجرة و`21/21` مجموعة تحقق شاملة للخطوات الـ 34 على PostgreSQL 19.0 حقيقية معزولة، وبناء إنتاج نظيف (`101/101` صفحة ثابتة)، و`167/167` فحص تجاوب عبر العروض الـ 9 (`320px`–`1440px`) وأمن HTTP حي، و`5,121/5,121` تطابق ترجمات AR/EN؛ الهجرة `060` وتعديلات `WP07` جاهزة للنشر بانتظار التفويض الصريح للمالك)*
> **الجهة المستفيدة:** مراجعة برمجية وهندسية وأمنية شاملة (مستقلة بالكامل عن أي سياق محادثة سابقة)
> **نطاق الفحص:** فحص قراءة فقط (Read-Only) للشيفرة المصدرية، ملفات التهيئة، الهجرات SQL، الترجمات، الاختبارات، ومخرجات البناء المحلية داخل مستودع العمل (`npm run typecheck`, `npm run lint`, `npm run test:unit`, `npm run build`). **لم يتم تعديل أي شيفرة مصدرية أو إعدادات أو قاعدة بيانات؛ اقتصر التعديل على تحديث ملف هذه الوثيقة فقط.**
> **سياسة الأسرار:** خالية تماماً من أي مفاتيح API أو كلمات مرور أو رموز جلسات أو بيانات مستخدمين حقيقية.

---

## منهجية التصنيف والشفافية المعرفية المستخدمة في هذه الوثيقة

لضمان أعلى دقة لأدوات التدقيق الهندسي والأمني الخارجية، تميّز هذه الوثيقة بصراحة بين أربعة مستويات من التحقق:

| الرمز / التصنيف | المعنى الدقيق |
| :--- | :--- |
| **`[مؤكد من الكود]`** | حقيقة مستخرجة مباشرةً من ملفات المستودع الحالية بتاريخ `2026-12-02` أو من مخرجات أوامر التحقق المحلية المنفَّذة اليوم (`typecheck`, `lint`, `test:unit`, `build`). |
| **`[مُستنتج تحليلياً]`** | ملاحظة هندسية أو أمنية أو أدائية مستخلصة من تحليل الشيفرة والمعمارية دون قياس مباشر على خادم الإنتاج الحي. |
| **`[مرجع تاريخي سابق]`** | رقم أو ملاحظة وردت في تقارير تدقيق أو اختبار أقدم داخل المستودع (`DALILAK_PROJECT_AUDIT.md`, `DALILAK_PERFORMANCE_AUDIT.md`, `DALILAK_MOBILE_FIRST_UX_AUDIT.md`, `DALILAK_ADMIN_PANEL_AUDIT.md`, أو تقارير الذكاء الاصطناعي الأربعة المؤرخة `2026-12-02`) مع توضيح ما تغيّر بعدها. |
| **`[غير مفحوص حياً]`** | حالة بيئة الإنتاج الحية الآن (قاعدة بيانات Supabase الحية، لوحة Vercel ومتغيراتها وسجلاتها، قياسات Core Web Vitals الحية، وفحص `npm audit` ضد سجل npm الخارجي) التي لم يتم الاتصال بها مباشرةً أثناء إعداد هذا التحديث. |

---

## 1. معلومات المشروع العامة (General Project Information)

### 1.1 الهوية والغرض ونطاق العمل
- **اسم المنصة الرسمي:** **دليلك (Dalilak)** (`src/config/site.ts`: `name: "Dalilak"`، فريق التطوير: `سوفت ديفز / SoftDevs`).
- **الاسم التقني للحزمة في `package.json`:** `"dalilak"` الإصدار `"0.1.0"` *(أُعيدت تسميتها من `"masarik"` إلى `"dalilak"` في Commit `95ddacd` بتاريخ `2026-12-01`؛ واسم مجلد العمل الحالي `DALILAK_WEB`)*.
- **المستودع الرسمي (`git remote`):** `https://github.com/MohanadDev1/Dalilak.git`.
- **النطاق المنشور حالياً (Production URL):** `https://dalilak-ye.vercel.app` *(مُستضاف على Vercel؛ حالة النشر الحية ومتغيرات Vercel الإنتاجية لم تُفحص مباشرةً في هذه الجلسة، وآخر Commit مرفوع لـ `origin/main` هو `7c61f34`)*.
- **الوصف والهدف الأساسي:** سوق رقمي محلي ثنائي اللغة (العربية RTL افتراضياً `/ar` والإنجليزية LTR `/en`) للمهارات والخدمات المهنية في اليمن، يربط العملاء بمقدمي الخدمات الموثوقين عبر تصفح وبحث مفهرس، ملفات مهنية بمؤهلات ومعرض أعمال، دورة حياة متكاملة لطلبات الخدمة مع إلغاء تلقائي مجدول، تقييمات مرتبطة بالطلبات المكتملة، تنسيق دفع محلي بالتحويلات اليمنية وإيصالاتها (الكريمي، البنوك اليمنية، شركات الصرافة، الشبكات المحلية) بدون بوابة دفع إلكترونية خارجية، لوحة إدارة شاملة من **13 وحدة تشغيلية بصلاحيات RBAC دقيقة**، و**منظومة ذكاء اصطناعي متكاملة (`v2.0.0`)** تشمل مساعد مقدم الخدمة، ومساعد العميل المحادثي العائم وصفحة `/[locale]/assistant`، ومحرك توصيات هجين من 10 عوامل.
- **العملات والمواقع المستهدفة:** العملة الافتراضية `YER` مع دعم `SAR` و`USD` في تنسيق التحويلات المحلية والذكاء الاصطناعي (`src/features/payments/constants.ts`)؛ والمواقع مضبوطة افتراضياً على اليمن (`country_code = 'YE'`، كتالوج المدن اليمنية في `src/features/users/constants.ts` و`public.locations` مع إدارة كاملة للمواقع من `/admin/locations`).

### 1.2 الفئات المستهدفة وأنواع المستخدمين وصلاحياتهم
تعتمد المنصة مبدأ **الحساب الموحّد (Single Account, Dual Mode)**: كل مستخدم مسجل يمتلك هوية واحدة في `auth.users` ↔ `public.profiles` بصفة عميل افتراضياً، ويمكنه اختيارياً تفعيل ملف مقدم خدمة منفصل (`public.provider_profiles`, علاقة `1:0..1`) دون إنشاء حساب ثانٍ.

| نوع المستخدم | التمثيل في قاعدة البيانات | نطاق الصلاحيات الفعلي `[مؤكد من الكود]` |
| :--- | :--- | :--- |
| **زائر (Guest / `anon`)** | غير مصادق | تصفح الصفحة الرئيسية، التصنيفات النشطة، دليل الخدمات المنشورة، دليل مقدمي الخدمات المنشورين، البحث العام، عرض الملف العام لمقدم الخدمة ومعرض أعماله وتقييماته المرئية ومؤهلاته المعقّمة (`public_qualifications`) وبيانات التواصل التي اختار مقدم الخدمة إظهارها فقط عبر RPC `get_public_provider_contact`، واستخدام **مساعد العميل الذكي** (أيقونة الشات بوت العائمة + `/[locale]/assistant` + `/api/ai/recommendations` بحدود Rate Limit مخصصة للزوار، دون وصول لأدوات مقدم الخدمة). محظور من المسارات المحمية والبيانات الخاصة. |
| **عميل (Customer / `authenticated`, `role = 'user'`)** | `public.profiles` نشط (`is_active = true`, `account_status = 'active'`) | كل صلاحيات الزائر + إدارة ملفه الشخصي وصورته وإعدادات خصوصية التواصل، إنشاء طلبات خدمة، متابعة الطلبات وإلغاء الطلبات المعلقة (`pending`), رفع إيصالات التحويل المالي على الطلبات المقبولة/قيد التنفيذ/المكتملة، كتابة/تعديل/حذف تقييماته للطلبات المكتملة (تقييم واحد لكل طلب)، قراءة وإدارة إشعاراته، استخدام مساعد العميل الذكي بسقف أعلى (`60` رسالة / 10 دقائق)، وتفعيل ملف مقدم خدمة. |
| **مقدم خدمة (Provider)** | `public.profiles` نشط + سجل في `public.provider_profiles` | كل صلاحيات العميل + استكمال معالج التفعيل الموحّد في `/workspace` (مع حفظ المسودات)، إدارة الملف المهني والتخصص والمهارات والتوفر والنشر، رفع وإدارة المؤهلات ومستنداتها الخاصة (`provider-documents`), إدارة الخدمات (`draft` / `published` / `inactive`) وصورها، إدارة معرض الأعمال (`portfolio_items`), إدارة وسائل استقبال الدفع المحلية (`provider_payment_methods`, حتى 12 وسيلة)، قبول/رفض/بدء/إكمال الطلبات الواردة، تحديد شروط الدفع المتفق عليها، مراجعة/تأكيد/رفض إيصالات الدفع، واستخدام **مساعد مقدم الخدمة الذكي (5 أدوات)** لإنشاء مسودة الخدمة وفحص التصنيف وتحسين الوصف وتحسين الملف المهني واقتراح الردود على العملاء. |
| **مشرف (Moderator)** | `public.profiles.role = 'moderator'` | مدعوم في تعداد SQL (`platform_role`) وبعض سياسات RLS للقراءة والمراجعة (المؤهلات، الإيصالات)، دون لوحة تحكم مخصصة منفصلة؛ إذ تُدار صلاحيات فريق الإدارة فعلياً عبر نظام `admin_roles` الثلاثي الرتب. |
| **مدير النظام (`support_admin` / `admin` / `super_admin`)** | صف وحيد نشط في `public.admin_roles` (`UNIQUE (user_id)`) أو توافق عكسي مع `profiles.role = 'admin'` عند غياب صف صريح | دخول `/admin/*` المحمي بـ Middleware/Proxy و`requireAdminUser` و**20 صلاحية دقيقة (`ADMIN_PERMISSIONS`)** مفروضة في الواجهة وServer Actions وSQL (`public.has_admin_permission`, `public.is_super_admin`):<br>• **`support_admin`:** صلاحيات تشغيلية مقيّدة فقط بما مُنح له صراحةً؛ ممنوع من `roles:manage` وتعليق المدراء وترقية نفسه.<br>• **`admin`:** جميع الصلاحيات التشغيلية عبر الوحدات الـ 12 دون `roles:manage` أو إدارة أدوار المدراء.<br>• **`super_admin`:** كامل الصلاحيات + `/admin/roles` (منح/تعديل/تعطيل أدوار الإدارة مع منع تعديل النفس ومنع تعطيل آخر `super_admin` نشط). |

### 1.3 خريطة الميزات الفعلية حسب الحالة الراهنة `[مؤكد من الكود]`

| التصنيف | الميزات والمكونات الفعلية |
| :--- | :--- |
| **1. منفّذة بالكامل (Implemented)** | • **المصادقة وOTP:** تسجيل الدخول، إنشاء الحساب، استعادة وتعيين كلمة المرور (مع تحقق مسبق خادمي من الجلسة في `/reset-password`)، OTP من 4 أرقام مشفّر بـ HMAC-SHA256 ومخزن في `email_otp_challenges`، إرسال عبر SMTP أو Resend (بمهلة 10 ثوانٍ وتنقيح أخطاء)، حماية من تعداد الحسابات في استعادة كلمة المرور وإعادة الإرسال، قفل Origin موثوق في `auth/callback`، وتحديد معدل مبني على IP.<br>• **الحساب الموحّد والملف الشخصي:** إدارة الحساب والصورة وإعدادات الخصوصية مع إعادة تعيين `location_id: null` عند مسح المدينة.<br>• **معالج التفعيل والملف المهني:** معالج `/workspace` من 5 خطوات يحفظ المسودات (`is_published = false`) ويسمح باستكمالها دون طرد (إصلاح `BUG-01`)، إدارة المؤهلات ومستنداتها الخاصة (`provider-documents`)، ومعرض الأعمال (`portfolio_items`).<br>• **إدارة الخدمات والاكتشاف والبحث:** CRUD كامل للخدمات (4 نماذج تسعير بينها عرض صحيح لـ `custom_quote`)، صفحة `/categories/[slug]` تعرض الخدمات ومقدمي الخدمات معاً، دليل `/providers` بتقييمات حقيقية مجمّعة وترقيم سليم، وبحث `search_marketplace` محصّن ضد DoS (الهجرة `037`).<br>• **دورة حياة الطلبات والإلغاء التلقائي (T-065 + T-066 + P-06):** تجربة جوال أولاً محسّنة، إحصائيات دقيقة غير مقصوصة، سجل تغييرات Append-Only، إشعارات ثنائية اللغة تحترم `preferred_locale` (الهجرة `037`)، وجدولة Cron يومية (`0 3 * * *`) في `vercel.json` لنقطة `/api/cron/cancel-expired-requests` مع معاينة Dry-Run وتشغيل يدوي إداري.<br>• **الدفع بالتحويلات المحلية والإيصالات (T-050 + P-06 + WP-08):** إدارة وسائل الاستلام، شروط الدفع، رفع الإيصالات بفحص Magic Bytes وتخزين خاص بـ UUID ومعاينة Signed URL لمدة 5 دقائق، مراجعة حصرية لمقدم الخدمة، سجل تدقيق غير قابل للتعديل، وتغطية صلاحيات `admin_roles` (`payments:read`).<br>• **لوحة الإدارة الشاملة — 13 وحدة مكتملة (WP-01 إلى WP-10):** النظرة العامة الحية (`AdminOverview` + عدادات المهام + بحث سريع `AdminQuickSearch`)، إدارة المستخدمين المتقدمة، إدارة أدوار وصلاحيات الإدارة (`/admin/roles`)، التصنيفات والفرعيات الذرية، إدارة المواقع الجغرافية (`/admin/locations`)، توثيق مقدمي الخدمات ومراجعة المؤهلات (`/admin/providers` و`/[id]`)، إدارة الخدمات (`/admin/services`)، إدارة الطلبات والتدخل الإداري القسري (`/admin/requests` و`/[id]`)، مراقبة المدفوعات والإيصالات (`/admin/payments` و`/[id]`)، إدارة وإشراف التقييمات (`/admin/reviews`)، الإعلانات الجماعية (`/admin/announcements`)، مركز سجلات التدقيق الموحد (`/admin/audit-logs`)، وإعدادات المنصة الموسّعة مع شريط الإعلان العام ووضع الصيانة (`PlatformOperationsGuard`).<br>• **منظومة الذكاء الاصطناعي المتكاملة (AI-01 إلى AI-05 + v2.0.0):** البنية الخادمية الآمنة (`src/lib/ai/*`)، مساعد مقدم الخدمة المدمج في 4 واجهات (5 نقاط API)، مساعد العميل المحادثي متعدد المجالات العائم وفي `/[locale]/assistant` بالتعليمات المركزية `v2.0.0` و10 نوايا و7 أدوات خلفية للقراءة فقط وعزل سياق صارم وصفر تخزين محادثات في Postgres، ومحرك توصيات هجين من 10 عوامل (`get_recommendation_signals` + تقييم بايزي).<br>• **معالجة الأخطاء والمراقبة والأمان والجودة:** منظومة T-071 الكاملة (13 حد خطأ + `ClientErrorObserver` + `safeFetch`)، تكامل Sentry المنقّح للخصوصية (`@sentry/nextjs` + `src/instrumentation.ts`)، ترويسة Nonce CSP ديناميكية في Middleware، محدد معدل موزع (Upstash Redis + Memory Fallback)، واجهات جوال أولاً (`0` عناصر `<select>` خام)، تطابق ترجمات 100% (`3,966` مفتاحاً)، `208` اختبار وحدة + `146` اختبار Playwright E2E + مسار GitHub Actions CI. |
| **2. منفّذة جزئياً أو تعتمد على تهيئة بيئة الإنتاج (Environment / Operational Dependent)** | • **تفعيل المكونات السحابية على بيئة Vercel Production الحية:** الكود جاهز بالكامل، لكن تفعيل النموذج اللغوي السحابي (`AI_API_KEY`)، ومراقبة Sentry (`NEXT_PUBLIC_SENTRY_DSN` / `SENTRY_AUTH_TOKEN`)، والتحديد الموزع عبر Upstash Redis (`UPSTASH_REDIS_REST_URL` / `TOKEN`)، وتشغيل Cron (`CRON_SECRET`) على `https://dalilak-ye.vercel.app` يعتمد على ضبط متغيرات البيئة في لوحة Vercel وتطبيق الهجرات حتى `048` حياً `[غير مفحوص حياً]`.<br>• **حفظ سجل محادثات العميل الذكية على الخادم:** نقاط `/api/ai/customer/conversations` و`/[id]` موجودة كواجهة متوافقة وتعيد قائمة فارغة عمداً لأن تخزين نصوص المحادثات في Postgres مُعطّل قصداً حفاظاً على حصة Supabase Free Plan (تُدار الجلسة والحالة خفيفاً في العميل). |
| **3. مخطط لها وغير منفّذة (Planned / Out of Current Scope)** | • **نظام محادثة فورية مباشرة بين العميل ومقدم الخدمة (Real-time Chat)** أو بوابات دفع إلكترونية مدمجة (خارج نطاق النسخة الحالية لصالح التحويل المحلي والتواصل المباشر بعد قبول الطلب).<br>• **المفضلة (Favorites) ولوحة مشرف منفصلة (Moderator-only Console):** تم تنظيف المجلدات الفارغة السابقة (`favorites/`, `locations/`, `moderation/`) في Commit `95ddacd`؛ وإدارة المواقع أصبحت وحدة مكتملة داخل `/admin/locations`.<br>• **بيئة Staging معزولة لتشغيل اختبارات Playwright الكتابية (`E2E_ALLOW_WRITES=1`)** تلقائياً ضمن CI. |
| **4. معطّلة أو بها خلل/ملاحظة سلوكية معروفة (Known Minor Issues)** | • **لا توجد أعطال P0 أو P1 مفتوحة في الشيفرة المحلية** (أُغلق خلل `/workspace` P0، و`custom_quote`، وإحصائيات الـ 50 طلباً، و`location_id`، و`admin_roles` في المدفوعات، وثغرات RBAC والـ RPCs).<br>• **ملاحظة تنسيق طفيفة في `v2.0.0` AI (`ORCH-08`):** عند تلخيص مخرجات أداة `get_platform_help` عبر `openai/gpt-4o-mini` قد يحوّل النموذج المسار النسبي `/ar/services` أحياناً إلى رابط كامل افتراضي (`https://www.dalilak.com/ar/services`) *(موثقة في `DALILAK_AI_SYSTEM_INSTRUCTIONS_REPORT.md` لمعالجتها في `v2.0.1`)*.<br>• **بيانات كتالوج تجريبية على القاعدة الحية (خارج الكود):** وُثّقت خدمتان مصنّفتان تحت تصنيف أب غير مطابق في قاعدة البيانات الحية (`DALILAK_AI_ASSISTANT_REBUILD_REPORT.md`) — يعالجهما محرك الذكاء الاصطناعي حالياً، ويُفضَّل تصحيح تصنيفهما عبر `/admin/services`. |

### 1.4 حالة المستودع وبيئات النشر والـ Git `[مؤكد من الكود]`
- **الفرع النشط:** `main` (متزامن بالكامل مع `origin/main`، إجمالي **24 Commit**، شجرة العمل نظيفة تماماً قبل تحديث هذه الوثيقة).
- **آخر Commit مسجّل (`HEAD`):** `7c61f34` بتاريخ `2026-12-02` (`feat(ai): implement v2.0.0 Master System Instructions, 7 backend AI tools, and full intent orchestration`).
- **تسلسل جميع الـ Commits المنفَّذة منذ الإصدار السابق للوثيقة (`031ee06` في `2026-11-29` ← `7c61f34` في `2026-12-02` — 15 Commit):**
  1. `7c61f34` (`2026-12-02`) — تنفيذ التعليمات المركزية `v2.0.0` للمساعد الذكي، 7 أدوات خلفية للقراءة فقط، وتنسيق النوايا العشر.
  2. `df3a3b6` (`2026-12-02`) — إصلاح 11 خللاً عملياً من اختبارات QA للذكاء الاصطناعي وتقليص زمن البحث `30.2%` مع تقارير QA كاملة.
  3. `969f5a5` (`2026-12-02`) — إعادة بناء المساعد الذكي متعدد المجالات بفصل 6 خدمات، كشف النوايا، عزل السياق، وتشديد صلة البحث.
  4. `230f509` (`2026-12-02`) — تنفيذ منظومة الذكاء الاصطناعي (مساعد مقدم الخدمة، الشات بوت العائم + `/assistant`، التوصيات الهجينة، الهجرة `048`).
  5. `ad03109` (`2026-12-01`) — إتمام إعادة بناء وتوسعة لوحة الإدارة الكاملة (`WP-01` إلى `WP-10`) والهجرات `038`–`047`.
  6. `95ddacd` (`2026-12-01`) — توحيد آخر القوائم المنسدلة في المدفوعات، إعادة تسمية الحزمة إلى `dalilak`، وإزالة المجلدات الفارغة.
  7. `849cffc` (`2026-12-01`) — إضافة GitHub Actions CI، اختبارات الوحدة بـ Node، اختبارات E2E للمدفوعات، إزالة `supabase: any`، وتحديث قائمة الجاهزية (`P-08`).
  8. `724907e` (`2026-12-01`) — جداول الإدارة المتوافقة مع الجوال، توحيد القوائم المنسدلة، `SkipToContentLink` في `AuthShell`، وتباين WCAG AA (`P-07`).
  9. `dc31825` (`2026-12-01`) — تحسين تجربة الجوال أولاً لرحلة طلب الخدمة وتنسيق الدفع المحلي (`P-06`).
  10. `321d4d2` (`2026-12-01`) — إزالة تكرار Auth في Middleware الإدارة، بث إشعارات الرئيسية، خفض حزم JS للبحث والإدارة، وتجميع عدادات التصنيفات في SQL (`P-05`).
  11. `104636e` (`2026-12-01`) — إصلاح دقة إحصائيات الطلبات، تسعير `custom_quote`، بيانات الاكتشاف في `/categories/[slug]` و`/providers`، وترجمات متبقية (`P-04`).
  12. `775b211` (`2026-11-30`) — إضافة Nonce CSP ديناميكي، محدد معدل موزع (Upstash/Memory)، تخفيف تعداد الحسابات، وتحصين `auth/callback` والمدفوعات (`P-03`).
  13. `df839ac` (`2026-11-30`) — تحصين دوال `search_marketplace` و`is_account_active` وتدويل مشغّلات الإشعارات (`P-02`, الهجرة `037`).
  14. `ee7549c` (`2026-11-30`) — إصلاح خلل P0 (`BUG-01`): إبقاء مسودات مقدم الخدمة غير المنشورة داخل معالج `/workspace`.
  15. `6d4036b` (`2026-11-29`) — تثبيت منظومة معالجة أخطاء الواجهة الأمامية (`T-071`) وتكامل مراقبة Sentry المنقّحة للخصوصية.
- **البيئات:** بيئة تطوير محلية (`localhost:3000` متصلة بـ Supabase وSMTP وSentry وOpenRouter عبر `.env.local`) وبيئة إنتاج منشورة على Vercel (`https://dalilak-ye.vercel.app`) مع CI آلي على GitHub Actions. لا توجد بيئة Staging منفصلة موثقة في المستودع حالياً.

---

## 2. المعمارية التقنية والتقنيات المستخدمة (Technical Architecture & Stack)

### 2.1 النمط المعماري العام
يعتمد المشروع على معمارية **Full-Stack Monolith باستخدام Next.js 15 App Router** مع فصل طبقي صارم على مستوى الميزات (**Feature-Sliced / Feature-First Architecture**) ومراقب آلياً بقواعد `eslint.config.mjs` (`no-restricted-imports`):
- **بوابة الطلبات (Edge Middleware & Security Layer):** `src/middleware.ts` → توليد Nonce CSP فريد لكل طلب → `next-intl` → `updateSessionAndEnforceAuth` (تحقق JWT خادمي + Fail-Closed للحسابات الموقوفة) → `handleAdminProxy` (مع إعادة استخدام سياق الجلسة الموحّد دون استعلامات مكررة).
- **واجهة العرض (Presentation / Routing):** `src/app/[locale]/*` (Server Components افتراضياً لجلب البيانات والتحقق من الجلسة، مع Client Components للتفاعل والنماذج والشات بوت العائم).
- **طبقة الميزات (Domain Features):** `src/features/<domain>/*` (**16 مجلد ميزة نشطة**) تضم الاستعلامات (`queries.ts`)، أفعال الخادم (`actions.ts`)، مخططات التحقق (`schemas.ts`)، المكونات، ومنطق الأعمال المعزول.
- **الطبقة الخلفية (Backend):** مزيج من **Next.js Server Actions (`129` دالة عبر `28` ملفاً)** + **`12` Route Handlers** (`/[locale]/auth/callback`, `/api/search`, `/api/cron/cancel-expired-requests`, و`9` نقاط `/api/ai/*`) + **PostgreSQL/Supabase RPCs & Triggers & RLS** + **Next.js Instrumentation Hook (`src/instrumentation.ts`)**.
- **قيود الاستيراد المعمارية المفروضة في `eslint.config.mjs`:**
  - يُمنع على الطبقات المشتركة (`src/components/*`, `src/lib/*`, `src/hooks/*`, `src/types/*`, `src/config/*`) استيراد أي وحدة من `@/features/*` أو `@/app/*`.
  - يُمنع على `src/features/*` استيراد أي ملف من `@/app/*`.

### 2.2 التقنيات والمكتبات والإصدارات الدقيقة (`package.json`) `[مؤكد من الكود]`

| الطبقة / الوظيفة | الحزمة / التقنية | الإصدار في `package.json` | الملاحظة الهندسية |
| :--- | :--- | :--- | :--- |
| **إطار العمل** | `next` | `15.5.29` | App Router، Server Actions (`bodySizeLimit: "6mb"`), `optimizePackageImports` (11 حزمة)، `poweredByHeader: false`, `instrumentation.ts`, Middleware. |
| **مكتبة الواجهة** | `react` / `react-dom` | `19.1.0` | React Server Components + `React.cache()` لتفادي تكرار الاستعلامات (بما فيها `getCurrentAuthUser` و`resolveCurrentAdminState`). |
| **اللغة والأنواع** | `typescript` | `^5` | وضع صارم: `strict: true`, `noUncheckedIndexedAccess: true`, `noImplicitOverride: true`، مع **`0` استخدامات `supabase: any`**. |
| **حماية الخادم** | `server-only` | `^0.0.1` | يعزل وحدات الخادم الحساسة (`otp-service`, `create-notification`, `auto-cancel`, `rate-limit`, `lib/ai/*`, `features/ai/*`). |
| **التنسيق (Styling)** | `tailwindcss` + `@tailwindcss/postcss` | `^4` / `^4` | Tailwind CSS v4 بمتغيرات CSS دلالية في `src/styles/globals.css`. |
| **أدوات الفئات** | `class-variance-authority`, `clsx`, `tailwind-merge` | `^0.7.1`, `^2.1.1`, `^3.7.0` | بناء مكونات UI متعددة الأنماط بدمج فئات آمن. |
| **مكونات UI الأساسية** | `@radix-ui/react-*` (9 حزم) | `dialog ^1.3.1`, `dropdown-menu ^2.2.1`, `label ^2.1.17`, `radio-group ^1.5.1`, `select ^2.4.1`, `separator ^1.2.0`, `switch ^1.2.1`, `tabs ^1.2.1`, `tooltip ^1.4.1` | أساس `src/components/ui/*` القابلة للوصولية، وتوحيد 100% للقوائم المنسدلة (`0` عناصر `<select>` خام). |
| **الأيقونات** | `lucide-react` | `^1.70.0` | مكتبة الأيقونات الموحّدة (مشمولة بـ `optimizePackageImports`). |
| **النماذج والتحقق** | `react-hook-form` + `@hookform/resolvers` + `zod` | `^7.91.0`, `^7.0.5`, `^3.25.76` | تحقق مزدوج (العميل + الخادم + مخرجات AI JSON) مدعوم بـ `src/lib/form-validation.ts` (T-064). |
| **قاعدة البيانات والمصادقة والتخزين** | `@supabase/supabase-js` + `@supabase/ssr` | `^2.119.0` / `^0.12.7` | عملاء ثلاثة: `createSupabaseServerClient` (كوكيز + RLS)، `createSupabasePublicClient` (خالي الكوكيز لـ `unstable_cache`)، `createSupabaseAdminClient` (`service_role` خادمي حصراً). |
| **الذكاء الاصطناعي (LLM)** | OpenAI-Compatible Chat Completions HTTP Client (`src/lib/ai/client.ts`) | بدون SDK خارجي (Fetch + Zod) | عميل خادمي خفيف متوافق مع **OpenRouter** (`https://openrouter.ai/api/v1` الافتراضي، نموذج `openai/gpt-4o-mini`) وOpenAI وGemini/Claude/Llama، مع Timeout وإعادة محاولة وتدهور مرن. |
| **التدويل (i18n)** | `next-intl` | `^4.14.9` | توجيه `/ar` و`/en` مع `ScopedIntlProvider` وفحص تطابق مفاتيح آلي في CI. |
| **البريد الإلكتروني (OTP)** | `nodemailer` (+ Resend HTTP بمهلة `10s`) | `^10.6.1` | إرسال رموز OTP الـ 4 أرقام عبر SMTP أو Resend (`src/lib/email/otp-mailer.ts`). |
| **تحديد المعدل (Rate Limiting)** | Upstash Redis REST (Lua Script) + Memory Fallback | بدون SDK خارجي (`src/lib/security/rate-limit.ts`) | عداد ذري عبر Upstash REST (`3s` timeout) مع تراجع آمن إلى مخزن ذاكرة محدود (`5,000` مفتاح) عند غياب Redis. |
| **المراقبة وتتبع الأخطاء** | `@sentry/nextjs` + `src/instrumentation.ts` | `^11.20.0` | تكامل عميل وخادم وEdge مع تنقيح خصوصية صارم (`scrubSentryEvent`)، وخامل بصفر أثر شبكي/حزمة عند غياب `NEXT_PUBLIC_SENTRY_DSN`. |
| **الحركة والتمرير** | `motion` + `gsap` + `@gsap/react` + `lenis` | `^14.11.1`, `^3.15.1`, `^2.1.2`, `^1.3.27` | `gsap` و`lenis` مؤجّلان ديناميكياً في الرئيسية فقط، وتراجع استخدام `motion` إلى `12` ملفاً مع دعم `optimizePackageImports`. |
| **الجودة والاختبارات وCI** | `eslint ^9` + `eslint-config-next 15.5.29` + Node 24 `node:test` + `@playwright/test ^1.65.1` | GitHub Actions CI | اختبارات وحدة مدمجة بدون مكتبة اختبار إضافية (`npm run test:unit`: `208` اختباراً)، و`146` اختبار E2E، وCI آلي على كل Push/PR. |

### 2.3 إدارة الحالة والـ Caching
- **إدارة الحالة (State Management):** لا توجد مكتبة حالة عالمية (لا Redux ولا Zustand). الاعتماد على حالة الخادم (RSC + URL SearchParams + Server Actions مع `revalidatePath`/`revalidateTag`) وحالة React المحلية (`useState`/`useRef`/Context خفيف للثيم والتمرير السلس، وحالة محادثة الذكاء الاصطناعي المدارة في العميل دون إثقال Postgres).
- **التخزين المؤقت (Caching):** `unstable_cache` عبر **8 ملفات** (`categories/queries`, `home/actions`, `providers/queries`, `search/queries`, `services/queries`, `admin/settings/lib/public-operations-policy`, `app/[locale]/page`, و`lib/supabase/server`) مقترنة بـ `createSupabasePublicClient()` ووسوم إبطال محددة في `src/lib/cache/public-cache.ts` (`PUBLIC_CACHE_TAGS`)، إضافةً إلى `React.cache()` وترويسات `Cache-Control: public, max-age=31536000, immutable` للخطوط والشعارات في `next.config.ts` و`Cache-Control: no-store` لنقاط `/api/ai/*`.

---

## 3. بنية المشروع والملفات الأساسية (Project Structure & Key Files)

### 3.1 الخريطة الهيكلية للمستودع `[مؤكد من الكود]`
يحتوي مجلد `src/` على **513 ملف TypeScript/TSX** (**162** Client Component بنسبة `31.6%` و**351** ملف Server/Shared بنسبة `68.4%`) موزّعة على البنية التالية:

```text
DALILAK_WEB/
├── .github/workflows/ci.yml     # بوابة CI الآلية: i18n parity -> typecheck -> lint -> test:unit -> build
├── vercel.json                  # جدولة Vercel Cron اليومية (0 3 * * *) لـ /api/cron/cancel-expired-requests
├── sentry.server.config.ts      # تهيئة Sentry لبيئة Node.js الخادمية مع scrubSentryEvent
├── sentry.edge.config.ts        # تهيئة Sentry لبيئة Edge مع scrubSentryEvent
├── messages/
│   ├── ar.json                  # 37 نطاق ترجمة، 3,966 مفتاحاً (341,747 بايت)
│   └── en.json                  # 37 نطاق ترجمة، 3,966 مفتاحاً (260,289 بايت)
├── public/
│   ├── brand/                   # أصول الشعار الرسمي لـ Dalilak (PNG — مخبأة immutable لمدة سنة)
│   └── fonts/                   # خط Cairo المحلي (cairo-arabic.woff2, cairo-latin.woff2 — immutable)
├── supabase/
│   └── migrations/              # 39 ملف هجرة SQL مرتّبة زمنياً (000001 إلى 000048)
├── tests/
│   ├── unit/                    # 19 ملف اختبار وحدة بـ Node 24 (208 اختبارات في 60 مجموعة) + register-aliases.mjs
│   └── e2e/                     # 20 ملف اختبار Playwright (146 حالة اختبار) + helpers.ts
├── scripts/                     # 4 سكربتات مساعدة (seed/cleanup لبيانات العرض التجريبية)
├── docs/                        # 12 وثيقة تقنية وتشغيلية (راجع §12.3 لحالة المزامنة)
├── next.config.ts               # ترويسات الأمان، الصور، optimizePackageImports، 6mb، next-intl، وSentry الشرطي
├── tsconfig.json                # تهيئة TypeScript الصارمة مع alias `@/* -> ./src/*`
├── eslint.config.mjs            # قواعد Next/TS + حدود المعمارية بين الطبقات
├── playwright.config.ts         # مشروعا desktop-chromium و mobile-chromium
└── src/
    ├── instrumentation.ts       # خطاف Next.js 15 لتسجيل Sentry خادمياً وonRequestError
    ├── middleware.ts            # Nonce CSP -> next-intl -> updateSessionAndEnforceAuth -> handleAdminProxy
    ├── proxy.ts                 # حارس Middleware لمسارات `/admin/*` (مع إعادة استخدام سياق الجلسة الموحّد)
    ├── app/                     # App Router (51 page.tsx, 12 route.ts, 9 layout.tsx, 13 error, 28 loading, 3 not-found)
    ├── components/              # 56 مكوناً مشتركاً (19 ui/, 22 shared/, 8 layout+layouts/, 7 navigation/)
    ├── config/                  # 2 ملفات: site.ts, theme.ts
    ├── features/                # 16 مجلد ميزة نشطة (137 مكون TSX و28 ملف Server Actions بـ 129 دالة) — صفر مجلدات فارغة
    │   ├── admin/               # 85 ملفاً (34 TSX): overview/shell + users/ roles/ categories/ locations/ providers/ services/ requests/ payments/ reviews/ announcements/ audit-logs/ settings/
    │   ├── ai/                  # 31 ملفاً (9 TSX): customer/ (intent, context, dialog, tools, response, UI) + provider/ (5 tools + UI) + recommendations/ (queries, scoring) + server/ (auth, usage-logger)
    │   ├── authentication/      # actions, otp-service, queries, schemas, 7 مكونات
    │   ├── categories/          # queries, 7 مكونات (بينها honeycomb-category-grid)
    │   ├── customer-dashboard/  # actions, 5 مكونات
    │   ├── home/                # actions, 9 مكونات (Hero, Carousel, Category, Featured, HowItWorks, CTA)
    │   ├── notifications/       # actions, server/create-notification.ts, 6 مكونات
    │   ├── payments/            # payment-method-actions, payment-receipt-actions, utils, 3 مكونات
    │   ├── portfolio/           # actions, queries, 4 مكونات
    │   ├── provider-dashboard/  # actions, 6 مكونات
    │   ├── providers/           # actions, queries, onboarding, 13 مكوناً
    │   ├── requests/            # request-actions, request-status-actions, server/auto-cancel, 12 مكوناً
    │   ├── reviews/             # review-actions, 1 مكون نشط (بعد إزالة 3 مكونات ميتة)
    │   ├── search/              # queries, utils, 9 مكونات
    │   ├── services/            # actions, queries, utils, 8 مكونات
    │   └── users/               # actions, constants (YEMEN_CITIES_CATALOG), 4 مكونات
    ├── hooks/                   # 1 Hook: use-prefers-reduced-motion.ts
    ├── lib/                     # 40 وحدة أساسية (ai/, browser/, cache/, constants/, email/, errors/, i18n/, security/, supabase/, utils/, env.ts, ...)
    ├── styles/                  # globals.css (متغيرات Tailwind v4 والثيمين الفاتح والداكن)
    └── types/                   # 14 ملف أنواع (بينها database.ts المحدّث ليشمل الجداول والـ RPCs حتى 048)
```

### 3.2 الملفات المركزية ذات التأثير الواسع (High-Impact Shared Files)
- **`src/middleware.ts` + `src/lib/supabase/middleware.ts` + `src/proxy.ts`:** بوابة كل طلب HTTP؛ تولّد Nonce CSP ديناميكياً، تدير توجيه اللغة، تتحقق من جلسة Supabase مرة واحدة فقط (`sessionChecked`)، تحظر الحسابات الموقوفة (Fail-Closed)، وتحمي `/admin/*` بدون استعلامات مكررة.
- **`src/lib/env.ts`:** نقطة التحقق الصارمة من متغيرات البيئة (ترمي خطأً فورياً إذا تسرّب أي من `SUPABASE_SERVICE_ROLE_KEY`, `OTP_HASH_SECRET`, `CRON_SECRET`, `SENTRY_AUTH_TOKEN`, `UPSTASH_REDIS_REST_TOKEN`, أو `AI_API_KEY` إلى `NEXT_PUBLIC_*`، وتفرض `OTP_HASH_SECRET` في الإنتاج).
- **`src/lib/security/rate-limit.ts`:** محدد المعدل الموزع الموحّد (`checkRateLimit`, `extractClientIp`) عبر Upstash Redis Lua Script مع تراجع آمن إلى ذاكرة محدودة، مستخدم في `/api/search` وجميع أفعال المصادقة/OTP وجميع نقاط `/api/ai/*`.
- **`src/lib/ai/{client,config,security,rate-limit,system-instructions,types}.ts`:** البنية التحتية الخادمية لمنظومة الذكاء الاصطناعي، تحوي التعليمات المركزية `v2.0.0` (SHA-256 `90511d48ed4680aa`)، حارس حقن الأوامر، تنقيح الأسرار، وسياسات حدود الاستدعاء والتكلفة.
- **`src/features/authentication/queries.ts`:** الدوال المحورية `getCurrentAuthUser`, `getAuthenticatedAccountContext`, `requireAuthenticatedUser`, `resolveActiveMutationUser` المعتمدة في جميع الصفحات المحمية وأغلب أفعال الخادم.
- **`src/features/admin/lib/{admin-permissions,admin-rbac,admin-shell-queries,admin-shell-helpers}.ts`:** قلب نظام RBAC الإداري (`requireAdminUser`, `requireAdminPermission`, `getAuthorizedAdminContext`, `resolveAdminRoleAssignment`, `hasAdminPermission`, `evaluateAccountStatusModeration`) وعدّادات مهام الإدارة الحية.
- **`src/features/admin/settings/components/platform-operations-guard.tsx`:** بوابة التشغيل العامة لعرض شريط الإعلان العام أو شاشة وضع الصيانة مع تجاوز آمن دائم للمدراء النشطين ومسارات `/admin/*` و`/login`.
- **`src/app/[locale]/layout.tsx` + `src/lib/i18n/messages.ts` + `src/components/shared/scoped-intl-provider.tsx`:** القالب الجذري المترجم، سكربت الثيم الفوري المربوط بـ `nonce`، تحميل خط Cairo، `ClientErrorObserver`، وتقليص حزم الترجمة.
- **`src/lib/errors/{types,classify-error,error-logger,safe-fetch,sentry-client,sentry-config}.ts` + `src/instrumentation.ts`:** منظومة T-071 الكاملة لتصنيف الأخطاء وتسجيلها واستعادة الواجهة وربط Sentry المنقّح للخصوصية.
- **`src/lib/form-validation.ts` + `src/components/shared/form-field-error.tsx`:** محرك التحقق والتركيز التلقائي الموحد للنماذج (T-064).
- **`src/types/database.ts`:** تعريفات الجداول الـ 23 والـ Views والـ RPCs المستخدمة في كافة استعلامات الخادم بدون أي تجاوزات `supabase: any`.

---

## 4. جرد كامل للصفحات والمسارات (Complete Page & Route Inventory)

يحتوي التطبيق على **51 ملف `page.tsx`** (منها `2` مسار التقاط عام `[...rest]`، و`1` صفحة معطّلة `/design-system`، و`2` صفحتا إعادة توجيه `/account` و`/admin`، أي **46 صفحة فعلية معروضة**) + **12 Route Handlers (`route.ts`)** + **9 ملفات `layout.tsx`** + **13 حد خطأ** (`12 error.tsx` + `1 global-error.tsx`) + **28 ملف `loading.tsx`** + **3 ملفات `not-found.tsx`**.

### 4.1 الصفحات العامة (Public Routes — 10 `page.tsx` + `[...rest]`)

| الصفحة | المسار | الدور | الغرض والمكونات الرئيسية | مصادر البيانات والعمليات | حالات Loading / Empty / Error | الملف المسؤول | الحالة |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **الرئيسية** | `/[locale]` | الكل | الهيرو، المعرض العائم، شبكة التصنيفات السداسية، مقدمي الخدمات المميزين، رحلة «كيف يعمل دليلك»، CTA، `PlatformOperationsGuard`، و**أيقونة الشات بوت العائمة (`FloatingAiChatbotWidget`)** | `getHomeLandingDataAction` (`unstable_cache`) + `getAuthenticatedAccountContext` + بث الإشعارات خادمياً | `<Suspense>` + `RefreshableSectionBoundary` لكل قسم + `[locale]/error.tsx` | `src/app/[locale]/page.tsx` | **مكتملة** |
| **المساعد الذكي** | `/[locale]/assistant` | الكل | واجهة محادثة كاملة متعددة المجالات (أسئلة عامة، حل مشكلات، دعم منصة، بحث ومقارنة خدمات/مقدمين) مع عزل السياق والبطاقات (`CustomerAssistantWorkspace`, `AiRecommendationCard`) | `POST /api/ai/customer/chat` + `POST /api/ai/recommendations` | `assistant/loading.tsx`، حالات تفكير/بحث/فراغ، `RefreshableSectionBoundary` | `src/app/[locale]/(public)/assistant/page.tsx` | **مكتملة (جديدة)** |
| **دليل التصنيفات** | `/[locale]/categories` | الكل | استعراض كافة التصنيفات النشطة والفرعية مع تصفية فورية (`CategoriesDirectory`, `HoneycombCategoryGrid`) | `getActiveCategoriesWithSubcategories` (`unstable_cache`) | `(public)/loading.tsx`، حالة فارغة، `(public)/error.tsx` | `src/app/[locale]/(public)/categories/page.tsx` | **مكتملة** |
| **تفاصيل التصنيف** | `/[locale]/categories/[slug]` | الكل | عرض تصنيف محدد وتصنيفاته الفرعية، **خدمات التصنيف المنشورة**، ومقدمي الخدمات المرتبطين مع ترقيم (`CategoryDetailView`, `PaginationNav`) | `getCategoryDetailBySlug` (مُحدَّث في `P-04`) | `(public)/loading.tsx`، `notFound()`، حالة فارغة، `(public)/error.tsx` | `src/app/[locale]/(public)/categories/[slug]/page.tsx` | **مكتملة (مُصلَحة في P-04)** |
| **دليل مقدمي الخدمات** | `/[locale]/providers` | الكل | تصفح وتصفية مقدمي الخدمات المنشورين مع **تقييمات حقيقية مجمّعة** وترقيم خادمي دون سقف 150 (`PublicProvidersDirectory`, `ProviderCard`) | `getPublicProvidersDirectory` (مُحدَّث في `P-04`) | `providers/loading.tsx`، حالة فارغة، `providers/error.tsx` | `src/app/[locale]/(public)/providers/page.tsx` | **مكتملة (مُصلَحة في P-04)** |
| **ملف مقدم الخدمة** | `/[locale]/providers/[slug]` | الكل (+ المالك) | الهوية المهنية، الخدمات (مع عرض صحيح لـ `custom_quote`)، معرض الأعمال (`MediaLightbox`)، المؤهلات المعقّمة، التقييمات، وأزرار التواصل (`PublicProviderProfile`) | `getPublicProviderProfileBySlug`, `get_public_provider_contact`, `public_qualifications`, `reviews` | `providers/[slug]/loading.tsx`، `notFound()`، `providers/[slug]/error.tsx` | `src/app/[locale]/(public)/providers/[slug]/page.tsx` | **مكتملة (مُصلَحة في P-04)** |
| **دليل الخدمات** | `/[locale]/services` | الكل | استعراض الخدمات المنشورة مع ترقيم خادمي وفلاتر وعرض تسعير دقيق (`PublicServicesDirectory`, `ServiceCard`) | `executeMarketplaceSearch` (`search_marketplace` RPC) | `(public)/loading.tsx`، حالة فارغة، `(public)/error.tsx` | `src/app/[locale]/(public)/services/page.tsx` | **مكتملة (مُصلَحة في P-04)** |
| **تفاصيل الخدمة** | `/[locale]/services/[id]` | الكل (+ المالك) | وصف الخدمة، التسعير، التوصيل، بطاقة مقدم الخدمة، أزرار التواصل، وزر «اطلب الخدمة» (`PublicServiceDetail`, `RequestServiceButton`) | `getPublicServiceDetailById`, `get_public_provider_contact` | `services/[id]/loading.tsx`، `notFound()`، `services/[id]/error.tsx` | `src/app/[locale]/(public)/services/[id]/page.tsx` | **مكتملة** |
| **البحث الشامل** | `/[locale]/search` | الكل | بحث موحّد للخدمات ومقدمي الخدمات مع فلاتر متعددة ومدخل البحث الذكي (`UnifiedSearchView`, `AiSmartSearchEntry`, `SearchFilterPanel`/`Drawer`) | `executeMarketplaceSearch` + `/api/search` عبر `safeFetch` | `search/loading.tsx`، `SearchEmptyState`، بانر استعادة الشبكة، `search/error.tsx` | `src/app/[locale]/(public)/search/page.tsx` | **مكتملة (حزمة JS خُفّضت 33%)** |
| **نظام التصميم** | `/[locale]/design-system` | معطّل | صفحة داخلية سابقة معطّلة أمنياً وفق T-030 (`noindex, nofollow`) | `notFound()` مباشرة | صفحة 404 المترجمة | `src/app/[locale]/(public)/design-system/page.tsx` | معطّلة عمداً (404) |
| **مسار 404 الشامل** | `/[locale]/[...rest]` | الكل | التقاط المسارات غير المعرّفة داخل اللغة لإظهار 404 مترجمة | `notFound()` | `src/app/[locale]/not-found.tsx` | `src/app/[locale]/[...rest]/page.tsx` | **مكتملة** |

### 4.2 صفحات المصادقة (Auth Routes — 4 `page.tsx` + 1 `route.ts`)

| الصفحة | المسار | الدور | الغرض والمكونات الرئيسية | الأفعال / العمليات | حالات Loading / Error | الملف المسؤول | الحالة |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **تسجيل الدخول** | `/[locale]/login` | زائر (يُحوّل المسجل) | دخول بالبريد وكلمة المرور مع معالجة `next`/`reason`/`error` (`AuthShell` مع `SkipToContentLink`, `LoginForm`) | `loginAction` (مع IP Rate Limit) | تحميل في الزر، أخطاء حقول Inline، `(auth)/error.tsx` | `src/app/[locale]/(auth)/login/page.tsx` | **مكتملة** |
| **إنشاء حساب** | `/[locale]/register` | زائر | تسجيل حساب موحّد + شاشة OTP من 4 أرقام وإعادة الإرسال (`RegisterForm`, `EmailOtpVerification`) | `registerAction`, `verifyEmailOtpAction`, `resendEmailOtpAction` (مع IP Rate Limit) | تحميل + عداد 60 ثانية + `(auth)/error.tsx` | `src/app/[locale]/(auth)/register/page.tsx` | **مكتملة** |
| **استعادة كلمة المرور** | `/[locale]/forgot-password` | زائر | إرسال OTP من 4 أرقام لغرض `recovery` بردود حيادية ضد تعداد الحسابات (`SEC-06`) ثم التحويل لـ `/reset-password` | `forgotPasswordAction`, `verifyEmailOtpAction`, `resendEmailOtpAction` | تحميل + أخطاء Inline + `(auth)/error.tsx` | `src/app/[locale]/(auth)/forgot-password/page.tsx` | **مكتملة (محصّنة في P-03)** |
| **تعيين كلمة مرور جديدة** | `/[locale]/reset-password` | جلسة استعادة نشطة | **يتحقق خادمياً من وجود جلسة صالحة قبل عرض النموذج** (إصلاح P-03) ثم يتيح تعيين كلمة مرور جديدة (`ResetPasswordForm`) | `getCurrentAuthUser`, `updatePasswordAction` | شاشة انتهاء جلسة واضحة + `(auth)/error.tsx` | `src/app/[locale]/(auth)/reset-password/page.tsx` | **مكتملة (مُحسّنة في P-03)** |
| **معالج Callback** | `/[locale]/auth/callback` | Auth Callback | تبادل `code` (PKCE) أو `token_hash` وفحص Fail-Closed لـ `is_active` مع **قفل Origin على `NEXT_PUBLIC_SITE_URL` في الإنتاج (`SEC-08`)** | `GET` handler | تحويل آمن إلى `/login?error=...` | `src/app/[locale]/(auth)/auth/callback/route.ts` | **مكتملة (محصّنة في P-03)** |

### 4.3 صفحات العميل والحساب (Customer Routes — 7 `page.tsx`)

| الصفحة | المسار | الدور | الغرض والمكونات الرئيسية | مصادر البيانات والأفعال | حالات Loading / Empty / Error | الملف المسؤول | الحالة |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **بوابة الحساب** | `/[locale]/account` | مصادق | إعادة توجيه نظيفة إلى `/[locale]/customer/dashboard` مع تمرير `?error=` | `requireAuthenticatedUser` + `redirect` | `(customer)/loading.tsx`، `(customer)/error.tsx` | `src/app/[locale]/(customer)/account/page.tsx` | مكتملة (Redirect) |
| **الملف الشخصي** | `/[locale]/profile` | مصادق | عرض بيانات الحساب الشخصي، نسبة الإكمال، إعدادات الخصوصية، وربط التفعيل كمقدم خدمة (`ProfileView`, `ProfileCompletionCard`) | `getCurrentUserProfile` | `(customer)/loading.tsx`، `(customer)/error.tsx` | `src/app/[locale]/(customer)/profile/page.tsx` | **مكتملة** |
| **تعديل الملف الشخصي** | `/[locale]/profile/edit` | مصادق | تعديل البيانات والصورة وإعدادات الظهور واللغة، مع **إعادة تعيين `location_id` و`area` إلى `null` عند مسح المدينة (`BUG-04`)** | `updateUserProfileAction`, `uploadProfileAvatarAction`, `removeProfileAvatarAction` | تحميل، تحقق T-064، `(customer)/error.tsx` | `src/app/[locale]/(customer)/profile/edit/page.tsx` | **مكتملة (مُصلَحة في P-04)** |
| **لوحة تحكم العميل** | `/[locale]/customer/dashboard` | مصادق | **إحصائيات دقيقة غير مقصوصة (إصلاح P-04)**، آخر الطلبات، اختصارات سريعة، تنبيه `admin_access_denied`، و`FloatingAiChatbotWidget` في التخطيط | `getCustomerDashboardDataAction` | `customer/loading.tsx`، حالة فارغة، `customer/error.tsx` | `src/app/[locale]/customer/dashboard/page.tsx` | **مكتملة (مُصلَحة في P-04)** |
| **قائمة طلبات العميل** | `/[locale]/customer/requests` | مصادق | عرض طلبات العميل مع تصفية الحالة وترقيم الصفحات (`RequestList`, `RequestCard`, `PaginationNav`) | `getPaginatedCustomerRequests`, `get_request_counterpart_profile` | `customer/loading.tsx`، حالة فارغة، `customer/error.tsx` | `src/app/[locale]/customer/requests/page.tsx` | **مكتملة** |
| **إنشاء طلب خدمة جديد** | `/[locale]/customer/requests/new` | مصادق | رحلة طلب الخدمة المحسّنة للجوال أولاً (`T-065` + `P-06`) مرتبطة بـ `?serviceId=` (`RequestForm`, `RequestSummary`, `RequestConfirmation`) | `getServiceRequestInitData`, `createServiceRequestAction` | `customer/loading.tsx`، حالة غياب خدمة صحيحة (إصلاح P-04)، `customer/error.tsx` | `src/app/[locale]/customer/requests/new/page.tsx` | **مكتملة (مُحسّنة في P-06)** |
| **تفاصيل طلب العميل** | `/[locale]/customer/requests/[id]` | مالك الطلب | الخط الزمني، التواصل بعد القبول، إلغاء المعلّق، **لوحة الدفع المحسّنة للجوال (`P-06`)** ورفع/معاينة الإيصالات، والتقييم بعد الإكمال | `getCustomerRequestById`, `cancelCustomerRequestAction`, `getRequestPaymentCoordinationData`, `uploadPaymentReceiptAction`, `getPaymentReceiptSignedUrlAction`, `createReviewAction` | `customer/loading.tsx`، `notFound()`، `customer/error.tsx` | `src/app/[locale]/customer/requests/[id]/page.tsx` | **مكتملة** |

### 4.4 صفحات مقدم الخدمة (Provider Routes — 10 `page.tsx`)

| الصفحة | المسار | الدور | الغرض والمكونات الرئيسية | مصادر البيانات والأفعال | حالات Loading / Empty / Error | الملف المسؤول | الحالة |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **مساحة العمل / التفعيل** | `/[locale]/workspace` | مصادق / مقدم خدمة | معالج التفعيل الموجه من 5 خطوات (`ProviderOnboardingJourney`): **يُبقي المسودات `isPublished === false` داخل المعالج (إصلاح `BUG-01`)** ويحوّل المنشورين فقط إلى `/provider/dashboard` ما لم يُحدّد `?step=` | `requireProviderWorkspaceContext`, `saveProviderOnboardingDraftAction`, `publishProviderOnboardingAction` | `(provider)/loading.tsx`، `(provider)/error.tsx` | `src/app/[locale]/(provider)/workspace/page.tsx` | **مكتملة (مُصلَحة في BUG-01)** |
| **إدارة الملف المهني والمؤهلات** | `/[locale]/workspace/profile` | مصادق / مقدم خدمة | تعديل الملف المهني والمؤهلات ومستنداتها الخاصة + **مساعد تحسين الملف الذكي (`ProfileImproveAssistant`)** | `upsertProviderProfileAction`, `toggleProviderStatusAction`, `add/deleteQualificationAction`, `POST /api/ai/provider/profile-improve` | `(provider)/loading.tsx`، تحقق T-064، `(provider)/error.tsx` | `src/app/[locale]/(provider)/workspace/profile/page.tsx` | **مكتملة (+ AI)** |
| **لوحة تحكم مقدم الخدمة** | `/[locale]/provider/dashboard` | مقدم خدمة | **إحصائيات دقيقة غير مقصوصة (P-04)**، اكتمال الملف، مفاتيح التوفر/النشر، ملخص الخدمات، أحدث الطلبات، واختصارات **مساعد مقدم الخدمة الذكي** | `getProviderDashboardDataAction`, `toggleProviderStatusAction` | `provider/loading.tsx`، حالة فارغة، `provider/error.tsx` | `src/app/[locale]/provider/dashboard/page.tsx` | **مكتملة (+ AI)** |
| **إدارة الخدمات** | `/[locale]/provider/services` | مقدم خدمة | عرض وإدارة خدمات مقدم الخدمة وتبديل حالتها وحذفها مع تسعير دقيق (`ProviderServicesManager`) | `getProviderOwnedServices`, `updateServiceStatusAction`, `deleteServiceAction` | `(provider)/loading.tsx`، حالة فارغة، `(provider)/error.tsx` | `src/app/[locale]/(provider)/provider/services/page.tsx` | **مكتملة (مُصلَحة في P-04)** |
| **إضافة خدمة جديدة** | `/[locale]/provider/services/new` | مقدم خدمة | نموذج إنشاء خدمة (`ServiceForm`) مدمج به **3 أدوات ذكاء اصطناعي**: مسودة الخدمة (`ServiceDraftAssistantPanel`)، فحص تعارض التصنيف (`CategoryMismatchAlert`)، وتحسين الوصف بـ 8 إجراءات (`DescriptionRefineToolbar`) | `createServiceAction`, `POST /api/ai/provider/{service-draft,category-check,refine-description}` | `(provider)/loading.tsx`، تحقق T-064، `(provider)/error.tsx` | `src/app/[locale]/(provider)/provider/services/new/page.tsx` | **مكتملة (+ AI)** |
| **تعديل خدمة** | `/[locale]/provider/services/[id]/edit` | مالك الخدمة | تعديل خدمة قائمة مع نفس أدوات الذكاء الاصطناعي الثلاث داخل `ServiceForm` | `getProviderOwnedServiceById`, `updateServiceAction`, AI Provider APIs | `(provider)/loading.tsx`، `notFound()`، `(provider)/error.tsx` | `src/app/[locale]/(provider)/provider/services/[id]/edit/page.tsx` | **مكتملة (+ AI)** |
| **إدارة معرض الأعمال** | `/[locale]/provider/portfolio` | مقدم خدمة | إضافة/تعديل/نشر/حذف أعمال المعرض برسائل حجم دقيقة (5MB) وترجمة كاملة (`PortfolioManager`, `PortfolioForm`) | `create/update/delete/togglePortfolioItem*Action` | `provider/loading.tsx`، حالة فارغة، `provider/error.tsx` | `src/app/[locale]/provider/portfolio/page.tsx` | **مكتملة (مُصلَحة في P-04)** |
| **وسائل استقبال الدفع** | `/[locale]/provider/payment-methods` | مقدم خدمة | إدارة حسابات الاستلام اليمنية (حتى 12 وسيلة) بقوائم Radix Select موحدة وتجربة جوال محسّنة (`P-06` + `95ddacd`) | `getProviderOwnPaymentMethods`, `upsert/toggle/deleteProviderPaymentMethod*Action` | `provider/loading.tsx`، حالة فارغة، `provider/error.tsx` | `src/app/[locale]/provider/payment-methods/page.tsx` | **مكتملة** |
| **الطلبات الواردة** | `/[locale]/provider/requests` | مقدم خدمة | قائمة الطلبات الواردة مع تصفية الحالة وترقيم (`RequestList`, `PaginationNav`) | `getPaginatedProviderRequests`, `get_request_counterpart_profile` | `provider/loading.tsx`، حالة فارغة، `provider/error.tsx` | `src/app/[locale]/provider/requests/page.tsx` | **مكتملة** |
| **تفاصيل الطلب الوارد** | `/[locale]/provider/requests/[id]` | مقدم الخدمة المعيّن | قبول/رفض/بدء/إكمال الطلب، تحديث شروط الدفع، مراجعة وتأكيد/رفض الإيصالات + **مساعد اقتراح الردود الذكي (`CustomerReplyAssistant`)** | `getProviderRequestById`, `accept/reject/start/complete*Action`, `updateRequestPaymentTermsAction`, `reviewPaymentReceiptAction`, `POST /api/ai/provider/suggest-reply` | `provider/loading.tsx`، `notFound()`، `provider/error.tsx` | `src/app/[locale]/provider/requests/[id]/page.tsx` | **مكتملة (+ AI)** |

### 4.5 صفحات لوحة الإدارة الكاملة (Admin Console — 19 `page.tsx`, 13 وحدة نشطة، `0` وحدات `isComingSoon`)

> **نقلة معمارية (WP-01 إلى WP-10 — `ad03109`):** أصبحت جميع وحدات لوحة الإدارة الـ 13 مُنفّذة بالكامل مع **صفحات تحميل مخصصة (`loading.tsx`) لكل مسار**، وصفحة `admin/not-found.tsx`، ومسار التقاط `admin/[...rest]/page.tsx`، وبحث إداري سريع (`AdminQuickSearch`), وعدادات مهام حية في الشريط الجانبي والتنبيهات (`AdminShellTaskCounters`), ودعم كامل للجوال (`Mobile-First Cards + Tables`)، وصلاحيات RBAC دقيقة في الواجهة وServer Actions وSQL.

| الصفحة | المسار | الصلاحية المطلوبة | الغرض والمكونات الرئيسية | الأفعال / RPCs الرئيسية | الملف المسؤول | الحالة |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **جذر الإدارة** | `/[locale]/admin` | Admin | إعادة توجيه إلى `/[locale]/admin/dashboard` | `requireAdminUser` | `src/app/[locale]/admin/page.tsx` | مكتملة (Redirect) |
| **لوحة النظرة العامة** | `/[locale]/admin/dashboard` | Admin | إحصائيات المنصة الحية الشاملة، قائمة الانتباه والمهام المعلقة، أحدث سجلات التدقيق، وبطاقات الوحدات الـ 13 المفلترة حسب الصلاحيات (`AdminOverview`) | `getAdminOverviewStatsAction` (`get_admin_platform_stats`), `getAdminShellServerData` | `src/app/[locale]/admin/dashboard/page.tsx` | **مكتملة (مُرقّاة WP-02/04)** |
| **إدارة المستخدمين** | `/[locale]/admin/users` | `users:read` / `users:manage` | جدول/بطاقات جوال للمستخدمين بفلاتر نوع الحساب وحالة التوثيق والدور الإداري والتعليق/إعادة التفعيل مع حماية هرمية (`UserTable`, `UserStatusControl`) | `listAdminUsersAction` (`admin_list_users`), `updateUserAccountStatusAction` (5 أفعال) | `src/app/[locale]/admin/users/page.tsx` | **مكتملة (مُرقّاة WP-09)** |
| **تفاصيل المستخدم** | `/[locale]/admin/users/[id]` | `users:read` / `users:manage` | ملف المستخدم الكامل، دوره الإداري، نشاطه، وسجل التدقيق المرقّم (`UserDetails`) | `getAdminUserDetailAction` (`admin_get_user_detail`) | `src/app/[locale]/admin/users/[id]/page.tsx` | **مكتملة** |
| **إدارة أدوار الإدارة** | `/[locale]/admin/roles` | `super_admin` (`roles:manage`) | ترقية/تعديل/تعطيل أدوار `super_admin`/`admin`/`support_admin` ومصفوفة الصلاحيات مع منع تعديل النفس أو تعطيل آخر `super_admin` (`AdminRolesManager`) | `role-admin-actions.ts` (5 أفعال عبر RPCs الهجرة `045`) | `src/app/[locale]/admin/roles/page.tsx` | **مكتملة (WP-09)** |
| **إدارة التصنيفات** | `/[locale]/admin/categories` | `categories:read` / `categories:manage` | CRUD ذري للتصنيفات والفرعيات، تبديل الترتيب الذري، إعادة تعيين الخدمات/المقدمين/الفرعيات قبل الحذف، وتجميع عدادات SQL (`CategoryTable`, `SubcategoryManager`) | `category-actions.ts` (11 فعلاً عبر RPCs الهجرة `039`) | `src/app/[locale]/admin/categories/page.tsx` | **مكتملة (مُرقّاة WP-02/P-05)** |
| **إدارة المواقع الجغرافية** | `/[locale]/admin/locations` | `locations:manage` | إدارة المدن والأحياء اليمنية (`public.locations`)، الترتيب الذري، والحذف المحمي بإعادة التعيين (`LocationsManager`) | `location-actions.ts` (6 أفعال عبر RPCs الهجرة `046`) | `src/app/[locale]/admin/locations/page.tsx` | **مكتملة (WP-10)** |
| **إدارة وتوثيق مقدمي الخدمات** | `/[locale]/admin/providers` | `providers:read` / `verify` / `manage` | دليل مقدمي الخدمات وطابور التوثيق والمؤهلات المعلقة (`ProviderDirectory`) | `provider-review-actions.ts` (7 أفعال عبر RPCs الهجرة `040`) | `src/app/[locale]/admin/providers/page.tsx` | **مكتملة (WP-03)** |
| **تفاصيل وتوثيق مقدم الخدمة** | `/[locale]/admin/providers/[id]` | `providers:read` / `verify` / `manage` | اعتماد/رفض/سحب توثيق مقدم الخدمة، معاينة مستندات المؤهلات الخاصة بـ Signed URL، اعتماد/رفض المؤهلات، ونشر/إخفاء الملف مع إشعار مترجم وتدقيق ذري (`ProviderDetailView`) | `admin_review_provider_verification`, `admin_review_qualification`, `admin_set_provider_publication_status` | `src/app/[locale]/admin/providers/[id]/page.tsx` | **مكتملة (WP-03)** |
| **إدارة الخدمات** | `/[locale]/admin/services` | `services:read` / `services:manage` | استعراض كافة الخدمات (بما فيها المسودات والمعطلة)، معاينة تفصيلية، تعطيل/إعادة تفعيل/إعادة تصنيف/حذف مع تدقيق وإشعار (`AdminServicesManager`) | `service-admin-actions.ts` (6 أفعال عبر RPCs الهجرة `041`) | `src/app/[locale]/admin/services/page.tsx` | **مكتملة (WP-05)** |
| **إدارة ومراقبة الطلبات** | `/[locale]/admin/requests` | `requests:read` / `requests:manage` | مراقبة جميع طلبات الخدمة مع مؤشرات قرب الإلغاء التلقائي والفلاتر المتعددة (`AdminRequestsDirectory`) | `request-admin-actions.ts` (5 أفعال عبر RPCs الهجرة `042`) | `src/app/[locale]/admin/requests/page.tsx` | **مكتملة (WP-06)** |
| **تفاصيل الطلب والتدخل الإداري** | `/[locale]/admin/requests/[id]` | `requests:read` / `requests:manage` | عرض تفصيلي للطلب والخط الزمني والإيصالات، وتنفيذ **الإلغاء الإداري القسري (`admin_force_cancel_service_request`)** مع سبب إلزامي وإشعار مزدوج (`AdminRequestDetailView`) | `admin_get_request_detail`, `admin_force_cancel_service_request` | `src/app/[locale]/admin/requests/[id]/page.tsx` | **مكتملة (WP-06)** |
| **مراقبة المدفوعات والإيصالات** | `/[locale]/admin/payments` | `payments:read` | إشراف للقراءة فقط على إيصالات التحويلات المحلية وحالاتها (`AdminPaymentsManager`) | `payment-admin-actions.ts` (3 أفعال مع RLS الهجرة `047`) | `src/app/[locale]/admin/payments/page.tsx` | **مكتملة (WP-08)** |
| **تفاصيل إيصال الدفع** | `/[locale]/admin/payments/[id]` | `payments:read` | معاينة آمنة للإيصال بـ Signed URL قصير العمر وسجل تدقيقه الكامل (`AdminPaymentReceiptDetail`) | `payment-admin-actions.ts` | `src/app/[locale]/admin/payments/[id]/page.tsx` | **مكتملة (WP-08)** |
| **إدارة وإشراف التقييمات** | `/[locale]/admin/reviews` | `reviews:read` / `reviews:manage` | إخفاء/إظهار/حذف التقييمات المخالفة مع سبب وتدقيق وحماية صارمة تمنع تعديل النص أو النجوم الأصلية (`AdminReviewsManager`) | `review-admin-actions.ts` (4 أفعال عبر RPCs الهجرة `044`) | `src/app/[locale]/admin/reviews/page.tsx` | **مكتملة (WP-07)** |
| **الإعلانات الجماعية** | `/[locale]/admin/announcements` | `settings:read` / `settings:manage` | إرسال إعلانات نظام مجمّعة ومُزالة التكرار لفئات المستخدمين عبر `notifications` مع متابعة معدلات القراءة (`AnnouncementsManager`) | `announcement-actions.ts` (3 أفعال عبر الهجرة `046`) | `src/app/[locale]/admin/announcements/page.tsx` | **مكتملة (WP-10)** |
| **مركز سجلات التدقيق** | `/[locale]/admin/audit-logs` | `audit:read` | سجل تدقيق موحّد غير قابل للتعديل (`admin_activity_logs`) يغطي جميع الكيانات الإدارية بفلترة شاملة (`AuditLogsConsole`) | `audit-log-actions.ts` (2 أفعال عبر `admin_list_activity_logs`) | `src/app/[locale]/admin/audit-logs/page.tsx` | **مكتملة (WP-10)** |
| **إعدادات المنصة الموسّعة** | `/[locale]/admin/settings` | `settings:read` / `settings:manage` | سياسة الإلغاء التلقائي (مع Dry-Run وتشغيل يدوي وفحص صحة المخطط)، سياسة الطلبات والدفع المحلي، شريط الإعلان العام، ووضع الصيانة (`PlatformSettingsPanel`) | `settings-actions.ts` (8 أفعال عبر الهجرتين `036` و`046`) | `src/app/[locale]/admin/settings/page.tsx` | **مكتملة (مُرقّاة WP-10)** |
| **مسار 404 داخل الإدارة** | `/[locale]/admin/[...rest]` | Admin | التقاط المسارات الإدارية غير المعرّفة لعرض `admin/not-found.tsx` داخل القالب الإداري | `notFound()` | `src/app/[locale]/admin/[...rest]/page.tsx` | **مكتملة (WP-04)** |

### 4.6 نقاط واجهة برمجة التطبيقات (API Route Handlers — 11 مسار `/api/*` + 1 `/auth/callback`)

| المسار | الطريقة | التفويض والتقييد | الغرض والملف المسؤول | الحالة |
| :--- | :---: | :--- | :--- | :--- |
| **`/api/search`** | `GET` | عام + Rate Limit موزع (`checkRateLimit`) + `s-maxage=30` | واجهة JSON للبحث المفهرس `executeMarketplaceSearch` (`src/app/api/search/route.ts`) | **مكتملة** |
| **`/api/cron/cancel-expired-requests`** | `GET`, `POST` | خادم فقط (`Authorization: Bearer <CRON_SECRET>` ثابت الزمن، Fail-Closed) | تنفيذ الإلغاء التلقائي للطلبات المعلقة (`runAutoCancelExpiredRequestsJob`) ومجدولة يومياً في `vercel.json` (`0 3 * * *`) | **مكتملة** |
| **`/api/ai/customer/chat`** | `POST` | عام/مصادق (`guest: 40`, `user: 60` / 10 دقائق) + حارس حقن أوامر | العقل الحواري لمساعد العميل (`v2.0.0`، 10 نوايا، 7 أدوات، `Cache-Control: no-store`) (`src/app/api/ai/customer/chat/route.ts`) | **مكتملة** |
| **`/api/ai/customer/conversations`** | `GET` | مصادق فقط (`401` للزائر) | نقطة متوافقة تعيد `[]` لأن تخزين المحادثات في Postgres معطّل عمداً لخطة Supabase المجانية | **مكتملة (No-DB Mode)** |
| **`/api/ai/customer/conversations/[id]`** | `GET`, `DELETE` | مصادق فقط + تحقق UUID | نقطة متوافقة لمعاينة/حذف محادثة محفوظة (`404`/`false` في وضع No-DB Mode) | **مكتملة (No-DB Mode)** |
| **`/api/ai/recommendations`** | `POST` | عام/مصادق (`guest: 20`, `user: 40` / 10 دقائق) + حارس حقن أوامر | محرك التوصيات الذكي الهجين بـ 10 عوامل (`executeAiRecommendations`) (`src/app/api/ai/recommendations/route.ts`) | **مكتملة** |
| **`/api/ai/provider/service-draft`** | `POST` | مقدم خدمة نشط (`20` / 10 دقائق، `guest: 0`) | توليد مسودة خدمة منظمة مقترنة بكتالوج التصنيفات الحقيقي دون اختلاق أسعار | **مكتملة** |
| **`/api/ai/provider/category-check`** | `POST` | مقدم خدمة نشط (`40` / 10 دقائق، `guest: 0`) | كشف تعارض التصنيف واقتراح التصنيف الصحيح (عتبة ثقة `>= 0.65`) | **مكتملة** |
| **`/api/ai/provider/refine-description`** | `POST` | مقدم خدمة نشط (`35` / 10 دقائق، `guest: 0`) | 8 أدوات لتحسين وإعادة صياغة وصف وعنوان الخدمة مع مقارنة قبل/بعد | **مكتملة** |
| **`/api/ai/provider/profile-improve`** | `POST` | مقدم خدمة نشط (`20` / 10 دقائق، `guest: 0`) | تحليل الملف المهني الحقيقي واقتراح تحسينات دون اختلاق شهادات أو خبرات | **مكتملة** |
| **`/api/ai/provider/suggest-reply`** | `POST` | مقدم خدمة نشط (`30` / 10 دقائق، `guest: 0`) | صياغة ردود مهنية مقترحة على استفسارات وطلبات العملاء بناءً على بيانات الخدمة الحقيقية | **مكتملة** |

---

## 5. الميزات الأساسية وسير عمل المستخدم (Core Features & End-to-End User Journeys)

### 5.1 المصادقة والتسجيل ورمز التحقق OTP (4 أرقام)
- **نقطة البداية:** `/[locale]/register`، `/[locale]/login`، `/[locale]/forgot-password`، `/[locale]/reset-password`.
- **مسار التسجيل بـ OTP:**
  1. يدخل المستخدم الاسم الكامل والبريد وكلمة المرور (`>=8` أحرف، حرف واحد + رقم واحد على الأقل).
  2. يتحقق `registerAction` بـ Zod ويفحص حد التردد على IP (`enforceAuthIpRateLimit("register")`), ثم يفحص وجود البريد عبر `get_auth_user_for_otp` (`service_role`).
  3. ينشئ `admin.auth.admin.createUser({ email_confirm: false })` → يشغّل Trigger `on_auth_user_created` لإنشاء صف في `public.profiles`.
  4. يستدعي `issueAndSendFourDigitOtp`: يولّد 4 أرقام بـ `crypto.randomInt`, وملح 16 بايت، ويخزن فقط `HMAC-SHA256(OTP_HASH_SECRET, salt:email:purpose:code)` في `public.email_otp_challenges` بمدة صلاحية **5 دقائق**، وحد أقصى **5 محاولات**، وفترة انتظار **60 ثانية** وسقف **5 رسائل/ساعة**.
  5. يُرسل البريد عبر `sendDalilakOtpEmail` (SMTP أو Resend بمهلة `AbortSignal.timeout(10_000)` وتنقيح أخطاء). عند فشل الإرسال يتم Rollback نظيف بحذف التحدي والحساب غير المؤكد.
  6. يُدخل المستخدم الرمز في `EmailOtpVerification` → `verifyEmailOtpAction` (محمي بـ IP Rate Limit) → RPC الذري `verify_or_increment_otp_attempt` (قفل الصف يمنع TOCTOU) → تأكيد البريد وتوليد `hashed_token` واستدعاء `supabase.auth.verifyOtp` لإصدار كوكيز الجلسة الفعلية.
- **استعادة كلمة المرور:** نفس آلية الـ 4 أرقام بـ `purpose = 'recovery'` مع **تخفيف تعداد الحسابات (`SEC-06`)**: يعيد `forgotPasswordAction` و`resendEmailOtpAction` (لوضع `recovery`) استجابة نجاح حيادية متطابقة للحسابات غير المسجلة أو الموقوفة دون إرسال بريد. وتتحقق صفحة `/[locale]/reset-password` خادمياً من وجود جلسة صالحة قبل إظهار النموذج.

### 5.2 تفعيل مقدم الخدمة والملف المهني والخدمات ومعرض الأعمال
- **التفعيل الموحّد (مُصلَح في `BUG-01`):** ينتقل المستخدم المسجل إلى `/[locale]/workspace` لاستكمال معالج الـ 5 خطوات (`ProviderOnboardingJourney`: الهوية المهنية، التخصص والمهارات، الموقع والتوصيل، المؤهلات، النشر). حفظ المسودة في الخطوة 1 (`is_published = false`) يبقي المستخدم داخل المعالج مع تحميل بياناته المحفوظة لاستئناف التفعيل، ولا يتم التحويل إلى `/provider/dashboard` إلا بعد النشر الفعلي (`isPublished === true`) ما لم يُطلب `?step=`.
- **إدارة الخدمات:** عبر `/provider/services/new` و`/[id]/edit` مع دعم 4 نماذج تسعير (`fixed`, `hourly`, `starting_at`, `custom_quote`) و3 حالات نشر (`draft`, `published`, `inactive`) متزامنة مع `is_active` عبر Trigger، ومدمجة مباشرة مع 3 أدوات ذكاء اصطناعي لمساعدة مقدم الخدمة دون الكتابة القسرية على الحقول ومع زر تراجع (`Undo`).
- **معرض الأعمال والمؤهلات:** صور معرض الأعمال في حاوية عامة `portfolio` (`5MB`)، بينما مستندات المؤهلات في حاوية **خاصة** `provider-documents` (`5MB`, PDF/Images) وتُعايَن فقط للمالك أو المدير المخوّل (`providers:read`/`providers:verify`) عبر روابط موقّعة قصيرة العمر.

### 5.3 البحث الشامل والاكتشاف
- **المسار:** شريط البحث في الرأس (`HeaderSearch` → `/[locale]/search?q=...`)، أو التصفية التفاعلية عبر `GET /api/search`، أو مدخل البحث الذكي المدمج (`AiSmartSearchEntry` → `/[locale]/assistant?q=...`).
- **المعالجة الخلفية المحصّنة (`033` + `037`):** يستدعي `executeMarketplaceSearch` الدالة المفهرسة `public.search_marketplace` (`SECURITY INVOKER`) التي تطبّق منذ الهجرة `037` حدوداً دفاعية صارمة (`p_tokens <= 12`, `p_city_aliases <= 10`, `p_normalized_query <= 128`, `p_page_size 1..50`, `v_offset 0..5000`) مع تطبيع العربية وفهارس `pg_trgm` GIN وتجميع التقييمات الحقيقية. كما أصبحت `/categories/[slug]` تعرض الخدمات ومقدمي الخدمات معاً، ودليل `/providers` يعرض التقييمات الحقيقية المجمّعة دون سقف 150.

### 5.4 رحلة طلب الخدمة ودورة حياتها والإلغاء التلقائي (T-065 + T-066 + P-06)
- **إنشاء الطلب:** عبر `/[locale]/customer/requests/new?serviceId=<uuid>` بتجربة جوال أولاً محسّنة (`P-06`). يتحقق الخادم وTrigger `check_service_request_eligibility` أن الخدمة ومقدمها منشوران ومتاحان والحسابان نشطان مع منع الطلب الذاتي.
- **آلة الحالات الصارمة (مفروضة في Trigger `validate_service_request_status_transition`):**
  - `pending` → `accepted` | `rejected` (مقدم الخدمة) | `cancelled` (العميل، أو النظام تلقائياً `auto_cancelled_unaccepted`، أو المدير قسرياً `admin_force_cancelled` منذ الهجرة `042`).
  - `accepted` → `in_progress` | `completed` (مقدم الخدمة) | `cancelled` (تدخل إداري قسري فقط).
  - `in_progress` → `completed` (مقدم الخدمة) | `cancelled` (تدخل إداري قسري فقط).
  - `rejected` / `completed` / `cancelled` حالات نهائية مغلقة.
- **بيانات التواصل والإشعارات المترجمة:** لا تظهر بيانات التواصل المتبادلة عبر `get_request_counterpart_profile` إلا بعد القبول. وتُنشئ مشغّلات DB (المُحدَّثة في الهجرات `037`, `040`, `042`, `046`) إشعارات مترجمة تلقائياً وفق `profiles.preferred_locale` لكل مستلم.
- **الإلغاء التلقائي (T-066 + WP-10 + `vercel.json`):** يضبط المدير المدة (`1..365` يوماً) وتفعيل السياسة في `/admin/settings` مع إمكانية معاينة Dry-Run (`admin_preview_expired_pending_requests`) أو التنفيذ اليدوي، بالإضافة إلى جدولة يومية في `vercel.json` (`0 3 * * *`) لنقطة `/api/cron/cancel-expired-requests` المحمية بـ `CRON_SECRET`.

### 5.5 نظام الدفع بالتحويلات المحلية ومراجعة الإيصالات (T-050 + P-06 + WP-08)
- **المبدأ:** الدفع مفصول تماماً عن حالة تنفيذ الطلب؛ لا يتغير الطلب إلى `completed` عند تأكيد الدفع ولا يُعتمد أي إيصال تلقائياً بمجرد الرفع.
- **المسار الكامل:** إدارة حتى 12 وسيلة استلام يمنية (`kuraimi`, `yemeni_bank`, `exchange_company`, `local_network`) ← إظهارها للعميل فقط في حالات `accepted`/`in_progress`/`completed` ← تحديد شروط الدفع من مقدم الخدمة ← رفع العميل لإيصال (`<= 5MB`, فحص Magic Bytes `verifyReceiptFileMagicBytes`, تسمية UUID في حاوية خاصة `payment-receipts`) ← سجل تدقيق غير قابل للتعديل `payment_receipt_audit_logs` وإشعار مترجم ← معاينة عبر Signed URL لمدة **5 دقائق** ← مراجعة حصرية لمقدم الخدمة (`confirmed`/`rejected` مع سبب إلزامي) ← إشراف إداري للقراءة فقط عبر `/admin/payments` و`/[id]` لصاحبي صلاحية `payments:read` (`can_read_admin_payments()`).

### 5.6 التقييمات ولوحة الإدارة الشاملة (WP-01 إلى WP-10)
- **التقييمات والإشراف عليها:** تقييم واحد لكل طلب مكتمل (`uq_reviews_service_request_id`) مع منع التقييم الذاتي. ويُمكن للمدير الحامل لصلاحية `reviews:manage` إخفاء/إظهار/حذف التقييمات المخالفة في `/admin/reviews` مع **Trigger `guard_review_moderation_columns`** يمنع تماماً المساس بنص التقييم أو عدد النجوم أو هوية الكاتب.
- **لوحة الإدارة الكاملة:** 13 وحدة تشغيلية مترابطة، بحث إداري سريع (`AdminQuickSearch`)، عدّادات مهام معلقة حية (`pendingProviders`, `pendingQualifications`, `expiringRequests`, `pendingReceipts`), توثيق ذري لمقدمي الخدمات والمؤهلات مع إشعارات فورية، سجل تدقيق موحّد غير قابل للتلاعب (`admin_activity_logs`) يراكم تلقائياً تغييرات المستخدمين والأدوار والتصنيفات والمواقع والإعدادات والتوثيق والخدمات والطلبات والتقييمات، وإدارة شريط الإعلان العام ووضع الصيانة عبر `PlatformOperationsGuard`.

### 5.7 منظومة الذكاء الاصطناعي المتكاملة (Dalilak AI Ecosystem — v2.0.0) `[مؤكد من الكود]`
تتكوّن المنظومة (المبنية في `src/lib/ai/*` و`src/features/ai/*` والهجرة `048`) من ثلاثة أركان معزولة تماماً، وتلتزم بحماية حصة Supabase Free Plan (لا تخزّن نصوص المحادثات في Postgres، وتكتفي بجدول قياس رقمي مضغوط `public.ai_usage_logs` فقط عند الاستدعاءات الحية):
1. **مساعد مقدم الخدمة الذكي (`AI-02` — 5 أدوات مدمجة):**
   - `ServiceDraftAssistantPanel` (`/api/ai/provider/service-draft`) أعلى `ServiceForm`: يحوّل وصفاً بسيطاً لمسودة منظمة مقترنة بكتالوج التصنيفات الحقيقي دون اختلاق أسعار ومع زر تراجع (`Undo`).
   - `CategoryMismatchAlert` (`/api/ai/provider/category-check`) داخل `ServiceForm`: يكتشف تعارض التصنيف ويقترح التصنيف الصحيح من DB فقط دون نقل صامت.
   - `DescriptionRefineToolbar` (`/api/ai/provider/refine-description`): 8 إجراءات لتحسين الوصف والعنوان مع عرض قبل/بعد وتراجع.
   - `ProfileImproveAssistant` (`/api/ai/provider/profile-improve`) داخل `ProviderProfileForm`: تحسين النبذة والمهارات واكتشاف الحقول الناقصة دون اختلاق شهادات.
   - `CustomerReplyAssistant` (`/api/ai/provider/suggest-reply`) داخل `RequestDetails`: اقتراح ردود مهنية مبنية حصراً على بيانات الخدمة والطلب الحقيقية.
2. **مساعد العميل المحادثي متعدد المجالات (`AI-03` + `v2.0.0` Master System Instructions):**
   - مدمج في أيقونة الشات بوت العائمة (`FloatingAiChatbotWidget`) عبر الصفحات العامة وصفحات العميل، وفي صفحة مستقلة `/[locale]/assistant` (`CustomerAssistantWorkspace`).
   - يعمل بالتعليمات المركزية المُصدَرة (`DALILAK_SYSTEM_INSTRUCTIONS_VERSION = "2.0.0"`, بصمة SHA-256 `90511d48ed4680aa`) عبر `src/lib/ai/system-instructions.ts`، ويصنّف كل رسالة إلى **10 نوايا منظمة (`Zod`)**: `GENERAL_QUESTION`, `PROBLEM_SOLVING`, `PLATFORM_SUPPORT`, `SERVICE_DISCOVERY`, `PROVIDER_DISCOVERY`, `SERVICE_COMPARISON`, `FOLLOW_UP`, `NEW_TOPIC`, `CLARIFICATION`, `OTHER` مع فهم اللهجة اليمنية (`اشتي`, `باغي`, `كيف اسوي`).
   - **4 مسارات موجَّهة خادمياً:** المسار A (معرفي/دعم منصة بلا بطاقات خدمات)، المسار B (حل مشكلات عملي خطوة بخطوة بلا بطاقات)، المسار C (استكشاف خدمات/مقدمين بسؤال توضيحي واحد فقط للمعلومة الناقصة وتجاوز سؤال المدينة تلقائياً للخدمات عن بُعد)، المسار D (مقارنة واقعية تفصل صراحةً بين التقييم والتوثيق).
   - **7 أدوات خلفية للقراءة فقط (`src/features/ai/customer/tools.ts`, سقف `4` استدعاءات/دورة):** `search_services`, `search_providers`, `get_service_details`, `get_provider_profile`, `compare_providers`, `get_categories`, `get_platform_help` — بدون أي توليد SQL ومع حجب كامل لبيانات الاتصال الخاصة.
   - **عزل السياق والنتائج:** عند تغيير الموضوع تُصفَّر `activeSlots` و`activeSearchId` فوراً وتُرسَل `clearPreviousResults: true` لمسح البطاقات القديمة؛ وكل بحث يحمل `searchId` فريد و`criteriaFingerprint` (SHA-256).
   - **تدهور مرن كامل:** عند غياب `AI_API_KEY` أو تعطل المزود السحابي، يعمل المسار الهجين الحتمي بـ 100% من حراس النية والبحث والترتيب دون تعطل المنصة.
3. **محرك التوصيات الذكي الهجين (`AI-04` — `/api/ai/recommendations`):**
   - يرتّب الخدمات المنشورة بـ **10 عوامل موضوعية** تشمل المطابقة الدلالية على مستوى نص الخدمة نفسها (`serviceOwnText` و`passesDomainSanityCheck` لمنع تسرب التخصصات مثل الويب مقابل الجوال والرياضيات مقابل الإنجليزية والشعارات مقابل البرمجة)، وتقييم بايزي (Bayesian Rating يمنع تفوق تقييم واحد 5 نجوم على 15 تقييماً بـ 4.8)، وإشارات الطلب الحقيقي واكتمال الملف عبر RPC `get_recommendation_signals`، وتحييد وزن الموقع الجغرافي (`0`) للخدمات عن بُعد، والفصل الصارم بين التوثيق والتقييم، وعرض خيارات قريبة (`near`) بشفافية عند غياب التطابق التام أو الصدق التام (`no_results`) دون اختلاق.

---

## 6. قاعدة البيانات و Supabase (Database & Supabase Architecture)

> [!IMPORTANT]
> **إفصاح معرفي حرج `[غير مفحوص حياً]`:** تم استخراج كافة تفاصيل هذا القسم مباشرةً من ملفات الهجرات الـ **39** في `supabase/migrations/` ومن `src/types/database.ts` داخل المستودع بتاريخ `2026-12-02`. **لم يتم الاتصال المباشر بقاعدة بيانات Supabase الحية أثناء تحديث هذه الوثيقة**؛ وبحسب تقارير المشروع المؤرخة `2026-12-01` و`2026-12-02` (`DALILAK_ADMIN_PANEL_AUDIT.md`, `DALILAK_AI_SYSTEM_INSTRUCTIONS_REPORT.md`) كانت الهجرات والبيانات الحية مفعّلة محلياً ضد مشروع Supabase، غير أن مطابقة حالة الإنتاج الحية اليوم تتطلب تحققاً مباشراً عبر Supabase Dashboard/SQL.

### 6.1 الجداول الكاملة في المخطط `public` (23 جدولاً — RLS مفعّل على 23/23) `[مؤكد من الكود]`

| # | الجدول | الأعمدة الرئيسية (شاملة التوسعات حتى الهجرة `048`) | العلاقات (FKs) والقيود البارزة | الغرض |
| :-: | :--- | :--- | :--- | :--- |
| 1 | `locations` | `id`, `parent_id`, `level` (`city`\|`district`), `slug`, `name_ar`, `name_en`, `country_code` (`'YE'`), `latitude`, `longitude`, `sort_order`, `is_active` | ذاتي `parent_id -> locations(id)` (`RESTRICT`)، Trigger تدقيق `record_location_admin_activity` (`046`)، وحذف ذري بإعادة تعيين | كتالوج المدن والأحياء اليمنية |
| 2 | `categories` | `id`, `slug`, `name_ar`, `name_en`, `description_ar`, `description_en`, `icon_name`, `sort_order`, `is_active` | `UNIQUE(slug/name_ar/name_en)`، Trigger تدقيق `record_category_admin_activity` (`039`)، وحذف/تبديل ترتيب ذري | التصنيفات الرئيسية للخدمات |
| 3 | `subcategories` | `id`, `category_id`, `slug`, `name_ar`, `name_en`, `description_ar`, `description_en`, `icon_name`, `sort_order`, `is_active` | `category_id -> categories(id)` (`RESTRICT`), `UNIQUE(id, category_id)`، Trigger تدقيق (`039`) | التصنيفات الفرعية |
| 4 | `profiles` | `id` (`= auth.users.id`), `full_name`, `email`, `avatar_url`, `phone`, `contact_email`, `bio`, `city`, `area`, `location_id`, `role`, `preferred_locale`, `is_phone_visible`, `is_email_visible`, `is_active`, `account_status`, `suspended_at`, `suspended_by`, `suspension_reason` | `id -> auth.users(id)` (`CASCADE`), Trigger `protect_profile_privileged_columns` المحصّن بـ `users:manage` والهرمية الإدارية (`038`) | الهوية الموحدة لكل مستخدم |
| 5 | `provider_profiles` | `id`, `user_id` (`UNIQUE`), `slug` (`UNIQUE`), `display_name`, `headline_ar/en`, `bio_ar/en`, `primary_category_id`, `primary_specialization`, `skills text[]`, `experience_summary`, `location_id`, `city`, `area`, `delivery_preference`, `years_of_experience`, `verification_status`, `verified_at`, **`verified_by`, `verification_notes`, `rejection_reason`** (`040`), `is_available`, `is_published` | `user_id -> profiles(id)` (`CASCADE`), Trigger `protect_provider_privileged_columns` المحصّن بصلاحيات `providers:verify`/`manage` (`040`) | الملف المهني لمقدم الخدمة (`1:0..1`) |
| 6 | `services` | `id`, `provider_id`, `category_id`, `subcategory_id`, `location_id`, `slug` (`UNIQUE`), `title_ar/en`, `description_ar/en`, `pricing_model`, `price_amount`, `pricing_unit`, `currency_code` (`YER`), `delivery_mode`, `delivery_type`, `city`, `area`, `cover_image_url`, `status` (`draft`\|`published`\|`inactive`), `is_active` | FK مركّب `(subcategory_id, category_id)`، RLS مقيّدة بـ `services:read`/`manage` (`041`)، Trigger يزامن `is_active` | خدمات مقدمي الخدمات |
| 7 | `qualifications` | `id`, `provider_id`, `verified_by`, `title`, `institution_name`, `credential_type`, `issue_year`, `document_storage_path`, `document_file_name`, `verification_status`, `verified_at`, **`rejection_reason`** (`040`) | محجوبة بالكامل عن `anon` (تُعرض عبر `public_qualifications` فقط)، وتدار إدارياً بـ `providers:verify` (`040`) | الشهادات والمؤهلات المهنية ومستنداتها |
| 8 | `portfolio_items` | `id`, `provider_id`, `title`, `description`, `image_url`, `is_published` | `provider_id -> provider_profiles(id)` (`CASCADE`) | معرض أعمال مقدم الخدمة |
| 9 | `reviews` | `id`, `customer_id`, `provider_id`, `service_request_id` (`UNIQUE`), `rating` (`1..5`), `comment` (`5..2000`), `is_visible`, **`moderated_by`, `moderated_at`, `moderation_reason`** (`044`) | Trigger `check_review_eligibility` + Trigger `guard_review_moderation_columns` يمنع الإداري من تعديل النص/النجوم (`044`) | تقييمات العملاء المرتبطة بالطلبات |
| 10 | `service_requests` | `id`, `customer_id`, `provider_id`, `service_id`, `description`, `location`, `delivery_type`, `status` (8 حالات منذ `049`: تشمل `delivered` و`revision_requested`), `agreed_amount`, `agreed_currency`, `payment_timing` (تشمل `free_service`), **`upfront_required_amount`, `agreement_status`, `agreement_version`, `agreement_is_free`, `agreement_proposed_at/by`, `agreement_approved_at/by`, `completed_at/by`, `current_delivery_id`** (`049`) | حظر تام للإكمال الذاتي من مقدم الخدمة أو التعديل الأحادي للاتفاق المالي؛ كل الانتقالات بعد `pending` محصورة بـ RPCs ذرية مقفلة بـ `FOR UPDATE` (`049`) | طلبات الخدمة والاتفاق المالي ودورة الحياة المؤمّنة |
| 11 | `request_status_history` | `id`, `request_id`, `previous_status`, `new_status` (تشمل `delivered` و`revision_requested`), `changed_by`, `actor_type`, `reason_code` (`auto_cancelled_unaccepted`\|`admin_force_cancelled`\|`delivery_submitted`\|`revision_requested`\|`customer_confirmed_delivery`), `reason`, `metadata jsonb`, `created_at` | Append-Only بـ Trigger `prevent_request_status_history_mutation` | سجل تاريخي غير قابل للتعديل لحالات الطلب والتسليم |
| 11ب | **`request_deliveries`** *(الهجرة `049` — WP-01)* | `id`, `request_id`, `provider_id`, `submitted_by`, `version_number` (`UNIQUE(request_id, version_number)`), `delivery_mode` (`digital_files`\|`external_links`\|`in_person_proof`\|`mixed`), `summary`, `completion_proof_note`, `external_links jsonb`, `review_status` (`pending_review`\|`revision_requested`\|`accepted`), `customer_feedback`, `reviewed_by`, `reviewed_at` | غير قابل للتعديل أو الحذف (`guard_request_deliveries_integrity`)؛ الكتابة محصورة بالـ RPCs فقط؛ القراءة لأطراف الطلب و`requests:read` | إصدارات تسليم الأعمال الموثّقة ومراجعات العميل |
| 11ج | **`request_delivery_files`** *(الهجرة `049` — WP-01)* | `id`, `delivery_id`, `request_id`, `uploaded_by`, `storage_path` (`UNIQUE` — لا يُكشف للعميل), `file_name`, `mime_type` (قائمة سماح بلا HTML/SVG/EXE), `file_size` (`<= 10 MB`), `sha256_hex` | غير قابل للتعديل أو الحذف؛ الكتابة محصورة بـ `submit_request_delivery`؛ القراءة لأطراف الطلب و`requests:read` | بيانات ملفات التسليم المحفوظة في حاوية `request-deliveries` الخاصة |
| 12 | `notifications` | `id`, `recipient_id`, `type` (تشمل الطلبات، المدفوعات، التقييمات، التوثيق `verification_updated`، الإلغاء التلقائي، والإعلانات الجماعية `system_announcement`), `title`, `message`, `related_entity_id`, `is_read`, `created_at` | حُرم `INSERT` المباشر على `anon`/`authenticated`؛ مشغّلات ثنائية اللغة منذ `037` | الإشعارات الداخلية للمستخدمين |
| 13 | `admin_roles` | `id`, `user_id` (**`UNIQUE` منذ `038`**), `role` (`admin`\|`super_admin`\|`support_admin`), `permissions text[]`, `is_active`, `notes`, `assigned_by` | RLS وTrigger `guard_admin_role_assignment` يقصران الكتابة على `super_admin` فقط ويمنعان تعديل النفس أو تعطيل آخر `super_admin` (`038`, `045`) | صلاحيات وأدوار المدراء الدقيقة |
| 14 | `admin_audit_logs` | `id`, `admin_id`, `target_user_id`, `action_type`, `previous_status`, `new_status`, `reason`, `created_at` | غير قابل للتعديل/الحذف (`039`) ويُنسخ تلقائياً إلى `admin_activity_logs` | سجل تدقيق إجراءات المستخدمين التاريخي |
| 15 | **`admin_activity_logs`** *(الهجرة `039`)* | `id`, `admin_id`, `entity_type`, `entity_id`, `action_type`, `previous_data jsonb`, `new_data jsonb`, `reason`, `created_at` | **Append-Only** بـ Trigger `prevent_admin_activity_log_mutation`، صلاحية قراءة `audit:read` فقط، وسحب الكتابة المباشرة من العميل | مركز سجل التدقيق الإداري الموحّد لجميع الكيانات |
| 16 | `provider_payment_methods` | `id`, `provider_id`, `method_type`, `provider_name`, `beneficiary_name`, `account_identifier`, `account_label`, `currency_code`, `instructions`, `is_active`, `sort_order` | RLS للعميل في الطلبات المؤهلة وللإدارة عبر `can_read_admin_payments()` (`047`) | وسائل استلام التحويلات المحلية لمقدم الخدمة |
| 17 | `payment_receipts` | `id`, `request_id`, `customer_id`, `provider_id`, `payment_method_id`, `uploaded_by`, `transferred_amount`, `currency_code`, `transfer_channel_name`, `transfer_reference`, `transfer_date`, `sender_name`, `customer_note`, `receipt_storage_path`, `receipt_file_name`, `receipt_mime_type`, `receipt_file_size`, `status`, `reviewed_by`, `reviewed_at`, `rejection_reason`, `provider_review_note` | Trigger `validate_payment_receipt_lifecycle` يمنع تعديل الإيصال بعد مراجعته | إيصالات التحويلات المالية المرفوعة من العملاء |
| 18 | `payment_receipt_audit_logs` | `id`, `receipt_id`, `request_id`, `actor_id`, `actor_role`, `action`, `previous_status`, `new_status`, `reason`, `amount_snapshot`, `currency_snapshot`, `created_at` | Append-Only بـ Trigger فقط؛ قراءة إدارية عبر `can_read_admin_payments()` (`047`) | سجل تدقيق غير قابل للتلاعب لعمليات الإيصالات |
| 19 | `email_otp_challenges` | `id`, `email`, `purpose` (`login`\|`signup`\|`recovery`), `code_hash`, `salt`, `attempts`, `max_attempts` (`5`), `expires_at`, `consumed_at`, `created_at` | **صفر سياسات RLS مسموحة + سحب جميع الصلاحيات من `PUBLIC`/`anon`/`authenticated`** (وصول حصري لـ `service_role`) | تحديات OTP المشفّرة بـ HMAC-SHA256 |
| 20 | `platform_settings` *(الهجرة `036` + `046` + `047`)* | `key` (PK), `value jsonb`, `description`, `updated_by`, `created_at`, `updated_at` | يشمل `request_auto_cancel_days`, `request_policy`, `local_payment_policy`, `operations_policy`, `request_auto_cancel_last_run`؛ قراءة عامة محصورة بـ `operations_policy` فقط (`047`) | إعدادات السياسات والتشغيل القابلة للتخصيص |
| 21 | `platform_setting_audit_logs` *(الهجرة `036` + `046`)* | `id`, `setting_key`, `previous_value jsonb`, `new_value jsonb`, `changed_by`, `created_at` | Append-Only ويُنسخ تلقائياً إلى `admin_activity_logs` (`046`) | سجل تدقيق تغييرات إعدادات المنصة |
| 22 | **`system_announcements`** *(الهجرة `046`)* | `id`, `title_ar/en`, `message_ar/en`, `audience`, `recipient_count`, `sent_by`, `created_at` | يُنشئ عبر `admin_send_system_announcement` مع توزيع مجمّع في `notifications` وتجميع معدلات القراءة | سجل الإعلانات النظامية الجماعية |
| 23 | **`ai_usage_logs`** *(الهجرة `048`)* | `id`, `user_id`, `actor_scope`, `feature`, `model`, `provider_name`, `status`, `prompt_tokens`, `completion_tokens`, `total_tokens`, `estimated_cost_usd`, `latency_ms`, `locale`, `metadata jsonb`, `created_at` | قياس رقمي مضغوط فقط (**صفر نصوص محادثات أو PII**)، محجوب عن `anon`، قراءة للمالك أو `is_active_admin()` | تتبع استهلاك وتكلفة وأداء الذكاء الاصطناعي |

### 6.2 التعدادات (Enums)، المناظير (Views)، وحاويات التخزين (Storage Buckets)
- **التعدادات (9 Enums متميزة):** `platform_role`, `location_level`, `provider_verification_status`, `service_pricing_model`, `service_delivery_mode`, `provider_delivery_preference`, `qualification_type`, `qualification_verification_status`, `service_publication_status`.
- **المناظير الآمنة (2 Views مع `security_invoker = true` منذ الهجرة `032`):**
  - `public.public_profiles` ← `app_private.list_public_profiles()` (بدون هاتف أو بريد أو دور).
  - `public.public_qualifications` ← `app_private.list_public_qualifications()` (تخفي تماماً `document_storage_path`, `document_file_name`, `verified_by`).
- **حاويات التخزين (`storage.buckets` — 5 حاويات):**

| الحاوية | العامة/الخاصة | الحد الأقصى | الأنواع المسموحة | سياسة الوصول والتعديل (بعد الهجرات `034`, `040`, `047`) |
| :--- | :---: | :---: | :--- | :--- |
| `avatars` | عامة (`public = true`) | `2 MB` | JPEG/PNG/WebP | قراءة عامة؛ كتابة/تعديل/حذف للمالك النشط في `<uid>/...`. |
| `service-images` | عامة (`public = true`) | `5 MB` | JPEG/PNG/WebP | قراءة عامة؛ كتابة/تعديل للمالك وحذف للمالك أو المدير النشط. |
| `portfolio` | عامة (`public = true`) | `5 MB` | JPEG/PNG/WebP | قراءة عامة؛ كتابة/تعديل للمالك وحذف للمالك أو المدير النشط. |
| `provider-documents` | **خاصة (`public = false`)** | `5 MB` | PDF/JPEG/PNG/WebP | قراءة حصرية للمالك أو المدير المخوّل (`can_read_admin_providers()`) عبر Signed URLs؛ كتابة للمالك النشط فقط. |
| `payment-receipts` | **خاصة (`public = false`)** | `5 MB` | PDF/JPEG/PNG/WebP | قراءة حصرية لأطراف الطلب أو الإدارة المخوّلة (`can_read_admin_payments()`) عبر Signed URL (5 دقائق)؛ رفع للعميل النشط في الحالات النشطة بعد القبول (`accepted`, `in_progress`, `delivered`, `revision_requested`). |
| `request-deliveries` *(الهجرة `049`)* | **خاصة (`public = false`)** | `10 MB` (`25 MB`/طلب) | JPEG/PNG/WebP/PDF/ZIP/TXT/DOCX/XLSX/PPTX | قراءة حصرية لأطراف الطلب أو `can_read_admin_requests()` عبر Signed URL (5 دقائق)؛ رفع لمقدم الخدمة المعين فقط في `in_progress`/`revision_requested` مع فحص Magic Bytes ومنع HTML/SVG/EXE. |

### 6.3 الفهارس والمشغّلات والدوال وسياسات RLS
- **الفهارس (110 فهرساً مُعرّفاً عبر الهجرات):** تشمل فهارس B-Tree لجميع المفاتيح الأجنبية، فهارس جزئية، فهارس التصفية الإدارية (`041`, `044`, `048`)، و**6 فهارس `pg_trgm` GIN** على وثائق البحث المطبّعة (`033`).
- **المشغّلات (51 تعريف Trigger) والدوال (154 إعلان Function، `112` اسماً مميزاً):** أبرزها:
  - **المصادقة وOTP:** `handle_new_auth_user`, `get_auth_user_for_otp`, `verify_or_increment_otp_attempt`, `revoke_user_auth_sessions`.
  - **الأمن وRBAC (موسّعة في `037`–`047`):** `app_private.is_account_active` + `public.is_account_active` (المحصّنة ضد تعداد الآخرين في `037`)، `is_super_admin`, `has_admin_permission`, `can_read_admin_{providers,services,requests,reviews,payments}`, `can_manage_platform_settings`, `app_private.normalize_admin_permissions`, وحراس الأعمدة المميزة والتدقيق Append-Only.
  - **البحث والتوصيات والأعمال:** `search_marketplace` (محصّنة بحدود في `037`), `get_recommendation_signals` (`048`), `get_public_provider_contact`, `get_request_counterpart_profile`, `cancel_expired_pending_service_requests`, `admin_preview_expired_pending_requests`, `admin_execute_auto_cancel_expired_requests`, `admin_get_schema_health`.
  - **الـ RPCs الإدارية الذرية (`039`–`046`):** أكثر من 30 دالة `admin_*` مخصصة للإحصائيات، المستخدمين، الأدوار، التصنيفات، المواقع، التوثيق والمؤهلات، الخدمات، الطلبات (مع الإلغاء القسري)، التقييمات، الإعلانات الجماعية، وسجلات التدقيق.
- **سياسات RLS (223 إعلان سياسة عبر الهجرات التراكمية على 23 جدولاً + `storage.objects`):** مع **إزالة تكرار السياسات المتداخلة (`multiple_permissive_policies`)** في الهجرة `043`، وفصل `TO anon` عن `TO authenticated`، وتغليف `(select auth.uid())` لتحسين InitPlan.

### 6.4 سجل الهجرات الـ 39 بالترتيب الزمني

| # | ملفات الهجرة (`supabase/migrations/`) | الملخص |
| :-: | :--- | :--- |
| 01–10 | `20261110000001` – `000010` | التأسيس (Extensions, Enums, Locations, Categories, Profiles, Providers, Services, Storage, أساس البحث) |
| 11–16 | `20261110000016` – `000024` | `portfolio_items`، `reviews`، `service_requests`، `request_status_history`، `notifications`، `admin_roles` |
| 17–24 | `20261126000026` – `20261128000033` | الدفع المحلي (`T-050`)، `email_otp_challenges` + `recovery`، تعليق الحسابات، دوال التواصل، تحصين OTP/Views (`app_private`)، البحث المفهرس `search_marketplace` |
| 25–27 | `20261128000034` – `20261129000036` | سياسات Storage الصارمة + `revoke_user_auth_sessions`، فهارس FK وInitPlan، وسياسة الإلغاء التلقائي `platform_settings` (`T-066`) |
| 28 | `20261130000037_security_rpc_hardening_and_i18n_notifications.sql` | تحصين `search_marketplace` ضد DoS، منع تعداد `is_account_active(uuid)` عبر `app_private`، وتدويل مشغّلات إشعارات الطلبات والتقييمات (`P-02`) |
| 29 | `20261201000038_admin_rbac_hardening.sql` | فرض `UNIQUE (user_id)` على `admin_roles`، `is_super_admin()`، `has_admin_permission()`، ومنع تصعيد/تعليق المدراء (`WP-01`) |
| 30 | `20261201000039_admin_audit_and_atomic_categories.sql` | إنشاء `admin_activity_logs` غير القابل للتعديل، RPCs ذرية للتصنيفات والترتيب، وتطوير `get_admin_platform_stats` (`WP-02`) |
| 31 | `20261201000040_admin_provider_verification.sql` | أعمدة وRPCs توثيق مقدمي الخدمات والمؤهلات مع تدقيق وإشعار مترجم في معاملة واحدة (`WP-03`) |
| 32 | `20261201000041_admin_services_management.sql` | فهارس، RLS `services:read/manage`، وRPCs إدارة الخدمات الذرية (`WP-05`) |
| 33 | `20261201000042_admin_requests_management.sql` | RPCs مراقبة الطلبات والإلغاء الإداري القسري `admin_force_cancel_service_request` (`WP-06`) |
| 34 | `20261201000043_admin_rls_policy_deduplication.sql` | إزالة السياسات المتداخلة (`multiple_permissive_policies`) على `request_status_history` و`reviews` |
| 35 | `20261201000044_admin_reviews_management.sql` | أعمدة وRPCs إشراف التقييمات وTrigger حماية النص والتقييم الأصلي (`WP-07`) |
| 36 | `20261201000045_admin_roles_and_users_upgrade.sql` | RPCs إدارة أدوار الإدارة (`super_admin` فقط) وترقية فلاتر `admin_list_users` (`WP-09`) |
| 37 | `20261201000046_admin_audit_locations_announcements_settings.sql` | `system_announcements`، إدارة المواقع الذرية، مركز التدقيق، Dry-Run وفحص صحة المخطط (`WP-10`) |
| 38 | `20261201000047_admin_payments_rls_and_public_operations.sql` | تضييق RLS المدفوعات على `can_read_admin_payments()` وإتاحة قراءة `operations_policy` عاماً بأمان (`WP-08`) |
| 39 | `20261202000048_ai_ecosystem.sql` | إنشاء `public.ai_usage_logs` (رقمية بلا نصوص محادثات) وRPC `get_recommendation_signals` (`AI-01`/`AI-04`) |
| 40 | `20261203000049_wp01_order_lifecycle_payment_gates_delivery.sql` | **حزمة WP-01 (جاهزة ولم تُطبّق على الإنتاج بعد بانتظار التفويض):** آلة الحالات من 8 حالات، الاتفاق المالي المقفل، بوابات الدفع الدقيقة (`compute_request_payment_gate`)، منع تكرار مراجع الحوالة، جدولا `request_deliveries` و`request_delivery_files`، حاوية `request-deliveries` الخاصة، و7 RPCs ذرية مقفلة بـ `FOR UPDATE` (انظر `DALILAK_WP01_ORDER_DELIVERY_PAYMENT_REPORT.md`) |

---

## 7. الأمان والتحصين السيبراني (Security & Hardening Analysis)

### 7.1 الضوابط الأمنية المثبتة في الشيفرة `[مؤكد من الكود]`
1. **ترويسة `Content-Security-Policy (CSP)` ديناميكية بـ Nonce لكل طلب (`P-03`):** `src/middleware.ts` يولّد Nonce عشوائياً (`16` بايت Base64) لكل طلب HTTP ويحقن `script-src 'self' 'nonce-<...>' 'strict-dynamic'`, `object-src 'none'`, `frame-ancestors 'self'`, `base-uri 'self'`, `form-action 'self'`، ويربط السكربت المضمّن الوحيد في المشروع (`THEME_INIT_SCRIPT` في `src/app/[locale]/layout.tsx:122-126`) بـ `nonce={nonce}`، مع `upgrade-insecure-requests` تلقائياً على Vercel.
2. **محدد معدل موزع ومبني على IP (`P-03` + `AI-01`):** `src/lib/security/rate-limit.ts` ينفّذ عداد نافذة ثابتة ذرياً عبر Lua Script على Upstash Redis REST (`3s` timeout) مع تراجع آمن إلى مخزن ذاكرة محدود (`5,000` مفتاح)، مطبّق على `/api/search`، جميع أفعال المصادقة وOTP (`login`, `register`, `forgot`, `resend-otp`, `verify-otp`)، وجميع نقاط `/api/ai/*` بسياسات منفصلة للزوار والمسجلين.
3. **التحقق الخادمي الموحّد من الجلسات (No Trust in Client + Fail-Closed):** استخدام `supabase.auth.getUser()` فقط في Middleware وجميع الحراس؛ وإبطال الجلسة فوراً عند أي حساب موقوف أو غائب (`is_active !== true` أو `account_status === 'suspended'`)، مع إبطال جلسات Auth فورياً عبر `revoke_user_auth_sessions`.
4. **نظام RBAC إداري متكامل ثلاثي الرتب محمي على 3 طبقات (`WP-01` إلى `WP-10`):** فصل صارم بين `super_admin` و`admin` و`support_admin` عبر `UNIQUE (user_id)`، ومنع تصعيد الصلاحيات الذاتي، ومنع تعديل النفس أو تعطيل آخر `super_admin` نشط، وتطبيق 20 صلاحية دقيقة في الواجهة و`requireAdminPermission` وPostgreSQL RLS/RPCs (بما فيها `can_read_admin_payments()` في المدفوعات وتغطية `admin_roles` في `verifyRequestPaymentParticipant`).
5. **تحصين دوال RPC ضد DoS والتعداد (`P-02`, الهجرة `037`):** سقف صارم لمصفوفات `search_marketplace` (`p_tokens <= 12`, `p_city_aliases <= 10`, `v_offset <= 5000`)؛ ونقل الفحص الخام إلى `app_private.is_account_active` مع قصر `public.is_account_active(uuid)` على `auth.uid()` أو `is_active_admin()` فقط.
6. **تحصين المصادقة وOTP و`auth/callback` (`P-03`):**
   - `HMAC-SHA256` مملّح بـ `OTP_HASH_SECRET`، RPC ذري قافل للصف ضد TOCTOU، ومهلة `10s` وتنقيح أخطاء لطلب Resend في `otp-mailer.ts`.
   - تخفيف تعداد الحسابات (`SEC-06`) في `forgotPasswordAction` و`resendEmailOtpAction` (لوضع `recovery`).
   - قفل Origin التحويل في `auth/callback/route.ts` على `NEXT_PUBLIC_SITE_URL` في الإنتاج (`SEC-08`) مع `sanitizeRedirectPath`.
   - فحص الجلسة خادمياً في `/reset-password` قبل عرض النموذج.
7. **أمن منظومة الذكاء الاصطناعي (`AI-01` + `v2.0.0`):**
   - عزل خادمي كامل (`import "server-only"` + منع `NEXT_PUBLIC_AI_API_KEY` في `env.ts`).
   - حارس حقن أوامر ثنائي اللغة (`detectPromptInjection`) يرفض محاولات سرقة الأسرار أو تجاوز التعليمات بـ `HTTP 400` خلال `< 15ms` قبل الوصول للنموذج.
   - عزل مدخلات المستخدم داخل `<untrusted_user_message>` ومخرجات الأدوات داخل `<untrusted_tool_result_*>`.
   - حظر توليد SQL، قصر الأدوات السبع على القراءة فقط بسقف `4` استدعاءات/دورة، حذف الهواتف والإيميلات الخاصة، تنقيح الأسرار (`redactAiSecrets`)، ومراقبة السقف اليومي (`AI_DAILY_BUDGET_USD`).
8. **عزل مفاتيح `service_role` وتنقيح الخصوصية في Sentry:** استخدام `createSupabaseAdminClient()` محصور في **6 ملفات خادم فقط** (`authentication/actions.ts`, `authentication/otp-service.ts`, `admin/users/actions/user-management-actions.ts`, `notifications/server/create-notification.ts`, `requests/server/auto-cancel-expired-requests.ts`, `ai/server/usage-logger.ts`). وفحص جميع مجلدات الكود والوثائق والهجرات والاختبارات وCI أثبت وجود **`0` أسرار مسربة**. كما يحجب `scrubSentryEvent` جميع كلمات المرور والـ OTP والـ JWT والـ Cookies والـ PII قبل إرسال أي حدث.
9. **أمان الملفات والـ Cron والترويسات:** فحص Magic Bytes للإيصالات، حاويتان خاصتان (`provider-documents`, `payment-receipts`) بـ Signed URLs قصيرة العمر، مقارنة ثابتة الزمن لـ `CRON_SECRET`، وترويسات `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `HSTS`.

### 7.2 الفجوات الأمنية المتبقية ونقاط التدقيق الحرجة (Remaining Security Gaps for Auditor)

| الخطورة | الفجوة / نقطة التدقيق | الدليل الدقيق في الكود `[مؤكد من الكود]` | الأثر المحتمل والتوصية |
| :---: | :--- | :--- | :--- |
| **متوسطة (Medium)** | **تفعيل Upstash Redis في الإنتاج لعدم الاعتماد على Fallback الذاكرة** | `UPSTASH_REDIS_REST_URL` و`UPSTASH_REDIS_REST_TOKEN` غير مضبوطَين في `.env.local`، وحالتهما في Vercel Production `[غير مفحوص حياً]`. | في النشر متعدد الحاويات على Vercel، يُضعف Memory Fallback صرامة Rate Limit عبر الحاويات. يُوصى بضبط Upstash Redis في Vercel Production. |
| **متوسطة (Medium)** | **التحقق من تزامن متغيرات الإنتاج والهجرات حتى `048`** | المستودع يضم 39 هجرة و`vercel.json` وSentry وAI وUpstash؛ بينما لوحة Vercel وSupabase الإنتاجية `[غير مفحوص حياً]` في هذه الجلسة. | غياب أي متغير (`CRON_SECRET`, `AI_API_KEY`, `OTP_HASH_SECRET`, `NEXT_PUBLIC_SENTRY_DSN`) أو تأخر هجرة يقلّص الأمان أو يعطّل Cron/AI. |
| **منخفضة (Low)** | **كشف وجود البريد عند إنشاء الحساب (`registerAction`)** | `src/features/authentication/actions.ts:300-309` لا يزال يعيد `EMAIL_ALREADY_REGISTERED` عمداً لتجربة المستخدم (بخلاف `forgotPasswordAction` المحصّنة)، وهو مقيّد حالياً بـ IP Rate Limit (`enforceAuthIpRateLimit("register")`). | مخاطرة تعداد محدودة ومقبولة عملياً في معظم التطبيقات؛ يمكن تعزيزها بـ Turnstile/CAPTCHA مستقبلاً عند الحاجة. |
| **منخفضة (Low)** | **استخدام `style-src 'self' 'unsafe-inline'` في CSP** | `src/middleware.ts:76` يسمح بـ `'unsafe-inline'` للأنماط لدعم متغيرات الأنماط المضمّنة ومكونات Radix/Motion. | ممارسة شائعة وآمنة نسبياً مقارنة بـ `script-src` المقفول بـ Nonce، ويمكن تشديدها لاحقاً بـ hashes عند الاستغناء عن الأنماط المضمّنة. |
| **تحتاج فحصاً** | **فحص اعتماديات `npm audit --omit=dev`** | تعذّر إكمال `npm audit` المباشر ضد سجل npm الخارجي في هذه الجلسة (انقطاع/بطء اتصال بالسجل)، وأُضيفت حزمة `@sentry/nextjs ^11.20.0` حديثاً. | يُوصى بتشغيل `npm audit --omit=dev` في بيئة متصلة بالسجل أو إضافته كخطوة دورية في CI. |

---

## 8. تحليل الأداء (Performance Analysis)

### 8.1 القياسات الفعلية لبناء الإنتاج المحلي (`next build` — `2026-12-02`) `[مؤكد من الكود]`
تم تنفيذ `npm run build` محلياً بتاريخ `2026-12-02` على Next.js `15.5.29`: نجح البناء الكامل في **`19.7s`** لتوليد **`93/93`** صفحة ثابتة + جميع المسارات الديناميكية و12 Route Handler دون أخطاء أو تحذيرات:

| المسار | حجم First Load JS (`2026-11-29`) | حجم First Load JS اليوم (`2026-12-02`) | الملاحظة التحليلية |
| :--- | :---: | :---: | :--- |
| **Shared JS Chunk** | `103 kB` | **`103 kB`** | ثابت ومنضبط رغم إضافة منظومة الذكاء الاصطناعي و13 وحدة إدارية. |
| **Middleware** | — | **`195 kB`** | يشمل Nonce CSP + `next-intl` + Session/Admin Proxy الموحّد. |
| **البحث الشامل `/[locale]/search`** | `290 kB` | **`194 kB`** *(انخفاض `-96 kB`)* | ثمرة تحسينات `P-05` والتحميل المؤجل و`optimizePackageImports`. |
| **إدارة التصنيفات `/[locale]/admin/categories`** | `283 kB` | **`152 kB`** *(انخفاض `-131 kB`)* | خفض ضخم بتفكيك الجداول والنماذج وتقليص الاعتماديات. |
| **المساعد الذكي `/[locale]/assistant`** | غير موجود | **`177 kB`** | خفيف جداً ومناسب للجوال. |
| **تسجيل الدخول `/[locale]/login`** | `180 kB` | **`182 kB`** | خفيف ومستقر. |
| **الصفحة الرئيسية `/[locale]`** | `203 kB` | **`228 kB`** *(+25 kB)* | زيادة طفيفة مبررة بدمج `FloatingAiChatbotWidget`؛ ولا تزال أقل بـ 42% من ما قبل T-061 (`393 KB`). |
| **دليل مقدمي الخدمات `/[locale]/providers`** | `242 kB` | **`243 kB`** | مستقر مع تقييمات حقيقية وترقيم خادمي. |
| **دليل الخدمات `/[locale]/services`** | `243 kB` | **`245 kB`** | مستقر. |
| **لوحة الإدارة `/[locale]/admin/dashboard`** | — | **`207 kB`** | خفيف رغم غنى المؤشرات والبحث السريع وعدادات المهام. |
| **المستخدمون/الأدوار `/admin/users` و`/roles`** | — | **`263 kB`** | متوسط ومقبول لجداول الإدارة التفاعلية. |
| **إضافة/تعديل خدمة `/provider/services/new`** | — | **`298 kB`** | يحمل النموذج الكامل + 3 أدوات ذكاء اصطناعي + رفع الصور. |
| **الملف المهني `/[locale]/workspace/profile`** | — | **`319 kB`** | الأثقل حالياً لدمجه نموذج الملف + المؤهلات + الرفع + مساعد تحسين الملف الذكي. |

### 8.2 التحسينات الأدائية المنجزة مقارنة بـ `2026-11-29` `[مؤكد من الكود]`
1. **إزالة الاستدعاء المزدوج في Middleware الإدارة (`P-05`):** يمرّر `src/middleware.ts` نتيجة `sessionResult` (`user`, `profile`, `supabase`, `sessionChecked`) مباشرة إلى `handleAdminProxy`، مما ألغى استدعاء `getUser()` و`profiles` المكرر على `/admin/*`.
2. **بث الإشعارات خادمياً في الرئيسية (`P-05`):** تمرّر `src/app/[locale]/page.tsx` الإشعارات الأولية للمستخدم المسجل بدل إطلاق Server Action إضافي بعد التحميل.
3. **تجميع عدادات التصنيفات في SQL (`P-05` + `WP-02`):** استُبدلت حلقات السحب بـ 1,000 صف في JS باستعلامات SQL وRPCs ذرية (`get_admin_platform_stats`, `admin_list_*`).
4. **تفعيل `optimizePackageImports` لـ 11 حزمة** (`lucide-react`, `motion`, و9 حزم `@radix-ui/*`) وترويسات `immutable` لمدة سنة للخطوط والشعارات في `next.config.ts`.
5. **تسريع بحث الذكاء الاصطناعي بنسبة `30.2%` (`df3a3b6`):** حصر الاستعلامات الموازية في `recommendations/queries.ts` بأهم 3 كلمات غير مكررة خفّض متوسط زمن البحث الحي ضد Supabase من `4,057ms` إلى `2,833ms` `[مرجع تاريخي سابق: DALILAK_AI_FINAL_QA_REPORT.md]`.

### 8.3 ملاحظات الأداء المتبقية وما يحتاج قياساً حياً
- **توزيع Client vs Server Components `[مؤكد من الكود]`:** تحسّنت النسبة إلى **`31.6%`** Client (`162`) مقابل **`68.4%`** Server/Shared (`351`) — مقارنة بـ `36.3%` سابقاً.
- **الصور (`next/image` vs `<img>`) `[مؤكد من الكود]`:** `next/image` في **14 ملفاً** (`AVIF`/`WebP`)؛ و`<img>` خام في **7 ملفات** فقط كلها مبررة تقنياً (معاينات `blob:` المحلية، الروابط الموقّعة القصيرة في صفحات الدفع والمؤهلات للعميل/مقدم الخدمة/الإدارة، وبديل `avatar.tsx`).
- **فرص التحسين المتبقية `[مُستنتج تحليلياً]`:**
  1. **زمن استجابة المحادثة الذكية السحابية (`4.4s–12.7s`):** عند تتابع نداءين إلى OpenRouter (تحليل النية + توليد الرد) مع استعلام Supabase (`ap-southeast-2`). يمكن خفضه ~50% بتجاوز نداء LLM لتحليل النية عندما تكون ثقة المصنّف الحتمي `>= 0.93`.
  2. **تأجيل تحميل لوحات AI لمقدم الخدمة (`next/dynamic`):** مسارات `/workspace/profile` (`319 kB`) و`/provider/services/new` (`298 kB`) يمكن تقليصها بتحميل لوحات مساعد الذكاء الاصطناعي ديناميكياً عند التوسيع.
  3. **بقاء 3 مكتبات حركة/تمرير (`motion` في 12 ملفاً + `gsap`/`lenis` المؤجلين في الرئيسية):** قابلة للتوحيد المستقبلي.
  4. **قياسات Core Web Vitals الحية `[غير مفحوص حياً]`:** لم تُقَس مؤشرات Lighthouse/CrUX على `https://dalilak-ye.vercel.app` بعد نشر آخر الحزم.

---

## 9. نظام التصميم وتجربة المستخدم (Design System & UX)

### 9.1 الهوية البصرية ونظام الألوان (`src/config/theme.ts` و`src/styles/globals.css`) `[مؤكد من الكود]`
تعتمد «دليلك» هوية **Petrol Blue & Silver (الأزرق البترولي والفضي)** بمتغيرات CSS دلالية في Tailwind CSS v4 لـ `:root` الفاتح و`.dark` الداكن، مع خط **Cairo** محلياً (`public/fonts/cairo-arabic.woff2` و`cairo-latin.woff2`، مخبأ `immutable`) وتبديل Light/Dark خالٍ من الوميض (`Zero-FOUC`) عبر سكربت `<head>` محمي بالـ Nonce CSP (`dalilak-theme`).

| الدور البصري | الوضع الفاتح (`Petrol Daylight & Silver`) | الوضع الداكن (`Deep Petrol & Luminous Silver`) |
| :--- | :--- | :--- |
| **الخلفية الرئيسية (`--background`)** | `#F4F7F8` (Cool White) | `#0A151B` (Deep Ocean Petrol) |
| **الخلفية الثانوية (`--surface`)** | `#EAF0F2` (Cool Mist) | `#10232C` (Petrol Night) |
| **البطاقات (`--card`)** | `#FFFFFF` (Pure White) | `#142B35` (Petrol Slate) / مرتفع `#193744` |
| **النص الأساسي / الثانوي** | `#102A36` (Deep Petrol) / `#52666F` | `#F4F7F8` / `#B1C2C9` |
| **العلامة الأساسية / الثانوية** | `#17485A` (Primary Petrol) / `#34798A` | `#34798A` / `#4B91A1` / لمسة `#78B2BE` |
| **الحدود والفضي (`--border` / Silver)** | `#D5E0E4` / `#C5D4D9` | `#29434D` |

### 9.2 الهوية الهندسية السداسية، النماذج، وتجربة الجوال أولاً (`P-06`, `P-07`, `95ddacd`)
- **الهوية السداسية (T-067):** لبنات SVG خفيفة خالية من JS في `src/components/shared/geometric/`، شبكة التصنيفات السداسية (`HoneycombCategoryGrid`)، ورحلة «كيف يعمل دليلك» المتصلة من 4 خطوات.
- **توحيد النماذج والتحقق (T-064 + P-07 + `95ddacd`):** نجمة واضحة للحقول المطلوبة، رسائل Inline ثنائية اللغة، تمرير تلقائي لمنتصف الشاشة عند الخطأ (`focusFirstInvalidField`)، و**استبدال 100% لجميع عناصر `<select>` الخام** (`0` عنصر `<select>` خام في كامل `src/`) بمكون `Radix Select` الموحّد.
- **تجربة الجوال أولاً عبر كامل المنصة (`P-06` + `P-07` + `WP-01..10`):**
  - تحسين رحلة طلب الخدمة وتنسيق الدفع المحلي ورفع الإيصالات على شاشات الجوال (`360px` / `393px`).
  - ترقية كافة جداول لوحة الإدارة (`UserTable`, `CategoryTable`, وكافة الوحدات الـ 13) إلى تصميم متجاوب ببطاقات مخصصة للجوال دون تجاوز أفقي.
  - إضافة تجربة شات بوت عائم غير متطفلة (`FloatingAiChatbotWidget`) وصفحة `/[locale]/assistant` متجاوبة باللغتين مع عزل مرئي لبطاقات الخدمات عن فقاعات النص وزر «موضوع جديد».
  - دعم شريط الإعلان العام ووضع الصيانة التلقائي (`PlatformOperationsGuard`) عبر التخطيطات غير الإدارية.

---

## 10. التدويل والوصولية (i18n & Accessibility)

### 10.1 التدويل واللغات (`next-intl ^4.14.9`) `[مؤكد من الكود]`
- **اللغات والاتجاهات:** العربية (`ar` — افتراضي، `dir="rtl"`) والإنجليزية (`en` — `dir="ltr"`). جميع المسارات مسبوقة باللغة، والجذر `/` يحوّل تلقائياً إلى `/ar`.
- **التطابق التام في ملفات الترجمة (مراقَب آلياً في GitHub Actions CI):**
  - `messages/ar.json`: **37 نطاقاً**، **3,966 مفتاحاً** (`341,747` بايت).
  - `messages/en.json`: **37 نطاقاً**، **3,966 مفتاحاً** (`260,289` بايت).
  - **المفاتيح المفقودة في EN:** `0` | **المفاتيح المفقودة في AR:** `0` | **القيم الفارغة:** `0`.
- **النطاقات الـ 37:** `Common`, `Navigation`, `Authentication`, `Errors`, `Validation`, `ProviderProfile`, `UserProfile`, `Dashboard`, `Categories`, `Services`, `Profile`, `DesignSystem`, `Pagination`, `Search`, `Portfolio`, `Reviews`, `Requests`, `Notifications`, `CustomerDashboard`, `ProviderDashboard`, `Admin`, `AdminUsers`, `AdminCategories`, `AdminProviders`, `Home`, `ContactActions`, `Payments`, `AdminServices`, `AdminRequests`, `AdminSettings`, `AdminReviews`, `AdminPayments`, `AdminRoles`, `AdminAuditLogs`, `AdminLocations`, `AdminAnnouncements`, `Ai`.
- **إغلاق فجوات التدويل السابقة:** تم تدويل شارة الدور في `admin-header.tsx` (`getAdminRoleLabel`)، وتدويل رسائل التحقق وحجم الملف في `portfolio-form.tsx` و`portfolio-actions.ts`، وتدويل مشغّلات الإشعارات في SQL وفق `profiles.preferred_locale` (الهجرات `037`, `040`, `042`, `046`)، ودعم اللهجة اليمنية والعربية/الإنجليزية الكاملة في منظومة الذكاء الاصطناعي.

### 10.2 الوصولية (Accessibility — WCAG 2.1 AA) `[مؤكد من الكود]`
- خصائص CSS المنطقية (`ms-`/`me-`/`ps-`/`pe-`/`start`/`end`) لتوافق RTL/LTR التام.
- مصيدة التركيز (`src/lib/utils/focus-trap.ts`) وسمة `inert` للأدراج والنوافذ المنبثقة.
- وجود **`SkipToContentLink`** في جميع التخطيطات الأربعة: `PublicShell`, `DashboardShell`, `AdminShell`, و**`AuthShell` (أُضيف في `P-07`)**.
- رفع تباين أزرار الإجراءات المدمرة (بما فيها زر الحذف في `category-table.tsx` والوضع الداكن) لتحقيق **`>= 4.5:1` (WCAG AA)** (`P-07`).
- توحيد 100% للقوائم المنسدلة بـ `Radix Select` القابلة للتنقل بلوحة المفاتيح (`0` `<select>` خام).
- احترام كامل لـ `prefers-reduced-motion: reduce` عبر `use-prefers-reduced-motion.ts`، `<MotionConfig reducedMotion="user">`، وإيقاف `lenis`/`gsap`.

---

## 11. الاختبارات وجودة الكود (Testing & Code Quality)

### 11.1 أوامر التحقق والجودة ونتائجها الفعلية اليوم (`2026-12-02`) `[مؤكد من الكود]`

| الأمر | الأداة | ما يتحقق منه | النتيجة المباشرة المؤكدة (`2026-12-02`) |
| :--- | :--- | :--- | :--- |
| `npm run typecheck` | `tsc --noEmit` | فحص TypeScript الصارم (`strict`, `noUncheckedIndexedAccess`, `noImplicitOverride`) مع `0` تجاوزات `supabase: any` | **نجح (Exit 0) — 0 أخطاء** |
| `npm run lint` | `eslint` (v9 + قواعد الحدود المعمارية) | جودة Next.js/React/TS + منع انتهاك حدود الاستيراد بين الطبقات | **نجح (Exit 0) — 0 أخطاء، 0 تحذيرات** |
| `npm run test:unit` | Node.js 24 Native Test Runner (`node --test`) | اختبارات الوحدة والعقود الأمنية وRBAC وWP-02..10 وAI والأخطاء وMagic Bytes وRate Limit (`19` ملفاً) | **نجح (Exit 0) — 208/208 ناجح في 60 مجموعة (`1.86s`)** |
| `npm run build` | `next build` | بناء الإنتاج الكامل لجميع المسارات والمكونات | **نجح (Exit 0) — 93/93 صفحة ثابتة + كل المسارات الديناميكية وAPI (`19.7s`)** |
| `npm run test:e2e` | `@playwright/test` (`desktop-chromium` + `mobile-chromium`) | 20 ملف Spec (146 حالة `test()`): عام، وصولية، أمان، لوحة الإدارة، المدفوعات، المساعد الذكي | `[مرجع تاريخي 2026-12-02]`: نجح جناح `ai-assistant` + `security` (`26/26`) وجناح العام؛ الاختبارات الكتابية تتطلب `.env.e2e` و`E2E_ALLOW_WRITES=1` |
| **GitHub Actions CI** | `.github/workflows/ci.yml` | يعمل تلقائياً على `push` إلى `main` و`pull_request` (Node 24): `npm ci` → تطابق i18n → `typecheck` → `lint` → `test:unit` → `build` | **مُعدّ ومفعّل في المستودع** |

### 11.2 جرد اختبارات الوحدة (`tests/unit/` — 19 ملفاً، 208 اختبارات تنفيذية في 60 مجموعة) `[مؤكد من الكود]`
- **الإدارة وRBAC (`10` ملفات):** `admin-permissions.test.ts` (WP-01 RBAC وهرمية التعليق)، `admin-wp02.test.ts` إلى `admin-wp10.test.ts` (عقود التصنيفات الذرية، الإحصائيات، التوثيق، الخدمات، الطلبات والإلغاء القسري، التقييمات، المدفوعات، الأدوار، المواقع، الإعلانات، والتدقيق).
- **منظومة الذكاء الاصطناعي (`5` ملفات):** `ai-infrastructure.test.ts` (الصمود ضد Timeout/503/ECONNRESET/JSON/Zod والأمان)، `ai-provider-assistant.test.ts`، `ai-customer-assistant.test.ts` (تغطية شاملة لمسارات الحوار وتراجع الـ 11 خللاً)، `ai-recommendations.test.ts` (التقييم البايزي، الطلب الحقيقي، تحييد الموقع للخدمات عن بُعد، ومنع التسرّب)، `ai-system-orchestration.test.ts` (التعليمات المركزية `v2.0.0`، الأدوات السبع، والموجه).
- **الأمان ومعالجة الأخطاء الأساسية (`4` ملفات):** `classify-error.test.ts`، `rate-limit.test.ts`، `receipt-magic-bytes.test.ts`، `sanitize-redirect-path.test.ts`.

### 11.3 جرد اختبارات Playwright E2E (`tests/e2e/` — 20 ملف Spec، 146 حالة `test()`) `[مؤكد من الكود]`

| المجموعة | الملفات وعدد `test()` | التغطية الرئيسية |
| :--- | :--- | :--- |
| **الإدارة الشاملة (9 ملفات — 65 اختباراً)** | `admin-access` (9), `admin-shell` (7), `admin-providers` (7), `admin-services` (6), `admin-requests` (7), `admin-payments` (6), `admin-reviews` (6), `admin-roles` (6), `admin-workflows` (11) | حراسة المسارات، الهيكل الإداري، التوثيق، الخدمات، الطلبات، المدفوعات، التقييمات، الأدوار، والمواقع/الإعلانات/التدقيق/الإعدادات |
| **الذكاء الاصطناعي والأمان (2 ملفان — 15 اختباراً)** | `ai-assistant.spec.ts` (7), `security.spec.ts` (8) | الشات بوت العائم وصفحة `/assistant` باللغتين على سطح المكتب والجوال، ترويسات الأمان وNonce CSP، خلو الحزم من `service_role`، ورفض `/api/cron/*` و`/.env*` |
| **التدفقات الأساسية والمدفوعات (9 ملفات — 66 اختباراً)** | `accessibility-responsive` (13), `auth` (9), `provider-dashboard` (9), `provider-discovery` (9), `payments` (6), `service-details` (6), `customer-dashboard` (5), `service-requests` (5), `notifications` (4) | الاستجابة والوصولية وRTL/LTR، المصادقة، لوحات العميل ومقدم الخدمة، الاكتشاف، الدفع المحلي، دورة الطلب والتقييم، والإشعارات |

### 11.4 فجوات الاختبار المتبقية
- **غياب بيئة Staging معزولة لتشغيل الاختبارات المصادَقة والكتابية (`E2E_ALLOW_WRITES=1`):** اختبارات الكتابة الكاملة في Playwright (إنشاء طلب، رفع إيصال، توثيق، إجراءات إدارية كتابية) مبرمجة وجاهزة لكنها تُتخطّى تلقائياً عند غياب حسابات Staging في `.env.e2e`.
- **جودة الشيفرة:** وصلت تجاوزات `supabase: any` إلى **`0`** (بعد أن كانت ~19 في `2026-11-29`)، وتعليقات `TODO`/`FIXME`/`HACK` إلى **`0`**.

---

## 12. الأخطاء والمشاكل المعروفة والديون التقنية (Known Bugs, Issues & Tech Debt)

- **فحص `TODO` / `FIXME` / `HACK` في `src/`:** **`0` تعليقات** `[مؤكد من الكود]`.
- **فحص `supabase: any` في `src/`:** **`0` تطابقات** `[مؤكد من الكود]`.
- **فحص `<select>` خام في `src/`:** **`0` عناصر** `[مؤكد من الكود]`.

### 12.1 سجل إغلاق المشكلات السابقة (المشاكل المفتوحة بتاريخ `2026-11-29` التي أُغلقت بالكامل) `[مؤكد من الكود]`
تم التحقق مباشرةً في الكود من إغلاق **جميع المشكلات الـ 13** التي كانت مفتوحة في الإصدار السابق للوثيقة:
- ✅ **P0 `/workspace` (`BUG-01`):** أُصلح في `ee7549c` — المسودات `isPublished === false` تبقى داخل معالج التفعيل.
- ✅ **P1 دفع منظومة `T-071` وإضافة Sentry:** أُنجزت في `6d4036b` (`@sentry/nextjs` + `src/instrumentation.ts` + تنقيح الخصوصية).
- ✅ **P1 الفجوات الأمنية الأربع:** أُغلقت في `P-02` (`df839ac`, الهجرة `037`) و`P-03` (`775b211`) — Nonce CSP، Upstash/Memory Rate Limit، حدود `search_marketplace`، حماية `is_account_active`، anti-enumeration في recovery/resend، Origin lock في `auth/callback`، مهلة 10s لـ Resend، والتحقق المسبق للجلسة في `/reset-password`.
- ✅ **P2 إحصائيات الـ 50 طلباً، تسعير `custom_quote`، مسح `location_id`، `admin_roles` في المدفوعات، واكتشاف `/categories/[slug]` و`/providers`:** أُغلقت بالكامل في `P-04` (`104636e`) و`P-03`.
- ✅ **P2 تكرار Auth في Middleware الإدارة وحلقات عدّ التصنيفات وحزم JS:** أُغلقت بالكامل في `P-05` (`321d4d2`).
- ✅ **P3 رسائل معرض الأعمال، شارة `admin-header`، نص `/requests/new`، fallback `audit-`، `SkipToContentLink` في `AuthShell`، تباين الحذف، الكود الميت، القوائم المنسدلة الخام، والمجلدات الفارغة:** أُغلقت جميعاً في `P-04`, `P-07`, `P-08`, `95ddacd`, و`WP-01..10`.
- ✅ **وحدات الإدارة الـ 4 المعلقة (`isComingSoon`) + ثغرات `ADM-SEC-01..03`:** أُغلقت وتوسّعت إلى 13 وحدة مكتملة في `ad03109` (الهجرات `038`–`047`).

### 12.2 سجل الملاحظات والمهام التشغيلية المفتوحة حالياً (`2026-12-02`)

| الأولوية | الملاحظة / الدين التقني | الموقع أو المصدر | الحالة الراهنة |
| :---: | :--- | :--- | :--- |
| **P1 (تشغيلي — الإنتاج)** | **مزامنة متغيرات البيئة الجديدة في Vercel Production وتأكيد تطبيق الهجرات حتى `048` حياً:** يلزم التحقق من ضبط `AI_API_KEY` (وبقية `AI_*`), `CRON_SECRET`, `NEXT_PUBLIC_SENTRY_DSN` (+ `SENTRY_ORG/PROJECT/AUTH_TOKEN`), و`UPSTASH_REDIS_REST_URL/TOKEN` على `dalilak-ye.vercel.app` والتحقق من تطبيق الهجرات `037`–`048` على Supabase الإنتاجي. | لوحة Vercel + Supabase Production | **بانتظار التحقق المباشر `[غير مفحوص حياً]`** |
| **P2 (تحسين AI `v2.0.1`)** | **إعادة صياغة الروابط النسبية أحياناً من النموذج السحابي (`ORCH-08`):** عند تلخيص مخرجات `get_platform_help` عبر `openai/gpt-4o-mini` قد يحوّل المسار النسبي `/ar/services` إلى رابط افتراضي (`https://www.dalilak.com/ar/services`). | `src/lib/ai/system-instructions.ts` / `src/features/ai/customer/response-generator.ts` | **موثّق في `DALILAK_AI_SYSTEM_INSTRUCTIONS_REPORT.md` — مؤجل لـ `v2.0.1`** |
| **P2 (أداء AI)** | **زمن استجابة `4.4s–12.7s` في المسارات التي تتابع نداءين إلى OpenRouter + استعلام Supabase (`ap-southeast-2`):** يمكن تجاوز نداء LLM لتصنيف النية عندما تكون ثقة المصنّف الحتمي `>= 0.93`. | `src/features/ai/customer/intent-detector.ts` | **فرصة تحسين موثّقة** |
| **P2 (اختبارات)** | **توفير بيئة Staging معزولة لتشغيل اختبارات Playwright الكتابية (`E2E_ALLOW_WRITES=1`)** بشكل آلي قبل الإصدارات. | `tests/e2e/` + `.env.e2e` | **مفتوح — قرار بنية تحتية** |
| **P3 (أداء / حزم)** | **حجم First Load JS لمسارَي `/workspace/profile` (`319 kB`) و`/provider/services/new` (`298 kB`) + تداخل 3 مكتبات حركة/تمرير (`motion`, `gsap`, `lenis`).** | `src/features/ai/provider/components/`, `src/lib/{motion,gsap}.ts` | **فرصة تحسين تدريجية** |
| **P3 (بيانات حية)** | **تصحيح تصنيف خدمتين في قاعدة البيانات الحية** (خدمة برمجة مصنفة تحت التعليم وخدمة شعارات مصنفة تحت التقنية) عبر `/admin/services` `[مرجع تاريخي سابق: DALILAK_AI_ASSISTANT_REBUILD_REPORT.md]`. | بيانات Supabase الحية (ليست خللاً في الكود) | **مهمة إدارية بسيطة عبر `/admin/services`** |
| **P3 (أمان اعتماديات)** | **تشغيل `npm audit --omit=dev`** في بيئة متصلة بسجل npm للتحقق من خلو الحزم الإنتاجية (خاصة بعد إضافة `@sentry/nextjs`). | `package.json` / `package-lock.json` | **لم يكتمل في هذه الجلسة (بطء/تعذر اتصال السجل)** |

### 12.3 حالة تزامن الوثائق الأخرى في المستودع (Doc-vs-Code Drift) `[مؤكد من الكود]`
يجب على أي مراجع الانتباه إلى التفاوت الزمني بين وثائق مجلد `docs/` والتقارير الجذرية مقارنةً بالشيفرة الحالية (`2026-12-02`):
- **الوثائق المحدّثة بالكامل حتى `2026-12-02`:**
  - `DALILAK_COMPLETE_PROJECT_DOSSIER.md` (هذه الوثيقة — محدّثة حتى Commit `7c61f34`).
  - `docs/ENVIRONMENT_VARIABLES.md` (محدّثة لتشمل متغيرات الذكاء الاصطناعي والهجرة `048`).
  - تقارير الذكاء الاصطناعي الأربعة (`DALILAK_AI_IMPLEMENTATION_REPORT.md`, `DALILAK_AI_ASSISTANT_REBUILD_REPORT.md`, `DALILAK_AI_FINAL_QA_REPORT.md`, `DALILAK_AI_SYSTEM_INSTRUCTIONS_REPORT.md`, وملحق المحادثات `DALILAK_AI_CONVERSATION_TEST_REPORT.md`).
- **وثائق سابقة لأوانها (Predating WP-01..WP-10 & AI `048`):**
  - `docs/PRODUCTION_CHECKLIST.md`: محدّثة حتى `P-08` (الهجرة `037`، 20 جدولاً، 23 اختبار وحدة، 65 مساراً) — وتسبق توسعة لوحة الإدارة (`038`–`047`) والذكاء الاصطناعي (`048`) و`208` اختبار وحدة و`93` صفحة ثابتة.
  - `docs/{ARCHITECTURE,AUTHENTICATION,DATABASE_SCHEMA,DEPLOYMENT,DESIGN_SYSTEM,ERD,PROJECT_CONTEXT,TECH_STACK,TESTING}.md`: مؤرّخة `2026-11-27` إلى `2026-11-29` ولا تغطي بعد إعادة بناء لوحة الإدارة (`WP-01..10`) ولا منظومة الذكاء الاصطناعي (`AI-01..05`).
  - `DALILAK_ADMIN_PANEL_AUDIT.md` (`2026-12-01`): يمثّل خط الأساس **قبل** تنفيذ `ad03109` (`WP-01`–`WP-10`)؛ جميع الثغرات والوحدات المفقودة المذكورة فيه أصبحت مُنفَّذة الآن.
  - `DALILAK_PROJECT_AUDIT.md` (`2026-11-28`) و`DALILAK_PERFORMANCE_AUDIT.md` (`2026-11-29`) و`DALILAK_MOBILE_FIRST_UX_AUDIT.md` (`2026-11-30`): مراجع تدقيق تاريخية سابقة لمراحل الإصلاح `P-02`–`P-08` و`WP-01`–`WP-10` و`AI`.

---

## 13. النشر والبيئات والإعدادات (Deployment, Environments & Configuration)

### 13.1 ملفات التهيئة الأساسية `[مؤكد من الكود]`
- **`next.config.ts`:** يدمج `next-intl` و`withSentryConfig` (شرطياً فقط عند توفر `SENTRY_AUTH_TOKEN` + `SENTRY_ORG` + `SENTRY_PROJECT` مع `deleteSourcemapsAfterUpload: true`)، يضبط `poweredByHeader: false`، يفعّل `experimental.optimizePackageImports` (11 حزمة) و`serverActions.bodySizeLimit: "6mb"`، يضبط `images` (`avif`, `webp`, ونطاقات Supabase)، ويحقن ترويسات الأمان الأساسية وتخزين `immutable` لمدة سنة لـ `/fonts/*` و`/brand/*`.
- **`vercel.json`:** موجود ومُعدّ بجدول Cron يومي (`"schedule": "0 3 * * *"`) لاستدعاء `"/api/cron/cancel-expired-requests"`.
- **`.github/workflows/ci.yml`:** بوابة CI الآلية على Node 24 (`push` لـ `main` و`pull_request`): فحص تطابق مفاتيح `ar.json`/`en.json` ← `typecheck` ← `lint` ← `test:unit` ← `build`.
- **`src/instrumentation.ts` + `sentry.server.config.ts` + `sentry.edge.config.ts`:** خطاف Next.js 15 لمراقبة أخطاء الخادم وEdge مع `scrubSentryEvent` (خامل بصفر أثر إن غاب DSN).
- **`tsconfig.json`, `postcss.config.mjs`, `eslint.config.mjs`, `playwright.config.ts`:** إعدادات TypeScript الصارمة، Tailwind v4، حدود الاستيراد المعمارية، وPlaywright (`desktop-chromium` و`mobile-chromium`).

### 13.2 جدول متغيرات البيئة المطلوبة والاختيارية (الأسماء والأغراض فقط — صفر قيم!) `[مؤكد من الكود]`

| المتغير | النطاق | الإلزامية | الغرض التقني | الحالة في `.env.local` المحلي (Boolean فقط) |
| :--- | :---: | :---: | :--- | :---: |
| `NEXT_PUBLIC_SITE_URL` | عام + خادم | إلزامي | الرابط الأساسي للمنصة (`metadataBase`, SEO, وقفل Origin في `auth/callback` بالإنتاج) | `SET` |
| `NEXT_PUBLIC_SUPABASE_URL` | عام + خادم | إلزامي | رابط مشروع Supabase + `remotePatterns` للصور + مصادر CSP | `SET` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | عام + خادم | إلزامي | مفتاح Supabase العام المقيد بـ RLS | `SET` |
| `SUPABASE_SERVICE_ROLE_KEY` | **خادم فقط** | إلزامي | مفتاح الإدارة الخادمي لـ OTP وتأكيد الحسابات وإبطال الجلسات والإشعارات والـ Cron وتسجيل استخدام AI (`env.ts` يمنع `NEXT_PUBLIC_`) | `SET` |
| `OTP_HASH_SECRET` | **خادم فقط** | **إلزامي بالإنتاج (`>=16`)** | مفتاح HMAC-SHA256 لرموز OTP (يرمي خطأ في `NODE_ENV=production` إن غاب) | `SET` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM_EMAIL`, `SMTP_FROM_NAME` | **خادم فقط** | إلزامي (أو Resend) | ناقل SMTP الأساسي لإرسال رسائل OTP الـ 4 أرقام عبر `nodemailer` | `SET` (كافة الـ 7) |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | **خادم فقط** | بديل لـ SMTP | ناقل احتياطي عبر Resend HTTP API بمهلة `10s` عند غياب SMTP | غير مضبوط (مكتفٍ بـ SMTP) |
| `CRON_SECRET` | **خادم فقط** | إلزامي لـ Cron (`>=16`) | رمز Bearer ثابت الزمن لنقطة `/api/cron/cancel-expired-requests` المجدولة في `vercel.json` | `SET` |
| `NEXT_PUBLIC_SENTRY_DSN` (+ اختياري `SENTRY_DSN`, `NEXT_PUBLIC_APP_VERSION`) | عام / خادم | اختياري (للمراقبة) | تفعيل مراقبة أخطاء العميل والخادم وEdge المنقّحة للخصوصية عبر Sentry | `SET` (`NEXT_PUBLIC_SENTRY_DSN`) |
| `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN` | **بناء/CI فقط** | اختياري (Source Maps) | رفع خرائط المصدر إلى Sentry وحذفها بعد الرفع (`env.ts` يمنع `NEXT_PUBLIC_SENTRY_AUTH_TOKEN`) | `SET` (`ORG`, `PROJECT`)؛ `AUTH_TOKEN` غير مضبوط محلياً |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | **خادم فقط** | مستحسن للإنتاج | محدد معدل موزع عبر حاويات Vercel لـ `/api/search` وAuth/OTP و`/api/ai/*` (`env.ts` يمنع `NEXT_PUBLIC_`) | غير مضبوط محلياً (يستخدم Memory Fallback) |
| `AI_API_KEY` | **خادم فقط** | مطلوب للتوليد السحابي الحي | مفتاح مزود LLM المتوافق مع OpenAI/OpenRouter (`env.ts` يمنع `NEXT_PUBLIC_AI_API_KEY`؛ غيابه يشغّل الوضع الهجين الحتمي بأمان) | `SET` |
| `AI_BASE_URL`, `AI_MODEL`, `AI_TIMEOUT_MS`, `AI_MAX_RETRIES`, `AI_DAILY_BUDGET_USD`, `AI_APP_TITLE`, `AI_APP_REFERER` | **خادم فقط** | اختياري (بقيم افتراضية) | ضبط مزود ونموذج الذكاء الاصطناعي (`openrouter.ai/api/v1`, `openai/gpt-4o-mini`, `18000ms`, `1 retry`, سقف ميزانية يومي، ترويسات OpenRouter) | `SET` (كافة الـ 7) |
| `E2E_*`, `PLAYWRIGHT_BASE_URL`, `PLAYWRIGHT_PORT` | اختبار محلي فقط | اختياري للاختبار | تشغيل اختبارات Playwright المصادَقة والكتابية (يُمنع وضعها في Vercel Production) | غير مضبوطة في `.env.local` |

### 13.3 الخدمات الخارجية ومتطلبات التشغيل المحلي
- **الخدمات الخارجية المعتمدة:** Supabase (PostgreSQL + Auth + Storage + RPCs)، Vercel (استضافة Next.js + Edge Middleware + Vercel Cron)، خادم بريد SMTP (أو Resend API)، مزود LLM متوافق مع OpenAI (OpenRouter افتراضياً)، Sentry (اختياري لمراقبة الأخطاء)، وUpstash Redis (اختياري لتحديد المعدل الموزع).
- **متطلبات التطوير المحلي:** Node.js `v24.x` (`v24.16.0` موثق محلياً) + `npm ci` + تعبئة `.env.local` وفق `.env.example` + مشروع Supabase مطبَّق عليه الهجرات الـ 39 بالترتيب + `npm run dev`.

---

## 14. خريطة التبعيات ونطاق التأثير (Dependency & Blast-Radius Map)

### 14.1 تدفق الطلبات والتبعيات عبر الطبقات

```text
[Browser / Client]
   │  (HTTP Request: /ar/... أو /en/... أو /api/...)
   ▼
[src/middleware.ts]
   ├── 1. Generate Per-Request Nonce CSP (script-src 'nonce-...' 'strict-dynamic')
   ├── 2. next-intl (Locale routing & redirection)
   ├── 3. src/lib/supabase/middleware.ts (Single getUser() + Fail-Closed is_active/suspended check)
   └── 4. src/proxy.ts (فحص /admin/* بإعادة استخدام sessionResult دون استعلامات مكررة)
   │
   ▼
[src/app/[locale]/layout.tsx] ──► Nonce Theme Script + ThemeProvider + ClientErrorObserver + ScopedIntlProvider + Cairo Fonts
   │  └──► PlatformOperationsGuard (شريط الإعلان العام / وضع الصيانة مع تجاوز آمن للمدراء)
   │
   ├──► [Pages (51 page.tsx — RSC)] ──► Queries (React.cache / unstable_cache + Public/Server Supabase Client)
   │        └──► [UI & Feature Components (193 .tsx: 56 Shared + 137 Feature)]
   │                 ├──► Server Actions (28 ملفاً / 129 دالة بـ "use server")
   │                 └──► Route Handlers (12): /api/search | /[locale]/auth/callback | /api/cron/cancel-expired-requests | 9× /api/ai/*
   │
   ▼
[External, Security & Data Layer]
   ├──► Supabase PostgreSQL (23 Tables + RLS 23/23 + 51 Triggers + 112 Functions + 2 Views + app_private)
   ├──► Supabase Auth (JWT + SSR Cookies + Admin API لـ OTP وتعليق الجلسات)
   ├──► Supabase Storage (3 حاويات عامة + 2 خاصتان مع Signed URLs)
   ├──► AI Gateway (OpenRouter / OpenAI-Compatible LLM عبر src/lib/ai/client.ts + 7 Read-Only Backend Tools)
   ├──► Rate Limit Store (Upstash Redis REST Lua Script أو Bounded Memory Fallback)
   ├──► Email Transport (Nodemailer SMTP أو Resend HTTP بمهلة 10s لرموز OTP)
   └──► Observability (Sentry Browser/Node/Edge via src/instrumentation.ts — منقّح للخصوصية)
```

### 14.2 جرد مكونات الواجهة وأفعال الخادم (Summary Inventory) `[مؤكد من الكود]`
- **إجمالي مكونات الواجهة (`.tsx` خارج `src/app/`): `193` مكوناً:**
  - **56 مكوناً مشتركاً (`src/components/`):** `19` في `ui/`، `22` في `shared/`، `8` في `layout/` (1) و`layouts/` (7)، `7` في `navigation/`.
  - **137 مكون ميزات (`src/features/` عبر 16 مجلداً):** `admin` (34)، `providers` (13)، `requests` (12)، `ai` (9)، `home` (9)، `search` (9)، `services` (8)، `authentication` (7)، `categories` (7)، `notifications` (6)، `provider-dashboard` (6)، `customer-dashboard` (5)، `portfolio` (4)، `users` (4)، `payments` (3)، `reviews` (1).
- **إجمالي أفعال الخادم (`"use server"`): `28` ملفاً تُصدّر `129` دالة Server Action:**
  - **الإدارة (`14` ملفاً — `68` دالة):** `admin/categories` (11)، `admin/settings` (8)، `admin/providers` (7)، `admin/locations` (6)، `admin/services` (6)، `admin/requests` (5)، `admin/roles` (5)، `admin/users` (5)، `admin/reviews` (4)، `admin/announcements` (3)، `admin/payments` (3)، `admin/actions/admin-actions` (2)، `admin/audit-logs` (2)، `admin/actions/admin-quick-search-action` (1).
  - **الميزات غير الإدارية (`14` ملفاً — `61` دالة):** `authentication/actions` (7)، `providers/actions` (7)، `requests/request-actions` (7)، `requests/request-status-actions` (7)، `payments/payment-receipt-actions` (5)، `reviews/review-actions` (5)، `notifications/notification-actions` (4)، `payments/payment-method-actions` (4)، `portfolio/portfolio-actions` (4)، `services/actions` (4)، `users/actions` (3)، `home/home-actions` (2)، `customer-dashboard/dashboard-actions` (1)، `provider-dashboard/dashboard-actions` (1).
  - **المجموع الكلي المتحقق منه:** `14 + 14 = 28` ملفاً | `68 + 61 = 129` دالة Server Action.

### 14.3 مصفوفة نطاق التأثير للمحاور المركزية (Blast-Radius Matrix)

| المحور / الملف | المعتمدون عليه مباشرةً | أثر أي خلل أو تعديل خاطئ (Blast Radius) |
| :--- | :--- | :--- |
| **`src/middleware.ts` + `lib/supabase/middleware.ts` + `proxy.ts`** | **100% من مسارات التطبيق** | كسر CSP ومنع تشغيل سكربتات الصفحة، تعطل التوجيه اللغوي، حلقات Redirect، تجاوز حماية `/admin/*`، أو طرد المستخدمين عند خطأ استعلام `profiles`. |
| **`src/lib/env.ts`** | عملاء Supabase، البريد، Cron، Sentry، Upstash Redis، ومنظومة AI | انهيار فوري على مستوى الخادم إذا غاب `OTP_HASH_SECRET`/`SUPABASE_*` أو تسرّب أي سر خادمي ببادئة `NEXT_PUBLIC_`. |
| **`src/features/authentication/queries.ts` + `admin/lib/{admin-permissions,admin-rbac}.ts`** | كافة الصفحات المحمية، كل وحدات الإدارة الـ 13، وأغلب الـ 129 Server Actions | كسر التحقق من الجلسة أو صلاحيات RBAC، أو السماح لحساب موقوف/محدود الصلاحيات بتنفيذ عمليات غير مخوّلة. |
| **`src/lib/security/rate-limit.ts`** | `/api/search`، جميع أفعال Auth/OTP، وجميع نقاط `/api/ai/*` | فتح الباب لاستنزاف الموارد/تكاليف LLM أو حجب المستخدمين الشرعيين عند خطأ مفاتيح التحديد. |
| **`src/lib/ai/*` + `src/features/ai/*`** | 9 نقاط `/api/ai/*`، الشات بوت العائم، `/assistant`، و4 واجهات لمقدم الخدمة | تسرّب نتائج عابرة للتخصصات، هلوسة بيانات غير موجودة، ارتفاع تكلفة التوكنز، أو تسرب أسرار إن كُسرت حراس الحقن والتنقيح (دون تعطيل الوظائف الأساسية بفضل العزل). |
| **`src/app/[locale]/layout.tsx` + `lib/i18n/messages.ts`** | جميع الـ 51 صفحة المترجمة | كسر Nonce للثيم، `MISSING_MESSAGE`، تعطل `ClientErrorObserver`، أو تضخم حزمة JS المشتركة. |
| **`src/lib/cache/public-cache.ts` + `lib/supabase/server.ts`** | الرئيسية، التصنيفات، الخدمات، مقدمي الخدمات، البحث، وسياسة التشغيل | خطر تسرب جلسات إن استُخدم عميل يحمل كوكيز داخل `unstable_cache`، أو بقاء بيانات قديمة عند نسيان إبطال الوسم. |
| **`src/types/database.ts`** | كافة الاستعلامات والـ RPCs والأفعال | انحراف الأنواع عن المخطط الفعلي في Supabase يسبب أخطاء وقت التشغيل (`PGRST202`) رغم نجاح `tsc`. |
| **`src/lib/errors/*` + `src/instrumentation.ts`** | جميع حدود الأخطاء الـ 13 و`safeFetch` ومراقبة Sentry | تعطل استعادة الواجهة أو تسريب PII/أسرار في التقارير إن تعطّل `scrubSentryEvent`. |

---

## 15. الشفافية المعرفية وحدود التحليل (Epistemic Transparency & Limitations)

لضمان أعلى موثوقية لأي مراجع هندسي أو أمني يقرأ هذه الوثيقة، نوضّح الحدود الصريحة لما تم التحقق منه مباشرةً اليوم (`2026-12-02`) وما لم يتم:

### 15.1 ما تم فحصه والتحقق منه مباشرةً اليوم (`2026-12-02`) `[مؤكد من الكود]`
- جرد آلي ومباشر لكامل الشيفرة المصدرية (`513` ملف TS/TSX)، ملفات التهيئة (`package.json`, `next.config.ts`, `vercel.json`, `.github/workflows/ci.yml`, `tsconfig.json`, `eslint.config.mjs`, `.env.example`, `src/instrumentation.ts`)، كافة المسارات (`51` صفحة + `12` Route Handler + `9` Layouts + `13` Error + `28` Loading + `3` Not-Found)، وكافة المكونات الـ `193` وأفعال الخادم الـ `129`.
- تحليل جميع ملفات الهجرات الـ **39** في `supabase/migrations/` (`001` حتى `048`: `23` جدولاً بـ RLS 23/23، `9` تعدادات، `2` Views، `5` حاويات، `110` فهرساً، `51` Trigger، `112` دالة مميزة، و`223` إعلان سياسة RLS).
- التحقق الآلي من تطابق ملفَي الترجمة (`3,966 / 3,966` مفتاحاً عبر `37` نطاقاً)، وخلو الكود والهجرات والاختبارات والوثائق من الأسرار المسربة (`0` تطابقات)، وخلو `src/` من `TODO`/`FIXME`/`HACK` (`0`) ومن `supabase: any` (`0`) ومن `<select>` خام (`0`)، ونظافة حالة Git (`HEAD = 7c61f34`, متزامن مع `origin/main`).
- تشغيل مباشر لبوابة الجودة المحلية اليوم: `npm run typecheck` (Exit 0)، `npm run lint` (Exit 0)، `npm run test:unit` (**208/208 ناجح في 60 مجموعة**)، و`npm run build` (**93/93 صفحة ثابتة + كل المسارات الديناميكية وAPI في `19.7s`** بأحجام First Load JS الدقيقة الموثقة في §8.1).

### 15.2 ما لم يُفحص حياً في هذه الجلسة ولا يمكن الجزم بحالته التشغيلية الآن `[غير مفحوص حياً]`
1. **قاعدة بيانات Supabase الإنتاجية الحية:** لم يتم تنفيذ استعلام SQL مباشر ضد المشروع الحي في هذه الجلسة؛ لذا فإن تأكيد تطبيق جميع الهجرات حتى `048` وحالة البيانات الحية وإعدادات Supabase Auth Dashboard الفعلية يتطلب فحصاً مباشراً.
2. **لوحة تحكم Vercel وبيئة الإنتاج الحية (`https://dalilak-ye.vercel.app`):** لم تُفحص متغيرات البيئة المضبوطة فعلياً على Vercel Production (`AI_API_KEY`, `CRON_SECRET`, `NEXT_PUBLIC_SENTRY_DSN`, `UPSTASH_REDIS_REST_*`, `OTP_HASH_SECRET`) ولا سجلات التشغيل أو تنفيذ Cron اليومي.
3. **أداء الإنتاج الحي (Core Web Vitals):** لم تُجرَ قياسات Lighthouse/CrUX حية على النطاق المنشور بعد آخر تحديثات `2026-12-02`.
4. **اختبارات Playwright الكتابية على Staging (`E2E_ALLOW_WRITES=1`) وفحص `npm audit --omit=dev` الخارجي:** لم تُشغّل اختبارات الكتابة على بيئة Staging، وتعذر إكمال `npm audit` المباشر ضد سجل npm الخارجي في هذه الجلسة.
5. **بيانات المستخدمين الحقيقية وصناديق البريد:** لم يُطّلع على أي بيانات شخصية (PII) أو إيصالات فعلية أو رسائل بريد واردة.

### 15.3 توصيات أولوية فورية لما بعد هذا التحديث (للمالك والمراجع)
1. **مزامنة بيئة Vercel Production وSupabase الحي:** التأكد من تطبيق جميع الهجرات حتى `20261202000048_ai_ecosystem.sql`، وضبط متغيرات `AI_API_KEY` (وبقية `AI_*`), `CRON_SECRET`, `NEXT_PUBLIC_SENTRY_DSN` (+ `SENTRY_AUTH_TOKEN`), و`UPSTASH_REDIS_REST_URL/TOKEN` في Vercel Production ثم إجراء `Redeploy` وفحص `smoke test` حي.
2. **ترقية طفيفة `v2.0.1` للمساعد الذكي:** إضافة قاعدة حفاظ صارمة على المسارات النسبية في `tool_grounded_response` لمعالجة ملاحظة `ORCH-08`، وتجاوز نداء LLM لتصنيف النية عند ثقة المصنّف الحتمي `>= 0.93` لتقليص زمن الاستجابة وتكلفة التوكنز.
3. **تصحيح تصنيف الخدمتين المتداخلتين في قاعدة البيانات الحية** عبر لوحة `/admin/services` لتحسين دقة التصفح التقليدي والبحث معاً.
4. **تشغيل `npm audit --omit=dev`** وإضافة فحص Lighthouse حي على `https://dalilak-ye.vercel.app` ومراجعة تقليص حزم `/workspace/profile` و`/provider/services/new` بالتحميل الديناميكي للوحات AI.
5. **تحديث وثائق مجلد `docs/` الأقدم** (`PRODUCTION_CHECKLIST.md`, `DATABASE_SCHEMA.md`, `ARCHITECTURE.md`, `ERD.md`, `PROJECT_CONTEXT.md`, `TECH_STACK.md`, `TESTING.md`) لتعكس لوحة الإدارة الكاملة (`WP-01..10`) ومنظومة الذكاء الاصطناعي (`AI-01..05`)، وتجهيز بيئة Staging لتشغيل اختبارات Playwright الكتابية الكاملة.

---

## 16. ملحق التحديثات الهندسية الأخيرة (AI v3.0.0 + WP-01 + WP-02 — `2026-12-03`) `[مؤكد من الكود]`

### 16.1 ترقية منظومة الذكاء الاصطناعي الحقيقية (`v3.0.0` — `HEAD = 5935d10`)
- إعادة هندسة محرك المساعد ليعتمد على نموذج اللغة الحقيقي عبر OpenRouter (`AI_API_KEY` خادمياً فقط) مع فهم طبيعي للهجة اليمنية وإزالة القوالب الثابتة وتسريب تفاصيل الإعدادات التقنية.

### 16.2 حزمة العمل `WP-01` — دورة حياة الطلبات الآمنة، بوابات الدفع، وإدارة التسليم (`Migration 049`)
- آلة حالات صريحة من **8 حالات** (`pending`, `accepted`, `in_progress`, `delivered`, `revision_requested`, `completed`, `rejected`, `cancelled`) مع قفل تام ضد إكمال الطلب دون اتفاق مالي معتمد، تغطية بوابات الدفع المحلي، تسليم عمل موثّق (`request_deliveries` + `request_delivery_files` في حاوية خاصة `request-deliveries`)، وموافقة صريحة من العميل عبر RPCs ذرية مرتّبة الأقفال (`service_requests FOR UPDATE` أولاً).
- التقرير التفصيلي: `DALILAK_WP01_ORDER_DELIVERY_PAYMENT_REPORT.md` وسكربت التحقق العازل: `scripts/verify-wp01-rls.sql`.

### 16.3 حزمة العمل `WP-02` — الدردشة المؤقتة الفورية الآمنة للطلب (`Migration 050`)
- **المخطط قليل الاستهلاك (`supabase/migrations/20261203000050_wp02_ephemeral_order_chat.sql`):**
  - جدول `public.request_messages` (مرتبط مباشرة بـ `service_requests(id)` مع `REPLICA IDENTITY DEFAULT` وفهرس ترقيم المؤشر `(request_id, created_at DESC, id DESC)` وفهرس منع التكرار `uq_request_messages_idempotency` على `(request_id, sender_id, client_message_id)`).
  - جدول `public.request_chat_read_states` (حالة القراءة الخاصة بكل طرف على حدة دون إمكانية تعديل صف الطرف الآخر).
  - توسيع `chk_notifications_type` بنوعَي `'order_message_for_customer'` و`'order_message_for_provider'` مع دمج الإشعارات غير المقروءة (Coalescing) وعدم نسخ أي حرف من نص الرسالة داخل `public.notifications`.
- **الخصوصية وRLS الصارم:**
  - الدردشة نصية فقط ومقصورة حصراً على العميل ومقدم الخدمة المعين للطلب عبر `is_active_request_chat_participant(request_id)` **دون أي تجاوز قراءة شامل للمدراء** (لا يمكن للإدارة قراءة رسائل الطلبات الخاصة، ولا توجد واجهة دردشة في `/admin/requests/*`).
  - منع الزوار (`anon`) والأطراف الثالثة والحسابات الموقوفة (`is_account_active`) وتزوير `sender_id` والتعديل (`UPDATE`) والحذف المباشر من العميل.
- **الحذف النهائي الذري عند إغلاق الطلب (`trg_service_requests_purge_ephemeral_chat`):**
  - تنفيذ `DELETE` فعلي (Hard Delete لا Soft Delete) لكافة صفوف `request_messages` و`request_chat_read_states` داخل **نفس معاملة قاعدة البيانات** فور وصول الطلب إلى أي حالة نهائية (`completed`, `rejected`, `cancelled` بما يشمل إلغاء العميل ورفض مقدم الخدمة والإلغاء التلقائي والإلغاء الإداري القسري)، مع قفل `service_requests FOR UPDATE` في `send_order_chat_message` لمنع سباق الإرسال المتزامن مع الإغلاق ومنع Deadlocks مع `WP-01`.
  - الإبقاء الكامل على بيانات الطلب والاتفاق المالي والإيصالات والتسليمات وسجل الحالات والتقييمات دون مساس.
- **البث الفوري والحدود والواجهة (`src/features/requests/chat/*`):**
  - نشر `public.request_messages` و`public.request_chat_read_states` في `supabase_realtime` مع تطبيق RLS لكل مشترك، ومزامنة تلقائية بعد انقطاع الاتصال، وتصفير فوري لذاكرة المتصفح عند الإغلاق دون استخدام `localStorage`/`sessionStorage`/`dangerouslySetInnerHTML`.
  - حدود الاستهلاك: حد أقصى `2000` حرف للرسالة، `30` رسالة/صفحة بترقيم المؤشر، سقف `500` رسالة للطلب النشط (مع تنبيه عند `450` وعدم حذف الرسائل النشطة صمتاً)، وتحديد معدل موزع عبر Upstash Redis (`6/10s`, `25/60s`, `40/60s`) + حاجز SQL (`10/10s`).
  - تحذيرات صريحة بالحذف النهائي للدردشة داخل كافة مربعات تأكيد إغلاق الطلب (تأكيد الاستلام، إلغاء العميل، رفض مقدم الخدمة، الإلغاء الإداري القسري) + الإفصاح عن سياسة النسخ الاحتياطية لمزود قاعدة البيانات.
- **نتائج بوابة الجودة المحلية بعد `WP-01` + `WP-02`:**
  - `npm run typecheck`: ناجح (`0` أخطاء) | `npm run lint`: ناجح (`0` أخطاء/تحذيرات) | `npm run test:unit`: **`252/252` ناجح (`66` مجموعة)** | `npm run build` النظيف: ناجح (`93/93` صفحة ثابتة + كافة المسارات الديناميكية وAPI) | Playwright E2E للقراءة فقط (`E2E_ALLOW_WRITES=0`): **`34` ناجح، `26` متخطى (اختبارات الكتابة/المصادقة)، `0` فاشل**.
  - التقرير التفصيلي: `DALILAK_WP02_EPHEMERAL_CHAT_REPORT.md` وسكربت التحقق العازل: `scripts/verify-wp02-chat-rls.sql`.

### 16.4 حزمة العمل `WP-03` — مفضلة مقدمي الخدمات الآمنة وقائمة الحفظ الشخصية (`Migration 051`)
- **المخطط والعلاقات (`supabase/migrations/20261203000051_wp03_provider_favorites.sql`):**
  - جدول `public.provider_favorites` بمفتاح أساسي مركّب `(user_id, provider_id)` وعلاقتَي `ON DELETE CASCADE` مع `profiles(id)` و`provider_profiles(id)`، وفهرس ترتيب زمني `(user_id, created_at DESC, provider_id)` وفهرس FK على `(provider_id)` دون أي تكرار لبيانات مقدمي الخدمات.
- **الخصوصية وRLS الصارمة:**
  - `SELECT` و`INSERT` و`DELETE` للمستخدم النشط (`is_account_active`) على سجلاته الخاصة فقط (`user_id = auth.uid()`)، مع إلغاء ومنع `UPDATE` و`anon` بالكامل، ومنع تفضيل مقدم خدمة غير منشور أو موقوف (`is_published = true AND app_private.is_account_active(pp.user_id)`)، ومنع تفضيل الملف المهني الذاتي (`pp.user_id <> auth.uid()`)، و**صفر تجاوز قراءة شامل للمدراء** و**صفر إشعارات أو كشف لقائمة المفضّلين لمقدم الخدمة**.
- **العمليات الخادمية وعزل الـ Cache (`src/features/favorites/*`):**
  - عمليتان صريحتان Idempotent عبر عميل الجلسة العادي بـ RLS (بلا `service_role` وبلا Toggle أعمى): `addProviderFavoriteAction` (`upsert` بـ `ignoreDuplicates: true`) و`removeProviderFavoriteAction` مع تحديد معدل موزع.
  - جلب حالة المفضلة بدفعة واحدة لصفحة العرض الحالية فقط (`getFavoriteProviderIds` — صفر استعلام للزوار، صفر N+1، وصفر إدخال للبيانات الشخصية داخل `unstable_cache`).
  - معالجة آمنة لمقدمي الخدمات الذين أصبحوا غير منشورين/موقوفين عبر تغذية البطاقات بعميل `createSupabasePublicClient()` (الذي يعرض عنصراً محايداً قابلاً للإزالة دون كشف أي بيانات خاصة أو إسقاط بقية القائمة).
- **واجهات المستخدم والتنقل:**
  - مكون `ProviderFavoriteButton` الموحّد مدمج في: بطاقات `ProviderCard` (دليل مقدمي الخدمات، الرئيسية، وصفحة المفضلة)، بطاقات `ProviderSearchCard` في البحث، قسم مقدمي الخدمات في `/categories/[slug]`، والملف المهني العام `/providers/[slug]` (ودون إضافة زر قلب للخدمات الفردية `ServiceCard`).
  - صفحة محمية `/[locale]/customer/favorites` (مع `loading.tsx` وPagination وحالة فارغة وإعادة استخدام `ProviderCard`) وروابط تنقل في `UserMenu` و`DashboardSidebar` و`MobileNavigationDrawer` و`QuickActions`، وتوجيه آمن للزوار نحو `/login?reason=favorite_provider&next=...` محمي ضد Open Redirect.
- **نتائج بوابة الجودة الشاملة بعد `WP-01` + `WP-02` + `WP-03`:**
  - `npm run typecheck`: ناجح (`0` أخطاء) | `npm run lint`: ناجح (`0` أخطاء/تحذيرات) | `npm run test:unit`: **`262/262` ناجح (`70` مجموعة)** | `npm run build` النظيف: ناجح (`95/95` صفحة ثابتة + كافة المسارات الديناميكية وAPI) | Playwright E2E للقراءة فقط (`E2E_ALLOW_WRITES=0`): **`104` ناجح، `12` متخطى، `0` فاشل** عبر `favorites`, `auth`, `provider-discovery`, `customer-dashboard`, `service-details`, `security`.
  - التقرير التفصيلي: `DALILAK_WP03_PROVIDER_FAVORITES_REPORT.md` وسكربت التحقق العازل: `scripts/verify-wp03-favorites-rls.sql`.

### 16.5 حزمة العمل `WP-04` — التدقيق الأمني المستقل والتكامل ومنع الانحدار (`Migration 052`)
- **التقرير النهائي المعتمد:** `DALILAK_WP04_SECURITY_INTEGRATION_FINAL_AUDIT.md` — **الحكم النهائي: `PARTIAL PASS`** (نجاح تام محلياً وجاهزية كاملة لـ `Staging`، بانتظار التنفيذ الحي للهجرات `049`–`052` على Staging وتفويض المالك قبل الإنتاج).
- **أبرز الإصلاحات المنفَّذة في هجرة التحصين التراكمية `20261203000052_wp04_audit_hardening_and_status_sync.sql` والتطبيق:**
  - `AUDIT-01` (`P1`): مزامنة `public.get_request_counterpart_profile` مع `'delivered'` و`'revision_requested'` وتثبيت `SET search_path = public, pg_catalog`.
  - `AUDIT-02` (`P1`): مزامنة `admin_list_services` و`admin_get_service_detail` و`admin_delete_service` لاحتساب `'delivered'` و`'revision_requested'` كطلبات نشطة.
  - `AUDIT-03` (`P1`): تحقق `submit_request_delivery` من الحجم والنوع الحقيقيين في `storage.objects.metadata` لمنع تزوير الحجم والملفات الناقصة (`0 byte`) وتكرار المسارات، وحماية ملفات التسليم المثبّتة من الحذف في Storage حتى من المدراء.
  - `AUDIT-04` (`P1`): فرض بادئة `<request_id>/<customer_id>/` وحظر التجاوز على `receipt_storage_path` وإلغاء استثناء المدير على إدراج وحذف `payment_receipts`.
  - `AUDIT-05` (`P1`): رفع `serverActions.bodySizeLimit` في `next.config.ts` إلى `"26mb"` لمواءمة حصة `25 MB` محلياً مع توثيق قيد Vercel Serverless البالغ `4.5 MB`.
  - `AUDIT-06` (`P2`): استعادة صلاحية `providers:read` في `provider_payment_methods_select_authorized`.
  - `AUDIT-07` (`P2`): تثبيت `search_path` على `is_open_order_chat_status`، وتوسيع تنقيح Sentry/Logs ليشمل روابط التخزين الموقّعة ومفاتيح الدردشة، وإضافة فحص UUID وخيار `{ download }` لملفات التسليم غير القابلة للمعاينة المباشرة.
  - `AUDIT-08` (`P2`): إصلاح انحدار التجاوز الأفقي (`11px` عند `320px`) في `ProviderCard` وشبكات الدليل والرئيسية (`min-w-0`).
- **نتائج بوابة الجودة النهائية بعد `WP-04`:**
  - `npm run typecheck`: ناجح (`0` أخطاء) | `npm run lint`: ناجح (`0` أخطاء/تحذيرات) | `npm run test:unit`: **`279/279` ناجح (`73` مجموعة، `0` فشل، `0` متخطى)** | `npm run build` النظيف: ناجح (`95/95` صفحة ثابتة، `103 kB` shared First Load JS، `195 kB` Middleware) | `npm audit --omit=dev`: `3` تنبيهات متعدية سابقة (`0` حرج، `2` عالي، `1` متوسط — صفر حزم جديدة) | فحص الأسرار: نظيف (`0` تسريبات).
  - سكربت التحقق المتكامل للتسع هويات: `scripts/verify-wp04-integrated-db-audit.sql` | مجموعة اختبارات التجاوب (`320px`–`1440px`) والرحلة المتكاملة (27 خطوة Staging Opt-In): `tests/e2e/wp04-integrated-journey.spec.ts`.
  - **تحديث تطبيق الهجرات والرفع (`2026-12-03` بتفويض المالك الصريح):** تم تطبيق الهجرات الأربع بالترتيب الصارم (`049` → `050` → `051` → `052`) حياً على قاعدة بيانات Supabase (`ocokitggghbaienhgqgs`) والتحقق من إنشاء الجداول الخمسة مع `RLS=true` وحاوية `request-deliveries (public=false)` وإعادة تحميل PostgREST Schema Cache (`NOTIFY pgrst, 'reload schema'`).

---

## 17. ملحق منظومة الثقة والمعاملات والذكاء الاصطناعي وتدقيق جاهزية الإنتاج (WP01–WP07 + AI v4.0.0 — `2026-12-05`) `[مؤكد من الكود]`

### 17.1 حزم منظومة الثقة والمعاملات (`WP01`–`WP06` — الهجرات `053`–`058`)
- **`WP01` — التحقق من هوية مقدمي الخدمات والتخزين الخاص (`Migration 053`):** حاوية خاصة `provider-identity-documents (public=false)`، طابور فحص أولي غير آلي القرار (`screening_completed` فقط، لا اعتماد تلقائي أبداً)، معاينة إدارية مسجّلة بالتدقيق عبر `/api/admin/identity/documents/[submissionId]/[documentId]`، وصلاحية مخصّصة `identity:review`. (`docs/DALILAK_IDENTITY_VERIFICATION_REPORT.md`)
- **`WP02` — جاهزية مقدم الخدمة وضوابط النشر (`Migration 054`):** قفل إنشاء ونشر الخدمات والملف المهني قبل اعتماد الهوية والشروط ووسائل الدفع الصالحة، ونقطة فحص الجاهزية `/api/provider/readiness`. (`docs/DALILAK_PROVIDER_READINESS_REPORT.md`)
- **`WP03` — دورة المعاملة والاتفاق المالي والتسليم (`Migration 055`):** توحيد دورة الاتفاق المالي عن بُعد والحضوري، بوابات الدفع المحلي والإيصالات، أدلة التسليم، وحصر الإكمال بالعميل. (`docs/DALILAK_TRANSACTION_LIFECYCLE_REPORT.md`)
- **`WP04` — المهل والعدّادات التنازلية والتمديدات والتنبيهات (`Migration 056`):** حساب المهل الخادمي (`service_execution`, `delivery_review`, `revision_delivery`, `provider_payment_review`, `customer_payment`)، تمديدات مشروطة بموافقة الطرف المقابل فقط، إيقاف/استئناف تلقائي مع النزاعات، ومعالج `Cron` `/api/cron/process-transaction-deadlines`. (`docs/DALILAK_TRANSACTION_TIMERS_REPORT.md`)
- **`WP05` — النزاعات، البلاغات العامة، والاستئناف (`Migration 057`):** لوحة `/admin/disputes` و`/[id]`، الحفظ الوقائي للأدلة والمحادثة مع `retention_release_at`، الفصل بين الملاحظات الداخلية والطرفية، الاستئناف أمام مراجع مستقل (`disputes:resolve`)، وفصل البلاغات العامة المحايدة (`reports:manage`). (`docs/DALILAK_DISPUTE_RESOLUTION_REPORT.md`)
- **`WP06` — محرك الثقة، نسبة النجاح، سجل المخالفات، والتقييد التدريجي (`Migration 058`):** فصل الأبعاد الستة (بحد أدنى `10` معاملات نهائية وعبارة `"لا توجد معاملات كافية لحساب نسبة النجاح"` دونه)، سجل مخالفات Append-Only بضبط مزدوج (`trust:manage` / `trust:approve`)، قيود تدريجية متدرجة، مركز الثقة `/customer/trust-center`، لوحة `/admin/trust-safety`، ومُصالح `Cron` `/api/cron/reconcile-trust-enforcement`. (`docs/DALILAK_TRUST_SAFETY_REPORT.md`)

### 17.2 إعادة هندسة الذكاء الاصطناعي الحقيقي بالبث الحي (`AI v4.0.0` — `Migration 059`)
- ترقية محرك المساعد المحادثي ليصبح **LLM-First** عبر OpenRouter مع بث حي مباشر (`Streaming NDJSON`) لمؤشرات الحالة والمحتوى، وإصلاح رؤية الخدمات والملفات العامة للزوار والأدوات الخلفية (`Migration 059`). (`docs/DALILAK_AI_CORE_REENGINEERING_FINAL_REPORT.md`)

### 17.3 التدقيق الأمني المستقل وتكامل النظام وجاهزية الإنتاج (`WP07` — `Migration 060`)
- **التقرير الختامي الكامل:** `docs/DALILAK_TRUST_TRANSACTION_FINAL_AUDIT.md` — **الحكم النهائي لجاهزية الإنتاج:** **`PARTIAL PASS`** *(نجاح محلي كامل `100%` وعلى PostgreSQL 19.0 المعزولة، بانتظار تفويض المالك لتطبيق الهجرة `060` والنشر المُراقَب وتجهيز Staging للاختبارات الكتابية المتعددة الحسابات وتأمين رصيد OpenRouter المتزامن)*.
- **أبرز الإصلاحات المنفَّذة في `20261205000060_wp07_security_audit_remediation.sql` والتطبيق (`40` ملفاً معدَّلاً + `3` ملفات جديدة، `0` تعديلات على الهجرات `001`–`059`):**
  - إغلاق **9 ثغرات حرجة (`P0-1`..`P0-9`)**: تزوير `INSERT` على `service_requests`، ثغرة RLS-inside-RLS لحذف وثائق الهوية وتجاوز معاينتها المدقّقة، أعطال أعمدة `admin_activity_logs` و`admin_get_dispute_case_detail`، تعارض مشغّلات وقيود `WP03` مع `WP05`، إسقاط دالة 4-arg القديمة لـ `admin_resolve_request_dispute`، منع الخصم المزدوج والرصيد السالب في سجل المخالفات، منع التجديد اللانهائي للقيود المؤقتة، وفرض قيود المراسلة داخل `send_order_chat_message` مع Fail-Closed في الحارس الخادمي.
  - إغلاق **13 ثغرة عالية (`P1`)** و**5 حزم متوسطة (`P2`)**: منع التراجع لمدير قديم عند تعطيل `admin_roles`، قفل مفاتيح السياسات الحساسة في `platform_settings` عبر `guard_platform_settings_mutation` وRPC `admin_update_trust_enforcement_policy`، حارس Same-Origin/`Content-Type` على `/api/ai/**`، عزل `contextSummary` غير الموثوق عن رسالة `system`، سحب `INSERT` المباشر على `ai_usage_logs` + `get_daily_ai_spend_usd()`، معالجة جوع `Cron` وتحرير `retention_release_at` التلقائي، وإصلاح تجاوز العرض `320px` في بطاقات `/services`.
- **حالة المستودع وبوابة الجودة الفعلية (`2026-12-05`):**
  - **حجم الشيفرة:** `599` ملف TypeScript/TSX، `51` هجرة SQL (`001`..`060`)، `17` نقطة API، `31` ملف اختبار وحدة، `28` ملف Playwright E2E، تطابق ترجمات **`5,121 / 5,121`** (`100%`).
  - **النتائج الموثّقة:** `typecheck` (`0` أخطاء) | `lint` (`0` أخطاء/تحذيرات) | `test:unit` (**`375/375` ناجح** في `106` مجموعة) | `next build` (**`101/101` صفحة ثابتة**، `103 kB` shared First Load JS، `195 kB` Middleware) | PostgreSQL 19.0 المعزولة (**`51/51` هجرة** + **`21/21` مجموعة تحقق للخطوات الـ 34 والأمان وRBAC وEXPLAIN**) | مصفوفة التجاوب الـ 9 عروض وأمن HTTP (**`167/167` ناجح**) | Playwright E2E قراءة فقط (**`256 passed`**, `59 skipped` Staging, `5 failed` OpenRouter `HTTP 402` متزامن) | فحص الأسرار: **`0` تسريبات**.
- **تحديث تطبيق الهجرة `060` وإصلاحات الجوال (`2026-12-05` بتفويض المالك الصريح):** تم تطبيق الهجرة `20261205000060_wp07_security_audit_remediation.sql` حياً على مشروع Supabase الإنتاجي (`ocokitggghbaienhgqgs`) وإعادة تحميل PostgREST Schema Cache بنجاح والتحقق من القيم الخمس (`legacy_4arg_dispute_rpc_count=0`, `new_wp07_rpcs_count=5`, `app_private_helpers_count=2`, `insert_and_update_guard_count=1`, `identity_storage_owner_only_policy=1`)، كما تم تضمين إصلاحات تجاوب الجوال (`Task 01` — لوحة العميل، طلباتي، لوحة مقدم الخدمة، وقائمة الإشعارات، `70/70` فحص ناجح عبر `320px`–`414px` و`1280px` بالعربية والإنجليزية).
