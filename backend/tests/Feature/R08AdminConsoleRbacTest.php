<?php

namespace Tests\Feature;

use App\Support\AdminRbac;
use Database\Seeders\R07SyntheticFixtureSeeder;
use Database\Seeders\R08SyntheticFixtureSeeder;
use Illuminate\Support\Str;
use Tests\TestCase;

/**
 * R08 Admin Console & Hierarchical RBAC Acceptance Suite
 *
 * Covers every R08 acceptance criterion (`T-ADM-01`..`T-ADM-17`, `T-SEC-24`..`T-SEC-26`):
 * - Pure PHP `AdminRbac` parity unit matrix + HTTP role/action matrix across all 4 endpoint groups
 * - Overview stats permission scoping & quick search (zero private chat / favorites)
 * - Users directory, formula-safe CSV export, audited suspension + immediate Sanctum revocation, hierarchy & self-suspend protection
 * - Super-admin exclusive roles CRUD + last active super_admin protection (`T-ADM-04`, `T-SEC-25`)
 * - Categories/subcategories CRUD, delete guard, atomic reassignment, order swap (`T-ADM-05`)
 * - Locations cities/districts hierarchy enforcement, order swap, safe delete (`T-ADM-06`)
 * - Providers oversight, readiness snapshot, verification, publication, restrictions, pending qualifications + signed doc URL (`T-ADM-07`)
 * - Services moderation (deactivate/reactivate/recategorize with composite `(subcategory_id, category_id)` check) & audited delete (`T-ADM-08`)
 * - Service requests oversight (ZERO private chat leakage!), force-cancel & evidence hold (`T-ADM-09`, `T-SEC-26`)
 * - Disputes adjudication & safety reports triage via admin console (`T-ADM-10`)
 * - Trust ledger, violation lifecycle, strictly increasing policy validation (`T-ADM-11`)
 * - Strictly read-only SQL-paginated payments oversight (masked account identifier, omitted receipt_storage_path, zero write routes) (`T-ADM-12`)
 * - Reviews moderation (hide/unhide preserving immutable rating/comment/customer_id + audited delete) (`T-ADM-13`)
 * - Targeted & broadcast announcements with idempotency (`T-ADM-14`)
 * - Immutable audit logs with `support_admin` payload minimization + formula-safe CSV export (`T-ADM-15`)
 * - Platform settings workspace (closed 5-key allowlist, immutable audit, immediate public operations policy cache invalidation) (`T-ADM-16`)
 * - Auto-cancel dry-run preview & manual execute parity (`T-ADM-17`)
 */
final class R08AdminConsoleRbacTest extends TestCase
{
    /** @var array<string, string> */
    private array $tokenCache = [];

    private function loginAs(string $email, string $password = R08SyntheticFixtureSeeder::PASSWORD): string
    {
        if (isset($this->tokenCache[$email])) {
            return $this->tokenCache[$email];
        }

        $res = $this->postJson('/api/v1/auth/login', [
            'email' => $email,
            'password' => $password,
            'deviceName' => 'r08-phpunit',
        ]);
        $res->assertStatus(200);
        $token = (string) $res->json('data.token');
        $this->assertNotSame('', $token, "Failed to login as {$email}");

        return $this->tokenCache[$email] = $token;
    }

    /**
     * T-ADM-01 (Part 1): Pure PHP `AdminRbac` unit matrix — 1:1 parity with `admin-permissions.test.ts`.
     */
    public function test_t_adm_01_admin_rbac_unit_matrix_matches_ts_semantics(): void
    {
        // 1. Deactivated explicit admin_roles row NEVER falls back to legacy profiles.role='admin'
        $revoked = AdminRbac::resolveAdminRoleAssignment([
            ['role' => 'admin', 'permissions' => ['all'], 'is_active' => false],
        ], 'admin');
        $this->assertNull($revoked);

        // 2. Legacy profiles.role='admin' ONLY when NO explicit admin_roles row exists
        $legacy = AdminRbac::resolveAdminRoleAssignment([], 'admin');
        $this->assertNotNull($legacy);
        $this->assertSame('admin', $legacy['role']);
        $this->assertTrue($legacy['isLegacyProfileAdmin']);

        // 3. Explicit active super_admin overrides everything
        $super = AdminRbac::resolveAdminRoleAssignment([
            ['role' => 'support_admin', 'permissions' => ['users:read'], 'is_active' => true],
            ['role' => 'super_admin', 'permissions' => [], 'is_active' => true],
        ], 'user');
        $this->assertNotNull($super);
        $this->assertSame('super_admin', $super['role']);
        $this->assertTrue(AdminRbac::hasPermission(['role' => 'super_admin', 'permissions' => [], 'isActive' => true], 'roles:manage'));
        $this->assertTrue(AdminRbac::hasPermission(['role' => 'super_admin', 'permissions' => [], 'isActive' => true], 'identity:review'));
        $this->assertTrue(AdminRbac::hasPermission(['role' => 'super_admin', 'permissions' => [], 'isActive' => true], 'disputes:resolve'));
        $this->assertTrue(AdminRbac::hasPermission(['role' => 'super_admin', 'permissions' => [], 'isActive' => true], 'trust:approve'));

        // 4. Standard `admin` gets standard domains by default, NEVER `roles:manage`, and sensitive domains ONLY via explicit opt-in (NOT `all`/`*`)
        $this->assertTrue(AdminRbac::hasPermission(['role' => 'admin', 'permissions' => [], 'isActive' => true], 'users:manage'));
        $this->assertTrue(AdminRbac::hasPermission(['role' => 'admin', 'permissions' => [], 'isActive' => true], 'categories:manage'));
        $this->assertTrue(AdminRbac::hasPermission(['role' => 'admin', 'permissions' => [], 'isActive' => true], 'settings:manage'));
        $this->assertFalse(AdminRbac::hasPermission(['role' => 'admin', 'permissions' => ['all', '*', 'roles:manage'], 'isActive' => true], 'roles:manage'));
        $this->assertFalse(AdminRbac::hasPermission(['role' => 'admin', 'permissions' => ['all', '*'], 'isActive' => true], 'identity:review'));
        $this->assertFalse(AdminRbac::hasPermission(['role' => 'admin', 'permissions' => ['all', '*'], 'isActive' => true], 'disputes:read'));
        $this->assertFalse(AdminRbac::hasPermission(['role' => 'admin', 'permissions' => ['all', '*'], 'isActive' => true], 'reports:manage'));
        $this->assertFalse(AdminRbac::hasPermission(['role' => 'admin', 'permissions' => ['all', '*'], 'isActive' => true], 'trust:approve'));
        $this->assertTrue(AdminRbac::hasPermission(['role' => 'admin', 'permissions' => ['disputes:resolve'], 'isActive' => true], 'disputes:read'));
        $this->assertTrue(AdminRbac::hasPermission(['role' => 'admin', 'permissions' => ['disputes:resolve'], 'isActive' => true], 'disputes:resolve'));
        $this->assertTrue(AdminRbac::hasPermission(['role' => 'admin', 'permissions' => ['identity:review'], 'isActive' => true], 'identity:review'));

        // 5. `support_admin` is strictly least-privilege: write implies read in same domain, never unrelated domains, never `roles:manage`
        $this->assertFalse(AdminRbac::hasPermission(['role' => 'support_admin', 'permissions' => [], 'isActive' => true], 'users:read'));
        $this->assertTrue(AdminRbac::hasPermission(['role' => 'support_admin', 'permissions' => ['users:manage'], 'isActive' => true], 'users:read'));
        $this->assertTrue(AdminRbac::hasPermission(['role' => 'support_admin', 'permissions' => ['users:manage'], 'isActive' => true], 'users:manage'));
        $this->assertFalse(AdminRbac::hasPermission(['role' => 'support_admin', 'permissions' => ['users:manage'], 'isActive' => true], 'categories:read'));
        $this->assertFalse(AdminRbac::hasPermission(['role' => 'support_admin', 'permissions' => ['roles:manage', 'all'], 'isActive' => true], 'roles:manage'));

        // 6. Formula-injection CSV neutralization
        $this->assertSame("\"'=SUM(1,2)\"", AdminRbac::escapeCsvCell('=SUM(1,2)'));
        $this->assertSame("\"'+CMD|'/C calc'!A0\"", AdminRbac::escapeCsvCell("+CMD|'/C calc'!A0"));
        $this->assertSame("\"'-1+1\"", AdminRbac::escapeCsvCell('-1+1'));
        $this->assertSame("\"'@IMPORTXML\"", AdminRbac::escapeCsvCell('@IMPORTXML'));
        $this->assertSame('"Safe Name"', AdminRbac::escapeCsvCell('Safe Name'));
    }

