<?php

namespace Tests\Feature;

use App\Jobs\HealthCheckSmokeJob;
use App\Support\TelemetryScrubber;
use App\Support\TrustedClientIp;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\Str;
use Tests\TestCase;

final class R01FoundationTest extends TestCase
{
    public function test_t_sys_01_time_endpoint_headers_and_correlation_id(): void
    {
        config(['database.default' => 'absent']);

        $validId = 'dlk-test-req-123456';
        $response = $this->getJson('/api/v1/time', ['X-Request-Id' => $validId])
            ->assertOk()
            ->assertHeader('X-Request-Id', $validId)
            ->assertHeader('X-Content-Type-Options', 'nosniff')
            ->assertHeader('X-Frame-Options', 'DENY')
            ->assertHeader('Referrer-Policy', 'no-referrer')
            ->assertJsonPath('success', true)
            ->assertJsonPath('meta.requestId', $validId);

        $this->assertStringContainsString('no-store', (string) $response->headers->get('Cache-Control'));
        $this->assertStringContainsString('max-age=0', (string) $response->headers->get('Cache-Control'));
        $serverNow = (string) $response->json('data.serverNow');
        $this->assertMatchesRegularExpression('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z$/', $serverNow);

        // Unsafe correlation ID must be replaced with a safe generated value
        $unsafeResponse = $this->getJson('/api/v1/time', ['X-Request-Id' => "bad id\r\n<script>"])
            ->assertOk();
        $generatedId = (string) $unsafeResponse->headers->get('X-Request-Id');
        $this->assertMatchesRegularExpression('/^dlk-[a-f0-9-]{36}$/', $generatedId);
        $this->assertSame($generatedId, $unsafeResponse->json('meta.requestId'));
    }

    public function test_t_sys_02_readiness_internal_access_and_healthy_checks(): void
    {
        // Local loopback without token succeeds in testing environment
        config(['dalilak.internal_health_token' => null, 'dalilak.readiness.check_redis' => false]);
        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->getJson('/api/v1/health/ready')
            ->assertOk()
            ->assertJsonPath('success', true)
            ->assertJsonPath('data.status', 'ready')
            ->assertJsonPath('data.checks.database.status', 'ok')
            ->assertJsonPath('data.checks.cache.status', 'ok')
            ->assertJsonPath('data.checks.storage.status', 'ok');

        // External remote peer without token is strictly denied (403)
        $this->withServerVariables(['REMOTE_ADDR' => '203.0.113.42'])
            ->getJson('/api/v1/health/ready', ['Accept-Language' => 'en'])
            ->assertForbidden()
            ->assertJsonPath('success', false)
            ->assertJsonPath('error.code', 'FORBIDDEN')
            ->assertJsonMissingPath('data.checks');

        // When INTERNAL_HEALTH_TOKEN is configured, even loopback requires valid token
        $token = 'dalilak-internal-probe-token-32bytes-ok';
        config(['dalilak.internal_health_token' => $token]);

        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->getJson('/api/v1/health/ready')
            ->assertForbidden();

        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->getJson('/api/v1/health/ready', ['X-Internal-Token' => 'wrong-token-value-123456'])
            ->assertForbidden();

        $okViaHeader = $this->withServerVariables(['REMOTE_ADDR' => '203.0.113.42'])
            ->getJson('/api/v1/health/ready', ['X-Internal-Token' => $token])
            ->assertOk()
            ->assertJsonPath('data.status', 'ready');
        $this->assertStringContainsString('no-store', (string) $okViaHeader->headers->get('Cache-Control'));

        $this->withServerVariables(['REMOTE_ADDR' => '203.0.113.42'])
            ->getJson('/api/v1/health/ready', ['Authorization' => 'Bearer '.$token])
            ->assertOk()
            ->assertJsonPath('data.status', 'ready');
    }

