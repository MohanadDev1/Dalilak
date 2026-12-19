<?php

namespace App\Services;

use App\Support\ActorContext;
use App\Support\RealtimeBroadcaster;
use Illuminate\Database\ConnectionInterface;
use Throwable;

/**
 * R06 Verified Post-Completion Customer Reviews & Rating Summary Refresh (`F-041`, `T-REV-01`).
 *
 * Invariants:
 * - Strictly 1 review per completed `service_request` by its customer owner.
 * - Self-review by provider is unconditionally blocked (`403 SELF_REVIEW`).
 * - Incomplete / unowned requests are blocked both in PHP and PostgreSQL RLS/trigger (`check_review_eligibility`).
 * - Hidden reviews (`is_visible = false`) are excluded from public provider rating aggregates.
 * - Mutations invalidate public catalog provider/service/home caches immediately.
 */
final class ReviewService
{
    private const UUID_REGEX = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i';

    public function __construct(
        private readonly RealtimeBroadcaster $realtime,
    ) {}

    /**
     * Creates a verified review strictly tied to a completed service request (`POST /api/v1/reviews`).
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    public function createReview(string $actorId, array $input): array
    {
        $providerId = trim((string) ($input['provider_id'] ?? $input['providerId'] ?? ''));
        $requestId = trim((string) ($input['service_request_id'] ?? $input['serviceRequestId'] ?? ''));
        $ratingRaw = $input['rating'] ?? null;
        $comment = trim((string) ($input['comment'] ?? ''));

        if (! $this->isUuid($providerId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }
        if (! $this->isUuid($requestId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'ELIGIBILITY_FAILED'];
        }

        if (! is_numeric($ratingRaw) || (int) $ratingRaw != (float) $ratingRaw) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }
        $rating = (int) $ratingRaw;
        if ($rating < 1 || $rating > 5) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $commentLen = mb_strlen($comment, 'UTF-8');
        if ($commentLen < 5 || $commentLen > 2000) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            $result = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $actorId,
                $providerId,
                $requestId,
                $rating,
                $comment,
            ): array {
                $trust = TrustEngineService::evaluateCapabilityOnConnection($conn, 'submit_review');
                if (! $trust['allowed']) {
                    return [
                        'ok' => false,
                        'status' => 403,
                        'errorCode' => 'TRUST_RESTRICTION_BLOCKED',
                    ];
                }

                $provider = $conn->selectOne(
                    'SELECT id, slug, user_id FROM public.provider_profiles WHERE id = ?::uuid',
                    [$providerId],
                );
                if ($provider === null) {
                    return ['ok' => false, 'status' => 404, 'errorCode' => 'PROVIDER_NOT_FOUND'];
                }
                if ((string) $provider->user_id === $actorId) {
                    return ['ok' => false, 'status' => 403, 'errorCode' => 'SELF_REVIEW'];
                }

                $req = $conn->selectOne(
                    'SELECT id, customer_id, provider_id, status
                     FROM public.service_requests
                     WHERE id = ?::uuid',
                    [$requestId],
                );
                if (
                    $req === null
                    || (string) $req->customer_id !== $actorId
                    || (string) $req->provider_id !== $providerId
                    || (string) $req->status !== 'completed'
                ) {
                    return ['ok' => false, 'status' => 422, 'errorCode' => 'ELIGIBILITY_FAILED'];
                }

                $existing = $conn->selectOne(
                    'SELECT id FROM public.reviews WHERE service_request_id = ?::uuid LIMIT 1',
                    [$requestId],
                );
                if ($existing !== null) {
                    return ['ok' => false, 'status' => 409, 'errorCode' => 'DUPLICATE_REVIEW'];
                }

                $inserted = $conn->selectOne(
                    'INSERT INTO public.reviews (customer_id, provider_id, service_request_id, rating, comment, is_visible)
                     VALUES (?::uuid, ?::uuid, ?::uuid, ?::integer, ?, true)
                     RETURNING id, customer_id, provider_id, service_request_id, rating, comment, is_visible, created_at, updated_at',
                    [$actorId, $providerId, $requestId, $rating, $comment],
                );

                if ($inserted === null) {
                    return ['ok' => false, 'status' => 500, 'errorCode' => 'SAVE_FAILED'];
                }

                $profile = $conn->selectOne(
                    'SELECT id, full_name, avatar_url FROM public.public_profiles WHERE id = ?::uuid',
                    [$actorId],
                );

                return [
                    'ok' => true,
                    'status' => 201,
                    'review' => [
                        'id' => (string) $inserted->id,
                        'customer_id' => (string) $inserted->customer_id,
                        'provider_id' => (string) $inserted->provider_id,
                        'service_request_id' => $inserted->service_request_id !== null ? (string) $inserted->service_request_id : null,
                        'rating' => (int) $inserted->rating,
                        'comment' => (string) $inserted->comment,
                        'is_visible' => (bool) $inserted->is_visible,
                        'created_at' => (string) $inserted->created_at,
                        'updated_at' => (string) $inserted->updated_at,
                        'customer' => $profile !== null ? [
                            'id' => (string) $profile->id,
                            'full_name' => $profile->full_name !== null ? (string) $profile->full_name : null,
                            'avatar_url' => $profile->avatar_url !== null ? (string) $profile->avatar_url : null,
                        ] : null,
                    ],
                    '_providerSlug' => (string) $provider->slug,
                    '_providerUserId' => (string) $provider->user_id,
                ];
            });
        } catch (Throwable $e) {
            return $this->mapReviewException($e);
        }

        if (! $result['ok']) {
            return $result;
        }

        $providerSlug = $result['_providerSlug'] ?? null;
        $providerUserId = $result['_providerUserId'] ?? null;
        unset($result['_providerSlug'], $result['_providerUserId']);

        PublicCatalogService::invalidatePublicCatalogCaches();
        if (is_string($providerUserId)) {
            $this->realtime->notifyRecipientAfterCommit($providerUserId);
        }

        return $result;
    }

    /**
     * Updates an existing review strictly by its customer author (`PATCH /api/v1/reviews/{id}`).
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    public function updateReview(string $actorId, string $reviewId, array $input): array
    {
        if (! $this->isUuid($reviewId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            $result = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $actorId,
                $reviewId,
                $input,
            ): array {
                $existing = $conn->selectOne(
                    'SELECT id, customer_id, provider_id, service_request_id, rating, comment, is_visible
                     FROM public.reviews
                     WHERE id = ?::uuid',
                    [$reviewId],
                );
                if ($existing === null) {
                    return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
                }
                if ((string) $existing->customer_id !== $actorId) {
                    return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
                }

                $newRating = array_key_exists('rating', $input) && $input['rating'] !== null
                    ? $input['rating']
                    : (int) $existing->rating;
                if (! is_numeric($newRating) || (int) $newRating != (float) $newRating) {
                    return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
                }
                $rating = (int) $newRating;
                if ($rating < 1 || $rating > 5) {
                    return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
                }

                $newComment = array_key_exists('comment', $input) && $input['comment'] !== null
                    ? trim((string) $input['comment'])
                    : (string) $existing->comment;
                $len = mb_strlen($newComment, 'UTF-8');
                if ($len < 5 || $len > 2000) {
                    return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
                }

                $updated = $conn->selectOne(
                    'UPDATE public.reviews
                     SET rating = ?::integer, comment = ?, updated_at = timezone(\'utc\', now())
                     WHERE id = ?::uuid AND customer_id = ?::uuid
                     RETURNING id, customer_id, provider_id, service_request_id, rating, comment, is_visible, created_at, updated_at',
                    [$rating, $newComment, $reviewId, $actorId],
                );

                if ($updated === null) {
                    return ['ok' => false, 'status' => 500, 'errorCode' => 'SAVE_FAILED'];
                }

                $providerSlug = $conn->scalar(
                    'SELECT slug FROM public.provider_profiles WHERE id = ?::uuid',
                    [(string) $updated->provider_id],
                );

                $profile = $conn->selectOne(
                    'SELECT id, full_name, avatar_url FROM public.public_profiles WHERE id = ?::uuid',
                    [$actorId],
                );

                return [
                    'ok' => true,
                    'status' => 200,
                    'review' => [
                        'id' => (string) $updated->id,
                        'customer_id' => (string) $updated->customer_id,
                        'provider_id' => (string) $updated->provider_id,
                        'service_request_id' => $updated->service_request_id !== null ? (string) $updated->service_request_id : null,
                        'rating' => (int) $updated->rating,
                        'comment' => (string) $updated->comment,
                        'is_visible' => (bool) $updated->is_visible,
                        'created_at' => (string) $updated->created_at,
                        'updated_at' => (string) $updated->updated_at,
                        'customer' => $profile !== null ? [
                            'id' => (string) $profile->id,
                            'full_name' => $profile->full_name !== null ? (string) $profile->full_name : null,
                            'avatar_url' => $profile->avatar_url !== null ? (string) $profile->avatar_url : null,
                        ] : null,
                    ],
                    '_providerSlug' => is_string($providerSlug) ? $providerSlug : null,
                ];
            });
        } catch (Throwable $e) {
            return $this->mapReviewException($e);
        }

        if (! $result['ok']) {
            return $result;
        }

        $providerSlug = $result['_providerSlug'] ?? null;
        unset($result['_providerSlug']);
        PublicCatalogService::invalidatePublicCatalogCaches();

        return $result;
    }

    /**
     * Deletes a review strictly by its customer author or `reviews:manage` admin (`DELETE /api/v1/reviews/{id}`).
     *
     * @return array<string, mixed>
     */
    public function deleteReview(string $actorId, string $reviewId): array
    {
        if (! $this->isUuid($reviewId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            $result = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $actorId,
                $reviewId,
            ): array {
                $existing = $conn->selectOne(
                    'SELECT id, customer_id, provider_id FROM public.reviews WHERE id = ?::uuid',
                    [$reviewId],
                );
                if ($existing === null) {
                    return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
                }

                $isOwner = (string) $existing->customer_id === $actorId;
                $canModerate = ! $isOwner && (bool) $conn->scalar("SELECT public.has_admin_permission('reviews:manage')");
                if (! $isOwner && ! $canModerate) {
                    return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
                }

                $providerSlug = $conn->scalar(
                    'SELECT slug FROM public.provider_profiles WHERE id = ?::uuid',
                    [(string) $existing->provider_id],
                );

                $deleted = $isOwner
                    ? $conn->delete('DELETE FROM public.reviews WHERE id = ?::uuid AND customer_id = ?::uuid', [$reviewId, $actorId])
                    : $conn->delete('DELETE FROM public.reviews WHERE id = ?::uuid', [$reviewId]);

                if ($deleted !== 1) {
                    return ['ok' => false, 'status' => 500, 'errorCode' => 'DELETE_FAILED'];
                }

                return [
                    'ok' => true,
                    'status' => 200,
                    'deletedId' => $reviewId,
                    '_providerSlug' => is_string($providerSlug) ? $providerSlug : null,
                ];
            });
        } catch (Throwable $e) {
            return $this->mapReviewException($e);
        }