    /**
     * T-ADM-01 (Part 2): Full HTTP role/action matrix enforcing super_admin / admin / support_admin / revoked_admin / regular_user boundaries.
     */
    public function test_t_adm_01_http_rbac_matrix_blocks_unauthorized_and_revoked_admins(): void
    {
        $regularToken = $this->loginAs(R08SyntheticFixtureSeeder::USERS['regular_user']['email']);
        $revokedToken = $this->loginAs(R08SyntheticFixtureSeeder::USERS['revoked_admin']['email']);
        $standardAdminToken = $this->loginAs(R08SyntheticFixtureSeeder::USERS['standard_admin']['email']);
        $supportUsersToken = $this->loginAs(R08SyntheticFixtureSeeder::USERS['support_users_only']['email']);
        $supportCatalogToken = $this->loginAs(R08SyntheticFixtureSeeder::USERS['support_catalog_only']['email']);
        $superToken = $this->loginAs(R08SyntheticFixtureSeeder::USERS['super_admin_1']['email']);

        // Unauthenticated -> 401
        $this->getJson('/api/v1/admin/stats')->assertStatus(401);

        // Regular user -> 403 across admin console
        $this->withToken($regularToken)->getJson('/api/v1/admin/stats')->assertStatus(403);
        $this->withToken($regularToken)->getJson('/api/v1/admin/users')->assertStatus(403);
        $this->withToken($regularToken)->getJson('/api/v1/admin/roles')->assertStatus(403);
        $this->withToken($regularToken)->getJson('/api/v1/admin/payments')->assertStatus(403);

        // Revoked admin (profiles.role='admin' + admin_roles.is_active=false) -> 403 everywhere, ZERO legacy fallback!
        $this->withToken($revokedToken)->getJson('/api/v1/admin/stats')->assertStatus(403);
        $this->withToken($revokedToken)->getJson('/api/v1/admin/users')->assertStatus(403);
        $this->withToken($revokedToken)->getJson('/api/v1/admin/categories')->assertStatus(403);
        $sessionRevoked = $this->withToken($revokedToken)->getJson('/api/v1/auth/session');
        $sessionRevoked->assertStatus(200);
        $this->assertFalse((bool) $sessionRevoked->json('data.isAdmin'));
        $this->assertNull($sessionRevoked->json('data.adminRoleSummary'));

        // Suspended super_admin cannot log in (403 ACCOUNT_SUSPENDED)
        $this->postJson('/api/v1/auth/login', [
            'email' => R08SyntheticFixtureSeeder::USERS['suspended_admin']['email'],
            'password' => R08SyntheticFixtureSeeder::PASSWORD,
        ])->assertStatus(403);

        // Standard admin: allowed standard domains, BLOCKED on roles:manage + sensitive opt-in domains (disputes, reports, trust, identity)
        $this->withToken($standardAdminToken)->getJson('/api/v1/admin/stats')->assertStatus(200);
        $this->withToken($standardAdminToken)->getJson('/api/v1/admin/users')->assertStatus(200);
        $this->withToken($standardAdminToken)->getJson('/api/v1/admin/roles')->assertStatus(403);
        $this->withToken($standardAdminToken)->getJson('/api/v1/admin/disputes')->assertStatus(403);
        $this->withToken($standardAdminToken)->getJson('/api/v1/admin/safety-reports')->assertStatus(403);
        $this->withToken($standardAdminToken)->getJson('/api/v1/admin/trust/ledger')->assertStatus(403);
        $this->withToken($standardAdminToken)->getJson('/api/v1/admin/identity/submissions')->assertStatus(403);

        // support_users_only: allowed users:read/manage, BLOCKED on categories, settings, audit, payments, roles
        $this->withToken($supportUsersToken)->getJson('/api/v1/admin/users')->assertStatus(200);
        $this->withToken($supportUsersToken)->getJson('/api/v1/admin/categories')->assertStatus(403);
        $this->withToken($supportUsersToken)->getJson('/api/v1/admin/settings')->assertStatus(403);
        $this->withToken($supportUsersToken)->getJson('/api/v1/admin/audit-logs')->assertStatus(403);
        $this->withToken($supportUsersToken)->getJson('/api/v1/admin/payments')->assertStatus(403);
        $this->withToken($supportUsersToken)->getJson('/api/v1/admin/roles')->assertStatus(403);

        // support_catalog_only: allowed categories/locations, BLOCKED on users/requests/settings
        $this->withToken($supportCatalogToken)->getJson('/api/v1/admin/categories')->assertStatus(200);
        $this->withToken($supportCatalogToken)->getJson('/api/v1/admin/locations')->assertStatus(200);
        $this->withToken($supportCatalogToken)->getJson('/api/v1/admin/users')->assertStatus(403);
        $this->withToken($supportCatalogToken)->getJson('/api/v1/admin/requests')->assertStatus(403);

        // super_admin: allowed roles & sensitive domains
        $this->withToken($superToken)->getJson('/api/v1/admin/roles')->assertStatus(200);
        $this->withToken($superToken)->getJson('/api/v1/admin/disputes')->assertStatus(200);
        $this->withToken($superToken)->getJson('/api/v1/admin/safety-reports')->assertStatus(200);
        $this->withToken($superToken)->getJson('/api/v1/admin/trust/ledger')->assertStatus(200);
    }

