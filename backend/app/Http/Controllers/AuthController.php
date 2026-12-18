<?php

namespace App\Http\Controllers;

use App\Models\PersonalAccessToken;
use App\Models\User;
use App\Services\AuthAccountService;
use App\Services\OtpService;
use App\Support\PasswordPolicy;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;

final class AuthController
{
    public function __construct(
        private readonly AuthAccountService $accounts,
        private readonly OtpService $otp,
    ) {}

    /**
     * GET /api/v1/auth/session
     */
    public function session(Request $request): JsonResponse
    {
        /** @var array<string, mixed> $state */
        $state = $request->attributes->get('auth_account_state');
        /** @var PersonalAccessToken $token */
        $token = $request->attributes->get('auth_access_token');

        $summary = $this->accounts->buildAccountSummary($state);

        return $this->ok($request, [
            ...$summary,
            'token' => [
                'id' => (int) $token->getKey(),
                'name' => (string) $token->name,
                'abilities' => is_array($token->abilities) ? $token->abilities : [],
                'expiresAt' => $token->expires_at?->utc()->toISOString(),
            ],
        ]);
    }

    /**
     * POST /api/v1/auth/login
     */
    public function login(Request $request): JsonResponse
    {
        $en = $this->prefersEnglish($request);
        $validated = $request->validate([
            'email' => ['required', 'string', 'email', 'max:320'],
            'password' => ['required', 'string', 'min:1', 'max:128'],
            'deviceName' => ['sometimes', 'nullable', 'string', 'max:80'],
        ]);

        $email = strtolower(trim((string) $validated['email']));
        $password = (string) $validated['password'];

        /** @var User|null $user */
        $user = User::query()->where('email', $email)->first();
        $storedHash = $user !== null && is_string($user->getRawOriginal('password'))
            ? (string) $user->getRawOriginal('password')
            : null;
        if ($user === null || ! PasswordPolicy::verifyHash($password, $storedHash)) {
            return $this->error(
                $request,
                401,
                'INVALID_CREDENTIALS',
                $en ? 'Invalid email or password.' : 'البريد الإلكتروني أو كلمة المرور غير صحيحة.',
            );
        }

        if ($user->email_verified_at === null) {
            return $this->error(
                $request,
                403,
                'EMAIL_NOT_CONFIRMED',
                $en ? 'Please verify your email address with the 4-digit code before signing in.' : 'يرجى تأكيد بريدك الإلكتروني باستخدام رمز التحقق قبل تسجيل الدخول.',
            );
        }

        $state = $this->accounts->getAccountState($user->id);
        if (! $this->accounts->isAccountActive($state)) {
            $this->accounts->revokeAllSessions($user->id);

            return $this->error(
                $request,
                403,
                'ACCOUNT_DEACTIVATED',
                $en ? 'This account has been deactivated or suspended.' : 'تم تعطيل هذا الحساب أو إيقافه.',
            );
        }

        $loginUpdates = ['last_sign_in_at' => now()->utc()];
        if ($storedHash !== null && PasswordPolicy::needsRehash($storedHash)) {
            $loginUpdates['password'] = Hash::make($password);
        }
        $user->forceFill($loginUpdates)->save();
        $issued = $this->accounts->issueSessionToken($user, $validated['deviceName'] ?? null);
        $summary = $this->accounts->buildAccountSummary($state);

        return $this->ok($request, [
            'token' => $issued['token'],
            'tokenType' => $issued['tokenType'],
            'expiresAt' => $issued['expiresAt'],
            'deviceName' => $issued['deviceName'],
            'account' => $summary,
        ]);
    }

