# تقرير إعادة بناء المساعد الذكي متعدد المجالات — منصة دليلك | Dalilak

**تاريخ التنفيذ:** 2026-12-02  
**النطاق:** إصلاح جذري وإعادة بناء معمارية لمنطق فهم النوايا، وإدارة سياق المحادثة، ومحرك البحث والترتيب الدلالي، وواجهة الشات بوت في منصة **دليلك | Dalilak**.

---

## 1. سبب المشكلة الجذرية (Root Cause Analysis)

كشف الفحص المباشر للشفرة البرمجية وقاعدة البيانات الحقيقية في Supabase (`14` خدمة منشورة) عن **6 أسباب جذرية مترابطة** أدّت إلى السلوك الخاطئ السابق:

1. **غياب طبقة تصنيف النية (Intent Detection):** كان المحرك القديم (`dialog-engine.ts`) يعامل **كل رسالة غير تحية** على أنها طلب بحث عن خدمة (`SERVICE_DISCOVERY`)، فيحوّل أسئلة مثل *"عندي مشكلة في البرمجة"* أو *"مشكلة في تسجيل الدخول"* أو *"قانون نيوتن الثاني"* مباشرة إلى استعلام بحث في قاعدة بيانات الخدمات.
2. **تراكم حقول البحث دون تصفير عند تغيير الموضوع (Sticky Monotonic Slots):** كانت دالة `extractAndMergeCustomerSlots` تحتفظ بـ `categorySlug` و`needSummary` و`subjectOrSpecialty` و`keywords` من الرسالة الأولى ولا تستبدلها أبداً (`if (!next.categorySlug)`، `if (!next.needSummary)`). لذلك عندما يسأل المستخدم عن مشكلة برمجية ثم ينتقل لمشكلة تسجيل الدخول ثم يطلب مدرس رياضيات، كان النظام يعيد تنفيذ **نفس البحث الأول** ويعيد نفس الـ 4 مقدمين.
3. **التراجع العشوائي لكامل التصنيف الأب (`Stage 1b / Stage 2`) وتجاوز فحص الملاءمة بـ `categoryExact`:**
   - في `src/features/ai/recommendations/queries.ts` كان النظام عند فشل البحث النصي ينفّذ استعلاماً فارغاً (`query: ""`) على كامل التصنيف الأب (مثل `technical-services`)، مما يجلب جميع الـ 4 خدمات في التصنيف بما فيها خدمة مصمم شعارات (`Designer — تصميم Logo او عروض تقديميه او مواقع`) التي صُنِّفت بالخطأ تحت الخدمات التقنية!
   - في `src/features/ai/recommendations/scoring.ts` كان الشرط `hasRelevantSignal` يقبل أي خدمة لمجرد أن `categoryExact === true` حتى لو كان تطابق النص والمهارات = `0`.
4. **اختلاط مهارات مقدم الخدمة متعدد الخدمات بين خدماته:** مقدم خدمة مثل **أ. سامي العبسي** يملك خدمتين منفصلتين (*دروس رياضيات وفيزياء* و*دورة لغة إنجليزية*) ومهارات ملفه تجمع بينهما؛ فكان الفحص السابق يقرأ مهارات الملف الشخصي فتتسرب دورة اللغة الإنجليزية داخل بحث *مدرس رياضيات*.
5. **غياب محرك توليد إجابات محادثة حقيقية للأسئلة العامة وحل المشكلات:** كانت `service.ts` تستخدم النموذج اللغوي لاستخراج الحقول (`JSON slots`) فقط ولم تكن تولّد إجابات معرفية أو خطوات تشخيص وحل مشكلات برمجية وتعليمية ومهنية.
6. **احتفاظ الواجهة ببطاقات النتائج القديمة (`Stale UI Cards`):** لم تكن الواجهة تملك معرّف بحث مستقل (`activeSearchId`) ولا إشارة `clearPreviousResults`، فتبقى بطاقات البحث السابق ظاهرة أثناء التحميل أو بعد انتقال المستخدم إلى موضوع مختلف أو سؤال عام.

---

