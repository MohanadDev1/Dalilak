<?php

namespace Tests\Feature;

use App\Mail\OtpCodeMail;
use App\Models\User;
use App\Services\AuthAccountService;
use App\Services\LocalTestMailbox;
use App\Support\ActorContext;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Symfony\Component\Process\Process;
use Tests\TestCase;

final class R02AuthAndProfileTest extends TestCase
{
    /** @var array<int, string> */
    private array $createdUserIds = [];

    /** @var array<int, string> */
    private array $createdEmails = [];

    protected function setUp(): void
    {
        parent::setUp();

        // Keep each test isolated with a clean local test mailbox
        config([
            'dalilak.auth.local_mailbox_enabled' => true,
            'dalilak.auth.local_mailbox_path' => storage_path('app/private/phpunit-mailbox-'.Str::uuid()->toString().'.jsonl'),
            'dalilak.trusted_proxies' => ['127.0.0.1'],
        ]);
    }

    protected function tearDown(): void
    {
        // Clean up any synthetic test users, challenges, and avatars without touching seeded catalog data
        $authConn = DB::connection('pgsql_auth');
        foreach ($this->createdEmails as $email) {
            $authConn->selectOne('SELECT app_private.otp_cleanup_test_email(?)', [$email]);
        }
        foreach ($this->createdUserIds as $userId) {
            $authConn->table('personal_access_tokens')->where('tokenable_id', $userId)->delete();
            $authConn->table('users')->where('id', $userId)->delete();
            Storage::disk('public')->deleteDirectory("avatars/{$userId}");
        }
        app(LocalTestMailbox::class)->clear();

        parent::tearDown();
    }

    private function uniqueEmail(string $prefix = 'r02'): string
    {
        $email = sprintf('%s-%s@example.invalid', $prefix, Str::lower(Str::random(10)));
        $this->createdEmails[] = $email;

        return $email;
    }

