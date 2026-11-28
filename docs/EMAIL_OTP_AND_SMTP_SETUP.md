# إعداد بريد التحقق المخصص (SMTP) ورمز التحقق المكوّن من 4 أرقام — دليلك | Dalilak

توثّق هذه الورقة خطوات تفعيل إرسال رموز التحقق الرقمية المكوّنة من **4 أرقام (`OTP`)** لمنصة **دليلك | Dalilak** بأمان تام دون تخزين أي كلمات مرور أو أسرار في الكود أو مستودع Git.

---

## 1. آلية التحقق الآمنة (4 أرقام + جلسة Supabase Auth حقيقية)
- يفرض **Supabase Auth** أصلياً حداً أدنى يبلغ **6 أرقام** لمتغير `Email OTP Length` (`Must be greater or equal to 6`).
- لتحقيق شرط **4 أرقام** بأمان تام مع الحفاظ على جلسات **Supabase Auth** الحقيقية:
  1. يولّد الخادم رمزاً عشوائياً مشفراً من 4 أرقام ويخزّن **الهاش فقط (HMAC-SHA256 + Salt)** في جدول `public.email_otp_challenges` المحمي بـ RLS والمقيّد بصلاحية `service_role` فقط.
  2. صلاحية الرمز **5 دقائق**، مع حد أقصى **5 محاولات** ومدة انتظار **60 ثانية** بين كل إرسال وحد أقصى 5 رسائل في الساعة.
  3. تُرسل الرسالة مباشرة عبر خادم SMTP أو Resend بتصميم **دليلك | Dalilak** وتحتوي على الرمز الرقمي فقط (دون أي رابط Magic Link أو تحويل إلى Vercel).
  4. عند نجاح التحقق، يستهلك الخادم الرمز لمرة واحدة ويصدر رمز جلسة خادمي يتحقق منه عبر `supabase.auth.verifyOtp({ token_hash, type: 'magiclink' })` لتثبيت كوكيز جلسة `@supabase/ssr` الحقيقية.

---

## 2. متغيرات البيئة المطلوبة (على الخادم فقط — `.env.local` و Vercel)

> **تحذير أمني:** لا تضع أي كلمة مرور أو مفتاح API في الكود أو بأي متغير يبدأ بـ `NEXT_PUBLIC_`.

### الخيار (أ): Gmail SMTP (باستخدام Google App Password من 16 حرفاً)
1. فعّل **التحقق بخطوتين (2-Step Verification)** على حساب البريد المخصص للإرسال (مثلاً `noreply@dalilak.example`).
2. افتح `https://myaccount.google.com/apppasswords` وأنشئ كلمة مرور تطبيق باسم `Dalilak OTP Auth`.
3. أضف المتغيرات التالية في `.env.local` (محلياً) وفي **Vercel → Settings → Environment Variables** (لـ Production):
   - `SMTP_HOST=smtp.gmail.com`
   - `SMTP_PORT=465`
   - `SMTP_USER=noreply@dalilak.example`
   - `SMTP_PASS=<كلمة مرور التطبيق المكونة من 16 حرفاً>`
   - `SMTP_FROM_EMAIL=noreply@dalilak.example`
   - `SMTP_FROM_NAME=دليلك | Dalilak`

### الخيار (ب): Resend API
- `RESEND_API_KEY=<مفتاح Resend السري>`
- `RESEND_FROM_EMAIL=noreply@dalilak.example`
- `SMTP_FROM_NAME=دليلك | Dalilak`

---

## 3. تفعيل Custom SMTP في لوحة تحكم Supabase (اختياري لبريد استعادة كلمة المرور)
لتحرير قوالب رسائل استعادة كلمة المرور في Supabase Dashboard (`Authentication → Emails → SMTP Settings`):
- فعّل **Enable Custom SMTP** وأدخل نفس بيانات SMTP (`smtp.gmail.com` / `465` / `noreply@dalilak.example` / App Password) مع **Sender name:** `منصة دليلك | Dalilak`.
- بعد التفعيل تُفتح صفحة **Email Templates** تلقائياً ويمكن لصق محتوى [`supabase/templates/confirm_signup.html`](../supabase/templates/confirm_signup.html) و[`supabase/templates/magic_link.html`](../supabase/templates/magic_link.html).
