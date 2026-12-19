<?php

namespace App\Services;

use App\Support\ActorContext;
use App\Support\AdminRbac;
use App\Support\PaymentGateCalculator;
use Illuminate\Database\ConnectionInterface;
use Throwable;

/**
 * R08 Group C — Admin Service Requests Oversight, Disputes Adjudication,
 * Safety Reports Triage, Trust Ledger & Policy Management, Strictly Read-Only
 * SQL-Paginated Payments Oversight, and Reviews Moderation
 * (`F-058`, `F-059`, `F-060`, `F-061`, `F-062`).
 *
 * Security invariants:
 * - Zero access to private order chat (`request_messages`) in request oversight,
 *   payments oversight, or trust endpoints (`T-ADM-09`, `T-ADM-11`, `T-ADM-12`).
 * - Strictly read-only payment oversight with masked account identifiers and
 *   zero `receipt_storage_path` leakage.
 * - Reuses audited R07 `RequestDisputeService`, `SafetyReportService`, and
 *   `TrustEngineService` mutations (single source of truth).
 */
final class AdminOrdersDisputesTrustPaymentsReviewsService
{
    private const UUID_REGEX = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i';

    public function __construct(
        private readonly RequestDisputeService $disputes,
        private readonly SafetyReportService $safetyReports,
        private readonly TrustEngineService $trust,
    ) {}

    // -------------------------------------------------------------------------
    // F-058: Service Requests Oversight (ZERO private chat access)
    // -------------------------------------------------------------------------

