<?php

use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Http\Request;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        api: __DIR__.'/../routes/api.php',
        commands: __DIR__.'/../routes/console.php',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        //
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $exceptions->respond(function (\Symfony\Component\HttpFoundation\Response $response) {
            if (! request()->is('api/*') || $response->getStatusCode() < 400) {
                return $response;
            }
            $status = $response->getStatusCode();
            $en = request()->getPreferredLanguage(['ar', 'en']) === 'en';
            $message = match ($status) {
                404 => $en ? 'Not found.' : 'المسار غير موجود.',
                429 => $en ? 'Please try again later.' : 'حاول مرة أخرى لاحقًا.',
                default => $en ? 'The request could not be completed.' : 'تعذر إتمام الطلب.',
            };
            $result = response()->json(['success' => false, 'error' => [
                'code' => 'HTTP_'.$status, 'message' => $message,
            ]], $status)->header('Cache-Control', 'no-store');
            if ($response->headers->has('Retry-After')) {
                $result->header('Retry-After', $response->headers->get('Retry-After'));
            }
            return $result;
        });
        $exceptions->shouldRenderJsonWhen(
            fn (Request $request) => $request->is('api/*') || $request->expectsJson(),
        );
    })->create();