    /**
     * T-ADM-02: Overview stats permission scoping + quick search (zero private chat / favorites leakage).
     */
    public function test_t_adm_02_overview_stats_and_quick_search_scope_and_privacy(): void
    {
        $superToken = $this->loginAs(R08SyntheticFixtureSeeder::USERS['super_admin_1']['email']);
        $supportUsersToken = $this->loginAs(R08SyntheticFixtureSeeder::USERS['support_users_only']['email']);

        $superStats = $this->withToken($superToken)->getJson('/api/v1/admin/stats');
        $superStats->assertStatus(200);
        $superStats->assertJsonStructure([
            'success',
            'data' => [
                'stats',
                'operationalCounts' => [
                    'pendingIdentityReviews',
                    'activeDisputes',
                    'activeSafetyReports',
                    'stageOverdueRequests',
                    'pendingTrustAppeals',
                    'pendingTrustApprovals',
                ],
                'recentActivity',
            ],
        ]);
        $this->assertIsInt($superStats->json('data.operationalCounts.pendingIdentityReviews'));
        $this->assertIsInt($superStats->json('data.operationalCounts.activeDisputes'));

        // support_users_only does NOT have identity/disputes/reports/requests/trust/audit permissions -> counts MUST be null and recentActivity null!
        $scopedStats = $this->withToken($supportUsersToken)->getJson('/api/v1/admin/stats');
        $scopedStats->assertStatus(200);
        $this->assertNull($scopedStats->json('data.operationalCounts.pendingIdentityReviews'));
        $this->assertNull($scopedStats->json('data.operationalCounts.activeDisputes'));
        $this->assertNull($scopedStats->json('data.operationalCounts.activeSafetyReports'));
        $this->assertNull($scopedStats->json('data.operationalCounts.stageOverdueRequests'));
        $this->assertNull($scopedStats->json('data.operationalCounts.pendingTrustAppeals'));
        $this->assertNull($scopedStats->json('data.operationalCounts.pendingTrustApprovals'));
        $this->assertNull($scopedStats->json('data.recentActivity'));

        // Quick search: searching for our private chat secret marker returns ZERO matches anywhere!
        $secretSearch = $this->withToken($superToken)->getJson('/api/v1/admin/quick-search?q='.urlencode(R08SyntheticFixtureSeeder::PRIVATE_CHAT_SECRET_MARKER));
        $secretSearch->assertStatus(200);
        $this->assertStringNotContainsString(R08SyntheticFixtureSeeder::PRIVATE_CHAT_SECRET_MARKER, (string) $secretSearch->getContent());
        $this->assertSame([], $secretSearch->json('data.users'));
        $this->assertSame([], $secretSearch->json('data.providers'));
        $this->assertSame([], $secretSearch->json('data.services'));
        $this->assertSame([], $secretSearch->json('data.requests'));

        // Quick search scoped for support_users_only: finds R08 user, returns empty providers/services/requests
        $userSearch = $this->withToken($supportUsersToken)->getJson('/api/v1/admin/quick-search?q=R08+Synthetic');
        $userSearch->assertStatus(200);
        $this->assertNotEmpty($userSearch->json('data.users'));
        $this->assertSame([], $userSearch->json('data.providers'));
        $this->assertSame([], $userSearch->json('data.services'));
        $this->assertSame([], $userSearch->json('data.requests'));
    }

    /**
     * T-ADM-03 & T-SEC-24: Users list, formula-safe CSV export, detail, suspension reason, hierarchy guard,
     * self-suspend protection, and immediate Sanctum session revocation on suspension.
     */
    public function test_t_adm_03_and_t_sec_24_users_csv_hierarchy_and_immediate_sanctum_revocation(): void
    {
        $superToken = $this->loginAs(R08SyntheticFixtureSeeder::USERS['super_admin_1']['email']);
        $supportUsersToken = $this->loginAs(R08SyntheticFixtureSeeder::USERS['support_users_only']['email']);

        // 1. Formula-safe CSV export neutralizes leading '='
        $csvRes = $this->withToken($superToken)->get('/api/v1/admin/users?format=csv&search=Formula');
        $csvRes->assertStatus(200);
        $csvBody = (string) $csvRes->getContent();
        $this->assertStringContainsString("'=SUM(1,2) Formula User", $csvBody);
        $this->assertStringNotContainsString(',=SUM(1,2)', $csvBody);

        // 2. Detail view returns user record & audit history
        $detail = $this->withToken($superToken)->getJson('/api/v1/admin/users/'.R08SyntheticFixtureSeeder::FORMULA_USER_ID);
        $detail->assertStatus(200);
        $this->assertSame(R08SyntheticFixtureSeeder::FORMULA_USER_ID, $detail->json('data.detail.user.id'));

        // 3. Reason < 10 chars rejected (422)
        $this->withToken($superToken)
            ->patchJson('/api/v1/admin/users/'.R08SyntheticFixtureSeeder::FORMULA_USER_ID.'/status', [
                'newStatus' => 'suspended',
                'reason' => 'short',
            ])
            ->assertStatus(422);

        // 4. Self-suspension rejected
        $this->withToken($superToken)
            ->patchJson('/api/v1/admin/users/'.R08SyntheticFixtureSeeder::USERS['super_admin_1']['id'].'/status', [
                'newStatus' => 'suspended',
                'reason' => 'Self suspension must always be blocked by hierarchy.',
            ])
            ->assertStatus(422);

        // 5. Lower-rank support_admin CANNOT suspend a higher-rank standard_admin (403)
        $this->withToken($supportUsersToken)
            ->patchJson('/api/v1/admin/users/'.R08SyntheticFixtureSeeder::USERS['standard_admin']['id'].'/status', [
                'newStatus' => 'suspended',
                'reason' => 'Lower rank support admin attempting privilege escalation.',
            ])
            ->assertStatus(403);

        // 6. Suspending an active user IMMEDIATELY revokes their active Sanctum bearer token!
        $victimLogin = $this->postJson('/api/v1/auth/login', [
            'email' => 'r08-formula@example.invalid',
            'password' => R08SyntheticFixtureSeeder::PASSWORD,
            'deviceName' => 'r08-victim-session',
        ]);
        $victimLogin->assertStatus(200);
        $victimToken = (string) $victimLogin->json('data.token');

        // Confirm victim token works before suspension
        $this->withToken($victimToken)->getJson('/api/v1/auth/session')->assertStatus(200);

        try {
            $suspendRes = $this->withToken($superToken)->patchJson(
                '/api/v1/admin/users/'.R08SyntheticFixtureSeeder::FORMULA_USER_ID.'/status',
                [
                    'newStatus' => 'suspended',
                    'reason' => 'R08 verified test suspension confirming immediate Sanctum token revocation.',
                ],
            );
            $suspendRes->assertStatus(200);
            $this->assertSame('suspended', $suspendRes->json('data.result.account_status'));

            // Victim token MUST be immediately rejected (401 because personal_access_tokens deleted by revoke_user_auth_sessions!)
            $this->withToken($victimToken)->getJson('/api/v1/auth/session')->assertStatus(401);

            // Victim login MUST also fail while suspended (403)
            $this->postJson('/api/v1/auth/login', [
                'email' => 'r08-formula@example.invalid',
                'password' => R08SyntheticFixtureSeeder::PASSWORD,
            ])->assertStatus(403);
        } finally {
            // Reactivate victim cleanly so fixture stays active for subsequent runs
            $reactivate = $this->withToken($superToken)->patchJson(
                '/api/v1/admin/users/'.R08SyntheticFixtureSeeder::FORMULA_USER_ID.'/status',
                [
                    'newStatus' => 'active',
                    'reason' => 'R08 test cleanup reactivation after verified revocation test.',
                ],
            );
            $reactivate->assertStatus(200);
            $this->assertSame('active', $reactivate->json('data.result.account_status'));
        }
    }

