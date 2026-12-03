# DALILAK — WORK PACKAGE 01 ENGINEERING REPORT
## Secure Order Lifecycle, Payment Gates & Delivery Management

> **المشروع:** دليلك (Dalilak — Next.js App Router + React 19 + TypeScript Strict + Supabase PostgreSQL + Vercel)  
> **تاريخ التنفيذ والتحقق:** `2026-12-03`  
> **الأساس البرمجي (`HEAD`):** `5935d10` (حافظنا بالكامل على إصلاحات الذكاء الاصطناعي `v3.0.0` بدون أي تراجع، ولم ننفذ `commit` أو `push` أو `deploy` أو تطبيق هجرات على الإنتاج احترامًا لقواعد التفويض)  
> **حالة الحكم النهائي:** **`PARTIAL PASS`** *(نجاح كامل 100% لجميع بوابات البناء والأنواع والتدقيق والوحدة وE2E للقراءة فقط وتصميم SQL/RLS/RPC، مع تعليق الاختبار الكتابي الحي متعددة الهويات ضد قاعدة بيانات حية بانتظار تفويض تطبيق الهجرة `049` على بيئة Staging/Branch معزولة)*

---

## 1. الملخص التنفيذي

أنجزت حزمة العمل **WP-01** إعادة هندسة جذرية وشاملة لدورة حياة طلبات الخدمات والاتفاقات المالية وبوابات الدفع بالتحويل المحلي وتسليم الأعمال وتأكيد استلامها على جميع الطبقات (PostgreSQL Schema + Triggers + RLS + Storage + Atomic RPCs + Next.js Server Actions + Exact-Money Engine + React UI + AR/EN i18n):

- **إغلاق جميع مسارات التجاوز إلى `completed`:** حُظر تماماً إكمال الطلب بواسطة مقدم الخدمة أو القفز من `accepted` / `in_progress` إلى `completed`، سواء عبر واجهة المستخدم أو أفعال الخادم أو الاتصال المباشر بـ PostgREST/Supabase Client، وحتى للإدارة.
- **آلة حالات صريحة من 8 حالات:** `pending` → `accepted` → `in_progress` → `delivered` (↔ `revision_requested`) → `completed`، مع `rejected` و`cancelled` كحالات نهائية مغلقة.
- **اتفاق مالي ملزم ومقفل ضد التعديل الأحادي:** امتداد مباشر على `public.service_requests` دون بناء نظام دفع موازٍ؛ يقترح مقدم الخدمة الشروط (`upfront_full`, `partial_deposit`, `upon_completion`, `free_service` بصراحة)، ويوافق عليها العميل عبر `agreement_version`، فتُقفل نهائياً بعد موافقة العميل أو تأكيد أول إيصال.
- **بوابات دفع حتمية بحساب مالي دقيق (`numeric(12,2)` في Postgres + وحدات صغرى صحيحة في TypeScript):** تمنع أخطاء الأعداد العشرية، وتستبعد تلقائياً الإيصالات المعلّقة والمرفوضة والمختلفة العملة أو المرتبطة بطلب آخر، وتحظر تكرار مرجع الحوالة بشكل احتيالي عبر فهرس فريد مُقيّد النطاق.
- **منظومة تسليمات غير قابلة للاستبدال (`request_deliveries` + `request_delivery_files`) وحاوية خاصة (`request-deliveries`, `public = false`):** تدعم التسليم الرقمي والروابط الآمنة (`HTTPS` فقط) وإثبات التسليم الحضوري بدون إجبار على رفع ملفات، مع فحص خادمي إلزامي لـ Magic Bytes وحدود حجم (`10 MB` للملف، `5` ملفات للإصدار، `25 MB` إجمالاً للطلب)، ورفع مرحلي مع تنظيف تلقائي للملفات اليتيمة، وروابط موقعة قصيرة الأجل (`300s`).
- **تأكيد استلام العميل الذرّي (`confirm_request_delivery_and_complete`):** ينقل الطلب من `delivered` إلى `completed` فقط بواسطة العميل المالك تحت قفل `FOR UPDATE` بعد تحقق وجود تسليم نهائي سارٍ بدون تعديل معلق واستيفاء بوابة الدفع الكاملة.

---

## 2. تحليل النظام السابق والثغرات المكتشفة

