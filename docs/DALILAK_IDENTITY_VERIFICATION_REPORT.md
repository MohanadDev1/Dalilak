# تقرير تنفيذ حزمة العمل WP01 — توثيق الهوية المدعوم بالذكاء الاصطناعي والمراجعة الإدارية القابلة للتوسع (Dalilak)

> **الملف:** `docs/DALILAK_IDENTITY_VERIFICATION_REPORT.md`  
> **التاريخ:** `2026-12-04`  
> **الحكم النهائي:** **PARTIAL PASS** *(نجاح كامل للتنفيذ البرمجي، وتطبيق الهجرة الإضافية `053` والتحقق منها حياً على مشروع Supabase `ocokitggghbaienhgqgs` بتفويض صريح من المالك، والتحقق من ضبط `CRON_SECRET` على Vercel وعدم تفعيل متغيرات `IDENTITY_AI_*`، ونجاح `typecheck` و`lint` و`290/290` اختبار وحدة وبناء الإنتاج `next build` و`4/4` اختبارات Playwright حية للقراءة فقط؛ مع بقاء اختبارات الكتابة الحية بالمتصفح في بيئة Staging معزولة وموافقة المالك القانونية قبل تفعيل مزود الذكاء الاصطناعي الخارجي كمتطلبات مستقبلية اختيارية).*

---

## 1. ملخص تنفيذي وحالة الإنجاز (الشفافية الكاملة)

