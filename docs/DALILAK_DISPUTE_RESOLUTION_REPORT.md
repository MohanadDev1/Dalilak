# دليل التنفيذ والتدقيق الهندسي — WP05
## نظام حل النزاعات الآمن، وبلاغات الأمان العامة، وإدارة القضايا الإدارية (دليلك — Dalilak)

**تاريخ الإعداد:** 2026-12-04  
**الحزمة:** WP05 — Secure Dispute Resolution, Abuse Reporting & Administrative Case Management  
**النطاق:** الترحيل الإضافي `057`، فصل النزاعات عن البلاغات العامة، صلاحيات RBAC الدقيقة، أمن الأدلة والتخزين الخاص، التكامل الذرّي مع إيقاف الإتمام والمؤقتات وحفظ المحادثات، لوحة إدارة القضايا الإدارية `/admin/disputes`، الطعون الإدارية (الاستئناف)، وتجربة المستخدم السياقية.

---

## 1. ملخص تنفيذي وحالة التحقق

تم بناء نظام متكامل لإدارة قضايا **نزاعات الطلبات** و**بلاغات الأمان العامة** بشكل مفصول ومنسّق في منصة **دليلك**، مع الحفاظ التام على جميع بوابات الأمان والدفع والتسليم والمؤقتات المطبّقة في الحزم السابقة (`WP01`–`WP04`).

- **النتيجة الإجمالية (الحالة الحالية):** **نجاح جزئي (PARTIAL PASS — جاهز للنشر بعد تطبيق الترحيل 057 على قاعدة بيانات الإنتاج والتحقق الحي)**
- **سبب التصنيف الصادق:** تم التحقق محلياً بالكامل من فحص الأنواع وجودة الكود وجميع اختبارات الوحدة (`342/342`) وبناء الإنتاج واختبارات Playwright للقراءة فقط، غير أن **الترحيل الإضافي `057`** لم يُطبّق بعد على قاعدة بيانات الإنتاج في Supabase، ولم تُجرَ بعد تجربة كتابية حية على بيئة الإنتاج.

---

## 2. الفصل المعماري بين نزاعات الطلبات وبلاغات الأمان العامة

| المسار | الجدول المعتمد | من يحق له التقديم؟ | التأثير الفوري عند التقديم | العقوبات التلقائية |
| :--- | :--- | :--- | :--- | :---: |
| **نزاعات الطلبات (Transaction Disputes)** | `public.request_disputes` + `dispute_case_entries` + `dispute_case_evidence` | العميل أو مزوّد الخدمة المعيّن في الطلب الفعلي فقط (ممنوع على غير الأطراف) | إيقاف الإتمام النهائي، إيقاف مهل الأطراف مؤقتاً، تفعيل حفظ الأدلة والمحادثة المؤقتة، وإشعار الطرفين وطابور الإدارة | **ممنوعة تماماً** |
| **بلاغات الأمان العامة (General Safety Reports)** | `public.safety_reports` + `safety_report_events` | أي مستخدم نشط وموثّق للإبلاغ عن حساب مزيف أو انتحال أو خدمة مضللة أو مضايقة أو سلوك محظور | إدراج البلاغ في طابور `reports:read` للمراجعة السرية مع حد معدل (`5` بلاغات/24 ساعة) ومنع التكرار والإبلاغ الذاتي | **ممنوعة تماماً** (لا يُعدّل `account_status` ولا حالة الخدمة أو الملف تلقائياً) |

---

## 3. المعمارية وتدفق القضية والاحتفاظ بالأدلة