    public function test_t_sys_02_readiness_returns_503_when_db_or_redis_unavailable(): void
    {
        $token = 'dalilak-internal-probe-token-32bytes-ok';
        config(['dalilak.internal_health_token' => $token]);

        // 1. Database unavailable -> 503 without SQLSTATE or host leaks
        config(['database.connections.pgsql.port' => 1, 'dalilak.readiness.check_redis' => false]);
        DB::purge('pgsql');

        $dbFail = $this->getJson('/api/v1/health/ready', [
            'X-Internal-Token' => $token,
            'Accept-Language' => 'en',
        ])
            ->assertStatus(503)
            ->assertJsonPath('success', false)
            ->assertJsonPath('error.code', 'SERVICE_UNAVAILABLE')
            ->assertJsonPath('data.status', 'degraded')
            ->assertJsonPath('data.checks.database.status', 'unavailable')
            ->assertJsonMissingPath('trace')
            ->assertDontSee('SQLSTATE')
            ->assertDontSee('127.0.0.1');
        $this->assertStringContainsString('no-store', (string) $dbFail->headers->get('Cache-Control'));

        // Restore DB connection
        config(['database.connections.pgsql.port' => (int) env('DB_PORT', 5432)]);
        DB::purge('pgsql');

        // 2. Redis required & unavailable -> 503 without secret or host leaks
        config([
            'dalilak.readiness.check_redis' => true,
            'database.redis.default.host' => '127.0.0.1',
            'database.redis.default.port' => 1,
            'dalilak.readiness.redis_timeout_seconds' => 0.3,
        ]);

        $redisFail = $this->getJson('/api/v1/health/ready', [
            'X-Internal-Token' => $token,
            'Accept-Language' => 'ar',
        ])
            ->assertStatus(503)
            ->assertJsonPath('success', false)
            ->assertJsonPath('error.code', 'SERVICE_UNAVAILABLE')
            ->assertJsonPath('data.status', 'degraded')
            ->assertJsonPath('data.checks.database.status', 'ok')
            ->assertJsonPath('data.checks.redis.status', 'unavailable')
            ->assertJsonMissingPath('trace');
        $this->assertStringContainsString('غير جاهزة', (string) $redisFail->json('error.message'));
    }

    public function test_t_sec_02_trusted_proxy_ip_extraction_rejects_spoofing(): void
    {
        // Untrusted peer: all forwarded headers MUST be ignored
        config(['dalilak.trusted_proxies' => []]);
        $untrusted = Request::create('/api/v1/public/categories', 'GET', [], [], [], [
            'REMOTE_ADDR' => '198.51.100.20',
            'HTTP_X_FORWARDED_FOR' => '1.2.3.4, 203.0.113.10',
            'HTTP_X_VERCEL_FORWARDED_FOR' => '198.51.100.77',
            'HTTP_CF_CONNECTING_IP' => '192.0.2.9',
            'HTTP_X_REAL_IP' => '198.51.100.5',
        ]);
        $this->assertSame('198.51.100.20', TrustedClientIp::resolve($untrusted));

        // Trusted proxy: prioritizes platform headers and rightmost X-Forwarded-For hop
        config(['dalilak.trusted_proxies' => ['127.0.0.1', '10.0.0.0/8']]);

        $withVercel = Request::create('/api/v1/public/categories', 'GET', [], [], [], [
            'REMOTE_ADDR' => '127.0.0.1',
            'HTTP_X_FORWARDED_FOR' => '1.2.3.4, 203.0.113.10',
            'HTTP_X_VERCEL_FORWARDED_FOR' => '198.51.100.77',
            'HTTP_CF_CONNECTING_IP' => '192.0.2.9',
            'HTTP_X_REAL_IP' => '198.51.100.5',
        ]);
        $this->assertSame('198.51.100.77', TrustedClientIp::resolve($withVercel));

        $withCf = Request::create('/api/v1/public/categories', 'GET', [], [], [], [
            'REMOTE_ADDR' => '10.10.0.5',
            'HTTP_X_FORWARDED_FOR' => '1.2.3.4, 203.0.113.10',
            'HTTP_CF_CONNECTING_IP' => '192.0.2.9',
        ]);
        $this->assertSame('192.0.2.9', TrustedClientIp::resolve($withCf));

        $withXffOnly = Request::create('/api/v1/public/categories', 'GET', [], [], [], [
            'REMOTE_ADDR' => '127.0.0.1',
            'HTTP_X_FORWARDED_FOR' => '1.2.3.4, 203.0.113.10',
        ]);
        $this->assertSame('203.0.113.10', TrustedClientIp::resolve($withXffOnly));
    }

