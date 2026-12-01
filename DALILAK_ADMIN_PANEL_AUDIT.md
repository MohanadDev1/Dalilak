# تقرير التحليل والتدقيق الهندسي الشامل للوحة الإدارة (Admin Console) — مشروع «دليلك» (Dalilak)

> **ملف الوثيقة:** `DALILAK_ADMIN_PANEL_AUDIT.md`  
> **تاريخ التحليل:** `2026-12-01`  
> **نطاق التحليل:** حصراً قسم الإدارة (`/admin/*`) — الواجهات الأمامية، التوجيه والـ Middleware/Proxy، أفعال الخادم (Server Actions)، التحقق والصلاحيات (RBAC)، جداول وسياسات RLS ودوال RPC في قاعدة بيانات Supabase الحية (`Dalilak` / `ocokitggghbaienhgqgs`)، الترجمات (`ar`/`en`)، والاختبارات.  
> **الغرض من الوثيقة:** وثيقة تقنية دقيقة ومهيكلة بالكامل لتزويد أدوات التحليل وتوليد البرومبتات الهندسية (Prompt Extraction) بجميع الثغرات، الأعطال، النواقص الوظيفية، التعديلات المطلوبة، وحزم العمل المرتبة حسب الأولوية والتبعيات.  
> **سياسة الدقة:** كل نقطة في هذه الوثيقة مؤكدة مباشرةً من قراءة الكود المصدري وفحص `pg_policies` و`information_schema` و`pg_proc` في Supabase الحي.

---

## 1. جرد الوضع الحالي للوحة الإدارة (Current State Inventory)

### 1.1 المسارات والصفحات المنفذة فعلياً (`src/app/[locale]/admin/*`)

| المسار | الملف | الحالة الحالية |
| :--- | :--- | :--- |
| `/admin` | `src/app/[locale]/admin/page.tsx` | إعادة توجيه إلى `/admin/dashboard` |
| `/admin/dashboard` | `src/app/[locale]/admin/dashboard/page.tsx` | **منفّذ جزئياً** — يعرض 6 بطاقات إحصائيات + 3 بطاقات نصية ثابتة للأمان + روابط الوحدات النشطة والقادمة |
| `/admin/users` | `src/app/[locale]/admin/users/page.tsx` | **منفّذ** — قائمة المستخدمين ببحث وفلترة (الحالة/الدور) وترقيم صفحات وتعليق/إعادة تفعيل |
| `/admin/users/[id]` | `src/app/[locale]/admin/users/[id]/page.tsx` | **منفّذ** — عرض تفاصيل الحساب والملف المهني وملخص النشاط وسجل تدقيق التعليق/التفعيل |
| `/admin/categories` | `src/app/[locale]/admin/categories/page.tsx` | **منفّذ** — إدارة التصنيفات والتصنيفات الفرعية مع إعادة تعيين الخدمات قبل الحذف |
| `/admin/settings` | `src/app/[locale]/admin/settings/page.tsx` | **منفّذ بإعداد واحد فقط** — سياسة مدة الإلغاء التلقائي للطلبات غير المقبولة (`request_auto_cancel_days`) |
| `/admin/providers` | غير موجود (`isComingSoon: true`) | **مفقود** (معلّق في القائمة الجانبية والنظرة العامة) |
| `/admin/services` | غير موجود (`isComingSoon: true`) | **مفقود** (معلّق في القائمة الجانبية والنظرة العامة) |
| `/admin/requests` | غير موجود (`isComingSoon: true`) | **مفقود** (معلّق في القائمة الجانبية والنظرة العامة) |
| `/admin/reviews` | غير موجود (`isComingSoon: true`) | **مفقود** (معلّق في القائمة الجانبية والنظرة العامة) |
| `/admin/payments` | غير موجود حتى في القائمة | **مفقود تماماً** |
| `/admin/roles` | غير موجود حتى في القائمة | **مفقود تماماً** |
| `/admin/audit-logs` | غير موجود حتى في القائمة | **مفقود تماماً** |
| `/admin/locations` | غير موجود حتى في القائمة | **مفقود تماماً** |

### 1.2 البنية الداعمة في الكود وقاعدة البيانات الحية
- **حراس الوصول (Access Guards):** `src/middleware.ts` → `src/proxy.ts` (`handleAdminProxy`) + `src/features/admin/lib/admin-permissions.ts` (`requireAdminUser`, `checkUserIsAdmin`, `getAuthorizedAdminContext`, `hasAdminPermission`).
- **واجهات الهيكل العام:** `admin-layout.tsx`, `admin-sidebar.tsx`, `admin-header.tsx`, `admin-overview.tsx`, `admin/error.tsx`, `admin/loading.tsx` *(لا يوجد `admin/not-found.tsx` ولا `loading.tsx` مخصص لكل صفحة فرعية)*.
- **الترجمات (`messages/ar.json` & `messages/en.json`):** تطابق 100% في المفاتيح حالياً: `Admin` (76)، `AdminUsers` (132)، `AdminCategories` (163)، `AdminSettings` (60).
- **لقطة قاعدة البيانات الحية (`Dalilak`):**
  - `profiles`: 24 حساباً | `provider_profiles`: 8 مقدمين (**1 بانتظار التوثيق `pending`**، 3 `unverified`) | `qualifications`: 10 مؤهلات (**3 بانتظار المراجعة `pending`**) | `services`: 14 خدمة | `service_requests`: 14 طلباً | `reviews`: 5 تقييمات | `payment_receipts`: 0 | `categories`: 11 تصنيفاً | `locations`: 26 موقعاً.
  - جدول `platform_settings` مُفعّل حياً (`request_auto_cancel_days = {"days": 7}`)، لكن **لا يوجد ملف `vercel.json`** ولا جدولة Cron مفعّلة لاستدعاء `/api/cron/cancel-expired-requests`.

---

## 2. أولاً: الثغرات الأمنية والأخطاء المؤكدة التي تحتاج لتعديل فوري (Bugs & Security Gaps)

### `ADM-SEC-01` [P0 — حرج أمنياً] ثغرة تصعيد الصلاحيات في جدول `public.admin_roles`
- **الموقع:**
  - `supabase/migrations/20261110000024_admin_roles.sql` (الأسطر `138-179`)
  - السياسات الحية على `public.admin_roles`: `Admins can insert/update/delete admin_roles` + التريغر `guard_admin_role_assignment()`
