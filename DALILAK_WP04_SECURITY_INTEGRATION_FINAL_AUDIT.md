# تقرير التدقيق الأمني المستقل والتكامل ومنع الانحدار — منصة «دليلك» (Dalilak)
## WORK PACKAGE 04 — Independent Security Audit, Integration Testing & Regression Prevention

> **ملف التقرير:** `DALILAK_WP04_SECURITY_INTEGRATION_FINAL_AUDIT.md`
> **تاريخ التدقيق:** `2026-12-03`
> **القاعدة المرجعية (Git):** الفرع `main` عند `HEAD = 5935d10` (تضم شجرة العمل غير الملتزَم بها حزم العمل `WP-01` و`WP-02` و`WP-03` ومعالجات `WP-04`؛ لم يُنفَّذ أي Commit أو Push أو Deploy أو ترحيل على الإنتاج).
> **نطاق التدقيق:** فحص عدائي مستقل (Adversarial Independent Audit) لحزم العمل الثلاث:
> - **WP-01:** دورة حياة الطلب الآمنة، بوابات الدفع المحلي، وإدارة التسليم والمراجعات (`Migration 049`).
> - **WP-02:** الدردشة المؤقتة الفورية الخاصة بالطلب مع الحذف النهائي الفعلي عند الإغلاق (`Migration 050`).
> - **WP-03:** مفضلة مقدمي الخدمات وقائمة الحفظ الشخصية (`Migration 051`).
> - **WP-04 (الإصلاحات المضافة):** هجرة التحصين التراكمية [`20261203000052_wp04_audit_hardening_and_status_sync.sql`](supabase/migrations/20261203000052_wp04_audit_hardening_and_status_sync.sql) وإصلاحات الشيفرة التطبيقية والواجهة.
> **الحكم النهائي:** **`PARTIAL PASS`** *(نجاح كامل للبوابة المحلية الساكنة والوحدية والبناء النظيف وفحص الاستجابة والتجاوز الأمني للقراءة فقط؛ ويظل التقييم مقيداً بـ `PARTIAL PASS` لأن التنفيذ الحي لهجرات SQL `049`–`052` واختبارات الـ 9 هويات واختبارات Playwright الكتابية يتطلب بيئة Staging/PostgreSQL معزولة غير متوفرة محلياً، مع حماية قاعدة الإنتاج الحية `ocokitggghbaienhgqgs` بالكامل دون تعديل).*

---

## 1. الملخص التنفيذي (Executive Summary)

خضعت شيفرة وهجرات حزم العمل **WP-01** و**WP-02** و**WP-03** لتدقيق أمني وهندسي وتكاملي مستقل على مستوى قاعدة البيانات (SQL/RLS/Triggers/RPCs/Storage/Realtime)، وطبقة الخادم (Server Actions/Validation/Rate Limiting/Error Scrubbing)، وطبقة الواجهة الأمامية (XSS/Open Redirect/RTL-LTR/Responsive 320px–1440px)، والتكامل مع الوحدات القائمة (المصادقة، لوحة الإدارة، التقييمات، الإشعارات، البحث، والذكاء الاصطناعي).

**أبرز نتائج التدقيق:**
1. **عدم وجود أي ثغرات `P0` مفتوحة** تسمح بتجاوز بوابات الدفع، أو إكمال الطلب مباشرةً دون تسليم وموافقة العميل، أو قراءة الدردشة الخاصة من أطراف غير مصرح لها (بمن فيهم المدراء)، أو اختراق مفضلة مستخدم آخر، أو تسريب مفاتيح `service_role` أو `AI_API_KEY`.
2. **اكتشاف وإصلاح `8` عيوب وثغرات حقيقية (`5` بدرجة `P1 — عالي` و`3` بدرجة `P2 — متوسط`)** كانت مخفية بين الحزم الثلاث والوحدات القديمة (من بينها تراجع في `get_request_counterpart_profile` يفقد مقدم الخدمة التواصل مع العميل في حالتي `delivered` و`revision_requested`، وتراجع في عدادات وحارس حذف الخدمات الإدارية `admin_delete_service`، وثغرة تزوير حجم الملفات لتجاوز حصة `25 MB` وإمكانية حذف ملفات تسليم مثبّتة من Storage، وغياب ربط مسار `receipt_storage_path` بـ `<request_id>/<customer_id>/` في مشغّل الإيصالات، وتعارض `bodySizeLimit: "6mb"` مع سقف `10 MB`، وتراجع صلاحية `providers:read` على وسائل الدفع، وفجوات تنقيح الروابط الموقّعة في Sentry، وانحدار تجاوز أفقي فعلي `11px` على عرض `320px` في بطاقة مقدم الخدمة بعد إضافة زر المفضلة).
3. **إغلاق جميع الإصلاحات محلياً والتحقق منها:**
   - `npm run typecheck`: **ناجح (`0` أخطاء)**.
   - `npm run lint`: **ناجح (`0` أخطاء، `0` تحذيرات)**.
   - `npm run test:unit`: **`279 / 279` اختباراً ناجحاً** عبر **73 مجموعة** (`0` فشل، `0` متخطى).
   - `npm run build` النظيف (بعد مسح `.next`): **ناجح (`95/95` صفحة ثابتة + المسارات الديناميكية وAPI)**.
   - اختبارات Playwright للقراءة فقط (`E2E_ALLOW_WRITES=0`) على جميع المقاسات الستة (`320px`..`1440px`) والانحدار الأمني والوظيفي: اجتياز إصلاح `320px` بصفر تجاوز أفقي في `AR RTL` و`EN LTR`، مع الإبلاغ الشفاف عن الاختبارات المتخطاة (`SKIPPED`) والاختلاف النصي العشوائي في اختبار الذكاء الاصطناعي الحي ضد OpenRouter.
4. **لماذا الحكم النهائي `PARTIAL PASS` وليس `PASS`؟**
   - لأن الجهاز المحلي لا يحتوي على `psql` أو `docker` أو `supabase` CLI، وقاعدة Supabase المتصلة هي قاعدة **الإنتاج الحية (`ocokitggghbaienhgqgs`)** التي يُحظر تعديلها أو تطبيق الهجرات أو اختبارات الكتابة عليها دون تفويض صريح. وبالتالي لم تُنفَّذ الهجرات `049`–`052` ولا سكربت التسع هويات [`scripts/verify-wp04-integrated-db-audit.sql`](scripts/verify-wp04-integrated-db-audit.sql) ولا الرحلة الكتابية المكونة من 27 خطوة (`E2E_ALLOW_WRITES=1`) حياً ضد محرك PostgreSQL بعد.

---

## 2. نطاق ومنهجية التدقيق (Audit Scope & Methodology)

- **الوثائق والتقارير المرجعية التي تمت مراجعتها ومقارنتها بالكود الفعلي:**
  - `DALILAK_COMPLETE_PROJECT_DOSSIER.md`
  - `DALILAK_WP01_ORDER_DELIVERY_PAYMENT_REPORT.md`
  - `DALILAK_WP02_EPHEMERAL_CHAT_REPORT.md`
  - `DALILAK_WP03_PROVIDER_FAVORITES_REPORT.md`