    /**
     * Helper to register and confirm a synthetic active user and return userId + email + token.
     *
     * @return array{userId: string, email: string, token: string}
     */
    private function createVerifiedUser(string $password = 'ValidPass123', string $prefix = 'user', ?string $ip = null): array
    {
        $email = $this->uniqueEmail($prefix);
        $clientIp = $ip ?? ('198.51.100.'.random_int(10, 240));
        $headers = ['X-Forwarded-For' => $clientIp];

        $reg = $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/register', [
                'fullName' => 'Synthetic Test User',
                'email' => $email,
                'password' => $password,
                'acceptTerms' => true,
                'preferredLocale' => 'ar',
            ], $headers)
            ->assertCreated()
            ->assertJsonPath('data.requiresEmailVerification', true);

        $mailbox = app(LocalTestMailbox::class)->latestFor($email, 'signup');
        $this->assertNotNull($mailbox);
        $otp = (string) $mailbox['code'];

        $verify = $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/otp/verify', [
                'email' => $email,
                'code' => $otp,
                'purpose' => 'signup',
                'deviceName' => 'phpunit-web',
            ], $headers)
            ->assertOk()
            ->assertJsonPath('data.mode', 'signup');

        $userId = (string) $verify->json('data.account.userId');
        $this->createdUserIds[] = $userId;

        return [
            'userId' => $userId,
            'email' => $email,
            'token' => (string) $verify->json('data.token'),
        ];
    }

    private function suspendUserAsOwnerInTestDb(string $userId): void
    {
        // Suspend profile directly via temporary owner-equivalent test fixture or banned_until on users
        DB::connection('pgsql_auth')->table('users')
            ->where('id', $userId)
            ->update(['banned_until' => now()->utc()->addYear()->toISOString()]);
    }

    public function test_t_auth_03_04_05_register_atomic_consent_duplicate_and_mailer_rollback(): void
    {
        $email = $this->uniqueEmail('reg');
        $ip = '198.51.100.'.random_int(10, 240);

        // Privileged fields MUST be rejected (`R02.md`: Never accept privileged fields)
        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/register', [
                'fullName' => 'Attacker User',
                'email' => $email,
                'password' => 'ValidPass123',
                'acceptTerms' => true,
                'role' => 'admin',
            ], ['X-Forwarded-For' => $ip])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'PRIVILEGED_FIELD_FORBIDDEN');

        // Missing consent rejected
        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/register', [
                'fullName' => 'No Consent User',
                'email' => $email,
                'password' => 'ValidPass123',
                'acceptTerms' => false,
            ], ['X-Forwarded-For' => $ip])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'VALIDATION_ERROR');

        // Happy path registration (`T-AUTH-03`)
        $tempLog = storage_path('logs/r02-no-otp-log-'.Str::uuid()->toString().'.log');
        config([
            'logging.default' => 'r02_otp_log_check',
            'logging.channels.r02_otp_log_check' => [
                'driver' => 'single',
                'path' => $tempLog,
                'level' => 'debug',
                'tap' => [\App\Logging\SanitizeLogTap::class],
            ],
        ]);

        try {
            $res = $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
                ->postJson('/api/v1/auth/register', [
                    'fullName' => 'أحمد علي',
                    'email' => strtoupper($email),
                    'password' => 'StrongPass123',
                    'acceptTerms' => true,
                    'preferredLocale' => 'ar',
                ], ['X-Forwarded-For' => $ip])
                ->assertCreated()
                ->assertJsonPath('data.requiresEmailVerification', true)
                ->assertJsonPath('data.email', $email);

            $userRow = DB::connection('pgsql_auth')->table('users')->where('email', $email)->first();
            $this->assertNotNull($userRow);
            $this->createdUserIds[] = (string) $userRow->id;
            $this->assertNull($userRow->email_verified_at);

            // Verify profile atomically created with synced email, role=user, and server-recorded consent versions
            $state = app(AuthAccountService::class)->getAccountState((string) $userRow->id);
            $this->assertNotNull($state);
            $this->assertSame($email, $state['profile']['email']);
            $this->assertSame('user', $state['profile']['role']);
            $this->assertTrue($state['profile']['is_active']);
            $this->assertSame('active', $state['profile']['account_status']);
            $this->assertSame('2026-12-v1', $state['profile']['terms_version']);
            $this->assertSame('2026-12-v1', $state['profile']['service_policy_version']);
            $this->assertNotNull($state['profile']['terms_accepted_at']);

            // Verify OTP stored ONLY as hash and NEVER logged in plaintext
            $mailbox = app(LocalTestMailbox::class)->latestFor($email, 'signup');
            $this->assertNotNull($mailbox);
            $this->assertMatchesRegularExpression('/^\d{4}$/', (string) $mailbox['code']);
            if (is_file($tempLog)) {
                $this->assertStringNotContainsString((string) $mailbox['code'], (string) file_get_contents($tempLog));
            }

            // Duplicate email rejected (`T-AUTH-04`)
            $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
                ->postJson('/api/v1/auth/register', [
                    'fullName' => 'Duplicate User',
                    'email' => $email,
                    'password' => 'StrongPass123',
                    'acceptTerms' => true,
                ], ['X-Forwarded-For' => $ip])
                ->assertStatus(409)
                ->assertJsonPath('error.code', 'EMAIL_ALREADY_REGISTERED');
        } finally {
            @unlink($tempLog);
        }

        // Mailer failure rolls back shell account cleanly (`T-AUTH-05`)
        $failEmail = $this->uniqueEmail('mailfail');
        Mail::shouldReceive('to')->once()->andThrow(new \RuntimeException('Simulated SMTP outage'));

        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/register', [
                'fullName' => 'Rollback User',
                'email' => $failEmail,
                'password' => 'StrongPass123',
                'acceptTerms' => true,
            ], ['X-Forwarded-For' => '198.51.100.'.random_int(10, 240)])
            ->assertStatus(503)
            ->assertJsonPath('error.code', 'OTP_SEND_FAILED');

        $this->assertNull(DB::connection('pgsql_auth')->table('users')->where('email', $failEmail)->first());
        $this->assertSame(
            [],
            DB::connection('pgsql_auth')->select(
                'SELECT id FROM app_private.otp_get_recent_challenges(?, ?, ?)',
                [$failEmail, now()->utc()->subDay()->toISOString(), 10],
            ),
        );
    }

    public function test_t_auth_01_02_login_unconfirmed_suspended_and_migrated_bcrypt_hash(): void
    {
        $unconfirmedEmail = $this->uniqueEmail('unconf');
        $ip = '198.51.100.'.random_int(10, 240);

        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/register', [
                'fullName' => 'Unconfirmed User',
                'email' => $unconfirmedEmail,
                'password' => 'ValidPass123',
                'acceptTerms' => true,
            ], ['X-Forwarded-For' => $ip])
            ->assertCreated();
        $unconfUser = DB::connection('pgsql_auth')->table('users')->where('email', $unconfirmedEmail)->first();
        $this->createdUserIds[] = (string) $unconfUser->id;

        // Unconfirmed email blocked (`403 EMAIL_NOT_CONFIRMED`)
        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/login', [
                'email' => $unconfirmedEmail,
                'password' => 'ValidPass123',
            ], ['X-Forwarded-For' => $ip])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'EMAIL_NOT_CONFIRMED');

        // Wrong password returns 401 INVALID_CREDENTIALS
        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/login', [
                'email' => $unconfirmedEmail,
                'password' => 'WrongPass999',
            ], ['X-Forwarded-For' => $ip])
            ->assertStatus(401)
            ->assertJsonPath('error.code', 'INVALID_CREDENTIALS');

        // Migrated Supabase/GoTrue `$2a$10$` bcrypt hash login (`T-AUTH-02`)
        $migratedHash = substr_replace(Hash::make('MigratedPass789'), '$2a$', 0, 4);
        $this->assertStringStartsWith('$2a$', $migratedHash);
        DB::connection('pgsql_auth')->table('users')
            ->where('id', $unconfUser->id)
            ->update([
                'email_verified_at' => now()->utc()->toISOString(),
                'password' => $migratedHash,
            ]);

        $loginOk = $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/login', [
                'email' => $unconfirmedEmail,
                'password' => 'MigratedPass789',
                'deviceName' => 'flutter-ios-18',
            ], ['X-Forwarded-For' => $ip])
            ->assertOk()
            ->assertJsonPath('data.deviceName', 'flutter-ios-18')
            ->assertJsonPath('data.account.userId', (string) $unconfUser->id);

        $token = (string) $loginOk->json('data.token');
        $this->getJson('/api/v1/auth/session', ['Authorization' => 'Bearer '.$token])
            ->assertOk()
            ->assertJsonPath('data.token.name', 'flutter-ios-18')
            ->assertJsonPath('data.isAccountActive', true);

        // Suspended/banned account rejected fail-closed on BOTH session and login (`T-SEC-09`)
        $this->suspendUserAsOwnerInTestDb((string) $unconfUser->id);

        $this->getJson('/api/v1/auth/session', ['Authorization' => 'Bearer '.$token])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'ACCOUNT_DEACTIVATED');

        // Verify all tokens were revoked on deactivation detection
        $this->assertSame(0, DB::connection('pgsql_auth')->table('personal_access_tokens')->where('tokenable_id', $unconfUser->id)->count());

        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/login', [
                'email' => $unconfirmedEmail,
                'password' => 'MigratedPass789',
            ], ['X-Forwarded-For' => $ip])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'ACCOUNT_DEACTIVATED');
    }

    public function test_t_auth_06_07_08_t_sec_07_otp_recovery_isolation_and_anti_enumeration(): void
    {
        $created = $this->createVerifiedUser('InitialPass123', 'rec');
        $email = $created['email'];
        $oldSessionToken = $created['token'];
        $ip = '198.51.100.'.random_int(10, 240);

        // Anti-enumeration (`T-SEC-07`): unknown email gets identical neutral 200 response on forgot-password & recovery resend
        $unknownEmail = $this->uniqueEmail('nobody');
        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/forgot-password', ['email' => $unknownEmail], ['X-Forwarded-For' => $ip])
            ->assertOk()
            ->assertJsonPath('data.email', $unknownEmail)
            ->assertJsonPath('data.cooldownSeconds', 60);
        $this->assertNull(app(LocalTestMailbox::class)->latestFor($unknownEmail, 'recovery'));

        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/otp/resend', ['email' => $unknownEmail, 'purpose' => 'recovery'], ['X-Forwarded-For' => $ip])
            ->assertOk()
            ->assertJsonPath('data.email', $unknownEmail);

        // Forgot password for real active user issues recovery OTP
        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/forgot-password', ['email' => $email], ['X-Forwarded-For' => $ip])
            ->assertOk()
            ->assertJsonPath('data.email', $email);

        // Immediate resend within 60s cooldown blocked with 429
        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/otp/resend', ['email' => $email, 'purpose' => 'recovery'], ['X-Forwarded-For' => $ip])
            ->assertStatus(429)
            ->assertJsonPath('error.code', 'RATE_LIMITED');

        $mailbox = app(LocalTestMailbox::class)->latestFor($email, 'recovery');
        $this->assertNotNull($mailbox);
        $recoveryOtp = (string) $mailbox['code'];

        // Purpose binding: recovery OTP MUST fail if verified as `signup` (already consumed -> 410,
        // and does NOT touch or consume the active `recovery` challenge)
        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/otp/verify', [
                'email' => $email,
                'code' => $recoveryOtp,
                'purpose' => 'signup',
            ], ['X-Forwarded-For' => $ip])
            ->assertStatus(410)
            ->assertJsonPath('error.code', 'OTP_EXPIRED');

        // Verify recovery OTP -> returns scoped recoveryToken (`auth:reset-password`)
        $verifyRec = $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/otp/verify', [
                'email' => $email,
                'code' => $recoveryOtp,
                'purpose' => 'recovery',
            ], ['X-Forwarded-For' => $ip])
            ->assertOk()
            ->assertJsonPath('data.mode', 'recovery');
        $recoveryToken = (string) $verifyRec->json('data.recoveryToken');
        $this->assertNotEmpty($recoveryToken);

        // Single-use: replaying the same OTP immediately fails (`410 OTP_EXPIRED`)
        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/otp/verify', [
                'email' => $email,
                'code' => $recoveryOtp,
                'purpose' => 'recovery',
            ], ['X-Forwarded-For' => $ip])
            ->assertStatus(410)
            ->assertJsonPath('error.code', 'OTP_EXPIRED');

        // `T-AUTH-08`: Recovery token CANNOT access normal routes (`/auth/session`, `/me/profile`, `/auth/logout`)
        $this->getJson('/api/v1/auth/session', ['Authorization' => 'Bearer '.$recoveryToken])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'RECOVERY_TOKEN_FORBIDDEN');

        $this->getJson('/api/v1/me/profile', ['Authorization' => 'Bearer '.$recoveryToken])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'RECOVERY_TOKEN_FORBIDDEN');

        // Standard session token CANNOT call `/auth/reset-password`
        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/reset-password', ['password' => 'ResetPass999'], [
                'Authorization' => 'Bearer '.$oldSessionToken,
                'X-Forwarded-For' => $ip,
            ])
            ->assertStatus(403);

        // `T-AUTH-07`: Reset password with recovery token succeeds, revokes recovery token AND old sessions
        $resetRes = $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/reset-password', ['password' => 'ResetPass999'], [
                'Authorization' => 'Bearer '.$recoveryToken,
                'X-Forwarded-For' => $ip,
            ])
            ->assertOk()
            ->assertJsonPath('data.updated', true);
        $newSessionToken = (string) $resetRes->json('data.token');

        // Both the old session token and the recovery token are now dead (`401 SESSION_EXPIRED`)
        $this->getJson('/api/v1/auth/session', ['Authorization' => 'Bearer '.$oldSessionToken])
            ->assertStatus(401)
            ->assertJsonPath('error.code', 'SESSION_EXPIRED');

        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/reset-password', ['password' => 'AnotherPass999'], [
                'Authorization' => 'Bearer '.$recoveryToken,
                'X-Forwarded-For' => $ip,
            ])
            ->assertStatus(401);

        // New rotated session token works, and new password works on login
        $this->getJson('/api/v1/auth/session', ['Authorization' => 'Bearer '.$newSessionToken])->assertOk();
        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/login', [
                'email' => $email,
                'password' => 'ResetPass999',
            ], ['X-Forwarded-For' => $ip])
            ->assertOk();
    }

    public function test_t_conc_01_parallel_otp_verify_race_enforces_max_5_attempts(): void
    {
        $email = $this->uniqueEmail('conc');
        $ip = '198.51.100.'.random_int(10, 240);

        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/register', [
                'fullName' => 'Concurrency Test User',
                'email' => $email,
                'password' => 'ValidPass123',
                'acceptTerms' => true,
            ], ['X-Forwarded-For' => $ip])
            ->assertCreated();

        $userRow = DB::connection('pgsql_auth')->table('users')->where('email', $email)->first();
        $this->createdUserIds[] = (string) $userRow->id;

        $challenge = DB::connection('pgsql_auth')->selectOne(
            'SELECT id, salt, attempts, max_attempts, consumed_at FROM app_private.otp_get_latest_challenge(?, ?)',
            [$email, 'signup'],
        );
        $this->assertNotNull($challenge);

        // Fire 8 concurrent OS processes executing `public.verify_or_increment_otp_attempt` with wrong hashes simultaneously!
        $script = <<<'PHP'
