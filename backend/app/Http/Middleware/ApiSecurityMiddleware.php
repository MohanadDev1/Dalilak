<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\Response;

final class ApiSecurityMiddleware
{
    private const SAFE_REQUEST_ID_PATTERN = '/^[A-Za-z0-9._-]{8,64}$/';

    private const MUTATING_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'];

    public function handle(Request $request, Closure $next): Response
    {
        $requestId = $this->resolveSafeRequestId($request->header('X-Request-Id'));
        $request->attributes->set('request_id', $requestId);
        Log::shareContext(['request_id' => $requestId]);

        $en = $this->prefersEnglish($request);

        if (in_array(strtoupper($request->method()), self::MUTATING_METHODS, true)) {
            $originError = $this->checkOriginAndCsrf($request, $requestId, $en);
            if ($originError !== null) {
                return $originError;
            }

            $contentTypeError = $this->checkContentType($request, $requestId, $en);
            if ($contentTypeError !== null) {
                return $contentTypeError;
            }

            $sizeError = $this->checkBodySize($request, $requestId, $en);
            if ($sizeError !== null) {
                return $sizeError;
            }
        }

        /** @var Response $response */
        $response = $next($request);

        return $this->applySecurityHeaders($response, $requestId);
    }

    private function resolveSafeRequestId(?string $incoming): string
    {
        if ($incoming !== null) {
            $trimmed = trim($incoming);
            if (preg_match(self::SAFE_REQUEST_ID_PATTERN, $trimmed) === 1) {
                return $trimmed;
            }
        }

        return 'dlk-'.Str::uuid()->toString();
    }

    private function checkOriginAndCsrf(Request $request, string $requestId, bool $en): ?Response
    {
        $secFetchSite = strtolower(trim((string) $request->header('Sec-Fetch-Site', '')));
        if ($secFetchSite === 'cross-site') {
            return $this->errorResponse(
                403,
                'CROSS_ORIGIN_FORBIDDEN',
                $en ? 'Cross-site requests are not permitted.' : 'الطلبات العابرة للمواقع غير مسموح بها.',
                $requestId,
            );
        }

        $origin = $request->header('Origin');
        if ($origin !== null && trim($origin) !== '') {
            $normalizedOrigin = $this->normalizeOrigin($origin);
            if ($normalizedOrigin === null || ! $this->isOriginAllowed($request, $normalizedOrigin)) {
                return $this->errorResponse(
                    403,
                    'CROSS_ORIGIN_FORBIDDEN',
                    $en ? 'Request origin is not permitted.' : 'مصدر الطلب غير مسموح به.',
                    $requestId,
                );
            }
        }

        return null;
    }

    private function checkContentType(Request $request, string $requestId, bool $en): ?Response
    {
        $allowsMultipart = $this->routeAllowsMultipart($request);

        $contentType = strtolower(trim((string) $request->header('Content-Type', '')));
        $hasBody = strlen((string) $request->getContent()) > 0
            || (int) $request->header('Content-Length', '0') > 0
            || $request->allFiles() !== [];

        if ($allowsMultipart && str_starts_with($contentType, 'multipart/form-data')) {
            return null;
        }

        if ($request->routeIs('broadcasting.auth') && str_starts_with($contentType, 'application/x-www-form-urlencoded')) {
            return null;
        }

        if ($contentType === '' && ! $hasBody) {
            return null;
        }

        if (! str_starts_with($contentType, 'application/json')) {
            return $this->errorResponse(
                415,
                'UNSUPPORTED_MEDIA_TYPE',
                $en ? 'Content-Type must be application/json.' : 'يجب أن يكون نوع المحتوى application/json.',
                $requestId,
            );
        }

        return null;
    }

    private function checkBodySize(Request $request, string $requestId, bool $en): ?Response
    {
        $allowsMultipart = $this->routeAllowsMultipart($request);
        $maxBytes = $allowsMultipart
            ? max(3 * 1024 * 1024, (int) config('dalilak.max_multipart_body_bytes', 28 * 1024 * 1024))
            : (int) config('dalilak.max_json_body_bytes', 1048576);
        $contentLength = (int) $request->header('Content-Length', '0');
        $actualLength = strlen((string) $request->getContent());

        if ($contentLength > $maxBytes || $actualLength > $maxBytes) {
            return $this->errorResponse(
                413,
                'PAYLOAD_TOO_LARGE',
                $en ? 'Request payload exceeds the allowed size limit.' : 'حجم بيانات الطلب يتجاوز الحد المسموح به.',
                $requestId,
            );
        }

        return null;
    }

    private function routeAllowsMultipart(Request $request): bool
    {
        $route = $request->route();
        if ($route === null) {
            return false;
        }
        $middleware = $route->gatherMiddleware();

        return in_array('allow-multipart', $middleware, true)
            || in_array(AllowMultipartUpload::class, $middleware, true);
    }

    private function isOriginAllowed(Request $request, string $normalizedOrigin): bool
    {
        $allowed = [];

        foreach ((array) config('dalilak.allowed_origins', []) as $origin) {
            if (is_string($origin)) {
                $norm = $this->normalizeOrigin($origin);
                if ($norm !== null) {
                    $allowed[$norm] = true;
                }
            }
        }

        $appUrl = $this->normalizeOrigin((string) config('app.url', ''));
        if ($appUrl !== null) {
            $allowed[$appUrl] = true;
        }

        $requestOrigin = $this->normalizeOrigin($request->getSchemeAndHttpHost());
        if ($requestOrigin !== null) {
            $allowed[$requestOrigin] = true;
        }

        return isset($allowed[$normalizedOrigin]);
    }

    private function normalizeOrigin(string $raw): ?string
    {
        $parts = parse_url(trim($raw));
        if (! is_array($parts)) {
            return null;
        }
        $scheme = strtolower((string) ($parts['scheme'] ?? ''));
        $host = strtolower((string) ($parts['host'] ?? ''));
        if (! in_array($scheme, ['http', 'https'], true) || $host === '') {
            return null;
        }
        $port = isset($parts['port']) ? ':'.$parts['port'] : '';

        return "{$scheme}://{$host}{$port}";
    }

    private function prefersEnglish(Request $request): bool
    {
        return $request->getPreferredLanguage(['ar', 'en']) === 'en';
    }

    private function errorResponse(int $status, string $code, string $message, string $requestId): Response
    {
        $response = response()->json([
            'success' => false,
            'error' => [
                'code' => $code,
                'message' => $message,
            ],
            'meta' => [
                'requestId' => $requestId,
            ],
        ], $status);

        return $this->applySecurityHeaders($response, $requestId, forceNoStore: true);
    }

    private function applySecurityHeaders(Response $response, string $requestId, bool $forceNoStore = false): Response
    {
        $response->headers->set('X-Request-Id', $requestId);
        $response->headers->set('X-Content-Type-Options', 'nosniff');
        $response->headers->set('X-Frame-Options', 'DENY');
        $response->headers->set('Referrer-Policy', 'no-referrer');

        if ($forceNoStore || $response->getStatusCode() >= 400 || ! $response->headers->has('Cache-Control')
            || str_contains((string) $response->headers->get('Cache-Control'), 'no-cache')) {
            $response->headers->set('Cache-Control', 'no-store, max-age=0');
            $response->headers->set('Pragma', 'no-cache');
        }

        return $response;
    }
}