    /**
     * POST /api/v1/auth/register
     */
    public function register(Request $request): JsonResponse
    {
        $en = $this->prefersEnglish($request);

        // Explicitly reject privileged fields on registration
        foreach (['role', 'is_active', 'isActive', 'account_status', 'accountStatus', 'terms_version', 'termsVersion', 'service_policy_version', 'servicePolicyVersion', 'email_verified_at'] as $forbidden) {
            if ($request->exists($forbidden)) {
                return $this->error(
                    $request,
                    422,
                    'PRIVILEGED_FIELD_FORBIDDEN',
                    $en ? 'Privileged account fields cannot be supplied by clients.' : 'لا يمكن إرسال حقول الحساب المميزة من العميل.',
                );
            }
        }

        $validated = $request->validate([
            'fullName' => ['required', 'string', 'min:2', 'max:120'],
            'email' => ['required', 'string', 'email', 'max:320'],
            'password' => PasswordPolicy::validationRules(),
            'acceptTerms' => ['required', 'accepted'],
            'preferredLocale' => ['sometimes', 'string', 'in:ar,en'],
        ]);

        $email = strtolower(trim((string) $validated['email']));
        $locale = ($validated['preferredLocale'] ?? ($en ? 'en' : 'ar')) === 'en' ? 'en' : 'ar';

        $existing = $this->otp->lookupUserByEmail($email);
        if ($existing !== null) {
            return $this->error(
                $request,
                409,
                'EMAIL_ALREADY_REGISTERED',
                $en ? 'This email address is already registered.' : 'هذا البريد الإلكتروني مسجل مسبقًا.',
            );
        }

        $passwordHash = Hash::make((string) $validated['password']);
        try {
            $userId = $this->accounts->registerUserAtomic(
                email: $email,
                passwordHash: $passwordHash,
                fullName: trim((string) $validated['fullName']),
                preferredLocale: $locale,
            );
        } catch (\Throwable $e) {
            // Unique email race guard
            if (str_contains($e->getMessage(), '23505')) {
                return $this->error(
                    $request,
                    409,
                    'EMAIL_ALREADY_REGISTERED',
                    $en ? 'This email address is already registered.' : 'هذا البريد الإلكتروني مسجل مسبقًا.',
                );
            }

            return $this->error(
                $request,
                500,
                'UNKNOWN_AUTH_ERROR',
                $en ? 'Could not complete registration.' : 'تعذر إتمام التسجيل حاليًا.',
            );
        }

        $issued = $this->otp->issueAndSend(
            email: $email,
            purpose: 'signup',
            locale: $locale,
            skipUserLookup: true,
        );

        if (! $issued['ok']) {
            // Roll back the unconfirmed shell account if OTP delivery fails (`T-AUTH-05`)
            $this->accounts->deleteUnconfirmedUser($userId);

            return $this->mapOtpError($request, $issued['code'], $en);
        }

        return $this->ok($request, [
            'requiresEmailVerification' => true,
            'email' => $issued['email'],
            'cooldownSeconds' => $issued['cooldownSeconds'],
            'expiryMinutes' => $issued['expiryMinutes'],
        ], 201);
    }

    /**
     * POST /api/v1/auth/otp/resend
     */
    public function resendOtp(Request $request): JsonResponse
    {
        $en = $this->prefersEnglish($request);
        $validated = $request->validate([
            'email' => ['required', 'string', 'email', 'max:320'],
            'purpose' => ['required', 'string', 'in:signup,recovery'],
            'locale' => ['sometimes', 'string', 'in:ar,en'],
        ]);

        $email = strtolower(trim((string) $validated['email']));
        $purpose = (string) $validated['purpose'];
        $locale = ($validated['locale'] ?? ($en ? 'en' : 'ar')) === 'en' ? 'en' : 'ar';

        $issued = $this->otp->issueAndSend($email, $purpose, $locale);
        if (! $issued['ok']) {
            // Anti-enumeration (`T-SEC-07`): identical neutral response for recovery on unknown/suspended email
            if ($purpose === 'recovery' && in_array($issued['code'], ['USER_NOT_FOUND', 'ACCOUNT_DEACTIVATED'], true)) {
                return $this->ok($request, [
                    'email' => $email,
                    'cooldownSeconds' => (int) config('dalilak.auth.otp_resend_cooldown_seconds', 60),
                    'expiryMinutes' => (int) config('dalilak.auth.otp_ttl_minutes', 5),
                ]);
            }

            return $this->mapOtpError($request, $issued['code'], $en);
        }

        return $this->ok($request, [
            'email' => $issued['email'],
            'cooldownSeconds' => $issued['cooldownSeconds'],
            'expiryMinutes' => $issued['expiryMinutes'],
        ]);
    }