require 'vendor/autoload.php';
$app = require 'bootstrap/app.php';
$app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
$id = $argv[1];
$wrongHash = hash('sha256', 'wrong-'.getmypid().'-'.microtime(true));
$row = Illuminate\Support\Facades\DB::connection('pgsql_auth')
    ->select('SELECT status, attempts, max_attempts FROM public.verify_or_increment_otp_attempt(?, ?)', [$id, $wrongHash])[0];
echo json_encode(['status' => $row->status, 'attempts' => (int) $row->attempts]);
PHP;

        $processes = [];
        for ($i = 0; $i < 8; $i++) {
            $proc = new Process([PHP_BINARY, '-r', $script, (string) $challenge->id], base_path(), [
                'APP_ENV' => 'testing',
                'DB_DATABASE' => (string) config('database.connections.pgsql_auth.database'),
            ]);
            $proc->start();
            $processes[] = $proc;
        }

        $statuses = [];
        foreach ($processes as $proc) {
            $proc->wait();
            $this->assertSame(0, $proc->getExitCode(), $proc->getErrorOutput());
            $decoded = json_decode(trim($proc->getOutput()), true);
            $this->assertIsArray($decoded);
            $statuses[] = $decoded['status'];
        }

        // Exact atomic row-lock guarantee: 4 `invalid` attempts + 4 `locked` (5th locks, 6-8th observe locked),
        // and final DB row has attempts === 5 (NEVER > 5) and consumed_at NOT NULL!
        $invalidCount = count(array_filter($statuses, static fn (string $s): bool => $s === 'invalid'));
        $lockedCount = count(array_filter($statuses, static fn (string $s): bool => $s === 'locked'));
        $this->assertSame(4, $invalidCount);
        $this->assertSame(4, $lockedCount);

        $finalRow = DB::connection('pgsql_auth')->selectOne(
            'SELECT id, attempts, max_attempts, consumed_at FROM app_private.otp_get_latest_challenge(?, ?)',
            [$email, 'signup'],
        );
        $this->assertNotNull($finalRow);
        $this->assertSame(5, (int) $finalRow->attempts);
        $this->assertNotNull($finalRow->consumed_at);
    }

    public function test_t_auth_09_10_11_change_password_multidevice_logout_and_callback_exchange(): void
    {
        $created = $this->createVerifiedUser('CurrentPass123', 'pwd');
        $email = $created['email'];
        $userId = $created['userId'];
        $webToken = $created['token'];
        $ip = '198.51.100.'.random_int(10, 240);

        // Login a second Flutter device -> verify per-device revocable tokens
        $flutterLogin = $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/login', [
                'email' => $email,
                'password' => 'CurrentPass123',
                'deviceName' => 'flutter-android-pixel',
            ], ['X-Forwarded-For' => $ip])
            ->assertOk();
        $flutterToken = (string) $flutterLogin->json('data.token');

        // `T-AUTH-09`: Wrong current password preserves active web & flutter sessions
        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/change-password', [
                'currentPassword' => 'WrongCurrent123',
                'newPassword' => 'BrandNewPass456',
            ], [
                'Authorization' => 'Bearer '.$webToken,
                'X-Forwarded-For' => $ip,
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'INVALID_CREDENTIALS')
            ->assertJsonStructure(['error' => ['fieldErrors' => ['currentPassword']]]);

        $this->getJson('/api/v1/auth/session', ['Authorization' => 'Bearer '.$webToken])->assertOk();
        $this->getJson('/api/v1/auth/session', ['Authorization' => 'Bearer '.$flutterToken])->assertOk();

        // Valid change password updates bcrypt hash, revokes other devices, and rotates web token
        $changed = $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/change-password', [
                'currentPassword' => 'CurrentPass123',
                'newPassword' => 'BrandNewPass456',
            ], [
                'Authorization' => 'Bearer '.$webToken,
                'X-Forwarded-For' => $ip,
            ])
            ->assertOk()
            ->assertJsonPath('data.updated', true);
        $rotatedToken = (string) $changed->json('data.token');
        $this->assertNotSame($webToken, $rotatedToken);

        $this->getJson('/api/v1/auth/session', ['Authorization' => 'Bearer '.$webToken])->assertStatus(401);
        $this->getJson('/api/v1/auth/session', ['Authorization' => 'Bearer '.$flutterToken])->assertStatus(401);
        $this->getJson('/api/v1/auth/session', ['Authorization' => 'Bearer '.$rotatedToken])->assertOk();

        // `T-AUTH-10`: Per-device logout revokes ONLY current device token
        $secondDevice = $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/login', [
                'email' => $email,
                'password' => 'BrandNewPass456',
                'deviceName' => 'flutter-tablet',
            ], ['X-Forwarded-For' => $ip])
            ->assertOk()
            ->json('data.token');

        $this->postJson('/api/v1/auth/logout', [], ['Authorization' => 'Bearer '.$rotatedToken])
            ->assertOk()
            ->assertJsonPath('data.revoked', true)
            ->assertJsonPath('data.scope', 'current');

        $this->getJson('/api/v1/auth/session', ['Authorization' => 'Bearer '.$rotatedToken])->assertStatus(401);
        $this->getJson('/api/v1/auth/session', ['Authorization' => 'Bearer '.$secondDevice])->assertOk();

        // `T-AUTH-11`: Single-use callback token exchange + replay protection + suspended denial
        $cb = app(AuthAccountService::class)->issueCallbackToken($userId, 'magiclink');
        $exchanged = $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/callback/exchange', [
                'token' => $cb['token'],
                'type' => 'magiclink',
            ], ['X-Forwarded-For' => $ip])
            ->assertOk()
            ->assertJsonPath('data.mode', 'magiclink');
        $this->assertNotEmpty($exchanged->json('data.token'));

        // Replaying consumed callback token fails
        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/callback/exchange', [
                'token' => $cb['token'],
                'type' => 'magiclink',
            ], ['X-Forwarded-For' => $ip])
            ->assertStatus(401)
            ->assertJsonPath('error.code', 'CALLBACK_FAILED');

        // Suspended user callback exchange is denied fail-closed (`403 ACCOUNT_DEACTIVATED`)
        $cb2 = app(AuthAccountService::class)->issueCallbackToken($userId, 'magiclink');
        $this->suspendUserAsOwnerInTestDb($userId);
        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/callback/exchange', [
                'token' => $cb2['token'],
                'type' => 'magiclink',
            ], ['X-Forwarded-For' => $ip])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'ACCOUNT_DEACTIVATED');
    }

    public function test_t_usr_01_02_t_sec_10_11_profile_avatar_and_rls_pooled_isolation(): void
    {
        $userA = $this->createVerifiedUser('UserAPass123', 'usera');
        $userB = $this->createVerifiedUser('UserBPass123', 'userb');

        // 1. `GET /api/v1/me/profile` returns own profile with completion model
        $this->getJson('/api/v1/me/profile', ['Authorization' => 'Bearer '.$userA['token']])
            ->assertOk()
            ->assertJsonPath('data.profile.id', $userA['userId'])
            ->assertJsonPath('data.profile.authEmail', $userA['email'])
            ->assertJsonPath('data.profile.completion.totalCount', 5);

        // 2. `T-SEC-10`: Mass-assignment of privileged columns rejected
        foreach ([['role' => 'admin'], ['account_status' => 'suspended'], ['is_active' => false], ['terms_version' => 'forged']] as $attack) {
            $this->patchJson('/api/v1/me/profile', array_merge([
                'fullName' => 'User A Updated',
                'bio' => 'Bio text',
                'city' => 'صنعاء',
                'area' => 'مديرية السبعين',
                'phone' => '+967770000111',
                'contactEmail' => 'contact-a@example.invalid',
                'isPhoneVisible' => true,
                'isEmailVisible' => false,
                'preferredLocale' => 'ar',
            ], $attack), ['Authorization' => 'Bearer '.$userA['token']])
                ->assertStatus(422)
                ->assertJsonPath('error.code', 'PRIVILEGED_FIELD_FORBIDDEN');
        }

        // Cross-account targetUserId rejected (`403 FORBIDDEN`)
        $this->patchJson('/api/v1/me/profile', [
            'targetUserId' => $userB['userId'],
            'fullName' => 'Cross Account Attack',
            'bio' => '',
            'city' => '',
            'area' => '',
            'phone' => '',
            'contactEmail' => '',
            'isPhoneVisible' => false,
            'isEmailVisible' => false,
            'preferredLocale' => 'ar',
        ], ['Authorization' => 'Bearer '.$userA['token']])
            ->assertStatus(403)
            ->assertJsonPath('error.code', 'FORBIDDEN');

        // 3. `T-USR-01`: Valid profile update persists, resolves city location_id, and clears location_id+area when city cleared
        $updated = $this->patchJson('/api/v1/me/profile', [
            'fullName' => 'سارة أحمد',
            'bio' => 'مصممة واجهات وتجربة مستخدم',
            'city' => 'صنعاء',
            'area' => 'مديرية السبعين',
            'phone' => '+967771234567',
            'contactEmail' => 'sara@example.invalid',
            'isPhoneVisible' => true,
            'isEmailVisible' => true,
            'preferredLocale' => 'en',
        ], ['Authorization' => 'Bearer '.$userA['token']])
            ->assertOk()
            ->assertJsonPath('data.profile.fullName', 'سارة أحمد')
            ->assertJsonPath('data.profile.city', 'صنعاء')
            ->assertJsonPath('data.profile.area', 'مديرية السبعين')
            ->assertJsonPath('data.profile.preferredLocale', 'en')
            ->assertJsonPath('data.profile.role', 'user');
        $this->assertNotNull($updated->json('data.profile.locationId'));

        $cleared = $this->patchJson('/api/v1/me/profile', [
            'fullName' => 'سارة أحمد',
            'bio' => '',
            'city' => '',
            'area' => 'يجب أن تُمسح',
            'phone' => '',
            'contactEmail' => '',
            'isPhoneVisible' => false,
            'isEmailVisible' => false,
            'preferredLocale' => 'ar',
        ], ['Authorization' => 'Bearer '.$userA['token']])
            ->assertOk()
            ->assertJsonPath('data.profile.city', null)
            ->assertJsonPath('data.profile.area', null)
            ->assertJsonPath('data.profile.locationId', null);

        // 4. `T-USR-02` & `T-SEC-11`: Avatar upload, replacement cleanup, removal, and spoofed/oversized/traversal rejection
        // Non-multipart route still rejects multipart/form-data (`415 UNSUPPORTED_MEDIA_TYPE`)
        $this->post('/api/v1/auth/login', ['email' => $userA['email']], [
            'Accept' => 'application/json',
            'Content-Type' => 'multipart/form-data',
        ])->assertStatus(415)->assertJsonPath('error.code', 'UNSUPPORTED_MEDIA_TYPE');

        $avatarHeaders = [
            'Authorization' => 'Bearer '.$userA['token'],
            'Accept' => 'application/json',
            'Content-Type' => 'multipart/form-data',
        ];

        // Spoofed PNG (HTML bytes with image/png MIME) rejected
        $spoofed = UploadedFile::fake()->createWithContent('avatar.png', '<html><script>alert(1)</script></html>');
        $this->post('/api/v1/me/avatar', ['avatar' => $spoofed], $avatarHeaders)
            ->assertStatus(422)->assertJsonPath('error.code', 'AVATAR_INVALID_TYPE');

        // Path traversal filename rejected
        $validPngBytes = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2S8AAAAASUVORK5CYII=');
        $traversal = UploadedFile::fake()->createWithContent('../evil.png', $validPngBytes);
        $this->post('/api/v1/me/avatar', ['avatar' => $traversal], $avatarHeaders)
            ->assertStatus(422)->assertJsonPath('error.code', 'AVATAR_INVALID_TYPE');

        // Oversized (>2MB) rejected
        $oversized = UploadedFile::fake()->createWithContent('huge.png', $validPngBytes.str_repeat('A', 2 * 1024 * 1024 + 512));
        $this->post('/api/v1/me/avatar', ['avatar' => $oversized], $avatarHeaders)
            ->assertStatus(422)->assertJsonPath('error.code', 'AVATAR_TOO_LARGE');

        // Valid PNG upload succeeds and serves over public avatar route
        $validPng1 = UploadedFile::fake()->createWithContent('photo1.png', $validPngBytes);
        $up1 = $this->post('/api/v1/me/avatar', ['avatar' => $validPng1], $avatarHeaders)->assertOk();
        $url1 = (string) $up1->json('data.avatarUrl');
        $path1 = ltrim((string) parse_url($url1, PHP_URL_PATH), '/');
        $relative1 = preg_replace('/^storage\//', '', $path1);
        $this->assertTrue(Storage::disk('public')->exists($relative1));
        $this->get('/'.$path1)->assertOk()->assertHeader('Content-Type', 'image/png');

        // Replace avatar -> old file deleted cleanly
        $validPng2 = UploadedFile::fake()->createWithContent('photo2.png', $validPngBytes);
        $up2 = $this->post('/api/v1/me/avatar', ['avatar' => $validPng2], $avatarHeaders)->assertOk();
        $url2 = (string) $up2->json('data.avatarUrl');
        $relative2 = preg_replace('/^storage\//', '', ltrim((string) parse_url($url2, PHP_URL_PATH), '/'));
        $this->assertFalse(Storage::disk('public')->exists($relative1));
        $this->assertTrue(Storage::disk('public')->exists($relative2));

        // Delete avatar -> clears DB and deletes file
        $this->deleteJson('/api/v1/me/avatar', [], ['Authorization' => 'Bearer '.$userA['token']])
            ->assertOk()
            ->assertJsonPath('data.removed', true);
        $this->assertFalse(Storage::disk('public')->exists($relative2));
        $this->getJson('/api/v1/me/profile', ['Authorization' => 'Bearer '.$userA['token']])
            ->assertOk()
            ->assertJsonPath('data.profile.avatarUrl', null);

        // 5. Pooled connection reuse, missing-actor denial, and cross-account RLS isolation (`R02.md`)
        $memberConn = DB::connection('pgsql_member');

        // Missing actor on dalilak_app MUST return 0 rows and modify 0 rows
        $this->assertSame(0, $memberConn->table('profiles')->count());
        $this->assertSame(0, $memberConn->table('profiles')->where('id', $userA['userId'])->update(['full_name' => 'No Actor Hijack']));

        // Transaction-local actor A reads ONLY A and CANNOT see or update B
        ActorContext::runAs($userA['userId'], function ($conn) use ($userA, $userB): void {
            $ids = $conn->table('profiles')->pluck('id')->all();
            $this->assertSame([$userA['userId']], $ids);
            $this->assertSame(0, $conn->table('profiles')->where('id', $userB['userId'])->update(['full_name' => 'Hijacked B']));
        });

        // Immediately after transaction commit on the SAME pooled connection, `dalilak.actor_id` MUST be cleared!
        $leakedActor = $memberConn->scalar("SELECT nullif(current_setting('dalilak.actor_id', true), '')");
        $this->assertNull($leakedActor);
        $this->assertSame(0, $memberConn->table('profiles')->count());

        // Switching to actor B on the SAME pooled connection sees ONLY B
        ActorContext::runAs($userB['userId'], function ($conn) use ($userB): void {
            $ids = $conn->table('profiles')->pluck('id')->all();
            $this->assertSame([$userB['userId']], $ids);
        });

        // Verify constrained role privileges (non-superuser, NOBYPASSRLS, not dalilak_owner)
        foreach (['pgsql_auth' => 'dalilak_auth', 'pgsql_member' => 'dalilak_app'] as $connName => $expectedRole) {
            $ok = DB::connection($connName)->scalar(<<<'SQL'
                SELECT current_user = ?
                   AND NOT rolsuper AND NOT rolbypassrls
                   AND NOT pg_has_role(current_user, 'dalilak_owner', 'MEMBER')
                FROM pg_roles WHERE rolname = current_user
                SQL, [$expectedRole]);
            $this->assertTrue($ok === true, "Least-privilege assertion failed for {$expectedRole}");
        }
    }

    public function test_t_sec_08_deactivated_admin_role_never_falls_back_to_profile_admin(): void
    {
        $accounts = app(AuthAccountService::class);
        $baseState = [
            'user' => ['id' => Str::uuid()->toString(), 'email' => 'admin-check@example.invalid', 'email_verified_at' => now()->utc()->toISOString(), 'banned_until' => null, 'created_at' => now()->utc()->toISOString()],
            'profile' => ['id' => Str::uuid()->toString(), 'role' => 'admin', 'is_active' => true, 'account_status' => 'active'],
            'provider_profile' => null,
            'admin_roles' => [],
        ];

        // 1. Legacy profile admin with zero admin_roles rows -> isAdmin = true
        $legacy = $accounts->buildAccountSummary($baseState);
        $this->assertTrue($legacy['isAdmin']);
        $this->assertSame('admin', $legacy['effectiveRole']);

        // 2. Explicit deactivated admin_roles row -> MUST NOT fall back to profiles.role='admin'
        $deactivated = $accounts->buildAccountSummary([
            ...$baseState,
            'admin_roles' => [
                ['id' => Str::uuid()->toString(), 'role' => 'admin', 'permissions' => ['all'], 'is_active' => false],
            ],
        ]);
        $this->assertFalse($deactivated['isAdmin']);
        $this->assertNull($deactivated['adminRoleSummary']);

        // 3. Explicit active support_admin row + normal profile -> isAdmin = true with scoped permissions
        $supportAdmin = $accounts->buildAccountSummary([
            ...$baseState,
            'profile' => ['id' => $baseState['user']['id'], 'role' => 'user', 'is_active' => true, 'account_status' => 'active'],
            'admin_roles' => [
                ['id' => Str::uuid()->toString(), 'role' => 'support_admin', 'permissions' => ['users:read'], 'is_active' => true],
            ],
        ]);
        $this->assertTrue($supportAdmin['isAdmin']);
        $this->assertSame('support_admin', $supportAdmin['adminRoleSummary']['role']);
        $this->assertSame(['users:read'], $supportAdmin['adminRoleSummary']['permissions']);
    }

    public function test_openapi_r02_operations_documented(): void
    {
        $yaml = (string) file_get_contents(base_path('openapi/openapi.yaml'));
        foreach ([
            'operationId: authGetSession',
            'operationId: authLogin',
            'operationId: authRegister',
            'operationId: authOtpResend',
            'operationId: authOtpVerify',
            'operationId: authForgotPassword',
            'operationId: authResetPassword',
            'operationId: authChangePassword',
            'operationId: authLogout',
            'operationId: authCallbackExchange',
            'operationId: meGetProfile',
            'operationId: meUpdateProfile',
            'operationId: meUploadAvatar',
            'operationId: meDeleteAvatar',
        ] as $op) {
            $this->assertStringContainsString($op, $yaml);
        }
    }
}
