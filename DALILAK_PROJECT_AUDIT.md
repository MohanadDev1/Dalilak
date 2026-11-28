# التدقيق الهندسي الشامل وحالة المشروع (الإصدار 2.0) — منصة دليلك | Dalilak

> **مرجع الوثيقة:** `DALILAK_PROJECT_AUDIT.md` *(تحديث شامل — الإصدار 2.0 بعد كوميتي `96944cd` و`29b566b`)*
> **تاريخ التدقيق:** 2026-11-28 *(مقارنةً بالتدقيق المرجعي الأول بتاريخ 2026-11-27)*
> **اسم المشروع المعتمد:** دليلك | Dalilak *(موحّد عبر GitHub `MohanadDev1/Dalilak` وSupabase `Dalilak` وVercel `dalilak` على النطاق `https://dalilak-ye.vercel.app`)*
> **إصدار المشروع (`package.json`):** `0.1.0` *(الاسم التقني للحزمة `masarik`)*
> **الفرع النشط وآخر Commit مسجّل في Git:** `main` @ `29b566b` (`feat: security hardening, performance, accessibility, mobile UX and loading experience` — بتاريخ `2026-11-28`، متزامن `0/0` مع `origin/main` وشجرة العمل نظيفة تماماً قبل إنشاء هذه الوثيقة).
> **بيئة التشغيل المفحوصة:** Next.js `15.5.29` | React `19.1.0` | TypeScript `5.x` | Node.js `v24.16.0` | npm `11.13.0` | مشروع Supabase الحي (`ocokitggghbaienhgqgs`) | مشروع Vercel (`dalilak` — `https://dalilak-ye.vercel.app`).
> **طبيعة المهمة:** تدقيق قراءة وتحليل ومطابقة حية مع قاعدة البيانات وتوثيق فقط (Read-Only Audit)؛ لم يتم تعديل الكود أو قاعدة البيانات أو إعدادات Supabase أثناء إعداد هذه الوثيقة.

> [!NOTE]
> **تحديث تشغيلي لاحق للتدقيق (2026-11-29):** تم إغلاق العائق **`V2-P0-01`** بعد إصدار هذه الوثيقة مباشرةً؛ حيث أُضيف `OTP_HASH_SECRET` في بيئتي Vercel والمحلي، وتم تحويل بريد إرسال رموز التحقق (SMTP) إلى `info.dalilak.softdevs@gmail.com` في كلٍّ من Vercel وSupabase Auth Custom SMTP و`.env.local`، مع إعادة نشر الإنتاج على `https://dalilak-ye.vercel.app` والتحقق الحي الكامل (E2E) من وصول وتأكيد رموز OTP ذات الـ 4 أرقام لمسارَي **إنشاء الحساب (`signup`)** و**استعادة كلمة المرور (`recovery`)**. تبقى تفاصيل العوائق المتبقية (`V2-P0-02`، `V2-P0-03`، وبنود `P1`) قائمةً كما هي أدناه.

---

## دليل تصنيفات الحالة المعتمدة في هذه الوثيقة

| التصنيف | الدلالة المعتمدة |
| --- | --- |
| `IMPLEMENTED & VERIFIED` | منفذة في الكود وتم التحقق من عملها فعلياً عبر البناء أو الفحص الحي لقاعدة البيانات/المتصفح. |
| `IMPLEMENTED BUT UNVERIFIED` | موجودة ومبنية في الكود ومتصلة بقاعدة البيانات، لكنها لم تُختبر تشغيلياً من البداية للنهاية (E2E) بعد. |
| `PARTIALLY IMPLEMENTED` | منفذة جزئياً (بعض الحالات أو الصلاحيات أو الهجرات أو الاختبارات ما زالت ناقصة). |
| `MISSING` | غير موجودة فعلياً رغم ذكرها في وثائق المشروع أو ثوابت المسارات أو لوحة الإدارة. |
| `BROKEN` | موجودة لكنها لا تعمل أو بها خلل/تراجع (Regression) مؤكد بالأدلة. |
| `NEEDS DECISION` | متطلب غير محسوم أو متعارض يحتاج قراراً صريحاً من صاحب المشروع قبل التنفيذ. |

---

## 1. Executive Summary (الملخص التنفيذي ومقارنة التقدم V1 → V2)

أُجري هذا التدقيق المحدّث لفحص القفزة التطويرية الضخمة التي نفّذها الفريق بعد تدقيق `2026-11-27` عبر كوميتين رئيسيين مرفوعين إلى `origin/main`:
- **`96944cd` (2026-11-27):** دمج الشعار الرسمي لـ **دليلك | Dalilak** (`public/brand/dalilak-*.png` + `BrandLogo` + `icon.png`/`apple-icon.png`/`favicon.ico`) عبر كل الرؤوس والتذييلات وصفحات المصادقة والهيرو.
- **`29b566b` (2026-11-28):** تعديل ضخم (`208` ملفات، `+11,880 / -7,778` سطر) شمل تحصيناً أمنياً واسعاً، 6 هجرات SQL جديدة/محدّثة (`024` + `030`–`035`)، إعادة توليد `src/types/database.ts` بالكامل، بحثاً مفهرساً في PostgreSQL (`search_marketplace`)، إصلاح تباين الوضع الداكن، معالجة أغلب مخالفات WCAG 2.1، عزل `SmoothScrollProvider`، اعتماد `next/image` و`React.cache()`، وتنظيف 14 ملفاً ميتاً.

### 1.1 بطاقة التقدم منذ تدقيق 2026-11-27 (V1 → V2)

| المحور | حالة V1 (2026-11-27) | حالة V2 (2026-11-28) | ملخص التغيير المثبت بالأدلة |
| --- | :---: | :---: | --- |
| البناء والأنواع (`npm run verify`) | `61/61` (0 أخطاء) | **`63/63` (0 أخطاء، 0 تحذيرات)** | اجتياز كامل بعد التعديلات الـ 208 وإضافة `/icon.png` و`/apple-icon.png`. |
| هجرات الإدارة الحية (`024`, `030`–`033`) | `BROKEN` (غائبة حياً) | **`FIXED` (لـ `024`–`033`) / `PENDING` (لـ `034`–`035`)** | الفحص الحي أثبت وجود `admin_roles` و`admin_audit_logs` و`profiles.account_status` ودوال `031`–`033` وعمل `anon` بسلام، لكن **الهجرة `034` غير مطبّقة حياً بعد (`PGRST202`)**. |
| تقييمات مقدم الخدمة (`DAL-002`) | `BROKEN` (0 تقييمات) | **`FIXED`** | استُبدل الـ join المكسور بجلب ثنائي الخطوة (`providers/queries.ts:370-423`) وأُزيل `"عميل موثق"` و`providerReply`. |
| تواصل وطرفا الطلب (`DAL-003`) | `BROKEN` (RLS `profiles`) | **`FIXED`** *(بملاحظة أمان واحدة)* | دوال `get_public_provider_contact` و`get_request_counterpart_profile` مطبّقة حياً ومربوطة بالكود. |
| حد رفع الملفات (`DAL-004`) | `BROKEN` (1 MB فقط) | **`FIXED`** | `experimental.serverActions.bodySizeLimit: "6mb"` مضاف في `next.config.ts:110`. |
| أمان OTP والـ Server Actions (`DAL-005`/`006`) | `HIGH RISK` | **`PARTIALLY FIXED`** | دالة `verify_or_increment_otp_attempt` الذرية مطبّقة حياً، إزالة `createNotificationAction` وتأمين `qualifications` (`42501` للـ `anon`) وإغلاق `security_definer_view`. **لكن `OTP_HASH_SECRET` الإلزامي يهدد الإنتاج حالياً!** |
| تباين الوضع الداكن وWCAG (`DAL-007`/`014`) | `BROKEN` (`1.42:1` + `<main>` متداخل) | **`FIXED` معظمه** | تباين `--destructive` ارتفع إلى **`5.65:1`–`7.09:1`**، **0 `<main>` متداخلة**، `focus-trap.ts`، `inert`، **16/16 `<Switch>`** مُسمّاة، و**100% تطابق ترجمة (`2,181/2,181`)**. |
| الأداء والأنواع والكود الميت (`DAL-015`/`016`) | ضعيف (`0` `next/image`، 17 ملفاً ميتاً) | **`FIXED` معظمه** | `SmoothScrollProvider` للرئيسية فقط، `9` ملفات `next/image`، `React.cache()`، `database.ts` كامل (18 جدولاً + 10 RPCs، **0 `as never` لقاعدة البيانات**)، حذف `@radix-ui/react-checkbox` و14 ملفاً ميتاً، وحذف `moha12nadd@gmail.com` و`ownerDemo`. |
| الاختبارات الآلية (`DAL-013`) | `0` تشغيل ناجح (80 فاشل) | **`STILL OPEN` (+ تراجع E2E)** | لم تُعدَّل ملفات `tests/e2e/*` أو `scripts/cleanup-demo-data.mjs`، و`auth.spec.ts:145` تأثر بتحويل `/account`. |

### 1.2 حكم الجاهزية الحالي للإطلاق (Release Verdict V2)
**الحكم النهائي:** **`CONDITIONAL NO-GO` (قفزة كبيرة من ~68% إلى ~86% جاهزية، لكن توجد 4 عوائق P0 محددة ومحدودة النطاق يجب إغلاقها أولاً قبل الفتح العام):**
1. **عائق إنتاج فوري (`V2-P0-01`) — متغير `OTP_HASH_SECRET` الإلزامي غير مضبوط محلياً أو (على الأرجح) على Vercel:** أضاف كوميت `29b566b` شرطاً صارماً في `src/lib/env.ts:142-146` يرمي استثناءً في `NODE_ENV === "production"` إذا كان `OTP_HASH_SECRET` مفقوداً (`< 16` حرفاً) — وهو **غير موجود في `.env.local`** ولم يُضَف في Vercel أمس؛ مما يعني أن **التسجيل واستعادة كلمة المرور على `https://dalilak-ye.vercel.app` سيفشلان فوراً** ما لم يُضَف `OTP_HASH_SECRET` في Vercel Production مع Redeploy!
2. **عائق مزامنة DB حي (`V2-P0-02`) — الهجرة `034` غير مطبّقة على Supabase الحي (و`035` تحتاج تحققاً وتطبيقاً):** أثبت الفحص المباشر أن `public.revoke_user_auth_sessions(p_target_user_id)` تعيد `PGRST202` على المشروع الحي، أي أن سياسات Storage الصارمة وإبطال جلسات الموقوفين في `034` (وفهارس/InitPlan في `035`) لم تُطبَّق حياً بعد.
3. **تراجع وظيفي حرج (`V2-P0-03`) — طرد مقدم الخدمة الجديد من معالج التفعيل بعد الخطوة الأولى مباشرة:** إعادة التوجيه في `src/app/[locale]/(provider)/workspace/page.tsx:66-71` تحوّل أي مستخدم لديه `hasProviderProfile === true` إلى `/provider/dashboard`؛ وبمجرد حفظ الخطوة 1 كمسودة (`is_published: false`) يُعاد رسم `/workspace` ويُطرد المستخدم خارج المعالج ذي المراحل الخمس!
4. **ثغرات أمنية/تشغيلية متبقية (`V2-P0-04`):** قابلية استدعاء `public.is_account_active(uuid)` من أي مستخدم مسجّل لمعرفة الحسابات الموقوفة؛ غياب فحص `is_account_active` عن مستدعي `get_request_counterpart_profile` و`notifications` وقراءة التخزين الخاص؛ عدم تحديد طول مصفوفات RPC `search_marketplace` للـ `anon` (قابلية إغراق CPU بتجاوز `/api/search`)؛ وتجاهل `verifyRequestPaymentParticipant` لجدول `admin_roles`.

---

## 2. Project Overview (نظرة عامة على المشروع وحالة البيانات الحية)

