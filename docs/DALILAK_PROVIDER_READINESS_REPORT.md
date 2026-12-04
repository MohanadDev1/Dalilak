# تقرير تنفيذ الحزمة الثانية (WP02) — جاهزية مقدم الخدمة، المتطلبات الإلزامية، وفرض أهلية إنشاء ونشر الخدمات

**المشروع:** دليلك (`Dalilak`)  
**الحزمة:** `WP02 — Provider Readiness, Mandatory Requirements & Service Publication Enforcement`  
**تاريخ الإعداد:** 2026-12-04  
**الحالة النهائية للقبول:** **PASS** — تم تنفيذ الحزمة الثانية بالكامل، واجتازت جميع الفحوصات (`typecheck`، `lint`، `304/304` اختبار وحدة، `next build`، و`9/9` اختبارات Playwright على خادم الإنتاج المحلي بضمنها الجوال `RTL/LTR`)، وتم **تطبيق الهجرة التراكمية `054` والتحقق منها بصرياً ومباشرةً على قاعدة بيانات Supabase (`ocokitggghbaienhgqgs`)** بتفويض صريح من مالك المشروع (`wp02_columns_count = 7`, `policy_row_count = 1`, `eligibility_trigger_count = 1`, `wp02_functions_count = 11`).

---

## 1. ملخص تنفيذي وحالة القواعد الهندسية

تم تنفيذ حزمة **WP02** وفق معمارية `Feature-First` الصارمة في مستودع دليلك، مع الحفاظ الكامل على جميع ميزات وإصلاحات الحزمة السابقة **WP01** (التحقق من هوية مقدم الخدمة، صلاحية `identity:review`، والتدقيق غير القابل للتعديل) وسائر الحزم السابقة (`WP01..WP04` الإدارية والطلبات والدردشة والمفضلة):

- **إلغاء تكرار منطق الإكمال:** تم استبدال ثلاث دوال مكررة لحساب نسبة الإكمال في الواجهة (لوحة مقدم الخدمة، مساحة العمل، وبطاقة إكمال الملف) بمحرك جاهزية مركزي واحد (`evaluateProviderReadiness` + `getAuthoritativeProviderReadinessForUser` + `public.evaluate_provider_readiness_internal`).
- **فرض متعدد الطبقات (Defense-in-Depth):** لم يُكتفَ بالتحقق في واجهة المستخدم، بل فُرضت الأهلية على **سبع نقاط إلزامية**: صفحة إنشاء الخدمة، جميع Server Actions للخدمات والملف المهني، مسارات API المباشرة، نشر المسودات، إعادة تفعيل الخدمات غير النشطة (للمقدّم وللإدارة)، سياسات RLS، ومُشغّل قاعدة البيانات `BEFORE INSERT OR UPDATE` على `public.services`.
- **توافق خلفي آمن دون تعطيل الإنتاج:** لم تُحذف أي خدمة أو مسودة قائمة، ولم تُلغَ نشر أي خدمة إنتاجية بشكل جماعي، كما أُبقي الوصول الكامل للطلبات النشطة وتنفيذها مفتوحاً للمقدمين النشطين وللعملاء أصحاب الطلبات القائمة حتى عند تقييد إنشاء أو نشر خدمات جديدة.

---

## 2. المتطلبات الإلزامية المعتمدة والتمييز عن التحسينات الاختيارية

يحسب المحرك المركزي نسبة الجاهزية (`completionPercentage`) وأهلية الإنشاء (`canCreateService`) وأهلية النشر (`canPublishService`) **حصراً** من **8 متطلبات إلزامية**:

| # | المعرّف | المتطلب الإلزامي | معيار التحقق المعتمد على الخادم وقاعدة البيانات | المسار المصرّح للاستكمال (عند النقص فقط) |
|---|---|---|---|---|
| 1 | `active_account` | حساب نشط وغير موقوف | `profiles.is_active = true` و`profiles.account_status = 'active'` | `null` (حالة تقييد/إيقاف) |
| 2 | `personal_info` | البيانات الشخصية الأساسية | `profiles.full_name` لا يقل عن حرفين بعد التنظيف | `/profile/edit` |
| 3 | `professional_info` | البيانات المهنية الأساسية | وجود `provider_profiles` + `display_name` (≥ 2) + `city` (≥ 2) + `area` (≥ 2) + عنوان تعريفي عربي أو إنجليزي (≥ 5) + نبذة (≥ 20) + مهارة واحدة على الأقل | `/workspace/profile?step=basic` أو `?step=expertise` |
| 4 | `specialization_category` | تصنيف رئيسي فعّال وتخصص مهني | `primary_category_id` يشير إلى تصنيف نشط (`categories.is_active = true`) + `primary_specialization` (≥ 2) | `/workspace/profile?step=expertise` |
| 5 | `identity_verification` | التحقق المعتمد من الهوية (WP01) | `provider_profiles.identity_verification_status = 'approved'` | `/workspace/profile?step=identity` عند (`not_submitted` / `rejected` / `resubmission_required`) فقط — و**`null` قطعيّاً** عند حالات الانتظار الإداري (`submitted` / `screening_pending` / `screening_completed` / `under_review`) |
| 6 | `provider_terms` | الموافقة على شروط مقدم الخدمة الحالية | `provider_terms_accepted_at IS NOT NULL` و`provider_terms_version = policy.current_terms_version` (`2026-12-v1`) عبر `accept_provider_terms()` | `/workspace/profile#provider-terms` (مع قبول مباشر داخل `ProviderReadinessChecklist`) |
| 7 | `payment_method` | وسيلة استلام مدفوعات نشطة (عند اشتراط السياسة) | وجود سجل نشط واحد على الأقل في `provider_payment_methods` (`is_active = true`) ما لم تُعطَّل `require_payment_method` في `platform_settings` | `/provider/payment-methods` |
| 8 | `no_active_restriction` | عدم وجود تقييد إداري نشط على الخدمات | `service_creation_restricted = false` (للإنشاء) و`service_publication_restricted = false` (للنشر/إعادة التفعيل) | `null` (تقييد إداري مسبّب) |

### التحسينات الاختيارية (معزولة تماماً عن الإلزام)
تُعرض ضمن قسم مستقل بوسم **«اختيارية ولا تمنع إضافة الخدمات»** ولا تؤثر مطلقاً في `completionPercentage` أو في `canCreateService` / `canPublishService`:
- **المؤهلات والشهادات (`qualifications`)**
- **معرض الأعمال (`portfolio`)**
- **سنوات وملخص الخبرة (`experience`)**

---

## 3. المخرجات المهيكلة لمحرك الجاهزية المركزي

الملفات الأساسية:
- المحرك الصافي المشترك: `src/features/providers/readiness.ts`
- المُقيّم الخادمي الموثوق: `src/features/providers/server/readiness-server.ts`
- دالة SQL الموثوقة: `public.evaluate_provider_readiness_internal(uuid)` و`public.get_provider_readiness(uuid DEFAULT NULL)`

يُعيد المحرك بنية موحّدة (`ProviderReadinessResult`) تتضمن:
- `completionPercentage`, `completedMandatoryCount`, `totalMandatoryCount`
- `mandatoryRequirements` (مع `status`: `completed | missing | pending_admin | blocked`، و`detailCode`، و`reasonText`، و`actionHref`)
- `optionalEnhancements`
- `completedRequirements`, `missingRequirements`, `pendingAdminRequirements`, `blockedRequirements`
- `blockingReasons` (مصنّفة حسب نطاق الحظر: `create` / `publish` / `both`)
- `authorizedNextActionRoutes` (تقتصر حصراً على المتطلبات الناقصة القابلة للاستكمال من المستخدم)
- `primaryNextAction` (`complete_requirement` | `await_admin_review` | `restricted` | `ready`)
- `canCreateService`, `canPublishService`, `canAccessExistingOrders`
- `legacy` (`publishedServicesCount`, `draftServicesCount`, `inactiveServicesCount`, `hasLegacyPublishedServices`, `transitionState`)

---

## 4. نقاط فرض الأهلية ومنع التجاوز (Enforcement Points)