## 2. التعديلات التي عالجت المشكلة (البنية المعمارية الجديدة بـ 6 خدمات منفصلة)

تمت إعادة بناء النظام بفصل واضح للمسؤوليات داخل `src/features/ai/customer/` و`src/features/ai/recommendations/`:

```mermaid
flowchart LR
  User["رسالة المستخدم"] --> Guard["تنظيف الإدخال وحماية Prompt Injection"]
  Guard --> Intent["1. Intent Detection Service<br/>(intent-detector.ts)"]
  Intent --> Context["2. Context Management Service<br/>(context-manager.ts)"]
  Context -->|GENERAL_QUESTION / PROBLEM_SOLVING / CLARIFICATION / OTHER| RespGen["6. Response Generation Service<br/>(response-generator.ts)<br/>(0 بطاقات خدمات)"]
  Context -->|SERVICE_DISCOVERY / SERVICE_COMPARISON / Service FOLLOW_UP| Dialog["Progressive Slot Controller<br/>(dialog-engine.ts)"]
  Dialog -->|معلومة ناقصة| AskOne["سؤال توضيحي واحد فقط"]
  Dialog -->|جاهز للبحث| Search["4. Service Search Service<br/>(service-search.ts)<br/>معرّف بحث مستقل searchId"]
  Search --> Rec["5. Recommendation Service<br/>(queries.ts + scoring.ts)<br/>بيانات Supabase الفعلية"]
  Rec --> RespSvc["6. Response Generation Service<br/>ملخص / مقارنة مبنية على DB فقط"]
  RespGen --> UI["واجهة المحادثة (Popup + /assistant)<br/>عزل النتائج القديمة عبر activeSearchId"]
  RespSvc --> UI
```

1. **AI Conversation Service (`src/features/ai/customer/service.ts`):** المنسّق الرئيسي لدورة معالجة الرسائل الستة مع احترام كامل لسياسات الأمان وعدم تخزين نصوص المحادثات في قاعدة بيانات Supabase (حمايةً للخطة المجانية).
2. **Intent Detection Service (`src/features/ai/customer/intent-detector.ts`):** تصنيف منظم وموثّق عبر `Zod` للنية والمجال وتغيير الموضوع (`isTopicChange`).
3. **Context Management Service (`src/features/ai/customer/context-manager.ts`):** إدارة `ConversationContextState` وتصفير حالة البحث فور تغيير الموضوع أو الانتقال لسؤال عام/حل مشكلة.
4. **Service Search Service (`src/features/ai/customer/service-search.ts` و`search-criteria.ts`):** بناء معايير بحث نظيفة خالية من كلمات الحشو (Stopwords) وترتيب الأولوية للتخصص/التقنية، وتوليد معرّف بحث فريد `searchId` وبصمة معايير `criteriaFingerprint` في كل عملية بحث.
5. **Recommendation Service (`src/features/ai/recommendations/queries.ts` و`scoring.ts`):** تشديد بوابة الملاءمة على مستوى الخدمة نفسها (`serviceOwnText`) لمنع تسرّب المصممين أو الدورات غير المطابقة أو الخدمات العشوائية، مع إزالة التراجع الأعمى لكامل التصنيف الأب.
6. **Response Generation Service (`src/features/ai/customer/response-generator.ts`):** توليد إجابات حقيقية متعددة المجالات (عبر نموذج اللغة السحابي عند توفر `AI_API_KEY` + محرك معرفي وتشخيصي ثنائي اللغة غني للأسئلة التقنية والتعليمية والمهنية واليومية في الوضع الاحتياطي)، مع ملخصات ومقارنات مستندة حصرياً إلى سجلات قاعدة البيانات الفعلية عند البحث عن الخدمات.

---

## 3. طريقة فهم النوايا (Intent Detection)

يتم تحليل كل رسالة وإنتاج مخرج منظم مُتحقَّق منه بـ `Zod` (`intentAnalysisAiOutputSchema`) يحدد إحدى النوايا السبع:

