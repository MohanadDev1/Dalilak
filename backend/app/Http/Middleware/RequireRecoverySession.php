<?php

namespace App\Http\Middleware;

use App\Models\PersonalAccessToken;
use App\Models\User;
use App\Services\AuthAccountService;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

final class RequireRecoverySession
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
            return $this->error($requestId, 401, 'SESSION_EXPIRED', $en
                ? 'Password recovery session is missing or expired.'
                : 'جلسة استعادة كلمة المرور غير موجودة أو منتهية الصلاحية.');
        }

        $accessToken = PersonalAccessToken::findToken($bearer);
        if ($accessToken === null) {
            return $this->error($requestId, 401, 'SESSION_EXPIRED', $en
                ? 'Password recovery session is missing or expired.'
                : 'جلسة استعادة كلمة المرور غير موجودة أو منتهية الصلاحية.');
        }

        if ($accessToken->expires_at !== null && $accessToken->expires_at->isPast()) {
            $accessToken->delete();

            return $this->error($requestId, 401, 'SESSION_EXPIRED', $en
                ? 'Password recovery session has expired. Request a new code.'
                : 'انتهت صلاحية جلسة استعادة كلمة المرور. يرجى طلب رمز جديد.');
        }

        // Only explicitly scoped `auth:reset-password` tokens may reset a password here
        if (! $accessToken->can(AuthAccountService::RECOVERY_ABILITY)) {
            return $this->error($requestId, 403, 'FORBIDDEN', $en
                ? 'A valid password recovery session token is required.'
                : 'يتطلب هذا الإجراء رمز جلسة استعادة كلمة مرور صالحًا.');
        }

        $user = $accessToken->tokenable;
        if (! $user instanceof User) {
            return $this->error($requestId, 401, 'SESSION_EXPIRED', $en
                ? 'Password recovery session is invalid.'
                : 'جلسة استعادة كلمة المرور غير صالحة.');
        }

        // Fail-Closed: suspended/inactive/missing-profile accounts cannot reset password
        $state = $this->accounts->getAccountState($user->id);
        if (! $this->accounts->isAccountActive($state)) {
            $this->accounts->revokeAllSessions($user->id);

            return $this->error($requestId, 403, 'ACCOUNT_DEACTIVATED', $en
                ? 'This account has been deactivated or suspended.'
                : 'تم تعطيل هذا الحساب أو إيقافه.');
        }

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
