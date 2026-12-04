# دليل التنفيذ والتدقيق الهندسي — WP04
## نظام مهل المعاملات ومؤقتات المراحل والتذكيرات التلقائية (دليلك — Dalilak)

**تاريخ الإعداد:** 2026-12-04  
**الحزمة:** WP04 — Transaction Deadlines, Stage Timers & Automated Reminders  
**النطاق:** قاعدة البيانات (ترحيل إضافي `056`)، محرك المهل الخادمي، سياسة الإعدادات الإدارية، تمديد المهل بموافقة الطرف الآخر، التكامل مع النزاعات، المعالجة المجدولة `Cron`، وواجهة العدّ التنازلي المتزامنة مع الخادم.

---

## 1. ملخص تنفيذي وحالة التحقق

تم بناء نظام مهل ومؤقتات مراحل معتمد كلياً على الخادم (`Server-Authoritative`) لطلبات الخدمات في منصة **دليلك** مع الحفاظ الكامل على جميع بوابات الأمان والدفع والتسليم والنزاعات المطبّقة في الحزم السابقة (WP01–WP03).

- **النتيجة الإجمالية (الحالة الحالية):** **نجاح جزئي (PARTIAL PASS — جاهز للنشر بعد تطبيق الترحيل 056 والتحقق من المجدول في الإنتاج)**
- **سبب التصنيف الصادق:** تم التحقق بنجاح من البناء الكامل (`typecheck`، `lint`، `334` اختبار وحدة، `next build`، واختبارات Playwright للقراءة فقط)، إلا أن **الترحيل الإضافي `056`** لم يُطبّق بعد على قاعدة بيانات الإنتاج (`Supabase`) ولم يتم اختبار تنفيذ مجدول **Vercel Cron** الفعلي في بيئة الإنتاج بعد (لا ندّعي التحقق من المجدول الإنتاجي دون دليل حي).

---

## 2. سياسات المهل ومراحل دورة المعاملة

لا يفرض النظام مهلة موحّدة عشوائية على جميع أنواع الخدمات؛ بل يربط كل مرحلة بمصدرها الزمني الصحيح:

| المرحلة (`current_stage_type`) | متى تبدأ المهلة؟ | مصدر المدة | هل تقبل التمديد؟ | من يطلب التمديد؟ |
| :--- | :--- | :--- | :---: | :--- |
| `provider_response` | فور إنشاء طلب جديد بحالة `pending` | إعداد الإلغاء التلقائي الحالي (`request_auto_cancel_days`) + تذكير مبكر وفق `response_reminder_hours` | لا | — |
| `customer_payment` | بعد قبول الطلب وموافقة العميل على الاتفاق المالي (عندما تكون هناك دفعة مطلوبة) | `payment_window_hours` (افتراضي: 48 ساعة) | نعم | العميل (بموافقة المزوّد) |
| `provider_payment_review` | فور رفع العميل لإيصال تحويل بحالة `pending_review` | `payment_review_target_hours` (افتراضي: 24 ساعة) | لا | — |
| `service_execution` | **فقط** عند دخول الطلب بشكل مشروع إلى `in_progress` بعد استيفاء بوابة الدفع والاتفاق | `agreed_execution_duration_hours` (المدة المتفق عليها صراحةً بين الطرفين؛ وإن لم تُحدّد فلا تُفرض مهلة مصطنعة) | نعم | المزوّد (بموافقة العميل) |
| `delivery_review` | فور إرسال المزوّد لطلب إتمام الخدمة مع أدلة تسليم صالحة (`delivered`) | `delivery_review_window_hours` (افتراضي: 72 ساعة) | نعم | العميل (بموافقة المزوّد) |
| `revision_delivery` | فور تقديم العميل لطلب تعديل موثّق (`revision_requested`) | `revision_delivery_window_hours` (افتراضي: 48 ساعة) | نعم | المزوّد (بموافقة العميل) |
| هدف المعالجة الإدارية للنزاعات (`admin_handling_deadline_at`) | فور فتح نزاع في `request_disputes` | `dispute_handling_target_hours` (افتراضي: 48 ساعة) | لا يتوقف أثناء النزاع | الإدارة فقط |