| النطاق | الحالة | التفاصيل الدقيقة |
| :--- | :--- | :--- |
| **القواعد الهندسية المشتركة** | **مُنفَّذ ومُوثَّق** | إنشاء `docs/ENGINEERING_RULES.md` مرجعاً إلزامياً لـ WP01 وجميع حزم العمل اللاحقة. |
| **هجرة قاعدة البيانات الإضافية (`053`)** | **مُنفَّذ ومُطبَّق ومُتحقَّق منه حياً ✅** | إنشاء `supabase/migrations/20261204000053_wp01_provider_identity_verification.sql` (مع دالة `public.handle_updated_at()`) وتطبيقها حياً على مشروع Supabase `ocokitggghbaienhgqgs` بتفويض صريح من المالك؛ وتم التحقق باستعلام قراءة فقط: `tables_count = 4`, `bucket_is_public = false`, `all_10_wp01_rpcs_count = 10`. |
| **إعدادات Vercel (`CRON_SECRET`)** | **مُتحقَّق منه حياً ✅** | تم التحقق من وجود `CRON_SECRET` مضبوطاً لبيئتي `Production` و`Preview` وعدم وجود أي متغيرات `IDENTITY_AI_*` مفعّلة. |
| **التخزين الخاص وفحص الملفات (`provider-identity-documents`)** | **مُنفَّذ ومُختبَر وحدوياً** | حاوية تخزين خاصة بمسارات UUID، تحقق Magic Bytes والأبعاد، كشف Polyglot والامتدادات المزدوجة، إزالة EXIF/GPS/tEXt/XMP/COM، وبث خادمي آمن بترويسة `Cache-Control: no-store`. |
| **الفحص المحلي وجودة الوثائق (Local Screening)** | **مُنفَّذ ومُختبَر وحدوياً** | محرك فحص محلي حتمي (بدون نقل أي بيانات خارجياً) يتحقق من اكتمال الجهات المطلوبة، الدقة، نسبة الأبعاد، كثافة التفاصيل، تكرار الوجهين، وأنماط حقن الأوامر في الاسم، ويصنّف الطلبات تلقائياً في الطوابير الأربعة. |
| **الفحص بالذكاء الاصطناعي الخارجي (Vision AI)** | **مُنفَّذ ومعطَّل افتراضياً خلف Feature Flag** | مهيّأ بنموذج رؤية قابل للتهيئة المستقلة (`IDENTITY_AI_MODEL`) وتوجيه OpenRouter الخالي من الاحتفاظ (`data_collection: "deny", zdr: true`) وتحقق Zod صارم، لكنه **معطَّل افتراضياً** (`IDENTITY_AI_EXTERNAL_ENABLED=false`, `IDENTITY_AI_PRIVACY_APPROVED=false`) منعاً لإرسال أي وثيقة حقيقية قبل موافقة المالك. |
| **خط المعالجة القابل للتوسع والجدولة** | **مُنفَّذ ومُختبَر** | مهام فحص متكافئة Idempotent في `provider_identity_screening_jobs` مع قفل `FOR UPDATE SKIP LOCKED`، استعادة الأقفال العالقة، حدود إعادة المحاولة، حدود يومية وميزانية USD، نقطة Cron محمية `/api/cron/process-identity-screening`، وتطهير تلقائي للصور المنتهية صلاحية الاحتفاظ بها (مع احترام `legal_hold`). |
| **لوحة المراجعة الإدارية وتوسعة `/admin/providers`** | **مُنفَّذ ومُختبَر** | توسعة وحدة مقدمي الخدمات القائمة بتبويب «توثيق الهوية» مقصور حصراً على حاملي صلاحية `identity:review`، مع عدادات الطوابير، البحث، الفلاتر، التعيين، المعاينة الخادمية الآمنة، ملخص الفحص الاسترشادي، وقرارات فردية (اعتماد / رفض بسبب إلزامي / طلب إعادة رفع بتوجيهات إلزامية) مع منع الاعتماد أو الرفض الجماعي الأعمى. |
| **تجربة مقدم الخدمة والترجمات ثنائية اللغة** | **مُنفَّذ ومُختبَر** | دمج خطوة توثيق الهوية الإلزامية داخل معالج تفعيل مقدم الخدمة `/workspace` + عرض الحالة والتعليمات في `/workspace/profile` و`/provider/dashboard` دون إلزام العملاء العاديين عند التسجيل، مع تطابق `100%` في `messages/ar.json` و`messages/en.json` (`4,374` مفتاحاً). |
| **اختبارات الكتابة الحية على قاعدة Staging / المتصفح** | **مُتجاوَز (Skipped) / غير مُتحقَّق حياً (Unverified)** | لم تُنفَّذ اختبارات كتابية حية لأن بيئة العمل المحلية مرتبطة بقاعدة بيانات دون بيئة Staging معزولة كما أن ثنائي متصفح Chromium لـ Playwright غير مثبّت محلياً (`npm run test:e2e:install`). تم تشغيل `4/4` اختبارات Playwright HTTP حية للقراءة فقط ضد خادم الإنتاج المبني بنجاح. |

---

## 2. المعمارية الهندسية (Architecture)

التزمت حزمة `WP01` بالكامل بمعمارية **Feature-First** القائمة في «دليلك» وبقيود الاستيراد في `eslint.config.mjs`:

