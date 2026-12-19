<?php

namespace App\Services;

use App\Support\ActorContext;
use App\Support\DisputeEvidenceSecurity;
use App\Support\ProviderStorageManager;
use App\Support\RealtimeBroadcaster;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\URL;
use Throwable;

/**
 * R07 Order Dispute Lifecycle, Participant Responses, Private Evidence Vault,
 * Post-Resolution Appeals, and Administrative Adjudication Hooks (`F-044`, `T-DSP-01`, `T-DSP-02`, `T-SEC-22`).
 *
 * Strictly separate from General Safety Reports (`SafetyReportService`).
 * Invariants:
 * - Opening a dispute automatically freezes stage timers (`deadline_paused_at`) and sets
 *   `evidence_preservation_hold = true` on `service_requests` via `open_request_dispute`.
 * - NEVER imposes automatic penalties on any account or listing.
 * - NEVER leaks `admins_only` notes/findings or raw `storage_path` to participants.
 * - Private evidence files live strictly in `dispute-evidence` (`local` disk), are permanently
 *   protected from deletion once committed, and stream strictly via 60s HMAC signed URLs.
 */
final class RequestDisputeService
{
    private const UUID_REGEX = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i';

    private const VALID_REASON_CATEGORIES = [
        'non_delivery',
        'incomplete_delivery',
        'delivery_mismatch',
        'delivery_quality',
        'payment_not_received',
        'payment_evidence_disagreement',
        'payment_disagreement',
        'unjustified_delay',
        'unresponsive_party',
        'unauthorized_cancellation',
        'fraud_or_impersonation',
        'abusive_conduct',
        'other',
    ];

    private const ACTIVE_UPLOAD_STATUSES = [
        'submitted',
        'open',
        'awaiting_response',
        'under_review',
        'awaiting_evidence',
        'appealed',
    ];

    public function __construct(
        private readonly ProviderStorageManager $storage,
        private readonly RealtimeBroadcaster $realtime,
    ) {}