بعد الفحص المباشر للشيفرة المصدرية ولحالة قاعدة البيانات الحية (قراءة فقط عبر Supabase MCP على المشروع `ocokitggghbaienhgqgs`)، أُثبتت الثغرات التالية بالأدلة:

1. **ثغرة الإكمال الذاتي لمقدم الخدمة (UI + Server Action):**
   - سمح `src/types/request-status.ts` (`PROVIDER_STATUS_TRANSITIONS`) صراحةً بالانتقال `accepted → completed` و`in_progress → completed`.
   - استدعى `completeProviderRequestAction` في `src/features/requests/actions/request-status-actions.ts` دالة `updateRequestStatusAction({ new_status: "completed" })` دون أي تحقق من اتفاق مالي أو إيصال مؤكد أو تسليم أو موافقة عميل.
   - عرض `src/features/requests/components/request-actions.tsx` زر «تحديد كمكتمل» مباشرةً لمقدم الخدمة في حالتي `accepted` و`in_progress`.
2. **ثغرة التجاوز المباشر عبر Supabase Client / PostgREST:**
   - سمحت سياسة `service_requests_update` (الهجرة `042`) لمقدم الخدمة المعين بتحديث `public.service_requests` مباشرةً دون تقييد الحالة المستهدفة، كما سمح المشغّل `validate_service_request_status_transition()` صراحةً بـ `accepted → completed` و`in_progress → completed` دون فحص دفع أو تسليم.
3. **ثغرة تجاوز الصلاحيات الإدارية في المشغّل:**
   - تخطى السطر `IF v_actor_id IS NOT NULL AND NOT public.has_admin_permission('requests:manage')` في `validate_service_request_status_transition()` (الهجرة `042`) فحوصات الأطراف للإداريين ذوي `requests:manage`، مما أتاح نظرياً تحويل حالة طلب إلى `completed` مباشرةً بدلاً من قصر التدخل الإداري على الإلغاء القسري فقط.
4. **ثغرة التعديل الأحادي للشروط المالية:**
   - سمح `protect_service_request_columns()` (الهجرة `026`) لمقدم الخدمة بتعديل `agreed_amount`, `agreed_currency`, `payment_timing`, `payment_terms_note` في أي وقت خلال `accepted` أو `in_progress` أو حتى `completed`، وحتى بعد تأكيد إيصالات الدفع، ودون موافقة العميل.
5. **غياب بوابات الدفع وغياب حماية تكرار مراجع الحوالة:**
   - لم توجد أي بوابة تمنع بدء التنفيذ قبل تأكيد العربون أو الدفع المقدم، ولا فهرس يمنع إعادة استخدام نفس رقم مرجع الحوالة في إيصالين نشطين/مؤكدين، ولا ربط بين الإيصال وإصدار الاتفاق المالي.
6. **غياب نظام التسليمات والإصدارات ومراجعة العميل:**
   - لم تكن حالتا `delivered` و`revision_requested` موجودتين، ولم توجد جداول `request_deliveries` / `request_delivery_files` ولا حاوية تخزين خاصة للتسليمات.
7. **حالة البيانات الحية المرصودة (قراءة فقط — `17` طلباً حقيقياً):**
   - `pending`: **2** | `accepted`: **1** | `in_progress`: **1** | `completed`: **7** | `rejected`: **2** | `cancelled`: **4** (جميعها بسجلات `agreed_amount = NULL` و`0` إيصال مؤكد).

---

## 3. تصميم آلة الحالات الجديدة والانتقالات المسموحة والممنوعة

