<?php

namespace App\Services;

use App\Mail\OtpCodeMail;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Str;
use RuntimeException;
use Throwable;

final class OtpService
{
    private const PLACEHOLDER_SECRETS = [
        'your-otp-hash-secret-here',
        'changeme',
    ];

    private const DEV_FALLBACK_SECRET = 'dalilak-local-dev-only-otp-hmac-secret-do-not-use-in-production';

    public function __construct(
        private readonly AuthAccountService $accounts,
        private readonly LocalTestMailbox $mailbox,
    ) {}

    /**
     * Looks up auth user summary via audited `public.get_auth_user_for_otp(p_email)`.
     *
     * @return array{user_id: string, email: string, email_confirmed_at: string|null}|null
     */
    public function lookupUserByEmail(string $email): ?array
    {
        $normalized = strtolower(trim($email));
        $rows = DB::connection('pgsql_auth')->select(
            'SELECT user_id, email, email_confirmed_at FROM public.get_auth_user_for_otp(?)',
            [$normalized],
        );

        if ($rows === []) {
            return null;
        }

        $row = $rows[0];

        return [
            'user_id' => (string) $row->user_id,
            'email' => (string) $row->email,
            'email_confirmed_at' => $row->email_confirmed_at !== null ? (string) $row->email_confirmed_at : null,
        ];
    }

    /**
     * Generates a 4-digit OTP, stores ONLY its salted HMAC-SHA256 hash in
     * `public.email_otp_challenges`, enforces 60s cooldown & 5/hr ceiling,
     * invalidates prior unconsumed challenges for the same email+purpose,
     * and emails ONLY the 4-digit code (never logs plaintext OTPs).
     *
     * @return array{ok: true, email: string, cooldownSeconds: int, expiryMinutes: int}|array{ok: false, code: string}
     */
    public function issueAndSend(
        string $email,
        string $purpose,
        string $locale = 'ar',
        bool $skipUserLookup = false,
    ): array {
        $normalizedEmail = strtolower(trim($email));
        $safeLocale = $locale === 'en' ? 'en' : 'ar';

        if (! $skipUserLookup) {
            $userSummary = $this->lookupUserByEmail($normalizedEmail);
            if ($userSummary === null) {
                return ['ok' => false, 'code' => 'USER_NOT_FOUND'];
            }

            if ($purpose === 'signup' && $userSummary['email_confirmed_at'] !== null) {
                return ['ok' => false, 'code' => 'EMAIL_ALREADY_REGISTERED'];
            }

            $state = $this->accounts->getAccountState($userSummary['user_id']);
            if (! $this->accounts->isAccountActive($state)) {
                return ['ok' => false, 'code' => 'ACCOUNT_DEACTIVATED'];
            }
        }

        $conn = DB::connection('pgsql_auth');
        $hourlyLimit = (int) config('dalilak.auth.otp_hourly_send_limit', 5);
        $cooldownSeconds = (int) config('dalilak.auth.otp_resend_cooldown_seconds', 60);
        $ttlMinutes = (int) config('dalilak.auth.otp_ttl_minutes', 5);
        $maxAttempts = (int) config('dalilak.auth.otp_max_attempts', 5);

        $now = now()->utc();
        $oneHourAgo = $now->copy()->subHour();

        $recentRows = collect($conn->select(
            'SELECT id, created_at, purpose FROM app_private.otp_get_recent_challenges(?, ?, ?)',
            [$normalizedEmail, $oneHourAgo->toISOString(), $hourlyLimit + 1],
        ));

        if ($recentRows->count() >= $hourlyLimit) {
            return ['ok' => false, 'code' => 'RATE_LIMITED'];
        }

        $latestSamePurpose = $recentRows->firstWhere('purpose', $purpose);
        if ($latestSamePurpose !== null) {
            $createdAt = Carbon::parse((string) $latestSamePurpose->created_at)->utc();
            $elapsed = $createdAt->diffInSeconds($now, false);
            if ($elapsed < $cooldownSeconds) {
                return ['ok' => false, 'code' => 'RATE_LIMITED'];
            }
        }

        $otpLength = (int) config('dalilak.auth.otp_length', 4);
        $code = str_pad((string) random_int(0, (10 ** $otpLength) - 1), $otpLength, '0', STR_PAD_LEFT);
        $salt = bin2hex(random_bytes(16));
        $codeHash = $this->computeHash($salt, $normalizedEmail, $purpose, $code);
        $challengeId = Str::uuid()->toString();
        $expiresAt = $now->copy()->addMinutes($ttlMinutes);

        // Atomically invalidates prior unconsumed challenges for this email+purpose and inserts the new hash
        $conn->selectOne(
            'SELECT app_private.otp_replace_and_insert_challenge(?::uuid, ?, ?, ?, ?, ?::smallint, ?::timestamptz, ?::timestamptz) AS id',
            [
                $challengeId,
                $normalizedEmail,
                $purpose,
                $codeHash,
                $salt,
                $maxAttempts,
                $expiresAt->toISOString(),
                $now->toISOString(),
            ],
        );

        try {
            Mail::to($normalizedEmail)->send(new OtpCodeMail(
                otpCode: $code,
                purpose: $purpose,
                localeCode: $safeLocale,
                expiryMinutes: $ttlMinutes,
            ));

            $this->mailbox->record($normalizedEmail, $purpose, $code, $safeLocale, $ttlMinutes);
        } catch (Throwable $e) {
            // Roll back challenge row so failed mail delivery never blocks retries
            $conn->selectOne('SELECT app_private.otp_delete_challenge(?::uuid)', [$challengeId]);
            Log::warning('OTP email delivery failed.', [
                'purpose' => $purpose,
                'exception' => $e::class,
            ]);

            return ['ok' => false, 'code' => 'OTP_SEND_FAILED'];
        }

        return [
            'ok' => true,
            'email' => $normalizedEmail,
            'cooldownSeconds' => $cooldownSeconds,
            'expiryMinutes' => $ttlMinutes,
        ];
    }