```mermaid
flowchart TD
    A["أحد طرفي الطلب: لدي مشكلة في الطلب"] --> B["RPC ذرّية open_request_dispute مع قفل FOR UPDATE"]
    B --> C["منع التكرار المتزامن (فهرس فريد للقضية النشطة)"]
    C --> D["تفعيل has_active_dispute و evidence_preservation_hold"]
    D --> E["إيقاف الإتمام والإلغاء + تجميد مهل الأطراف + استمرار SLA الإدارة"]
    D --> F["إشعار الطرف المقابل + طابور disputes:read"]
    F --> G["إرفاق أدلة خاصة في bucket dispute-evidence + ردود الأطراف"]
    G --> H["مراجعة الإدارة (disputes:manage) وملاحظات داخلية سرية (admins_only)"]
    H --> I["البت الإداري الموثّق (disputes:resolve) بنتائج وسبب ظاهر للأطراف"]
    I --> J{"هل قُدّم استئناف خلال النافذة؟"}
    J -- "نعم" --> K["حفظ القرار الأصلي + مراجع مستقل مختلف عن مُصدر القرار"]
    J -- "لا وبعد انتهاء retention_release_at" --> L["رفع القيد وإتاحة حذف المحادثة المؤقتة حسب السياسة"]
```

---

## 4. نموذج البيانات وتوسعة الترحيل الإضافي `057`

الملف: [20261204000057_wp05_dispute_resolution_safety_reports_case_management.sql](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/supabase/migrations/20261204000057_wp05_dispute_resolution_safety_reports_case_management.sql)  
*(ترحيل إضافي صرف؛ لم يتم تعديل أي من الترحيلات التاريخية `001`–`056`)*

### 4.1 توسعة جدول `public.request_disputes` (بدون جداول مكررة)
- رقم قضية تلقائي مقروء (`case_number` بصيغة `DSP-YYYY-XXXXXX`)، أولوية (`low | normal | high | urgent`)، وجميع حالات القضية (`submitted`, `open`, `awaiting_response`, `under_review`, `awaiting_evidence`, `resolved`, `resolved_resume`, `resolved_cancelled`, `resolved_completed`, `dismissed`, `appealed`).
- جميع التصنيفات المهيكلة العشرة المطلوبة (`non_delivery`, `incomplete_delivery`, `delivery_mismatch`, `payment_not_received`, `payment_evidence_disagreement`, `unjustified_delay`, `unauthorized_cancellation`, `fraud_or_impersonation`, `abusive_conduct`, `other`) مع التوافق الكامل مع تصنيفات `WP03`.
- حقول البت الموثّق: `findings_summary` (النتائج التحقيقية المبنية على الأدلة)، `participant_visible_reason` (التعليل الظاهر للأطراف معزولاً عن الملاحظات الداخلية)، وحقول الاستئناف الكاملة (`appeal_eligible_until`, `appealed_at`, `appeal_reason`, `appeal_status`, `appeal_reviewer_id`, `appeal_decision_note`, `appeal_decided_at`)، وتاريخ انتهاء حفظ المحادثة (`retention_release_at`).

### 4.2 السجل غير القابل للتعديل والأدلة الخاصة
- **`public.dispute_case_entries`:** سجل زمني غير قابل للتعديل أو الحذف (`SELECT` فقط عبر `RLS`، والكتابة عبر `RPC` حصراً) يفصل بشكل صارم بين `participants_and_admins` (ردود الأطراف والقرارات الظاهرة) و`admins_only` (الملاحظات الداخلية السرية بقيد `CHECK: entry_type <> 'internal_note' OR visibility = 'admins_only'`).
- **`public.dispute_case_evidence` وحاوية `dispute-evidence`:** حاوية تخزين خاصة (`public = false`) بحد أقصى `10 MB` وصيغ محددة (`JPG`, `PNG`, `WebP`, `PDF`, `TXT`) مع فحص التوقيع الثنائي (`Magic Bytes`) ومنع الامتدادات المزدوجة ومسارات الاختراق (`../`)، وربط صارم لمسار الكائن بـ `<dispute_id>/<uploader_uid>/<uuid>.<ext>` والتحقق من وجوده الفعلي في `storage.objects`.
- **حماية الروابط الموقّتة والخصوصية:** تُمنح روابط تنزيل موقّتة لمدة `60` ثانية فقط مع فرض التنزيل المرفق (`download`)، وتُحجب مسارات `dispute-evidence/` تلقائياً من سجلات الأخطاء وSentry في [error-logger.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/lib/errors/error-logger.ts)، ولا تُرسل أدلة النزاعات أبداً إلى أي مزوّد ذكاء اصطناعي خارجي.

