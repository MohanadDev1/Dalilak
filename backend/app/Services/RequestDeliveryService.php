<?php

namespace App\Services;

use App\Support\ActorContext;
use App\Support\DeliveryFileSecurity;
use App\Support\ProviderStorageManager;
use App\Support\RealtimeBroadcaster;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\URL;
use Throwable;

/**
 * R06 Order Delivery Submission, Revision Cycles, Customer-Controlled Completion,
 * and Signed Private Delivery File Streaming (`F-037`, `T-DEL-01`, `T-SEC-20`).
 */
final class RequestDeliveryService
{
    private const UUID_REGEX = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i';

    private const ALLOWED_MODES = ['digital_files', 'external_links', 'in_person_proof', 'mixed'];

    private const SIGNED_URL_TTL_SECONDS = 300;

    public function __construct(
        private readonly ProviderStorageManager $storage,
        private readonly RealtimeBroadcaster $realtime,
    ) {}

    /**
     * Fetches immutable versioned deliveries and sanitized file metadata (strictly omitting `storage_path`).
     *
     * @return array<string, mixed>
     */
    public function getDeliveriesData(string $actorId, string $requestId): array
    {
        if (! $this->isUuid($requestId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        return ActorContext::runAs($actorId, function (ConnectionInterface $conn) use ($actorId, $requestId): array {
            $data = $this->buildDeliveriesForOpenConnection($conn, $actorId, $requestId);
            if ($data === null) {
                return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
            }

            return [
                'ok' => true,
                'status' => 200,
                'deliveriesData' => $data,
            ];
        });
    }

    /**
     * Reusable builder on an open `ActorContext::runAs` connection for `GET /api/v1/requests/{id}`.
     *
     * @return array<string, mixed>|null
     */
    public function buildDeliveriesForOpenConnection(
        ConnectionInterface $conn,
        string $actorId,
        string $requestId,
    ): ?array {
        $req = $conn->selectOne(
            'SELECT id, customer_id, provider_id, status, agreement_status, current_delivery_id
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

        $deliveriesRows = $conn->select(
            'SELECT id, request_id, provider_id, submitted_by, version_number, delivery_mode,
                    summary, completion_proof_note, external_links, review_status,
                    customer_feedback, reviewed_by, reviewed_at, created_at, updated_at
             FROM public.request_deliveries
             WHERE request_id = ?::uuid
             ORDER BY version_number DESC',
            [$requestId],
        );

        // Strictly omit `storage_path` from all client DTOs
        $filesRows = $conn->select(
            'SELECT id, delivery_id, request_id, uploaded_by, file_name, mime_type, file_size, created_at
             FROM public.request_delivery_files
             WHERE request_id = ?::uuid
             ORDER BY created_at ASC',
            [$requestId],
        );

        $actorIds = [];
        foreach ($deliveriesRows as $d) {
            $actorIds[(string) $d->submitted_by] = true;
            if ($d->reviewed_by !== null) {
                $actorIds[(string) $d->reviewed_by] = true;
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

        $filesByDelivery = [];
        $totalUploadedBytes = 0;
        foreach ($filesRows as $f) {
            $size = max(0, (int) $f->file_size);
            $totalUploadedBytes += $size;
            $filesByDelivery[(string) $f->delivery_id][] = [
                'id' => (string) $f->id,
                'deliveryId' => (string) $f->delivery_id,
                'requestId' => (string) $f->request_id,
                'fileName' => (string) $f->file_name,
                'mimeType' => (string) $f->mime_type,
                'fileSize' => $size,
                'createdAt' => (string) $f->created_at,
            ];
        }

        $deliveries = array_map(static function (object $d) use ($actorNames, $filesByDelivery): array {
            $rawLinks = is_string($d->external_links)
                ? json_decode($d->external_links, true)
                : (is_array($d->external_links) ? $d->external_links : []);
            $cleanLinks = [];
            if (is_array($rawLinks)) {
                foreach ($rawLinks as $item) {
                    if (! is_array($item)) {
                        continue;
                    }
                    $url = trim((string) ($item['url'] ?? ''));
                    if (str_starts_with(strtolower($url), 'https://')) {
                        $label = trim((string) ($item['label'] ?? ''));
                        $cleanLinks[] = [
                            'label' => $label !== '' ? $label : $url,
                            'url' => $url,
                        ];
                    }
                }
            }

            $reviewedBy = $d->reviewed_by !== null ? (string) $d->reviewed_by : null;

            return [
                'id' => (string) $d->id,
                'requestId' => (string) $d->request_id,
                'providerId' => (string) $d->provider_id,
                'submittedBy' => (string) $d->submitted_by,
                'submittedByName' => $actorNames[(string) $d->submitted_by] ?? null,
                'versionNumber' => (int) $d->version_number,
                'deliveryMode' => (string) $d->delivery_mode,
                'summary' => (string) $d->summary,
                'completionProofNote' => $d->completion_proof_note !== null ? (string) $d->completion_proof_note : null,
                'externalLinks' => $cleanLinks,
                'reviewStatus' => (string) $d->review_status,
                'customerFeedback' => $d->customer_feedback !== null ? (string) $d->customer_feedback : null,
                'reviewedBy' => $reviewedBy,
                'reviewedByName' => $reviewedBy !== null ? ($actorNames[$reviewedBy] ?? null) : null,
                'reviewedAt' => $d->reviewed_at !== null ? (string) $d->reviewed_at : null,
                'createdAt' => (string) $d->created_at,
                'updatedAt' => (string) $d->updated_at,
                'files' => $filesByDelivery[(string) $d->id] ?? [],
            ];
        }, $deliveriesRows);

        return [
            'requestId' => (string) $req->id,
            'currentDeliveryId' => $req->current_delivery_id !== null ? (string) $req->current_delivery_id : null,
            'deliveries' => $deliveries,
            'totalUploadedBytes' => $totalUploadedBytes,
            'maxRequestBytes' => DeliveryFileSecurity::MAX_TOTAL_BYTES_PER_REQUEST,
        ];
    }

    /**
     * Assigned provider submits a new immutable delivery version (`in_progress -> delivered`).
     *
     * @param  array<string, mixed>  $fields
     * @param  array<int, UploadedFile>  $uploadedFiles
     * @return array<string, mixed>
     */
    public function submitDelivery(
        string $actorId,
        string $requestId,
        array $fields,
        array $uploadedFiles = [],
    ): array {
        if (! $this->isUuid($requestId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $deliveryMode = strtolower(trim((string) ($fields['deliveryMode'] ?? $fields['delivery_mode'] ?? '')));
        $summary = trim((string) ($fields['summary'] ?? ''));
        $rawProofNote = $fields['completionProofNote'] ?? $fields['completion_proof_note'] ?? null;
        $completionProofNote = is_string($rawProofNote) && trim($rawProofNote) !== '' ? trim($rawProofNote) : null;

        if (! in_array($deliveryMode, self::ALLOWED_MODES, true)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $summaryLen = mb_strlen($summary, 'UTF-8');
        if ($summaryLen < 10 || $summaryLen > 3000) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'SUMMARY_REQUIRED'];
        }

        if ($completionProofNote !== null && mb_strlen($completionProofNote, 'UTF-8') > 2000) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $linksCheck = DeliveryFileSecurity::validateExternalLinks(
            $fields['externalLinks'] ?? $fields['external_links'] ?? [],
        );
        if (! $linksCheck['ok']) {
            return ['ok' => false, 'status' => 422, 'errorCode' => $linksCheck['errorCode']];
        }
        $externalLinks = $linksCheck['links'];

        $validUploads = array_values(array_filter(
            $uploadedFiles,
            static fn ($f): bool => $f instanceof UploadedFile && $f->isValid(),
        ));

        if (count($validUploads) > DeliveryFileSecurity::MAX_FILES_PER_SUBMISSION) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'TOO_MANY_FILES'];
        }

        $hasProofNote = $completionProofNote !== null && mb_strlen($completionProofNote, 'UTF-8') >= 10;
        if (
            ($deliveryMode === 'digital_files' && count($validUploads) === 0)
            || ($deliveryMode === 'external_links' && count($externalLinks) === 0)
            || ($deliveryMode === 'in_person_proof' && ! $hasProofNote)
            || ($deliveryMode === 'mixed' && count($validUploads) === 0 && count($externalLinks) === 0 && ! $hasProofNote)
        ) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'ARTIFACT_REQUIRED'];
        }

        // Inspect all uploaded files BEFORE touching storage or DB
        $validatedFiles = [];
        $batchBytes = 0;
        foreach ($validUploads as $file) {
            $bytes = $file->get();
            if (! is_string($bytes) || $bytes === '') {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'INVALID_FILE_TYPE'];
            }

            $check = DeliveryFileSecurity::inspectUploadedBytes(
                (string) $file->getClientOriginalName(),
                $file->getClientMimeType(),
                $bytes,
            );
            if (! $check['ok']) {
                return [
                    'ok' => false,
                    'status' => $check['errorCode'] === 'FILE_TOO_LARGE' ? 413 : 422,
                    'errorCode' => $check['errorCode'],
                ];
            }

            $batchBytes += $check['fileSize'];
            if ($batchBytes > DeliveryFileSecurity::MAX_TOTAL_BYTES_PER_REQUEST) {
                return ['ok' => false, 'status' => 413, 'errorCode' => 'REQUEST_QUOTA_EXCEEDED'];
            }

            $validatedFiles[] = [
                'bytes' => $bytes,
                'mimeType' => $check['mimeType'],
                'extension' => $check['extension'],
                'safeFileName' => $check['safeFileName'],
                'fileSize' => $check['fileSize'],
                'sha256Hex' => $check['sha256Hex'],
                'storagePath' => ProviderStorageManager::buildRequestDeliveryPath(
                    $requestId,
                    $actorId,
                    $check['extension'],
                ),
            ];
        }

        // Pre-verify authorization, status, agreement, and cumulative 25MB quota before writing to disk
        $preCheck = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($actorId, $requestId, $batchBytes): array {
            $req = $conn->selectOne(
                'SELECT id, customer_id, provider_id, status, agreement_status
                 FROM public.service_requests
                 WHERE id = ?::uuid',
                [$requestId],
            );
            if ($req === null) {
                return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
            }

            $providerUserId = $conn->scalar(
                'SELECT user_id FROM public.provider_profiles WHERE id = ?::uuid',
                [(string) $req->provider_id],
            );
            if (! is_string($providerUserId) || $providerUserId !== $actorId) {
                return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
            }

            if ((string) $req->status !== 'in_progress') {
                return ['ok' => false, 'status' => 409, 'errorCode' => 'INVALID_STATUS'];
            }

            if ((string) ($req->agreement_status ?? 'not_set') !== 'approved') {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'AGREEMENT_NOT_APPROVED'];
            }

            $existingBytes = (int) $conn->scalar(
                'SELECT COALESCE(SUM(file_size), 0)::bigint FROM public.request_delivery_files WHERE request_id = ?::uuid',
                [$requestId],
            );
            if ($existingBytes + $batchBytes > DeliveryFileSecurity::MAX_TOTAL_BYTES_PER_REQUEST) {
                return ['ok' => false, 'status' => 413, 'errorCode' => 'REQUEST_QUOTA_EXCEEDED'];
            }

            return [
                'ok' => true,
                'customerId' => (string) $req->customer_id,
            ];
        });

