# تقرير تنفيذ محرك الثقة والسلامة ومؤشرات نجاح المعاملات والتنفيذ التدريجي (WP06)

> **حالة الجاهزية الحالية:** `PASS` (تم تنفيذ حزمة **WP06** بالكامل، وتطبيق الترحيل الإضافي `058` وسكربت التحقق غير الإتلافي على قاعدة بيانات Supabase الإنتاجية `ocokitggghbaienhgqgs`، والرفع والنشر الإنتاجي على Vercel بحالة `READY`، والتحقق الحي من المسارات العامة والإدارية ونقطة Cron).

---

## 1. الملخص التنفيذي

تم تنفيذ حزمة العمل **WP06** لبناء محرك ثقة وسلامة سوقيٍّ موثوق، شفاف، وعادل على منصة **دليلك (Dalilak)**، مع الحفاظ التام على جميع حمايات المعاملات والدفع والتسليم والمهل والنزاعات وصلاحيات الإدارة السابقة (WP01–WP05) وعدم تعديل أي ترحيل تاريخي سابق (`001`–`057`).

يرتكز التصميم على ستة مبادئ هندسية وأمنية صارمة:
1. **الفصل الصارم بين أبعاد الثقة الستة** دون دمجها أبداً في «درجة ثقة شاملة مضلِّلة».
2. **نسبة نجاح معاملات موثّقة ومحصّنة ضد التلاعب** تُحسب حصراً من السجلات الرسمية للمعاملات المنتهية والمؤهلة، مع حد أدنى للعينة (`10` معاملات مبدئياً).
3. **سجل مخالفات مؤكدة غير قابل للحذف أو التعديل التاريخي (Append-Only Ledger)** لا يضيف أي نقطة من بلاغ أولي أو اشتباه آلي، ويسمح بالتصحيح حصراً عبر قيد تراجع سالب (`reversal`) موثّق.
4. **سياسة إصدارات وتنفيذ تدريجي مرتبط بحساب المستخدم ككل (User-Scoped)** بحيث لا يؤدي التبديل بين وضع العميل ووضع المزوّد إلى الالتفاف على القيود.
5. **حماية التزامات المعاملات القائمة وحقوق المراجعة** بحيث لا تمنع قيود المعاملات الجديدة الاطلاع على الطلبات الجارية أو إثباتات الدفع والتسليم أو الرد على النزاعات أو تقديم الطعون.
6. **صلاحيات إدارية دقيقة اختيارية (`trust:read`، `trust:manage`، `trust:approve`)** لا تُمنح تلقائياً لأي مشرف عام (`admin` أو `support_admin`) حتى مع رموز `all` أو `*`.

---

## 2. المعمارية العامة للنظام

```mermaid
flowchart TD
    A["معاملات منتهية وموثّقة\nservice_requests"] -->|"استعلام مجمّع بلا N+1\nget_public_provider_trust_metrics"| B["بطاقات المزوّدين والملف العام\nأبعاد منفصلة بدون بيانات خاصة"]
    C["قضايا ونزاعات محسومة\nمع أدلة موثّقة"] -->|"trust:manage\n+ trust:approve للحالات الشديدة"| D["سجل المخالفات الثابت\ntrust_violation_ledger\n(Append-Only + Trigger منع الحذف)"]
    D -->|"إعادة احتساب ذرية\nrecalculate_user_trust_enforcement"| E["جدول القيود الموحّد للمستخدم\nuser_trust_restrictions\n(User-Scoped)"]
    E -->|"بوابة تحقق مركزية\nevaluate_user_trust_capability\n+ DB Triggers"| F["حماية Server Actions + PostgreSQL\nإنشاء/قبول طلبات، إنشاء/نشر خدمات، مراسلة"]
    E -->|"كرون مجدول آمن\n/api/cron/reconcile-trust-enforcement"| G["رفع القيود المؤقتة المنتهية تلقائياً\nمع الحفاظ على التعليق الإداري المستقل"]
    D --> H["مركز الثقة للمستخدم\n/customer/trust-center\nعرض شفاف + تقديم طعن"]
    D --> I["لوحة الثقة الإدارية\n/admin/trust-safety\nالسجل، الاعتماد المزدوج، الطعون، السياسة"]
```