- **المشكلة:**
  - كل سياسات التعديل على `public.admin_roles` والتريغر `guard_admin_role_assignment()` تفحص فقط `public.is_active_admin()`.
  - بما أن `is_active_admin()` تُرجع `true` لأي صف نشط في `admin_roles` بما في ذلك `support_admin` ذي الصلاحيات المحدودة، يمكن لـ `support_admin` تنفيذ استدعاء مباشر عبر Supabase Client لتعديل صفه وترقية نفسه إلى `super_admin` بصلاحيات `['all']`، أو حذف/تعطيل مشرفين آخرين!
- **التعديل المطلوب:**
  1. إنشاء دالة SQL مخصصة `public.is_super_admin()` (تُرجع `true` فقط لمن يمتلك `role = 'super_admin'` نشط في `admin_roles` مع `profiles.is_active = true`، أو `profiles.role = 'admin'` عندما لا يكون مقيداً بدور أدنى في `admin_roles`).
  2. قصر `INSERT` / `UPDATE` / `DELETE` على `public.admin_roles` داخل RLS وداخل `guard_admin_role_assignment()` على `public.is_super_admin()` فقط.
  3. منع تعديل أو حذف آخر `super_admin` نشط في النظام (Last Super Admin Lockout Protection) ومنع المشرف من تخفيض/حذف صلاحياته الذاتية بالخطأ.

### `ADM-SEC-02` [P0 — حرج أمنياً/معمارياً] تجاهل الصلاحيات الدقيقة (`ADMIN_PERMISSIONS`) في معظم أفعال الخادم
- **الموقع:**
  - `src/features/admin/constants.ts` (الأسطر `11-23`)
  - `src/features/admin/users/actions/user-management-actions.ts` (`authorizeAdminActor`, الأسطر `66-122`)
  - `src/features/admin/categories/actions/category-actions.ts` (`authorizeAdminActor`, الأسطر `89-142`)
  - `src/features/admin/actions/admin-actions.ts` (الأسطر `12-92`)
- **المشكلة:**
  - المشروع يعرّف نظام صلاحيات دقيق (`ADMIN_PERMISSIONS`: `users:read`, `users:manage`, `providers:verify`, `services:manage`, `reviews:manage`, `settings:manage`...) ويطبّق `hasAdminPermission()` في `settings-actions.ts` فقط!
  - بينما `user-management-actions.ts` و`category-actions.ts` يستدعيان `checkUserIsAdmin(user.id)` فقط (نعم/لا)، ما يعني أن `support_admin` الذي يملك صلاحية `users:read` فقط يستطيع فعلياً تعليق المستخدمين وتعديل وحذف التصنيفات وإعادة تعيين الخدمات!
  - كما أن `ADMIN_PERMISSIONS` يفتقر أصلاً لصلاحيات: `categories:read`, `categories:manage`, `payments:read`, `audit:read`, `roles:manage`, `locations:manage`.
- **التعديل المطلوب:**
  1. توحيد دالة تفويض مركزية مثل `requireAdminPermission(permission, locale)` مبنية على `getAuthorizedAdminContext()` و`hasAdminPermission()`.
  2. إضافة الصلاحيات الناقصة في `ADMIN_PERMISSIONS` وتطبيقها على كل Server Action (قراءة مقابل كتابة) وإخفاء/تعطيل أزرار التعديل في الواجهة الأمامية بناءً على صلاحيات `admin.permissions` (بنفس نمط `canEdit` في `/admin/settings`).
  3. إنشاء دالة SQL مساعدة `public.has_admin_permission(p_permission text)` لاستخدامها في سياسات RLS والـ RPCs الحساسة لتعزيز Defense-in-Depth.

### `ADM-SEC-03` [P1 — أمان] غياب الحماية الهرمية عند تعليق حسابات المشرفين في `admin_set_user_account_status`
- **الموقع:**
  - `supabase/migrations/20261127000030_user_account_status.sql` (الأسطر `1112-1224`، خاصة السطر `1150`)
  - `src/features/admin/users/actions/user-management-actions.ts` (الأسطر `793-1019`)
- **المشكلة:**
  - دالة `admin_set_user_account_status` تمنع فقط تعليق النفس (`p_target_user_id = v_admin_id`)، وتجلب `v_target_role` في السطر `1150` لكنها **لا تستخدم المتغير مطلقاً**!
  - النتيجة: يمكن لـ `support_admin` تعليق `super_admin` أو `admin` آخر، ويمكن تعليق آخر مشرف نشط متبقٍ في المنصة، كما أن تعليق حساب مشرف لا يُعطّل سجلاته في `admin_roles`.
- **التعديل المطلوب:**
  1. منع `support_admin` من تعليق أي حساب يمتلك دور `admin` أو `super_admin` (قصر تعليق المشرفين على `super_admin` فقط).
  2. منع تعليق آخر مشرف نشط (`super_admin`/`admin`) في النظام.
  3. التحقق من صلاحية `users:manage` داخل RPC وفي Server Action قبل التنفيذ.

### `ADM-BUG-01` [P1 — خلل وظيفي مؤكد] استخدام `.maybeSingle()` على `admin_roles` رغم السماح بتعدد الصفوف لنفس المستخدم
- **الموقع:**
  - `supabase/migrations/20261110000024_admin_roles.sql` (السطر `43-44`: `UNIQUE (user_id, role)`)
  - `src/features/admin/lib/admin-permissions.ts` (الأسطر `128-133` و`215-220`)
  - `src/proxy.ts` (الأسطر `169-174`)
- **المشكلة:**
  - القيد في SQL هو `UNIQUE (user_id, role)` مما يسمح بوجود أكثر من صف نشط لنفس المستخدم (مثلاً صف `admin` وصف `support_admin` أو `super_admin`).
  - لكن كل الاستعلامات في `admin-permissions.ts` و`src/proxy.ts` تستخدم `.maybeSingle()` بدون `.limit(1)` وبدون دمج الصلاحيات! عند وجود صفّين نشطين لنفس المستخدم يُرجع PostgREST خطأ `PGRST116`، فيُسند `adminRoleRecord = null`؛ فيُحظر دخول المشرف الذي يعتمد على `admin_roles` فقط أو تسقط صلاحياته الدقيقة صمتاً.
- **التعديل المطلوب:**
  - إما تعديل قيد `admin_roles` ليصبح `UNIQUE (user_id)` (دور إداري واحد لكل مستخدم — الأبسط والأوضح معمارياً)، **أو** جلب كل الصفوف النشطة (`select("*")`) واختيار أعلى رتبة (`super_admin > admin > support_admin`) ودمج مصفوفة `permissions` في كل من `admin-permissions.ts` و`src/proxy.ts`.