        if (! $result['ok']) {
            return $result;
        }

        $providerSlug = $result['_providerSlug'] ?? null;
        unset($result['_providerSlug']);
        PublicCatalogService::invalidatePublicCatalogCaches();

        return $result;
    }

    /**
     * @return array<string, mixed>
     */
    private function mapReviewException(Throwable $e): array
    {
        $msg = $e->getMessage();

        if (str_contains($msg, '23505') || str_contains($msg, 'duplicate key')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'DUPLICATE_REVIEW'];
        }
        if (str_contains($msg, 'self') || str_contains($msg, 'own profile')) {
            return ['ok' => false, 'status' => 403, 'errorCode' => 'SELF_REVIEW'];
        }
        if (str_contains($msg, 'completed') || str_contains($msg, 'eligible') || str_contains($msg, 'row-level security')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'ELIGIBILITY_FAILED'];
        }

        return ['ok' => false, 'status' => 422, 'errorCode' => 'SAVE_FAILED'];
    }

    /**
     * Public visible reviews + summary for a provider (`GET /api/v1/public/providers/{id}/reviews`, `dalilak_reader`).
     *
     * @return array<string, mixed>
     */
    public function listPublicProviderReviews(string $providerId): array
    {
        if (! $this->isUuid($providerId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $conn = \Illuminate\Support\Facades\DB::connection('pgsql');
        $rows = $conn->select(
            'SELECT r.id, r.customer_id, r.provider_id, r.service_request_id,
                    r.rating, r.comment, r.is_visible, r.created_at, r.updated_at,
                    p.full_name AS customer_full_name, p.avatar_url AS customer_avatar_url
             FROM public.reviews r
             LEFT JOIN public.public_profiles p ON p.id = r.customer_id
             WHERE r.provider_id = ?::uuid
               AND r.is_visible = true
             ORDER BY r.created_at DESC
             LIMIT 100',
            [$providerId],
        );

        $distribution = [1 => 0, 2 => 0, 3 => 0, 4 => 0, 5 => 0];
        $sum = 0;
        $reviews = [];
        foreach ($rows as $r) {
            $rating = max(1, min(5, (int) $r->rating));
            $distribution[$rating]++;
            $sum += $rating;
            $reviews[] = [
                'id' => (string) $r->id,
                'customer_id' => (string) $r->customer_id,
                'provider_id' => (string) $r->provider_id,
                'service_request_id' => $r->service_request_id !== null ? (string) $r->service_request_id : null,
                'rating' => $rating,
                'comment' => (string) $r->comment,
                'is_visible' => (bool) $r->is_visible,
                'created_at' => (string) $r->created_at,
                'updated_at' => (string) $r->updated_at,
                'customer' => [
                    'id' => (string) $r->customer_id,
                    'full_name' => $r->customer_full_name !== null ? (string) $r->customer_full_name : null,
                    'avatar_url' => $r->customer_avatar_url !== null ? (string) $r->customer_avatar_url : null,
                ],
            ];
        }

        $total = count($reviews);

        return [
            'ok' => true,
            'status' => 200,
            'reviews' => $reviews,
            'summary' => [
                'averageRating' => $total > 0 ? round($sum / $total, 1) : 0,
                'totalReviews' => $total,
                'ratingDistribution' => $distribution,
            ],
        ];
    }

    private function isUuid(string $value): bool
    {
        return preg_match(self::UUID_REGEX, trim($value)) === 1;
    }
}
