<?php

namespace Tests\Feature;

use App\Services\LocalTestMailbox;
use App\Services\ProviderReadinessService;
use App\Services\PublicCatalogService;
use App\Support\ActorContext;
use App\Support\IdentityDocumentSecurity;
use App\Support\ProviderStorageManager;
use Database\Seeders\R04SyntheticFixtureSeeder;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Tests\TestCase;

/**
 * Comprehensive R04 Acceptance Test Suite (`F-023`–`F-027`, `F-030`–`F-033`).
 *
 * Covers:
 * - T-PRV-02 & T-SEC-13: Provider onboarding, draft backfill, terms acceptance, privileged-field rejection
 * - T-PRV-03 & T-PRV-04: 8-requirement server-authoritative readiness engine & client-param immunity
 * - T-PRV-05 & T-SEC-14: Qualifications CRUD, private PDF/PNG upload, 300s HMAC signed URL, no raw path leak
 * - T-PAY-01: Local payment methods CRUD (YER/SAR/USD), format validation, disable invalidates readiness & remote publish
 * - T-SRV-01 & T-SRV-02: Services CRUD, readiness/trust/remote-payment gating, composite category/subcategory, order-delete 409
 * - T-PRT-01: Portfolio CRUD, publish toggle, public visibility, image replace & delete cleanup
 * - T-KYC-01..05, T-SEC-16, T-SEC-17: EXIF stripping, polyglot/mime/dup rejection, committed delete block,
 *   local-only deterministic screening, 6-gate fail-closed external AI policy, identity:review RBAC,
 *   audited raw-byte preview, concurrent decision 409, retention purge + legal hold + 410, orphan reconciliation
 */
final class R04ProviderAndKycTest extends TestCase
{
    /** @var array<int, string> */
    private array $createdUserIds = [];

    /** @var array<int, string> */
    private array $createdEmails = [];

    /** @var array<int, string> */
    private array $kycUserIds = [];

    protected function setUp(): void
    {
        parent::setUp();

        config([
            'dalilak.auth.local_mailbox_enabled' => true,
            'dalilak.auth.local_mailbox_path' => storage_path('app/private/phpunit-r04-mailbox-'.Str::uuid()->toString().'.jsonl'),
            'dalilak.trusted_proxies' => ['127.0.0.1'],
            'dalilak.cron_secret' => 'r04-local-test-cron-secret-0123456789abcdef',
            'dalilak.identity_screening.external_ai_enabled' => false,
            'dalilak.identity_screening.privacy_approved' => false,
            'dalilak.identity_screening.zdr_required' => true,
        ]);

        PublicCatalogService::invalidatePublicCatalogCaches();
    }

    protected function tearDown(): void
    {
        $authConn = DB::connection('pgsql_auth');

        foreach ($this->createdUserIds as $uid) {
            if (trim($uid) === '') {
                continue;
            }
            try {
                // Always unpublish provider & delete non-audit artifacts so R03 catalog stats stay pristine
                ActorContext::runAs($uid, static function ($conn) use ($uid): void {
                    $provider = $conn->table('provider_profiles')->where('user_id', $uid)->first(['id']);
                    if ($provider !== null) {
                        $conn->table('services')->where('provider_id', $provider->id)->delete();
                        $conn->table('portfolio_items')->where('provider_id', $provider->id)->delete();
                        $conn->table('qualifications')->where('provider_id', $provider->id)->delete();
                        $conn->table('provider_payment_methods')->where('provider_id', $provider->id)->delete();
                        $conn->table('provider_profiles')->where('id', $provider->id)->update(['is_published' => false]);
                    }
                });
            } catch (\Throwable) {
                // ignore
            }

            try {
                $authConn->table('personal_access_tokens')->where('tokenable_id', $uid)->delete();
                if (! in_array($uid, $this->kycUserIds, true)) {
                    $authConn->table('users')->where('id', $uid)->delete();
                }
            } catch (\Throwable) {
                // ignore if immutable KYC audit log restricts user deletion
            }

            Storage::disk('public')->deleteDirectory("portfolio/{$uid}");
            Storage::disk('public')->deleteDirectory("service-images/{$uid}");
            Storage::disk('local')->deleteDirectory("provider-documents/{$uid}");
            Storage::disk('local')->deleteDirectory("provider-identity-documents/{$uid}");
        }

        // Clean fixture tokens created during test
        try {
            $fixtureUserIds = array_column(R04SyntheticFixtureSeeder::USERS, 'id');
            $authConn->table('personal_access_tokens')->whereIn('tokenable_id', $fixtureUserIds)->delete();
        } catch (\Throwable) {
            // ignore
        }

        foreach ($this->createdEmails as $email) {
            try {
                $authConn->selectOne('SELECT app_private.otp_cleanup_test_email(?)', [$email]);
            } catch (\Throwable) {
                // ignore
            }
        }

        app(LocalTestMailbox::class)->clear();
        PublicCatalogService::invalidatePublicCatalogCaches();

        parent::tearDown();
    }

