<?php

namespace App\Services;

use App\Support\ActorContext;
use App\Support\AdminRbac;
use App\Support\RealtimeBroadcaster;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Support\Facades\Cache;
use Throwable;

/**
 * R08 Group D — Admin System Announcements (Targeted & Chunked Broadcast),
 * Immutable Audit Logs Viewer (+ Formula-Safe CSV Export), and Platform
 * Settings Workspace + Auto-Cancel Dry-Run Preview & Execution
 * (`F-063`, `F-064`, `F-065`).
 */
final class AdminAnnouncementsAuditSettingsService
{
    private const UUID_REGEX = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i';

    public const MAX_AUDIT_CSV_ROWS = 5000;

    private const ALLOWED_SETTING_KEYS = [
        'request_auto_cancel_days',
        'request_policy',
        'transaction_deadline_policy',
        'local_payment_policy',
        'operations_policy',
    ];

    public function __construct(
        private readonly RealtimeBroadcaster $realtime,
    ) {}

    // -------------------------------------------------------------------------
    // F-063: System Announcements
    // -------------------------------------------------------------------------

    /**
     * GET /api/v1/admin/announcements (`public.admin_list_system_announcements` or target user search)
     *
     * @param  array<string, mixed>  $adminContext
     * @return array<string, mixed>
     */
    public function listAnnouncements(
        string $actorId,
        array $adminContext,
        int $page = 1,
        int $pageSize = 20,
        ?string $searchUsers = null,
    ): array {
        $canSend = AdminRbac::hasPermission($adminContext, 'settings:manage');

        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $canSend,
                $page,
                $pageSize,
                $searchUsers,
            ): array {
                if ($searchUsers !== null) {
                    if (! $canSend) {
                        return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
                    }
                    $q = trim($searchUsers);
                    if ($q !== '') {
                        $pat = '%'.str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $q).'%';
                        $rows = $conn->select(
                            "SELECT id, full_name, email, contact_email
                             FROM public.profiles
                             WHERE is_active = true AND account_status = 'active'
                               AND (full_name ILIKE ? OR email ILIKE ? OR contact_email ILIKE ?)
                             ORDER BY created_at DESC
                             LIMIT 20",
                            [$pat, $pat, $pat],
                        );
                    } else {
                        $rows = $conn->select(
                            "SELECT id, full_name, email, contact_email
                             FROM public.profiles
                             WHERE is_active = true AND account_status = 'active'
                             ORDER BY created_at DESC
                             LIMIT 20",
                        );
                    }

                    return [
                        'ok' => true,
                        'status' => 200,
                        'users' => array_map(static fn (object $r): array => [
                            'id' => (string) $r->id,
                            'fullName' => (string) $r->full_name,
                            'email' => $r->email !== null ? (string) $r->email : ($r->contact_email !== null ? (string) $r->contact_email : null),
                        ], $rows),
                    ];
                }

                $safePage = max(1, $page);
                $safeSize = max(1, min(100, $pageSize));
                $offset = ($safePage - 1) * $safeSize;