    /**
     * Atomically verifies a 4-digit OTP challenge via PostgreSQL row-locked
     * `public.verify_or_increment_otp_attempt(p_challenge_id, p_code_hash)`.
     *
     * @return array{ok: true, userId: string, email: string, emailConfirmedAt: string|null}|array{ok: false, code: string}
     */
    public function verify(string $email, string $code, string $purpose): array
    {
        $normalizedEmail = strtolower(trim($email));
        $normalizedCode = trim($code);
        $conn = DB::connection('pgsql_auth');

        $challenge = $conn->selectOne(
            'SELECT id, salt FROM app_private.otp_get_latest_challenge(?, ?)',
            [$normalizedEmail, $purpose],
        );

        if ($challenge === null) {
            return ['ok' => false, 'code' => 'OTP_INVALID'];
        }

        $candidateHash = $this->computeHash(
            (string) $challenge->salt,
            $normalizedEmail,
            $purpose,
            $normalizedCode,
        );

        $rows = $conn->select(
            'SELECT status, attempts, max_attempts, consumed_at FROM public.verify_or_increment_otp_attempt(?, ?)',
            [(string) $challenge->id, $candidateHash],
        );

        if ($rows === []) {
            return ['ok' => false, 'code' => 'OTP_INVALID'];
        }

        $status = (string) ($rows[0]->status ?? 'not_found');
        if ($status === 'not_found' || $status === 'invalid') {
            return ['ok' => false, 'code' => 'OTP_INVALID'];
        }
        if ($status === 'locked' || $status === 'expired') {
            return ['ok' => false, 'code' => 'OTP_EXPIRED'];
        }
        if ($status !== 'matched') {
            return ['ok' => false, 'code' => 'UNKNOWN_AUTH_ERROR'];
        }

        $userSummary = $this->lookupUserByEmail($normalizedEmail);
        if ($userSummary === null) {
            return ['ok' => false, 'code' => 'USER_NOT_FOUND'];
        }

        $state = $this->accounts->getAccountState($userSummary['user_id']);
        if (! $this->accounts->isAccountActive($state)) {
            return ['ok' => false, 'code' => 'ACCOUNT_DEACTIVATED'];
        }

        return [
            'ok' => true,
            'userId' => $userSummary['user_id'],
            'email' => $userSummary['email'],
            'emailConfirmedAt' => $userSummary['email_confirmed_at'],
        ];
    }

    public function computeHash(string $salt, string $normalizedEmail, string $purpose, string $code): string
    {
        return hash_hmac(
            'sha256',
            "{$salt}:{$normalizedEmail}:{$purpose}:{$code}",
            $this->resolveOtpHashSecret(),
        );
    }

    private function resolveOtpHashSecret(): string
    {
        $configured = trim((string) config('dalilak.auth.otp_hash_secret', ''));
        if (strlen($configured) >= 16 && ! in_array(strtolower($configured), self::PLACEHOLDER_SECRETS, true)) {
            return $configured;
        }

        if (! app()->environment('local', 'testing')) {
            throw new RuntimeException('OTP_HASH_SECRET (>= 16 non-placeholder chars) is required outside local/testing.');
        }

        return self::DEV_FALLBACK_SECRET;
    }
}
