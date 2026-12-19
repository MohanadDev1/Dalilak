<?php

namespace App\Http\Controllers;

use App\Models\PersonalAccessToken;
use App\Models\User;
use App\Services\AiCustomerAssistantService;
use App\Services\AiProviderAssistantService;
use App\Services\AiRecommendationService;
use App\Services\AuthAccountService;
use App\Support\Ai\AiRateLimiter;
use App\Support\Ai\AiServiceException;
use App\Support\Ai\AiUsageService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpFoundation\StreamedResponse;
use Throwable;

/**
 * R09 AI Ecosystem API Controller (`F-066`..`F-069`).
 *
 * Exposes all 10 versioned `/api/v1/ai/*` endpoints for Next.js BFF & future Flutter clients:
 * - Customer Assistant (JSON + real-time NDJSON streaming with `X-Accel-Buffering: no`)
 * - Disabled Conversation Persistence Stubs (baseline parity)
 * - Recommendations Engine (DB-grounded 10-factor Bayesian + optional OpenRouter re-rank)
 * - 5 Provider Writing & Operations Assistant endpoints
 */
final class AiController extends Controller
{
    private const UUID_REGEX = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i';

    public function __construct(
        private readonly AiCustomerAssistantService $customerAssistant,
        private readonly AiProviderAssistantService $providerAssistant,
        private readonly AiRecommendationService $recommendations,
        private readonly AiRateLimiter $rateLimiter,
        private readonly AiUsageService $usage,
        private readonly AuthAccountService $accounts,
    ) {}

    /**
     * POST /api/v1/ai/customer/chat
     */
    public function customerChat(Request $request): Response
    {
        $body = $request->all();
        $locale = ($body['locale'] ?? 'ar') === 'en' ? 'en' : 'ar';
        $rateHeaders = [];

        try {
            $actor = $this->resolveOptionalActor($request);
            $rl = $this->rateLimiter->check('customer_chat', $actor['userId'] ?? null, $request);
            $rateHeaders = $rl['headers'];

            if (! $rl['allowed']) {
                $this->usage->recordUsageLog([
                    'userId' => $actor['userId'] ?? null,
                    'actorScope' => $actor !== null ? 'customer' : 'guest',
                    'feature' => 'customer_chat',
                    'status' => 'rate_limited',
                    'locale' => $locale,
                ]);

                throw new AiServiceException(
                    'AI_RATE_LIMITED',
                    'Rate limit exceeded for AI Customer Assistant.',
                    429,
                    null,
                    $rl['resetSeconds'],
                );
            }

            $streamRequested = ($body['stream'] ?? false) === true;

            if ($streamRequested) {
                return $this->streamCustomerChat($body, $actor, $locale, $rateHeaders);
            }

            $result = $this->customerAssistant->processTurn($body, $actor);

            return $this->okJson($result, 200, $rateHeaders);
        } catch (Throwable $e) {
            return $this->errorJson($e, $locale, $rateHeaders);
        }
    }

    /**
     * GET /api/v1/ai/customer/conversations
     */
    public function listConversations(Request $request): JsonResponse
    {
        $user = $request->user();
        if (! $user instanceof User) {
            return $this->errorJson(new AiServiceException('AI_UNAUTHORIZED', 'Sign in to view saved AI conversations.', 401), 'ar');
        }

        $conversations = $this->customerAssistant->listConversations($user->id);

        return $this->okJson(['conversations' => $conversations]);
    }

    /**
     * GET /api/v1/ai/customer/conversations/{id}
     */
    public function showConversation(Request $request, string $id): JsonResponse
    {
        $user = $request->user();
        if (! $user instanceof User) {
            return $this->errorJson(new AiServiceException('AI_UNAUTHORIZED', 'Authentication required.', 401), 'ar');
        }
        if (preg_match(self::UUID_REGEX, $id) !== 1) {
            return $this->errorJson(new AiServiceException('AI_INVALID_INPUT', 'Invalid conversation ID.', 400), 'ar');
        }

        $detail = $this->customerAssistant->getConversation($user->id, $id);
        if ($detail === null) {
            return response()->json([
                'success' => false,
                'error' => [
                    'code' => 'AI_FORBIDDEN',
                    'message' => 'Conversation not found.',
                ],
            ], 404)->header('Cache-Control', 'no-store');
        }

        return $this->okJson($detail);
    }

    /**
     * DELETE /api/v1/ai/customer/conversations/{id}
     */
    public function deleteConversation(Request $request, string $id): JsonResponse
    {
        $user = $request->user();
        if (! $user instanceof User) {
            return $this->errorJson(new AiServiceException('AI_UNAUTHORIZED', 'Authentication required.', 401), 'ar');
        }
        if (preg_match(self::UUID_REGEX, $id) !== 1) {
            return $this->errorJson(new AiServiceException('AI_INVALID_INPUT', 'Invalid conversation ID.', 400), 'ar');
        }

        $deleted = $this->customerAssistant->deleteConversation($user->id, $id);

        return $this->okJson(['deleted' => $deleted]);
    }