### `ADM-BUG-02` [P1 — خلل تجربة مستخدم] اختفاء رابط «لوحة الإدارة» من قوائم التنقل لمشرفي `admin_roles`
- **الموقع:**
  - `src/components/navigation/user-menu.tsx` (السطر `265`: `{user.role === "admin" && (`)
  - `src/components/layouts/dashboard-sidebar.tsx` (السطر `308`: `{user.role === "admin" && (`)
  - `src/components/navigation/mobile-navigation-drawer.tsx` (السطر `415`: `{user?.role === "admin" && (`)
- **المشكلة:**
  - جميع نقاط الدخول المرئية للوحة الإدارة في الموقع تفحص `user.role === "admin"` فقط وتتجاهل جدول `public.admin_roles` و`isAdminRole()`.
  - أي مشرف مُضاف في `admin_roles` فقط (مع `profiles.role = 'user'`) لن يرى زر «لوحة الإدارة» في القائمة العلوية أو الشريط الجانبي أو قائمة الجوال!
- **التعديل المطلوب:**
  - تمرير علم `isAdmin: boolean` محسوب خادمياً عبر `checkUserIsAdmin(user.id)` إلى `UserMenu` و`DashboardSidebar` و`MobileNavigationDrawer` واستخدامه بدل `user.role === "admin"`.

### `ADM-BUG-03` [P1 — سلامة البيانات] عمليات حذف وإعادة تعيين التصنيفات غير ذرّية (Non-Atomic) وبها ثغرة منطقية في `providersCount`
- **الموقع:**
  - `src/features/admin/categories/actions/category-actions.ts` (`reassignCategoryServicesAction` الأسطر `942-1113`، `deleteAdminCategoryAction` الأسطر `1120-1358`، `deleteAdminSubcategoryAction` الأسطر `1756-1922`)
  - `src/features/admin/categories/components/category-delete-reassign-dialog.tsx` (السطر `102` والسطر `154-158`)
- **المشكلة:**
  1. **عدم الذرّية (Non-Atomic):** `deleteAdminCategoryAction` تنفذ 4 عمليات تعديل/حذف منفصلة عبر HTTP (`UPDATE services` → `UPDATE provider_profiles` → `DELETE subcategories` → `DELETE categories`) خارج معاملة SQL واحدة. فشل الخطوة 3 أو 4 يترك البيانات في حالة نصف منقولة (Corrupted partial state) بدون Rollback.
  2. **تجاهل `providersCount` في شرط الإلزام:** السطر `1184` في `category-actions.ts` والسطر `102` في `category-delete-reassign-dialog.tsx` يشترطان إعادة التعيين عند `servicesCount > 0 || subcategoriesCount > 0` فقط، ويتجاهلان الحالة التي يكون فيها `providersCount > 0` بدون خدمات/تصنيفات فرعية، فيحذف التصنيف ويصفّر `primary_category_id` لمقدمي الخدمات صمتاً دون إجبار على النقل.
  3. **خطأ في رسالة التأكيد:** عند إعادة تعيين تصنيف يحتوي على مقدمي خدمات فقط (`servicesCount === 0` و`providersCount > 0`)، تعرض رسالة النجاح `t("feedback.servicesReassigned", { count: res.data.reassignedServicesCount })` فتظهر للمشرف **"تم نقل 0 خدمة"**!
- **التعديل المطلوب:**
  1. نقل عمليات `deleteAdminCategory`, `reassignCategoryServices`, `deleteAdminSubcategory` إلى دوال PostgreSQL RPC ذرّية (`SECURITY DEFINER`) تعمل داخل معاملة واحدة، وتتحقق من `has_admin_permission('categories:manage')`، وتسجّل الإجراء في سجل التدقيق.
  2. تضمين `providersCount > 0` في شرط `requiresReassignmentForDelete` وتحديث رسالة التغذية الراجعة لعرض عدد الخدمات وعدد مقدمي الخدمات المنقولين بدقة.

### `ADM-BUG-04` [P1 — خلل وظيفي + كود ميت] ابتلاع صامت لأخطاء إحصائيات لوحة الإدارة وتناقض مع RPC ميتة
- **الموقع:**
  - `src/app/[locale]/admin/dashboard/page.tsx` (الأسطر `38-50`)
  - `src/features/admin/actions/admin-actions.ts` (الأسطر `41-77`)
  - `supabase/migrations/20261110000024_admin_roles.sql` (الأسطر `197-245`: `public.get_admin_platform_stats()`)
- **المشكلة:**
  1. في `admin-actions.ts` يتم تشغيل 7 استعلامات `count` منفصلة مع تجاهل `error` لكل استعلام (`usersResult.count ?? 0`)، وفي `dashboard/page.tsx` إذا فشل الـ Action يتم استبدال النتيجة بـ `fallbackStats` مليء بالأصفار بدون أي تنبيه خطأ للمشرف!
  2. توجد دالة SQL جاهزة `public.get_admin_platform_stats()` لكنها غير مستخدمة إطلاقاً في التطبيق، كما أنها تعدّ المستخدمين النشطين فقط (`WHERE is_active = true`) بينما `admin-actions.ts` يعدّ كل المستخدمين.
- **التعديل المطلوب:**
  - تحديث وتوسيع `get_admin_platform_stats()` في SQL لتُرجع كل الإحصائيات الشاملة في استعلام واحد (بما فيها المستخدمين المعلقين، التصنيفات النشطة، المؤهلات المعلقة، الطلبات المعلقة/المنتهية، إيصالات الدفع المعلقة، وإحصاءات آخر 7/30 يوم)، استدعاؤها من `getAdminOverviewStatsAction()`، وإظهار `<Alert variant="destructive">` مع زر إعادة المحاولة عند الفشل بدل عرض أصفار مضلّلة.

### `ADM-BUG-05` [P1 — فجوة RLS مؤكدة] غياب سياسة `UPDATE` للأدمن على جدول `public.reviews`
- **الموقع:** قاعدة البيانات الحية — جدول `public.reviews` (`pg_policies`: يوجد فقط `reviews_update_customer` بشرط `customer_id = auth.uid()`).
- **المشكلة:**
  - الأدمن يستطيع قراءة التقييمات المخفية وحذف التقييم نهائياً، لكنه **لا يستطيع تعديل `is_visible`** (إخفاء/إظهار التقييم دون حذفه) بسبب غياب سياسة `UPDATE` للأدمن/المشرف.
- **التعديل المطلوب:**
  - إضافة هجرة SQL تضيف سياسة `reviews_update_moderator_or_admin` مع Trigger حماية يمنع المشرف من تعديل `rating` أو `comment` أو `customer_id` ويسمح له فقط بتعديل `is_visible` وحقول الإشراف (`moderated_by`, `moderated_at`, `moderation_reason`).

