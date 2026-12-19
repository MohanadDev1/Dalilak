<?php

namespace App\Http\Controllers;

use App\Services\AdminOrdersDisputesTrustPaymentsReviewsService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class AdminOrdersDisputesTrustPaymentsReviewsController
{
    public function __construct(
        private readonly AdminOrdersDisputesTrustPaymentsReviewsService $service,
    ) {}

    // --- F-058: Service Requests Oversight ---

    public function listRequests(Request $request): JsonResponse
    {
        $res = $this->service->listRequests((string) $request->user()->getAuthIdentifier(), [
            'search' => $request->query('search', $request->query('q')),
            'status' => $request->query('status', 'all'),
            'expiryState' => $request->query('expiryState', 'all'),
            'customerId' => $request->query('customerId'),
            'providerId' => $request->query('providerId'),
            'dateFrom' => $request->query('dateFrom'),
            'dateTo' => $request->query('dateTo'),
            'page' => (int) $request->query('page', '1'),
            'pageSize' => (int) $request->query('pageSize', '20'),
        ]);

        return $res['ok']
            ? $this->ok($request, ['payload' => $res['payload'], 'page' => $res['page'], 'pageSize' => $res['pageSize']])
            : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function getRequestDetail(Request $request, string $id): JsonResponse
    {
        $res = $this->service->getRequestDetail((string) $request->user()->getAuthIdentifier(), $id);

        return $res['ok'] ? $this->ok($request, ['detail' => $res['detail']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function forceCancelRequest(Request $request, string $id): JsonResponse
    {
        $res = $this->service->forceCancelRequest(
            (string) $request->user()->getAuthIdentifier(),
            $id,
            (string) $request->input('reason', ''),
        );

        return $res['ok'] ? $this->ok($request, ['result' => $res['result']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function setEvidenceHold(Request $request, string $id): JsonResponse
    {
        $res = $this->service->setEvidenceHold(
            (string) $request->user()->getAuthIdentifier(),
            $id,
            (bool) $request->input('hold', false),
            (string) $request->input('reason', ''),
        );

        return $res['ok'] ? $this->ok($request, ['result' => $res['holdState'] ?? []]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    // --- F-059: Disputes & Safety Reports ---

    public function listDisputes(Request $request): JsonResponse
    {
        $res = $this->service->listDisputes((string) $request->user()->getAuthIdentifier(), [
            'status' => $request->query('status'),
            'priority' => $request->query('priority'),
            'search' => $request->query('search', $request->query('q')),
            'assignedToMe' => filter_var($request->query('assignedToMe', 'false'), FILTER_VALIDATE_BOOLEAN),
            'page' => (int) $request->query('page', '1'),
            'pageSize' => (int) $request->query('pageSize', '20'),
        ]);

        return $res['ok'] ? $this->ok($request, ['queue' => $res['queue']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function getDisputeDetail(Request $request, string $id): JsonResponse
    {
        $res = $this->service->getDisputeDetail((string) $request->user()->getAuthIdentifier(), $id);

        return $res['ok'] ? $this->ok($request, ['detail' => $res['detail']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function manageDispute(Request $request, string $id): JsonResponse
    {
        $res = $this->service->manageDispute(
            (string) $request->user()->getAuthIdentifier(),
            $id,
            (string) $request->input('action', ''),
            is_string($request->input('priority')) ? $request->input('priority') : null,
            is_string($request->input('assignedAdminId')) ? $request->input('assignedAdminId') : null,
            is_string($request->input('note')) ? $request->input('note') : null,
        );

        return $res['ok'] ? $this->ok($request, ['result' => $res['result']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function resolveDispute(Request $request, string $id): JsonResponse
    {
        $res = $this->service->resolveDispute(
            (string) $request->user()->getAuthIdentifier(),
            $id,
            (string) $request->input('resolutionOutcome', ''),
            (string) $request->input('resolutionNote', ''),
            (bool) $request->input('keepEvidenceHold', false),
            is_string($request->input('findingsSummary')) ? $request->input('findingsSummary') : null,
            is_string($request->input('participantVisibleReason')) ? $request->input('participantVisibleReason') : null,
        );

        return $res['ok'] ? $this->ok($request, ['resolution' => $res['resolution']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function decideDisputeAppeal(Request $request, string $id): JsonResponse
    {
        $res = $this->service->decideDisputeAppeal(
            (string) $request->user()->getAuthIdentifier(),
            $id,
            (string) $request->input('appealDecision', ''),
            (string) $request->input('decisionNote', ''),
            (bool) $request->input('confirmSoleReviewer', false),
        );

        return $res['ok'] ? $this->ok($request, ['appeal' => $res['appealDecision'] ?? []]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function listSafetyReports(Request $request): JsonResponse
    {
        $res = $this->service->listSafetyReports((string) $request->user()->getAuthIdentifier(), [
            'status' => $request->query('status'),
            'priority' => $request->query('priority'),
            'search' => $request->query('search', $request->query('q')),
            'page' => (int) $request->query('page', '1'),
            'pageSize' => (int) $request->query('pageSize', '20'),
        ]);

        return $res['ok'] ? $this->ok($request, ['queue' => $res['queue']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function manageSafetyReport(Request $request, string $id): JsonResponse
    {
        $res = $this->service->manageSafetyReport(
            (string) $request->user()->getAuthIdentifier(),
            $id,
            (string) $request->input('status', ''),
            is_string($request->input('resolutionAction')) ? $request->input('resolutionAction') : null,
            is_string($request->input('findingsSummary')) ? $request->input('findingsSummary') : null,
            is_string($request->input('participantVisibleReason')) ? $request->input('participantVisibleReason') : null,
            is_string($request->input('internalNote')) ? $request->input('internalNote') : null,
        );

        return $res['ok'] ? $this->ok($request, ['report' => $res['report']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    // --- F-060: Trust Ledger & Policy ---

    public function listTrustLedger(Request $request): JsonResponse
    {
        /** @var array<string, mixed> $admin */
        $admin = (array) $request->attributes->get('admin_context', []);
        $res = $this->service->listTrustLedger((string) $request->user()->getAuthIdentifier(), $admin, [
            'view' => $request->query('view', 'ledger'),
            'filter' => $request->query('filter', 'all'),
            'search' => $request->query('search', $request->query('q')),
            'page' => (int) $request->query('page', '1'),
            'pageSize' => (int) $request->query('pageSize', '20'),
        ]);

        if (! $res['ok']) {
            return $this->error($request, (int) $res['status'], (string) $res['errorCode']);
        }

        unset($res['ok'], $res['status']);

        return $this->ok($request, $res);
    }

    public function recordTrustViolation(Request $request): JsonResponse
    {
        $res = $this->service->recordTrustViolation((string) $request->user()->getAuthIdentifier(), $request->all());

        return $res['ok'] ? $this->ok($request, ['violation' => $res['violation']], 201) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function approveTrustViolation(Request $request, string $id): JsonResponse
    {
        $res = $this->service->approveTrustViolation(
            (string) $request->user()->getAuthIdentifier(),
            $id,
            (string) $request->input('decision', ''),
            (string) $request->input('reason', ''),
        );

        return $res['ok'] ? $this->ok($request, ['result' => $res['approval'] ?? []]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function reverseTrustViolation(Request $request, string $id): JsonResponse
    {
        $res = $this->service->reverseTrustViolation(
            (string) $request->user()->getAuthIdentifier(),
            $id,
            (string) $request->input('reversalReason', $request->input('reason', '')),
        );

        return $res['ok'] ? $this->ok($request, ['reversal' => $res['reversal']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function decideTrustAppeal(Request $request, string $id): JsonResponse
    {
        $res = $this->service->decideTrustAppeal(
            (string) $request->user()->getAuthIdentifier(),
            $id,
            (string) $request->input('appealDecision', ''),
            (string) $request->input('decisionNote', ''),
        );

        return $res['ok'] ? $this->ok($request, ['appeal' => $res['appealDecision'] ?? []]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function getTrustPolicy(Request $request): JsonResponse
    {
        $res = $this->service->getTrustPolicy((string) $request->user()->getAuthIdentifier());

        return $res['ok'] ? $this->ok($request, ['policy' => $res['policy']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function updateTrustPolicy(Request $request): JsonResponse
    {
        $res = $this->service->updateTrustPolicy((string) $request->user()->getAuthIdentifier(), $request->all());

        return $res['ok'] ? $this->ok($request, ['policy' => $res['policy']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    // --- F-061: Strictly Read-Only Payments Oversight ---

    public function listPayments(Request $request): JsonResponse
    {
        $res = $this->service->listPayments((string) $request->user()->getAuthIdentifier(), [
            'search' => $request->query('search', $request->query('q')),
            'status' => $request->query('status', 'all'),
            'currency' => $request->query('currency', 'ALL'),
            'overdueOnly' => filter_var($request->query('overdueOnly', 'false'), FILTER_VALIDATE_BOOLEAN),
            'dateFrom' => $request->query('dateFrom'),
            'dateTo' => $request->query('dateTo'),
            'page' => (int) $request->query('page', '1'),
            'pageSize' => (int) $request->query('pageSize', '20'),
        ]);

        return $res['ok'] ? $this->ok($request, ['payments' => $res['payments']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function getPaymentDetail(Request $request, string $id): JsonResponse
    {
        $res = $this->service->getPaymentDetail((string) $request->user()->getAuthIdentifier(), $id);

        return $res['ok'] ? $this->ok($request, ['detail' => $res['detail']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    // --- F-062: Reviews Moderation ---

    public function listReviews(Request $request): JsonResponse
    {
        $res = $this->service->listReviews((string) $request->user()->getAuthIdentifier(), [
            'search' => $request->query('search', $request->query('q')),
            'rating' => $request->query('rating'),
            'visibility' => $request->query('visibility', 'all'),
            'providerId' => $request->query('providerId'),
            'customerId' => $request->query('customerId'),
            'page' => (int) $request->query('page', '1'),
            'pageSize' => (int) $request->query('pageSize', '20'),
        ]);

        return $res['ok']
            ? $this->ok($request, ['payload' => $res['payload'], 'page' => $res['page'], 'pageSize' => $res['pageSize']])
            : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function setReviewVisibility(Request $request, string $id): JsonResponse
    {
        $res = $this->service->setReviewVisibility(
            (string) $request->user()->getAuthIdentifier(),
            $id,
            (bool) $request->input('isVisible', false),
            is_string($request->input('reason')) ? $request->input('reason') : null,
        );

        return $res['ok'] ? $this->ok($request, ['result' => $res['result']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function deleteReview(Request $request, string $id): JsonResponse
    {
        $reason = (string) ($request->input('reason') ?? $request->query('reason') ?? '');
        $res = $this->service->deleteReview((string) $request->user()->getAuthIdentifier(), $id, $reason);

        return $res['ok'] ? $this->ok($request, ['result' => $res['result']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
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

    private function error(Request $request, int $status, string $code): JsonResponse
    {
        $en = $request->getPreferredLanguage(['ar', 'en']) === 'en';

        return response()->json([
            'success' => false,
            'error' => [
                'code' => $code,
                'message' => $en ? 'Administrative operation failed: '.$code : 'تعذّر تنفيذ الإجراء الإداري: '.$code,
            ],
            'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
        ], $status)->header('Cache-Control', 'no-store, max-age=0');
    }
}