- **وحدة الميزة الجديدة (`src/features/identity-verification/`):**
  - `constants.ts` و`types.ts` و`schemas.ts`: عقود الأنواع، الحالات الثمانية الصريحة (`not_submitted`, `submitted`, `screening_pending`, `screening_completed`, `under_review`, `resubmission_required`, `approved`, `rejected`)، الطوابير الأربعة (`ready_quick_review`, `detailed_review`, `resubmission_suggested`, `technical_failure`)، ومخططات التحقق الصارمة `Zod`.
  - `lib/document-security.ts`: فحص Magic Bytes (JPEG/PNG/WebP فقط)، كشف حمولات Polyglot (`<script>`, `<svg>`, `<?php`, `<!doctype html>`)، فك أبعاد الصور الآمن ومنع قنابل فك الضغط (`> 10,000px` أو `> 40 MP`)، إزالة بيانات التعريف الحساسة (EXIF/GPS/XMP/IPTC/COM/tEXt/eXIf)، وحساب بصمات `SHA-256`.
  - `lib/screening-logic.ts`: بوابات خصوصية الذكاء الاصطناعي الخارجي، فحص قدرات نموذج الرؤية، محرك الفحص المحلي، تصنيف الطوابير التشغيلية، وبناء تقارير التراجع اليدوي عند الأعطال التقنية.
  - `server/vision-screener.ts`: طبقة الاتصال المحمية بنموذج الرؤية (خادمي حصراً عبر `server-only`) مع `privacyRouting: { dataCollection: "deny", zdr: true }` وعزل النص غير الموثوق داخل `<untrusted_*>` وتنقيح أرقام الوثائق.
  - `server/screening-worker.ts`: عامل الدفعات المجدول المحدود (`runIdentityScreeningWorkerBatch`)، مراقبة الحصة والميزانية اليومية، والتنفيذ الفوري المحدود للفحص المحلي عند الإرسال، ومهمة الحذف التلقائي للوثائق المنتهية صلاحية الاحتفاظ بها (`runIdentityDocumentRetentionPurge`).
  - `actions/provider-identity-actions.ts`: أفعال الخادم لمقدم الخدمة مع `resolveActiveMutationUser` (حظر الحسابات الموقوفة) وتحديد المعدل (`6` محاولات / ساعة) ورفع الملفات تحت RLS المستخدم (بدون `service_role`).
  - `actions/admin-identity-actions.ts`: أفعال الخادم للمراجعين المخوّلين حصراً بصلاحية `identity:review`.
  - `components/provider-identity-verification-card.tsx`: واجهة بسيطة وودّية لمقدم الخدمة لعرض المتطلبات وسبب الطلب وتقدم الرفع والحالة وتوجيهات إعادة الرفع أو سبب الرفض.
- **نقاط API الجديدة:**
  - `GET /api/admin/identity/documents/[submissionId]/[documentId]`: بث خادمي آمن للصور الخاصة بترويسات `Cache-Control: no-store, no-cache, must-revalidate, private, max-age=0` و`X-Content-Type-Options: nosniff` و`Referrer-Policy: no-referrer` بعد التحقق الصارم من `identity:review` وتحديد المعدل وتسجيل حدث `document_previewed` في سجل التدقيق.
  - `GET/POST /api/cron/process-identity-screening`: نقطة جدولة محمية بـ `Authorization: Bearer <CRON_SECRET>` ومضافة في `vercel.json` لتشغيل معالجة الطابور وتطهير الاحتفاظ بأمان في بيئة Serverless.
- **توسعة الوحدات القائمة دون ازدواجية:**
  - توسيع `/admin/providers` بتبويب «توثيق الهوية» ومكون `IdentityVerificationReviewPanel` (`src/features/admin/providers/components/identity-verification-review-panel.tsx`).
  - إضافة صلاحية `identity:review` في `ADMIN_PERMISSIONS`، `hasAdminPermission`، وواجهة `/admin/roles`.
  - دمج خطوة `identity` الإلزامية في معالج تفعيل مقدم الخدمة (`/workspace`) مع إبقاء توثيق الهوية منفصلاً كلياً عن `qualifications` وعن `provider_profiles.verification_status`.

---

## 3. الهجرة وقاعدة البيانات (Migration `053`)

الملف: `supabase/migrations/20261204000053_wp01_provider_identity_verification.sql` (إضافي بالكامل ومتوافق عكسياً):

1. **صلاحية `identity:review` الحصرية:**
   - تحديث `public.has_admin_permission(text)` وإنشاء `public.has_identity_review_permission()`.
   - تُمنح الصلاحية فقط لـ `super_admin` النشط أو لحساب `admin` / `support_admin` نشط مُنحت له `identity:review` صراحةً في `admin_roles.permissions` (لا تُورّث من `providers:read` أو `providers:verify` أو `providers:manage` أو `all`/`*` لغير `super_admin`).