        if (! $preCheck['ok']) {
            return $preCheck;
        }

        $stagedPaths = [];
        try {
            $result = ActorContext::runAs($actorId, function (ConnectionInterface $conn) use (
                $actorId,
                $requestId,
                $deliveryMode,
                $summary,
                $completionProofNote,
                $externalLinks,
                $validatedFiles,
                &$stagedPaths,
            ): array {
                $filesPayload = [];
                foreach ($validatedFiles as $item) {
                    $this->storage->storeAndRecord(
                        $conn,
                        ProviderStorageManager::BUCKET_REQUEST_DELIVERIES,
                        $item['storagePath'],
                        $item['bytes'],
                        $item['mimeType'],
                    );
                    $stagedPaths[] = $item['storagePath'];

                    $filesPayload[] = [
                        'storage_path' => $item['storagePath'],
                        'file_name' => $item['safeFileName'],
                        'mime_type' => $item['mimeType'],
                        'file_size' => $item['fileSize'],
                        'sha256_hex' => $item['sha256Hex'],
                    ];
                }

                $rpcRaw = $conn->scalar(
                    'SELECT public.submit_request_delivery(?::uuid, ?, ?, ?, ?::jsonb, ?::jsonb)',
                    [
                        $requestId,
                        $deliveryMode,
                        $summary,
                        $completionProofNote,
                        json_encode($externalLinks, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE),
                        json_encode($filesPayload, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE),
                    ],
                );
                $rpcDecoded = is_string($rpcRaw) ? json_decode($rpcRaw, true) : null;
                $deliveriesData = $this->buildDeliveriesForOpenConnection($conn, $actorId, $requestId);

                return [
                    'ok' => true,
                    'status' => 201,
                    'delivery' => is_array($rpcDecoded) ? $rpcDecoded : null,
                    'deliveriesData' => $deliveriesData,
                ];
            });
        } catch (Throwable $e) {
            if ($stagedPaths !== []) {
                $this->storage->rollbackUncommitted(
                    $actorId,
                    ProviderStorageManager::BUCKET_REQUEST_DELIVERIES,
                    $stagedPaths,
                );
            }

            return $this->mapDeliveryException($e);
        }

