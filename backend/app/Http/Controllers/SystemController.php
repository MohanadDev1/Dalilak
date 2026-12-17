<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;

final class SystemController
{
    public function live(): JsonResponse
    {
        return response()->json(['success' => true, 'data' => ['status' => 'ok']])
            ->header('Cache-Control', 'no-store');
    }

    public function time(): JsonResponse
    {
        return response()->json(['success' => true, 'data' => ['serverNow' => now()->utc()->toISOString()]])
            ->header('Cache-Control', 'no-store, max-age=0');
    }
}
