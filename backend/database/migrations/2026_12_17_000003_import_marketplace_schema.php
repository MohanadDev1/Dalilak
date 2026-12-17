<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        if (! app()->environment('local', 'testing') || DB::getDriverName() !== 'pgsql'
            || ! in_array(DB::getDatabaseName(), ['dalilak_test', 'dalilak_local'], true)
            || ! DB::transactionLevel() || DB::scalar("SELECT count(*) FROM pg_roles WHERE rolname IN ('dalilak_guest','dalilak_member') AND NOT rolcanlogin AND NOT rolbypassrls AND NOT rolsuper") !== 2) {
            throw new RuntimeException('Use an isolated PostgreSQL database with both prepared NOLOGIN roles.');
        }
        DB::unprepared(file_get_contents(database_path('sql/marketplace.sql')));
    }

    public function down(): void
    {
        throw new LogicException('Forward-only baseline. Restore a snapshot in a separate empty database.');
    }
};