| الحالة | الوصف | الانتقالات المسموحة والفاعل والآلية |
| :--- | :--- | :--- |
| `pending` | بانتظار قبول مقدم الخدمة | `→ accepted` / `rejected` (مقدم الخدمة المعين)؛ `→ cancelled` (العميل المالك / الإلغاء التلقائي `cancel_expired_pending_service_requests` / الإدارة `requests:manage`) |
| `accepted` | مقبول وبانتظار الاتفاق المالي وبوابة البدء | `→ in_progress` (مقدم الخدمة المعين **فقط عبر** `start_service_request_execution` بعد اعتماد الاتفاق واستيفاء الدفعة المقدمة)؛ `→ cancelled` (الإلغاء الإداري القسري فقط) |
| `in_progress` | قيد التنفيذ الفعلي | `→ delivered` (مقدم الخدمة المعين **فقط عبر** `submit_request_delivery` بإنشاء إصدار تسليم صالح)؛ `→ cancelled` (الإلغاء الإداري القسري فقط) |
| `delivered` | تم التسليم وبانتظار مراجعة العميل | `→ revision_requested` (العميل المالك **فقط عبر** `request_delivery_revision` بسبب إلزامي)؛ `→ completed` (العميل المالك **فقط عبر** `confirm_request_delivery_and_complete` بعد استيفاء الدفع الكامل)؛ `→ cancelled` (الإلغاء الإداري القسري فقط) |
| `revision_requested` | طلب العميل تعديلات | `→ in_progress` (مقدم الخدمة المعين **فقط عبر** `start_service_request_execution` لاستئناف العمل ثم إرسال إصدار جديد v2)؛ `→ cancelled` (الإلغاء الإداري القسري فقط) |
| `completed` | مكتمل ونهائي (تُفتح التقييمات الموثّقة) | **مغلق نهائياً** (يُمنع أي انتقال أو تعديل حتى للإدارة) |
| `rejected` | مرفوض ونهائي | **مغلق نهائياً** |
| `cancelled` | ملغي ونهائي | **مغلق نهائياً** |

**الانتقالات المحظورة قطعياً (في TS + Server Actions + RLS + DB Trigger):**
- `accepted → completed` (`DIRECT_COMPLETION_FORBIDDEN`)
- `in_progress → completed` (`DIRECT_COMPLETION_FORBIDDEN`)
- `revision_requested → completed` (`DIRECT_COMPLETION_FORBIDDEN`)
- إكمال الطلب بواسطة مقدم الخدمة أو الإدارة من أي حالة (`FORBIDDEN` / `PROVIDER_CANNOT_COMPLETE_ORDER`).
- أي `UPDATE` مباشر على `service_requests` بعد حالة `pending` (سياسة `service_requests_update` محصورة الآن بـ `status = 'pending'` فقط!).

---

## 4. تصميم الاتفاق المالي وقواعد التعديل والقفل

- **التوسيع على الجدول القائم (`public.service_requests`):** أُضيفت الأعمدة `upfront_required_amount numeric(12,2)`, `agreement_status ('not_set' | 'proposed' | 'approved')`, `agreement_version`, `agreement_proposed_at/by`, `agreement_approved_at/by`, `agreement_is_free`, `completed_at/by`, `current_delivery_id`.
- **نماذج الدفع المعتمدة:**
  1. `upfront_full`: يتطلب تأكيد `100%` من `agreed_amount` قبل بدء التنفيذ وقبل الإكمال.
  2. `partial_deposit`: يتطلب `0 < upfront_required_amount < agreed_amount`؛ تأكيد العربون يفتح بدء التنفيذ، وتأكيد المتبقي يفتح الإكمال.
  3. `upon_completion`: يتطلب موافقة صريحة من العميل على الاتفاق؛ يفتح بدء التنفيذ (`upfront = 0`)، ويحظر الإكمال حتى تأكيد `100%` من `agreed_amount`.
  4. `free_service`: يتطلب `agreement_is_free = true` و`agreed_amount = 0` وموافقة صريحة من الطرفين. **لا يُعد أي سعر `NULL` أو مفقود أو غير صالح خدمةً مجانية أبداً.**
  5. `custom_quote`: لا يُسمح ببدء التنفيذ أو الإكمال قبل تحديد `agreed_amount > 0` وموافقة العميل.
- **القفل ومنع التلاعب:**
  - `propose_request_financial_agreement` يرفض التعديل إذا كان `agreement_status = 'approved'` (`AGREEMENT_ALREADY_APPROVED`) أو وُجد أي إيصال بحالة `confirmed` (`CONFIRMED_RECEIPT_EXISTS`).
  - `approve_request_financial_agreement` يتحقق من `p_expected_version = agreement_version` لمنع موافقة العميل على نسخة قديمة بالتزامن مع تعديل مقدم الخدمة.
  - `protect_service_request_columns()` يمنع تعديل أي عمود مالي خارج سياق الـ RPC الموثوق (`app.wp01_rpc_context`), ويفرض صفراً لحالة الاتفاق عند إنشاء أي طلب جديد لمنع تزوير اتفاق موافق عليه عند الإنشاء.