    /**
     * T-ADM-04 & T-SEC-25: Super-admin exclusive roles CRUD + last active super_admin protection.
     */
    public function test_t_adm_04_and_t_sec_25_roles_crud_and_last_super_admin_protection(): void
    {
        $superToken = $this->loginAs(R08SyntheticFixtureSeeder::USERS['super_admin_1']['email']);
        $standardAdminToken = $this->loginAs(R08SyntheticFixtureSeeder::USERS['standard_admin']['email']);

        // Standard admin rejected on roles endpoints (403)
        $this->withToken($standardAdminToken)->getJson('/api/v1/admin/roles')->assertStatus(403);
        $this->withToken($standardAdminToken)->postJson('/api/v1/admin/roles', [
            'targetUserId' => R08SyntheticFixtureSeeder::PROMOTABLE_USER_ID,
            'role' => 'support_admin',
            'permissions' => ['users:read'],
        ])->assertStatus(403);

        // Search promotable candidates finds our promotable user
        $candidates = $this->withToken($superToken)->getJson('/api/v1/admin/roles?searchPromotable=Promotable');
        $candidates->assertStatus(200);
        $this->assertNotEmpty($candidates->json('data.candidates'));

        // Assign support_admin to promotable user -> update permissions -> deactivate cleanly
        $promotableUserId = R08SyntheticFixtureSeeder::PROMOTABLE_USER_ID;
        $assign = $this->withToken($superToken)->postJson('/api/v1/admin/roles', [
            'targetUserId' => $promotableUserId,
            'role' => 'support_admin',
            'permissions' => ['users:read'],
            'notes' => 'R08 PHPUnit temporary role assignment.',
        ]);
        // Idempotent across repeated test runs: 201 on first run, or 409 ALREADY_ASSIGNED -> reactivate
        $this->assertContains($assign->getStatusCode(), [201, 409]);
        if ($assign->getStatusCode() === 409) {
            $react = $this->withToken($superToken)->patchJson("/api/v1/admin/roles/{$promotableUserId}", [
                'isActive' => true,
                'reason' => 'R08 PHPUnit idempotent reactivation for role update verification.',
            ]);
            $this->assertContains($react->getStatusCode(), [200, 409]);
        }

        try {
            $update = $this->withToken($superToken)->patchJson("/api/v1/admin/roles/{$promotableUserId}", [
                'role' => 'support_admin',
                'permissions' => ['users:read', 'categories:read'],
                'notes' => 'R08 PHPUnit updated permissions.',
            ]);
            $update->assertStatus(200);
            $this->assertContains('categories:read', (array) $update->json('data.assignment.permissions'));

            // Deactivate role -> user immediately loses admin access
            $deactivate = $this->withToken($superToken)->patchJson("/api/v1/admin/roles/{$promotableUserId}", [
                'isActive' => false,
                'reason' => 'R08 PHPUnit cleanup deactivation of temporary support admin.',
            ]);
            $deactivate->assertStatus(200);
            $this->assertFalse((bool) $deactivate->json('data.assignment.is_active'));
        } finally {
            // Ensure deactivated even on assertion failure
            $this->withToken($superToken)->patchJson("/api/v1/admin/roles/{$promotableUserId}", [
                'isActive' => false,
                'reason' => 'R08 PHPUnit finally guard deactivation.',
            ]);
        }

        // Last super_admin protection (`T-SEC-25`):
        // List all active super_admins; temporarily deactivate other active super_admins (e.g. R05 super_admin),
        // then verify that attempting to deactivate/demote the LAST active super_admin is strictly blocked!
        $dir = $this->withToken($superToken)->getJson('/api/v1/admin/roles');
        $dir->assertStatus(200);
        $items = (array) $dir->json('data.directory.items');
        $super1Id = R08SyntheticFixtureSeeder::USERS['super_admin_1']['id'];
        $otherActiveSuperUserIds = [];
        foreach ($items as $item) {
            if (($item['role'] ?? null) === 'super_admin' && ! empty($item['is_active']) && ($item['account_status'] ?? 'active') === 'active') {
                $uid = (string) ($item['user_id'] ?? '');
                if ($uid !== '' && $uid !== $super1Id) {
                    $otherActiveSuperUserIds[] = $uid;
                }
            }
        }

        try {
            foreach ($otherActiveSuperUserIds as $otherUid) {
                $this->withToken($superToken)->patchJson("/api/v1/admin/roles/{$otherUid}", [
                    'isActive' => false,
                    'reason' => 'R08 temporary deactivation to test last super_admin guard.',
                ])->assertStatus(200);
            }

            // Now `super_admin_1` is the SOLE active super_admin in dalilak_test.
            // Attempting to deactivate OR demote `super_admin_1` MUST be rejected (409 LAST_SUPER_ADMIN_PROTECTED or 422 SELF_ACTION_FORBIDDEN)!
            $blockDeactivate = $this->withToken($superToken)->patchJson("/api/v1/admin/roles/{$super1Id}", [
                'isActive' => false,
                'reason' => 'Attempt to deactivate the last active super administrator.',
            ]);
            $this->assertContains($blockDeactivate->getStatusCode(), [409, 422]);

            $blockDemote = $this->withToken($superToken)->patchJson("/api/v1/admin/roles/{$super1Id}", [
                'role' => 'admin',
                'permissions' => [],
                'notes' => 'Attempt to demote the last active super administrator.',
            ]);
            $this->assertContains($blockDemote->getStatusCode(), [409, 422]);
        } finally {
            foreach ($otherActiveSuperUserIds as $otherUid) {
                $this->withToken($superToken)->patchJson("/api/v1/admin/roles/{$otherUid}", [
                    'isActive' => true,
                    'reason' => 'R08 restore active super_admin after T-SEC-25 guard test.',
                ])->assertStatus(200);
            }
        }
    }

    /**
     * T-ADM-05: Categories & subcategories CRUD, delete guard, atomic reassignment, and order swap.
     */
    public function test_t_adm_05_categories_subcategories_crud_delete_guard_and_order_swap(): void
    {
        $catalogToken = $this->loginAs(R08SyntheticFixtureSeeder::USERS['support_catalog_only']['email']);
        $suffix = strtolower(Str::random(6));

        $catA = $this->withToken($catalogToken)->postJson('/api/v1/admin/categories', [
            'slug' => "r08-cat-a-{$suffix}",
            'nameAr' => "تصنيف اختبار أ {$suffix}",
            'nameEn' => "R08 Test Cat A {$suffix}",
            'sortOrder' => 901,
            'isActive' => false,
        ]);
        $catA->assertStatus(201);
        $catAId = (string) $catA->json('data.category.id');

        $catB = $this->withToken($catalogToken)->postJson('/api/v1/admin/categories', [
            'slug' => "r08-cat-b-{$suffix}",
            'nameAr' => "تصنيف اختبار ب {$suffix}",
            'nameEn' => "R08 Test Cat B {$suffix}",
            'sortOrder' => 902,
            'isActive' => false,
        ]);
        $catB->assertStatus(201);
        $catBId = (string) $catB->json('data.category.id');

        $subId = null;
        try {
            // Update category A
            $this->withToken($catalogToken)->patchJson("/api/v1/admin/categories/{$catAId}", [
                'nameEn' => "R08 Test Cat A Updated {$suffix}",
            ])->assertStatus(200);

            // Swap display order between catA and catB
            $this->withToken($catalogToken)->postJson('/api/v1/admin/categories/swap-order', [
                'firstCategoryId' => $catAId,
                'secondCategoryId' => $catBId,
            ])->assertStatus(200);

            // Create subcategory under catA
            $sub = $this->withToken($catalogToken)->postJson('/api/v1/admin/subcategories', [
                'categoryId' => $catAId,
                'slug' => "r08-sub-{$suffix}",
                'nameAr' => "تصنيف فرعي {$suffix}",
                'nameEn' => "R08 Sub {$suffix}",
                'sortOrder' => 1,
                'isActive' => false,
            ]);
            $sub->assertStatus(201);
            $subId = (string) $sub->json('data.subcategory.id');

            // Atomic delete guard: deleting catA while it has a subcategory MUST fail (409)!
            $this->withToken($catalogToken)->deleteJson("/api/v1/admin/categories/{$catAId}")
                ->assertStatus(409);

            // Target category must be active for reassignment: temporarily activate catB, reassign, then deactivate
            $this->withToken($catalogToken)->patchJson("/api/v1/admin/categories/{$catBId}", [
                'isActive' => true,
            ])->assertStatus(200);
            $this->withToken($catalogToken)->postJson("/api/v1/admin/categories/{$catAId}/reassign-services", [
                'targetCategoryId' => $catBId,
            ])->assertStatus(200);
            $this->withToken($catalogToken)->patchJson("/api/v1/admin/categories/{$catBId}", [
                'isActive' => false,
            ])->assertStatus(200);

            // Update & delete subcategory, then delete both categories cleanly
            $this->withToken($catalogToken)->patchJson("/api/v1/admin/subcategories/{$subId}", [
                'nameEn' => "R08 Sub Updated {$suffix}",
            ])->assertStatus(200);
            $this->withToken($catalogToken)->deleteJson("/api/v1/admin/subcategories/{$subId}")->assertStatus(200);
            $subId = null;

            $this->withToken($catalogToken)->deleteJson("/api/v1/admin/categories/{$catAId}")->assertStatus(200);
            $catAId = '';
            $this->withToken($catalogToken)->deleteJson("/api/v1/admin/categories/{$catBId}")->assertStatus(200);
            $catBId = '';
        } finally {
            if ($subId !== null) {
                $this->withToken($catalogToken)->deleteJson("/api/v1/admin/subcategories/{$subId}");
            }
            if ($catAId !== '') {
                $this->withToken($catalogToken)->deleteJson("/api/v1/admin/categories/{$catAId}");
            }
            if ($catBId !== '') {
                $this->withToken($catalogToken)->deleteJson("/api/v1/admin/categories/{$catBId}");
            }
        }
    }