| النية | السلوك والتوجيه | هل تبحث في الخدمات؟ |
|---|---|---|
| `GENERAL_QUESTION` | إجابة معرفية/تعليمية/مهنية/يومية مباشرة (مثل قانون نيوتن، React مقابل Next.js، السيرة الذاتية، تنظيم الوقت) | ❌ أبداً |
| `PROBLEM_SOLVING` | تحليل المشكلة وتقديم خطوات تشخيص وعلاج عملية (مثل مشكلة برمجية أو خطأ تسجيل الدخول في Supabase) | ❌ أبداً |
| `SERVICE_DISCOVERY` | طلب صريح للعثور على خدمة أو مقدم خدمة (مثل *أريد مدرس رياضيات*، *أريد مبرمجاً*، *أحتاج كهربائياً*) | ✅ بعد اكتمال المعايير |
| `SERVICE_COMPARISON` | مقارنة خدمات أو مقدمي خدمات فعليين من حيث السعر أو التقييم أو التوثيق | ✅ فوراً من DB |
| `FOLLOW_UP` | متابعة لنفس الموضوع النشط (يرث مسار المحادثة الحالي سواء كان حل مشكلة أو استكمال معايير خدمة مثل *حضوري* أو *أستخدم Next.js*) | فقط إذا كان المسار النشط بحثاً عن خدمة |
| `CLARIFICATION` | تحية أو طلب غامض يحتاج توضيحاً مختصراً | ❌ أبداً |
| `OTHER` | شكر أو أسئلة تعريفية حول قدرات المساعد | ❌ أبداً |

- **تحسين التطبيع العربي والتقني:** تمت معالجة تطبيع الهمزة على ياء في `normalizeSearchText` (`كهربائي` ← `كهربايي`، `مبتدئ` ← `مبتدي`، `قوائم` ← `قوايم`) ومعالجة النقطة في أسماء التقنيات (`Next.js` ← `next js`) لضمان دقة المطابقة بالعربية والإنجليزية.
- **حماية مزدوجة:** حتى عند استخدام LLM السحابي، يتم التحقق من عدم اختراع أي `categorySlug` خارج قاعدة البيانات، ومنع أي نية غير خدمية من تفعيل `wantsServiceSearch`.

---

## 4. طريقة إدارة سياق المحادثة والذاكرة

- يحمل كل حوار كائناً منظماً ومحدود الحجم (`ConversationContextState`) يشمل: `sessionId`, `activeMode`, `activeIntent`, `activeTopic`, `activeDomain`, `conversationSummary`, `activeSearchId`, `activeSearchFingerprint`, `activeSlots`, `lastAskedSlot`.
- **التمييز الدقيق بين المتابعة وتغيير الموضوع والطلب المستقل:**
  - **المتابعة (`FOLLOW_UP`):** مثل `أريد مدرس رياضيات` ← `حضوري` ← `تعز`، أو `أريد مبرمجاً` ← `أستخدم Next.js` — يحتفظ بسياق البحث الحالي فقط ويثري معاييره.
  - **تغيير الموضوع (`isTopicChange = true`):** مثل الانتقال من `أريد مدرس رياضيات` إلى `عندي مشكلة في البرمجة` أو من `مشكلة تسجيل الدخول` إلى `أريد مدرس رياضيات` — يُصفّر `activeSlots` و`activeSearchId` فوراً ويُعيد `clearPreviousResults = true` ويمنع إرسال رسائل الموضوع القديم إلى النموذج (`selectRelevantHistoryForModel`).
  - **طلب خدمة جديد مستقل:** مثل `أريد مصمماً` ← `أريد كهربائياً` أو `مبرمج` ← `مدرس رياضيات` — يبدأ من `EMPTY_CUSTOMER_SLOTS` تماماً دون أي تسرّب كلمات مفتاحية أو تصنيفات قديمة.
- **عدم تضخيم نافذة النموذج:** يُرسَل بحد أقصى آخر `6` رسائل ذات صلة بالموضوع الحالي فقط مع ملخص مضغوط (`≤ 380` حرفاً).

---

## 5. طريقة منع تكرار نتائج البحث وتسرب النتائج القديمة