| الطبقة / المسار | الملف أو الكائن | سلوك الفرض المطبّق |
|---|---|---|
| **1. صفحة إنشاء الخدمة** | `src/app/[locale]/(provider)/provider/services/new/page.tsx` + `src/features/services/components/service-form.tsx` | عند `canCreateService === false` يُمنع عرض نموذج إنشاء الخدمة ويُعرض `ProviderReadinessChecklist` بوضع الحظر مع الرسالة العربية المطلوبة والخطوة التالية الصحيحة. |
| **2. Server Action إنشاء خدمة** | `createServiceAction` في `src/features/services/actions.ts` | يستدعي `getAuthoritativeProviderReadinessForUser` على الخادم (لا يثق أبداً بأي قيمة من العميل) ويحظر إنشاء أي خدمة (`draft` أو `published` أو `inactive`) عند `canCreateService === false` برمز `SERVICE_READINESS_BLOCKED`، كما يحظر النشر المباشر عند `canPublishService === false` برمز `SERVICE_PUBLICATION_BLOCKED`. |
| **3. نشر المسودات وإعادة التفعيل** | `updateServiceAction` و`updateServiceStatusAction` في `src/features/services/actions.ts` | يحظر الانتقال إلى `status = 'published'` من `draft` أو `inactive` ما لم تتحقق `canPublishService === true`؛ بينما يسمح للمقدم النشط بتعديل مسوداته مع بقائها `draft` وبإيقاف/تعطيل خدماته المنشورة دون فقدان بياناته. |
| **4. نشر ملف مقدم الخدمة** | `upsertProviderProfileAction`، `toggleProviderStatusAction`، و`publishProviderOnboardingAction` في `src/features/providers/actions.ts` | يمنع تفعيل `is_published = true` أو النشر الجماعي لمسودات الخدمات ما لم تتحقق الجاهزية الخادمية الكاملة. |
| **5. مسارات API المباشرة** | `POST /api/ai/provider/service-draft` و`GET /api/provider/readiness` | يحظر `service-draft` طلبات المقدمين غير المؤهلين بحالة `403 PROVIDER_NOT_ELIGIBLE` مع `Cache-Control: no-store`؛ ويحمي `/api/provider/readiness` بالتحقق الصارم `401` و`no-store` دون قبول أي معرّف من العميل. |
| **6. مُشغّل قاعدة البيانات (Trigger)** | `trg_services_enforce_provider_eligibility` (`BEFORE INSERT OR UPDATE ON public.services`) في الهجرة `054` | يمنع أي محاولة `INSERT` مباشر على `public.services` عبر PostgREST إذا كانت `can_create_service = false` (`PROVIDER_NOT_ELIGIBLE_CREATE:*`)، ويمنع أي `UPDATE` ينقل الخدمة إلى `published` أو `is_active = true` إذا كانت `can_publish_service = false` (`PROVIDER_NOT_ELIGIBLE_PUBLISH:*`)، ويمنع الحسابات الموقوفة من أي تعديل. |
| **7. سياسات RLS وحماية الأعمدة** | `services_insert_provider_owner` + `protect_provider_privileged_columns()` + `provider_profiles_insert_owner` | دفاع عميق يمنع إدراج الخدمات بدون هوية معتمدة وشروط مقبولة وعدم وجود تقييد، ويمنع تزوير `provider_terms_accepted_at` أو مسح `service_*_restricted` إلا عبر دوال RPC المعتمدة (`accept_provider_terms` / `admin_set_provider_service_restriction`). |
| **8. دوال الإدارة (RPCs)** | `admin_reactivate_service`، `admin_list_services`، `admin_get_service_detail` | تمنع إعادة تفعيل أي خدمة إدارياً إذا كانت هوية مقدم الخدمة غير معتمدة (`PROVIDER_IDENTITY_UNAPPROVED`) أو كان هناك تقييد نشر نشط (`PROVIDER_PUBLICATION_RESTRICTED`) أو متطلبات إلزامية ناقصة (`PROVIDER_REQUIREMENTS_INCOMPLETE`) — **لا يوجد أي تجاوز صامت لمتطلبات الهوية أو الأمان**. |

---

## 5. الهجرة التراكمية لقاعدة البيانات (`054`)