                $raw = $conn->scalar(
                    'SELECT public.admin_list_system_announcements(?, ?)',
                    [$safeSize, $offset],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : null;
                if (! is_array($decoded)) {
                    return ['ok' => false, 'status' => 500, 'errorCode' => 'SERVER_ERROR'];
                }

                return [
                    'ok' => true,
                    'status' => 200,
                    'payload' => $decoded,
                    'page' => $safePage,
                    'pageSize' => $safeSize,
                    'canSend' => $canSend,
                ];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }
    }

    /**
     * POST /api/v1/admin/announcements (`public.admin_send_system_announcement`)
     * Uses PostgreSQL keyset-batched 500-recipient chunks with idempotency key & immutable audit log.
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    public function sendAnnouncement(string $actorId, array $input): array
    {
        $titleAr = trim((string) ($input['titleAr'] ?? ''));
        $bodyAr = trim((string) ($input['bodyAr'] ?? ''));
        $titleEn = trim((string) ($input['titleEn'] ?? ''));
        $bodyEn = trim((string) ($input['bodyEn'] ?? ''));
        $audience = strtolower(trim((string) ($input['audience'] ?? $input['targetAudience'] ?? '')));
        $targetUserId = isset($input['targetUserId']) && is_string($input['targetUserId']) && trim($input['targetUserId']) !== ''
            ? trim($input['targetUserId'])
            : null;
        $idempotencyKey = isset($input['idempotencyKey']) && is_string($input['idempotencyKey']) && trim($input['idempotencyKey']) !== ''
            ? trim($input['idempotencyKey'])
            : null;

        if (
            $titleAr === '' || $bodyAr === '' || $titleEn === '' || $bodyEn === ''
            || mb_strlen($titleAr, 'UTF-8') > 250 || mb_strlen($titleEn, 'UTF-8') > 250
            || mb_strlen($bodyAr, 'UTF-8') > 1000 || mb_strlen($bodyEn, 'UTF-8') > 1000
            || ! in_array($audience, ['all', 'providers', 'specific_user'], true)
        ) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        if ($audience === 'specific_user' && ($targetUserId === null || ! $this->isUuid($targetUserId))) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }
        if ($audience !== 'specific_user' && $targetUserId !== null) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            $res = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $titleAr,
                $bodyAr,
                $titleEn,
                $bodyEn,
                $audience,
                $targetUserId,
                $idempotencyKey,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_send_system_announcement(?, ?, ?, ?, ?, ?::uuid, ?)',
                    [$titleAr, $bodyAr, $titleEn, $bodyEn, $audience, $targetUserId, $idempotencyKey],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                return [
                    'ok' => true,
                    'status' => 201,
                    'announcement' => is_array($decoded) ? $decoded : [],
                ];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }

        if ($res['ok'] && $audience === 'specific_user' && $targetUserId !== null) {
            $this->realtime->notifyRecipientAfterCommit($targetUserId);
        }

        return $res;
    }

    // -------------------------------------------------------------------------
    // F-064: Immutable Audit Logs Viewer & Formula-Safe CSV Export
    // -------------------------------------------------------------------------

    /**
     * GET /api/v1/admin/audit-logs (`public.admin_list_activity_logs`)
     *
     * @param  array<string, mixed>  $adminContext
     * @param  array<string, mixed>  $filters
     * @return array<string, mixed>
     */
    public function listAuditLogs(string $actorId, array $adminContext, array $filters): array
    {
        $canInspectPayloads = AdminRbac::isSuperAdminContext($adminContext)
            || AdminRbac::normalizeToken((string) ($adminContext['role'] ?? '')) === 'admin';

        $adminId = isset($filters['adminId']) && is_string($filters['adminId']) && $this->isUuid($filters['adminId'])
            ? trim($filters['adminId'])
            : null;
        $actionType = isset($filters['actionType']) && is_string($filters['actionType']) && $filters['actionType'] !== '' && $filters['actionType'] !== 'all'
            ? trim($filters['actionType'])
            : null;
        $entityType = isset($filters['entityType']) && is_string($filters['entityType']) && $filters['entityType'] !== '' && $filters['entityType'] !== 'all'
            ? trim($filters['entityType'])
            : null;
        $dateFrom = isset($filters['dateFrom']) && is_string($filters['dateFrom']) && trim($filters['dateFrom']) !== ''
            ? (strlen(trim($filters['dateFrom'])) === 10 ? trim($filters['dateFrom']).'T00:00:00.000Z' : trim($filters['dateFrom']))
            : null;
        $dateTo = isset($filters['dateTo']) && is_string($filters['dateTo']) && trim($filters['dateTo']) !== ''
            ? (strlen(trim($filters['dateTo'])) === 10 ? trim($filters['dateTo']).'T23:59:59.999Z' : trim($filters['dateTo']))
            : null;
        $search = isset($filters['search']) && is_string($filters['search']) && trim($filters['search']) !== ''
            ? trim($filters['search'])
            : null;
        $page = max(1, (int) ($filters['page'] ?? 1));
        $pageSize = max(1, min(100, (int) ($filters['pageSize'] ?? 25)));
        $offset = ($page - 1) * $pageSize;

        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $adminId,
                $actionType,
                $entityType,
                $dateFrom,
                $dateTo,
                $search,
                $pageSize,
                $offset,
                $page,
                $canInspectPayloads,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_list_activity_logs(?::uuid, ?, ?, ?::timestamptz, ?::timestamptz, ?, ?, ?)',
                    [$adminId, $actionType, $entityType, $dateFrom, $dateTo, $search, $pageSize, $offset],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : null;
                if (! is_array($decoded)) {
                    return ['ok' => false, 'status' => 500, 'errorCode' => 'SERVER_ERROR'];
                }

                // Strictly minimize payloads for support_admin (`canInspectPayloads === false`)
                if (! $canInspectPayloads && is_array($decoded['items'] ?? null)) {
                    $decoded['items'] = array_map(static function ($item) {
                        if (is_array($item)) {
                            $item['previous_data'] = null;
                            $item['new_data'] = null;
                        }

                        return $item;
                    }, $decoded['items']);
                }

                return [
                    'ok' => true,
                    'status' => 200,
                    'payload' => $decoded,
                    'page' => $page,
                    'pageSize' => $pageSize,
                    'canInspectPayloads' => $canInspectPayloads,
                ];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }
    }

    /**
     * Generates formula-injection-safe CSV export of immutable `admin_activity_logs` (`format=csv`).
     *
     * @param  array<string, mixed>  $adminContext
     * @param  array<string, mixed>  $filters
     * @return array<string, mixed>
     */
    public function exportAuditLogsCsv(string $actorId, array $adminContext, array $filters): array
    {
        $allItems = [];
        $page = 1;
        $batchSize = 100;
        $totalCount = 0;
        $truncated = false;

        while (count($allItems) < self::MAX_AUDIT_CSV_ROWS) {
            $res = $this->listAuditLogs($actorId, $adminContext, [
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
                if (count($allItems) >= self::MAX_AUDIT_CSV_ROWS) {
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

        $headers = ['id', 'created_at', 'admin_id', 'admin_name', 'admin_email', 'action_type', 'entity_type', 'entity_id', 'reason'];
        $lines = [implode(',', $headers)];
        foreach ($allItems as $row) {
            if (! is_array($row)) {
                continue;
            }
            $lines[] = implode(',', [
                AdminRbac::escapeCsvCell($row['id'] ?? ''),
                AdminRbac::escapeCsvCell($row['created_at'] ?? ''),
                AdminRbac::escapeCsvCell($row['admin_id'] ?? ''),
                AdminRbac::escapeCsvCell($row['admin_name'] ?? ''),
                AdminRbac::escapeCsvCell($row['admin_email'] ?? ''),
                AdminRbac::escapeCsvCell($row['action_type'] ?? ''),
                AdminRbac::escapeCsvCell($row['entity_type'] ?? ''),
                AdminRbac::escapeCsvCell($row['entity_id'] ?? ''),
                AdminRbac::escapeCsvCell($row['reason'] ?? ''),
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

    // -------------------------------------------------------------------------
    // F-065: Platform Settings Workspace & Auto-Cancel Preview / Execute
    // -------------------------------------------------------------------------

    /**
     * GET /api/v1/admin/settings
     *
     * @param  array<string, mixed>  $adminContext
     * @return array<string, mixed>
     */
    public function getSettingsWorkspace(string $actorId, array $adminContext): array
    {
        $canEdit = AdminRbac::hasPermission($adminContext, 'settings:manage');

        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($canEdit): array {
                $settingRows = $conn->select(
                    "SELECT key, value, description, updated_by, created_at, updated_at
                     FROM public.platform_settings
                     WHERE key IN (
                        'request_auto_cancel_days',
                        'request_policy',
                        'transaction_deadline_policy',
                        'local_payment_policy',
                        'operations_policy',
                        'request_auto_cancel_last_run'
                     )",
                );

                $settingsMap = [];
                foreach ($settingRows as $r) {
                    $decodedVal = is_string($r->value) ? json_decode($r->value, true) : $r->value;
                    $settingsMap[(string) $r->key] = [
                        'key' => (string) $r->key,
                        'value' => $decodedVal,
                        'description' => $r->description !== null ? (string) $r->description : null,
                        'updatedBy' => $r->updated_by !== null ? (string) $r->updated_by : null,
                        'createdAt' => (string) $r->created_at,
                        'updatedAt' => (string) $r->updated_at,
                    ];
                }

                $auditRows = $conn->select(
                    'SELECT a.id, a.setting_key, a.previous_value, a.new_value, a.changed_by, a.created_at,
                            p.full_name AS changed_by_name
                     FROM public.platform_setting_audit_logs a
                     LEFT JOIN public.profiles p ON p.id = a.changed_by
                     ORDER BY a.created_at DESC
                     LIMIT 30',
                );

                $schemaRaw = $conn->scalar('SELECT public.admin_get_schema_health()');
                $schemaHealth = is_string($schemaRaw) ? json_decode($schemaRaw, true) : null;

                $autoCancelDays = (int) $conn->scalar('SELECT public.get_request_auto_cancel_days()');
                $autoCancelEnabled = (bool) $conn->scalar('SELECT public.is_request_auto_cancel_enabled()');
                $deadlineRaw = $conn->scalar('SELECT public.get_transaction_deadline_policy()');
                $deadlinePolicy = is_string($deadlineRaw) ? json_decode($deadlineRaw, true) : [];
                $pendingRequestsCount = (int) $conn->scalar(
                    "SELECT COUNT(*) FROM public.service_requests WHERE status = 'pending'",
                );
                $currentlyExpiredPendingCount = (int) $conn->scalar(
                    "SELECT COUNT(*) FROM public.service_requests
                     WHERE status = 'pending'
                       AND created_at < (NOW() - make_interval(days => ?))",
                    [$autoCancelDays > 0 ? $autoCancelDays : 30],
                );

                return [
                    'ok' => true,
                    'status' => 200,
                    'workspace' => [
                        'canEdit' => $canEdit,
                        'settings' => $settingsMap,
                        'autoCancelDays' => $autoCancelDays > 0 ? $autoCancelDays : 30,
                        'autoCancelEnabled' => $autoCancelEnabled,
                        'pendingRequestsCount' => $pendingRequestsCount,
                        'currentlyExpiredPendingCount' => $currentlyExpiredPendingCount,
                        'deadlinePolicy' => is_array($deadlinePolicy) ? $deadlinePolicy : [],
                        'auditLogs' => array_map(static fn (object $a): array => [
                            'id' => (string) $a->id,
                            'settingKey' => (string) $a->setting_key,
                            'previousValue' => is_string($a->previous_value) ? json_decode($a->previous_value, true) : $a->previous_value,
                            'newValue' => is_string($a->new_value) ? json_decode($a->new_value, true) : $a->new_value,
                            'changedBy' => $a->changed_by !== null ? (string) $a->changed_by : null,
                            'changedByName' => $a->changed_by_name !== null ? (string) $a->changed_by_name : null,
                            'createdAt' => (string) $a->created_at,
                        ], $auditRows),
                        'schemaHealth' => is_array($schemaHealth) ? $schemaHealth : ['inspectable' => false, 'applied_count' => 0, 'latest_version' => null, 'latest_name' => null],
                    ],
                ];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }
    }

    /**
     * PUT /api/v1/admin/settings
     * Strictly allows ONLY the 5 validated workspace setting keys; writes immutable
     * `platform_setting_audit_logs` via PostgreSQL trigger and immediately invalidates
     * public operations policy cache on update.
     *
     * @param  array<string, mixed>  $value
     * @return array<string, mixed>
     */
    public function updateSetting(string $actorId, string $key, array $value): array
    {
        $cleanKey = strtolower(trim($key));
        if (! in_array($cleanKey, self::ALLOWED_SETTING_KEYS, true)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'INVALID_SETTING_KEY'];
        }

        $validated = $this->validateAndNormalizeSettingValue($cleanKey, $value);
        if (! $validated['ok']) {
            return $validated;
        }
        $normalizedValue = $validated['normalized'];

        try {
            $res = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $actorId,
                $cleanKey,
                $normalizedValue,
            ): array {
                $json = json_encode($normalizedValue, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE);
                $row = $conn->selectOne(
                    'INSERT INTO public.platform_settings (key, value, updated_by)
                     VALUES (?, ?::jsonb, ?::uuid)
                     ON CONFLICT (key) DO UPDATE
                       SET value = EXCLUDED.value,
                           updated_by = EXCLUDED.updated_by,
                           updated_at = timezone(\'utc\', now())
                     RETURNING key, value, updated_by, updated_at',
                    [$cleanKey, $json, $actorId],
                );

                return [
                    'ok' => true,
                    'status' => 200,
                    'setting' => [
                        'key' => (string) $row->key,
                        'value' => is_string($row->value) ? json_decode($row->value, true) : $row->value,
                        'updatedBy' => $row->updated_by !== null ? (string) $row->updated_by : null,
                        'updatedAt' => (string) $row->updated_at,
                    ],
                ];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }

        PublicCatalogService::invalidatePublicCatalogCaches();

        return $res;
    }

    /**
     * GET /api/v1/admin/settings/auto-cancel/preview (`public.admin_preview_expired_pending_requests`)
     *
     * @return array<string, mixed>
     */
    public function previewAutoCancel(string $actorId, int $limit = 25): array
    {
        $safeLimit = max(1, min(100, $limit));

        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($safeLimit): array {
                $raw = $conn->scalar('SELECT public.admin_preview_expired_pending_requests(?)', [$safeLimit]);
                $decoded = is_string($raw) ? json_decode($raw, true) : null;
                if (! is_array($decoded)) {
                    return ['ok' => false, 'status' => 500, 'errorCode' => 'SERVER_ERROR'];
                }

                return ['ok' => true, 'status' => 200, 'preview' => $decoded];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }
    }

    /**
     * POST /api/v1/admin/settings/auto-cancel/execute (`public.admin_execute_auto_cancel_expired_requests`)
     * Shares the exact same `ScheduledJobsService::lockKey('cancel-expired-requests')` non-overlap
     * lock as the 03:00 UTC scheduler so manual and scheduled batches can NEVER collide!
     *
     * @return array<string, mixed>
     */
    public function executeAutoCancel(string $actorId, int $batchLimit = 200): array
    {
        $safeLimit = max(1, min(500, $batchLimit));
        $lock = Cache::lock(ScheduledJobsService::lockKey(ScheduledJobsService::JOB_CANCEL_EXPIRED_REQUESTS), 120);

        if (! $lock->get()) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'JOB_ALREADY_RUNNING'];
        }

        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($safeLimit): array {
                $raw = $conn->scalar('SELECT public.admin_execute_auto_cancel_expired_requests(?)', [$safeLimit]);
                $decoded = is_string($raw) ? json_decode($raw, true) : null;
                if (! is_array($decoded)) {
                    return ['ok' => false, 'status' => 500, 'errorCode' => 'SERVER_ERROR'];
                }

                return ['ok' => true, 'status' => 200, 'result' => $decoded];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        } finally {
            try {
                $lock->release();
            } catch (Throwable) {
                // Best-effort release
            }
        }
    }

    /**
     * Strict per-key validation mirroring `platform-settings-schemas.ts`.
     *
     * @param  array<string, mixed>  $val
     * @return array{ok: true, normalized: array<string, mixed>}|array{ok: false, status: int, errorCode: string}
     */
    private function validateAndNormalizeSettingValue(string $key, array $val): array
    {
        if ($key === 'request_auto_cancel_days') {
            $days = (int) ($val['days'] ?? 0);
            if ($days < 1 || $days > 365) {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
            }

            return ['ok' => true, 'normalized' => ['days' => $days]];
        }

        if ($key === 'request_policy') {
            $autoCancelEnabled = array_key_exists('auto_cancel_enabled', $val)
                ? (bool) $val['auto_cancel_enabled']
                : (bool) ($val['autoCancelEnabled'] ?? true);
            $autoCancelDays = (int) ($val['auto_cancel_days'] ?? $val['autoCancelDays'] ?? 30);
            $maxActive = (int) ($val['max_active_requests_per_customer'] ?? $val['maxActiveRequestsPerCustomer'] ?? 20);
            $allowDuplicate = array_key_exists('allow_duplicate_active_service_request', $val)
                ? (bool) $val['allow_duplicate_active_service_request']
                : (bool) ($val['allowDuplicateActiveServiceRequest'] ?? false);

            if ($autoCancelDays < 1 || $autoCancelDays > 365 || $maxActive < 1 || $maxActive > 100) {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
            }

            return [
                'ok' => true,
                'normalized' => [
                    'auto_cancel_enabled' => $autoCancelEnabled,
                    'auto_cancel_days' => $autoCancelDays,
                    'max_active_requests_per_customer' => $maxActive,
                    'allow_duplicate_active_service_request' => $allowDuplicate,
                ],
            ];
        }

        if ($key === 'transaction_deadline_policy') {
            $responseReminder = (int) ($val['response_reminder_hours'] ?? $val['provider_response_hours'] ?? $val['providerResponseHours'] ?? 48);
            $paymentWindow = (int) ($val['payment_window_hours'] ?? $val['customer_payment_hours'] ?? $val['customerPaymentHours'] ?? 72);
            $paymentReviewTarget = (int) ($val['payment_review_target_hours'] ?? $val['provider_payment_review_hours'] ?? $val['providerPaymentReviewHours'] ?? 24);
            $defaultExecution = (int) ($val['default_execution_hours'] ?? $val['defaultExecutionHours'] ?? 168);
            $deliveryReviewWindow = (int) ($val['delivery_review_window_hours'] ?? $val['customer_delivery_review_hours'] ?? $val['customerDeliveryReviewHours'] ?? 72);
            $revisionDeliveryWindow = (int) ($val['revision_delivery_window_hours'] ?? $val['revision_delivery_hours'] ?? $val['revisionDeliveryHours'] ?? 72);
            $disputeHandlingTarget = (int) ($val['dispute_handling_target_hours'] ?? $val['dispute_admin_handling_hours'] ?? $val['disputeAdminHandlingHours'] ?? 72);
            $reminderBefore = (int) ($val['reminder_before_hours'] ?? $val['reminderBeforeHours'] ?? 12);
            $maxExtensions = (int) ($val['max_extensions_per_request'] ?? $val['maxExtensionsPerRequest'] ?? 2);
            $maxExtHours = (int) ($val['max_extension_hours'] ?? $val['maxExtensionHours'] ?? 168);
            $policyVersion = max(1, (int) ($val['policy_version'] ?? $val['policyVersion'] ?? 1));

            foreach ([$responseReminder, $paymentWindow, $paymentReviewTarget, $defaultExecution, $deliveryReviewWindow, $revisionDeliveryWindow, $disputeHandlingTarget] as $h) {
                if ($h < 1 || $h > 2160) {
                    return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
                }
            }
            if ($reminderBefore < 1 || $reminderBefore > 168 || $maxExtensions < 0 || $maxExtensions > 10 || $maxExtHours < 1 || $maxExtHours > 720) {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
            }

            return [
                'ok' => true,
                'normalized' => [
                    'policy_version' => $policyVersion,
                    'response_reminder_hours' => $responseReminder,
                    'payment_window_hours' => $paymentWindow,
                    'payment_review_target_hours' => $paymentReviewTarget,
                    'delivery_review_window_hours' => $deliveryReviewWindow,
                    'revision_delivery_window_hours' => $revisionDeliveryWindow,
                    'dispute_handling_target_hours' => $disputeHandlingTarget,
                    'provider_response_hours' => $responseReminder,
                    'customer_payment_hours' => $paymentWindow,
                    'provider_payment_review_hours' => $paymentReviewTarget,
                    'default_execution_hours' => $defaultExecution,
                    'customer_delivery_review_hours' => $deliveryReviewWindow,
                    'revision_delivery_hours' => $revisionDeliveryWindow,
                    'dispute_admin_handling_hours' => $disputeHandlingTarget,
                    'reminder_before_hours' => $reminderBefore,
                    'max_extensions_per_request' => $maxExtensions,
                    'max_extension_hours' => $maxExtHours,
                ],
            ];
        }

        if ($key === 'local_payment_policy') {
            $defaultCurrency = strtoupper(trim((string) ($val['default_currency'] ?? $val['defaultCurrency'] ?? 'YER')));
            $enabledCurrencies = (array) ($val['enabled_currencies'] ?? $val['enabledCurrencies'] ?? ['YER', 'SAR', 'USD']);
            $cleanCurrencies = array_values(array_unique(array_filter(
                array_map(static fn ($c): string => strtoupper(trim((string) $c)), $enabledCurrencies),
                static fn (string $c): bool => in_array($c, ['YER', 'SAR', 'USD'], true),
            )));
            if (! in_array($defaultCurrency, ['YER', 'SAR', 'USD'], true) || $cleanCurrencies === [] || ! in_array($defaultCurrency, $cleanCurrencies, true)) {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
            }

            $overdueHours = (int) ($val['receipt_review_overdue_hours'] ?? $val['receiptReviewOverdueHours'] ?? 48);
            $maxMb = (int) ($val['max_receipt_size_mb'] ?? $val['max_receipt_file_mb'] ?? $val['maxReceiptFileMb'] ?? 5);
            if ($overdueHours < 1 || $overdueHours > 720 || $maxMb < 1 || $maxMb > 25) {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
            }

            $allowedMethodsRaw = $val['allowed_methods'] ?? $val['allowedMethods'] ?? null;
            $validMethods = ['exchange_office', 'mobile_wallet', 'bank_transfer', 'cash_in_person'];
            $allowedMethods = is_array($allowedMethodsRaw)
                ? array_values(array_unique(array_filter(
                    array_map(static fn ($m): string => strtolower(trim((string) $m)), $allowedMethodsRaw),
                    static fn (string $m): bool => in_array($m, $validMethods, true),
                )))
                : $validMethods;
            if ($allowedMethods === []) {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
            }

            return [
                'ok' => true,
                'normalized' => [
                    'default_currency' => $defaultCurrency,
                    'enabled_currencies' => $cleanCurrencies,
                    'receipt_review_overdue_hours' => $overdueHours,
                    'max_receipt_size_mb' => $maxMb,
                    'max_receipt_file_mb' => $maxMb,
                    'allowed_methods' => $allowedMethods,
                    'require_transfer_reference' => (bool) ($val['require_transfer_reference'] ?? $val['requireTransferReference'] ?? false),
                ],
            ];
        }

        // operations_policy
        $bannerEnabled = (bool) ($val['announcement_banner_enabled'] ?? $val['announcementBannerEnabled'] ?? false);
        $bannerAr = trim((string) ($val['announcement_banner_ar'] ?? $val['announcementBannerAr'] ?? ''));
        $bannerEn = trim((string) ($val['announcement_banner_en'] ?? $val['announcementBannerEn'] ?? ''));
        $maintenanceMode = (bool) ($val['maintenance_mode'] ?? $val['maintenanceMode'] ?? false);
        $maintenanceAr = trim((string) ($val['maintenance_message_ar'] ?? $val['maintenanceMessageAr'] ?? ''));
        $maintenanceEn = trim((string) ($val['maintenance_message_en'] ?? $val['maintenanceMessageEn'] ?? ''));

        if (mb_strlen($bannerAr, 'UTF-8') > 300 || mb_strlen($bannerEn, 'UTF-8') > 300 || mb_strlen($maintenanceAr, 'UTF-8') > 500 || mb_strlen($maintenanceEn, 'UTF-8') > 500) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        return [
            'ok' => true,
            'normalized' => [
                'announcement_banner_enabled' => $bannerEnabled,
                'announcement_banner_ar' => $bannerAr,
                'announcement_banner_en' => $bannerEn,
                'maintenance_mode' => $maintenanceMode,
                'maintenance_message_ar' => $maintenanceAr,
                'maintenance_message_en' => $maintenanceEn,
            ],
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function mapException(Throwable $e): array
    {
        $msg = $e->getMessage();

        if (str_contains($msg, 'DUPLICATE_ANNOUNCEMENT')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'DUPLICATE_ANNOUNCEMENT'];
        }
        if (str_contains($msg, 'TARGET_ACCOUNT_INACTIVE')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'TARGET_ACCOUNT_INACTIVE'];
        }
        if (str_contains($msg, 'USER_NOT_FOUND') || str_contains($msg, 'NOT_FOUND')) {
            return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
        }
        if (str_contains($msg, 'FORBIDDEN') || str_contains($msg, '42501') || str_contains($msg, 'row-level security')) {
            return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
        }

        return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
    }

    private function isUuid(string $value): bool
    {
        return preg_match(self::UUID_REGEX, trim($value)) === 1;
    }
}