---

## 3. الفصل الصارم بين أبعاد الثقة

لا يتم دمج الأبعاد التالية في أي رقم واحد مضلّل في قاعدة البيانات أو واجهات المستخدم:

| البُعد المستقل | مكان العرض | الضوابط الأمنية والشفافية |
| :--- | :--- | :--- |
| **1. حالة التحقق من الهوية** | بطاقة المزوّد والملف العام | توضيح صريح أن التوثيق يخص الهوية فقط ولا يعني ضماناً لجودة الخدمة أو نتائج المعاملة. |
| **2. نسبة نجاح المعاملات** | بطاقة المزوّد والملف العام | تُحسب من المعاملات المنتهية المؤهلة فقط، وتظهر عبارة عدم كفاية العينة قبل بلوغ الحد الأدنى (`10`). |
| **3. تقييم العملاء وعدد المراجعات** | بطاقة المزوّد والملف العام | يظل مستقلاً بالكامل عن نسبة النجاح وعن حالة التوثيق. |
| **4. عدد المعاملات المكتملة المؤكدة** | بطاقة المزوّد والملف العام | رقم فعلي موثّق منفصل عن نسبة النجاح. |
| **5. نقاط المخالفات المؤكدة النشطة** | مركز الثقة الخاص بالمستخدم + لوحة الإدارة فقط | **خاصة تماماً** ولا تُعرض أبداً في الواجهات العامة أو بطاقات المزوّدين. |
| **6. القيود النشطة على الحساب** | مركز الثقة الخاص بالمستخدم + لوحة الإدارة فقط | مطبّقة مركزياً على مستوى المستخدم (`user_id`) ولا تُكشف للعموم. |

---

## 4. مؤشر نسبة نجاح المعاملات ومنع التلاعب

### المعادلة المعتمدة

$$\text{نسبة نجاح المعاملات} = \frac{\text{المعاملات المكتملة المؤهلة}}{\text{المعاملات المكتملة المؤهلة} + \text{الإلغاءات المنسوبة للمزوّد بحكم موثّق}} \times 100$$

### قواعد الشمول والاستبعاد
- **يُشمَل في الحساب:**
  - المعاملات المكتملة بشكل نظامي (`status = 'completed'`).
  - المعاملات المنتهية غير الناجحة المنسوبة للمزوّد بصراحة (`status = 'cancelled' AND provider_attributable_failure = true`) بناءً على قواعد موثّقة أو قرار إداري محسوم.
- **يُستبعَد تلقائياً من الحساب:**
  - الطلبات المعلّقة (`pending`) أو الجارية (`accepted`, `in_progress`, `delivered`, `revision_requested`).
  - النزاعات المفتوحة غير المحسومة (`has_active_dispute = true`).
  - الرفض الاعتيادي لطلب جديد قبل القبول (`rejected` / `declined`) — ولا يُعدّ أبداً مخالفة.
  - الإلغاءات المحايدة أو الناتجة عن العميل أو أعطال المنصة (`provider_attributable_failure = false`).
  - الطلبات الذاتية (`customer_id = provider_user_id`) — وتُمنع أيضاً بقاعدة بيانات مباشرة (`SELF_ORDER_FORBIDDEN`).
  - المعاملات الموسومة بالاستبعاد بسبب التلاعب (`exclude_from_trust_metrics = true`).
  - **مكافحة الحشو والتضخيم (Anti-Padding):** إزالة التكرار للطلبات المكتملة في نفس اليوم (UTC) لنفس `(provider_id, customer_id, service_id)`.
