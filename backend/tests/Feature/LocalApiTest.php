<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\DB;
use Tests\TestCase;

final class LocalApiTest extends TestCase
{
    public function test_liveness_and_clock_need_no_database(): void
    {
        config(['database.default' => 'absent']);
        $this->getJson('/api/v1/health/live')->assertOk()->assertJsonPath('data.status', 'ok');
        $response = $this->getJson('/api/v1/time')->assertOk();
        $this->assertStringEndsWith('Z', $response->json('data.serverNow'));
        $this->assertStringContainsString('no-store', $response->headers->get('Cache-Control'));
    }

    public function test_returns_safe_errors_for_unimplemented_routes(): void
    {
        $this->getJson('/api/v1/not-installed', ['Accept-Language' => 'en'])
            ->assertNotFound()->assertJsonPath('error.message', 'Not found.')->assertJsonMissingPath('trace');
    }

    public function test_only_active_categories_and_children_are_public(): void
    {
        $items = $this->getJson('/api/v1/public/categories')->assertOk()
            ->assertJsonCount(5, 'data.categories')->json('data.categories');
        $this->assertEqualsCanonicalizing(['technical-services','creative-services','academic-services',
            'professional-services','educational-services'], array_column($items, 'slug'));
        $this->assertCount(21, collect($items)->pluck('subcategories')->flatten(1));
        foreach ($items as $parent) {
            foreach ($parent['subcategories'] as $child) {
                $this->assertSame($parent['id'], $child['category_id']);
            }
        }
    }

    public function test_locations_reference_visible_parents(): void
    {
        $locations = $this->getJson('/api/v1/public/locations')->assertOk()
            ->assertJsonCount(26, 'data.locations')->json('data.locations');
        $parents = collect($locations)->where('level', 'city')->pluck('id')->all();
        foreach ($locations as $location) {
            if ($location['level'] === 'district') {
                $this->assertContains($location['parent_id'], $parents);
            }
        }
    }

    public function test_catalog_reader_has_no_private_access_or_routine_grants(): void
    {
        $this->assertSame('dalilak_reader', DB::scalar('select current_user'));
        $this->assertSame(5, DB::table('categories')->count());
        foreach (['users','payment_receipts','request_messages','provider_identity_documents','personal_access_tokens'] as $table) {
            $this->assertFalse(DB::scalar("select has_table_privilege(?, 'SELECT')", [$table]));
        }
        $this->assertFalse(DB::scalar("select has_table_privilege('categories', 'UPDATE')"));
        $this->assertFalse(DB::scalar("select has_function_privilege('public.revoke_user_auth_sessions(uuid)', 'EXECUTE')"));
    }

    public function test_closed_if_database_unreachable(): void
    {
        config(['database.connections.pgsql.port' => 1]);
        DB::purge('pgsql');
        $this->getJson('/api/v1/public/categories')->assertStatus(503)
            ->assertJsonPath('success', false)->assertJsonMissingPath('trace')->assertDontSee('SQLSTATE');
    }
}