---

## 5. صلاحيات RBAC الدقيقة (عدم المنح التلقائي)

تمت إضافة الصلاحيات الخمس الدقيقة في كلٍ من [constants.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/admin/constants.ts)، [admin-rbac.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/admin/lib/admin-rbac.ts)، [role-admin-schemas.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/admin/roles/lib/role-admin-schemas.ts)، ودالة PostgreSQL `public.has_admin_permission(text)`:

| الصلاحية | النطاق | هل تُمنح تلقائياً لـ `admin` أو `support_admin`؟ | التضمين الهرمي داخل النطاق |
| :--- | :--- | :---: | :--- |
| `disputes:read` | عرض طابور النزاعات وتفاصيل القضية والأدلة المصرح بها | **لا** (مخصّصة بالاختيار الصريح أو `super_admin`) | تُمنح ضمناً لصاحب `disputes:manage` أو `disputes:resolve` |
| `disputes:manage` | إسناد القضية، تغيير الأولوية، طلب أدلة إضافية، وإضافة ملاحظات داخلية | **لا** | تُمنح ضمناً لصاحب `disputes:resolve` |
| `disputes:resolve` | إصدار قرار البت النهائي ومراجعة قرارات الاستئناف | **لا** | لا يُضمّنها أي دور أدنى أو `requests:manage` أو `all` |
| `reports:read` | عرض طابور بلاغات الأمان العامة | **لا** | تُمنح ضمناً لصاحب `reports:manage` |
| `reports:manage` | مراجعة بلاغات الأمان العامة وتوثيق قرار الإغلاق | **لا** | منفصلة تماماً عن صلاحيات `disputes:*` |

---

## 6. سياسة البت الإداري والاستئناف وقواعد الاستبقاء

1. **خيارات البت المعتمدة:** استعادة المسار الطبيعي (`restore_transaction`)، إعادة الطلب للتعديل (`return_for_revision`)، رفض الشكوى لعدم الثبوت (`dismiss_dispute`)، إلغاء إداري معتمد (`admin_cancel_order`)، توثيق تسوية خارجية مؤكدة (`record_confirmed_settlement`)، إحالة للثقة والأمان مع الإبقاء على حفظ الأدلة (`refer_trust_safety`)، أو الإتمام الاستثنائي المشروط بصلاحية التسليم واكتمال بوابة الدفع (`exceptional_complete_order`).
2. **ضوابط التحويلات المحلية:** لا يسمح النظام لأي مشرف باصطناع تأكيد استلام دفع أو تعديل `payment_receipts` ولا يدّعي تنفيذ استرداد بنكي تلقائي.
3. **الإنصاف في الاستئناف (`admin_decide_dispute_appeal`):**
   - يحتفظ النظام بالقرار الأصلي دون طمسه ويفتح سجل استئناف مستقل خلال `appeal_window_days` (افتراضياً `7` أيام).
   - يمنع مُصدر القرار الأصلي (`resolved_by`) من البت في الاستئناف على قراره (`APPEAL_REQUIRES_DIFFERENT_REVIEWER`) طالما يتوفر مراجع إداري آخر مؤهل.
4. **قواعد حفظ المحادثة المؤقتة:**
   - تم تحديث المشغّل `purge_ephemeral_order_chat_on_close()` ليمتنع عن حذف المحادثة المؤقتة طالما أن هناك نزاعاً نشطاً أو استئنافاً معلّقاً أو لم تنقضِ فترة الاستبقاء `retention_release_at`.
   - يُعرض سجل التواصل المرتبط بالطلب في وحدة الإدارة حصراً عبر الدالة الذرّية `admin_get_dispute_case_detail` لصاحب `disputes:read` وتحت قيد النزاع/الحفظ النشط، دون أي استعلام مباشر على جداول المحادثة من كود الإدارة.

