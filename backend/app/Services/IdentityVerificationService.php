<?php

namespace App\Services;

use App\Support\ActorContext;
use App\Support\IdentityDocumentSecurity;
use App\Support\ProviderStorageManager;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\QueryException;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;

/**
 * Provider Identity Verification (KYC), Deterministic Local Screening Worker,
 * Retention Purge, and Administrative Review / Audited Raw-Byte Streaming Service
 * (`F-030`, `F-031`, `F-032`, `T-KYC-01`..`T-KYC-05`, `T-SEC-16`, `T-SEC-17`).
 *
 * Security invariants:
 * - Provider & Admin calls execute strictly inside `ActorContext::runAs(...)` on `dalilak_app`.
 * - Screening worker & retention purge execute strictly via narrow `dalilak_auth` worker functions.
 * - External Vision AI is strictly DISABLED and fails closed by default (`local_only` zero transfer).
 * - Document preview writes immutable `document_previewed` audit BEFORE reading private bytes.
 */
final class IdentityVerificationService
{
    private const UUID_REGEX = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i';

    public function __construct(
        private readonly ProviderStorageManager $storage,
        private readonly ProviderReadinessService $readiness,
    ) {}

    /**
     * Returns the authenticated provider's sanitized own identity verification status.
     *
     * @return array<string, mixed>
     */
    public function getOwnStatus(string $userId): array
    {
        return $this->readiness->evaluateWithIdentityForUser($userId)['ownIdentityStatus'];
    }