### `ADM-BUG-06` [P2 — سجل تدقيق ناقص] محدودية جدول `public.admin_audit_logs` وغياب التدقيق للتصنيفات وبقية الوحدات
- **الموقع:** `supabase/migrations/20261127000030_user_account_status.sql` (الأسطر `421-481`)، و`category-actions.ts` بالكامل.
- **المشكلة:**
  1. جدول `admin_audit_logs` مُقيّد بقيد `CHECK (action_type IN ('suspend_user', 'reactivate_user'))` وعمود `target_user_id NOT NULL` و`new_status IN ('active', 'suspended')` — ما يجعله غير صالح لتسجيل أي عملية إدارية أخرى (تصنيفات، توثيق مقدمي خدمات، مؤهلات، خدمات، تقييمات، طلبات، أدوار).
  2. لا يوجد Trigger يمنع `UPDATE`/`DELETE` على `admin_audit_logs` (بخلاف `platform_setting_audit_logs` المحمي بـ `trg_prevent_platform_setting_audit_mutation`).
  3. عمليات إدارة التصنيفات والتصنيفات الفرعية (إنشاء، تعديل، تعطيل، إعادة تعيين، حذف) لا تترك أي أثر تدقيقي!
- **التعديل المطلوب:**
  - تعميم سجل التدقيق الإداري (توسيع `admin_audit_logs` أو إنشاء `admin_activity_logs` موحّد بحقول: `entity_type`, `entity_id`, `action_type`, `previous_data jsonb`, `new_data jsonb`, `reason`, `admin_id`, `created_at` مع Trigger منع تعديل/حذف صريح)، وربط كل عمليات التعديل الإدارية به.

### `ADM-BUG-07` [P2 — أداء واكتمال بيانات] مشاكل استعلامات في `admin_list_users` و`admin_get_user_detail`
- **الموقع:** `supabase/migrations/20261127000030_user_account_status.sql` (الأسطر `779-1109`).
- **المشكلة:**
  1. `admin_list_users` تكرر تعريف وتنفيذ الـ CTE `filtered` مرتين كاملتين في كل استدعاء (مرة للعدّ ومرة للجلب)، ويمكن دمجهما باستخدام `count(*) OVER()`.
  2. فلتر الدور `p_role = 'admin'` في `admin_list_users` يفحص `p.role::text = v_role` فقط، ولا يُظهر المستخدمين الذين يمتلكون صلاحية مشرف عبر `public.admin_roles` فقط.
  3. `admin_get_user_detail` تجلب `admin_audit_logs` للمستخدم بالكامل بدون `LIMIT` (مشكلة تضخم استجابة مع الوقت)، ولا تُرجع بيانات صف `admin_roles` الخاص بالمستخدم (الرتبة الإدارية الفعلية والصلاحيات).
- **التعديل المطلوب:**
  - تحسين `admin_list_users` بـ Window Function + دعم فلاتر إضافية (مقدمو الخدمات فقط، حالة التوثيق، الفرز) + تضمين `admin_roles` في فلتر `admin` ونتائج `admin_get_user_detail` مع سقف/ترقيم لسجل التدقيق.

### `ADM-BUG-08` [P2 — نظافة أمنية وتوجيهية]
- **الموقع:**
  - سياسات RLS الحية على `categories`, `subcategories`, `locations`: السياسات الإدارية (`*_admin_only`) مضبوطة على `TO public` بدل `TO authenticated`.
  - `src/app/[locale]/admin/layout.tsx` (السطر `49`): `requireAdminUser(resolvedLocale, "/admin/dashboard")` يثبت مسار العودة على `/admin/dashboard` في حال تجاوز الـ middleware.
  - `src/features/admin/components/admin-sidebar.tsx` (السطران `319`, `350`) و`admin-overview.tsx` (السطران `391`, `400`, `441`, `448`): استخدام `as never` لتجاوز تدقيق أنواع مفاتيح الترجمة.
  - `src/app/[locale]/admin/`: لا يوجد `not-found.tsx` داخل نطاق `/admin` (استدعاء `notFound()` في `/admin/users/[id]` يعرض صفحة 404 العامة بدل 404 منسّقة داخل لوحة الإدارة)، ولا يوجد `loading.tsx` مخصص لصفحات الجداول (`/admin/users`, `/admin/categories`, `/admin/settings`).

---

## 3. ثانياً: الوحدات والميزات الناقصة بالكامل في لوحة الإدارة (Missing Modules)

### `ADM-MOD-01` [P0 — أولوية قصوى] وحدة توثيق ومراجعة مقدمي الخدمات والمؤهلات (`/admin/providers` و`/admin/providers/[id]`)
- **الحالة الحالية:** معلّمة بـ `isComingSoon: true`؛ يوجد بالفعل بيانات حية بانتظار المراجعة (**1 مقدم خدمة `pending` و3 مؤهلات `pending`**).
- **ما هو جاهز في الخلفية:**
  - سياسات RLS على `provider_profiles` و`qualifications` تسمح للأدمن/المشرف بـ `SELECT` و`UPDATE` و`DELETE`.
  - دالة `getQualificationDocumentSignedUrlAction` في `src/features/providers/actions.ts` تدعم أصلاً المشرفين لعرض مستندات المؤهلات الخاصة من Bucket `provider-documents` بروابط مؤقتة.
  - نوع الإشعار `verification_updated` موجود ومعتمد مسبقاً في قيد `chk_notifications_type` على جدول `public.notifications`!
- **ما هو ناقص:**
  1. **قاعدة البيانات (SQL Migration):** إضافة أعمدة تدقيق للتوثيق على `provider_profiles` (`verified_by uuid`, `verification_notes text`, `rejection_reason text`) وعلى `qualifications` (`rejection_reason text`) + دوال RPC ذرّية (`admin_review_provider_verification`, `admin_review_qualification`) تحدث الحالة وتُصدر إشعار `verification_updated` بلغة مقدم الخدمة وتسجّل في سجل التدقيق.
  2. **الواجهة الأمامية وServer Actions:**
     - قائمة مقدمي الخدمات مع فلاتر: حالة التوثيق (`pending`, `unverified`, `verified`, `rejected`)، حالة النشر (`published`/`draft`)، التوفر، التصنيف الرئيسي، المدينة، وبحث نصي.
     - تبويب/طابور خاص بطلبات التوثيق المعلقة (Verification Queue) ومراجعة المؤهلات المعلقة مع معاينة آمنة لمستندات المؤهلات (PDF/صورة عبر Signed URL).
     - أزرار: اعتماد التوثيق (`verified`)، رفض التوثيق مع سبب إلزامي (`rejected`)، إلغاء التوثيق، إخفاء/إلغاء نشر الملف المهني (`is_published = false`) عند المخالفات.