---

## 7. تجربة المستخدم السياقية (عربي / إنجليزي)

- **داخل تفاصيل الطلب:** تم اعتماد العبارة السياقية غير المزعجة **"لدي مشكلة في الطلب"** و**"طلب تدخل الإدارة"** في [request-dispute-banner.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/requests/disputes/components/request-dispute-banner.tsx) مع دليل إرشادي عربي واضح يشرح متى يُفتح النزاع والأدلة المطلوبة وما يحدث لاحقاً وحقوق الرد والاستئناف.
- **بلاغات الأمان العامة:** زر ثانوي هادئ في [public-provider-profile.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/providers/components/public-provider-profile.tsx) و[public-service-detail.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/services/components/public-service-detail.tsx) يفتح نافذة [safety-report-dialog.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/safety-reports/components/safety-report-dialog.tsx) مع تنبيه صريح بعدم فرض أي عقوبة تلقائية.
- **لوحة الإدارة:** [page.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/app/[locale]/admin/disputes/page.tsx) و[page.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/app/[locale]/admin/disputes/[id]/page.tsx) بإدارة طابورين منفصلين (نزاعات الطلبات + بلاغات الأمان العامة) وبحث وفلترة وأولويات وأدلة وملاحظات داخلية سرية.

---

## 8. نتائج الاختبارات والتحقق

| الفحص | الأمر / الملف | النتيجة |
| :--- | :--- | :--- |
| اختبارات الوحدة (`Node Test Runner`) | `npm run test:unit` (تشمل [wp05-dispute-resolution.test.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/tests/unit/wp05-dispute-resolution.test.ts) واختبارات العزل والترجمة) | **نجح (342 / 342 اختبار، 0 فشل)** |
| فحص الأنواع (`TypeScript`) | `npm run typecheck` | **نجح (0 أخطاء)** |
| فحص جودة الكود (`ESLint`) | `npm run lint` | **نجح (0 أخطاء، 0 تحذيرات)** |
| بناء الإنتاج (`Next.js Build`) | `npm run build` | **نجح (98/98 صفحة ثابتة شاملة `/admin/disputes` و`/admin/disputes/[id]`)** |
| اختبارات Playwright (قراءة فقط — Headless) | [dispute-resolution.spec.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/tests/e2e/dispute-resolution.spec.ts) + [transaction-deadlines.spec.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/tests/e2e/transaction-deadlines.spec.ts) + [security.spec.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/tests/e2e/security.spec.ts) | **نجح (12 / 12 اختبار في 14.2 ثانية، بدون أي أخطاء CSP أو تسريبات)** |
| سكربت التحقق العلائقي SQL | [verify-wp05-dispute-resolution.sql](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/scripts/verify-wp05-dispute-resolution.sql) | **جاهز للتشغيل بعد تطبيق الترحيل 057** |

---

## 9. القيود والخطوات المتبقية للإطلاق الإنتاجي

1. تطبيق الترحيلين الإضافيين `056` (WP04) و`057` (WP05) بالترتيب على قاعدة بيانات الإنتاج في Supabase، ثم تشغيل سكربتي التحقق غير التدميريين (`verify-wp04-transaction-deadlines.sql` و`verify-wp05-dispute-resolution.sql`).
2. منح الصلاحيات الصريحة (`disputes:read`، `disputes:manage`، `disputes:resolve`، `reports:read`، `reports:manage`) فقط للمشرفين المخوّلين من صفحة `/admin/roles` (المشرف العام `super_admin` يملكها تلقائياً).
3. رفع التعديلات إلى `origin/main` والتحقق من النشر على Vercel (`READY`) وإجراء اختبار حي لدورة فتح نزاع وإرفاق دليل خاص وحسمه.