    /**
     * Reusable builder on an open `ActorContext::runAs` connection for `GET /api/v1/requests/{id}`
     * and `GET /api/v1/requests/{id}/disputes`.
     *
     * Never exposes `admins_only` entries, internal findings, or raw `storage_path` to participants.
     *
     * @return array<string, mixed>|null
     */
    public function buildDisputesForOpenConnection(
        ConnectionInterface $conn,
        string $actorId,
        string $requestId,
        bool $includeAdminInternal = false,
    ): ?array {
        $req = $conn->selectOne(
            'SELECT sr.id, sr.customer_id, sr.provider_id,
                    sr.has_active_dispute, sr.evidence_preservation_hold, sr.active_dispute_id,
                    pp.user_id AS provider_user_id
             FROM public.service_requests sr
             LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
             WHERE sr.id = ?::uuid',
            [$requestId],
        );

        if ($req === null) {
            return null;
        }

        $isParticipant = (string) $req->customer_id === $actorId
            || ($req->provider_user_id !== null && (string) $req->provider_user_id === $actorId);
        $isDisputeAdmin = $includeAdminInternal
            && (bool) $conn->scalar("SELECT public.has_admin_permission('disputes:read')");

        if (! $isParticipant && ! $isDisputeAdmin) {
            return null;
        }

        $rawDisputes = $conn->select(
            'SELECT id, case_number, request_id, opened_by, opened_by_role, reason_category, summary,
                    status, priority, preserve_evidence_hold, assigned_admin_id, findings_summary,
                    resolution_outcome, resolution_note, participant_visible_reason, resolved_by, resolved_at,
                    appeal_eligible_until, appealed_at, appeal_reason, appeal_status, appeal_reviewer_id,
                    appeal_decision_note, appeal_decided_at, admin_handling_deadline_at,
                    admin_handling_overdue_at, retention_release_at, created_at, updated_at
             FROM public.request_disputes
             WHERE request_id = ?::uuid
             ORDER BY created_at DESC',
            [$requestId],
        );

        $disputeIds = [];
        $actorIds = [];
        foreach ($rawDisputes as $d) {
            $disputeIds[] = (string) $d->id;
            $actorIds[(string) $d->opened_by] = true;
            if ($d->resolved_by !== null) {
                $actorIds[(string) $d->resolved_by] = true;
            }
            if ($d->assigned_admin_id !== null) {
                $actorIds[(string) $d->assigned_admin_id] = true;
            }
            if ($d->appeal_reviewer_id !== null) {
                $actorIds[(string) $d->appeal_reviewer_id] = true;
            }
        }

        $rawEntries = [];
        $rawEvidence = [];
        if ($disputeIds !== []) {
            $ph = implode(', ', array_fill(0, count($disputeIds), '?::uuid'));
            $entryVisibilitySql = $isDisputeAdmin ? '' : " AND visibility = 'participants_and_admins'";
            $rawEntries = $conn->select(
                "SELECT id, dispute_id, author_id, author_role, entry_type, visibility, body, metadata, created_at
                 FROM public.dispute_case_entries
                 WHERE dispute_id IN ({$ph}){$entryVisibilitySql}
                 ORDER BY created_at ASC",
                $disputeIds,
            );
            $rawEvidence = $conn->select(
                "SELECT id, dispute_id, request_id, uploaded_by, uploader_role,
                        file_name, mime_type, file_size, description, visibility, created_at
                 FROM public.dispute_case_evidence
                 WHERE dispute_id IN ({$ph}){$entryVisibilitySql}
                 ORDER BY created_at DESC",
                $disputeIds,
            );

            foreach ($rawEntries as $e) {
                if ($e->author_id !== null) {
                    $actorIds[(string) $e->author_id] = true;
                }
            }
            foreach ($rawEvidence as $ev) {
                $actorIds[(string) $ev->uploaded_by] = true;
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

        $entriesByDispute = [];
        foreach ($rawEntries as $e) {
            $did = (string) $e->dispute_id;
            $meta = is_string($e->metadata)
                ? json_decode($e->metadata, true)
                : (is_array($e->metadata) ? $e->metadata : null);
            $authorId = $e->author_id !== null ? (string) $e->author_id : null;
            $entriesByDispute[$did][] = [
                'id' => (string) $e->id,
                'disputeId' => $did,
                'authorId' => $authorId,
                'authorName' => $authorId !== null ? ($actorNames[$authorId] ?? null) : null,
                'authorRole' => in_array((string) $e->author_role, ['customer', 'provider', 'admin'], true)
                    ? (string) $e->author_role
                    : 'system',
                'entryType' => (string) $e->entry_type,
                'visibility' => (string) $e->visibility,
                'body' => (string) $e->body,
                'metadata' => is_array($meta) ? $meta : null,
                'createdAt' => (string) $e->created_at,
            ];
        }

        $evidenceByDispute = [];
        foreach ($rawEvidence as $ev) {
            $did = (string) $ev->dispute_id;
            $uploaderId = (string) $ev->uploaded_by;
            // NEVER include `storage_path` in participant or admin JSON responses
            $evidenceByDispute[$did][] = [
                'id' => (string) $ev->id,
                'disputeId' => $did,
                'requestId' => (string) $ev->request_id,
                'uploadedBy' => $uploaderId,
                'uploaderName' => $actorNames[$uploaderId] ?? null,
                'uploaderRole' => in_array((string) $ev->uploader_role, ['provider', 'admin'], true)
                    ? (string) $ev->uploader_role
                    : 'customer',
                'fileName' => (string) $ev->file_name,
                'mimeType' => (string) $ev->mime_type,
                'fileSize' => (int) $ev->file_size,
                'description' => $ev->description !== null ? (string) $ev->description : null,
                'visibility' => (string) $ev->visibility,
                'createdAt' => (string) $ev->created_at,
            ];
        }

        $disputes = [];
        foreach ($rawDisputes as $d) {
            $did = (string) $d->id;
            $openedBy = (string) $d->opened_by;
            $resolvedBy = $d->resolved_by !== null ? (string) $d->resolved_by : null;
            $assignedAdminId = $d->assigned_admin_id !== null ? (string) $d->assigned_admin_id : null;
            $appealReviewerId = $d->appeal_reviewer_id !== null ? (string) $d->appeal_reviewer_id : null;
            $visibleReason = $d->participant_visible_reason !== null
                ? (string) $d->participant_visible_reason
                : ($d->resolution_note !== null ? (string) $d->resolution_note : null);

            $disputes[] = [
                'id' => $did,
                'caseNumber' => $d->case_number !== null && trim((string) $d->case_number) !== ''
                    ? (string) $d->case_number
                    : 'DSP-'.strtoupper(substr($did, 0, 8)),
                'requestId' => (string) $d->request_id,
                'openedBy' => $openedBy,
                'openedByName' => $actorNames[$openedBy] ?? null,
                'openedByRole' => (string) $d->opened_by_role === 'provider' ? 'provider' : 'customer',
                'reasonCategory' => (string) $d->reason_category,
                'summary' => (string) $d->summary,
                'status' => (string) $d->status,
                'priority' => $d->priority !== null ? (string) $d->priority : 'normal',
                'preserveEvidenceHold' => (bool) $d->preserve_evidence_hold,
                'assignedAdminId' => $assignedAdminId,
                'assignedAdminName' => $assignedAdminId !== null ? ($actorNames[$assignedAdminId] ?? null) : null,
                'findingsSummary' => $isDisputeAdmin && $d->findings_summary !== null
                    ? (string) $d->findings_summary
                    : null,
                'resolutionOutcome' => $d->resolution_outcome !== null ? (string) $d->resolution_outcome : null,
                'resolutionNote' => $visibleReason,
                'participantVisibleReason' => $visibleReason,
                'resolvedBy' => $resolvedBy,
                'resolvedByName' => $resolvedBy !== null ? ($actorNames[$resolvedBy] ?? null) : null,
                'resolvedAt' => $d->resolved_at !== null ? (string) $d->resolved_at : null,
                'appealEligibleUntil' => $d->appeal_eligible_until !== null ? (string) $d->appeal_eligible_until : null,
                'appealedAt' => $d->appealed_at !== null ? (string) $d->appealed_at : null,
                'appealReason' => $d->appeal_reason !== null ? (string) $d->appeal_reason : null,
                'appealStatus' => $d->appeal_status !== null ? (string) $d->appeal_status : 'none',
                'appealReviewerId' => $appealReviewerId,
                'appealReviewerName' => $appealReviewerId !== null ? ($actorNames[$appealReviewerId] ?? null) : null,
                'appealDecisionNote' => $d->appeal_decision_note !== null ? (string) $d->appeal_decision_note : null,
                'appealDecidedAt' => $d->appeal_decided_at !== null ? (string) $d->appeal_decided_at : null,
                'adminHandlingDeadlineAt' => $d->admin_handling_deadline_at !== null ? (string) $d->admin_handling_deadline_at : null,
                'adminHandlingOverdueAt' => $d->admin_handling_overdue_at !== null ? (string) $d->admin_handling_overdue_at : null,
                'retentionReleaseAt' => $d->retention_release_at !== null ? (string) $d->retention_release_at : null,
                'entries' => $entriesByDispute[$did] ?? [],
                'evidence' => $evidenceByDispute[$did] ?? [],
                'createdAt' => (string) $d->created_at,
                'updatedAt' => (string) $d->updated_at,
            ];
        }

        return [
            'requestId' => (string) $req->id,
            'hasActiveDispute' => (bool) $req->has_active_dispute,
            'evidencePreservationHold' => (bool) $req->evidence_preservation_hold,
            'activeDisputeId' => $req->active_dispute_id !== null ? (string) $req->active_dispute_id : null,
            'disputes' => $disputes,
        ];
    }

    /**
     * GET /api/v1/requests/{id}/disputes
     *
     * @return array<string, mixed>
     */
    public function getRequestDisputes(string $actorId, string $requestId): array
    {
        if (! $this->isUuid($requestId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        return ActorContext::runAs($actorId, function (ConnectionInterface $conn) use ($actorId, $requestId): array {
            $data = $this->buildDisputesForOpenConnection($conn, $actorId, $requestId, false);
            if ($data === null) {
                return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
            }

            return [
                'ok' => true,
                'status' => 200,
                'disputesData' => $data,
            ];
        });
    }

    /**
     * POST /api/v1/requests/{id}/disputes (`open_request_dispute` RPC).
     *
     * @return array<string, mixed>
     */
    public function openDispute(
        string $actorId,
        string $requestId,
        string $reasonCategory,
        string $summary,
    ): array {
        if (! $this->isUuid($requestId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $cleanCat = strtolower(trim($reasonCategory));
        $cleanSummary = trim($summary);
        $len = mb_strlen($cleanSummary, 'UTF-8');

        if (! in_array($cleanCat, self::VALID_REASON_CATEGORIES, true) || $len < 10 || $len > 2000) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            $result = ActorContext::runAs($actorId, function (ConnectionInterface $conn) use (
                $actorId,
                $requestId,
                $cleanCat,
                $cleanSummary,
            ): array {
                $rpcRaw = $conn->scalar(
                    'SELECT public.open_request_dispute(?::uuid, ?, ?)',
                    [$requestId, $cleanCat, $cleanSummary],
                );
                $decoded = is_string($rpcRaw) ? json_decode($rpcRaw, true) : null;
                $disputesData = $this->buildDisputesForOpenConnection($conn, $actorId, $requestId, false);

                $counterpartyId = $this->resolveCounterpartyId($conn, $requestId, $actorId);

                return [
                    'ok' => true,
                    'status' => 201,
                    'disputeId' => is_array($decoded) && isset($decoded['dispute_id']) ? (string) $decoded['dispute_id'] : null,
                    'caseNumber' => is_array($decoded) && isset($decoded['case_number']) ? (string) $decoded['case_number'] : null,
                    'disputesData' => $disputesData,
                    '_notifyUserIds' => $counterpartyId !== null ? [$counterpartyId] : [],
                ];
            });
        } catch (Throwable $e) {
            return $this->mapDisputeException($e);
        }

        return $this->flushNotificationsAndStripInternal($result);
    }

    /**
     * POST /api/v1/disputes/{id}/responses (`submit_dispute_participant_response` RPC).
     *
     * @return array<string, mixed>
     */
    public function submitResponse(string $actorId, string $disputeId, string $message): array
    {
        if (! $this->isUuid($disputeId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $cleanMsg = trim($message);
        $len = mb_strlen($cleanMsg, 'UTF-8');
        if ($len < 5 || $len > 2000) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            $result = ActorContext::runAs($actorId, function (ConnectionInterface $conn) use (
                $actorId,
                $disputeId,
                $cleanMsg,
            ): array {
                $rpcRaw = $conn->scalar(
                    'SELECT public.submit_dispute_participant_response(?::uuid, ?)',
                    [$disputeId, $cleanMsg],
                );
                $decoded = is_string($rpcRaw) ? json_decode($rpcRaw, true) : null;

                $reqId = $conn->scalar(
                    'SELECT request_id FROM public.request_disputes WHERE id = ?::uuid',
                    [$disputeId],
                );
                $disputesData = is_string($reqId)
                    ? $this->buildDisputesForOpenConnection($conn, $actorId, $reqId, false)
                    : null;
                $counterpartyId = is_string($reqId)
                    ? $this->resolveCounterpartyId($conn, $reqId, $actorId)
                    : null;

                return [
                    'ok' => true,
                    'status' => 201,
                    'entryId' => is_array($decoded) && isset($decoded['entry_id']) ? (string) $decoded['entry_id'] : null,
                    'disputeId' => $disputeId,
                    'disputesData' => $disputesData,
                    '_notifyUserIds' => $counterpartyId !== null ? [$counterpartyId] : [],
                ];
            });
        } catch (Throwable $e) {
            return $this->mapDisputeException($e);
        }

        return $this->flushNotificationsAndStripInternal($result);
    }

    /**
     * POST /api/v1/disputes/{id}/evidence (`attach_dispute_evidence` RPC + private `dispute-evidence` storage).
     *
     * Authorizes active/appealed dispute access BEFORE reading bytes, performs strict magic-byte &
     * anti-polyglot UTF-8 inspection (`T-SEC-22`), computes SHA-256, commits atomically, and cleans up
     * uncommitted uploads on failure while permanently protecting committed evidence.
     *
     * @return array<string, mixed>
     */
    public function uploadEvidence(
        string $actorId,
        string $disputeId,
        UploadedFile $file,
        ?string $description = null,
    ): array {
        if (! $this->isUuid($disputeId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        if (! $file->isValid()) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'EVIDENCE_INVALID'];
        }

        // Pre-authorize active dispute access BEFORE buffering up to 10 MB into memory
        $authCheck = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($actorId, $disputeId): array {
            $row = $conn->selectOne(
                'SELECT d.id, d.request_id, d.status, sr.customer_id, pp.user_id AS provider_user_id
                 FROM public.request_disputes d
                 JOIN public.service_requests sr ON sr.id = d.request_id
                 LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
                 WHERE d.id = ?::uuid',
                [$disputeId],
            );

            if ($row === null) {
                return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
            }

            $isParticipant = (string) $row->customer_id === $actorId
                || ($row->provider_user_id !== null && (string) $row->provider_user_id === $actorId);
            $isAdmin = ! $isParticipant && (bool) $conn->scalar("SELECT public.has_admin_permission('disputes:manage')");

            if (! $isParticipant && ! $isAdmin) {
                return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
            }

            if (! in_array((string) $row->status, self::ACTIVE_UPLOAD_STATUSES, true)) {
                return ['ok' => false, 'status' => 409, 'errorCode' => 'DISPUTE_NOT_OPEN'];
            }

            return ['ok' => true, 'requestId' => (string) $row->request_id];
        });

        if (! $authCheck['ok']) {
            return $authCheck;
        }

        $fileSize = (int) ($file->getSize() ?? 0);
        if ($fileSize <= 0 || $fileSize > DisputeEvidenceSecurity::MAX_FILE_SIZE_BYTES) {
            return [
                'ok' => false,
                'status' => 422,
                'errorCode' => $fileSize > DisputeEvidenceSecurity::MAX_FILE_SIZE_BYTES ? 'FILE_TOO_LARGE' : 'EVIDENCE_INVALID',
            ];
        }

        $bytes = file_get_contents($file->getRealPath());
        if (! is_string($bytes) || $bytes === '') {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'EVIDENCE_INVALID'];
        }

        $inspected = DisputeEvidenceSecurity::inspectUploadedBytes(
            (string) $file->getClientOriginalName(),
            $file->getClientMimeType(),
            $bytes,
        );
        if (! $inspected['ok']) {
            return ['ok' => false, 'status' => 422, 'errorCode' => $inspected['errorCode']];
        }

        $cleanDesc = is_string($description) && trim($description) !== ''
            ? mb_substr(trim($description), 0, 500, 'UTF-8')
            : null;

        $storagePath = ProviderStorageManager::buildDisputeEvidencePath(
            $disputeId,
            $actorId,
            $inspected['extension'],
        );

        try {
            return ActorContext::runAs($actorId, function (ConnectionInterface $conn) use (
                $actorId,
                $disputeId,
                $authCheck,
                $storagePath,
                $bytes,
                $inspected,
                $cleanDesc,
            ): array {
                $this->storage->storeAndRecord(
                    $conn,
                    ProviderStorageManager::BUCKET_DISPUTE_EVIDENCE,
                    $storagePath,
                    $bytes,
                    $inspected['mimeType'],
                );

                $rpcRaw = $conn->scalar(
                    'SELECT public.attach_dispute_evidence(?::uuid, ?, ?, ?, ?::integer, ?)',
                    [
                        $disputeId,
                        $storagePath,
                        $inspected['safeFileName'],
                        $inspected['mimeType'],
                        $inspected['fileSize'],
                        $cleanDesc,
                    ],
                );

                $decoded = is_string($rpcRaw) ? json_decode($rpcRaw, true) : null;
                $disputesData = $this->buildDisputesForOpenConnection(
                    $conn,
                    $actorId,
                    (string) $authCheck['requestId'],
                    false,
                );

                return [
                    'ok' => true,
                    'status' => 201,
                    'evidenceId' => is_array($decoded) && isset($decoded['evidence_id']) ? (string) $decoded['evidence_id'] : null,
                    'disputeId' => $disputeId,
                    'sha256' => $inspected['sha256Hex'],
                    'fileSize' => $inspected['fileSize'],
                    'disputesData' => $disputesData,
                ];
            });
        } catch (Throwable $e) {
            // Roll back uncommitted private file on DB failure (never touches committed evidence)
            $this->storage->rollbackUncommitted(
                $actorId,
                ProviderStorageManager::BUCKET_DISPUTE_EVIDENCE,
                [$storagePath],
            );

            return $this->mapDisputeException($e);
        }
    }

    /**
     * GET /api/v1/disputes/{id}/evidence/{evidenceId}/download-url (and BFF ID-direct alias).
     *
     * Issues a short-lived (60s) HMAC temporary signed streaming URL for authorized participants
     * or `disputes:read` admins.
     *
     * @return array<string, mixed>
     */
    public function issueEvidenceDownloadUrl(
        string $actorId,
        ?string $disputeId,
        string $evidenceId,
    ): array {
        if (! $this->isUuid($evidenceId) || ($disputeId !== null && ! $this->isUuid($disputeId))) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
            $actorId,
            $disputeId,
            $evidenceId,
        ): array {
            $sql = 'SELECT id, dispute_id, file_name, mime_type
                    FROM public.dispute_case_evidence
                    WHERE id = ?::uuid';
            $bindings = [$evidenceId];
            if ($disputeId !== null) {
                $sql .= ' AND dispute_id = ?::uuid';
                $bindings[] = $disputeId;
            }

            $row = $conn->selectOne($sql, $bindings);
            if ($row === null) {
                return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
            }

            $expiresIn = DisputeEvidenceSecurity::SIGNED_URL_TTL_SECONDS;
            $signedUrl = URL::temporarySignedRoute(
                'storage.dispute-evidence.show',
                now()->addSeconds($expiresIn),
                [
                    'evidenceId' => (string) $row->id,
                    'actor' => $actorId,
                ],
            );

            return [
                'ok' => true,
                'status' => 200,
                'signedUrl' => $signedUrl,
                'fileName' => (string) $row->file_name,
                'mimeType' => (string) $row->mime_type,
                'expiresInSeconds' => $expiresIn,
            ];
        });
    }

    /**
     * Reads private dispute evidence bytes inside verified RLS actor context for HMAC signed stream.
     *
     * @return array<string, mixed>
     */
    public function readSignedEvidenceFile(string $actorId, string $evidenceId): array
    {
        if (! $this->isUuid($actorId) || ! $this->isUuid($evidenceId)) {
            return ['ok' => false, 'status' => 403];
        }

        return ActorContext::runAs($actorId, function (ConnectionInterface $conn) use ($evidenceId): array {
            $row = $conn->selectOne(
                'SELECT id, storage_path, file_name, mime_type
                 FROM public.dispute_case_evidence
                 WHERE id = ?::uuid',
                [$evidenceId],
            );
            if ($row === null) {
                return ['ok' => false, 'status' => 403];
            }

            $bytes = $this->storage->readPrivateBytes(
                ProviderStorageManager::BUCKET_DISPUTE_EVIDENCE,
                (string) $row->storage_path,
            );
            if ($bytes === null) {
                return ['ok' => false, 'status' => 404];
            }

            return [
                'ok' => true,
                'status' => 200,
                'bytes' => $bytes,
                'fileName' => (string) $row->file_name,
                'mimeType' => (string) $row->mime_type,
            ];
        });
    }

    /**
     * POST /api/v1/disputes/{id}/appeal (`request_dispute_appeal` RPC).
     *
     * @return array<string, mixed>
     */
    public function requestAppeal(string $actorId, string $disputeId, string $appealReason): array
    {
        if (! $this->isUuid($disputeId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $cleanReason = trim($appealReason);
        $len = mb_strlen($cleanReason, 'UTF-8');
        if ($len < 15 || $len > 2000) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            $result = ActorContext::runAs($actorId, function (ConnectionInterface $conn) use (
                $actorId,
                $disputeId,
                $cleanReason,
            ): array {
                $rpcRaw = $conn->scalar(
                    'SELECT public.request_dispute_appeal(?::uuid, ?)',
                    [$disputeId, $cleanReason],
                );
                $decoded = is_string($rpcRaw) ? json_decode($rpcRaw, true) : null;

                $reqId = $conn->scalar(
                    'SELECT request_id FROM public.request_disputes WHERE id = ?::uuid',
                    [$disputeId],
                );
                $disputesData = is_string($reqId)
                    ? $this->buildDisputesForOpenConnection($conn, $actorId, $reqId, false)
                    : null;
                $counterpartyId = is_string($reqId)
                    ? $this->resolveCounterpartyId($conn, $reqId, $actorId)
                    : null;

                return [
                    'ok' => true,
                    'status' => 200,
                    'disputeId' => $disputeId,
                    'appealStatus' => is_array($decoded) && isset($decoded['appeal_status']) ? (string) $decoded['appeal_status'] : 'pending',
                    'disputesData' => $disputesData,
                    '_notifyUserIds' => $counterpartyId !== null ? [$counterpartyId] : [],
                ];
            });
        } catch (Throwable $e) {
            return $this->mapDisputeException($e);
        }

        return $this->flushNotificationsAndStripInternal($result);
    }

    // -------------------------------------------------------------------------
    // Administrative Resolution & Retention Hooks (R07 domain hooks; wired to Admin UI in R08)
    // -------------------------------------------------------------------------

    /**
     * Manages dispute assignment, priority, status, evidence request, or internal note (`disputes:manage`).
     *
     * @return array<string, mixed>
     */
    public function adminManageCase(
        string $adminId,
        string $disputeId,
        string $action,
        ?string $priority = null,
        ?string $assignedAdminId = null,
        ?string $note = null,
    ): array {
        if (! $this->isUuid($disputeId) || ($assignedAdminId !== null && $assignedAdminId !== '' && ! $this->isUuid($assignedAdminId))) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            return ActorContext::runAs($adminId, static function (ConnectionInterface $conn) use (
                $disputeId,
                $action,
                $priority,
                $assignedAdminId,
                $note,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_manage_dispute_case(?::uuid, ?, ?, ?::uuid, ?)',
                    [
                        $disputeId,
                        strtolower(trim($action)),
                        $priority !== null ? strtolower(trim($priority)) : null,
                        $assignedAdminId !== null && trim($assignedAdminId) !== '' ? trim($assignedAdminId) : null,
                        $note !== null && trim($note) !== '' ? trim($note) : null,
                    ],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                return [
                    'ok' => true,
                    'status' => 200,
                    'result' => is_array($decoded) ? $decoded : [],
                ];
            });
        } catch (Throwable $e) {
            return $this->mapDisputeException($e);
        }
    }

    /**
     * Adjudicates and resolves a dispute case (`disputes:resolve` + COI guard + audit trail).
     *
     * @return array<string, mixed>
     */
    public function adminResolveCase(
        string $adminId,
        string $disputeId,
        string $resolutionOutcome,
        string $resolutionNote,
        bool $keepEvidenceHold = false,
        ?string $findingsSummary = null,
        ?string $participantVisibleReason = null,
    ): array {
        if (! $this->isUuid($disputeId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            $result = ActorContext::runAs($adminId, function (ConnectionInterface $conn) use (
                $disputeId,
                $resolutionOutcome,
                $resolutionNote,
                $keepEvidenceHold,
                $findingsSummary,
                $participantVisibleReason,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_resolve_request_dispute(?::uuid, ?, ?, ?::boolean, ?, ?)',
                    [
                        $disputeId,
                        strtolower(trim($resolutionOutcome)),
                        trim($resolutionNote),
                        $keepEvidenceHold ? 'true' : 'false',
                        $findingsSummary !== null && trim($findingsSummary) !== '' ? trim($findingsSummary) : null,
                        $participantVisibleReason !== null && trim($participantVisibleReason) !== '' ? trim($participantVisibleReason) : null,
                    ],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : [];
                $reqId = is_array($decoded) && isset($decoded['request_id']) ? (string) $decoded['request_id'] : null;
                $participants = $reqId !== null ? $this->resolveBothParticipantIds($conn, $reqId) : [];

                return [
                    'ok' => true,
                    'status' => 200,
                    'resolution' => is_array($decoded) ? $decoded : [],
                    '_notifyUserIds' => $participants,
                ];
            });
        } catch (Throwable $e) {
            return $this->mapDisputeException($e);
        }

        return $this->flushNotificationsAndStripInternal($result);
    }

    /**
     * Decides a post-resolution dispute appeal (`disputes:resolve` + independent reviewer guard).
     *
     * @return array<string, mixed>
     */
    public function adminDecideAppeal(
        string $adminId,
        string $disputeId,
        string $appealDecision,
        string $decisionNote,
        bool $confirmSoleReviewer = false,
    ): array {
        if (! $this->isUuid($disputeId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            $result = ActorContext::runAs($adminId, function (ConnectionInterface $conn) use (
                $disputeId,
                $appealDecision,
                $decisionNote,
                $confirmSoleReviewer,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_decide_dispute_appeal(?::uuid, ?, ?, ?::boolean)',
                    [
                        $disputeId,
                        strtolower(trim($appealDecision)),
                        trim($decisionNote),
                        $confirmSoleReviewer ? 'true' : 'false',
                    ],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                $reqId = $conn->scalar(
                    'SELECT request_id FROM public.request_disputes WHERE id = ?::uuid',
                    [$disputeId],
                );
                $participants = is_string($reqId) ? $this->resolveBothParticipantIds($conn, $reqId) : [];

                return [
                    'ok' => true,
                    'status' => 200,
                    'appealDecision' => is_array($decoded) ? $decoded : [],
                    '_notifyUserIds' => $participants,
                ];
            });
        } catch (Throwable $e) {
            return $this->mapDisputeException($e);
        }

        return $this->flushNotificationsAndStripInternal($result);
    }

    /**
     * Toggles `evidence_preservation_hold` on a service request (`disputes:manage` / `disputes:resolve`).
     *
     * @return array<string, mixed>
     */
    public function adminSetEvidenceHold(
        string $adminId,
        string $requestId,
        bool $hold,
        string $reason,
    ): array {
        if (! $this->isUuid($requestId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            return ActorContext::runAs($adminId, static function (ConnectionInterface $conn) use (
                $requestId,
                $hold,
                $reason,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_set_request_evidence_hold(?::uuid, ?::boolean, ?)',
                    [$requestId, $hold ? 'true' : 'false', trim($reason)],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                return [
                    'ok' => true,
                    'status' => 200,
                    'holdState' => is_array($decoded) ? $decoded : [],
                ];
            });
        } catch (Throwable $e) {
            return $this->mapDisputeException($e);
        }
    }

    /**
     * Updates trust-metric attribution (`provider_attributable_failure`, `exclude_from_trust_metrics`)
     * on a service request (`trust:manage` / `disputes:resolve` + COI guard + audit trail).
     *
     * @return array<string, mixed>
     */
    public function adminSetTrustAttribution(
        string $adminId,
        string $requestId,
        bool $providerAttributableFailure,
        bool $excludeFromTrustMetrics,
        string $reason,
    ): array {
        if (! $this->isUuid($requestId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            $result = ActorContext::runAs($adminId, static function (ConnectionInterface $conn) use (
                $requestId,
                $providerAttributableFailure,
                $excludeFromTrustMetrics,
                $reason,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_set_request_trust_attribution(?::uuid, ?::boolean, ?::boolean, ?)',
                    [
                        $requestId,
                        $providerAttributableFailure ? 'true' : 'false',
                        $excludeFromTrustMetrics ? 'true' : 'false',
                        trim($reason),
                    ],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                return [
                    'ok' => true,
                    'status' => 200,
                    'attribution' => is_array($decoded) ? $decoded : [],
                ];
            });
        } catch (Throwable $e) {
            return $this->mapDisputeException($e);
        }

        if ($result['ok']) {
            PublicCatalogService::invalidatePublicCatalogCaches();
        }

        return $result;
    }

    private function resolveCounterpartyId(ConnectionInterface $conn, string $requestId, string $actorId): ?string
    {
        $row = $conn->selectOne(
            'SELECT sr.customer_id, pp.user_id AS provider_user_id
             FROM public.service_requests sr
             LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
             WHERE sr.id = ?::uuid',
            [$requestId],
        );
        if ($row === null) {
            return null;
        }
        if ((string) $row->customer_id === $actorId) {
            return $row->provider_user_id !== null ? (string) $row->provider_user_id : null;
        }

        return (string) $row->customer_id;
    }

    /**
     * @return array<int, string>
     */
    private function resolveBothParticipantIds(ConnectionInterface $conn, string $requestId): array
    {
        $row = $conn->selectOne(
            'SELECT sr.customer_id, pp.user_id AS provider_user_id
             FROM public.service_requests sr
             LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
             WHERE sr.id = ?::uuid',
            [$requestId],
        );
        if ($row === null) {
            return [];
        }
        $ids = [(string) $row->customer_id];
        if ($row->provider_user_id !== null && (string) $row->provider_user_id !== (string) $row->customer_id) {
            $ids[] = (string) $row->provider_user_id;
        }

        return $ids;
    }

    /**
     * @param  array<string, mixed>  $result
     * @return array<string, mixed>
     */
    private function flushNotificationsAndStripInternal(array $result): array
    {
        $notifyUserIds = is_array($result['_notifyUserIds'] ?? null) ? $result['_notifyUserIds'] : [];
        unset($result['_notifyUserIds']);

        if ($result['ok']) {
            foreach ($notifyUserIds as $uid) {
                if (is_string($uid) && $uid !== '') {
                    $this->realtime->notifyRecipientAfterCommit($uid);
                }
            }
        }

        return $result;
    }

    /**
     * @return array<string, mixed>
     */
    private function mapDisputeException(Throwable $e): array
    {
        $msg = $e->getMessage();

        if (str_contains($msg, 'UNAUTHORIZED')) {
            return ['ok' => false, 'status' => 401, 'errorCode' => 'UNAUTHORIZED'];
        }
        if (str_contains($msg, 'CONFLICT_OF_INTEREST')) {
            return ['ok' => false, 'status' => 403, 'errorCode' => 'CONFLICT_OF_INTEREST'];
        }
        if (str_contains($msg, 'APPEAL_REQUIRES_DIFFERENT_REVIEWER')) {
            return ['ok' => false, 'status' => 403, 'errorCode' => 'APPEAL_REQUIRES_DIFFERENT_REVIEWER'];
        }
        if (str_contains($msg, 'TERMINAL_STATUS_FORBIDDEN')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'INVALID_STATUS_TRANSITION'];
        }
        if (str_contains($msg, 'FORBIDDEN')) {
            return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
        }
        if (str_contains($msg, 'NOT_FOUND')) {
            return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
        }
        if (str_contains($msg, 'DISPUTE_ALREADY_OPEN')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'DISPUTE_ALREADY_OPEN'];
        }
        if (str_contains($msg, 'DISPUTE_ALREADY_RESOLVED')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'DISPUTE_ALREADY_RESOLVED'];
        }
        if (str_contains($msg, 'DISPUTE_NOT_OPEN')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'DISPUTE_NOT_OPEN'];
        }
        if (str_contains($msg, 'DISPUTE_LIMIT_REACHED')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'DISPUTE_LIMIT_REACHED'];
        }
        if (str_contains($msg, 'EVIDENCE_LIMIT_REACHED')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'EVIDENCE_LIMIT_REACHED'];
        }
        if (str_contains($msg, 'APPEAL_WINDOW_EXPIRED')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'APPEAL_WINDOW_EXPIRED'];
        }
        if (str_contains($msg, 'APPEAL_ALREADY_SUBMITTED')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'APPEAL_ALREADY_SUBMITTED'];
        }
        if (str_contains($msg, 'APPEAL_NOT_ELIGIBLE') || str_contains($msg, 'NO_PENDING_APPEAL')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'APPEAL_NOT_ELIGIBLE'];
        }
        if (str_contains($msg, 'ACTIVE_DISPUTE_REQUIRES_HOLD')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'ACTIVE_DISPUTE_REQUIRES_HOLD'];
        }
        if (str_contains($msg, 'PAYMENT_GATE_BLOCKED')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'PAYMENT_GATE_BLOCKED'];
        }
        if (str_contains($msg, 'DELIVERY_NOT_PENDING_REVIEW') || str_contains($msg, 'INVALID_STATUS_TRANSITION') || str_contains($msg, 'TERMINAL_STATUS_FORBIDDEN')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'INVALID_STATUS_TRANSITION'];
        }
        if (str_contains($msg, 'REQUEST_NOT_ELIGIBLE')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'REQUEST_NOT_ELIGIBLE'];
        }
        if (str_contains($msg, 'UNSUPPORTED_EVIDENCE_MIME') || str_contains($msg, 'INVALID_EVIDENCE_PATH') || str_contains($msg, 'EVIDENCE_FILE_TOO_LARGE')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'EVIDENCE_INVALID'];
        }
        if (str_contains($msg, 'VALIDATION_ERROR') || str_contains($msg, 'DISPUTE_SUMMARY_REQUIRED') || str_contains($msg, 'REASON_REQUIRED')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        return ['ok' => false, 'status' => 422, 'errorCode' => 'SAVE_FAILED'];
    }

    private function isUuid(string $value): bool
    {
        return preg_match(self::UUID_REGEX, trim($value)) === 1;
    }
}