- **الهوية والنطاق الموحّدان:** **دليلك | Dalilak** — سوق رقمي ثنائي اللغة (عربي RTL `/ar` افتراضياً، إنجليزي LTR `/en`) للمهارات والخدمات المحلية في اليمن (`YER` افتراضياً مع دعم `SAR`/`USD` في تنسيق التحويلات المحلية).
- **المبدأ الأساسي (Single Account, Dual Mode):** حساب موحّد واحد (`auth.users` ↔ `public.profiles`) لكل مستخدم كعميل افتراضياً، مع تفعيل اختياري لملف مقدم خدمة (`public.provider_profiles`, `1:0..1`) دون حساب ثانٍ.
- **نموذج الدفع المحلي (T-050):** تنسيق التحويلات عبر الكريمي، البنوك اليمنية، شركات الصرافة، وشبكات التحويل المحلية داخل حاوية خاصة (`payment-receipts`) مع مراجعة حصرية لمقدم الخدمة وسجل تدقيق غير قابل للتعديل.
- **حالة قاعدة البيانات الحية (`ocokitggghbaienhgqgs`) بتاريخ 2026-11-28:**
  - `auth.users`: **20** مستخدماً (**15** مؤكداً، **5** غير مؤكدة) مقابل **19** صفاً في `public.profiles` *(ما زال هناك حساب واحد في `auth.users` بلا صف في `profiles`)*.
  - `locations`: `26` | `categories`: `11` | `subcategories`: `21` | `provider_profiles`: `8` *(+2)* | `services`: `14` *(+2)* | `qualifications`: `10` *(+1)* | `portfolio_items`: `7` | `reviews`: `5` *(+1)* | `service_requests`: `13` *(+3)* | `request_status_history`: `35` *(+8)* | `notifications`: `36` *(+9)* | `email_otp_challenges`: `7` *(+5)* | `provider_payment_methods`: **`1`** *(أول وسيلة دفع حقيقية أُضيفت!)* | `payment_receipts`: **`0`** | `payment_receipt_audit_logs`: **`0`** | `admin_roles`: **`0`** *(الجدول أُنشئ حياً)* | `admin_audit_logs`: **`0`** *(الجدول أُنشئ حياً)*.

---

## 3. Technology Stack (التقنيات والأطر والاعتماديات وتقييمها)

| الفئة | التقنية / المكتبة | الإصدار الفعلي | التقييم المحدّث بعد `29b566b` |
| --- | --- | --- | --- |
| إطار العمل | `next` (App Router + Server Actions) | `15.5.29` | **ممتاز.** أُضيف `bodySizeLimit: "6mb"` و`images: { formats: ["image/avif", "image/webp"], remotePatterns }` في `next.config.ts`. |
| واجهة المستخدم | `react` / `react-dom` | `19.1.0` | **ممتاز ومستقر.** استفاد أخيراً من `React.cache()` لمنع الازدواج بين `generateMetadata` والصفحات والمصادقة. |
| اللغة والأنواع | `typescript` (`strict`) + `server-only` | `^5` / `0.0.1` | **ممتاز (تحسن كبير).** أُضيفت `server-only` لحماية الوحدات الداخلية وأُعيد توليد `src/types/database.ts` بالكامل (18 جدولاً، 2 Views، 9 Enums، 10 RPCs). *(تبقى 19 دالة مساعدة تحوي `supabase: any` و3 تعارضات في aliases اليدوية بأسفل الملف)*. |
| التصميم والخطوط | `tailwindcss` `^4` + Cairo WOFF2 محلي + الشعار الرسمي | `^4` | **ممتاز.** أصول الشعار `public/brand/*` (`469 KB` لـ 4 ملفات PNG) + خطوط Cairo (`81.4 KB`). تباين الوضع الداكن للأخطاء أصبح AA/AAA. |
| مكونات UI | `@radix-ui/react-*` (11 حزمة بعد حذف `checkbox`) + `lucide-react` | حديثة | **ممتاز.** أُزيلت حزمة `@radix-ui/react-checkbox` غير المستخدمة. *(ما زال 13 `<select>` خام)*. |
| النماذج والتحقق | `react-hook-form` + `zod` | `7.91` / `3.25.76` | **ممتاز.** تحقق موحّد ومترجم في أغلب الأفعال. |
| التدويل | `next-intl` | `^4.14.9` | **ممتاز.** تطابق **100%** (`2,181 / 2,181` مفتاحاً)، `0` خصائص فيزيائية (`ml-/mr-`). |
| قاعدة البيانات والمصادقة | `@supabase/supabase-js` + `@supabase/ssr` | `2.119.0` / `0.12.7` | **قوي جداً بعد التحديث.** تم تطبيق `024` و`030`–`033` حياً، وينقص فقط تطبيق `034` و`035` حياً. |
| إرسال البريد | `nodemailer` + Resend HTTP | `^10.6.1` | **مستقر ومختبر.** ينقصه ضبط `OTP_HASH_SECRET` في `.env.local` وVercel وتبديل البريد المرسل لـ `info.dalilak.softdevs@gmail.com` بعد إصدار App Password (أو Resend على نطاق مخصص للإنتاج). |
| الحركة والتمرير | `motion` + `gsap` + `lenis` | حديثة | **تم إصلاح عبء التمرير الشامل!** عُزل `SmoothScrollProvider` في `src/app/[locale]/page.tsx` فقط دون بقية المسارات. |
| الاختبارات | `@playwright/test` + `eslint` | `1.65.1` / `9` | **ما زال نقطة الضعف الأكبر:** 0 تعديلات على Playwright في `29b566b`، لا يوجد Vitest لاختبارات الوحدة، وملف Chromium غير مثبّت محلياً. |

---

## 4. Architecture & Folder Structure (المعمارية وهيكل المجلدات)

### التحسينات الهيكلية المنجزة في `96944cd` و`29b566b`
- [x] حذف المجلد الميت `src/app/[locale]/(admin)/layout.tsx` والملفات الميتة `src/components/layout/public-{header,footer}.tsx`، `design-system-showcase.tsx`، `scroll-choreography.tsx`، `checkbox.tsx`، `sign-out-button.tsx`، `categories/actions.ts`، `provider-portfolio.tsx`، `provider-reviews.tsx`، `024_admin_roles.sql` المكررة، `supabase/full_setup.sql`، و`MASARAK_PROJECT_AUDIT.md`.
- [x] إنشاء طبقات نظيفة قابلة لإعادة الاستخدام:
  - `src/components/shared/brand-logo.tsx` (شعار رسمي موحد للوضعين الفاتح والداكن)
  - `src/components/shared/{navigation-progress,action-loading-banner,route-loading-skeleton,route-error-boundary,skip-to-content,smooth-scroll-context}.tsx`
  - `src/lib/{navigation-progress.ts, utils/focus-trap.ts, utils/image.ts, supabase/resolve-city-location.ts, supabase/storage-utils.ts}`
  - فصل الوحدات الداخلية بـ `import "server-only"`: `src/features/notifications/server/create-notification.ts`، `src/features/requests/queries.ts`، `src/features/portfolio/queries.ts`.
- [x] إضافة 6 أزواج جديدة من `loading.tsx` و`error.tsx` لمجموعات المسارات (`(public)`, `(customer)`, `customer`, `(provider)`, `provider`, `admin`) ليصل المجموع إلى **10 قطاعات محمية بحدود تحميل وخطأ**.
- [x] توحيد `/account → /customer/dashboard` و`/workspace → /provider/dashboard` *(مع وجود تراجع خطير في `/workspace` أثناء التفعيل الأولي — انظر `V2-P0-03`)*.

### الديون الهيكلية المتبقية
- ما زال هناك 3 مكونات مراجعات ميتة (`src/features/reviews/components/{review-card,review-list,review-summary}.tsx`)، ونسخة مكررة من `src/components/shared/language-switcher.tsx` (تُستخدم فقط في `auth-shell.tsx:7`)، وتكرار `CustomerLayout`/`ProviderLayout`، و4 استدعاءات `signOut()` و7 دوال `getInitials()` مكررة، و14 ملف `.gitkeep` داخل مجلدات غير فارغة، و3 مجلدات ميزات فارغة لما بعد MVP (`favorites`, `locations`, `moderation`).

---

## 5. Pages & Routes Inventory (جرد جميع الصفحات والمسارات — محدّث لـ `29b566b`)

يحتوي التطبيق على **36 ملف `page.tsx`** + **2 Route Handlers** (`/api/search` و`/[locale]/auth/callback`) + أصول الأيقونات (`/icon.png`, `/apple-icon.png`)، مع تغطية `loading.tsx`/`error.tsx` لـ **10 قطاعات** (ينقص فقط الصفحة الرئيسية و`(auth)/*`).

### 5.1 صفحات الزائر والصفحات العامة (Guest / Public)

| الصفحة | المسار | المستخدم | الحالة المحدّثة | الملاحظات والأدلة |
| --- | --- | --- | --- | --- |
| الرئيسية | `/[locale]` | Guest / All | `IMPLEMENTED & VERIFIED` | تضم الشعار الرسمي، `SmoothScrollProvider` المعزول هنا فقط، جرس إشعارات للمسجّلين (`PublicHeader`). ملاحظة: `page.tsx:90-95` لا يمرّر `initialNotifications` (استدعاء عميل إضافي عند التحميل)، وبلا `loading.tsx`/`error.tsx`. |
| دليل التصنيفات | `/[locale]/categories` | Guest / All | `IMPLEMENTED & VERIFIED` | مغطى بـ `(public)/{loading,error}.tsx`، بحث عميل، بيانات حقيقية. |
| تفاصيل التصنيف | `/[locale]/categories/[slug]` | Guest / All | `PARTIALLY IMPLEMENTED` | أُضيف ترقيم صفحات (`PaginationNav`)، لكنه ما زال يصفّي على `primary_category_id` فقط ولا يعرض خدمات التصنيف (`categories/queries.ts:250-258`). |
| دليل مقدمي الخدمات | `/[locale]/providers` | Guest / All | `PARTIALLY IMPLEMENTED` | يعمل حياً، لكنه ما زال يحدّ البحث بـ `.limit(150)` في الذاكرة ويثبّت `rating: null, reviewCount: 0` (`providers/queries.ts:773-774, 912-913`). |
| الملف العام لمقدم الخدمة | `/[locale]/providers/[slug]` | Guest / All (+ المالك) | `IMPLEMENTED BUT UNVERIFIED` | **تحسن حرج!** تم إصلاح `fetchReviews()` (`queries.ts:370-423`) وربط `get_public_provider_contact` (`queries.ts:430-459`) و`public_qualifications` (`:488-495`) و`React.cache()`. **خلل جديد متوسط:** `public-provider-profile.tsx:648-653` ينسى تمرير `service.pricingModel` فتظهر خدمة `custom_quote` كـ `"YER"` فقط! |
| البحث الشامل | `/[locale]/search` | Guest / All | `IMPLEMENTED BUT UNVERIFIED` | يعمل عبر RPC مفهرس حي `public.search_marketplace` مع Pagination وإصلاح `both`/`newest`/التقييم/المنطقة. ملاحظات: بطاقات النتائج لا تعرض التقييم المحسوب؛ وشريط الفلاتر النشطة يعرض `slug` المدينة/المنطقة الخام. |
| دليل الخدمات | `/[locale]/services` | Guest / All | `PARTIALLY IMPLEMENTED` | رُقي إلى Server-side Pagination عبر `executeMarketplaceSearch` + `PaginationNav`. **خلل جديد متوسط:** `service-card.tsx:80-85` ينسى `service.pricingModel` لـ `custom_quote`. |
| تفاصيل الخدمة | `/[locale]/services/[id]` | Guest / All (+ المالك) | `IMPLEMENTED BUT UNVERIFIED` | تم ربط `get_public_provider_contact` و`React.cache()` وإصلاح التقييمات؛ لم يُختبر حياً بعد التحديث. |
| نظام التصميم | `/[locale]/design-system` | Disabled (404) | `IMPLEMENTED & VERIFIED` | يعيد `notFound()`؛ ومكونه الضخم `design-system-showcase.tsx` حُذف بنجاح. |
| تسجيل الدخول | `/[locale]/login` | Guest Only | `IMPLEMENTED & VERIFIED` | بريد + كلمة مرور فقط، الشعار الرسمي، وFail-Closed لتعليق الحساب. *(تحديث: `AuthShell` ما زال يفتقد `SkipToContentLink`)*. |
| إنشاء حساب جديد | `/[locale]/register` | Guest Only | `BROKEN` *(إنتاجياً حتى ضبط `OTP_HASH_SECRET`)* | الكود والـ OTP الذري (`verify_or_increment_otp_attempt`) ممتازان، **لكن `src/lib/env.ts:142` يرمي خطأ في الإنتاج إذا لم يُضَف `OTP_HASH_SECRET` في `.env.local` وVercel!** |
| استعادة كلمة المرور | `/[locale]/forgot-password` | Guest Only | `BROKEN` *(إنتاجياً حتى ضبط `OTP_HASH_SECRET`)* | نفس شرط `OTP_HASH_SECRET` الإلزامي في الإنتاج (قبل `29b566b` كان يعمل حياً عبر fallback، وبعد `29b566b` يلزم إضافة `OTP_HASH_SECRET` فوراً). |
| تعيين كلمة مرور جديدة | `/[locale]/reset-password` | Recovery Session | `IMPLEMENTED BUT UNVERIFIED` | يفحص `is_active` و`account_status` داخل `updatePasswordAction`؛ لم يُختبر E2E، والصفحة تعرض النموذج قبل فحص وجود جلسة. |

