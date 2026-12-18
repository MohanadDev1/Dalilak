<?php

use App\Http\Controllers\ProfileController;
use Illuminate\Support\Facades\Route;

Route::get('/storage/avatars/{userId}/{filename}', [ProfileController::class, 'servePublicAvatar'])
    ->name('public.avatars.show');