### الضمانات الحتمية عند انتهاء المهلة
1. **عدم الإتمام التلقائي مطلقاً:** لا يقوم النظام ولا وظيفة `Cron` أبداً بتحويل أي طلب إلى `completed` لمجرد انقضاء الوقت.
2. **عدم مصادرة الأموال أو فرض عقوبات آلية:** انتهاء المهلة في الطلبات النشطة المدفوعة يسجّل حالة التأخر (`deadline_overdue_at`) ويُخطر الطرفين بخيارات التمديد أو التعديل أو النزاع دون أي حسم مالي أو عقوبة آلية.
3. **الحفاظ على الإلغاء التلقائي للطلبات المعلّقة فقط:** تظل وظيفة `/api/cron/cancel-expired-requests` مقتصرة على الطلبات `pending` غير المقبولة وفق السياسة المعتمدة.

---

## 3. المعمارية وتدفق المؤقتات والنزاعات

```mermaid
flowchart TD
    A["تغيير مرحلة الطلب عبر RPC معتمد"] --> B["حارس الأعمدة trg_protect_service_request_columns"]
    B --> C["مشغّل المهل trg_z_sync_service_request_stage_deadline"]
    C --> D{"هل يوجد نزاع نشط؟"}
    D -- "نعم" --> E["إيقاف مهلة الأطراف وحفظ الثواني المتبقية"]
    D -- "لا" --> F["تثبيت stage_deadline_at بتوقيت UTC وإصدار السياسة"]
    E --> G["هدف المعالجة الإدارية في request_disputes يستمر دون توقف"]
    F --> H["معالج Cron المجدول (مفهرس ومحدود الدفعات)"]
    H --> I["تذكيرات قبل الانتهاء (ممنوعة التكرار)"]
    H --> J["وسم التأخر وإشعار الطرفين دون إتمام تلقائي"]
```

---

## 4. تصميم قاعدة البيانات والأمن (الترحيل الإضافي `056`)

الملف: [20261204000056_wp04_transaction_deadlines_timers_reminders.sql](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/supabase/migrations/20261204000056_wp04_transaction_deadlines_timers_reminders.sql)  
*(ترحيل إضافي صرف؛ لم يتم تعديل أي من الترحيلات التاريخية `001`–`055`)*

### الجداول والأعمدة المضافة
1. **أعمدة المهل في `public.service_requests` (توقيت UTC خادمي دائماً):**
   - `agreed_execution_duration_hours` (المدة المتفق عليها لتنفيذ الخدمة بالساعات، اختيارية ضمن `1..4320`).
   - `current_stage_type`، `stage_started_at`، `stage_deadline_at`، `original_stage_deadline_at`.
   - `deadline_paused_at`، `deadline_remaining_seconds` (لحفظ الوقت المتبقي عند التجميد بسبب النزاع).
   - `deadline_overdue_at`، `deadline_policy_version`، `deadline_extensions_used`.
   - فهرس جزئي `idx_service_requests_active_stage_deadline` لتسريع استعلامات `Cron`.
2. **أعمدة هدف المعالجة الإدارية في `public.request_disputes`:**
   - `admin_handling_deadline_at`، `admin_handling_overdue_at`، `deadline_policy_version` مع المشغّل `trg_stamp_dispute_admin_handling_deadline` والفهرس `idx_request_disputes_admin_deadline`.
   - لا يتوقف هدف المعالجة الإدارية أبداً أثناء فتح النزاع.
3. **جدول سجل تمديدات المهل `public.request_deadline_extensions`:**
   - يحفظ `previous_deadline_at` و`proposed_deadline_at` و`extension_hours` و`reason` و`reviewed_by` و`review_note`.
   - فهرس فريد جزئي `uq_request_deadline_extensions_one_pending` يمنع تكديس أكثر من طلب تمديد معلّق في آنٍ واحد.
   - سياسات `RLS` للقراءة فقط للأطراف المصرح لهم؛ جميع عمليات الإنشاء والرد تتم عبر دوال `RPC` ذرّية.
4. **جدول منع تكرار التذكيرات `public.request_deadline_reminders`:**
   - فهرس فريد `uq_request_deadline_reminders_dedup` على `(request_id, stage_type, reminder_kind, deadline_snapshot_at, recipient_id)` يمنع إرسال أي تذكير مكرر أو إغراق بالإشعارات حتى لو أُعيد تشغيل `Cron` مرتين متتاليتين.