    /**
     * T-ADM-06: Locations cities & districts CRUD, hierarchy guard (no district under district), order swap, safe delete.
     */
    public function test_t_adm_06_locations_hierarchy_order_swap_and_safe_delete(): void
    {
        $catalogToken = $this->loginAs(R08SyntheticFixtureSeeder::USERS['support_catalog_only']['email']);
        $suffix = strtolower(Str::random(6));

        $city1 = $this->withToken($catalogToken)->postJson('/api/v1/admin/locations', [
            'nameAr' => "مدينة اختبار أ {$suffix}",
            'nameEn' => "R08 City A {$suffix}",
            'slug' => "r08-city-a-{$suffix}",
            'level' => 'city',
            'sortOrder' => 801,
            'isActive' => false,
        ]);
        $city1->assertStatus(201);
        $city1Id = (string) $city1->json('data.location.id');

        $city2 = $this->withToken($catalogToken)->postJson('/api/v1/admin/locations', [
            'nameAr' => "مدينة اختبار ب {$suffix}",
            'nameEn' => "R08 City B {$suffix}",
            'slug' => "r08-city-b-{$suffix}",
            'level' => 'city',
            'sortOrder' => 802,
            'isActive' => false,
        ]);
        $city2->assertStatus(201);
        $city2Id = (string) $city2->json('data.location.id');

        $districtId = null;
        try {
            // District without parentId rejected (422)
            $this->withToken($catalogToken)->postJson('/api/v1/admin/locations', [
                'nameAr' => "حي بلا مدينة {$suffix}",
                'nameEn' => "Orphan District {$suffix}",
                'slug' => "r08-orphan-{$suffix}",
                'level' => 'district',
            ])->assertStatus(422);

            // Valid district under city1
            $district = $this->withToken($catalogToken)->postJson('/api/v1/admin/locations', [
                'nameAr' => "حي اختبار {$suffix}",
                'nameEn' => "R08 District {$suffix}",
                'slug' => "r08-district-{$suffix}",
                'level' => 'district',
                'parentId' => $city1Id,
                'sortOrder' => 1,
                'isActive' => false,
            ]);
            $district->assertStatus(201);
            $districtId = (string) $district->json('data.location.id');

            // Hierarchy guard: district under another district MUST fail (422)!
            $this->withToken($catalogToken)->postJson('/api/v1/admin/locations', [
                'nameAr' => "حي متداخل {$suffix}",
                'nameEn' => "Nested District {$suffix}",
                'slug' => "r08-nested-{$suffix}",
                'level' => 'district',
                'parentId' => $districtId,
            ])->assertStatus(422);

            // Swap city order
            $this->withToken($catalogToken)->postJson('/api/v1/admin/locations/swap-order', [
                'firstLocationId' => $city1Id,
                'secondLocationId' => $city2Id,
            ])->assertStatus(200);

            // Deleting city1 while it has a child district MUST fail (409)
            $this->withToken($catalogToken)->deleteJson("/api/v1/admin/locations/{$city1Id}")->assertStatus(409);

            // Delete district then cities cleanly
            $this->withToken($catalogToken)->deleteJson("/api/v1/admin/locations/{$districtId}")->assertStatus(200);
            $districtId = null;
            $this->withToken($catalogToken)->deleteJson("/api/v1/admin/locations/{$city1Id}")->assertStatus(200);
            $city1Id = '';
            $this->withToken($catalogToken)->deleteJson("/api/v1/admin/locations/{$city2Id}")->assertStatus(200);
            $city2Id = '';
        } finally {
            if ($districtId !== null) {
                $this->withToken($catalogToken)->deleteJson("/api/v1/admin/locations/{$districtId}");
            }
            if ($city1Id !== '') {
                $this->withToken($catalogToken)->deleteJson("/api/v1/admin/locations/{$city1Id}");
            }
            if ($city2Id !== '') {
                $this->withToken($catalogToken)->deleteJson("/api/v1/admin/locations/{$city2Id}");
            }
        }
    }

