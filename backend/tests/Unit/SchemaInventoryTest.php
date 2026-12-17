<?php

namespace Tests\Unit;

use PHPUnit\Framework\TestCase;

class SchemaInventoryTest extends TestCase
{
    public function test_local_contract_does_not_depend_on_cloud_schemas(): void
    {
        $sql = file_get_contents(__DIR__.'/../../database/sql/marketplace.sql');
        $this->assertDoesNotMatchRegularExpression('/\\b(?:auth\\.|storage\\.objects|supabase_migrations\\.|request\\.jwt\\.claim)/i', $sql);
        foreach (['TABLE public.' => 41, 'POLICY ' => 113, 'TRIGGER ' => 74, 'TYPE public.' => 9, 'VIEW public.' => 2] as $needle => $count) {
            $this->assertSame($count, substr_count($sql, "\nCREATE ".$needle));
        }
    }
}
