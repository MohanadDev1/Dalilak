# سجل الاستعادة

المصدر `b0235259805fc669abbb6a8aad5e78fd150c0113`. آخر تحديث: `2026-12-18`. الفرع المعتمد: `rebuild/laravel-v2` على `MohanadDev1/Dalilak` (نقطة الحفظ الأولية الموثّقة على GitHub: `772e2b10f8b2991af2051c146b153998cd2b19bb`). احتفظ ببصمة commit النهائي بعد الرفع في رد المرحلة، ولا تُنشئ commit دائريًا لتخزين بصمته داخله.

| المرحلة | حالة التنفيذ والتحقق |
|---|---|
| R01 | مكتملة محليًا ومختبرة (مع بقاء `F-001` مُعلَّمة `partial` حتى تغطية السلوك في المراحل اللاحقة). بيئة معزولة PHP 8.4.29 + Composer 2 + PostgreSQL 17.12 + Node 24.24.0؛ PHPUnit `17/17` (`228` تحققًا) بدور `dalilak_reader`، و`verify-local.sql` + `verify-constraints.sql` (`T-DB-02`) ناجحان؛ ويب `489/489` وحدة + `typecheck` + `lint` + `build` + تكافؤ `5,759` مفتاح ترجمة + `smoke-web.mjs` + اختبار HTTP حي لمحوّل `/api/time`. |
| R02 | مكتملة محليًا ومختبرة (`F-008`–`F-017` كلها `local-verified`، وجميع عمليات API الـ 14 `local-tested`). أدوار PostgreSQL مقيّدة (`dalilak_auth` و`dalilak_app IN ROLE dalilak_member` كلاهما `NOBYPASSRLS`) مع دوال `app_private.*` مدقّقة وتحصين `public.is_active_admin()` دون المساس بعدد جداول RLS (`41`) أو سياسات `public` (`113`). اختبارات PHPUnit `25/25` (`447` تحققًا، تشمل سباق OTP متزامن بـ 8 عمليات `T-CONC-01` وبصمات bcrypt `$2a$` وعزل RLS المجمّع). اختبارات ويب `500/500` وحدة + `typecheck` + `lint` + `build` + تكافؤ `5,759` مفتاحًا + توحيد تسجيل الخروج (`serverSignOutAction`) في القوالب الأربعة دون SDK المتصفح + اختبار HTTP حي كامل (`8/8`) بين PG17 وLaravel وNext.js بوضع `DALILAK_AUTH_ADAPTER_ENABLED=true` وبدون أي متغيرات Supabase + فحص الويب الافتراضي `smoke-web.mjs`. |
| R03 | جاهز للبدء — الخطوة التالية الدقيقة: تنفيذ الكتالوج العام، الصفحة الرئيسية، سياسة التشغيل، البحث المفهرس (`pg_trgm`)، دليل مقدمي الخدمة والمفضلة الخاصة بالمستخدم وفق `recovery/prompts/R03.md` و`recovery/work/R03.json`. |
| R04–R09 | مخطط البيانات موجود، الأعمال والتكامل والاختبارات معلّقة |
| R10 | إزالة الاعتماد الحي على Supabase معلّقة |
| R11 | بروفة محلية وقبول شامل معلّقان |
| R12 | مؤجلة. تحتاج قرار تشغيل منفصل ونسخًا موثوقة وبيئة إنتاج جاهزة |

## ملاحظات وعوائق مفتوحة بعد R02
- **العلم الافتراضي لـ R02:** يظل `DALILAK_AUTH_ADAPTER_ENABLED=false` افتراضيًا لحماية الويب الحي ومنع الكتابة المزدوجة أو الخلط بين مخازن الهوية، ويتم تفعيله محليًا في بيئة الاستعادة المعزولة (`DALILAK_AUTH_ADAPTER_ENABLED=true` + `DALILAK_API_BASE_URL`).
- **Redis المحلي على Windows:** يظل اختبار Redis الحي (`redis:7-alpine`) مغطًّى تلقائيًا في مسار CI (`backend-verify` المُحدَّث لدعم أدوار وقواعد R02 `dalilak_auth`/`dalilak_app`/`dalilak_test`).
- **توافق Flutter المستقبلي:** جميع عمليات المصادقة والملف الشخصي الـ 14 موثّقة في `backend/openapi/openapi.yaml` برموز Sanctum قابلة للإلغاء لكل جهاز (`deviceName` و`allDevices`) ورفع متعدد الأجزاء `multipart/form-data` للصورة الشخصية عبر مسار عام خالٍ من الروابط الرمزية (`/storage/avatars/{userId}/{filename}`).