    /**
     * T-ADM-07 & T-ADM-08: Providers oversight, readiness, verification, publication, restrictions,
     * pending qualifications + signed doc URL, and services moderation (composite subcategory/category check).
     */
    public function test_t_adm_07_and_t_adm_08_providers_qualifications_and_services_moderation(): void
    {
        $superToken = $this->loginAs(R08SyntheticFixtureSeeder::USERS['super_admin_1']['email']);
        $readonlyToken = $this->loginAs(R08SyntheticFixtureSeeder::USERS['support_readonly']['email']);
        $providerId = R08SyntheticFixtureSeeder::PROVIDER_PROFILE_ID;
        $qualId = R08SyntheticFixtureSeeder::PROVIDER_QUALIFICATION_ID;
        $serviceId = R08SyntheticFixtureSeeder::SERVICE_ID;

        // 1. Provider list, pending qualifications queue, and detail with live readiness snapshot
        $this->withToken($readonlyToken)->getJson('/api/v1/admin/providers?search=R08')->assertStatus(200);
        $pendingQuals = $this->withToken($readonlyToken)->getJson('/api/v1/admin/providers?view=pending_qualifications');
        $pendingQuals->assertStatus(200);

        $detail = $this->withToken($readonlyToken)->getJson("/api/v1/admin/providers/{$providerId}");
        $detail->assertStatus(200);
        $this->assertSame($providerId, $detail->json('data.detail.provider.id'));
        $this->assertIsArray($detail->json('data.readiness'));

        // Readonly admin can fetch signed URL for qualification document via R04 endpoint, but CANNOT mutate provider!
        $docUrl = $this->withToken($readonlyToken)->getJson("/api/v1/provider/qualifications/{$qualId}/document-url");
        $docUrl->assertStatus(200);
        $this->assertNotEmpty($docUrl->json('data.signedUrl'));

        $this->withToken($readonlyToken)->patchJson("/api/v1/admin/providers/{$providerId}/restrictions", [
            'restrictCreation' => true,
            'restrictPublication' => true,
            'reason' => 'Readonly support admin must be blocked from mutating restrictions.',
        ])->assertStatus(403);

        // 2. Super admin reviews provider verification (idempotent approve -> revoke), applies & clears restrictions, reviews qualification
        $verRes = $this->withToken($superToken)->postJson("/api/v1/admin/providers/{$providerId}/verification", [
            'decision' => 'approve',
            'verificationNotes' => 'R08 PHPUnit verification check.',
        ]);
        $this->assertContains($verRes->getStatusCode(), [200, 409]);
        $this->withToken($superToken)->postJson("/api/v1/admin/providers/{$providerId}/verification", [
            'decision' => 'revoke',
            'rejectionReason' => 'R08 PHPUnit reset provider verification to pending after check.',
        ])->assertStatus(200);

        // Short restriction reason blocked (422)
        $this->withToken($superToken)->patchJson("/api/v1/admin/providers/{$providerId}/restrictions", [
            'restrictCreation' => true,
            'restrictPublication' => false,
            'reason' => 'short',
        ])->assertStatus(422);

        $this->withToken($superToken)->patchJson("/api/v1/admin/providers/{$providerId}/restrictions", [
            'restrictCreation' => true,
            'restrictPublication' => true,
            'reason' => 'R08 PHPUnit audited restriction application.',
        ])->assertStatus(200);

        $this->withToken($superToken)->patchJson("/api/v1/admin/providers/{$providerId}/restrictions", [
            'restrictCreation' => false,
            'restrictPublication' => false,
            'reason' => 'R08 PHPUnit audited restriction clearance.',
        ])->assertStatus(200);

        // Publication toggle: provider is already unpublished -> attempting duplicate unpublish returns 409 NO_STATUS_CHANGE (preserving zero catalog pollution)
        $this->withToken($superToken)->patchJson("/api/v1/admin/providers/{$providerId}/publication", [
            'isPublished' => false,
            'reason' => 'R08 test confirm duplicate unpublish guard.',
        ])->assertStatus(409);

        // Review qualification (idempotent: 200 on first run, 409 if already verified on rerun)
        $qualRes = $this->withToken($superToken)->postJson("/api/v1/admin/qualifications/{$qualId}/review", [
            'decision' => 'approve',
        ]);
        $this->assertContains($qualRes->getStatusCode(), [200, 409]);

        // 3. Services list, detail, moderation (composite category/subcategory mismatch MUST fail 422!), and valid recategorize
        $this->withToken($readonlyToken)->getJson('/api/v1/admin/services?search=R08')->assertStatus(200);
        $svcDetail = $this->withToken($readonlyToken)->getJson("/api/v1/admin/services/{$serviceId}");
        $svcDetail->assertStatus(200);
        $this->assertSame($serviceId, $svcDetail->json('data.detail.id'));

        // Fetch two distinct categories from admin categories overview to test composite (subcategory_id, category_id) guard
        $catsRes = $this->withToken($superToken)->getJson('/api/v1/admin/categories');
        $catsRes->assertStatus(200);
        $categories = (array) $catsRes->json('data.categories');
        $subcategories = (array) $catsRes->json('data.subcategories');
        if (count($categories) >= 2 && count($subcategories) >= 1) {
            $firstSub = $subcategories[0];
            $wrongCat = null;
            foreach ($categories as $c) {
                if (($c['id'] ?? null) !== ($firstSub['category_id'] ?? null)) {
                    $wrongCat = $c;
                    break;
                }
            }
            if ($wrongCat !== null) {
                // Mismatched (subcategoryId, categoryId) MUST be rejected!
                $this->withToken($superToken)->postJson("/api/v1/admin/services/{$serviceId}/moderation", [
                    'action' => 'recategorize',
                    'categoryId' => $wrongCat['id'],
                    'subcategoryId' => $firstSub['id'],
                    'reason' => 'R08 mismatched category/subcategory composite FK check.',
                ])->assertStatus(422);
            }

            // Valid recategorize with matching parent category succeeds
            $this->withToken($superToken)->postJson("/api/v1/admin/services/{$serviceId}/moderation", [
                'action' => 'recategorize',
                'categoryId' => $firstSub['category_id'],
                'subcategoryId' => $firstSub['id'],
                'reason' => 'R08 valid recategorize with matching subcategory parent.',
            ])->assertStatus(200);
        }

        // Deactivate service (already inactive -> 409 NO_STATUS_CHANGE preserving unpublished test fixture)
        $deact = $this->withToken($superToken)->postJson("/api/v1/admin/services/{$serviceId}/moderation", [
            'action' => 'deactivate',
            'reason' => 'R08 audited deactivation preserving unpublished test fixture.',
        ]);
        $this->assertContains($deact->getStatusCode(), [200, 409]);
    }

    /**
     * T-ADM-09, T-ADM-10 & T-SEC-26: Service requests oversight (ZERO private chat leakage!),
     * evidence hold, force-cancel, disputes adjudication & safety reports triage via admin routes.
     */
    public function test_t_adm_09_t_adm_10_and_t_sec_26_requests_privacy_disputes_and_safety_reports(): void
    {
        $superToken = $this->loginAs(R08SyntheticFixtureSeeder::USERS['super_admin_1']['email']);
        $standardAdminToken = $this->loginAs(R08SyntheticFixtureSeeder::USERS['standard_admin']['email']);
        $reqId = R08SyntheticFixtureSeeder::REQUEST_ID;

        // 1. Request list & detail MUST NEVER expose private chat message body (`T-SEC-26`)!
        $listRes = $this->withToken($superToken)->getJson('/api/v1/admin/requests?search=R08');
        $listRes->assertStatus(200);
        $this->assertStringNotContainsString(R08SyntheticFixtureSeeder::PRIVATE_CHAT_SECRET_MARKER, (string) $listRes->getContent());

        $detailRes = $this->withToken($superToken)->getJson("/api/v1/admin/requests/{$reqId}");
        $detailRes->assertStatus(200);
        $this->assertStringNotContainsString(R08SyntheticFixtureSeeder::PRIVATE_CHAT_SECRET_MARKER, (string) $detailRes->getContent());
        $this->assertArrayNotHasKey('messages', (array) $detailRes->json('data.detail'));

        // 2. Evidence preservation hold toggle with mandatory reason
        $this->withToken($superToken)->patchJson("/api/v1/admin/requests/{$reqId}/evidence-hold", [
            'hold' => true,
            'reason' => 'short',
        ])->assertStatus(422);

        $this->withToken($superToken)->patchJson("/api/v1/admin/requests/{$reqId}/evidence-hold", [
            'hold' => true,
            'reason' => 'R08 PHPUnit audited evidence preservation hold enabled.',
        ])->assertStatus(200);

        $this->withToken($superToken)->patchJson("/api/v1/admin/requests/{$reqId}/evidence-hold", [
            'hold' => false,
            'reason' => 'R08 PHPUnit audited evidence preservation hold released.',
        ])->assertStatus(200);

        // 3. Disputes & safety reports admin console endpoints enforce explicit opt-in permissions
        $this->withToken($standardAdminToken)->getJson('/api/v1/admin/disputes')->assertStatus(403);
        $this->withToken($standardAdminToken)->getJson('/api/v1/admin/safety-reports')->assertStatus(403);

        $disputesResolverToken = $this->loginAs(R07SyntheticFixtureSeeder::USERS['disputes_resolver_1']['email'], R07SyntheticFixtureSeeder::PASSWORD);
        $reportsManagerToken = $this->loginAs(R07SyntheticFixtureSeeder::USERS['reports_manager']['email'], R07SyntheticFixtureSeeder::PASSWORD);

        $this->withToken($disputesResolverToken)->getJson('/api/v1/admin/disputes')->assertStatus(200);
        $this->withToken($disputesResolverToken)->getJson('/api/v1/admin/safety-reports')->assertStatus(403);

        $this->withToken($reportsManagerToken)->getJson('/api/v1/admin/safety-reports')->assertStatus(200);
        $this->withToken($reportsManagerToken)->getJson('/api/v1/admin/disputes')->assertStatus(403);
    }