    /**
     * POST /api/v1/auth/otp/verify
     */
    public function verifyOtp(Request $request): JsonResponse
    {
        $en = $this->prefersEnglish($request);
        $validated = $request->validate([
            'email' => ['required', 'string', 'email', 'max:320'],
            'code' => ['required', 'string', 'regex:/^\d{4}$/'],
            'purpose' => ['required', 'string', 'in:signup,recovery'],
            'deviceName' => ['sometimes', 'nullable', 'string', 'max:80'],
        ]);

        $email = strtolower(trim((string) $validated['email']));
        $purpose = (string) $validated['purpose'];
        $verified = $this->otp->verify($email, (string) $validated['code'], $purpose);

        if (! $verified['ok']) {
            return $this->mapOtpError($request, $verified['code'], $en);
        }

        /** @var User|null $user */
        $user = User::query()->find($verified['userId']);
        if ($user === null) {
            return $this->error(
                $request,
                404,
                'USER_NOT_FOUND',
                $en ? 'Account not found.' : 'الحساب غير موجود.',
            );
        }

        $state = $this->accounts->getAccountState($user->id);
        if (! $this->accounts->isAccountActive($state)) {
            $this->accounts->revokeAllSessions($user->id);

            return $this->error(
                $request,
                403,
                'ACCOUNT_DEACTIVATED',
                $en ? 'This account has been deactivated or suspended.' : 'تم تعطيل هذا الحساب أو إيقافه.',
            );
        }

        if ($purpose === 'recovery') {
            $recovery = $this->accounts->issueRecoveryToken($user);

            return $this->ok($request, [
                'mode' => 'recovery',
                'recoveryToken' => $recovery['recoveryToken'],
                'tokenType' => $recovery['tokenType'],
                'expiresAt' => $recovery['expiresAt'],
            ]);
        }

        // Confirm email for unconfirmed signup accounts and issue standard session token
        $now = now()->utc();
        $updates = ['last_sign_in_at' => $now];
        if ($user->email_verified_at === null) {
            $updates['email_verified_at'] = $now;
        }
        $user->forceFill($updates)->save();

        $freshState = $this->accounts->getAccountState($user->id) ?? $state;
        $issued = $this->accounts->issueSessionToken($user, $validated['deviceName'] ?? null);

        return $this->ok($request, [
            'mode' => 'signup',
            'token' => $issued['token'],
            'tokenType' => $issued['tokenType'],
            'expiresAt' => $issued['expiresAt'],
            'deviceName' => $issued['deviceName'],
            'account' => $this->accounts->buildAccountSummary($freshState),
        ]);
    }

    /**
     * POST /api/v1/auth/forgot-password
     */
    public function forgotPassword(Request $request): JsonResponse
    {
        $en = $this->prefersEnglish($request);
        $validated = $request->validate([
            'email' => ['required', 'string', 'email', 'max:320'],
            'locale' => ['sometimes', 'string', 'in:ar,en'],
        ]);

        $email = strtolower(trim((string) $validated['email']));
        $locale = ($validated['locale'] ?? ($en ? 'en' : 'ar')) === 'en' ? 'en' : 'ar';

        $issued = $this->otp->issueAndSend($email, 'recovery', $locale);
        if (! $issued['ok']) {
            // Strict anti-enumeration (`T-SEC-07`): never reveal unregistered or suspended accounts
            if (in_array($issued['code'], ['USER_NOT_FOUND', 'ACCOUNT_DEACTIVATED'], true)) {
                return $this->ok($request, [
                    'email' => $email,
                    'cooldownSeconds' => (int) config('dalilak.auth.otp_resend_cooldown_seconds', 60),
                    'expiryMinutes' => (int) config('dalilak.auth.otp_ttl_minutes', 5),
                ]);
            }

            return $this->mapOtpError($request, $issued['code'], $en);
        }

        return $this->ok($request, [
            'email' => $issued['email'],
            'cooldownSeconds' => $issued['cooldownSeconds'],
            'expiryMinutes' => $issued['expiryMinutes'],
        ]);
    }

