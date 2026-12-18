<?php

namespace App\Services;

use App\Support\ActorContext;
use App\Support\IdentityDocumentSecurity;
use App\Support\PaymentGateCalculator;
use App\Support\ProviderStorageManager;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\URL;
use Throwable;

/**
 * R05 Request Financial Agreements, Private Local Transfer Receipts, Atomic Payment Gates,
 * Immutable Audit Trail, and 300s Signed Receipt Streaming (`F-034`, `T-PAY-02`, `T-CONC-02`, `T-SEC-18`).
 *
 * Security Invariants:
 * - Admins are STRICTLY READ-ONLY on payments (`payments:read`) and can NEVER approve/reject receipts.
 * - Direct `UPDATE` on `payment_receipts` is blocked by PostgreSQL privileges, RLS, and trigger;
 *   all reviews flow strictly through `public.review_payment_receipt_atomic`.
 * - Uploaded receipts ALWAYS start in `pending_review` and NEVER unlock payment gates until confirmed
 *   by the assigned provider.
 * - Duplicate pending receipts are blocked atomically via PostgreSQL advisory lock `063`.
 * - Raw `receipt_storage_path` is NEVER leaked in JSON responses.
 */
final class RequestPaymentService
{
    private const UUID_REGEX = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i';

    private const ELIGIBLE_PAYMENT_STATUSES = [
        'accepted' => true,
        'in_progress' => true,
        'delivered' => true,
        'revision_requested' => true,
        'completed' => true,
    ];

    private const UPLOADABLE_PAYMENT_STATUSES = [
        'accepted' => true,
        'in_progress' => true,
        'delivered' => true,
        'revision_requested' => true,
    ];

    private const ALLOWED_RECEIPT_MIMES = [
        'image/jpeg' => 'jpg',
        'image/png' => 'png',
        'image/webp' => 'webp',
        'application/pdf' => 'pdf',
    ];

    private const RECEIPT_SIGNED_URL_TTL_SECONDS = 300;

    public function __construct(
        private readonly ProviderStorageManager $storage,
    ) {}

