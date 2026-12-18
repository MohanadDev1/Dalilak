<?php

namespace App\Services;

use App\Models\PersonalAccessToken;
use App\Models\User;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

final class AuthAccountService
{
    public const SESSION_ABILITY = 'auth:session';

    public const RECOVERY_ABILITY = 'auth:reset-password';

    /**
     * Atomically creates `public.users` + `public.profiles` with server-authoritative
     * consent versions and returns the new UUID.
     */
    public function registerUserAtomic(
        string $email,
        string $passwordHash,
        string $fullName,
        string $preferredLocale,
    ): string {
        $termsVersion = (string) config('dalilak.auth.terms_version', '2026-12-v1');
        $servicePolicyVersion = (string) config('dalilak.auth.service_policy_version', '2026-12-v1');

        $userId = DB::connection('pgsql_auth')->scalar(
            'SELECT app_private.auth_register_user_atomic(?, ?, ?, ?, ?, ?)',
            [
                strtolower(trim($email)),
                $passwordHash,
                trim($fullName),
                $preferredLocale === 'en' ? 'en' : 'ar',
                $termsVersion,
                $servicePolicyVersion,
            ],
        );

        return (string) $userId;
    }

    public function deleteUnconfirmedUser(string $userId): bool
    {
        return (bool) DB::connection('pgsql_auth')->scalar(
            'SELECT app_private.auth_delete_unconfirmed_user(?)',
            [$userId],
        );
    }

    /**
     * Loads complete read-only account state (`user`, `profile`, `provider_profile`, `admin_roles`)
     * via the audited `app_private.auth_get_account_state` helper.
     *
     * @return array<string, mixed>|null
     */
    public function getAccountState(string $userId): ?array
    {
        $raw = DB::connection('pgsql_auth')->scalar(
            'SELECT app_private.auth_get_account_state(?)',
            [$userId],
        );

        if (! is_string($raw) || $raw === '') {
            return null;
        }

        $decoded = json_decode($raw, true);

        return is_array($decoded) ? $decoded : null;
    }

    /**
     * Fail-closed active account verification:
     * missing profile, `is_active !== true`, `account_status === 'suspended'`,
     * or active `banned_until` in the future ALL evaluate to inactive (`false`).
     *
     * @param  array<string, mixed>|null  $state
     */
    public function isAccountActive(?array $state): bool
    {
        if (! is_array($state)) {
            return false;
        }

        $user = $state['user'] ?? null;
        $profile = $state['profile'] ?? null;
        if (! is_array($user) || ! is_array($profile)) {
            return false;
        }

        if (($profile['is_active'] ?? false) !== true) {
            return false;
        }

        if (($profile['account_status'] ?? 'suspended') === 'suspended') {
            return false;
        }

        $bannedUntil = $user['banned_until'] ?? null;
        if (is_string($bannedUntil) && $bannedUntil !== '') {
            try {
                if (Carbon::parse($bannedUntil)->isFuture()) {
                    return false;
                }
            } catch (\Throwable) {
                return false;
            }
        }

        return true;
    }

    /**
     * Computes the normalized session account summary (mirroring Next.js `AuthenticatedAccountContext`
     * and `handleAdminProxy` deactivated-admin fail-closed rules).
     *
     * @param  array<string, mixed>  $state
     * @return array<string, mixed>
     */
    public function buildAccountSummary(array $state): array
    {
        $user = is_array($state['user'] ?? null) ? $state['user'] : [];
        $profile = is_array($state['profile'] ?? null) ? $state['profile'] : null;
        $provider = is_array($state['provider_profile'] ?? null) ? $state['provider_profile'] : null;
        $adminRoles = is_array($state['admin_roles'] ?? null) ? $state['admin_roles'] : [];

        $isAccountActive = $this->isAccountActive($state);

        // Strict RBAC parity (`T-SEC-08`, `proxy.ts`):
        // If ANY explicit `admin_roles` row exists and NONE are active, NEVER fall back
        // to legacy `profiles.role === 'admin'`.
        $hasAnyExplicitAdminRow = count($adminRoles) > 0;
        $activeAdminRows = array_values(array_filter(
            $adminRoles,
            static fn ($row): bool => is_array($row) && ($row['is_active'] ?? false) === true,
        ));
        $hasActiveExplicitAdminRow = count($activeAdminRows) > 0;
        $isLegacyProfileAdmin = ! $hasAnyExplicitAdminRow && (($profile['role'] ?? 'user') === 'admin');
        $isAdmin = $isAccountActive && ($hasActiveExplicitAdminRow || $isLegacyProfileAdmin);

        $effectiveRole = $isAdmin ? 'admin' : (string) ($profile['role'] ?? 'user');

        $highestAdminRole = null;
        $mergedPermissions = [];
        if ($hasActiveExplicitAdminRow) {
            $rank = ['support_admin' => 1, 'admin' => 2, 'super_admin' => 3];
            $bestRank = 0;
            foreach ($activeAdminRows as $row) {
                $r = (string) ($row['role'] ?? 'support_admin');
                if (($rank[$r] ?? 0) > $bestRank) {
                    $bestRank = $rank[$r] ?? 0;
                    $highestAdminRole = $r;
                }
                if (is_array($row['permissions'] ?? null)) {
                    foreach ($row['permissions'] as $perm) {
                        if (is_string($perm) && $perm !== '') {
                            $mergedPermissions[$perm] = true;
                        }
                    }
                }
            }
        } elseif ($isLegacyProfileAdmin) {
            $highestAdminRole = 'super_admin';
            $mergedPermissions['all'] = true;
        }

        return [
            'userId' => (string) ($user['id'] ?? ''),
            'email' => (string) ($user['email'] ?? ''),
            'emailConfirmedAt' => $user['email_verified_at'] ?? null,
            'createdAt' => $user['created_at'] ?? null,
            'profile' => $profile,
            'providerProfile' => $provider,
            'hasProviderProfile' => $provider !== null,
            'canActivateProviderProfile' => $provider === null && $isAccountActive,
            'isAccountActive' => $isAccountActive,
            'isAdmin' => $isAdmin,
            'effectiveRole' => $effectiveRole,
            'adminRoles' => array_map(static fn ($row): array => [
                'id' => (string) ($row['id'] ?? ''),
                'role' => (string) ($row['role'] ?? 'admin'),
                'is_active' => (bool) ($row['is_active'] ?? false),
            ], $adminRoles),
            'adminRoleSummary' => $isAdmin ? [
                'role' => $highestAdminRole,
                'permissions' => array_keys($mergedPermissions),
                'isActive' => true,
            ] : null,
        ];
    }

