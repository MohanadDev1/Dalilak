<?php

namespace App\Http\Middleware;

use App\Models\PersonalAccessToken;
use App\Models\User;
use App\Services\AuthAccountService;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

final class RequireActiveSession
{
    public function __construct(
        private readonly AuthAccountService $accounts,
    ) {}

    public function handle(Request $request, Closure $next): Response
    {
        $en = $request->getPreferredLanguage(['ar', 'en']) === 'en';
        $requestId = (string) ($request->attributes->get('request_id') ?? '');

        $bearer = $request->bearerToken();
        if (! is_string($bearer) || trim($bearer) === '') {
            return $this->error($requestId, 401, 'UNAUTHORIZED', $en
                ? 'Authentication is required.'
                : 'يجب تسجيل الدخول للمتابعة.');
        }

        $accessToken = PersonalAccessToken::findToken($bearer);
        if ($accessToken === null) {
            return $this->error($requestId, 401, 'SESSION_EXPIRED', $en
                ? 'Your session has expired. Please sign in again.'
                : 'انتهت صلاحية الجلسة. يرجى تسجيل الدخول مرة أخرى.');
        }

        if ($accessToken->expires_at !== null && $accessToken->expires_at->isPast()) {
            $accessToken->delete();

            return $this->error($requestId, 401, 'SESSION_EXPIRED', $en
                ? 'Your session has expired. Please sign in again.'
                : 'انتهت صلاحية الجلسة. يرجى تسجيل الدخول مرة أخرى.');
        }

        // Strict token scope isolation: recovery tokens (`auth:reset-password`) can NEVER access normal routes!
        if (! $accessToken->can(AuthAccountService::SESSION_ABILITY)) {
            return $this->error($requestId, 403, 'RECOVERY_TOKEN_FORBIDDEN', $en
                ? 'Password recovery token cannot access standard account routes.'
                : 'لا يمكن استخدام رمز استعادة كلمة المرور للوصول إلى المسارات الاعتيادية.');
        }

        $user = $accessToken->tokenable;
        if (! $user instanceof User) {
            return $this->error($requestId, 401, 'SESSION_EXPIRED', $en
                ? 'Your session has expired. Please sign in again.'
                : 'انتهت صلاحية الجلسة. يرجى تسجيل الدخول مرة أخرى.');
        }

        // Fail-Closed: missing, inactive, suspended, or banned accounts immediately lose all active tokens
        $state = $this->accounts->getAccountState($user->id);
        if (! $this->accounts->isAccountActive($state)) {
            $this->accounts->revokeAllSessions($user->id);

            return $this->error($requestId, 403, 'ACCOUNT_DEACTIVATED', $en
                ? 'This account has been deactivated or suspended.'
                : 'تم تعطيل هذا الحساب أو إيقافه.');
        }

        $accessToken->forceFill(['last_used_at' => now()->utc()])->save();
        $user->withAccessToken($accessToken);

        $request->setUserResolver(static fn (): User => $user);
        $request->attributes->set('auth_account_state', $state);
        $request->attributes->set('auth_access_token', $accessToken);

        return $next($request);
    }

    private function error(string $requestId, int $status, string $code, string $message): Response
    {
        return response()->json([
            'success' => false,
            'error' => [
                'code' => $code,
                'message' => $message,
            ],
            'meta' => [
                'requestId' => $requestId,
            ],
        ], $status)->header('Cache-Control', 'no-store, max-age=0');
    }
}
