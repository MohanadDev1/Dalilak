<?php

namespace App\Http\Controllers;

use App\Services\TrustEngineService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * R07 User Trust Center, Violation Appeals & Capability Check Endpoints (`F-046`, `T-TRS-01..03`).
 */
final class TrustController
{
    public function __construct(
        private readonly TrustEngineService $trust,
    ) {}

    /**
     * GET /api/v1/trust/me
     */
    public function me(Request $request): JsonResponse
    {
        $actorId = (string) $request->user()?->getAuthIdentifier();
        $result = $this->trust->getMyTrustCenter($actorId);

        if (! $result['ok']) {
            return $this->errorResponse($request, (string) $result['errorCode'], (int) $result['status']);
        }

        return response()->json([
            'success' => true,
            'data' => [
                'trustCenter' => $result['trustCenter'],
            ],
            'meta' => [
                'requestId' => (string) ($request->attributes->get('request_id') ?? ''),
            ],
        ], 200)->header('Cache-Control', 'no-store, max-age=0');
    }

    /**
     * POST /api/v1/trust/violations/{id}/appeal
     */
    public function appealViolation(Request $request, string $id): JsonResponse
    {
        $actorId = (string) $request->user()?->getAuthIdentifier();
        $reason = (string) ($request->input('appealReason') ?? $request->input('appeal_reason') ?? '');

        $result = $this->trust->requestViolationAppeal($actorId, $id, $reason);
        if (! $result['ok']) {
            return $this->errorResponse($request, (string) $result['errorCode'], (int) $result['status']);
        }

        return response()->json([
            'success' => true,
            'data' => [
                'entryId' => $result['entryId'],
                'appealStatus' => $result['appealStatus'],
                'trustCenter' => $result['trustCenter'],
            ],
            'meta' => [
                'requestId' => (string) ($request->attributes->get('request_id') ?? ''),
            ],
        ], 200)->header('Cache-Control', 'no-store, max-age=0');
    }

    /**
     * GET /api/v1/trust/capability?capability=create_service_request
     */
    public function capability(Request $request): JsonResponse
    {
        $actorId = (string) $request->user()?->getAuthIdentifier();
        $cap = (string) $request->query('capability', '');
        $eval = $this->trust->evaluateActorCapability($actorId, $cap);

        if (($eval['reasonCode'] ?? null) === 'INVALID_CAPABILITY') {
            return $this->errorResponse($request, 'VALIDATION_ERROR', 422);
        }

        return response()->json([
            'success' => true,
            'data' => [
                'evaluation' => $eval,
            ],
            'meta' => [
                'requestId' => (string) ($request->attributes->get('request_id') ?? ''),
            ],
        ], 200)->header('Cache-Control', 'no-store, max-age=0');
    }

    private function errorResponse(Request $request, string $code, int $status): JsonResponse
    {
        $en = $request->getPreferredLanguage(['ar', 'en']) === 'en';
        $message = match ($code) {
            'UNAUTHORIZED' => $en ? 'Authentication is required.' : 'يجب تسجيل الدخول للمتابعة.',
            'FORBIDDEN' => $en ? 'This violation record is not eligible for appeal.' : 'سجل المخالفة غير مؤهل للاستئناف.',
            'APPEAL_WINDOW_EXPIRED' => $en ? 'The appeal window for this violation has closed.' : 'انتهت مهلة الاستئناف المتاحة لهذه المخالفة.',
            'APPEAL_ALREADY_SUBMITTED' => $en ? 'An appeal has already been submitted for this violation.' : 'تم تقديم طلب استئناف بالفعل لهذه المخالفة.',
            'VALIDATION_ERROR' => $en ? 'Please provide a clear appeal reason (15–2000 characters).' : 'يرجى تقديم سبب واضح للاستئناف (15 إلى 2000 حرف).',
            default => $en ? 'Unable to complete the trust request.' : 'تعذر إتمام طلب مركز الثقة.',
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