- **الحد الأدنى للعينة وفترة الحساب:**
  - الحد الأدنى القابل للتهيئة يبدأ من **`10`** معاملات منتهية مؤهلة؛ ودون هذا الحد تُرجع الدالة `NULL` وتُعرض العبارة العربية المطلوبة حرفياً:
    > **"لا توجد معاملات كافية لحساب نسبة النجاح"**
  - يُعرض وسم فترة الحساب (`all_time` أو نافذة متحركة قابلة للتهيئة مثل `rolling_90d`) مع عدد المعاملات التي استند إليها الحساب.
- **أداء الاستعلام (Zero N+1):**
  - تم بناء دالة مجمّعة واحدة `public.get_public_provider_trust_metrics(p_provider_ids uuid[])` مدعومة بفهرس جزئي مخصص `idx_service_requests_provider_trust_metrics`، وتُستدعى دفعة واحدة لجميع المزوّدين في نتائج البحث والدليل.
- **حماية الأعمدة من التلاعب المباشر:**
  - يمنع المشغّل `trg_guard_service_request_trust_metric_flags` أي مستخدم عادي من تعديل عمودَي `provider_attributable_failure` أو `exclude_from_trust_metrics` مباشرة؛ ويحصرهما بالمسؤول المعتمد أو مسار الخدمة الداخلي.

---

## 5. سجل المخالفات المؤكدة والسياسة الإصدارية والتنفيذ التدريجي

### 5.1 حماية سجل المخالفات الثابت (`public.trust_violation_ledger`)
- **منع الحذف والتعديل التاريخي:** يرفض المشغّل `trg_guard_trust_violation_ledger_immutable` أي عملية `DELETE`، وأي تعديل على الحقول التاريخية (النقاط، التصنيف، المستخدم، الأدلة، التواريخ، إصدار السياسة).
- **التراجع القابل للتدقيق (`reversal`):** عند قبول طعن أو اكتشاف خطأ، يُضاف سجل جديد من نوع `reversal` بنقاط سالبة مع قيد فريد `uq_trust_ledger_one_reversal_per_entry` يمنع التراجع المزدوج لنفس القيد، وتُعاد حسابات النقاط والقيود تلقائياً.
- **منع ازدواجية النقاط لنفس الواقعة:** فهرس فريد `uq_trust_ledger_incident_dedup` على `(subject_user_id, incident_key)`.
- **حظر النقاط من القضايا غير المحسومة:** ترفض الدالة `admin_record_trust_violation` ربط أي مخالفة بنزاع أو بلاغ غير محسوم (`UNRESOLVED_CASE_FORBIDDEN`)، كما تمنع المشرف من إصدار قرار بحق حسابه الشخصي (`CONFLICT_OF_INTEREST`).

### 5.2 كتالوج المخالفات المؤكدة في السياسة الافتراضية (`v1`)

| فئة المخالفة المؤكدة | الشدة | النقاط | انتهاء النقاط | اعتماد مزدوج (`trust:approve`) | حق الطعن | القيود المستهدفة |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `proven_payment_evidence_fraud` | حرجة | 40 | 365 يوماً | نعم | نعم | تقييد المعاملات والطلبات والقبول |
| `proven_delivery_fraud` | حرجة | 40 | 365 يوماً | نعم | نعم | تقييد قبول الطلبات ونشر الخدمات |
| `confirmed_harassment_or_abuse` | عالية | 25 | 180 يوماً | لا | نعم | تقييد المراسلة وإنشاء الطلبات |
| `confirmed_impersonation` | حرجة | 50 | 365 يوماً | نعم | نعم | تقييد المعاملات وإنشاء/نشر الخدمات |
| `confirmed_transaction_manipulation` | حرجة | 45 | 365 يوماً | نعم | نعم | تقييد المعاملات والطلبات والقبول |
| `repeated_intentional_non_delivery` | عالية | 25 | 180 يوماً | لا | نعم | تقييد قبول الطلبات ونشر الخدمات |
| `proven_reporting_or_dispute_abuse` | متوسطة | 15 | 120 يوماً | لا | نعم | إشعار تنبيه رسمي |