2. **حاوية التخزين الخاصة `provider-identity-documents`:**
   - `public = false`، سقف حجم `5 MB`، صيغ `image/jpeg`, `image/png`, `image/webp` فقط.
   - سياسات `storage.objects` تشترط `public.is_account_active((select auth.uid()))` وتسمح بالرفع للمالك فقط داخل مجلد `<uid>/...`، وبالقراءة للمالك أو حامل `identity:review` فقط، وتمنع التعديل (`UPDATE`)، وتسمح بالحذف فقط لحامل `identity:review` أو للمالك لتنظيف ملف غير مرتبط بأي طلب.
3. **الجداول المستقلة (RLS مفعّل على الكل):**
   - `public.provider_identity_submissions` (إصدارات الطلبات `UNIQUE (provider_id, submission_version)` + فهرس فريد جزئي يمنع تكرار طلبين نشطين في وقت واحد).
   - `public.provider_identity_documents` (مراجع مسارات UUID وقياسات الأبعاد و`sha256_hash` لكل جهة `front` / `back` / `passport_photo_page`).
   - `public.provider_identity_screening_jobs` (طابور مهام دائم بـ `idempotency_key` و`FOR UPDATE SKIP LOCKED` وحدود محاولات وتكلفة).
   - `public.provider_identity_audit_logs` (سجل تدقيق غير قابل للتعديل أو الحذف عبر Trigger `trg_guard_identity_audit_immutable`).
4. **أعمدة ملخص محمية على `provider_profiles`:**
   - `identity_verification_status`, `identity_verified_at`, `identity_submission_id` محمية داخل `protect_provider_privileged_columns()` بحيث لا يمكن تعديلها إلا عبر دوال RPC الموثوقة.
5. **دوال RPC ذرية محصّنة بالتزامن (`FOR UPDATE`):**
   - `submit_provider_identity_verification` (تتحقق من وجود الملفات فعلياً في `storage.objects` وحجمها ونوعها وملكيتها وتمنع التكرار وتنشئ مهمة الفحص المتكافئة).
   - `get_provider_own_identity_status` (تُرجع الحالة المأمونة فقط لمقدم الخدمة دون أي تقارير فحص داخلية أو ملاحظات مراجعين أو مسارات تخزين).
   - `admin_list_identity_submissions`, `admin_get_identity_submission_detail`, `admin_assign_identity_submission`, `admin_decide_identity_submission` (حماية تعارض التزامن `CONCURRENT_CONFLICT` عبر `expected_version` وقفل `FOR UPDATE` + منع اعتماد المراجع لهويته + إشعار مترجم `verification_updated`), `admin_record_identity_document_preview`.
   - `claim_identity_screening_jobs` و`complete_identity_screening_job` (مقصورتان على `service_role` فقط، ولا تُجريان أي رفض تلقائي أبداً).

---

## 4. ضوابط الخصوصية وحماية البيانات (Privacy Controls)

- **عدم وجود روابط عامة:** جميع وثائق الهوية مخزّنة في حاوية خاصة وتُبث حصراً للمراجع المخوّل عبر خادم التطبيق بترويسة `Cache-Control: no-store, no-cache, must-revalidate, private, max-age=0`.
- **إزالة بيانات التعريف الوصفية:** تُزال مقاطع EXIF/GPS/XMP/IPTC/COM/tEXt/eXIf خادمياً قبل رفع الصورة إلى التخزين.
- **تنقيح السجلات والمراقبة:** تحديث `src/lib/errors/error-logger.ts` (المشترك مع `sentry-config.ts`) لتنقيح مسارات `provider-identity-documents`، وبيانات `data:image/...;base64,...`، ومفاتيح `national_id` / `passport_number` / `document_number` / `screening_report`.
- **عزل تام عن الملفات العامة والمحادثة الذكية:** استعلامات الملف العام لمقدم الخدمة (`PROVIDER_PUBLIC_COLUMNS` و`PublicProviderProfileViewModel`) وأدوات الشات بوت الذكي لا تصل إطلاقاً لجداول أو أعمدة الهوية، كما أن الإشعارات لا تتضمن أبداً أرقام وثائق أو ملاحظات داخلية أو درجات ذكاء اصطناعي.
- **سياسة الاحتفاظ والحذف والاستثناءات القانونية:** قابلة للتهيئة في `platform_settings` (`identity_verification_policy`: افتراضياً `90` يوماً للطلبات المعتمدة و`180` يوماً للمرفوضة/المعاد رفعها) مع علم `legal_hold` لاستثناء النزاعات القائمة أو متطلبات الاحتفاظ القانونية المصرح بها.
- **إخلاء مسؤولية الامتثال القانوني:** هذه الضوابط توفر أساساً تقنياً قوياً للخصوصية، **ولا تُعد إقراراً بامتثال قانوني كامل دون مراجعة قانونية متخصصة للقوانين المعمول بها في نطاق التشغيل.**