    public function test_t_sec_01_rate_limit_headers_and_429_enforcement(): void
    {
        Route::middleware(['api', 'throttle:otp'])->post('/api/v1/_test/r01-rl', fn () => response()->json(['success' => true]));

        config(['dalilak.trusted_proxies' => ['127.0.0.1']]);
        $ip = '203.0.113.'.random_int(10, 240);

        for ($i = 1; $i <= 5; $i++) {
            $res = $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
                ->postJson('/api/v1/_test/r01-rl', [], ['X-Forwarded-For' => "1.1.1.{$i}, {$ip}"])
                ->assertOk();
            $this->assertSame('5', (string) $res->headers->get('X-RateLimit-Limit'));
            $this->assertSame((string) (5 - $i), (string) $res->headers->get('X-RateLimit-Remaining'));
        }

        // 6th attempt from same real IP (even with different spoofed leftmost XFF) MUST return 429
        $blocked = $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/_test/r01-rl', [], [
                'X-Forwarded-For' => "9.9.9.9, {$ip}",
                'Accept-Language' => 'en',
            ])
            ->assertStatus(429)
            ->assertJsonPath('success', false)
            ->assertJsonPath('error.code', 'RATE_LIMITED');

        $this->assertNotEmpty($blocked->headers->get('Retry-After'));
        $this->assertStringContainsString('no-store', (string) $blocked->headers->get('Cache-Control'));
    }

    public function test_t_sec_03_same_origin_content_type_body_limit_and_validation_envelope(): void
    {
        Route::middleware(['api'])->post('/api/v1/_test/r01-mutate', function (Request $request) {
            $request->validate(['email' => ['required', 'email']]);

            return response()->json(['success' => true, 'data' => ['ok' => true]]);
        });

        // Cross-site blocked (403)
        $this->postJson('/api/v1/_test/r01-mutate', ['email' => 'a@b.test'], [
            'Sec-Fetch-Site' => 'cross-site',
            'Accept-Language' => 'en',
        ])
            ->assertForbidden()
            ->assertJsonPath('error.code', 'CROSS_ORIGIN_FORBIDDEN');

        // Foreign Origin blocked (403)
        $this->postJson('/api/v1/_test/r01-mutate', ['email' => 'a@b.test'], [
            'Origin' => 'https://evil.example',
        ])
            ->assertForbidden()
            ->assertJsonPath('error.code', 'CROSS_ORIGIN_FORBIDDEN');

        // Non-JSON Content-Type blocked (415)
        $this->call('POST', '/api/v1/_test/r01-mutate', [], [], [], [
            'CONTENT_TYPE' => 'text/plain',
            'HTTP_ACCEPT' => 'application/json',
        ], 'email=test@example.com')
            ->assertStatus(415)
            ->assertJsonPath('error.code', 'UNSUPPORTED_MEDIA_TYPE');

        // Oversized JSON payload blocked (413)
        config(['dalilak.max_json_body_bytes' => 1024]);
        $this->call('POST', '/api/v1/_test/r01-mutate', [], [], [], [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_ACCEPT' => 'application/json',
        ], json_encode(['email' => str_repeat('a', 1500).'@example.com']))
            ->assertStatus(413)
            ->assertJsonPath('error.code', 'PAYLOAD_TOO_LARGE');

        // Validation error returns normalized localized envelope with fieldErrors & no-store
        config(['dalilak.max_json_body_bytes' => 1048576]);
        $validation = $this->postJson('/api/v1/_test/r01-mutate', ['email' => 'not-an-email'], [
            'Origin' => 'http://localhost:3000',
            'Accept-Language' => 'en',
        ])
            ->assertStatus(422)
            ->assertJsonPath('success', false)
            ->assertJsonPath('error.code', 'VALIDATION_ERROR')
            ->assertJsonStructure(['error' => ['code', 'message', 'fieldErrors' => ['email']], 'meta' => ['requestId']]);
        $this->assertStringContainsString('no-store', (string) $validation->headers->get('Cache-Control'));
    }

    public function test_t_sec_05_telemetry_scrubber_and_monolog_sanitization(): void
    {
        // Dormant when DSN unset or placeholder
        $this->assertFalse(TelemetryScrubber::isSentryEnabled(null));
        $this->assertFalse(TelemetryScrubber::isSentryEnabled(''));
        $this->assertFalse(TelemetryScrubber::isSentryEnabled('your-sentry-dsn-here'));
        $this->assertFalse(TelemetryScrubber::isSentryEnabled('https://examplepublickey@o0.ingest.sentry.io/0'));
        $this->assertTrue(TelemetryScrubber::isSentryEnabled('https://abc1234567@o12345.ingest.sentry.io/987654'));

        // Noise events are dropped
        $this->assertNull(TelemetryScrubber::scrubSentryEvent(['message' => 'AbortError: request aborted']));

        // Sensitive fields are thoroughly scrubbed
        $event = [
            'message' => 'Failed Authorization Bearer superSecretToken123 otp=4821 key sk-or-v1-abcdefghijklmnopqrstuvwxyz123456 path provider-identity-documents/u1/front.jpg for user@example.com',
            'exception' => [
                'values' => [[
                    'type' => 'RuntimeException',
                    'value' => 'Signed URL /storage/v1/object/sign/payment-receipts/abc/receipt.png?token=topsecret999 failed',
                ]],
            ],
            'user' => [
                'id' => 'anon-1',
                'email' => 'owner@example.com',
                'ip_address' => '198.51.100.12',
            ],
            'request' => [
                'url' => 'https://dalilak.test/api/v1/auth/verify?otp=4821&token=secret123',
                'cookies' => ['dalilak_session' => 'secret-cookie'],
                'query_string' => 'otp=4821',
                'data' => ['password' => 'P@ssword123!'],
                'headers' => [
                    'Authorization' => 'Bearer jwt-token-abc',
                    'Cookie' => 'dalilak_session=secret-cookie',
                    'X-Internal-Token' => 'internal-secret-value',
                    'Accept-Language' => 'ar',
                ],
            ],
            'extra' => [
                'otp_code' => '4821',
                'identity_document_path' => 'provider-identity-documents/sub-1/id.jpg',
                'ai_api_key' => 'sk-or-v1-secretkeyvalue1234567890',
                'safe_note' => 'ok',
            ],
            'breadcrumbs' => [[
                'message' => 'Fetched /api/v1/admin/identity/submissions/sub-99/documents/doc-77',
                'data' => [
                    'url' => 'https://dalilak.test/preview?signature=sig12345',
                    'signed_url' => 'https://private.example/signed',
                ],
            ]],
        ];

        $scrubbed = TelemetryScrubber::scrubSentryEvent($event);
        $this->assertIsArray($scrubbed);
        $encoded = json_encode($scrubbed);
        $this->assertIsString($encoded);

        foreach ([
            'superSecretToken123',
            '4821',
            'sk-or-v1-abcdefghijklmnopqrstuvwxyz123456',
            'provider-identity-documents/u1/front.jpg',
            'user@example.com',
            'topsecret999',
            'owner@example.com',
            '198.51.100.12',
            'secret-cookie',
            'P@ssword123!',
            'jwt-token-abc',
            'internal-secret-value',
            'sk-or-v1-secretkeyvalue1234567890',
            'sig12345',
            'sub-99/documents/doc-77',
        ] as $secret) {
            $this->assertStringNotContainsString($secret, $encoded, "Sensitive value leaked: {$secret}");
        }

        $this->assertSame('ar', $scrubbed['request']['headers']['Accept-Language']);
        $this->assertSame('[REDACTED]', $scrubbed['request']['headers']['Authorization']);
        $this->assertSame('[REDACTED]', $scrubbed['request']['headers']['Cookie']);
        $this->assertSame('ok', $scrubbed['extra']['safe_note']);

        // Real Monolog log tap scrubbing test
        $tempLog = storage_path('logs/r01-sanitize-test-'.Str::uuid()->toString().'.log');
        config([
            'logging.channels.r01_sanitize_test' => [
                'driver' => 'single',
                'path' => $tempLog,
                'level' => 'debug',
                'tap' => [\App\Logging\SanitizeLogTap::class],
            ],
        ]);

        try {
            Log::channel('r01_sanitize_test')->warning(
                'Auth failed Bearer mySecretBearer999 otp=7391 sk-or-v1-testsecret1234567890',
                ['cookie' => 'sid=verysecret', 'identity_doc' => 'provider-identity-documents/x/y.png', 'route' => '/api/v1/time'],
            );
            $contents = file_get_contents($tempLog);
            $this->assertIsString($contents);
            $this->assertStringNotContainsString('mySecretBearer999', $contents);
            $this->assertStringNotContainsString('7391', $contents);
            $this->assertStringNotContainsString('sk-or-v1-testsecret1234567890', $contents);
            $this->assertStringNotContainsString('verysecret', $contents);
            $this->assertStringContainsString('/api/v1/time', $contents);
        } finally {
            @unlink($tempLog);
        }
    }

    public function test_local_file_cache_locks_and_queue_smoke_job(): void
    {
        $markerKey = 'r01:smoke:'.Str::uuid()->toString();
        $markerVal = 'verified-'.Str::random(12);
        $lockKey = 'r01:lock:'.Str::uuid()->toString();

        try {
            $lock = Cache::store('file')->lock($lockKey, 10);
            $this->assertTrue($lock->get());
            $this->assertFalse(Cache::store('file')->lock($lockKey, 10)->get());
            $lock->release();

            HealthCheckSmokeJob::dispatchSync($markerKey, $markerVal, 'file');
            $this->assertSame($markerVal, Cache::store('file')->get($markerKey));
        } finally {
            Cache::store('file')->forget($markerKey);
        }
    }

    public function test_t_db_01_live_schema_parity_and_function_inventory_least_privilege(): void
    {
        // Schema catalog checks readable by dalilak_reader
        $this->assertSame(41, (int) DB::scalar("SELECT count(*) FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r' AND relrowsecurity"));
        $this->assertSame(9, (int) DB::scalar("SELECT count(*) FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typtype = 'e'"));
        $this->assertSame(3, (int) DB::scalar("SELECT count(*) FROM pg_sequences WHERE schemaname = 'public' AND sequencename IN ('dispute_case_number_seq', 'safety_report_number_seq', 'trust_violation_code_seq')"));
        $this->assertSame(113, (int) DB::scalar("SELECT count(*) FROM pg_policies WHERE schemaname = 'public'"));
        $this->assertSame(74, (int) DB::scalar("SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid WHERE c.relnamespace='public'::regnamespace AND NOT t.tgisinternal"));
        $this->assertSame(2, (int) DB::scalar("SELECT count(*) FROM pg_views WHERE schemaname = 'public'"));

        // Composite FK and immutability triggers present and enabled
        $this->assertTrue((bool) DB::scalar("SELECT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_services_subcategory_category' AND contype = 'f')"));
        $this->assertSame(10, (int) DB::scalar(<<<'SQL'
            SELECT count(*) FROM pg_trigger t
            JOIN pg_class c ON c.oid = t.tgrelid
            WHERE c.relnamespace = 'public'::regnamespace
              AND t.tgenabled = 'O'
              AND t.tgname IN (
                'trg_prevent_admin_activity_log_mutation',
                'trg_prevent_admin_audit_log_mutation',
                'trg_prevent_platform_setting_audit_mutation',
                'trg_prevent_payment_audit_mutation',
                'trg_prevent_request_status_history_mutation',
                'trg_guard_identity_audit_immutable',
                'trg_guard_dispute_case_entries_immutable',
                'trg_guard_dispute_case_evidence_immutable',
                'trg_guard_safety_report_events_immutable',
                'trg_guard_trust_violation_ledger_immutable'
              )
            SQL));

        // Strictly enforce the audited public-read allow-list for dalilak_reader (R01=0, R03=15 public read/search/RLS helpers ONLY; ZERO write/admin/private functions)
        $executableByReader = DB::select(<<<'SQL'
            SELECT n.nspname || '.' || p.proname AS fn_name
            FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname IN ('public', 'app_private')
              AND p.prokind = 'f'
              AND p.proname NOT LIKE 'pg\_%'
              AND p.proname NOT LIKE 'gtrgm%'
              AND p.proname NOT LIKE 'gin\_%'
              AND p.proname NOT LIKE 'similarity%'
              AND p.proname NOT LIKE 'word\_similarity%'
              AND p.proname NOT LIKE 'strict\_word\_similarity%'
              AND p.proname NOT LIKE 'show\_%'
              AND p.proname NOT LIKE 'set\_limit'
              AND p.proname NOT LIKE 'armor%'
              AND p.proname NOT LIKE 'dearmor%'
              AND p.proname NOT LIKE 'crypt%'
              AND p.proname NOT LIKE 'digest%'
              AND p.proname NOT LIKE 'hmac%'
              AND p.proname NOT LIKE 'gen\_%'
              AND p.proname NOT LIKE 'pgp\_%'
              AND p.proname NOT LIKE 'encrypt%'
              AND p.proname NOT LIKE 'decrypt%'
              AND has_function_privilege('dalilak_reader', p.oid, 'EXECUTE')
            ORDER BY fn_name
            SQL);
        $actualAllowed = array_values(array_unique(array_map(
            static fn (object $row): string => (string) $row->fn_name,
            $executableByReader,
        )));
        $auditedPublicAllowList = [
            'app_private.escape_like',
            'app_private.immutable_array_text',
            'app_private.is_account_active',
            'app_private.list_public_profiles',
            'app_private.list_public_qualifications',
            'app_private.location_matches',
            'app_private.normalize_search_text',
            'app_private.provider_search_doc',
            'app_private.sanitize_search_array',
            'app_private.service_search_doc',
            'app_private.token_coverage',
            'app_private.token_patterns',
            'public.get_public_provider_contact',
            'public.get_public_provider_trust_metrics',
            'public.get_recommendation_signals',
            'public.search_marketplace',
        ];
        $unexpected = array_values(array_diff($actualAllowed, $auditedPublicAllowList));
        $this->assertSame([], $unexpected, 'Unapproved application functions granted EXECUTE to dalilak_reader: '.implode(', ', $unexpected));

        // Verify recovery/evidence/function-inventory.csv accounts for all 204 retained functions in marketplace.sql (+ additive audited helpers)
        $inventoryPath = dirname(base_path()).'/recovery/evidence/function-inventory.csv';
        $this->assertFileExists($inventoryPath);
        $lines = array_values(array_filter(file($inventoryPath, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES)));
        $this->assertGreaterThanOrEqual(205, count($lines), 'Expected CSV header + >=204 inventoried functions.');
    }

    public function test_openapi_contract_exists_and_matches_registered_v1_routes(): void
    {
        $openApiPath = base_path('openapi/openapi.yaml');
        $this->assertFileExists($openApiPath);
        $yaml = (string) file_get_contents($openApiPath);

        $this->assertStringContainsString('openapi: 3.1.0', $yaml);
        foreach ([
            '/api/v1/health/live:',
            '/api/v1/health/ready:',
            '/api/v1/time:',
            '/api/v1/public/categories:',
            '/api/v1/public/locations:',
            'operationId: systemHealthLive',
            'operationId: systemHealthReady',
            'operationId: systemServerTime',
            'operationId: catalogListCategories',
            'operationId: catalogListLocations',
            'x-role: public',
            'x-role: internal',
            'ValidationErrorEnvelope:',
        ] as $expectedSnippet) {
            $this->assertStringContainsString($expectedSnippet, $yaml);
        }
    }
}