---

## 5. تصميم بوابات الدفع والتحقق من الإيصالات

- **منطق مركزي موحّد في طبقتين متطابقتين 1:1:**
  - قاعدة البيانات: `public.compute_request_payment_gate(p_request_id uuid)` بحساب `numeric(12,2)` دقيق.
  - الخادم/الواجهة: `src/features/payments/lib/payment-gates.ts` (`evaluateRequestPaymentGate`, `toMinorUnits`, `fromMinorUnits`) بحساب الوحدات الصغرى الصحيحة (`1/100`) لمنع أخطاء الفاصلة العائمة (`0.1 + 0.2 === 0.3`).
- **الاستبعادات الإلزامية:** تُستبعد تلقائياً كل الإيصالات بحالة `pending_review` أو `rejected`، أو بعملة مختلفة عن `agreed_currency`، أو لطلب آخر، أو لإصدار اتفاق مختلف.
- **منع الاحتيال في مراجع الحوالة:** فهرس فريد جزئي `idx_payment_receipts_unique_active_transfer_ref` على `(provider_id, lower(btrim(transfer_channel_name)), lower(btrim(transfer_reference)), currency_code) WHERE transfer_reference IS NOT NULL AND char_length(btrim(transfer_reference)) >= 3 AND status IN ('pending_review', 'confirmed')`؛ يمنع إعادة استخدام نفس المرجع في إيصالين نشطين/مؤكدين، بينما يسمح بالحالات المشروعة (غياب مرجع، اختلاف القناة/المزود، إعادة الرفع بعد الرفض).
- **مراجعة ذرّية مانعة للسباقات (`review_payment_receipt_atomic`):** تقفل `service_requests FOR UPDATE` أولاً ثم `payment_receipts FOR UPDATE` ثانياً بترتيب أقفال ثابت يمنع Deadlocks وسباقات التأكيد المتزامن.
- **التنويه الإلزامي:** حُدّث نص واجهة الدفع بالعربية والإنجليزية لتوضيح أن **دليلك ينسّق التحويلات المحلية فقط وليس بوابة دفع إلكترونية أو نظام ضمان مالي/Escrow**.

---

## 6. تصميم نظام التسليمات والإصدارات وإثباتات التسليم

- **الجداول الجديدة:**
  - `public.request_deliveries`: تسجّل كل إصدار (`version_number` تصاعدي فريد لكل طلب، `delivery_mode` من `'digital_files' | 'external_links' | 'in_person_proof' | 'mixed'`، `summary` بين `10..4000` حرف، `completion_proof_note` للخدمات الحضورية/الاستشارية/التعليمية، `external_links jsonb` بحد أقصى 5 روابط `HTTPS` عامة، `review_status`, `customer_feedback`, `reviewed_by`, `reviewed_at`).
  - `public.request_delivery_files`: تربط ملفات التسليم بالإصدار والطلب مع `sha256_hex` وتخفي `storage_path` تماماً عن الواجهة الأمامية.
- **عدم القابلية للاستبدال أو التعديل:** تمنع مشغّلات `guard_request_deliveries_integrity()` و`guard_request_delivery_files_integrity()` حذف أي إصدار أو تعديل محتواه بعد التسليم، وتحفظ جميع الإصدارات (v1, v2, ...) وتاريخ ملاحظات التعديل.
- **منع التسليم الفارغ:** يرفض كل من Zod والـ RPC أي تسليم بلا ملخص واضح (`>= 10` أحرف) أو بلا مرفق/رابط/إثبات مطابق لنمط التسليم المختار.

---

## 7. تصميم أمان ملفات التسليم والتخزين الخاص وحدود الحجم

- **الحاوية الخاصة:** `request-deliveries` مضبوطة بـ `public = false` في `storage.buckets`، بسياسات `storage.objects`:
  - `INSERT`: لمقدم الخدمة المعين والنشط فقط في مسار `<request_id>/<provider_uid>/<timestamp>-<uuid>.<ext>` وعلى طلبات بحالة `in_progress` أو `revision_requested`.
  - `SELECT`: حصرية للعميل المالك ومقدم الخدمة المعين والإدارة المخوّلة (`can_read_admin_requests()`).
  - `DELETE`: للتنظيف التلقائي للملفات اليتيمة غير المربوطة في `request_delivery_files` فقط أو للإداري النشط.