    /**
     * POST /api/v1/ai/recommendations
     */
    public function recommend(Request $request): JsonResponse
    {
        $body = $request->all();
        $locale = ($body['locale'] ?? 'ar') === 'en' ? 'en' : 'ar';
        $rateHeaders = [];

        try {
            $actor = $this->resolveOptionalActor($request);
            $rl = $this->rateLimiter->check('recommendation_rerank', $actor['userId'] ?? null, $request);
            $rateHeaders = $rl['headers'];

            if (! $rl['allowed']) {
                throw new AiServiceException(
                    'AI_RATE_LIMITED',
                    'Rate limit exceeded for recommendations.',
                    429,
                    null,
                    $rl['resetSeconds'],
                );
            }

            if (isset($body['queryText']) && is_string($body['queryText']) && mb_strlen($body['queryText'], 'UTF-8') > 300) {
                throw new AiServiceException('AI_INPUT_TOO_LONG', 'Recommendation query text is too long.');
            }

            $actorScope = $actor === null ? 'guest' : ($actor['isAdmin'] ? 'admin' : ($actor['hasProviderProfile'] ? 'provider' : 'customer'));
            $result = $this->recommendations->recommend(
                $body,
                $locale,
                true,
                $actor['userId'] ?? null,
                $actorScope,
            );

            return $this->okJson($result, 200, $rateHeaders);
        } catch (Throwable $e) {
            return $this->errorJson($e, $locale, $rateHeaders);
        }
    }

    /**
     * POST /api/v1/ai/provider/service-draft
     */
    public function serviceDraft(Request $request): JsonResponse
    {
        return $this->handleProviderEndpoint(
            $request,
            'service_draft',
            fn (string $userId, array $body): array => $this->providerAssistant->serviceDraft($userId, $body),
        );
    }

    /**
     * POST /api/v1/ai/provider/category-check
     */
    public function categoryCheck(Request $request): JsonResponse
    {
        return $this->handleProviderEndpoint(
            $request,
            'category_check',
            fn (string $userId, array $body): array => $this->providerAssistant->categoryCheck($userId, $body),
        );
    }

    /**
     * POST /api/v1/ai/provider/refine-description
     */
    public function refineDescription(Request $request): JsonResponse
    {
        return $this->handleProviderEndpoint(
            $request,
            'description_refine',
            fn (string $userId, array $body): array => $this->providerAssistant->refineDescription($userId, $body),
        );
    }

    /**
     * POST /api/v1/ai/provider/profile-improve
     */
    public function profileImprove(Request $request): JsonResponse
    {
        return $this->handleProviderEndpoint(
            $request,
            'profile_improve',
            fn (string $userId, array $body): array => $this->providerAssistant->profileImprove($userId, $body),
        );
    }

    /**
     * POST /api/v1/ai/provider/suggest-reply
     */
    public function suggestReply(Request $request): JsonResponse
    {
        return $this->handleProviderEndpoint(
            $request,
            'reply_suggest',
            fn (string $userId, array $body): array => $this->providerAssistant->suggestReply($userId, $body),
        );
    }

    /**
     * @param  callable(string, array<string, mixed>): array<string, mixed>  $handler
     */
    private function handleProviderEndpoint(Request $request, string $feature, callable $handler): JsonResponse
    {
        $body = $request->all();
        $locale = ($body['locale'] ?? 'ar') === 'en' ? 'en' : 'ar';
        $rateHeaders = [];

        try {
            $user = $request->user();
            if (! $user instanceof User) {
                throw new AiServiceException('AI_UNAUTHORIZED', 'Authentication is required for provider AI tools.', 401);
            }

            $rl = $this->rateLimiter->check($feature, $user->id, $request);
            $rateHeaders = $rl['headers'];

            if (! $rl['allowed']) {
                $this->usage->recordUsageLog([
                    'userId' => $user->id,
                    'actorScope' => 'provider',
                    'feature' => $feature,
                    'status' => 'rate_limited',
                    'locale' => $locale,
                ]);
                throw new AiServiceException('AI_RATE_LIMITED', 'Rate limit exceeded for AI Provider Assistant.', 429, null, $rl['resetSeconds']);
            }

            $result = $handler($user->id, $body);

            return $this->okJson($result, 200, $rateHeaders);
        } catch (Throwable $e) {
            return $this->errorJson($e, $locale, $rateHeaders);
        }
    }

