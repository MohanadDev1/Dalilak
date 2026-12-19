<?php

namespace App\Http\Controllers;

use App\Services\RequestDisputeService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\UploadedFile;

/**
 * R07 Order Dispute Endpoints (`F-044`, `T-DSP-01`, `T-DSP-02`, `T-SEC-22`).
 */
final class RequestDisputeController
{
    public function __construct(
        private readonly RequestDisputeService $disputes,
    ) {}

    /**
     * GET /api/v1/requests/{id}/disputes
     */
    public function index(Request $request, string $id): JsonResponse
    {
        $actorId = (string) $request->user()?->getAuthIdentifier();
        $result = $this->disputes->getRequestDisputes($actorId, $id);

        if (! $result['ok']) {
            return $this->errorResponse($request, (string) $result['errorCode'], (int) $result['status']);
        }

        return $this->okResponse($request, ['disputesData' => $result['disputesData']]);
    }

    /**
     * POST /api/v1/requests/{id}/disputes
     */
    public function store(Request $request, string $id): JsonResponse
    {
        $actorId = (string) $request->user()?->getAuthIdentifier();
        $reasonCategory = (string) ($request->input('reasonCategory') ?? $request->input('reason_category') ?? '');
        $summary = (string) ($request->input('summary') ?? '');

        $result = $this->disputes->openDispute($actorId, $id, $reasonCategory, $summary);
        if (! $result['ok']) {
            return $this->errorResponse($request, (string) $result['errorCode'], (int) $result['status']);
        }

        return $this->okResponse($request, [
            'disputeId' => $result['disputeId'],
            'caseNumber' => $result['caseNumber'],
            'disputesData' => $result['disputesData'],
        ], 201);
    }

    /**
     * POST /api/v1/disputes/{id}/responses
     */
    public function respond(Request $request, string $id): JsonResponse
    {
        $actorId = (string) $request->user()?->getAuthIdentifier();
        $message = (string) ($request->input('message') ?? '');

        $result = $this->disputes->submitResponse($actorId, $id, $message);
        if (! $result['ok']) {
            return $this->errorResponse($request, (string) $result['errorCode'], (int) $result['status']);
        }

        return $this->okResponse($request, [
            'entryId' => $result['entryId'],
            'disputeId' => $result['disputeId'],
            'disputesData' => $result['disputesData'],
        ], 201);
    }

    /**
     * POST /api/v1/disputes/{id}/evidence
     */
    public function uploadEvidence(Request $request, string $id): JsonResponse
    {
        $actorId = (string) $request->user()?->getAuthIdentifier();
        $file = $request->file('file');
        if (! $file instanceof UploadedFile) {
            return $this->errorResponse($request, 'EVIDENCE_INVALID', 422);
        }

        $description = $request->input('description');
        $result = $this->disputes->uploadEvidence(
            $actorId,
            $id,
            $file,
            is_string($description) ? $description : null,
        );
        if (! $result['ok']) {
            return $this->errorResponse($request, (string) $result['errorCode'], (int) $result['status']);
        }

        return $this->okResponse($request, [
            'evidenceId' => $result['evidenceId'],
            'disputeId' => $result['disputeId'],
            'sha256' => $result['sha256'],
            'fileSize' => $result['fileSize'],
            'disputesData' => $result['disputesData'],
        ], 201);
    }

    /**
     * GET /api/v1/disputes/{id}/evidence/{evidenceId}/download-url
     */
    public function evidenceDownloadUrl(Request $request, string $id, string $evidenceId): JsonResponse
    {
        $actorId = (string) $request->user()?->getAuthIdentifier();
        $result = $this->disputes->issueEvidenceDownloadUrl($actorId, $id, $evidenceId);

        if (! $result['ok']) {
            return $this->errorResponse($request, (string) $result['errorCode'], (int) $result['status']);
        }

        return $this->okResponse($request, [
            'signedUrl' => $result['signedUrl'],
            'fileName' => $result['fileName'],
            'mimeType' => $result['mimeType'],
            'expiresInSeconds' => $result['expiresInSeconds'],
        ]);
    }