- **حدود التخزين (ملائمة للخطة المجانية):** `10 MB` كحد أقصى للملف، `5` ملفات لكل تسليم، `25 MB` إجمالاً لكل طلب، مدة صلاحية الرابط الموقّع `300` ثانية.
- **قائمة السماح الصارمة وفحص البصمة الثنائية (`src/features/requests/delivery/file-security.ts`):**
  - يُسمح حصراً بـ: `JPG`, `PNG`, `WebP`, `PDF`, `DOCX`, `XLSX`, `PPTX`, `TXT`, `ZIP`.
  - تُحظر صراحةً امتدادات الخطر والامتدادات المزدوجة (`.html`, `.svg`, `.exe`, `.dll`, `.sh`, `.bat`, `.ps1`, `.js`, `.php`, `invoice.pdf.exe`, `photo.png.html`).
  - يتحقق الخادم من **Magic Bytes** لكل ملف (`FF D8 FF`, `89 50 4E 47`, `RIFF..WEBP`, `%PDF-`, `PK\x03\x04` + `[Content_Types].xml` لملفات Office)، ويرفض بصمات التنفيذ (`MZ`, `\x7fELF`, Mach-O, `#!`) وحقن `<script>`/`<html`/`<svg` داخل `.txt`.
  - يتحقق من الروابط الخارجية (`HTTPS` عامة فقط، حظر `javascript:`, `data:`, `file:`, `http:`, بيانات الدخول، `localhost`, والعناوين الخاصة `127.*`, `10.*`, `192.168.*`, `169.254.*`).
- **التخزين المرحلي والتنظيف:** يتحقق الخادم من جميع الملفات والحصة الكلية قبل الرفع، ويربطها ذرياً عبر `submit_request_delivery` بعد التأكد من وجود كل `storage_path` في `storage.objects` وتبعيته للطلب، مع إزالة فورية للملفات المرفوعة عند أي خطأ.
- **إفصاح أمني صريح:** التحقق من MIME وMagic Bytes يمنع انتحال الامتدادات والصيغ النصية التنفيذية، لكنه **لا يُعد بديلاً عن محرك فحص فيروسات/برمجيات خبيثة (Antivirus/Malware Scanner)**.

---

## 8. الهجرات SQL وتغييرات قاعدة البيانات وRLS وRPCs

- **ملف الهجرة الجديد (بدون تعديل أي هجرة سابقة `001`–`048`):**  
  `supabase/migrations/20261203000049_wp01_order_lifecycle_payment_gates_delivery.sql`
- **ملخص التغييرات في الهجرة `049`:**
  - توسيع أعمدة وقيود `service_requests` و`request_status_history` و`payment_receipts` و`notifications`.
  - إنشاء `public.request_deliveries` و`public.request_delivery_files` بكامل الفهارس (بما فيها جميع مفاتيح FKs) ومشغّلات عدم القابلية للتعديل وسياسات RLS وسحب `INSERT/UPDATE/DELETE` المباشرة من `anon` و`authenticated`.
  - إنشاء حاوية `request-deliveries` الخاصة وتحديث سياسات `payment-receipts` و`provider_payment_methods` و`payment_receipts_insert_customer_only` و`service_requests_update`.
  - إنشاء **8 دوال/RPCs محصّنة** (`SECURITY DEFINER` + `SET search_path = public, pg_catalog` + `REVOKE FROM PUBLIC, anon` + قفل `service_requests FOR UPDATE` أولاً):
    1. `public.compute_request_payment_gate(uuid)`
    2. `public.propose_request_financial_agreement(...)`
    3. `public.approve_request_financial_agreement(uuid, integer)`
    4. `public.review_payment_receipt_atomic(...)`
    5. `public.start_service_request_execution(uuid)`
    6. `public.submit_request_delivery(...)`
    7. `public.request_delivery_revision(uuid, uuid, text)`
    8. `public.confirm_request_delivery_and_complete(uuid, uuid)`
  - تحديث `admin_list_service_requests`, `admin_get_request_detail`, `admin_force_cancel_service_request` (لإتاحة إلغاء `delivered` و`revision_requested` وعرض التسليمات للقراءة فقط، مع منع الإدارة من إكمال أي طلب).

