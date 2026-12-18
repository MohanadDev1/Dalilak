<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Explicit opt-in marker middleware for routes that accept `multipart/form-data`
 * file uploads (e.g. `POST /api/v1/me/avatar`).
 */
final class AllowMultipartUpload
{
    public function handle(Request $request, Closure $next): Response
    {
        return $next($request);
    }
}
