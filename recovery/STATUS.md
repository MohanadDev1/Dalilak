# سجل الاستعادة

المصدر `b0235259805fc669abbb6a8aad5e78fd150c0113`. آخر تحديث: `2026-12-17`. الفرع المعتمد: `rebuild/laravel-v2` على `MohanadDev1/Dalilak` (نقطة الحفظ الأولية الموثّقة على GitHub: `772e2b10f8b2991af2051c146b153998cd2b19bb`). احتفظ ببصمة commit النهائي بعد الرفع في رد المرحلة، ولا تُنشئ commit دائريًا لتخزين بصمته داخله.

| المرحلة | حالة التنفيذ والتحقق |
|---|---|
| R01 | مكتملة محليًا ومختبرة (مع بقاء `F-001` مُعلَّمة `partial` حتى تغطية السلوك في المراحل اللاحقة). بيئة معزولة PHP 8.4.29 + Composer 2 + PostgreSQL 17.12 + Node 24.24.0؛ PHPUnit `17/17` (`228` تحققًا) بدور `dalilak_reader`، و`verify-local.sql` + `verify-constraints.sql` (`T-DB-02`) ناجحان؛ ويب `489/489` وحدة + `typecheck` + `lint` + `build` + تكافؤ `5,759` مفتاح ترجمة + `smoke-web.mjs` + اختبار HTTP حي لمحوّل `/api/time` وفشله الصريح `503` وفحص الجاهزية وترويسات CSP Nonce. جرد 204 دوال في `recovery/evidence/function-inventory.csv` دون منح `EXECUTE` لـ `dalilak_reader`. عقد `backend/openapi/openapi.yaml` وCI للويب وPHP/PostgreSQL/Redis وتشغيل محلي متكرر `scripts/recovery-local.mjs`. |
| R02 | جاهز للبدء — الخطوة التالية الدقيقة: تنفيذ المصادقة والجلسات وOTP والتسجيل والاستعادة والملف الشخصي وفق `recovery/prompts/R02.md` و`recovery/work/R02.json`. |
| R03 | قراءة التصنيفات والمناطق تعمل في Laravel، بقية الكتالوج والربط معلّقان |
| R04–R09 | مخطط البيانات موجود، الأعمال والتكامل والاختبارات معلّقة |
| R10 | إزالة الاعتماد الحي على Supabase معلّقة |
| R11 | بروفة محلية وقبول شامل معلّقان |
| R12 | مؤجلة. تحتاج قرار تشغيل منفصل ونسخًا موثوقة وبيئة إنتاج جاهزة |

## ملاحظات وعوائق مفتوحة بعد R01
- **Redis المحلي على Windows:** تم اختبار فشل Redis (`503`) محليًا وتهيئة `file` cache + lock + `HealthCheckSmokeJob` محليًا، بينما يغطي مسار CI (`backend-verify`) فحص الجاهزية الحي مقابل خدمة `redis:7-alpine`.
- **اعتماد الحسابات:** لم يتم ربط الحسابات أو تبديل الويب الافتراضي عن Supabase في R01 التزامًا بالخطة؛ محوّل `/api/time` مضبوط على التعطيل الافتراضي (`DALILAK_LARAVEL_TIME_ADAPTER_ENABLED=false`).
- **الملفات التالية المتوقعة في R02:** خدمات المصادقة والجلسات (`Sanctum`) وOTP ومعاملة إنشاء `users` + `profiles` وتحديث عقد `backend/openapi/openapi.yaml` ومحوّلات Next.js BFF للمصادقة والملف الشخصي.
