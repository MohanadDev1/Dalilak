<?php

namespace Tests\Feature;

use App\Services\LocalTestMailbox;
use App\Services\RequestDisputeService;
use App\Services\SafetyReportService;
use App\Services\ScheduledJobsService;
use App\Services\TrustEngineService;
use App\Support\ActorContext;
use App\Support\ProviderStorageManager;
use Carbon\Carbon;
use Database\Seeders\R07SyntheticFixtureSeeder;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Symfony\Component\Process\Process;
use Tests\TestCase;

/**
 * R07 Verification Suite: Order Disputes, Evidence Vault, Confidential Safety Reports,
 * Verified Violation Ledger, Progressive Trust Enforcement, Cross-Mode Capability Guards,
 * and the 4 Migrated Local Scheduled Jobs.
 *
 * Covers: T-DSP-01, T-DSP-02, T-SEC-22, T-SAF-01, T-TRS-01, T-TRS-02, T-TRS-03,
 * T-JOB-01, T-JOB-02, T-JOB-03, T-SEC-23, plus concurrent close/dispute race & DB invariants.
 */
class R07DisputesSafetyTrustSchedulerTest extends TestCase
{
    private const TEST_PASSWORD = 'R07TestPass123!';

    private const TEST_CRON_SECRET = 'r07-isolated-cron-secret-2026-test-only';

    /** @var array<int, string> */
    private array $createdProviderUserIds = [];

    /** @var array<int, string> */
    private array $createdServiceIds = [];

    /** @var array<int, string> */
    private array $createdRequestIds = [];

    /** @var array<int, string> */
    private array $createdEmails = [];

    private int $ipOctet = 10;

    protected function setUp(): void
    {
        parent::setUp();

        config()->set('dalilak.auth.local_mailbox_enabled', true);
        config()->set('dalilak.auth.local_mailbox_path', storage_path('app/private/r07-test-mailbox.jsonl'));
        config()->set('dalilak.cron_secret', self::TEST_CRON_SECRET);
        app(LocalTestMailbox::class)->clear();
        Cache::flush();
        Carbon::setTestNow();
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();

        // Unpublish any synthetic providers/services created during R07 tests so R03 catalog counts stay exact!
        foreach ($this->createdProviderUserIds as $uid) {
            try {
                ActorContext::runAs($uid, function (ConnectionInterface $conn) use ($uid): void {
                    $providerId = $conn->scalar('SELECT id FROM public.provider_profiles WHERE user_id = ?::uuid', [$uid]);
                    if (is_string($providerId)) {
                        $conn->update(
                            "UPDATE public.services SET status = 'inactive', is_active = false WHERE provider_id = ?::uuid",
                            [$providerId],
                        );
                        $conn->update(
                            'UPDATE public.provider_profiles SET is_published = false, is_available = false WHERE id = ?::uuid',
                            [$providerId],
                        );
                    }
                });
            } catch (\Throwable) {
                // ignore
            }
        }

        // Cleanup synthetic OTP challenges
        foreach ($this->createdEmails as $email) {
            try {
                DB::connection('pgsql_auth')->scalar('SELECT app_private.otp_cleanup_test_email(?)', [$email]);
            } catch (\Throwable) {
                // ignore
            }
        }

        // Lift any test restrictions created on fixtures? (Fixtures only used as admins, never subjects)
        Cache::flush();
        parent::tearDown();
    }

    // -------------------------------------------------------------------------
    // T-DSP-01, T-DSP-02, T-SEC-22 + Admin Resolution + Appeals + Concurrency Race
    // -------------------------------------------------------------------------

    public function test_t_dsp_01_02_t_sec_22_dispute_lifecycle_timer_freeze_evidence_vault_resolution_and_appeal(): void
    {
        $provider = $this->createReadyProvider('dsp-prov');
        $customer = $this->createVerifiedUser('dsp-cust');
        $outsider = $this->createVerifiedUser('dsp-out');

        $genericAdminToken = $this->loginFixture(R07SyntheticFixtureSeeder::USERS['generic_admin']['email']);
        $resolver1Token = $this->loginFixture(R07SyntheticFixtureSeeder::USERS['disputes_resolver_1']['email']);
        $resolver1Id = R07SyntheticFixtureSeeder::USERS['disputes_resolver_1']['id'];
        $resolver2Id = R07SyntheticFixtureSeeder::USERS['disputes_resolver_2']['id'];
        $genericAdminId = R07SyntheticFixtureSeeder::USERS['generic_admin']['id'];

        $orderId = $this->advanceOrderToDeliveredWithConfirmedPayment($customer, $provider);

        // Send an ephemeral chat message before dispute (must be preserved during dispute & hold!)
        $this->withHeaders(['Authorization' => "Bearer {$customer['token']}"])
            ->postJson("/api/v1/requests/{$orderId}/chat/messages", [
                'body' => 'Pre-dispute chat message that must be preserved under evidence hold.',
                'clientMessageId' => (string) Str::uuid(),
            ])
            ->assertStatus(201);

        // Record stage deadline before dispute
        $beforeDeadline = $this->withHeaders(['Authorization' => "Bearer {$customer['token']}"])
            ->getJson("/api/v1/requests/{$orderId}/deadlines")
            ->assertStatus(200)
            ->json('data');
        $this->assertNull($beforeDeadline['deadlinePausedAt']);

        // 1. Customer opens dispute (`T-DSP-01`, `T-DSP-02`)
        $openRes = $this->withHeaders(['Authorization' => "Bearer {$customer['token']}"])
            ->postJson("/api/v1/requests/{$orderId}/disputes", [
                'reasonCategory' => 'incomplete_delivery',
                'summary' => 'The delivered package is missing the agreed source files and documentation.',
            ])
            ->assertStatus(201);

        $disputeId = (string) $openRes->json('data.disputeId');
        $caseNumber = (string) $openRes->json('data.caseNumber');
        $this->assertMatchesRegularExpression('/^DSP-\d{4}-\d{6}$/', $caseNumber);
        $this->assertTrue((bool) $openRes->json('data.disputesData.hasActiveDispute'));
        $this->assertTrue((bool) $openRes->json('data.disputesData.evidencePreservationHold'));

        // Verify `T-DSP-02`: stage deadline timer automatically frozen!
        $frozenDeadline = $this->withHeaders(['Authorization' => "Bearer {$customer['token']}"])
            ->getJson("/api/v1/requests/{$orderId}/deadlines")
            ->assertStatus(200)
            ->json('data');
        $this->assertNotNull($frozenDeadline['deadlinePausedAt']);
        $this->assertGreaterThan(0, (int) $frozenDeadline['deadlineRemainingSeconds']);

        // Verify live `disputes_data` is hydrated in `GET /api/v1/requests/{id}`
        $detail = $this->withHeaders(['Authorization' => "Bearer {$customer['token']}"])
            ->getJson("/api/v1/requests/{$orderId}")
            ->assertStatus(200);
        $this->assertTrue((bool) $detail->json('data.request.has_active_dispute'));
        $this->assertSame($disputeId, $detail->json('data.request.disputes_data.activeDisputeId'));

        // Duplicate open dispute blocked (`409 DISPUTE_ALREADY_OPEN`)
        $this->withHeaders(['Authorization' => "Bearer {$provider['token']}"])
            ->postJson("/api/v1/requests/{$orderId}/disputes", [
                'reasonCategory' => 'other',
                'summary' => 'Attempting to open a second concurrent dispute on the same order.',
            ])
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'DISPUTE_ALREADY_OPEN');

        // Prohibited transaction transitions during active dispute:
        // - Completion blocked (`409`)
        $deliveryId = (string) $detail->json('data.request.current_delivery_id');
        $this->withHeaders(['Authorization' => "Bearer {$customer['token']}"])
            ->postJson("/api/v1/requests/{$orderId}/deliveries/confirm-complete", [
                'deliveryId' => $deliveryId,
            ])
            ->assertStatus(409);

        // - Extension request blocked during active dispute
        $this->withHeaders(['Authorization' => "Bearer {$customer['token']}"])
            ->postJson("/api/v1/requests/{$orderId}/deadlines/extensions", [
                'extensionHours' => 24,
                'reason' => 'Extension must be blocked while active dispute freezes timers.',
            ])
            ->assertStatus(409);

        // 2. Outsider denied; Provider responds to dispute
        $this->withHeaders(['Authorization' => "Bearer {$outsider['token']}"])
            ->getJson("/api/v1/requests/{$orderId}/disputes")
            ->assertStatus(403);

        $this->withHeaders(['Authorization' => "Bearer {$outsider['token']}"])
            ->postJson("/api/v1/disputes/{$disputeId}/responses", [
                'message' => 'Outsider should never be allowed to respond to this dispute.',
            ])
            ->assertStatus(403);

        $this->withHeaders(['Authorization' => "Bearer {$provider['token']}"])
            ->postJson("/api/v1/disputes/{$disputeId}/responses", [
                'message' => 'I uploaded all agreed deliverables and am attaching supporting proof.',
            ])
            ->assertStatus(201);