### `ADM-MOD-02` [P1] وحدة إدارة ومراقبة الخدمات (`/admin/services`)
- **الحالة الحالية:** معلّمة بـ `isComingSoon: true`.
- **ما هو جاهز:** سياسات RLS على `services` تسمح للأدمن بالقراءة والتعديل والحذف.
- **ما هو ناقص:**
  - جدول/بطاقات لجميع الخدمات عبر المنصة (بما فيها `draft` و`inactive` وخدمات مقدمي الخدمة المعلقين) مع بحث وفلترة حسب الحالة (`published`/`draft`/`inactive`)، التصنيف والتصنيف الفرعي، نموذج التسعير، المدينة، ومقدم الخدمة.
  - معاينة سريعة للخدمة (العناوين والوصف ثنائي اللغة، صور الغلاف، السعر، التقييم، عدد الطلبات المرتبطة).
  - إجراءات إدارية: تعطيل/إلغاء نشر خدمة مخالفة مع سبب وإشعار لمقدم الخدمة، إعادة تفعيل، تعديل التصنيف/التصنيف الفرعي، أو حذف خدمة غير مرتبطة بطلبات نشطة (مع سجل تدقيق وإعادة التحقق من الكاش `revalidatePublicCatalogTags`).

### `ADM-MOD-03` [P1] وحدة مراقبة طلبات الخدمة (`/admin/requests` و`/admin/requests/[id]`)
- **الحالة الحالية:** معلّمة بـ `isComingSoon: true`.
- **ما هو جاهز:** سياسات RLS على `service_requests` و`request_status_history` تسمح للأدمن بالقراءة والتعديل، وهجرة `036` تدعم أصلاً `actor_type = 'admin'` في `request_status_history`!
- **ما هو ناقص:**
  - قائمة الطلبات مع إحصاءات فورية حسب الحالة (`pending`, `accepted`, `in_progress`, `completed`, `rejected`, `cancelled`) وتمييز الطلبات المعلقة التي اقتربت من أو تجاوزت مهلة الإلغاء التلقائي.
  - صفحة تفاصيل الطلب الإدارية: عرض بيانات العميل ومقدم الخدمة والخدمة، حالة الدفع وشروط الدفع، إيصالات التحويل المرفقة، وخط زمني كامل لتغيّرات الحالة (`request_status_history`).
  - إجراء إلغاء إداري طارئ (Admin Force Cancel) مع سبب إلزامي وتوثيق في `request_status_history` (`actor_type = 'admin'`) وسجل التدقيق وإشعار للطرفين.

### `ADM-MOD-04` [P1] وحدة إدارة التقييمات والمحتوى (`/admin/reviews`)
- **الحالة الحالية:** معلّمة بـ `isComingSoon: true`.
- **ما هو ناقص:**
  - **أولاً (شرط مسبق في SQL):** إصلاح فجوة RLS المذكورة في `ADM-BUG-05` لإتاحة تعديل `is_visible` وإضافة حقول إشراف (`moderated_by`, `moderated_at`, `moderation_reason`).
  - قائمة التقييمات مع فلترة حسب عدد النجوم (1–5)، الظهور (`visible`/`hidden`)، مقدم الخدمة، أو العميل، والبحث في نص التعليق.
  - إجراءات: إخفاء تقييم مخالف (`is_visible = false`) مع سبب، إعادة إظهار، أو حذف نهائي مع تأكيد مزدوج وتسجيل في سجل التدقيق وتحديث كاش الملف العام والبحث.

### `ADM-MOD-05` [P1] وحدة مراقبة المدفوعات وإيصالات التحويل المحلي (`/admin/payments`)
- **الحالة الحالية:** **غير موجودة وغير مخطط لها في `ADMIN_NAV_SECTIONS`** رغم أن الدفع بالتحويل المحلي وإيصالاته (`payment_receipts`, `payment_receipt_audit_logs`, `provider_payment_methods`) ميزة أساسية مكتملة في التطبيق!
- **ما هو جاهز:** RLS يسمح للأدمن بقراءة `payment_receipts` و`payment_receipt_audit_logs` و`provider_payment_methods` ومعاينة ملفات `payment-receipts` الخاصة عبر `getPaymentReceiptSignedUrlAction` (لمدة 5 دقائق).
- **ما هو ناقص:**
  - لوحة مراقبة (Read-Only Oversight + Dispute Triage) للإيصالات المرفوعة: إحصاءات (بانتظار مراجعة مقدم الخدمة، مؤكدة، مرفوضة، متأخرة أكثر من 48 ساعة).
  - عرض تفاصيل كل إيصال (المبلغ، العملة `YER`/`SAR`/`USD`، رقم المرجع، وسيلة التحويل، معاينة صورة/PDF الإيصال بشكل آمن، وسجل `payment_receipt_audit_logs` الكامل).
  - تنبيه للطلبات التي تحتوي على إيصالات مرفوضة متكررة أو معلقة منذ فترة طويلة للتدخل الدعمي.

### `ADM-MOD-06` [P1] وحدة إدارة فريق المشرفين والأدوار والصلاحيات (`/admin/roles`)
- **الحالة الحالية:** لا توجد أي واجهة لإدارة `public.admin_roles` — ترقية أو تعديل صلاحيات أي مشرف تتم يدوياً عبر SQL فقط!
- **ما هو ناقص:**
  - صفحة محصورة بـ `super_admin` فقط تعرض جميع المشرفين النشطين والمعطّلين مع رتبهم (`super_admin`, `admin`, `support_admin`) ومصفوفة صلاحياتهم (`ADMIN_PERMISSIONS`) ومن قام بتعيينهم وملاحظات التعيين.
  - إمكانية ترقية مستخدم قائم (بالبحث عن بريده/اسمه) إلى دور إداري بصلاحيات محددة، تعديل صلاحيات `support_admin`، أو سحب الصلاحية الإدارية (`is_active = false` أو حذف) مع حماية صارمة ضد سحب صلاحية النفس أو آخر `super_admin`، وتوثيق كل تغيير في سجل التدقيق.

### `ADM-MOD-07` [P2] مركز سجل التدقيق الشامل (`/admin/audit-logs`)
- **الحالة الحالية:** سجلات التدقيق مبعثرة في مكانين جزئيين فقط (أسفل صفحة تفاصيل مستخدم واحد في `/admin/users/[id]`، وأسفل صفحة `/admin/settings` لآخر 10 تغييرات فقط).
- **ما هو ناقص:**
  - صفحة مركزية تعرض كل أحداث التدقيق في المنصة (إجراءات المستخدمين، الأدوار، التوثيق، التصنيفات، الخدمات، الطلبات، التقييمات، الإعدادات، والمدفوعات) مع فلترة حسب المشرف المنفّذ، نوع الإجراء، نوع الكيان، النطاق الزمني، وبحث نصي، مع ترقيم صفحات وتصدير CSV.

