<?php

namespace Tests\Feature;

use App\Events\OrderChatClosed;
use App\Events\OrderChatReadUpdated;
use App\Events\OrderMessageSent;
use App\Services\LocalTestMailbox;
use App\Services\PublicCatalogService;
use App\Support\ActorContext;
use Database\Seeders\R04SyntheticFixtureSeeder;
use Database\Seeders\R05SyntheticFixtureSeeder;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use PDO;
use RuntimeException;
use Tests\TestCase;
use ZipArchive;

/**
 * R06 Comprehensive Acceptance Tests:
 * - F-037: Order Deliveries, Revisions, Customer Completion & Signed Private Streaming (`T-DEL-01`, `T-SEC-20`)
 * - F-038: Server-Authoritative Stage Deadlines, Bilateral Extensions & Dispute Freeze (`T-DDL-01`, `T-DDL-02`)
 * - F-039: Ephemeral 2-Party Order Chat, Keyset Pagination, Idempotency, Zero Admin Access & Purge/Hold (`T-CHT-01`, `T-CHT-02`, `T-SEC-21`)
 * - F-040: Reverb Private Channel Auth & Post-Commit Realtime Events (`T-RT-01`, `T-RT-02`)
 * - F-041: Verified Post-Completion Reviews & Public Rating Summary Refresh (`T-REV-01`)
 * - F-042: Recipient-Scoped Bilingual Notifications (`T-NTF-01`)
 * - F-043: Customer & Provider Live Dashboards Aggregation (`T-DSH-01`)
 */
final class R06DeliveryChatDeadlinesReviewsDashboardsTest extends TestCase
{
    /** @var array<int, string> */
    private array $createdUserIds = [];

    /** @var array<int, string> */
    private array $createdRequestIds = [];

    private ?PDO $ownerPdo = null;

    protected function setUp(): void
    {
        parent::setUp();

        config([
            'dalilak.auth.local_mailbox_enabled' => true,
            'dalilak.auth.local_mailbox_path' => storage_path('app/private/phpunit-r06-mailbox-'.Str::uuid()->toString().'.jsonl'),
            'dalilak.trusted_proxies' => ['127.0.0.1'],
            'dalilak.identity_screening.external_ai_enabled' => false,
            'dalilak.identity_screening.privacy_approved' => false,
        ]);

        PublicCatalogService::invalidatePublicCatalogCaches();
    }

    protected function tearDown(): void
    {
        $authConn = DB::connection('pgsql_auth');

        // Strictly unpublish synthetic providers/services so R03 catalog counts (4 providers / 3 services) stay exact!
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
            Storage::disk('local')->deleteDirectory("request-deliveries/{$rid}");
        }

        $mailboxPath = (string) config('dalilak.auth.local_mailbox_path', '');
        if ($mailboxPath !== '' && is_file($mailboxPath)) {
            @unlink($mailboxPath);
        }

        PublicCatalogService::invalidatePublicCatalogCaches();
        $this->ownerPdo = null;

