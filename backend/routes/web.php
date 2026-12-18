<?php

use App\Http\Controllers\ProfileController;
use App\Http\Controllers\PublicStorageController;
use Illuminate\Support\Facades\Route;

Route::get('/storage/avatars/{userId}/{filename}', [ProfileController::class, 'servePublicAvatar'])
    ->name('public.avatars.show');

Route::get('/storage/portfolio/{userId}/{filename}', [PublicStorageController::class, 'servePortfolio'])
    ->name('public.portfolio.show');

Route::get('/storage/service-images/{userId}/{filename}', [PublicStorageController::class, 'serveServiceImage'])
    ->name('public.service-images.show');