        // 3. `T-SEC-22`: Anti-polyglot, spoofed MIME, double extension, and invalid UTF-8 rejected!
        $polyglotPng = UploadedFile::fake()->createWithContent(
            'polyglot.png',
            "\x89PNG\r\n\x1A\n\x00\x00\x00\rIHDR<script>alert(1)</script>",
        );
        $this->withHeaders(['Authorization' => "Bearer {$customer['token']}"])
            ->post("/api/v1/disputes/{$disputeId}/evidence", ['file' => $polyglotPng])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'EVIDENCE_INVALID');

        $doubleExt = UploadedFile::fake()->createWithContent('proof.pdf.exe', '%PDF-1.7 test content');
        $this->withHeaders(['Authorization' => "Bearer {$customer['token']}"])
            ->post("/api/v1/disputes/{$disputeId}/evidence", ['file' => $doubleExt])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'EVIDENCE_INVALID');

        $htmlAsTxt = UploadedFile::fake()->createWithContent('notes.txt', '<html><svg onload=alert(1)></svg></html>');
        $this->withHeaders(['Authorization' => "Bearer {$customer['token']}"])
            ->post("/api/v1/disputes/{$disputeId}/evidence", ['file' => $htmlAsTxt])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'EVIDENCE_INVALID');

        $invalidUtf8 = UploadedFile::fake()->createWithContent('bad.txt', "hello \xFF\xFE\x80 binary");
        $this->withHeaders(['Authorization' => "Bearer {$customer['token']}"])
            ->post("/api/v1/disputes/{$disputeId}/evidence", ['file' => $invalidUtf8])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'EVIDENCE_INVALID');

        // 4. Valid private PDF evidence upload -> SHA-256 + no raw storage_path + committed delete blocked
        $validPdfBytes = "%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n";
        $validPdf = UploadedFile::fake()->createWithContent('transfer-evidence.pdf', $validPdfBytes);
        $evRes = $this->withHeaders(['Authorization' => "Bearer {$customer['token']}"])
            ->post("/api/v1/disputes/{$disputeId}/evidence", [
                'file' => $validPdf,
                'description' => 'Signed delivery agreement excerpt',
            ])
            ->assertStatus(201);

        $evidenceId = (string) $evRes->json('data.evidenceId');
        $this->assertSame(hash('sha256', $validPdfBytes), $evRes->json('data.sha256'));
        $this->assertArrayNotHasKey('storage_path', $evRes->json('data.disputesData.disputes.0.evidence.0'));

        // Verify committed dispute evidence CANNOT be deleted via `app_private.delete_file_inventory`
        $storagePath = ActorContext::runAs($resolver1Id, static fn (ConnectionInterface $c) => (string) $c->scalar(
            'SELECT storage_path FROM public.dispute_case_evidence WHERE id = ?::uuid',
            [$evidenceId],
        ));
        $deleteBlocked = false;
        try {
            ActorContext::runAs($customer['id'], static function (ConnectionInterface $c) use ($storagePath): void {
                $c->scalar('SELECT app_private.delete_file_inventory(?, ?)', [
                    ProviderStorageManager::BUCKET_DISPUTE_EVIDENCE,
                    $storagePath,
                ]);
            });
        } catch (\Throwable $e) {
            $deleteBlocked = str_contains($e->getMessage(), 'COMMITTED_DISPUTE_EVIDENCE_DELETE_BLOCKED');
        }
        $this->assertTrue($deleteBlocked, 'Committed dispute evidence MUST be permanently protected from deletion.');

        // Signed URL access matrix: participant (200), disputes:read admin (200), generic admin (403), outsider (403)
        $this->withHeaders(['Authorization' => "Bearer {$outsider['token']}"])
            ->getJson("/api/v1/disputes/{$disputeId}/evidence/{$evidenceId}/download-url")
            ->assertStatus(403);
        $this->withHeaders(['Authorization' => "Bearer {$genericAdminToken}"])
            ->getJson("/api/v1/disputes/{$disputeId}/evidence/{$evidenceId}/download-url")
            ->assertStatus(403);

        $custSigned = $this->withHeaders(['Authorization' => "Bearer {$customer['token']}"])
            ->getJson("/api/v1/disputes/{$disputeId}/evidence/{$evidenceId}/download-url")
            ->assertStatus(200);
        $this->assertSame(60, $custSigned->json('data.expiresInSeconds'));
        $signedUrl = (string) $custSigned->json('data.signedUrl');

        $streamRes = $this->get($signedUrl);
        $streamRes->assertStatus(200);
        $this->assertSame($validPdfBytes, $streamRes->getContent());
        $this->assertStringContainsString('attachment;', (string) $streamRes->headers->get('Content-Disposition'));
        $this->assertStringContainsString('no-store', (string) $streamRes->headers->get('Cache-Control'));
        $this->assertSame("default-src 'none'; sandbox", $streamRes->headers->get('Content-Security-Policy'));
        $this->assertSame('same-origin', $streamRes->headers->get('Cross-Origin-Resource-Policy'));

        // Tampered signature rejected (`403`)
        $this->get($signedUrl.'tamper')->assertStatus(403);

        // Authorized `disputes:read` admin also receives signed URL (`200`)
        $this->withHeaders(['Authorization' => "Bearer {$resolver1Token}"])
            ->getJson("/api/v1/disputes/{$disputeId}/evidence/{$evidenceId}/download-url")
            ->assertStatus(200);

        // 5. Administrative RBAC, internal notes isolation, resolution & independent appeal fairness
        $disputeSvc = app(RequestDisputeService::class);

        // Generic admin without explicit `disputes:manage` / `disputes:resolve` is DENIED (`403`)
        $this->assertSame(403, $disputeSvc->adminManageCase($genericAdminId, $disputeId, 'mark_under_review')['status']);
        $this->assertSame(
            403,
            $disputeSvc->adminResolveCase($genericAdminId, $disputeId, 'return_for_revision', 'Unauthorized resolution attempt.')['status'],
        );

        // Resolver 1 adds `admins_only` internal note — verify participants NEVER see it!
        $noteRes = $disputeSvc->adminManageCase($resolver1Id, $disputeId, 'add_internal_note', null, null, 'Confidential internal admin investigation note.');
        $this->assertTrue($noteRes['ok']);

        $participantView = $this->withHeaders(['Authorization' => "Bearer {$customer['token']}"])
            ->getJson("/api/v1/requests/{$orderId}/disputes")
            ->assertStatus(200)
            ->json('data.disputesData.disputes.0');
        $this->assertNull($participantView['findingsSummary']);
        foreach ($participantView['entries'] as $entry) {
            $this->assertNotSame('internal_note', $entry['entryType']);
            $this->assertSame('participants_and_admins', $entry['visibility']);
        }

        // Resolver 1 resolves dispute -> `return_for_revision` (order moves to `revision_requested`, hold stays true)
        $resolveRes = $disputeSvc->adminResolveCase(
            $resolver1Id,
            $disputeId,
            'return_for_revision',
            'Evidence confirms missing source files; returning order to provider for revision.',
            false,
            'Internal finding: source zip omitted in v1 delivery.',
            'تمت مراجعة الأدلة وإعادة الطلب لمقدم الخدمة لاستكمال الملفات المتفق عليها.',
        );
        $this->assertTrue($resolveRes['ok']);
        $this->assertSame('revision_requested', $resolveRes['resolution']['order_status']);

        // Cannot lift evidence hold while appeal window is still open (`ACTIVE_DISPUTE_REQUIRES_HOLD`)
        $liftEarly = $disputeSvc->adminSetEvidenceHold($resolver1Id, $orderId, false, 'Attempt to lift hold during active appeal window.');
        $this->assertFalse($liftEarly['ok']);
        $this->assertSame('ACTIVE_DISPUTE_REQUIRES_HOLD', $liftEarly['errorCode']);

        // 6. Provider submits post-resolution appeal (`POST /api/v1/disputes/{id}/appeal`)
        $appealRes = $this->withHeaders(['Authorization' => "Bearer {$provider['token']}"])
            ->postJson("/api/v1/disputes/{$disputeId}/appeal", [
                'appealReason' => 'The full source repository link was delivered inside the approved delivery note.',
            ])
            ->assertStatus(200);
        $this->assertSame('pending', $appealRes->json('data.appealStatus'));

        // Same resolver (`disputes_resolver_1`) BLOCKED from deciding their own appeal (`403 APPEAL_REQUIRES_DIFFERENT_REVIEWER`)
        $sameRev = $disputeSvc->adminDecideAppeal($resolver1Id, $disputeId, 'upheld', 'Original reviewer trying to decide own appeal.');
        $this->assertFalse($sameRev['ok']);
        $this->assertSame('APPEAL_REQUIRES_DIFFERENT_REVIEWER', $sameRev['errorCode']);

        // Independent reviewer (`disputes_resolver_2`) upholds appeal cleanly!
        $indepRev = $disputeSvc->adminDecideAppeal($resolver2Id, $disputeId, 'upheld', 'Independent panel reviewed evidence and upheld original revision decision.');
        $this->assertTrue($indepRev['ok']);
        $this->assertSame('upheld', $indepRev['appealDecision']['appeal_status']);

        // Confirm payment receipts AND chat messages remained intact throughout the entire dispute & appeal!
        $chatMsgs = $this->withHeaders(['Authorization' => "Bearer {$customer['token']}"])
            ->getJson("/api/v1/requests/{$orderId}/chat/messages")
            ->assertStatus(200)
            ->json('data.messages');
        $this->assertNotEmpty($chatMsgs);

        $payCoord = $this->withHeaders(['Authorization' => "Bearer {$customer['token']}"])
            ->getJson("/api/v1/requests/{$orderId}/payments")
            ->assertStatus(200)
            ->json('data.receipts');
        $this->assertCount(1, $payCoord);
        $this->assertSame('confirmed', $payCoord[0]['status']);
    }

    public function test_concurrent_dispute_open_and_customer_complete_race_serializes_atomically(): void
    {
        $provider = $this->createReadyProvider('race-prov');
        $customer = $this->createVerifiedUser('race-cust');
        $orderId = $this->advanceOrderToDeliveredWithConfirmedPayment($customer, $provider);

        $deliveryId = ActorContext::runAs($customer['id'], static fn (ConnectionInterface $c) => (string) $c->scalar(
            'SELECT current_delivery_id FROM public.service_requests WHERE id = ?::uuid',
            [$orderId],
        ));

        // Send a chat message so we verify evidence_preservation_hold never loses chat if dispute opens first
        $this->withHeaders(['Authorization' => "Bearer {$customer['token']}"])
            ->postJson("/api/v1/requests/{$orderId}/chat/messages", [
                'body' => 'Concurrent race integrity check message.',
                'clientMessageId' => (string) Str::uuid(),
            ])
            ->assertStatus(201);

        $phpBin = PHP_BINARY;
        $backendDir = base_path();

        $openScript = sprintf(
            'require "vendor/autoload.php"; $app = require "bootstrap/app.php"; $app->make(Illuminate\\Contracts\\Console\\Kernel::class)->bootstrap(); $r = $app->make(App\\Services\\RequestDisputeService::class)->openDispute(%s, %s, "non_delivery", "Concurrent dispute opening race test summary."); echo json_encode(["op"=>"dispute","ok"=>$r["ok"],"status"=>$r["status"],"code"=>$r["errorCode"] ?? null]);',
            var_export($provider['id'], true),
            var_export($orderId, true),
        );
        $completeScript = sprintf(
            'require "vendor/autoload.php"; $app = require "bootstrap/app.php"; $app->make(Illuminate\\Contracts\\Console\\Kernel::class)->bootstrap(); $r = $app->make(App\\Services\\RequestDeliveryService::class)->confirmAndComplete(%s, %s, %s); echo json_encode(["op"=>"complete","ok"=>$r["ok"],"status"=>$r["status"],"code"=>$r["errorCode"] ?? null]);',
            var_export($customer['id'], true),
            var_export($orderId, true),
            var_export($deliveryId, true),
        );

        $p1 = new Process([$phpBin, '-r', $openScript], $backendDir, [
            'APP_ENV' => 'testing',
            'DB_DATABASE' => 'dalilak_test',
        ]);
        $p2 = new Process([$phpBin, '-r', $completeScript], $backendDir, [
            'APP_ENV' => 'testing',
            'DB_DATABASE' => 'dalilak_test',
        ]);

        $p1->start();
        $p2->start();
        $p1->wait();
        $p2->wait();

        $r1 = json_decode(trim($p1->getOutput()), true);
        $r2 = json_decode(trim($p2->getOutput()), true);

        $this->assertIsArray($r1, 'Dispute child process failed: '.$p1->getErrorOutput());
        $this->assertIsArray($r2, 'Complete child process failed: '.$p2->getErrorOutput());

        // Inspect final DB consistency (serialized via FOR UPDATE lock on `service_requests`)
        $final = ActorContext::runAs($customer['id'], static fn (ConnectionInterface $c) => $c->selectOne(
            'SELECT status, has_active_dispute, evidence_preservation_hold FROM public.service_requests WHERE id = ?::uuid',
            [$orderId],
        ));
        $this->assertNotNull($final);

        if ($r1['ok'] && ! $r2['ok']) {
            // Dispute won lock first -> completion blocked with 409, order stayed `delivered` & held!
            $this->assertSame('delivered', $final->status);
            $this->assertTrue((bool) $final->has_active_dispute);
            $this->assertTrue((bool) $final->evidence_preservation_hold);
            $this->assertSame(409, $r2['status']);
        } elseif ($r2['ok'] && $r1['ok']) {
            // Completion won lock first -> post-completion dispute succeeded cleanly within 7-day window & enabled hold!
            $this->assertSame('completed', $final->status);
            $this->assertTrue((bool) $final->has_active_dispute);
            $this->assertTrue((bool) $final->evidence_preservation_hold);
        } else {
            $this->fail('Unexpected race outcome: '.json_encode([$r1, $r2]));
        }
    }

    // -------------------------------------------------------------------------
    // T-SAF-01: Confidential Safety Reports (Separate from Disputes, Zero Auto-Penalty)
    // -------------------------------------------------------------------------

    public function test_t_saf_01_confidential_safety_reports_zero_auto_penalties_and_rbac(): void
    {
        $provider = $this->createReadyProvider('saf-prov');
        $reporter = $this->createVerifiedUser('saf-rep');
        $extraTarget1 = $this->createVerifiedUser('saf-t1');
        $extraTarget2 = $this->createVerifiedUser('saf-t2');
        $extraTarget3 = $this->createVerifiedUser('saf-t3');
        $extraTarget4 = $this->createVerifiedUser('saf-t4');
        $extraTarget5 = $this->createVerifiedUser('saf-t5');

        // 1. Self-report blocked (`403 SELF_REPORT_FORBIDDEN`)
        $this->withHeaders(['Authorization' => "Bearer {$provider['token']}"])
            ->postJson('/api/v1/safety-reports', [
                'targetType' => 'provider_profile',
                'targetId' => $provider['providerId'],
                'category' => 'fraud_or_impersonation',
                'description' => 'Attempting to self-report own provider profile should fail.',
            ])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'SELF_REPORT_FORBIDDEN');

        // 2. Valid safety report generates `RPT-YYYY-NNNNNN` without ANY penalty on target!
        $res = $this->withHeaders(['Authorization' => "Bearer {$reporter['token']}"])
            ->postJson('/api/v1/safety-reports', [
                'targetType' => 'provider_profile',
                'targetId' => $provider['providerId'],
                'category' => 'misleading_service',
                'description' => 'This is an unverified report claiming misleading service pricing details.',
            ])
            ->assertStatus(201);

        $reportId = (string) $res->json('data.reportId');
        $this->assertMatchesRegularExpression('/^RPT-\d{4}-\d{6}$/', (string) $res->json('data.caseNumber'));

        // Verify ZERO auto-penalty on reported provider's account, profile, service, or trust points!
        $standing = $this->withHeaders(['Authorization' => "Bearer {$provider['token']}"])
            ->getJson('/api/v1/trust/me')
            ->assertStatus(200)
            ->json('data.trustCenter');
        $this->assertSame('active', $standing['accountStatus']);
        $this->assertSame(0, $standing['activePoints']);
        $this->assertSame([], $standing['restrictions']);

        $stillPublished = ActorContext::runAs($provider['id'], static fn (ConnectionInterface $c) => $c->selectOne(
            'SELECT pp.is_published, s.is_active FROM public.provider_profiles pp JOIN public.services s ON s.provider_id = pp.id WHERE pp.id = ?::uuid LIMIT 1',
            [$provider['providerId']],
        ));
        $this->assertTrue((bool) $stillPublished->is_published);
        $this->assertTrue((bool) $stillPublished->is_active);

        // 3. Duplicate open report on same target blocked (`409 DUPLICATE_OPEN_REPORT`)
        $this->withHeaders(['Authorization' => "Bearer {$reporter['token']}"])
            ->postJson('/api/v1/safety-reports', [
                'targetType' => 'provider_profile',
                'targetId' => $provider['providerId'],
                'category' => 'spam_or_abuse',
                'description' => 'Second open report by the same reporter on the exact same provider.',
            ])
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'DUPLICATE_OPEN_REPORT');

        // 4. RBAC separation on triage: generic_admin & disputes_resolver_1 DENIED; reports_manager ALLOWED
        $safetySvc = app(SafetyReportService::class);
        $this->assertSame(
            403,
            $safetySvc->adminManageReport(R07SyntheticFixtureSeeder::USERS['generic_admin']['id'], $reportId, 'dismissed', 'no_violation_found', 'Unauthorized dismissal attempt.')['status'],
        );
        $this->assertSame(
            403,
            $safetySvc->adminManageReport(R07SyntheticFixtureSeeder::USERS['disputes_resolver_1']['id'], $reportId, 'dismissed', 'no_violation_found', 'Dispute admin lacks reports:manage.')['status'],
        );

        $dismissed = $safetySvc->adminManageReport(
            R07SyntheticFixtureSeeder::USERS['reports_manager']['id'],
            $reportId,
            'dismissed',
            'no_violation_found',
            'Investigated false report claim; provider listing accurately reflects pricing.',
            'تمت مراجعة البلاغ وتبين عدم وجود مخالفة.',
        );
        $this->assertTrue($dismissed['ok']);

        // 5. 24-hour abuse flood limit (`5/24h` -> 6th returns `429 RATE_LIMIT_EXCEEDED`)
        foreach ([$extraTarget1, $extraTarget2, $extraTarget3, $extraTarget4] as $idx => $t) {
            $this->withHeaders(['Authorization' => "Bearer {$reporter['token']}"])
                ->postJson('/api/v1/safety-reports', [
                    'targetType' => 'user',
                    'targetId' => $t['id'],
                    'category' => 'spam_or_abuse',
                    'description' => "Distinct report #{$idx} within 24h window to exercise DB flood limit.",
                ])
                ->assertStatus(201);
        }

        $this->withHeaders(['Authorization' => "Bearer {$reporter['token']}"])
            ->postJson('/api/v1/safety-reports', [
                'targetType' => 'user',
                'targetId' => $extraTarget5['id'],
                'category' => 'spam_or_abuse',
                'description' => 'Sixth report within 24 hours must be blocked by DB rate limit.',
            ])
            ->assertStatus(429)
            ->assertJsonPath('error.code', 'RATE_LIMIT_EXCEEDED');
    }

    // -------------------------------------------------------------------------
    // T-TRS-01, T-TRS-02, T-TRS-03: Success Formula, Ledger, Dual-Control,
    // Reversals, Appeals & Server-Side Cross-Mode Capability Enforcement
    // -------------------------------------------------------------------------

    public function test_t_trs_01_02_03_trust_metrics_verified_ledger_dual_control_reversals_appeals_and_cross_mode_guards(): void
    {
        $provider = $this->createReadyProvider('trs-prov');
        $otherProvider = $this->createReadyProvider('trs-other-prov');
        $customer = $this->createVerifiedUser('trs-cust');

        $trustSvc = app(TrustEngineService::class);
        $disputeSvc = app(RequestDisputeService::class);
        $genericAdminId = R07SyntheticFixtureSeeder::USERS['generic_admin']['id'];
        $trustManagerId = R07SyntheticFixtureSeeder::USERS['trust_manager']['id'];
        $approver1Id = R07SyntheticFixtureSeeder::USERS['trust_approver_1']['id'];
        $approver2Id = R07SyntheticFixtureSeeder::USERS['trust_approver_2']['id'];

        // --- PART A (`T-TRS-01`): Provider Transaction Success Formula ---
        // Create 9 distinct completed orders + 2 same-day duplicates (deduped) + 1 excluded fraud order + 1 neutral cancel + 1 rejected
        $completedIds = [];
        for ($i = 0; $i < 9; $i++) {
            $c = $this->createVerifiedUser("trs-c{$i}");
            $completedIds[] = $this->advanceOrderToCompleted($c, $provider);
        }

        // Same-day same-customer+service extra completion (must deduplicate to 1!)
        $sameCust = $this->createVerifiedUser('trs-dedup');
        $dup1 = $this->advanceOrderToCompleted($sameCust, $provider);
        $dup2 = $this->advanceOrderToCompleted($sameCust, $provider);
        // Mark the 10th distinct customer (`dup1`/`dup2`) as excluded for now? Better: mark one of the 9 as excluded so total eligible = 9!
        $this->assertTrue($disputeSvc->adminSetTrustAttribution($approver1Id, $completedIds[8], false, true, 'Excluded fraudulent test order from trust success metrics.')['ok']);

        // Add 1 ordinary rejected & 1 neutral customer-cancelled order (both excluded from denominator)
        $rejCust = $this->createVerifiedUser('trs-rej');
        $rejOrderId = $this->createPendingOrder($rejCust, $provider);
        $this->withHeaders(['Authorization' => "Bearer {$provider['token']}"])
            ->postJson("/api/v1/requests/{$rejOrderId}/transition", ['action' => 'reject'])
            ->assertStatus(200);

        $cancCust = $this->createVerifiedUser('trs-canc');
        $cancOrderId = $this->createPendingOrder($cancCust, $provider);
        $this->withHeaders(['Authorization' => "Bearer {$cancCust['token']}"])
            ->postJson("/api/v1/requests/{$cancOrderId}/transition", ['action' => 'cancel'])
            ->assertStatus(200);

        // Below minimum sample (9 eligible: 8 distinct + 1 deduplicated pair): successRatePercent MUST be NULL!
        $metricsBelow = $trustSvc->getPublicProviderMetrics([$provider['providerId']])[$provider['providerId']];
        $this->assertSame(9, $metricsBelow['successfulCount']);
        $this->assertSame(0, $metricsBelow['providerFailureCount']);
        $this->assertSame(9, $metricsBelow['eligibleFinalizedCount']);
        $this->assertFalse($metricsBelow['hasSufficientSample']);
        $this->assertNull($metricsBelow['successRatePercent']);

        // Attribute the cancelled order to provider failure -> eligible reaches 10 (`9 / 10 = 90.0%`)!
        $this->assertTrue($disputeSvc->adminSetTrustAttribution($approver1Id, $cancOrderId, true, false, 'Confirmed provider-attributable failure following review.')['ok']);
        $metricsAtTen = $trustSvc->getPublicProviderMetrics([$provider['providerId']])[$provider['providerId']];
        $this->assertSame(9, $metricsAtTen['successfulCount']);
        $this->assertSame(1, $metricsAtTen['providerFailureCount']);
        $this->assertSame(10, $metricsAtTen['eligibleFinalizedCount']);
        $this->assertTrue($metricsAtTen['hasSufficientSample']);
        $this->assertSame(90.0, $metricsAtTen['successRatePercent']);

        // --- PART B (`T-TRS-02`): Verified Ledger Only, Dual-Control, Dedup, Reversals & Appeals ---
        // Open an active dispute & verify recording a violation linked to an UNRESOLVED dispute is blocked!
        $activeOrderForTest = $this->advanceOrderToAccepted($customer, $provider);
        $openDispId = (string) $this->withHeaders(['Authorization' => "Bearer {$customer['token']}"])
            ->postJson("/api/v1/requests/{$activeOrderForTest}/disputes", [
                'reasonCategory' => 'payment_not_received',
                'summary' => 'Active unresolved dispute that cannot emit misconduct points yet.',
            ])
            ->assertStatus(201)
            ->json('data.disputeId');

        $unresolvedBlocked = $trustSvc->adminRecordViolation($trustManagerId, [
            'subjectUserId' => $provider['id'],
            'roleContext' => 'provider',
            'violationCategory' => 'proven_payment_evidence_fraud',
            'evidenceReference' => 'DSP-UNRESOLVED',
            'findingsSummary' => 'Attempting to record points before dispute resolution.',
            'participantVisibleReason' => 'Unresolved dispute cannot issue penalties.',
            'relatedDisputeId' => $openDispId,
        ]);
        $this->assertFalse($unresolvedBlocked['ok']);
        $this->assertSame('UNRESOLVED_CASE_FORBIDDEN', $unresolvedBlocked['errorCode']);

        // Generic admin without `trust:manage` denied (`403`)
        $this->assertSame(403, $trustSvc->adminRecordViolation($genericAdminId, [
            'subjectUserId' => $provider['id'],
            'roleContext' => 'both',
            'violationCategory' => 'confirmed_harassment_or_abuse',
            'evidenceReference' => 'REF-GENERIC',
            'findingsSummary' => 'Generic admin lacks explicit trust:manage permission.',
            'participantVisibleReason' => 'Unauthorized trust action.',
        ])['status']);

        // `trust_approver_1` records severe 40pt violation -> stays `pending_approval` because `trust_approver_2` exists!
        $incidentKey = 'r07-fraud-'.Str::uuid();
        $severeRec = $trustSvc->adminRecordViolation($approver1Id, [
            'subjectUserId' => $provider['id'],
            'roleContext' => 'both',
            'violationCategory' => 'proven_payment_evidence_fraud',
            'evidenceReference' => 'CASE-FRAUD-40',
            'findingsSummary' => 'Documented verified payment receipt alteration confirmed by audit.',
            'participantVisibleReason' => 'تم إثبات تلاعب في إثبات التحويل المالي وفق مراجعة إدارية موثقة.',
            'incidentKey' => $incidentKey,
        ]);
        $this->assertTrue($severeRec['ok']);
        $this->assertSame('pending_approval', $severeRec['violation']['approval_status']);
        $severeEntryId = (string) $severeRec['violation']['entry_id'];

        // Pending violation adds ZERO active points & ZERO restrictions!
        $centerPending = $this->withHeaders(['Authorization' => "Bearer {$provider['token']}"])
            ->getJson('/api/v1/trust/me')
            ->assertStatus(200)
            ->json('data.trustCenter');
        $this->assertSame(0, $centerPending['activePoints']);
        $this->assertSame([], $centerPending['restrictions']);

        // Duplicate incident key rejected (`409 DUPLICATE_LEDGER_ENTRY`)
        $dupIncident = $trustSvc->adminRecordViolation($approver1Id, [
            'subjectUserId' => $provider['id'],
            'roleContext' => 'both',
            'violationCategory' => 'proven_payment_evidence_fraud',
            'evidenceReference' => 'CASE-FRAUD-40-DUP',
            'findingsSummary' => 'Duplicate event for the exact same incident key must be blocked.',
            'participantVisibleReason' => 'Duplicate violation attempt.',
            'incidentKey' => $incidentKey,
        ]);
        $this->assertFalse($dupIncident['ok']);
        $this->assertSame('DUPLICATE_LEDGER_ENTRY', $dupIncident['errorCode']);

        // Self-approval by `trust_approver_1` BLOCKED (`403 DUAL_CONTROL_REQUIRED`)!
        $selfApprove = $trustSvc->adminApproveViolation($approver1Id, $severeEntryId, 'approved', 'Decision maker attempting self-approval.');
        $this->assertFalse($selfApprove['ok']);
        $this->assertSame('DUAL_CONTROL_REQUIRED', $selfApprove['errorCode']);

        // Independent `trust_approver_2` approves -> active points = 40 -> `transaction_restriction` (`restrict_new_transactions`)!
        $approved = $trustSvc->adminApproveViolation($approver2Id, $severeEntryId, 'approved', 'Independent second approver verified forensic evidence.');
        $this->assertTrue($approved['ok']);
        $this->assertSame('approved', $approved['approval']['approval_status']);
        $this->assertSame(40, $approved['approval']['enforcement']['active_points']);
        $this->assertSame('transaction_restriction', $approved['approval']['enforcement']['tier']);

        // --- PART C (`T-TRS-03`): Cross-Mode Server-Side Capability Enforcement Across R04–R06 ---
        // 1. Customer mode blocked from creating new service request (`403 TRUST_RESTRICTION_BLOCKED`)
        $this->withHeaders(['Authorization' => "Bearer {$provider['token']}"])
            ->postJson('/api/v1/requests', [
                'serviceId' => $otherProvider['serviceId'],
                'providerId' => $otherProvider['providerId'],
                'description' => 'Restricted user attempting to evade by switching to customer mode.',
                'deliveryType' => 'remote',
                'location' => null,
            ])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'TRUST_RESTRICTION_BLOCKED');

        // 2. Provider mode blocked from accepting a pending order (`403 TRUST_RESTRICTION_BLOCKED`)
        $pendingCustomer = $this->createVerifiedUser('trs-pending-c');
        $pendingOrderForRestrictedProv = $this->createPendingOrder($pendingCustomer, $provider);
        $this->withHeaders(['Authorization' => "Bearer {$provider['token']}"])
            ->postJson("/api/v1/requests/{$pendingOrderForRestrictedProv}/transition", ['action' => 'accept'])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'TRUST_RESTRICTION_BLOCKED');

        // 3. Provider mode blocked from publishing profile (`publish_provider_profile`, `403 TRUST_RESTRICTION_BLOCKED`)
        $this->withHeaders(['Authorization' => "Bearer {$provider['token']}"])
            ->postJson('/api/v1/provider/profile/publish', ['publishDraftServices' => false])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'TRUST_RESTRICTION_BLOCKED');

        // 4. Ongoing-order chat STILL ALLOWED under `restrict_new_transactions` (doesn't block messaging!)
        $this->withHeaders(['Authorization' => "Bearer {$provider['token']}"])
            ->postJson("/api/v1/requests/{$activeOrderForTest}/chat/messages", [
                'body' => 'Existing order communication remains permitted under transaction restriction.',
                'clientMessageId' => (string) Str::uuid(),
            ])
            ->assertStatus(201);

        // 5. Escalate with approved 25pt harassment violation -> total = 65pt (`temporary_suspension`)!
        $harassRec = $trustSvc->adminRecordViolation($approver1Id, [
            'subjectUserId' => $provider['id'],
            'roleContext' => 'both',
            'violationCategory' => 'confirmed_harassment_or_abuse',
            'evidenceReference' => 'CASE-ABUSE-25',
            'findingsSummary' => 'Confirmed abusive conduct documented in resolved review.',
            'participantVisibleReason' => 'تم إثبات مخالفة سلوك مسيء بعد مراجعة إدارية موثقة.',
            'incidentKey' => 'r07-abuse-'.Str::uuid(),
        ]);
        $this->assertTrue($harassRec['ok']);
        $this->assertSame('approved', $harassRec['violation']['approval_status']);
        $this->assertSame(65, $harassRec['violation']['enforcement']['active_points']);
        $this->assertSame('temporary_suspension', $harassRec['violation']['enforcement']['tier']);
        $harassEntryId = (string) $harassRec['violation']['entry_id'];

        // Under `temporary_suspension`, R06 chat (`send_message`), R06 reviews (`submit_review`),
        // and R04 portfolio (`manage_portfolio`) are ALL server-side blocked (`403 TRUST_RESTRICTION_BLOCKED`)!
        $this->withHeaders(['Authorization' => "Bearer {$provider['token']}"])
            ->postJson("/api/v1/requests/{$activeOrderForTest}/chat/messages", [
                'body' => 'Blocked under temporary_suspension.',
                'clientMessageId' => (string) Str::uuid(),
            ])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'TRUST_RESTRICTION_BLOCKED');

        $this->withHeaders(['Authorization' => "Bearer {$provider['token']}"])
            ->post('/api/v1/provider/portfolio', [
                'title' => 'Blocked portfolio item',
                'image' => UploadedFile::fake()->createWithContent('p.png', $this->minimalValidPng()),
            ])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'TRUST_RESTRICTION_BLOCKED');

        $this->withHeaders(['Authorization' => "Bearer {$provider['token']}"])
            ->postJson('/api/v1/reviews', [
                'provider_id' => $otherProvider['providerId'],
                'service_request_id' => $completedIds[0],
                'rating' => 5,
                'comment' => 'Blocked review under temporary suspension.',
            ])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'TRUST_RESTRICTION_BLOCKED');

        // Due process preserved: temporarily suspended user STILL accesses `GET /api/v1/trust/me` & capability API!
        $this->withHeaders(['Authorization' => "Bearer {$provider['token']}"])
            ->getJson('/api/v1/trust/capability?capability=create_service_request')
            ->assertStatus(200)
            ->assertJsonPath('data.evaluation.allowed', false);

        // --- PART D: Reversal Edge Cases (No Double-Deduction / No Negative Credit) & Appeal Overturn ---
        $rev1 = $trustSvc->adminReverseViolation($approver2Id, $harassEntryId, 'Verified new evidence warrants reversing this harassment entry.');
        $this->assertTrue($rev1['ok']);

        // Double reversal of same entry blocked (`409 DUPLICATE_LEDGER_ENTRY`)
        $revDup = $trustSvc->adminReverseViolation($approver2Id, $harassEntryId, 'Attempting duplicate reversal on same entry.');
        $this->assertFalse($revDup['ok']);
        $this->assertSame('DUPLICATE_LEDGER_ENTRY', $revDup['errorCode']);

        // Active points dropped cleanly from 65 -> 40 (NOT negative, no double-deduction!)
        $afterRev = $this->withHeaders(['Authorization' => "Bearer {$provider['token']}"])
            ->getJson('/api/v1/trust/me')
            ->assertStatus(200)
            ->json('data.trustCenter');
        $this->assertSame(40, $afterRev['activePoints']);

        // Subject user appeals the 40pt violation (`POST /api/v1/trust/violations/{id}/appeal`)
        $this->withHeaders(['Authorization' => "Bearer {$provider['token']}"])
            ->postJson("/api/v1/trust/violations/{$severeEntryId}/appeal", [
                'appealReason' => 'Bank statement confirms the transfer reference was authentic and valid.',
            ])
            ->assertStatus(200)
            ->assertJsonPath('data.appealStatus', 'pending');

        // Duplicate appeal blocked (`409 APPEAL_ALREADY_SUBMITTED`)
        $this->withHeaders(['Authorization' => "Bearer {$provider['token']}"])
            ->postJson("/api/v1/trust/violations/{$severeEntryId}/appeal", [
                'appealReason' => 'Submitting a duplicate appeal on the same violation entry.',
            ])
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'APPEAL_ALREADY_SUBMITTED');

        // Original decision maker (`approver1`) blocked from deciding appeal (`403 APPEAL_REQUIRES_DIFFERENT_REVIEWER`)
        $selfAppeal = $trustSvc->adminDecideViolationAppeal($approver1Id, $severeEntryId, 'upheld', 'Original decision maker cannot judge own appeal.');
        $this->assertFalse($selfAppeal['ok']);
        $this->assertSame('APPEAL_REQUIRES_DIFFERENT_REVIEWER', $selfAppeal['errorCode']);

        // Independent `approver2` overturns appeal -> active points drop to 0, restrictions lifted!
        $overturned = $trustSvc->adminDecideViolationAppeal($approver2Id, $severeEntryId, 'overturned', 'Verified bank statement; overturning violation and restoring full standing.');
        $this->assertTrue($overturned['ok']);
        $this->assertSame(0, $overturned['appealDecision']['enforcement']['active_points']);
        $this->assertSame('normal', $overturned['appealDecision']['enforcement']['tier']);

        // Capability restored cleanly!
        $this->withHeaders(['Authorization' => "Bearer {$provider['token']}"])
            ->getJson('/api/v1/trust/capability?capability=create_service_request')
            ->assertStatus(200)
            ->assertJsonPath('data.evaluation.allowed', true);
    }

    // -------------------------------------------------------------------------
    // T-JOB-01, T-JOB-02, T-JOB-03, T-SEC-23: Exact 4 Scheduled Jobs, Fake Time,
    // Overlap Lock, Duplicate Runs, Retention Release, Manual Suspension Preservation & DB Invariants
    // -------------------------------------------------------------------------

    public function test_t_job_01_02_03_t_sec_23_scheduler_4_jobs_fake_time_overlap_duplicate_runs_and_invariants(): void
    {
        // 1. Verify exact 4 scheduled commands & UTC schedule timing with deterministic fake time
        $schedule = app(Schedule::class);
        $events = $schedule->events();
        $this->assertCount(4, $events, 'Local scheduler must map EXACTLY the 4 Vercel cron jobs.');

        $cronMap = [];
        foreach ($events as $event) {
            foreach (ScheduledJobsService::ALLOWED_JOBS as $jobName) {
                if (str_contains((string) $event->command, $jobName)) {
                    $cronMap[$jobName] = $event;
                }
            }
        }
        $this->assertCount(4, $cronMap);
        $this->assertSame('0 3 * * *', $cronMap['cancel-expired-requests']->expression);
        $this->assertSame('0 4 * * *', $cronMap['process-identity-screening']->expression);
        $this->assertSame('0 6 * * *', $cronMap['process-transaction-deadlines']->expression);
        $this->assertSame('0 7 * * *', $cronMap['reconcile-trust-enforcement']->expression);

        Carbon::setTestNow(Carbon::parse('2026-12-25 03:00:00', 'UTC'));
        $this->assertTrue($cronMap['cancel-expired-requests']->isDue($this->app));
        $this->assertFalse($cronMap['process-transaction-deadlines']->isDue($this->app));

        Carbon::setTestNow(Carbon::parse('2026-12-25 06:00:00', 'UTC'));
        $this->assertTrue($cronMap['process-transaction-deadlines']->isDue($this->app));
        $this->assertFalse($cronMap['reconcile-trust-enforcement']->isDue($this->app));

        Carbon::setTestNow(Carbon::parse('2026-12-25 07:00:00', 'UTC'));
        $this->assertTrue($cronMap['reconcile-trust-enforcement']->isDue($this->app));

        Carbon::setTestNow(Carbon::parse('2026-12-25 05:30:00', 'UTC'));
        foreach ($cronMap as $ev) {
            $this->assertFalse($ev->isDue($this->app));
        }
        Carbon::setTestNow();

        // 2. `T-SEC-23`: CRON_SECRET auth enforcement & NO arbitrary job dispatcher!
        $this->postJson('/api/v1/internal/scheduler/cancel-expired-requests')
            ->assertStatus(401);
        $this->withHeaders(['Authorization' => 'Bearer wrong-secret-token-value'])
            ->postJson('/api/v1/internal/scheduler/cancel-expired-requests')
            ->assertStatus(401);
        $this->postJson('/api/v1/internal/scheduler/cancel-expired-requests?secret='.self::TEST_CRON_SECRET)
            ->assertStatus(401);
        $this->withHeaders(['Authorization' => 'Bearer '.self::TEST_CRON_SECRET])
            ->postJson('/api/v1/internal/scheduler/arbitrary-shell-command')
            ->assertStatus(404)
            ->assertJsonPath('error.code', 'UNSUPPORTED_SCHEDULED_JOB');

        config()->set('dalilak.cron_secret', '');
        $this->withHeaders(['Authorization' => 'Bearer '.self::TEST_CRON_SECRET])
            ->postJson('/api/v1/internal/scheduler/cancel-expired-requests')
            ->assertStatus(503)
            ->assertJsonPath('error.code', 'CRON_NOT_CONFIGURED');
        config()->set('dalilak.cron_secret', self::TEST_CRON_SECRET);

        // 3. Non-overlap locking check (`409 JOB_ALREADY_RUNNING` + `skipped_overlap` observability)
        $manualLock = Cache::lock(ScheduledJobsService::lockKey('cancel-expired-requests'), 60);
        $this->assertTrue($manualLock->get());
        try {
            $this->withHeaders(['Authorization' => 'Bearer '.self::TEST_CRON_SECRET])
                ->postJson('/api/v1/internal/scheduler/cancel-expired-requests')
                ->assertStatus(409)
                ->assertJsonPath('error.code', 'JOB_ALREADY_RUNNING');
        } finally {
            $manualLock->release();
        }

        // 4. `T-JOB-01`: Expired pending request auto-cancel + duplicate run idempotency
        //    Create fresh isolated orders via real APIs and age ONLY the expired one to 35 days ago in `dalilak_test`
        //    so every repeated test execution deterministically proves `cancelledCount >= 1` on run 1 and `0` on run 2!
        $provider = $this->createReadyProvider('job-prov');
        $custExpired = $this->createVerifiedUser('job-exp');
        $custFresh = $this->createVerifiedUser('job-fresh');
        $expiredOrderId = (string) Str::uuid();
        $this->createdRequestIds[] = $expiredOrderId;
        $daysAgo35 = now()->utc()->subDays(35)->toISOString();
        $this->testOnlyOwnerExec(
            "INSERT INTO public.service_requests (
                id, customer_id, provider_id, service_id, description, delivery_type, location,
                status, created_at, updated_at
             ) VALUES (
                ?::uuid, ?::uuid, ?::uuid, ?::uuid,
                'Isolated R07 test 35-day-old pending request for T-JOB-01.',
                'remote', NULL, 'pending', ?::timestamptz, ?::timestamptz
             )",
            [$expiredOrderId, $custExpired['id'], $provider['providerId'], $provider['serviceId'], $daysAgo35, $daysAgo35],
        );
        $freshOrderId = $this->createPendingOrder($custFresh, $provider);

        $job1Run1 = $this->withHeaders(['Authorization' => 'Bearer '.self::TEST_CRON_SECRET])
            ->postJson('/api/v1/internal/scheduler/cancel-expired-requests')
            ->assertStatus(200)
            ->json('data');
        $this->assertSame('cancel-expired-requests', $job1Run1['job']);
        $this->assertGreaterThanOrEqual(1, (int) $job1Run1['cancelledCount']);

        // Fresh order MUST NOT be cancelled, while 35-day-old order MUST now be `cancelled`!
        $freshStatus = ActorContext::runAs($custFresh['id'], static fn (ConnectionInterface $c) => (string) $c->scalar(
            'SELECT status FROM public.service_requests WHERE id = ?::uuid',
            [$freshOrderId],
        ));
        $this->assertSame('pending', $freshStatus);

        $expiredStatus = ActorContext::runAs($custExpired['id'], static fn (ConnectionInterface $c) => (string) $c->scalar(
            'SELECT status FROM public.service_requests WHERE id = ?::uuid',
            [$expiredOrderId],
        ));
        $this->assertSame('cancelled', $expiredStatus, 'T-JOB-01: 35-day expired pending request MUST be auto-cancelled.');

        // Full duplicate run via Artisan -> `cancelledCount === 0`, zero duplicate mutations!
        $this->assertSame(0, Artisan::call('dalilak:jobs:cancel-expired-requests'));
        $dup1Out = json_decode(trim(Artisan::output()), true);
        $this->assertTrue((bool) ($dup1Out['ok'] ?? false));
        $this->assertSame(0, (int) ($dup1Out['result']['cancelledCount'] ?? -1));

        // 5. `T-JOB-02`: Transaction Deadlines Reminders vs Daily 24h Window, Overdue Marking,
        //    Disputed Skip, Retention Hold Release (chat-only purge preserving payments & dispute evidence) & Duplicate Run Idempotency
        $custUpcoming = $this->createVerifiedUser('job-up');
        $upcomingOrderId = $this->createPendingOrder($custUpcoming, $provider);
        $hoursAhead6 = now()->utc()->addHours(6)->toISOString();
        $hoursAgo66 = now()->utc()->subHours(66)->toISOString();
        $this->testOnlyOwnerExec(
            "SELECT set_config('app.wp04_rpc_context', 'process_deadlines', false);
             UPDATE public.service_requests
             SET stage_started_at = ?::timestamptz,
                 stage_deadline_at = ?::timestamptz,
                 original_stage_deadline_at = ?::timestamptz,
                 deadline_overdue_at = NULL
             WHERE id = ?::uuid",
            [$hoursAgo66, $hoursAhead6, $hoursAhead6, $upcomingOrderId],
        );

        $custOverdue = $this->createVerifiedUser('job-ovd');
        $overdueOrderId = $this->advanceOrderToAccepted($custOverdue, $provider);
        $hoursAgo4 = now()->utc()->subHours(4)->toISOString();
        $hoursAgo52 = now()->utc()->subHours(52)->toISOString();
        $this->testOnlyOwnerExec(
            "SELECT set_config('app.wp04_rpc_context', 'process_deadlines', false);
             UPDATE public.service_requests
             SET current_stage_type = 'customer_payment',
                 stage_started_at = ?::timestamptz,
                 stage_deadline_at = ?::timestamptz,
                 original_stage_deadline_at = ?::timestamptz,
                 deadline_paused_at = NULL,
                 deadline_overdue_at = NULL
             WHERE id = ?::uuid",
            [$hoursAgo52, $hoursAgo4, $hoursAgo4, $overdueOrderId],
        );

        // Fresh closed order with resolved dispute + private evidence + ephemeral chat + expired retention window
        $custRet = $this->createVerifiedUser('job-ret');
        $retentionOrderId = $this->advanceOrderToDeliveredWithConfirmedPayment($custRet, $provider);
        $this->withHeaders(['Authorization' => "Bearer {$custRet['token']}"])
            ->postJson("/api/v1/requests/{$retentionOrderId}/chat/messages", [
                'body' => 'Ephemeral chat message held until retention_release_at expires.',
                'clientMessageId' => (string) Str::uuid(),
            ])
            ->assertStatus(201);
        $retDispId = (string) $this->withHeaders(['Authorization' => "Bearer {$custRet['token']}"])
            ->postJson("/api/v1/requests/{$retentionOrderId}/disputes", [
                'reasonCategory' => 'delivery_quality',
                'summary' => 'Dispute opened to hold chat until retention release expires.',
            ])
            ->assertStatus(201)
            ->json('data.disputeId');
        $retEvFile = UploadedFile::fake()->createWithContent('ret-proof.pdf', "%PDF-1.7\n% retention proof\n%%EOF\n");
        $retEvId = (string) $this->withHeaders([
            'Authorization' => "Bearer {$custRet['token']}",
            'Accept' => 'application/json',
            'Content-Type' => 'multipart/form-data',
        ])
            ->post("/api/v1/disputes/{$retDispId}/evidence", [
                'file' => $retEvFile,
                'description' => 'Permanent dispute evidence surviving chat retention purge.',
            ])
            ->assertStatus(201)
            ->json('data.evidenceId');

        $resolver1Id = R07SyntheticFixtureSeeder::USERS['disputes_resolver_1']['id'];
        $retResolved = app(RequestDisputeService::class)->adminResolveCase(
            $resolver1Id,
            $retDispId,
            'exceptional_complete_order',
            'Resolved completed with evidence preservation hold for retention release test.',
            true,
            'Completed delivery confirmed during administrative adjudication.',
            'تم إغلاق النزاع وإكمال الطلب مع الإبقاء المؤقت على الأدلة حتى انتهاء مهلة الاستئناف.',
        );
        $this->assertTrue($retResolved['ok']);
        $hoursAgo2 = now()->utc()->subHours(2)->toISOString();
        $this->testOnlyOwnerExec(
            "UPDATE public.request_disputes
             SET retention_release_at = ?::timestamptz, appeal_eligible_until = ?::timestamptz
             WHERE id = ?::uuid",
            [$hoursAgo2, $hoursAgo2, $retDispId],
        );

        $custDisputed = $this->createVerifiedUser('job-disp');
        $disputedOrderId = $this->advanceOrderToDeliveredWithConfirmedPayment($custDisputed, $provider);
        $this->withHeaders(['Authorization' => "Bearer {$custDisputed['token']}"])
            ->postJson("/api/v1/requests/{$disputedOrderId}/disputes", [
                'reasonCategory' => 'delivery_mismatch',
                'summary' => 'Disputed order whose stage reminders must be skipped by deadline cron.',
            ])
            ->assertStatus(201);

        // First run of `process-transaction-deadlines`:
        // - Sends `before_deadline` reminder for `$upcomingOrderId` (`stage_deadline_at <= now()+24h`)
        // - Marks `$overdueOrderId` overdue + notifies
        // - Releases expired `$retentionOrderId` hold & purges ONLY ephemeral chat while keeping receipt + dispute evidence
        // - SKIPS disputed order (`$disputedOrderId`)
        $this->assertSame(0, Artisan::call('dalilak:jobs:process-transaction-deadlines'));
        $deadlinesRun1 = json_decode(trim(Artisan::output()), true);
        $this->assertTrue((bool) ($deadlinesRun1['ok'] ?? false));
        $this->assertGreaterThanOrEqual(1, (int) $deadlinesRun1['result']['remindersSent']);
        $this->assertGreaterThanOrEqual(1, (int) $deadlinesRun1['result']['overdueMarked']);
        $this->assertGreaterThanOrEqual(1, (int) $deadlinesRun1['result']['overdueNotified']);
        $this->assertGreaterThanOrEqual(1, (int) $deadlinesRun1['result']['retentionHoldsReleased']);

        // Confirm aged overdue order was marked overdue & notified
        $overdueRow = ActorContext::runAs($custOverdue['id'], static fn (ConnectionInterface $c) => $c->selectOne(
            'SELECT deadline_overdue_at FROM public.service_requests WHERE id = ?::uuid',
            [$overdueOrderId],
        ));
        $this->assertNotNull($overdueRow?->deadline_overdue_at, 'T-JOB-02: aged overdue stage MUST be marked overdue.');

        // Confirm expired retention hold released, ephemeral chat purged, while payment receipt & dispute evidence survived!
        $retState = ActorContext::runAs($resolver1Id, static fn (ConnectionInterface $c) => [
            'hold' => (bool) $c->scalar('SELECT evidence_preservation_hold FROM public.service_requests WHERE id = ?::uuid', [$retentionOrderId]),
            'disputeHold' => (bool) $c->scalar('SELECT preserve_evidence_hold FROM public.request_disputes WHERE id = ?::uuid', [$retDispId]),
            'evidenceCount' => (int) $c->scalar('SELECT count(*)::integer FROM public.dispute_case_evidence WHERE id = ?::uuid', [$retEvId]),
        ]);
        $this->assertFalse($retState['hold'], 'Expired retention_release_at hold MUST be released.');
        $this->assertFalse($retState['disputeHold']);
        $this->assertSame(1, $retState['evidenceCount'], 'Dispute evidence MUST remain permanently intact after chat retention purge.');

        $retCustomerChecks = ActorContext::runAs($custRet['id'], static fn (ConnectionInterface $c) => [
            'chatCount' => (int) $c->scalar('SELECT count(*)::integer FROM public.request_messages WHERE request_id = ?::uuid', [$retentionOrderId]),
            'receiptCount' => (int) $c->scalar('SELECT count(*)::integer FROM public.payment_receipts WHERE request_id = ?::uuid', [$retentionOrderId]),
        ]);
        $this->assertSame(0, $retCustomerChecks['chatCount'], 'Ephemeral order chat MUST be purged once retention_release_at expires.');
        $this->assertGreaterThanOrEqual(1, $retCustomerChecks['receiptCount'], 'Payment receipt history MUST remain intact after retention release.');

        // Confirm zero reminders were sent for the disputed order (`deadline_paused_at IS NOT NULL`)
        $disputedReminders = ActorContext::runAs(
            $resolver1Id,
            static fn (ConnectionInterface $c) => (int) $c->scalar(
                'SELECT count(*)::integer FROM public.request_deadline_reminders WHERE request_id = ?::uuid',
                [$disputedOrderId],
            ),
        );
        $this->assertSame(0, $disputedReminders, 'Disputed orders MUST be skipped by deadline reminder cron.');

        // Full duplicate run immediately after -> ZERO duplicate reminders, ZERO duplicate overdue notices, ZERO duplicate purges!
        $this->assertSame(0, Artisan::call('dalilak:jobs:process-transaction-deadlines'));
        $deadlinesRun2 = json_decode(trim(Artisan::output()), true);
        $this->assertTrue((bool) ($deadlinesRun2['ok'] ?? false));
        $this->assertSame(0, (int) $deadlinesRun2['result']['remindersSent']);
        $this->assertSame(0, (int) $deadlinesRun2['result']['overdueMarked']);
        $this->assertSame(0, (int) $deadlinesRun2['result']['overdueNotified']);
        $this->assertSame(0, (int) $deadlinesRun2['result']['retentionHoldsReleased']);

        // 6. `T-JOB-03`: Trust Reconciliation Lifts Expired Progressive Restriction While Preserving Manual Suspension & Manual Hold
        $expiredTarget = $this->createVerifiedUser('job-exptrust');
        $expiredRestrictionId = (string) Str::uuid();
        $daysAgo8 = now()->utc()->subDays(8)->toISOString();
        $this->testOnlyOwnerExec(
            "INSERT INTO public.user_trust_restrictions (
                id, user_id, restriction_type, role_scope, source, source_points_snapshot,
                reason_visible, is_active, starts_at, expires_at, created_at
             ) VALUES (
                ?::uuid, ?::uuid, 'restrict_new_requests', 'customer', 'progressive_engine', 25,
                'Expired temporary progressive restriction for T-JOB-03.',
                true, ?::timestamptz, ?::timestamptz, ?::timestamptz
             )",
            [$expiredRestrictionId, $expiredTarget['id'], $daysAgo8, $hoursAgo2, $daysAgo8],
        );

        $manualTarget = $this->createVerifiedUser('job-manual');
        $superAdminId = \Database\Seeders\R05SyntheticFixtureSeeder::USERS['super_admin']['id'];
        $trustSvc = app(TrustEngineService::class);
        $perm = $trustSvc->adminIssuePermanentRestriction(
            $superAdminId,
            $manualTarget['id'],
            'Manual administrative restriction preserved across scheduled reconciliations.',
            'Documented security review requiring permanent manual hold until lifted.',
        );
        $this->assertTrue($perm['ok']);

        $this->assertSame(0, Artisan::call('dalilak:jobs:reconcile-trust-enforcement'));
        $reconcileRun1 = json_decode(trim(Artisan::output()), true);
        $this->assertTrue((bool) ($reconcileRun1['ok'] ?? false));
        $this->assertGreaterThanOrEqual(1, (int) $reconcileRun1['result']['reconciledUsers']);

        // Expired `progressive_engine` restriction on `$expiredTarget` MUST now be lifted!
        $expiredRestrictionRow = ActorContext::runAs(
            R07SyntheticFixtureSeeder::USERS['trust_approver_1']['id'],
            static fn (ConnectionInterface $c) => $c->selectOne(
                'SELECT is_active, lift_reason FROM public.user_trust_restrictions WHERE id = ?::uuid',
                [$expiredRestrictionId],
            ),
        );
        $this->assertFalse((bool) $expiredRestrictionRow?->is_active, 'T-JOB-03: expired progressive restriction MUST be lifted.');
        $this->assertSame('expired_automatically', $expiredRestrictionRow?->lift_reason);

        // Manual security suspension & `manual_admin` restriction on `MANUAL_SUSPENDED_USER_ID` MUST stay intact!
        $manualFixtureState = ActorContext::runAs(
            R07SyntheticFixtureSeeder::USERS['trust_approver_1']['id'],
            static fn (ConnectionInterface $c) => [
                'restrictionActive' => (bool) $c->scalar('SELECT is_active FROM public.user_trust_restrictions WHERE id = ?::uuid', [R07SyntheticFixtureSeeder::MANUAL_RESTRICTION_ID]),
                'accountActive' => (bool) $c->scalar('SELECT app_private.is_account_active(?::uuid)', [R07SyntheticFixtureSeeder::MANUAL_SUSPENDED_USER_ID]),
            ],
        );
        $this->assertTrue($manualFixtureState['restrictionActive'], 'T-JOB-03: manual_admin restriction MUST never be auto-lifted.');
        $this->assertFalse($manualFixtureState['accountActive'], 'T-JOB-03: manual account suspension MUST stay suspended.');

        // Manual restriction issued via RPC MUST also stay active after reconciliation!
        $stillRestricted = $this->withHeaders(['Authorization' => "Bearer {$manualTarget['token']}"])
            ->getJson('/api/v1/trust/capability?capability=create_service_request')
            ->assertStatus(200)
            ->json('data.evaluation');
        $this->assertFalse($stillRestricted['allowed']);
        $this->assertSame('elevated_review_hold', $stillRestricted['restrictionType']);

        // Full duplicate run -> `reconciledUsers === 0`
        $this->assertSame(0, Artisan::call('dalilak:jobs:reconcile-trust-enforcement'));
        $reconcileRun2 = json_decode(trim(Artisan::output()), true);
        $this->assertTrue((bool) ($reconcileRun2['ok'] ?? false));
        $this->assertSame(0, (int) $reconcileRun2['result']['reconciledUsers']);

        // 7. Job 4: `process-identity-screening` (04:00 UTC) runs strictly `local_only` with zero external AI transfer
        $screenRes = $this->withHeaders(['Authorization' => 'Bearer '.self::TEST_CRON_SECRET])
            ->postJson('/api/v1/internal/scheduler/process-identity-screening')
            ->assertStatus(200)
            ->json('data');
        $this->assertSame('local_only', $screenRes['screeningMode']);

        // 8. Verify observability rows recorded in `app_private.scheduler_job_runs`
        $recentRuns = app(ScheduledJobsService::class)->recentRuns(null, 20);
        $this->assertNotEmpty($recentRuns);
        $seenJobs = array_unique(array_map(static fn (array $r) => (string) ($r['job_name'] ?? ''), $recentRuns));
        $this->assertContains('cancel-expired-requests', $seenJobs);
        $this->assertContains('process-identity-screening', $seenJobs);
        $this->assertContains('process-transaction-deadlines', $seenJobs);
        $this->assertContains('reconcile-trust-enforcement', $seenJobs);

        // 9. Verify PostgreSQL RLS & least-privilege invariants remain 100% intact
        $rlsTables = (int) DB::connection('pgsql')->scalar(
            "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity",
        );
        $rlsPolicies = (int) DB::connection('pgsql')->scalar(
            "SELECT count(*) FROM pg_policies WHERE schemaname = 'public'",
        );
        $this->assertSame(41, $rlsTables);
        $this->assertSame(113, $rlsPolicies);

        // `dalilak_member` MUST NOT have EXECUTE on internal worker scheduler functions!
        foreach ([
            'public.cancel_expired_pending_service_requests(integer)',
            'public.process_transaction_deadlines_and_reminders(integer)',
            'public.reconcile_expired_trust_enforcements(integer)',
        ] as $sig) {
            $memberCanExec = (bool) DB::connection('pgsql')->scalar(
                "SELECT has_function_privilege('dalilak_member', ?, 'EXECUTE')",
                [$sig],
            );
            $guestCanExec = (bool) DB::connection('pgsql')->scalar(
                "SELECT has_function_privilege('dalilak_guest', ?, 'EXECUTE')",
                [$sig],
            );
            $this->assertFalse($memberCanExec, "dalilak_member MUST NOT execute {$sig}");
            $this->assertFalse($guestCanExec, "dalilak_guest MUST NOT execute {$sig}");
        }
    }

    // -------------------------------------------------------------------------
    // Helpers
    // -------------------------------------------------------------------------

    private function nextIp(): string
    {
        $this->ipOctet++;
        $a = intdiv($this->ipOctet, 250) + 1;
        $b = ($this->ipOctet % 250) + 1;

        return "198.51.{$a}.{$b}";
    }

    /**
     * @return array{id: string, email: string, token: string}
     */
    private function createVerifiedUser(string $prefix): array
    {
        $email = "r07-{$prefix}-".Str::lower(Str::random(8)).'@example.invalid';
        $this->createdEmails[] = $email;
        $ip = $this->nextIp();

        $this->withServerVariables(['REMOTE_ADDR' => $ip])
            ->postJson('/api/v1/auth/register', [
                'fullName' => "R07 Synthetic {$prefix}",
                'email' => $email,
                'password' => self::TEST_PASSWORD,
                'acceptTerms' => true,
            ])
            ->assertStatus(201);

        $mail = app(LocalTestMailbox::class)->latestFor($email, 'signup');
        $this->assertNotNull($mail, "Missing signup OTP for {$email}");

        $verify = $this->withServerVariables(['REMOTE_ADDR' => $ip])
            ->postJson('/api/v1/auth/otp/verify', [
                'email' => $email,
                'code' => (string) $mail['code'],
                'purpose' => 'signup',
            ])
            ->assertStatus(200);

        $token = (string) $verify->json('data.token');
        $userId = (string) $verify->json('data.account.userId');

        return [
            'id' => $userId,
            'email' => $email,
            'token' => $token,
        ];
    }

    /**
     * @return array{id: string, email: string, token: string, providerId: string, serviceId: string}
     */
    private function createReadyProvider(string $prefix): array
    {
        $user = $this->createVerifiedUser($prefix);
        $this->createdProviderUserIds[] = $user['id'];
        $h = ['Authorization' => "Bearer {$user['token']}", 'Accept' => 'application/json'];
        $mp = ['Authorization' => "Bearer {$user['token']}", 'Accept' => 'application/json', 'Content-Type' => 'multipart/form-data'];

        // 1. Complete personal profile with phone & city
        $this->withHeaders($h)->patchJson('/api/v1/me/profile', [
            'fullName' => "R07 Provider {$prefix}",
            'bio' => 'عضو موثق لاختبارات المرحلة السابعة',
            'phone' => '+967770'.random_int(100000, 999999),
            'contactEmail' => $user['email'],
            'city' => 'صنعاء',
            'area' => 'حدة',
            'isPhoneVisible' => true,
            'isEmailVisible' => true,
            'preferredLocale' => 'ar',
        ])->assertStatus(200);

        // 2. Create provider profile draft
        $catId = (string) DB::connection('pgsql')->scalar(
            "SELECT id FROM public.categories WHERE is_active = true ORDER BY sort_order ASC LIMIT 1",
        );
        $profRes = $this->withHeaders($h)->putJson('/api/v1/provider/profile', [
            'displayName' => "R07 Provider {$prefix}",
            'headlineAr' => 'خبير خدمات تقنية محترف',
            'headlineEn' => 'Professional Technical Specialist',
            'bioAr' => 'سيرة مهنية شاملة لخدمات تقنية واستشارية مع خبرة عملية متكاملة في التنفيذ الاحترافي.',
            'bioEn' => 'Comprehensive technical and consulting professional biography with verified delivery track record.',
            'primaryCategoryId' => $catId,
            'primarySpecialization' => 'تطوير البرمجيات',
            'skills' => ['Laravel', 'PostgreSQL', 'Security'],
            'yearsOfExperience' => 5,
            'experienceSummary' => 'خبرة عملية تزيد عن خمس سنوات في تنفيذ المشاريع البرمجية بنجاح.',
            'city' => 'صنعاء',
            'area' => 'حدة',
            'deliveryPreference' => 'both',
            'isAvailable' => true,
        ])->assertStatus(200);
        $providerId = (string) $profRes->json('data.provider.id');

        // 3. Accept provider terms & add qualification
        $this->withHeaders($h)->postJson('/api/v1/provider/terms/accept', [
            'termsVersion' => '2026-12-v1',
        ])->assertStatus(200);

        $this->withHeaders($mp)->post('/api/v1/provider/qualifications', [
            'title' => 'بكالوريوس هندسة برمجيات',
            'institutionName' => 'جامعة صنعاء',
            'credentialType' => 'academic_degree',
            'issueYear' => 2021,
        ])->assertStatus(201);

        // 4. Add active valid local payment receiving method (Kuraimi YER)
        $this->withHeaders($h)->putJson('/api/v1/provider/payment-methods', [
            'methodType' => 'kuraimi',
            'providerName' => 'بنك الكريمي الإسلامي',
            'beneficiaryName' => "R07 Provider {$prefix}",
            'accountIdentifier' => '3012'.random_int(100000, 999999),
            'accountLabel' => 'حساب الكريمي الرئيسي',
            'currencyCode' => 'YER',
            'isActive' => true,
        ])->assertStatus(200);

        // 5. Submit KYC & approve via `kyc_reviewer_1`
        $kycPassport = UploadedFile::fake()->createWithContent('passport.png', $this->buildLargeValidPngBytes());
        $kycSubId = (string) $this->withHeaders($mp)->post('/api/v1/provider/identity', [
            'documentType' => 'passport',
            'consentAccepted' => 'true',
            'passportPhotoPage' => $kycPassport,
        ])->assertStatus(201)->json('data.submissionId');

        $reviewerToken = $this->loginFixture(\Database\Seeders\R04SyntheticFixtureSeeder::USERS['kyc_reviewer_1']['email'], \Database\Seeders\R04SyntheticFixtureSeeder::PASSWORD);
        $this->withHeaders(['Authorization' => "Bearer {$reviewerToken}", 'Accept' => 'application/json'])
            ->postJson("/api/v1/admin/identity/submissions/{$kycSubId}/decision", [
                'decision' => 'approved',
                'expectedVersion' => 1,
                'internalNotes' => 'R07 synthetic KYC verification approved.',
            ])
            ->assertStatus(200);

        // 6. Publish provider profile
        $this->withHeaders($h)->postJson('/api/v1/provider/profile/publish', [])->assertStatus(200);

        // 7. Create published service
        $svcRes = $this->withHeaders($mp)->post('/api/v1/provider/services', [
            'titleAr' => "خدمة اختبار R07 {$prefix}",
            'titleEn' => "R07 Test Service {$prefix}",
            'descriptionAr' => 'وصف تفصيلي كامل لخدمة اختبارية معزولة ضمن مرحلة R07 لتغطية دورة الطلب والنزاع والثقة.',
            'descriptionEn' => 'Detailed isolated synthetic service description for R07 disputes and trust testing.',
            'categoryId' => $catId,
            'pricingModel' => 'fixed',
            'priceAmount' => 10000,
            'currencyCode' => 'YER',
            'deliveryType' => 'remote',
            'status' => 'published',
        ])->assertStatus(201);
        $serviceId = (string) $svcRes->json('data.service.id');
        $this->createdServiceIds[] = $serviceId;

        return [
            ...$user,
            'providerId' => $providerId,
            'serviceId' => $serviceId,
        ];
    }

    private function createPendingOrder(array $customer, array $provider): string
    {
        $res = $this->withHeaders(['Authorization' => "Bearer {$customer['token']}"])
            ->postJson('/api/v1/requests', [
                'serviceId' => $provider['serviceId'],
                'providerId' => $provider['providerId'],
                'description' => 'Isolated R07 test service request description with full scope details.',
                'deliveryType' => 'remote',
                'location' => null,
            ])
            ->assertStatus(201);

        $id = (string) $res->json('data.id');
        $this->createdRequestIds[] = $id;

        return $id;
    }

    private function advanceOrderToAccepted(array $customer, array $provider): string
    {
        $orderId = $this->createPendingOrder($customer, $provider);
        $this->withHeaders(['Authorization' => "Bearer {$provider['token']}"])
            ->postJson("/api/v1/requests/{$orderId}/transition", ['action' => 'accept'])
            ->assertStatus(200);

        return $orderId;
    }

    private function advanceOrderToDeliveredWithConfirmedPayment(array $customer, array $provider): string
    {
        $orderId = $this->advanceOrderToAccepted($customer, $provider);

        // Provider proposes upfront_full agreement
        $prop = $this->withHeaders(['Authorization' => "Bearer {$provider['token']}"])
            ->postJson("/api/v1/requests/{$orderId}/payments/agreement/propose", [
                'paymentTiming' => 'upfront_full',
                'agreedAmount' => 10000,
                'agreedCurrency' => 'YER',
                'upfrontRequiredAmount' => 10000,
                'isFree' => false,
                'executionDurationHours' => 48,
                'paymentTermsNote' => 'Synthetic R07 financial terms agreed for isolated testing.',
            ])
            ->assertStatus(200);
        $version = (int) ($prop->json('data.terms.agreementVersion') ?? 1);

        // Customer approves agreement
        $this->withHeaders(['Authorization' => "Bearer {$customer['token']}"])
            ->postJson("/api/v1/requests/{$orderId}/payments/agreement/approve", [
                'expectedVersion' => $version,
            ])
            ->assertStatus(200);

        // Customer uploads receipt & provider confirms it
        $receiptFile = UploadedFile::fake()->createWithContent('receipt.png', $this->minimalValidPng());
        $recRes = $this->withHeaders([
            'Authorization' => "Bearer {$customer['token']}",
            'Accept' => 'application/json',
            'Content-Type' => 'multipart/form-data',
        ])
            ->post("/api/v1/requests/{$orderId}/payments/receipts", [
                'transferredAmount' => '10000',
                'currencyCode' => 'YER',
                'transferChannelName' => 'بنك الكريمي',
                'transferReference' => 'R07-REF-'.Str::upper(Str::random(8)),
                'transferDate' => now()->utc()->toDateString(),
                'senderName' => 'R07 Customer Sender',
                'receiptFile' => $receiptFile,
            ])
            ->assertStatus(201);
        $receiptId = (string) $recRes->json('data.receipt.id');

        $this->withHeaders(['Authorization' => "Bearer {$provider['token']}"])
            ->postJson("/api/v1/requests/{$orderId}/payments/receipts/{$receiptId}/review", [
                'decision' => 'confirmed',
                'providerReviewNote' => 'Verified transfer reference in isolated R07 test.',
            ])
            ->assertStatus(200);

        // Provider starts execution & submits valid delivery
        $this->withHeaders(['Authorization' => "Bearer {$provider['token']}"])
            ->postJson("/api/v1/requests/{$orderId}/transition", ['action' => 'start_execution'])
            ->assertStatus(200);

        $this->withHeaders([
            'Authorization' => "Bearer {$provider['token']}",
            'Accept' => 'application/json',
            'Content-Type' => 'multipart/form-data',
        ])
            ->post("/api/v1/requests/{$orderId}/deliveries", [
                'deliveryMode' => 'external_links',
                'summary' => 'Completed work deliverables uploaded to secure repository link.',
                'externalLinks' => json_encode([
                    ['label' => 'Project Deliverables', 'url' => 'https://example.org/deliverables/r07-test'],
                ], JSON_THROW_ON_ERROR),
            ])
            ->assertStatus(201);

        return $orderId;
    }

    private function advanceOrderToCompleted(array $customer, array $provider): string
    {
        $orderId = $this->advanceOrderToDeliveredWithConfirmedPayment($customer, $provider);
        $deliveryId = ActorContext::runAs($customer['id'], static fn (ConnectionInterface $c) => (string) $c->scalar(
            'SELECT current_delivery_id FROM public.service_requests WHERE id = ?::uuid',
            [$orderId],
        ));

        $this->withHeaders(['Authorization' => "Bearer {$customer['token']}"])
            ->postJson("/api/v1/requests/{$orderId}/deliveries/confirm-complete", [
                'deliveryId' => $deliveryId,
            ])
            ->assertStatus(200);

        return $orderId;
    }

    private function loginFixture(string $email, string $password = R07SyntheticFixtureSeeder::PASSWORD): string
    {
        $res = $this->withServerVariables(['REMOTE_ADDR' => $this->nextIp()])
            ->postJson('/api/v1/auth/login', [
                'email' => $email,
                'password' => $password,
                'deviceName' => 'r07-phpunit',
            ])
            ->assertStatus(200);

        return (string) $res->json('data.token');
    }

    private function minimalValidPng(): string
    {
        return base64_decode(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
            true,
        ) ?: "\x89PNG\r\n\x1A\n";
    }

    private function buildLargeValidPngBytes(): string
    {
        $img = imagecreatetruecolor(820, 520);
        $bg = imagecolorallocate($img, 245, 248, 250);
        $fg = imagecolorallocate($img, 24, 96, 150);
        imagefilledrectangle($img, 0, 0, 819, 519, $bg);
        imagerectangle($img, 30, 30, 790, 490, $fg);
        for ($i = 0; $i < 120; $i++) {
            $c = imagecolorallocate($img, ($i * 7) % 255, ($i * 13) % 255, ($i * 19) % 255);
            imageline($img, 40 + ($i * 6), 50, 40 + ($i * 6), 470, $c);
        }
        ob_start();
        imagepng($img, null, 6);
        $bytes = (string) ob_get_clean();
        imagedestroy($img);

        return $bytes;
    }

    /**
     * Test-only isolated `dalilak_test` helper to simulate time-aged rows for scheduler verification.
     * Refuses any DB other than `dalilak_test`. NEVER used in application runtime code.
     *
     * @param  array<int, mixed>  $params
     */
    private function testOnlyOwnerExec(string $sql, array $params = []): void
    {
        $db = (string) config('database.connections.pgsql.database', '');
        if ($db !== 'dalilak_test') {
            throw new \RuntimeException("Refusing test-only owner helper on non-test DB [{$db}].");
        }
        $secretsPath = dirname(base_path()).DIRECTORY_SEPARATOR.'.recovery-local'.DIRECTORY_SEPARATOR.'local-db-secrets.json';
        $secrets = json_decode((string) file_get_contents($secretsPath), true, 512, JSON_THROW_ON_ERROR);
        $ownerPass = (string) ($secrets['ownerPassword'] ?? $secrets['dalilak_owner'] ?? '');
        $host = (string) config('database.connections.pgsql.host', '127.0.0.1');
        $port = (string) config('database.connections.pgsql.port', '5432');
        $pdo = new \PDO(
            "pgsql:host={$host};port={$port};dbname={$db}",
            'dalilak_owner',
            $ownerPass,
            [\PDO::ATTR_ERRMODE => \PDO::ERRMODE_EXCEPTION],
        );

        // Execute multi-statement SQL safely when set_config precedes UPDATE
        if (str_contains($sql, ';') && str_starts_with(trim($sql), 'SELECT set_config')) {
            $parts = explode(';', $sql, 2);
            $pdo->exec(trim($parts[0]));
            $stmt = $pdo->prepare(trim($parts[1]));
            $stmt->execute($params);

            return;
        }

        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);
    }
}
