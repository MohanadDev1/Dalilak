# تقرير تحقيق وإصلاح فشل بوابة الجودة CI (الالتزام `a89c516`)

## 1. ملخص المشكلة
فشلت بوابة الجودة في GitHub Actions (`.github/workflows/ci.yml`) عند مرحلة **اختبارات الوحدة (`npm run test:unit`)** بعد الالتزام `a89c516`، بينما نجحت خطوات إعداد Node.js 24، تثبيت الحزم، تطابق مفاتيح الترجمة (`ar.json` / `en.json`)، فحص الأنواع (`tsc --noEmit`)، وفحص `ESLint`، وتم تخطي بناء الإنتاج (`npm run build`) بسبب فشل الاختبارات.

---

## 2. إعادة الإنتاج والسبب الجذري
تمت إعادة إنتاج الفشل محلياً على **Node.js v24.16.0** باستخدام الأمر المطابق للـ CI:
```bash
npm run test:unit
```
- **النتيجة قبل الإصلاح:** `440` اختباراً (نجح `439` وفشل `1`).
- **الاختبار الفاشل:**
  `AUDIT-08 (P2): ProviderCard and directory grid items enforce min-w-0 to prevent 320px horizontal overflow`
  في الملف: `tests/unit/wp04-security-integration-audit.test.ts` (السطر 184).

### السبب الجذري
- **تصنيف السبب:** توقعات اختبار قديمة (Outdated Test Expectation) — وليس خللاً في التطبيق الفعلي.
- خلال تنفيذ تحسينات **UX02**، تم توحيد بطاقات مقدمي الخدمات باستخراج الإطار المشترك `SharedProviderCardFrame` في `src/features/providers/components/provider-card-shared.tsx`، والذي يفرض `CardHoverSurface className={cn("h-full w-full min-w-0", className)}` بشكل سليم.
- في المقابل، بقي الاختبار في `tests/unit/wp04-security-integration-audit.test.ts` يقرأ ملف `src/features/providers/components/provider-card.tsx` مباشرة ويبحث عن `CardHoverSurface className={cn("h-full w-full min-w-0"` بداخله بدلاً من التحقق من تفويضه إلى `SharedProviderCardFrame` ووجود القيد في `provider-card-shared.tsx`.

---

## 3. الإصلاح المنفّذ
تم تحديث الاختبار في `tests/unit/wp04-security-integration-audit.test.ts` (دون إضعاف أو تعطيل أي شرط) ليتحقق من:
1. استخدام `ProviderCard` للمكوّن المشترك `<SharedProviderCardFrame ... />`.
2. فرض `SharedProviderCardFrame` في `src/features/providers/components/provider-card-shared.tsx` للصنف `CardHoverSurface className={cn("h-full w-full min-w-0"`.
3. الحفاظ على فحوصات `min-w-0` في `public-providers-directory.tsx` و`featured-providers.tsx`.

---

## 4. نتائج التحقق المحلي الكامل
- **تطابق مفاتيح الترجمة (`ar.json` ↔ `en.json`):** نجح (`5518` مفتاحاً متطابقاً).
- **فحص الأنواع (`npm run typecheck`):** نجح (`exit 0`، `0` أخطاء).
- **فحص `ESLint` (`npm run lint`):** نجح (`exit 0`، `0` أخطاء).
- **اختبارات الوحدة (`npm run test:unit`):** نجح بالكامل (**`440 / 440`** اختباراً عبر `123` مجموعة، `0` فشل).
- **بناء الإنتاج (`npm run build`):** نجح (`exit 0`، `Compiled successfully`، وتوليد `115 / 115` صفحة ثابتة دون أخطاء).