### الحماية ضد التلاعب والسباقات المتزامنة
- **منع التلاعب المباشر بالأعمدة:** تم تشديد دالة الحماية `protect_service_request_columns()` لرفض أي تعديل مباشر من العميل أو REST على `stage_*` أو `deadline_*` أو `agreed_execution_duration_hours`.
- **منع الموافقة الذاتية والتمديد الأحادي:** تتحقق دالة `respond_stage_deadline_extension` ذرّياً من أن المستجيب هو الطرف المقابل حصراً (`auth.uid() <> requested_by`) مع قفل الصف الأب (`FOR UPDATE`) لمنع التضارب مع تغيّر المرحلة أو فتح نزاع متزامن.
- **مناعة ضد التلاعب بساعة الجهاز:** لا يعتمد الخادم أبداً على وقت جهاز المستخدم؛ وتستخدم الواجهة إزاحة وقت الخادم (`clockOffsetMs = serverNowMs - clientNowMs`) مع مسار [route.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/app/api/time/route.ts) (`GET /api/time` برأس `Cache-Control: no-store`) لإعادة المزامنة عند استعادة الاتصال أو العودة من الخلفية فقط.
- **عدم الكتابة الدورية للعدّاد:** لا تُكتب قيم العدّ التنازلي في قاعدة البيانات كل ثانية مطلقاً؛ يُحسب العرض محلياً في المتصفح كل ثانية استناداً إلى الإزاحة الخادمية.

---

## 5. إعدادات الإدارة والتدقيق وعدم الأثر الرجعي

تم توسيع وحدة إعدادات المنصة في:
- [platform-settings-schemas.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/admin/settings/lib/platform-settings-schemas.ts)
- [settings-actions.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/admin/settings/actions/settings-actions.ts)
- [platform-settings-panel.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/admin/settings/components/platform-settings-panel.tsx)

**المزايا المطبّقة:**
- تهيئة جميع النوافذ الزمنية (تذكير الاستجابة، نافذة الدفع، مراجعة الإيصال، مراجعة التسليم، تسليم التعديلات، هدف النزاعات الإدارية، عتبة التذكير، الحد الأقصى للتمديدات، والحد الأقصى لساعات التمديد) مع تحقق صارم من الحدود المسموحة عبر `Zod`.
- زيادة `policy_version` تلقائياً عند كل حفظ، وتسجيل الفارق في `platform_setting_audit_logs`.
- **عدم الأثر الرجعي:** تعديل السياسة لا يغيّر المهل المثبّتة مسبقاً على الطلبات القائمة؛ بل يسري على المراحل الجديدة فقط.

---

## 6. المعالجة المجدولة (`Cron`) والأداء

- **المسار المجدول:** [route.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/app/api/cron/process-transaction-deadlines/route.ts)
- **المنفّذ الخادمي:** [process-transaction-deadlines.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/requests/server/process-transaction-deadlines.ts) (`import "server-only"`)
- **التوثيق الأمني:** يعيد استخدام `verifyCronBearerToken` و`getCronSecret()` بآلية `Fail-Closed` (`503` إذا لم يُضبط السر، و`401` لأي طلب غير مخوّل). يدعم `GET` (Vercel Cron) و`POST` (المجدولات الخارجية).
- **الأداء وقابلية التوسع:** تستخدم دالة `process_transaction_deadlines_and_reminders(p_batch_limit)` قفل `FOR UPDATE OF sr SKIP LOCKED` مع حد دفعة افتراضي `100` (أقصى `250`) وفهارس جزئية مخصّصة، مع `ON CONFLICT DO NOTHING` في `request_deadline_reminders`.

