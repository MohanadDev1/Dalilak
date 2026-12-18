<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Services\IdentityVerificationService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class IdentityVerificationController
{
    public function __construct(
        private readonly IdentityVerificationService $identity,
    ) {}

    /**
     * GET /api/v1/provider/identity
     */
    public function status(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        return $this->ok($request, [
            'ownIdentityStatus' => $this->identity->getOwnStatus($user->id),
        ]);
    }

    /**
     * POST /api/v1/provider/identity
     * Multipart upload for synthetic/real identity verification documents (`F-030`).
     */
    public function submit(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        $documentType = strtolower(trim((string) $request->input('documentType', '')));
        $consentAccepted = filter_var($request->input('consentAccepted', false), FILTER_VALIDATE_BOOLEAN);

        $filesBySide = [
            'front' => $request->file('front'),
            'back' => $request->file('back'),
            'passport_photo_page' => $request->file('passport_photo_page') ?? $request->file('passportPhotoPage'),
        ];

        $result = $this->identity->submitVerification(
            $user->id,
            $documentType,
            $consentAccepted,
            $filesBySide,
        );

        if (! $result['ok']) {
            $code = (string) ($result['errorCode'] ?? 'VALIDATION_ERROR');

            return $this->error(
                $request,
                (int) ($result['httpStatus'] ?? 422),
                $code,
                $this->messageForCode($request, $code),
            );
        }

        return $this->ok($request, [
            'submissionId' => $result['submissionId'],
            'submissionVersion' => $result['submissionVersion'],
            'status' => $result['status'],
            'ownIdentityStatus' => $result['ownStatus'] ?? null,
        ], 201);
    }

    /**
     * POST /api/v1/internal/identity/screening/process
     * Internal cron endpoint secured by constant-time `CRON_SECRET` Bearer verification.
     */
    public function processScreeningCron(Request $request): JsonResponse
    {
        $configuredSecret = trim((string) config('dalilak.cron_secret', ''));
        if (strlen($configuredSecret) < 16 || str_contains(strtolower($configuredSecret), 'placeholder')) {
            return $this->error($request, 503, 'CRON_NOT_CONFIGURED', 'Cron secret is not configured.');
        }

        $authHeader = trim((string) $request->header('Authorization', ''));
        if (! str_starts_with($authHeader, 'Bearer ')) {
            return $this->error($request, 401, 'UNAUTHORIZED', 'Valid Bearer cron secret required.');
        }

        $supplied = trim(substr($authHeader, 7));
        if ($supplied === '' || ! hash_equals($configuredSecret, $supplied)) {
            return $this->error($request, 401, 'UNAUTHORIZED', 'Invalid cron authorization token.');
        }

        $batchSize = $request->input('batchSize');
        $includePurge = $request->exists('includeRetentionPurge')
            ? filter_var($request->input('includeRetentionPurge'), FILTER_VALIDATE_BOOLEAN)
            : true;

        $summary = $this->identity->runScreeningBatch(
            'cron-http',
            is_numeric($batchSize) ? (int) $batchSize : null,
            $includePurge,
        );

        return $this->ok($request, $summary);
    }

    private function messageForCode(Request $request, string $code): string
    {
        $en = $request->getPreferredLanguage(['ar', 'en']) === 'en';

        return match ($code) {
            'CONSENT_REQUIRED' => $en ? 'Privacy notice consent is required before submitting identity documents.' : 'يلزم الموافقة على إشعار الخصوصية قبل رفع وثائق الهوية.',
            'MISSING_REQUIRED_SIDES' => $en ? 'Please upload all required sides of the selected identity document.' : 'يرجى رفع جميع الجهات المطلوبة لوثيقة الهوية المختارة.',
            'DUPLICATE_DOCUMENT_SIDES' => $en ? 'Front and back identity images cannot be identical.' : 'لا يمكن رفع نفس الصورة للوجهين الأمامي والخلفي.',
            'FILE_TOO_SMALL' => $en ? 'Image file is empty or too small to be legible.' : 'حجم الصورة صغير جداً أو غير واضح.',
            'FILE_TOO_LARGE' => $en ? 'Identity image exceeds the 5 MB size limit.' : 'يتجاوز حجم صورة الوثيقة الحد الأقصى البالغ 5 ميجابايت.',
            'INVALID_FILE_TYPE' => $en ? 'Only JPG, PNG, and WebP identity images are supported.' : 'يُسمح فقط بصور الهوية بصيغة JPG أو PNG أو WebP.',
            'MALICIOUS_FILE_DETECTED' => $en ? 'Uploaded image failed binary integrity and safety validation.' : 'فشل التحقق الأمني من سلامة الملف المرفوع.',
            'SUBMISSION_ALREADY_PENDING' => $en ? 'An identity verification submission is already under review.' : 'يوجد طلب تحقق من الهوية قيد المراجعة حاليًا.',
            'ALREADY_APPROVED' => $en ? 'Your provider identity is already verified.' : 'هويتك موثّقة بالفعل.',
            'UNCHANGED_SUBMISSION' => $en ? 'Please upload new or clearer identity documents before resubmitting.' : 'يرجى رفع صور جديدة أو أوضح قبل إعادة الإرسال.',
            'RATE_LIMIT_EXCEEDED' => $en ? 'Too many identity submissions within 24 hours.' : 'تم تجاوز الحد المسموح لطلبات التحقق من الهوية خلال 24 ساعة.',
            'PROVIDER_PROFILE_REQUIRED' => $en ? 'Create your provider profile before submitting identity verification.' : 'يرجى إنشاء ملف مقدم الخدمة قبل إرسال طلب التحقق من الهوية.',
            default => $en ? 'Could not submit identity verification.' : 'تعذر إرسال طلب التحقق من الهوية.',
        };
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function ok(Request $request, array $data, int $status = 200): JsonResponse
    {
        return response()->json([
            'success' => true,
            'data' => $data,
            'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
        ], $status)->header('Cache-Control', 'no-store, max-age=0');
    }

    private function error(Request $request, int $status, string $code, string $message): JsonResponse
    {
        return response()->json([
            'success' => false,
            'error' => ['code' => $code, 'message' => $message],
            'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
        ], $status)->header('Cache-Control', 'no-store, max-age=0');
    }
}