---

## 5. حدود الذكاء الاصطناعي وتقييم تكامل OpenRouter (AI Limitations)

### 5.1 نتائج فحص تكامل OpenRouter الحالي
- الإعداد الحالي في `.env.local` و`src/lib/env.ts` يستخدم `AI_BASE_URL=https://openrouter.ai/api/v1` والنموذج `AI_MODEL=openai/gpt-4o-mini`.
- يدعم `openai/gpt-4o-mini` إدخال الصور (`image_url`) والاستجابة المهيكلة (`json_object`)، لكن:
  1. يمكن تغيير `AI_MODEL` مستقبلاً إلى نموذج نصي فقط (مثل `llama-3.3-70b`)، لذلك تم فصل إعداد نموذج الرؤية المستقل (`IDENTITY_AI_MODEL`, `IDENTITY_AI_BASE_URL`, `IDENTITY_AI_API_KEY`) مع فحص صريح لقائمة النماذج الداعمة للرؤية (`isVisionCapableModel`).
  2. OpenRouter وسيط توجيه متعدد المزودين وقد تخضع الطلبات للتسجيل أو الاحتفاظ لدى بعض المزودين الفرعيين ما لم يُفعَّل التوجيه الخالي من الاحتفاظ (`zdr: true`, `data_collection: "deny"`) بالإضافة إلى إعدادات الخصوصية على مستوى الحساب واتفاقية معالجة البيانات (DPA) وموافقة المالك الصريحة.
- **القرار المطبّق:** إبقاء الفحص عبر الذكاء الاصطناعي الخارجي **معطّلاً افتراضياً** خلف بوابتين إلزاميتين (`IDENTITY_AI_EXTERNAL_ENABLED=false` و`IDENTITY_AI_PRIVACY_APPROVED=false`) إضافةً إلى إعداد قاعدة البيانات `identity_verification_policy.external_ai_screening_enabled = false`. يعمل النظام بالكامل حالياً عبر **الفحص المحلي للجودة والبنية + المراجعة البشرية اليدوية** دون نقل أي صورة هوية لأي طرف ثالث.

### 5.2 القيود الصارمة على الذكاء الاصطناعي
- لا يُعامل التحليل البصري أبداً كإثبات قاطع لصحة وثيقة صادرة عن جهة حكومية.
- يُمنع تماماً التعرف على الوجه، المطابقة البيومترية، استنتاج الصفات الحساسة، أو الرفض التلقائي لمقدم الخدمة.
- يُعامل أي نص داخل الصور أو ملف المستخدم كبيانات غير موثوقة (`<untrusted_*>`) مع تنقيح أي سلاسل رقمية طويلة قد تشبه أرقام وثائق من المخرجات.
- عند أي مهلة زمنية (`AI_TIMEOUT`) أو استجابة غير صالحة أو بلوغ الميزانية اليومية، ينتقل الطلب بأمان إلى طابور `technical_failure` أو `detailed_review` للمراجعة البشرية دون رفض تلقائي.

---

## 6. سير عمل المراجعة الإدارية (Review Workflow)