- **الفروقات المكتشفة بين التقارير السابقة والكود الفعلي:**
  - أفاد تقرير `WP-01` بتوافق نظام الطلبات مع لوحة الإدارة ودوال التواصل، لكن الفحص العدائي أثبت بقاء دالة `public.get_request_counterpart_profile` (الهجرة `031`) ودوال `admin_list_services` / `admin_get_service_detail` / `admin_delete_service` (الهجرة `041`) على قائمة الحالات القديمة دون `'delivered'` و`'revision_requested'`، كما تبيّن أن `next.config.ts` لا يزال مضبوطاً على `bodySizeLimit: "6mb"` رغم إعلان `WP-01` دعم `10 MB` للملف الواحد و`25 MB` للطلب.
  - أفاد تقرير `WP-01` بأن `provider_payment_methods_select_authorized` حُدّثت للحالات الجديدة، لكن الفحص الفعلي أثبت أنها أسقطت سهواً صلاحية `public.has_admin_permission('providers:read')` التي كانت موجودة في الهجرة `047`.
  - أفاد تقرير `WP-03` بتجاوب كامل لبطاقة مقدم الخدمة، لكن الفحص الحي عند عرض `320px` أثبت تجاوزاً أفقياً فعلياً بمقدار `11px` (`scrollWidth = 331`) نتيجة غياب `min-w-0` على حاويات الشبكة.
- **قاعدة عدم المساس بالهجرات التاريخية:** لم يتم تعديل أي ملف في الهجرات `001`–`048` ولا حتى `049`–`051`؛ بل وُضعت كافة الإصلاحات القاعدية في هجرة تراكمية جديدة متسلسلة [`supabase/migrations/20261203000052_wp04_audit_hardening_and_status_sync.sql`](supabase/migrations/20261203000052_wp04_audit_hardening_and_status_sync.sql).

---

## 3. جدول ملخص النتائج حسب الخطورة (Findings Summary Table by Severity)

