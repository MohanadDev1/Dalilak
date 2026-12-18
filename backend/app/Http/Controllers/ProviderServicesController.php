<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Services\ProviderServicesService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class ProviderServicesController
{
    public function __construct(
        private readonly ProviderServicesService $services,
    ) {}

    /**
     * GET /api/v1/provider/services
     */
    public function index(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $result = $this->services->listOwn($user->id);

        return $this->ok($request, [
            'services' => $result['services'],
            'providerSlug' => $result['providerSlug'],
            'readiness' => $result['readiness'],
        ]);
    }

    /**
     * POST /api/v1/provider/services
     */
    public function store(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $result = $this->services->create(
            $user->id,
            $request->except(['coverImage']),
            $request->file('coverImage'),
            $request->getSchemeAndHttpHost(),
        );

        if (! $result['ok']) {
            $code = (string) ($result['errorCode'] ?? 'VALIDATION_ERROR');
            $details = isset($result['readiness']) ? ['readiness' => $result['readiness']] : null;

            return $this->error($request, (int) ($result['status'] ?? 422), $code, $this->messageForCode($request, $code), $details);
        }

        return $this->ok($request, [
            'service' => $result['service'],
            'readiness' => $result['readiness'],
        ], 201);
    }

    /**
     * PATCH|POST /api/v1/provider/services/{id}
     */
    public function update(Request $request, string $id): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $result = $this->services->update(
            $user->id,
            $id,
            $request->except(['coverImage']),
            $request->file('coverImage'),
            $request->getSchemeAndHttpHost(),
        );

        if (! $result['ok']) {
            $code = (string) ($result['errorCode'] ?? 'VALIDATION_ERROR');
            $details = isset($result['readiness']) ? ['readiness' => $result['readiness']] : null;

            return $this->error($request, (int) ($result['status'] ?? 422), $code, $this->messageForCode($request, $code), $details);
        }

        return $this->ok($request, [
            'service' => $result['service'],
            'readiness' => $result['readiness'],
        ]);
    }

    /**
     * PATCH /api/v1/provider/services/{id}/status
     */
    public function updateStatus(Request $request, string $id): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $status = (string) $request->input('status', '');
        $result = $this->services->updateStatus($user->id, $id, $status);

        if (! $result['ok']) {
            $code = (string) ($result['errorCode'] ?? 'VALIDATION_ERROR');
            $details = isset($result['readiness']) ? ['readiness' => $result['readiness']] : null;

            return $this->error($request, (int) ($result['status'] ?? 422), $code, $this->messageForCode($request, $code), $details);
        }

        return $this->ok($request, [
            'service' => $result['service'],
            'readiness' => $result['readiness'],
        ]);
    }

    /**
     * DELETE /api/v1/provider/services/{id}
     */
    public function destroy(Request $request, string $id): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $result = $this->services->delete($user->id, $id);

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
            'PROVIDER_NOT_ELIGIBLE_CREATE' => $en ? 'Complete all mandatory provider readiness requirements before creating a service.' : 'يرجى استكمال جميع متطلبات جاهزية مقدم الخدمة الإلزامية قبل إنشاء خدمة.',
            'PROVIDER_NOT_ELIGIBLE_PUBLISH' => $en ? 'Complete all mandatory provider readiness requirements before publishing a service.' : 'يرجى استكمال جميع متطلبات جاهزية مقدم الخدمة الإلزامية قبل نشر الخدمة.',
            'SERVICE_CREATION_RESTRICTED' => $en ? 'Service creation is currently restricted on your provider account.' : 'إنشاء الخدمات مقيد حاليًا على حسابك المهني.',
            'SERVICE_PUBLICATION_RESTRICTED' => $en ? 'Service publication is currently restricted on your provider account.' : 'نشر الخدمات مقيد حاليًا على حسابك المهني.',
            'PAYMENT_METHOD_REQUIRED_FOR_REMOTE_SERVICE' => $en ? 'An active local payment receiving method is required to publish a paid remote service.' : 'يلزم وجود وسيلة استلام دفع محلية مفعّلة لنشر خدمة مدفوعة عن بُعد.',
            'INVALID_CATEGORY' => $en ? 'Selected category is invalid or inactive.' : 'الفئة المختارة غير صالحة أو غير مفعلة.',
            'INVALID_SUBCATEGORY' => $en ? 'Selected subcategory does not belong to the chosen category.' : 'الفئة الفرعية المختارة لا تنتمي للفئة الرئيسية المحددة.',
            'ACTIVE_REQUESTS_EXIST' => $en ? 'This service cannot be deleted because it has existing customer requests. Deactivate it instead.' : 'لا يمكن حذف هذه الخدمة لوجود طلبات مرتبطة بها. يمكنك تعطيلها بدلاً من الحذف.',
            'IMAGE_TOO_LARGE' => $en ? 'Cover image exceeds the 5 MB size limit.' : 'يتجاوز حجم صورة الغلاف الحد الأقصى البالغ 5 ميجابايت.',
            'INVALID_FILE_TYPE' => $en ? 'Upload a valid JPG, PNG, or WebP cover image.' : 'يرجى رفع صورة غلاف صالحة بصيغة JPG أو PNG أو WebP.',
            'PROVIDER_PROFILE_REQUIRED' => $en ? 'Create your provider profile first.' : 'يرجى إنشاء ملف مقدم الخدمة أولاً.',
            'NOT_FOUND' => $en ? 'Service not found.' : 'الخدمة غير موجودة.',
            default => $en ? 'Please check the submitted service details.' : 'يرجى التحقق من بيانات الخدمة المدخلة.',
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