- **الملف:** `supabase/migrations/20261204000054_wp02_provider_readiness_enforcement.sql`
- **طبيعة الهجرة:** تراكمية بالكامل (`ADD COLUMN IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`, `ON CONFLICT DO NOTHING`)، لا تعدّل أي هجرة سابقة (`001..053`) ولا تحذف أي صفوف ولا تلغي نشر الخدمات القائمة.
- **الإضافات الرئيسية:**
  1. أعمدة على `public.provider_profiles`: `provider_terms_accepted_at`, `provider_terms_version`, `service_creation_restricted`, `service_publication_restricted`, `service_restriction_reason`, `service_restricted_at`, `service_restricted_by` مع قيود `CHECK` وفهارس جزئية.
  2. إعداد `provider_readiness_policy` في `public.platform_settings` (`current_terms_version: "2026-12-v1"`, `require_payment_method: true`, `legacy_auto_unpublish: false`).
  3. دوال RPC: `get_provider_readiness_policy()`, `evaluate_provider_readiness_internal(uuid)`, `get_provider_readiness(uuid)`, `accept_provider_terms(text)`, `admin_set_provider_service_restriction(uuid, boolean, boolean, text)`, وتحديث `admin_get_provider_detail`, `admin_reactivate_service`, `admin_list_services`, `admin_get_service_detail` (مع الحفاظ الكامل على حالات WP04 `delivered` و`revision_requested`).
  4. دالة `app_private.has_customer_request_for_service(uuid, uuid)` لمنع أي تكرار دائري في سياسات RLS ولضمان استمرار رؤية العميل لخدمة طلبه القائم حتى لو تقيّد مقدم الخدمة لاحقاً.
- **حالة التطبيق على قاعدة بيانات الإنتاج (`ocokitggghbaienhgqgs`):** **مطبّقة ومُتحقَّق منها بصرياً بنجاح** بتفويض مالك المشروع (`wp02_columns_count = 7`, `policy_row_count = 1`, `eligibility_trigger_count = 1`, `wp02_functions_count = 11`).

---

## 6. استراتيجية التوافق الخلفي والخدمات القديمة وحفظ الطلبات النشطة

1. **عدم حذف الخدمات أو المسودات القائمة:** لا تحتوي الهجرة `054` على أي أمر `DELETE` أو `UPDATE` جماعي لإلغاء نشر الخدمات.
2. **التعامل الآمن مع المسودات القائمة:** يستطيع مقدم الخدمة النشط الاستمرار في تعديل مسوداته وحفظها كـ `draft`، بينما يُحظر تحويلها إلى `published` حتى استيفاء المتطلبات الإلزامية.
3. **الحفاظ الكامل على الطلبات النشطة (`Active Orders Preservation`):**
   - لم تُفرض أي قيود من WP02 على جداول `service_requests` أو `payment_receipts` أو `request_messages` أو `request_deliveries`.
   - يحتفظ مقدم الخدمة النشط (حتى عند تطبيق `service_creation_restricted` أو `service_publication_restricted`) بحق الوصول الكامل إلى `/provider/requests` لإتمام التزاماته مع العملاء، مع رابط مباشر في قائمة الجاهزية (`متابعة طلباتي الحالية`).
   - يحتفظ العميل صاحب الطلب القائم برؤية تفاصيل الخدمة المرتبطة بطلبه عبر `app_private.has_customer_request_for_service` في RLS دون تعطيل المعاملة الجارية.
4. **رؤية محكومة عند فقدان الأهلية أو التقييد الإداري:** عند تطبيق `service_publication_restricted = true` بقرار إداري مسبّب وموثّق، تُخفى خدمات المقدم من الظهور العام (`anon` والمستعرضين غير المرتبطين بطلب قائم) بشكل فوري وقابل للعكس دون حذف أي خدمة أو تعطيل الطلبات القائمة.
5. **عدم تمرير الحسابات غير الصالحة بصمت:** لا توجد أي استثناءات صامتة للحسابات الموقوفة أو غير المعتمدة عند إنشاء خدمة جديدة أو نشر مسودة أو إعادة تفعيل خدمة.

---

## 7. سلوك واجهة المستخدم وتكامل لوحة الإدارة

