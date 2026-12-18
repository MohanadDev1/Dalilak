<?php

use App\Http\Controllers\AuthController;
use App\Http\Controllers\CatalogController;
use App\Http\Controllers\FavoritesController;
use App\Http\Controllers\MarketplaceSearchController;
use App\Http\Controllers\ProfileController;
use App\Http\Controllers\SystemController;
use App\Http\Middleware\RequireActiveSession;
use App\Http\Middleware\RequireCatalogReader;
use App\Http\Middleware\RequireInternalProbeAccess;
use App\Http\Middleware\RequireRecoverySession;
use App\Http\Middleware\ResolveOptionalActiveSession;
use Illuminate\Support\Facades\Route;

Route::prefix('v1')->group(function () {
    // R01 System Probes & UTC Clock
    Route::get('/health/live', [SystemController::class, 'live'])->name('system.live');
    Route::get('/health/ready', [SystemController::class, 'ready'])
        ->middleware([RequireInternalProbeAccess::class, 'throttle:system-probe'])
        ->name('system.ready');
    Route::get('/time', [SystemController::class, 'time'])->name('system.time');

    // R01 + R03 Public Read-Only Catalog (strictly least-privilege dalilak_reader)
    Route::middleware(['throttle:public-catalog', RequireCatalogReader::class])->group(function () {
        Route::get('/public/home', [CatalogController::class, 'home'])->name('public.home');
        Route::get('/public/operations-policy', [CatalogController::class, 'operationsPolicy'])->name('public.operations-policy');
        Route::get('/public/categories', [CatalogController::class, 'categories'])->name('public.categories');
        Route::get('/public/categories/{slug}', [CatalogController::class, 'categoryDetail'])->name('public.categories.show');
        Route::get('/public/locations', [CatalogController::class, 'locations'])->name('public.locations');
        Route::get('/public/providers', [CatalogController::class, 'providers'])->name('public.providers.index');
        Route::get('/public/providers/{id}/contact', [CatalogController::class, 'providerContact'])->name('public.providers.contact');
        Route::get('/public/services', [CatalogController::class, 'services'])->name('public.services.index');

        // Public detail routes supporting optional authenticated owner/admin preview
        Route::middleware([ResolveOptionalActiveSession::class])->group(function () {
            Route::get('/public/providers/{slug}', [CatalogController::class, 'providerDetail'])->name('public.providers.show');
            Route::get('/public/services/{id}', [CatalogController::class, 'serviceDetail'])->name('public.services.show');
        });
    });

    // R03 Indexed Marketplace Search & Quick-Search (60 req/min/IP)
    Route::get('/search', [MarketplaceSearchController::class, 'index'])
        ->middleware(['throttle:search', RequireCatalogReader::class, ResolveOptionalActiveSession::class])
        ->name('search.index');

    // R03 Strictly User-Private Provider Favorites (zero admin access, RLS-enforced dalilak_app)
    Route::prefix('favorites/providers')->middleware([RequireActiveSession::class])->group(function () {
        Route::get('/', [FavoritesController::class, 'index'])->name('favorites.providers.index');
        Route::put('/{providerId}', [FavoritesController::class, 'store'])
            ->middleware('throttle:favorites')
            ->name('favorites.providers.store');
        Route::delete('/{providerId}', [FavoritesController::class, 'destroy'])
            ->middleware('throttle:favorites')
            ->name('favorites.providers.destroy');
    });

    // R02 Guest Authentication, Registration, OTP, Recovery & Callback Exchange
    Route::prefix('auth')->group(function () {
        Route::post('/login', [AuthController::class, 'login'])->middleware('throttle:auth')->name('auth.login');
        Route::post('/register', [AuthController::class, 'register'])->middleware('throttle:auth')->name('auth.register');
        Route::post('/otp/resend', [AuthController::class, 'resendOtp'])->middleware('throttle:otp')->name('auth.otp.resend');
        Route::post('/otp/verify', [AuthController::class, 'verifyOtp'])->middleware('throttle:otp-verify')->name('auth.otp.verify');
        Route::post('/forgot-password', [AuthController::class, 'forgotPassword'])->middleware('throttle:auth')->name('auth.forgot-password');
        Route::post('/callback/exchange', [AuthController::class, 'callbackExchange'])->middleware('throttle:auth')->name('auth.callback.exchange');

        // Scoped recovery token (`auth:reset-password`) ONLY
        Route::post('/reset-password', [AuthController::class, 'resetPassword'])
            ->middleware(['throttle:auth', RequireRecoverySession::class])
            ->name('auth.reset-password');

        // Active standard session (`auth:session`) ONLY
        Route::middleware([RequireActiveSession::class])->group(function () {
            Route::get('/session', [AuthController::class, 'session'])->name('auth.session');
            Route::post('/change-password', [AuthController::class, 'changePassword'])
                ->middleware('throttle:change-password')
                ->name('auth.change-password');
            Route::post('/logout', [AuthController::class, 'logout'])->name('auth.logout');
        });
    });

    // R02 Authenticated User Personal Profile & Avatar (RLS-enforced dalilak_app)
    Route::prefix('me')->middleware([RequireActiveSession::class])->group(function () {
        Route::get('/profile', [ProfileController::class, 'show'])->name('me.profile.show');
        Route::patch('/profile', [ProfileController::class, 'update'])
            ->middleware('throttle:profile-write')
            ->name('me.profile.update');
        Route::post('/avatar', [ProfileController::class, 'uploadAvatar'])
            ->middleware(['allow-multipart', 'throttle:profile-write'])
            ->name('me.avatar.upload');
        Route::delete('/avatar', [ProfileController::class, 'removeAvatar'])
            ->middleware('throttle:profile-write')
            ->name('me.avatar.remove');
    });
});