| المعرف | الخطورة | الحزمة المتأثرة | التصنيف | الوصف المختصر | الحالة |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`AUDIT-01`** | **P1 — عالي** | WP-01 ↔ الهجرة `031` | انحدار وظيفي / تكامل | دالة `get_request_counterpart_profile` لا تتضمن `'delivered'` و`'revision_requested'`، مما يُخفي رقم وهاتف/بريد العميل المصرح بهما عن مقدم الخدمة فور التسليم أو طلب التعديل، وتفتقر إلى `pg_catalog` في `search_path`. | **تم الإصلاح** (`Migration 052`) |
| **`AUDIT-02`** | **P1 — عالي** | WP-01 ↔ الهجرة `041` | انحدار إداري / تكامل | دوال `admin_list_services` و`admin_get_service_detail` و`admin_delete_service` تحسب الطلبات النشطة على `('pending','accepted','in_progress')` فقط متجاهلةً `'delivered'` و`'revision_requested'`، مما يعطي إحصاءات ناقصة ورسالة خطأ خاطئة عند محاولة حذف خدمة عليها تسليم نشط. | **تم الإصلاح** (`Migration 052`) |
| **`AUDIT-03`** | **P1 — عالي** | WP-01 (`049`) | أمان وسلامة ملفات | دالة `submit_request_delivery` كانت تثق بـ `file_size` المرسل من العميل دون قراءة `storage.objects.metadata->>'size'` و`mimetype` (ما يسمح بتزوير الحجم لتجاوز حصة `25 MB` أو قبول ملف `0 byte` ناقص)، كما سمحت سياسة `DELETE` على `request-deliveries` لـ `is_active_admin()` بحذف ملفات تسليم مثبّتة، وسمحت سياسة `INSERT` بالرفع قبل اعتماد الاتفاق. | **تم الإصلاح** (`Migration 052`) |
| **`AUDIT-04`** | **P1 — عالي** | WP-01 (`049`) | أمان وسلامة مالية | مشغّل `validate_payment_receipt_lifecycle` لم يكن يفرض بادئة `<request_id>/<customer_id>/` وحظر `..`/`\` على `receipt_storage_path` عند `INSERT` المباشر، وأبقى استثناءً غير مبرر لـ `is_active_admin()` على الإدراج والحذف مما يهدد عدم قابلية حذف السجل المالي. | **تم الإصلاح** (`Migration 052`) |
| **`AUDIT-05`** | **P1 — عالي** | WP-01 ↔ `next.config.ts` | تشغيلي / تكامل | `serverActions.bodySizeLimit` مضبوط على `"6mb"` في `next.config.ts` بينما سقف ملفات التسليم في WP-01 هو `10 MB` للملف و`25 MB` للطلب؛ مما يؤدي إلى رفض `413` لملفات التسليم فوق `6 MB` محلياً (مع بقاء سقف Vercel Serverless البالغ `4.5 MB` قيداً معمارياً يجب توثيقه). | **تم الإصلاح محلياً** (`26mb`) + **توثيق قيد Vercel** |
| **`AUDIT-06`** | **P2 — متوسط** | WP-01 (`049`) ↔ `047` | انحدار RBAC إداري | إعادة إنشاء سياسة `provider_payment_methods_select_authorized` في `049` أسقطت سهواً `OR public.has_admin_permission('providers:read')` التي كانت تمنح `support_admin` ذي صلاحية `providers:read` عرض وسائل دفع مقدم الخدمة. | **تم الإصلاح** (`Migration 052`) |
| **`AUDIT-07`** | **P2 — متوسط** | WP-01 / WP-02 / Telemetry | تحصين أمان وخصوصية | (أ) دالة `is_open_order_chat_status` تفتقر إلى `SET search_path = public, pg_catalog`. (ب) `error-logger.ts`/`sentry-config.ts` لم تكن تنقّح صراحةً مسارات `/storage/v1/object/sign/(payment-receipts|request-deliveries)/...` ومفاتيح `signedUrl`/`storage_path`/`messageBody`/`p_body`. (ج) أفعال الروابط الموقّعة افتقرت لفحص صيغة UUID وخيار `{ download }` لملفات `.txt`/`.zip`/Office. | **تم الإصلاح** (`Migration 052` + `error-logger.ts` + `delivery/actions.ts` + `payment-receipt-actions.ts`) |
| **`AUDIT-08`** | **P2 — متوسط** | WP-03 (`ProviderCard`) | تجاوب جوال (`320px`) | إضافة `ProviderFavoriteButton` في بطاقة مقدم الخدمة داخل شبكة الدليل أدت إلى تجاوز أفقي حقيقي بمقدار `11px` (`scrollWidth = 331` عند عرض `320px`) بسبب غياب `min-w-0` على `StaggerItem` و`CardHoverSurface` و`Card`. | **تم الإصلاح والتحقق حياً** (`0px` overflow) |
| **`AUDIT-09`** | **P2 — متوسط (خارجي)** | اعتمادات سابقة (`package.json`) | أمان الاعتمادات (`npm audit`) | أظهر `npm audit --omit=dev` ثلاث ثغرات متعدية سابقة (`0` حرجة، `2` عالية: `postcss` و`zod@3.x`، `1` متوسطة: `next@15.5.29` عبر `postcss`) تتطلب ترقية SemVer رئيسية (`next@16.5.0` و`zod@4.6.7`). لم تضف WP-01/WP-02/WP-03 أي اعتمادية جديدة (`git diff HEAD -- package.json` فارغ). | **موثّق لنافذة صيانة منفصلة** (خارج نطاق WP-04) |

---

## 4. نتائج تدقيق قاعدة البيانات وسياسات RLS (Detailed Database & RLS Audit)

تمت مراجعة الهجرات `049`, `050`, `051`, `052` سطراً بسطر مقابل الهجرات التاريخية (`026`, `027`, `030`, `031`, `036`, `037`, `038`, `039`, `041`, `042`, `047`):

- **تفعيل RLS وإلغاء صلاحيات `PUBLIC` / `anon`:**
  - جميع الجداول الخمسة الجديدة (`request_deliveries`, `request_delivery_files`, `request_messages`, `request_chat_read_states`, `provider_favorites`) مفعّلة عليها `ENABLE ROW LEVEL SECURITY` ومُلغاة منها كافة صلاحيات `PUBLIC` و`anon`.
  - الكتابة المباشرة (`INSERT`/`UPDATE`/`DELETE`) ملغاة تماماً على `request_deliveries`, `request_delivery_files`, `request_messages`, `request_chat_read_states` ومحكومة بدوال `SECURITY DEFINER` ذرية + مشغلات حراسة (`guard_*`) تفحص متغيرات سياق محلية (`app.wp01_rpc_context`, `app.wp02_rpc_context`, `app.wp02_chat_purge_active`).
  - على `provider_favorites`: `UPDATE` و`TRUNCATE` ملغاة وممنوعة بمشغّل `guard_provider_favorites_integrity()`؛ ويقتصر `SELECT`/`INSERT`/`DELETE` على `user_id = (select auth.uid()) AND public.is_account_active((select auth.uid()))`، مع تحقق `INSERT` من أن مقدم الخدمة منشور وحسابه نشط عبر `app_private.is_account_active(pp.user_id)` (الدالة المعتمدة منذ الهجرة `037` لمنع تعداد حالة التعليق) وليس حساب المستخدم نفسه (`pp.user_id <> auth.uid()`).
- **سلامة `search_path` و`auth.uid()`:**
  - كافة دوال `SECURITY DEFINER` في `049` و`050` و`051` و`052` تضع `SET search_path = public, pg_catalog` صراحةً وتشتق الهوية حصراً من `auth.uid()` دون قبول `user_id` أو `sender_id` من العميل.
  - أُغلقت فجوة `search_path` في `get_request_counterpart_profile` (`AUDIT-01`) وفي `is_open_order_chat_status` (`AUDIT-07`).
- **ترتيب الأقفال (`FOR UPDATE` Lock Ordering):**
  - جميع دوال WP-01 وWP-02 (`propose_request_financial_agreement`, `approve_request_financial_agreement`, `review_payment_receipt_atomic`, `start_service_request_execution`, `submit_request_delivery`, `request_delivery_revision`, `confirm_request_delivery_and_complete`, `admin_force_cancel_service_request`, `send_order_chat_message`) تلتزم بقفل الصف الأب `public.service_requests ... FOR UPDATE` **أولاً** قبل أي صف تابع (`payment_receipts`, `request_deliveries`, `request_messages`)، ما يمنع سباقات الكتابة المتزامنة مع الإغلاق وحالات Deadlock.
- **الاتساق المرجعي والامتثال للأعمدة الحساسة:**
  - `request_deliveries` و`request_delivery_files` تستخدم `ON DELETE RESTRICT` على الطلب ومقدم الخدمة والمُرسل لمنع ضياع سجل التسليم.
  - `request_messages` و`request_chat_read_states` و`provider_favorites` تستخدم `ON DELETE CASCADE` بشكل نظيف.
  - `protect_service_request_columns()` يمنع العملاء من إدراج اتفاق مالي معتمد أو `completed_at` عند `INSERT`، ويقفل الأعمدة الأساسية والاتفاق المعتمد والطلبات المكتملة بشكل نهائي.

---

## 5. نتائج تدقيق البوابات المالية والمدفوعات (Financial & Payment Gate Audit)

تم تدقيق كل من المحرك القاعدي (`public.compute_request_payment_gate`) والمحرك المطابق له في TypeScript (`evaluateRequestPaymentGate` بحساب Integer Minor Units لمنع أخطاء الفاصلة العائمة مثل `0.1 + 0.2`)، وثبت ما يلي:

- **الحالات الحدية المالية المختبرة بنجاح (وحدياً وهيكلياً):**
  1. **السعر المفقود (`agreed_amount = NULL`):** يُعامل بوضع **إخفاق مغلق (Fail-Closed)** — لا يُعتبر خدمة مجانية أبداً (`canStartExecution = false`, `canCompleteOrder = false`).
  2. **السعر `0` أو السالب:** مرفوض للنماذج المدفوعة (`upfront_full`, `partial_deposit`, `upon_completion`) في Zod وRPC وقيد `chk_service_requests_agreed_amount`؛ ولا يُسمح بـ `0` إلا مع `payment_timing = 'free_service'` و`agreement_is_free = true` وموافقة صريحة من العميل.
  3. **اختلاف العملة:** الإيصال المؤكد بعملة مخالفة لـ `agreed_currency` (مثلاً `YER` لاتفاق `USD`) **لا يُحتسب نهائياً** ضمن `confirmed_amount` ويُفصح عنه عبر `mismatched_currency_confirmed_count`.
  4. **الإيصال المعلق (`pending_review`) أو المرفوض (`rejected`) أو التابع لطلب آخر (`request_id` مختلف):** مستبعد كلياً من `confirmed_amount`؛ ولا يفتح الإيصال المعلق باب بدء التنفيذ ولا إكمال الطلب.
  5. **العربون (`partial_deposit`):** يجب أن يكون `0 < upfront_required_amount < agreed_amount` (عدا ذلك يغلق البوابة بـ `invalid_deposit_configuration`). تأكيد العربون يفتح `start_service_request_execution` فقط، ويظل `confirm_request_delivery_and_complete` مقفلاً حتى تأكيد كامل الرصيد المتبقي.
  6. **قفل الاتفاق المالي:** بمجرد موافقة العميل (`agreement_status = 'approved'`) أو تأكيد أول إيصال، يُمنع تعديل الاتفاق على مستوى RPC ومشغّل `protect_service_request_columns()`.
  7. **منع تكرار مرجع الحوالة وتزوير المسار:** فهرس جزئي فريد `idx_payment_receipts_unique_active_transfer_ref` يمنع إعادة استخدام نفس المرجع النشط/المؤكد على نفس مقدم الخدمة والقناة والعملة، ومشغّل `AUDIT-04` يمنع تزوير `receipt_storage_path` أو حذف الإيصالات.
- **إخلاء مسؤولية تشغيلي وأمني صريح:**
  > تأكيد إيصال التحويل المحلي في منصة «دليلك» يوثّق **إقرار ومراجعة مقدم الخدمة المعين** باستلامه الحوالة المحلية، **وليس تحققاً بنكياً آلياً مستقلاً** لعدم وجود ربط API مع البنوك أو شركات الصرافة اليمنية.

---

## 6. نتائج تدقيق التسليم والمراجعات وأمان الملفات (Delivery, Revision & Storage Security)

- **استقلالية الإصدارات وعدم الكتابة فوقها:** كل تسليم ينشئ صفاً غير قابل للتعديل في `request_deliveries` برقم إصدار تصاعدي (`UNIQUE (request_id, version_number)`). عند طلب تعديل (`delivered -> revision_requested`) يُحفظ سبب التعديل ويستأنف مقدم الخدمة العمل (`revision_requested -> in_progress`) ثم يسلم `v2` دون المساس بـ `v1`.
- **تحصين `AUDIT-03`:**
  - `submit_request_delivery` تتحقق الآن فعلياً من وجود الكائن داخل حاوية `request-deliveries` الخاصة، وتقرأ `o.metadata->>'size'` و`o.metadata->>'mimetype'` للتحقق من عدم كون الملف فارغاً/ناقصاً (`0 byte`) ومنع تزوير حجم الملف لتجاوز حصة `25 MB` لكل طلب، ومنع تكرار `storage_path`.
  - سياسة Storage `INSERT` مقصورة على مقدم الخدمة المعين عندما تكون الحالة `in_progress` والاتفاق `approved`.
  - سياسة Storage `DELETE` تمنع حذف أي ملف مثبّت في `request_delivery_files` حتى من المدراء، وتقصر الحذف على تنظيف الملفات المؤقتة اليتيمة غير المثبّتة.
- **فحص المحتوى والروابط والتنزيل:**
  - فحص خادمي للـ Magic Bytes في `file-security.ts` (مع كشف ترويسات `MZ`/`ELF`/`Mach-O`/`#!` وحقن HTML/SVG/PHP داخل `.txt`)، وحظر الامتدادات الخطرة والمزدوجة (`invoice.pdf.exe`, `payload.svg`, `shell.html`).
  - الروابط الخارجية محصورة بـ `https://` عام مع حظر `javascript:`, `data:`, `http:`, `localhost`, وعناوين RFC1918/IPv6/Metadata `169.254.169.254`.
  - روابط المعاينة موقّعة قصيرة العمر (`300` ثانية) مع إعادة التحقق الخادمي وصيغة UUID (`AUDIT-07`)، وفرض `Content-Disposition: attachment` (`{ download }`) للملفات غير القابلة للمعاينة الآمنة (`.zip`, `.txt`, `.docx`, `.xlsx`, `.pptx`).
  - تنظيف مضمون للملفات اليتيمة عند فشل الـ RPC (`safeRemoveStoragePaths`).
