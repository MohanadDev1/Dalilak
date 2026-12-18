<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Services\ServiceRequestService;
use App\Support\ScopedIdempotency;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class ServiceRequestController
{
    public function __construct(
        private readonly ServiceRequestService $requests,
    ) {}

    /**
     * GET /api/v1/requests?role=customer|provider&status=...&group=...&page=1&pageSize=10
     */
    public function index(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $role = strtolower(trim((string) $request->query('role', 'customer')));
        if (! in_array($role, ['customer', 'provider'], true)) {
            return $this->error($request, 422, 'VALIDATION_ERROR', $this->messageForCode($request, 'VALIDATION_ERROR'));
        }

        $result = $this->requests->listRequests($user->id, $role, [
            'status' => $request->query('status', 'all'),
            'group' => $request->query('group', 'all'),
            'page' => $request->query('page', 1),
            'pageSize' => $request->query('pageSize', $request->query('page_size', 10)),
        ]);

        unset($result['ok'], $result['status']);

        return $this->ok($request, $result);
    }

    /**
     * GET /api/v1/requests/init/{serviceId}
     */
    public function initData(Request $request, string $serviceId): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $result = $this->requests->getRequestInitData($user->id, $serviceId);

        if (! $result['ok']) {
            $code = (string) ($result['errorCode'] ?? 'NOT_FOUND');

            return $this->error($request, (int) ($result['status'] ?? 404), $code, $this->messageForCode($request, $code));
        }

        return $this->ok($request, $result['init']);
    }

    /**
     * POST /api/v1/requests
     * Supports scoped `Idempotency-Key` replay/conflict semantics.
     */
    public function store(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $input = $request->all();

        $deliveryType = strtolower(trim((string) ($input['deliveryType'] ?? $input['delivery_type'] ?? '')));
        $canonicalPayload = [
            'serviceId' => trim((string) ($input['serviceId'] ?? $input['service_id'] ?? '')),
            'providerId' => trim((string) ($input['providerId'] ?? $input['provider_id'] ?? '')),
            'deliveryType' => $deliveryType,
            'description' => trim((string) ($input['description'] ?? '')),
            'location' => $deliveryType === 'remote'
                ? null
                : (is_string($input['location'] ?? null) ? trim((string) $input['location']) : null),
        ];

        return ScopedIdempotency::handle(
            $request,
            $user->id,
            'POST:/api/v1/requests',
            $canonicalPayload,
            function () use ($request, $user, $input): JsonResponse {
                $result = $this->requests->createRequest($user->id, $input);

                if (! $result['ok']) {
                    $code = (string) ($result['errorCode'] ?? 'CREATE_FAILED');
                    $details = is_array($result['details'] ?? null) ? $result['details'] : [];
                    if (isset($result['existingRequestId'])) {
                        $details['existingRequestId'] = $result['existingRequestId'];
                    }

                    return $this->error(
                        $request,
                        (int) ($result['status'] ?? 422),
                        $code,
                        $this->messageForCode($request, $code),
                        $details !== [] ? $details : null,
                    );
                }

                return $this->ok($request, [
                    'id' => $result['id'],
                    'request' => $result['request'],
                    'chatContext' => $result['chatContext'],
                ], 201);
            },
        );
    }

    /**
     * GET /api/v1/requests/{id}?role=customer|provider
     */
    public function show(Request $request, string $id): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $rawRole = strtolower(trim((string) $request->query('role', '')));
        $expectedRole = in_array($rawRole, ['customer', 'provider'], true) ? $rawRole : null;

        $result = $this->requests->getRequestDetail($user->id, $id, $expectedRole);

        if (! $result['ok']) {
            $code = (string) ($result['errorCode'] ?? 'NOT_FOUND');

            return $this->error($request, (int) ($result['status'] ?? 404), $code, $this->messageForCode($request, $code));
        }

        return $this->ok($request, [
            'viewerRole' => $result['viewerRole'],
            'request' => $result['request'],
            'counterpart' => $result['counterpart'],
            'allowedActions' => $result['allowedActions'],
            'chatContext' => $result['chatContext'],
        ]);
    }

    /**
     * POST /api/v1/requests/{id}/transition
     * Accepts explicit `action` ONLY (`accept`, `reject`, `cancel`, `start_execution`).
     */
    public function transition(Request $request, string $id): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        $hasRawStatus = $request->exists('status') || $request->exists('new_status') || $request->exists('newStatus');
        $action = $request->input('action');
        $actionStr = is_string($action) ? $action : null;

        $result = $this->requests->transitionRequest($user->id, $id, $actionStr, $hasRawStatus);

        if (! $result['ok']) {
            $code = (string) ($result['errorCode'] ?? 'TRANSITION_FAILED');
            $details = is_array($result['details'] ?? null) ? $result['details'] : null;

            return $this->error(
                $request,
                (int) ($result['status'] ?? 422),
                $code,
                $this->messageForCode($request, $code),
                $details,
            );
        }

        return $this->ok($request, [
            'requestId' => $result['requestId'],
            'previousStatus' => $result['previousStatus'],
            'status' => $result['newStatus'],
            'paymentGate' => $result['paymentGate'] ?? null,
        ]);
    }

    private function messageForCode(Request $request, string $code): string
    {
        $en = $request->getPreferredLanguage(['ar', 'en']) === 'en';

        return match ($code) {
            'SELF_REQUEST_FORBIDDEN' => $en
                ? 'You cannot submit a service request to your own provider profile.'
                : 'لا يمكنك إرسال طلب خدمة إلى ملفك الشخصي كمقدم خدمة.',
            'ACTIVE_REQUEST_EXISTS' => $en
                ? 'You already have an active or disputed request for this exact service.'
                : 'لديك بالفعل طلب نشط أو قيد النزاع لنفس هذه الخدمة.',
            'LOCATION_REQUIRED' => $en
                ? 'A valid service location (2-250 characters) is required for in-person or hybrid requests.'
                : 'يرجى تحديد موقع تنفيذ صالح للطلبات الحضورية أو المشتركة.',
            'INVALID_DELIVERY_TYPE' => $en
                ? 'The selected delivery mode is not supported by this service.'
                : 'طريقة تنفيذ الخدمة المختارة غير متاحة لهذه الخدمة.',
            'PROVIDER_UNAVAILABLE' => $en
                ? 'This provider is currently unavailable or not accepting new requests.'
                : 'مقدم الخدمة غير متاح حاليًا لقبول طلبات جديدة.',
            'SERVICE_UNAVAILABLE' => $en
                ? 'The requested service is no longer active or published.'
                : 'الخدمة المطلوبة غير نشطة أو غير منشورة حاليًا.',
            'REMOTE_PAYMENT_METHOD_REQUIRED' => $en
                ? 'Paid remote requests require at least one valid active payment-receiving method.'
                : 'تتطلب الطلبات المدفوعة عن بُعد تفعيل وسيلة استلام دفع واحدة صالحة على الأقل.',
            'PAYMENT_GATE_BLOCKED' => $en
                ? 'Required financial agreement or confirmed payment gate is not yet satisfied.'
                : 'لم يتم استيفاء شرط الاتفاق المالي أو تأكيد الدفعة المطلوبة لبدء التنفيذ بعد.',
            'PROVIDER_CANNOT_COMPLETE_ORDER' => $en
                ? 'Providers cannot unilaterally mark an order as completed.'
                : 'لا يمكن لمقدم الخدمة إكمال الطلب من طرف واحد.',
            'DELIVERY_TRANSITIONS_NOT_AVAILABLE' => $en
                ? 'Delivery submission, revision requests, and delivery confirmation are not yet open in this stage.'
                : 'إجراءات التسليم وطلب التعديل وتأكيد الاستلام غير مفعلة في هذه المرحلة.',
            'EXPLICIT_ACTION_REQUIRED' => $en
                ? 'An explicit lifecycle action is required; raw status overrides are not allowed.'
                : 'يجب إرسال إجراء صريح لتحديث حالة الطلب ولا يُسمح بتمرير الحالة مباشرة.',
            'INVALID_ACTION' => $en
                ? 'The requested lifecycle action is invalid.'
                : 'إجراء تحديث حالة الطلب غير صالح.',
            'TERMINAL_STATUS_LOCKED' => $en
                ? 'This order is in a closed terminal status and can no longer be transitioned.'
                : 'هذا الطلب في حالة نهائية مغلقة ولا يمكن تغيير حالته.',
            'INVALID_STATUS_TRANSITION' => $en
                ? 'This action is not permitted from the current order status.'
                : 'هذا الإجراء غير مسموح به من حالة الطلب الحالية.',
            'TRUST_RESTRICTION_BLOCKED' => $en
                ? 'Account trust restrictions currently block this action.'
                : 'توجد قيود ثقة حالية على الحساب تمنع تنفيذ هذا الإجراء.',
            'FORBIDDEN' => $en
                ? 'You are not authorized to access or modify this service request.'
                : 'غير مصرح لك بالوصول إلى هذا الطلب أو تعديله.',
            'NOT_FOUND' => $en
                ? 'Service request not found.'
                : 'طلب الخدمة غير موجود.',
            default => $en
                ? 'Please check the submitted service request details.'
                : 'يرجى التحقق من بيانات طلب الخدمة المدخلة.',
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