### 5.2 صفحات العميل (Customer)

| الصفحة | المسار | المستخدم | الحالة المحدّثة | الملاحظات والأدلة |
| --- | --- | --- | --- | --- |
| تحويل الحساب | `/[locale]/account` | Customer | `IMPLEMENTED BUT UNVERIFIED` | تحوّلت لإعادة توجيه نظيفة إلى `/customer/dashboard` مع تمرير `?error=admin_access_denied` (حُلّت الازدواجية وتباين الأيقونة!). *(أثّرت على `tests/e2e/auth.spec.ts:145` في الجوال)*. |
| الملف الشخصي | `/[locale]/profile` | Customer | `IMPLEMENTED BUT UNVERIFIED` | مغطى بـ `(customer)/{loading,error}.tsx` ويمرّر `role` للمدير. |
| تعديل الملف الشخصي | `/[locale]/profile/edit` | Customer | `PARTIALLY IMPLEMENTED` | حُلّ حد `1 MB`، وحُذف الأفاتار القديم بعد التحديث، وحُلّ `.or()`. **متبقٍ:** مسح المدينة يترك `location_id` قديماً (`users/actions.ts:163-165`). |
| لوحة تحكم العميل | `/[locale]/customer/dashboard` | Customer | `PARTIALLY IMPLEMENTED` | تعرض تنبيه `admin_access_denied` ومغطاة بـ `loading/error.tsx`. **تراجع جديد:** إحصائيات الطلبات مقصوصة صمتاً عند 50 طلباً (`request-actions.ts:915,984`)! |
| قائمة طلبات العميل | `/[locale]/customer/requests` | Customer | `IMPLEMENTED BUT UNVERIFIED` | رُقيت إلى Server-side Pagination (`PaginationNav`) واستخدام `get_request_counterpart_profile`. |
| إنشاء طلب جديد | `/[locale]/customer/requests/new` | Customer | `PARTIALLY IMPLEMENTED` | حُلّت فحوصات `is_published`/`is_available`/`delivery_type` وترجمة `request-form.tsx`. **متبقٍ:** النص الخاطئ `tServ("publicEmptyDesc")` عند غياب `serviceId` (`page.tsx:102`). |
| تفاصيل طلب العميل | `/[locale]/customer/requests/[id]` | Customer (Owner) | `IMPLEMENTED BUT UNVERIFIED` | أُصلح عرض بيانات مقدم الخدمة عبر `get_request_counterpart_profile` وحد رفع الإيصالات `6mb`؛ **لم تُختبر دورة الدفع/التقييم حياً بعد** (`0` إيصالات في DB). |

### 5.3 صفحات مقدم الخدمة (Provider)

| الصفحة | المسار | المستخدم | الحالة المحدّثة | الملاحظات والأدلة |
| --- | --- | --- | --- | --- |
| مساحة العمل / التفعيل | `/[locale]/workspace` | User / Provider | **`BROKEN` (تراجع P0!)** | `workspace/page.tsx:66-71` يحوّل أي مستخدم لديه `hasProviderProfile === true` إلى `/provider/dashboard` حتى لو كان مسودة (`is_published: false`)، **فيطرد مقدم الخدمة الجديد من معالج الـ 5 خطوات فور حفظ الخطوة 1!** (ويُهدر استعلامَي تصنيفات قبل التحويل). |
| تحرير الملف المهني | `/[locale]/workspace/profile` | User / Provider | `IMPLEMENTED BUT UNVERIFIED` | أُضيف رابطها لقائمة الجوال و`UserMenu`، وأُضيفت معاينة مستندات المؤهلات بـ Signed URL (`getQualificationDocumentSignedUrlAction`). |
| لوحة تحكم مقدم الخدمة | `/[locale]/provider/dashboard` | User / Provider | `PARTIALLY IMPLEMENTED` | أُضيفت لها مفاتيح التوفر والنشر (بـ `aria-label`). **تراجع جديد:** إحصائيات الطلبات مقصوصة صمتاً عند 50 طلباً (`request-actions.ts:1039,1114`). |
| إدارة الخدمات | `/[locale]/provider/services` | Provider | `PARTIALLY IMPLEMENTED` | `layout` يمرّر `role` الآن؛ لكن `provider-services-manager.tsx:277-282` ينسى `service.pricingModel` عند تنسيق السعر. |
| إضافة / تعديل خدمة | `/[locale]/provider/services/{new,[id]/edit}` | Provider | `IMPLEMENTED BUT UNVERIFIED` | دعم كامل لنماذج التسعير الـ 4 (`fixed`, `hourly`, `starting_at`, `custom_quote`)، حد `6mb`، وحذف الصورة القديمة بعد نجاح DB فقط. |
| معرض الأعمال | `/[locale]/provider/portfolio` | Provider | `PARTIALLY IMPLEMENTED` | حُلّت مشكلة لون خطأ التنبيه و`existingImageUrl` والحذف الآمن. **متبقٍ:** رسالة الحجم تقول `2 MB` بدل `5 MB` (`portfolio-actions.ts:61`)، والتحقق في العميل يعرض نصوصاً إنجليزية (`portfolio-form.tsx:94`). |
| الطلبات الواردة وتفاصيلها | `/[locale]/provider/requests` و`/[id]` | Provider | `IMPLEMENTED BUT UNVERIFIED` | **تحسن حرج!** بيانات العميل (`full_name`, `avatar`, `city`, والتواصل بعد `accepted`) أصبحت تصل عبر `get_request_counterpart_profile` المطبّقة حياً، واختفت الإشعارات المكررة، وأُضيف Pagination. |
| وسائل استقبال الدفع | `/[locale]/provider/payment-methods` | Provider | `IMPLEMENTED BUT UNVERIFIED` | أُضيفت لقائمة الجوال و`UserMenu` وسُمّيت مفاتيح `<Switch>`، وأُضيفت أول وسيلة دفع حقيقية في DB الحي (`1` صف)، بانتظار اختبار دورة إيصال كاملة. |

### 5.4 صفحات مدير النظام (Admin) ومسارات النظام

| الصفحة | المسار | المستخدم | الحالة المحدّثة | الملاحظات والأدلة |
| --- | --- | --- | --- | --- |
| جذر الإدارة واللوحة | `/[locale]/admin` و`/admin/dashboard` | Admin | `PARTIALLY IMPLEMENTED` | `admin_roles` و`get_admin_platform_stats` موجودان حياً الآن، والبطاقات رُبطت بمسارات حقيقية ومغطاة بـ `admin/{loading,error}.tsx`. **متبقٍ:** `admin-header.tsx:65` يعرض `{admin.role.toUpperCase()}` بالإنجليزية الخام. |
| إدارة المستخدمين وتفاصيلهم | `/[locale]/admin/users` و`/[id]` | Admin | `PARTIALLY IMPLEMENTED` | `admin_list_users` و`admin_get_user_detail` و`admin_audit_logs` و`profiles.account_status` **أصبحت كلها حية في Supabase!** **متبقٍ:** الهجرة `034` غير مطبّقة حياً (`revoke_user_auth_sessions` يعيد `PGRST202`)، ومسار fallback ما زال يخترع `audit-${Date.now()}` (`:990-1001`). |
| إدارة التصنيفات | `/[locale]/admin/categories` | Admin | `IMPLEMENTED BUT UNVERIFIED` | حُذفت الأفعال الميتة؛ لا تزال تحسب العدادات بحلقات 1,000 صف في JS؛ وزر الحذف (`category-table.tsx:1323`) تباين hover به `4.28:1`. |
| وحدات الإدارة المؤجلة/الناقصة | `/admin/{providers,services,requests,reviews,settings}` | Admin | `MISSING` | ما زالت أزرار `"قريباً"` معطّلة؛ ولا توجد واجهة لتوثيق مقدمي الخدمات أو نزاعات الدفع. |
| API البحث ومردود المصادقة | `GET /api/search`، `GET /[locale]/auth/callback` | System | `PARTIALLY IMPLEMENTED` | `/api/search` حصل على Rate Limit (60/دقيقة في الذاكرة) و`Cache-Control`؛ `/auth/callback` أضاف فحص Fail-Closed لـ `is_active` لكنه ما زال يثق بـ `request.nextUrl.origin`. |

---

## 6. Features Implementation Audit (تدقيق الوظائف الأساسية — محدّث)

- **الحسابات والمصادقة:** `PARTIALLY IMPLEMENTED` — تسجيل الدخول بكلمة المرور فقط والتحقق بـ 4 أرقام OTP ذرياً (`verify_or_increment_otp_attempt` حياً) وفصل `OTP_HASH_SECRET` عن `SUPABASE_SERVICE_ROLE_KEY` كلها منفذة بجودة عالية؛ لكن **إغفال إضافة `OTP_HASH_SECRET` في `.env.local` وVercel يكسر OTP الإنتاجي فوراً**، كما يغيب IP Rate Limiting.
- **الملف الشخصي وتفعيل مقدم الخدمة:** `BROKEN` *(جزئياً في خطوة التفعيل)* — الملف الشخصي ومعاينة المؤهلات بـ Signed URL وحذف الصور الآمن ونماذج التسعير الـ 4 كلها ممتازة؛ لكن **تراجع تحويل `/workspace` يطرد مقدم الخدمة الجديد بعد الخطوة 1**، وتبقى مشكلة `location_id` عند مسح المدينة و3 بطاقات لا تمرر `pricingModel`.
- **اكتشاف الخدمات والبحث:** `PARTIALLY IMPLEMENTED` — قفزة نوعية بإنشاء RPC `public.search_marketplace` المفهرس حياً مع فلاتر `both`/`newest`/التقييم/المنطقة وPagination؛ يتبقى تفعيل التقييمات والبحث المفهرس على `/providers`، وعرض خدمات التصنيف على `/categories/[slug]`، وإظهار التقييمات على بطاقات البحث، وحماية مصفوفات RPC من الإدخال غير المحدود.
- **الطلبات والإشعارات والتقييمات:** `IMPLEMENTED BUT UNVERIFIED` — جميع الأعطال السابقة حُلّت (بيانات العميل عبر `get_request_counterpart_profile`، إزالة الإشعارات المكررة وحجب `INSERT` المباشر، فحص التوفر ونوع التسليم، حذف المدير للتقييمات، وفحص العدد الصحيح)؛ يتبقى إصلاح سقف 50 طلباً في إحصائيات اللوحات والاختبار الحي E2E.
- **الدفع المحلي (T-050):** `IMPLEMENTED BUT UNVERIFIED` — إضافة أول وسيلة دفع حقيقية (`1` صف في DB)، إصلاح حد الرفع `6mb` وإصلاح `revalidatePath` وقائمة الجوال؛ لكن `payment_receipts` ما زال **`0` صفوف** (غير مُختبر حياً بعد)، و`verifyRequestPaymentParticipant` يتجاهل `admin_roles` و`account_status`.
- **لوحة الإدارة:** `PARTIALLY IMPLEMENTED` — البنية الحية لإدارة المستخدمين والتصنيفات والنظرة العامة أصبحت متوفرة في Supabase (باستثناء تطبيق `034` حياً لإبطال الجلسات)، بينما 5 أقسام إدارية (`providers`, `services`, `requests`, `reviews`, `settings`) ما زالت `MISSING`.

---

## 7. User Roles & Permissions (أدوار المستخدمين ومصفوفة الصلاحيات — محدّث)

| الصلاحية / الإجراء | الزائر (`anon`) | العميل | مقدم الخدمة | المشرف (`moderator`) | المدير (`admin`) | الحالة المحدّثة |
| --- | :---: | :---: | :---: | :---: | :---: | --- |
| تصفح السوق والبحث المفهرس | نعم | نعم | نعم | نعم | نعم | `IMPLEMENTED & VERIFIED` *(فُحص حياً مع `anon`)* |
| قراءة التواصل المفعّل اختيارياً (`get_public_provider_contact`) | نعم | نعم | نعم | نعم | نعم | `IMPLEMENTED & VERIFIED` *(RPC حي يعمل لـ `anon`)* |
| قراءة `qualifications.document_storage_path` | **محظور (`42501`)** | محظور لغير المالك | المالك فقط | نعم | نعم | `IMPLEMENTED & VERIFIED` *(ثبت `42501` حياً)* |
| رؤية بيانات العميل/مقدم الخدمة داخل الطلب (`get_request_counterpart_profile`) | **محظور (`42501`)** | طرف الطلب | طرف الطلب | نعم | نعم | `PARTIALLY IMPLEMENTED` *(ناقص فحص نشاط المستدعي!)* |
| عرض وسائل الدفع ورفع/مراجعة إيصال التحويل | لا | العميل (بعد القبول) | المقدم (مراجعة فقط) | قراءة | قراءة *(يتجاهل `admin_roles`!)* | `PARTIALLY IMPLEMENTED` |
| كتابة/تعديل/حذف التقييمات | قراءة فقط | المالك (طلب مكتمل) | لا على نفسه | لا | حذف مفعّل | `IMPLEMENTED BUT UNVERIFIED` |
| دخول `/admin/*` وإدارة المستخدمين والتصنيفات | لا | لا | لا | **مرفوض** | نعم *(موقوف محظور)* | `PARTIALLY IMPLEMENTED` *(ناقص تطبيق `034` حياً)* |
| توثيق مقدمي الخدمات ومراجعة مستندات المؤهلات | لا | لا | رفع/معاينة ملفاته | لا واجهة | لا واجهة | `MISSING` |