    public function revokeAllSessions(string $userId): void
    {
        DB::connection('pgsql_auth')->select(
            'SELECT public.revoke_user_auth_sessions(?)',
            [$userId],
        );
    }

    /**
     * Issues a standard per-device Sanctum session token (`auth:session`) for web BFF or Flutter.
     *
     * @return array{token: string, tokenType: string, expiresAt: string, deviceName: string, tokenId: int}
     */
    public function issueSessionToken(User $user, ?string $deviceName = null): array
    {
        $cleanDevice = $this->sanitizeDeviceName($deviceName);
        $ttlMinutes = (int) config('dalilak.auth.session_token_ttl_minutes', 10080);
        $expiresAt = now()->utc()->addMinutes($ttlMinutes);

        $newToken = $user->createToken($cleanDevice, [self::SESSION_ABILITY], $expiresAt);

        return [
            'token' => $newToken->plainTextToken,
            'tokenType' => 'Bearer',
            'expiresAt' => $expiresAt->toISOString(),
            'deviceName' => $cleanDevice,
            'tokenId' => (int) $newToken->accessToken->getKey(),
        ];
    }

    /**
     * Issues a short-lived scoped recovery token (`auth:reset-password`, 15-min TTL)
     * strictly isolated from normal session routes.
     *
     * @return array{recoveryToken: string, tokenType: string, expiresAt: string}
     */
    public function issueRecoveryToken(User $user): array
    {
        // Invalidate any previous unconsumed recovery tokens for this user
        PersonalAccessToken::query()
            ->where('tokenable_id', $user->id)
            ->where('name', 'password-recovery')
            ->delete();

        $ttlMinutes = (int) config('dalilak.auth.recovery_token_ttl_minutes', 15);
        $expiresAt = now()->utc()->addMinutes($ttlMinutes);

        $newToken = $user->createToken('password-recovery', [self::RECOVERY_ABILITY], $expiresAt);

        return [
            'recoveryToken' => $newToken->plainTextToken,
            'tokenType' => 'Bearer',
            'expiresAt' => $expiresAt->toISOString(),
        ];
    }

    /**
     * Issues a single-use signed callback token stored hashed inside `app_private.auth_callback_tokens`.
     *
     * @return array{token: string, purpose: string, expiresAt: string}
     */
    public function issueCallbackToken(string $userId, string $purpose): array
    {
        $rawToken = bin2hex(random_bytes(32));
        $tokenHash = hash('sha256', $rawToken);
        $ttlMinutes = (int) config('dalilak.auth.callback_token_ttl_minutes', 15);
        $expiresAt = now()->utc()->addMinutes($ttlMinutes);

        DB::connection('pgsql_auth')->table('app_private.auth_callback_tokens')->insert([
            'id' => Str::uuid()->toString(),
            'user_id' => $userId,
            'purpose' => $purpose,
            'token_hash' => $tokenHash,
            'expires_at' => $expiresAt->toISOString(),
            'consumed_at' => null,
            'created_at' => now()->utc()->toISOString(),
        ]);

        return [
            'token' => $rawToken,
            'purpose' => $purpose,
            'expiresAt' => $expiresAt->toISOString(),
        ];
    }

    /**
     * Atomically consumes a single-use callback token (preventing replay attacks).
     *
     * @return array{id: string, user_id: string, purpose: string}|null
     */
    public function consumeCallbackToken(string $rawToken, ?string $expectedPurpose = null): ?array
    {
        $trimmed = trim($rawToken);
        if ($trimmed === '' || strlen($trimmed) > 256) {
            return null;
        }

        $tokenHash = hash('sha256', $trimmed);
        $params = [$tokenHash];
        $purposeSql = '';
        if ($expectedPurpose !== null && $expectedPurpose !== '') {
            $purposeSql = ' AND purpose = ?';
            $params[] = $expectedPurpose;
        }

        $rows = DB::connection('pgsql_auth')->select(
            "UPDATE app_private.auth_callback_tokens
             SET consumed_at = timezone('utc', now())
             WHERE token_hash = ?
               AND consumed_at IS NULL
               AND expires_at > timezone('utc', now())
               {$purposeSql}
             RETURNING id, user_id, purpose",
            $params,
        );

        if ($rows === []) {
            return null;
        }

        $row = $rows[0];

        return [
            'id' => (string) $row->id,
            'user_id' => (string) $row->user_id,
            'purpose' => (string) $row->purpose,
        ];
    }

    public function sanitizeDeviceName(?string $deviceName): string
    {
        $clean = preg_replace('/[^A-Za-z0-9._:@ -]/', '', trim((string) $deviceName)) ?? '';
        $clean = trim(substr($clean, 0, 80));

        return $clean !== '' ? $clean : 'web-bff';
    }
}