    /**
     * Validates, sanitizes (EXIF/XMP/GPS stripped), stores privately, records owner-bound
     * inventory, commits via `submit_provider_identity_verification`, and triggers
     * best-effort local deterministic screening.
     *
     * @param  array<string, UploadedFile|null>  $filesBySide
     * @return array{ok: bool, submissionId?: string, submissionVersion?: int, status?: string, ownStatus?: array<string, mixed>, errorCode?: string, httpStatus?: int}
     */
    public function submitVerification(
        string $userId,
        string $documentType,
        bool $consentAccepted,
        array $filesBySide,
    ): array {
        $docType = strtolower(trim($documentType));
        if (! in_array($docType, ['national_id', 'passport'], true)) {
            return ['ok' => false, 'errorCode' => 'VALIDATION_ERROR', 'httpStatus' => 422];
        }

        if (! $consentAccepted) {
            return ['ok' => false, 'errorCode' => 'CONSENT_REQUIRED', 'httpStatus' => 422];
        }

        $requiredSides = IdentityDocumentSecurity::REQUIRED_SIDES_BY_TYPE[$docType];
        $inspectedDocs = [];
        $sideHashes = [];

        foreach ($requiredSides as $side) {
            $file = $filesBySide[$side] ?? null;
            if (! $file instanceof UploadedFile || ! $file->isValid()) {
                return ['ok' => false, 'errorCode' => 'MISSING_REQUIRED_SIDES', 'httpStatus' => 422];
            }

            $rawBytes = file_get_contents($file->getRealPath());
            if (! is_string($rawBytes)) {
                return ['ok' => false, 'errorCode' => 'INVALID_FILE_TYPE', 'httpStatus' => 422];
            }

            $declaredMime = (string) ($file->getClientMimeType() ?: $file->getMimeType() ?: '');
            $origName = (string) $file->getClientOriginalName();

            $check = IdentityDocumentSecurity::inspectAndSanitizeIdentityImage(
                $rawBytes,
                $declaredMime,
                $origName,
                $side,
            );

            if (! ($check['ok'] ?? false)) {
                return [
                    'ok' => false,
                    'errorCode' => (string) ($check['code'] ?? 'INVALID_FILE_TYPE'),
                    'httpStatus' => 422,
                ];
            }

            $inspectedDocs[$side] = $check;
            $sideHashes[] = ['side' => $side, 'sha256' => (string) $check['sha256Hash']];
        }

        // Prevent identical front & back uploads before touching storage
        if (
            $docType === 'national_id'
            && isset($inspectedDocs['front'], $inspectedDocs['back'])
            && $inspectedDocs['front']['sha256Hash'] === $inspectedDocs['back']['sha256Hash']
        ) {
            return ['ok' => false, 'errorCode' => 'DUPLICATE_DOCUMENT_SIDES', 'httpStatus' => 422];
        }

        $contentHash = IdentityDocumentSecurity::computeSubmissionContentHash($docType, $sideHashes);
        $uploadedPaths = [];

        try {
            $result = ActorContext::runAs($userId, function (ConnectionInterface $conn) use (
                $userId,
                $docType,
                $contentHash,
                $inspectedDocs,
                &$uploadedPaths,
            ): array {
                $provider = $conn->table('provider_profiles')
                    ->where('user_id', $userId)
                    ->first(['id']);

                if ($provider === null) {
                    return ['ok' => false, 'errorCode' => 'PROVIDER_PROFILE_REQUIRED', 'httpStatus' => 422];
                }

                $documentsPayload = [];
                foreach ($inspectedDocs as $side => $doc) {
                    $ext = IdentityDocumentSecurity::MIME_TO_EXTENSION[(string) $doc['mimeType']] ?? 'jpg';
                    $relPath = ProviderStorageManager::buildOwnerScopedPath($userId, $ext, (string) $provider->id);

                    $this->storage->storeAndRecord(
                        $conn,
                        ProviderStorageManager::BUCKET_IDENTITY_DOCUMENTS,
                        $relPath,
                        (string) $doc['sanitizedBytes'],
                        (string) $doc['mimeType'],
                    );
                    $uploadedPaths[] = $relPath;

                    $documentsPayload[] = [
                        'document_side' => $side,
                        'storage_path' => $relPath,
                        'file_name' => (string) $doc['fileName'],
                        'mime_type' => (string) $doc['mimeType'],
                        'file_size_bytes' => (int) $doc['fileSizeBytes'],
                        'sha256_hash' => (string) $doc['sha256Hash'],
                        'image_width' => (int) $doc['width'],
                        'image_height' => (int) $doc['height'],
                        'metadata_stripped' => (bool) $doc['metadataStripped'],
                    ];
                }

                $raw = $conn->scalar(
                    'SELECT public.submit_provider_identity_verification(?, ?::jsonb, ?, ?)',
                    [
                        $docType,
                        json_encode($documentsPayload, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE),
                        $contentHash,
                        true,
                    ],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : null;
                if (! is_array($decoded) || ! isset($decoded['submission_id'])) {
                    return ['ok' => false, 'errorCode' => 'SUBMIT_FAILED', 'httpStatus' => 500];
                }

                return [
                    'ok' => true,
                    'submissionId' => (string) $decoded['submission_id'],
                    'submissionVersion' => (int) ($decoded['submission_version'] ?? 1),
                    'status' => (string) ($decoded['status'] ?? 'screening_pending'),
                ];
            });

            if (! $result['ok']) {
                $this->storage->rollbackUncommitted($userId, ProviderStorageManager::BUCKET_IDENTITY_DOCUMENTS, $uploadedPaths);

                return $result;
            }

            // Trigger best-effort local deterministic screening immediately (never fails submission)
            try {
                $this->runScreeningBatch('submit-inline', 1, includeRetentionPurge: false);
            } catch (\Throwable) {
                // Job remains queued for cron/worker pickup
            }

            $result['ownStatus'] = $this->getOwnStatus($userId);

            return $result;
        } catch (QueryException $e) {
            $this->storage->rollbackUncommitted($userId, ProviderStorageManager::BUCKET_IDENTITY_DOCUMENTS, $uploadedPaths);

            return $this->mapKycQueryException($e);
        } catch (\Throwable $e) {
            $this->storage->rollbackUncommitted($userId, ProviderStorageManager::BUCKET_IDENTITY_DOCUMENTS, $uploadedPaths);

            throw $e;
        }
    }

    /**
     * Lists admin KYC queue via `public.admin_list_identity_submissions` (`identity:review` required).
     *
     * @param  array<string, mixed>  $filters
     * @return array{ok: bool, data?: array<string, mixed>, errorCode?: string, httpStatus?: int}
     */
    public function listAdminSubmissions(string $adminId, array $filters = []): array
    {
        try {
            return ActorContext::runAs($adminId, function (ConnectionInterface $conn) use ($filters): array {
                $search = isset($filters['search']) && is_string($filters['search']) && trim($filters['search']) !== ''
                    ? trim($filters['search'])
                    : null;
                $status = isset($filters['status']) && is_string($filters['status']) && trim($filters['status']) !== ''
                    ? strtolower(trim($filters['status']))
                    : 'all';
                $reviewQueue = isset($filters['reviewQueue']) && is_string($filters['reviewQueue']) && trim($filters['reviewQueue']) !== ''
                    ? strtolower(trim($filters['reviewQueue']))
                    : 'all';
                $priority = isset($filters['priority']) && is_string($filters['priority']) && trim($filters['priority']) !== ''
                    ? strtolower(trim($filters['priority']))
                    : 'all';
                $assignedFilter = isset($filters['assignedFilter']) && is_string($filters['assignedFilter']) && trim($filters['assignedFilter']) !== ''
                    ? strtolower(trim($filters['assignedFilter']))
                    : 'all';
                $dateFrom = isset($filters['dateFrom']) && is_string($filters['dateFrom']) && trim($filters['dateFrom']) !== ''
                    ? trim($filters['dateFrom'])
                    : null;
                $dateTo = isset($filters['dateTo']) && is_string($filters['dateTo']) && trim($filters['dateTo']) !== ''
                    ? trim($filters['dateTo'])
                    : null;
                $limit = max(1, min(100, (int) ($filters['limit'] ?? 20)));
                $offset = max(0, (int) ($filters['offset'] ?? 0));

                $raw = $conn->scalar(
                    'SELECT public.admin_list_identity_submissions(?, ?, ?, ?, ?, ?::timestamptz, ?::timestamptz, ?, ?)',
                    [$search, $status, $reviewQueue, $priority, $assignedFilter, $dateFrom, $dateTo, $limit, $offset],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : null;
                if (! is_array($decoded)) {
                    return ['ok' => false, 'errorCode' => 'LOAD_FAILED', 'httpStatus' => 500];
                }

                return ['ok' => true, 'data' => $decoded];
            });
        } catch (QueryException $e) {
            return $this->mapKycQueryException($e);
        }
    }

    /**
     * Fetches admin KYC submission detail via `public.admin_get_identity_submission_detail`
     * (explicitly omits raw `storage_path`).
     *
     * @return array{ok: bool, detail?: array<string, mixed>, errorCode?: string, httpStatus?: int}
     */
    public function getAdminSubmissionDetail(string $adminId, string $submissionId): array
    {
        $normalizedId = strtolower(trim($submissionId));
        if (preg_match(self::UUID_REGEX, $normalizedId) !== 1) {
            return ['ok' => false, 'errorCode' => 'VALIDATION_ERROR', 'httpStatus' => 422];
        }

        try {
            return ActorContext::runAs($adminId, function (ConnectionInterface $conn) use ($normalizedId): array {
                $raw = $conn->scalar('SELECT public.admin_get_identity_submission_detail(?::uuid)', [$normalizedId]);
                $decoded = is_string($raw) ? json_decode($raw, true) : null;
                if (! is_array($decoded)) {
                    return ['ok' => false, 'errorCode' => 'NOT_FOUND', 'httpStatus' => 404];
                }

                return ['ok' => true, 'detail' => $decoded];
            });
        } catch (QueryException $e) {
            return $this->mapKycQueryException($e);
        }
    }

    /**
     * Assigns an identity submission to an authorized reviewer (`identity:review` required).
     *
     * @return array{ok: bool, result?: array<string, mixed>, errorCode?: string, httpStatus?: int}
     */
    public function assignAdminSubmission(string $adminId, string $submissionId, ?string $assigneeId = null): array
    {
        $normalizedSubId = strtolower(trim($submissionId));
        if (preg_match(self::UUID_REGEX, $normalizedSubId) !== 1) {
            return ['ok' => false, 'errorCode' => 'VALIDATION_ERROR', 'httpStatus' => 422];
        }

        $cleanAssignee = $assigneeId !== null && trim($assigneeId) !== '' ? strtolower(trim($assigneeId)) : null;
        if ($cleanAssignee !== null && preg_match(self::UUID_REGEX, $cleanAssignee) !== 1) {
            return ['ok' => false, 'errorCode' => 'VALIDATION_ERROR', 'httpStatus' => 422];
        }

        try {
            return ActorContext::runAs($adminId, function (ConnectionInterface $conn) use ($normalizedSubId, $cleanAssignee): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_assign_identity_submission(?::uuid, ?::uuid)',
                    [$normalizedSubId, $cleanAssignee],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : null;

                return ['ok' => true, 'result' => is_array($decoded) ? $decoded : []];
            });
        } catch (QueryException $e) {
            return $this->mapKycQueryException($e);
        }
    }

    /**
     * Records a human reviewer decision (`approved` | `rejected` | `resubmission_required`)
     * with row-level lock & optimistic concurrency check (`expectedVersion` -> `409 CONCURRENT_CONFLICT`).
     *
     * @return array{ok: bool, result?: array<string, mixed>, errorCode?: string, httpStatus?: int}
     */
    public function decideAdminSubmission(
        string $adminId,
        string $submissionId,
        string $decision,
        int $expectedVersion,
        ?string $rejectionReason = null,
        ?string $resubmissionInstructions = null,
        ?string $internalNotes = null,
    ): array {
        $normalizedSubId = strtolower(trim($submissionId));
        $cleanDecision = strtolower(trim($decision));
        if (
            preg_match(self::UUID_REGEX, $normalizedSubId) !== 1
            || ! in_array($cleanDecision, ['approved', 'rejected', 'resubmission_required'], true)
            || $expectedVersion < 1
        ) {
            return ['ok' => false, 'errorCode' => 'VALIDATION_ERROR', 'httpStatus' => 422];
        }

        $cleanRejection = $rejectionReason !== null && trim($rejectionReason) !== '' ? trim($rejectionReason) : null;
        $cleanResub = $resubmissionInstructions !== null && trim($resubmissionInstructions) !== '' ? trim($resubmissionInstructions) : null;
        $cleanNotes = $internalNotes !== null && trim($internalNotes) !== '' ? trim($internalNotes) : null;

        if ($cleanDecision === 'rejected' && ($cleanRejection === null || mb_strlen($cleanRejection, 'UTF-8') < 10)) {
            return ['ok' => false, 'errorCode' => 'VALIDATION_ERROR', 'httpStatus' => 422];
        }
        if ($cleanDecision === 'resubmission_required' && ($cleanResub === null || mb_strlen($cleanResub, 'UTF-8') < 10)) {
            return ['ok' => false, 'errorCode' => 'VALIDATION_ERROR', 'httpStatus' => 422];
        }

        try {
            $result = ActorContext::runAs($adminId, function (ConnectionInterface $conn) use (
                $normalizedSubId,
                $cleanDecision,
                $expectedVersion,
                $cleanRejection,
                $cleanResub,
                $cleanNotes,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_decide_identity_submission(?::uuid, ?, ?, ?, ?, ?)',
                    [
                        $normalizedSubId,
                        $cleanDecision,
                        $expectedVersion,
                        $cleanRejection,
                        $cleanResub,
                        $cleanNotes,
                    ],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : null;

                return ['ok' => true, 'result' => is_array($decoded) ? $decoded : []];
            });

            if ($result['ok']) {
                PublicCatalogService::invalidatePublicCatalogCaches();
            }

            return $result;
        } catch (QueryException $e) {
            return $this->mapKycQueryException($e);
        }
    }

    /**
     * Audited raw-byte KYC document preview (`T-KYC-05`, `T-SEC-17`).
     *
     * Calls `public.admin_record_identity_document_preview` FIRST so:
     * 1. Explicit `identity:review` permission is verified in Postgres
     * 2. Purged submissions return `410 DOCUMENTS_PURGED`
     * 3. Immutable `document_previewed` audit row is committed BEFORE reading private bytes
     *
     * @return array{ok: bool, bytes?: string, mimeType?: string, fileName?: string, errorCode?: string, httpStatus?: int}
     */
    public function recordAndReadDocumentPreview(string $adminId, string $submissionId, string $documentId): array
    {
        $subId = strtolower(trim($submissionId));
        $docId = strtolower(trim($documentId));
        if (preg_match(self::UUID_REGEX, $subId) !== 1 || preg_match(self::UUID_REGEX, $docId) !== 1) {
            return ['ok' => false, 'errorCode' => 'VALIDATION_ERROR', 'httpStatus' => 422];
        }

        try {
            $meta = ActorContext::runAs($adminId, function (ConnectionInterface $conn) use ($subId, $docId): ?array {
                $raw = $conn->scalar(
                    'SELECT public.admin_record_identity_document_preview(?::uuid, ?::uuid)',
                    [$subId, $docId],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : null;

                return is_array($decoded) ? $decoded : null;
            });
        } catch (QueryException $e) {
            return $this->mapKycQueryException($e);
        }

        if ($meta === null || ! isset($meta['storage_path']) || trim((string) $meta['storage_path']) === '') {
            return ['ok' => false, 'errorCode' => 'NOT_FOUND', 'httpStatus' => 404];
        }

        $bytes = $this->storage->readPrivateBytes(
            ProviderStorageManager::BUCKET_IDENTITY_DOCUMENTS,
            (string) $meta['storage_path'],
        );
        if ($bytes === null) {
            return ['ok' => false, 'errorCode' => 'DOCUMENT_UNAVAILABLE', 'httpStatus' => 404];
        }

        $mimeType = (string) ($meta['mime_type'] ?? 'application/octet-stream');
        $fileName = trim((string) ($meta['file_name'] ?? '')) ?: 'identity-document';

        return [
            'ok' => true,
            'bytes' => $bytes,
            'mimeType' => $mimeType,
            'fileName' => $fileName,
        ];
    }

    /**
     * Claims & processes queued KYC screening jobs on narrow `pgsql_auth` (`dalilak_auth`).
     *
     * Privacy & safety guarantees (`T-KYC-02`, `T-KYC-03`):
     * - Runs pure deterministic local screening by default (`local_only`, zero external transfer).
     * - Evaluates ALL 6 fail-closed gates via `IdentityDocumentSecurity::evaluateExternalIdentityAiGate`.
     * - External AI remains strictly blocked unless all 6 gates + daily limit/budget caps pass,
     *   and NEVER fabricates external AI success when disabled.
     *
     * @return array<string, mixed>
     */
    public function runScreeningBatch(
        string $workerId = 'laravel-worker',
        ?int $batchSize = null,
        bool $includeRetentionPurge = true,
    ): array {
        $cfg = (array) config('dalilak.identity_screening', []);
        $effectiveBatch = max(1, min(20, $batchSize ?? (int) ($cfg['batch_size'] ?? 5)));
        $authConn = DB::connection('pgsql_auth');

        $claimedRaw = $authConn->scalar(
            'SELECT public.claim_identity_screening_jobs(?, ?, ?)',
            [$workerId, $effectiveBatch, 180],
        );
        $claimed = is_string($claimedRaw) ? json_decode($claimedRaw, true) : [];
        if (! is_array($claimed)) {
            $claimed = [];
        }

        $processed = 0;
        $succeeded = 0;
        $failed = 0;
        $externalAiBlockReason = null;

        foreach ($claimed as $job) {
            if (! is_array($job) || ! isset($job['job_id'], $job['submission_id'])) {
                continue;
            }
            $processed++;
            $jobId = (string) $job['job_id'];
            $submissionId = (string) $job['submission_id'];

            try {
                $ctxRaw = $authConn->scalar(
                    'SELECT app_private.identity_worker_load_job_context(?::uuid)',
                    [$submissionId],
                );
                $ctx = is_string($ctxRaw) ? json_decode($ctxRaw, true) : null;
                if (! is_array($ctx) || ! is_array($ctx['submission'] ?? null)) {
                    $authConn->scalar(
                        'SELECT public.complete_identity_screening_job(?::uuid, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)',
                        [
                            $jobId,
                            'failed',
                            'local_only',
                            'technical_failure',
                            'normal',
                            IdentityDocumentSecurity::LOCAL_SCREENING_MODEL_ID,
                            IdentityDocumentSecurity::SCREENING_VERSION,
                            0,
                            'SUBMISSION_CONTEXT_MISSING',
                            'Submission context not found for screening job.',
                        ],
                    );
                    $failed++;

                    continue;
                }

                $sub = $ctx['submission'];
                $policy = is_array($ctx['policy'] ?? null) ? $ctx['policy'] : [];
                $policyExternalEnabled = array_key_exists('external_ai_enabled', $policy)
                    ? (bool) $policy['external_ai_enabled']
                    : null;

                // Fail-closed 6-gate external AI check (always local_only in R04 default config)
                $gate = IdentityDocumentSecurity::evaluateExternalIdentityAiGate($cfg, $policyExternalEnabled);
                if (! $gate['allowed']) {
                    $externalAiBlockReason = $gate['blockReason'];
                } else {
                    // Check daily call & USD budget caps even if all 6 gates were enabled
                    $usageRaw = $authConn->scalar('SELECT app_private.identity_worker_daily_external_usage()');
                    $usage = is_string($usageRaw) ? json_decode($usageRaw, true) : ['calls' => 0, 'spend_usd' => 0];
                    $dailyLimit = (int) ($cfg['daily_limit'] ?? 200);
                    $dailyBudget = (float) ($cfg['daily_budget_usd'] ?? 2.0);
                    if ((int) ($usage['calls'] ?? 0) >= $dailyLimit || (float) ($usage['spend_usd'] ?? 0) >= $dailyBudget) {
                        $externalAiBlockReason = 'DAILY_BUDGET_OR_LIMIT_REACHED';
                    }
                }

                // Build document metadata list for deterministic local screening
                $docsForScreening = [];
                foreach ((array) ($ctx['documents'] ?? []) as $d) {
                    if (! is_array($d)) {
                        continue;
                    }
                    $docsForScreening[] = [
                        'side' => (string) ($d['document_side'] ?? 'front'),
                        'width' => (int) ($d['image_width'] ?? 0),
                        'height' => (int) ($d['image_height'] ?? 0),
                        'fileSizeBytes' => (int) ($d['file_size_bytes'] ?? 0),
                        'sha256Hash' => (string) ($d['sha256_hash'] ?? ''),
                    ];
                }

                // Always execute local deterministic screening without external transfer
                $report = IdentityDocumentSecurity::runLocalIdentityScreening(
                    (string) ($sub['document_type'] ?? 'national_id'),
                    (string) ($ctx['provider_display_name'] ?? ''),
                    (string) ($ctx['account_full_name'] ?? ''),
                    $docsForScreening,
                );

                $authConn->scalar(
                    'SELECT public.complete_identity_screening_job(?::uuid, ?, ?, ?::jsonb, ?, ?, ?, ?, ?, NULL, NULL)',
                    [
                        $jobId,
                        'completed',
                        'local_only',
                        json_encode($report, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE),
                        (string) $report['reviewQueue'],
                        (string) $report['recommendedReviewPriority'],
                        (string) $report['modelIdentifier'],
                        (string) $report['screeningVersion'],
                        0,
                    ],
                );
                $succeeded++;
            } catch (\Throwable $e) {
                try {
                    $authConn->scalar(
                        'SELECT public.complete_identity_screening_job(?::uuid, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)',
                        [
                            $jobId,
                            'failed',
                            'local_only',
                            'technical_failure',
                            'normal',
                            IdentityDocumentSecurity::LOCAL_SCREENING_MODEL_ID,
                            IdentityDocumentSecurity::SCREENING_VERSION,
                            0,
                            'LOCAL_SCREENING_ERROR',
                            substr($e->getMessage(), 0, 240),
                        ],
                    );
                } catch (\Throwable) {
                    // swallow secondary failure
                }
                $failed++;
            }
        }

        $retention = $includeRetentionPurge
            ? $this->runRetentionPurge(25)
            : ['purgedSubmissions' => 0, 'purgedFiles' => 0];

        return [
            'claimed' => count($claimed),
            'processed' => $processed,
            'succeeded' => $succeeded,
            'failed' => $failed,
            'screeningMode' => 'local_only',
            'externalAiBlockReason' => $externalAiBlockReason,
            'retention' => $retention,
        ];
    }

    /**
     * Deletes expired private KYC images where `retention_delete_after <= now()` AND `legal_hold = false`,
     * marks `documents_purged_at`, and appends immutable `documents_purged` audit log (`T-KYC-04`).
     *
     * @return array{purgedSubmissions: int, purgedFiles: int}
     */
    public function runRetentionPurge(int $limit = 25): array
    {
        $authConn = DB::connection('pgsql_auth');
        $raw = $authConn->scalar(
            'SELECT app_private.identity_worker_list_retention_candidates(?)',
            [max(1, min(50, $limit))],
        );
        $candidates = is_string($raw) ? json_decode($raw, true) : [];
        if (! is_array($candidates)) {
            return ['purgedSubmissions' => 0, 'purgedFiles' => 0];
        }

        $purgedSubmissions = 0;
        $purgedFiles = 0;

        foreach ($candidates as $item) {
            if (! is_array($item) || ! isset($item['id'])) {
                continue;
            }
            $submissionId = (string) $item['id'];
            $paths = is_array($item['storage_paths'] ?? null) ? $item['storage_paths'] : [];
            $deletedPaths = [];

            foreach ($paths as $path) {
                if (! is_string($path) || trim($path) === '') {
                    continue;
                }
                if ($this->storage->deletePhysicalFileWithRetry(ProviderStorageManager::BUCKET_IDENTITY_DOCUMENTS, $path)) {
                    $deletedPaths[] = $path;
                }
            }

            // Pass deleted paths as PostgreSQL text[] using jsonb_array_elements_text
            $pathsJson = json_encode($deletedPaths, JSON_THROW_ON_ERROR);
            $marked = (bool) $authConn->scalar(
                'SELECT app_private.identity_worker_mark_submission_purged(?::uuid, ARRAY(SELECT jsonb_array_elements_text(?::jsonb)))',
                [$submissionId, $pathsJson],
            );

            if ($marked) {
                $purgedSubmissions++;
                $purgedFiles += count($deletedPaths);
            }
        }

        return [
            'purgedSubmissions' => $purgedSubmissions,
            'purgedFiles' => $purgedFiles,
        ];
    }

    /**
     * @return array{ok: false, errorCode: string, httpStatus: int}
     */
    private function mapKycQueryException(QueryException $e): array
    {
        $msg = $e->getMessage();
        $map = [
            'CONCURRENT_CONFLICT' => ['CONCURRENT_CONFLICT', 409],
            'DOCUMENTS_PURGED' => ['DOCUMENTS_PURGED', 410],
            'FORBIDDEN' => ['FORBIDDEN', 403],
            'UNAUTHORIZED' => ['UNAUTHORIZED', 401],
            'NOT_FOUND' => ['NOT_FOUND', 404],
            'RATE_LIMIT_EXCEEDED' => ['RATE_LIMIT_EXCEEDED', 429],
            'SUBMISSION_ALREADY_PENDING' => ['SUBMISSION_ALREADY_PENDING', 409],
            'ALREADY_APPROVED' => ['ALREADY_APPROVED', 409],
            'UNCHANGED_SUBMISSION' => ['UNCHANGED_SUBMISSION', 422],
            'CONSENT_REQUIRED' => ['CONSENT_REQUIRED', 422],
            'MISSING_REQUIRED_SIDES' => ['MISSING_REQUIRED_SIDES', 422],
            'DUPLICATE_DOCUMENT_SIDES' => ['DUPLICATE_DOCUMENT_SIDES', 422],
            'PROVIDER_PROFILE_REQUIRED' => ['PROVIDER_PROFILE_REQUIRED', 422],
            'VALIDATION_ERROR' => ['VALIDATION_ERROR', 422],
            'SELF_REVIEW_FORBIDDEN' => ['FORBIDDEN', 403],
        ];

        foreach ($map as $needle => [$code, $status]) {
            if (str_contains($msg, $needle)) {
                return ['ok' => false, 'errorCode' => $code, 'httpStatus' => $status];
            }
        }

        throw $e;
    }
}