---

## 8. User Journeys (تحليل مسارات المستخدم الفعلية بعد `29b566b`)

### 8.1 رحلة الزائر (Guest)
- **الحالة:** تحسّنت جذرياً — التصفح والبحث المفهرس (`search_marketplace`) وعرض التقييمات (`fetchReviews`) ووسائل التواصل المفعّلة (`get_public_provider_contact`) ورابط «إرشادات الأخصائيين» (`/#how-it-works`) كلها أُصلحت وتعمل مع `anon` حياً.
- **المتبقي:** بطاقات الخدمة من نوع `custom_quote` تعرض `"YER"` بدون عبارة «عرض سعر مخصص»، ودليل `/providers` لا يعرض التقييمات، وصفحة `/categories/[slug]` لا تعرض الخدمات.

### 8.2 رحلة العميل (Customer)
- **الحالة:** الدخول يحوّله بنجاح عبر `/account` → `/customer/dashboard`، الطلبات تدعم الترقيم وعرض بيانات مقدم الخدمة ووسائل الدفع ورفع إيصال حتى `5 MB` والتقييم بعد الإكمال.
- **نقاط التعطل المتبقية:**
  - **تسجيل حساب جديد أو استعادة كلمة مرور على الإنتاج** متوقفان ما لم يُضَف `OTP_HASH_SECRET` في Vercel Production!
  - إحصائيات لوحة التحكم مقصوصة عند 50 طلباً؛ ودورة الدفع المحلي الكاملة لم تُختبر حياً بعد (`0` إيصالات).

### 8.3 رحلة العميل المتحول إلى مقدم خدمة (Customer → Provider Onboarding)
- **نقطة تعطل حرجة جديدة (`V2-P0-03`):**

```mermaid
flowchart TD
  P1["/ar/workspace (hasProviderProfile = false)"] --> P2["حفظ الخطوة 1 (saveProviderOnboardingDraftAction)"]
  P2 --> P3["إنشاء صف مسودة (is_published = false) + revalidatePath(/workspace)"]
  P3 --> P4["إعادة رسم workspace/page.tsx -> hasProviderProfile = true"]
  P4 --> P5["عطل P0: Redirect فوري إلى /ar/provider/dashboard وطرد المستخدم قبل الخطوات 2-5!"]
```

### 8.4 رحلة مقدم الخدمة (Provider)
- **الحالة:** أصبحت أقوى بكثير — رؤية بيانات العميل في الطلبات، إلغاء الإشعارات المكررة، معاينة مستندات المؤهلات بـ Signed URL، نماذج تسعير الخدمات الـ 4، مفاتيح التوفر/النشر في `/provider/dashboard`، وروابط الدفع والملف المهني في قائمة الجوال.
- **المتبقي:** إصلاح سقف 50 طلباً في إحصائيات اللوحة، إصلاح عرض سعر `custom_quote` في بطاقات `/provider/services`، واختبار مراجعة إيصال تحويل حقيقي E2E.

### 8.5 رحلة الإدارة (Admin)
- **الحالة:** `admin_roles` و`admin_audit_logs` وأعمدة التعليق وRPCs (`admin_list_users`، `admin_get_user_detail`، `get_admin_platform_stats`) أصبحت كلها حية في Supabase، ورابط الإدارة يظهر في كل الصفحات، وتجاوز المدير الموقوف أُغلق.
- **المتبقي:** تطبيق الهجرة `034` حياً لتفعيل `revoke_user_auth_sessions`، تصحيح `verifyRequestPaymentParticipant` ليدعم `admin_roles`، وتنفيذ وحدات التوثيق والإشراف المتبقية (`DAL-017`/`018`).

---

## 9. Database & Supabase Audit (تدقيق قاعدة البيانات وSupabase الحية — 2026-11-28)

### 9.1 مطابقة الهجرات الـ 26 مع قاعدة البيانات الحية (`ocokitggghbaienhgqgs`)
أصبح مجلد `supabase/migrations/` نظيفاً تماماً بـ **26 ملف هجرة مرتبة زمنياً** (بعد حذف المكررة `024_admin_roles.sql` وحذف `full_setup.sql` الفارغ وإعادة تسمية `025` → `20261127000030`):

| الهجرة | الحالة في Supabase الحي (مُثبت بالفحص المباشر) | الدليل الفعلي |
| --- | :---: | --- |
| `000001` – `000029` | **مطبّقة حياً** | الجداول الـ 16 الأساسية + `email_otp_challenges` (`7` صفوف). |
| `20261110000024_admin_roles.sql` | **مطبّقة حياً** | جدول `admin_roles` موجود ومغلق عن `anon` (`42501`)، و`get_admin_platform_stats` يعمل و`is_admin(uuid)` محذوفة (`PGRST202`). |
| `20261127000030_user_account_status.sql` | **مطبّقة حياً** | جدول `admin_audit_logs` وأعمدة `profiles.{account_status,email,suspended_*}` و`admin_list_users`/`admin_get_user_detail` موجودة وتعمل، و`anon` يقرأ `provider_profiles`/`services` بسلام. |
| `20261128000031_public_contact_and_request_counterpart_rpcs.sql` | **مطبّقة حياً** | `get_public_provider_contact` (`anon` OK) و`get_request_counterpart_profile` (`anon` `42501`، `service_role` OK). |
| `20261128000032_security_hardening_otp_rls_views.sql` | **مطبّقة حياً** | `verify_or_increment_otp_attempt` (`anon` `42501`، `service_role` OK)، وجدول `qualifications` الأساسي مغلق عن `anon` (`42501`). |
| `20261128000033_indexed_marketplace_search.sql` | **مطبّقة حياً** | `search_marketplace` يعيد JSON حقيقياً (`min_price: 6000, max_price: 180000, city_counts`). |
| **`20261128000034_fail_closed_storage_and_session_revocation.sql`** | **`NOT APPLIED` (مؤكد!)** | **`revoke_user_auth_sessions` أعاد `PGRST202` حتى لـ `service_role`!** (أي أن سياسات Storage الصارمة وإبطال جلسات الموقوفين غير مفعّلة حياً بعد). |
| **`20261128000035_performance_fk_indexes_and_rls_initplan.sql`** | **`UNVERIFIED` (يُرجَّح غير مطبّقة)** | لم يمكن فحص `pg_indexes`/`pg_policies` مباشرة بدون Supabase MCP بعد إعادة التشغيل؛ يُفترض التحقق منها وتطبيقها مع `034`. |

### 9.2 جدول ربط الوظائف بقاعدة البيانات الحية (18 جدولاً + 2 Views + 5 حاويات)

| الوظيفة | الجداول / الدوال المرتبطة | الاتصال الحي (`2026-11-28`) | حالة التنفيذ | الملاحظات |
| --- | --- | --- | --- | --- |
| المصادقة وOTP الذري | `auth.users (20)`, `profiles (19)`, `email_otp_challenges (7)`, `verify_or_increment_otp_attempt` | متصل حياً ومحصّن | `PARTIALLY IMPLEMENTED` | ينقص ضبط `OTP_HASH_SECRET` في الإنتاج ووجود مستخدم يتيم واحد في `auth.users` بلا `profile`. |
| التواصل العام وطرفي الطلب | `public_profiles`, `get_public_provider_contact`, `get_request_counterpart_profile` | متصل حياً ويعمل | `PARTIALLY IMPLEMENTED` | ينقص فحص `is_account_active` للمستدعي في `get_request_counterpart_profile`، وملاحظة optimization fence على `list_public_profiles()`. |
| المؤهلات والمستندات الخاصة | `qualifications (10)`, `public_qualifications`, `storage.provider-documents (private)` | متصل حياً؛ الجدول الأساسي محجوب عن `anon` | `IMPLEMENTED & VERIFIED` | معاينة Signed URL أُضيفت؛ ينقص `is_account_active` على SELECT الخاص. |
| البحث المفهرس والاكتشاف | `search_marketplace`, `provider_profiles (8)`, `services (14)`, `categories (11)`, `subcategories (21)` | متصل حياً ويعمل | `PARTIALLY IMPLEMENTED` | ينقص تحديد طول مصفوفات RPC لمنع DoS، وتحديث `/providers` directory لاستخدام التقييمات. |
| الطلبات، السجل، التقييمات، الإشعارات | `service_requests (13)`, `request_status_history (35)`, `reviews (5)`, `notifications (36)` | متصل حياً | `PARTIALLY IMPLEMENTED` | `INSERT` المباشر على `notifications` مُلغى؛ ينقص `is_account_active` على `notifications` RLS. |
| الدفع المحلي والإيصالات | `provider_payment_methods (1)`, `payment_receipts (0)`, `payment_receipt_audit_logs (0)`, `storage.payment-receipts (private)` | متصل حياً (`1` وسيلة، `0` إيصالات) | `IMPLEMENTED BUT UNVERIFIED` | لم يُختبر رفع/مراجعة إيصال حياً بعد؛ وينقص دعم `admin_roles` في `verifyRequestPaymentParticipant`. |
| الإدارة وتعليق الحسابات | `admin_roles (0)`, `admin_audit_logs (0)`, `admin_list_users`, `admin_get_user_detail`, `admin_set_user_account_status` | مطبّقة لغاية `033`؛ **تنقص `034` حياً** | `PARTIALLY IMPLEMENTED` | تطبيق `034` حياً ضروري لإبطال الجلسات وتقييد Storage على الموقوفين. |

---

## 10. Authentication Audit (تدقيق المصادقة المحدّث)

- **التحسينات المنجزة في `29b566b`:**
  - [x] التحقق الذري من OTP عبر `public.verify_or_increment_otp_attempt` (`FOR UPDATE` في SQL) — أغلق ثغرة سباق الـ 4 أرقام بالكامل.
  - [x] إزالة فحص ساعة جهاز العميل `sentAt` والاعتماد الكامل على `expires_at` في PostgreSQL.
  - [x] منع إعادة إرسال `signup` لحساب مؤكد بالفعل، ورفض الحسابات الموقوفة (Fail-Closed) في `otp-service.ts` و`middleware.ts` و`proxy.ts` و`auth/callback` و`updatePasswordAction`.
  - [x] فصل `OTP_HASH_SECRET` تماماً عن `SUPABASE_SERVICE_ROLE_KEY`.
- **العوائق والملاحظات المتبقية:**
  - **حرج (`V2-P0-01`):** `src/lib/env.ts:142-146` يرمي خطأ فورياً في الإنتاج عند غياب `OTP_HASH_SECRET` — وهو غير موجود في `.env.local` ويحتاج التأكد من إضافته في Vercel Production مع Redeploy.
  - **أمان متوسط:** لا يوجد IP-based rate limiting على أفعال المصادقة وOTP، وفحص وتيرة الإرسال (`otp-service.ts:151-215`) غير ذري؛ كما أن `/auth/callback/route.ts:38` ما زال يستخدم `request.nextUrl.origin` بدلاً من `env.NEXT_PUBLIC_SITE_URL`، و`reset-password/page.tsx` لا يفحص وجود جلسة قبل عرض النموذج.
  - **تفعيل البريد الجديد (`info.dalilak.softdevs@gmail.com`):** بانتظار توليد 16-char Google App Password من المالك لتبديله بأمان في `.env.local` وVercel.

---

## 11. UI/UX Audit (تدقيق تجربة المستخدم والهوية البصرية — محدّث)

