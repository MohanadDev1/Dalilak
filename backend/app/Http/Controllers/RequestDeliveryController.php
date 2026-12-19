<?php

namespace App\Http\Controllers;

use App\Services\RequestDeliveryService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\UploadedFile;

final class RequestDeliveryController
{
    public function __construct(
        private readonly RequestDeliveryService $deliveries,
    ) {}

    /**
     * GET /api/v1/requests/{id}/deliveries
     */
    public function index(Request $request, string $id): JsonResponse
    {
        $actorId = (string) $request->user()->getAuthIdentifier();
        $result = $this->deliveries->getDeliveriesData($actorId, $id);

        if (! $result['ok']) {
            return $this->errorResponse($request, (int) $result['status'], (string) $result['errorCode']);
        }

        return $this->successResponse($request, $result['deliveriesData'], 200);
    }

    /**
     * POST /api/v1/requests/{id}/deliveries
     */
    public function store(Request $request, string $id): JsonResponse
    {
        $actorId = (string) $request->user()->getAuthIdentifier();

        $rawFiles = $request->file('deliveryFiles', $request->file('files', []));
        $files = [];
        if ($rawFiles instanceof UploadedFile) {
            $files = [$rawFiles];
        } elseif (is_array($rawFiles)) {
            foreach ($rawFiles as $f) {
                if ($f instanceof UploadedFile) {
                    $files[] = $f;
                }
            }
        }

        $result = $this->deliveries->submitDelivery($actorId, $id, [
            'deliveryMode' => $request->input('deliveryMode', $request->input('delivery_mode')),
            'summary' => $request->input('summary'),
            'completionProofNote' => $request->input('completionProofNote', $request->input('completion_proof_note')),
            'externalLinks' => $request->input('externalLinks', $request->input('external_links', [])),
        ], $files);

        if (! $result['ok']) {
            return $this->errorResponse($request, (int) $result['status'], (string) $result['errorCode']);
        }

        return $this->successResponse($request, [
            'delivery' => $result['delivery'],
            'deliveriesData' => $result['deliveriesData'],
        ], 201);
    }

    /**
     * GET /api/v1/requests/{id}/deliveries/files/{fileId}/download-url
     */
    public function downloadUrl(Request $request, string $id, string $fileId): JsonResponse
    {
        $actorId = (string) $request->user()->getAuthIdentifier();
        $result = $this->deliveries->issueSignedDownloadUrl($actorId, $fileId, $id);

        if (! $result['ok']) {
            return $this->errorResponse($request, (int) $result['status'], (string) $result['errorCode']);
        }

        return $this->successResponse($request, [
            'signedUrl' => $result['signedUrl'],
            'mimeType' => $result['mimeType'],
            'fileName' => $result['fileName'],
            'expiresAt' => $result['expiresAt'],
        ], 200);
    }

    /**
     * GET /api/v1/deliveries/files/{fileId}/download-url
     */
    public function downloadUrlById(Request $request, string $fileId): JsonResponse
    {
        $actorId = (string) $request->user()->getAuthIdentifier();
        $result = $this->deliveries->issueSignedDownloadUrl($actorId, $fileId, null);

        if (! $result['ok']) {
            return $this->errorResponse($request, (int) $result['status'], (string) $result['errorCode']);
        }

        return $this->successResponse($request, [
            'signedUrl' => $result['signedUrl'],
            'mimeType' => $result['mimeType'],
            'fileName' => $result['fileName'],
            'expiresAt' => $result['expiresAt'],
        ], 200);
    }

    /**
     * POST /api/v1/requests/{id}/deliveries/request-revision
     */
    public function requestRevision(Request $request, string $id): JsonResponse
    {
        $actorId = (string) $request->user()->getAuthIdentifier();
        $deliveryId = (string) $request->input('deliveryId', $request->input('delivery_id', ''));
        $reason = (string) $request->input('reason', '');

        $result = $this->deliveries->requestRevision($actorId, $id, $deliveryId, $reason);

        if (! $result['ok']) {
            return $this->errorResponse($request, (int) $result['status'], (string) $result['errorCode']);
        }

        return $this->successResponse($request, [
            'requestId' => $result['requestId'],
            'status' => $result['newStatus'],
            'deliveriesData' => $result['deliveriesData'],
        ], 200);
    }