### 5.3 عتبات التنفيذ التدريجي القابلة للتهيئة

| نطاق النقاط النشطة | المستوى التدريجي | الأثر التلقائي | مدة القيد الافتراضية |
| :---: | :--- | :--- | :---: |
| **0 – 9** | `normal` | وضع حساب طبيعي دون قيود تلقائية | — |
| **10 – 19** | `formal_warning` | تنبيه رسمي موثّق في مركز الثقة | حتى انتهاء النقاط |
| **20 – 39** | `targeted_restriction` | قيود مؤقتة محددة النطاق وفق نوع المخالفة | 7 أيام |
| **40 – 59** | `transaction_restriction` | تقييد بدء أو قبول المعاملات الجديدة (على مستوى الحساب ككل) | 14 يوماً |
| **60 – 79** | `temporary_suspension` | تعليق مؤقت لصلاحيات الحساب الجديدة | 30 يوماً |
| **80 فأكثر** | `elevated_review` | حجز للمراجعة الإدارية العليا المعتمدة (لا يُرفع تلقائياً) | يتطلب مراجعة إدارية |

---

## 6. التنفيذ المركزي للقيود وحماية الالتزامات القائمة

- **بوابة مركزية مزدوجة الطبقة (Server Actions + PostgreSQL Triggers):**
  - طبقة التطبيق: `evaluateUserTrustCapabilityServer` في [enforcement-guard.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/trust/server/enforcement-guard.ts)، مدمجة في:
    - إنشاء طلب خدمة جديد ([request-actions.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/requests/actions/request-actions.ts) — `create_service_request`).
    - قبول طلب جديد ([request-status-actions.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/requests/actions/request-status-actions.ts) — `accept_order`).
    - إنشاء خدمة جديدة ونشر الخدمات ([actions.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/services/actions.ts) — `create_service` و`publish_service`، مع السماح للمزوّد المقيد بتعديل مسوداته القائمة دون نشرها).
    - إرسال رسائل المحادثة ([chat/actions.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/requests/chat/actions.ts) — `send_message`).
  - طبقة قاعدة البيانات: مشغّلا `trg_enforce_trust_restrictions_on_requests` و`trg_enforce_trust_restrictions_on_services` يمنعان أي تجاوز عبر API مباشر.
- **حماية الالتزامات الجارية:** لا تحجب قيود المعاملات الجديدة عرض الطلبات الحالية أو إثباتات الدفع والتسليم أو استكمال التنفيذ المصرّح به أو الرد على النزاعات أو تقديم الطعون في `/customer/trust-center`.
- **التسوية المجدولة للقيود المنتهية (`Cron`):**
  - المسار `/api/cron/reconcile-trust-enforcement` مسجّل في [vercel.json](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/vercel.json) (`0 7 * * *`) ومؤمّن بالتحقق الثابت زمنياً (`verifyCronBearerToken` + `getCronSecret`) مع ترويسة `Cache-Control: no-store`.
  - دالة `reconcile_expired_trust_enforcements` محصورة بـ `service_role` فقط وتقوم بإعادة التقييم للقيود ذات المصدر `source = 'progressive_engine'` حصراً؛ أي **لا ترفع أبداً أي تعليق أمني يدوي مستقل (`manual_admin`)**.

---

## 7. مصفوفة الصلاحيات الإدارية الدقيقة (RBAC) وتجربة المستخدم

