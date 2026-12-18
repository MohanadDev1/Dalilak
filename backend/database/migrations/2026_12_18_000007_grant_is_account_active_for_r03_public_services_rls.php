<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        if (
            ! app()->environment('local', 'testing')
            || DB::getDriverName() !== 'pgsql'
            || ! in_array(DB::getDatabaseName(), ['dalilak_local', 'dalilak_test'], true)
        ) {
            throw new RuntimeException('R03 migration requires isolated PostgreSQL database dalilak_local or dalilak_test.');
        }

        // Audited pure-boolean SECURITY DEFINER RLS helper required by
        // `public.services` policy `services_select_active_published_anon` (TO dalilak_guest)
        // so suspended owners' published services stay hidden on public reads and search_marketplace.
        DB::unprepared(<<<'SQL'
            GRANT EXECUTE ON FUNCTION app_private.is_account_active(uuid) TO dalilak_guest, dalilak_member;
            SQL);
    }

    public function down(): void
    {
        throw new LogicException('Forward-only migration. Restore a snapshot into an empty database.');
    }
};
