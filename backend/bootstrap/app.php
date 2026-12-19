<?php

use App\Http\Middleware\AllowMultipartUpload;
use App\Http\Middleware\ApiSecurityMiddleware;
use App\Http\Middleware\RequireAdminPermission;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpFoundation\Response;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        commands: __DIR__.'/../routes/console.php',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        $middleware->alias([
            'allow-multipart' => AllowMultipartUpload::class,
            'admin.permission' => RequireAdminPermission::class,
        ]);
        $middleware->api(prepend: [
            ApiSecurityMiddleware::class,
        ]);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $exceptions->render(function (ValidationException $exception, Request $request) {
            if (! $request->is('api/*') && ! $request->expectsJson()) {
                return null;
            }

            $en = $request->getPreferredLanguage(['ar', 'en']) === 'en';
            $requestId = (string) ($request->attributes->get('request_id') ?? '');

            return response()->json([
                'success' => false,
                'error' => [
                    'code' => 'VALIDATION_ERROR',
                    'message' => $en
                        ? 'Please review the entered details and try again.'
                        : 'يرجى مراجعة البيانات المدخلة والمحاولة مرة أخرى.',
                    'fieldErrors' => $exception->errors(),
                ],
                'meta' => [
                    'requestId' => $requestId,
                ],
            ], $exception->status)
                ->header('Cache-Control', 'no-store, max-age=0')
                ->header('X-Request-Id', $requestId);
        });

        $exceptions->respond(function (Response $response) {
            if (! request()->is('api/*') || $response->getStatusCode() < 400) {
                return $response;
            }

            // Preserve already-normalized Dalilak error envelopes (e.g. ValidationException, RateLimiter, Readiness)
            $contentType = (string) $response->headers->get('Content-Type', '');
            if (str_contains($contentType, 'application/json')) {
                $decoded = json_decode((string) $response->getContent(), true);
                if (is_array($decoded)
                    && ($decoded['success'] ?? null) === false
                    && is_array($decoded['error'] ?? null)
                    && is_string($decoded['error']['code'] ?? null)
                    && is_string($decoded['error']['message'] ?? null)
                    && ! array_key_exists('trace', $decoded)) {
                    $response->headers->set('Cache-Control', 'no-store, max-age=0');

                    return $response;
                }
            }

            $status = $response->getStatusCode();
            $en = request()->getPreferredLanguage(['ar', 'en']) === 'en';
            $requestId = (string) (request()->attributes->get('request_id') ?? '');

            $code = match ($status) {
                400 => 'BAD_REQUEST',
                401 => 'UNAUTHORIZED',
                403 => 'FORBIDDEN',
                404 => 'NOT_FOUND',
                405 => 'METHOD_NOT_ALLOWED',
                413 => 'PAYLOAD_TOO_LARGE',
                415 => 'UNSUPPORTED_MEDIA_TYPE',
                422 => 'VALIDATION_ERROR',
                429 => 'RATE_LIMITED',
                503 => 'SERVICE_UNAVAILABLE',
                default => 'HTTP_'.$status,
            };

            $message = match ($status) {
                400 => $en ? 'Invalid request.' : 'طلب غير صالح.',
                401 => $en ? 'Authentication is required.' : 'يجب تسجيل الدخول للمتابعة.',
                403 => $en ? 'You do not have permission to access this resource.' : 'ليس لديك الصلاحية للوصول إلى هذا المورد.',
                404 => $en ? 'Not found.' : 'المسار غير موجود.',
                405 => $en ? 'Method not allowed.' : 'طريقة الطلب غير مسموح بها.',
                413 => $en ? 'Request payload exceeds the allowed size limit.' : 'حجم بيانات الطلب يتجاوز الحد المسموح به.',
                415 => $en ? 'Unsupported media type.' : 'نوع المحتوى غير مدعوم.',
                422 => $en ? 'Please review the entered details and try again.' : 'يرجى مراجعة البيانات المدخلة والمحاولة مرة أخرى.',
                429 => $en ? 'Too many requests. Please try again later.' : 'طلبات كثيرة جدًا. يرجى المحاولة مرة أخرى لاحقًا.',
                503 => $en ? 'Service is temporarily unavailable.' : 'الخدمة غير متاحة مؤقتًا.',
                default => $en ? 'The request could not be completed.' : 'تعذر إتمام الطلب.',
            };

            $result = response()->json([
                'success' => false,
                'error' => [
                    'code' => $code,
                    'message' => $message,
                ],
                'meta' => [
                    'requestId' => $requestId,
                ],
            ], $status)
                ->header('Cache-Control', 'no-store, max-age=0')
                ->header('X-Request-Id', $requestId);

            foreach (['Retry-After', 'X-RateLimit-Limit', 'X-RateLimit-Remaining', 'X-RateLimit-Reset'] as $header) {
                if ($response->headers->has($header)) {
                    $result->header($header, (string) $response->headers->get($header));
                }
            }

            return $result;
        });

        $exceptions->shouldRenderJsonWhen(
            fn (Request $request) => $request->is('api/*') || $request->expectsJson(),
        );
    })->create();