    /**
     * POST /api/v1/requests/{id}/deliveries/confirm-complete
     */
    public function confirmComplete(Request $request, string $id): JsonResponse
    {
        $actorId = (string) $request->user()->getAuthIdentifier();
        $deliveryId = (string) $request->input('deliveryId', $request->input('delivery_id', ''));

        $result = $this->deliveries->confirmAndComplete($actorId, $id, $deliveryId);

        if (! $result['ok']) {
            return $this->errorResponse($request, (int) $result['status'], (string) $result['errorCode']);
        }

        return $this->successResponse($request, [
            'requestId' => $result['requestId'],
            'status' => $result['orderStatus'],
        ], 200);
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function successResponse(Request $request, array $data, int $status): JsonResponse
    {
        return response()->json([
            'success' => true,
            'data' => $data,
            'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
        ], $status)->header('Cache-Control', 'no-store, max-age=0');
    }

    private function errorResponse(Request $request, int $status, string $code): JsonResponse
    {
        $en = $request->getPreferredLanguage(['ar', 'en']) === 'en';

        $message = match ($code) {
            'FORBIDDEN' => $en
                ? 'You are not authorized to perform this delivery action.'
                : 'ليس لديك الصلاحية لتنفيذ إجراء التسليم هذا.',
            'NOT_FOUND' => $en
                ? 'The requested order or delivery file was not found.'
                : 'لم يتم العثور على الطلب أو ملف التسليم المطلوب.',
            'INVALID_STATUS' => $en
                ? 'Delivery can only be submitted while the order is in progress.'
                : 'لا يمكن إرسال التسليم إلا عندما يكون الطلب قيد التنفيذ.',
            'AGREEMENT_NOT_APPROVED' => $en
                ? 'An approved financial agreement is required before delivery.'
                : 'يلزم اعتماد الاتفاق المالي قبل تسليم العمل.',
            'INVALID_FILE_TYPE' => $en
                ? 'One or more files have an unsupported type or failed binary inspection.'
                : 'يحتوي ملف أو أكثر على صيغة غير مدعومة أو فشل التحقق الأمني من محتواه.',
            'FILE_TOO_LARGE' => $en
                ? 'Each delivery file must be 10 MB or smaller.'
                : 'يجب ألا يتجاوز حجم كل ملف تسليم 10 ميجابايت.',
            'TOO_MANY_FILES' => $en
                ? 'You can upload at most 5 files per delivery submission.'
                : 'يمكن رفع 5 ملفات كحد أقصى في كل تسليم.',
            'REQUEST_QUOTA_EXCEEDED' => $en
                ? 'Total uploaded delivery files for this order cannot exceed 25 MB.'
                : 'لا يمكن أن يتجاوز إجمالي ملفات التسليم لهذا الطلب 25 ميجابايت.',
            'INVALID_EXTERNAL_LINK' => $en
                ? 'External delivery links must be valid public HTTPS URLs (maximum 5).'
                : 'يجب أن تكون روابط التسليم الخارجية روابط HTTPS عامة صالحة (بحد أقصى 5 روابط).',
            'ARTIFACT_REQUIRED' => $en
                ? 'Please provide valid delivery files, HTTPS links, or completion proof.'
                : 'يرجى إرفاق ملفات تسليم أو روابط HTTPS أو إثبات إنجاز صالح.',
            'SUMMARY_REQUIRED' => $en
                ? 'Please provide a clear delivery summary of at least 10 characters.'
                : 'يرجى كتابة ملخص واضح للتسليم لا يقل عن 10 أحرف.',
            'REVISION_REASON_REQUIRED' => $en
                ? 'Please describe the requested revisions clearly (at least 10 characters).'
                : 'يرجى توضيح التعديلات المطلوبة بشكل واضح (10 أحرف على الأقل).',
            'PAYMENT_GATE_BLOCKED' => $en
                ? 'Order cannot be completed until full payment requirements are confirmed.'
                : 'لا يمكن إكمال الطلب قبل تأكيد استيفاء كامل شروط الدفع.',
            'DISPUTE_HOLD_ACTIVE' => $en
                ? 'Order completion is paused while an active dispute is under review.'
                : 'تم تعليق إكمال الطلب مؤقتًا لوجود نزاع نشط قيد المراجعة.',
            'STALE_VERSION' => $en
                ? 'A newer delivery version exists. Please refresh and review the latest version.'
                : 'يوجد إصدار أحدث من التسليم. يرجى التحديث ومراجعة أحدث إصدار.',
            'ALREADY_COMPLETED' => $en
                ? 'This order has already been completed.'
                : 'تم إكمال هذا الطلب مسبقًا.',
            default => $en
                ? 'The delivery request could not be processed.'
                : 'تعذر معالجة طلب التسليم.',
        };

        return response()->json([
            'success' => false,
            'error' => [
                'code' => $code,
                'message' => $message,
            ],
            'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
        ], $status)->header('Cache-Control', 'no-store, max-age=0');
    }
}