    /**
     * Fetches full payment coordination state for a service request.
     * Accessible ONLY to the request's customer, assigned provider, or authorized read-only admin.
     *
     * @return array<string, mixed>
     */
    public function getCoordinationData(string $actorId, string $requestId): array
    {
        if (! $this->isUuid($requestId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        return ActorContext::runAs($actorId, function (ConnectionInterface $conn) use ($actorId, $requestId): array {
            $access = $this->resolveParticipantAccess($conn, $actorId, $requestId);
            if (! $access['found']) {
                return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
            }
            if (! $access['allowed']) {
                return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
            }

            $coordination = $this->buildCoordinationPayload($conn, $access);

            return [
                'ok' => true,
                'status' => 200,
                'coordination' => $coordination,
            ];
        });
    }

    /**
     * Assigned provider proposes versioned financial agreement terms via atomic PostgreSQL RPC.
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    public function proposeAgreement(string $actorId, string $requestId, array $input): array
    {
        if (! $this->isUuid($requestId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $paymentTiming = strtolower(trim((string) ($input['paymentTiming'] ?? $input['payment_timing'] ?? '')));
        if (! in_array($paymentTiming, ['upfront_full', 'partial_deposit', 'upon_completion', 'free_service'], true)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $agreedCurrency = strtoupper(trim((string) ($input['agreedCurrency'] ?? $input['agreed_currency'] ?? 'YER')));
        if (! in_array($agreedCurrency, PaymentGateCalculator::VALID_CURRENCIES, true)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $isFree = filter_var($input['isFree'] ?? $input['is_free'] ?? false, FILTER_VALIDATE_BOOLEAN);
        $rawAmount = $input['agreedAmount'] ?? $input['agreed_amount'] ?? null;
        $rawUpfront = $input['upfrontRequiredAmount'] ?? $input['upfront_required_amount'] ?? 0;
        $rawDuration = $input['executionDurationHours'] ?? $input['execution_duration_hours'] ?? null;
        $rawNote = $input['paymentTermsNote'] ?? $input['payment_terms_note'] ?? null;

        $note = is_string($rawNote) && trim($rawNote) !== '' ? trim($rawNote) : null;
        if ($note !== null && mb_strlen($note, 'UTF-8') > 600) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $durationHours = null;
        if ($rawDuration !== null && $rawDuration !== '') {
            if (! is_numeric($rawDuration) || (int) $rawDuration != (float) $rawDuration) {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'INVALID_EXECUTION_DURATION'];
            }
            $durationHours = (int) $rawDuration;
            if ($durationHours < 1 || $durationHours > 4320) {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'INVALID_EXECUTION_DURATION'];
            }
        }

        if ($paymentTiming === 'free_service') {
            if (! $isFree) {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'FREE_SERVICE_CONFIRMATION_REQUIRED'];
            }
            $amountStr = '0.00';
            $upfrontStr = '0.00';
        } else {
            if ($isFree) {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
            }
            $agreedMinor = PaymentGateCalculator::toMinorUnits(is_scalar($rawAmount) ? $rawAmount : null);
            if ($agreedMinor === null || $agreedMinor <= 0) {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'INVALID_AMOUNT'];
            }
            $amountStr = PaymentGateCalculator::toDecimalString($agreedMinor);

            if ($paymentTiming === 'upfront_full') {
                $upfrontStr = $amountStr;
            } elseif ($paymentTiming === 'upon_completion') {
                $upfrontStr = '0.00';
            } else {
                $upfrontMinor = PaymentGateCalculator::toMinorUnits(is_scalar($rawUpfront) ? $rawUpfront : null);
                if ($upfrontMinor === null || $upfrontMinor <= 0 || $upfrontMinor >= $agreedMinor) {
                    return ['ok' => false, 'status' => 422, 'errorCode' => 'INVALID_DEPOSIT'];
                }
                $upfrontStr = PaymentGateCalculator::toDecimalString($upfrontMinor);
            }
        }

        return ActorContext::runAs($actorId, function (ConnectionInterface $conn) use (
            $actorId,
            $requestId,
            $paymentTiming,
            $amountStr,
            $agreedCurrency,
            $upfrontStr,
            $note,
            $isFree,
            $durationHours,
        ): array {
            $access = $this->resolveParticipantAccess($conn, $actorId, $requestId);
            if (! $access['found']) {
                return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
            }
            if (! $access['isAssignedProvider']) {
                return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
            }

            try {
                $conn->scalar(
                    'SELECT public.propose_request_financial_agreement(?::uuid, ?, ?::numeric, ?, ?::numeric, ?, ?::boolean, ?::integer)',
                    [
                        $requestId,
                        $paymentTiming,
                        $amountStr,
                        $agreedCurrency,
                        $upfrontStr,
                        $note,
                        $isFree ? 'true' : 'false',
                        $durationHours,
                    ],
                );
            } catch (Throwable $e) {
                return $this->mapPaymentRpcException($e);
            }

            $refreshedAccess = $this->resolveParticipantAccess($conn, $actorId, $requestId);

            return [
                'ok' => true,
                'status' => 200,
                'coordination' => $this->buildCoordinationPayload($conn, $refreshedAccess),
            ];
        });
    }

    /**
     * Customer approves the exact versioned financial agreement proposal.
     * Stale `expectedVersion` is strictly rejected (`409 AGREEMENT_VERSION_MISMATCH`).
     *
     * @return array<string, mixed>
     */
    public function approveAgreement(string $actorId, string $requestId, mixed $expectedVersionRaw): array
    {
        if (! $this->isUuid($requestId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        if (! is_numeric($expectedVersionRaw) || (int) $expectedVersionRaw != (float) $expectedVersionRaw) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }
        $expectedVersion = (int) $expectedVersionRaw;
        if ($expectedVersion < 1) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        return ActorContext::runAs($actorId, function (ConnectionInterface $conn) use ($actorId, $requestId, $expectedVersion): array {
            $access = $this->resolveParticipantAccess($conn, $actorId, $requestId);
            if (! $access['found']) {
                return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
            }
            if (! $access['isCustomer']) {
                return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
            }

            try {
                $conn->scalar(
                    'SELECT public.approve_request_financial_agreement(?::uuid, ?::integer)',
                    [$requestId, $expectedVersion],
                );
            } catch (Throwable $e) {
                return $this->mapPaymentRpcException($e);
            }

            $refreshedAccess = $this->resolveParticipantAccess($conn, $actorId, $requestId);

            return [
                'ok' => true,
                'status' => 200,
                'coordination' => $this->buildCoordinationPayload($conn, $refreshedAccess),
            ];
        });
    }

    /**
     * Customer uploads a private local transfer receipt (`<= 5 MB`, PDF/JPG/PNG/WebP with magic-bytes check).
     * Enforces currency match, no overpayment, atomic duplicate-pending lock `063`, and orphan rollback on failure.
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    public function uploadReceipt(
        string $actorId,
        string $requestId,
        array $input,
        ?UploadedFile $file,
    ): array {
        if (! $this->isUuid($requestId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        if (! $file instanceof UploadedFile || ! $file->isValid()) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'FILE_REQUIRED'];
        }

        $rawBytes = @file_get_contents($file->getRealPath() ?: '');
        if (! is_string($rawBytes) || $rawBytes === '') {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'FILE_REQUIRED'];
        }
        if (strlen($rawBytes) > IdentityDocumentSecurity::MAX_FILE_BYTES) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'FILE_TOO_LARGE'];
        }

        $originalName = (string) $file->getClientOriginalName();
        if (IdentityDocumentSecurity::hasDangerousDoubleExtension($originalName)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'INVALID_FILE_TYPE'];
        }

        $detectedMime = IdentityDocumentSecurity::detectSupportingDocumentMimeFromMagicBytes($rawBytes);
        if ($detectedMime === null || ! isset(self::ALLOWED_RECEIPT_MIMES[$detectedMime])) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'INVALID_FILE_TYPE'];
        }

        $declaredMime = strtolower(trim((string) $file->getClientMimeType()));
        if (
            $declaredMime !== ''
            && $declaredMime !== 'application/octet-stream'
            && $declaredMime !== $detectedMime
            && ! ($declaredMime === 'image/jpg' && $detectedMime === 'image/jpeg')
        ) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'INVALID_FILE_TYPE'];
        }

        if (IdentityDocumentSecurity::containsDangerousPolyglotPayload($rawBytes)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'INVALID_FILE_TYPE'];
        }

        $finalBytes = $rawBytes;
        if ($detectedMime !== 'application/pdf') {
            $dims = IdentityDocumentSecurity::parseImageDimensions($rawBytes, $detectedMime);
            if (
                $dims === null
                || $dims['width'] > IdentityDocumentSecurity::MAX_IMAGE_DIMENSION
                || $dims['height'] > IdentityDocumentSecurity::MAX_IMAGE_DIMENSION
                || ($dims['width'] * $dims['height']) > IdentityDocumentSecurity::MAX_IMAGE_PIXELS
            ) {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'INVALID_FILE_TYPE'];
            }
            $stripped = IdentityDocumentSecurity::stripImageMetadata($rawBytes, $detectedMime);
            $finalBytes = $stripped['bytes'];
            if (IdentityDocumentSecurity::detectImageMimeFromMagicBytes($finalBytes) !== $detectedMime) {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'INVALID_FILE_TYPE'];
            }
        }

        $transferredMinor = PaymentGateCalculator::toMinorUnits(
            is_scalar($input['transferredAmount'] ?? $input['transferred_amount'] ?? null)
                ? ($input['transferredAmount'] ?? $input['transferred_amount'])
                : null,
        );
        if ($transferredMinor === null || $transferredMinor <= 0) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'INVALID_AMOUNT'];
        }

        $currencyCode = strtoupper(trim((string) ($input['currencyCode'] ?? $input['currency_code'] ?? 'YER')));
        if (! in_array($currencyCode, PaymentGateCalculator::VALID_CURRENCIES, true)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $channelName = trim((string) ($input['transferChannelName'] ?? $input['transfer_channel_name'] ?? ''));
        if (mb_strlen($channelName, 'UTF-8') < 2 || mb_strlen($channelName, 'UTF-8') > 160) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $senderName = trim((string) ($input['senderName'] ?? $input['sender_name'] ?? ''));
        if (mb_strlen($senderName, 'UTF-8') < 2 || mb_strlen($senderName, 'UTF-8') > 160) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $transferDate = trim((string) ($input['transferDate'] ?? $input['transfer_date'] ?? ''));
        if (! $this->isValidTransferDate($transferDate)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $rawRef = $input['transferReference'] ?? $input['transfer_reference'] ?? null;
        $transferReference = is_string($rawRef) && trim($rawRef) !== '' ? trim($rawRef) : null;
        if ($transferReference !== null && mb_strlen($transferReference, 'UTF-8') > 120) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $rawNote = $input['customerNote'] ?? $input['customer_note'] ?? null;
        $customerNote = is_string($rawNote) && trim($rawNote) !== '' ? trim($rawNote) : null;
        if ($customerNote !== null && mb_strlen($customerNote, 'UTF-8') > 500) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $rawMethodId = $input['paymentMethodId'] ?? $input['payment_method_id'] ?? null;
        $paymentMethodId = is_string($rawMethodId) && trim($rawMethodId) !== '' ? trim($rawMethodId) : null;
        if ($paymentMethodId !== null && ! $this->isUuid($paymentMethodId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'INVALID_PAYMENT_METHOD'];
        }

        // Pre-check before staging physical file (saves disk I/O for invalid/duplicate/overpay requests)
        $precheck = ActorContext::runAs($actorId, function (ConnectionInterface $conn) use (
            $actorId,
            $requestId,
            $currencyCode,
            $transferredMinor,
            $paymentMethodId,
        ): array {
            $access = $this->resolveParticipantAccess($conn, $actorId, $requestId);
            if (! $access['found']) {
                return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
            }
            if (! $access['isCustomer']) {
                return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
            }

            $req = $access['requestRow'];
            $status = $this->normalizeStatus((string) $req->status);
            if (! isset(self::UPLOADABLE_PAYMENT_STATUSES[$status])) {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'REQUEST_NOT_ELIGIBLE'];
            }

            if ((string) $req->agreement_status !== 'approved') {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'AGREEMENT_NOT_APPROVED'];
            }

            if ((bool) $req->agreement_is_free) {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'FREE_SERVICE_NO_RECEIPT'];
            }

            $agreedCurrency = strtoupper((string) ($req->agreed_currency ?? 'YER'));
            if ($currencyCode !== $agreedCurrency) {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'CURRENCY_MISMATCH'];
            }

            if ($paymentMethodId !== null) {
                $methodExists = (bool) $conn->scalar(
                    'SELECT EXISTS (SELECT 1 FROM public.provider_payment_methods WHERE id = ?::uuid AND provider_id = ?::uuid AND is_active = true)',
                    [$paymentMethodId, (string) $req->provider_id],
                );
                if (! $methodExists) {
                    return ['ok' => false, 'status' => 422, 'errorCode' => 'INVALID_PAYMENT_METHOD'];
                }
            }

            $existingRows = $conn->select(
                'SELECT id, status, transferred_amount, currency_code, agreement_version FROM public.payment_receipts WHERE request_id = ?::uuid',
                [$requestId],
            );

            $gateReceipts = [];
            foreach ($existingRows as $row) {
                if ((string) $row->status === 'pending_review') {
                    return [
                        'ok' => false,
                        'status' => 409,
                        'errorCode' => 'PENDING_RECEIPT_EXISTS',
                        'existingReceiptId' => (string) $row->id,
                    ];
                }
                $gateReceipts[] = [
                    'requestId' => $requestId,
                    'status' => (string) $row->status,
                    'transferredAmount' => (string) $row->transferred_amount,
                    'currencyCode' => (string) $row->currency_code,
                    'agreementVersion' => $row->agreement_version !== null ? (int) $row->agreement_version : null,
                ];
            }

            $gate = PaymentGateCalculator::evaluateRequestPaymentGate(
                $requestId,
                $req->agreed_amount,
                $agreedCurrency,
                (string) ($req->payment_timing ?? 'agreed_with_provider'),
                $req->upfront_required_amount ?? 0,
                (string) $req->agreement_status,
                (int) ($req->agreement_version ?? 0),
                (bool) $req->agreement_is_free,
                $gateReceipts,
            );

            $remainingMinor = $gate['remainingAmountMinor'];
            if ($remainingMinor !== null && $remainingMinor <= 0) {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'PAYMENT_ALREADY_SATISFIED'];
            }
            if ($remainingMinor !== null && $transferredMinor > $remainingMinor) {
                return [
                    'ok' => false,
                    'status' => 422,
                    'errorCode' => 'OVERPAYMENT_NOT_ALLOWED',
                    'details' => [
                        'remainingAmount' => $gate['remainingAmount'],
                        'agreedCurrency' => $agreedCurrency,
                    ],
                ];
            }

            return [
                'ok' => true,
                'providerId' => (string) $req->provider_id,
                'agreementVersion' => (int) ($req->agreement_version ?? 0),
                'agreedCurrency' => $agreedCurrency,
            ];
        });

        if (! $precheck['ok']) {
            return $precheck;
        }

        $ext = self::ALLOWED_RECEIPT_MIMES[$detectedMime];
        $storagePath = ProviderStorageManager::buildRequestReceiptPath($requestId, $actorId, $ext);
        $safeFileName = $this->sanitizeReceiptFileName($originalName, $ext);

        // Stage file into private bucket + `app_private.file_inventory`
        try {
            ActorContext::runAs($actorId, function (ConnectionInterface $conn) use ($storagePath, $finalBytes, $detectedMime): void {
                $this->storage->storeAndRecord(
                    $conn,
                    ProviderStorageManager::BUCKET_PAYMENT_RECEIPTS,
                    $storagePath,
                    $finalBytes,
                    $detectedMime,
                );
            });
        } catch (Throwable) {
            $this->storage->rollbackUncommitted($actorId, ProviderStorageManager::BUCKET_PAYMENT_RECEIPTS, [$storagePath]);

            return ['ok' => false, 'status' => 500, 'errorCode' => 'UPLOAD_FAILED'];
        }

        $amountDecimal = PaymentGateCalculator::toDecimalString($transferredMinor);

        // Atomic INSERT inside RLS context; PostgreSQL advisory lock 063 enforces single pending receipt under concurrency
        try {
            $insertResult = ActorContext::runAs($actorId, function (ConnectionInterface $conn) use (
                $actorId,
                $requestId,
                $precheck,
                $paymentMethodId,
                $amountDecimal,
                $transferredMinor,
                $currencyCode,
                $channelName,
                $transferReference,
                $transferDate,
                $senderName,
                $customerNote,
                $storagePath,
                $safeFileName,
                $detectedMime,
                $finalBytes,
            ): array {
                // Read parent request row under SELECT RLS (never `FOR UPDATE` on post-acceptance
                // rows since UPDATE RLS restricts direct updates to `pending`); concurrency is serialized
                // atomically by PostgreSQL advisory lock `063` inside `prevent_duplicate_pending_payment_receipt`!
                $lockedReq = $conn->selectOne(
                    'SELECT id, provider_id, status, agreed_amount, agreed_currency, payment_timing, upfront_required_amount, agreement_status, agreement_version, agreement_is_free
                     FROM public.service_requests
                     WHERE id = ?::uuid',
                    [$requestId],
                );

                if ($lockedReq === null) {
                    return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
                }

                $agreedCurrency = strtoupper((string) ($lockedReq->agreed_currency ?? 'YER'));
                if ($currencyCode !== $agreedCurrency) {
                    return ['ok' => false, 'status' => 422, 'errorCode' => 'CURRENCY_MISMATCH'];
                }

                $existingRows = $conn->select(
                    'SELECT id, status, transferred_amount, currency_code, agreement_version FROM public.payment_receipts WHERE request_id = ?::uuid',
                    [$requestId],
                );
                $gateReceipts = [];
                foreach ($existingRows as $row) {
                    $gateReceipts[] = [
                        'requestId' => $requestId,
                        'status' => (string) $row->status,
                        'transferredAmount' => (string) $row->transferred_amount,
                        'currencyCode' => (string) $row->currency_code,
                        'agreementVersion' => $row->agreement_version !== null ? (int) $row->agreement_version : null,
                    ];
                }

                $gate = PaymentGateCalculator::evaluateRequestPaymentGate(
                    $requestId,
                    $lockedReq->agreed_amount,
                    $agreedCurrency,
                    (string) ($lockedReq->payment_timing ?? 'agreed_with_provider'),
                    $lockedReq->upfront_required_amount ?? 0,
                    (string) $lockedReq->agreement_status,
                    (int) ($lockedReq->agreement_version ?? 0),
                    (bool) $lockedReq->agreement_is_free,
                    $gateReceipts,
                );

                $remainingMinor = $gate['remainingAmountMinor'];
                if ($remainingMinor !== null && $remainingMinor <= 0) {
                    return ['ok' => false, 'status' => 422, 'errorCode' => 'PAYMENT_ALREADY_SATISFIED'];
                }
                if ($remainingMinor !== null && $transferredMinor > $remainingMinor) {
                    return [
                        'ok' => false,
                        'status' => 422,
                        'errorCode' => 'OVERPAYMENT_NOT_ALLOWED',
                        'details' => [
                            'remainingAmount' => $gate['remainingAmount'],
                            'agreedCurrency' => $agreedCurrency,
                        ],
                    ];
                }

                $agreementVersion = (int) ($lockedReq->agreement_version ?? $precheck['agreementVersion']);

                $inserted = $conn->selectOne(
                    'INSERT INTO public.payment_receipts (
                        request_id, customer_id, provider_id, payment_method_id, uploaded_by,
                        agreement_version, transferred_amount, currency_code,
                        transfer_channel_name, transfer_reference, transfer_date,
                        sender_name, customer_note, receipt_storage_path,
                        receipt_file_name, receipt_mime_type, receipt_file_size,
                        status, customer_transfer_confirmed_at
                    ) VALUES (
                        ?::uuid, ?::uuid, ?::uuid, ?::uuid, ?::uuid,
                        ?, ?::numeric, ?,
                        ?, ?, ?::date,
                        ?, ?, ?,
                        ?, ?, ?,
                        \'pending_review\', timezone(\'utc\', now())
                    ) RETURNING id',
                    [
                        $requestId,
                        $actorId,
                        (string) $lockedReq->provider_id,
                        $paymentMethodId,
                        $actorId,
                        $agreementVersion > 0 ? $agreementVersion : null,
                        $amountDecimal,
                        $currencyCode,
                        $channelName,
                        $transferReference,
                        $transferDate,
                        $senderName,
                        $customerNote,
                        $storagePath,
                        $safeFileName,
                        $detectedMime,
                        strlen($finalBytes),
                    ],
                );

                $receiptId = (string) ($inserted->id ?? '');
                $refreshedAccess = $this->resolveParticipantAccess($conn, $actorId, $requestId);
                $coordination = $this->buildCoordinationPayload($conn, $refreshedAccess);

                $createdReceipt = null;
                foreach ($coordination['receipts'] as $item) {
                    if (($item['id'] ?? '') === $receiptId) {
                        $createdReceipt = $item;
                        break;
                    }
                }

                return [
                    'ok' => true,
                    'status' => 201,
                    'receipt' => $createdReceipt,
                    'coordination' => $coordination,
                ];
            });

            if (! $insertResult['ok']) {
                $this->storage->rollbackUncommitted($actorId, ProviderStorageManager::BUCKET_PAYMENT_RECEIPTS, [$storagePath]);
            }

            return $insertResult;
        } catch (Throwable $e) {
            $this->storage->rollbackUncommitted($actorId, ProviderStorageManager::BUCKET_PAYMENT_RECEIPTS, [$storagePath]);

            return $this->mapReceiptInsertException($e);
        }
    }

    /**
     * Assigned provider ONLY confirms or rejects a pending transfer receipt via `review_payment_receipt_atomic`.
     * Admins and customers are STRICTLY FORBIDDEN (`403`, `T-SEC-18`).
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    public function reviewReceipt(
        string $actorId,
        ?string $requestId,
        string $receiptId,
        array $input,
    ): array {
        if (($requestId !== null && ! $this->isUuid($requestId)) || ! $this->isUuid($receiptId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $decision = strtolower(trim((string) ($input['decision'] ?? '')));
        if (! in_array($decision, ['confirmed', 'rejected'], true)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $rawReason = $input['rejectionReason'] ?? $input['rejection_reason'] ?? null;
        $rejectionReason = is_string($rawReason) && trim($rawReason) !== '' ? trim($rawReason) : null;
        if ($decision === 'rejected') {
            if ($rejectionReason === null || mb_strlen($rejectionReason, 'UTF-8') < 3 || mb_strlen($rejectionReason, 'UTF-8') > 500) {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'REJECTION_REASON_REQUIRED'];
            }
        } else {
            $rejectionReason = null;
        }

        $rawNote = $input['providerReviewNote'] ?? $input['provider_review_note'] ?? null;
        $providerNote = is_string($rawNote) && trim($rawNote) !== '' ? trim($rawNote) : null;
        if ($providerNote !== null && mb_strlen($providerNote, 'UTF-8') > 500) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        return ActorContext::runAs($actorId, function (ConnectionInterface $conn) use (
            $actorId,
            $requestId,
            $receiptId,
            $decision,
            $rejectionReason,
            $providerNote,
        ): array {
            $receipt = $requestId !== null
                ? $conn->selectOne(
                    'SELECT id, request_id, customer_id, provider_id, status FROM public.payment_receipts WHERE id = ?::uuid AND request_id = ?::uuid',
                    [$receiptId, $requestId],
                )
                : $conn->selectOne(
                    'SELECT id, request_id, customer_id, provider_id, status FROM public.payment_receipts WHERE id = ?::uuid',
                    [$receiptId],
                );

            if ($receipt === null) {
                return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
            }

            $resolvedRequestId = (string) $receipt->request_id;

            $providerUserId = $conn->scalar(
                'SELECT user_id FROM public.provider_profiles WHERE id = ?::uuid',
                [(string) $receipt->provider_id],
            );

            // CRITICAL INVARIANT (`T-SEC-18`): Strictly assigned provider ONLY — admins can NEVER confirm/reject receipts!
            if (! is_string($providerUserId) || $providerUserId !== $actorId) {
                return ['ok' => false, 'status' => 403, 'errorCode' => 'ONLY_PROVIDER_CAN_REVIEW_RECEIPT'];
            }

            if ((string) $receipt->status !== 'pending_review') {
                return ['ok' => false, 'status' => 409, 'errorCode' => 'ALREADY_REVIEWED'];
            }

            try {
                $conn->scalar(
                    'SELECT public.review_payment_receipt_atomic(?::uuid, ?, ?, ?)',
                    [$receiptId, $decision, $rejectionReason, $providerNote],
                );
            } catch (Throwable $e) {
                return $this->mapPaymentRpcException($e);
            }

            $refreshedAccess = $this->resolveParticipantAccess($conn, $actorId, $resolvedRequestId);

            return [
                'ok' => true,
                'status' => 200,
                'coordination' => $this->buildCoordinationPayload($conn, $refreshedAccess),
            ];
        });
    }

    /**
     * Issues a short-lived (300s) HMAC-signed private receipt preview URL for verified
     * participants (customer / assigned provider) or authorized read-only admins (`payments:read`).
     *
     * @return array<string, mixed>
     */
    public function issueReceiptSignedUrl(string $actorId, ?string $requestId, string $receiptId): array
    {
        if (($requestId !== null && ! $this->isUuid($requestId)) || ! $this->isUuid($receiptId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        return ActorContext::runAs($actorId, function (ConnectionInterface $conn) use ($actorId, $requestId, $receiptId): array {
            $receipt = $requestId !== null
                ? $conn->selectOne(
                    'SELECT id, request_id, customer_id, provider_id, receipt_storage_path, receipt_mime_type, receipt_file_name
                     FROM public.payment_receipts
                     WHERE id = ?::uuid AND request_id = ?::uuid',
                    [$receiptId, $requestId],
                )
                : $conn->selectOne(
                    'SELECT id, request_id, customer_id, provider_id, receipt_storage_path, receipt_mime_type, receipt_file_name
                     FROM public.payment_receipts
                     WHERE id = ?::uuid',
                    [$receiptId],
                );

            if ($receipt === null) {
                return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
            }

            $authorized = $this->isAuthorizedToViewReceipt($conn, $actorId, $receipt);
            if (! $authorized) {
                return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
            }

            $expiresAt = now()->addSeconds(self::RECEIPT_SIGNED_URL_TTL_SECONDS);
            $signedUrl = URL::temporarySignedRoute(
                'storage.payment-receipts.show',
                $expiresAt,
                [
                    'receiptId' => (string) $receipt->id,
                    'actor' => $actorId,
                ],
            );

            return [
                'ok' => true,
                'status' => 200,
                'signedUrl' => $signedUrl,
                'expiresAt' => $expiresAt->utc()->toISOString(),
                'ttlSeconds' => self::RECEIPT_SIGNED_URL_TTL_SECONDS,
                'mimeType' => (string) $receipt->receipt_mime_type,
                'fileName' => (string) $receipt->receipt_file_name,
            ];
        });
    }

    /**
     * Re-verifies participant or `payments:read` admin access inside RLS and reads private receipt bytes.
     *
     * @return array{ok: bool, status?: int, bytes?: string, mimeType?: string, fileName?: string}
     */
    public function readSignedReceipt(string $actorId, string $receiptId): array
    {
        if (! $this->isUuid($actorId) || ! $this->isUuid($receiptId)) {
            return ['ok' => false, 'status' => 403];
        }

        return ActorContext::runAs($actorId, function (ConnectionInterface $conn) use ($actorId, $receiptId): array {
            $receipt = $conn->selectOne(
                'SELECT id, request_id, customer_id, provider_id, receipt_storage_path, receipt_mime_type, receipt_file_name
                 FROM public.payment_receipts
                 WHERE id = ?::uuid',
                [$receiptId],
            );

            if ($receipt === null) {
                return ['ok' => false, 'status' => 404];
            }

            if (! $this->isAuthorizedToViewReceipt($conn, $actorId, $receipt)) {
                return ['ok' => false, 'status' => 403];
            }

            $bytes = $this->storage->readPrivateBytes(
                ProviderStorageManager::BUCKET_PAYMENT_RECEIPTS,
                (string) $receipt->receipt_storage_path,
            );

            if ($bytes === null) {
                return ['ok' => false, 'status' => 404];
            }

            return [
                'ok' => true,
                'status' => 200,
                'bytes' => $bytes,
                'mimeType' => (string) $receipt->receipt_mime_type,
                'fileName' => (string) $receipt->receipt_file_name,
            ];
        });
    }

    /**
     * Builds coordination payload inside an active `ActorContext` transaction.
     * Also reusable by `ServiceRequestService::getRequestDetail` without extra round-trips.
     *
     * @return array<string, mixed>|null
     */
    public function buildCoordinationForOpenConnection(ConnectionInterface $conn, string $actorId, string $requestId): ?array
    {
        $access = $this->resolveParticipantAccess($conn, $actorId, $requestId);
        if (! $access['found'] || ! $access['allowed']) {
            return null;
        }

        return $this->buildCoordinationPayload($conn, $access);
    }

    /**
     * @return array<string, mixed>
     */
    private function resolveParticipantAccess(ConnectionInterface $conn, string $actorId, string $requestId): array
    {
        $row = $conn->selectOne(
            'SELECT
                id, customer_id, provider_id, service_id, status, delivery_type,
                agreed_amount, agreed_currency, payment_timing, payment_terms_note,
                upfront_required_amount, agreement_status, agreement_version,
                agreement_is_free, agreement_proposed_at, agreement_approved_at,
                agreed_execution_duration_hours
             FROM public.service_requests
             WHERE id = ?::uuid',
            [$requestId],
        );

        if ($row === null) {
            return [
                'found' => false,
                'allowed' => false,
                'isCustomer' => false,
                'isAssignedProvider' => false,
                'isStaff' => false,
                'requestRow' => null,
            ];
        }

        $isCustomer = (string) $row->customer_id === $actorId;
        $providerUserId = $conn->scalar(
            'SELECT user_id FROM public.provider_profiles WHERE id = ?::uuid',
            [(string) $row->provider_id],
        );
        $isAssignedProvider = is_string($providerUserId) && $providerUserId === $actorId;

        $isStaff = false;
        if (! $isCustomer && ! $isAssignedProvider) {
            $isStaff = (bool) $conn->scalar(
                'SELECT (public.can_read_admin_payments() OR public.can_read_admin_requests())',
            );
        }

        return [
            'found' => true,
            'allowed' => $isCustomer || $isAssignedProvider || $isStaff,
            'isCustomer' => $isCustomer,
            'isAssignedProvider' => $isAssignedProvider,
            'isStaff' => $isStaff,
            'requestRow' => $row,
        ];
    }

    private function isAuthorizedToViewReceipt(ConnectionInterface $conn, string $actorId, object $receipt): bool
    {
        if ((string) $receipt->customer_id === $actorId) {
            return true;
        }

        $providerUserId = $conn->scalar(
            'SELECT user_id FROM public.provider_profiles WHERE id = ?::uuid',
            [(string) $receipt->provider_id],
        );
        if (is_string($providerUserId) && $providerUserId === $actorId) {
            return true;
        }

        return (bool) $conn->scalar(
            'SELECT (public.can_read_admin_payments() OR public.has_admin_permission(\'payments:read\'))',
        );
    }

    /**
     * @param  array<string, mixed>  $access
     * @return array<string, mixed>
     */
    private function buildCoordinationPayload(ConnectionInterface $conn, array $access): array
    {
        $req = $access['requestRow'];
        $requestId = (string) $req->id;
        $normalizedStatus = $this->normalizeStatus((string) $req->status);
        $agreementStatus = in_array((string) ($req->agreement_status ?? 'not_set'), ['proposed', 'approved'], true)
            ? (string) $req->agreement_status
            : 'not_set';
        $agreementIsFree = (bool) ($req->agreement_is_free ?? false);

        $customerCanViewMethods = isset(self::ELIGIBLE_PAYMENT_STATUSES[$normalizedStatus])
            && ! $agreementIsFree
            && ($agreementStatus === 'approved' || ($agreementStatus === 'not_set' && $normalizedStatus !== 'accepted'));

        $canExposeMethods = $access['isAssignedProvider'] || $access['isStaff'] || $customerCanViewMethods;

        $methodRows = $canExposeMethods
            ? $conn->select(
                'SELECT id, provider_id, method_type, provider_name, beneficiary_name,
                        account_identifier, account_label, currency_code, instructions,
                        is_active, sort_order, created_at, updated_at
                 FROM public.provider_payment_methods
                 WHERE provider_id = ?::uuid
                   AND is_active = true
                 ORDER BY sort_order ASC, created_at ASC',
                [(string) $req->provider_id],
            )
            : [];

        // NOTE: Intentionally NEVER selects or returns `receipt_storage_path`!
        $receiptRows = $conn->select(
            'SELECT id, request_id, customer_id, provider_id, payment_method_id, uploaded_by,
                    agreement_version, transferred_amount, currency_code,
                    transfer_channel_name, transfer_reference, transfer_date,
                    sender_name, customer_note, customer_transfer_confirmed_at,
                    receipt_file_name, receipt_mime_type, receipt_file_size,
                    status, reviewed_by, reviewed_at, rejection_reason, provider_review_note,
                    created_at, updated_at
             FROM public.payment_receipts
             WHERE request_id = ?::uuid
             ORDER BY created_at DESC',
            [$requestId],
        );

        $auditRows = $conn->select(
            'SELECT id, receipt_id, request_id, actor_id, actor_role, action,
                    previous_status, new_status, reason, amount_snapshot, currency_snapshot, created_at
             FROM public.payment_receipt_audit_logs
             WHERE request_id = ?::uuid
             ORDER BY created_at ASC',
            [$requestId],
        );

        // Resolve human-readable display names for uploaders, reviewers, and audit actors
        $actorIds = [];
        foreach ($receiptRows as $r) {
            $actorIds[(string) $r->uploaded_by] = true;
            if ($r->reviewed_by !== null) {
                $actorIds[(string) $r->reviewed_by] = true;
            }
        }
        foreach ($auditRows as $a) {
            $actorIds[(string) $a->actor_id] = true;
        }

        $actorNames = $this->resolvePublicProfileNames($conn, array_keys($actorIds));

        $availableMethods = array_map(static fn (object $m): array => [
            'id' => (string) $m->id,
            'providerId' => (string) $m->provider_id,
            'methodType' => (string) $m->method_type,
            'providerName' => (string) $m->provider_name,
            'beneficiaryName' => (string) $m->beneficiary_name,
            'accountIdentifier' => (string) $m->account_identifier,
            'accountLabel' => $m->account_label !== null ? (string) $m->account_label : null,
            'currencyCode' => (string) $m->currency_code,
            'instructions' => $m->instructions !== null ? (string) $m->instructions : null,
            'isActive' => (bool) $m->is_active,
            'sortOrder' => (int) $m->sort_order,
            'createdAt' => (string) $m->created_at,
            'updatedAt' => (string) $m->updated_at,
        ], $methodRows);

        $receipts = [];
        $gateReceipts = [];
        $confirmedMinorByCurrency = [];
        $pendingCount = 0;
        $confirmedCount = 0;
        $rejectedCount = 0;

        foreach ($receiptRows as $r) {
            $status = (string) $r->status;
            $currency = (string) $r->currency_code;
            $amountMinor = PaymentGateCalculator::toMinorUnits((string) $r->transferred_amount) ?? 0;

            if ($status === 'pending_review') {
                $pendingCount++;
            } elseif ($status === 'confirmed') {
                $confirmedCount++;
                $confirmedMinorByCurrency[$currency] = ($confirmedMinorByCurrency[$currency] ?? 0) + $amountMinor;
            } elseif ($status === 'rejected') {
                $rejectedCount++;
            }

            $gateReceipts[] = [
                'requestId' => $requestId,
                'status' => $status,
                'transferredAmount' => (string) $r->transferred_amount,
                'currencyCode' => $currency,
                'agreementVersion' => $r->agreement_version !== null ? (int) $r->agreement_version : null,
            ];

            $receipts[] = [
                'id' => (string) $r->id,
                'requestId' => (string) $r->request_id,
                'customerId' => (string) $r->customer_id,
                'providerId' => (string) $r->provider_id,
                'paymentMethodId' => $r->payment_method_id !== null ? (string) $r->payment_method_id : null,
                'uploadedBy' => (string) $r->uploaded_by,
                'uploadedByName' => $actorNames[(string) $r->uploaded_by] ?? null,
                'transferredAmount' => PaymentGateCalculator::fromMinorUnits($amountMinor),
                'currencyCode' => $currency,
                'transferChannelName' => (string) $r->transfer_channel_name,
                'transferReference' => $r->transfer_reference !== null ? (string) $r->transfer_reference : null,
                'transferDate' => (string) $r->transfer_date,
                'senderName' => (string) $r->sender_name,
                'customerNote' => $r->customer_note !== null ? (string) $r->customer_note : null,
                'customerTransferConfirmedAt' => $r->customer_transfer_confirmed_at !== null
                    ? (string) $r->customer_transfer_confirmed_at
                    : null,
                'receiptFileName' => (string) $r->receipt_file_name,
                'receiptMimeType' => (string) $r->receipt_mime_type,
                'receiptFileSize' => (int) $r->receipt_file_size,
                'status' => $status,
                'reviewedBy' => $r->reviewed_by !== null ? (string) $r->reviewed_by : null,
                'reviewedByName' => $r->reviewed_by !== null ? ($actorNames[(string) $r->reviewed_by] ?? null) : null,
                'reviewedAt' => $r->reviewed_at !== null ? (string) $r->reviewed_at : null,
                'rejectionReason' => $r->rejection_reason !== null ? (string) $r->rejection_reason : null,
                'providerReviewNote' => $r->provider_review_note !== null ? (string) $r->provider_review_note : null,
                'createdAt' => (string) $r->created_at,
                'updatedAt' => (string) $r->updated_at,
            ];
        }

        $auditLogs = array_map(static function (object $a) use ($actorNames): array {
            $snapMinor = PaymentGateCalculator::toMinorUnits((string) $a->amount_snapshot) ?? 0;

            return [
                'id' => (string) $a->id,
                'receiptId' => (string) $a->receipt_id,
                'requestId' => (string) $a->request_id,
                'actorId' => (string) $a->actor_id,
                'actorName' => $actorNames[(string) $a->actor_id] ?? null,
                'actorRole' => (string) $a->actor_role,
                'action' => (string) $a->action,
                'previousStatus' => $a->previous_status !== null ? (string) $a->previous_status : null,
                'newStatus' => (string) $a->new_status,
                'reason' => $a->reason !== null ? (string) $a->reason : null,
                'amountSnapshot' => PaymentGateCalculator::fromMinorUnits($snapMinor),
                'currencySnapshot' => (string) $a->currency_snapshot,
                'createdAt' => (string) $a->created_at,
            ];
        }, $auditRows);

        $agreedCurrency = strtoupper((string) ($req->agreed_currency ?? 'YER'));
        $paymentTiming = (string) ($req->payment_timing ?? 'agreed_with_provider');
        $agreementVersion = (int) ($req->agreement_version ?? 0);

        $gateFull = PaymentGateCalculator::evaluateRequestPaymentGate(
            $requestId,
            $req->agreed_amount,
            $agreedCurrency,
            $paymentTiming,
            $req->upfront_required_amount ?? 0,
            $agreementStatus,
            $agreementVersion,
            $agreementIsFree,
            $gateReceipts,
        );
        unset($gateFull['remainingAmountMinor']);

        $confirmedTotalsByCurrency = [];
        foreach ($confirmedMinorByCurrency as $curr => $minor) {
            $confirmedTotalsByCurrency[$curr] = PaymentGateCalculator::fromMinorUnits($minor);
        }

        if ($confirmedCount > 0 && ($gateFull['remainingAmount'] === null || $gateFull['remainingAmount'] <= 0)) {
            $overallStatus = 'confirmed';
        } elseif ($pendingCount > 0) {
            $overallStatus = 'pending_review';
        } elseif ($confirmedCount > 0) {
            $overallStatus = 'confirmed';
        } elseif ($rejectedCount > 0) {
            $overallStatus = 'rejected';
        } else {
            $overallStatus = 'not_uploaded';
        }

        $waitingState = $this->deriveWaitingState(
            $agreementStatus,
            $agreementIsFree,
            $pendingCount,
            $rejectedCount,
            $gateFull,
        );

        $agreedMinor = PaymentGateCalculator::toMinorUnits($req->agreed_amount);
        $upfrontMinor = PaymentGateCalculator::toMinorUnits($req->upfront_required_amount ?? 0) ?? 0;

        return [
            'requestId' => $requestId,
            'overallPaymentStatus' => $overallStatus,
            'waitingState' => $waitingState,
            'terms' => [
                'agreedAmount' => $agreedMinor !== null ? PaymentGateCalculator::fromMinorUnits($agreedMinor) : null,
                'agreedCurrency' => $agreedCurrency,
                'paymentTiming' => $paymentTiming,
                'upfrontRequiredAmount' => PaymentGateCalculator::fromMinorUnits($upfrontMinor),
                'agreementStatus' => $agreementStatus,
                'agreementVersion' => $agreementVersion,
                'agreementIsFree' => $agreementIsFree,
                'agreementProposedAt' => $req->agreement_proposed_at !== null ? (string) $req->agreement_proposed_at : null,
                'agreementApprovedAt' => $req->agreement_approved_at !== null ? (string) $req->agreement_approved_at : null,
                'agreementLocked' => (bool) $gateFull['agreementLocked'],
                'executionDurationHours' => $req->agreed_execution_duration_hours !== null
                    ? (int) $req->agreed_execution_duration_hours
                    : null,
                'paymentTermsNote' => $req->payment_terms_note !== null ? (string) $req->payment_terms_note : null,
            ],
            'paymentGate' => $gateFull,
            'availableMethods' => $availableMethods,
            'receipts' => $receipts,
            'auditLogs' => $auditLogs,
            'confirmedTotalsByCurrency' => $confirmedTotalsByCurrency,
            'pendingReceiptsCount' => $pendingCount,
            'confirmedReceiptsCount' => $confirmedCount,
            'rejectedReceiptsCount' => $rejectedCount,
        ];
    }

    /**
     * @param  array<string, mixed>  $gate
     */
    private function deriveWaitingState(
        string $agreementStatus,
        bool $agreementIsFree,
        int $pendingCount,
        int $rejectedCount,
        array $gate,
    ): string {
        if ($agreementStatus === 'not_set') {
            return 'awaiting_agreement_proposal';
        }
        if ($agreementStatus === 'proposed') {
            return 'awaiting_customer_approval';
        }
        if ($agreementIsFree) {
            return 'free_service';
        }
        if ($pendingCount > 0) {
            return 'awaiting_provider_review';
        }
        if ((bool) ($gate['canCompleteOrder'] ?? false)) {
            return 'fully_settled';
        }
        if ((bool) ($gate['canStartExecution'] ?? false)) {
            return 'awaiting_final_settlement';
        }
        if ($rejectedCount > 0) {
            return 'receipt_rejected_resubmit';
        }

        return 'awaiting_customer_transfer';
    }

    /**
     * @param  array<int, string>  $userIds
     * @return array<string, ?string>
     */
    private function resolvePublicProfileNames(ConnectionInterface $conn, array $userIds): array
    {
        if ($userIds === []) {
            return [];
        }

        $placeholders = implode(', ', array_fill(0, count($userIds), '?::uuid'));
        $rows = $conn->select(
            "SELECT id, full_name FROM public.public_profiles WHERE id IN ({$placeholders})",
            $userIds,
        );

        $map = [];
        foreach ($rows as $row) {
            $map[(string) $row->id] = $row->full_name !== null ? (string) $row->full_name : null;
        }

        return $map;
    }

    /**
     * @return array<string, mixed>
     */
    private function mapPaymentRpcException(Throwable $e): array
    {
        $msg = $e->getMessage();

        if (str_contains($msg, 'UNAUTHORIZED')) {
            return ['ok' => false, 'status' => 401, 'errorCode' => 'UNAUTHORIZED'];
        }
        if (str_contains($msg, 'FORBIDDEN')) {
            return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
        }
        if (str_contains($msg, 'NOT_FOUND')) {
            return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
        }
        if (str_contains($msg, 'AGREEMENT_VERSION_MISMATCH')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'AGREEMENT_VERSION_MISMATCH'];
        }
        if (str_contains($msg, 'AGREEMENT_ALREADY_APPROVED')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'AGREEMENT_ALREADY_APPROVED'];
        }
        if (str_contains($msg, 'AGREEMENT_LOCKED_BY_CONFIRMED_RECEIPT')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'AGREEMENT_LOCKED'];
        }
        if (str_contains($msg, 'RECEIPT_ALREADY_REVIEWED')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'ALREADY_REVIEWED'];
        }
        if (str_contains($msg, 'REQUEST_TERMINAL')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'REQUEST_TERMINAL'];
        }
        if (str_contains($msg, 'REMOTE_PAYMENT_METHOD_REQUIRED')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'REMOTE_PAYMENT_METHOD_REQUIRED'];
        }
        if (str_contains($msg, 'FREE_SERVICE_CONFIRMATION_REQUIRED')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'FREE_SERVICE_CONFIRMATION_REQUIRED'];
        }
        if (str_contains($msg, 'INVALID_DEPOSIT')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'INVALID_DEPOSIT'];
        }
        if (str_contains($msg, 'INVALID_AMOUNT')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'INVALID_AMOUNT'];
        }
        if (str_contains($msg, 'INVALID_EXECUTION_DURATION')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'INVALID_EXECUTION_DURATION'];
        }
        if (str_contains($msg, 'AGREEMENT_NOT_PROPOSED')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'AGREEMENT_NOT_PROPOSED'];
        }
        if (str_contains($msg, 'REJECTION_REASON_REQUIRED')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'REJECTION_REASON_REQUIRED'];
        }
        if (str_contains($msg, 'INVALID_REQUEST_STATUS') || str_contains($msg, 'REQUEST_NOT_ELIGIBLE')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'REQUEST_NOT_ELIGIBLE'];
        }

        return ['ok' => false, 'status' => 422, 'errorCode' => 'SAVE_FAILED'];
    }

    /**
     * @return array<string, mixed>
     */
    private function mapReceiptInsertException(Throwable $e): array
    {
        $msg = $e->getMessage();

        if (preg_match('/DUPLICATE_PENDING_RECEIPT:([0-9a-f-]{36})/i', $msg, $m) === 1) {
            return [
                'ok' => false,
                'status' => 409,
                'errorCode' => 'PENDING_RECEIPT_EXISTS',
                'existingReceiptId' => $m[1],
            ];
        }
        if (str_contains($msg, 'DUPLICATE_PENDING_RECEIPT') || str_contains($msg, 'PENDING_RECEIPT_LIMIT_REACHED')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'PENDING_RECEIPT_EXISTS'];
        }
        if (str_contains($msg, 'PAYMENT_ALREADY_SATISFIED')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'PAYMENT_ALREADY_SATISFIED'];
        }
        if (str_contains($msg, 'idx_payment_receipts_unique_active_transfer_ref') || str_contains($msg, '23505')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'DUPLICATE_TRANSFER_REFERENCE'];
        }
        if (str_contains($msg, 'STAGED_RECEIPT_MISSING')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'STAGED_RECEIPT_MISSING'];
        }
        if (str_contains($msg, 'AGREEMENT_NOT_APPROVED')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'AGREEMENT_NOT_APPROVED'];
        }
        if (str_contains($msg, 'FREE_SERVICE_NO_RECEIPT')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'FREE_SERVICE_NO_RECEIPT'];
        }
        if (str_contains($msg, 'RECEIPT_LIMIT_REACHED')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'RECEIPT_LIMIT_REACHED'];
        }

        return ['ok' => false, 'status' => 422, 'errorCode' => 'SAVE_FAILED'];
    }

    private function normalizeStatus(string $status): string
    {
        return $status === 'declined' ? 'rejected' : $status;
    }

    private function isUuid(string $value): bool
    {
        return preg_match(self::UUID_REGEX, trim($value)) === 1;
    }

    private function isValidTransferDate(string $date): bool
    {
        if (preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $date, $m) !== 1) {
            return false;
        }
        $year = (int) $m[1];
        $month = (int) $m[2];
        $day = (int) $m[3];
        if (! checkdate($month, $day, $year)) {
            return false;
        }
        if ($year < 2020 || $year > 2100) {
            return false;
        }

        return true;
    }

    private function sanitizeReceiptFileName(string $rawName, string $ext): string
    {
        $base = preg_replace('/^.*[\\\\\/]/', '', $rawName) ?? '';
        $base = preg_replace('/[\x00-\x1F\x7F"\\\\\/]/', '_', $base) ?? '';
        $base = preg_replace('/[^\w.\-\p{Arabic}\s]/u', '_', $base) ?? '';
        $base = trim(mb_substr($base, 0, 140, 'UTF-8'));

        return $base !== '' ? $base : "receipt.{$ext}";
    }
}