| الصلاحية | الوصف | المشرف العام (`admin` مع `all`/`*`) | مشرف الدعم (`support_admin`) | المشرف الأعلى (`super_admin`) |
| :--- | :--- | :---: | :---: | :---: |
| `trust:read` | عرض سجل الثقة والقيود والسياسة | **ممنوع افتراضياً** (يتطلب منحاً صريحاً) | **ممنوع افتراضياً** (يتطلب منحاً صريحاً) | مسموح |
| `trust:manage` | تسجيل مخالفات مؤكدة (وتضمن ضمنياً `trust:read`) | **ممنوع افتراضياً** (يتطلب منحاً صريحاً) | **ممنوع افتراضياً** (يتطلب منحاً صريحاً) | مسموح |
| `trust:approve` | اعتماد المخالفات الشديدة، البتّ في الطعون، التراجع، وتعديل السياسة (وتضمن ضمنياً `manage` و`read`) | **ممنوع افتراضياً** (يتطلب منحاً صريحاً) | **ممنوع افتراضياً** (يتطلب منحاً صريحاً) | مسموح |

- **ضمان عدالة الطعون:** تفرض الدالة `admin_decide_trust_appeal` أن يكون الباتّ في الطعن مختلفاً عن مُصدر القرار الأصلي (`APPEAL_REQUIRES_DIFFERENT_REVIEWER`)؛ وعند قبول الطعن (`overturned`) يُضاف قيد `reversal` سالب وتُعاد حسابات القيود تلقائياً ويُرسل إشعار `trust_appeal_resolved` للمستخدم.
- **مركز الثقة للمستخدم (`/customer/trust-center`):**
  - متاح من القائمة الجانبية في لوحة العميل ولوحة المزوّد ([dashboard-sidebar.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/components/layouts/dashboard-sidebar.tsx)).
  - يعرض بلغة عربية مهنية غير اتهامية: وضع الحساب الحالي، رصيد النقاط النشطة، القيود النشطة وتواريخ انتهائها، سجل المخالفات والتراجعات المؤكدة، ونموذج تقديم طعن ضمن المهلة النظامية.
  - توجّه جميع الإشعارات الأربعة الجديدة (`trust_violation_finalized`, `trust_restriction_started`, `trust_restriction_expired`, `trust_appeal_resolved`) مباشرةً إلى `/customer/trust-center`.

---

## 8. نتائج الاختبارات وبوابات التحقق

| بوابة التحقق | الأمر المنفّذ | النتيجة الفعلية |
| :--- | :--- | :--- |
| فحص الأنواع (`TypeScript`) | `npm run typecheck` | **نجاح (0 أخطاء)** |
| فحص جودة الكود (`ESLint`) | `npm run lint` | **نجاح (0 أخطاء / 0 تحذيرات)** |
| اختبارات الوحدة والأمان | `npm run test:unit` | **نجاح 357/357 اختبار (100 حزمة، منها 15 اختباراً جديداً لـ WP06)** |
| تطابق الترجمة (`AR / EN`) | فحص آلي متكرر + اختبار وحدة | **تطابق تام 100% (5,120 مفتاحاً في كل لغة)** |
| البناء الإنتاجي (`Next.js`) | `npm run build` | **نجاح كامل (102/102 مسار، بما فيها `/admin/trust-safety` و`/customer/trust-center` و`/api/cron/reconcile-trust-enforcement`)** |
| اختبارات Playwright (صامتة) | `npx playwright test --project=desktop-chromium tests/e2e/trust-safety.spec.ts tests/e2e/dispute-resolution.spec.ts tests/e2e/transaction-deadlines.spec.ts tests/e2e/security.spec.ts` | **نجاح 16/16 اختباراً (في 14.4 ثانية)** |
| تطبيق الترحيل `058` على الإنتاج | `supabase_mcp:apply_migration` (`ocokitggghbaienhgqgs`) + `scripts/verify-wp06-trust-engine.sql` | **نجاح حي (`policy_version = 1`، `min_sample_size = 10`، و4 مشغّلات أمان + فحص `get_public_provider_trust_metrics` على مزوّدين منشورين)** |
| النشر الإنتاجي والفحص الحي (`Vercel`) | `https://dalilak-ye.vercel.app` (`/ar/providers`، `/ar/admin/trust-safety`، `/ar/customer/trust-center`، `/api/cron/reconcile-trust-enforcement`) | **نجاح حي (`READY` على Vercel؛ عرض عبارة عدم كفاية العينة في `/ar/providers`؛ رفض `401` مع `Cache-Control: no-store` لنقطة Cron؛ إعادة توجيه الزائر غير المسجّل إلى `/login`)** |

