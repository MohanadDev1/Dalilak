<?php

namespace App\Support;

/**
 * Authoritative Server-Side Hierarchical Admin RBAC Engine (`F-050`, `T-ADM-01`).
 *
 * Exact 1:1 PHP parity with `src/features/admin/lib/admin-rbac.ts` and latest SQL
 * (`public.has_admin_permission`, `public.is_super_admin`, `public.is_active_admin`).
 *
 * Security Invariants:
 * 1. Hierarchy rank: `super_admin` (3) > `admin` (2) > `support_admin` (1).
 * 2. Deactivated explicit `admin_roles` row NEVER falls back to legacy `profiles.role === 'admin'`.
 * 3. `roles:manage` is strictly `super_admin` (or legacy profile-only admin) exclusive.
 * 4. High-sensitivity domains (`identity:review`, `disputes:*`, `reports:*`, `trust:*`)
 *    are strictly OPT-IN for explicit `admin` and `support_admin` — NEVER implied by
 *    `role === 'admin'`, `all`, `*`, `requests:*`, or `providers:*`.
 * 5. Write implies read within the SAME non-sensitive domain for `support_admin`.
 */
final class AdminRbac
{
    public const ROLE_RANK = [
        'super_admin' => 3,
        'admin' => 2,
        'support_admin' => 1,
    ];

    public const IMPLIED_READ_BY_WRITE = [
        'users:read' => ['users:manage'],
        'categories:read' => ['categories:manage'],
        'providers:read' => ['providers:verify', 'providers:manage'],
        'services:read' => ['services:manage'],
        'requests:read' => ['requests:manage'],
        'reviews:read' => ['reviews:manage'],
        'settings:read' => ['settings:manage'],
    ];

    public const SENSITIVE_CAPABILITY_IMPLICATIONS = [
        'identity:review' => ['identity:review'],
        'disputes:read' => ['disputes:read', 'disputes:manage', 'disputes:resolve'],
        'disputes:manage' => ['disputes:manage', 'disputes:resolve'],
        'disputes:resolve' => ['disputes:resolve'],
        'reports:read' => ['reports:read', 'reports:manage'],
        'reports:manage' => ['reports:manage'],
        'trust:read' => ['trust:read', 'trust:manage', 'trust:approve'],
        'trust:manage' => ['trust:manage', 'trust:approve'],
        'trust:approve' => ['trust:approve'],
    ];

    /**
     * Resolves effective role & merged permissions from 0..N `public.admin_roles` rows
     * alongside `public.profiles.role`.
     *
     * @param  array<int, array<string, mixed>>  $rows
     * @return array{role: string, permissions: list<string>, isExplicitAdmin: bool, isLegacyProfileAdmin: bool, isSuperAdmin: bool}|null
     */
    public static function resolveAdminRoleAssignment(array $rows, ?string $profileRole): ?array
    {
        $activeRows = array_values(array_filter(
            $rows,
            static fn ($row): bool => is_array($row)
                && ($row['is_active'] ?? false) === true
                && array_key_exists(self::normalizeToken((string) ($row['role'] ?? '')), self::ROLE_RANK),
        ));

        if ($activeRows !== []) {
            $highestRole = 'support_admin';
            $highestRank = 0;
            $permissionSet = [];

            foreach ($activeRows as $row) {
                $normalizedRole = self::normalizeToken((string) ($row['role'] ?? ''));
                $rank = self::ROLE_RANK[$normalizedRole] ?? 0;
                if ($rank > $highestRank) {
                    $highestRank = $rank;
                    $highestRole = $normalizedRole;
                }

                if (is_array($row['permissions'] ?? null)) {
                    foreach ($row['permissions'] as $perm) {
                        if (is_string($perm)) {
                            $p = self::normalizeToken($perm);
                            if ($p !== '') {
                                $permissionSet[$p] = true;
                            }
                        }
                    }
                }
            }

            return [
                'role' => $highestRole,
                'permissions' => array_keys($permissionSet),
                'isExplicitAdmin' => true,
                'isLegacyProfileAdmin' => false,
                'isSuperAdmin' => $highestRole === 'super_admin',
            ];
        }

        // CRITICAL: If explicit `admin_roles` rows exist and NONE are active, NEVER fall back
        // to legacy `profiles.role = 'admin'`.
        if ($rows !== []) {
            return null;
        }

        if (self::normalizeToken($profileRole) === 'admin') {
            return [
                'role' => 'admin',
                'permissions' => ['all'],
                'isExplicitAdmin' => false,
                'isLegacyProfileAdmin' => true,
                'isSuperAdmin' => true,
            ];
        }

        return null;
    }