### ما تم إنجازه بجودة عالية (`96944cd` + `29b566b`)
- [x] دمج الشعار الرسمي لـ **دليلك | Dalilak** (`BrandLogo` + 4 أصول PNG للوضعين + أيقونات التطبيق) بانتقال CSS فوري بدون وميض.
- [x] إصلاح تباين `--destructive` في الوضع الداكن من `1.42:1` إلى **`5.65:1`–`7.09:1`** (WCAG AA/AAA) وإصلاح تنبيه الخطأ في `portfolio-manager.tsx` وتباين `/account`.
- [x] إضافة شريط التقدم العام عند التنقل (`NavigationProgress`) و`ActionLoadingBanner` وتوحيد `/account` و`/workspace` وإضافة جرس الإشعارات في `PublicHeader`.
- [x] تطابق ترجمة **100%** (`2,181 / 2,181` مفتاحاً) وتنظيف النصوص الإنجليزية في `request-form.tsx`, `review-form.tsx`, `pagination.tsx`, `dashboard-sidebar.tsx` وإزالة `"عميل موثق"` من `providers/queries.ts`.

### الملاحظات البصرية والتجريبية المتبقية
1. **`category-table.tsx:1323`:** زر الحذف يفتقد `hover:text-destructive-subtle-foreground` فيعطي تباين `4.28:1` (< 4.5:1) عند التحويم في الوضع الداكن.
2. **أحادية ألوان الدلالة في الفاتح وتباين `--success` الداكن:** `--palette-light-error: #102a36` يطابق لون النص العادي؛ و`--palette-success: #4b91a1` في الداكن يعطي `4.11:1` على `--card` (`#142b35`).
3. **أصول الشعار والـ OG:** `BrandLogo` يضبط `priority` على صورتي الفاتح والداكن معاً (preload مزدوج)؛ و`route-loading-skeleton.tsx:47` ما زال يعرض الحرف القديم `{tCommon("brandMonogram")}` بدل `<BrandLogo variant="mark" />`؛ وصورة OpenGraph (`layout.tsx:69-76`) تستخدم الشعار الشفاف `967×309` بدل بطاقة `1200×630` غير شفافة.
4. **تكرار نص الخطأ في جميع حدود `error.tsx` الـ 10** (`RouteErrorBoundary:44-57` و4 ملفات قديمة)، والنسخ الخاطئ في `customer/requests/new/page.tsx:102`، والنصوص الخام في `admin-header.tsx:65` (`{admin.role.toUpperCase()}`) و`service-form.tsx:881` و`portfolio-form.tsx:94`، وميض `ThemeToggle` في الفاتح، وبقاء `--font-mono` مرتبطاً بـ Cairo، و136 مرجعاً لأسماء `emerald/turquoise` القديمة في CSS.

---

## 12. Responsive & Accessibility Audit (التوافق مع الشاشات وإتاحة الوصول — محدّث)

### ما تم إصلاحه بالكامل في `29b566b`
- [x] **0 `<main>` متداخلة** في كامل المشروع (أُصلحت في ~25 صفحة).
- [x] **`src/lib/utils/focus-trap.ts`** مفعّل داخل `MobileNavigation` (`DrawerPresence`) و`MediaLightbox` و`AdminSidebar`.
- [x] **`AdminSidebar`** على الجوال يطبق `inert` و`aria-hidden` وقفل التمرير واستعادة التركيز عند الإغلاق.
- [x] **16/16 `<Switch>`** مُسمّاة بالكامل، و`NotificationDropdown` حصل على `aria-label` و`max-w-[calc(100vw-2rem)]`.
- [x] إضافة روابط `/provider/payment-methods` و`/workspace/profile` و`/profile/edit` في `MobileNavigation` و`UserMenu`.
- [x] إضافة `<SkipToContentLink />` في `PublicLayout`, `CustomerLayout`, `ProviderLayout`, `AdminLayout`.

### المخالفات والملاحظات المتبقية
- **`AuthShell` (`src/features/authentication/components/auth-shell.tsx:26,55-58`):** ما زال يفتقد `<SkipToContentLink />` و`id="main-content"` *(رغم ادعاء `docs/DESIGN_SYSTEM.md:133` وجودهما!)*.
- **13 عنصر `<select>` خام** (في الدفع، التسجيل المهني، المؤهلات، والملف الشخصي)، وأزرار لمس صغيرة (`size-7`/`h-7` = `28px`) في `category-table.tsx`, `subcategory-manager.tsx`, `request-payment-panel.tsx`.
- **تسلسل العناوين:** `AlertTitle` (`alert.tsx:46`) ما زال `<h5>`، و`AdminHeader` (`admin-header.tsx:43`) يضع `<h1>` في الشريط العلوي الثابت؛ وصفحة `app/not-found.tsx` تعمل بالوضع الفاتح وبالعربية فقط.

---

## 13. Security Audit (التدقيق الأمني المحدّث بعد `29b566b`)

> **التزام السرية:** لم يتم تضمين أي مفاتيح API أو كلمات مرور أو أسرار `.env.local` في هذه الوثيقة.

### 13.1 الثغرات الحرجة/العالية التي أُغلقت فعلياً في `29b566b`
- [x] **سباق محاولات OTP (S-01 جزئياً):** دالة `public.verify_or_increment_otp_attempt` الذرية (`FOR UPDATE`) مطبّقة حياً ومُختبَرة.
- [x] **تجاوز المدير الموقوف (S-02):** حُذفت دالة `is_admin(uuid)` المزدوجة وأُلزم فحص `is_active = true AND account_status = 'active'` في SQL والكود.
- [x] **دوال `"use server"` المكشوفة (S-03):** نُقلت `createNotification` و`getServiceRequestInitData` و`getProviderPortfolioItems` إلى `server-only`، وحُذفت `categories/actions.ts` الميتة، وسُحبت صلاحية `INSERT` المباشر على `notifications`.
- [x] **كشف مسار مستندات المؤهلات (S-04):** أُغلقت `public.qualifications` عن `anon` (`42501` مُثبت حياً) وتُقرأ البيانات العامة من `public_qualifications`.
- [x] **عارضا `SECURITY DEFINER` (`2 × ERROR`):** حُوّلا إلى `WITH (security_invoker = true)`، وثُبّت `SET search_path` على `sync_service_publication_status`.
- [x] **مرشّحات `.or()` غير المهربة (S-07):** أُزيلت بالكامل واستُبدلت بـ `resolveCityLocationId()`.
- [x] **البيانات الشخصية والأخطاء الخام (S-10/S-08 جزئياً):** أُزيل `moha12nadd@gmail.com` و`ownerDemo`، وأُضيف فحص `isValidProjectStoragePublicUrl()` و`crypto.randomUUID()` وحجب `error.message` الخام.

### 13.2 الثغرات والمخاطر الأمنية المتبقية أو الجديدة (مؤكدة بالأدلة)

| # | الخطورة | الثغرة / المشكلة | الدليل (`file:line`) | التأثير والإصلاح المقترح |
| :---: | :---: | --- | --- | --- |
| **V2-S01** | **CRITICAL (تشغيلي/أمني)** | **غياب `OTP_HASH_SECRET` في بيئة الإنتاج و`.env.local`** | `src/lib/env.ts:142-146`، `.env.local` | `getOtpHashSecret()` يرمي استثناءً قاتلاً في `NODE_ENV=production` عند غياب `OTP_HASH_SECRET` (`>=16` حرفاً) — مما يعطّل التسجيل واستعادة كلمة المرور على الإنتاج إذا لم يُضف في Vercel! **الحل:** توليد سر عشوائي قوي (`openssl rand -hex 32`) وإضافته كـ Secret في Vercel Production و`.env.local` ثم Redeploy. |
| **V2-S02** | **HIGH** | **الهجرة `034` غير مطبّقة في Supabase الحي** | الفحص الحي: `revoke_user_auth_sessions` → `PGRST202` | سياسات حظر الكتابة على حاويات Storage الـ 5 وإبطال جلسات الموقوفين في `20261128000034` ليست مفعّلة في القاعدة الحية بعد! *(ولاحظ أن `034:248,256` يبلع `insufficient_privilege` صمتاً على `auth.sessions`/`auth.refresh_tokens` — يجب اختبار صلاحية التنفيذ فعلياً)*. |
| **V2-S03** | **HIGH** | **كشف حالة تعليق أي مستخدم عبر `public.is_account_active(uuid)`** | `20261127000030:347-364` | دالة `SECURITY DEFINER` في `public` متاحة للـ `authenticated` بأي `check_user_id` عشوائي، تسمح بتعداد كل الحسابات الموقوفة عبر `/rest/v1/rpc/is_account_active`. **الحل:** نقلها إلى `app_private` أو قصرها على `check_user_id = auth.uid() OR is_moderator_or_admin()`. |
| **V2-S04** | **HIGH** | **4 سطوح ما زالت تفتقد فحص `is_account_active` للمستخدم الموقوف خلال صلاحية JWT (ساعة)** | `20261128000031:91-150` (`get_request_counterpart_profile`), `035:197-218` + `notification-actions.ts:59,121,158,227`, `035:228-238` + `026:994-1015` (Storage SELECT), `providers/actions.ts:893`, `payment-receipt-actions.ts:973` | مستخدم موقوف يحمل JWT صالحاً ما زال يمكنه عبر REST/Storage سحب هاتف/بريد الطرف الآخر في طلب سابق، وقراءة/تعديل `notifications`، وتحميل مستندات وإيصالات خاصة. **الحل:** إضافة `is_account_active((select auth.uid()))` في تلك الدوال والسياسات الـ 4. |
| **V2-S05** | **MEDIUM** | **إدخالات مصفوفات غير محدودة في RPC `search_marketplace` للـ `anon` (ثغرة DoS)** | `20261128000033:249-299,805-807` | يمكن لأي زائر `anon` تجاوز Rate Limit الخاص بـ `/api/search` واستدعاء `/rest/v1/rpc/search_marketplace` مباشرة بمصفوفات `p_tokens` ضخمة لإجهاد CPU في Postgres. **الحل:** فرض `array_length <= 12` وطول نص `<= 120` داخل SQL في بداية الدالة. |
| **V2-S06** | **MEDIUM** | **تجاهل `admin_roles` في فحص صلاحيات الدفع + 10 سياسات إدارية بـ `TO public`** | `payment-receipt-actions.ts:200-221`، `005:140-154,223-226`، `008:32-48,70-86` | `verifyRequestPaymentParticipant` يفحص `profiles.role` فقط دون `checkUserIsAdmin` (يمنع مديري `admin_roles` من رؤية الإيصالات)؛ و10 سياسات كتابة إدارية على `locations`/`categories`/`subcategories`/`profiles` لم تحدد `TO authenticated`. |
| **V2-S07** | **MEDIUM** | **غياب IP Rate Limit على OTP/Auth + غياب `CSP` + الثقة بـ `request.nextUrl.origin` + فحص HaveIBeenPwned** | `otp-service.ts:151-215`, `next.config.ts:41-59`, `auth/callback/route.ts:38`, `api/search/route.ts:24-37`, `providers/actions.ts:678` | Rate Limit في `/api/search` محفوظ بذاكرة العملية (لا يصمد عبر Serverless instances ويعتمد `X-Forwarded-For`)؛ ولا يوجد IP Rate Limit على OTP ولا CSP؛ و`auth/callback` يثق بـ `request.nextUrl.origin`؛ و`providers/actions.ts:678` يخزن `documentEntry.name` دون تطهير؛ ويحتاج تفعيل Leaked Password Protection في لوحة Supabase. |

---

## 14. Performance Audit (تدقيق الأداء والتحميل — محدّث)

### المكاسب المؤكدة في `29b566b`
- [x] **عزل `SmoothScrollProvider` (Lenis + GSAP)** داخل الصفحة الرئيسية فقط (`src/app/[locale]/page.tsx:5,90`).
- [x] **تحسين الصور (`next/image`):** إضافة `avif`/`webp` و`remotePatterns` في `next.config.ts` وتحديث 9 مكونات لـ `next/image` مع `shouldBypassImageOptimization`.
- [x] **`React.cache()`:** إزالة ازدواجية الجلب بين `generateMetadata` والصفحة على `/providers/[slug]` و`/services/[id]` وتقليص تكرار فحوص المصادقة والإدارة.
- [x] **البحث المفهرس في PostgreSQL (`search_marketplace`):** استغلال فهارس `pg_trgm` وإضافة ترقيم صفحات حقيقي في `/search` و`/services` و`/categories/[slug]` والطلبات.
- [x] **إعادة توليد `src/types/database.ts` وحذف 14 ملفاً ميتاً + `@radix-ui/react-checkbox`**.

