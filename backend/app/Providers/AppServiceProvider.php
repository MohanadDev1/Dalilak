<?php

namespace App\Providers;

use App\Models\PersonalAccessToken;
use App\Support\Ai\AiTransportInterface;
use App\Support\Ai\OpenRouterHttpTransport;
use App\Support\TrustedClientIp;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;
use Laravel\Sanctum\Sanctum;
use Symfony\Component\HttpFoundation\Response;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        $this->app->bind(AiTransportInterface::class, OpenRouterHttpTransport::class);
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        Sanctum::usePersonalAccessTokenModel(PersonalAccessToken::class);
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

        // OTP issuance & resend: 5 req / 10 min per IP
        RateLimiter::for('otp', static function (Request $request) use ($tooManyAttemptsResponse) {
            $ip = TrustedClientIp::resolve($request);

            return Limit::perMinutes(10, 5)
                ->by('otp:ip:'.$ip)
                ->response($tooManyAttemptsResponse);
        });

        // OTP verification: 20 req / 10 min per IP (parity with Next.js OTP_VERIFY_IP_RATE_LIMIT_MAX)
        RateLimiter::for('otp-verify', static function (Request $request) use ($tooManyAttemptsResponse) {
            $ip = TrustedClientIp::resolve($request);

            return Limit::perMinutes(10, 20)
                ->by('otp-verify:ip:'.$ip)
                ->response($tooManyAttemptsResponse);
        });

        // Authenticated password change: 8 req / 10 min per IP (parity with Next.js changePasswordAction)
        RateLimiter::for('change-password', static function (Request $request) use ($tooManyAttemptsResponse) {
            $ip = TrustedClientIp::resolve($request);

            return Limit::perMinutes(10, 8)
                ->by('change-password:ip:'.$ip)
                ->response($tooManyAttemptsResponse);
        });

        // User profile & avatar writes: 30 req / min per user + IP
        RateLimiter::for('profile-write', static function (Request $request) use ($tooManyAttemptsResponse) {
            $ip = TrustedClientIp::resolve($request);
            $userId = (string) ($request->user()?->getAuthIdentifier() ?? 'guest');

            return Limit::perMinute(30)
                ->by("profile-write:user:{$userId}:ip:{$ip}")
                ->response($tooManyAttemptsResponse);
        });

        // Customer provider favorites mutations: 30 req / min per authenticated user (parity with FAVORITES_RATE_LIMITS)
        RateLimiter::for('favorites', static function (Request $request) use ($tooManyAttemptsResponse) {
            $userId = (string) ($request->user()?->getAuthIdentifier() ?? TrustedClientIp::resolve($request));

            return Limit::perMinute(30)
                ->by("favorites:user:{$userId}")
                ->response($tooManyAttemptsResponse);
        });

        // Provider profile, services, portfolio & payment writes: 30 req / min per user + IP
        RateLimiter::for('provider-write', static function (Request $request) use ($tooManyAttemptsResponse) {
            $ip = TrustedClientIp::resolve($request);
            $userId = (string) ($request->user()?->getAuthIdentifier() ?? 'guest');

            return Limit::perMinute(30)
                ->by("provider-write:user:{$userId}:ip:{$ip}")
                ->response($tooManyAttemptsResponse);
        });

        // Provider KYC identity submission: 6 req / hour per user (parity with DB & Next.js rate limit)
        RateLimiter::for('identity-submit', static function (Request $request) use ($tooManyAttemptsResponse) {
            $userId = (string) ($request->user()?->getAuthIdentifier() ?? TrustedClientIp::resolve($request));

            return Limit::perMinutes(60, 6)
                ->by("identity-submit:user:{$userId}")
                ->response($tooManyAttemptsResponse);
        });

        // Admin identity preview: 60 req / 10 min per user + IP (parity with Next.js preview route)
        RateLimiter::for('identity-preview', static function (Request $request) use ($tooManyAttemptsResponse) {
            $ip = TrustedClientIp::resolve($request);
            $userId = (string) ($request->user()?->getAuthIdentifier() ?? 'guest');

            return Limit::perMinutes(10, 60)
                ->by("identity-preview:user:{$userId}:ip:{$ip}")
                ->response($tooManyAttemptsResponse);
        });

        // R05 Service request & financial agreement writes: 30 req / min per user + IP
        RateLimiter::for('request-write', static function (Request $request) use ($tooManyAttemptsResponse) {
            $ip = TrustedClientIp::resolve($request);
            $userId = (string) ($request->user()?->getAuthIdentifier() ?? 'guest');

            return Limit::perMinute(30)
                ->by("request-write:user:{$userId}:ip:{$ip}")
                ->response($tooManyAttemptsResponse);
        });

        // R05 Private payment receipt uploads: 20 req / 10 min per user + IP
        RateLimiter::for('receipt-upload', static function (Request $request) use ($tooManyAttemptsResponse) {
            $ip = TrustedClientIp::resolve($request);
            $userId = (string) ($request->user()?->getAuthIdentifier() ?? 'guest');

            return Limit::perMinutes(10, 20)
                ->by("receipt-upload:user:{$userId}:ip:{$ip}")
                ->response($tooManyAttemptsResponse);
        });

        // R06 Private delivery uploads: 20 req / 10 min per user + IP
        RateLimiter::for('delivery-upload', static function (Request $request) use ($tooManyAttemptsResponse) {
            $ip = TrustedClientIp::resolve($request);
            $userId = (string) ($request->user()?->getAuthIdentifier() ?? 'guest');

            return Limit::perMinutes(10, 20)
                ->by("delivery-upload:user:{$userId}:ip:{$ip}")
                ->response($tooManyAttemptsResponse);
        });

        // R06 Order chat messaging: 40 req / min per user + IP (PostgreSQL also enforces per-order burst limit)
        RateLimiter::for('chat-send', static function (Request $request) use ($tooManyAttemptsResponse) {
            $ip = TrustedClientIp::resolve($request);
            $userId = (string) ($request->user()?->getAuthIdentifier() ?? 'guest');

            return Limit::perMinute(40)
                ->by("chat-send:user:{$userId}:ip:{$ip}")
                ->response($tooManyAttemptsResponse);
        });

        // R06 Reviews write: 20 req / 10 min per user + IP
        RateLimiter::for('review-write', static function (Request $request) use ($tooManyAttemptsResponse) {
            $ip = TrustedClientIp::resolve($request);
            $userId = (string) ($request->user()?->getAuthIdentifier() ?? 'guest');

            return Limit::perMinutes(10, 20)
                ->by("review-write:user:{$userId}:ip:{$ip}")
                ->response($tooManyAttemptsResponse);
        });

        // R06 Realtime private channel auth: 60 req / min per user + IP
        RateLimiter::for('broadcast-auth', static function (Request $request) use ($tooManyAttemptsResponse) {
            $ip = TrustedClientIp::resolve($request);
            $userId = (string) ($request->user()?->getAuthIdentifier() ?? 'guest');

            return Limit::perMinute(60)
                ->by("broadcast-auth:user:{$userId}:ip:{$ip}")
                ->response($tooManyAttemptsResponse);
        });

        // R07 Order dispute & appeal writes: 20 req / 10 min per user + IP
        RateLimiter::for('dispute-write', static function (Request $request) use ($tooManyAttemptsResponse) {
            $ip = TrustedClientIp::resolve($request);
            $userId = (string) ($request->user()?->getAuthIdentifier() ?? 'guest');

            return Limit::perMinutes(10, 20)
                ->by("dispute-write:user:{$userId}:ip:{$ip}")
                ->response($tooManyAttemptsResponse);
        });

        // R07 Dispute private evidence uploads: 20 req / 10 min per user + IP
        RateLimiter::for('dispute-evidence-upload', static function (Request $request) use ($tooManyAttemptsResponse) {
            $ip = TrustedClientIp::resolve($request);
            $userId = (string) ($request->user()?->getAuthIdentifier() ?? 'guest');

            return Limit::perMinutes(10, 20)
                ->by("dispute-evidence-upload:user:{$userId}:ip:{$ip}")
                ->response($tooManyAttemptsResponse);
        });

        // R07 General safety report submissions: 10 req / hour per user + IP (PostgreSQL also enforces 5 / 24h)
        RateLimiter::for('safety-report', static function (Request $request) use ($tooManyAttemptsResponse) {
            $ip = TrustedClientIp::resolve($request);
            $userId = (string) ($request->user()?->getAuthIdentifier() ?? 'guest');

            return Limit::perMinutes(60, 10)
                ->by("safety-report:user:{$userId}:ip:{$ip}")
                ->response($tooManyAttemptsResponse);
        });

        // R07 Trust violation appeal submissions: 10 req / hour per user + IP
        RateLimiter::for('trust-appeal', static function (Request $request) use ($tooManyAttemptsResponse) {
            $ip = TrustedClientIp::resolve($request);
            $userId = (string) ($request->user()?->getAuthIdentifier() ?? 'guest');

            return Limit::perMinutes(60, 10)
                ->by("trust-appeal:user:{$userId}:ip:{$ip}")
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
