<?php

namespace Database\Seeders;

use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use RuntimeException;

/**
 * Deterministic isolated synthetic admin fixtures for R05 PHPUnit verification (`dalilak_test` ONLY).
 *
 * Strictly uses `@example.invalid` addresses and deterministic `00000000-0000-4005-*` UUIDs.
 * Seeds ZERO published providers or services so R03 catalog assertion counts remain completely untouched.
 */
final class R05SyntheticFixtureSeeder extends Seeder
{
    public const PASSWORD = 'R05FixturePass123';

    public const USERS = [
        'payments_admin' => [
            'id' => '00000000-0000-4005-8000-000000000001',
            'email' => 'r05-payments-admin@example.invalid',
            'full_name' => 'R05 Payments Read-Only Admin',
            'role' => 'admin',
            'admin_role' => 'support_admin',
            'permissions' => ['payments:read', 'requests:read'],
        ],
        'super_admin' => [
            'id' => '00000000-0000-4005-8000-000000000002',
            'email' => 'r05-super-admin@example.invalid',
            'full_name' => 'R05 Super Admin Read-Only On Receipts',
            'role' => 'admin',
            'admin_role' => 'super_admin',
            'permissions' => ['payments:read', 'requests:read', 'providers:read'],
        ],
        'providers_only_admin' => [
            'id' => '00000000-0000-4005-8000-000000000003',
            'email' => 'r05-providers-only-admin@example.invalid',
            'full_name' => 'R05 Providers Only Admin No Payments',
            'role' => 'admin',
            'admin_role' => 'support_admin',
            'permissions' => ['providers:read'],
        ],
    ];

    public function run(): void
    {
        self::seed();
    }

    public static function seed(?string $connection = null): void
    {
        $connName = $connection ?? config('database.default');
        $db = DB::connection($connName);

        if (
            ! app()->environment('local', 'testing')
            || $db->getDriverName() !== 'pgsql'
            || $db->getDatabaseName() !== 'dalilak_test'
        ) {
            throw new RuntimeException('R05SyntheticFixtureSeeder may only run on isolated dalilak_test.');
        }

        $now = now()->utc()->toISOString();
        $passwordHash = Hash::make(self::PASSWORD);

        $db->transaction(function () use ($db, $now, $passwordHash): void {
            foreach (self::USERS as $u) {
                $db->table('users')->upsert([
                    'id' => $u['id'],
                    'email' => $u['email'],
                    'email_verified_at' => $now,
                    'password' => $passwordHash,
                    'banned_until' => null,
                    'created_at' => $now,
                    'updated_at' => $now,
                ], ['id'], ['email', 'email_verified_at', 'password', 'banned_until', 'updated_at']);

                $db->table('profiles')->upsert([
                    'id' => $u['id'],
                    'full_name' => $u['full_name'],
                    'email' => $u['email'],
                    'role' => $u['role'],
                    'preferred_locale' => 'ar',
                    'is_active' => true,
                    'account_status' => 'active',
                    'city' => 'صنعاء',
                    'area' => 'حدة',
                    'terms_accepted_at' => $now,
                    'terms_version' => '2026-12-v1',
                    'service_policy_version' => '2026-12-v1',
                    'created_at' => $now,
                    'updated_at' => $now,
                ], ['id'], ['full_name', 'email', 'role', 'is_active', 'account_status', 'updated_at']);

                $permsLiteral = '{'.implode(',', $u['permissions']).'}';
                $db->statement(
                    'INSERT INTO public.admin_roles (user_id, role, permissions, is_active, created_at, updated_at)
                     VALUES (?::uuid, ?, ?::text[], true, ?::timestamptz, ?::timestamptz)
                     ON CONFLICT (user_id) DO UPDATE
                     SET role = EXCLUDED.role,
                         permissions = EXCLUDED.permissions,
                         is_active = true,
                         updated_at = EXCLUDED.updated_at',
                    [$u['id'], $u['admin_role'], $permsLiteral, $now, $now],
                );
            }
        });
    }
}