1. **معرّف بحث فريد (`searchId = crypto.randomUUID()`):** يُولَّد لكل عملية بحث جديدة في `executeIsolatedServiceSearch`.
2. **بصمة معايير شاملة (`criteriaFingerprint`):** تجزئة SHA-256 تشمل جميع المعايير المؤثرة (`queryText`, `keywords`, `categorySlug`, `subcategorySlug`, `deliveryType`, `city`, `area`, `maxBudget`, `currencyCode`, `limit`).
3. **منع الـ Cache بين النوايا المختلفة:** كل استعلام ينفَّذ مباشرة على قاعدة البيانات الحقيقية دون إعادة استخدام نتائج طلب سابق (`Cache-Control: no-store`).
4. **بوابة ملاءمة على مستوى الخدمة (`passesDomainSanityCheck` + `extractMeaningfulSearchTokens`):**
   - إزالة جميع كلمات الحشو العربية والإنجليزية (`عندي`, `مشكلة`, `أريد`, `في`, `help`, `problem`, ...).
   - فحص عنوان ووصف الخدمة نفسها (`serviceOwnText`) حتى لا يتسرب مصمم شعارات إلى بحث المبرمجين، ولا تتسرب دورة لغة إنجليزية لمقدم خدمة متعدد الخدمات إلى بحث مدرس رياضيات، ولا يتسرب مطور مصنّف خطأً تحت التعليم إلى بحث الدروس الخصوصية.
   - توسيع البحث القريب (`Stage 2`) يُرخي الموقع أو طريقة التقديم أو الميزانية فقط دون التخلي عن التخصص المطلوب أبداً.
5. **عزل كامل في الواجهة (`floating-ai-chatbot-widget.tsx` و`customer-assistant-workspace.tsx`):**
   - تُمسح النتائج المعروضة فوراً عند بدء إرسال رسالة جديدة (لا تظهر نتائج قديمة أثناء التحميل).
   - تُربط بطاقات مقدمي الخدمات حصرياً بـ `activeSearchId` الحالي وتُزال عند `clearPreviousResults: true` أو عند الانتقال إلى سؤال عام أو بحث جديد، مع فصلها بصرياً عن فقاعة الرد النصي وإخفاء شريط معايير البحث خارج وضع البحث عن الخدمات.

---

## 6. الملفات الجديدة والمعدّلة

### ملفات جديدة (5 ملفات)
- `src/features/ai/customer/intent-detector.ts` — خدمة كشف وتصنيف النوايا وتغيير الموضوع.
- `src/features/ai/customer/context-manager.ts` — خدمة إدارة سياق المحادثة وعزل الذاكرة.
- `src/features/ai/customer/search-criteria.ts` — مُنشئ معايير البحث الدلالية الخالية من كلمات الحشو.
- `src/features/ai/customer/service-search.ts` — خدمة البحث المستقل بمعرّف `searchId` فريد.
- `src/features/ai/customer/response-generator.ts` — خدمة توليد الإجابات متعددة المجالات والملخصات/المقارنات المرتبطة بقاعدة البيانات.