### `ADM-MOD-08` [P2] وحدة إدارة المواقع والمدن والمناطق (`/admin/locations`)
- **الحالة الحالية:** جدول `public.locations` (26 سجلاً حياً) وسياسات RLS الإدارية الكاملة (`INSERT`/`UPDATE`/`DELETE`) موجودة وجاهزة، لكن لا توجد أي واجهة إدارية!
- **ما هو ناقص:** واجهة CRUD لإدارة المحافظات والمدن والمناطق (`name_ar`, `name_en`, `slug`, `is_active`, `sort_order`) مع منع حذف موقع مرتبط بمستخدمين أو خدمات قبل إعادة التعيين أو التعطيل.

### `ADM-MOD-09` [P2] أداة إرسال الإعلانات والتنبيهات العامة (`system_announcement`)
- **الحالة الحالية:** نوع `system_announcement` مدعوم مسبقاً في جدول `public.notifications`، ولا توجد واجهة لاستخدامه.
- **ما هو ناقص:** نموذج إداري لإرسال تنبيه نظامي (ثنائي اللغة `ar`/`en`) لفئة مستهدفة (جميع المستخدمين، مقدمي الخدمات فقط، أو مستخدم محدد) مع معاينة وسجل للإعلانات المرسلة ومعدل قراءتها.

---

## 4. ثالثاً: التعديلات والتحسينات المطلوبة على الصفحات الموجودة حالياً

### 4.1 الهيكل العام والتنقل (`AdminLayout`, `AdminHeader`, `AdminSidebar`)
1. **إزالة التكرار البصري والكودي:**
   - شارة «محمي خادمياً» (`serverGuarded` / `securityBadge`) مكررة 3 مرات في نفس الشاشة (`admin-sidebar.tsx:254`, `admin-header.tsx:66`, `admin-overview.tsx:189`)؛ يُكتفى بمؤشر واحد أنيق وغير مزعج.
   - منطق استخراج `roleLabel` مكرر 3 مرات في 3 ملفات مختلفة؛ يجب استخراجه إلى دالة مساعدة مشتركة `getAdminRoleLabel()`.
2. **ترقية `AdminHeader` (`admin-header.tsx`):**
   - حالياً يعرض نفس العنوان والوصف الثابتين (`tAdmin("title")` / `tAdmin("subtitle")`) في جميع صفحات الأدمن! يجب إضافة **عنوان ديناميكي ومسار تنقل (Breadcrumbs)** يعكس الصفحة الحالية (مثلاً: `لوحة الإدارة / المستخدمون / تفاصيل المستخدم`).
   - إضافة **جرس إشعارات/تنبيهات إدارية** (يعرض عداد المهام المعلقة: طلبات التوثيق، المؤهلات المعلقة، الطلبات منتهية المهلة) + **بحث سريع عام (`Ctrl+K`)** للقفز إلى أي مستخدم أو تصنيف أو صفحة إدارية.
3. **توحيد سلوك تسجيل الخروج في `AdminSidebar` (`admin-sidebar.tsx:168-184`):**
   - إضافة `startNavigationProgress()` كما في `user-menu.tsx` و`dashboard-sidebar.tsx` لتوحيد تجربة الانتقال.
   - إضافة شارات عداد (Live Badges) بجانب الروابط الحرجة في الشريط الجانبي (مثل عدد طلبات التوثيق المعلقة بجانب «مقدمو الخدمات»).
4. **إضافة ملفات `not-found.tsx` و`loading.tsx` مخصصة داخل `/admin`:**
   - إنشاء `src/app/[locale]/admin/not-found.tsx` وتخصيص skeletons لـ `/admin/users` و`/admin/categories` و`/admin/settings`.

### 4.2 صفحة النظرة العامة (`/admin/dashboard` — `admin-overview.tsx`)
1. **استبدال القسم الثابت "Security Foundation & Architecture Verification" (`L259-337`):**
   - حالياً يشغل 3 بطاقات كبيرة من الشاشة بنصوص إنشائية ثابتة («RLS نشط»، «RBAC نشط»، «التصعيد محمي») لا تفيد المشرف في عمله اليومي.
   - **البديل التشغيلي:** استبداله بقسمين حيين:
     - **طابور المهام التي تتطلب إجراءً (Actionable Attention Queue):** مقدمو خدمات بانتظار التوثيق، مؤهلات بانتظار المراجعة، طلبات معلقة تجاوزت المهلة، إيصالات دفع متأخرة.
     - **آخر الإجراءات الإدارية (Recent Audit Activity Feed):** آخر 5–8 عمليات من سجل التدقيق مع رابط لمركز التدقيق.
2. **جعل بطاقات الـ KPI تفاعلية وإكمال الأرقام الناقصة:**
   - تحويل كل بطاقة إحصاء إلى رابط ينقل مباشرةً للوحدة المقابلة بالفلتر المناسب (مثلاً النقر على «مقدمو خدمات بانتظار التوثيق» يفتح `/admin/providers?verification=pending`، والنقر على «إجمالي المستخدمين» يفتح `/admin/users`).
   - إضافة مؤشرات نمو مقارنة بالفترة السابقة (مثلاً: `+X مستخدم جديد آخر 7 أيام`) وبطاقة/عداد للتصنيفات النشطة والحسابات المعلقة.

### 4.3 صفحة إدارة المستخدمين (`/admin/users` و`/admin/users/[id]`)
1. **توسيع فلاتر والفرز في `UserTable` (`user-table.tsx`):**
   - إضافة فلتر **نوع الحساب** (`الكل` / `عملاء فقط` / `مقدمو خدمات`) وفلتر **حالة توثيق مقدم الخدمة** (`pending`/`verified`/`unverified`/`rejected`).
   - إضافة خيار **الفرز** (`الأحدث انضماماً`، `الأقدم`، `الاسم`، `آخر تسجيل دخول`) وخيار حجم الصفحة (`20` / `50`) وزر **تصدير CSV**.
2. **توسيع صفحة تفاصيل المستخدم (`user-details.tsx`):**
   - عرض حالة ورتبة وصلاحيات `public.admin_roles` للمستخدم (إن كان مشرفاً) مع إمكانية إدارة الدور لـ `super_admin`.
   - إضافة رابط مباشر لمراجعة توثيق مقدم الخدمة ومؤهلاته إذا كان المستخدم يمتلك ملف مقدم خدمة.
   - عرض آخر الطلبات والتقييمات الفعلية المرتبطة بالمستخدم (وليس مجرد أرقام إجمالية في `activitySummary`) مع روابط لها.
   - ترقيم أو حد أقصى مع زر «عرض المزيد» لقائمة `auditLogs`.
