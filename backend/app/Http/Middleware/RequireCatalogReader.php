<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpFoundation\Response;

final class RequireCatalogReader
{
    public function handle(Request $request, Closure $next): Response
    {
        // This first slice deliberately refuses to serve as the migration owner.
        if (! app()->environment('local', 'testing')) {
            abort(503);
        }
        try {
            $ok = DB::scalar(<<<'SQL'
                SELECT current_user = 'dalilak_reader'
                   AND NOT rolsuper AND NOT rolbypassrls
                   AND NOT pg_has_role(current_user, 'dalilak_owner', 'MEMBER')
                   AND NOT has_table_privilege('public.users', 'SELECT')
                   AND row_security_active('public.categories')
                   AND row_security_active('public.locations')
                   AND row_security_active('public.subcategories')
                FROM pg_roles WHERE rolname=current_user
                SQL);
        } catch (\PDOException $e) {
            abort(503);
        }
        abort_unless($ok === true, 503);

        return $next($request);
    }
}