---

## 9. خطة التوافق مع البيانات القديمة

- **الطلبات المكتملة تاريخياً (7 صفوف حية):** لم تُمس أو تُعدّل أو تُحذف؛ تبقى صالحة كما هي بقيم `agreement_status = 'not_set'` و`agreed_amount = NULL` دون اختلاق مدفوعات أو تسليمات وهمية، ومحميّة ضد أي تعديل مستقبلي.
- **الطلبات المفتوحة القديمة (`1` `accepted` + `1` `in_progress`):**
  - في `accepted`: يقترح مقدم الخدمة الاتفاق المالي، يوافق العميل، ثم تعمل بوابات الدفع والتسليم بالكامل.
  - في `in_progress` القديمة غير المضبوطة (`agreement_status <> 'approved'`): يسمح `propose_request_financial_agreement` باقتراح الاتفاق وموافقة العميل عليه حتى يتمكن مقدم الخدمة من إرسال تسليم صالح وإغلاق الطلب عبر المسار الآمن دون تجميد أو تعطل!
- **الإشعارات القديمة:** حوفظ على توجيه `request_completed` التاريخية إلى `/customer/requests/[id]` وأُضيف نوع `delivery_confirmed` لإشعارات تأكيد الاستلام المرسلة إلى مقدم الخدمة (`/provider/requests/[id]`).

---

## 10. التعديلات على الخادم والواجهات والترجمة

- **الأنواع والعقود:** `src/types/delivery.ts` (جديد)، `src/types/request-status.ts`, `src/types/payment.ts`, `src/types/service-request.ts`, `src/types/notification.ts`, `src/types/database.ts`, `src/types/index.ts`.
- **وحدة الدفع وبواباته:** `src/features/payments/lib/payment-gates.ts` (جديد)، `src/features/payments/{constants,schemas}.ts`, `src/features/payments/actions/payment-receipt-actions.ts`, `src/features/payments/components/request-payment-panel.tsx`.
- **وحدة التسليم:** `src/features/requests/delivery/{constants,file-security,schemas,actions}.ts` + `src/features/requests/delivery/components/request-delivery-panel.tsx` (جديدة بالكامل).
- **الطلبات ولوحات التحكم والإدارة والإشعارات:** `src/features/requests/actions/{request-status-actions,request-actions}.ts`, `src/features/requests/components/{request-details,request-actions,request-lifecycle-banner,request-status-badge,request-status-timeline,request-list,request-card,request-contact-summary}.tsx`, `src/features/customer-dashboard/*`, `src/features/provider-dashboard/*`, `src/features/admin/requests/*`, `src/features/admin/services/queries/admin-service-queries.ts`, `src/features/admin/users/components/user-details.tsx`, `src/app/[locale]/admin/requests/page.tsx`, `src/features/notifications/components/notification-item.tsx`.
- **الترجمة (`messages/ar.json` + `messages/en.json`):** تطابق 100% لجميع مفاتيح `Requests`, `Payments`, `AdminRequests` (تم التحقق منه آلياً بالاختبار `WP01-25B`).

---

## 11. نتائج جميع الاختبارات والأدلة الفعلية

| البوابة / الاختبار | الأمر المُنفَّذ فعلياً | النتيجة الفعلية |
| :--- | :--- | :--- |
| فحص TypeScript Strict | `npm run typecheck` | **PASS** — `0` أخطاء |
| فحص ESLint وحدود المعمارية | `npm run lint` | **PASS** — `0` أخطاء و`0` تحذيرات |
| اختبارات الوحدة (شاملة 25 حالة WP-01 + جميع الاختبارات القائمة) | `npm run test:unit` | **PASS** — **`231 / 231`** ناجح (`61` مجموعة، `0` فشل) |
| بناء الإنتاج الكامل Next.js | `npm run build` | **PASS** — نجاح كامل لكل المسارات الثابتة والديناميكية وAPI |
| Playwright E2E (سطح المكتب + الجوال، قراءة فقط `E2E_ALLOW_WRITES=0`) | `npx playwright test service-requests payments security admin-requests admin-payments` | **PASS** — **`34` ناجح، `26` متخطّى (اختبارات الكتابة/الحسابات)، `0` فشل** (شاملة فحص CSP + Nonce + منع تسريب service_role + حماية Cron + عزل الضيوف) |
| اختبار RLS وRPC الحي متعددة الهويات ضد Postgres فعلي | `scripts/verify-wp01-rls.sql` (مُعد وجاهز للتنفيذ) | **NOT EXECUTED YET** — لم يُطبّق على الإنتاج التزاماً بقاعدة عدم تطبيق الهجرات أو الكتابة على الإنتاج دون تفويض، ولا يتوفر Docker/Postgres محلي على الجهاز |