        parent::tearDown();
    }

    public function test_r06_delivery_security_revisions_signed_stream_and_customer_completion(): void
    {
        Event::fake([OrderChatClosed::class]);

        $fixture = $this->createOrderReadyForExecution(2000, 1000, 'partial_deposit');
        $reqId = $fixture['requestId'];
        $customer = $fixture['customer'];
        $provider = $fixture['provider'];
        $outsider = $this->registerVerifiedMember('r06_del_outsider', 'ar');
        $adminToken = $this->loginFixtureUser(
            R05SyntheticFixtureSeeder::USERS['super_admin']['email'],
            R05SyntheticFixtureSeeder::PASSWORD,
        );

        // 1. T-SEC-20: Reject executable magic bytes spoofed as PDF, double extension, HTML-in-TXT, invalid OOXML, SSRF links
        $spoofedExe = UploadedFile::fake()->createWithContent('invoice.pdf', "MZ\x90\x00\x03\x00\x00\x00spoofed-pe");
        $this->post("/api/v1/requests/{$reqId}/deliveries", [
            'deliveryMode' => 'digital_files',
            'summary' => 'Attempting spoofed executable upload for security validation.',
            'deliveryFiles' => [$spoofedExe],
        ], $this->multipartHeaders($provider['token']))
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'INVALID_FILE_TYPE');

        $doubleExt = UploadedFile::fake()->createWithContent('report.pdf.exe', '%PDF-1.7 valid header');
        $this->post("/api/v1/requests/{$reqId}/deliveries", [
            'deliveryMode' => 'digital_files',
            'summary' => 'Attempting double-extension filename for security validation.',
            'deliveryFiles' => [$doubleExt],
        ], $this->multipartHeaders($provider['token']))
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'INVALID_FILE_TYPE');

        $htmlInTxt = UploadedFile::fake()->createWithContent('notes.txt', '<!DOCTYPE html><script>alert(1)</script>');
        $this->post("/api/v1/requests/{$reqId}/deliveries", [
            'deliveryMode' => 'digital_files',
            'summary' => 'Attempting HTML script polyglot inside plain text delivery.',
            'deliveryFiles' => [$htmlInTxt],
        ], $this->multipartHeaders($provider['token']))
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'INVALID_FILE_TYPE');

        $fakeDocx = UploadedFile::fake()->createWithContent('report.docx', "PK\x03\x04not-a-valid-ooxml-archive");
        $this->post("/api/v1/requests/{$reqId}/deliveries", [
            'deliveryMode' => 'digital_files',
            'summary' => 'Attempting fake DOCX missing [Content_Types].xml archive entry.',
            'deliveryFiles' => [$fakeDocx],
        ], $this->multipartHeaders($provider['token']))
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'INVALID_FILE_TYPE');

        foreach ([
            'http://example.com/deliverable',
            'https://localhost/secret',
            'https://127.0.0.1/internal',
            'https://169.254.169.254/latest/meta-data',
            'https://user:pass@example.com/file',
        ] as $badUrl) {
            $this->postJson("/api/v1/requests/{$reqId}/deliveries", [
                'deliveryMode' => 'external_links',
                'summary' => 'Attempting invalid or internal external delivery link.',
                'externalLinks' => [['label' => 'Bad Link', 'url' => $badUrl]],
            ], $this->authHeaders($provider['token']))
                ->assertStatus(422)
                ->assertJsonPath('error.code', 'INVALID_EXTERNAL_LINK');
        }

        // Too many files (>5)
        $sixFiles = [];
        for ($i = 0; $i < 6; $i++) {
            $sixFiles[] = UploadedFile::fake()->createWithContent("part{$i}.txt", "Valid deliverable text {$i}");
        }
        $this->post("/api/v1/requests/{$reqId}/deliveries", [
            'deliveryMode' => 'digital_files',
            'summary' => 'Attempting to upload six files exceeding per-submission cap.',
            'deliveryFiles' => $sixFiles,
        ], $this->multipartHeaders($provider['token']))
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'TOO_MANY_FILES');

        // Customer cannot submit delivery
        $this->postJson("/api/v1/requests/{$reqId}/deliveries", [
            'deliveryMode' => 'in_person_proof',
            'summary' => 'Customer unauthorized delivery attempt must fail.',
            'completionProofNote' => 'Unauthorized completion proof note by customer.',
        ], $this->authHeaders($customer['token']))
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'FORBIDDEN');

        // Send a chat message BEFORE delivery so we prove chat stays open and NOT purged on `delivered`
        $this->postJson("/api/v1/requests/{$reqId}/chat/messages", [
            'body' => 'Please upload the design assets when ready.',
            'clientMessageId' => (string) Str::uuid(),
        ], $this->authHeaders($customer['token']))
            ->assertStatus(201);

        // 2. Submit valid mixed delivery v1 (valid PNG + valid OOXML DOCX + valid public HTTPS link)
        $validPng = UploadedFile::fake()->createWithContent('preview.png', $this->tinyValidPngBytes());
        $validDocx = UploadedFile::fake()->createWithContent('final_spec.docx', $this->tinyValidDocxBytes());

        $v1Res = $this->post("/api/v1/requests/{$reqId}/deliveries", [
            'deliveryMode' => 'mixed',
            'summary' => 'Completed version 1 deliverables with preview image, DOCX report, and repository link.',
            'completionProofNote' => 'All acceptance items verified and packaged for customer review.',
            'externalLinks' => json_encode([
                ['label' => 'Live Preview', 'url' => 'https://example.com/dalilak-v1-preview'],
            ], JSON_THROW_ON_ERROR),
            'deliveryFiles' => [$validPng, $validDocx],
        ], $this->multipartHeaders($provider['token']))
            ->assertStatus(201);

        $deliveriesData = $v1Res->json('data.deliveriesData');
        $v1Id = (string) ($deliveriesData['currentDeliveryId'] ?? '');
        $this->assertNotSame('', $v1Id);
        $this->assertCount(1, $deliveriesData['deliveries']);
        $this->assertSame(1, $deliveriesData['deliveries'][0]['versionNumber']);
        $this->assertCount(2, $deliveriesData['deliveries'][0]['files']);

        // Storage path MUST NEVER be exposed in API responses
        $this->assertStringNotContainsString('storage_path', (string) $v1Res->getContent());

        // Chat MUST stay OPEN and NOT purged on `delivered`!
        $chatOnDelivered = $this->getJson("/api/v1/requests/{$reqId}/chat/messages", $this->authHeaders($customer['token']))
            ->assertOk();
        $this->assertTrue((bool) $chatOnDelivered->json('data.isOpen'));
        $this->assertSame(1, (int) $chatOnDelivered->json('data.totalCount'));

        // 3. Signed private delivery file download URL & strict headers (customer, provider, requests:read admin; outsider blocked)
        $docxFile = collect($deliveriesData['deliveries'][0]['files'])->firstWhere(
            'mimeType',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        );
        $this->assertNotNull($docxFile);
        $fileId = (string) $docxFile['id'];

        $signedRes = $this->getJson("/api/v1/requests/{$reqId}/deliveries/files/{$fileId}/download-url", $this->authHeaders($customer['token']))
            ->assertOk();
        $signedUrl = (string) $signedRes->json('data.signedUrl');
        $this->assertStringContainsString('/api/v1/storage/request-deliveries/', $signedUrl);

        // Admin with requests:read can obtain signed download URL (while remaining blocked from chat!)
        $this->getJson("/api/v1/deliveries/files/{$fileId}/download-url", $this->authHeaders($adminToken))
            ->assertOk();

        // Outsider gets 404
        $this->getJson("/api/v1/requests/{$reqId}/deliveries/files/{$fileId}/download-url", $this->authHeaders($outsider['token']))
            ->assertStatus(404);

        // Stream signed file with strict security headers & forced attachment for DOCX
        $parsed = parse_url($signedUrl);
        $streamPath = ($parsed['path'] ?? '').(isset($parsed['query']) ? '?'.$parsed['query'] : '');
        $streamRes = $this->get($streamPath)->assertOk();
        $this->assertStringContainsString('no-store', (string) $streamRes->headers->get('Cache-Control'));
        $this->assertSame("default-src 'none'; sandbox", (string) $streamRes->headers->get('Content-Security-Policy'));
        $this->assertSame('same-origin', (string) $streamRes->headers->get('Cross-Origin-Resource-Policy'));
        $this->assertSame('nosniff', (string) $streamRes->headers->get('X-Content-Type-Options'));
        $this->assertStringContainsString('attachment;', (string) $streamRes->headers->get('Content-Disposition'));

        // Tampered signature rejected
        $this->get($streamPath.'tampered')->assertStatus(403);

        // 4. Full payment gate blocks completion while only deposit (1000/2000 SAR) is confirmed (`T-DEL-01`)
        $this->postJson("/api/v1/requests/{$reqId}/deliveries/confirm-complete", [
            'deliveryId' => $v1Id,
        ], $this->authHeaders($customer['token']))
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'PAYMENT_GATE_BLOCKED');

        // Provider can NEVER confirm completion
        $this->postJson("/api/v1/requests/{$reqId}/deliveries/confirm-complete", [
            'deliveryId' => $v1Id,
        ], $this->authHeaders($provider['token']))
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'FORBIDDEN');

        // 5. Revision cycle: customer requests revision -> provider resumes execution -> submits v2
        $this->postJson("/api/v1/requests/{$reqId}/deliveries/request-revision", [
            'deliveryId' => $v1Id,
            'reason' => 'Please adjust the header spacing and add Arabic typography specs.',
        ], $this->authHeaders($customer['token']))
            ->assertOk()
            ->assertJsonPath('data.status', 'revision_requested');

        $this->postJson("/api/v1/requests/{$reqId}/transition", [
            'action' => 'start_execution',
        ], $this->authHeaders($provider['token']))
            ->assertOk()
            ->assertJsonPath('data.status', 'in_progress');

        $v2Res = $this->postJson("/api/v1/requests/{$reqId}/deliveries", [
            'deliveryMode' => 'external_links',
            'summary' => 'Version 2 updated with requested Arabic typography and spacing adjustments.',
            'externalLinks' => [
                ['label' => 'Updated v2 Deliverable', 'url' => 'https://example.com/dalilak-v2-final'],
            ],
        ], $this->authHeaders($provider['token']))
            ->assertStatus(201);
        $v2Id = (string) $v2Res->json('data.deliveriesData.currentDeliveryId');
        $this->assertNotSame($v1Id, $v2Id);

        // Stale v1 deliveryId rejected
        $this->postJson("/api/v1/requests/{$reqId}/deliveries/confirm-complete", [
            'deliveryId' => $v1Id,
        ], $this->authHeaders($customer['token']))
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'STALE_VERSION');

        // 6. Pay & confirm remaining 1000 SAR settlement so full payment gate passes
        $this->uploadAndConfirmReceipt($reqId, $customer['token'], $provider['token'], 1000, 'SETTLE-'.Str::upper(Str::random(6)));

        // Active dispute hold blocks completion (`T-DEL-01`)
        $this->ownerExec(
            'UPDATE public.service_requests SET has_active_dispute = true WHERE id = ?::uuid',
            [$reqId],
        );
        $this->postJson("/api/v1/requests/{$reqId}/deliveries/confirm-complete", [
            'deliveryId' => $v2Id,
        ], $this->authHeaders($customer['token']))
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'DISPUTE_HOLD_ACTIVE');

        // Release dispute hold -> customer confirms delivery and completes order atomically!
        $this->ownerExec(
            'UPDATE public.service_requests SET has_active_dispute = false WHERE id = ?::uuid',
            [$reqId],
        );

        $this->postJson("/api/v1/requests/{$reqId}/deliveries/confirm-complete", [
            'deliveryId' => $v2Id,
        ], $this->authHeaders($customer['token']))
            ->assertOk()
            ->assertJsonPath('data.status', 'completed');

        // Post-commit OrderChatClosed event emitted & DB messages purged!
        Event::assertDispatched(
            OrderChatClosed::class,
            fn (OrderChatClosed $ev): bool => $ev->requestId === $reqId && $ev->status === 'completed' && $ev->purged === true,
        );

        $remainingMessages = (int) $this->ownerScalar(
            'SELECT count(*)::integer FROM public.request_messages WHERE request_id = ?::uuid',
            [$reqId],
        );
        $this->assertSame(0, $remainingMessages);
    }

    public function test_r06_stage_deadlines_bilateral_extensions_and_dispute_freeze(): void
    {
        $fixture = $this->createOrderReadyForExecution(1000, 1000, 'upfront_full');
        $reqId = $fixture['requestId'];
        $customer = $fixture['customer'];
        $provider = $fixture['provider'];
        $outsider = $this->registerVerifiedMember('r06_ddl_outsider', 'ar');

        // 1. Authoritative UTC deadline snapshot (`T-DDL-01`)
        $snapRes = $this->getJson("/api/v1/requests/{$reqId}/deadlines", $this->authHeaders($provider['token']))
            ->assertOk();
        $snap = $snapRes->json('data');
        $this->assertSame('service_execution', $snap['currentStageType']);
        $this->assertNotEmpty($snap['stageDeadlineAt']);
        $this->assertNotEmpty($snap['serverNowIso']);
        $originalDeadline = strtotime((string) $snap['stageDeadlineAt']);
        $this->assertNotFalse($originalDeadline);

        // Outsider blocked from reading deadlines
        $this->getJson("/api/v1/requests/{$reqId}/deadlines", $this->authHeaders($outsider['token']))
            ->assertStatus(403);

        // 2. Provider requests +24h extension (`T-DDL-01`)
        $extRes = $this->postJson("/api/v1/requests/{$reqId}/deadlines/extensions", [
            'extensionHours' => 24,
            'reason' => 'Additional verification testing requested before final handoff.',
        ], $this->authHeaders($provider['token']))
            ->assertStatus(201);

        $extensions = $extRes->json('data.snapshot.extensions');
        $this->assertCount(1, $extensions);
        $extId = (string) $extensions[0]['id'];
        $this->assertSame('pending_approval', $extensions[0]['status']);

        // Self-approval is unconditionally blocked!
        $this->postJson("/api/v1/requests/{$reqId}/deadlines/extensions/{$extId}/respond", [
            'decision' => 'approved',
            'reviewNote' => 'Trying to self-approve.',
        ], $this->authHeaders($provider['token']))
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'SELF_APPROVAL_FORBIDDEN');

        // Wrong role for `service_execution` stage (customer cannot request execution extension -> 403)
        $this->postJson("/api/v1/requests/{$reqId}/deadlines/extensions", [
            'extensionHours' => 12,
            'reason' => 'Customer cannot extend provider execution stage directly.',
        ], $this->authHeaders($customer['token']))
            ->assertStatus(403);

        // Concurrent second pending extension by eligible provider blocked (`409 PENDING_EXTENSION_EXISTS`)
        $this->postJson("/api/v1/requests/{$reqId}/deadlines/extensions", [
            'extensionHours' => 12,
            'reason' => 'Duplicate pending extension request while first awaits approval.',
        ], $this->authHeaders($provider['token']))
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'PENDING_EXTENSION_EXISTS');

        // Counterparty (customer) approves via extensionId-direct BFF endpoint -> deadline advances by 24h!
        $approveRes = $this->postJson("/api/v1/deadlines/extensions/{$extId}/respond", [
            'decision' => 'approved',
            'reviewNote' => 'Approved for thorough quality review.',
        ], $this->authHeaders($customer['token']))
            ->assertOk();

        $approvedSnap = $approveRes->json('data.snapshot');
        $this->assertSame(1, (int) $approvedSnap['deadlineExtensionsUsed']);
        $extendedDeadline = strtotime((string) $approvedSnap['stageDeadlineAt']);
        $this->assertGreaterThanOrEqual($originalDeadline + (23 * 3600), $extendedDeadline);

        // Provider proposes second extension; customer rejects it -> deadline unchanged
        $ext2Res = $this->postJson("/api/v1/requests/{$reqId}/deadlines/extensions", [
            'extensionHours' => 12,
            'reason' => 'Requesting extra time for optional polish.',
        ], $this->authHeaders($provider['token']))
            ->assertStatus(201);
        $ext2Id = (string) $ext2Res->json('data.snapshot.extensions.0.id');

        $rejectRes = $this->postJson("/api/v1/requests/{$reqId}/deadlines/extensions/{$ext2Id}/respond", [
            'decision' => 'rejected',
            'reviewNote' => 'Original extended timeline is sufficient.',
        ], $this->authHeaders($customer['token']))
            ->assertOk();
        $this->assertSame('rejected', $rejectRes->json('data.decision'));
        $this->assertSame($extendedDeadline, strtotime((string) $rejectRes->json('data.snapshot.stageDeadlineAt')));

        // 3. T-DDL-02: Active dispute hold freezes deadline extensions!
        $this->ownerExec(
            'UPDATE public.service_requests SET has_active_dispute = true WHERE id = ?::uuid',
            [$reqId],
        );
        $this->postJson("/api/v1/requests/{$reqId}/deadlines/extensions", [
            'extensionHours' => 12,
            'reason' => 'Attempting extension while active dispute holds the order.',
        ], $this->authHeaders($provider['token']))
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'ACTIVE_DISPUTE_HOLD');
    }

    public function test_r06_ephemeral_chat_privacy_pagination_idempotency_purge_and_reverb_auth(): void
    {
        Event::fake([OrderMessageSent::class, OrderChatReadUpdated::class, OrderChatClosed::class]);

        $fixture = $this->createPendingOrderFixture();
        $reqId = $fixture['requestId'];
        $customer = $fixture['customer'];
        $provider = $fixture['provider'];
        $outsider = $this->registerVerifiedMember('r06_chat_outsider', 'ar');
        $adminToken = $this->loginFixtureUser(
            R05SyntheticFixtureSeeder::USERS['super_admin']['email'],
            R05SyntheticFixtureSeeder::PASSWORD,
        );

        // 1. T-SEC-21 & T-RT-02: ZERO ADMIN ACCESS & ZERO OUTSIDER ACCESS to order chat & broadcasting auth
        foreach ([$adminToken, $outsider['token']] as $unauthorizedToken) {
            $this->getJson("/api/v1/requests/{$reqId}/chat/messages", $this->authHeaders($unauthorizedToken))
                ->assertStatus(403)
                ->assertJsonPath('error.code', 'FORBIDDEN');

            $this->postJson("/api/v1/requests/{$reqId}/chat/messages", [
                'body' => 'Unauthorized snooping attempt',
                'clientMessageId' => (string) Str::uuid(),
            ], $this->authHeaders($unauthorizedToken))
                ->assertStatus(403);

            $this->postJson("/api/v1/requests/{$reqId}/chat/read", [], $this->authHeaders($unauthorizedToken))
                ->assertStatus(403);

            $this->postJson('/api/v1/broadcasting/auth', [
                'socket_id' => '12345.67890',
                'channel_name' => "private-order-chat.{$reqId}",
            ], $this->authHeaders($unauthorizedToken))
                ->assertStatus(403)
                ->assertJsonPath('error.code', 'FORBIDDEN');
        }

        // Admin request detail returns chat_data: null (never leaks messages!)
        $adminDetail = $this->getJson("/api/v1/requests/{$reqId}", $this->authHeaders($adminToken))
            ->assertOk();
        $this->assertNull($adminDetail->json('data.request.chat_data'));

        // 2. T-RT-01: Valid 2-party private Reverb channel auth + own notification channel auth
        $authCust = $this->postJson('/api/v1/broadcasting/auth', [
            'socket_id' => '12345.67890',
            'channel_name' => "private-order-chat.{$reqId}",
        ], $this->authHeaders($customer['token']))
            ->assertOk();
        $this->assertStringContainsString(':', (string) $authCust->json('auth'));

        $this->postJson('/api/v1/broadcasting/auth', [
            'socket_id' => '98765.43210',
            'channel_name' => "private-order-chat.{$reqId}",
        ], $this->authHeaders($provider['token']))
            ->assertOk();

        // Own notification channel allowed; cross-user notification channel denied (403)
        $this->postJson('/api/v1/broadcasting/auth', [
            'socket_id' => '12345.67890',
            'channel_name' => "private-user-notifications.{$customer['userId']}",
        ], $this->authHeaders($customer['token']))
            ->assertOk();
        $this->postJson('/api/v1/broadcasting/auth', [
            'socket_id' => '12345.67890',
            'channel_name' => "private-user-notifications.{$provider['userId']}",
        ], $this->authHeaders($customer['token']))
            ->assertStatus(403);

        // 3. T-CHT-01: Immediate pending chat, idempotent send, keyset pagination, unread counts & read receipts
        $clientMsgId = (string) Str::uuid();
        $msg1Res = $this->postJson("/api/v1/requests/{$reqId}/chat/messages", [
            'body' => 'مرحبا، هل يمكن البدء هذا الأسبوع؟',
            'clientMessageId' => $clientMsgId,
        ], $this->authHeaders($customer['token']))
            ->assertStatus(201);
        $msg1Id = (string) $msg1Res->json('data.message.id');
        $this->assertFalse((bool) $msg1Res->json('data.deduplicated'));

        // Exact retry with same clientMessageId -> deduplicated (200), same ID, no duplicate row!
        $retryRes = $this->postJson("/api/v1/requests/{$reqId}/chat/messages", [
            'body' => 'مرحبا، هل يمكن البدء هذا الأسبوع؟',
            'clientMessageId' => $clientMsgId,
        ], $this->authHeaders($customer['token']))
            ->assertOk();
        $this->assertSame($msg1Id, (string) $retryRes->json('data.message.id'));
        $this->assertTrue((bool) $retryRes->json('data.deduplicated'));

        Event::assertDispatchedTimes(OrderMessageSent::class, 1);

        // Send 3 more messages for keyset pagination verification
        $this->postJson("/api/v1/requests/{$reqId}/chat/messages", [
            'body' => 'Message #2 from customer',
            'clientMessageId' => (string) Str::uuid(),
        ], $this->authHeaders($customer['token']))->assertStatus(201);

        $this->postJson("/api/v1/requests/{$reqId}/chat/messages", [
            'body' => 'Message #3 reply from provider',
            'clientMessageId' => (string) Str::uuid(),
        ], $this->authHeaders($provider['token']))->assertStatus(201);

        $msg4Res = $this->postJson("/api/v1/requests/{$reqId}/chat/messages", [
            'body' => 'Message #4 latest from customer',
            'clientMessageId' => (string) Str::uuid(),
        ], $this->authHeaders($customer['token']))->assertStatus(201);
        $msg4Id = (string) $msg4Res->json('data.message.id');

        // Keyset page 1 (limit=2) -> latest 2 messages + hasMore=true
        $page1 = $this->getJson("/api/v1/requests/{$reqId}/chat/messages?limit=2", $this->authHeaders($provider['token']))
            ->assertOk();
        $this->assertSame(4, (int) $page1->json('data.totalCount'));
        $this->assertTrue((bool) $page1->json('data.hasMore'));
        $this->assertCount(2, $page1->json('data.messages'));
        $cursor = $page1->json('data.oldestCursor');

        // Keyset page 2 -> older 2 messages + hasMore=false
        $page2 = $this->getJson(
            "/api/v1/requests/{$reqId}/chat/messages?limit=2&beforeCreatedAt=".urlencode((string) $cursor['createdAt']).'&beforeId='.urlencode((string) $cursor['id']),
            $this->authHeaders($provider['token']),
        )->assertOk();
        $this->assertFalse((bool) $page2->json('data.hasMore'));
        $this->assertCount(2, $page2->json('data.messages'));
        $this->assertSame($msg1Id, (string) $page2->json('data.messages.0.id'));

        // Batch unread counts for provider shows 1 unread customer message (msg #4 sent after provider's msg #3 reply!) -> mark read -> drops to 0
        $unreadBefore = $this->postJson('/api/v1/chat/unread-counts', ['requestIds' => [$reqId]], $this->authHeaders($provider['token']))
            ->assertOk();
        $this->assertSame(1, (int) $unreadBefore->json("data.counts.{$reqId}"));

        $this->postJson("/api/v1/requests/{$reqId}/chat/read", [
            'lastReadMessageId' => $msg4Id,
        ], $this->authHeaders($provider['token']))
            ->assertOk()
            ->assertJsonPath('data.closed', false);
        Event::assertDispatched(OrderChatReadUpdated::class);

        $unreadAfter = $this->postJson('/api/v1/chat/unread-counts', ['requestIds' => [$reqId]], $this->authHeaders($provider['token']))
            ->assertOk();
        $this->assertSame(0, (int) $unreadAfter->json("data.counts.{$reqId}"));

        // 4. T-CHT-02 & T-RT-02: Terminal cancel WITHOUT hold purges DB rows & denies Reverb channel auth!
        $this->postJson("/api/v1/requests/{$reqId}/transition", ['action' => 'cancel'], $this->authHeaders($customer['token']))
            ->assertOk();

        $this->assertSame(
            0,
            (int) $this->ownerScalar(
                'SELECT count(*)::integer FROM public.request_messages WHERE request_id = ?::uuid',
                [$reqId],
            ),
        );
        Event::assertDispatched(
            OrderChatClosed::class,
            fn (OrderChatClosed $ev): bool => $ev->requestId === $reqId && $ev->status === 'cancelled' && $ev->purged === true,
        );

        // Closed order rejects sending & broadcasting auth (`T-RT-02`)
        $this->postJson("/api/v1/requests/{$reqId}/chat/messages", [
            'body' => 'Cannot message closed order',
            'clientMessageId' => (string) Str::uuid(),
        ], $this->authHeaders($customer['token']))
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'ORDER_CHAT_CLOSED');

        $this->postJson('/api/v1/broadcasting/auth', [
            'socket_id' => '12345.67890',
            'channel_name' => "private-order-chat.{$reqId}",
        ], $this->authHeaders($customer['token']))
            ->assertStatus(403);

        // 5. Evidence preservation hold preserves chat evidence on terminal close (`055`/`057`/`060`)
        $holdFixture = $this->createPendingOrderFixture();
        $holdReqId = $holdFixture['requestId'];
        $this->postJson("/api/v1/requests/{$holdReqId}/chat/messages", [
            'body' => 'Evidence message that must survive dispute preservation hold.',
            'clientMessageId' => (string) Str::uuid(),
        ], $this->authHeaders($holdFixture['customer']['token']))->assertStatus(201);

        $this->ownerExec(
            'UPDATE public.service_requests SET evidence_preservation_hold = true WHERE id = ?::uuid',
            [$holdReqId],
        );

        $this->postJson("/api/v1/requests/{$holdReqId}/transition", ['action' => 'cancel'], $this->authHeaders($holdFixture['customer']['token']))
            ->assertOk();

        $preservedCount = (int) $this->ownerScalar(
            'SELECT count(*)::integer FROM public.request_messages WHERE request_id = ?::uuid',
            [$holdReqId],
        );
        $this->assertSame(1, $preservedCount);
    }

    public function test_r06_verified_reviews_notifications_and_dashboards(): void
    {
        $fixture = $this->createOrderReadyForExecution(1000, 1000, 'upfront_full', 'en', 'ar');
        $reqId = $fixture['requestId'];
        $customer = $fixture['customer'];
        $provider = $fixture['provider'];
        $outsider = $this->registerVerifiedMember('r06_rev_outsider', 'ar');

        // 1. T-REV-01: Incomplete order & self-review strictly blocked
        $this->postJson('/api/v1/reviews', [
            'provider_id' => $provider['providerId'],
            'service_request_id' => $reqId,
            'rating' => 5,
            'comment' => 'Trying to review before completion should fail.',
        ], $this->authHeaders($customer['token']))
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'ELIGIBILITY_FAILED');

        $this->postJson('/api/v1/reviews', [
            'provider_id' => $provider['providerId'],
            'service_request_id' => $reqId,
            'rating' => 5,
            'comment' => 'Self review attempt must be blocked.',
        ], $this->authHeaders($provider['token']))
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'SELF_REVIEW');

        // Favorite the provider so customer dashboard verifies live favorites count
        $this->putJson("/api/v1/favorites/providers/{$provider['providerId']}", [], $this->authHeaders($customer['token']))
            ->assertOk();

        // Deliver & complete the order (generates EN notification for customer + AR notification for provider!)
        $delRes = $this->postJson("/api/v1/requests/{$reqId}/deliveries", [
            'deliveryMode' => 'in_person_proof',
            'summary' => 'Final work delivered in full and verified on site.',
            'completionProofNote' => 'Completed on site and confirmed with customer.',
        ], $this->authHeaders($provider['token']))
            ->assertStatus(201);
        $deliveryId = (string) $delRes->json('data.deliveriesData.currentDeliveryId');

        $this->postJson("/api/v1/requests/{$reqId}/deliveries/confirm-complete", [
            'deliveryId' => $deliveryId,
        ], $this->authHeaders($customer['token']))
            ->assertOk();

        // Now customer submits verified review -> 201!
        $revRes = $this->postJson('/api/v1/reviews', [
            'provider_id' => $provider['providerId'],
            'service_request_id' => $reqId,
            'rating' => 5,
            'comment' => 'Excellent craftsmanship, punctual communication, and clean delivery.',
        ], $this->authHeaders($customer['token']))
            ->assertStatus(201);
        $reviewId = (string) $revRes->json('data.review.id');
        $this->assertSame(5, (int) $revRes->json('data.review.rating'));

        // Duplicate review on same completed request blocked (409)
        $this->postJson('/api/v1/reviews', [
            'provider_id' => $provider['providerId'],
            'service_request_id' => $reqId,
            'rating' => 4,
            'comment' => 'Duplicate review attempt must be blocked.',
        ], $this->authHeaders($customer['token']))
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'DUPLICATE_REVIEW');

        // Public provider detail reflects updated rating immediately (cache invalidated)
        $publicProv = $this->getJson("/api/v1/public/providers/{$provider['slug']}")
            ->assertOk();
        $this->assertSame(1, (int) $publicProv->json('data.provider.reviewCount'));
        $this->assertEquals(5.0, (float) $publicProv->json('data.provider.rating'));

        // Update own review -> rating updates to 4; outsider blocked (403)
        $this->patchJson("/api/v1/reviews/{$reviewId}", ['rating' => 1, 'comment' => 'Hijack attempt'], $this->authHeaders($outsider['token']))
            ->assertStatus(403);

        $this->patchJson("/api/v1/reviews/{$reviewId}", [
            'rating' => 4,
            'comment' => 'Updated review: great overall experience with minor tweaks.',
        ], $this->authHeaders($customer['token']))
            ->assertOk()
            ->assertJsonPath('data.review.rating', 4);

        // 2. T-DSH-01: Customer & Provider Live Dashboards Aggregation
        $custDash = $this->getJson('/api/v1/customer/dashboard?locale=en', $this->authHeaders($customer['token']))
            ->assertOk();
        $this->assertSame(1, (int) $custDash->json('data.stats.totalRequests'));
        $this->assertSame(1, (int) $custDash->json('data.stats.completedRequests'));
        $this->assertSame(1, (int) $custDash->json('data.favoriteProvidersCount'));
        $this->assertGreaterThanOrEqual(1, (int) $custDash->json('data.unreadNotificationsCount'));

        $provDash = $this->getJson('/api/v1/provider/dashboard?locale=ar', $this->authHeaders($provider['token']))
            ->assertOk();
        $this->assertTrue((bool) $provDash->json('data.hasProviderProfile'));
        $this->assertSame(1, (int) $provDash->json('data.stats.completedRequestsCount'));
        $this->assertSame(1, (int) $provDash->json('data.performance.reviewCount'));
        $this->assertEquals(4.0, (float) $provDash->json('data.performance.rating'));
        $this->assertGreaterThanOrEqual(1, (int) $provDash->json('data.unreadNotificationsCount'));

        // Outsider dashboard has zero leakage from customer/provider
        $outDash = $this->getJson('/api/v1/customer/dashboard', $this->authHeaders($outsider['token']))
            ->assertOk();
        $this->assertSame(0, (int) $outDash->json('data.stats.totalRequests'));
        $this->assertSame(0, (int) $outDash->json('data.favoriteProvidersCount'));

        // 3. T-NTF-01: Recipient-scoped bilingual notifications + cross-user isolation + mark-read / mark-all-read
        $custNotifs = $this->getJson('/api/v1/notifications', $this->authHeaders($customer['token']))
            ->assertOk();
        $custList = $custNotifs->json('data.notifications');
        $this->assertNotEmpty($custList);
        $firstCustNotifId = (string) $custList[0]['id'];
        $unreadBefore = (int) $custNotifs->json('data.unreadCount');
        $this->assertGreaterThanOrEqual(1, $unreadBefore);

        // Verify EN customer received English delivery notification & AR provider received Arabic review notification
        $hasEnglishDelivered = collect($custList)->contains(
            fn (array $n): bool => ($n['type'] ?? '') === 'request_delivered' && preg_match('/[A-Za-z]/', (string) ($n['title'] ?? '')) === 1,
        );
        $this->assertTrue($hasEnglishDelivered, 'Customer with preferred_locale=en should receive English delivery notification.');

        $provNotifs = $this->getJson('/api/v1/notifications', $this->authHeaders($provider['token']))
            ->assertOk();
        $hasArabicReview = collect($provNotifs->json('data.notifications'))->contains(
            fn (array $n): bool => ($n['type'] ?? '') === 'review_received' && preg_match('/\p{Arabic}/u', (string) ($n['title'] ?? '')) === 1,
        );
        $this->assertTrue($hasArabicReview, 'Provider with preferred_locale=ar should receive Arabic review notification.');

        // Cross-user mark-read blocked (404 via RLS)
        $this->postJson("/api/v1/notifications/{$firstCustNotifId}/read", [], $this->authHeaders($outsider['token']))
            ->assertStatus(404);

        // Owner marks single notification read
        $this->postJson("/api/v1/notifications/{$firstCustNotifId}/read", [], $this->authHeaders($customer['token']))
            ->assertOk()
            ->assertJsonPath('data.notification.is_read', true);

        // Owner marks all read -> unreadCount = 0
        $this->postJson('/api/v1/notifications/read-all', [], $this->authHeaders($customer['token']))
            ->assertOk()
            ->assertJsonPath('data.unreadCount', 0);

        // 4. Delete own review -> public rating resets cleanly
        $this->deleteJson("/api/v1/reviews/{$reviewId}", [], $this->authHeaders($customer['token']))
            ->assertOk();
        $publicAfterDel = $this->getJson("/api/v1/public/providers/{$provider['slug']}")
            ->assertOk();
        $this->assertSame(0, (int) $publicAfterDel->json('data.provider.reviewCount'));
    }

    /**
     * @return array{requestId: string, customer: array<string, string>, provider: array<string, string>}
     */
    private function createPendingOrderFixture(string $customerLocale = 'ar', string $providerLocale = 'ar'): array
    {
        $customer = $this->registerVerifiedMember('r06_cust', $customerLocale);
        $provider = $this->createPublishedProviderWithService('r06_prov', $providerLocale);

        $createRes = $this->postJson('/api/v1/requests', [
            'serviceId' => $provider['serviceId'],
            'providerId' => $provider['providerId'],
            'description' => 'Synthetic R06 order fixture requesting professional digital delivery.',
            'deliveryType' => 'remote',
            'location' => null,
        ], $this->authHeaders($customer['token']))
            ->assertStatus(201);

        $reqId = (string) $createRes->json('data.id');
        $this->createdRequestIds[] = $reqId;

        return [
            'requestId' => $reqId,
            'customer' => $customer,
            'provider' => $provider,
        ];
    }

    /**
     * @return array{requestId: string, customer: array<string, string>, provider: array<string, string>}
     */
    private function createOrderReadyForExecution(
        int $agreedAmount,
        int $upfrontAmount,
        string $timing,
        string $customerLocale = 'ar',
        string $providerLocale = 'ar',
    ): array {
        $fixture = $this->createPendingOrderFixture($customerLocale, $providerLocale);
        $reqId = $fixture['requestId'];
        $customer = $fixture['customer'];
        $provider = $fixture['provider'];

        $this->postJson("/api/v1/requests/{$reqId}/transition", ['action' => 'accept'], $this->authHeaders($provider['token']))
            ->assertOk();

        $proposeRes = $this->postJson("/api/v1/requests/{$reqId}/payments/agreement/propose", [
            'paymentTiming' => $timing,
            'agreedAmount' => $agreedAmount,
            'agreedCurrency' => 'SAR',
            'upfrontRequiredAmount' => $upfrontAmount,
            'executionDurationHours' => 48,
            'isFree' => false,
            'paymentTermsNote' => 'Synthetic R06 financial terms agreed for isolated testing.',
        ], $this->authHeaders($provider['token']))
            ->assertOk();
        $version = (int) ($proposeRes->json('data.terms.agreementVersion') ?? 1);

        $this->postJson("/api/v1/requests/{$reqId}/payments/agreement/approve", [
            'expectedVersion' => $version,
        ], $this->authHeaders($customer['token']))
            ->assertOk();

        $this->uploadAndConfirmReceipt($reqId, $customer['token'], $provider['token'], $upfrontAmount, 'UPFRONT-'.Str::upper(Str::random(6)));

        $this->postJson("/api/v1/requests/{$reqId}/transition", ['action' => 'start_execution'], $this->authHeaders($provider['token']))
            ->assertOk()
            ->assertJsonPath('data.status', 'in_progress');

        return $fixture;
    }

    private function uploadAndConfirmReceipt(
        string $requestId,
        string $customerToken,
        string $providerToken,
        int $amount,
        string $reference,
    ): void {
        $png = UploadedFile::fake()->createWithContent('receipt.png', $this->tinyValidPngBytes());
        $uploadRes = $this->post("/api/v1/requests/{$requestId}/payments/receipts", [
            'transferredAmount' => (string) $amount,
            'currencyCode' => 'SAR',
            'transferChannelName' => 'بنك الكريمي',
            'transferDate' => '2026-12-19',
            'senderName' => 'عميل اختبار R06',
            'transferReference' => $reference,
            'receiptFile' => $png,
        ], $this->multipartHeaders($customerToken))
            ->assertStatus(201);

        $receiptId = (string) $uploadRes->json('data.receipt.id');

        $this->postJson("/api/v1/requests/{$requestId}/payments/receipts/{$receiptId}/review", [
            'decision' => 'confirmed',
            'providerReviewNote' => 'Verified transfer reference in isolated R06 test.',
        ], $this->authHeaders($providerToken))
            ->assertOk();
    }

    /**
     * @return array{userId: string, email: string, token: string}
     */
    private function registerVerifiedMember(string $prefix, string $preferredLocale = 'ar'): array
    {
        $suffix = Str::lower(Str::random(8));
        $email = "r06-{$prefix}-{$suffix}@example.invalid";
        $password = 'DalilakR06Pass123!';
        $ip = '198.51.100.'.random_int(10, 240);

        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/register', [
                'fullName' => "مستخدم اختبار R06 {$prefix}",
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

        $this->patchJson('/api/v1/me/profile', [
            'fullName' => "مستخدم اختبار R06 {$prefix}",
            'bio' => 'عضو موثق لاختبارات المرحلة السادسة',
            'city' => 'صنعاء',
            'area' => 'حدة',
            'phone' => '+967771234567',
            'contactEmail' => $email,
            'isPhoneVisible' => true,
            'isEmailVisible' => true,
            'preferredLocale' => $preferredLocale,
        ], $this->authHeaders($token))->assertOk();

        return ['userId' => $userId, 'email' => $email, 'token' => $token];
    }

    /**
     * Onboards, KYC-approves, and publishes a provider + remote service strictly via real R02/R04 APIs.
     *
     * @return array{userId: string, email: string, token: string, providerId: string, slug: string, serviceId: string}
     */
    private function createPublishedProviderWithService(string $prefix, string $preferredLocale = 'ar'): array
    {
        $member = $this->registerVerifiedMember($prefix, $preferredLocale);
        $token = $member['token'];
        $techCategoryId = (string) DB::connection('pgsql')->table('categories')->where('slug', 'technical-services')->value('id');
        $this->assertNotEmpty($techCategoryId);

        $profRes = $this->putJson('/api/v1/provider/profile', [
            'displayName' => 'مهندس اختبار R06 '.Str::random(4),
            'headlineAr' => 'مطور برمجيات معتمد',
            'headlineEn' => 'Certified Software Developer',
            'bioAr' => 'خبرة عملية واسعة في تطوير المواقع والأنظمة الحديثة وتقديم الاستشارات التقنية.',
            'bioEn' => 'Experienced software engineer building modern web platforms remotely.',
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
        $slug = (string) $profRes->json('data.provider.slug');

        $this->postJson('/api/v1/provider/terms/accept', ['termsVersion' => '2026-12-v1'], $this->authHeaders($token))->assertOk();

        $this->post('/api/v1/provider/qualifications', [
            'title' => 'بكالوريوس هندسة برمجيات',
            'institutionName' => 'جامعة صنعاء',
            'credentialType' => 'academic_degree',
            'issueYear' => 2021,
        ], $this->multipartHeaders($token))->assertStatus(201);

        $this->putJson('/api/v1/provider/payment-methods', [
            'methodType' => 'kuraimi',
            'providerName' => 'بنك الكريمي للتمويل الأصغر',
            'beneficiaryName' => 'مقدم خدمة اختبار R06',
            'accountIdentifier' => '3001234567',
            'accountLabel' => 'حساب الكريمي الرئيسي',
            'currencyCode' => 'SAR',
            'isActive' => true,
        ], $this->authHeaders($token))->assertOk();

        $kycSub = $this->post('/api/v1/provider/identity', [
            'documentType' => 'passport',
            'consentAccepted' => 'true',
            'passportPhotoPage' => UploadedFile::fake()->createWithContent('passport.png', $this->buildLargeValidPngBytes()),
        ], $this->multipartHeaders($token))->assertStatus(201);
        $submissionId = (string) $kycSub->json('data.submissionId');

        $kycAdminToken = $this->loginFixtureUser(
            R04SyntheticFixtureSeeder::USERS['kyc_reviewer_1']['email'],
            R04SyntheticFixtureSeeder::PASSWORD,
        );
        $this->postJson("/api/v1/admin/identity/submissions/{$submissionId}/decision", [
            'decision' => 'approved',
            'expectedVersion' => 1,
            'internalNotes' => 'R06 synthetic KYC verification approved.',
        ], $this->authHeaders($kycAdminToken))->assertOk();

        $this->postJson('/api/v1/provider/profile/publish', [], $this->authHeaders($token))->assertOk();

        $svcRes = $this->post('/api/v1/provider/services', [
            'categoryId' => $techCategoryId,
            'titleAr' => 'تطوير متجر إلكتروني متكامل عن بعد',
            'titleEn' => 'Remote E-Commerce Storefront Build',
            'descriptionAr' => 'خدمة تطوير متجر إلكتروني متكامل مع كامل التسليمات والاختبارات الأمنية.',
            'pricingModel' => 'fixed',
            'priceAmount' => 2000,
            'currencyCode' => 'SAR',
            'deliveryType' => 'remote',
            'status' => 'published',
        ], $this->multipartHeaders($token))->assertStatus(201);

        return [
            ...$member,
            'providerId' => $providerId,
            'slug' => $slug,
            'serviceId' => (string) $svcRes->json('data.service.id'),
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

    /**
     * @return array<string, string>
     */
    private function multipartHeaders(string $token): array
    {
        return [
            'Authorization' => 'Bearer '.$token,
            'Accept' => 'application/json',
            'Content-Type' => 'multipart/form-data',
        ];
    }

    /**
     * Isolated test-only PDO helper for `dalilak_test` to simulate R07 dispute/evidence hold flags
     * and assert post-purge DB row counts. NEVER used in application runtime code.
     *
     * @param  array<int, mixed>  $params
     */
    private function ownerExec(string $sql, array $params = []): void
    {
        $stmt = $this->getTestOwnerPdo()->prepare($sql);
        $stmt->execute($params);
    }

    /**
     * @param  array<int, mixed>  $params
     */
    private function ownerScalar(string $sql, array $params = []): mixed
    {
        $stmt = $this->getTestOwnerPdo()->prepare($sql);
        $stmt->execute($params);

        return $stmt->fetchColumn();
    }

    private function getTestOwnerPdo(): PDO
    {
        if ($this->ownerPdo !== null) {
            return $this->ownerPdo;
        }

        $secretsPath = dirname(base_path()).DIRECTORY_SEPARATOR.'.recovery-local'.DIRECTORY_SEPARATOR.'local-db-secrets.json';
        if (! is_file($secretsPath)) {
            throw new RuntimeException('Local test DB secrets file not found.');
        }

        $secrets = json_decode((string) file_get_contents($secretsPath), true, 512, JSON_THROW_ON_ERROR);
        $ownerPass = (string) ($secrets['dalilak_owner'] ?? $secrets['ownerPassword'] ?? '');
        if ($ownerPass === '') {
            throw new RuntimeException('Missing dalilak_owner test secret.');
        }

        $host = (string) config('database.connections.pgsql.host', '127.0.0.1');
        $port = (string) config('database.connections.pgsql.port', '5432');
        $db = (string) config('database.connections.pgsql.database', 'dalilak_test');
        if ($db !== 'dalilak_test') {
            throw new RuntimeException("Refusing test-only owner connection on non-test DB [{$db}].");
        }

        $this->ownerPdo = new PDO(
            "pgsql:host={$host};port={$port};dbname={$db}",
            'dalilak_owner',
            $ownerPass,
            [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION],
        );

        return $this->ownerPdo;
    }

    private function tinyValidPngBytes(): string
    {
        return (string) base64_decode(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
            true,
        );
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

    private function tinyValidDocxBytes(): string
    {
        $tmp = tempnam(sys_get_temp_dir(), 'dlk_test_docx_');
        $zip = new ZipArchive;
        $zip->open($tmp, ZipArchive::CREATE | ZipArchive::OVERWRITE);
        $zip->addFromString('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>');
        $zip->addFromString('word/document.xml', '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Dalilak R06 Deliverable</w:t></w:r></w:p></w:body></w:document>');
        $zip->close();
        $bytes = (string) file_get_contents($tmp);
        @unlink($tmp);

        return $bytes;
    }
}