### متطلبات الاستضافة والجدولة (ملاحظة صريحة)
- تمت إضافة المسار إلى [vercel.json](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/vercel.json) بجدول يومي (`0 6 * * *`) لضمان التوافق الكامل مع خطة **Vercel Hobby** دون رفض النشر.
- **توصية إنتاجية:** لتنفيذ التذكيرات بدقة ساعية أو كل 15 دقيقة، يُنصح إما بالترقية إلى خطة **Vercel Pro** وتعديل الجدول إلى `*/15 * * * *` أو استدعاء المسار عبر مجدول خارجي موثوق (مثل GitHub Actions أو Supabase `pg_cron` + `pg_net`) باستخدام الترويسة `Authorization: Bearer <CRON_SECRET>`.
- **لم يتم التحقق من تشغيل المجدول الحي في الإنتاج بعد** بانتظار نشر الكود وتطبيق الترحيل `056` على قاعدة بيانات الإنتاج.

---

## 7. واجهة العدّ التنازلي وتجربة المستخدم وإمكانية الوصول

- **شريط العدّ التنازلي:** [stage-countdown-banner.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/requests/deadlines/components/stage-countdown-banner.tsx)
- **لوحة طلبات التمديد:** [deadline-extension-panel.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/requests/deadlines/components/deadline-extension-panel.tsx)
- **التكامل:** مدمج في [request-details.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/requests/components/request-details.tsx)، وخانة مدة التنفيذ المتفق عليها مدمجة في [request-payment-panel.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/payments/components/request-payment-panel.tsx)، وجميع أنواع الإشعارات الستة الجديدة مدعومة في [notification-item.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/notifications/components/notification-item.tsx).
- **إمكانية الوصول وتعدد اللغات:**
  - دعم كامل للعربية والإنجليزية (`RTL` / `LTR`) وتطابق مفاتيح الترجمة بنسبة 100% بين [ar.json](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/messages/ar.json) و[en.json](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/messages/en.json).
  - استخدام `role="status"` و`aria-live="polite"` وأيقونات وشارات نصية صريحة للحالات (`مهلة نشطة`، `قريبة الانتهاء`، `متأخرة عن الموعد`، `موقوفة بسبب نزاع`) دون الاعتماد على اللون وحده.
  - إعادة مزامنة خفيفة عند `online` أو العودة من الخلفية بعد 30 ثانية فأكثر دون استطلاع شبكي مفرط.

---

## 8. نتائج الاختبارات والتحقق

| الفحص | الأمر / الملف | النتيجة |
| :--- | :--- | :--- |
| فحص الأنواع (`TypeScript`) | `npm run typecheck` | **نجح (0 أخطاء)** |
| فحص جودة الكود (`ESLint`) | `npm run lint` | **نجح (0 أخطاء، 0 تحذيرات)** |
| اختبارات الوحدة (`Node Test Runner`) | `npm run test:unit` (تشمل [wp04-transaction-deadlines.test.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/tests/unit/wp04-transaction-deadlines.test.ts)) | **نجح (334 / 334 اختبار، 0 فشل)** |
| بناء الإنتاج (`Next.js Build`) | `npm run build` | **نجح (96/96 صفحة ثابتة + مسارات `/api/time` و`/api/cron/process-transaction-deadlines`)** |
| اختبارات Playwright (قراءة فقط — Headless) | [transaction-deadlines.spec.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/tests/e2e/transaction-deadlines.spec.ts) + [security.spec.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/tests/e2e/security.spec.ts) | **نجح (9 / 9 اختبارات في 13.4 ثانية، بدون أي أخطاء CSP أو تسريبات)** |
| سكربت التحقق العلائقي SQL (غير تدميري) | [verify-wp04-transaction-deadlines.sql](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/scripts/verify-wp04-transaction-deadlines.sql) | **جاهز للتشغيل بعد تطبيق الترحيل 056** |

---

## 9. الخطوات المتبقية للإطلاق الإنتاجي

1. تطبيق الترحيل الإضافي `supabase/migrations/20261204000056_wp04_transaction_deadlines_timers_reminders.sql` على قاعدة بيانات الإنتاج في Supabase، ثم تشغيل `scripts/verify-wp04-transaction-deadlines.sql` (داخل `BEGIN ... ROLLBACK`) للتأكد من سلامة الدوال والفهارس.
2. رفع التعديلات إلى `origin/main` والتحقق من اكتمال النشر على Vercel (`READY`).
3. التأكد من ضبط متغير البيئة `CRON_SECRET` في Vercel Production، ثم التحقق من استجابة `/api/cron/process-transaction-deadlines` ببيانات حقيقية ومراقبة أول تشغيل مجدول.
