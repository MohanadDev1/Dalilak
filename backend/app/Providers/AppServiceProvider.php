<?php

namespace App\Providers;

use App\Support\TrustedClientIp;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;
use Symfony\Component\HttpFoundation\Response;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        //
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        $this->configureRateLimiters();
    }

    private function configureRateLimiters(): void
    {
        $tooManyAttemptsResponse = static function (Request $request, array $headers): Response {
            $en = $request->getPreferredLanguage(['ar', 'en']) === 'en';
            $requestId = (string) ($request->attributes->get('request_id') ?? '');

            $response = response()->json([
                'success' => false,
                'error' => [
                    'code' => 'RATE_LIMITED',
                    'message' => $en
                        ? 'Too many requests. Please try again later.'
                        : 'طلبات كثيرة جدًا. يرجى المحاولة مرة أخرى لاحقًا.',
                ],
                'meta' => [
                    'requestId' => $requestId,
                ],
            ], 429);

            foreach ($headers as $name => $value) {
                $response->headers->set((string) $name, (string) $value);
            }
            $response->headers->set('Cache-Control', 'no-store, max-age=0');

            return $response;
        };

        // Public catalog endpoints: 90 req/min per trusted client IP
        RateLimiter::for('public-catalog', static function (Request $request) use ($tooManyAttemptsResponse) {
            $ip = TrustedClientIp::resolve($request);

            return Limit::perMinute(90)
                ->by('public-catalog:ip:'.$ip)
                ->response($tooManyAttemptsResponse);
        });

        // Marketplace quick search: 60 req/min per trusted client IP (parity with src/app/api/search/route.ts)
        RateLimiter::for('search', static function (Request $request) use ($tooManyAttemptsResponse) {
            $ip = TrustedClientIp::resolve($request);

            return Limit::perMinute(60)
                ->by('search:ip:'.$ip)
                ->response($tooManyAttemptsResponse);
        });

        // Auth endpoints: 10 req/min per IP
        RateLimiter::for('auth', static function (Request $request) use ($tooManyAttemptsResponse) {
            $ip = TrustedClientIp::resolve($request);

            return Limit::perMinute(10)
                ->by('auth:ip:'.$ip)
                ->response($tooManyAttemptsResponse);
        });

        // OTP issuance & verification: 5 req / 10 min per IP
        RateLimiter::for('otp', static function (Request $request) use ($tooManyAttemptsResponse) {
            $ip = TrustedClientIp::resolve($request);

            return Limit::perMinutes(10, 5)
                ->by('otp:ip:'.$ip)
                ->response($tooManyAttemptsResponse);
        });

        // Admin identity preview: 30 req/min per user + IP
        RateLimiter::for('identity-preview', static function (Request $request) use ($tooManyAttemptsResponse) {
            $ip = TrustedClientIp::resolve($request);
            $userId = (string) ($request->user()?->getAuthIdentifier() ?? 'guest');

            return Limit::perMinute(30)
                ->by("identity-preview:user:{$userId}:ip:{$ip}")
                ->response($tooManyAttemptsResponse);
        });

        // AI endpoints: 60 / 10 min per authenticated user (+ 2x IP ceiling) or 40 / 10 min per guest IP
        RateLimiter::for('ai', static function (Request $request) use ($tooManyAttemptsResponse) {
            $ip = TrustedClientIp::resolve($request);
            $userId = $request->user()?->getAuthIdentifier();
            if ($userId !== null) {
                return [
                    Limit::perMinutes(10, 60)->by('ai:user:'.$userId)->response($tooManyAttemptsResponse),
                    Limit::perMinutes(10, 120)->by('ai:ip:'.$ip)->response($tooManyAttemptsResponse),
                ];
            }

            return Limit::perMinutes(10, 40)
                ->by('ai:guest:'.$ip)
                ->response($tooManyAttemptsResponse);
        });

        // Internal readiness probe: generous loopback/monitor limit (120 req/min)
        RateLimiter::for('system-probe', static function (Request $request) use ($tooManyAttemptsResponse) {
            $ip = TrustedClientIp::resolve($request);

            return Limit::perMinute(120)
                ->by('system-probe:ip:'.$ip)
                ->response($tooManyAttemptsResponse);
        });
    }
}
