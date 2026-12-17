# نواة دليلك المحلية

هذا الجزء يعمل مستقلاً عن Next.js. يستخدم Laravel 13.48 وSanctum 4.5 وPostgreSQL 17. لم تُفعَّل مصادقة المستخدمين أو صلاحيات الكتابة من HTTP بعد. لا تستخدمه في الإنتاج. الشيفرة والـ lock موجودان. ملفات vendor وبيانات التشغيل تُنشأ محليًا.

## التشغيل لمرة أولى

استخدم عنقود PostgreSQL 17 جديدًا ومعزولًا بهذا المشروع، يُفضّل على واجهة loopback. يحتاج pg_trgm وpgcrypto المتاحين محليًا. اختر PHP 8.4 CLI مع mbstring وpdo_pgsql وDOM وXML وملحقات Composer المعتادة. الأوامر التالية من مجلد backend على PowerShell.

1. نفّذ مرة واحدة فقط في العنقود المحلي الجديد. سيطلب psql تعيين كلمتي مرور مختلفتين لمالك الإنشاء وقارئ التطبيق. يمنع الملف الكتابة فوق أدوار أو قاعدة تحمل الاسم نفسه.

    psql -X -h 127.0.0.1 -U postgres -d postgres -f database/sql/bootstrap.psql

2. نفّذ الأوامر التالية بعد التحقق من عدم وجود .env سابق. لا تستبدل ملف إعدادات موجودًا.

    composer install --no-interaction --prefer-dist
    Copy-Item .env.example .env
    php artisan key:generate

3. اضبط DB_PASSWORD محليًا في .env لكلمة مرور dalilak_reader فقط. استخدم بيانات المالك مؤقتًا عبر عملية PowerShell أثناء الهجرة. لا تنسخ كلمات المرور إلى المحادثة.

    $env:DB_USERNAME = 'dalilak_owner'
    $env:DB_PASSWORD = [System.Net.NetworkCredential]::new('', (Read-Host 'Local owner password' -AsSecureString)).Password
    try {
        php artisan migrate --no-interaction
        if ($LASTEXITCODE -ne 0) { throw 'Migration failed' }
        php artisan db:seed --no-interaction
        if ($LASTEXITCODE -ne 0) { throw 'Seed failed' }
        psql -X -h 127.0.0.1 -U dalilak_owner -d dalilak_local -v ON_ERROR_STOP=1 -f database/sql/verify-local.sql
        if ($LASTEXITCODE -ne 0) { throw 'Verification failed' }
    } finally {
        Remove-Item Env:DB_USERNAME, Env:DB_PASSWORD -ErrorAction SilentlyContinue
    }

4. من جلسة لا تحمل متغيرات اتصال المالك، اختبر وشغّل.

    php vendor/bin/phpunit
    php artisan serve --host=127.0.0.1 --port=8000

اختبر GET على /api/v1/health/live و/api/v1/time و/api/v1/public/categories و/api/v1/public/locations. يتحقق اختبار التصنيفات من بيانات المؤسِّس المحلي وحدها. قاعدة dalilak_test المستقلة مناسبة للاختبار إذا أُنشئت بالأدوار نفسها. تجنب migrate:fresh على أي قاعدة ذات بيانات. اعتمد استعادة نسخة منفصلة لاختبار التراجع. لا تزرع بيانات التجربة في قاعدة الاستيراد.

## قرارات التنفيذ

- الهجرة التأسيسية مخصصة للبيئة المحلية وتتوقف عند قاعدة غير متوقعة. يطبَّق SQL داخل معاملة مع مراجع أمامية. الهجرة أحادية الاتجاه. عدّل لاحقًا عبر هجرات جديدة.
- أُخذ المخطط من إعادة تشغيل SQL على PostgreSQL مؤقت. أُزيلت وظائف إنشاء الملف الشخصي المرتبطة بمصدر الهوية القديم. يجب أن ينفذ R02 إنشاء الملف ومزامنته مع المستخدم في معاملة واحدة. أُعيد توجيه إبطال الجلسات إلى personal_access_tokens وفحص الملفات إلى app_private.file_inventory. سجل الملف لا يرفع أي ملف تلقائيًا.
- دور dalilak_reader للقراءة العامة لثلاثة جداول فقط. لم تُمنح أدوار الاستخدام حق استدعاء وظائف الأعمال. dalilak_member دور مجموعة دون تسجيل دخول. لا تمنح مستخدم HTTP دور المالك. لا تعتمد على إعداد الجلسة وحده كإثبات هوية. عند تنفيذ R01 وR02 افصل الصلاحيات وامنع أي كتابة في غياب هوية صحيحة، واختبر تغيّر المستخدم عبر الوصلات المعاد استخدامها.
- اختبار verify-local.sql مخصص لقاعدة مزروعة حديثًا. يتغير عدد السجلات لاحقًا. ملفا bootstrap.psql وتعليمات PowerShell مرفقان للتشغيل على Windows. جُرّبت أوامر الهجرة والاختبار في Linux بأدوار محلية منفصلة، ولم تُختبر جلسة PowerShell التفاعلية.
