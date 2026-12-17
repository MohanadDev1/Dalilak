<?php

namespace App\Http\Middleware;

use App\Support\TrustedClientIp;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

final class RequireInternalProbeAccess
{
    private const PLACEHOLDER_TOKENS = [
        'changeme',
        'your-internal-health-token-here',
        'replace-me',
    ];

    public function handle(Request $request, Closure $next): Response
    {
        $configured = trim((string) config('dalilak.internal_health_token', ''));
        $hasValidToken = strlen($configured) >= 16
            && ! in_array(strtolower($configured), self::PLACEHOLDER_TOKENS, true);

        if ($hasValidToken) {
            $provided = $this->extractProvidedToken($request);
            if ($provided === null || ! hash_equals($configured, $provided)) {
                return $this->deny($request);
            }

            return $next($request);
        }

        // Without an explicit internal token, strictly allow direct loopback in local/testing only.
        if (! app()->environment('local', 'testing')) {
            return $this->deny($request);
        }

        $remoteAddr = (string) ($request->server('REMOTE_ADDR') ?? $request->ip() ?? '');
        if (! TrustedClientIp::isLoopback($remoteAddr)) {
            return $this->deny($request);
        }

        // Reject forwarded non-loopback client claims on internal probe
        $resolvedIp = TrustedClientIp::resolve($request);
        if (! TrustedClientIp::isLoopback($resolvedIp)) {
            return $this->deny($request);
        }

        return $next($request);
    }

    private function extractProvidedToken(Request $request): ?string
    {
        $headerToken = trim((string) $request->header('X-Internal-Token', ''));
        if ($headerToken !== '') {
            return $headerToken;
        }

        $bearer = $request->bearerToken();
        if (is_string($bearer) && trim($bearer) !== '') {
            return trim($bearer);
        }

        return null;
    }

    private function deny(Request $request): Response
    {
        $en = $request->getPreferredLanguage(['ar', 'en']) === 'en';
        $requestId = (string) ($request->attributes->get('request_id') ?? '');

        return response()->json([
            'success' => false,
            'error' => [
                'code' => 'FORBIDDEN',
                'message' => $en ? 'Internal probe access denied.' : 'غير مصرح بالوصول إلى فحص الجاهزية الداخلي.',
            ],
            'meta' => [
                'requestId' => $requestId,
            ],
        ], 403)->header('Cache-Control', 'no-store, max-age=0');
    }
}