3. **إجبارية سبب التعليق (`user-status-control.tsx`):**
   - حالياً حقل السبب (`reason`) اختياري بالكامل حتى عند تعليق حساب! يوصى بجعل **سبب التعليق إلزامياً** (بحد أدنى مثلاً 10 أحرف) لضمان حوكمة إدارية وتدقيق حقيقي، مع إبقائه اختيارياً أو مع قوالب جاهزة عند إعادة التفعيل.

### 4.4 صفحة إدارة التصنيفات (`/admin/categories` — `category-table.tsx` & `subcategory-manager.tsx`)
1. **مزامنة الفلاتر مع رابط الصفحة (`URL searchParams`):** مثل `UserTable` لعدم فقدان البحث/الفلتر عند تحديث الصفحة أو استخدام زر الرجوع.
2. **إعادة ترتيب سريعة (`sortOrder`):** إضافة أزرار تحريك لأعلى/لأسفل (أو إعادة ترقيم جماعية) بدل فتح نافذة التعديل لكل تصنيف وتغيير الرقم يدوياً.
3. **رابط معاينة مباشرة للتصنيف العام:** إضافة زر أيقونة يفتح `/categories/[slug]` في تبويب جديد لمعاينة كيف يظهر التصنيف للزوار.
4. **إصلاحات سلامة البيانات المذكورة في `ADM-BUG-03`** (الذرّية، `providersCount`، رسالة النجاح، وسجل التدقيق).

### 4.5 صفحة إعدادات المنصة (`/admin/settings` — `platform-settings-panel.tsx`)
1. **تفعيل وتشغيل سياسة الإلغاء التلقائي فعلياً:**
   - إضافة ملف `vercel.json` بجدول Cron يومي (أو كل 6 ساعات) لـ `/api/cron/cancel-expired-requests` (بالتنسيق مع المالك) + تفعيل متغير `CRON_SECRET`.
   - إضافة زر إداري آمن في `/admin/settings`: **«معاينة الطلبات المؤهلة للإلغاء (Dry-Run)»** و**«تشغيل الإلغاء التلقائي الآن»** مع نافذة تأكيد، وحفظ وعرض سجل آخر تنفيذ (`last_run_at`, `last_cancelled_count`, `triggered_by`).
2. **توسيع الإعدادات لتكون مركز إعدادات منصة حقيقياً (بتبويبات):**
   - **تبويب 1 — سياسات الطلبات:** مدة الإلغاء التلقائي (الحالي) + الحد الأقصى للطلبات النشطة للعميل + تفعيل/تعطيل الإلغاء التلقائي.
   - **تبويب 2 — الدفع المحلي والعملات:** العملة الافتراضية (`YER`) والعملات المفعّلة (`YER`, `SAR`, `USD`)، الحد الأقصى لحجم إيصال الدفع، ووسائل الدفع المسموح بها.
   - **تبويب 3 — التشغيل والصيانة:** شريط إعلان عام (Banner) للموقع، ووضع الصيانة الاختياري (Maintenance Mode).
   - **تبويب 4 — صحة النظام والتكاملات (Read-Only Health Panel):** حالة توفر (دون كشف أسرار): `SMTP/Resend`, `Upstash Redis`, `CRON_SECRET`, `Sentry`, وحالة آخر هجرات DB.

### 4.6 تغطية الاختبارات (`tests/e2e/admin-access.spec.ts` و`tests/unit/`)
- **الوضع الحالي:** `admin-access.spec.ts` يختبر فقط إعادة التوجيه للزائر والعميل، وتحميل 4 صفحات كأدمن بدون أي اختبار لعمليات التعديل أو الصلاحيات الدقيقة! ولا يوجد أي اختبار وحدة لملفات الأدمن في `tests/unit/`.
- **المطلوب إضافته:**
  - **اختبارات وحدة (`tests/unit/admin-permissions.test.ts`):** اختبار `hasAdminPermission` لجميع الأدوار (`super_admin`, `admin`, `support_admin`) والمصفوفات (`*`, `all`, صلاحيات محددة، `isActive: false`) واختبار مخططات Zod للإدارة.
  - **اختبارات E2E وظيفية (`tests/e2e/admin-workflows.spec.ts`):**
    1. حظر `support_admin` من تعديل الإعدادات أو تصعيد صلاحياته.
    2. تدفق تعليق وإعادة تفعيل مستخدم تجريبي والتحقق من ظهور سجل التدقيق.
    3. تدفق إنشاء وتعديل وتعطيل وحذف تصنيف وتصنيف فرعي مع إعادة تعيين خدمة.
    4. تدفق حفظ إعداد `request_auto_cancel_days` وظهور السجل في جدول التدقيق.
    5. اختبارات الوحدات الجديدة (توثيق مقدم خدمة، إخفاء تقييم، إلغاء طلب إدارياً).

---

## 5. رابعاً: خارطة حزم العمل الجاهزة لاستخراج البرومبتات (Prompt-Extraction Blueprint)

> يمكن لأداة التحليل تحويل كل حزمة (`WP-01` إلى `WP-10`) أدناه مباشرةً إلى **برومبت هندسي مستقل ومتكامل** مع مراعاة ترتيب التبعيات الموضح.