- **ملاحظة قصور أمني وتقني صريحة (مُفصح عنها بوضوح):**
  - لا يتضمن الخادم حالياً **محرك فحص فيروسات/برمجيات خبيثة (Antivirus / Malware Scanner مثل ClamAV أو خدمة سحابية)** لفحص محتوى أرشيفات `.zip` أو مستندات Office المرفوعة.
  - على **Vercel Serverless Functions** يفرض مزود الاستضافة حداً أقصى لحجم جسم طلب HTTP يبلغ **`4.5 MB`** (بينما `next.config.ts` مضبوط الآن على `"26mb"` لبيئات Node/الحاويات). في بيئة الإنتاج على Vercel يجب التخطيط المستقبلي لنقل رفع ملفات التسليم التي تتجاوز `4 MB` إلى Direct-to-Storage Signed Upload URLs.

---

## 7. نتائج تدقيق الدردشة المؤقتة الفورية والحذف الفعلي (Ephemeral Chat, Realtime & Hard-Delete)

- **الارتباط الصارم بدورة الطلب:** الدردشة متاحة تلقائياً للطلبات غير النهائية الخمسة (`pending`, `accepted`, `in_progress`, `delivered`, `revision_requested`) دون إنشاء جدول محادثات إضافي (ما يدعم الطلبات المفتوحة السابقة تلقائياً فور الترحيل).
- **الخصوصية المطلقة وعدم التجاوز الإداري:**
  - `is_active_request_chat_participant(request_id)` يسمح حصراً بالعميل ومقدم الخدمة المعينين ذوي الحساب النشط (`is_account_active`).
  - لا يملك `support_admin` ولا `admin` ولا `super_admin` أي صلاحية قراءة شاملة على `request_messages` أو `request_chat_read_states`؛ وخلو كامل مجلدي `src/features/admin/` و`src/features/ai/` من أي استعلام عنهما مؤكد باختبار وحدة آلي.
- **الحذف النهائي الفعلي (Real Hard Delete) عبر المسارات الخمسة:**
  - مشغّل `trg_service_requests_purge_ephemeral_chat` (`AFTER UPDATE OF status ON public.service_requests`) ينفّذ `DELETE FROM public.request_chat_read_states` و`DELETE FROM public.request_messages` داخل **نفس معاملة SQL** عند انتقال الطلب إلى `completed` أو `rejected` أو `cancelled` (إلغاء العميل، رفض مقدم الخدمة، الإلغاء التلقائي `cancel_expired_pending_service_requests`، أو الإلغاء الإداري القسري `admin_force_cancel_service_request`).
  - يمتنع المشغّل عن لمس جدول الطلبات، التسليمات، الإيصالات، سجل الحالات، أو التقييمات.
  - سباق الإرسال المتزامن مع الإغلاق مغلق بقفل `service_requests FOR UPDATE` في `send_order_chat_message`.
- **الخصوصية في Realtime والإشعارات والواجهة:**
  - الإبقاء على `REPLICA IDENTITY DEFAULT` يضمن عدم بث `body` داخل أحداث WAL `DELETE`.
  - الإشعارات (`order_message_for_customer`, `order_message_for_provider`) مدمجة (Coalesced) ولا تحتوي أبداً على نص الرسالة.
  - الواجهة تمنع XSS (`segmentChatMessageText` بدون `dangerouslySetInnerHTML`) ولا تخزن الرسائل في `localStorage`/`sessionStorage` وتصفّر حالة الذاكرة (`wipeInMemoryChatState`) فور الإغلاق.
- **الشفافية الهندسية حول التخزين والنسخ الاحتياطية:**
  - يقوم SQL `DELETE` بحذف الصفوف فوراً من الجداول والاستعلامات، بينما استرداد المساحة الفيزيائية وإعادة استخدام صفحات القرص في PostgreSQL يخضع لعملية **`Autovacuum` / `VACUUM`** الدورية.
  - كما أن النسخ الاحتياطية الدورية (Point-in-Time Recovery / Automated Backups) على مزود قاعدة البيانات قد تحتفظ بلقطات سابقة حتى انتهاء مدة الاحتفاظ (Retention Window)، وقد تم توثيق ذلك للمستخدمين داخل تنبيه الدردشة.

---

## 8. نتائج تدقيق مفضلة مقدمي الخدمات (Provider Favorites Audit)

- **الجدول والبساطة المعمارية:** جدول `public.provider_favorites (user_id, provider_id, created_at)` بمفتاح مركب، `ON DELETE CASCADE`، فهرسين محكمين (`idx_provider_favorites_user_created`, `idx_provider_favorites_provider_id`)، وصفر تكرار لبيانات مقدم الخدمة.
- **حماية الصلاحيات والخصوصية:**
  - منع تام للزوار (`anon`) والموقوفين (`is_account_active`) و`UPDATE` وتفضيل النفس (`pp.user_id <> auth.uid()`) وتفضيل مقدم خدمة غير منشور أو موقوف.
  - عدم وجود أي تجاوز قراءة للمدراء وعدم وجود أي مشغّل إشعار لمقدم الخدمة.
  - `addProviderFavoriteAction` و`removeProviderFavoriteAction` صريحان وIdempotent عبر عميل الجلسة بـ RLS (بلا `service_role`) مع Rate Limit موزع.
- **عزل الـ Cache والتعامل مع مقدم الخدمة غير المتاح:**
  - `getFavoriteProviderIds` يعمل بدفعة واحدة (`IN (...)`) خارج `unstable_cache` (صفر استعلامات للزوار، صفر N+1).
  - `getUserProviderFavorites` يجلب بطاقات مقدمي الخدمات عبر `createSupabasePublicClient()` (بصلاحيات `anon` العامة) حتى لا تتسرب أي بيانات خاصة لمقدم خدمة تم إلغاء نشره أو تعليقه، ويعرضه كبطاقة `unavailable` محايدة قابلة للإزالة.
  - التحقق الآلي يؤكد عدم وضع زر المفضلة على بطاقات الخدمات الفردية (`ServiceCard`) والتزامه بمقدمي الخدمات فقط.

---

## 9. نتائج تدقيق التكامل بين الحزم (Cross-Feature Integration Audit)

