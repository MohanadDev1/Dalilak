<?php

namespace App\Http\Middleware;

use App\Models\PersonalAccessToken;
use App\Models\User;
use App\Services\AuthAccountService;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Resolves an optional active standard session (`auth:session`) on public endpoints
 * that support authenticated owner preview or user-scoped RLS reads without requiring
 * authentication for public visitors.
 *
 * Invalid, expired, suspended, or recovery-only tokens are safely treated as guest
 * (never unlocking unpublished content or private fields).
 */
final class ResolveOptionalActiveSession
{
    public function __construct(
        private readonly AuthAccountService $accounts,
    ) {}

    public function handle(Request $request, Closure $next): Response
    {
        $request->attributes->set('optional_actor_id', null);
        $request->attributes->set('optional_is_admin', false);

        $plainToken = $request->bearerToken();
        if ($plainToken === null || trim($plainToken) === '') {
            return $next($request);
        }

        try {
            /** @var PersonalAccessToken|null $accessToken */
            $accessToken = PersonalAccessToken::findToken($plainToken);
            if ($accessToken === null) {
                return $next($request);
            }

            if ($accessToken->expires_at !== null && $accessToken->expires_at->isPast()) {
                return $next($request);
            }

            if (! $accessToken->can(AuthAccountService::SESSION_ABILITY) || $accessToken->can(AuthAccountService::RECOVERY_ABILITY)) {
                return $next($request);
            }

            $user = $accessToken->tokenable;
            if (! $user instanceof User) {
                return $next($request);
            }

            $state = $this->accounts->getAccountState($user->id);
            if (! $this->accounts->isAccountActive($state)) {
                return $next($request);
            }

            $summary = $this->accounts->buildAccountSummary($state);
            $request->attributes->set('optional_actor_id', $user->id);
            $request->attributes->set('optional_is_admin', (bool) ($summary['isAdmin'] ?? false));
        } catch (\Throwable) {
            // Fail closed to guest if token resolution fails
            $request->attributes->set('optional_actor_id', null);
            $request->attributes->set('optional_is_admin', false);
        }

        return $next($request);
    }
}