    /**
     * @return array{userId: string, email: string, token: string}
     */
    private function createVerifiedUser(string $prefix = 'r04'): array
    {
        $email = sprintf('%s-%s@example.invalid', $prefix, Str::lower(Str::random(10)));
        $this->createdEmails[] = $email;
        $ip = '198.51.100.'.random_int(10, 240);

        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/register', [
                'fullName' => 'Synthetic Provider User',
                'email' => $email,
                'password' => 'ValidPass123',
                'acceptTerms' => true,
                'acceptServicePolicy' => true,
            ], ['X-Forwarded-For' => $ip])
            ->assertCreated();

        $entry = app(LocalTestMailbox::class)->latestFor($email, 'signup');
        $otp = is_array($entry) ? ($entry['code'] ?? null) : null;
        $this->assertNotNull($otp, 'Expected local test mailbox OTP for synthetic signup');

        $verify = $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/otp/verify', [
                'email' => $email,
                'code' => $otp,
                'purpose' => 'signup',
                'deviceName' => 'r04-phpunit',
            ], ['X-Forwarded-For' => $ip])
            ->assertOk();

        $userId = (string) $verify->json('data.account.userId');
        $this->assertNotEmpty($userId, 'Expected data.account.userId from OTP verify');
        $this->createdUserIds[] = $userId;

        return [
            'userId' => $userId,
            'email' => $email,
            'token' => (string) $verify->json('data.token'),
        ];
    }

    private function loginFixture(string $userKey): string
    {
        $email = R04SyntheticFixtureSeeder::USERS[$userKey]['email'];
        $ip = '198.51.100.'.random_int(10, 240);

        $res = $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/login', [
                'email' => $email,
                'password' => R04SyntheticFixtureSeeder::PASSWORD,
                'deviceName' => 'r04-phpunit-'.$userKey,
            ], ['X-Forwarded-For' => $ip])
            ->assertOk();

        return (string) $res->json('data.token');
    }

    private function buildSyntheticPng(string $seed, int $width = 900, int $height = 600, ?string $metadataText = null): string
    {
        $ihdr = pack('NNCCCCC', $width, $height, 8, 2, 0, 0, 0);
        // Generate varied high-entropy rows so bytesPerPixel >= 0.03 and file > 18KB
        $raw = '';
        $block = '';
        for ($i = 0; $i < 16; $i++) {
            $block .= hash('sha256', $seed.'-'.$i, true);
        }
        $rowLen = $width * 3;
        for ($y = 0; $y < $height; $y++) {
            $shift = ($y * 19) % 256;
            $line = substr(str_repeat(substr($block, $shift).substr($block, 0, $shift), (int) ceil($rowLen / strlen($block)) + 1), 0, $rowLen);
            $raw .= "\x00".$line;
        }
        $compressed = gzcompress($raw, 1);

        $chunk = static fn (string $type, string $data): string => pack('N', strlen($data)).$type.$data.pack('N', crc32($type.$data));

        $png = "\x89PNG\r\n\x1A\n".$chunk('IHDR', $ihdr);
        if ($metadataText !== null) {
            $png .= $chunk('tEXt', "GPSLocation\x00".$metadataText);
        }
        $png .= $chunk('IDAT', $compressed !== false ? $compressed : '');
        $png .= $chunk('IEND', '');

        return $png;
    }

    private function buildSyntheticJpegWithExif(string $seed, int $width = 900, int $height = 600, string $exifMarkerText = 'GPS_SECRET_SANAA_15.3694'): string
    {
        // Minimal structurally valid JPEG: SOI + APP0(JFIF) + APP1(Exif) + SOF0(width,height) + SOS + entropy + EOI
        $soi = "\xFF\xD8";
        $jfifPayload = "JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00";
        $app0 = "\xFF\xE0".pack('n', strlen($jfifPayload) + 2).$jfifPayload;

        $exifPayload = "Exif\x00\x00".$exifMarkerText;
        $app1 = "\xFF\xE1".pack('n', strlen($exifPayload) + 2).$exifPayload;

        // SOF0: precision(1)=8, height(2), width(2), components(1)=3, 3x(id,sampling,qt)
        $sofPayload = pack('CnnC', 8, $height, $width, 3)."\x01\x11\x00\x02\x11\x01\x03\x11\x01";
        $sof0 = "\xFF\xC0".pack('n', strlen($sofPayload) + 2).$sofPayload;

        $sosPayload = "\x03\x01\x00\x02\x11\x03\x11\x00\x3F\x00";
        $sos = "\xFF\xDA".pack('n', strlen($sosPayload) + 2).$sosPayload;

        // High-entropy scan body (~22KB so bytesPerPixel >= 0.04 and > 2KB minimum, avoiding 0xFF byte stuffing issues)
        $entropy = '';
        for ($i = 0; $i < 700; $i++) {
            $entropy .= str_replace("\xFF", "\xFE", hash('sha256', $seed.'-jpg-'.$i, true));
        }

        return $soi.$app0.$app1.$sof0.$sos.$entropy."\xFF\xD9";
    }

    private function makeUploadedFile(string $bytes, string $name, string $mime): UploadedFile
    {
        $tmpPath = tempnam(sys_get_temp_dir(), 'dlk_r04_');
        file_put_contents($tmpPath, $bytes);

        return new UploadedFile($tmpPath, $name, $mime, null, true);
    }

    /**
     * @param  array<string, mixed>  $payload
     */
    private function postMultipart(string $token, string $uri, array $payload): \Illuminate\Testing\TestResponse
    {
        return $this->post($uri, $payload, [
            'Authorization' => 'Bearer '.$token,
            'Accept' => 'application/json',
            'Content-Type' => 'multipart/form-data',
        ]);
    }

    /**
     * Completes all provider requirements except KYC approval (draft, full profile, terms, Kuraimi payment method).
     *
     * @return array{categoryId: string, subcategoryId: string, wrongSubcategoryId: string, paymentMethodId: string}
     */
    private function setupProviderUpToKyc(string $token): array
    {
        $categoriesRes = $this->getJson('/api/v1/public/categories')->assertOk();
        $categories = (array) $categoriesRes->json('data.categories');
        $tech = collect($categories)->firstWhere('slug', 'technical-services');
        $edu = collect($categories)->firstWhere('slug', 'educational-services');

        $this->assertNotNull($tech);
        $this->assertNotNull($edu);

        $categoryId = (string) $tech['id'];
        $subcategoryId = (string) $tech['subcategories'][0]['id'];
        $wrongSubcategoryId = (string) $edu['subcategories'][0]['id'];

        $this->withToken($token)
            ->postJson('/api/v1/provider/profile/draft', [
                'displayName' => 'مهندس برمجيات تجريبي',
                'headlineAr' => 'مطور أنظمة ويب وتطبيقات متكاملة',
                'headlineEn' => 'Full-Stack Web & Mobile Systems Engineer',
                'bioAr' => 'خبرة عملية تزيد عن ست سنوات في بناء المنصات البرمجية وقواعد البيانات الآمنة.',
                'bioEn' => 'Over six years building secure web platforms and database systems.',
                'primaryCategoryId' => $categoryId,
                'primarySpecialization' => 'تطوير مواقع وتطبيقات',
                'skills' => ['Laravel', 'Next.js', 'PostgreSQL'],
                'yearsOfExperience' => 6,
                'city' => 'صنعاء',
                'area' => 'حدة',
                'deliveryPreference' => 'both',
                'isAvailable' => true,
            ])
            ->assertOk();

        $this->withToken($token)
            ->postJson('/api/v1/provider/terms/accept', ['termsVersion' => '2026-12-v1'])
            ->assertOk();

        $pay = $this->withToken($token)
            ->putJson('/api/v1/provider/payment-methods', [
                'methodType' => 'kuraimi',
                'providerName' => 'بنك الكريمي الإسلامي',
                'beneficiaryName' => 'مهندس برمجيات تجريبي',
                'accountIdentifier' => '3019876543',
                'currency' => 'YER',
                'instructions' => 'يرجى إرسال إشعار التحويل',
                'isActive' => true,
            ])
            ->assertOk();

        return [
            'categoryId' => $categoryId,
            'subcategoryId' => $subcategoryId,
            'wrongSubcategoryId' => $wrongSubcategoryId,
            'paymentMethodId' => (string) $pay->json('data.method.id'),
        ];
    }

    public function test_t_prv_02_and_t_sec_13_onboarding_draft_backfill_terms_and_privileged_field_rejection(): void
    {
        $user = $this->createVerifiedUser('prv02');
        $token = $user['token'];

        // 1. Mass-assignment attempt on privileged columns MUST be rejected (`T-SEC-13`)
        foreach (['verificationStatus', 'verification_status', 'identityVerificationStatus', 'servicePublicationRestricted'] as $col) {
            $this->withToken($token)
                ->putJson('/api/v1/provider/profile', [
                    'displayName' => 'Attacker Provider',
                    $col => $col === 'servicePublicationRestricted' ? false : 'verified',
                ])
                ->assertStatus(422)
                ->assertJsonPath('error.code', 'PRIVILEGED_FIELD_FORBIDDEN');
        }

        // 2. Save onboarding draft with city/area -> backfills empty personal profile city/area
        $techId = (string) DB::connection('pgsql')->table('categories')->where('slug', 'technical-services')->value('id');
        $draftRes = $this->withToken($token)
            ->postJson('/api/v1/provider/profile/draft', [
                'displayName' => 'أحمد مطور مستقل',
                'headlineAr' => 'خبير تطوير مواقع إلكترونية',
                'bioAr' => 'نقدم خدمات تطوير مواقع الويب والتطبيقات بمعايير احترافية عالية وأمان كامل.',
                'primaryCategoryId' => $techId,
                'primarySpecialization' => 'تطوير الويب',
                'skills' => ['TypeScript', 'PHP'],
                'city' => 'عدن',
                'area' => 'كريتر',
                'deliveryPreference' => 'both',
            ])
            ->assertOk();

        $this->assertFalse((bool) $draftRes->json('data.provider.isPublished'));
        $this->assertSame('unverified', $draftRes->json('data.provider.verificationStatus'));
        $this->assertSame('not_submitted', $draftRes->json('data.provider.identityVerificationStatus'));

        // Verify empty personal profile city/area were backfilled
        $me = $this->withToken($token)->getJson('/api/v1/me/profile')->assertOk();
        $this->assertSame('عدن', $me->json('data.profile.city'));
        $this->assertSame('كريتر', $me->json('data.profile.area'));

        // 3. Terms version mismatch rejected; valid current version succeeds
        $this->withToken($token)
            ->postJson('/api/v1/provider/terms/accept', ['termsVersion' => '1999-01-old'])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'TERMS_VERSION_MISMATCH');

        $termsRes = $this->withToken($token)
            ->postJson('/api/v1/provider/terms/accept', ['termsVersion' => '2026-12-v1'])
            ->assertOk();
        $this->assertSame('2026-12-v1', $termsRes->json('data.termsVersion'));
        $this->assertTrue((bool) $termsRes->json('data.readiness.terms.isCurrentVersionAccepted'));

        // 4. Attempting to publish while identity & payment method are missing MUST be blocked
        $this->withToken($token)
            ->postJson('/api/v1/provider/profile/publish')
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'PROFILE_INCOMPLETE_FOR_PUBLISH');

        $this->withToken($token)
            ->patchJson('/api/v1/provider/profile/status', ['isPublished' => true])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'PROFILE_INCOMPLETE_FOR_PUBLISH');

        // Availability toggle works without publishing
        $this->withToken($token)
            ->patchJson('/api/v1/provider/profile/status', ['isAvailable' => false])
            ->assertOk()
            ->assertJsonPath('data.provider.isAvailable', false);
    }

    public function test_t_prv_03_and_t_prv_04_readiness_engine_permutations_and_client_param_immunity(): void
    {
        $engine = app(ProviderReadinessService::class);

        // 1. Optional enhancements NEVER inflate % or block creation/publication
        $withoutOptionals = $engine->evaluate([
            'hasProviderProfile' => true,
            'providerId' => Str::uuid()->toString(),
            'isAccountActive' => true,
            'accountStatus' => 'active',
            'fullName' => 'Provider Name',
            'displayName' => 'Provider Display',
            'city' => 'صنعاء',
            'area' => 'حدة',
            'primaryCategoryId' => Str::uuid()->toString(),
            'isPrimaryCategoryActive' => true,
            'primarySpecialization' => 'تطوير برمجيات',
            'headlineAr' => 'مطور برمجيات محترف',
            'bioAr' => 'خبرة ممتازة في بناء وتطوير التطبيقات والخدمات السحابية الحديثة.',
            'skills' => ['Laravel'],
            'identityVerificationStatus' => 'approved',
            'providerTermsAcceptedAt' => now()->utc()->toISOString(),
            'providerTermsVersion' => '2026-12-v1',
            'activePaymentMethodsCount' => 1,
            'qualificationsCount' => 0,
            'portfolioCount' => 0,
            'yearsOfExperience' => 0,
        ]);

        $this->assertSame(100, $withoutOptionals['completionPercentage']);
        $this->assertTrue($withoutOptionals['canCreateService']);
        $this->assertTrue($withoutOptionals['canPublishService']);
        $this->assertSame('ready', $withoutOptionals['primaryNextAction']['kind']);

        // Pending admin identity ALWAYS has `actionHref: null` and `primaryNextAction.kind = await_admin_review`
        $pendingIdentity = $engine->evaluate([
            'hasProviderProfile' => true,
            'providerId' => Str::uuid()->toString(),
            'isAccountActive' => true,
            'accountStatus' => 'active',
            'fullName' => 'Provider Name',
            'displayName' => 'Provider Display',
            'city' => 'صنعاء',
            'area' => 'حدة',
            'primaryCategoryId' => Str::uuid()->toString(),
            'isPrimaryCategoryActive' => true,
            'primarySpecialization' => 'تطوير برمجيات',
            'headlineAr' => 'مطور برمجيات محترف',
            'bioAr' => 'خبرة ممتازة في بناء وتطوير التطبيقات والخدمات السحابية الحديثة.',
            'skills' => ['Laravel'],
            'identityVerificationStatus' => 'under_review',
            'providerTermsAcceptedAt' => now()->utc()->toISOString(),
            'providerTermsVersion' => '2026-12-v1',
            'activePaymentMethodsCount' => 1,
            'qualificationsCount' => 5,
            'portfolioCount' => 5,
            'yearsOfExperience' => 10,
        ]);

        $this->assertSame(88, $pendingIdentity['completionPercentage']); // 7/8 = 87.5 -> 88; optionals didn't inflate to 100!
        $this->assertFalse($pendingIdentity['canCreateService']);
        $this->assertFalse($pendingIdentity['canPublishService']);
        $this->assertSame('await_admin_review', $pendingIdentity['primaryNextAction']['kind']);
        $this->assertNull($pendingIdentity['primaryNextAction']['href']);

        $identityReq = collect($pendingIdentity['mandatoryRequirements'])->firstWhere('key', 'identity_verification');
        $this->assertSame('pending_admin', $identityReq['status']);
        $this->assertNull($identityReq['actionHref']);

        // 2. Restricted provider fixture (`T-PRV-03` & `T-PRV-04`): blocked from create/publish, keeps `canAccessExistingOrders: true`
        $restrictedToken = $this->loginFixture('restricted_provider');
        $fakeProviderId = Str::uuid()->toString();

        // Client query parameter tampering MUST be completely ignored (`T-PRV-04`)
        $res = $this->withToken($restrictedToken)
            ->getJson("/api/v1/provider/readiness?providerId={$fakeProviderId}&canPublishService=true&canCreateService=true&completionPercentage=100")
            ->assertOk();

        $this->assertSame(R04SyntheticFixtureSeeder::PROVIDERS['restricted'], $res->json('data.readiness.providerId'));
        $this->assertFalse((bool) $res->json('data.readiness.canCreateService'));
        $this->assertFalse((bool) $res->json('data.readiness.canPublishService'));
        $this->assertTrue((bool) $res->json('data.readiness.canAccessExistingOrders'));
        $this->assertContains('no_active_restriction', (array) $res->json('data.readiness.blockedRequirements'));
        $this->assertSame('restricted', $res->json('data.readiness.primaryNextAction.kind'));
        $this->assertNull($res->json('data.readiness.primaryNextAction.href'));
        $this->assertStringContainsString('no-store', strtolower((string) $res->headers->get('Cache-Control')));
    }

    public function test_t_prv_05_and_t_sec_14_qualifications_private_documents_and_signed_urls(): void
    {
        $owner = $this->createVerifiedUser('qual-owner');
        $outsider = $this->createVerifiedUser('qual-outsider');
        $genericAdminToken = $this->loginFixture('generic_admin'); // has `providers:read`

        $this->setupProviderUpToKyc($owner['token']);

        // Reject spoofed MIME / polyglot file
        $polyglot = $this->makeUploadedFile("%PDF-1.4\n<script>alert(1)</script>", 'bad.pdf', 'application/pdf');
        $this->postMultipart($owner['token'], '/api/v1/provider/qualifications', [
            'title' => 'شهادة مزيفة',
            'institutionName' => 'جامعة تجريبية',
            'credentialType' => 'certificate',
            'document' => $polyglot,
        ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'DOCUMENT_INVALID_TYPE');

        // Upload valid private PDF qualification supporting document
        $pdfBytes = "%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n";
        $pdfFile = $this->makeUploadedFile($pdfBytes, 'degree-cert.pdf', 'application/pdf');

        $created = $this->postMultipart($owner['token'], '/api/v1/provider/qualifications', [
            'title' => 'بكالوريوس هندسة برمجيات',
            'institutionName' => 'جامعة صنعاء',
            'credentialType' => 'academic_degree',
            'issueYear' => 2022,
            'document' => $pdfFile,
        ])
            ->assertCreated();

        $qualId = (string) $created->json('data.qualification.id');
        $this->assertTrue((bool) $created->json('data.qualification.hasSupportingDocument'));
        $this->assertArrayNotHasKey('documentStoragePath', (array) $created->json('data.qualification'));
        $this->assertArrayNotHasKey('document_storage_path', (array) $created->json('data.qualification'));

        // Workspace omits raw path
        $ws = $this->withToken($owner['token'])->getJson('/api/v1/provider/workspace')->assertOk();
        $this->assertStringNotContainsString('document_storage_path', (string) $ws->getContent());

        // Outsider MUST receive 403 when attempting to issue signed URL
        $this->withToken($outsider['token'])
            ->postJson("/api/v1/provider/qualifications/{$qualId}/document-url")
            ->assertForbidden();

        // Owner CAN issue 300s signed URL and stream private PDF bytes
        $ownerSigned = $this->withToken($owner['token'])
            ->postJson("/api/v1/provider/qualifications/{$qualId}/document-url")
            ->assertOk();
        $this->assertSame(300, (int) $ownerSigned->json('data.expiresInSeconds'));
        $signedUrl = (string) $ownerSigned->json('data.signedUrl');

        $parsed = parse_url($signedUrl);
        $pathAndQuery = ($parsed['path'] ?? '').'?'.($parsed['query'] ?? '');
        $stream = $this->get($pathAndQuery)->assertOk();
        $this->assertSame($pdfBytes, $stream->getContent());
        $this->assertSame('application/pdf', $stream->headers->get('Content-Type'));
        $this->assertStringContainsString('no-store', strtolower((string) $stream->headers->get('Cache-Control')));
        $this->assertSame("default-src 'none'; sandbox", $stream->headers->get('Content-Security-Policy'));

        // Tampered signature MUST be rejected with 403
        $this->get($pathAndQuery.'tampered')->assertForbidden();

        // Authorized staff (`providers:read`) CAN also issue signed URL and view private document
        $staffSigned = $this->withToken($genericAdminToken)
            ->postJson("/api/v1/provider/qualifications/{$qualId}/document-url")
            ->assertOk();
        $staffParsed = parse_url((string) $staffSigned->json('data.signedUrl'));
        $this->get(($staffParsed['path'] ?? '').'?'.($staffParsed['query'] ?? ''))->assertOk();

        // Owner deletes qualification -> private file is cleaned up
        $this->withToken($owner['token'])
            ->deleteJson("/api/v1/provider/qualifications/{$qualId}")
            ->assertOk();

        $this->get($pathAndQuery)->assertForbidden();
    }

    public function test_t_pay_01_local_payment_methods_validation_and_readiness_impact(): void
    {
        $user = $this->createVerifiedUser('pay01');
        $token = $user['token'];
        $setup = $this->setupProviderUpToKyc($token);

        // Invalid identifier rejected with INVALID_ACCOUNT_FORMAT
        $this->withToken($token)
            ->putJson('/api/v1/provider/payment-methods', [
                'methodType' => 'kuraimi',
                'providerName' => 'بنك الكريمي',
                'beneficiaryName' => 'مستفيد تجريبي',
                'accountIdentifier' => '0000000',
                'currency' => 'YER',
                'isActive' => true,
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'INVALID_ACCOUNT_FORMAT');

        // Add yemeni_bank (SAR), exchange_company (USD), local_network (YER)
        $bank = $this->withToken($token)
            ->putJson('/api/v1/provider/payment-methods', [
                'methodType' => 'yemeni_bank',
                'providerName' => 'بنك التضامن الإسلامي',
                'beneficiaryName' => 'مهندس تجريبي',
                'accountIdentifier' => '100234567890',
                'currency' => 'SAR',
                'isActive' => true,
            ])
            ->assertOk();

        $exchange = $this->withToken($token)
            ->putJson('/api/v1/provider/payment-methods', [
                'methodType' => 'exchange_company',
                'providerName' => 'النجم للصرافة',
                'beneficiaryName' => 'مهندس تجريبي',
                'accountIdentifier' => 'فرع حدة صنعاء - حوالة باسم المستفيد',
                'currency' => 'USD',
                'isActive' => true,
            ])
            ->assertOk();

        $network = $this->withToken($token)
            ->putJson('/api/v1/provider/payment-methods', [
                'methodType' => 'local_network',
                'providerName' => 'جوالي',
                'beneficiaryName' => 'مهندس تجريبي',
                'accountIdentifier' => '777123456',
                'currency' => 'YER',
                'isActive' => true,
            ])
            ->assertOk();

        $list = $this->withToken($token)->getJson('/api/v1/provider/payment-methods')->assertOk();
        $this->assertCount(4, (array) $list->json('data.methods'));

        // Disable all 4 methods -> readiness #7 immediately becomes missing!
        foreach ([$setup['paymentMethodId'], $bank->json('data.method.id'), $exchange->json('data.method.id'), $network->json('data.method.id')] as $mid) {
            $this->withToken($token)
                ->patchJson("/api/v1/provider/payment-methods/{$mid}/active", ['isActive' => false])
                ->assertOk()
                ->assertJsonPath('data.method.isActive', false);
        }

        $readiness = $this->withToken($token)->getJson('/api/v1/provider/readiness')->assertOk();
        $this->assertSame(0, (int) $readiness->json('data.readiness.activePaymentMethodsCount'));
        $this->assertContains('payment_method', (array) $readiness->json('data.readiness.missingRequirements'));

        // Delete one method cleanly
        $this->withToken($token)
            ->deleteJson('/api/v1/provider/payment-methods/'.$network->json('data.method.id'))
            ->assertOk();
    }

    public function test_t_kyc_01_02_03_05_t_sec_16_17_and_full_service_portfolio_lifecycle(): void
    {
        $provider = $this->createVerifiedUser('kyc-full');
        $this->kycUserIds[] = $provider['userId'];
        $providerToken = $provider['token'];

        $genericAdminToken = $this->loginFixture('generic_admin');
        $reviewer1Token = $this->loginFixture('kyc_reviewer_1');
        $reviewer2Token = $this->loginFixture('kyc_reviewer_2');

        $setup = $this->setupProviderUpToKyc($providerToken);

        // Service creation MUST be blocked before KYC approval (`T-SRV-02`)
        $this->withToken($providerToken)
            ->postJson('/api/v1/provider/services', [
                'titleAr' => 'تطوير متجر إلكتروني كامل',
                'descriptionAr' => 'بناء متجر إلكتروني متكامل وسريع مع لوحة تحكم كاملة ودفع محلي.',
                'categoryId' => $setup['categoryId'],
                'subcategoryId' => $setup['subcategoryId'],
                'pricingModel' => 'fixed',
                'priceAmount' => 50000,
                'currencyCode' => 'YER',
                'deliveryType' => 'remote',
                'status' => 'published',
            ])
            ->assertForbidden()
            ->assertJsonPath('error.code', 'PROVIDER_NOT_ELIGIBLE_CREATE');

        // 1. KYC submission security rejections (`T-KYC-01`)
        $frontJpg = $this->buildSyntheticJpegWithExif('front-v1', 900, 600, 'GPS_SECRET_COORD_15_3694');
        $backPng = $this->buildSyntheticPng('back-v1', 900, 600, 'GPS_SECRET_PNG_META');

        // Missing consent rejected
        $this->postMultipart($providerToken, '/api/v1/provider/identity', [
            'documentType' => 'national_id',
            'consentAccepted' => 'false',
            'front' => $this->makeUploadedFile($frontJpg, 'front.jpg', 'image/jpeg'),
            'back' => $this->makeUploadedFile($backPng, 'back.png', 'image/png'),
        ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'CONSENT_REQUIRED');

        // Spoofed MIME / polyglot / double extension rejected
        $this->postMultipart($providerToken, '/api/v1/provider/identity', [
            'documentType' => 'national_id',
            'consentAccepted' => 'true',
            'front' => $this->makeUploadedFile($frontJpg, 'evil.php.jpg', 'image/jpeg'),
            'back' => $this->makeUploadedFile($backPng, 'back.png', 'image/png'),
        ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'MALICIOUS_FILE_DETECTED');

        // Duplicate front & back image rejected
        $this->postMultipart($providerToken, '/api/v1/provider/identity', [
            'documentType' => 'national_id',
            'consentAccepted' => 'true',
            'front' => $this->makeUploadedFile($backPng, 'front.png', 'image/png'),
            'back' => $this->makeUploadedFile($backPng, 'back.png', 'image/png'),
        ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'DUPLICATE_DOCUMENT_SIDES');

        // 2. Valid synthetic national_id submission (`T-KYC-01` & `T-KYC-02`)
        $submitV1 = $this->postMultipart($providerToken, '/api/v1/provider/identity', [
            'documentType' => 'national_id',
            'consentAccepted' => 'true',
            'front' => $this->makeUploadedFile($frontJpg, 'synthetic_front.jpg', 'image/jpeg'),
            'back' => $this->makeUploadedFile($backPng, 'synthetic_back.png', 'image/png'),
        ])
            ->assertCreated();

        $subV1Id = (string) $submitV1->json('data.submissionId');
        $this->assertSame(1, (int) $submitV1->json('data.submissionVersion'));

        // Verify readiness now shows `pending_admin` with `actionHref: null`
        $pendingReadiness = $this->withToken($providerToken)->getJson('/api/v1/provider/readiness')->assertOk();
        $idReq = collect($pendingReadiness->json('data.readiness.mandatoryRequirements'))->firstWhere('key', 'identity_verification');
        $this->assertSame('pending_admin', $idReq['status']);
        $this->assertNull($idReq['actionHref']);

        // 3. Generic admin WITHOUT `identity:review` MUST get 403 on ALL admin KYC endpoints (`T-SEC-17`)
        $this->withToken($genericAdminToken)->getJson('/api/v1/admin/identity/submissions')->assertForbidden();
        $this->withToken($genericAdminToken)->getJson("/api/v1/admin/identity/submissions/{$subV1Id}")->assertForbidden();
        $this->withToken($genericAdminToken)->postJson("/api/v1/admin/identity/submissions/{$subV1Id}/assign")->assertForbidden();
        $this->withToken($genericAdminToken)->postJson('/api/v1/admin/identity/screening/run')->assertForbidden();
        $this->withToken($genericAdminToken)->postJson("/api/v1/admin/identity/submissions/{$subV1Id}/decision", [
            'decision' => 'approved',
            'expectedVersion' => 1,
        ])->assertForbidden();

        // Authorized reviewer CAN trigger manual bounded local screening run
        $this->withToken($reviewer1Token)
            ->postJson('/api/v1/admin/identity/screening/run', ['batchSize' => 3])
            ->assertOk()
            ->assertJsonPath('data.screeningMode', 'local_only');

        // 4. Authorized reviewer lists queue, inspects detail (omits raw `storage_path`), sees local-only screening report (`T-KYC-02`)
        $queue = $this->withToken($reviewer1Token)->getJson('/api/v1/admin/identity/submissions')->assertOk();
        $this->assertGreaterThanOrEqual(1, (int) $queue->json('data.total_count'));

        $detail = $this->withToken($reviewer1Token)->getJson("/api/v1/admin/identity/submissions/{$subV1Id}")->assertOk();
        $this->assertStringNotContainsString('storage_path', (string) $detail->getContent());
        $this->assertSame('local_only', $detail->json('data.submission.screening_report.screeningMode'));
        $this->assertSame(IdentityDocumentSecurity::LOCAL_SCREENING_MODEL_ID, $detail->json('data.submission.screening_model'));
        $this->assertCount(2, (array) $detail->json('data.submission.documents'));

        $frontDocId = (string) collect($detail->json('data.submission.documents'))->firstWhere('document_side', 'front')['id'];
        $backDocId = (string) collect($detail->json('data.submission.documents'))->firstWhere('document_side', 'back')['id'];

        // Generic admin WITHOUT `identity:review` also blocked from previewing raw bytes (`T-SEC-17`)
        $this->withToken($genericAdminToken)
            ->get("/api/v1/admin/identity/submissions/{$subV1Id}/documents/{$frontDocId}")
            ->assertForbidden();

        // 5. Audited raw-byte preview (`T-KYC-05`) + prove EXIF/GPS metadata was stripped on private disk (`T-KYC-01`)
        $previewFront = $this->withToken($reviewer1Token)
            ->get("/api/v1/admin/identity/submissions/{$subV1Id}/documents/{$frontDocId}")
            ->assertOk();
        $this->assertSame('image/jpeg', $previewFront->headers->get('Content-Type'));
        $this->assertStringContainsString('no-store', strtolower((string) $previewFront->headers->get('Cache-Control')));
        $this->assertSame("default-src 'none'; sandbox", $previewFront->headers->get('Content-Security-Policy'));
        $this->assertSame('same-origin', $previewFront->headers->get('Cross-Origin-Resource-Policy'));
        $this->assertStringNotContainsString('GPS_SECRET_COORD_15_3694', (string) $previewFront->getContent());

        $previewBack = $this->withToken($reviewer1Token)
            ->get("/api/v1/admin/identity/submissions/{$subV1Id}/documents/{$backDocId}")
            ->assertOk();
        $this->assertStringNotContainsString('GPS_SECRET_PNG_META', (string) $previewBack->getContent());

        // Verify immutable `document_previewed` audit rows were written
        $detailAfterPreview = $this->withToken($reviewer1Token)->getJson("/api/v1/admin/identity/submissions/{$subV1Id}")->assertOk();
        $auditActions = array_column((array) $detailAfterPreview->json('data.submission.audit_logs'), 'action');
        $this->assertContains('document_previewed', $auditActions);

        // 6. Verify committed KYC document deletion is blocked (`T-SEC-16`)
        $storedFiles = Storage::disk('local')->files("provider-identity-documents/{$provider['userId']}/{$detail->json('data.submission.provider_id')}");
        $this->assertCount(2, $storedFiles);
        $relCommittedPath = substr($storedFiles[0], strlen('provider-identity-documents/'));

        $blockedDelete = false;
        try {
            ActorContext::runAs($provider['userId'], function ($conn) use ($relCommittedPath): void {
                app(ProviderStorageManager::class)->deleteOwned($conn, ProviderStorageManager::BUCKET_IDENTITY_DOCUMENTS, $relCommittedPath);
            });
        } catch (\Throwable $e) {
            $blockedDelete = str_contains($e->getMessage(), 'COMMITTED_DOCUMENT_DELETE_BLOCKED');
        }
        $this->assertTrue($blockedDelete, 'Expected COMMITTED_DOCUMENT_DELETE_BLOCKED when attempting to delete a committed KYC file');
        $this->assertTrue(Storage::disk('local')->exists($storedFiles[0]), 'Committed KYC file MUST remain intact on disk');

        // 7. Assign & request resubmission -> provider resubmits v2 -> Two reviewers race on v2 (`T-KYC-05` 409 CONCURRENT_CONFLICT)
        $this->withToken($reviewer1Token)
            ->postJson("/api/v1/admin/identity/submissions/{$subV1Id}/assign")
            ->assertOk();

        $this->withToken($reviewer1Token)
            ->postJson("/api/v1/admin/identity/submissions/{$subV1Id}/decision", [
                'decision' => 'resubmission_required',
                'expectedVersion' => 1,
                'resubmissionInstructions' => 'يرجى إعادة تصوير البطاقة بإضاءة أوضح وإظهار جميع الزوايا.',
            ])
            ->assertOk();

        // Resubmit v2 with fresh distinct synthetic passport image
        $passportV2 = $this->buildSyntheticPng('passport-v2', 1000, 650);
        $submitV2 = $this->postMultipart($providerToken, '/api/v1/provider/identity', [
            'documentType' => 'passport',
            'consentAccepted' => 'true',
            'passport_photo_page' => $this->makeUploadedFile($passportV2, 'passport_v2.png', 'image/png'),
        ])
            ->assertCreated();

        $subV2Id = (string) $submitV2->json('data.submissionId');
        $this->assertSame(2, (int) $submitV2->json('data.submissionVersion'));

        // Reviewer 1 approves v2 (expectedVersion=2) -> succeeds
        $this->withToken($reviewer1Token)
            ->postJson("/api/v1/admin/identity/submissions/{$subV2Id}/decision", [
                'decision' => 'approved',
                'expectedVersion' => 2,
                'internalNotes' => 'Verified synthetic passport page.',
            ])
            ->assertOk();

        // Reviewer 2 attempts stale concurrent decision on v2 (same expectedVersion=2) -> 409 CONCURRENT_CONFLICT!
        $this->withToken($reviewer2Token)
            ->postJson("/api/v1/admin/identity/submissions/{$subV2Id}/decision", [
                'decision' => 'rejected',
                'expectedVersion' => 2,
                'rejectionReason' => 'محاولة قرار متزامن على طلب سبق اعتماده.',
            ])
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'CONCURRENT_CONFLICT');

        // 8. Readiness is now 100% -> publish profile, create portfolio, create/publish/update/delete services (`T-SRV-01`, `T-SRV-02`, `T-PRT-01`)
        $ready = $this->withToken($providerToken)->getJson('/api/v1/provider/readiness')->assertOk();
        $this->assertSame(100, (int) $ready->json('data.readiness.completionPercentage'));
        $this->assertTrue((bool) $ready->json('data.readiness.canCreateService'));
        $this->assertTrue((bool) $ready->json('data.readiness.canPublishService'));

        $pubProfile = $this->withToken($providerToken)
            ->postJson('/api/v1/provider/profile/publish')
            ->assertOk();
        $providerSlug = (string) $pubProfile->json('data.provider.slug');
        $this->assertTrue((bool) $pubProfile->json('data.provider.isPublished'));

        // Composite `(subcategory_id, category_id)` mismatch MUST be rejected (`T-SRV-01`)
        $this->withToken($providerToken)
            ->postJson('/api/v1/provider/services', [
                'titleAr' => 'خدمة بفئة فرعية خاطئة',
                'descriptionAr' => 'وصف تفصيلي لاختبار التحقق المركب بين الفئة الرئيسية والفرعية.',
                'categoryId' => $setup['categoryId'],
                'subcategoryId' => $setup['wrongSubcategoryId'],
                'pricingModel' => 'fixed',
                'priceAmount' => 30000,
                'currencyCode' => 'YER',
                'deliveryType' => 'remote',
                'status' => 'draft',
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'INVALID_SUBCATEGORY');

        // Create published service with cover image
        $coverPng = $this->buildSyntheticPng('service-cover-1', 640, 400);
        $svcCreate = $this->postMultipart($providerToken, '/api/v1/provider/services', [
            'titleAr' => 'تطوير منصة تجارة إلكترونية احترافية',
            'titleEn' => 'Professional E-Commerce Platform Development',
            'descriptionAr' => 'تطوير متجر إلكتروني كامل وسريع الاستجابة مع لوحة تحكم متقدمة وأمان عالٍ.',
            'categoryId' => $setup['categoryId'],
            'subcategoryId' => $setup['subcategoryId'],
            'pricingModel' => 'fixed',
            'priceAmount' => 85000,
            'currencyCode' => 'YER',
            'deliveryType' => 'remote',
            'status' => 'published',
            'coverImage' => $this->makeUploadedFile($coverPng, 'cover.png', 'image/png'),
        ])
            ->assertCreated();

        $serviceId = (string) $svcCreate->json('data.service.id');
        $coverUrl = (string) $svcCreate->json('data.service.coverImageUrl');
        $this->assertNotEmpty($coverUrl);
        $coverPath = parse_url($coverUrl, PHP_URL_PATH);
        $this->get((string) $coverPath)->assertOk();

        // Disable active payment method -> publishing a NEW paid remote service MUST be blocked (`T-PAY-01` + `T-SRV-02`)
        $this->withToken($providerToken)
            ->patchJson('/api/v1/provider/payment-methods/'.$setup['paymentMethodId'].'/active', ['isActive' => false])
            ->assertOk();

        $this->withToken($providerToken)
            ->patchJson("/api/v1/provider/services/{$serviceId}/status", ['status' => 'draft'])
            ->assertOk();

        $this->withToken($providerToken)
            ->patchJson("/api/v1/provider/services/{$serviceId}/status", ['status' => 'published'])
            ->assertForbidden();

        // Re-enable payment method -> publish succeeds again
        $this->withToken($providerToken)
            ->patchJson('/api/v1/provider/payment-methods/'.$setup['paymentMethodId'].'/active', ['isActive' => true])
            ->assertOk();

        $this->withToken($providerToken)
            ->patchJson("/api/v1/provider/services/{$serviceId}/status", ['status' => 'published'])
            ->assertOk()
            ->assertJsonPath('data.service.status', 'published');

        // Portfolio CRUD + public visibility + image replacement & delete cleanup (`T-PRT-01`)
        $portImg1 = $this->buildSyntheticPng('portfolio-1', 640, 400);
        $portCreate = $this->postMultipart($providerToken, '/api/v1/provider/portfolio', [
            'title' => 'نظام إدارة المبيعات السحابي',
            'description' => 'تطبيق ويب متكامل لإدارة الفواتير والمخزون.',
            'isPublished' => 'true',
            'image' => $this->makeUploadedFile($portImg1, 'work1.png', 'image/png'),
        ])
            ->assertCreated();

        $portId = (string) $portCreate->json('data.item.id');
        $portUrl1 = (string) $portCreate->json('data.item.imageUrl');
        $portPath1 = (string) parse_url($portUrl1, PHP_URL_PATH);
        $this->get($portPath1)->assertOk();

        // Public provider detail exposes published portfolio & published service (and NO raw private paths)
        $pubDetail = $this->getJson("/api/v1/public/providers/{$providerSlug}")->assertOk();
        $pubDetail->assertJsonPath('data.provider.portfolioItems.0.titleAr', 'نظام إدارة المبيعات السحابي');
        $pubDetail->assertJsonPath('data.provider.services.0.titleAr', 'تطوير منصة تجارة إلكترونية احترافية');
        $pubDetail->assertJsonPath('data.provider.trustMetrics.identityVerificationStatus', 'approved');

        // Replace portfolio image -> old file cleaned up, new file served
        $portImg2 = $this->buildSyntheticPng('portfolio-2', 640, 400);
        $portUpdate = $this->postMultipart($providerToken, "/api/v1/provider/portfolio/{$portId}", [
            'title' => 'نظام إدارة المبيعات السحابي الإصدار الثاني',
            'isPublished' => 'false',
            'image' => $this->makeUploadedFile($portImg2, 'work2.png', 'image/png'),
        ])
            ->assertOk();

        $portUrl2 = (string) $portUpdate->json('data.item.imageUrl');
        $this->assertNotSame($portUrl1, $portUrl2);
        $this->get($portPath1)->assertNotFound();
        $this->get((string) parse_url($portUrl2, PHP_URL_PATH))->assertOk();

        // Delete portfolio & service cleanly -> storage files removed
        $this->withToken($providerToken)->deleteJson("/api/v1/provider/portfolio/{$portId}")->assertOk();
        $this->get((string) parse_url($portUrl2, PHP_URL_PATH))->assertNotFound();

        $this->withToken($providerToken)->deleteJson("/api/v1/provider/services/{$serviceId}")->assertOk();
        $this->get((string) $coverPath)->assertNotFound();
    }

    public function test_t_srv_01_active_order_blocks_service_deletion_and_restricted_provider_blocked(): void
    {
        // 1. Service with referencing `service_requests` row MUST return `409 ACTIVE_REQUESTS_EXIST`
        $orderedToken = $this->loginFixture('ordered_service_provider');
        $this->withToken($orderedToken)
            ->deleteJson('/api/v1/provider/services/'.R04SyntheticFixtureSeeder::ORDERED_SERVICE_ID)
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'ACTIVE_REQUESTS_EXIST');

        // 2. Restricted provider fixture MUST be blocked from creating a service (`403`)
        $restrictedToken = $this->loginFixture('restricted_provider');
        $techId = (string) DB::connection('pgsql')->table('categories')->where('slug', 'technical-services')->value('id');
        $this->withToken($restrictedToken)
            ->postJson('/api/v1/provider/services', [
                'titleAr' => 'خدمة لمقدم خدمة مقيد',
                'descriptionAr' => 'لا يجب السماح بإنشاء هذه الخدمة بسبب وجود تقييد إداري.',
                'categoryId' => $techId,
                'pricingModel' => 'fixed',
                'priceAmount' => 15000,
                'currencyCode' => 'YER',
                'deliveryType' => 'in_person',
                'status' => 'draft',
            ])
            ->assertForbidden();
    }

    public function test_t_kyc_03_external_ai_six_gate_fail_closed_policy(): void
    {
        $baseFull = [
            'external_ai_enabled' => true,
            'privacy_approved' => true,
            'zdr_required' => true,
            'provider_name' => 'openrouter',
            'api_key' => 'sk-or-test-key-123456',
            'vision_model' => 'openai/gpt-4o-mini',
        ];

        // Default config fails closed
        $defaultCheck = IdentityDocumentSecurity::evaluateExternalIdentityAiGate(config('dalilak.identity_screening'));
        $this->assertFalse($defaultCheck['allowed']);
        $this->assertSame('FEATURE_FLAG_DISABLED', $defaultCheck['blockReason']);

        // Gate 2: missing privacy approval
        $g2 = IdentityDocumentSecurity::evaluateExternalIdentityAiGate(array_merge($baseFull, ['privacy_approved' => false]), true);
        $this->assertFalse($g2['allowed']);
        $this->assertSame('PRIVACY_APPROVAL_REQUIRED', $g2['blockReason']);

        // Gate 3: platform policy disabled
        $g3 = IdentityDocumentSecurity::evaluateExternalIdentityAiGate($baseFull, false);
        $this->assertFalse($g3['allowed']);
        $this->assertSame('PLATFORM_POLICY_DISABLED', $g3['blockReason']);

        // Gate 4: ZDR disabled on openrouter
        $g4 = IdentityDocumentSecurity::evaluateExternalIdentityAiGate(array_merge($baseFull, ['zdr_required' => false]), true);
        $this->assertFalse($g4['allowed']);
        $this->assertSame('ZDR_REQUIRED_ON_OPENROUTER', $g4['blockReason']);

        // Gate 5: missing API key
        $g5 = IdentityDocumentSecurity::evaluateExternalIdentityAiGate(array_merge($baseFull, ['api_key' => '']), true);
        $this->assertFalse($g5['allowed']);
        $this->assertSame('API_KEY_MISSING', $g5['blockReason']);

        // Gate 6: non-vision model
        $g6 = IdentityDocumentSecurity::evaluateExternalIdentityAiGate(array_merge($baseFull, ['vision_model' => 'meta-llama/llama-3.1-8b']), true);
        $this->assertFalse($g6['allowed']);
        $this->assertSame('MODEL_NOT_VISION_CAPABLE', $g6['blockReason']);

        // All 6 gates pass
        $ok = IdentityDocumentSecurity::evaluateExternalIdentityAiGate($baseFull, true);
        $this->assertTrue($ok['allowed']);
        $this->assertNull($ok['blockReason']);
    }

    public function test_t_kyc_04_retention_purge_cron_auth_legal_hold_and_orphan_reconciliation(): void
    {
        $reviewerToken = $this->loginFixture('kyc_reviewer_1');
        $cronSecret = (string) config('dalilak.cron_secret');

        // 1. Cron screening endpoint rejects missing/wrong Bearer token
        $this->postJson('/api/v1/internal/identity/screening/process')->assertUnauthorized();
        $this->withToken('wrong-secret-token-value-123456')
            ->postJson('/api/v1/internal/identity/screening/process')
            ->assertUnauthorized();

        // 2. Run authorized cron screening + retention purge
        $cronRes = $this->withToken($cronSecret)
            ->postJson('/api/v1/internal/identity/screening/process', [
                'batchSize' => 5,
                'includeRetentionPurge' => true,
            ])
            ->assertOk();

        $this->assertSame('local_only', $cronRes->json('data.screeningMode'));

        // Expired submission WITHOUT legal hold MUST be purged -> physical bytes deleted & preview returns 410 DOCUMENTS_PURGED!
        $expiredFullDiskPath = ProviderStorageManager::BUCKET_IDENTITY_DOCUMENTS.'/'.R04SyntheticFixtureSeeder::retentionExpiredPath();
        $this->assertFalse(Storage::disk('local')->exists($expiredFullDiskPath));

        $this->withToken($reviewerToken)
            ->get('/api/v1/admin/identity/submissions/'.R04SyntheticFixtureSeeder::SUBMISSIONS['retention_expired'].'/documents/'.R04SyntheticFixtureSeeder::DOCUMENTS['retention_expired_front'])
            ->assertStatus(410)
            ->assertJsonPath('error.code', 'DOCUMENTS_PURGED');

        // Verify immutable `documents_purged` audit row exists on the purged submission
        $purgedDetail = $this->withToken($reviewerToken)
            ->getJson('/api/v1/admin/identity/submissions/'.R04SyntheticFixtureSeeder::SUBMISSIONS['retention_expired'])
            ->assertOk();
        $this->assertTrue((bool) $purgedDetail->json('data.submission.documents_purged'));
        $this->assertContains('documents_purged', array_column((array) $purgedDetail->json('data.submission.audit_logs'), 'action'));

        // Expired submission WITH `legal_hold = true` MUST NOT be purged & preview still returns 200!
        $holdFullDiskPath = ProviderStorageManager::BUCKET_IDENTITY_DOCUMENTS.'/'.R04SyntheticFixtureSeeder::retentionLegalHoldPath();
        $this->assertTrue(Storage::disk('local')->exists($holdFullDiskPath));

        $this->withToken($reviewerToken)
            ->get('/api/v1/admin/identity/submissions/'.R04SyntheticFixtureSeeder::SUBMISSIONS['retention_legalhold'].'/documents/'.R04SyntheticFixtureSeeder::DOCUMENTS['retention_legalhold_front'])
            ->assertOk();

        // 3. Orphan reconciliation removes stale uncommitted files while keeping active/committed files intact
        $user = $this->createVerifiedUser('orphan');
        $orphanPath = ProviderStorageManager::buildOwnerScopedPath($user['userId'], 'png');
        $orphanBytes = $this->buildSyntheticPng('orphan-file', 400, 300);

        ActorContext::runAs($user['userId'], function ($conn) use ($orphanPath, $orphanBytes): void {
            app(ProviderStorageManager::class)->storeAndRecord(
                $conn,
                ProviderStorageManager::BUCKET_PORTFOLIO,
                $orphanPath,
                $orphanBytes,
                'image/png',
            );
        });

        $this->assertTrue(Storage::disk('public')->exists("portfolio/{$orphanPath}"));

        // Run artisan orphan reconciler with `--minutes=0`
        $exitCode = Artisan::call('dalilak:storage:reconcile-orphans', ['--minutes' => 0, '--limit' => 50]);
        $this->assertSame(0, $exitCode);
        $this->assertFalse(Storage::disk('public')->exists("portfolio/{$orphanPath}"));
        // Legal hold KYC file MUST remain untouched
        $this->assertTrue(Storage::disk('local')->exists($holdFullDiskPath));
    }
}
