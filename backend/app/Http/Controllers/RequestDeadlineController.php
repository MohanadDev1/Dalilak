<?php

namespace App\Http\Controllers;

use App\Services\RequestDeadlineService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class RequestDeadlineController
{
    public function __construct(
        private readonly RequestDeadlineService $deadlines,
    ) {}

    /**
     * GET /api/v1/requests/{id}/deadlines
     */
    public function show(Request $request, string $id): JsonResponse
    {
        $actorId = (string) $request->user()->getAuthIdentifier();
        $result = $this->deadlines->getDeadlineSnapshot($actorId, $id);

        if (! $result['ok']) {
            return $this->errorResponse($request, (int) $result['status'], (string) $result['errorCode']);
        }

        return $this->successResponse($request, $result['snapshot'], 200);
    }

    /**
     * POST /api/v1/requests/{id}/deadlines/extensions
     */
    public function requestExtension(Request $request, string $id): JsonResponse
    {
        $actorId = (string) $request->user()->getAuthIdentifier();
        $extensionHours = (int) $request->input('extensionHours', $request->input('extension_hours', 0));
        $reason = (string) $request->input('reason', '');

        $result = $this->deadlines->requestExtension($actorId, $id, $extensionHours, $reason);

        if (! $result['ok']) {
            return $this->errorResponse($request, (int) $result['status'], (string) $result['errorCode']);
        }

        return $this->successResponse($request, [
            'extension' => $result['extension'],
            'snapshot' => $result['snapshot'],
        ], 201);
    }

    /**
     * POST /api/v1/requests/{id}/deadlines/extensions/{extensionId}/respond
     */
    public function respondExtension(Request $request, string $id, string $extensionId): JsonResponse
    {
        $actorId = (string) $request->user()->getAuthIdentifier();
        $decision = (string) $request->input('decision', '');
        $reviewNote = $request->input('reviewNote', $request->input('review_note'));

        $result = $this->deadlines->respondExtension(
            $actorId,
            $extensionId,
            $decision,
            is_string($reviewNote) ? $reviewNote : null,
            $id,
        );

        if (! $result['ok']) {
            return $this->errorResponse($request, (int) $result['status'], (string) $result['errorCode']);
        }

        return $this->successResponse($request, [
            'requestId' => $result['requestId'],
            'extensionId' => $result['extensionId'],
            'decision' => $result['decision'],
            'snapshot' => $result['snapshot'],
        ], 200);
    }

    /**
     * POST /api/v1/deadlines/extensions/{extensionId}/respond
     */
    public function respondExtensionById(Request $request, string $extensionId): JsonResponse
    {
        $actorId = (string) $request->user()->getAuthIdentifier();
        $decision = (string) $request->input('decision', '');
        $reviewNote = $request->input('reviewNote', $request->input('review_note'));

        $result = $this->deadlines->respondExtension(
            $actorId,
            $extensionId,
            $decision,
            is_string($reviewNote) ? $reviewNote : null,
            null,
        );

        if (! $result['ok']) {
            return $this->errorResponse($request, (int) $result['status'], (string) $result['errorCode']);
        }

        return $this->successResponse($request, [
            'requestId' => $result['requestId'],
            'extensionId' => $result['extensionId'],
            'decision' => $result['decision'],
            'snapshot' => $result['snapshot'],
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
            'SELF_APPROVAL_FORBIDDEN' => $en
                ? 'You cannot approve or reject your own deadline extension request.'
                : 'لا يمكنك قبول أو رفض طلب التمديد الذي قدمته بنفسك.',
            'ACTIVE_DISPUTE_HOLD' => $en
                ? 'Deadlines are frozen while an active dispute is open on this order.'
                : 'المهل الزمنية مجمّدة حاليًا لوجود نزاع نشط على هذا الطلب.',
            'PENDING_EXTENSION_EXISTS' => $en
                ? 'There is already a pending deadline extension awaiting counterparty decision.'
                : 'يوجد بالفعل طلب تمديد قيد الانتظار بانتظار قرار الطرف الآخر.',
            'EXTENSION_LIMIT_REACHED' => $en
                ? 'The maximum number of deadline extensions for this order has been reached.'
                : 'تم بلوغ الحد الأقصى لعدد تمديدات المهلة المسموح بها لهذا الطلب.',
            'EXTENSION_HOURS_EXCEEDED' => $en
                ? 'Requested extension hours exceed the allowed policy maximum.'
                : 'ساعات التمديد المطلوبة تتجاوز الحد الأقصى المسموح به.',
            'EXTENSION_NOT_PENDING' => $en
                ? 'This extension request is no longer pending a decision.'
                : 'طلب التمديد هذا لم يعد قيد الانتظار.',
            'STAGE_NOT_EXTENDABLE' => $en
                ? 'The current order stage does not support deadline extensions.'
                : 'المرحلة الحالية للطلب لا تدعم تمديد المهلة الزمنية.',
            'FORBIDDEN' => $en
                ? 'You are not authorized to access or modify deadlines for this order.'
                : 'ليس لديك الصلاحية للوصول إلى مهل هذا الطلب أو تعديلها.',
            'NOT_FOUND' => $en
                ? 'The requested order or extension was not found.'
                : 'لم يتم العثور على الطلب أو طلب التمديد المطلوب.',
            default => $en
                ? 'Unable to process the deadline request.'
                : 'تعذر معالجة طلب المهلة الزمنية.',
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