| نقطة التكامل | النتيجة | الملاحظات والإصلاحات |
| :--- | :--- | :--- |
| **WP-01 ↔ الهجرة `031` (تواصل الطرفين)** | **تم كشف عيب وإصلاحه (`AUDIT-01`)** | أُعيدت مزامنة `get_request_counterpart_profile` لتشمل `delivered` و`revision_requested` تطابقاً مع `RequestContactSummary`. |
| **WP-01 ↔ لوحة الإدارة (`041` و`042` و`047`)** | **تم كشف عيبين وإصلاحهما (`AUDIT-02`, `AUDIT-06`)** | أُعيدت مزامنة عدادات وحارس حذف الخدمات (`admin_list_services`, `admin_get_service_detail`, `admin_delete_service`) واستعادة `providers:read` في `provider_payment_methods_select_authorized`. |
| **WP-01 ↔ WP-02 (الأقفال وحذف الدردشة)** | **متكامل وسليم** | تطابق ترتيب القفل (`service_requests FOR UPDATE` أولاً) ومنع تسرب الدردشة إلى لوحة الإدارة مع ظهور تحذيرات الحذف في كافة مربعات الإغلاق. |
| **WP-01 ↔ WP-02 ↔ WP-03 (الحفاظ على البيانات)** | **متكامل وسليم** | إغلاق الطلب وحذف الدردشة لا يؤثران على `provider_favorites` ولا على `request_deliveries` ولا على `payment_receipts` ولا على `reviews`. |
| **WP-01 ↔ التقييمات (`027` `check_review_eligibility`)** | **متكامل وسليم** | `check_review_eligibility` يفرض `v_req.status = 'completed'` و`UNIQUE (service_request_id)` ومنع تقييم النفس، فيمنع التقييم في `delivered` و`revision_requested` ويمنع التكرار. |
| **WP-01/02/03 ↔ المساعد الذكي (`src/features/ai/`)** | **معزول وسليم** | صفر وصول للذكاء الاصطناعي إلى `request_messages` أو `provider_favorites` أو `request_deliveries` أو `payment_receipts`. |
| **WP-01/02/03 ↔ الإلغاء التلقائي Cron (`036`)** | **متكامل وسليم** | `cancel_expired_pending_service_requests` محصور بـ `status = 'pending'` فقط ويطلق مشغّل حذف الدردشة الذري عند الإلغاء. |

---

## 10. مصفوفة التحقق متعددة الهويات — 9 هويات (Multi-Identity Test Matrix)

> **تمييز التحقق الصريح:** تم التحقق من السياسات والقواعد لـ **9 هويات** على مستوى الشيفرة ومخططات SQL واختبارات الوحدة (`279/279`) واختبارات المتصفح للزائر (`Playwright`)، كما أُعد سكربت التحقق المتكامل للتسع هويات في معاملة واحدة تنتهي بـ `ROLLBACK`: [`scripts/verify-wp04-integrated-db-audit.sql`](scripts/verify-wp04-integrated-db-audit.sql). **التنفيذ الحي على PostgreSQL لا يزال `PENDING STAGING`**.

| # | الهوية | WP-01 (الطلبات، الدفع، التسليم) | WP-02 (الدردشة المؤقتة) | WP-03 (المفضلة) | حالة التحقق |
| :-: | :--- | :--- | :--- | :--- | :--- |
| 1 | **زائر (`anon`)** | مرفوض بالكامل (`REVOKE ALL`) + تحويل `/login` | مرفوض بالكامل (`REVOKE ALL`) | مرفوض بالكامل (`REVOKE ALL`) + تحويل آمن `/login?reason=favorite_provider` | **مؤكد (SQL + Unit + Playwright حي)** |
| 2 | **العميل صاحب الطلب** | ينشئ الطلب، يعتمد الاتفاق، يرفع الإيصالات، يطلب التعديل، يؤكد الاستلام والإكمال بعد السداد الكامل، ويقيّم مرة واحدة فقط | يقرأ ويرسل ويحدّث مؤشر قراءته أثناء الحالات المفتوحة فقط؛ يُمنع بعد الإغلاق | يضيف/يزيل/يستعرض مفضلته الخاصة فقط | **مؤكد (SQL + Unit)** / **Pending Staging DB** |
| 3 | **مقدم الخدمة المعين** | يقبل/يرفض، يقترح الاتفاق (قبل القفل)، يؤكد/يرفض الإيصالات، يبدأ التنفيذ بعد البوابة، يسلّم v1/v2؛ ممنوع من إكمال الطلب مباشرةً | يقرأ ويرسل ويحدّث مؤشر قراءته أثناء الحالات المفتوحة فقط؛ يُمنع بعد الإغلاق | يحفظ مقدمي خدمة آخرين؛ ممنوع من تفضيل نفسه؛ لا يرى من فضّله | **مؤكد (SQL + Unit)** / **Pending Staging DB** |
| 4 | **عميل ثانٍ (مهاجم IDOR)** | يرى `0` صفوف من طلبات/إيصالات/تسليمات العميل 1 | يرى `0` رسائل ويُرفض `FORBIDDEN` عند الإرسال | يرى `0` صفوف من مفضلة العميل 1 ويُرفض التعديل عليها | **مؤكد (SQL + Unit)** / **Pending Staging DB** |
| 5 | **مقدم خدمة ثانٍ (مهاجم IDOR)** | يرى `0` صفوف ويُرفض عند اقتراح اتفاق أو تأكيد إيصال أو تسليم | يرى `0` رسائل ويُرفض `FORBIDDEN` | يرى مفضلته الخاصة فقط ولا يرى مفضلة غيره | **مؤكد (SQL + Unit)** / **Pending Staging DB** |
| 6 | **حساب موقوف (`suspended`)** | يُطرد Fail-Closed في Middleware وممنوع من كافة تعديلات الطلب/الدفع/التسليم | ممنوع قراءةً وكتابةً (`is_account_active` + `ACCOUNT_SUSPENDED`) | ممنوع قراءةً وكتابةً في RLS وServer Actions | **مؤكد (SQL + Unit)** / **Pending Staging DB** |
| 7 | **`support_admin`** | قراءة حسب الصلاحية فقط (`requests:read`, `payments:read`, `providers:read` بعد `AUDIT-06`)؛ ممنوع من الإكمال أو تأكيد الإيصالات أو الإلغاء القسري بدون `requests:manage` | **`0` رسائل** (لا يوجد أي تجاوز إداري للدردشة الخاصة) | **`0` صفوف** لمفضلة الآخرين (لا يوجد تجاوز إداري) | **مؤكد (SQL + Unit)** / **Pending Staging DB** |
| 8 | **`admin`** | قراءة الطلبات/التسليمات + إلغاء قسري (`requests:manage`) مع سبب وتدقيق؛ ممنوع من إكمال الطلب أو تأكيد الدفع | **`0` رسائل** (الإلغاء القسري يحذفها ذرياً دون قراءتها) | **`0` صفوف** لمفضلة الآخرين | **مؤكد (SQL + Unit)** / **Pending Staging DB** |
| 9 | **`super_admin`** | كامل الصلاحيات التشغيلية والإدارية مع استمرار منع إكمال الطلب أو تأكيد الإيصالات أو حذف السجلات المالية/ملفات التسليم المثبّتة (`AUDIT-03`, `AUDIT-04`) | **`0` رسائل** (خصوصية مطلقة حتى ضد `super_admin`) | **`0` صفوف** لمفضلة الآخرين | **مؤكد (SQL + Unit)** / **Pending Staging DB** |

---

## 11. نتائج الاختبار التكاملي الشامل (End-to-End Integrated Flow — 27 Steps)

- أُنشئ ملف الاختبار التكاملي الكامل [`tests/e2e/wp04-integrated-journey.spec.ts`](tests/e2e/wp04-integrated-journey.spec.ts) مقسوماً بشفافية إلى:
  1. **اختبارات نشطة للقراءة فقط (نفّذت حياً على المتصفح مع `E2E_ALLOW_WRITES=0`):**
     - مصفوفة الاستجابة والـ RTL/LTR ومنع التجاوز الأفقي على المقاسات الستة (`320px`, `375px`, `390px`, `768px`, `1024px`, `1440px`) لـ 6 مسارات عربية وإنجليزية.
     - مصفوفة حماية الزائر لـ 8 مسارات محمية عبر WP-01/WP-02/WP-03 (`/customer/requests`, `/provider/requests`, `/customer/favorites`, `/admin/requests` في `ar` و`en`).
  2. **الرحلة المتكاملة من 27 خطوة (Staging Opt-In):**
     - مُبرمجة في `tests/e2e/wp04-integrated-journey.spec.ts` ومحمية بـ `requireCredentials("customer")` + `requireCredentials("provider")` + `requireWriteAccess()`.
     - **حالتها في هذه الجلسة:** **`SKIPPED`** عمداً لحماية قاعدة الإنتاج (`E2E_ALLOW_WRITES=0`)؛ ولا تُحتسب `PASSED` تحت أي ظرف.