    /**
     * Resolves an active admin subject directly from `auth_account_state` (loaded by RequireActiveSession).
     *
     * @param  array<string, mixed>|null  $state
     * @return array{userId: string, role: string, permissions: list<string>, isActive: bool, isExplicitAdmin: bool, isLegacyProfileAdmin: bool, isSuperAdmin: bool}|null
     */
    public static function resolveFromAccountState(?array $state): ?array
    {
        if (! is_array($state)) {
            return null;
        }

        $user = is_array($state['user'] ?? null) ? $state['user'] : null;
        $profile = is_array($state['profile'] ?? null) ? $state['profile'] : null;
        if ($user === null || $profile === null) {
            return null;
        }

        if (($profile['is_active'] ?? false) !== true || ($profile['account_status'] ?? 'suspended') === 'suspended') {
            return null;
        }

        $adminRoles = is_array($state['admin_roles'] ?? null) ? $state['admin_roles'] : [];
        $assignment = self::resolveAdminRoleAssignment($adminRoles, is_string($profile['role'] ?? null) ? $profile['role'] : null);
        if ($assignment === null) {
            return null;
        }

        return [
            'userId' => (string) ($user['id'] ?? ''),
            'role' => $assignment['role'],
            'permissions' => $assignment['permissions'],
            'isActive' => true,
            'isExplicitAdmin' => $assignment['isExplicitAdmin'],
            'isLegacyProfileAdmin' => $assignment['isLegacyProfileAdmin'],
            'isSuperAdmin' => $assignment['isSuperAdmin'],
        ];
    }

    /**
     * @param  array{role?: string, isActive?: bool, isLegacyProfileAdmin?: bool}  $admin
     */
    public static function isSuperAdminContext(array $admin): bool
    {
        if (($admin['isActive'] ?? false) !== true) {
            return false;
        }

        $normalizedRole = self::normalizeToken($admin['role'] ?? '');
        if ($normalizedRole === 'super_admin') {
            return true;
        }

        if ($normalizedRole === 'admin' && ($admin['isLegacyProfileAdmin'] ?? false) === true) {
            return true;
        }

        return false;
    }

    /**
     * @param  array{role?: string, permissions?: array<int, string>, isActive?: bool, isLegacyProfileAdmin?: bool}  $admin
     */
    public static function hasPermission(array $admin, string $permission): bool
    {
        if (($admin['isActive'] ?? false) !== true) {
            return false;
        }

        $target = self::normalizeToken($permission);
        if ($target === '') {
            return false;
        }

        if ($target === 'roles:manage') {
            return self::isSuperAdminContext($admin);
        }

        if (array_key_exists($target, self::SENSITIVE_CAPABILITY_IMPLICATIONS)) {
            if (self::isSuperAdminContext($admin)) {
                return true;
            }

            $roleForSensitive = self::normalizeToken($admin['role'] ?? '');
            if ($roleForSensitive !== 'admin' && $roleForSensitive !== 'support_admin') {
                return false;
            }

            $allowed = self::SENSITIVE_CAPABILITY_IMPLICATIONS[$target];
            foreach ((array) ($admin['permissions'] ?? []) as $perm) {
                if (is_string($perm) && in_array(self::normalizeToken($perm), $allowed, true)) {
                    return true;
                }
            }

            return false;
        }

        $normalizedRole = self::normalizeToken($admin['role'] ?? '');
        if ($normalizedRole === 'super_admin' || $normalizedRole === 'admin') {
            return true;
        }

        if ($normalizedRole !== 'support_admin') {
            return false;
        }

        $normalizedPerms = [];
        foreach ((array) ($admin['permissions'] ?? []) as $perm) {
            if (is_string($perm)) {
                $p = self::normalizeToken($perm);
                if ($p !== '') {
                    $normalizedPerms[$p] = true;
                }
            }
        }

        if (isset($normalizedPerms['all']) || isset($normalizedPerms['*']) || isset($normalizedPerms[$target])) {
            return true;
        }

        $impliedBy = self::IMPLIED_READ_BY_WRITE[$target] ?? null;
        if ($impliedBy !== null) {
            foreach ($impliedBy as $higherPerm) {
                if (isset($normalizedPerms[$higherPerm])) {
                    return true;
                }
            }
        }

        return false;
    }

