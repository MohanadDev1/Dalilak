<?php

namespace App\Services;

use App\Support\ActorContext;
use App\Support\RealtimeBroadcaster;
use Illuminate\Database\ConnectionInterface;
use Throwable;

/**
 * R06 Server-Authoritative Transaction Stage Deadlines & Bilateral Extension Workflow
 * (`F-038`, `T-DDL-01`, `T-DDL-02`).
 *
 * All stage timers and remaining-second projections derive strictly from PostgreSQL UTC
 * timestamps (`timezone('utc', now())`). Active dispute holds automatically pause deadlines
 * and block extensions in PostgreSQL. Self-approval is unconditionally prevented.
 */
final class RequestDeadlineService
{
    private const UUID_REGEX = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i';

    public function __construct(
        private readonly RealtimeBroadcaster $realtime,
    ) {}

    /**
     * Fetches the authoritative UTC deadline snapshot & extension history for a request.
     *
     * @return array<string, mixed>
     */
    public function getDeadlineSnapshot(string $actorId, string $requestId): array
    {
        if (! $this->isUuid($requestId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        return ActorContext::runAs($actorId, function (ConnectionInterface $conn) use ($actorId, $requestId): array {
            $snapshot = $this->buildDeadlineSnapshotForOpenConnection($conn, $actorId, $requestId);
            if ($snapshot === null) {
                return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
            }

            return [
                'ok' => true,
                'status' => 200,
                'snapshot' => $snapshot,
            ];
        });
    }

    /**
     * Reusable builder on an open `ActorContext::runAs` connection for `GET /api/v1/requests/{id}`.
     *
     * @return array<string, mixed>|null
     */
    public function buildDeadlineSnapshotForOpenConnection(
        ConnectionInterface $conn,
        string $actorId,
        string $requestId,
    ): ?array {
        $req = $conn->selectOne(
            'SELECT id, customer_id, provider_id, status,
                    current_stage_type, stage_started_at, stage_deadline_at,
                    original_stage_deadline_at, deadline_paused_at,
                    deadline_remaining_seconds, deadline_overdue_at,
                    deadline_policy_version, deadline_extensions_used,
                    agreed_execution_duration_hours,
                    has_active_dispute,
                    timezone(\'utc\', now()) AS server_now_utc
             FROM public.service_requests
             WHERE id = ?::uuid',
            [$requestId],
        );

        if ($req === null) {
            return null;
        }

        $isCustomer = (string) $req->customer_id === $actorId;
        $providerUserId = $conn->scalar(
            'SELECT user_id FROM public.provider_profiles WHERE id = ?::uuid',
            [(string) $req->provider_id],
        );
        $isProvider = is_string($providerUserId) && $providerUserId === $actorId;
        $isAdminReader = ! $isCustomer && ! $isProvider && (
            (bool) $conn->scalar("SELECT public.has_admin_permission('requests:read')")
            || (bool) $conn->scalar("SELECT public.has_admin_permission('payments:read')")
        );

        if (! $isCustomer && ! $isProvider && ! $isAdminReader) {
            return null;
        }

        $policyRaw = $conn->scalar('SELECT public.get_transaction_deadline_policy()');
        $policy = is_string($policyRaw) ? (json_decode($policyRaw, true) ?? []) : [];

        $extRows = $conn->select(
            'SELECT id, request_id, stage_type, requested_by, requested_by_role,
                    previous_deadline_at, proposed_deadline_at, extension_hours,
                    reason, status, reviewed_by, reviewed_at, review_note,
                    created_at, updated_at
             FROM public.request_deadline_extensions
             WHERE request_id = ?::uuid
             ORDER BY created_at DESC',
            [$requestId],
        );

        $actorIds = [];
        foreach ($extRows as $e) {
            $actorIds[(string) $e->requested_by] = true;
            if ($e->reviewed_by !== null) {
                $actorIds[(string) $e->reviewed_by] = true;
            }
        }

        $actorNames = [];
        if ($actorIds !== []) {
            $ids = array_keys($actorIds);
            $ph = implode(', ', array_fill(0, count($ids), '?::uuid'));
            $profiles = $conn->select(
                "SELECT id, full_name FROM public.public_profiles WHERE id IN ({$ph})",
                $ids,
            );
            foreach ($profiles as $p) {
                $actorNames[(string) $p->id] = $p->full_name !== null ? (string) $p->full_name : null;
            }
        }

        $extensions = array_map(static function (object $e) use ($actorNames): array {
            $reviewedBy = $e->reviewed_by !== null ? (string) $e->reviewed_by : null;

            return [
                'id' => (string) $e->id,
                'requestId' => (string) $e->request_id,
                'stageType' => (string) $e->stage_type,
                'requestedBy' => (string) $e->requested_by,
                'requestedByName' => $actorNames[(string) $e->requested_by] ?? null,
                'requestedByRole' => (string) $e->requested_by_role,
                'previousDeadlineAt' => (string) $e->previous_deadline_at,
                'proposedDeadlineAt' => (string) $e->proposed_deadline_at,
                'extensionHours' => (int) $e->extension_hours,
                'reason' => (string) $e->reason,
                'status' => (string) $e->status,
                'reviewedBy' => $reviewedBy,
                'reviewedByName' => $reviewedBy !== null ? ($actorNames[$reviewedBy] ?? null) : null,
                'reviewedAt' => $e->reviewed_at !== null ? (string) $e->reviewed_at : null,
                'reviewNote' => $e->review_note !== null ? (string) $e->review_note : null,
                'createdAt' => (string) $e->created_at,
                'updatedAt' => (string) $e->updated_at,
            ];
        }, $extRows);

        $serverNowIso = gmdate('Y-m-d\TH:i:s\Z', strtotime((string) $req->server_now_utc.' UTC') ?: time());

        return [
            'requestId' => (string) $req->id,
            'currentStageType' => $req->current_stage_type !== null ? (string) $req->current_stage_type : null,
            'stageStartedAt' => $req->stage_started_at !== null ? (string) $req->stage_started_at : null,
            'stageDeadlineAt' => $req->stage_deadline_at !== null ? (string) $req->stage_deadline_at : null,
            'originalStageDeadlineAt' => $req->original_stage_deadline_at !== null ? (string) $req->original_stage_deadline_at : null,
            'deadlinePausedAt' => $req->deadline_paused_at !== null ? (string) $req->deadline_paused_at : null,
            'deadlineRemainingSeconds' => $req->deadline_remaining_seconds !== null ? (int) $req->deadline_remaining_seconds : null,
            'deadlineOverdueAt' => $req->deadline_overdue_at !== null ? (string) $req->deadline_overdue_at : null,
            'deadlinePolicyVersion' => (int) ($req->deadline_policy_version ?? ($policy['policy_version'] ?? 1)),
            'deadlineExtensionsUsed' => (int) ($req->deadline_extensions_used ?? 0),
            'agreedExecutionDurationHours' => $req->agreed_execution_duration_hours !== null ? (int) $req->agreed_execution_duration_hours : null,
            'maxExtensionsAllowed' => (int) ($policy['max_extensions_per_request'] ?? 3),
            'maxExtensionHours' => (int) ($policy['max_extension_hours'] ?? 168),
            'reminderBeforeHours' => (int) ($policy['reminder_before_hours'] ?? 6),
            'serverNowIso' => $serverNowIso,
            'extensions' => $extensions,
        ];
    }

    /**
     * Submits a bilateral stage deadline extension proposal (`POST /api/v1/requests/{id}/deadlines/extensions`).
     *
     * @return array<string, mixed>
     */
    public function requestExtension(
        string $actorId,
        string $requestId,
        int $extensionHours,
        string $reason,
    ): array {
        if (! $this->isUuid($requestId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $cleanReason = trim($reason);
        $len = mb_strlen($cleanReason, 'UTF-8');
        if ($extensionHours < 1 || $extensionHours > 720 || $len < 5 || $len > 1000) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            $result = ActorContext::runAs($actorId, function (ConnectionInterface $conn) use (
                $actorId,
                $requestId,
                $extensionHours,
                $cleanReason,
            ): array {
                $rpcRaw = $conn->scalar(
                    'SELECT public.request_stage_deadline_extension(?::uuid, ?::integer, ?)',
                    [$requestId, $extensionHours, $cleanReason],
                );
                $decoded = is_string($rpcRaw) ? json_decode($rpcRaw, true) : null;

                $parties = $conn->selectOne(
                    'SELECT sr.customer_id, pp.user_id AS provider_user_id
                     FROM public.service_requests sr
                     JOIN public.provider_profiles pp ON pp.id = sr.provider_id
                     WHERE sr.id = ?::uuid',
                    [$requestId],
                );
                $counterpartyId = null;
                if ($parties !== null) {
                    $counterpartyId = (string) $parties->customer_id === $actorId
                        ? (string) $parties->provider_user_id
                        : (string) $parties->customer_id;
                }

                $snapshot = $this->buildDeadlineSnapshotForOpenConnection($conn, $actorId, $requestId);

                return [
                    'ok' => true,
                    'status' => 201,
                    'extension' => is_array($decoded) ? $decoded : null,
                    'snapshot' => $snapshot,
                    '_notifyUserId' => $counterpartyId,
                ];
            });
        } catch (Throwable $e) {
            return $this->mapDeadlineException($e);
        }

        $notifyUserId = $result['_notifyUserId'] ?? null;
        unset($result['_notifyUserId']);
        if (is_string($notifyUserId)) {
            $this->realtime->notifyRecipientAfterCommit($notifyUserId);
        }

        return $result;
    }

    /**
     * Counterparty approves or rejects a pending stage deadline extension (no self-approval!).
     *
     * @return array<string, mixed>
     */
    public function respondExtension(
        string $actorId,
        string $extensionId,
        string $decision,
        ?string $reviewNote = null,
        ?string $expectedRequestId = null,
    ): array {
        if (! $this->isUuid($extensionId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }
        if ($expectedRequestId !== null && ! $this->isUuid($expectedRequestId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $cleanDecision = strtolower(trim($decision));
        if (! in_array($cleanDecision, ['approved', 'rejected'], true)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $cleanNote = is_string($reviewNote) && trim($reviewNote) !== '' ? trim($reviewNote) : null;
        if ($cleanNote !== null && mb_strlen($cleanNote, 'UTF-8') > 1000) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            $result = ActorContext::runAs($actorId, function (ConnectionInterface $conn) use (
                $actorId,
                $extensionId,
                $cleanDecision,
                $cleanNote,
                $expectedRequestId,
            ): array {
                $existing = $conn->selectOne(
                    'SELECT id, request_id, requested_by FROM public.request_deadline_extensions WHERE id = ?::uuid',
                    [$extensionId],
                );
                if ($existing === null) {
                    return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
                }
                if ($expectedRequestId !== null && (string) $existing->request_id !== $expectedRequestId) {
                    return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
                }

                $rpcRaw = $conn->scalar(
                    'SELECT public.respond_stage_deadline_extension(?::uuid, ?, ?)',
                    [$extensionId, $cleanDecision, $cleanNote],
                );
                $decoded = is_string($rpcRaw) ? json_decode($rpcRaw, true) : null;
                $requestId = (string) $existing->request_id;
                $snapshot = $this->buildDeadlineSnapshotForOpenConnection($conn, $actorId, $requestId);

                return [
                    'ok' => true,
                    'status' => 200,
                    'requestId' => $requestId,
                    'extensionId' => $extensionId,
                    'decision' => $cleanDecision,
                    'result' => is_array($decoded) ? $decoded : null,
                    'snapshot' => $snapshot,
                    '_notifyUserId' => (string) $existing->requested_by,
                ];
            });
        } catch (Throwable $e) {
            return $this->mapDeadlineException($e);
        }

        $notifyUserId = $result['_notifyUserId'] ?? null;
        unset($result['_notifyUserId']);
        if (is_string($notifyUserId)) {
            $this->realtime->notifyRecipientAfterCommit($notifyUserId);
        }

        return $result;
    }

    /**
     * @return array<string, mixed>
     */
    private function mapDeadlineException(Throwable $e): array
    {
        $msg = $e->getMessage();

        if (str_contains($msg, 'SELF_APPROVAL_FORBIDDEN')) {
            return ['ok' => false, 'status' => 403, 'errorCode' => 'SELF_APPROVAL_FORBIDDEN'];
        }
        if (str_contains($msg, 'ACTIVE_DISPUTE_HOLD') || str_contains($msg, 'DISPUTE_HOLD_ACTIVE') || str_contains($msg, 'REQUEST_NOT_ELIGIBLE')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'ACTIVE_DISPUTE_HOLD'];
        }
        if (str_contains($msg, 'PENDING_EXTENSION_EXISTS') || str_contains($msg, 'EXTENSION_ALREADY_PENDING')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'PENDING_EXTENSION_EXISTS'];
        }
        if (str_contains($msg, 'EXTENSION_LIMIT_REACHED')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'EXTENSION_LIMIT_REACHED'];
        }
        if (str_contains($msg, 'EXTENSION_HOURS_EXCEEDED') || str_contains($msg, 'EXTENSION_HOURS_OUT_OF_RANGE')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'EXTENSION_HOURS_EXCEEDED'];
        }
        if (str_contains($msg, 'EXTENSION_NOT_PENDING') || str_contains($msg, 'EXTENSION_ALREADY_REVIEWED') || str_contains($msg, 'STAGE_CHANGED')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'EXTENSION_NOT_PENDING'];
        }
        if (str_contains($msg, 'STAGE_NOT_EXTENDABLE')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'STAGE_NOT_EXTENDABLE'];
        }
        if (str_contains($msg, 'INVALID_STATUS')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'INVALID_STATUS'];
        }
        if (str_contains($msg, 'FORBIDDEN') || str_contains($msg, 'Suspended')) {
            return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
        }
        if (str_contains($msg, 'NOT_FOUND')) {
            return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
        }

        return ['ok' => false, 'status' => 422, 'errorCode' => 'SAVE_FAILED'];
    }

    private function isUuid(string $value): bool
    {
        return preg_match(self::UUID_REGEX, trim($value)) === 1;
    }
}