### فرص الأداء المتبقية (P1/P2)
1. **حاجز تحسين الاستعلامات (`Optimization Fence`) في `public_profiles` و`public_qualifications` (`20261128000032:153-270`):** دوال `SECURITY DEFINER` المرجِعة لجدول (`app_private.list_public_profiles()`) لا يُدمجها مخطّط PostgreSQL (`Function Scan` كامل على الجدول في كل Join أو فحص RLS للزائر) — مع نمو المستخدمين يُفضَّل تحويلها إلى دالة مُفلترة بمعرّف `id` أو سياسة عمودية مفهرسة.
2. **الهجرة `035` (`idx_qualifications_verified_by`, `idx_services_subcategory_category`, وإعادة كتابة `auth_rls_initplan`):** مكتوبة بنظافة في المستودع لكن يجب التأكد من تطبيقها فعلياً على Supabase الحي.
3. **استعلامات مهدرة ومحدودة:**
   - `workspace/page.tsx:60-71` يجلب التصنيفات قبل فحص إعادة التوجيه؛ و`app/[locale]/page.tsx:90-95` لا يمرر `initialNotifications` إلى `PublicLayout`.
   - `admin/categories/actions/category-actions.ts:290-352` ما زال يجمع العدادات في JS بحلقات 1,000 صف؛ و`providers/queries.ts:773-774` يقرأ 150 صفاً في الذاكرة لـ `/providers`.
   - `69` استدعاء `.select("*")` ما زال موجوداً (انخفض من 83)، و`0` استخدام لـ `next/dynamic` للمكونات الثقيلة (`provider-onboarding-journey.tsx`، `header-search.tsx`، `request-payment-panel.tsx`).
   - `BrandLogo` يحمّل صورتي الفاتح والداكن مع `priority` مزدوج؛ وصورة خام واحدة متبقية (`provider-onboarding-journey.tsx:2124`) لصورة منشورة.

---

## 15. Bugs & Technical Debt (سجل الأخطاء والتراجعات المحدّث)

### 15.1 الأخطاء والتراجعات الحية المؤكدة (محدّث لـ `29b566b`)

| المعرّف | الخطورة | النوع | الدليل (`file:line`) | الوصف المختصر |
| --- | :---: | :---: | --- | --- |
| **V2-BUG-01** | `P0` | **PRODUCTION OUTAGE RISK** | `src/lib/env.ts:142-146` + `.env.local` | رمي خطأ في الإنتاج عند غياب `OTP_HASH_SECRET` — سيعطّل التسجيل واستعادة كلمة المرور على Vercel ما لم يُضَف المتغير الآن. |
| **V2-BUG-02** | `P0` | **LIVE DB DRIFT** | Live probe `PGRST202` + `20261128000034` | الهجرة `034` غير مطبّقة على Supabase الحي (`revoke_user_auth_sessions` غير موجودة حياً)، و`035` بحاجة للتحقق والتطبيق. |
| **V2-BUG-03** | `P0` | **REGRESSION** | `src/app/[locale]/(provider)/workspace/page.tsx:66-71` | طرد مقدم الخدمة الجديد من معالج التفعيل (5 مراحل) إلى `/provider/dashboard` فور حفظ مسودة الخطوة 1! |
| **V2-BUG-04** | `P1` | **REGRESSION** | `src/features/requests/actions/request-actions.ts:915,984,1039,1114` | إحصائيات لوحة العميل ومقدم الخدمة مقصوصة صمتاً عند 50 طلباً (`getPaginated*` يقيّد `pageSize` بـ 50 ويتجاهل `statusCounts`). |
| **V2-BUG-05** | `P1` | **NEW BUG** | `service-card.tsx:80`, `public-provider-profile.tsx:648`, `provider-services-manager.tsx:277` | عدم تمرير `service.pricingModel` لـ `formatServicePrice` يجعل خدمات `custom_quote` تظهر كـ `"YER"` فقط في البطاقات! |
| **V2-BUG-06** | `P1` | **REGRESSION (E2E)** | `tests/e2e/auth.spec.ts:145-151`, `service-requests.spec.ts:148`, `scripts/cleanup-demo-data.mjs:52-120` | تحويل `/account` كسر اختبار Sign Out على الجوال؛ واختبار التقييم و`cleanup-demo-data.mjs` لم يُحدَّثا. |
| **V2-BUG-07** | `P1` | **STILL OPEN** | `payment-receipt-actions.ts:200-221`, `users/actions.ts:163-165`, `portfolio-actions.ts:61`, `portfolio-form.tsx:94` | تجاهل `admin_roles` في الدفع؛ عدم تصفير `location_id` عند مسح المدينة؛ رسالة `2 MB` بدل `5 MB` وتحقق عميل إنجليزي في المعرض. |
| **V2-BUG-08** | `P1` | **STILL OPEN** | `customer/requests/new/page.tsx:102`, `route-error-boundary.tsx:44-57`, `admin-header.tsx:65`, `category-table.tsx:1323`, `auth-shell.tsx:55` | نسخ فارغ خاطئ لـ `serviceId`؛ تكرار عنوان/وصف الخطأ في 10 `error.tsx`؛ دور إنجليزي خام في `AdminHeader`؛ hover `4.28:1` في `category-table`؛ وغياب Skip Link في `AuthShell`. |
| **V2-BUG-09** | `P2` | **STILL OPEN** | `admin/users/actions/user-management-actions.ts:990`, `notification-dropdown.tsx:48-50`, `database.ts:1521,1540`, Live `auth.users (20) vs profiles (19)` | معرّف تدقيق احتياطي وهمي؛ إهمال `initialUnreadCount` إذا فاق غير المقروء 10؛ alias قديمة (`declined` و9 أنواع إشعارات ناقصة) بأسفل `database.ts`؛ ومستخدم يتيم في `auth.users`. |

### 15.2 الديون التقنية المتبقية
- **3 مكونات ميتة متبقية:** `src/features/reviews/components/{review-card,review-list,review-summary}.tsx`.
- **ازدواجيات متبقية:** `src/components/shared/language-switcher.tsx` (تُستبدل بـ `navigation/language-switcher.tsx`)، `CustomerLayout`/`ProviderLayout`، 4 استدعاءات `signOut()`، 7 دوال `getInitials()`، 19 دالة مساعدة بـ `supabase: any` (رغم اكتمال `database.ts`)، 14 ملف `.gitkeep` زائداً، `categories/queries.ts:329` (`getAllCategoriesForAdmin` غير مستخدمة).

---

## 16. Missing Requirements (المتطلبات الناقصة — MVP مقابل ما بعد MVP)

### 16.1 نواقص لازمة لإغلاق الإطلاق العام (MVP Remaining)
1. ضبط `OTP_HASH_SECRET` في Vercel Production و`.env.local` + تطبيق الهجرتين `034` و`035` على Supabase الحي.
2. إصلاح تراجع معالج تفعيل مقدم الخدمة (`/workspace`)، وإحصائيات الـ 50 طلباً، وبطاقات `custom_quote`.
3. تنفيذ الاختبار الحي E2E الكامل لـ: التسجيل بـ 4 أرقام OTP، تعيين كلمة مرور جديدة، دورة الدفع المحلي الكاملة (`payment_receipts` ما زال `0` صفوف!)، والتقييم بعد الإكمال، مع تثبيت Chromium وتشغيل `npm run test:e2e`.
4. تحديث التوثيق المتأخر (خاصة `docs/PRODUCTION_CHECKLIST.md` و`docs/ARCHITECTURE.md` وتصحيح `5 MB` و`rejected` و`admin`).
5. إكمال تبديل بريد إرسال الأكواد إلى `info.dalilak.softdevs@gmail.com` فور إصدار Google App Password (16 حرفاً) أو اعتماد Resend على نطاق مخصص.

### 16.2 ميزات مؤجلة وموثّقة لما بعد MVP (ليست عيباً في MVP)
- `DAL-017`: لوحة توثيق مقدمي الخدمات ومراجعة مستندات المؤهلات (`/admin/providers`) *(تحتاج قرار المالك: MVP أم المرحلة الثانية)*.
- `DAL-018`: بقية وحدات الإدارة (`/admin/{services,requests,reviews,settings}`، نزاعات الدفع، وإدارة `admin_roles`/`moderator`).
- `DAL-019`: صفحة سجل المدفوعات الموحّد.
- `DAL-020`: المفضلة (`favorites`)، البلاغات (`reports`)، رد مقدم الخدمة (`provider_reply`)، الخرائط التفاعلية، الإشعارات الفورية Realtime وإشعارات البريد/Push/WhatsApp.

---

## 17. Conflicts & Unclear Requirements (التعارضات المتبقية بين الوثائق والكود)

أُغلقت معظم تعارضات V1 (`ENVIRONMENT_VARIABLES.md`، `ERD.md`، `TECH_STACK.md`، `.env.example`، `site.ts`)، وبقيت التعارضات التالية فقط:

| # | الوثيقة | التعارض الدقيق مع الكود الحالي |
| :---: | --- | --- |
| **V2-C01** | `docs/PRODUCTION_CHECKLIST.md:44,59,32,36-41,70,89-100` *(لم تُحدّث في `29b566b`)* | **خطير:** ما زالت تنص على أن `SUPABASE_SERVICE_ROLE_KEY` غير مستخدم، وتغفل `OTP_HASH_SECRET` و`SMTP_*` من قائمة Vercel، وتذكر 14 جدولاً و4 حاويات و4 حدود خطأ فقط ومشكلات قديمة تم إصلاحها! |
| **V2-C02** | `docs/ARCHITECTURE.md:23,68,75-94,168,233` *(لم تُحدّث)* | ما زالت تذكر `(admin)` و`components/layout/public-*` المحذوفين، و`(public)/page.tsx` غير الموجود، و`declined` بدل `rejected`، وتغفل `payments` و`home` و`customer/provider-dashboard`. |
| **V2-C03** | `docs/DATABASE_SCHEMA.md:85,144` و`docs/DEPLOYMENT.md:113` | تذكر حد `payment-receipts` كـ **`10 MB`** بينما الهجرة `026` والكود يحدّانه بـ **`5 MB`** (`5242880`)؛ و`DATABASE_SCHEMA.md:85` يكتب `declined` بدل `rejected`. |
| **V2-C04** | `docs/AUTHENTICATION.md:85` | يذكر أن `/admin/*` يسمح لـ `admin / moderator` ويسمّي الدالة `requireAdminAccess()`، بينما الفعلي هو `requireAdminUser()` ويرفض `moderator`. |
| **V2-C05** | `docs/DESIGN_SYSTEM.md:133,141-142` | يدّعي وجود `<SkipToContentLink />` و`id="main-content"` داخل `AuthShell` (غير موجودين!) وصفر نصوص خام (بقي 3 نصوص). |
| **V2-C06** | `docs/EMAIL_OTP_AND_SMTP_SETUP.md:39-42` + `supabase/templates/magic_link.html` | ما زالت تصف Custom SMTP في Supabase كخيار لاستعادة كلمة المرور، بينما الاستعادة ترسل مباشرة من خادم دليلك بـ 4 أرقام. |
| **V2-C07** | `docs/PROJECT_CONTEXT.md:28-53` و`docs/TESTING.md:141-149` و`README.md:14-23` | `PROJECT_CONTEXT` يتوقف عند `T-015`؛ `TESTING.md` يعرض تقرير `2026-11-21` (`58` صفحة)؛ `README.md` ينقصه `verify`/`test:e2e`/`seed:demo` و4 وثائق. |

---

## 18. Prioritized Development Backlog — V2 (قائمة الأعمال المتبقية المحدّثة)

> جميع مهام V1 السابقة التي أُغلقت بالكامل (`DAL-002`, `DAL-004`, `BUG-02`, `BUG-04`, `BUG-06`, `BUG-09`, `BUG-10`, `BUG-12`, `S-02`, `S-03`, `S-04`, `S-07`, `S-10`) أُخرجت من قائمة العمل المتبقي وأُبقي فقط ما تبقّى فعلياً أو ظهر كتراجع جديد في `29b566b`. كل مهمة جاهزة للتحويل مباشرة إلى Prompt مستقل.

---

### المرحلة الأولى — P0: Critical Blockers (عوائق إنتاجية فورية — تقدير التنفيذ: ساعات قليلة!)