    /**
     * Real-time NDJSON (`application/x-ndjson; charset=utf-8`) streaming response for Customer AI Chat.
     *
     * @param  array<string, mixed>  $body
     * @param  array{userId: string, isAdmin: bool, hasProviderProfile: bool}|null  $actor
     * @param  array<string, string>  $rateHeaders
     */
    private function streamCustomerChat(array $body, ?array $actor, string $locale, array $rateHeaders): StreamedResponse
    {
        $headers = array_merge($rateHeaders, [
            'Content-Type' => 'application/x-ndjson; charset=utf-8',
            'Cache-Control' => 'no-store',
            'X-Accel-Buffering' => 'no',
        ]);

        return response()->stream(function () use ($body, $actor, $locale): void {
            $writeLine = static function (array $payload): void {
                if (connection_aborted() !== 0) {
                    return;
                }
                echo (json_encode($payload, JSON_UNESCAPED_UNICODE) ?: '{}')."\n";
                if (ob_get_level() > 0) {
                    @ob_flush();
                }
                @flush();
            };

            try {
                $result = $this->customerAssistant->processTurn(
                    $body,
                    $actor,
                    onProgress: static function (array $ev) use ($writeLine): void {
                        $line = ['type' => 'status', 'phase' => $ev['phase']];
                        if (! empty($ev['toolName'])) {
                            $line['toolName'] = $ev['toolName'];
                        }
                        $writeLine($line);
                    },
                    onTokenDelta: static function (string $delta) use ($writeLine): void {
                        $writeLine(['type' => 'delta', 'text' => $delta]);
                    },
                );

                $writeLine([
                    'type' => 'done',
                    'success' => true,
                    'data' => $result,
                ]);
            } catch (Throwable $err) {
                $aiErr = $err instanceof AiServiceException
                    ? $err
                    : new AiServiceException('AI_UPSTREAM_ERROR', 'Unexpected AI streaming error.');

                $errPayload = [
                    'code' => $aiErr->errorCode,
                    'message' => AiServiceException::localizedMessage($aiErr->errorCode, $locale),
                ];
                if ($aiErr->retryAfterSeconds !== null) {
                    $errPayload['retryAfterSeconds'] = $aiErr->retryAfterSeconds;
                }

                $writeLine([
                    'type' => 'error',
                    'success' => false,
                    'error' => $errPayload,
                ]);
            }
        }, 200, $headers);
    }

    /**
     * Resolves an optional Sanctum Bearer session for public-or-authenticated AI routes.
     * Fails closed (`403 AI_FORBIDDEN`) if an authenticated user's account is suspended.
     *
     * @return array{userId: string, isAdmin: bool, hasProviderProfile: bool}|null
     */
    private function resolveOptionalActor(Request $request): ?array
    {
        $bearer = $request->bearerToken();
        if (! is_string($bearer) || trim($bearer) === '') {
            return null;
        }

        $accessToken = PersonalAccessToken::findToken($bearer);
        if ($accessToken === null) {
            return null;
        }
        if ($accessToken->expires_at !== null && $accessToken->expires_at->isPast()) {
            return null;
        }
        if (! $accessToken->can(AuthAccountService::SESSION_ABILITY)) {
            return null;
        }
        $user = $accessToken->tokenable;
        if (! $user instanceof User) {
            return null;
        }

        $state = $this->accounts->getAccountState($user->id);
        if (! $this->accounts->isAccountActive($state)) {
            throw new AiServiceException('AI_FORBIDDEN', 'Suspended accounts cannot access AI assistants.', 403);
        }

        $adminSummary = is_array($state['adminRoleSummary'] ?? null) ? $state['adminRoleSummary'] : null;
        $isAdmin = ($state['isAdmin'] ?? false) === true || ($adminSummary !== null && ($adminSummary['isActive'] ?? false) === true);

        return [
            'userId' => $user->id,
            'isAdmin' => $isAdmin,
            'hasProviderProfile' => ($state['hasProviderProfile'] ?? false) === true || ! empty($state['providerProfile']),
        ];
    }

    /**
     * @param  array<string, mixed>  $data
     * @param  array<string, string>  $extraHeaders
     */
    private function okJson(array $data, int $status = 200, array $extraHeaders = []): JsonResponse
    {
        $res = response()->json([
            'success' => true,
            'data' => $data,
        ], $status)->header('Cache-Control', 'no-store');

        foreach ($extraHeaders as $k => $v) {
            $res->header($k, $v);
        }

        return $res;
    }

    /**
     * @param  array<string, string>  $extraHeaders
     */
    private function errorJson(Throwable $error, string $locale, array $extraHeaders = []): JsonResponse
    {
        $aiErr = $error instanceof AiServiceException
            ? $error
            : new AiServiceException('AI_UPSTREAM_ERROR', 'Unexpected AI error.');

        $errObj = [
            'code' => $aiErr->errorCode,
            'message' => AiServiceException::localizedMessage($aiErr->errorCode, $locale),
        ];
        if ($aiErr->retryAfterSeconds !== null) {
            $errObj['retryAfterSeconds'] = $aiErr->retryAfterSeconds;
        }
        foreach ($aiErr->extra as $k => $v) {
            $errObj[$k] = $v;
        }

        $res = response()->json([
            'success' => false,
            'error' => $errObj,
        ], $aiErr->statusCode)->header('Cache-Control', 'no-store');

        if ($aiErr->retryAfterSeconds !== null) {
            $res->header('Retry-After', (string) $aiErr->retryAfterSeconds);
        }
        foreach ($extraHeaders as $k => $v) {
            $res->header($k, $v);
        }

        return $res;
    }
}