    /**
     * GET /api/v1/admin/requests (`public.admin_list_service_requests`)
     *
     * @param  array<string, mixed>  $filters
     * @return array<string, mixed>
     */
    public function listRequests(string $actorId, array $filters): array
    {
        $search = isset($filters['search']) && is_string($filters['search']) && trim($filters['search']) !== '' ? trim($filters['search']) : null;
        $status = (string) ($filters['status'] ?? 'all');
        $expiryState = (string) ($filters['expiryState'] ?? 'all');
        $customerId = isset($filters['customerId']) && is_string($filters['customerId']) && $this->isUuid($filters['customerId']) ? trim($filters['customerId']) : null;
        $providerId = isset($filters['providerId']) && is_string($filters['providerId']) && $this->isUuid($filters['providerId']) ? trim($filters['providerId']) : null;
        $dateFrom = isset($filters['dateFrom']) && is_string($filters['dateFrom']) && trim($filters['dateFrom']) !== '' ? trim($filters['dateFrom']) : null;
        $dateTo = isset($filters['dateTo']) && is_string($filters['dateTo']) && trim($filters['dateTo']) !== '' ? trim($filters['dateTo']) : null;
        $page = max(1, (int) ($filters['page'] ?? 1));
        $pageSize = max(1, min(100, (int) ($filters['pageSize'] ?? 20)));
        $offset = ($page - 1) * $pageSize;

        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $search,
                $status,
                $expiryState,
                $customerId,
                $providerId,
                $dateFrom,
                $dateTo,
                $pageSize,
                $offset,
                $page,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_list_service_requests(?, ?, ?, ?::uuid, ?::uuid, ?::timestamptz, ?::timestamptz, ?, ?)',
                    [$search, $status, $expiryState, $customerId, $providerId, $dateFrom, $dateTo, $pageSize, $offset],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : null;
                if (! is_array($decoded)) {
                    return ['ok' => false, 'status' => 500, 'errorCode' => 'SERVER_ERROR'];
                }

                return ['ok' => true, 'status' => 200, 'payload' => $decoded, 'page' => $page, 'pageSize' => $pageSize];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }
    }

    /**
     * GET /api/v1/admin/requests/{id} (`public.admin_get_request_detail`)
     *
     * @return array<string, mixed>
     */
    public function getRequestDetail(string $actorId, string $requestId): array
    {
        if (! $this->isUuid($requestId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($requestId): array {
                $raw = $conn->scalar('SELECT public.admin_get_request_detail(?::uuid)', [$requestId]);
                $decoded = is_string($raw) ? json_decode($raw, true) : null;
                if (! is_array($decoded)) {
                    return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
                }

                // Defense-in-depth: guarantee private chat messages are never attached to order oversight
                unset($decoded['messages'], $decoded['chat_messages'], $decoded['request_messages']);

                return ['ok' => true, 'status' => 200, 'detail' => $decoded];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }
    }

    /**
     * POST /api/v1/admin/requests/{id}/force-cancel (`public.admin_force_cancel_service_request`)
     *
     * @return array<string, mixed>
     */
    public function forceCancelRequest(string $actorId, string $requestId, string $reason): array
    {
        if (! $this->isUuid($requestId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }
        $cleanReason = trim($reason);
        if (mb_strlen($cleanReason, 'UTF-8') < 10) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'REASON_REQUIRED'];
        }

        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($requestId, $cleanReason): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_force_cancel_service_request(?::uuid, ?)',
                    [$requestId, $cleanReason],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                return ['ok' => true, 'status' => 200, 'result' => is_array($decoded) ? $decoded : []];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }
    }

    /**
     * PATCH /api/v1/admin/requests/{id}/evidence-hold (delegates to R07 `RequestDisputeService`)
     *
     * @return array<string, mixed>
     */
    public function setEvidenceHold(string $actorId, string $requestId, bool $hold, string $reason): array
    {
        return $this->disputes->adminSetEvidenceHold($actorId, $requestId, $hold, $reason);
    }

    // -------------------------------------------------------------------------
    // F-059: Disputes Adjudication & Safety Reports Case Management
    // -------------------------------------------------------------------------

    /**
     * GET /api/v1/admin/disputes (`public.admin_list_dispute_cases`)
     *
     * @param  array<string, mixed>  $filters
     * @return array<string, mixed>
     */
    public function listDisputes(string $actorId, array $filters): array
    {
        $status = isset($filters['status']) && is_string($filters['status']) && $filters['status'] !== '' && $filters['status'] !== 'all'
            ? trim($filters['status'])
            : null;
        $priority = isset($filters['priority']) && is_string($filters['priority']) && $filters['priority'] !== '' && $filters['priority'] !== 'all'
            ? trim($filters['priority'])
            : null;
        $search = isset($filters['search']) && is_string($filters['search']) && trim($filters['search']) !== '' ? trim($filters['search']) : null;
        $assignedToMe = (bool) ($filters['assignedToMe'] ?? false);
        $page = max(1, (int) ($filters['page'] ?? 1));
        $pageSize = max(1, min(100, (int) ($filters['pageSize'] ?? 20)));

        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $status,
                $priority,
                $search,
                $assignedToMe,
                $page,
                $pageSize,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_list_dispute_cases(?, ?, ?, ?::boolean, ?, ?)',
                    [$status, $priority, $search, $assignedToMe ? 'true' : 'false', $page, $pageSize],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : null;
                if (! is_array($decoded)) {
                    return ['ok' => false, 'status' => 500, 'errorCode' => 'SERVER_ERROR'];
                }

                return ['ok' => true, 'status' => 200, 'queue' => $decoded];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }
    }

    /**
     * GET /api/v1/admin/disputes/{id} (`public.admin_get_dispute_case_detail`)
     *
     * @return array<string, mixed>
     */
    public function getDisputeDetail(string $actorId, string $disputeId): array
    {
        if (! $this->isUuid($disputeId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($disputeId): array {
                $raw = $conn->scalar('SELECT public.admin_get_dispute_case_detail(?::uuid)', [$disputeId]);
                $decoded = is_string($raw) ? json_decode($raw, true) : null;
                if (! is_array($decoded)) {
                    return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
                }

                return ['ok' => true, 'status' => 200, 'detail' => $decoded];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }
    }

    /**
     * @return array<string, mixed>
     */
    public function manageDispute(
        string $actorId,
        string $disputeId,
        string $action,
        ?string $priority,
        ?string $assignedAdminId,
        ?string $note,
    ): array {
        return $this->disputes->adminManageCase($actorId, $disputeId, $action, $priority, $assignedAdminId, $note);
    }

    /**
     * @return array<string, mixed>
     */
    public function resolveDispute(
        string $actorId,
        string $disputeId,
        string $resolutionOutcome,
        string $resolutionNote,
        bool $keepEvidenceHold,
        ?string $findingsSummary,
        ?string $participantVisibleReason,
    ): array {
        return $this->disputes->adminResolveCase(
            $actorId,
            $disputeId,
            $resolutionOutcome,
            $resolutionNote,
            $keepEvidenceHold,
            $findingsSummary,
            $participantVisibleReason,
        );
    }

    /**
     * @return array<string, mixed>
     */
    public function decideDisputeAppeal(
        string $actorId,
        string $disputeId,
        string $appealDecision,
        string $decisionNote,
        bool $confirmSoleReviewer,
    ): array {
        return $this->disputes->adminDecideAppeal($actorId, $disputeId, $appealDecision, $decisionNote, $confirmSoleReviewer);
    }

    /**
     * GET /api/v1/admin/safety-reports (`public.admin_list_safety_reports`)
     *
     * @param  array<string, mixed>  $filters
     * @return array<string, mixed>
     */
    public function listSafetyReports(string $actorId, array $filters): array
    {
        $status = isset($filters['status']) && is_string($filters['status']) && $filters['status'] !== '' && $filters['status'] !== 'all'
            ? trim($filters['status'])
            : null;
        $priority = isset($filters['priority']) && is_string($filters['priority']) && $filters['priority'] !== '' && $filters['priority'] !== 'all'
            ? trim($filters['priority'])
            : null;
        $search = isset($filters['search']) && is_string($filters['search']) && trim($filters['search']) !== '' ? trim($filters['search']) : null;
        $page = max(1, (int) ($filters['page'] ?? 1));
        $pageSize = max(1, min(100, (int) ($filters['pageSize'] ?? 20)));

        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $status,
                $priority,
                $search,
                $page,
                $pageSize,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_list_safety_reports(?, ?, ?, ?, ?)',
                    [$status, $priority, $search, $page, $pageSize],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : null;
                if (! is_array($decoded)) {
                    return ['ok' => false, 'status' => 500, 'errorCode' => 'SERVER_ERROR'];
                }

                return ['ok' => true, 'status' => 200, 'queue' => $decoded];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }
    }

    /**
     * @return array<string, mixed>
     */
    public function manageSafetyReport(
        string $actorId,
        string $reportId,
        string $status,
        ?string $resolutionAction,
        ?string $findingsSummary,
        ?string $participantVisibleReason,
        ?string $internalNote,
    ): array {
        return $this->safetyReports->adminManageReport(
            $actorId,
            $reportId,
            $status,
            $resolutionAction,
            $findingsSummary,
            $participantVisibleReason,
            $internalNote,
        );
    }

    // -------------------------------------------------------------------------
    // F-060: Trust Ledger, Approvals, Reversals, Appeals & Policy
    // -------------------------------------------------------------------------

    /**
     * GET /api/v1/admin/trust/ledger (`public.admin_list_trust_ledger`, plus queue summary / target search views)
     *
     * @param  array<string, mixed>  $adminContext
     * @param  array<string, mixed>  $filters
     * @return array<string, mixed>
     */
    public function listTrustLedger(string $actorId, array $adminContext, array $filters): array
    {
        $view = strtolower(trim((string) ($filters['view'] ?? 'ledger')));

        try {
            return ActorContext::runAs($actorId, function (ConnectionInterface $conn) use ($actorId, $adminContext, $filters, $view): array {
                if ($view === 'summary') {
                    $appRaw = $conn->scalar("SELECT public.admin_list_trust_ledger('pending_approval', NULL, 1, 1)");
                    $aplRaw = $conn->scalar("SELECT public.admin_list_trust_ledger('pending_appeals', NULL, 1, 1)");
                    $app = is_string($appRaw) ? json_decode($appRaw, true) : [];
                    $apl = is_string($aplRaw) ? json_decode($aplRaw, true) : [];

                    return [
                        'ok' => true,
                        'status' => 200,
                        'summary' => [
                            'pendingApprovals' => (int) ($app['total'] ?? 0),
                            'pendingAppeals' => (int) ($apl['total'] ?? 0),
                        ],
                    ];
                }

                if ($view === 'search_users') {
                    if (! AdminRbac::hasPermission($adminContext, 'trust:manage')) {
                        return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
                    }
                    $q = trim((string) ($filters['search'] ?? ''));
                    if ($this->isUuid($q)) {
                        $rows = $conn->select(
                            'SELECT id, full_name, email, account_status, is_active FROM public.profiles WHERE id = ?::uuid AND id <> ?::uuid LIMIT 15',
                            [$q, $actorId],
                        );
                    } elseif ($q !== '') {
                        $pat = '%'.str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $q).'%';
                        $rows = $conn->select(
                            'SELECT id, full_name, email, account_status, is_active FROM public.profiles
                             WHERE id <> ?::uuid AND (full_name ILIKE ? OR email ILIKE ?)
                             ORDER BY created_at DESC LIMIT 15',
                            [$actorId, $pat, $pat],
                        );
                    } else {
                        $rows = $conn->select(
                            'SELECT id, full_name, email, account_status, is_active FROM public.profiles
                             WHERE id <> ?::uuid ORDER BY created_at DESC LIMIT 15',
                            [$actorId],
                        );
                    }

                    return [
                        'ok' => true,
                        'status' => 200,
                        'users' => array_map(static fn (object $r): array => [
                            'id' => (string) $r->id,
                            'fullName' => (string) ($r->full_name ?: ($r->email ?: substr((string) $r->id, 0, 8))),
                            'email' => $r->email !== null ? (string) $r->email : null,
                            'accountStatus' => (string) ($r->account_status ?? 'active'),
                            'isActive' => (bool) ($r->is_active ?? true),
                        ], $rows),
                    ];
                }

                if ($view === 'search_resolved_disputes') {
                    if (! AdminRbac::hasPermission($adminContext, 'trust:manage')) {
                        return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
                    }
                    if (! AdminRbac::hasPermission($adminContext, 'disputes:read')) {
                        return ['ok' => true, 'status' => 200, 'disputes' => []];
                    }
                    $q = isset($filters['search']) && is_string($filters['search']) && trim($filters['search']) !== '' ? trim($filters['search']) : null;
                    $raw = $conn->scalar("SELECT public.admin_list_dispute_cases('resolved', NULL, ?, false, 1, 20)", [$q]);
                    $decoded = is_string($raw) ? json_decode($raw, true) : [];
                    $items = is_array($decoded['items'] ?? null) ? $decoded['items'] : [];

                    return ['ok' => true, 'status' => 200, 'disputes' => $items];
                }

                $filter = (string) ($filters['filter'] ?? 'all');
                $search = isset($filters['search']) && is_string($filters['search']) && trim($filters['search']) !== '' ? trim($filters['search']) : null;
                $page = max(1, (int) ($filters['page'] ?? 1));
                $pageSize = max(1, min(100, (int) ($filters['pageSize'] ?? 20)));

                $raw = $conn->scalar(
                    'SELECT public.admin_list_trust_ledger(?, ?, ?, ?)',
                    [$filter, $search, $page, $pageSize],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : null;
                if (! is_array($decoded)) {
                    return ['ok' => false, 'status' => 500, 'errorCode' => 'SERVER_ERROR'];
                }

                return ['ok' => true, 'status' => 200, 'ledger' => $decoded];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }
    }

    /**
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    public function recordTrustViolation(string $actorId, array $input): array
    {
        return $this->trust->adminRecordViolation($actorId, $input);
    }

    /**
     * @return array<string, mixed>
     */
    public function approveTrustViolation(string $actorId, string $entryId, string $decision, string $reason): array
    {
        return $this->trust->adminApproveViolation($actorId, $entryId, $decision, $reason);
    }

    /**
     * @return array<string, mixed>
     */
    public function reverseTrustViolation(string $actorId, string $entryId, string $reversalReason): array
    {
        return $this->trust->adminReverseViolation($actorId, $entryId, $reversalReason);
    }

    /**
     * @return array<string, mixed>
     */
    public function decideTrustAppeal(string $actorId, string $entryId, string $appealDecision, string $decisionNote): array
    {
        return $this->trust->adminDecideAppeal($actorId, $entryId, $appealDecision, $decisionNote);
    }

    /**
     * GET /api/v1/admin/trust/policy
     *
     * @return array<string, mixed>
     */
    public function getTrustPolicy(string $actorId): array
    {
        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn): array {
                $raw = $conn->scalar('SELECT public.get_trust_enforcement_policy()');
                $decoded = is_string($raw) ? json_decode($raw, true) : null;
                if (! is_array($decoded)) {
                    return ['ok' => false, 'status' => 500, 'errorCode' => 'SERVER_ERROR'];
                }

                return ['ok' => true, 'status' => 200, 'policy' => $decoded];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }
    }

    /**
     * PUT /api/v1/admin/trust/policy (`public.admin_update_trust_enforcement_policy`)
     * Validates strictly increasing thresholds before calling SQL RPC.
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    public function updateTrustPolicy(string $actorId, array $input): array
    {
        $minSampleSize = (int) ($input['minSampleSize'] ?? 10);
        $windowDays = array_key_exists('successRateWindowDays', $input) && $input['successRateWindowDays'] !== null && $input['successRateWindowDays'] !== ''
            ? (int) $input['successRateWindowDays']
            : null;
        $appealWindowDays = (int) ($input['appealWindowDays'] ?? 14);
        $th = is_array($input['thresholds'] ?? null) ? $input['thresholds'] : [];

        $normalMax = (int) ($th['normalMax'] ?? $th['normal_max'] ?? -1);
        $warningMax = (int) ($th['warningMax'] ?? $th['warning_max'] ?? -1);
        $targetedMax = (int) ($th['targetedRestrictionMax'] ?? $th['targeted_restriction_max'] ?? -1);
        $txMax = (int) ($th['transactionRestrictionMax'] ?? $th['transaction_restriction_max'] ?? -1);
        $tempMax = (int) ($th['temporarySuspensionMax'] ?? $th['temporary_suspension_max'] ?? -1);
        $elevatedMin = (int) ($th['elevatedReviewMin'] ?? $th['elevated_review_min'] ?? -1);

        if (
            $minSampleSize < 1 || $minSampleSize > 200
            || $appealWindowDays < 1 || $appealWindowDays > 90
            || ($windowDays !== null && ($windowDays < 7 || $windowDays > 3650))
            || $normalMax < 0
            || ! ($normalMax < $warningMax && $warningMax < $targetedMax && $targetedMax < $txMax && $txMax < $tempMax && $tempMax < $elevatedMin)
        ) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'INVALID_THRESHOLDS'];
        }

        $thresholdsJson = json_encode([
            'normal_max' => $normalMax,
            'warning_max' => $warningMax,
            'targeted_restriction_max' => $targetedMax,
            'transaction_restriction_max' => $txMax,
            'temporary_suspension_max' => $tempMax,
            'elevated_review_min' => $elevatedMin,
        ], JSON_THROW_ON_ERROR);

        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $minSampleSize,
                $windowDays,
                $appealWindowDays,
                $thresholdsJson,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_update_trust_enforcement_policy(?, ?, ?, ?::jsonb)',
                    [$minSampleSize, $windowDays, $appealWindowDays, $thresholdsJson],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                return ['ok' => true, 'status' => 200, 'policy' => is_array($decoded) ? $decoded : []];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }
    }

    // -------------------------------------------------------------------------
    // F-061: Payments Oversight (STRICTLY READ-ONLY + True SQL Pagination)
    // -------------------------------------------------------------------------

    /**
     * GET /api/v1/admin/payments
     * True SQL-paginated read-only oversight (`payments:read`).
     * Strictly omits `receipt_storage_path` and masks `account_identifier`.
     *
     * @param  array<string, mixed>  $filters
     * @return array<string, mixed>
     */
    public function listPayments(string $actorId, array $filters): array
    {
        $search = isset($filters['search']) && is_string($filters['search']) && trim($filters['search']) !== '' ? trim($filters['search']) : null;
        $status = strtolower(trim((string) ($filters['status'] ?? 'all')));
        if (! in_array($status, ['all', 'pending_review', 'confirmed', 'rejected'], true)) {
            $status = 'all';
        }
        $currency = strtoupper(trim((string) ($filters['currency'] ?? 'ALL')));
        if (! in_array($currency, ['ALL', 'YER', 'SAR', 'USD'], true)) {
            $currency = 'ALL';
        }
        $overdueOnly = (bool) ($filters['overdueOnly'] ?? false);
        $dateFrom = isset($filters['dateFrom']) && is_string($filters['dateFrom']) && trim($filters['dateFrom']) !== '' ? trim($filters['dateFrom']) : null;
        $dateTo = isset($filters['dateTo']) && is_string($filters['dateTo']) && trim($filters['dateTo']) !== '' ? trim($filters['dateTo']) : null;
        $page = max(1, (int) ($filters['page'] ?? 1));
        $pageSize = max(1, min(100, (int) ($filters['pageSize'] ?? 20)));
        $offset = ($page - 1) * $pageSize;

        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $search,
                $status,
                $currency,
                $overdueOnly,
                $dateFrom,
                $dateTo,
                $page,
                $pageSize,
                $offset,
            ): array {
                // Global stats (single SQL aggregate pass)
                $statsRow = $conn->selectOne(
                    "SELECT
                        count(*)::integer AS total,
                        count(*) FILTER (WHERE status = 'pending_review')::integer AS pending_review,
                        count(*) FILTER (WHERE status = 'confirmed')::integer AS confirmed,
                        count(*) FILTER (WHERE status = 'rejected')::integer AS rejected,
                        count(*) FILTER (WHERE status = 'pending_review' AND created_at <= timezone('utc', now()) - interval '48 hours')::integer AS overdue_48h
                     FROM public.payment_receipts",
                );

                $where = ['1 = 1'];
                $bindings = [];

                if ($status !== 'all') {
                    $where[] = 'pr.status = ?';
                    $bindings[] = $status;
                }
                if ($currency !== 'ALL') {
                    $where[] = 'pr.currency_code = ?';
                    $bindings[] = $currency;
                }
                if ($overdueOnly) {
                    $where[] = "pr.status = 'pending_review' AND pr.created_at <= timezone('utc', now()) - interval '48 hours'";
                }
                if ($dateFrom !== null) {
                    $where[] = 'pr.created_at >= ?::timestamptz';
                    $bindings[] = $dateFrom;
                }
                if ($dateTo !== null) {
                    $where[] = 'pr.created_at <= ?::timestamptz';
                    $bindings[] = $dateTo;
                }
                if ($search !== null) {
                    $escaped = str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $search);
                    $pat = '%'.$escaped.'%';
                    $where[] = '(pr.transfer_reference ILIKE ? OR pr.sender_name ILIKE ? OR pr.transfer_channel_name ILIKE ? OR cp.full_name ILIKE ? OR cp.email ILIKE ? OR pp.display_name ILIKE ? OR pr.request_id::text ILIKE ?)';
                    array_push($bindings, $pat, $pat, $pat, $pat, $pat, $pat, $pat);
                }

                $whereSql = implode(' AND ', $where);
                $sqlBindings = [...$bindings, $pageSize, $offset];

                $rows = $conn->select(
                    "SELECT
                        pr.id, pr.request_id, pr.customer_id, pr.provider_id, pr.payment_method_id,
                        pr.transferred_amount, pr.currency_code, pr.transfer_channel_name,
                        pr.transfer_reference, pr.transfer_date, pr.sender_name,
                        pr.receipt_file_name, pr.receipt_mime_type, pr.receipt_file_size,
                        pr.status, pr.reviewed_at, pr.rejection_reason, pr.created_at, pr.updated_at,
                        cp.full_name AS customer_full_name, cp.email AS customer_email, cp.account_status AS customer_account_status,
                        pp.user_id AS provider_user_id, pp.display_name AS provider_display_name,
                        pp.slug AS provider_slug, pp.verification_status AS provider_verification_status,
                        pm.method_type AS pm_method_type, pm.provider_name AS pm_provider_name,
                        pm.account_label AS pm_account_label, pm.account_identifier AS pm_account_identifier,
                        pm.currency_code AS pm_currency_code, pm.is_active AS pm_is_active,
                        sr.status AS req_status, sr.agreed_amount AS req_agreed_amount,
                        sr.agreed_currency AS req_agreed_currency, sr.payment_timing AS req_payment_timing,
                        sr.agreement_status AS req_agreement_status, sr.has_active_dispute AS req_has_active_dispute,
                        sr.service_id AS req_service_id,
                        s.title_ar AS service_title_ar, s.title_en AS service_title_en,
                        (SELECT count(*)::integer FROM public.payment_receipts pr2 WHERE pr2.request_id = pr.request_id AND pr2.status = 'rejected') AS req_rejected_count,
                        GREATEST(0, EXTRACT(EPOCH FROM (timezone('utc', now()) - pr.created_at)) / 3600.0) AS pending_hours_raw,
                        count(*) OVER()::integer AS _total_count
                     FROM public.payment_receipts pr
                     LEFT JOIN public.profiles cp ON cp.id = pr.customer_id
                     LEFT JOIN public.provider_profiles pp ON pp.id = pr.provider_id
                     LEFT JOIN public.provider_payment_methods pm ON pm.id = pr.payment_method_id
                     LEFT JOIN public.service_requests sr ON sr.id = pr.request_id
                     LEFT JOIN public.services s ON s.id = sr.service_id
                     WHERE {$whereSql}
                     ORDER BY pr.created_at DESC, pr.id DESC
                     LIMIT ? OFFSET ?",
                    $sqlBindings,
                );

                $totalCount = $rows !== []
                    ? (int) $rows[0]->_total_count
                    : (int) $conn->scalar(
                        "SELECT count(*)::integer
                         FROM public.payment_receipts pr
                         LEFT JOIN public.profiles cp ON cp.id = pr.customer_id
                         LEFT JOIN public.provider_profiles pp ON pp.id = pr.provider_id
                         WHERE {$whereSql}",
                        $bindings,
                    );

                $items = array_map(static function (object $r): array {
                    $pendingHours = $r->status === 'pending_review' ? (int) floor((float) $r->pending_hours_raw) : 0;
                    $isOverdue = $r->status === 'pending_review' && $pendingHours >= 48;
                    $rejectedCount = (int) $r->req_rejected_count;
                    $hasRepeatedRejections = $rejectedCount >= 2;
                    $severity = ($isOverdue || $hasRepeatedRejections)
                        ? ($isOverdue && $hasRepeatedRejections ? 'high' : 'warning')
                        : 'none';

                    return [
                        'id' => (string) $r->id,
                        'requestId' => (string) $r->request_id,
                        'transferredAmount' => (float) $r->transferred_amount,
                        'currencyCode' => (string) $r->currency_code,
                        'transferChannelName' => (string) $r->transfer_channel_name,
                        'transferReference' => $r->transfer_reference !== null ? (string) $r->transfer_reference : null,
                        'transferDate' => (string) $r->transfer_date,
                        'senderName' => (string) $r->sender_name,
                        'receiptFileName' => (string) $r->receipt_file_name,
                        'receiptMimeType' => (string) $r->receipt_mime_type,
                        'receiptFileSize' => (int) $r->receipt_file_size,
                        'status' => (string) $r->status,
                        'reviewedAt' => $r->reviewed_at !== null ? (string) $r->reviewed_at : null,
                        'rejectionReason' => $r->rejection_reason !== null ? (string) $r->rejection_reason : null,
                        'createdAt' => (string) $r->created_at,
                        'updatedAt' => (string) $r->updated_at,
                        'customer' => [
                            'id' => (string) $r->customer_id,
                            'fullName' => (string) ($r->customer_full_name ?? ''),
                            'email' => $r->customer_email !== null ? (string) $r->customer_email : null,
                            'accountStatus' => (string) ($r->customer_account_status ?? 'active') === 'suspended' ? 'suspended' : 'active',
                        ],
                        'provider' => [
                            'id' => (string) $r->provider_id,
                            'userId' => (string) ($r->provider_user_id ?? ''),
                            'displayName' => (string) ($r->provider_display_name ?? ''),
                            'slug' => (string) ($r->provider_slug ?? ''),
                            'verificationStatus' => (string) ($r->provider_verification_status ?? 'unverified'),
                        ],
                        'paymentMethod' => $r->payment_method_id !== null ? [
                            'id' => (string) $r->payment_method_id,
                            'methodType' => (string) $r->pm_method_type,
                            'providerName' => (string) $r->pm_provider_name,
                            'accountLabel' => $r->pm_account_label !== null ? (string) $r->pm_account_label : null,
                            'maskedAccountIdentifier' => self::maskAccountIdentifier($r->pm_account_identifier !== null ? (string) $r->pm_account_identifier : null),
                            'currencyCode' => (string) $r->pm_currency_code,
                            'isActive' => (bool) $r->pm_is_active,
                        ] : null,
                        'request' => $r->req_status !== null ? [
                            'id' => (string) $r->request_id,
                            'status' => (string) $r->req_status,
                            'agreedAmount' => $r->req_agreed_amount !== null ? (float) $r->req_agreed_amount : null,
                            'agreedCurrency' => (string) ($r->req_agreed_currency ?? 'YER'),
                            'paymentTiming' => (string) ($r->req_payment_timing ?? 'upfront_full'),
                            'agreementStatus' => (string) ($r->req_agreement_status ?? 'not_set'),
                            'hasActiveDispute' => (bool) ($r->req_has_active_dispute ?? false),
                            'serviceId' => $r->req_service_id !== null ? (string) $r->req_service_id : null,
                            'serviceTitleAr' => $r->service_title_ar !== null ? (string) $r->service_title_ar : null,
                            'serviceTitleEn' => $r->service_title_en !== null ? (string) $r->service_title_en : null,
                        ] : null,
                        'triage' => [
                            'isOverdue48h' => $isOverdue,
                            'pendingHours' => $pendingHours,
                            'requestRejectedReceiptsCount' => $rejectedCount,
                            'hasRepeatedRejections' => $hasRepeatedRejections,
                            'severity' => $severity,
                        ],
                    ];
                }, $rows);

                return [
                    'ok' => true,
                    'status' => 200,
                    'payments' => [
                        'items' => $items,
                        'totalCount' => $totalCount,
                        'page' => $page,
                        'pageSize' => $pageSize,
                        'totalPages' => max(1, (int) ceil($totalCount / $pageSize)),
                        'stats' => [
                            'total' => (int) ($statsRow?->total ?? 0),
                            'pendingReview' => (int) ($statsRow?->pending_review ?? 0),
                            'confirmed' => (int) ($statsRow?->confirmed ?? 0),
                            'rejected' => (int) ($statsRow?->rejected ?? 0),
                            'overdue48h' => (int) ($statsRow?->overdue_48h ?? 0),
                        ],
                    ],
                ];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }
    }

    /**
     * GET /api/v1/admin/payments/{id}
     * Strictly read-only payment receipt detail, sibling receipts, audit logs, payment gate,
     * deliveries, status history & disputes (ZERO private chat messages, ZERO `receipt_storage_path`,
     * masked `account_identifier`).
     *
     * @return array<string, mixed>
     */
    public function getPaymentDetail(string $actorId, string $receiptId): array
    {
        if (! $this->isUuid($receiptId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($receiptId): array {
                $r = $conn->selectOne(
                    "SELECT
                        pr.id, pr.request_id, pr.customer_id, pr.provider_id, pr.payment_method_id,
                        pr.uploaded_by, pr.transferred_amount, pr.currency_code, pr.transfer_channel_name,
                        pr.transfer_reference, pr.transfer_date, pr.sender_name, pr.customer_note,
                        pr.customer_transfer_confirmed_at, pr.receipt_file_name, pr.receipt_mime_type,
                        pr.receipt_file_size, pr.status, pr.reviewed_by, pr.reviewed_at,
                        pr.rejection_reason, pr.provider_review_note, pr.created_at, pr.updated_at,
                        cp.full_name AS customer_full_name, cp.email AS customer_email, cp.account_status AS customer_account_status,
                        pp.user_id AS provider_user_id, pp.display_name AS provider_display_name,
                        pp.slug AS provider_slug, pp.verification_status AS provider_verification_status,
                        rp.full_name AS reviewer_full_name,
                        pm.method_type AS pm_method_type, pm.provider_name AS pm_provider_name,
                        pm.account_label AS pm_account_label, pm.account_identifier AS pm_account_identifier,
                        pm.currency_code AS pm_currency_code, pm.is_active AS pm_is_active,
                        sr.status AS req_status, sr.agreed_amount AS req_agreed_amount,
                        sr.agreed_currency AS req_agreed_currency, sr.payment_timing AS req_payment_timing,
                        sr.upfront_required_amount AS req_upfront_required_amount,
                        sr.agreement_status AS req_agreement_status, sr.agreement_version AS req_agreement_version,
                        sr.agreement_is_free AS req_agreement_is_free, sr.agreement_approved_at AS req_agreement_approved_at,
                        sr.completed_at AS req_completed_at, sr.has_active_dispute AS req_has_active_dispute,
                        sr.evidence_preservation_hold AS req_evidence_preservation_hold,
                        sr.current_delivery_id AS req_current_delivery_id, sr.service_id AS req_service_id,
                        s.title_ar AS service_title_ar, s.title_en AS service_title_en,
                        GREATEST(0, EXTRACT(EPOCH FROM (timezone('utc', now()) - pr.created_at)) / 3600.0) AS pending_hours_raw
                     FROM public.payment_receipts pr
                     LEFT JOIN public.profiles cp ON cp.id = pr.customer_id
                     LEFT JOIN public.provider_profiles pp ON pp.id = pr.provider_id
                     LEFT JOIN public.profiles rp ON rp.id = pr.reviewed_by
                     LEFT JOIN public.provider_payment_methods pm ON pm.id = pr.payment_method_id
                     LEFT JOIN public.service_requests sr ON sr.id = pr.request_id
                     LEFT JOIN public.services s ON s.id = sr.service_id
                     WHERE pr.id = ?::uuid",
                    [$receiptId],
                );

                if ($r === null) {
                    return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
                }

                $requestId = (string) $r->request_id;
                $siblingRows = $conn->select(
                    'SELECT id, transferred_amount, currency_code, agreement_version, status, created_at, reviewed_at, rejection_reason
                     FROM public.payment_receipts
                     WHERE request_id = ?::uuid
                     ORDER BY created_at DESC',
                    [$requestId],
                );

                $providerMethodsRows = $conn->select(
                    'SELECT id, method_type, provider_name, account_label, account_identifier, currency_code, is_active
                     FROM public.provider_payment_methods
                     WHERE provider_id = ?::uuid
                     ORDER BY is_active DESC, created_at DESC',
                    [(string) $r->provider_id],
                );

                $auditRows = $conn->select(
                    'SELECT a.id, a.receipt_id, a.request_id, a.actor_id, a.actor_role, a.action,
                            a.previous_status, a.new_status, a.reason, a.amount_snapshot, a.currency_snapshot,
                            a.created_at, p.full_name AS actor_name
                     FROM public.payment_receipt_audit_logs a
                     LEFT JOIN public.profiles p ON p.id = a.actor_id
                     WHERE a.receipt_id = ?::uuid
                     ORDER BY a.created_at DESC',
                    [$receiptId],
                );

                $historyRows = $conn->select(
                    'SELECT h.id, h.previous_status, h.new_status, h.actor_type, h.changed_by,
                            h.reason_code, h.reason, h.created_at, p.full_name AS actor_name
                     FROM public.request_status_history h
                     LEFT JOIN public.profiles p ON p.id = h.changed_by
                     WHERE h.request_id = ?::uuid
                     ORDER BY h.created_at DESC
                     LIMIT 30',
                    [$requestId],
                );

                $rejectedCount = 0;
                $gateReceipts = [];
                foreach ($siblingRows as $sib) {
                    if ($sib->status === 'rejected') {
                        $rejectedCount++;
                    }
                    $gateReceipts[] = [
                        'requestId' => $requestId,
                        'status' => (string) $sib->status,
                        'transferredAmount' => (float) $sib->transferred_amount,
                        'currencyCode' => (string) $sib->currency_code,
                        'agreementVersion' => $sib->agreement_version !== null ? (int) $sib->agreement_version : null,
                    ];
                }

                $paymentGate = PaymentGateCalculator::evaluateRequestPaymentGate(
                    $requestId,
                    $r->req_agreed_amount !== null ? (float) $r->req_agreed_amount : null,
                    (string) ($r->req_agreed_currency ?? 'YER'),
                    (string) ($r->req_payment_timing ?? 'upfront_full'),
                    $r->req_upfront_required_amount !== null ? (float) $r->req_upfront_required_amount : null,
                    (string) ($r->req_agreement_status ?? 'not_set'),
                    (int) ($r->req_agreement_version ?? 0),
                    (bool) ($r->req_agreement_is_free ?? false),
                    $gateReceipts,
                );

                $pendingHours = $r->status === 'pending_review' ? (int) floor((float) $r->pending_hours_raw) : 0;
                $isOverdue = $r->status === 'pending_review' && $pendingHours >= 48;
                $hasRepeatedRejections = $rejectedCount >= 2;
                $severity = ($isOverdue || $hasRepeatedRejections)
                    ? ($isOverdue && $hasRepeatedRejections ? 'high' : 'warning')
                    : 'none';

                return [
                    'ok' => true,
                    'status' => 200,
                    'detail' => [
                        'id' => (string) $r->id,
                        'requestId' => $requestId,
                        'transferredAmount' => (float) $r->transferred_amount,
                        'currencyCode' => (string) $r->currency_code,
                        'transferChannelName' => (string) $r->transfer_channel_name,
                        'transferReference' => $r->transfer_reference !== null ? (string) $r->transfer_reference : null,
                        'transferDate' => (string) $r->transfer_date,
                        'senderName' => (string) $r->sender_name,
                        'customerNote' => $r->customer_note !== null ? (string) $r->customer_note : null,
                        'customerTransferConfirmedAt' => $r->customer_transfer_confirmed_at !== null ? (string) $r->customer_transfer_confirmed_at : null,
                        'receiptFileName' => (string) $r->receipt_file_name,
                        'receiptMimeType' => (string) $r->receipt_mime_type,
                        'receiptFileSize' => (int) $r->receipt_file_size,
                        'status' => (string) $r->status,
                        'reviewedBy' => $r->reviewed_by !== null ? (string) $r->reviewed_by : null,
                        'reviewedByName' => $r->reviewer_full_name !== null ? (string) $r->reviewer_full_name : null,
                        'reviewedAt' => $r->reviewed_at !== null ? (string) $r->reviewed_at : null,
                        'rejectionReason' => $r->rejection_reason !== null ? (string) $r->rejection_reason : null,
                        'providerReviewNote' => $r->provider_review_note !== null ? (string) $r->provider_review_note : null,
                        'createdAt' => (string) $r->created_at,
                        'updatedAt' => (string) $r->updated_at,
                        'customer' => [
                            'id' => (string) $r->customer_id,
                            'fullName' => (string) ($r->customer_full_name ?? ''),
                            'email' => $r->customer_email !== null ? (string) $r->customer_email : null,
                            'accountStatus' => (string) ($r->customer_account_status ?? 'active') === 'suspended' ? 'suspended' : 'active',
                        ],
                        'provider' => [
                            'id' => (string) $r->provider_id,
                            'userId' => (string) ($r->provider_user_id ?? ''),
                            'displayName' => (string) ($r->provider_display_name ?? ''),
                            'slug' => (string) ($r->provider_slug ?? ''),
                            'verificationStatus' => (string) ($r->provider_verification_status ?? 'unverified'),
                        ],
                        'paymentMethod' => $r->payment_method_id !== null ? [
                            'id' => (string) $r->payment_method_id,
                            'methodType' => (string) $r->pm_method_type,
                            'providerName' => (string) $r->pm_provider_name,
                            'accountLabel' => $r->pm_account_label !== null ? (string) $r->pm_account_label : null,
                            'maskedAccountIdentifier' => self::maskAccountIdentifier($r->pm_account_identifier !== null ? (string) $r->pm_account_identifier : null),
                            'currencyCode' => (string) $r->pm_currency_code,
                            'isActive' => (bool) $r->pm_is_active,
                        ] : null,
                        'providerPaymentMethods' => array_map(static fn (object $m): array => [
                            'id' => (string) $m->id,
                            'methodType' => (string) $m->method_type,
                            'providerName' => (string) $m->provider_name,
                            'accountLabel' => $m->account_label !== null ? (string) $m->account_label : null,
                            'maskedAccountIdentifier' => self::maskAccountIdentifier($m->account_identifier !== null ? (string) $m->account_identifier : null),
                            'currencyCode' => (string) $m->currency_code,
                            'isActive' => (bool) $m->is_active,
                        ], $providerMethodsRows),
                        'request' => $r->req_status !== null ? [
                            'id' => $requestId,
                            'status' => (string) $r->req_status,
                            'agreedAmount' => $r->req_agreed_amount !== null ? (float) $r->req_agreed_amount : null,
                            'agreedCurrency' => (string) ($r->req_agreed_currency ?? 'YER'),
                            'paymentTiming' => (string) ($r->req_payment_timing ?? 'upfront_full'),
                            'upfrontRequiredAmount' => $r->req_upfront_required_amount !== null ? (float) $r->req_upfront_required_amount : 0.0,
                            'agreementStatus' => (string) ($r->req_agreement_status ?? 'not_set'),
                            'agreementVersion' => (int) ($r->req_agreement_version ?? 0),
                            'agreementIsFree' => (bool) ($r->req_agreement_is_free ?? false),
                            'agreementApprovedAt' => $r->req_agreement_approved_at !== null ? (string) $r->req_agreement_approved_at : null,
                            'completedAt' => $r->req_completed_at !== null ? (string) $r->req_completed_at : null,
                            'hasActiveDispute' => (bool) ($r->req_has_active_dispute ?? false),
                            'evidencePreservationHold' => (bool) ($r->req_evidence_preservation_hold ?? false),
                            'currentDeliveryId' => $r->req_current_delivery_id !== null ? (string) $r->req_current_delivery_id : null,
                            'paymentGate' => $paymentGate,
                            'serviceId' => $r->req_service_id !== null ? (string) $r->req_service_id : null,
                            'serviceTitleAr' => $r->service_title_ar !== null ? (string) $r->service_title_ar : null,
                            'serviceTitleEn' => $r->service_title_en !== null ? (string) $r->service_title_en : null,
                        ] : null,
                        'triage' => [
                            'isOverdue48h' => $isOverdue,
                            'pendingHours' => $pendingHours,
                            'requestRejectedReceiptsCount' => $rejectedCount,
                            'hasRepeatedRejections' => $hasRepeatedRejections,
                            'severity' => $severity,
                        ],
                        'siblingReceipts' => array_map(static fn (object $s): array => [
                            'id' => (string) $s->id,
                            'transferredAmount' => (float) $s->transferred_amount,
                            'currencyCode' => (string) $s->currency_code,
                            'status' => (string) $s->status,
                            'createdAt' => (string) $s->created_at,
                            'reviewedAt' => $s->reviewed_at !== null ? (string) $s->reviewed_at : null,
                            'rejectionReason' => $s->rejection_reason !== null ? (string) $s->rejection_reason : null,
                        ], $siblingRows),
                        'auditLogs' => array_map(static fn (object $a): array => [
                            'id' => (string) $a->id,
                            'receiptId' => (string) $a->receipt_id,
                            'requestId' => (string) $a->request_id,
                            'actorId' => (string) $a->actor_id,
                            'actorName' => $a->actor_name !== null ? (string) $a->actor_name : null,
                            'actorRole' => (string) $a->actor_role,
                            'action' => (string) $a->action,
                            'previousStatus' => $a->previous_status !== null ? (string) $a->previous_status : null,
                            'newStatus' => (string) $a->new_status,
                            'reason' => $a->reason !== null ? (string) $a->reason : null,
                            'amountSnapshot' => (float) $a->amount_snapshot,
                            'currencySnapshot' => (string) $a->currency_snapshot,
                            'createdAt' => (string) $a->created_at,
                        ], $auditRows),
                        'statusHistory' => array_map(static fn (object $h): array => [
                            'id' => (string) $h->id,
                            'previousStatus' => $h->previous_status !== null ? (string) $h->previous_status : null,
                            'newStatus' => (string) $h->new_status,
                            'actorType' => (string) $h->actor_type,
                            'actorName' => $h->actor_name !== null ? (string) $h->actor_name : null,
                            'reasonCode' => $h->reason_code !== null ? (string) $h->reason_code : null,
                            'reason' => $h->reason !== null ? (string) $h->reason : null,
                            'createdAt' => (string) $h->created_at,
                        ], $historyRows),
                        'deliveries' => [],
                        'disputes' => [],
                    ],
                ];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }
    }

    // -------------------------------------------------------------------------
    // F-062: Reviews Moderation (Hide / Unhide / Delete)
    // -------------------------------------------------------------------------

    /**
     * GET /api/v1/admin/reviews (`public.admin_list_reviews`)
     *
     * @param  array<string, mixed>  $filters
     * @return array<string, mixed>
     */
    public function listReviews(string $actorId, array $filters): array
    {
        $search = isset($filters['search']) && is_string($filters['search']) && trim($filters['search']) !== '' ? trim($filters['search']) : null;
        $rating = isset($filters['rating']) && is_numeric($filters['rating']) ? (int) $filters['rating'] : null;
        $visibility = (string) ($filters['visibility'] ?? 'all');
        $providerId = isset($filters['providerId']) && is_string($filters['providerId']) && $this->isUuid($filters['providerId']) ? trim($filters['providerId']) : null;
        $customerId = isset($filters['customerId']) && is_string($filters['customerId']) && $this->isUuid($filters['customerId']) ? trim($filters['customerId']) : null;
        $page = max(1, (int) ($filters['page'] ?? 1));
        $pageSize = max(1, min(100, (int) ($filters['pageSize'] ?? 20)));
        $offset = ($page - 1) * $pageSize;

        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $search,
                $rating,
                $visibility,
                $providerId,
                $customerId,
                $pageSize,
                $offset,
                $page,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_list_reviews(?, ?, ?, ?::uuid, ?::uuid, ?, ?)',
                    [$search, $rating, $visibility, $providerId, $customerId, $pageSize, $offset],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : null;
                if (! is_array($decoded)) {
                    return ['ok' => false, 'status' => 500, 'errorCode' => 'SERVER_ERROR'];
                }

                return ['ok' => true, 'status' => 200, 'payload' => $decoded, 'page' => $page, 'pageSize' => $pageSize];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }
    }

    /**
     * PATCH /api/v1/admin/reviews/{id}/visibility (`admin_hide_review` / `admin_unhide_review`)
     * Never alters rating, comment, or customer_id; invalidates public catalog cache.
     *
     * @return array<string, mixed>
     */
    public function setReviewVisibility(string $actorId, string $reviewId, bool $isVisible, ?string $reason): array
    {
        if (! $this->isUuid($reviewId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }
        $cleanReason = $reason !== null && trim($reason) !== '' ? trim($reason) : null;
        if (! $isVisible && ($cleanReason === null || mb_strlen($cleanReason, 'UTF-8') < 10)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'REASON_REQUIRED'];
        }

        try {
            $res = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($reviewId, $isVisible, $cleanReason): array {
                $raw = $isVisible
                    ? $conn->scalar('SELECT public.admin_unhide_review(?::uuid, ?)', [$reviewId, $cleanReason])
                    : $conn->scalar('SELECT public.admin_hide_review(?::uuid, ?)', [$reviewId, $cleanReason]);
                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                return ['ok' => true, 'status' => 200, 'result' => is_array($decoded) ? $decoded : []];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }

        PublicCatalogService::invalidatePublicCatalogCaches();

        return $res;
    }

    /**
     * DELETE /api/v1/admin/reviews/{id} (`public.admin_delete_review`)
     *
     * @return array<string, mixed>
     */
    public function deleteReview(string $actorId, string $reviewId, string $reason): array
    {
        if (! $this->isUuid($reviewId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }
        $cleanReason = trim($reason);
        if (mb_strlen($cleanReason, 'UTF-8') < 10) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'REASON_REQUIRED'];
        }

        try {
            $res = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($reviewId, $cleanReason): array {
                $raw = $conn->scalar('SELECT public.admin_delete_review(?::uuid, ?)', [$reviewId, $cleanReason]);
                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                return ['ok' => true, 'status' => 200, 'result' => is_array($decoded) ? $decoded : []];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }

        PublicCatalogService::invalidatePublicCatalogCaches();

        return $res;
    }

    private static function maskAccountIdentifier(?string $raw): ?string
    {
        if ($raw === null) {
            return null;
        }
        $trimmed = trim($raw);
        if ($trimmed === '') {
            return null;
        }
        $len = mb_strlen($trimmed, 'UTF-8');
        if ($len <= 4) {
            return '••••';
        }

        return '••••'.mb_substr($trimmed, -4, null, 'UTF-8');
    }

    /**
     * @return array<string, mixed>
     */
    private function mapException(Throwable $e): array
    {
        $msg = $e->getMessage();

        foreach ([
            'ALREADY_HIDDEN' => [409, 'ALREADY_HIDDEN'],
            'ALREADY_VISIBLE' => [409, 'ALREADY_VISIBLE'],
            'TERMINAL_STATUS_FORBIDDEN' => [409, 'TERMINAL_STATUS_FORBIDDEN'],
            'INVALID_STATUS_TRANSITION' => [409, 'INVALID_STATUS_TRANSITION'],
            'IMMUTABLE_CONTENT_FORBIDDEN' => [409, 'IMMUTABLE_CONTENT_FORBIDDEN'],
            'INVALID_THRESHOLDS' => [422, 'INVALID_THRESHOLDS'],
            'REASON_REQUIRED' => [422, 'REASON_REQUIRED'],
            'CONFLICT_OF_INTEREST' => [403, 'CONFLICT_OF_INTEREST'],
        ] as $needle => [$status, $code]) {
            if (str_contains($msg, $needle)) {
                return ['ok' => false, 'status' => $status, 'errorCode' => $code];
            }
        }

        if (str_contains($msg, 'NOT_FOUND') || str_contains($msg, 'Not found')) {
            return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
        }
        if (str_contains($msg, 'FORBIDDEN') || str_contains($msg, '42501')) {
            return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
        }

        return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
    }

    private function isUuid(string $value): bool
    {
        return preg_match(self::UUID_REGEX, trim($value)) === 1;
    }
}
