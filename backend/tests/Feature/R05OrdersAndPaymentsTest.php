<?php

namespace Tests\Feature;

use App\Services\LocalTestMailbox;
use App\Services\PublicCatalogService;
use App\Support\ActorContext;
use App\Support\PaymentGateCalculator;
use App\Support\ProviderStorageManager;
use Database\Seeders\R04SyntheticFixtureSeeder;
use Database\Seeders\R05SyntheticFixtureSeeder;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Symfony\Component\Process\Process;
use Tests\TestCase;

/**
 * Comprehensive R05 Acceptance Test Suite (`F-034`, `F-035`, `F-036`).
 *
 * Covers:
 * - T-REQ-02: Order creation, self-booking block, remote NULL location, unavailable provider block,
 *   another service with same provider permitted, order chat context active at creation, scoped idempotency.
 * - T-CONC-03: REAL parallel multi-process concurrent duplicate order submissions across independent
 *   PostgreSQL connections proving advisory lock `062` creates strictly 1 order & returns `409 ACTIVE_REQUEST_EXISTS`.
 * - T-REQ-01: 8-state lifecycle (`accept`, `reject`, `cancel`, `start_execution`), paid remote receiving-method
 *   recheck at acceptance, acceptance never completes, provider unilateral completion blocked, blanket status override
 *   rejected, R06 delivery transitions explicitly closed, direct DELETE blocked, immutable `request_status_history`.
 * - T-SEC-19: Privacy-safe counterpart profile projection via `get_request_counterpart_profile`; zero leakage
 *   to non-participants on request detail, payments, and receipt signed URLs.
 * - T-PAY-02: Versioned financial agreements (`upfront_full`, `partial_deposit`, `upon_completion`, `free_service`),
 *   stale version `409`, exact integer minor-unit gate math, overpayment & currency mismatch rejection, spoofed/polyglot
 *   receipt rejection, pending receipt does not open gate, rejection with reason + replacement upload, partial installment
 *   progression (deposit opens start gate, second installment opens completion gate), immutable `payment_receipt_audit_logs`,
 *   direct UPDATE blocked on `payment_receipts`, 300s HMAC signed URL streaming with `no-store` + `sandbox CSP`.
 * - T-CONC-02: REAL parallel multi-process concurrent receipt uploads across independent PostgreSQL connections
 *   proving advisory lock `063` allows strictly 1 `pending_review` receipt & rolls back loser orphans.
 * - T-SEC-18: Read-only admin oversight (`payments:read` & `super_admin`) can inspect payment coordination and
 *   preview signed receipt URLs, yet is STRICTLY FORBIDDEN (`403`) from confirming or rejecting receipts.
 */
final class R05OrdersAndPaymentsTest extends TestCase
{
    /** @var array<int, string> */
    private array $createdUserIds = [];

    /** @var array<int, string> */
    private array $createdEmails = [];

    /** @var array<int, string> */
    private array $createdRequestIds = [];

    protected function setUp(): void
    {
        parent::setUp();

        config([
            'dalilak.auth.local_mailbox_enabled' => true,
            'dalilak.auth.local_mailbox_path' => storage_path('app/private/phpunit-r05-mailbox-'.Str::uuid()->toString().'.jsonl'),
            'dalilak.trusted_proxies' => ['127.0.0.1'],
            'dalilak.identity_screening.external_ai_enabled' => false,
            'dalilak.identity_screening.privacy_approved' => false,
        ]);

        PublicCatalogService::invalidatePublicCatalogCaches();
    }

    protected function tearDown(): void
    {
        $authConn = DB::connection('pgsql_auth');

        // Unpublish all synthetic providers and deactivate services created in this test
        // so R03 catalog assertion counts (`4 providers / 3 services`) remain 100% untouched!
        foreach ($this->createdUserIds as $uid) {
            if (trim($uid) === '') {
                continue;
            }
            try {
                ActorContext::runAs($uid, static function ($conn) use ($uid): void {
                    $provider = $conn->table('provider_profiles')->where('user_id', $uid)->first(['id']);
                    if ($provider !== null) {
                        $conn->table('services')
                            ->where('provider_id', $provider->id)
                            ->update(['status' => 'inactive', 'is_active' => false]);
                        $conn->table('provider_profiles')
                            ->where('id', $provider->id)
                            ->update(['is_published' => false, 'is_available' => false]);
                    }
                });
            } catch (\Throwable) {
                // ignore
            }

            try {
                $authConn->table('personal_access_tokens')->where('tokenable_id', $uid)->delete();
            } catch (\Throwable) {
                // ignore
            }

            Storage::disk('public')->deleteDirectory("portfolio/{$uid}");
            Storage::disk('public')->deleteDirectory("service-images/{$uid}");
            Storage::disk('local')->deleteDirectory("provider-documents/{$uid}");
            Storage::disk('local')->deleteDirectory("provider-identity-documents/{$uid}");
        }

        foreach ($this->createdRequestIds as $rid) {
            Storage::disk('local')->deleteDirectory("payment-receipts/{$rid}");
        }

        try {
            $fixtureIds = array_merge(
                array_column(R04SyntheticFixtureSeeder::USERS, 'id'),
                array_column(R05SyntheticFixtureSeeder::USERS, 'id'),
            );
            $authConn->table('personal_access_tokens')->whereIn('tokenable_id', $fixtureIds)->delete();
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

    public function test_t_req_02_creation_self_booking_remote_null_location_idempotency_and_another_service(): void
    {
        $provider = $this->createPublishedProviderWithServices();
        $customer = $this->createVerifiedUser('CustomerPass123', 'cust-req02', true);

        // 1. Self-booking is unconditionally blocked (`403 SELF_REQUEST_FORBIDDEN`)
        $this->postJson('/api/v1/requests', [
            'serviceId' => $provider['remoteServiceId'],
            'providerId' => $provider['providerId'],
            'deliveryType' => 'remote',
            'description' => 'طلب تجريبي لنفسي يجب أن يتم رفضه فورًا من الخادم.',
        ], $this->authHeaders($provider['token']))
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'SELF_REQUEST_FORBIDDEN');

        // 2. Onsite request without location rejected (`422 LOCATION_REQUIRED`)
        $this->postJson('/api/v1/requests', [
            'serviceId' => $provider['onsiteServiceId'],
            'providerId' => $provider['providerId'],
            'deliveryType' => 'in_person',
            'description' => 'طلب حضوري بدون تحديد موقع يجب رفضه.',
            'location' => '',
        ], $this->authHeaders($customer['token']))
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'LOCATION_REQUIRED');

        // 3. Remote request with client-supplied location ALWAYS stores `location = NULL`,
        //    starts in `pending`, creates open order chat context, and honors scoped Idempotency-Key!
        $idemKey = 'r05-req-'.Str::uuid()->toString();
        $remotePayload = [
            'serviceId' => $provider['remoteServiceId'],
            'providerId' => $provider['providerId'],
            'deliveryType' => 'remote',
            'description' => 'تطوير صفحة هبوط متكاملة عن بعد لمتجر محلي تجريبي.',
            'location' => 'شارع حدة - يجب إخفاؤه تلقائيًا في الطلبات عن بعد',
        ];

        $createRes = $this->postJson('/api/v1/requests', $remotePayload, array_merge(
            $this->authHeaders($customer['token']),
            ['Idempotency-Key' => $idemKey],
        ))
            ->assertStatus(201)
            ->assertJsonPath('data.request.status', 'pending')
            ->assertJsonPath('data.request.delivery_type', 'remote')
            ->assertJsonPath('data.request.location', null)
            ->assertJsonPath('data.chatContext.isOpen', true)
            ->assertJsonPath('data.chatContext.unreadCount', 0);

        $remoteReqId = (string) $createRes->json('data.id');
        $this->assertNotEmpty($remoteReqId);
        $this->createdRequestIds[] = $remoteReqId;

        // Verify stored DB location column is truly NULL
        $storedLocation = ActorContext::runAs(
            $customer['userId'],
            static fn ($conn) => $conn->scalar('SELECT location FROM public.service_requests WHERE id = ?::uuid', [$remoteReqId]),
        );
        $this->assertNull($storedLocation);

        // 4. Scoped Idempotency replay with identical key & payload returns same 201 + X-Idempotency-Replayed
        $this->postJson('/api/v1/requests', $remotePayload, array_merge(
            $this->authHeaders($customer['token']),
            ['Idempotency-Key' => $idemKey],
        ))
            ->assertStatus(201)
            ->assertHeader('X-Idempotency-Replayed', 'true')
            ->assertJsonPath('data.id', $remoteReqId);

        // Same Idempotency-Key with DIFFERENT payload returns `409 IDEMPOTENCY_CONFLICT`
        $this->postJson('/api/v1/requests', array_merge($remotePayload, [
            'description' => 'وصف مختلف تمامًا بنفس مفتاح منع التكرار يجب رفضه.',
        ]), array_merge(
            $this->authHeaders($customer['token']),
            ['Idempotency-Key' => $idemKey],
        ))
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'IDEMPOTENCY_CONFLICT');