#### - [ ] `V2-P0-01` — ضبط متغير `OTP_HASH_SECRET` في Vercel Production و`.env.local` وتبديل بريد الإرسال
- **الأولوية:** `P0`
- **المشكلة الحالية:** `src/lib/env.ts:142-146` يرمي خطأً في `NODE_ENV === "production"` عند غياب `OTP_HASH_SECRET` (`>= 16` حرفاً)، وهو غير موجود في `.env.local` ويُرجَّح غيابه عن Vercel Production مما يعطّل التسجيل واستعادة كلمة المرور على `https://dalilak-ye.vercel.app`.
- **المطلوب تنفيذه:** توليد مفتاح عشوائي قوي (`openssl rand -hex 32`) وإضافته في `.env.local` وفي **Vercel (`dalilak` → Environment Variables → Production)** كـ Secret، وتحديث `SMTP_USER`/`SMTP_FROM_EMAIL`/`SMTP_PASS` إلى `info.dalilak.softdevs@gmail.com` فور توفر 16-char App Password، ثم تنفيذ Redeploy واختبار إرسال واستلام رمز 4 أرقام على الإنتاج الحي.
- **سبب الأهمية:** بدونه يتوقف إنشاء الحسابات واستعادة كلمة المرور تماماً على الإنتاج.
- **الملفات/البيئات المتأثرة:** `.env.local`، Vercel Production Env Vars، `src/lib/env.ts:130-156`.
- **معايير القبول:** نجاح إرسال وتحقق رمز 4 أرقام على `https://dalilak-ye.vercel.app/ar/forgot-password` و`/ar/register` بحالة HTTP `200` دون أي خطأ `Missing server-only OTP_HASH_SECRET`.

#### - [ ] `V2-P0-02` — تطبيق الهجرتين `034` و`035` على Supabase الحي وإغلاق الثغرات الأربع المتبقية في SQL/RLS
- **الأولوية:** `P0`
- **المشكلة الحالية:** (1) الهجرة `20261128000034` غير مطبّقة في Supabase الحي (`revoke_user_auth_sessions` يعيد `PGRST202`) و`035` غير مؤكدة حياً؛ (2) `public.is_account_active(uuid)` (`030:347`) قابلة للاستدعاء من `authenticated` على أي UUID؛ (3) `get_request_counterpart_profile` (`031:91`) و`notifications` RLS (`035:197`) وقراءة Storage الخاص (`035:228`, `026:994`) لا تفحص `is_account_active` للمستدعي؛ (4) `search_marketplace` (`033:249`) يقبل مصفوفات غير محدودة الطول من `anon`؛ (5) 10 سياسات كتابة إدارية ما زالت `TO public`.
- **المطلوب تنفيذه:** تطبيق `034` و`035` على المشروع الحي (`ocokitggghbaienhgqgs`)، وإنشاء وتطبيق هجرة تحصين `036` تُصلح النقاط الأربع (تقييد `is_account_active` بـ `auth.uid() OR is_moderator_or_admin()` أو نقله إلى `app_private`، إضافة `is_account_active` للمستدعي في `get_request_counterpart_profile` و`notifications` وStorage SELECT، فرض حدود `array_length <= 12` في `search_marketplace`، وتحديد `TO authenticated` على الـ 10 سياسات الإدارية)، مع التحقق من عمل `revoke_user_auth_sessions` حياً وتفعيل HaveIBeenPwned في Supabase Auth.
- **الملفات المتأثرة:** `supabase/migrations/20261128000034*.sql`, `20261128000035*.sql`, هجرة `036` جديدة، `src/features/notifications/actions/notification-actions.ts`, `src/features/providers/actions.ts:893`, `src/features/payments/actions/payment-receipt-actions.ts:200-221,973`.
- **معايير القبول:** استدعاء `revoke_user_auth_sessions` بـ `service_role` ينجح بلا `PGRST202`؛ المستخدم الموقوف يُرفض في `get_request_counterpart_profile` و`notifications` والـ Signed URLs؛ واستدعاء `is_account_active` من مستخدم عادي على UUID آخر مرفوض؛ وتصفح الزائر `anon` يعمل بسلام.

#### - [ ] `V2-P0-03` — إصلاح تراجع طرد مقدم الخدمة الجديد من معالج التفعيل في `/workspace`
- **الأولوية:** `P0`
- **المشكلة الحالية:** `src/app/[locale]/(provider)/workspace/page.tsx:66-71` يعيد التوجيه إلى `/provider/dashboard` لكل من لديه `workspace.hasProviderProfile === true`، فيطرد مقدم الخدمة الجديد فوراً بعد حفظ مسودة الخطوة 1 (قبل إكمال الخطوات 2–5 والنشر) ويهدر استعلامَي تصنيفات قبل التحويل.
- **المطلوب تنفيذه:** تغيير شرط التحويل إلى `if (workspace.hasProviderProfile && workspace.providerProfile?.is_published)` (والاحتفاظ ببقاء أصحاب المسودات غير المنشورة داخل المعالج حتى إتمام النشر)، ونقل فحص التحويل **قبل** جلب التصنيفات في `Promise.all` (مع استخدام `getCitiesAndAreasCatalog()` بدلاً من الثابت `YEMEN_CITIES_CATALOG`).
- **الملفات المتأثرة:** `src/app/[locale]/(provider)/workspace/page.tsx:55-80`.
- **معايير القبول:** مستخدم جديد يبدأ التفعيل في `/ar/workspace`، يحفظ الخطوة 1 كمسودة، ويبقى داخل الخطوات 2 → 5 بسلاسة حتى النشر، وبعد النشر يُحوّل زيارة `/ar/workspace` إلى `/ar/provider/dashboard`.

---

### المرحلة الثانية — P1: MVP Essentials (إصلاح التراجعات واستكمال اختبارات الإطلاق)

#### - [ ] `V2-P1-01` — إصلاح سقف الـ 50 طلباً في إحصائيات لوحتَي العميل ومقدم الخدمة
- **الأولوية:** `P1`
- **المشكلة الحالية:** `getCustomerRequests` و`getProviderRequests` (`request-actions.ts:915,984,1039,1114`) تُقصان صمتاً عند 50 صفاً وتتجاهلان `statusCounts` الدقيق، ما يفسد إحصائيات اللوحات لمن لديه أكثر من 50 طلباً.
- **المطلوب تنفيذه:** تعديل `customer-dashboard/actions/dashboard-actions.ts` و`provider-dashboard/actions/dashboard-actions.ts` لقراءة `statusCounts` + أحدث 5 طلبات فقط مباشرة من `getPaginated*Requests({ page: 1, pageSize: 5 })`.
- **معايير القبول:** حساب لديه 60 طلباً يعرض الإجمالي `60` بدقة في اللوحة مع جلب 5 صفوف فقط للعرض الأخير.

#### - [ ] `V2-P1-02` — إصلاح عرض أسعار `custom_quote` / `starting_at` / `hourly` في 3 بطاقات + عيوب نماذج متفرقة
- **الأولوية:** `P1`
- **المشكلة الحالية:** (1) `service-card.tsx:80-85`، `public-provider-profile.tsx:648-653`، و`provider-services-manager.tsx:277-282` تنسى تمرير `service.pricingModel` لـ `formatServicePrice` فتطبع `"YER"` فقط لخدمات `custom_quote`؛ (2) `users/actions.ts:163-165` لا يصفّر `location_id` عند مسح المدينة؛ (3) `portfolio-actions.ts:61` يعرض رسالة `2 MB` بدل `5 MB` و`portfolio-form.tsx:94` يظهر تحقق عميل إنجليزي؛ (4) `payment-receipt-actions.ts:200-221` يتجاهل `admin_roles`؛ (5) `customer/requests/new/page.tsx:102` يعرض نصاً فارغاً خاطئاً عند غياب `serviceId`.
- **المطلوب تنفيذه:** معالجة النقاط الـ 5 أعلاه وتطهير `documentEntry.name` في `providers/actions.ts:678` وإزالة المعرّف الوهمي `audit-${Date.now()}` من `user-management-actions.ts:990`.
- **معايير القبول:** خدمة `custom_quote` تعرض «عرض سعر مخصص» / `"Custom quote"` في كل البطاقات؛ ومسح المدينة يصفّر `location_id`؛ ورفع صورة معرض `>5MB` يظهر رسالة `5 MB` بالعربية والإنجليزية.

#### - [ ] `V2-P1-03` — استكمال وتنفيذ حزمة الاختبارات الحية E2E (Playwright + التسجيل + الدفع المحلي + `cleanup-demo-data.mjs`)
- **الأولوية:** `P1`
- **المشكلة الحالية:** لم تُحدَّث `tests/e2e/*` أو `scripts/cleanup-demo-data.mjs` في `29b566b`؛ Chromium غير مثبّت محلياً؛ `auth.spec.ts:145-151` انكسر على الجوال بعد تحويل `/account`؛ `service-requests.spec.ts:148` يبحث عن التقييم في `/providers/[slug]` بدل `/customer/requests/[id]`؛ ودورة الدفع المحلي (`0` إيصالات حية) والتسجيل بـ 4 أرقام OTP غير مختبرة E2E.
- **المطلوب تنفيذه:** إصلاح `auth.spec.ts` و`service-requests.spec.ts` و`cleanup-demo-data.mjs` (دعم جداول `payment_*`)، إضافة E2E specs للدفع المحلي (وسيلة دفع + رفع إيصال `>1MB` + معاينة + رفض/تأكيد) وOTP والتعليق، تثبيت Chromium (`npm run test:e2e:install`) وتشغيل الحزمة الكاملة على Staging.
- **معايير القبول:** مرور 100% من `npm run test:e2e` (ديسكتوب + جوال) وإثبات دورة دفع وتقييم وتسجيل حقيقية كاملة.

#### - [ ] `V2-P1-04` — تحديث الوثائق المتأخرة لإزالة التضليل التشغيلي (`PRODUCTION_CHECKLIST.md`، `ARCHITECTURE.md`، إلخ)
- **الأولوية:** `P1`
- **المشكلة الحالية:** `docs/PRODUCTION_CHECKLIST.md:44,59` ما زالت تزعم أن `SUPABASE_SERVICE_ROLE_KEY` غير مستخدم وتغفل `OTP_HASH_SECRET` و`SMTP_*`؛ و`ARCHITECTURE.md` تذكر مسارات محذوفة؛ و`DATABASE_SCHEMA.md:85,144` و`DEPLOYMENT.md:113` تذكر `10 MB` بدل `5 MB` و`declined` بدل `rejected`؛ و`AUTHENTICATION.md:85` يذكر `moderator` و`requireAdminAccess()`.
- **المطلوب تنفيذه:** تحديث الملفات الـ 7 المذكورة في القسم 17 ومطابقتها تماماً مع الكود والهجرات الـ 26.
- **معايير القبول:** صفر تعارضات بين `docs/*` والكود الفعلي، وقائمة إطلاق Vercel في `PRODUCTION_CHECKLIST.md` دقيقة 100%.

---

### المرحلة الثالثة — P2: Quality Improvements (تحسينات الجودة، الأداء، وإتاحة الوصول)

#### - [ ] `V2-P2-01` — إغلاق ما تبقى من مخالفات WCAG وتلميع الواجهة والشعار
- **الأولوية:** `P2`
- **المطلوب تنفيذه:** إضافة `<SkipToContentLink />` و`id="main-content"` في `AuthShell`؛ إزالة تكرار عنوان/وصف الخطأ في `RouteErrorBoundary` و4 ملفات `error.tsx`؛ إصلاح hover تباين `category-table.tsx:1323` وتباين `--success` الداكن (`#4b91a1` → ≥ `4.5:1`)؛ تعريب `admin-header.tsx:65` و`service-form.tsx:881` و`dashboard-header.tsx:56`؛ استبدال الحرف في `route-loading-skeleton.tsx:47` بـ `<BrandLogo variant="mark" />` ومنع dual-preload في `BrandLogo` وإنشاء بطاقة OG `1200×630` غير شفافة؛ تمرير `initialNotifications` من `app/[locale]/page.tsx` وإصلاح `initialUnreadCount` في `NotificationDropdown`؛ ترقية `13` `<select>` خام وأهداف اللمس `<40px` و`app/not-found.tsx` (الوضع الداكن).

#### - [ ] `V2-P2-02` — تحسينات البحث والدليل والأداء المتبقية
- **الأولوية:** `P2`
- **المطلوب تنفيذه:** ربط `/providers` directory بـ `search_marketplace` لعرض التقييمات وإلغاء سقف 150 صفاً؛ عرض خدمات التصنيف في `/categories/[slug]`؛ إظهار التقييمات على بطاقات البحث وتوطين أسماء المدن في `search-active-filters-bar.tsx`؛ معالجة optimization fence لـ `app_private.list_public_*`؛ استبدال حلقات 1,000 صف في `admin/categories` بـ `GROUP BY`؛ تحويل `provider-onboarding-journey.tsx:2124` إلى `next/image`؛ إضافة `next/dynamic` للمكونات الثقيلة وتقليل `.select("*")` الـ 69 وإضافة CSP مع nonce/hash وRate Limit موزع (Redis/Upstash).