        // Post-commit real-time notification push to customer
        if (isset($preCheck['customerId'])) {
            $this->realtime->notifyRecipientAfterCommit((string) $preCheck['customerId']);
        }

        return $result;
    }

    /**
     * Customer owner requests revisions on the current delivery (`delivered -> revision_requested`).
     *
     * @return array<string, mixed>
     */
    public function requestRevision(
        string $actorId,
        string $requestId,
        string $deliveryId,
        string $reason,
    ): array {
        if (! $this->isUuid($requestId) || ! $this->isUuid($deliveryId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $cleanReason = trim($reason);
        $len = mb_strlen($cleanReason, 'UTF-8');
        if ($len < 10 || $len > 2000) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'REVISION_REASON_REQUIRED'];
        }

        try {
            $result = ActorContext::runAs($actorId, function (ConnectionInterface $conn) use (
                $actorId,
                $requestId,
                $deliveryId,
                $cleanReason,
            ): array {
                $conn->scalar(
                    'SELECT public.request_delivery_revision(?::uuid, ?::uuid, ?)',
                    [$requestId, $deliveryId, $cleanReason],
                );

                $providerUserId = $conn->scalar(
                    'SELECT pp.user_id
                     FROM public.service_requests sr
                     JOIN public.provider_profiles pp ON pp.id = sr.provider_id
                     WHERE sr.id = ?::uuid',
                    [$requestId],
                );

                $deliveriesData = $this->buildDeliveriesForOpenConnection($conn, $actorId, $requestId);

                return [
                    'ok' => true,
                    'status' => 200,
                    'requestId' => $requestId,
                    'newStatus' => 'revision_requested',
                    'deliveriesData' => $deliveriesData,
                    '_notifyUserId' => is_string($providerUserId) ? $providerUserId : null,
                ];
            });
        } catch (Throwable $e) {
            return $this->mapDeliveryException($e);
        }

        $notifyUserId = $result['_notifyUserId'] ?? null;
        unset($result['_notifyUserId']);
        if (is_string($notifyUserId)) {
            $this->realtime->notifyRecipientAfterCommit($notifyUserId);
        }

        return $result;
    }

    /**
     * Customer owner explicitly confirms delivery receipt and atomically completes the order
     * (`delivered -> completed`) ONLY when payment gate + delivery version + zero dispute holds pass.
     *
     * @return array<string, mixed>
     */
    public function confirmAndComplete(
        string $actorId,
        string $requestId,
        string $deliveryId,
    ): array {
        if (! $this->isUuid($requestId) || ! $this->isUuid($deliveryId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            $result = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $requestId,
                $deliveryId,
            ): array {
                $conn->scalar(
                    'SELECT public.confirm_request_delivery_and_complete(?::uuid, ?::uuid)',
                    [$requestId, $deliveryId],
                );

                $postRow = $conn->selectOne(
                    'SELECT sr.has_active_dispute, sr.evidence_preservation_hold, pp.user_id AS provider_user_id
                     FROM public.service_requests sr
                     JOIN public.provider_profiles pp ON pp.id = sr.provider_id
                     WHERE sr.id = ?::uuid',
                    [$requestId],
                );

                $purged = $postRow !== null
                    && ! (bool) ($postRow->has_active_dispute ?? false)
                    && ! (bool) ($postRow->evidence_preservation_hold ?? false);

                return [
                    'ok' => true,
                    'status' => 200,
                    'requestId' => $requestId,
                    'orderStatus' => 'completed',
                    '_chatPurged' => $purged,
                    '_notifyUserId' => $postRow !== null ? (string) $postRow->provider_user_id : null,
                ];
            });
        } catch (Throwable $e) {
            return $this->mapDeliveryException($e);
        }

        $chatPurged = (bool) ($result['_chatPurged'] ?? true);
        $notifyUserId = $result['_notifyUserId'] ?? null;
        unset($result['_chatPurged'], $result['_notifyUserId']);

        // Broadcast OrderChatClosed post-commit so connected browser clients wipe RAM immediately
        $this->realtime->orderChatClosed($requestId, 'completed', $chatPurged);
        if (is_string($notifyUserId)) {
            $this->realtime->notifyRecipientAfterCommit($notifyUserId);
        }

        return $result;
    }

    /**
     * Issues a short-lived (300s) HMAC temporary signed download URL for a committed delivery file.
     *
     * @return array<string, mixed>
     */
    public function issueSignedDownloadUrl(
        string $actorId,
        string $fileId,
        ?string $expectedRequestId = null,
    ): array {
        if (! $this->isUuid($fileId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }
        if ($expectedRequestId !== null && ! $this->isUuid($expectedRequestId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($actorId, $fileId, $expectedRequestId): array {
            $row = $conn->selectOne(
                'SELECT id, request_id, file_name, mime_type
                 FROM public.request_delivery_files
                 WHERE id = ?::uuid',
                [$fileId],
            );

            if ($row === null) {
                return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
            }

            if ($expectedRequestId !== null && (string) $row->request_id !== $expectedRequestId) {
                return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
            }

            $expiresAt = now()->addSeconds(self::SIGNED_URL_TTL_SECONDS);
            $signedUrl = URL::temporarySignedRoute(
                'storage.request-deliveries.show',
                $expiresAt,
                [
                    'fileId' => (string) $row->id,
                    'actor' => $actorId,
                ],
            );

            return [
                'ok' => true,
                'status' => 200,
                'signedUrl' => $signedUrl,
                'mimeType' => (string) $row->mime_type,
                'fileName' => (string) $row->file_name,
                'expiresAt' => $expiresAt->utc()->format('Y-m-d\TH:i:s\Z'),
            ];
        });
    }

    /**
     * Reads private delivery file bytes for signed URL streaming after re-verifying RLS access.
     *
     * @return array<string, mixed>
     */
    public function readSignedDeliveryFile(string $actorId, string $fileId): array
    {
        if (! $this->isUuid($actorId) || ! $this->isUuid($fileId)) {
            return ['ok' => false, 'status' => 403];
        }

        $meta = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($fileId): ?object {
            return $conn->selectOne(
                'SELECT id, request_id, storage_path, file_name, mime_type
                 FROM public.request_delivery_files
                 WHERE id = ?::uuid',
                [$fileId],
            );
        });

        if ($meta === null) {
            return ['ok' => false, 'status' => 404];
        }

        $bytes = $this->storage->readPrivateBytes(
            ProviderStorageManager::BUCKET_REQUEST_DELIVERIES,
            (string) $meta->storage_path,
        );
        if ($bytes === null) {
            return ['ok' => false, 'status' => 404];
        }

        $mime = strtolower((string) $meta->mime_type);
        $inlineAllowed = isset(DeliveryFileSecurity::INLINE_PREVIEWABLE_MIMES[$mime]);

        return [
            'ok' => true,
            'status' => 200,
            'bytes' => $bytes,
            'mimeType' => (string) $meta->mime_type,
            'fileName' => (string) $meta->file_name,
            'forceDownload' => ! $inlineAllowed,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function mapDeliveryException(Throwable $e): array
    {
        $msg = $e->getMessage();

        if (str_contains($msg, 'DISPUTE_HOLD_ACTIVE')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'DISPUTE_HOLD_ACTIVE'];
        }
        if (str_contains($msg, 'PAYMENT_GATE_BLOCKED')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'PAYMENT_GATE_BLOCKED'];
        }
        if (str_contains($msg, 'ALREADY_COMPLETED')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'ALREADY_COMPLETED'];
        }
        if (str_contains($msg, 'STALE_DELIVERY_VERSION')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'STALE_VERSION'];
        }
        if (str_contains($msg, 'REQUEST_STORAGE_QUOTA_EXCEEDED')) {
            return ['ok' => false, 'status' => 413, 'errorCode' => 'REQUEST_QUOTA_EXCEEDED'];
        }
        if (str_contains($msg, 'AGREEMENT_NOT_APPROVED')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'AGREEMENT_NOT_APPROVED'];
        }
        if (str_contains($msg, 'INVALID_EXTERNAL_LINK')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'INVALID_EXTERNAL_LINK'];
        }
        if (str_contains($msg, 'ARTIFACT_REQUIRED')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'ARTIFACT_REQUIRED'];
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
