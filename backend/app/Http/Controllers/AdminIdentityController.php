<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Services\IdentityVerificationService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Administrative Identity Verification (KYC) Review & Audited Raw-Byte Preview (`F-032`).
 *
 * Every endpoint strictly requires explicit `identity:review` RBAC enforced in PostgreSQL
 * (`T-SEC-17`, `T-KYC-05`).
 */
final class AdminIdentityController
{
    public function __construct(
        private readonly IdentityVerificationService $identity,
    ) {}

    /**
     * GET /api/v1/admin/identity/submissions
     */
    public function index(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        $result = $this->identity->listAdminSubmissions($user->id, [
            'search' => $request->query('search'),
            'status' => $request->query('status', 'all'),
            'reviewQueue' => $request->query('reviewQueue', $request->query('review_queue', 'all')),
            'priority' => $request->query('priority', 'all'),
            'assignedFilter' => $request->query('assignedFilter', $request->query('assigned_filter', 'all')),
            'dateFrom' => $request->query('dateFrom'),
            'dateTo' => $request->query('dateTo'),
            'limit' => $request->query('limit', 20),
            'offset' => $request->query('offset', 0),
        ]);

        if (! $result['ok']) {
            return $this->error($request, (int) ($result['httpStatus'] ?? 403), (string) ($result['errorCode'] ?? 'FORBIDDEN'));
        }

        return $this->ok($request, $result['data'] ?? []);
    }

    /**
     * GET /api/v1/admin/identity/submissions/{submissionId}
     */
    public function show(Request $request, string $submissionId): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $result = $this->identity->getAdminSubmissionDetail($user->id, $submissionId);

        if (! $result['ok']) {
            return $this->error($request, (int) ($result['httpStatus'] ?? 403), (string) ($result['errorCode'] ?? 'FORBIDDEN'));
        }

        return $this->ok($request, ['submission' => $result['detail']]);
    }

    /**
     * POST /api/v1/admin/identity/submissions/{submissionId}/assign
     */
    public function assign(Request $request, string $submissionId): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $assigneeId = $request->input('assigneeId');
        $result = $this->identity->assignAdminSubmission(
            $user->id,
            $submissionId,
            is_string($assigneeId) ? $assigneeId : null,
        );

        if (! $result['ok']) {
            return $this->error($request, (int) ($result['httpStatus'] ?? 403), (string) ($result['errorCode'] ?? 'FORBIDDEN'));
        }

        return $this->ok($request, ['assignment' => $result['result']]);
    }

    /**
     * POST /api/v1/admin/identity/submissions/{submissionId}/decision
     */
    public function decide(Request $request, string $submissionId): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $decision = (string) $request->input('decision', '');
        $expectedVersion = (int) $request->input('expectedVersion', 0);

        $result = $this->identity->decideAdminSubmission(
            $user->id,
            $submissionId,
            $decision,
            $expectedVersion,
            is_string($request->input('rejectionReason')) ? $request->input('rejectionReason') : null,
            is_string($request->input('resubmissionInstructions')) ? $request->input('resubmissionInstructions') : null,
            is_string($request->input('internalNotes')) ? $request->input('internalNotes') : null,
        );

        if (! $result['ok']) {
            return $this->error($request, (int) ($result['httpStatus'] ?? 422), (string) ($result['errorCode'] ?? 'VALIDATION_ERROR'));
        }

        return $this->ok($request, ['decision' => $result['result']]);
    }

    /**
     * POST /api/v1/admin/identity/screening/run
     * Allows an authorized reviewer (`identity:review`) to trigger a bounded local screening batch.
     */
    public function runScreening(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        // Enforce explicit `identity:review` RBAC before triggering bounded worker batch
        $check = $this->identity->listAdminSubmissions($user->id, ['limit' => 1, 'offset' => 0]);
        if (! $check['ok']) {
            return $this->error($request, (int) ($check['httpStatus'] ?? 403), (string) ($check['errorCode'] ?? 'FORBIDDEN'));
        }

        $batchSize = max(1, min(10, (int) $request->input('batchSize', 5)));
        $summary = $this->identity->runScreeningBatch(
            'admin-'.substr($user->id, 0, 8),
            $batchSize,
            includeRetentionPurge: false,
        );

        return $this->ok($request, $summary);
    }

    /**
     * GET /api/v1/admin/identity/submissions/{submissionId}/documents/{documentId}
     *
     * Audited raw-byte stream (`T-KYC-05`, `T-SEC-17`):
     * - Records `document_previewed` audit BEFORE reading private bytes
     * - Returns `410 DOCUMENTS_PURGED` when retention purge has completed
     * - Strictly applies `Cache-Control: private, no-store, ...`, `CSP: default-src 'none'; sandbox`,
     *   `Cross-Origin-Resource-Policy: same-origin`, `X-Content-Type-Options: nosniff`
     */
    public function previewDocument(Request $request, string $submissionId, string $documentId): Response
    {
        /** @var User $user */
        $user = $request->user();
        $result = $this->identity->recordAndReadDocumentPreview($user->id, $submissionId, $documentId);

        if (! $result['ok']) {
            return $this->error($request, (int) ($result['httpStatus'] ?? 403), (string) ($result['errorCode'] ?? 'FORBIDDEN'));
        }

        $safeFileName = preg_replace('/[^a-zA-Z0-9._-]/', '_', (string) $result['fileName']) ?: 'document';

        return response((string) $result['bytes'], 200, [
            'Content-Type' => (string) $result['mimeType'],
            'Content-Length' => (string) strlen((string) $result['bytes']),
            'Content-Disposition' => 'inline; filename="'.$safeFileName.'"',
            'Cache-Control' => 'private, no-store, no-cache, must-revalidate, max-age=0',
            'Pragma' => 'no-cache',
            'Expires' => '0',
            'X-Content-Type-Options' => 'nosniff',
            'X-Frame-Options' => 'DENY',
            'Referrer-Policy' => 'no-referrer',
            'Cross-Origin-Resource-Policy' => 'same-origin',
            'Content-Security-Policy' => "default-src 'none'; sandbox",
        ]);
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function ok(Request $request, array $data): JsonResponse
    {
        return response()->json([
            'success' => true,
            'data' => $data,
            'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
        ])->header('Cache-Control', 'no-store, max-age=0');
    }

    private function error(Request $request, int $status, string $code): JsonResponse
    {
        $en = $request->getPreferredLanguage(['ar', 'en']) === 'en';
        $message = match ($code) {
            'FORBIDDEN' => $en ? 'Explicit identity:review permission is required.' : 'يلزم امتلاك صلاحية مراجعة الهوية (identity:review).',
            'CONCURRENT_CONFLICT' => $en ? 'This submission was already updated or decided by another reviewer.' : 'تم تحديث هذا الطلب أو اتخاذ قرار بشأنه من مراجع آخر.',
            'DOCUMENTS_PURGED' => $en ? 'Identity document images were purged under retention policy.' : 'تم إتلاف صور وثيقة الهوية وفق سياسة الاحتفاظ بالبيانات.',
            'NOT_FOUND' => $en ? 'Identity submission or document not found.' : 'طلب التحقق من الهوية أو الوثيقة غير موجود.',
            default => $en ? 'Invalid identity review request.' : 'طلب مراجعة الهوية غير صالح.',
        };

        return response()->json([
            'success' => false,
            'error' => ['code' => $code, 'message' => $message],
            'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
        ], $status)->header('Cache-Control', 'no-store, max-age=0');
    }
}