#### - [ ] `V2-P2-03` — تنظيف آخر الديون التقنية وإضافة اختبارات الوحدة (Vitest)
- **الأولوية:** `P2`
- **المطلوب تنفيذه:** حذف `src/features/reviews/components/{review-card,review-list,review-summary}.tsx` و`src/components/shared/language-switcher.tsx`؛ تصحيح `ServiceRequestStatus` (`rejected`) و`NotificationType` (+9 أنواع) بأسفل `src/types/database.ts` وإزالة `supabase: any` الـ 19؛ مراجعة الحساب اليتيم في `auth.users` (20 مقابل 19 `profiles`)؛ وتثبيت Vitest لاختبارات الوحدة للوظائف الحساسة (`sanitizeRedirectPath`, magic bytes, `formatServicePrice`, `deriveOverallPaymentStatus`, Zod schemas).

---

### المرحلة الرابعة — P3: Future Enhancements (توسعات ما بعد MVP)

- [ ] **`DAL-017` — وحدة توثيق مقدمي الخدمات ومراجعة مستندات المؤهلات في لوحة الإدارة (`/admin/providers`)**.
- [ ] **`DAL-018` — بقية وحدات لوحة الإدارة (`/admin/{services,requests,reviews,settings}`، نزاعات الدفع، وإدارة `admin_roles`/`moderator`)**.
- [ ] **`DAL-019` — صفحة سجل المدفوعات الموحد للعميل ومقدم الخدمة**.
- [ ] **`DAL-020` — الميزات المؤجلة الموثّقة:** المفضلة (`favorites`)، البلاغات (`reports`)، رد مقدم الخدمة (`provider_reply`)، الخرائط التفاعلية، والإشعارات الفورية Realtime/Email/WhatsApp.

---

## 19. Owner Decisions Required (قرارات تحتاج موافقة صاحب المشروع)

القرارات التي حُسمت بالفعل في `29b566b`: توحيد `/account → /customer/dashboard` و`/workspace → /provider/dashboard`، إزالة `moha12nadd@gmail.com` و`ownerDemo` من الكود/الوثائق، وإظهار التواصل المفعّل اختيارياً عبر `get_public_provider_contact` وطرفي الطلب بعد `accepted`.

**القرارات التي ما زالت تحتاج توجيهاً صريحاً من صاحب المشروع:**
1. **مزود البريد الرسمي للإنتاج (`info.dalilak.softdevs@gmail.com` مقابل Resend):** هل نعتمد `info.dalilak.softdevs@gmail.com` (بعد إصدار 16-char Google App Password) للانطلاق الأولي، أم ننتقل مباشرة إلى **Resend** / **Brevo** على نطاق رسمي؟
2. **سياسة توقيت وحدة توثيق مقدمي الخدمات (`/admin/providers` — `DAL-017`):** هل تدخل MVP أم تبقى للمرحلة الثانية؟
3. **سياسة نزاعات الدفع المحلي (T-050):** هل يُسمح للمدير بالتدخل عند رفض مقدم الخدمة لإيصال تحويل صحيح، وهل يُسمح بتعدد العملات (`YER`/`SAR`/`USD`) داخل نفس الطلب؟
4. **سياسة تعداد الحسابات في «نسيت كلمة المرور»:** الإبقاء على رسالة `لا يوجد حساب مسجّل بهذا البريد` (أوضح للمستخدم) أم رسالة محايدة أمنياً؟
5. **ألوان الدلالة في الوضع الفاتح (`--palette-light-error`):** هل توافق على اعتماد أحمر دلالي متزن للخطأ في الوضع الفاتح (كما تم في الوضع الداكن `#f57c7c`) بدلاً من البترولي `#102a36` المطابق للنص العادي؟
6. **دور المشرف (`moderator`) ومسار `/auth/callback`:** هل يبقى `moderator` مؤجلاً و`/auth/callback` كمسار احتياطي، أم يُغلقان؟

---

## 20. QA & Testing Plan (خطة الاختبار العملية المحدّثة — 2026-11-28)

> `- [x]` فقط لما تم اختباره والتحقق منه فعلياً على الكود أو القاعدة الحية؛ `- [ ]` لما يحتاج تنفيذاً لاحقاً.

### 20.1 الفحص الساكن والبناء (Static Checks)
- [x] `npm run typecheck` (`tsc --noEmit`) على `29b566b` — **0 أخطاء**.
- [x] `npm run lint` (`eslint`) على `29b566b` — **0 أخطاء و0 تحذيرات**.
- [x] `npm run build` (`next build`) على `29b566b` — **نجاح كامل (`63/63` صفحة)**.
- [x] تطابق `messages/ar.json` vs `messages/en.json` — **100%** (`2,181 / 2,181` مفتاحاً)، `0` أخطاء RTL فيزيائية.
- [x] فحص التسريبات الشخصية (`moha12nadd@gmail.com` و`ownerDemo`) في `src/` و`docs/` و`.env.example` و`supabase/` — **`0` إشارات**.

### 20.2 فحص قاعدة البيانات الحية (`ocokitggghbaienhgqgs`)
- [x] التحقق الحي من وجود `admin_roles`, `admin_audit_logs`, `profiles.{account_status,email,suspended_*}` وعمل `admin_list_users`, `admin_get_user_detail`, `get_admin_platform_stats`, واختفاء `is_admin(uuid)` المزدوجة.
- [x] التحقق الحي من عمل `anon` على `provider_profiles`, `services`, `categories`, `public_profiles`, `public_qualifications`, `reviews`, `get_public_provider_contact`, `search_marketplace`.
- [x] التحقق الحي من حجب `anon` (`42501`) عن `qualifications` (الجدول الأساسي), `email_otp_challenges`, `admin_roles`, `get_request_counterpart_profile`, `verify_or_increment_otp_attempt`, `is_active_admin`, `is_account_active`.
- [ ] التحقق الحي من تطبيق `20261128000034` (`revoke_user_auth_sessions` يعيد حالياً `PGRST202`!) و`20261128000035` + هجرة `036` المقترحة.

### 20.3 الاختبارات الوظيفية وE2E المطلوب تنفيذها لإغلاق الإطلاق
- [ ] اختبار التسجيل واستعادة كلمة المرور بـ 4 أرقام OTP على `https://dalilak-ye.vercel.app` بعد ضبط `OTP_HASH_SECRET` في Vercel.
- [ ] اختبار معالج تفعيل مقدم الخدمة (الخطوات 1 → 5 → النشر) بعد إصلاح `V2-P0-03`.
- [ ] اختبار رفع صورة/مستند/إيصال بحجم `2–4 MB` (بعد رفع الحد إلى `6mb`).
- [ ] اختبار دورة الدفع المحلي الكاملة حياً (`payment_receipts` حالياً `0` صفوف): وسيلة دفع ← قبول طلب ← رفع إيصال ← معاينة Signed URL ← رفض بسبب ← إعادة رفع وتأكيد ← `payment_receipt_audit_logs`.
- [ ] اختبار دورة الطلب الكاملة + التقييم بعد الإكمال + التأكد من ظهور التقييمات والتواصل المفعّل على `/providers/[slug]` و`/services/[id]` وبيانات العميل على `/provider/requests/[id]`.
- [ ] اختبار تعليق مستخدم في `/admin/users/[id]` والتحقق من إبطال جلسته فوراً ومنعه من API/Storage.
- [ ] تثبيت Chromium وتشغيل `npm run test:e2e` الكامل (ديسكتوب + جوال) بعد تحديث `auth.spec.ts` و`service-requests.spec.ts` وإضافة specs الدفع وOTP.
- [ ] فحص Lighthouse (Performance / Accessibility / Best Practices / SEO) على `https://dalilak-ye.vercel.app`.

---

## 21. Release Readiness Assessment (تقييم جاهزية الإطلاق V2 — Go / No-Go)

| محور الجاهزية | تقييم V1 (أمس) | تقييم V2 (اليوم) | الحالة | الملاحظة الحاسمة |
| --- | :---: | :---: | :---: | --- |
| البناء، الأنواع، الشعار والهوية «دليلك» | 95% | **98%** | `GO` | `63/63` صفحة، `0` أخطاء، الشعار الرسمي + `2,181/2,181` ترجمة. |
| قاعدة البيانات وRLS ومزامنة الهجرات | 55% | **84%** | `CONDITIONAL` | `024` و`030`–`033` حية وسليمة؛ ينقص تطبيق `034`/`035` وإغلاق `V2-P0-02`. |
| المصادقة ورمز OTP ذي الـ 4 أرقام | 80% | **78%** *(معلّق على env)* | `NO-GO` *(فوري الحل)* | الكود والـ SQL الذري ممتازان (95%+)، لكن **إضافة `OTP_HASH_SECRET` في Vercel Production مطلوبة فوراً**! |
| الوظائف الأساسية (الطلبات، البحث، الدفع، التفعيل) | 70% | **82%** | `NO-GO` *(سريع الحل)* | إصلاح `V2-P0-03` (طرد معالج التفعيل) و`V2-P1-01/02` (سقف 50 طلباً + بطاقات `custom_quote`) واختبار إيصال دفع حي. |
| تجربة المستخدم وإتاحة الوصول والأداء | 72% | **90%** | `GO (Beta)` | قفزة هائلة: تباين داكن AA/AAA، `0` `<main>` متداخل، `focus-trap`، `inert`، `next/image`، عزل Lenis/GSAP، `React.cache()`. |
| الأمان التطبيقي | 68% | **85%** | `CONDITIONAL` | أُغلقت معظم الثغرات العالية؛ ينقص تطبيق `034` وإغلاق `V2-S03`–`V2-S06`. |
| الاختبارات الآلية والتوثيق التشغيلي | 45% | **55%** | `CONDITIONAL` | `PRODUCTION_CHECKLIST.md` يحتاج تحديثاً عاجلاً، وPlaywright E2E بحاجة للتشغيل الفعلي. |

**الحكم النهائي:** **قفزة نوعية ممتازة — المنصة على بُعد خطوات محددة جداً (نصف يوم عمل تقريباً) من حالة `GO` للإطلاق التجريبي (MVP Beta)** بمجرد إغلاق **`V2-P0-01` (`OTP_HASH_SECRET` في Vercel) + `V2-P0-02` (تطبيق `034`/`035`/`036` في Supabase) + `V2-P0-03` (إصلاح تحويل `/workspace`)**.

---

## 22. Final Recommendations (التوصيات النهائية وخارطة الطريق المرتبة)

1. **اليوم — قبل أي إعلان أو استخدام حي (إغلاق P0 في 2–4 ساعات):**
   - تنفيذ **`V2-P0-01`** فوراً: توليد `OTP_HASH_SECRET` وإضافته في Vercel Production و`.env.local` (مع تبديل البريد إلى `info.dalilak.softdevs@gmail.com` بمجرد إصدار App Password) ثم Redeploy والتحقق من OTP على `https://dalilak-ye.vercel.app`.
   - تنفيذ **`V2-P0-02`**: تطبيق `20261128000034` و`20261128000035` وهجرة التحصين الصغيرة `036` على Supabase الحي.
   - تنفيذ **`V2-P0-03`**: تعديل سطر شرط التحويل في `workspace/page.tsx:66` حتى لا يُطرد مقدم الخدمة الجديد بعد الخطوة 1.
2. **الخطوة التالية المباشرة (إغلاق P1 — يوم عمل واحد):**
   - تنفيذ **`V2-P1-01`** (إصلاح سقف 50 طلباً في اللوحات) + **`V2-P1-02`** (بطاقات `custom_quote` + `location_id` + `portfolio` + `admin_roles` في الدفع) + **`V2-P1-04`** (تحديث `PRODUCTION_CHECKLIST.md` وبقية الوثائق).
   - تنفيذ **`V2-P1-03`**: تشغيل Playwright E2E الكامل واختبار دورة دفع محلي وتقييم حية لإثبات جاهزية 100% من تدفقات MVP.
3. **بعد الإطلاق التجريبي (P2 → P3):**
   - إغلاق تلميعات `V2-P2-01`..`03` (Skip Link في `AuthShell`، إزالة تكرار `error.tsx`، `Vitest`، `next/dynamic`)، ثم الانتقال لوحدة توثيق مقدمي الخدمات (`/admin/providers` — `DAL-017`) وبقية وحدات الإدارة والتوسعات.

---
*أُعدّ هذا الإصدار المحدّث (2.0) بناءً على الفحص المباشر للكود المصدري (`29b566b`)، ونتائج `npm run verify` (`63/63`)، والفحص القرائي المباشر لقاعدة البيانات الحية في Supabase (`ocokitggghbaienhgqgs`) بتاريخ `2026-11-28` دون تعديل أي ملفات برمجية أو إعدادات.*