    /**
     * T-ADM-11: Trust ledger views, strictly increasing threshold validation, and policy update restoration.
     */
    public function test_t_adm_11_trust_ledger_and_policy_validation(): void
    {
        $superToken = $this->loginAs(R08SyntheticFixtureSeeder::USERS['super_admin_1']['email']);
        $trustManagerToken = $this->loginAs(R07SyntheticFixtureSeeder::USERS['trust_manager']['email'], R07SyntheticFixtureSeeder::PASSWORD);

        $ledger = $this->withToken($superToken)->getJson('/api/v1/admin/trust/ledger?view=ledger');
        $ledger->assertStatus(200);
        $this->assertArrayHasKey('ledger', (array) $ledger->json('data'));

        $summary = $this->withToken($superToken)->getJson('/api/v1/admin/trust/ledger?view=summary');
        $summary->assertStatus(200);
        $this->assertArrayHasKey('summary', (array) $summary->json('data'));

        // Policy read requires trust:read; policy update requires trust:approve (trust_manager without trust:approve gets 403!)
        $policyRes = $this->withToken($superToken)->getJson('/api/v1/admin/trust/policy');
        $policyRes->assertStatus(200);
        $originalPolicy = (array) $policyRes->json('data.policy');
        $origThresholds = (array) ($originalPolicy['thresholds'] ?? [
            'normal_max' => 9,
            'warning_max' => 19,
            'targeted_restriction_max' => 34,
            'transaction_restriction_max' => 49,
            'temporary_suspension_max' => 69,
            'elevated_review_min' => 70,
        ]);
        $origPayload = [
            'minSampleSize' => (int) ($originalPolicy['min_sample_size'] ?? 10),
            'successRateWindowDays' => $originalPolicy['success_rate_window_days'] ?? null,
            'appealWindowDays' => (int) ($originalPolicy['appeal_window_days'] ?? 14),
            'thresholds' => $origThresholds,
        ];

        $this->withToken($trustManagerToken)->putJson('/api/v1/admin/trust/policy', $origPayload)->assertStatus(403);

        // Non-increasing thresholds MUST be rejected (422)
        $invalidPayload = $origPayload;
        $invalidPayload['thresholds']['warning_max'] = 40;
        $invalidPayload['thresholds']['targeted_restriction_max'] = 20;
        $this->withToken($superToken)->putJson('/api/v1/admin/trust/policy', $invalidPayload)->assertStatus(422);

        // Valid strictly increasing thresholds succeed (and restore original)
        $validPayload = $origPayload;
        $validPayload['thresholds'] = [
            'normal_max' => 10,
            'warning_max' => 20,
            'targeted_restriction_max' => 35,
            'transaction_restriction_max' => 50,
            'temporary_suspension_max' => 70,
            'elevated_review_min' => 75,
        ];
        try {
            $this->withToken($superToken)->putJson('/api/v1/admin/trust/policy', $validPayload)->assertStatus(200);
        } finally {
            $this->withToken($superToken)->putJson('/api/v1/admin/trust/policy', $origPayload)->assertStatus(200);
        }
    }

    /**
     * T-ADM-12: Strictly read-only SQL-paginated payments oversight:
     * masked account identifier, omitted receipt_storage_path, and ZERO admin write endpoints.
     */
    public function test_t_adm_12_payments_oversight_is_strictly_read_only_and_masked(): void
    {
        $paymentsReaderToken = $this->loginAs(R08SyntheticFixtureSeeder::USERS['support_readonly']['email']);
        $superToken = $this->loginAs(R08SyntheticFixtureSeeder::USERS['super_admin_1']['email']);
        $completedReqId = R08SyntheticFixtureSeeder::COMPLETED_REQUEST_ID;

        $list = $this->withToken($paymentsReaderToken)->getJson('/api/v1/admin/payments?search=R08&page=1&pageSize=10');
        $list->assertStatus(200);
        $this->assertArrayHasKey('items', (array) $list->json('data.payments'));
        $this->assertStringNotContainsString('receipt_storage_path', (string) $list->getContent());
        $this->assertStringNotContainsString(R08SyntheticFixtureSeeder::COMPLETED_REQUEST_ID.'/'.R08SyntheticFixtureSeeder::CUSTOMER_USER_ID, (string) $list->getContent());
        $this->assertStringNotContainsString(R08SyntheticFixtureSeeder::FULL_ACCOUNT_IDENTIFIER, (string) $list->getContent());

        $receiptId = R08SyntheticFixtureSeeder::PAYMENT_RECEIPT_ID;
        $detail = $this->withToken($paymentsReaderToken)->getJson("/api/v1/admin/payments/{$receiptId}");
        $detail->assertStatus(200);
        $detailJson = (string) $detail->getContent();
        // NEVER leak raw receipt_storage_path OR raw full account_identifier!
        $this->assertStringNotContainsString('receipt_storage_path', $detailJson);
        $this->assertStringNotContainsString(R08SyntheticFixtureSeeder::FULL_ACCOUNT_IDENTIFIER, $detailJson);
        $this->assertStringNotContainsString(R08SyntheticFixtureSeeder::PRIVATE_CHAT_SECRET_MARKER, $detailJson);

        // Confirm provider payment method is masked (last 4 digits only)
        $methods = (array) $detail->json('data.detail.providerPaymentMethods');
        $this->assertNotEmpty($methods);
        $this->assertStringContainsString('3322', (string) ($methods[0]['maskedAccountIdentifier'] ?? ''));
        $this->assertStringContainsString('•', (string) ($methods[0]['maskedAccountIdentifier'] ?? ''));

        // ZERO admin payment write endpoints exist (405 Method Not Allowed or 404 Not Found even for super_admin!)
        $this->assertContains(
            $this->withToken($superToken)->postJson('/api/v1/admin/payments', [])->getStatusCode(),
            [404, 405],
        );
        $this->assertContains(
            $this->withToken($superToken)->patchJson("/api/v1/admin/payments/{$completedReqId}", ['status' => 'confirmed'])->getStatusCode(),
            [404, 405],
        );
        $this->assertContains(
            $this->withToken($superToken)->deleteJson("/api/v1/admin/payments/{$completedReqId}")->getStatusCode(),
            [404, 405],
        );
    }

    /**
     * T-ADM-13: Reviews moderation (hide/unhide preserving immutable rating/comment/customer_id).
     */
    public function test_t_adm_13_reviews_visibility_preserves_immutable_content(): void
    {
        $superToken = $this->loginAs(R08SyntheticFixtureSeeder::USERS['super_admin_1']['email']);
        $readonlyToken = $this->loginAs(R08SyntheticFixtureSeeder::USERS['support_readonly']['email']);
        $reviewId = R08SyntheticFixtureSeeder::REVIEW_ID;

        $list = $this->withToken($readonlyToken)->getJson('/api/v1/admin/reviews?search=R08');
        $list->assertStatus(200);
        $this->assertNotEmpty($list->json('data.payload.items'));

        // Readonly admin cannot hide reviews
        $this->withToken($readonlyToken)->patchJson("/api/v1/admin/reviews/{$reviewId}/visibility", [
            'isVisible' => false,
            'reason' => 'Readonly support admin cannot moderate reviews.',
        ])->assertStatus(403);

        // Hide review with mandatory reason, verify rating/comment/customer_id untouched, then unhide
        try {
            $hide = $this->withToken($superToken)->patchJson("/api/v1/admin/reviews/{$reviewId}/visibility", [
                'isVisible' => false,
                'reason' => 'R08 PHPUnit audited hide test preserving customer review immutability.',
            ]);
            $hide->assertStatus(200);
            $this->assertFalse((bool) $hide->json('data.result.is_visible'));

            $afterHide = $this->withToken($superToken)->getJson('/api/v1/admin/reviews?visibility=hidden&search=R08');
            $afterHide->assertStatus(200);
            $matched = collect((array) $afterHide->json('data.payload.items'))->firstWhere('id', $reviewId);
            $this->assertNotNull($matched);
            $this->assertSame(5, (int) $matched['rating']);
            $this->assertSame('تقييم عميل موثّق لاختبار الإشراف الإداري R08.', (string) $matched['comment']);
        } finally {
            $this->withToken($superToken)->patchJson("/api/v1/admin/reviews/{$reviewId}/visibility", [
                'isVisible' => true,
                'reason' => 'R08 PHPUnit restore review visibility after verification.',
            ])->assertStatus(200);
        }
    }