| الحزمة | العنوان | الأولوية | التبعيات | النطاق (SQL / Backend / UI / Tests) | معايير القبول الرئيسية (Acceptance Criteria) |
| :--- | :--- | :---: | :---: | :--- | :--- |
| **`WP-01`** | **تحصين الصلاحيات والأمان الإداري (RBAC & Privilege Hardening)** | **P0** | لا يوجد | هجرة SQL جديدة (`is_super_admin`, `has_admin_permission`, قيد `admin_roles`, تشديد `admin_set_user_account_status`, تضييق سياسات `TO authenticated`, سياسة `reviews` UPDATE للأدمن) + تحديث `admin-permissions.ts`, `proxy.ts`, `user-menu.tsx`, `dashboard-sidebar.tsx`, `mobile-navigation-drawer.tsx` + اختبارات وحدة `admin-permissions.test.ts` | 1) استحالة ترقية `support_admin` لنفسه في DB أو التطبيق.<br>2) فرض `hasAdminPermission` على كل Server Actions الإدارية.<br>3) معالجة تعدد صفوف `admin_roles` بدون خطأ `PGRST116`.<br>4) ظهور رابط «لوحة الإدارة» لكل مشرفي `admin_roles`.<br>5) منع تعليق مشرف أعلى أو آخر مشرف نشط. |
| **`WP-02`** | **تعميم سجل التدقيق الإداري + ذرّية التصنيفات + تحسينات RPCs** | **P1** | `WP-01` | هجرة SQL (توسيع `admin_audit_logs` + Trigger منع تعديل/حذف + RPCs ذرّية لحذف/إعادة تعيين التصنيفات والتصنيفات الفرعية + تحسين `get_admin_platform_stats`, `admin_list_users`, `admin_get_user_detail`) + تحديث `category-actions.ts`, `category-delete-reassign-dialog.tsx`, `category-table.tsx`, `admin-actions.ts`, `dashboard/page.tsx` | 1) حذف وإعادة تعيين التصنيفات ذرّي 100% ويشمل `providersCount > 0` ورسالة نجاح دقيقة.<br>2) كل تعديل على التصنيفات يُسجل في سجل التدقيق.<br>3) `dashboard/page.tsx` يستخدم `get_admin_platform_stats()` ويعرض خطأ واضحاً عند الفشل.<br>4) مزامنة فلاتر التصنيفات مع URL + إعادة ترتيب سريع. |
| **`WP-03`** | **وحدة توثيق مقدمي الخدمات والمؤهلات (`/admin/providers`)** | **P0** | `WP-01`, `WP-02` | هجرة SQL (أعمدة `verified_by`/`rejection_reason` + RPCs توثيق مقدم الخدمة والمؤهلات مع إشعار `verification_updated` وتدقيق) + مسارات `/admin/providers` و`/admin/providers/[id]` + تفعيل الرابط في `ADMIN_NAV_SECTIONS` + مفاتيح ترجمة `AdminProviders` (`ar`/`en`) | 1) عرض طابور مقدمي الخدمات والمؤهلات المعلقة.<br>2) معاينة آمنة لمستندات `provider-documents` عبر Signed URL.<br>3) اعتماد أو رفض (بسبب إلزامي) مع إشعار فوري للمزود وتحديث الشارة العامة وسجل التدقيق. |
| **`WP-04`** | **تطوير الهيكل العام ولوحة النظرة العامة (`/admin/dashboard` + Shell)** | **P1** | `WP-02`, `WP-03` | تحديث `admin-header.tsx`, `admin-sidebar.tsx`, `admin-overview.tsx` + إضافة `admin/not-found.tsx` و`loading.tsx` للصفحات الفرعية + استخراج `getAdminRoleLabel` | 1) Breadcrumbs ديناميكية + عداد المهام المعلقة في الهيدر والشريط الجانبي.<br>2) استبدال بطاقات الأمان الثابتة بطابور الإجراءات العاجلة وآخر سجلات التدقيق.<br>3) بطاقات إحصائيات قابلة للنقر + إزالة التكرار البصري و`as never`. |
| **`WP-05`** | **وحدة إدارة الخدمات (`/admin/services`)** | **P1** | `WP-02` | Server Actions بصلاحيات `services:read`/`services:manage` + مسار `/admin/services` + تفعيل الرابط في `ADMIN_NAV_SECTIONS` + ترجمات `AdminServices` | 1) عرض وفلترة كل الخدمات (منشورة/مسودة/معطّلة).<br>2) تعطيل/تفعيل/تعديل تصنيف/حذف خدمة مخالفة مع سبب وإشعار وتدقيق وتحديث الكاش. |
| **`WP-06`** | **وحدة مراقبة الطلبات والتدخل الإداري (`/admin/requests`)** | **P1** | `WP-02` | Server Actions + مسارات `/admin/requests` و`/admin/requests/[id]` + تفعيل الرابط في `ADMIN_NAV_SECTIONS` + ترجمات `AdminRequests` | 1) عرض الطلبات مع تمييز الطلبات القريبة من الإلغاء التلقائي.<br>2) عرض خط الزمن الكامل وتفاصيل الدفع.<br>3) إلغاء إداري بسبب موثق مسجل بـ `actor_type = 'admin'`. |
| **`WP-07`** | **وحدة إدارة التقييمات (`/admin/reviews`)** | **P1** | `WP-01`, `WP-02` | Server Actions بصلاحيات `reviews:read`/`reviews:manage` + مسار `/admin/reviews` + تفعيل الرابط في `ADMIN_NAV_SECTIONS` + ترجمات `AdminReviews` | 1) تصفية التقييمات حسب النجوم والظهور.<br>2) إخفاء/إظهار تقييم (`is_visible`) وحذف نهائي بتأكيد مزدوج مع سجل تدقيق وتحديث متوسط التقييم. |
| **`WP-08`** | **وحدة مراقبة المدفوعات وإيصالات التحويل المحلي (`/admin/payments`)** | **P1** | `WP-02`, `WP-06` | Server Actions بصلاحية `payments:read` + مسار `/admin/payments` + إضافة القسم إلى `ADMIN_NAV_SECTIONS` + ترجمات `AdminPayments` | 1) عرض جميع `payment_receipts` وفلترتها بالحالة والعملة والتأخر.<br>2) معاينة الإيصال بـ Signed URL لمدة 5 دقائق وعرض `payment_receipt_audit_logs`. |
| **`WP-09`** | **إدارة فريق المشرفين (`/admin/roles`) وترقية إدارة المستخدمين (`/admin/users`)** | **P1** | `WP-01`, `WP-02` | مسار `/admin/roles` (محصور بـ `super_admin`) + ترقية `user-table.tsx` (فلاتر المزودين/التوثيق/الفرز/CSV) + ترقية `user-details.tsx` (عرض وإدارة دور المشرف + قوائم نشاط حقيقية) + إلزامية سبب التعليق | 1) إدارة كاملة لأدوار `admin_roles` والصلاحيات بدون SQL يدوي.<br>2) فلاتر متقدمة وتصدير CSV في `/admin/users`.<br>3) إجبار سبب التعليق مع ترقيم سجل التدقيق. |
| **`WP-10`** | **مركز التدقيق الشامل + المواقع + الإعلانات + ترقية الإعدادات والاختبارات** | **P2** | `WP-02`, `WP-09` | مسارات `/admin/audit-logs` و`/admin/locations` + أداة `system_announcement` + ترقية `/admin/settings` (تبويبات + تشغيل يدوي Dry-Run/Execute للإلغاء التلقائي + `vercel.json` عند الموافقة + لوحة صحة التكاملات) + اختبارات `tests/e2e/admin-workflows.spec.ts` | 1) مركز تدقيق موحّد قابل للفلترة والتصدير.<br>2) إدارة CRUD لـ `public.locations`.<br>3) إرسال إعلانات `system_announcement` ثنائية اللغة.<br>4) اختبارات وحدة وE2E شاملة للكتابة والصلاحيات تمر بنسبة 100%. |
