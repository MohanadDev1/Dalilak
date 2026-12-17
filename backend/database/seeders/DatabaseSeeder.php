<?php

namespace Database\Seeders;

use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;

class DatabaseSeeder extends Seeder
{
    public function run(): void
    {
        if (! app()->environment('local', 'testing') || ! in_array(DB::getDatabaseName(), ['dalilak_test', 'dalilak_local'], true)) {
            throw new \RuntimeException('Local seed only.');
        }
        DB::transaction(function () {
            foreach (['users', 'categories', 'subcategories', 'locations', 'platform_settings'] as $table) {
                if (DB::table($table)->exists()) {
                    throw new \RuntimeException('Refusing to mix local seed with existing IDs.');
                }
            }
            DB::unprepared(file_get_contents(database_path('sql/local_catalog.sql')));
        });
    }
}