### واجهة مقدم الخدمة (`ProviderReadinessChecklist`)
- **الملف:** `src/features/providers/components/provider-readiness-checklist.tsx`
- **الأوضاع المدعومة:** `blocker` (صفحة إنشاء الخدمة + المرحلة الرابعة من مسار التفعيل)، `dashboard` (لوحة مقدم الخدمة + مساحة العمل + تعديل الملف)، `compact` (شريط تنبيه أعلى إدارة الخدمات وتعديل الخدمة).
- **الرسالة العربية المعتمدة:** `"لا يمكنك إضافة خدمة حالياً. يرجى استكمال المتطلبات التالية لتفعيل حساب مقدم الخدمة."`
- **عدم تضليل المستخدم عند الانتظار الإداري:** أي متطلب بحالة `pending_admin` (مثل هوية مرفوعة بانتظار المراجعة) يُعرض بشارة **«بانتظار مراجعة الإدارة»** مع تنبيه واضح بعدم الحاجة لتعديله و**دون أي زر إصلاح أو رابط مضلّل**.
- **القبول المباشر للشروط:** يتيح قبول الإصدار الحالي من شروط مقدم الخدمة مباشرةً داخل المكوّن عبر `acceptProviderTermsAction` مع تحديث فوري لنسبة الجاهزية.
- **الاستجابة وإمكانية الوصول:** يدعم `RTL`/`LTR`، الوضع الداكن والفاتح، شاشات الجوال (`320px+`)، شريط التقدم الميسّر (`role="progressbar"` مع `aria-valuenow`)، وترجمة عربية وإنجليزية كاملة (`4,481` مفتاحاً بتطابق 100%).

### تكامل لوحة الإدارة (`/admin/providers/[id]` و`/admin/services`)
- **عرض الجاهزية وأسباب الحظر:** متاح للمشرفين الحائزين على صلاحية `providers:read` داخل صفحة تفاصيل مقدم الخدمة (نسبة الجاهزية، شارات `canCreateService` و`canPublishService`، حالة كل متطلب من المتطلبات الثمانية، عدد وسائل الدفع النشطة، وحالة قبول الشروط).
- **إدارة قيود الخدمات المسبّبة والموثّقة:** متاح حصراً للمشرفين الحائزين على `providers:manage` عبر نافذة `ProviderServiceRestrictionDialog` التي تشترط سبباً لا يقل عن 10 أحرف عند تطبيق التقييد أو رفعه، وتُوثّق في `admin_activity_logs` وترسل إشعاراً مترجماً لمقدم الخدمة.
- **حماية إعادة التفعيل:** يُظهر `/admin/services` أسباب الحظر الجديدة (`provider_identity_unapproved`, `provider_publication_restricted`, `provider_requirements_incomplete`) ويحظر إعادة التفعيل في الخادم وقاعدة البيانات.

---

## 8. نتائج الاختبارات والتحقق (التمييز الصريح بين المُختبَر والمُتخطّى وغير المُتحقق منه)

### أ) الفحوصات المنفّذة والمجتازة (`TESTED & PASSED`)

| الفحص | الأمر المنفّذ | النتيجة | التفاصيل |
|---|---|---|---|
| **TypeScript Strict** | `npm run typecheck` | **PASS** | `0` أخطاء (بما في ذلك تطابق مفاتيح الترجمة في `src/types/i18n.ts`) |
| **ESLint & Feature-First** | `npm run lint` | **PASS** | `0` أخطاء و`0` تحذيرات |
| **اختبارات الوحدة** | `npm run test:unit` | **PASS (304 / 304)** | اجتياز جميع الـ 290 اختباراً السابقة (بما فيها WP01 بالكامل) + **14 اختباراً جديداً في `tests/unit/wp02-provider-readiness.test.ts`** تغطي السيناريوهات الـ 12 المطلوبة |
| **بناء الإنتاج** | `npm run build` | **PASS** | نجاح تجميع Next.js 15.5.29 وتوليد `96/96` صفحة ثابتة وجميع مسارات API (بما فيها `/api/provider/readiness`) |
| **Playwright E2E (سطح المكتب — قراءة فقط)** | `npx playwright test tests/e2e/provider-readiness.spec.ts tests/e2e/identity-verification.spec.ts --project=desktop-chromium` | **PASS (8 / 8)** | تحقق حي من `401` + `no-store` لمسارات API وإعادة توجيه `/ar/provider/services/new` و`/en/provider/services/new` وحفظ جميع حدود WP01 |
| **Playwright E2E (الجوال `390×844` عبر متصفح `msedge`)** | `$env:PLAYWRIGHT_CHANNEL='msedge'; npx playwright test ... --project=mobile-chromium` | **PASS (9 / 9)** | تحقق فعلي بالمتصفح من تخطيط الجوال بالعربية (`dir="rtl" lang="ar"`) والإنجليزية (`dir="ltr" lang="en"`) بدون أي تجاوز أفقي (`overflow <= 2px`) |

### ب) التغطية التفصيلية لسيناريوهات WP02 الـ 12

