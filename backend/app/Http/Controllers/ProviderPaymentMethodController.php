<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Services\ProviderPaymentMethodsService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class ProviderPaymentMethodController
{
    public function __construct(
        private readonly ProviderPaymentMethodsService $methods,
    ) {}

    /**
     * GET /api/v1/provider/payment-methods
     */
    public function index(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $result = $this->methods->listOwn($user->id);

        return $this->ok($request, ['methods' => $result['items'] ?? []]);
    }

    /**
     * PUT /api/v1/provider/payment-methods
     */
    public function upsert(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $result = $this->methods->upsert($user->id, $request->all());

        if (! $result['ok']) {
            $code = (string) ($result['errorCode'] ?? 'VALIDATION_ERROR');
            $details = isset($result['reasonCode']) && $result['reasonCode'] !== null
                ? ['reasonCode' => $result['reasonCode']]
                : null;

            return $this->error($request, (int) ($result['status'] ?? 422), $code, $this->messageForCode($request, $code), $details);
        }

        return $this->ok($request, ['method' => $result['method']]);
    }

    /**
     * PATCH /api/v1/provider/payment-methods/{id}/active
     */
    public function toggleActive(Request $request, string $id): JsonResponse
    {
        if (! $request->exists('isActive')) {
            return $this->error($request, 422, 'VALIDATION_ERROR', $this->messageForCode($request, 'VALIDATION_ERROR'));
        }

        /** @var User $user */
        $user = $request->user();
        $result = $this->methods->toggleActive($user->id, $id, filter_var($request->input('isActive'), FILTER_VALIDATE_BOOLEAN));

        if (! $result['ok']) {
            $code = (string) ($result['errorCode'] ?? 'NOT_FOUND');

            return $this->error($request, (int) ($result['status'] ?? 404), $code, $this->messageForCode($request, $code));
        }

        return $this->ok($request, ['method' => $result['method']]);
    }

    /**
     * DELETE /api/v1/provider/payment-methods/{id}
     */
    public function destroy(Request $request, string $id): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $result = $this->methods->delete($user->id, $id);

        if (! $result['ok']) {
            $code = (string) ($result['errorCode'] ?? 'NOT_FOUND');

            return $this->error($request, (int) ($result['status'] ?? 404), $code, $this->messageForCode($request, $code));
        }

        return $this->ok($request, ['deletedId' => $result['id']]);
    }

    private function messageForCode(Request $request, string $code): string
    {
        $en = $request->getPreferredLanguage(['ar', 'en']) === 'en';

        return match ($code) {
            'INVALID_ACCOUNT_FORMAT' => $en ? 'Payment account/identifier format is invalid for the selected payment method.' : 'صيغة رقم الحساب أو المعرّف غير صالحة لوسيلة الدفع المختارة.',
            'LIMIT_EXCEEDED' => $en ? 'Maximum of 12 payment receiving methods reached.' : 'تم الوصول إلى الحد الأقصى وهو 12 وسيلة استلام دفع.',
            'PROVIDER_REQUIRED' => $en ? 'Create your provider profile before adding payment methods.' : 'يرجى إنشاء ملف مقدم الخدمة قبل إضافة وسائل الدفع.',
            'NOT_FOUND' => $en ? 'Payment method not found.' : 'وسيلة الدفع غير موجودة.',
            default => $en ? 'Please check the submitted payment method details.' : 'يرجى التحقق من بيانات وسيلة الدفع.',
        };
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

    /**
     * @param  array<string, mixed>|null  $details
     */
    private function error(Request $request, int $status, string $code, string $message, ?array $details = null): JsonResponse
    {
        $error = ['code' => $code, 'message' => $message];
        if ($details !== null) {
            $error['details'] = $details;
        }

        return response()->json([
            'success' => false,
            'error' => $error,
            'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
        ], $status)->header('Cache-Control', 'no-store, max-age=0');
    }
}