    /**
     * GET /api/v1/disputes/evidence/{evidenceId}/download-url (BFF ID-direct alias)
     */
    public function evidenceDownloadUrlById(Request $request, string $evidenceId): JsonResponse
    {
        $actorId = (string) $request->user()?->getAuthIdentifier();
        $result = $this->disputes->issueEvidenceDownloadUrl($actorId, null, $evidenceId);

        if (! $result['ok']) {
            return $this->errorResponse($request, (string) $result['errorCode'], (int) $result['status']);
        }

        return $this->okResponse($request, [
            'signedUrl' => $result['signedUrl'],
            'fileName' => $result['fileName'],
            'mimeType' => $result['mimeType'],
            'expiresInSeconds' => $result['expiresInSeconds'],
        ]);
    }

    /**
     * POST /api/v1/disputes/{id}/appeal
     */
    public function appeal(Request $request, string $id): JsonResponse
    {
        $actorId = (string) $request->user()?->getAuthIdentifier();
        $reason = (string) ($request->input('appealReason') ?? $request->input('appeal_reason') ?? '');

        $result = $this->disputes->requestAppeal($actorId, $id, $reason);
        if (! $result['ok']) {
            return $this->errorResponse($request, (string) $result['errorCode'], (int) $result['status']);
        }

        return $this->okResponse($request, [
            'disputeId' => $result['disputeId'],
            'appealStatus' => $result['appealStatus'],
            'disputesData' => $result['disputesData'],
        ]);
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function okResponse(Request $request, array $data, int $status = 200): JsonResponse
    {
        return response()->json([
            'success' => true,
            'data' => $data,
            'meta' => [
                'requestId' => (string) ($request->attributes->get('request_id') ?? ''),
            ],
        ], $status)->header('Cache-Control', 'no-store, max-age=0');
    }

    private function errorResponse(Request $request, string $code, int $status): JsonResponse
    {
        $en = $request->getPreferredLanguage(['ar', 'en']) === 'en';
        $message = match ($code) {
            'UNAUTHORIZED' => $en ? 'Authentication is required.' : 'يجب تسجيل الدخول للمتابعة.',
            'FORBIDDEN' => $en ? 'You are not authorized to access this dispute case.' : 'غير مصرح لك بالوصول إلى ملف النزاع هذا.',
            'NOT_FOUND' => $en ? 'Dispute case or request was not found.' : 'لم يتم العثور على ملف النزاع أو الطلب.',
            'DISPUTE_ALREADY_OPEN' => $en ? 'An active dispute already exists for this order.' : 'يوجد ملف نزاع نشط بالفعل لهذا الطلب.',
            'REQUEST_NOT_ELIGIBLE' => $en ? 'This order is not currently eligible for opening a dispute.' : 'هذا الطلب غير مؤهل حالياً لفتح ملف نزاع.',
            'DISPUTE_NOT_OPEN' => $en ? 'This dispute is closed and can no longer accept responses or evidence.' : 'هذا النزاع مغلق ولا يقبل ردوداً أو أدلة إضافية.',
            'EVIDENCE_INVALID', 'FILE_TOO_LARGE' => $en ? 'Evidence file failed security or size validation (max 10 MB).' : 'ملف الدليل لم يجتز فحص الأمان أو الحجم المسموح (الحد الأقصى 10 ميجابايت).',
            'EVIDENCE_LIMIT_REACHED' => $en ? 'Maximum evidence attachments reached for this dispute case.' : 'تم الوصول إلى الحد الأقصى لملفات الأدلة في هذا النزاع.',
            'APPEAL_WINDOW_EXPIRED' => $en ? 'The post-resolution appeal window has expired.' : 'انتهت المهلة المتاحة لتقديم الاستئناف على القرار.',
            'APPEAL_ALREADY_SUBMITTED' => $en ? 'An appeal has already been submitted for this dispute.' : 'تم تقديم طلب استئناف بالفعل لهذا النزاع.',
            'APPEAL_NOT_ELIGIBLE' => $en ? 'Only resolved dispute decisions can be appealed.' : 'يمكن الاستئناف فقط على القرارات الإدارية المغلقة.',
            default => $en ? 'Could not complete the dispute action.' : 'تعذر إتمام إجراء النزاع.',
        };

        return response()->json([
            'success' => false,
            'error' => [
                'code' => $code,
                'message' => $message,
            ],
            'meta' => [
                'requestId' => (string) ($request->attributes->get('request_id') ?? ''),
            ],
        ], $status)->header('Cache-Control', 'no-store, max-age=0');
    }
}
