<?php

namespace App\Http\Controllers;

use App\Services\ReviewService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class ReviewController
{
    public function __construct(
        private readonly ReviewService $reviews,
    ) {}

    /**
     * GET /api/v1/public/providers/{id}/reviews
     */
    public function publicByProvider(Request $request, string $id): JsonResponse
    {
        $result = $this->reviews->listPublicProviderReviews($id);
        if (! $result['ok']) {
            return $this->errorResponse($request, (int) $result['status'], (string) $result['errorCode']);
        }

        return $this->successResponse($request, [
            'reviews' => $result['reviews'],
            'summary' => $result['summary'],
        ], 200);
    }

    /**
     * POST /api/v1/reviews
     */
    public function store(Request $request): JsonResponse
    {
        $actorId = (string) $request->user()->getAuthIdentifier();
        $result = $this->reviews->createReview($actorId, $request->all());

        if (! $result['ok']) {
            return $this->errorResponse($request, (int) $result['status'], (string) $result['errorCode']);
        }

        return $this->successResponse($request, [
            'review' => $result['review'],
        ], 201);
    }

    /**
     * PATCH /api/v1/reviews/{id}
     */
    public function update(Request $request, string $id): JsonResponse
    {
        $actorId = (string) $request->user()->getAuthIdentifier();
        $result = $this->reviews->updateReview($actorId, $id, $request->all());

        if (! $result['ok']) {
            return $this->errorResponse($request, (int) $result['status'], (string) $result['errorCode']);
        }

        return $this->successResponse($request, [
            'review' => $result['review'],
        ], 200);
    }

    /**
     * DELETE /api/v1/reviews/{id}
     */
    public function destroy(Request $request, string $id): JsonResponse
    {
        $actorId = (string) $request->user()->getAuthIdentifier();
        $result = $this->reviews->deleteReview($actorId, $id);

        if (! $result['ok']) {
            return $this->errorResponse($request, (int) $result['status'], (string) $result['errorCode']);
        }

        return $this->successResponse($request, [
            'deletedId' => $result['deletedId'],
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
            'SELF_REVIEW' => $en
                ? 'Providers cannot review their own profile.'
                : 'لا يمكن لمقدّم الخدمة تقييم ملفه الشخصي.',
            'DUPLICATE_REVIEW' => $en
                ? 'A review has already been submitted for this completed order.'
                : 'تم إرسال تقييم مسبقًا لهذا الطلب المكتمل.',
            'ELIGIBILITY_FAILED' => $en
                ? 'Reviews are only allowed for your own completed service requests.'
                : 'يُسمح بالتقييم فقط لطلباتك المكتملة.',
            'PROVIDER_NOT_FOUND', 'NOT_FOUND' => $en
                ? 'The requested provider or review was not found.'
                : 'لم يتم العثور على مقدّم الخدمة أو التقييم المطلوب.',
            'FORBIDDEN' => $en
                ? 'You are not authorized to modify or delete this review.'
                : 'ليس لديك الصلاحية لتعديل هذا التقييم أو حذفه.',
            default => $en
                ? 'Please verify the rating (1-5) and comment (5-2000 characters).'
                : 'يرجى التحقق من التقييم (1 إلى 5) والتعليق (5 إلى 2000 حرف).',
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