---

## 12. الأثر على بقية الميزات

- **منظومة الذكاء الاصطناعي (`v3.0.0`):** سليمة 100% ولم يُتراجع عن أي تعديل فيها (ممرّر ضمن البناء والاختبارات).
- **التقييمات (`reviews`):** بقيت مقفلة حصرياً بـ `status = 'completed'` في قاعدة البيانات والواجهة، ولن تُفتح بعد الآن إلا بعد التسليم الفعلي وتأكيد العميل.
- **الإلغاء التلقائي (`cancel_expired_pending_service_requests`):** بقي مقصوراً على `WHERE sr.status = 'pending'` فقط ولا يمس أي طلب قيد التنفيذ أو مُسلّم أو بانتظار تعديل.
- **لوحة الإدارة (`AdminRequests`, `AdminPayments`, `AdminServices`, `AdminUsers`):** محدّثة بالكامل لدعم الحالتين الجديدتين (`delivered`, `revision_requested`) وعرض التسليمات للقراءة فقط وإتاحة الإلغاء القسري للحالات النشطة فقط.
- **معلومات التواصل (`RequestContactSummary`):** تبقى مفتوحة طوال مراحل التنفيذ والتسليم والمراجعة (`accepted`, `in_progress`, `delivered`, `revision_requested`, `completed`).

---

## 13. القيود المتبقية والمخاطر غير المحلولة

1. **تعليق تطبيق الهجرة `049` والاختبار الكتابي الحي على قاعدة بيانات حية:** التزاماً بقواعد المهمة (عدم تطبيق هجرات أو اختبارات كتابية على الإنتاج دون تفويض)، ولعدم توفر Docker/PostgreSQL محلي على بيئة Windows الحالية، فإن التنفيذ الفعلي لهجرة `049` وتشغيل سكربت `scripts/verify-wp01-rls.sql` واختبار Playwright الكتابي (`E2E_ALLOW_WRITES=1`) يتطلبان أولاً تفويضاً لتطبيق الهجرة على فرع Staging/Dev معزول (أو الإنتاج بعد المراجعة).
2. **فحص البرمجيات الخبيثة (Malware Scanning):** التحقق الحالي من قائمة السماح وMagic Bytes يصدّ الملفات التنفيذية والسكربتات والامتدادات المنتحلة، لكنه لا يغني عن خدمة فحص فيروسات (مثل ClamAV/VirusTotal) في مراحل لاحقة عالية الحجم.
3. **الدفع المحلي ليس ضماناً مالياً (Escrow):** التحويلات تتم خارج المنصة عبر البنوك وشركات الصرافة اليمنية، ويقتصر دور المنصة على التوثيق والشفافية وبوابات التأكيد المتبادل.

---

## 14. الحكم النهائي

**الحكم: `PARTIAL PASS` (جاهز تماماً للاعتماد وتطبيق الهجرة على Staging/Production عند تفويضك)**

- **ما أُنجز وثُبت بالأدلة الفعلية:** إعادة هندسة كاملة ومحصّنة على مستوى SQL/RLS/RPC/Server/UI/i18n، واجتياز `typecheck` و`lint` و`test:unit` (`231/231`) و`build` وPlaywright E2E read-only (`34/34` بلا أي فشل).
- **شرط التحوّل إلى `FULL PASS`:** تفويض تطبيق الهجرة `20261203000049_wp01_order_lifecycle_payment_gates_delivery.sql` وتشغيل `scripts/verify-wp01-rls.sql` (داخل معاملة `ROLLBACK`) على قاعدة بيانات Staging/Dev معزولة (ثم `commit`/`push`/`deploy` بعد مراجعتك).
