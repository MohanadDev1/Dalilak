<?php

namespace App\Http\Middleware;

use App\Support\AdminRbac;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Server-side granular RBAC middleware for all `/api/v1/admin/*` routes (`F-050`).
 *
 * Usage on routes:
 * - `admin.permission` -> requires any active administrator context (`is_active_admin`)
 * - `admin.permission:users:read` -> requires `users:read` (or higher in same domain)
 * - `admin.permission:disputes:read|reports:read` -> requires ANY listed permission
 */
final class RequireAdminPermission
{
    public function handle(Request $request, Closure $next, ?string $required = null): Response
    {
        /** @var array<string, mixed>|null $state */
        $state = $request->attributes->get('auth_account_state');
        $admin = AdminRbac::resolveFromAccountState($state);

        $en = $request->getPreferredLanguage(['ar', 'en']) === 'en';
        $requestId = (string) ($request->attributes->get('request_id') ?? '');

        if ($admin === null) {
            return response()->json([
                'success' => false,
                'error' => [
                    'code' => 'FORBIDDEN',
                    'message' => $en
                        ? 'Administrator privileges are required to access this resource.'
                        : 'صلاحيات الإدارة مطلوبة للوصول إلى هذا المورد.',
                ],
                'meta' => ['requestId' => $requestId],
            ], 403)->header('Cache-Control', 'no-store, max-age=0');
        }

        if ($required !== null && trim($required) !== '' && trim($required) !== 'admin') {
            $options = array_values(array_filter(
                array_map('trim', explode('|', $required)),
                static fn (string $p): bool => $p !== '',
            ));

            if ($options !== [] && ! AdminRbac::hasAnyPermission($admin, $options)) {
                return response()->json([
                    'success' => false,
                    'error' => [
                        'code' => 'FORBIDDEN',
                        'message' => $en
                            ? 'You do not have sufficient administrative permissions for this action.'
                            : 'لا تملك الصلاحيات الإدارية الكافية لتنفيذ هذا الإجراء.',
                    ],
                    'meta' => ['requestId' => $requestId],
                ], 403)->header('Cache-Control', 'no-store, max-age=0');
            }
        }

        $request->attributes->set('admin_context', $admin);

        return $next($request);
    }
}