### ملفات معدّلة (13 ملفاً)
- `src/features/ai/customer/schemas.ts` — إضافة مخططات Zod للنوايا السبع وسياق المحادثة ومعرّفات البحث المستقلة.
- `src/features/ai/customer/dialog-engine.ts` — إضافة التصفير التلقائي عند تبدل التخصص، ودعم تطبيع العربية (`كهربائي`، `Next.js`)، وسؤال توضيحي ذكي لطلبات المبرمج العامة.
- `src/features/ai/customer/service.ts` — إعادة بناء المنسّق الكامل لدورة المعالجة (6 مراحل).
- `src/features/ai/recommendations/types.ts` — إضافة `searchId` و`criteriaFingerprint`.
- `src/features/ai/recommendations/scoring.ts` — إضافة `AI_SEARCH_STOPWORDS`، `extractMeaningfulSearchTokens`، `buildRecommendationCriteriaFingerprint`، و`passesDomainSanityCheck` على مستوى الخدمة.
- `src/features/ai/recommendations/queries.ts` — إزالة التفريغ العشوائي لكامل التصنيف الأب، وإضافة البحث الدلالي العابر للتصنيفات مع ربط `searchId`.
- `src/features/ai/customer/components/floating-ai-chatbot-widget.tsx` — عزل النتائج عبر `activeSearchId`، فصل النص عن البطاقات، إخفاء المعايير في الأسئلة العامة، زر موضوع جديد، وحالتي التفكير/البحث.
- `src/features/ai/customer/components/customer-assistant-workspace.tsx` — نفس ضمانات عزل النتائج وإدارة السياق في صفحة `/[locale]/assistant`.
- `src/lib/ai/config.ts` — رفع حد محادثات الزوار إلى `40` رسالة/10 دقائق (`60` للمستخدمين المسجلين) لدعم الحوارات الطويلة متعددة المواضيع.
- `messages/ar.json` و`messages/en.json` — إضافة مفاتيح `states.thinking` و`customer.newTopicButton` و`customer.matchingResultsLabel` وأمثلة متعددة المجالات بتطابق 100%.
- `tests/unit/register-aliases.mjs` — إضافة دعم `next/cache` لاختبارات الوحدة.
- `tests/unit/ai-customer-assistant.test.ts` و`tests/e2e/ai-assistant.spec.ts` — إضافة اختبارات شاملة للسيناريوهات الستة الإلزامية.

---

## 7. الاختبارات ونتائج تشغيلها

| الأمر / الاختبار | النتيجة | التفاصيل |
|---|---|---|
| `npm run typecheck` | ✅ **ناجح (0 أخطاء)** | تحقق صارم من TypeScript ومفاتيح `messages/ar.json` و`messages/en.json`. |
| `npm run lint` | ✅ **ناجح (0 أخطاء، 0 تحذيرات)** | يشمل فحص الحدود المعمارية للاستيرادات (`eslint.config.mjs`). |
| `npm run test:unit` | ✅ **ناجح (199 / 199 اختبار، 57 مجموعة)** | يشمل اختبارات وحدة للسيناريوهات الستة (تغيير المجال، الأسئلة العامة، البحث التدريجي، المتابعة مع `Next.js`، منع تكرار النتائج بالاتجاهين، عدم وجود نتائج، ومنع تسرّب دورة الإنجليزي ومصمم الشعارات). |
| `npm run build` | ✅ **ناجح (93 صفحة ثابتة + كل مسارات API)** | بناء إنتاجي كامل وسريع (18.2s). |
| `Playwright E2E` (`ai-assistant.spec.ts` + `security.spec.ts`) | ✅ **ناجح (26 / 26 اختبار على Desktop + Mobile Pixel 5)** | اختبار حي ضد قاعدة بيانات Supabase الحقيقية يثبت نجاح السيناريوهات 1–6 عبر HTTP وداخل نافذة الشات بوت العائمة و`/ar/assistant` و`/en/assistant` دون أي بيانات وهمية. |

---

## 8. المشكلات المتبقية ونقاط التشغيل

1. **تفعيل مفتاح النموذج السحابي (`AI_API_KEY`):** المتغير `AI_API_KEY` غير مضاف حالياً في `.env.local`؛ النظام يعمل الآن بدقة كاملة في جميع السيناريوهات الستة والمجالات التقنية والتعليمية والمهنية واليومية عبر المحرك الهجين، وعند إضافة `AI_API_KEY` (مثل OpenRouter أو OpenAI) سيُفعّل التوليد اللغوي الحر الكامل لكل سؤال مفتوح تلقائياً دون أي تعديل في الكود.
2. **ملاحظة بيانات الكتالوج (اختيارية للإدارة):** توجد في قاعدة البيانات الحالية خدمتان مصنّفتان في تصنيف أب غير مطابق (خدمة *تطوير تطبيقات ومواقع الويب* تحت *الخدمات التعليمية*، وخدمة *تصميم Logo* تحت *الخدمات التقنية*). محرك البحث المُعاد بناؤه يتعامل معهما بذكاء حالياً (فيعثر على المبرمج ويستبعد مصمم الشعارات من نتائج المبرمجين)، ويُنصح بتصحيح تصنيفهما من لوحة الإدارة لاحقاً لتحسين دقة التصفح التقليدي أيضاً.