    /**
     * @param  array{role?: string, permissions?: array<int, string>, isActive?: bool, isLegacyProfileAdmin?: bool}  $admin
     * @param  list<string>  $permissions
     */
    public static function hasAnyPermission(array $admin, array $permissions): bool
    {
        foreach ($permissions as $perm) {
            if (self::hasPermission($admin, $perm)) {
                return true;
            }
        }

        return false;
    }

    /**
     * Pure domain hierarchy policy for suspending or reactivating a target account.
     *
     * @param  array{userId: string, role: string, permissions?: array<int, string>, isActive: bool, isLegacyProfileAdmin?: bool}  $actor
     * @param  array{userId: string, profileRole?: ?string, activeAdminRoles?: array<int, array<string, mixed>>}  $target
     * @return array{allowed: bool, reason?: string, targetIsAdmin?: bool, targetIsSuperAdmin?: bool}
     */
    public static function evaluateAccountStatusModeration(array $actor, array $target, string $nextStatus): array
    {
        if (! self::hasPermission($actor, 'users:manage')) {
            return ['allowed' => false, 'reason' => 'insufficient_permission'];
        }

        if ($actor['userId'] === $target['userId'] && $nextStatus === 'suspended') {
            return ['allowed' => false, 'reason' => 'self_suspension'];
        }

        $activeTargetRoles = array_values(array_filter(
            (array) ($target['activeAdminRoles'] ?? []),
            static fn ($row): bool => is_array($row) && ($row['is_active'] ?? false) === true,
        ));
        $targetProfileRole = self::normalizeToken($target['profileRole'] ?? '');
        $targetIsAdmin = $targetProfileRole === 'admin' || $activeTargetRoles !== [];
        $targetHasSuperAdmin = false;
        foreach ($activeTargetRoles as $row) {
            if (self::normalizeToken((string) ($row['role'] ?? '')) === 'super_admin') {
                $targetHasSuperAdmin = true;
                break;
            }
        }
        $targetIsSuperAdmin = $targetHasSuperAdmin || ($targetProfileRole === 'admin' && $activeTargetRoles === []);

        if ($targetIsAdmin && ! self::isSuperAdminContext($actor)) {
            return ['allowed' => false, 'reason' => 'admin_target_requires_super_admin'];
        }

        return [
            'allowed' => true,
            'targetIsAdmin' => $targetIsAdmin,
            'targetIsSuperAdmin' => $targetIsSuperAdmin,
        ];
    }

    /**
     * Neutralizes spreadsheet formula injection (`=`, `+`, `-`, `@`, `\t`, `\r`, `\n`)
     * for safe RFC-4180 CSV exports (`T-ADM-03`, `T-ADM-15`).
     */
    public static function escapeCsvCell(mixed $value): string
    {
        if ($value === null) {
            return '""';
        }
        $str = is_bool($value) ? ($value ? 'true' : 'false') : (string) $value;
        $str = str_replace(["\r\n", "\r", "\n"], ' ', $str);
        if ($str !== '' && preg_match('/^[\t\x0B\x0C ]*[=+\-@]/u', $str) === 1) {
            $str = "'".$str;
        }
        $escaped = str_replace('"', '""', $str);

        return '"'.$escaped.'"';
    }

    public static function normalizeToken(?string $value): string
    {
        return strtolower(trim((string) ($value ?? '')));
    }
}