---

## 12. نتائج اختبار التجاوب والجوال وإمكانية الوصول (Responsive, Mobile & Accessibility)

- **المقاسات المختبرة حياً على `desktop-chromium` و`mobile-chromium`:**
  - `320×568` (جوال صغير) | `375×812` | `390×844` | `768×1024` (جهاز لوحي) | `1024×768` | `1440×900` (سطح مكتب).
- **الخلل الحقيقي المكتشف والمُصلح (`AUDIT-08`):**
  - في التشغيل الأول للوحة التجاوب، فشل مقاس `320×568` على `/ar/providers` و`/en/providers` بسبب تجاوز أفقي فعلي بمقدار **`11px`** (`scrollWidth = 331`, `innerWidth = 320`) ناتج عن دفع بطاقة `ProviderCard` حدود الشبكة بعد إضافة `ProviderFavoriteButton`.
  - **الإصلاح:** إضافة `min-w-0` إلى `StaggerItem` في `public-providers-directory.tsx` و`featured-providers.tsx`، وإضافة `w-full min-w-0` وتقليص المسافات البينية (`p-3`, `gap-2.5`) وتفعيل التفاف الشارات والفوتر (`flex-wrap`, `max-w-full`, `truncate`) في `provider-card.tsx`.
  - **التحقق بعد الإصلاح:** اجتازت جميع المقاسات الستة (`320px` إلى `1440px`) فحص `scrollWidth <= innerWidth + 1` بصفر تجاوز أفقي في العربية (`dir="rtl"`) والإنجليزية (`dir="ltr"`)، وبصفر انتهاكات CSP، مع تحقق فحص التنقل بلوحة المفاتيح (`Tab`).

---

## 13. نتائج التحقق الأمني والخصوصية (Security & Privacy Verification)

