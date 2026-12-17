<?php

namespace App\Http\Controllers;

use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;

final class CatalogController
{
    private const LABELS = ['id', 'slug', 'name_ar', 'name_en', 'sort_order'];
    private const CATEGORY = [...self::LABELS, 'description_ar', 'description_en', 'icon_name'];

    public function categories(): JsonResponse
    {
        $parents = DB::table('categories')->where('is_active', true)
            ->orderBy('sort_order')->orderBy('name_en')->orderBy('id')->get(self::CATEGORY);

        $children = DB::table('subcategories')->where('is_active', true)
            ->whereIn('category_id', $parents->pluck('id'))
            ->orderBy('sort_order')->orderBy('name_en')->orderBy('id')
            ->get([...self::CATEGORY, 'category_id'])->groupBy('category_id');

        $items = $parents->map(fn ($row) => [
            ...(array) $row, 'subcategories' => $children->get($row->id, collect())->values(),
        ]);

        return response()->json(['success' => true, 'data' => ['categories' => $items]]);
    }

    public function locations(): JsonResponse
    {
        $items = DB::table('locations')->where('is_active', true)
            ->where(function ($query) {
                $query->whereNull('parent_id')->orWhereIn('parent_id',
                    DB::table('locations')->where('level', 'city')->where('is_active', true)->select('id'));
            })
            ->orderBy('sort_order')->orderBy('name_en')->orderBy('id')
            ->get([...self::LABELS, 'level', 'country_code', 'parent_id']);

        return response()->json(['success' => true, 'data' => ['locations' => $items]]);
    }
}