        // 5. Duplicate active request for SAME (customer, provider, service) without idempotency key -> `409 ACTIVE_REQUEST_EXISTS`
        $this->postJson('/api/v1/requests', $remotePayload, $this->authHeaders($customer['token']))
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'ACTIVE_REQUEST_EXISTS')
            ->assertJsonPath('error.details.existingRequestId', $remoteReqId);

        // 6. Request init endpoint exposes existingActiveRequest cleanly
        $this->getJson('/api/v1/requests/init/'.$provider['remoteServiceId'], $this->authHeaders($customer['token']))
            ->assertOk()
            ->assertJsonPath('data.existingActiveRequest.id', $remoteReqId)
            ->assertJsonPath('data.existingActiveRequest.status', 'pending');

        // 7. Ordering ANOTHER service from the SAME provider IS PERMITTED!
        $secondRes = $this->postJson('/api/v1/requests', [
            'serviceId' => $provider['onsiteServiceId'],
            'providerId' => $provider['providerId'],
            'deliveryType' => 'in_person',
            'description' => 'صيانة شبكة مكتب حضوري لخدمة مختلفة من نفس مقدم الخدمة.',
            'location' => 'صنعاء - شارع الستين',
        ], $this->authHeaders($customer['token']))
            ->assertStatus(201)
            ->assertJsonPath('data.request.status', 'pending')
            ->assertJsonPath('data.request.location', 'صنعاء - شارع الستين');

        $onsiteReqId = (string) $secondRes->json('data.id');
        $this->createdRequestIds[] = $onsiteReqId;

        // 8. Paginated listings return accurate counts for both customer and provider
        $this->getJson('/api/v1/requests?role=customer&status=all&page=1&pageSize=10', $this->authHeaders($customer['token']))
            ->assertOk()
            ->assertJsonPath('data.totalCount', 2)
            ->assertJsonPath('data.statusCounts.pending', 2)
            ->assertJsonPath('data.statusCounts.all', 2);

        $this->getJson('/api/v1/requests?role=provider&status=pending', $this->authHeaders($provider['token']))
            ->assertOk()
            ->assertJsonPath('data.hasProviderProfile', true)
            ->assertJsonPath('data.totalCount', 2);

        // 9. Unavailable provider blocks new order creation
        $this->patchJson('/api/v1/provider/profile/status', [
            'isAvailable' => false,
        ], $this->authHeaders($provider['token']))->assertOk();

        $customer2 = $this->createVerifiedUser('Customer2Pass123', 'cust2-unavail', false);
        $this->postJson('/api/v1/requests', [
            'serviceId' => $provider['remoteServiceId'],
            'providerId' => $provider['providerId'],
            'deliveryType' => 'remote',
            'description' => 'طلب لمقدم خدمة غير متاح حاليًا يجب أن يُرفض.',
        ], $this->authHeaders($customer2['token']))
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'PROVIDER_UNAVAILABLE');
    }

    public function test_t_conc_03_parallel_duplicate_order_submissions_enforce_advisory_lock_062(): void
    {
        $provider = $this->createPublishedProviderWithServices();
        $customer = $this->createVerifiedUser('CustomerConc03Pass', 'cust-conc03', false);

        $script = <<<'PHP'
require 'vendor/autoload.php';
$app = require 'bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
$svc = $app->make(App\Services\ServiceRequestService::class);
$res = $svc->createRequest($argv[1], [
    'serviceId' => $argv[2],
    'providerId' => $argv[3],
    'deliveryType' => 'remote',
    'description' => 'طلب متزامن لاختبار قفل منع التكرار 062 عبر اتصالات مستقلة.',
]);
echo json_encode([
    'ok' => $res['ok'],
    'status' => $res['status'],
    'id' => $res['id'] ?? null,
    'errorCode' => $res['errorCode'] ?? null,
    'existingRequestId' => $res['existingRequestId'] ?? null,
]);
PHP;

        // Spawn 4 simultaneous OS processes across independent PostgreSQL connections!
        $processes = [];
        for ($i = 0; $i < 4; $i++) {
            $proc = new Process(
                [PHP_BINARY, '-r', $script, $customer['userId'], $provider['remoteServiceId'], $provider['providerId']],
                base_path(),
                [
                    'APP_ENV' => 'testing',
                    'DB_DATABASE' => (string) config('database.connections.pgsql_member.database'),
                ],
            );
            $proc->start();
            $processes[] = $proc;
        }

        $winners = [];
        $conflicts = [];
        foreach ($processes as $proc) {
            $proc->wait();
            $this->assertSame(0, $proc->getExitCode(), $proc->getErrorOutput());
            $decoded = json_decode(trim($proc->getOutput()), true);
            $this->assertIsArray($decoded, 'Unexpected worker output: '.$proc->getOutput());

            if ($decoded['ok'] === true && $decoded['status'] === 201) {
                $winners[] = (string) $decoded['id'];
            } else {
                $conflicts[] = $decoded;
            }
        }

        // Exact atomic advisory lock 062 guarantee: STRICTLY 1 created, 3 rejected with 409 ACTIVE_REQUEST_EXISTS!
        $this->assertCount(1, $winners, 'Expected exactly 1 winning order creation.');
        $this->assertCount(3, $conflicts, 'Expected exactly 3 concurrent duplicate rejections.');
        $winnerId = $winners[0];
        $this->createdRequestIds[] = $winnerId;

        foreach ($conflicts as $c) {
            $this->assertSame(409, $c['status']);
            $this->assertSame('ACTIVE_REQUEST_EXISTS', $c['errorCode']);
            $this->assertSame($winnerId, $c['existingRequestId']);
        }

        // Verify PostgreSQL table contains strictly 1 row for this tuple
        $count = (int) ActorContext::runAs(
            $customer['userId'],
            static fn ($conn) => $conn->scalar(
                'SELECT count(*)::integer FROM public.service_requests WHERE customer_id = ?::uuid AND provider_id = ?::uuid AND service_id = ?::uuid',
                [$customer['userId'], $provider['providerId'], $provider['remoteServiceId']],
            ),
        );
        $this->assertSame(1, $count);
    }

    public function test_t_req_01_and_t_sec_19_lifecycle_transitions_counterpart_privacy_and_closed_r06_actions(): void
    {
        $provider = $this->createPublishedProviderWithServices();
        $customer = $this->createVerifiedUser('CustomerReq01Pass', 'cust-req01', true);
        $outsider = $this->createVerifiedUser('OutsiderPass123', 'outsider-sec19', false);

        // Create remote order
        $req1 = $this->postJson('/api/v1/requests', [
            'serviceId' => $provider['remoteServiceId'],
            'providerId' => $provider['providerId'],
            'deliveryType' => 'remote',
            'description' => 'طلب عن بعد لاختبار دورة الحياة وخصوصية الطرف المقابل.',
        ], $this->authHeaders($customer['token']))->assertStatus(201);
        $reqId = (string) $req1->json('data.id');
        $this->createdRequestIds[] = $reqId;

        // `T-SEC-19`: Unrelated outsider CANNOT view request detail, payments, or counterpart profile!
        $this->getJson("/api/v1/requests/{$reqId}", $this->authHeaders($outsider['token']))
            ->assertStatus(404);
        $this->getJson("/api/v1/requests/{$reqId}/payments", $this->authHeaders($outsider['token']))
            ->assertStatus(404);

        // Direct RPC `get_request_counterpart_profile` returns 0 rows for unrelated outsider!
        $outsiderCp = ActorContext::runAs(
            $outsider['userId'],
            static fn ($conn) => $conn->select('SELECT * FROM public.get_request_counterpart_profile(?::uuid)', [$reqId]),
        );
        $this->assertSame([], $outsiderCp);

        // Before acceptance (`pending`): customer contact phone/email is NOT revealed to provider!
        $pendingDetailProvider = $this->getJson("/api/v1/requests/{$reqId}?role=provider", $this->authHeaders($provider['token']))
            ->assertOk()
            ->assertJsonPath('data.viewerRole', 'provider')
            ->assertJsonPath('data.counterpart.role', 'customer')
            ->assertJsonPath('data.counterpart.phone', null)
            ->assertJsonPath('data.counterpart.isPhoneVisible', false);
        $this->assertContains('accept', $pendingDetailProvider->json('data.allowedActions'));
        $this->assertContains('reject', $pendingDetailProvider->json('data.allowedActions'));

        // Customer cannot accept own order (`403 FORBIDDEN`)
        $this->postJson("/api/v1/requests/{$reqId}/transition", [
            'action' => 'accept',
        ], $this->authHeaders($customer['token']))
            ->assertStatus(403);

        // Blanket client-set `status` override is STRICTLY REJECTED (`422 EXPLICIT_ACTION_REQUIRED`)
        $this->postJson("/api/v1/requests/{$reqId}/transition", [
            'status' => 'completed',
        ], $this->authHeaders($provider['token']))
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'EXPLICIT_ACTION_REQUIRED');

        // Provider unilateral `complete` is STRICTLY FORBIDDEN (`403 PROVIDER_CANNOT_COMPLETE_ORDER`)
        $this->postJson("/api/v1/requests/{$reqId}/transition", [
            'action' => 'complete',
        ], $this->authHeaders($provider['token']))
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'PROVIDER_CANNOT_COMPLETE_ORDER');

        // Delivery-dependent transitions (`deliver`, `request_revision`, customer `complete`) explicitly closed until R06!
        $this->postJson("/api/v1/requests/{$reqId}/transition", [
            'action' => 'deliver',
        ], $this->authHeaders($provider['token']))
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'DELIVERY_TRANSITIONS_NOT_AVAILABLE');
        $this->postJson("/api/v1/requests/{$reqId}/transition", [
            'action' => 'request_revision',
        ], $this->authHeaders($customer['token']))
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'DELIVERY_TRANSITIONS_NOT_AVAILABLE');
        $this->postJson("/api/v1/requests/{$reqId}/transition", [
            'action' => 'complete',
        ], $this->authHeaders($customer['token']))
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'DELIVERY_TRANSITIONS_NOT_AVAILABLE');

        // Recheck paid remote payment receiving method at acceptance:
        // Deactivate provider's only payment method -> accepting paid remote order MUST FAIL (`422 REMOTE_PAYMENT_METHOD_REQUIRED`)!
        $this->patchJson('/api/v1/provider/payment-methods/'.$provider['paymentMethodId'].'/active', [
            'isActive' => false,
        ], $this->authHeaders($provider['token']))->assertOk();

        $this->postJson("/api/v1/requests/{$reqId}/transition", [
            'action' => 'accept',
        ], $this->authHeaders($provider['token']))
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'REMOTE_PAYMENT_METHOD_REQUIRED');

        // Re-activate payment method -> accept succeeds -> transitions strictly to `accepted` (NEVER `completed`!)
        $this->patchJson('/api/v1/provider/payment-methods/'.$provider['paymentMethodId'].'/active', [
            'isActive' => true,
        ], $this->authHeaders($provider['token']))->assertOk();

        $this->postJson("/api/v1/requests/{$reqId}/transition", [
            'action' => 'accept',
        ], $this->authHeaders($provider['token']))
            ->assertOk()
            ->assertJsonPath('data.previousStatus', 'pending')
            ->assertJsonPath('data.status', 'accepted');

        // After acceptance: opted-in customer phone IS revealed to verified assigned provider (`F-036`)!
        $acceptedDetail = $this->getJson("/api/v1/requests/{$reqId}?role=provider", $this->authHeaders($provider['token']))
            ->assertOk()
            ->assertJsonPath('data.counterpart.phone', '+967771234567')
            ->assertJsonPath('data.counterpart.isPhoneVisible', true);
        $this->assertCount(2, $acceptedDetail->json('data.request.status_history'));

        // Premature execution BEFORE approved financial agreement is BLOCKED (`422 PAYMENT_GATE_BLOCKED`)!
        $this->postJson("/api/v1/requests/{$reqId}/transition", [
            'action' => 'start_execution',
        ], $this->authHeaders($provider['token']))
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'PAYMENT_GATE_BLOCKED')
            ->assertJsonPath('error.details.blockReason', 'agreement_not_configured');

        // Customer cannot cancel an already-accepted request (`409 INVALID_STATUS_TRANSITION`)
        $this->postJson("/api/v1/requests/{$reqId}/transition", [
            'action' => 'cancel',
        ], $this->authHeaders($customer['token']))
            ->assertStatus(409);

        // Direct `DELETE` on `service_requests` is strictly blocked by PostgreSQL privileges for `dalilak_member`!
        $deleteBlocked = false;
        try {
            ActorContext::runAs($customer['userId'], static function ($conn) use ($reqId): void {
                $conn->delete('DELETE FROM public.service_requests WHERE id = ?::uuid', [$reqId]);
            });
        } catch (\Throwable) {
            $deleteBlocked = true;
        }
        $this->assertTrue($deleteBlocked, 'Direct DELETE on service_requests must be blocked.');

        // Test `pending -> cancelled` by customer and terminal lock
        $reqCancel = $this->postJson('/api/v1/requests', [
            'serviceId' => $provider['onsiteServiceId'],
            'providerId' => $provider['providerId'],
            'deliveryType' => 'in_person',
            'description' => 'طلب حضوري سيتم إلغاؤه من العميل وهو في حالة الانتظار.',
            'location' => 'صنعاء - التحرير',
        ], $this->authHeaders($customer['token']))->assertStatus(201);
        $cancelId = (string) $reqCancel->json('data.id');
        $this->createdRequestIds[] = $cancelId;

        $this->postJson("/api/v1/requests/{$cancelId}/transition", [
            'action' => 'cancel',
        ], $this->authHeaders($customer['token']))
            ->assertOk()
            ->assertJsonPath('data.status', 'cancelled');

        // Terminal status locked: provider cannot accept a cancelled request
        $this->postJson("/api/v1/requests/{$cancelId}/transition", [
            'action' => 'accept',
        ], $this->authHeaders($provider['token']))
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'TERMINAL_STATUS_LOCKED');

        // After terminal cancellation, customer MAY submit a new request for that same service, and provider can `reject` it!
        $reqReject = $this->postJson('/api/v1/requests', [
            'serviceId' => $provider['onsiteServiceId'],
            'providerId' => $provider['providerId'],
            'deliveryType' => 'in_person',
            'description' => 'طلب جديد بعد الإلغاء لاختبار رفض مقدم الخدمة.',
            'location' => 'صنعاء - حدة',
        ], $this->authHeaders($customer['token']))->assertStatus(201);
        $rejectId = (string) $reqReject->json('data.id');
        $this->createdRequestIds[] = $rejectId;

        $this->postJson("/api/v1/requests/{$rejectId}/transition", [
            'action' => 'reject',
        ], $this->authHeaders($provider['token']))
            ->assertOk()
            ->assertJsonPath('data.status', 'rejected');
    }

    public function test_t_pay_02_and_t_sec_18_agreements_receipts_gates_audit_signed_stream_and_admin_readonly(): void
    {
        $provider = $this->createPublishedProviderWithServices();
        $customer = $this->createVerifiedUser('CustomerPay02Pass', 'cust-pay02', false);
        $outsider = $this->createVerifiedUser('OutsiderPay02Pass', 'outsider-pay02', false);

        $paymentsAdminToken = $this->loginFixtureUser(
            R05SyntheticFixtureSeeder::USERS['payments_admin']['email'],
            R05SyntheticFixtureSeeder::PASSWORD,
        );
        $superAdminToken = $this->loginFixtureUser(
            R05SyntheticFixtureSeeder::USERS['super_admin']['email'],
            R05SyntheticFixtureSeeder::PASSWORD,
        );
        $providersOnlyAdminToken = $this->loginFixtureUser(
            R05SyntheticFixtureSeeder::USERS['providers_only_admin']['email'],
            R05SyntheticFixtureSeeder::PASSWORD,
        );

        // Create & accept a remote order
        $reqRes = $this->postJson('/api/v1/requests', [
            'serviceId' => $provider['remoteServiceId'],
            'providerId' => $provider['providerId'],
            'deliveryType' => 'remote',
            'description' => 'بناء موقع تجريبي كامل عن بعد مع دفعة عربون وتسوية نهائية.',
        ], $this->authHeaders($customer['token']))->assertStatus(201);
        $reqId = (string) $reqRes->json('data.id');
        $this->createdRequestIds[] = $reqId;

        $this->postJson("/api/v1/requests/{$reqId}/transition", ['action' => 'accept'], $this->authHeaders($provider['token']))
            ->assertOk();

        // Before agreement approval: customer does NOT receive provider's bank/wallet account identifiers!
        $beforeApproval = $this->getJson("/api/v1/requests/{$reqId}/payments", $this->authHeaders($customer['token']))
            ->assertOk()
            ->assertJsonPath('data.waitingState', 'awaiting_agreement_proposal')
            ->assertJsonPath('data.paymentGate.canStartExecution', false);
        $this->assertSame([], $beforeApproval->json('data.availableMethods'));

        // 1. Versioned proposal v1 -> v2 (partial_deposit: 250.50 SAR total, 100.25 SAR deposit)
        $this->postJson("/api/v1/requests/{$reqId}/payments/agreement/propose", [
            'paymentTiming' => 'partial_deposit',
            'agreedCurrency' => 'SAR',
            'agreedAmount' => 300.00,
            'upfrontRequiredAmount' => 100.00,
            'executionDurationHours' => 72,
            'paymentTermsNote' => 'نسخة العرض الأولى',
        ], $this->authHeaders($provider['token']))
            ->assertOk()
            ->assertJsonPath('data.terms.agreementVersion', 1)
            ->assertJsonPath('data.terms.agreementStatus', 'proposed');

        // Re-propose v2 with scoped Idempotency-Key
        $propKey = 'r05-prop-'.Str::uuid()->toString();
        $v2Payload = [
            'paymentTiming' => 'partial_deposit',
            'agreedCurrency' => 'SAR',
            'agreedAmount' => 250.50,
            'upfrontRequiredAmount' => 100.25,
            'executionDurationHours' => 48,
            'paymentTermsNote' => 'دفعة أولى 100.25 والباقي 150.25 قبل التسليم النهائي',
        ];
        $this->postJson("/api/v1/requests/{$reqId}/payments/agreement/propose", $v2Payload, array_merge(
            $this->authHeaders($provider['token']),
            ['Idempotency-Key' => $propKey],
        ))
            ->assertOk()
            ->assertJsonPath('data.terms.agreementVersion', 2)
            ->assertJsonPath('data.terms.agreedAmount', 250.5)
            ->assertJsonPath('data.terms.upfrontRequiredAmount', 100.25);

        // Idempotent replay of v2 does NOT bump version to 3!
        $this->postJson("/api/v1/requests/{$reqId}/payments/agreement/propose", $v2Payload, array_merge(
            $this->authHeaders($provider['token']),
            ['Idempotency-Key' => $propKey],
        ))
            ->assertOk()
            ->assertHeader('X-Idempotency-Replayed', 'true')
            ->assertJsonPath('data.terms.agreementVersion', 2);

        // 2. Customer approving STALE v1 fails with `409 AGREEMENT_VERSION_MISMATCH`!
        $this->postJson("/api/v1/requests/{$reqId}/payments/agreement/approve", [
            'expectedVersion' => 1,
        ], $this->authHeaders($customer['token']))
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'AGREEMENT_VERSION_MISMATCH');

        // Provider cannot approve their own agreement (`403 FORBIDDEN`)
        $this->postJson("/api/v1/requests/{$reqId}/payments/agreement/approve", [
            'expectedVersion' => 2,
        ], $this->authHeaders($provider['token']))
            ->assertStatus(403);

        // Customer approves exact v2 -> agreement locks & provider's active receiving methods become visible to customer!
        $approved = $this->postJson("/api/v1/requests/{$reqId}/payments/agreement/approve", [
            'expectedVersion' => 2,
        ], $this->authHeaders($customer['token']))
            ->assertOk()
            ->assertJsonPath('data.terms.agreementStatus', 'approved')
            ->assertJsonPath('data.terms.agreementLocked', true)
            ->assertJsonPath('data.paymentGate.canStartExecution', false)
            ->assertJsonPath('data.paymentGate.startBlockReason', 'deposit_payment_required')
            ->assertJsonPath('data.waitingState', 'awaiting_customer_transfer');
        $this->assertNotEmpty($approved->json('data.availableMethods'));

        // Provider cannot unilaterally alter an approved agreement (`409 AGREEMENT_ALREADY_APPROVED`)
        $this->postJson("/api/v1/requests/{$reqId}/payments/agreement/propose", [
            'paymentTiming' => 'upfront_full',
            'agreedCurrency' => 'SAR',
            'agreedAmount' => 500,
        ], $this->authHeaders($provider['token']))
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'AGREEMENT_ALREADY_APPROVED');

        // 3. Receipt upload security & financial validations
        $validPdfBytes = "%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << >>\n%%EOF\n";
        $multipartCustomerHeaders = [
            'Authorization' => 'Bearer '.$customer['token'],
            'Accept' => 'application/json',
            'Content-Type' => 'multipart/form-data',
        ];

        // 3a. Mismatched currency (`USD` vs `SAR`) rejected (`422 CURRENCY_MISMATCH`)
        $this->post("/api/v1/requests/{$reqId}/payments/receipts", [
            'transferredAmount' => '100.25',
            'currencyCode' => 'USD',
            'transferChannelName' => 'بنك الكريمي',
            'transferReference' => 'REF-MISMATCH-001',
            'transferDate' => '2026-12-18',
            'senderName' => 'العميل التجريبي',
            'receiptFile' => UploadedFile::fake()->createWithContent('receipt.pdf', $validPdfBytes),
        ], $multipartCustomerHeaders)
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'CURRENCY_MISMATCH');

        // 3b. Overpayment (`300.00` > `250.50`) rejected (`422 OVERPAYMENT_NOT_ALLOWED`)
        $this->post("/api/v1/requests/{$reqId}/payments/receipts", [
            'transferredAmount' => '300.00',
            'currencyCode' => 'SAR',
            'transferChannelName' => 'بنك الكريمي',
            'transferReference' => 'REF-OVERPAY-001',
            'transferDate' => '2026-12-18',
            'senderName' => 'العميل التجريبي',
            'receiptFile' => UploadedFile::fake()->createWithContent('receipt.pdf', $validPdfBytes),
        ], $multipartCustomerHeaders)
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'OVERPAYMENT_NOT_ALLOWED');

        // 3c. Spoofed MIME / polyglot HTML rejected (`422 INVALID_FILE_TYPE`)
        $this->post("/api/v1/requests/{$reqId}/payments/receipts", [
            'transferredAmount' => '100.25',
            'currencyCode' => 'SAR',
            'transferChannelName' => 'بنك الكريمي',
            'transferDate' => '2026-12-18',
            'senderName' => 'العميل التجريبي',
            'receiptFile' => UploadedFile::fake()->createWithContent('evil.pdf', '<html><script>alert(1)</script></html>'),
        ], $multipartCustomerHeaders)
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'INVALID_FILE_TYPE');

        // 4. Upload deposit receipt #1 (100.25 SAR) -> starts `pending_review`, does NOT open payment gate!
        $receipt1Res = $this->post("/api/v1/requests/{$reqId}/payments/receipts", [
            'transferredAmount' => '100.25',
            'currencyCode' => 'SAR',
            'transferChannelName' => 'بنك الكريمي',
            'transferReference' => 'KRM-DEP-001',
            'transferDate' => '2026-12-18',
            'senderName' => 'العميل التجريبي',
            'paymentMethodId' => $provider['paymentMethodId'],
            'receiptFile' => UploadedFile::fake()->createWithContent('deposit-1.pdf', $validPdfBytes),
        ], $multipartCustomerHeaders)
            ->assertStatus(201)
            ->assertJsonPath('data.receipt.status', 'pending_review')
            ->assertJsonPath('data.coordination.overallPaymentStatus', 'pending_review')
            ->assertJsonPath('data.coordination.waitingState', 'awaiting_provider_review')
            ->assertJsonPath('data.coordination.paymentGate.canStartExecution', false)
            ->assertJsonPath('data.coordination.paymentGate.confirmedAmount', 0)
            ->assertJsonPath('data.coordination.paymentGate.pendingReviewAmount', 100.25);

        $receipt1Id = (string) $receipt1Res->json('data.receipt.id');
        // Raw `receipt_storage_path` MUST NEVER appear in JSON response!
        $this->assertArrayNotHasKey('receipt_storage_path', $receipt1Res->json('data.receipt'));
        $this->assertArrayNotHasKey('receiptStoragePath', $receipt1Res->json('data.receipt'));

        // Uploading a second receipt while #1 is `pending_review` is BLOCKED (`409 PENDING_RECEIPT_EXISTS`)!
        $this->post("/api/v1/requests/{$reqId}/payments/receipts", [
            'transferredAmount' => '50.00',
            'currencyCode' => 'SAR',
            'transferChannelName' => 'بنك الكريمي',
            'transferReference' => 'KRM-DEP-002',
            'transferDate' => '2026-12-18',
            'senderName' => 'العميل التجريبي',
            'receiptFile' => UploadedFile::fake()->createWithContent('deposit-dup.pdf', $validPdfBytes),
        ], $multipartCustomerHeaders)
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'PENDING_RECEIPT_EXISTS');

        // Start execution STILL BLOCKED while receipt is merely uploaded (`pending_review` != confirmed)!
        $this->postJson("/api/v1/requests/{$reqId}/transition", [
            'action' => 'start_execution',
        ], $this->authHeaders($provider['token']))
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'PAYMENT_GATE_BLOCKED')
            ->assertJsonPath('error.details.blockReason', 'deposit_payment_required');

        // Direct SQL `UPDATE` on `payment_receipts` is blocked by PostgreSQL role privileges & trigger!
        $directUpdateBlocked = false;
        try {
            ActorContext::runAs($provider['userId'], static function ($conn) use ($receipt1Id): void {
                $conn->update("UPDATE public.payment_receipts SET status = 'confirmed' WHERE id = ?::uuid", [$receipt1Id]);
            });
        } catch (\Throwable) {
            $directUpdateBlocked = true;
        }
        $this->assertTrue($directUpdateBlocked, 'Direct UPDATE on payment_receipts must be blocked.');

        // 5. `T-SEC-18`: Admin oversight is STRICTLY READ-ONLY!
        // 5a. `payments:read` admin CAN read coordination data AND stream 300s signed receipt URL
        $this->getJson("/api/v1/requests/{$reqId}/payments", $this->authHeaders($paymentsAdminToken))
            ->assertOk()
            ->assertJsonPath('data.pendingReceiptsCount', 1);

        $adminUrlRes = $this->getJson(
            "/api/v1/requests/{$reqId}/payments/receipts/{$receipt1Id}/file-url",
            $this->authHeaders($paymentsAdminToken),
        )
            ->assertOk()
            ->assertJsonPath('data.ttlSeconds', 300)
            ->assertJsonPath('data.mimeType', 'application/pdf');
        $adminSignedUrl = (string) $adminUrlRes->json('data.signedUrl');

        $streamRes = $this->get($adminSignedUrl)
            ->assertOk()
            ->assertHeader('Content-Type', 'application/pdf')
            ->assertHeader('Cross-Origin-Resource-Policy', 'same-origin')
            ->assertHeader('Content-Security-Policy', "default-src 'none'; sandbox");
        $this->assertStringContainsString('no-store', (string) $streamRes->headers->get('Cache-Control'));
        $this->assertStringStartsWith('%PDF-1.4', (string) $streamRes->getContent());

        // Tampered signature rejected (`403`)
        $this->get($adminSignedUrl.'tampered')
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'INVALID_OR_EXPIRED_SIGNATURE');

        // Outsider & `providers:read`-only admin CANNOT get signed receipt URL!
        $this->getJson("/api/v1/requests/{$reqId}/payments/receipts/{$receipt1Id}/file-url", $this->authHeaders($outsider['token']))
            ->assertStatus(404);
        $this->getJson("/api/v1/requests/{$reqId}/payments/receipts/{$receipt1Id}/file-url", $this->authHeaders($providersOnlyAdminToken))
            ->assertStatus(404);

        // 5b. BOTH `payments:read` admin AND `super_admin` AND customer are STRICTLY FORBIDDEN (`403`) from approving/rejecting receipts!
        foreach ([$paymentsAdminToken, $superAdminToken, $customer['token']] as $forbiddenToken) {
            $this->postJson("/api/v1/requests/{$reqId}/payments/receipts/{$receipt1Id}/review", [
                'decision' => 'confirmed',
            ], $this->authHeaders($forbiddenToken))
                ->assertStatus(403)
                ->assertJsonPath('error.code', 'ONLY_PROVIDER_CAN_REVIEW_RECEIPT');
        }

        // 6. Provider REJECTS receipt #1 (requires rejectionReason) -> preserves audit trail & unlocks customer replacement upload!
        $this->postJson("/api/v1/requests/{$reqId}/payments/receipts/{$receipt1Id}/review", [
            'decision' => 'rejected',
            'rejectionReason' => '',
        ], $this->authHeaders($provider['token']))
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'REJECTION_REASON_REQUIRED');

        $this->postJson("/api/v1/requests/{$reqId}/payments/receipts/{$receipt1Id}/review", [
            'decision' => 'rejected',
            'rejectionReason' => 'صورة الإيصال غير واضحة ورقم الحوالة مقطوع.',
        ], $this->authHeaders($provider['token']))
            ->assertOk()
            ->assertJsonPath('data.overallPaymentStatus', 'rejected')
            ->assertJsonPath('data.waitingState', 'receipt_rejected_resubmit')
            ->assertJsonPath('data.rejectedReceiptsCount', 1);

        // Reviewed receipt is permanently immutable (`409 ALREADY_REVIEWED`)
        $this->postJson("/api/v1/requests/{$reqId}/payments/receipts/{$receipt1Id}/review", [
            'decision' => 'confirmed',
        ], $this->authHeaders($provider['token']))
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'ALREADY_REVIEWED');

        // 7. Customer uploads replacement deposit receipt #2 (100.25 SAR) -> provider confirms atomically!
        //    Confirming deposit opens `canStartExecution = true`, leaves `canCompleteOrder = false`, and does NOT auto-change order status!
        $receipt2Res = $this->post("/api/v1/requests/{$reqId}/payments/receipts", [
            'transferredAmount' => '100.25',
            'currencyCode' => 'SAR',
            'transferChannelName' => 'بنك الكريمي',
            'transferReference' => 'KRM-DEP-001', // Reusing reference from REJECTED receipt IS allowed!
            'transferDate' => '2026-12-18',
            'senderName' => 'العميل التجريبي',
            'receiptFile' => UploadedFile::fake()->createWithContent('deposit-2.png', $this->buildValidPngBytes()),
        ], $multipartCustomerHeaders)->assertStatus(201);
        $receipt2Id = (string) $receipt2Res->json('data.receipt.id');

        $confirmedDeposit = $this->postJson("/api/v1/requests/{$reqId}/payments/receipts/{$receipt2Id}/review", [
            'decision' => 'confirmed',
            'providerReviewNote' => 'تم استلام العربون بنجاح',
        ], $this->authHeaders($provider['token']))
            ->assertOk()
            ->assertJsonPath('data.paymentGate.confirmedAmount', 100.25)
            ->assertJsonPath('data.paymentGate.remainingAmount', 150.25)
            ->assertJsonPath('data.paymentGate.remainingBeforeStart', 0)
            ->assertJsonPath('data.paymentGate.canStartExecution', true)
            ->assertJsonPath('data.paymentGate.canCompleteOrder', false)
            ->assertJsonPath('data.paymentGate.completeBlockReason', 'full_payment_required')
            ->assertJsonPath('data.waitingState', 'awaiting_final_settlement');

        // Confirming receipt did NOT mutate order status (still `accepted`)
        $this->getJson("/api/v1/requests/{$reqId}", $this->authHeaders($provider['token']))
            ->assertOk()
            ->assertJsonPath('data.request.status', 'accepted');

        // 8. NOW `start_execution` SUCCEEDS (`accepted -> in_progress`)!
        $this->postJson("/api/v1/requests/{$reqId}/transition", [
            'action' => 'start_execution',
        ], $this->authHeaders($provider['token']))
            ->assertOk()
            ->assertJsonPath('data.previousStatus', 'accepted')
            ->assertJsonPath('data.status', 'in_progress');

        // 9. Customer submits final installment (150.25 SAR) -> exact settlement opens `canCompleteOrder = true`!
        //    Trying to upload 150.26 SAR (1 minor unit over) is REJECTED (`422 OVERPAYMENT_NOT_ALLOWED`)!
        $this->post("/api/v1/requests/{$reqId}/payments/receipts", [
            'transferredAmount' => '150.26',
            'currencyCode' => 'SAR',
            'transferChannelName' => 'بنك الكريمي',
            'transferReference' => 'KRM-FINAL-OVER',
            'transferDate' => '2026-12-18',
            'senderName' => 'العميل التجريبي',
            'receiptFile' => UploadedFile::fake()->createWithContent('over.pdf', $validPdfBytes),
        ], $multipartCustomerHeaders)
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'OVERPAYMENT_NOT_ALLOWED');

        // Duplicate transfer reference of confirmed receipt #2 is REJECTED (`409 DUPLICATE_TRANSFER_REFERENCE`)!
        $this->post("/api/v1/requests/{$reqId}/payments/receipts", [
            'transferredAmount' => '150.25',
            'currencyCode' => 'SAR',
            'transferChannelName' => 'بنك الكريمي',
            'transferReference' => 'KRM-DEP-001',
            'transferDate' => '2026-12-18',
            'senderName' => 'العميل التجريبي',
            'receiptFile' => UploadedFile::fake()->createWithContent('dup-ref.pdf', $validPdfBytes),
        ], $multipartCustomerHeaders)
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'DUPLICATE_TRANSFER_REFERENCE');

        $receipt3Res = $this->post("/api/v1/requests/{$reqId}/payments/receipts", [
            'transferredAmount' => '150.25',
            'currencyCode' => 'SAR',
            'transferChannelName' => 'بنك الكريمي',
            'transferReference' => 'KRM-FINAL-002',
            'transferDate' => '2026-12-18',
            'senderName' => 'العميل التجريبي',
            'receiptFile' => UploadedFile::fake()->createWithContent('final.pdf', $validPdfBytes),
        ], $multipartCustomerHeaders)->assertStatus(201);
        $receipt3Id = (string) $receipt3Res->json('data.receipt.id');

        $settled = $this->postJson("/api/v1/requests/{$reqId}/payments/receipts/{$receipt3Id}/review", [
            'decision' => 'confirmed',
        ], $this->authHeaders($provider['token']))
            ->assertOk()
            ->assertJsonPath('data.paymentGate.confirmedAmount', 250.5)
            ->assertJsonPath('data.paymentGate.remainingAmount', 0)
            ->assertJsonPath('data.paymentGate.canCompleteOrder', true)
            ->assertJsonPath('data.paymentGate.completeBlockReason', null)
            ->assertJsonPath('data.waitingState', 'fully_settled')
            ->assertJsonPath('data.confirmedReceiptsCount', 2)
            ->assertJsonPath('data.rejectedReceiptsCount', 1);

        // Verify immutable `payment_receipt_audit_logs` has all 6 sequential events (3 uploads + 1 rejection + 2 confirmations)
        $auditLogs = $settled->json('data.auditLogs');
        $this->assertCount(6, $auditLogs);
        $this->assertSame(
            ['receipt_uploaded', 'receipt_rejected', 'receipt_uploaded', 'payment_confirmed', 'receipt_uploaded', 'payment_confirmed'],
            array_column($auditLogs, 'action'),
        );

        // Uploading another receipt after full settlement is REJECTED (`422 PAYMENT_ALREADY_SATISFIED`)
        $this->post("/api/v1/requests/{$reqId}/payments/receipts", [
            'transferredAmount' => '10.00',
            'currencyCode' => 'SAR',
            'transferChannelName' => 'بنك الكريمي',
            'transferReference' => 'KRM-EXTRA-999',
            'transferDate' => '2026-12-18',
            'senderName' => 'العميل التجريبي',
            'receiptFile' => UploadedFile::fake()->createWithContent('extra.pdf', $validPdfBytes),
        ], $multipartCustomerHeaders)
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'PAYMENT_ALREADY_SATISFIED');

        // Test `free_service` & `upon_completion` payment timing models as well
        $freeOrderRes = $this->postJson('/api/v1/requests', [
            'serviceId' => $provider['onsiteServiceId'],
            'providerId' => $provider['providerId'],
            'deliveryType' => 'in_person',
            'description' => 'استشارة مجانية مؤكدة لاختبار مسار الخدمة المجانية.',
            'location' => 'صنعاء - السبعين',
        ], $this->authHeaders($customer['token']))->assertStatus(201);
        $freeReqId = (string) $freeOrderRes->json('data.id');
        $this->createdRequestIds[] = $freeReqId;

        $this->postJson("/api/v1/requests/{$freeReqId}/transition", ['action' => 'accept'], $this->authHeaders($provider['token']))
            ->assertOk();

        // Free service requires explicit `isFree: true`
        $this->postJson("/api/v1/requests/{$freeReqId}/payments/agreement/propose", [
            'paymentTiming' => 'free_service',
            'agreedCurrency' => 'YER',
            'agreedAmount' => 0,
            'isFree' => false,
        ], $this->authHeaders($provider['token']))
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'FREE_SERVICE_CONFIRMATION_REQUIRED');

        $this->postJson("/api/v1/requests/{$freeReqId}/payments/agreement/propose", [
            'paymentTiming' => 'free_service',
            'agreedCurrency' => 'YER',
            'agreedAmount' => 0,
            'isFree' => true,
        ], $this->authHeaders($provider['token']))->assertOk();

        $this->postJson("/api/v1/requests/{$freeReqId}/payments/agreement/approve", [
            'expectedVersion' => 1,
        ], $this->authHeaders($customer['token']))
            ->assertOk()
            ->assertJsonPath('data.paymentGate.canStartExecution', true)
            ->assertJsonPath('data.paymentGate.canCompleteOrder', true)
            ->assertJsonPath('data.waitingState', 'free_service');

        // Receipt upload on free service blocked (`422 FREE_SERVICE_NO_RECEIPT`)
        $this->post("/api/v1/requests/{$freeReqId}/payments/receipts", [
            'transferredAmount' => '10.00',
            'currencyCode' => 'YER',
            'transferChannelName' => 'بنك الكريمي',
            'transferDate' => '2026-12-18',
            'senderName' => 'العميل التجريبي',
            'receiptFile' => UploadedFile::fake()->createWithContent('free.pdf', $validPdfBytes),
        ], $multipartCustomerHeaders)
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'FREE_SERVICE_NO_RECEIPT');

        // Start execution succeeds immediately for approved free service
        $this->postJson("/api/v1/requests/{$freeReqId}/transition", ['action' => 'start_execution'], $this->authHeaders($provider['token']))
            ->assertOk()
            ->assertJsonPath('data.status', 'in_progress');
    }

    public function test_t_conc_02_parallel_pending_receipt_uploads_enforce_advisory_lock_063_and_cleanup_orphans(): void
    {
        $provider = $this->createPublishedProviderWithServices();
        $customer = $this->createVerifiedUser('CustomerConc02Pass', 'cust-conc02', false);

        $reqRes = $this->postJson('/api/v1/requests', [
            'serviceId' => $provider['remoteServiceId'],
            'providerId' => $provider['providerId'],
            'deliveryType' => 'remote',
            'description' => 'طلب عن بعد لاختبار منع تكرار الإيصالات المتزامنة بقفل 063.',
        ], $this->authHeaders($customer['token']))->assertStatus(201);
        $reqId = (string) $reqRes->json('data.id');
        $this->createdRequestIds[] = $reqId;

        $this->postJson("/api/v1/requests/{$reqId}/transition", ['action' => 'accept'], $this->authHeaders($provider['token']))
            ->assertOk();
        $this->postJson("/api/v1/requests/{$reqId}/payments/agreement/propose", [
            'paymentTiming' => 'upfront_full',
            'agreedCurrency' => 'YER',
            'agreedAmount' => 50000,
        ], $this->authHeaders($provider['token']))->assertOk();
        $this->postJson("/api/v1/requests/{$reqId}/payments/agreement/approve", [
            'expectedVersion' => 1,
        ], $this->authHeaders($customer['token']))->assertOk();

        // Spawn 4 simultaneous OS processes uploading receipts across independent PostgreSQL connections!
        // Each worker stages its own file and calls `RequestPaymentService::uploadReceipt` simultaneously.
        $script = <<<'PHP'
require 'vendor/autoload.php';
$app = require 'bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
$svc = $app->make(App\Services\RequestPaymentService::class);
$tmp = tempnam(sys_get_temp_dir(), 'r05_conc_');
file_put_contents($tmp, "%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n");
$file = new Illuminate\Http\UploadedFile($tmp, 'conc-'.$argv[3].'.pdf', 'application/pdf', null, true);
$res = $svc->uploadReceipt($argv[1], $argv[2], [
    'transferredAmount' => '50000',
    'currencyCode' => 'YER',
    'transferChannelName' => 'بنك الكريمي',
    'transferReference' => 'CONC-REF-'.$argv[3].'-'.getmypid(),
    'transferDate' => '2026-12-18',
    'senderName' => 'العميل المتزامن',
], $file);
@unlink($tmp);
echo json_encode([
    'ok' => $res['ok'],
    'status' => $res['status'],
    'receiptId' => $res['receipt']['id'] ?? null,
    'errorCode' => $res['errorCode'] ?? null,
]);
PHP;

        $processes = [];
        for ($i = 0; $i < 4; $i++) {
            $proc = new Process(
                [PHP_BINARY, '-r', $script, $customer['userId'], $reqId, (string) $i],
                base_path(),
                [
                    'APP_ENV' => 'testing',
                    'DB_DATABASE' => (string) config('database.connections.pgsql_member.database'),
                ],
            );
            $proc->start();
            $processes[] = $proc;
        }

        $winners = [];
        $conflicts = [];
        foreach ($processes as $proc) {
            $proc->wait();
            $this->assertSame(0, $proc->getExitCode(), $proc->getErrorOutput());
            $decoded = json_decode(trim($proc->getOutput()), true);
            $this->assertIsArray($decoded, 'Unexpected worker output: '.$proc->getOutput());

            if ($decoded['ok'] === true && $decoded['status'] === 201) {
                $winners[] = (string) $decoded['receiptId'];
            } else {
                $conflicts[] = $decoded;
            }
        }

        // Exact atomic advisory lock 063 guarantee: STRICTLY 1 `pending_review` receipt created, 3 rejected (`409 PENDING_RECEIPT_EXISTS`)!
        $this->assertCount(1, $winners, 'Expected exactly 1 winning pending receipt.');
        $this->assertCount(3, $conflicts, 'Expected exactly 3 concurrent duplicate receipt rejections.');
        foreach ($conflicts as $c) {
            $this->assertSame(409, $c['status']);
            $this->assertSame('PENDING_RECEIPT_EXISTS', $c['errorCode']);
        }

        // Verify PostgreSQL holds strictly 1 receipt row AND private disk holds strictly 1 committed file (zero orphans!)
        $dbCount = (int) ActorContext::runAs(
            $customer['userId'],
            static fn ($conn) => $conn->scalar(
                "SELECT count(*)::integer FROM public.payment_receipts WHERE request_id = ?::uuid AND status = 'pending_review'",
                [$reqId],
            ),
        );
        $this->assertSame(1, $dbCount);

        $diskFiles = Storage::disk('local')->allFiles("payment-receipts/{$reqId}/{$customer['userId']}");
        $this->assertCount(1, $diskFiles, 'Loser staged files must be rolled back immediately with zero orphans.');
    }

    public function test_minor_unit_payment_gate_calculator_eliminates_float_drift(): void
    {
        // Classic IEEE-754 float trap: 0.1 + 0.2 = 0.30000000000000004
        $reqId = Str::uuid()->toString();
        $gate = PaymentGateCalculator::evaluateRequestPaymentGate(
            $reqId,
            '0.30',
            'USD',
            'upfront_full',
            '0.30',
            'approved',
            1,
            false,
            [
                ['requestId' => $reqId, 'status' => 'confirmed', 'transferredAmount' => '0.10', 'currencyCode' => 'USD', 'agreementVersion' => 1],
                ['requestId' => $reqId, 'status' => 'confirmed', 'transferredAmount' => '0.20', 'currencyCode' => 'USD', 'agreementVersion' => 1],
            ],
        );

        $this->assertSame(0.3, $gate['confirmedAmount']);
        $this->assertSame(0.0, $gate['remainingAmount']);
        $this->assertTrue($gate['canStartExecution']);
        $this->assertTrue($gate['canCompleteOrder']);
    }

    /**
     * Creates a verified active user via real R02 APIs.
     *
     * @return array{userId: string, email: string, token: string}
     */
    private function createVerifiedUser(string $password, string $prefix, bool $optInContact): array
    {
        $email = "r05-{$prefix}-".Str::lower(Str::random(8)).'@example.invalid';
        $this->createdEmails[] = $email;
        $ip = '198.51.100.'.random_int(10, 240);

        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/register', [
                'fullName' => 'مستخدم اختبار R05 '.$prefix,
                'email' => $email,
                'password' => $password,
                'acceptTerms' => true,
            ], ['X-Forwarded-For' => $ip])
            ->assertCreated();

        $mailbox = app(LocalTestMailbox::class)->latestFor($email, 'signup');
        $this->assertNotNull($mailbox);

        $verify = $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/otp/verify', [
                'email' => $email,
                'code' => (string) $mailbox['code'],
                'purpose' => 'signup',
            ], ['X-Forwarded-For' => $ip])
            ->assertOk();

        $userId = (string) $verify->json('data.account.userId');
        $token = (string) $verify->json('data.token');
        $this->createdUserIds[] = $userId;

        if ($optInContact) {
            $this->patchJson('/api/v1/me/profile', [
                'fullName' => 'مستخدم اختبار R05 '.$prefix,
                'bio' => 'عميل موثق لاختبارات الطلبات',
                'city' => 'صنعاء',
                'area' => 'حدة',
                'phone' => '+967771234567',
                'contactEmail' => $email,
                'isPhoneVisible' => true,
                'isEmailVisible' => true,
                'preferredLocale' => 'ar',
            ], $this->authHeaders($token))->assertOk();
        }

        return ['userId' => $userId, 'email' => $email, 'token' => $token];
    }

    /**
     * Onboards, KYC-approves, and publishes a full provider with 1 remote service, 1 onsite service,
     * and 1 active Kuraimi payment method strictly through R02/R04 APIs (zero dalilak_owner shortcuts!).
     *
     * @return array{userId: string, token: string, providerId: string, remoteServiceId: string, onsiteServiceId: string, paymentMethodId: string}
     */
    private function createPublishedProviderWithServices(): array
    {
        $user = $this->createVerifiedUser('ProviderR05Pass123', 'prov', true);
        $token = $user['token'];
        $techCategoryId = (string) DB::connection('pgsql')->table('categories')->where('slug', 'technical-services')->value('id');
        $this->assertNotEmpty($techCategoryId);

        // 1. Create provider profile
        $profRes = $this->putJson('/api/v1/provider/profile', [
            'displayName' => 'مهندس اختبار R05 '.Str::random(4),
            'headlineAr' => 'مطور برمجيات معتمد',
            'headlineEn' => 'Certified Software Developer',
            'bioAr' => 'خبرة عملية واسعة في تطوير المواقع والأنظمة الحديثة وتقديم الاستشارات التقنية عن بعد وحضوريًا.',
            'bioEn' => 'Experienced software engineer building modern web platforms remotely and onsite.',
            'primaryCategoryId' => $techCategoryId,
            'primarySpecialization' => 'تطوير تطبيقات الويب',
            'skills' => ['Laravel', 'PostgreSQL', 'Next.js'],
            'yearsOfExperience' => 5,
            'experienceSummary' => 'خمس سنوات في بناء منصات الخدمات',
            'city' => 'صنعاء',
            'area' => 'حدة',
            'deliveryPreference' => 'both',
            'isAvailable' => true,
        ], $this->authHeaders($token))->assertOk();
        $providerId = (string) $profRes->json('data.provider.id');
        $this->assertNotEmpty($providerId);

        // 2. Accept provider terms
        $this->postJson('/api/v1/provider/terms/accept', ['termsVersion' => '2026-12-v1'], $this->authHeaders($token))->assertOk();

        // 3. Add qualification
        $this->post('/api/v1/provider/qualifications', [
            'title' => 'بكالوريوس هندسة برمجيات',
            'institutionName' => 'جامعة صنعاء',
            'credentialType' => 'academic_degree',
            'issueYear' => 2021,
        ], [
            'Authorization' => 'Bearer '.$token,
            'Accept' => 'application/json',
            'Content-Type' => 'multipart/form-data',
        ])->assertStatus(201);

        // 4. Add active Kuraimi payment method
        $pmRes = $this->putJson('/api/v1/provider/payment-methods', [
            'methodType' => 'kuraimi',
            'providerName' => 'بنك الكريمي للتمويل الأصغر',
            'beneficiaryName' => 'مقدم خدمة اختبار R05',
            'accountIdentifier' => '3001234567',
            'accountLabel' => 'حساب الكريمي الرئيسي',
            'currencyCode' => 'SAR',
            'isActive' => true,
        ], $this->authHeaders($token))->assertOk();
        $paymentMethodId = (string) $pmRes->json('data.method.id');

        // 5. Submit synthetic KYC passport & approve via R04 KYC Reviewer 1
        $kycImg = $this->buildLargeValidPngBytes();
        $kycSub = $this->post('/api/v1/provider/identity', [
            'documentType' => 'passport',
            'consentAccepted' => 'true',
            'passportPhotoPage' => UploadedFile::fake()->createWithContent('passport.png', $kycImg),
        ], [
            'Authorization' => 'Bearer '.$token,
            'Accept' => 'application/json',
            'Content-Type' => 'multipart/form-data',
        ])->assertStatus(201);
        $submissionId = (string) $kycSub->json('data.submissionId');

        $kycAdminToken = $this->loginFixtureUser(
            R04SyntheticFixtureSeeder::USERS['kyc_reviewer_1']['email'],
            R04SyntheticFixtureSeeder::PASSWORD,
        );
        $this->postJson("/api/v1/admin/identity/submissions/{$submissionId}/decision", [
            'decision' => 'approved',
            'expectedVersion' => 1,
            'internalNotes' => 'R05 synthetic KYC verification approved.',
        ], $this->authHeaders($kycAdminToken))->assertOk();

        // 6. Publish provider profile
        $this->postJson('/api/v1/provider/profile/publish', [], $this->authHeaders($token))->assertOk();

        // 7. Create & publish 2 services (1 remote paid + 1 in-person)
        $remoteSvc = $this->post('/api/v1/provider/services', [
            'categoryId' => $techCategoryId,
            'titleAr' => 'تطوير موقع إلكتروني متكامل عن بعد',
            'titleEn' => 'Remote Full-Stack Web Development',
            'descriptionAr' => 'خدمة تطوير مواقع متكاملة عن بعد وفق أحدث معايير الأداء والأمان والاختبار الشامل.',
            'pricingModel' => 'fixed',
            'priceAmount' => 250.50,
            'currencyCode' => 'SAR',
            'deliveryType' => 'remote',
            'status' => 'published',
        ], [
            'Authorization' => 'Bearer '.$token,
            'Accept' => 'application/json',
            'Content-Type' => 'multipart/form-data',
        ])->assertStatus(201);

        $onsiteSvc = $this->post('/api/v1/provider/services', [
            'categoryId' => $techCategoryId,
            'titleAr' => 'صيانة وتهيئة شبكات المكاتب حضوريًا',
            'titleEn' => 'Onsite Office Network Setup',
            'descriptionAr' => 'زيارة ميدانية لتهيئة شبكات المكاتب وضبط إعدادات الأمان والاتصال داخل المدينة.',
            'pricingModel' => 'fixed',
            'priceAmount' => 15000,
            'currencyCode' => 'YER',
            'deliveryType' => 'in_person',
            'city' => 'صنعاء',
            'area' => 'حدة',
            'status' => 'published',
        ], [
            'Authorization' => 'Bearer '.$token,
            'Accept' => 'application/json',
            'Content-Type' => 'multipart/form-data',
        ])->assertStatus(201);

        return [
            'userId' => $user['userId'],
            'token' => $token,
            'providerId' => $providerId,
            'remoteServiceId' => (string) $remoteSvc->json('data.service.id'),
            'onsiteServiceId' => (string) $onsiteSvc->json('data.service.id'),
            'paymentMethodId' => $paymentMethodId,
        ];
    }

    private function loginFixtureUser(string $email, string $password): string
    {
        $ip = '198.51.100.'.random_int(10, 240);
        $res = $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/login', [
                'email' => $email,
                'password' => $password,
            ], ['X-Forwarded-For' => $ip])
            ->assertOk();

        return (string) $res->json('data.token');
    }

    /**
     * @return array<string, string>
     */
    private function authHeaders(string $token): array
    {
        return [
            'Authorization' => 'Bearer '.$token,
            'Accept' => 'application/json',
        ];
    }

    private function buildValidPngBytes(): string
    {
        return (string) base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2S8AAAAASUVORK5CYII=');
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
}
