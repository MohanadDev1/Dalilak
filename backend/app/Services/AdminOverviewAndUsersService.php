<?php

namespace App\Services;

use App\Support\ActorContext;
use App\Support\AdminRbac;
use Illuminate\Database\ConnectionInterface;
use Throwable;

/**
 * R08 Group A — Admin Overview Stats, Permission-Scoped Quick Search,
 * Users Management (+ CSV Export & Immediate Sanctum Revocation), and
 * Super-Admin Exclusive Roles Management (`F-050`, `F-051`, `F-052`, `F-053`).
 */
final class AdminOverviewAndUsersService
{
    private const UUID_REGEX = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i';

    public const MAX_USERS_CSV_ROWS = 5000;

    /**
     * GET /api/v1/admin/stats
     *
     * @param  array<string, mixed>  $adminContext
     * @return array<string, mixed>
     */
    public function getOverviewStats(string $actorId, array $adminContext): array
    {
        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($adminContext): array {
                $raw = $conn->scalar('SELECT public.get_admin_platform_stats()');
                $decoded = is_string($raw) ? json_decode($raw, true) : null;
                if (! is_array($decoded)) {
                    return ['ok' => false, 'status' => 500, 'errorCode' => 'SERVER_ERROR'];
                }

                $canReviewIdentity = AdminRbac::hasPermission($adminContext, 'identity:review');
                $canReadDisputes = AdminRbac::hasPermission($adminContext, 'disputes:read');
                $canReadReports = AdminRbac::hasPermission($adminContext, 'reports:read');
                $canReadRequests = AdminRbac::hasPermission($adminContext, 'requests:read');
                $canReadTrust = AdminRbac::hasPermission($adminContext, 'trust:read');
                $canReadAudit = AdminRbac::hasPermission($adminContext, 'audit:read');

                $pendingIdentityReviews = null;
                if ($canReviewIdentity) {
                    $idRaw = $conn->scalar(
                        "SELECT public.admin_list_identity_submissions(NULL, 'pending_review', 'all', 'all', 'all', NULL, NULL, 1, 0)",
                    );
                    $idDecoded = is_string($idRaw) ? json_decode($idRaw, true) : null;
                    $pendingIdentityReviews = (int) ($idDecoded['summary']['pending_review'] ?? $idDecoded['total_count'] ?? 0);
                }

                $activeDisputes = null;
                if ($canReadDisputes) {
                    $activeDisputes = (int) $conn->scalar(
                        "SELECT count(*)::integer FROM public.request_disputes
                         WHERE status NOT IN ('resolved', 'resolved_resume', 'resolved_cancelled', 'resolved_completed', 'dismissed')",
                    );
                }

                $activeSafetyReports = null;
                if ($canReadReports) {
                    $activeSafetyReports = (int) $conn->scalar(
                        "SELECT count(*)::integer FROM public.safety_reports
                         WHERE status IN ('submitted', 'under_review', 'awaiting_evidence')",
                    );
                }

                $stageOverdueRequests = null;
                if ($canReadRequests) {
                    $stageOverdueRequests = (int) $conn->scalar(
                        "SELECT count(*)::integer FROM public.service_requests
                         WHERE status IN ('accepted', 'in_progress', 'delivered', 'revision_requested')
                           AND deadline_paused_at IS NULL
                           AND COALESCE(has_active_dispute, false) = false
                           AND stage_deadline_at < timezone('utc', now())",
                    );
                }

                $pendingTrustAppeals = null;
                $pendingTrustApprovals = null;
                if ($canReadTrust) {
                    $appRaw = $conn->scalar("SELECT public.admin_list_trust_ledger('pending_appeals', NULL, 1, 1)");
                    $appDecoded = is_string($appRaw) ? json_decode($appRaw, true) : null;
                    $pendingTrustAppeals = (int) ($appDecoded['total'] ?? 0);

                    $aprRaw = $conn->scalar("SELECT public.admin_list_trust_ledger('pending_approval', NULL, 1, 1)");
                    $aprDecoded = is_string($aprRaw) ? json_decode($aprRaw, true) : null;
                    $pendingTrustApprovals = (int) ($aprDecoded['total'] ?? 0);
                }

                $recentActivity = null;
                if ($canReadAudit) {
                    $rows = $conn->select(
                        'SELECT a.id, a.admin_id, a.entity_type, a.entity_id, a.action_type, a.reason, a.created_at,
                                p.full_name AS admin_name
                         FROM public.admin_activity_logs a
                         LEFT JOIN public.profiles p ON p.id = a.admin_id
                         ORDER BY a.created_at DESC
                         LIMIT 8',
                    );
                    $recentActivity = array_map(static fn (object $r): array => [
                        'id' => (string) $r->id,
                        'adminId' => (string) $r->admin_id,
                        'adminName' => $r->admin_name !== null ? (string) $r->admin_name : null,
                        'entityType' => (string) $r->entity_type,
                        'entityId' => (string) $r->entity_id,
                        'actionType' => (string) $r->action_type,
                        'reason' => $r->reason !== null ? (string) $r->reason : null,
                        'createdAt' => (string) $r->created_at,
                    ], $rows);
                }

                return [
                    'ok' => true,
                    'status' => 200,
                    'stats' => $decoded,
                    'operationalCounts' => [
                        'pendingIdentityReviews' => $pendingIdentityReviews,
                        'activeDisputes' => $activeDisputes,
                        'activeSafetyReports' => $activeSafetyReports,
                        'stageOverdueRequests' => $stageOverdueRequests,
                        'pendingTrustAppeals' => $pendingTrustAppeals,
                        'pendingTrustApprovals' => $pendingTrustApprovals,
                    ],
                    'recentActivity' => $recentActivity,
                ];
            });
        } catch (Throwable $e) {
            return $this->mapAdminException($e);
        }
    }

    /**
     * GET /api/v1/admin/quick-search?q=...
     * Strictly permission-scoped across users, categories, providers, services, requests.
     * NEVER touches `request_messages` or `provider_favorites`, and returns ONLY safe display fields.
     *
     * @param  array<string, mixed>  $adminContext
     * @return array<string, mixed>
     */
    public function quickSearch(string $actorId, array $adminContext, string $query): array
    {
        $trimmed = trim($query);
        $sanitized = preg_replace('/[%_\\\\,()]/u', '', $trimmed) ?? '';
        if ($sanitized === '' || mb_strlen($trimmed, 'UTF-8') > 80) {
            return [
                'ok' => true,
                'status' => 200,
                'results' => [
                    'users' => [],
                    'categories' => [],
                    'providers' => [],
                    'services' => [],
                    'requests' => [],
                ],
            ];
        }

        $pattern = '%'.$sanitized.'%';
        $canUsers = AdminRbac::hasPermission($adminContext, 'users:read');
        $canCategories = AdminRbac::hasPermission($adminContext, 'categories:read');
        $canProviders = AdminRbac::hasPermission($adminContext, 'providers:read');
        $canServices = AdminRbac::hasPermission($adminContext, 'services:read');
        $canRequests = AdminRbac::hasPermission($adminContext, 'requests:read');

        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $pattern,
                $canUsers,
                $canCategories,
                $canProviders,
                $canServices,
                $canRequests,
            ): array {
                $users = [];
                if ($canUsers) {
                    $rows = $conn->select(
                        "SELECT id, full_name, email, account_status, is_active
                         FROM public.profiles
                         WHERE full_name ILIKE ? OR email ILIKE ?
                         ORDER BY created_at DESC
                         LIMIT 5",
                        [$pattern, $pattern],
                    );
                    foreach ($rows as $u) {
                        $users[] = [
                            'id' => (string) $u->id,
                            'fullName' => (string) $u->full_name,
                            'email' => $u->email !== null ? (string) $u->email : null,
                            'accountStatus' => ((string) $u->account_status === 'suspended' || ! (bool) $u->is_active)
                                ? 'suspended'
                                : 'active',
                            'href' => '/admin/users/'.(string) $u->id,
                        ];
                    }
                }

                $categories = [];
                if ($canCategories) {
                    $rows = $conn->select(
                        "SELECT id, name_ar, name_en, slug, is_active
                         FROM public.categories
                         WHERE name_ar ILIKE ? OR name_en ILIKE ? OR slug ILIKE ?
                         ORDER BY sort_order ASC
                         LIMIT 5",
                        [$pattern, $pattern, $pattern],
                    );
                    foreach ($rows as $c) {
                        $categories[] = [
                            'id' => (string) $c->id,
                            'nameAr' => (string) $c->name_ar,
                            'nameEn' => (string) $c->name_en,
                            'slug' => (string) $c->slug,
                            'isActive' => (bool) $c->is_active,
                            'href' => '/admin/categories?q='.rawurlencode((string) $c->slug),
                        ];
                    }
                }

                $providers = [];
                if ($canProviders) {
                    $rows = $conn->select(
                        "SELECT id, display_name, slug, verification_status
                         FROM public.provider_profiles
                         WHERE display_name ILIKE ? OR slug ILIKE ? OR primary_specialization ILIKE ?
                         ORDER BY updated_at DESC
                         LIMIT 5",
                        [$pattern, $pattern, $pattern],
                    );
                    foreach ($rows as $p) {
                        $providers[] = [
                            'id' => (string) $p->id,
                            'displayName' => (string) $p->display_name,
                            'slug' => (string) $p->slug,
                            'verificationStatus' => (string) $p->verification_status,
                            'href' => '/admin/providers/'.(string) $p->id,
                        ];
                    }
                }

                $services = [];
                if ($canServices) {
                    $rows = $conn->select(
                        "SELECT id, title_ar, title_en, slug, status
                         FROM public.services
                         WHERE title_ar ILIKE ? OR title_en ILIKE ? OR slug ILIKE ?
                         ORDER BY created_at DESC
                         LIMIT 5",
                        [$pattern, $pattern, $pattern],
                    );
                    foreach ($rows as $s) {
                        $services[] = [
                            'id' => (string) $s->id,
                            'titleAr' => (string) $s->title_ar,
                            'titleEn' => $s->title_en !== null ? (string) $s->title_en : null,
                            'slug' => (string) $s->slug,
                            'status' => (string) $s->status,
                            'href' => '/admin/services?q='.rawurlencode((string) $s->slug),
                        ];
                    }
                }

                $requests = [];
                if ($canRequests) {
                    $rows = $conn->select(
                        "SELECT id, status, location
                         FROM public.service_requests
                         WHERE description ILIKE ? OR location ILIKE ?
                         ORDER BY created_at DESC
                         LIMIT 5",
                        [$pattern, $pattern],
                    );
                    foreach ($rows as $r) {
                        $requests[] = [
                            'id' => (string) $r->id,
                            'status' => (string) $r->status,
                            'location' => $r->location !== null ? (string) $r->location : null,
                            'href' => '/admin/requests/'.(string) $r->id,
                        ];
                    }
                }

                return [
                    'ok' => true,
                    'status' => 200,
                    'results' => [
                        'users' => $users,
                        'categories' => $categories,
                        'providers' => $providers,
                        'services' => $services,
                        'requests' => $requests,
                    ],
                ];
            });
        } catch (Throwable $e) {
            return $this->mapAdminException($e);
        }
    }

    /**
     * GET /api/v1/admin/users (`public.admin_list_users`)
     *
     * @param  array<string, mixed>  $filters
     * @return array<string, mixed>
     */
    public function listUsers(string $actorId, array $filters): array
    {
        $search = isset($filters['search']) && is_string($filters['search']) ? trim($filters['search']) : null;
        if ($search === '') {
            $search = null;
        }
        $status = (string) ($filters['status'] ?? 'all');
        $role = (string) ($filters['role'] ?? 'all');
        $accountType = (string) ($filters['accountType'] ?? 'all');
        $verificationStatus = (string) ($filters['verificationStatus'] ?? 'all');
        $adminRole = (string) ($filters['adminRole'] ?? 'all');
        $sortBy = (string) ($filters['sortBy'] ?? 'created_desc');
        $page = max(1, (int) ($filters['page'] ?? 1));
        $pageSize = max(1, min(100, (int) ($filters['pageSize'] ?? 20)));
        $offset = ($page - 1) * $pageSize;

        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $search,
                $status,
                $role,
                $pageSize,
                $offset,
                $accountType,
                $verificationStatus,
                $adminRole,
                $sortBy,
                $page,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_list_users(?, ?, ?, ?, ?, ?, ?, ?, ?)',
                    [
                        $search,
                        $status,
                        $role,
                        $pageSize,
                        $offset,
                        $accountType,
                        $verificationStatus,
                        $adminRole,
                        $sortBy,
                    ],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : null;
                if (! is_array($decoded)) {
                    return ['ok' => false, 'status' => 500, 'errorCode' => 'SERVER_ERROR'];
                }

                return [
                    'ok' => true,
                    'status' => 200,
                    'payload' => $decoded,
                    'page' => $page,
                    'pageSize' => $pageSize,
                ];
            });
        } catch (Throwable $e) {
            return $this->mapAdminException($e);
        }
    }

    /**
     * Generates a formula-injection-safe CSV export of filtered users (`format=csv`).
     *
     * @param  array<string, mixed>  $filters
     * @return array<string, mixed>
     */
    public function exportUsersCsv(string $actorId, array $filters): array
    {
        $allItems = [];
        $page = 1;
        $batchSize = 100;
        $truncated = false;
        $totalCount = 0;

        while (count($allItems) < self::MAX_USERS_CSV_ROWS) {
            $res = $this->listUsers($actorId, [
                ...$filters,
                'page' => $page,
                'pageSize' => $batchSize,
            ]);
            if (! $res['ok']) {
                return $res;
            }
            $payload = $res['payload'];
            $totalCount = (int) ($payload['total_count'] ?? 0);
            $batch = is_array($payload['items'] ?? null) ? $payload['items'] : [];
            if ($batch === []) {
                break;
            }
            foreach ($batch as $item) {
                if (count($allItems) >= self::MAX_USERS_CSV_ROWS) {
                    $truncated = true;
                    break;
                }
                $allItems[] = $item;
            }
            if (count($batch) < $batchSize) {
                break;
            }
            $page++;
        }

        if ($totalCount > count($allItems)) {
            $truncated = true;
        }

        $headers = [
            'id',
            'full_name',
            'email',
            'phone',
            'role',
            'admin_role',
            'account_status',
            'city',
            'area',
            'has_provider_profile',
            'provider_verification_status',
            'created_at',
            'last_sign_in_at',
        ];
        $lines = [implode(',', $headers)];
        foreach ($allItems as $u) {
            if (! is_array($u)) {
                continue;
            }
            $provider = is_array($u['provider_summary'] ?? null) ? $u['provider_summary'] : null;
            $lines[] = implode(',', [
                AdminRbac::escapeCsvCell($u['id'] ?? ''),
                AdminRbac::escapeCsvCell($u['full_name'] ?? ''),
                AdminRbac::escapeCsvCell($u['email'] ?? ''),
                AdminRbac::escapeCsvCell($u['phone'] ?? ''),
                AdminRbac::escapeCsvCell($u['role'] ?? ''),
                AdminRbac::escapeCsvCell($u['admin_role'] ?? ''),
                AdminRbac::escapeCsvCell($u['account_status'] ?? ''),
                AdminRbac::escapeCsvCell($u['city'] ?? ''),
                AdminRbac::escapeCsvCell($u['area'] ?? ''),
                AdminRbac::escapeCsvCell((bool) ($u['has_provider_profile'] ?? false)),
                AdminRbac::escapeCsvCell($provider['verification_status'] ?? ''),
                AdminRbac::escapeCsvCell($u['created_at'] ?? ''),
                AdminRbac::escapeCsvCell($u['last_sign_in_at'] ?? ''),
            ]);
        }

        return [
            'ok' => true,
            'status' => 200,
            'csv' => "\xEF\xBB\xBF".implode("\r\n", $lines)."\r\n",
            'rowCount' => count($allItems),
            'totalCount' => $totalCount,
            'truncated' => $truncated,
        ];
    }

    /**
     * GET /api/v1/admin/users/{id} (`public.admin_get_user_detail`)
     *
     * @return array<string, mixed>
     */
    public function getUserDetail(
        string $actorId,
        string $targetUserId,
        int $auditLimit = 25,
        int $auditOffset = 0,
    ): array {
        if (! $this->isUuid($targetUserId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $safeLimit = max(1, min(100, $auditLimit));
        $safeOffset = max(0, $auditOffset);

        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $targetUserId,
                $safeLimit,
                $safeOffset,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_get_user_detail(?::uuid, ?, ?)',
                    [$targetUserId, $safeLimit, $safeOffset],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : null;
                if (! is_array($decoded)) {
                    return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
                }

                return [
                    'ok' => true,
                    'status' => 200,
                    'detail' => $decoded,
                ];
            });
        } catch (Throwable $e) {
            return $this->mapAdminException($e);
        }
    }

    /**
     * PATCH /api/v1/admin/users/{id}/status (`public.admin_set_user_account_status`)
     * Atomically updates status, revokes all Sanctum sessions on suspend, writes immutable
     * `admin_audit_logs`, and invalidates public catalog caches.
     *
     * @return array<string, mixed>
     */
    public function updateUserAccountStatus(
        string $actorId,
        string $targetUserId,
        string $newStatus,
        ?string $reason,
    ): array {
        if (! $this->isUuid($targetUserId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $normalized = strtolower(trim($newStatus));
        if (! in_array($normalized, ['active', 'suspended'], true)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $cleanReason = $reason !== null && trim($reason) !== '' ? trim($reason) : null;
        if ($normalized === 'suspended' && ($cleanReason === null || mb_strlen($cleanReason, 'UTF-8') < 10)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'REASON_REQUIRED'];
        }

        try {
            $result = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $targetUserId,
                $normalized,
                $cleanReason,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_set_user_account_status(?::uuid, ?, ?)',
                    [$targetUserId, $normalized, $cleanReason],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                return [
                    'ok' => true,
                    'status' => 200,
                    'result' => is_array($decoded) ? $decoded : [],
                ];
            });
        } catch (Throwable $e) {
            return $this->mapAdminException($e);
        }

        PublicCatalogService::invalidatePublicCatalogCaches();

        return $result;
    }

    /**
     * GET /api/v1/admin/roles (`public.admin_list_admin_roles`)
     *
     * @return array<string, mixed>
     */
    public function listAdminRoles(string $actorId): array
    {
        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn): array {
                $raw = $conn->scalar('SELECT public.admin_list_admin_roles()');
                $decoded = is_string($raw) ? json_decode($raw, true) : null;
                if (! is_array($decoded)) {
                    return ['ok' => false, 'status' => 500, 'errorCode' => 'SERVER_ERROR'];
                }

                return [
                    'ok' => true,
                    'status' => 200,
                    'directory' => $decoded,
                ];
            });
        } catch (Throwable $e) {
            return $this->mapAdminException($e);
        }
    }

    /**
     * GET /api/v1/admin/roles?searchPromotable=... (`public.admin_search_promotable_users`)
     *
     * @return array<string, mixed>
     */
    public function searchPromotableUsers(string $actorId, ?string $search, int $limit = 15): array
    {
        $cleanSearch = $search !== null && trim($search) !== '' ? trim($search) : null;
        $safeLimit = max(1, min(50, $limit));

        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($cleanSearch, $safeLimit): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_search_promotable_users(?, ?)',
                    [$cleanSearch, $safeLimit],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                return [
                    'ok' => true,
                    'status' => 200,
                    'candidates' => is_array($decoded) ? $decoded : [],
                ];
            });
        } catch (Throwable $e) {
            return $this->mapAdminException($e);
        }
    }

    /**
     * POST /api/v1/admin/roles (`public.admin_assign_admin_role`)
     *
     * @param  list<string>  $permissions
     * @return array<string, mixed>
     */
    public function assignAdminRole(
        string $actorId,
        string $targetUserId,
        string $role,
        array $permissions,
        ?string $notes,
    ): array {
        if (! $this->isUuid($targetUserId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $pgArray = $this->toPgTextArray($permissions);
        $cleanNotes = $notes !== null && trim($notes) !== '' ? trim($notes) : null;

        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $targetUserId,
                $role,
                $pgArray,
                $cleanNotes,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_assign_admin_role(?::uuid, ?, ?::text[], ?)',
                    [$targetUserId, strtolower(trim($role)), $pgArray, $cleanNotes],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                return [
                    'ok' => true,
                    'status' => 201,
                    'assignment' => is_array($decoded) ? $decoded : [],
                ];
            });
        } catch (Throwable $e) {
            return $this->mapAdminException($e);
        }
    }

    /**
     * PATCH /api/v1/admin/roles/{targetUserId} — updates role/permissions (`admin_update_admin_role`)
     * or toggles active status (`admin_set_admin_role_status`) with last-super-admin protection.
     *
     * @param  list<string>|null  $permissions
     * @return array<string, mixed>
     */
    public function updateAdminRoleOrStatus(
        string $actorId,
        string $targetUserId,
        ?string $role,
        ?array $permissions,
        ?string $notes,
        ?bool $isActive,
        ?string $reason,
    ): array {
        if (! $this->isUuid($targetUserId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            return ActorContext::runAs($actorId, function (ConnectionInterface $conn) use (
                $targetUserId,
                $role,
                $permissions,
                $notes,
                $isActive,
                $reason,
            ): array {
                if ($isActive !== null && $role === null) {
                    $cleanReason = $reason !== null && trim($reason) !== '' ? trim($reason) : null;
                    $raw = $conn->scalar(
                        'SELECT public.admin_set_admin_role_status(?::uuid, ?::boolean, ?)',
                        [$targetUserId, $isActive ? 'true' : 'false', $cleanReason],
                    );
                    $decoded = is_string($raw) ? json_decode($raw, true) : [];

                    return [
                        'ok' => true,
                        'status' => 200,
                        'assignment' => is_array($decoded) ? $decoded : [],
                    ];
                }

                if ($role === null) {
                    return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
                }

                $pgArray = $this->toPgTextArray($permissions ?? []);
                $cleanNotes = $notes !== null && trim($notes) !== '' ? trim($notes) : null;
                $raw = $conn->scalar(
                    'SELECT public.admin_update_admin_role(?::uuid, ?, ?::text[], ?)',
                    [$targetUserId, strtolower(trim($role)), $pgArray, $cleanNotes],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                return [
                    'ok' => true,
                    'status' => 200,
                    'assignment' => is_array($decoded) ? $decoded : [],
                ];
            });
        } catch (Throwable $e) {
            return $this->mapAdminException($e);
        }
    }

    /**
     * @param  list<string>  $items
     */
    private function toPgTextArray(array $items): string
    {
        $clean = [];
        foreach ($items as $item) {
            if (! is_string($item)) {
                continue;
            }
            $t = strtolower(trim($item));
            if ($t === '') {
                continue;
            }
            $clean[] = '"'.str_replace(['\\', '"'], ['\\\\', '\\"'], $t).'"';
        }

        return '{'.implode(',', array_unique($clean)).'}';
    }

    /**
     * @return array<string, mixed>
     */
    private function mapAdminException(Throwable $e): array
    {
        $msg = $e->getMessage();

        if (str_contains($msg, 'SELF_ROLE_MODIFICATION_FORBIDDEN') || str_contains($msg, 'suspend their own account')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'SELF_ACTION_FORBIDDEN'];
        }
        if (str_contains($msg, 'LAST_SUPER_ADMIN_PROTECTED') || str_contains($msg, 'last active super administrator') || str_contains($msg, 'last active administrator')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'LAST_SUPER_ADMIN_PROTECTED'];
        }
        if (str_contains($msg, 'ESCALATION_FORBIDDEN')) {
            return ['ok' => false, 'status' => 403, 'errorCode' => 'ESCALATION_FORBIDDEN'];
        }
        if (str_contains($msg, 'ACTIVE_TRANSACTIONS_REQUIRE_TRUST_APPROVE')) {
            return ['ok' => false, 'status' => 403, 'errorCode' => 'ACTIVE_TRANSACTIONS_REQUIRE_TRUST_APPROVE'];
        }
        if (str_contains($msg, 'REASON_REQUIRED')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'REASON_REQUIRED'];
        }
        if (str_contains($msg, 'PERMISSIONS_REQUIRED')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'PERMISSIONS_REQUIRED'];
        }
        if (str_contains($msg, 'ALREADY_ASSIGNED')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'ALREADY_ASSIGNED'];
        }
        if (str_contains($msg, 'NO_STATUS_CHANGE') || str_contains($msg, 'No status change')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'NO_STATUS_CHANGE'];
        }
        if (str_contains($msg, 'TARGET_ACCOUNT_INACTIVE')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'TARGET_ACCOUNT_INACTIVE'];
        }
        if (str_contains($msg, 'USER_NOT_FOUND') || str_contains($msg, 'NOT_FOUND') || str_contains($msg, 'Not found')) {
            return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
        }
        if (str_contains($msg, 'Forbidden') || str_contains($msg, 'FORBIDDEN') || str_contains($msg, 'Access denied')) {
            return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
        }
        if (str_contains($msg, 'Unauthorized') || str_contains($msg, 'UNAUTHORIZED')) {
            return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
        }

        return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
    }

    private function isUuid(string $value): bool
    {
        return preg_match(self::UUID_REGEX, trim($value)) === 1;
    }
}