1. يختار مقدم الخدمة نوع الوثيقة (بطاقة شخصية بوجهين أمامي وخلفي، أو جواز سفر بصفحة البيانات والصورة)، ويوافق على إشعار الخصوصية، ويرفع الصور.
2. يفحص الخادم الصور (الحجم، Magic Bytes، Polyglot، الأبعاد، إزالة EXIF)، يرفعها إلى `provider-identity-documents` بمسار UUID، ويحفظ الطلب بإصدار متسلسل (`submission_version`) ومهمة فحص متكافئة (`idempotency_key`).
3. يُنفَّذ الفحص المحلي فوراً (أو عبر Cron عند أي عطل) ويصنّف الطلب في أحد الطوابير الأربعة (`ready_quick_review`, `detailed_review`, `resubmission_suggested`, `technical_failure`).
4. يفتح المراجع الحامل لصلاحية `identity:review` تبويب «توثيق الهوية» في `/admin/providers`، يفلتر حسب الحالة/الطابور/الأولوية/التاريخ/المراجع، يعيّن الطلب لنفسه أو لمراجع آخر مخوّل، يستعرض الصور عبر المسار الخادمي غير القابل للتخزين المؤقت وملخص الفحص الاسترشادي وسجل التدقيق.
5. يتخذ المراجع البشري قراراً فردياً منسوباً إليه (اعتماد، أو طلب إعادة رفع بتوجيهات إلزامية ≥ 10 أحرف، أو رفض بسبب إلزامي ≥ 10 أحرف)، فتُحدَّث الحالة ذرياً مع حماية تعارض التزامن وتُجدوَل مهلة الاحتفاظ ويُسجَّل التدقيق ويُرسَل إشعار مترجم لمقدم الخدمة.

---

## 7. نتائج الاختبارات والتحقق (Verification Results)

| الفحص / الاختبار | الأمر | النتيجة | الملاحظات |
| :--- | :--- | :--- | :--- |
| **تطابق الترجمات (AR/EN)** | فحص آلي + TypeScript `src/types/i18n.ts` | **PASS** | `4,374` مفتاحاً متطابقاً 100% بين `ar.json` و`en.json`. |
| **فحص الأنواع الصارم** | `npm run typecheck` | **PASS** | `0` أخطاء تحت `strict: true` و`noUncheckedIndexedAccess`. |
| **فحص جودة الكود وحدود المعمارية** | `npm run lint` | **PASS** | `0` أخطاء و`0` تحذيرات (مع التزام `no-restricted-imports`). |
| **اختبارات الوحدة والأمان** | `npm run test:unit` | **PASS** | **`290/290` اختباراً ناجحاً** (`77` مجموعة، منها `11` اختباراً جديداً شاملة لـ WP01: RBAC، الملفات الخبيثة وEXIF، بوابات الخصوصية وZDR، حقن الأوامر، حدود التكلفة، الاستجابات غير الصالحة، التراجع اليدوي، التزامن، عدم التسريب). |
| **بناء الإنتاج** | `npm run build` | **PASS** | بناء نظيف في `18.2s` لـ `95` صفحة ومساري API الجديدين مع عزل كامل لـ `node:crypto` عن حزم العميل. |
| **اختبارات Playwright الحية (قراءة فقط)** | `npx playwright test tests/e2e/identity-verification.spec.ts --project=desktop-chromium` | **PASS (`4/4`)** | تحققت حياً ضد خادم الإنتاج المبني من رفض الوصول غير المصادق لـ `/api/admin/identity/documents/*` (مع `no-store` و`nosniff`) و`/api/cron/process-identity-screening`، وإعادة توجيه الزوار من `/workspace?step=identity` و`/admin/providers?tab=identity`، وعدم طلب ملفات هوية في `/ar/register`. |
| **اختبارات الكتابة الحية على قاعدة Supabase + متصفح Chromium** | غير منفَّذة | **SKIPPED / UNVERIFIED** | لا توجد بيئة Staging معزولة، وتطبيق الهجرة `053` على الإنتاج محظور دون تفويض صريح، وثنائي متصفح Playwright غير مثبّت محلياً. |