- **ترويسات الأمان وCSP (`src/middleware.ts` + `next.config.ts`):**
  - Nonce CSP ديناميكي لكل طلب (`script-src 'self' 'nonce-...' 'strict-dynamic'`, `object-src 'none'`, `frame-ancestors 'self'`, `base-uri 'self'`, `form-action 'self'`) مع السماح الدقيق بـ `wss://<supabase-host>` / `wss://*.supabase.co` لـ Supabase Realtime.
  - `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `Strict-Transport-Security`, `poweredByHeader: false`.
- **تحديد المعدل (Rate Limiting):**
  - محدد معدل موزع عبر Upstash Redis Lua + Memory Fallback في `sendOrderChatMessageAction` (`6/10s`, `25/60s`, `40/60s` + حاجز SQL `10/10s`) وفي `addProviderFavoriteAction`/`removeProviderFavoriteAction` وفي نقاط AI.
- **تنقيح الخصوصية في Sentry والسجلات (`AUDIT-07`):**
  - تنقيح `signedUrl`, `storage_path`, `delivery_file`, `messageBody`, `chatBody`, `p_body` ومسارات `/storage/v1/object/sign/(payment-receipts|request-deliveries)/...` إضافةً إلى JWT وBearer ورسائل البريد ومفاتيح API، ومؤكد باختبار وحدة مخصص.
- **فحص الأسرار (Secret Scan):**
  - فحص `git grep --untracked` لمفاتيح `sk-or-v1-*` و`sbp_*` و`sb_secret_*` و`git ls-files .env*`: **صفر تسريبات حقيقية** (النتائج الوحيدة هي أنماط التنقيح والاختبارات الوهمية في `src/lib/ai/security.ts`, `error-logger.ts`, `tests/`؛ وملفات `.env*` غير متتبَّعة في Git).
- **فحص الاعتمادات (`npm audit --omit=dev`):**
  - النتيجة المقاسة فعلياً: **`0` critical | `2` high (`postcss`, `zod@3.25.76`) | `1` moderate (`next@15.5.29` عبر `postcss`) | الإجمالي `3`**.
  - جميعها سابقة لـ WP-01/WP-02/WP-03 وتتطلب ترقيات كبرى (`next@16.5.0`, `zod@4.6.7`) خارج نطاق التدقيق الآمن الحالي.

---

## 14. نتائج منع الانحدار للميزات القائمة (Regression Audit Results)

- **الاختبارات الوحدية الكاملة (`npm run test:unit`):** **279 / 279 ناجح عبر 73 مجموعة** (`0` فشل، `0` متخطى) وتشمل كافة اختبارات RBAC والإدارة والمدفوعات والتقييمات والإلغاء التلقائي والذكاء الاصطناعي وWP-01 وWP-02 وWP-03 وWP-04.
- **اختبارات Playwright للانحدار (وضع قراءة فقط `E2E_ALLOW_WRITES=0`):**
  - التشغيل الموسّع عبر 13 ملف spec (`220` حالة في `task-1465` قبل إصلاح `320px`): **`170` ناجح، `48` متخطى (اختبارات الكتابة/المصادقة)، `2` فاشل** (أحدهما خلل `320px` الذي تم إصلاحه في `AUDIT-08`، والثاني اختبار `ai-assistant.spec.ts` العشوائي على الجوال).
  - التشغيل التحققي بعد إصلاح `320px` (`wp04-integrated-journey.spec.ts` + `favorites.spec.ts`): **`38` ناجح، `4` متخطى (اختبارات الكتابة على Staging)، `0` فاشل** عند `waitUntil: "load"`.
  - **ملاحظة شفافة حول `tests/e2e/ai-assistant.spec.ts` (الذكاء الاصطناعي `v3.0.0`):**
    - اجتازت كافة اختبارات أمان AI و401 وحظر Prompt Injection و`X-RateLimit` و`/ar/assistant` و`/en/assistant`، كما اجتاز السيناريو الحي الكامل `Scenarios 1, 2, 4, 5 & 6` على `desktop-chromium` ضد OpenRouter وSupabase الحقيقيين (`51.7s`).
    - عند تكرار تشغيل الاختبارين الحيين متتاليين من نفس عنوان `localhost` خلال أقل من 60 ثانية، تسببت طبيعة الصياغة غير الحتمية لنموذج OpenRouter في تفاوت كلمة مفتاحية واحدة (`"Supabase"`) وتفعيل محدد المعدل المحلي (429) في اختبار الشات بوت العائم اللاحق — وهو سلوك متوقع غير ناتج عن WP-01/WP-02/WP-03 ولم يتم تعديل كود الذكاء الاصطناعي حفاظاً على النطاق.

---

## 15. نتائج تدقيق الأداء والاستعلامات واستدامة الموارد (Performance & Sustainability)

- **أحجام حزم الإنتاج المقاسة فعلياً من `next build` النظيف (`Next.js 15.5.29`):**
  - **First Load JS shared by all:** `103 kB`
  - **Edge Middleware:** `195 kB`
  - **`/[locale]/customer/favorites` (WP-03):** `9.03 kB` خاص بالصفحة (`205 kB` إجمالي First Load JS — SSG مع ديناميكية الجلسة).
  - **`/[locale]/providers` (مع WP-03):** `7.51 kB` (`274 kB` First Load JS).
  - **`/[locale]/customer/requests/[id]` و`/[locale]/provider/requests/[id]` (مع WP-01 + WP-02):** `189 B` (`322 kB` First Load JS — يضم لوحات الاتفاق والدفع والتسليم والدردشة الفورية).
- **الاستعلامات والفهارس (صفر N+1):**
  - مفضلة مقدمي الخدمات تستخدم استعلاماً مجمّعاً واحداً لصفحة العرض الحالية فقط (`IN (...)`) وصفر استعلامات للزوار.
  - الدردشة تستخدم ترقيم المؤشر (`idx_request_messages_request_cursor`) وعدّاً مجمّعاً لغير المقروء (`get_order_chat_unread_counts`) مع سقف `500` رسالة/طلب وحذف نهائي عند الإغلاق.
  - لم يتم افتراض أو اختلاق أي أرقام زمن استجابة حية (Latency/CWV) أو تكاليف سحابية غير مقاسة؛ واستدامة Supabase Free Plan تتحقق بتخفيض الصفوف عبر الحذف الفعلي للدردشة + حصة `25 MB`/طلب للتسليم + `10 MB`/ملف + الاعتماد على `Autovacuum` لإعادة استخدام الصفحات.

---

## 16. الإصلاحات المطبّقة خلال تدقيق WP-04 (Fixes Applied)

1. **[`supabase/migrations/20261203000052_wp04_audit_hardening_and_status_sync.sql`](supabase/migrations/20261203000052_wp04_audit_hardening_and_status_sync.sql)** — هجرة تراكمية جديدة تعالج `AUDIT-01`, `AUDIT-02`, `AUDIT-03`, `AUDIT-04`, `AUDIT-06`, `AUDIT-07`.
2. **[`src/lib/errors/error-logger.ts`](src/lib/errors/error-logger.ts)** — توسيع تنقيح Sentry والسجلات للروابط الموقّعة ومسارات التخزين الخاصة ومفاتيح رسائل الدردشة (`AUDIT-07`).
3. **[`next.config.ts`](next.config.ts)** — رفع `serverActions.bodySizeLimit` إلى `"26mb"` لمواءمة حصة WP-01 محلياً مع تعليق صريح حول سقف Vercel `4.5 MB` (`AUDIT-05`).
4. **[`src/features/requests/delivery/actions.ts`](src/features/requests/delivery/actions.ts)** و**[`src/features/payments/actions/payment-receipt-actions.ts`](src/features/payments/actions/payment-receipt-actions.ts)** — التحقق الصارم من صيغة UUID قبل الاستعلام، وفرض `{ download: fileRow.file_name }` لملفات التسليم غير القابلة للمعاينة المباشرة (`AUDIT-07`).
5. **[`src/features/providers/components/provider-card.tsx`](src/features/providers/components/provider-card.tsx)** و**[`src/features/providers/components/public-providers-directory.tsx`](src/features/providers/components/public-providers-directory.tsx)** و**[`src/features/home/components/featured-providers.tsx`](src/features/home/components/featured-providers.tsx)** — إصلاح انحدار التجاوز الأفقي على `320px` (`AUDIT-08`).
6. **[`tests/unit/wp04-security-integration-audit.test.ts`](tests/unit/wp04-security-integration-audit.test.ts)** — إضافة `17` اختبار وحدة وانحدار وتدقيق أمني تغطي كافة `AUDIT-01`..`AUDIT-08`.
7. **[`scripts/verify-wp04-integrated-db-audit.sql`](scripts/verify-wp04-integrated-db-audit.sql)** — سكربت SQL موحد للتسع هويات (`BEGIN ... ROLLBACK`).
8. **[`tests/e2e/wp04-integrated-journey.spec.ts`](tests/e2e/wp04-integrated-journey.spec.ts)** — اختبارات التجاوب للمقاسات الستة + مصفوفة عزل الزائر + رحلة الـ 27 خطوة (Staging Opt-In).

---

## 17. المخاطر المتبقية والديون التقنية والقيود المعروفة (Remaining Risks & Limitations)

1. **عدم التنفيذ الحي للهجرات `049`–`052` حتى الآن (أعلى أولوية قبل الإنتاج):** لم تُختبر الهجرات فعلياً على محرك PostgreSQL 17 بسبب غياب بيئة Staging أو Docker/psql محلي وحظر المساس بالإنتاج.
2. **حد حجم جسم الطلب على Vercel Serverless (`4.5 MB`):** رفع ملف تسليم بين `4.5 MB` و`10 MB` عبر Server Action `FormData` على Vercel سيصطدم بـ `413 FUNCTION_PAYLOAD_TOO_LARGE` حتى يتم الانتقال مستقبلاً إلى Signed Upload URLs مباشرة إلى Storage.
3. **غياب محرك فحص الفيروسات (Malware Scanning):** فحص Magic Bytes والامتدادات يوقف الانتحال الصريح والسكربتات لكنه لا يحل محل Antivirus لملفات `.zip`/Office.
4. **تنبيهات `npm audit --omit=dev` السابقة (`3` ثغرات: `next`, `postcss`, `zod`):** تتطلب ترقية SemVer رئيسية (`next@16.5.0`, `zod@4.6.7`) في مهمة صيانة مخصصة.
5. **عدم ربط التحقق البنكي الآلي:** تأكيد إيصال التحويل يعتمد على مراجعة مقدم الخدمة وإقراره، وليس على استعلام بنكي آلي.
6. **تزامن الحذف الفيزيائي مع `VACUUM` ونسخ المزود الاحتياطية:** محكوم بآليات PostgreSQL وSupabase Backup Retention.

---

## 18. خطة النشر الآمن والتراجع (Safe Deployment & Rollback Plan)

### 18.1 خطوات ما قبل النشر (Pre-Deployment Backup & Staging Gate)
1. **نسخة احتياطية كاملة (Full Snapshot / PITR Checkpoint):** أخذ نسخة احتياطية لقاعدة بيانات Supabase الإنتاجية (`ocokitggghbaienhgqgs`) قبل أي ترحيل.
2. **إنشاء/تجهيز بيئة Staging معزولة (Supabase Branch أو مشروع Staging مستقل):**
   - تطبيق الهجرات بالترتيب الصارم أدناه.
   - تشغيل سكربتات التحقق المعزولة الأربعة داخل معاملات `ROLLBACK`:
     1. `scripts/verify-wp01-rls.sql`
     2. `scripts/verify-wp02-chat-rls.sql`
     3. `scripts/verify-wp03-favorites-rls.sql`
     4. `scripts/verify-wp04-integrated-db-audit.sql`
   - تشغيل اختبارات Playwright الكتابية على Staging (`E2E_ALLOW_WRITES=1` مع بيانات حسابات Staging).

### 18.2 ترتيب تطبيق الهجرات الصارم (Strict Migration Order)
تُطبّق الهجرات **قبل** نشر شيفرة Next.js الجديدة (لأن جميع الحقول والجداول الجديدة متوافقة عكسياً مع الكود الحالي):
1. `supabase/migrations/20261203000049_wp01_order_lifecycle_payment_gates_delivery.sql`
2. `supabase/migrations/20261203000050_wp02_ephemeral_order_chat.sql`
3. `supabase/migrations/20261203000051_wp03_provider_favorites.sql`
4. `supabase/migrations/20261203000052_wp04_audit_hardening_and_status_sync.sql`

### 18.3 التوافق قبل/بعد الترقية ومعالجة الطلبات القديمة
- **الطلبات القديمة المكتملة (`completed`) والملغاة (`cancelled`) والمرفوضة (`rejected`):** لا تُعدَّل ولا تُحذف؛ تحافظ على كامل سجلها وإيصالاتها وتقييماتها.
- **الطلبات القديمة المفتوحة (`pending`, `accepted`, `in_progress`):**
  - تدخل تلقائياً في الدردشة المؤقتة (`WP-02`) بمجرد تطبيق `050` دون الحاجة لأي Backfill.
  - للطلبات التي كانت في حالة `in_progress` قبل WP-01 بدون اتفاق معتمد، تسمح `propose_request_financial_agreement` و`approve_request_financial_agreement` بتثبيت الاتفاق المالي عليها بسلاسة قبل التسليم (`submit_request_delivery`).
- **التحقق من إعدادات Supabase Storage وRealtime:**
  - تأكيد وجود الحاوية الخاصة `request-deliveries` (`public = false`, حد `10 MB`) بعد `049`.
  - تأكيد إدراج `public.request_messages` و`public.request_chat_read_states` في نشر `supabase_realtime` مع بقاء `REPLICA IDENTITY DEFAULT`.
  - تأكيد تفعيل متغيرات Vercel: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `AI_API_KEY`, `CRON_SECRET`, واختيارياً `NEXT_PUBLIC_SENTRY_DSN`.

### 18.4 فحص الدخان بعد النشر (Post-Deployment Smoke Testing)
1. زيارة `/ar`, `/en`, `/ar/providers`, `/en/providers` والتحقق من عدم وجود أخطاء في Console/CSP.
2. محاولة الدخول كزائر إلى `/ar/customer/favorites` و`/ar/customer/requests` والتحقق من التحويل الآمن إلى `/ar/login`.
3. بحسابين تجريبيين (عميل + مقدم خدمة): تجربة حفظ وإزالة مفضلة، إنشاء طلب، إرسال رسالة دردشة فورية في `pending`، اقتراح اتفاق واعتماده، التأكد من حظر البدء قبل تأكيد الدفع، التسليم، التأكيد، والتحقق من إغلاق وحذف الدردشة وفتح التقييم.
4. مراجعة Supabase Security & Performance Advisors والتأكد من عدم ظهور أي تحذير جديد على الجداول أو الدوال `049`–`052`.

### 18.5 استراتيجية التراجع الآمن (Forward-Fix vs. Rollback بدون فقدان بيانات)
- **التفضيل الأول — Forward-Fix:** عند اكتشاف أي عيب بسيط في الواجهة أو سياسة، يُنشر إصلاح أمامي (هجرة `053` أو إعادة نشر Vercel للـ Deployment السابق) مع الإبقاء التام على الجداول والبيانات (`request_deliveries`, `provider_favorites`, إلخ) دون تنفيذ `DROP TABLE` أبداً!
- **التراجع التطبيقي (Vercel Instant Rollback):** يمكن الرجوع فوراً إلى الـ Deployment السابق على Vercel، مع مراعاة أن الهجرات `049`–`052` متوافقة عكسياً في القراءة ولا تكسر الطلبات القديمة.
- **تحذير إلزامي غير قابل للاسترجاع:**
  > ⚠️ **رسائل الدردشة المؤقتة التي تم حذفها فعلياً (`DELETE`) عند إغلاق الطلبات (`completed`, `rejected`, `cancelled`) لا يمكن استرجاعها تلقائياً عند التراجع التطبيقي**؛ فالحذف نهائي بالتصميم لحماية الخصوصية.

---

## 19. قائمة التحقق قبل النشر على الإنتاج (Pre-Deployment Verification Checklist)

- [x] `npm run typecheck` — `0` أخطاء
- [x] `npm run lint` — `0` أخطاء و`0` تحذيرات
- [x] `npm run test:unit` — `279 / 279` اختباراً ناجحاً (`73` مجموعة)
- [x] `npm run build` النظيف — ناجح (`95/95` صفحة ثابتة)
- [x] فحص التجاوب للمقاسات الستة (`320px`..`1440px`) في `AR RTL` و`EN LTR` — `0px` تجاوز أفقي بعد إصلاح `AUDIT-08`
- [x] فحص تسريب الأسرار وملفات `.env*` — نظيف (`0` تسريبات)
- [x] مراجعة `npm audit --omit=dev` — موثق (`0` حرج، `3` تنبيهات سابقة خارج نطاق WP-01..03)
- [ ] **تطبيق الهجرات `049 -> 050 -> 051 -> 052` على Staging معزول**
- [ ] **تشغيل `scripts/verify-wp04-integrated-db-audit.sql` (الـ 9 هويات) على Staging بنجاح `ROLLBACK`**
- [ ] **تشغيل `tests/e2e/wp04-integrated-journey.spec.ts` و`favorites.spec.ts` و`payments.spec.ts` و`service-requests.spec.ts` مع `E2E_ALLOW_WRITES=1` على Staging**
- [ ] **موافقة المالك الصريحة ثم النسخ الاحتياطي وتطبيق `049 -> 052` على الإنتاج ونشر Vercel + Smoke Test**

---

## 20. الأوامر المنفذة والنتائج الدقيقة (Commands Executed & Exact Results)

| الأمر | البيئة | النتيجة الدقيقة |
| :--- | :--- | :--- |
| `npm run typecheck` | محلي | **PASS** (`exit 0`, `0` errors) |
| `npm run lint` | محلي | **PASS** (`exit 0`, `0` errors / warnings) |
| `npm run test:unit` | محلي (Node 24) | **PASS** (`279 passed`, `0 failed`, `0 skipped`, `73 suites`, `1.72s`) |
| `Remove-Item .next; npm run build` | محلي (Next.js 15.5.29) | **PASS** (`exit 0`, `95/95` static pages, `103 kB` shared First Load JS, `195 kB` Middleware) |
| `npm audit --omit=dev --json` | محلي | **3 pre-existing advisories** (`0 critical`, `2 high`, `1 moderate`: `next`, `postcss`, `zod`) |
| Secret scan (`git grep --untracked` + `git ls-files .env*`) | محلي | **PASS** (`0` real secret leaks, `.env*` untracked) |
| Playwright 13-suite read-only run (`task-1465`, `E2E_ALLOW_WRITES=0`, قبل إصلاح `320px`) | محلي (`msedge`) | `170 passed`, `48 skipped`, `2 failed` (`320px` overflow → أُصلح في `AUDIT-08`، + اختبار AI الحي العشوائي على mobile) |
| Playwright verification (`task-1518` & post-fix verification, `wp04-integrated-journey.spec.ts` + `favorites.spec.ts`, `E2E_ALLOW_WRITES=0`) | محلي (`msedge`) | **PASS** على جميع المقاسات الستة (`320px`..`1440px`) وعزل الزائر والمفضلة (`38 passed`, `4 skipped` Staging opt-in, `0 failed`) |
| `scripts/verify-wp04-integrated-db-audit.sql` | PostgreSQL Live | **NOT RUN (Pending Staging DB)** — لم تُمس قاعدة الإنتاج الحية |

---

## 21. القرار النهائي (Final Go / No-Go Verdict)

### **الحكم النهائي المعتمد: `PARTIAL PASS`**

| المرحلة / البيئة | الحالة | التبرير الدقيق |
| :--- | :---: | :--- |
| **1. التحقق المحلي (Code, Types, Lint, 279 Unit Tests, Clean Build, Responsive 320–1440px, Static SQL/Security Audit)** | **PASS** | جميع الفحوص الساكنة والوحدية والبناء النظيف وفحص التجاوب للـ 6 مقاسات اجتازت بنجاح بعد إغلاق جميع العيوب المكتشفة (`AUDIT-01`..`AUDIT-08`). |
| **2. الجاهزية للنشر على بيئة Staging المعزولة (Staging Readiness)** | **GO FOR STAGING** | حزم العمل `WP-01` + `WP-02` + `WP-03` + `WP-04` وهجراتها `049`–`052` وسكربت الـ 9 هويات واختبارات الـ 27 خطوة جاهزة بالكامل للتنفيذ والاختبار الحي على Staging. |
| **3. النشر المباشر على الإنتاج (Production Go-Live)** | **NO-GO UNTIL STAGING DB + E2E VERIFIED** | يُمنع الترويج المباشر للإنتاج قبل تشغيل الهجرات `049`–`052` وتنفيذ [`scripts/verify-wp04-integrated-db-audit.sql`](scripts/verify-wp04-integrated-db-audit.sql) واختبارات الكتابة (`E2E_ALLOW_WRITES=1`) على بيئة Staging معزولة وأخذ نسخة احتياطية كاملة وموافقة المالك الصريحة. |