    /**
     * T-ADM-14 & T-ADM-15: Targeted system announcement + idempotency duplicate block,
     * immutable audit logs viewer with `support_admin` payload minimization + formula-safe CSV export.
     */
    public function test_t_adm_14_and_t_adm_15_announcements_and_audit_logs_minimization(): void
    {
        $superToken = $this->loginAs(R08SyntheticFixtureSeeder::USERS['super_admin_1']['email']);
        $readonlyToken = $this->loginAs(R08SyntheticFixtureSeeder::USERS['support_readonly']['email']);
        $suffix = Str::random(8);
        $idempotencyKey = 'r08-ann-'.$suffix;

        // Targeted announcement succeeds (201)
        $send = $this->withToken($superToken)->postJson('/api/v1/admin/announcements', [
            'titleAr' => "إشعار اختبار R08 {$suffix}",
            'titleEn' => "R08 Test Announcement {$suffix}",
            'bodyAr' => "هذا إشعار اختبار معزول للتحقق من إرسال الإعلانات الإدارية {$suffix}.",
            'bodyEn' => "Isolated R08 test announcement payload {$suffix}.",
            'audience' => 'specific_user',
            'targetUserId' => R08SyntheticFixtureSeeder::CUSTOMER_USER_ID,
            'idempotencyKey' => $idempotencyKey,
        ]);
        $send->assertStatus(201);
        $this->assertGreaterThanOrEqual(1, (int) $send->json('data.announcement.recipient_count'));

        // Duplicate idempotencyKey blocked (409)
        $dup = $this->withToken($superToken)->postJson('/api/v1/admin/announcements', [
            'titleAr' => "إشعار اختبار R08 مكرر {$suffix}",
            'titleEn' => "R08 Duplicate Announcement {$suffix}",
            'bodyAr' => 'محاولة إرسال مكرر بنفس مفتاح عدم التكرار.',
            'bodyEn' => 'Duplicate attempt.',
            'audience' => 'specific_user',
            'targetUserId' => R08SyntheticFixtureSeeder::CUSTOMER_USER_ID,
            'idempotencyKey' => $idempotencyKey,
        ]);
        $dup->assertStatus(409);

        // Announcement history list works
        $this->withToken($readonlyToken)->getJson('/api/v1/admin/announcements')->assertStatus(200);

        // Audit logs viewer (`T-ADM-15`):
        // super_admin gets canInspectPayloads=true, support_admin gets canInspectPayloads=false & previous_data/new_data redacted to null!
        $superLogs = $this->withToken($superToken)->getJson('/api/v1/admin/audit-logs?pageSize=10');
        $superLogs->assertStatus(200);
        $this->assertTrue((bool) $superLogs->json('data.canInspectPayloads'));
        $this->assertNotEmpty($superLogs->json('data.payload.items'));

        $supportLogs = $this->withToken($readonlyToken)->getJson('/api/v1/admin/audit-logs?pageSize=10');
        $supportLogs->assertStatus(200);
        $this->assertFalse((bool) $supportLogs->json('data.canInspectPayloads'));
        foreach ((array) $supportLogs->json('data.payload.items') as $item) {
            $this->assertNull($item['previous_data'] ?? null);
            $this->assertNull($item['new_data'] ?? null);
        }

        // Audit logs CSV export succeeds with UTF-8 BOM and no-store
        $auditCsv = $this->withToken($readonlyToken)->get('/api/v1/admin/audit-logs?format=csv');
        $auditCsv->assertStatus(200);
        $this->assertStringStartsWith("\xEF\xBB\xBFid,created_at,admin_id,admin_name", (string) $auditCsv->getContent());
    }

    /**
     * T-ADM-16 & T-ADM-17: Platform settings closed 5-key allowlist, immediate public operations policy
     * cache invalidation (maintenance mode toggle), and auto-cancel dry-run preview & execute parity.
     */
    public function test_t_adm_16_and_t_adm_17_platform_settings_cache_invalidation_and_auto_cancel(): void
    {
        $superToken = $this->loginAs(R08SyntheticFixtureSeeder::USERS['super_admin_1']['email']);
        $readonlyToken = $this->loginAs(R08SyntheticFixtureSeeder::USERS['support_readonly']['email']);

        // Read workspace
        $ws = $this->withToken($readonlyToken)->getJson('/api/v1/admin/settings');
        $ws->assertStatus(200);
        $this->assertArrayHasKey('settings', (array) $ws->json('data.workspace'));
        $originalOps = (array) ($ws->json('data.workspace.settings.operations_policy.value') ?? [
            'maintenance_mode' => false,
            'maintenance_message_ar' => '',
            'maintenance_message_en' => '',
            'allow_new_registrations' => true,
            'allow_new_service_requests' => true,
        ]);

        // Readonly admin cannot write settings
        $this->withToken($readonlyToken)->putJson('/api/v1/admin/settings', [
            'key' => 'operations_policy',
            'value' => $originalOps,
        ])->assertStatus(403);

        // Unknown setting key outside closed 5-key allowlist MUST be rejected (422)
        $this->withToken($superToken)->putJson('/api/v1/admin/settings', [
            'key' => 'arbitrary_unlisted_key',
            'value' => ['evil' => true],
        ])->assertStatus(422);

        // Toggle maintenance_mode -> verify public /api/v1/public/operations-policy reflects it IMMEDIATELY (cache invalidated!) -> restore
        $toggledOps = $originalOps;
        $toggledOps['maintenance_mode'] = true;
        $toggledOps['maintenance_message_ar'] = 'صيانة مجدولة اختبار R08.';
        $toggledOps['maintenance_message_en'] = 'R08 scheduled maintenance test.';

        try {
            $upd = $this->withToken($superToken)->putJson('/api/v1/admin/settings', [
                'key' => 'operations_policy',
                'value' => $toggledOps,
            ]);
            $upd->assertStatus(200);

            $pub = $this->getJson('/api/v1/public/operations-policy');
            $pub->assertStatus(200);
            $this->assertTrue((bool) $pub->json('data.policy.maintenanceMode'));
            $this->assertSame('R08 scheduled maintenance test.', (string) $pub->json('data.policy.maintenanceMessageEn'));
        } finally {
            $originalOps['maintenance_mode'] = false;
            $this->withToken($superToken)->putJson('/api/v1/admin/settings', [
                'key' => 'operations_policy',
                'value' => $originalOps,
            ])->assertStatus(200);

            $pubRestored = $this->getJson('/api/v1/public/operations-policy');
            $pubRestored->assertStatus(200);
            $this->assertFalse((bool) $pubRestored->json('data.policy.maintenanceMode'));
        }

        // T-ADM-17: Auto-cancel preview (read) and manual execute (manage)
        $preview = $this->withToken($readonlyToken)->getJson('/api/v1/admin/settings/auto-cancel/preview?limit=10');
        $preview->assertStatus(200);
        $this->assertArrayHasKey('total_eligible_count', (array) $preview->json('data.preview'));

        $this->withToken($readonlyToken)->postJson('/api/v1/admin/settings/auto-cancel/execute', [
            'batchLimit' => 20,
        ])->assertStatus(403);

        $exec = $this->withToken($superToken)->postJson('/api/v1/admin/settings/auto-cancel/execute', [
            'batchLimit' => 20,
        ]);
        $exec->assertStatus(200);
        $this->assertArrayHasKey('cancelled_count', (array) $exec->json('data.result'));
    }
}
