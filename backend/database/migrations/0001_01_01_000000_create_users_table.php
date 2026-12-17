<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (DB::getDriverName() !== 'pgsql' || ! app()->environment('local', 'testing')
            || ! preg_match('/^dalilak_(local|test)$/', DB::getDatabaseName())) {
            throw new RuntimeException('Local PostgreSQL database dalilak_local or dalilak_test required.');
        }
        if (DB::scalar("SELECT rolsuper OR rolbypassrls OR rolcreaterole FROM pg_roles WHERE rolname=current_user")) {
            throw new RuntimeException('Run migrations as the dedicated non-superuser owner.');
        }
        Schema::create('users', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->string('email', 320)->unique();
            $table->timestampTz('email_verified_at')->nullable();
            $table->text('password')->nullable();
            $table->timestampTz('banned_until')->nullable();
            $table->timestampTz('last_sign_in_at')->nullable();
            $table->timestampsTz();
        });
        DB::statement("ALTER TABLE users ADD CONSTRAINT users_email_lower CHECK (email = lower(btrim(email)) AND email <> '')");
        Schema::create('personal_access_tokens', function (Blueprint $table) {
            $table->id();
            $table->uuidMorphs('tokenable');
            $table->foreign('tokenable_id')->references('id')->on('users')->cascadeOnDelete();
            $table->text('name');
            $table->string('token', 64)->unique();
            $table->text('abilities')->nullable();
            $table->timestampTz('last_used_at')->nullable();
            $table->timestampTz('expires_at')->nullable()->index();
            $table->timestampsTz();
        });
    }

    public function down(): void
    {
        throw new LogicException('Forward-only foundation. Restore into a separate empty database.');
    }
};