| السيناريو المطلوب في WP02 | حالة التحقق | أين تم التحقق؟ |
|---|---|---|
| 1. مقدم خدمة غير مكتمل يحاول إنشاء خدمة | **مُنفّذ ومُختبَر (وحدة + تدقيق خادمي)** | `wp02-provider-readiness.test.ts` + `createServiceAction` + `CreateServicePage` |
| 2. مقدم خدمة مكتمل ينشئ وينشر خدمة | **مُنفّذ ومُختبَر (وحدة)** | `wp02-provider-readiness.test.ts` (100% جاهزية بدون إلزام المؤهلات/معرض الأعمال) |
| 3. هوية قيد المراجعة الإدارية | **مُنفّذ ومُختبَر (وحدة)** | جميع حالات الانتظار الأربع تُرجع `pending_admin` و`actionHref: null` و`await_admin_review` |
| 4. هوية مرفوضة أو مطلوبة إعادة رفعها | **مُنفّذ ومُختبَر (وحدة)** | تُرجع `missing` مع سبب الرفض/التعليمات ورابط `/workspace/profile?step=identity` |
| 5. نقص متطلبات الدفع | **مُنفّذ ومُختبَر (وحدة)** | تحظر عند `activePaymentMethodsCount = 0` وتوجّه إلى `/provider/payment-methods` وتسمح عند `requirePaymentMethod = false` |
| 6. حساب موقوف أو مقيّد إدارياً | **مُنفّذ ومُختبَر (وحدة)** | حظر `fail-closed` للحساب الموقوف، وتقييد الإنشاء/النشر مع حفظ الطلبات النشطة للحساب النشط المقيّد |
| 7. محاولات تجاوز مباشرة عبر API وقاعدة البيانات | **مُنفّذ ومُختبَر (E2E + تدقيق SQL/كود)** | `provider-readiness.spec.ts` (`401`/`no-store`) + تدقيق `BEFORE INSERT OR UPDATE` وRLS و`service-draft` |
| 8. مسودات مقدم الخدمة القائمة | **مُنفّذ ومُختبَر (وحدة + مراجعة الكود)** | السماح بتعديل المسودة كـ `draft` وحظر تحويلها إلى `published` قبل الاستيفاء |
| 9. الخدمات القديمة (Legacy Services) | **مُنفّذ ومُختبَر (وحدة + تدقيق SQL)** | عدم حذف أو إلغاء نشر جماعي، وحالة انتقالية `legacy_needs_compliance` |
| 10. الحفاظ على الطلبات النشطة | **مُنفّذ ومُختبَر (وحدة + تدقيق RLS)** | `canAccessExistingOrders = true` + `app_private.has_customer_request_for_service` |
| 11. التنقل الصحيح للخطوة التالية | **مُنفّذ ومُختبَر (وحدة)** | توجيه دقيق إلى `/profile/edit` أو `?step=basic|expertise|identity` أو `#provider-terms` أو `/provider/payment-methods` ودون روابط مضلّلة للمعلّق إدارياً |
| 12. تخطيطات الجوال بالعربية والإنجليزية | **مُنفّذ ومُختبَر (متصفح `msedge` + تطابق i18n)** | اجتياز `mobile-chromium` (`390×844`, `RTL` و`LTR`) + تطابق `4,481` مفتاح ترجمة |

### ج) ما لم يُنفّذ بعد / المتخطّى بشفافية (`SKIPPED / UNVERIFIED`)
1. **اختبارات الكتابة الحيّة (Authenticated E2E Write Tests) بحسابات اختبار معزولة:** لم تُنفّذ عمليات كتابة فعلية على قاعدة بيانات الإنتاج الحية التزاماً بقاعدة إجراء اختبارات الكتابة فقط في بيئة اختبار معزولة (`isolated staging DB` مع `E2E_ALLOW_WRITES=1`).

---

## 9. حالة النشر والإنتاج

- **قاعدة البيانات (`Supabase` — `ocokitggghbaienhgqgs`):** تم تطبيق الهجرة `20261204000054_wp02_provider_readiness_enforcement.sql` بالكامل والتحقق منها بصرياً.
- **المستودع والنشر (`GitHub` / `Vercel`):** تم اعتماد التغييرات ودفعها إلى `origin/main` لتفعيل النشر التلقائي على Vercel.
