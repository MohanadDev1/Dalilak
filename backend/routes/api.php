<?php

use App\Http\Controllers\CatalogController;
use App\Http\Controllers\SystemController;
use App\Http\Middleware\RequireCatalogReader;
use App\Http\Middleware\RequireInternalProbeAccess;
use Illuminate\Support\Facades\Route;

Route::prefix('v1')->group(function () {
    Route::get('/health/live', [SystemController::class, 'live'])->name('system.live');
    Route::get('/health/ready', [SystemController::class, 'ready'])
        ->middleware([RequireInternalProbeAccess::class, 'throttle:system-probe'])
        ->name('system.ready');
    Route::get('/time', [SystemController::class, 'time'])->name('system.time');

    Route::middleware(['throttle:public-catalog', RequireCatalogReader::class])->group(function () {
        Route::get('/public/categories', [CatalogController::class, 'categories'])->name('public.categories');
        Route::get('/public/locations', [CatalogController::class, 'locations'])->name('public.locations');
    });
});
