<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Services\RequestPaymentService;
use App\Support\ScopedIdempotency;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\UploadedFile;

final class RequestPaymentController
{
    public function __construct(
        private readonly RequestPaymentService $payments,
    ) {}

    /**
     * GET /api/v1/requests/{id}/payments
     */
    public function show(Request $request, string $id): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $result = $this->payments->getCoordinationData($user->id, $id);

        if (! $result['ok']) {
            $code = (string) ($result['errorCode'] ?? 'NOT_FOUND');

            return $this->error($request, (int) ($result['status'] ?? 404), $code, $this->messageForCode($request, $code));
        }

        return $this->ok($request, $result['coordination']);
    }

    /**
     * POST /api/v1/requests/{id}/payments/agreement/propose
     * Supports scoped `Idempotency-Key` replay/conflict semantics.
     */
    public function proposeAgreement(Request $request, string $id): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $input = $request->all();

        $canonicalPayload = [
            'requestId' => trim($id),
            'paymentTiming' => strtolower(trim((string) ($input['paymentTiming'] ?? $input['payment_timing'] ?? ''))),
            'agreedCurrency' => strtoupper(trim((string) ($input['agreedCurrency'] ?? $input['agreed_currency'] ?? 'YER'))),
            'agreedAmount' => $input['agreedAmount'] ?? $input['agreed_amount'] ?? null,
            'upfrontRequiredAmount' => $input['upfrontRequiredAmount'] ?? $input['upfront_required_amount'] ?? 0,
            'isFree' => filter_var($input['isFree'] ?? $input['is_free'] ?? false, FILTER_VALIDATE_BOOLEAN),
            'executionDurationHours' => $input['executionDurationHours'] ?? $input['execution_duration_hours'] ?? null,
            'paymentTermsNote' => is_string($input['paymentTermsNote'] ?? $input['payment_terms_note'] ?? null)
                ? trim((string) ($input['paymentTermsNote'] ?? $input['payment_terms_note']))
                : null,
        ];

        return ScopedIdempotency::handle(
            $request,
            $user->id,
            "POST:/api/v1/requests/{$id}/payments/agreement/propose",
            $canonicalPayload,
            function () use ($request, $user, $id, $input): JsonResponse {
                $result = $this->payments->proposeAgreement($user->id, $id, $input);

                if (! $result['ok']) {
                    $code = (string) ($result['errorCode'] ?? 'SAVE_FAILED');

                    return $this->error($request, (int) ($result['status'] ?? 422), $code, $this->messageForCode($request, $code));
                }

                return $this->ok($request, $result['coordination']);
            },
        );
    }

    /**
     * POST /api/v1/requests/{id}/payments/agreement/approve
     */
    public function approveAgreement(Request $request, string $id): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $expectedVersion = $request->input('expectedVersion', $request->input('expected_version'));

        $result = $this->payments->approveAgreement($user->id, $id, $expectedVersion);

        if (! $result['ok']) {
            $code = (string) ($result['errorCode'] ?? 'SAVE_FAILED');

            return $this->error($request, (int) ($result['status'] ?? 422), $code, $this->messageForCode($request, $code));
        }

        return $this->ok($request, $result['coordination']);
    }

    /**
     * POST /api/v1/requests/{id}/payments/receipts
     * Multipart upload (`<= 5 MB`, PDF/JPG/PNG/WebP), scoped `Idempotency-Key` support.
     */
    public function uploadReceipt(Request $request, string $id): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $input = $request->all();

        $file = $request->file('receiptFile')
            ?? $request->file('receipt_file')
            ?? $request->file('file');

        $fileSha256 = null;
        if ($file instanceof UploadedFile && $file->isValid()) {
            $realPath = $file->getRealPath();
            if (is_string($realPath) && $realPath !== '' && is_file($realPath)) {
                $fileSha256 = hash_file('sha256', $realPath) ?: null;
            }
        }

        $canonicalPayload = [
            'requestId' => trim($id),
            'transferredAmount' => (string) ($input['transferredAmount'] ?? $input['transferred_amount'] ?? ''),
            'currencyCode' => strtoupper(trim((string) ($input['currencyCode'] ?? $input['currency_code'] ?? 'YER'))),
            'transferChannelName' => trim((string) ($input['transferChannelName'] ?? $input['transfer_channel_name'] ?? '')),
            'transferReference' => trim((string) ($input['transferReference'] ?? $input['transfer_reference'] ?? '')),
            'transferDate' => trim((string) ($input['transferDate'] ?? $input['transfer_date'] ?? '')),
            'senderName' => trim((string) ($input['senderName'] ?? $input['sender_name'] ?? '')),
            'customerNote' => trim((string) ($input['customerNote'] ?? $input['customer_note'] ?? '')),
            'paymentMethodId' => trim((string) ($input['paymentMethodId'] ?? $input['payment_method_id'] ?? '')),
            'fileSha256' => $fileSha256,
        ];

        return ScopedIdempotency::handle(
            $request,
            $user->id,
            "POST:/api/v1/requests/{$id}/payments/receipts",
            $canonicalPayload,
            function () use ($request, $user, $id, $input, $file): JsonResponse {
                $result = $this->payments->uploadReceipt(
                    $user->id,
                    $id,
                    $input,
                    $file instanceof UploadedFile ? $file : null,
                );

                if (! $result['ok']) {
                    $code = (string) ($result['errorCode'] ?? 'UPLOAD_FAILED');
                    $details = is_array($result['details'] ?? null) ? $result['details'] : [];
                    if (isset($result['existingReceiptId'])) {
                        $details['existingReceiptId'] = $result['existingReceiptId'];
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
                    'receipt' => $result['receipt'],
                    'coordination' => $result['coordination'],
                ], 201);
            },
        );
    }

    /**
     * POST /api/v1/requests/{id}/payments/receipts/{receiptId}/review
     * Strictly assigned provider ONLY — admins are forbidden (`403`, `T-SEC-18`).
     */
    public function reviewReceipt(Request $request, string $id, string $receiptId): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $result = $this->payments->reviewReceipt($user->id, $id, $receiptId, $request->all());

        if (! $result['ok']) {
            $code = (string) ($result['errorCode'] ?? 'SAVE_FAILED');

            return $this->error($request, (int) ($result['status'] ?? 422), $code, $this->messageForCode($request, $code));
        }

        return $this->ok($request, $result['coordination']);
    }

    /**
     * POST /api/v1/payments/receipts/{receiptId}/review
     * Receipt-ID alias enforcing the exact same assigned-provider-only atomic review.
     */
    public function reviewReceiptById(Request $request, string $receiptId): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $result = $this->payments->reviewReceipt($user->id, null, $receiptId, $request->all());

        if (! $result['ok']) {
            $code = (string) ($result['errorCode'] ?? 'SAVE_FAILED');

            return $this->error($request, (int) ($result['status'] ?? 422), $code, $this->messageForCode($request, $code));
        }

        return $this->ok($request, $result['coordination']);
    }

    /**
     * GET /api/v1/requests/{id}/payments/receipts/{receiptId}/file-url
     * Issues 300s HMAC signed private receipt URL for participants or `payments:read` admin.
     */
    public function receiptFileUrl(Request $request, string $id, string $receiptId): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $result = $this->payments->issueReceiptSignedUrl($user->id, $id, $receiptId);

        if (! $result['ok']) {
            $code = (string) ($result['errorCode'] ?? 'NOT_FOUND');

            return $this->error($request, (int) ($result['status'] ?? 404), $code, $this->messageForCode($request, $code));
        }

        return $this->ok($request, [
            'signedUrl' => $result['signedUrl'],
            'expiresAt' => $result['expiresAt'],
            'ttlSeconds' => $result['ttlSeconds'],
            'mimeType' => $result['mimeType'],
            'fileName' => $result['fileName'],
        ]);
    }

    /**
     * GET /api/v1/payments/receipts/{receiptId}/file-url
     * Receipt-ID alias issuing 300s HMAC signed private receipt URL.
     */
    public function receiptFileUrlById(Request $request, string $receiptId): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $result = $this->payments->issueReceiptSignedUrl($user->id, null, $receiptId);

        if (! $result['ok']) {
            $code = (string) ($result['errorCode'] ?? 'NOT_FOUND');

            return $this->error($request, (int) ($result['status'] ?? 404), $code, $this->messageForCode($request, $code));
        }

        return $this->ok($request, [
            'signedUrl' => $result['signedUrl'],
            'expiresAt' => $result['expiresAt'],
            'ttlSeconds' => $result['ttlSeconds'],
            'mimeType' => $result['mimeType'],
            'fileName' => $result['fileName'],
        ]);
    }

    private function messageForCode(Request $request, string $code): string
    {
        $en = $request->getPreferredLanguage(['ar', 'en']) === 'en';

        return match ($code) {
            'ONLY_PROVIDER_CAN_REVIEW_RECEIPT' => $en
                ? 'Only the assigned service provider can confirm or reject a transfer receipt.'
                : 'يُسمح لمقدم الخدمة المعني بالطلب فقط بتأكيد أو رفض إيصال التحويل.',
            'PENDING_RECEIPT_EXISTS' => $en
                ? 'A transfer receipt is already pending provider review for this order.'
                : 'يوجد بالفعل إيصال تحويل قيد مراجعة مقدم الخدمة لهذا الطلب.',
            'DUPLICATE_TRANSFER_REFERENCE' => $en
                ? 'This transfer reference number has already been used for an active or confirmed receipt.'
                : 'رقم مرجع الحوالة مستخدم بالفعل في إيصال نشط أو مؤكد سابق.',
            'OVERPAYMENT_NOT_ALLOWED' => $en
                ? 'Transferred amount exceeds the remaining agreed balance.'
                : 'المبلغ المحوّل يتجاوز الرصيد المتبقي المتفق عليه للطلب.',
            'CURRENCY_MISMATCH' => $en
                ? 'Receipt currency must match the agreed transaction currency.'
                : 'يجب أن تطابق عملة الإيصال عملة الاتفاق المالي للطلب.',
            'PAYMENT_ALREADY_SATISFIED' => $en
                ? 'The agreed transaction amount has already been fully confirmed.'
                : 'تم تأكيد كامل المبلغ المتفق عليه لهذا الطلب بالفعل.',
            'AGREEMENT_NOT_APPROVED' => $en
                ? 'The customer must approve the financial agreement before uploading a receipt.'
                : 'يجب موافقة العميل على الاتفاق المالي قبل رفع إيصال التحويل.',
            'AGREEMENT_NOT_PROPOSED' => $en
                ? 'The provider must propose financial terms before customer approval.'
                : 'يجب أن يقترح مقدم الخدمة شروط الاتفاق المالي قبل موافقة العميل.',
            'AGREEMENT_ALREADY_APPROVED' => $en
                ? 'The financial agreement has already been approved and locked.'
                : 'تمت الموافقة على الاتفاق المالي وتثبيته مسبقًا.',
            'AGREEMENT_VERSION_MISMATCH' => $en
                ? 'Financial agreement terms were updated. Please review the latest version before approving.'
                : 'تم تحديث شروط الاتفاق المالي. يرجى مراجعة أحدث إصدار قبل الموافقة.',
            'AGREEMENT_LOCKED' => $en
                ? 'Financial terms cannot be modified after a payment receipt has been confirmed.'
                : 'لا يمكن تعديل الاتفاق المالي بعد تأكيد إيصال دفع.',
            'FREE_SERVICE_NO_RECEIPT' => $en
                ? 'Transfer receipts are not required for confirmed free services.'
                : 'لا تتطلب الخدمات المجانية رفع إيصال تحويل.',
            'FREE_SERVICE_CONFIRMATION_REQUIRED' => $en
                ? 'Free services require explicit confirmation.'
                : 'تتطلب الخدمة المجانية تأكيدًا صريحًا.',
            'REMOTE_PAYMENT_METHOD_REQUIRED' => $en
                ? 'Paid remote transactions require at least one valid active payment-receiving method.'
                : 'تتطلب المعاملات المدفوعة عن بُعد تفعيل وسيلة استلام دفع واحدة صالحة على الأقل.',
            'ALREADY_REVIEWED' => $en
                ? 'This payment receipt has already been reviewed and is immutable.'
                : 'تمت مراجعة إيصال الدفع هذا مسبقًا ولا يمكن تعديله.',
            'REJECTION_REASON_REQUIRED' => $en
                ? 'A clear rejection reason (3-500 characters) is required when rejecting a receipt.'
                : 'يجب إدخال سبب واضح لرفض الإيصال (من 3 إلى 500 حرف).',
            'INVALID_AMOUNT' => $en
                ? 'Amount must be greater than zero.'
                : 'يجب أن يكون المبلغ أكبر من صفر.',
            'INVALID_DEPOSIT' => $en
                ? 'Partial deposit must be greater than zero and strictly less than the total agreed amount.'
                : 'يجب أن يكون العربون أكبر من صفر وأقل من إجمالي المبلغ المتفق عليه.',
            'INVALID_EXECUTION_DURATION' => $en
                ? 'Execution duration must be between 1 and 4320 hours.'
                : 'يجب أن تتراوح مدة التنفيذ بين ساعة واحدة و4320 ساعة.',
            'FILE_REQUIRED' => $en
                ? 'Please attach the transfer receipt file.'
                : 'يرجى إرفاق ملف إيصال التحويل.',
            'FILE_TOO_LARGE' => $en
                ? 'Receipt file exceeds the 5 MB maximum limit.'
                : 'حجم ملف الإيصال يتجاوز الحد الأقصى المسموح به (5 ميجابايت).',
            'INVALID_FILE_TYPE' => $en
                ? 'Receipt file must be a valid JPG, PNG, WebP image, or PDF document.'
                : 'يجب أن يكون ملف الإيصال صورة صالحة (JPG أو PNG أو WebP) أو ملف PDF.',
            'INVALID_PAYMENT_METHOD' => $en
                ? 'Selected payment receiving method is invalid or inactive.'
                : 'وسيلة الدفع المختارة غير صالحة أو غير نشطة.',
            'REQUEST_NOT_ELIGIBLE', 'REQUEST_TERMINAL' => $en
                ? 'This payment action is not allowed for the current order status.'
                : 'لا يُسمح بهذا الإجراء المالي في حالة الطلب الحالية.',
            'FORBIDDEN' => $en
                ? 'You are not authorized to access or perform this payment action.'
                : 'غير مصرح لك بالوصول إلى بيانات الدفع هذه أو تنفيذ هذا الإجراء.',
            'NOT_FOUND' => $en
                ? 'Order or payment receipt was not found.'
                : 'الطلب أو إيصال الدفع غير موجود.',
            default => $en
                ? 'Please verify the submitted financial details and try again.'
                : 'يرجى التحقق من البيانات المالية المدخلة والمحاولة مرة أخرى.',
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
