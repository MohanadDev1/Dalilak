<?php

namespace App\Http\Controllers;

use App\Services\SafetyReportService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * R07 Confidential General Safety Reports Controller (`F-045`, `T-SAF-01`).
 */
final class SafetyReportController
{
    public function __construct(
        private readonly SafetyReportService $reports,
    ) {}

    /**
     * POST /api/v1/safety-reports
     */
    public function store(Request $request): JsonResponse
    {
        $actorId = (string) $request->user()?->getAuthIdentifier();
        $targetType = (string) ($request->input('targetType') ?? $request->input('target_type') ?? '');
        $rawTargetId = $request->input('targetId') ?? $request->input('target_id');
        $targetId = is_string($rawTargetId) ? $rawTargetId : null;
        $category = (string) ($request->input('category') ?? '');
        $description = (string) ($request->input('description') ?? '');

        $result = $this->reports->submitReport($actorId, $targetType, $targetId, $category, $description);
        if (! $result['ok']) {
            return $this->errorResponse($request, (string) $result['errorCode'], (int) $result['status']);
        }

        return response()->json([
            'success' => true,
            'data' => [
                'reportId' => $result['reportId'],
                'caseNumber' => $result['caseNumber'],
                'status' => $result['reportStatus'],
            ],
            'meta' => [
                'requestId' => (string) ($request->attributes->get('request_id') ?? ''),
            ],
        ], 201)->header('Cache-Control', 'no-store, max-age=0');
    }

    private function errorResponse(Request $request, string $code, int $status): JsonResponse
    {
        $en = $request->getPreferredLanguage(['ar', 'en']) === 'en';
        $message = match ($code) {
            'UNAUTHORIZED' => $en ? 'Authentication is required.' : 'يجب تسجيل الدخول للمتابعة.',
            'SELF_REPORT_FORBIDDEN' => $en ? 'You cannot submit a safety report against your own account or listing.' : 'لا يمكنك تقديم بلاغ أمان ضد حسابك أو خدمتك.',
            'DUPLICATE_OPEN_REPORT' => $en ? 'You already have an open safety report for this target.' : 'لديك بالفعل بلاغ أمان مفتوح لنفس الجهة.',
            'RATE_LIMIT_EXCEEDED' => $en ? 'You have reached the 24-hour safety report submission limit.' : 'بلغت الحد اليومي المسموح لتقديم بلاغات الأمان.',
            'NOT_FOUND' => $en ? 'Reported target was not found.' : 'لم يتم العثور على الجهة المبلّغ عنها.',
            'VALIDATION_ERROR' => $en ? 'Please provide a valid report category and clear description (15–2000 characters).' : 'يرجى تحديد فئة البلاغ وتقديم وصف واضح (15 إلى 2000 حرف).',
            default => $en ? 'Could not submit the safety report.' : 'تعذر إرسال بلاغ الأمان.',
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