    /**
     * POST /api/v1/auth/reset-password
     * Requires scoped recovery token (`auth:reset-password`).
     * Updates password, revokes recovery token & ALL prior sessions, and issues one fresh session token.
     */
    public function resetPassword(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'password' => PasswordPolicy::validationRules(),
            'deviceName' => ['sometimes', 'nullable', 'string', 'max:80'],
        ]);

        /** @var User $user */
        $user = $request->user();
        $now = now()->utc();
        $updates = [
            'password' => Hash::make((string) $validated['password']),
            'last_sign_in_at' => $now,
        ];
        if ($user->email_verified_at === null) {
            $updates['email_verified_at'] = $now;
        }
        $user->forceFill($updates)->save();

        // Revoke the recovery token and ALL prior active sessions across every device
        $this->accounts->revokeAllSessions($user->id);

        // Issue a single fresh rotated session token so the user enters their account cleanly
        $issued = $this->accounts->issueSessionToken($user, $validated['deviceName'] ?? null);
        $state = $this->accounts->getAccountState($user->id);

        return $this->ok($request, [
            'updated' => true,
            'token' => $issued['token'],
            'tokenType' => $issued['tokenType'],
            'expiresAt' => $issued['expiresAt'],
            'deviceName' => $issued['deviceName'],
            'account' => $state !== null ? $this->accounts->buildAccountSummary($state) : null,
        ]);
    }

    /**
     * POST /api/v1/auth/change-password
     * Verifies current password WITHOUT terminating session on wrong attempt;
     * on success updates bcrypt hash, revokes prior sessions, and rotates current token.
     */
    public function changePassword(Request $request): JsonResponse
    {
        $en = $this->prefersEnglish($request);
        $validated = $request->validate([
            'currentPassword' => ['required', 'string', 'min:1', 'max:128'],
            'newPassword' => [...PasswordPolicy::validationRules(), 'different:currentPassword'],
            'deviceName' => ['sometimes', 'nullable', 'string', 'max:80'],
        ]);

        /** @var User $user */
        $user = $request->user();
        /** @var PersonalAccessToken $currentToken */
        $currentToken = $request->attributes->get('auth_access_token');

        $storedHash = is_string($user->getRawOriginal('password'))
            ? (string) $user->getRawOriginal('password')
            : null;
        if (! PasswordPolicy::verifyHash((string) $validated['currentPassword'], $storedHash)) {
            $msg = $en
                ? 'The current password is incorrect.'
                : 'كلمة المرور الحالية غير صحيحة.';

            return response()->json([
                'success' => false,
                'error' => [
                    'code' => 'INVALID_CREDENTIALS',
                    'message' => $msg,
                    'fieldErrors' => [
                        'currentPassword' => [$msg],
                    ],
                ],
                'meta' => $this->meta($request),
            ], 422)->header('Cache-Control', 'no-store, max-age=0');
        }

        $deviceName = (string) ($validated['deviceName'] ?? $currentToken->name ?? 'web-bff');
        $user->forceFill([
            'password' => Hash::make((string) $validated['newPassword']),
        ])->save();

        // Revoke all existing tokens (other devices + old current token) and issue a fresh rotated token
        $this->accounts->revokeAllSessions($user->id);
        $rotated = $this->accounts->issueSessionToken($user, $deviceName);

        return $this->ok($request, [
            'updated' => true,
            'token' => $rotated['token'],
            'tokenType' => $rotated['tokenType'],
            'expiresAt' => $rotated['expiresAt'],
            'deviceName' => $rotated['deviceName'],
        ]);
    }

    /**
     * POST /api/v1/auth/logout
     */
    public function logout(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        /** @var PersonalAccessToken $currentToken */
        $currentToken = $request->attributes->get('auth_access_token');

        $allDevices = (bool) $request->boolean('allDevices', false);
        if ($allDevices) {
            $this->accounts->revokeAllSessions($user->id);
        } else {
            $currentToken->delete();
        }

        return $this->ok($request, [
            'revoked' => true,
            'scope' => $allDevices ? 'all' : 'current',
        ]);
    }

    /**
     * POST /api/v1/auth/callback/exchange
     */
    public function callbackExchange(Request $request): JsonResponse
    {
        $en = $this->prefersEnglish($request);
        $validated = $request->validate([
            'token' => ['required', 'string', 'min:16', 'max:256'],
            'type' => ['sometimes', 'nullable', 'string', 'in:signup,recovery,magiclink,email_change'],
            'deviceName' => ['sometimes', 'nullable', 'string', 'max:80'],
        ]);

        $expectedPurpose = $validated['type'] ?? null;
        $consumed = $this->accounts->consumeCallbackToken((string) $validated['token'], $expectedPurpose);
        if ($consumed === null) {
            return $this->error(
                $request,
                401,
                'CALLBACK_FAILED',
                $en ? 'Invalid or expired verification link.' : 'رابط التحقق غير صالح أو منتهي الصلاحية.',
            );
        }

        /** @var User|null $user */
        $user = User::query()->find($consumed['user_id']);
        if ($user === null) {
            return $this->error(
                $request,
                401,
                'CALLBACK_FAILED',
                $en ? 'Invalid or expired verification link.' : 'رابط التحقق غير صالح أو منتهي الصلاحية.',
            );
        }

        $state = $this->accounts->getAccountState($user->id);
        if (! $this->accounts->isAccountActive($state)) {
            $this->accounts->revokeAllSessions($user->id);

            return $this->error(
                $request,
                403,
                'ACCOUNT_DEACTIVATED',
                $en ? 'This account has been deactivated or suspended.' : 'تم تعطيل هذا الحساب أو إيقافه.',
            );
        }

        if ($consumed['purpose'] === 'recovery') {
            $recovery = $this->accounts->issueRecoveryToken($user);

            return $this->ok($request, [
                'mode' => 'recovery',
                'recoveryToken' => $recovery['recoveryToken'],
                'tokenType' => $recovery['tokenType'],
                'expiresAt' => $recovery['expiresAt'],
            ]);
        }

        $now = now()->utc();
        $updates = ['last_sign_in_at' => $now];
        if ($user->email_verified_at === null) {
            $updates['email_verified_at'] = $now;
        }
        $user->forceFill($updates)->save();

        $freshState = $this->accounts->getAccountState($user->id) ?? $state;
        $issued = $this->accounts->issueSessionToken($user, $validated['deviceName'] ?? null);

        return $this->ok($request, [
            'mode' => $consumed['purpose'],
            'token' => $issued['token'],
            'tokenType' => $issued['tokenType'],
            'expiresAt' => $issued['expiresAt'],
            'deviceName' => $issued['deviceName'],
            'account' => $this->accounts->buildAccountSummary($freshState),
        ]);
    }

    private function mapOtpError(Request $request, string $code, bool $en): JsonResponse
    {
        return match ($code) {
            'USER_NOT_FOUND' => $this->error($request, 404, 'USER_NOT_FOUND', $en ? 'No account matches this email.' : 'لا يوجد حساب مرتبط بهذا البريد الإلكتروني.'),
            'EMAIL_ALREADY_REGISTERED' => $this->error($request, 409, 'EMAIL_ALREADY_REGISTERED', $en ? 'This email address is already verified.' : 'هذا البريد الإلكتروني مؤكد مسبقًا.'),
            'ACCOUNT_DEACTIVATED' => $this->error($request, 403, 'ACCOUNT_DEACTIVATED', $en ? 'This account has been deactivated or suspended.' : 'تم تعطيل هذا الحساب أو إيقافه.'),
            'RATE_LIMITED' => $this->error($request, 429, 'RATE_LIMITED', $en ? 'Too many verification code requests. Please wait before trying again.' : 'طلبات كثيرة لرموز التحقق. يرجى الانتظار قبل المحاولة مرة أخرى.'),
            'OTP_EXPIRED' => $this->error($request, 410, 'OTP_EXPIRED', $en ? 'The verification code has expired or exceeded the attempt limit.' : 'انتهت صلاحية رمز التحقق أو تم تجاوز الحد الأقصى للمحاولات.'),
            'OTP_INVALID' => $this->error($request, 422, 'OTP_INVALID', $en ? 'The verification code is invalid.' : 'رمز التحقق غير صحيح.'),
            default => $this->error($request, 503, 'OTP_SEND_FAILED', $en ? 'Unable to send the verification code right now.' : 'تعذر إرسال رمز التحقق حاليًا.'),
        };
    }

    private function prefersEnglish(Request $request): bool
    {
        return $request->getPreferredLanguage(['ar', 'en']) === 'en';
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function ok(Request $request, array $data, int $status = 200): JsonResponse
    {
        return response()->json([
            'success' => true,
            'data' => $data,
            'meta' => $this->meta($request),
        ], $status)->header('Cache-Control', 'no-store, max-age=0');
    }

    private function error(Request $request, int $status, string $code, string $message): JsonResponse
    {
        return response()->json([
            'success' => false,
            'error' => [
                'code' => $code,
                'message' => $message,
            ],
            'meta' => $this->meta($request),
        ], $status)->header('Cache-Control', 'no-store, max-age=0');
    }

    /**
     * @return array{requestId: string}
     */
    private function meta(Request $request): array
    {
        return [
            'requestId' => (string) ($request->attributes->get('request_id') ?? ''),
        ];
    }
}