---

## 8. المخاطر المتبقية (Unresolved Risks)

1. **فحص الجودة المحلي لا يقرأ النصوص (No Local OCR):** طالما بقي الذكاء الاصطناعي الخارجي معطلاً بانتظار موافقة الخصوصية، يبقى التحقق من تطابق الاسم وتاريخ الانتهاء يدوياً بالكامل بواسطة المراجع البشري (وهو سلوك آمن ومُعلن بوضوح داخل تقرير الفحص).
2. **إزالة EXIF بنمط Binary Chunk Stripping بدون إعادة ترميز بكسل كاملة:** تم حذف مقاطع EXIF/GPS/XMP/IPTC/COM/tEXt/eXIf بأمان بدون إضافة اعتماديات ثقيلة مثل `sharp`؛ إذا تطلبت البيئة لاحقاً إعادة ترميز بكسلات كاملة (Pixel Re-encoding) لمقاومة استغلال فاكّات التشفير المتقدمة، يمكن إضافة طبقة إعادة ترميز خادمية في حزمة لاحقة.
3. **جدولة Vercel Cron على الخطط المجانية:** تم ضبط `/api/cron/process-identity-screening` يومياً (`0 4 * * *`) في `vercel.json` متوافقة مع حدود Vercel Hobby، إضافة إلى التشغيل الفوري المحدود عند الإرسال وزر التشغيل اليدوي للمراجع؛ لتقليص زمن انتظار المعالجة عند تفعيل الذكاء الاصطناعي الخارجي بأحجام عالية يُوصى بجدولة متكررة كل 5–15 دقيقة عبر Vercel Pro أو مجدول خارجي مع `CRON_SECRET`.
4. **غياب بيئة Staging معزولة لاختبارات الكتابة التلقائية:** ما تزال اختبارات الكتابة الآلية (`E2E_ALLOW_WRITES=1`) بحاجة إلى مشروع Supabase تجريبي منفصل عن الإنتاج.

---

## 9. المتطلبات التشغيلية (Operational Requirements)

1. **تطبيق الهجرة `053` على Supabase:** ✅ **مكتمل ومُتحقَّق منه حياً** بتاريخ `2026-12-04` (`ocokitggghbaienhgqgs`).
2. **ضبط `CRON_SECRET` في Vercel:** ✅ **مكتمل ومُتحقَّق منه حياً** (`Production` و`Preview`).
3. **منح صلاحية `identity:review` للمراجعين المعتمدين:** يقوم `super_admin` عبر `/admin/roles` بمنح `identity:review` صراحةً فقط للأفراد المخولين بمراجعة وثائق الهوية (`super_admin` يحمل الصلاحية تلقائياً).
4. **قبل تفعيل الذكاء الاصطناعي الخارجي (اختياري ومغلق افتراضياً):**
   - التحقق القانوني والتقني من تفعيل سياسة عدم الاحتفاظ وعدم التدريب (Zero Data Retention) على حساب OpenRouter أو المزود المختار وتوقيع DPA إن لزم.
   - مراجعة إشعار الخصوصية للمستخدمين واعتماده قانونياً.
   - ضبط `IDENTITY_AI_EXTERNAL_ENABLED=true`, `IDENTITY_AI_PRIVACY_APPROVED=true`, `IDENTITY_AI_ZDR_REQUIRED=true`, `IDENTITY_AI_MODEL` (نموذج رؤية معتمد)، وتفعيل `external_ai_screening_enabled` في `platform_settings`.
5. **اختبارات قبول كتابية في بيئة Staging معزولة (مستقبلاً):** تشغيل اختبارات الرفع الحقيقي (بوثائق اصطناعية/مُنقّحة فقط)، التعيين، المعاينة، الاعتماد، الرفض، إعادة الرفع بإصدار `v2`، ومحاولة الوصول العابر للحسابات.