---

## 9. أبرز الملفات المنشأة والمعدّلة

- **قاعدة البيانات والتحقق SQL:**
  - [20261204000058_wp06_trust_engine_success_metrics_progressive_enforcement.sql](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/supabase/migrations/20261204000058_wp06_trust_engine_success_metrics_progressive_enforcement.sql)
  - [verify-wp06-trust-engine.sql](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/scripts/verify-wp06-trust-engine.sql)
- **محرك الثقة، الأنواع، وبوابة التنفيذ المركزية:**
  - [src/types/trust.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/types/trust.ts)
  - [src/features/trust/constants.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/trust/constants.ts)
  - [src/features/trust/trust-engine.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/trust/trust-engine.ts)
  - [src/features/trust/schemas.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/trust/schemas.ts)
  - [src/features/trust/server/enforcement-guard.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/trust/server/enforcement-guard.ts)
  - [src/features/trust/server/reconcile-trust-enforcement.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/trust/server/reconcile-trust-enforcement.ts)
  - [src/app/api/cron/reconcile-trust-enforcement/route.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/app/api/cron/reconcile-trust-enforcement/route.ts)
- **واجهة المزوّد العامة، مركز الثقة، ولوحة الإدارة:**
  - [src/features/providers/queries.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/providers/queries.ts)
  - [src/features/providers/components/provider-card.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/providers/components/provider-card.tsx)
  - [src/features/providers/components/public-provider-profile.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/providers/components/public-provider-profile.tsx)
  - [src/features/trust/actions.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/trust/actions.ts)
  - [src/features/trust/components/user-trust-center.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/trust/components/user-trust-center.tsx)
  - [src/app/[locale]/customer/trust-center/page.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/app/%5Blocale%5D/customer/trust-center/page.tsx)
  - [src/features/admin/trust/actions/admin-trust-actions.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/admin/trust/actions/admin-trust-actions.ts)
  - [src/features/admin/trust/components/admin-trust-console.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/admin/trust/components/admin-trust-console.tsx)
  - [src/app/[locale]/admin/trust-safety/page.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/app/%5Blocale%5D/admin/trust-safety/page.tsx)
- **الاختبارات والترجمات:**
  - [tests/unit/wp06-trust-engine.test.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/tests/unit/wp06-trust-engine.test.ts)
  - [tests/e2e/trust-safety.spec.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/tests/e2e/trust-safety.spec.ts)
  - [messages/ar.json](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/messages/ar.json) و [messages/en.json](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/messages/en.json)

---

## 10. ملاحظات تشغيلية لما بعد الإطلاق

1. تم تطبيق الترحيل الإضافي [20261204000058_wp06_trust_engine_success_metrics_progressive_enforcement.sql](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/supabase/migrations/20261204000058_wp06_trust_engine_success_metrics_progressive_enforcement.sql) على قاعدة بيانات الإنتاج (`ocokitggghbaienhgqgs`) والتحقق منه عبر السكربت غير الإتلافي [verify-wp06-trust-engine.sql](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/scripts/verify-wp06-trust-engine.sql).
2. كما تم تسجيل مسارَي `/admin/trust-safety` و`/admin/disputes` في `resolveAdminRouteMeta` و`ADMIN_QUICK_PAGES` ضمن [admin-shell-helpers.ts](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/admin/lib/admin-shell-helpers.ts) لضمان دقة عنوان الصفحة ومسار التنقل العلوي في لوحة الإدارة.
3. لتفويض مشرفي الثقة والسلامة بخلاف المشرف الأعلى (`super_admin`)، يُمنح كل دور صلاحيات `trust:read` أو `trust:manage` أو `trust:approve` صراحةً عبر شاشة إدارة الأدوار (`/admin/roles`).
