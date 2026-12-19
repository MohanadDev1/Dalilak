<?php

namespace App\Services;

use App\Support\ActorContext;
use Illuminate\Database\ConnectionInterface;
use Throwable;

/**
 * R08 Group B — Admin Categories & Subcategories, Locations, Providers &
 * Qualifications, and Services Moderation (`F-054`, `F-055`, `F-056`, `F-057`).
 */
final class AdminCatalogProvidersServicesService
{
    private const UUID_REGEX = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i';

    // -------------------------------------------------------------------------
    // F-054: Categories & Subcategories
    // -------------------------------------------------------------------------

    /**
     * GET /api/v1/admin/categories
     *
     * @return array<string, mixed>
     */
    public function getCategoriesOverview(string $actorId): array
    {
        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn): array {
                $catRows = $conn->select(
                    'SELECT id, slug, name_ar, name_en, description_ar, description_en,
                            icon_name, sort_order, is_active, created_at, updated_at
                     FROM public.categories
                     ORDER BY sort_order ASC, created_at ASC',
                );
                $subRows = $conn->select(
                    'SELECT id, category_id, slug, name_ar, name_en, description_ar, description_en,
                            icon_name, sort_order, is_active, created_at, updated_at
                     FROM public.subcategories
                     ORDER BY sort_order ASC, created_at ASC',
                );
                $svcByCatRows = $conn->select(
                    'SELECT category_id, count(*)::integer AS cnt FROM public.services GROUP BY category_id',
                );
                $svcBySubRows = $conn->select(
                    'SELECT subcategory_id, count(*)::integer AS cnt FROM public.services WHERE subcategory_id IS NOT NULL GROUP BY subcategory_id',
                );
                $provByCatRows = $conn->select(
                    'SELECT primary_category_id, count(*)::integer AS cnt FROM public.provider_profiles WHERE primary_category_id IS NOT NULL GROUP BY primary_category_id',
                );

                $svcByCat = [];
                foreach ($svcByCatRows as $r) {
                    $svcByCat[(string) $r->category_id] = (int) $r->cnt;
                }
                $svcBySub = [];
                foreach ($svcBySubRows as $r) {
                    $svcBySub[(string) $r->subcategory_id] = (int) $r->cnt;
                }
                $provByCat = [];
                foreach ($provByCatRows as $r) {
                    $provByCat[(string) $r->primary_category_id] = (int) $r->cnt;
                }

                $subsByCat = [];
                $activeSubcategories = 0;
                foreach ($subRows as $s) {
                    if ((bool) $s->is_active) {
                        $activeSubcategories++;
                    }
                    $cid = (string) $s->category_id;
                    $subsByCat[$cid][] = [
                        'id' => (string) $s->id,
                        'categoryId' => $cid,
                        'slug' => (string) $s->slug,
                        'nameAr' => (string) $s->name_ar,
                        'nameEn' => (string) $s->name_en,
                        'descriptionAr' => $s->description_ar !== null ? (string) $s->description_ar : null,
                        'descriptionEn' => $s->description_en !== null ? (string) $s->description_en : null,
                        'iconName' => $s->icon_name !== null ? (string) $s->icon_name : null,
                        'sortOrder' => (int) $s->sort_order,
                        'isActive' => (bool) $s->is_active,
                        'createdAt' => (string) $s->created_at,
                        'updatedAt' => (string) $s->updated_at,
                        'servicesCount' => $svcBySub[(string) $s->id] ?? 0,
                    ];
                }

                $categories = [];
                $activeCategories = 0;
                $totalServices = 0;
                foreach ($catRows as $c) {
                    if ((bool) $c->is_active) {
                        $activeCategories++;
                    }
                    $cid = (string) $c->id;
                    $sc = $svcByCat[$cid] ?? 0;
                    $totalServices += $sc;
                    $categories[] = [
                        'id' => $cid,
                        'slug' => (string) $c->slug,
                        'nameAr' => (string) $c->name_ar,
                        'nameEn' => (string) $c->name_en,
                        'descriptionAr' => $c->description_ar !== null ? (string) $c->description_ar : null,
                        'descriptionEn' => $c->description_en !== null ? (string) $c->description_en : null,
                        'iconName' => $c->icon_name !== null ? (string) $c->icon_name : null,
                        'sortOrder' => (int) $c->sort_order,
                        'isActive' => (bool) $c->is_active,
                        'createdAt' => (string) $c->created_at,
                        'updatedAt' => (string) $c->updated_at,
                        'servicesCount' => $sc,
                        'providersCount' => $provByCat[$cid] ?? 0,
                        'subcategories' => $subsByCat[$cid] ?? [],
                    ];
                }

                return [
                    'ok' => true,
                    'status' => 200,
                    'overview' => [
                        'categories' => $categories,
                        'stats' => [
                            'totalCategories' => count($categories),
                            'activeCategories' => $activeCategories,
                            'inactiveCategories' => count($categories) - $activeCategories,
                            'totalSubcategories' => count($subRows),
                            'activeSubcategories' => $activeSubcategories,
                            'totalServices' => $totalServices,
                            'totalLinkedServices' => $totalServices,
                        ],
                    ],
                ];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }
    }

    /**
     * POST /api/v1/admin/categories
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    public function createCategory(string $actorId, array $input): array
    {
        $slug = strtolower(trim((string) ($input['slug'] ?? '')));
        $nameAr = trim((string) ($input['nameAr'] ?? $input['name_ar'] ?? ''));
        $nameEn = trim((string) ($input['nameEn'] ?? $input['name_en'] ?? ''));
        if ($slug === '' || $nameAr === '' || $nameEn === '' || preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/', $slug) !== 1) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $descAr = isset($input['descriptionAr']) && trim((string) $input['descriptionAr']) !== '' ? trim((string) $input['descriptionAr']) : null;
        $descEn = isset($input['descriptionEn']) && trim((string) $input['descriptionEn']) !== '' ? trim((string) $input['descriptionEn']) : null;
        $icon = isset($input['iconName']) && trim((string) $input['iconName']) !== '' ? trim((string) $input['iconName']) : null;
        $sortOrder = max(0, min(9999, (int) ($input['sortOrder'] ?? 0)));
        $isActive = array_key_exists('isActive', $input) ? (bool) $input['isActive'] : true;

        try {
            $res = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $slug,
                $nameAr,
                $nameEn,
                $descAr,
                $descEn,
                $icon,
                $sortOrder,
                $isActive,
            ): array {
                $row = $conn->selectOne(
                    'INSERT INTO public.categories (slug, name_ar, name_en, description_ar, description_en, icon_name, sort_order, is_active)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?::boolean)
                     RETURNING id, slug, name_ar, name_en, description_ar, description_en, icon_name, sort_order, is_active, created_at, updated_at',
                    [$slug, $nameAr, $nameEn, $descAr, $descEn, $icon, $sortOrder, $isActive ? 'true' : 'false'],
                );

                return [
                    'ok' => true,
                    'status' => 201,
                    'category' => self::formatCategory($row),
                ];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }

        PublicCatalogService::invalidatePublicCatalogCaches();

        return $res;
    }

    /**
     * PATCH /api/v1/admin/categories/{id} (handles full update or status toggle)
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    public function updateCategory(string $actorId, string $categoryId, array $input): array
    {
        if (! $this->isUuid($categoryId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $sets = [];
        $bindings = [];

        if (array_key_exists('slug', $input)) {
            $slug = strtolower(trim((string) $input['slug']));
            if ($slug === '' || preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/', $slug) !== 1) {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
            }
            $sets[] = 'slug = ?';
            $bindings[] = $slug;
        }
        if (array_key_exists('nameAr', $input)) {
            $v = trim((string) $input['nameAr']);
            if ($v === '') {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
            }
            $sets[] = 'name_ar = ?';
            $bindings[] = $v;
        }
        if (array_key_exists('nameEn', $input)) {
            $v = trim((string) $input['nameEn']);
            if ($v === '') {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
            }
            $sets[] = 'name_en = ?';
            $bindings[] = $v;
        }
        if (array_key_exists('descriptionAr', $input)) {
            $v = trim((string) ($input['descriptionAr'] ?? ''));
            $sets[] = 'description_ar = ?';
            $bindings[] = $v !== '' ? $v : null;
        }
        if (array_key_exists('descriptionEn', $input)) {
            $v = trim((string) ($input['descriptionEn'] ?? ''));
            $sets[] = 'description_en = ?';
            $bindings[] = $v !== '' ? $v : null;
        }
        if (array_key_exists('iconName', $input)) {
            $v = trim((string) ($input['iconName'] ?? ''));
            $sets[] = 'icon_name = ?';
            $bindings[] = $v !== '' ? $v : null;
        }
        if (array_key_exists('sortOrder', $input)) {
            $sets[] = 'sort_order = ?';
            $bindings[] = max(0, min(9999, (int) $input['sortOrder']));
        }
        if (array_key_exists('isActive', $input)) {
            $sets[] = 'is_active = ?::boolean';
            $bindings[] = ((bool) $input['isActive']) ? 'true' : 'false';
        }

        if ($sets === []) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }
        $bindings[] = $categoryId;

        try {
            $res = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($sets, $bindings): array {
                $row = $conn->selectOne(
                    'UPDATE public.categories SET '.implode(', ', $sets).'
                     WHERE id = ?::uuid
                     RETURNING id, slug, name_ar, name_en, description_ar, description_en, icon_name, sort_order, is_active, created_at, updated_at',
                    $bindings,
                );
                if ($row === null) {
                    return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
                }

                return [
                    'ok' => true,
                    'status' => 200,
                    'category' => self::formatCategory($row),
                ];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }

        if ($res['ok']) {
            PublicCatalogService::invalidatePublicCatalogCaches();
        }

        return $res;
    }

    /**
     * DELETE /api/v1/admin/categories/{id} (`public.admin_delete_category`)
     *
     * @return array<string, mixed>
     */
    public function deleteCategory(
        string $actorId,
        string $categoryId,
        ?string $reassignCategoryId = null,
        ?string $reassignSubcategoryId = null,
    ): array {
        if (! $this->isUuid($categoryId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }
        if ($reassignCategoryId !== null && $reassignCategoryId !== '' && ! $this->isUuid($reassignCategoryId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }
        if ($reassignSubcategoryId !== null && $reassignSubcategoryId !== '' && ! $this->isUuid($reassignSubcategoryId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            $res = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $categoryId,
                $reassignCategoryId,
                $reassignSubcategoryId,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_delete_category(?::uuid, ?::uuid, ?::uuid)',
                    [
                        $categoryId,
                        $reassignCategoryId !== '' ? $reassignCategoryId : null,
                        $reassignSubcategoryId !== '' ? $reassignSubcategoryId : null,
                    ],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                return ['ok' => true, 'status' => 200, 'result' => is_array($decoded) ? $decoded : []];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }

        PublicCatalogService::invalidatePublicCatalogCaches();

        return $res;
    }

    /**
     * POST /api/v1/admin/categories/swap-order (`public.admin_swap_category_order`)
     *
     * @return array<string, mixed>
     */
    public function swapCategoryOrder(string $actorId, string $firstId, string $secondId): array
    {
        if (! $this->isUuid($firstId) || ! $this->isUuid($secondId) || $firstId === $secondId) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            $res = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($firstId, $secondId): array {
                $raw = $conn->scalar('SELECT public.admin_swap_category_order(?::uuid, ?::uuid)', [$firstId, $secondId]);
                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                return ['ok' => true, 'status' => 200, 'result' => is_array($decoded) ? $decoded : []];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }

        PublicCatalogService::invalidatePublicCatalogCaches();

        return $res;
    }

    /**
     * POST /api/v1/admin/categories/{id}/reassign-services (`public.admin_reassign_category_services`)
     *
     * @return array<string, mixed>
     */
    public function reassignCategoryServices(
        string $actorId,
        string $sourceCategoryId,
        string $targetCategoryId,
        ?string $targetSubcategoryId = null,
    ): array {
        if (! $this->isUuid($sourceCategoryId) || ! $this->isUuid($targetCategoryId) || $sourceCategoryId === $targetCategoryId) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }
        if ($targetSubcategoryId !== null && $targetSubcategoryId !== '' && ! $this->isUuid($targetSubcategoryId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            $res = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $sourceCategoryId,
                $targetCategoryId,
                $targetSubcategoryId,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_reassign_category_services(?::uuid, ?::uuid, ?::uuid)',
                    [$sourceCategoryId, $targetCategoryId, $targetSubcategoryId !== '' ? $targetSubcategoryId : null],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                return ['ok' => true, 'status' => 200, 'result' => is_array($decoded) ? $decoded : []];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }

        PublicCatalogService::invalidatePublicCatalogCaches();

        return $res;
    }

    /**
     * POST /api/v1/admin/subcategories
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    public function createSubcategory(string $actorId, array $input): array
    {
        $categoryId = trim((string) ($input['categoryId'] ?? ''));
        $slug = strtolower(trim((string) ($input['slug'] ?? '')));
        $nameAr = trim((string) ($input['nameAr'] ?? ''));
        $nameEn = trim((string) ($input['nameEn'] ?? ''));

        if (! $this->isUuid($categoryId) || $slug === '' || $nameAr === '' || $nameEn === '' || preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/', $slug) !== 1) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $descAr = isset($input['descriptionAr']) && trim((string) $input['descriptionAr']) !== '' ? trim((string) $input['descriptionAr']) : null;
        $descEn = isset($input['descriptionEn']) && trim((string) $input['descriptionEn']) !== '' ? trim((string) $input['descriptionEn']) : null;
        $icon = isset($input['iconName']) && trim((string) $input['iconName']) !== '' ? trim((string) $input['iconName']) : null;
        $sortOrder = max(0, min(9999, (int) ($input['sortOrder'] ?? 0)));
        $isActive = array_key_exists('isActive', $input) ? (bool) $input['isActive'] : true;

        try {
            $res = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $categoryId,
                $slug,
                $nameAr,
                $nameEn,
                $descAr,
                $descEn,
                $icon,
                $sortOrder,
                $isActive,
            ): array {
                $row = $conn->selectOne(
                    'INSERT INTO public.subcategories (category_id, slug, name_ar, name_en, description_ar, description_en, icon_name, sort_order, is_active)
                     VALUES (?::uuid, ?, ?, ?, ?, ?, ?, ?, ?::boolean)
                     RETURNING id, category_id, slug, name_ar, name_en, description_ar, description_en, icon_name, sort_order, is_active, created_at, updated_at',
                    [$categoryId, $slug, $nameAr, $nameEn, $descAr, $descEn, $icon, $sortOrder, $isActive ? 'true' : 'false'],
                );

                return ['ok' => true, 'status' => 201, 'subcategory' => self::formatSubcategory($row)];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }

        PublicCatalogService::invalidatePublicCatalogCaches();

        return $res;
    }

    /**
     * PATCH /api/v1/admin/subcategories/{id}
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    public function updateSubcategory(string $actorId, string $subcategoryId, array $input): array
    {
        if (! $this->isUuid($subcategoryId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $sets = [];
        $bindings = [];
        if (array_key_exists('categoryId', $input)) {
            $cid = trim((string) $input['categoryId']);
            if (! $this->isUuid($cid)) {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
            }
            $sets[] = 'category_id = ?::uuid';
            $bindings[] = $cid;
        }
        if (array_key_exists('slug', $input)) {
            $slug = strtolower(trim((string) $input['slug']));
            if ($slug === '' || preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/', $slug) !== 1) {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
            }
            $sets[] = 'slug = ?';
            $bindings[] = $slug;
        }
        if (array_key_exists('nameAr', $input)) {
            $v = trim((string) $input['nameAr']);
            if ($v === '') {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
            }
            $sets[] = 'name_ar = ?';
            $bindings[] = $v;
        }
        if (array_key_exists('nameEn', $input)) {
            $v = trim((string) $input['nameEn']);
            if ($v === '') {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
            }
            $sets[] = 'name_en = ?';
            $bindings[] = $v;
        }
        if (array_key_exists('descriptionAr', $input)) {
            $v = trim((string) ($input['descriptionAr'] ?? ''));
            $sets[] = 'description_ar = ?';
            $bindings[] = $v !== '' ? $v : null;
        }
        if (array_key_exists('descriptionEn', $input)) {
            $v = trim((string) ($input['descriptionEn'] ?? ''));
            $sets[] = 'description_en = ?';
            $bindings[] = $v !== '' ? $v : null;
        }
        if (array_key_exists('iconName', $input)) {
            $v = trim((string) ($input['iconName'] ?? ''));
            $sets[] = 'icon_name = ?';
            $bindings[] = $v !== '' ? $v : null;
        }
        if (array_key_exists('sortOrder', $input)) {
            $sets[] = 'sort_order = ?';
            $bindings[] = max(0, min(9999, (int) $input['sortOrder']));
        }
        if (array_key_exists('isActive', $input)) {
            $sets[] = 'is_active = ?::boolean';
            $bindings[] = ((bool) $input['isActive']) ? 'true' : 'false';
        }
        if ($sets === []) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }
        $bindings[] = $subcategoryId;

        try {
            $res = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($sets, $bindings): array {
                $row = $conn->selectOne(
                    'UPDATE public.subcategories SET '.implode(', ', $sets).'
                     WHERE id = ?::uuid
                     RETURNING id, category_id, slug, name_ar, name_en, description_ar, description_en, icon_name, sort_order, is_active, created_at, updated_at',
                    $bindings,
                );
                if ($row === null) {
                    return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
                }

                return ['ok' => true, 'status' => 200, 'subcategory' => self::formatSubcategory($row)];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }

        if ($res['ok']) {
            PublicCatalogService::invalidatePublicCatalogCaches();
        }

        return $res;
    }

    /**
     * DELETE /api/v1/admin/subcategories/{id} (`public.admin_delete_subcategory`)
     *
     * @return array<string, mixed>
     */
    public function deleteSubcategory(
        string $actorId,
        string $subcategoryId,
        ?string $reassignSubcategoryId = null,
        bool $clearSubcategoryReference = false,
    ): array {
        if (! $this->isUuid($subcategoryId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }
        if ($reassignSubcategoryId !== null && $reassignSubcategoryId !== '' && ! $this->isUuid($reassignSubcategoryId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            $res = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $subcategoryId,
                $reassignSubcategoryId,
                $clearSubcategoryReference,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_delete_subcategory(?::uuid, ?::uuid, ?::boolean)',
                    [
                        $subcategoryId,
                        $reassignSubcategoryId !== '' ? $reassignSubcategoryId : null,
                        $clearSubcategoryReference ? 'true' : 'false',
                    ],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                return ['ok' => true, 'status' => 200, 'result' => is_array($decoded) ? $decoded : []];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }

        PublicCatalogService::invalidatePublicCatalogCaches();

        return $res;
    }

    // -------------------------------------------------------------------------
    // F-055: Locations (Cities & Districts)
    // -------------------------------------------------------------------------

    /**
     * GET /api/v1/admin/locations (`public.admin_list_locations`)
     *
     * @param  array<string, mixed>  $filters
     * @return array<string, mixed>
     */
    public function listLocations(string $actorId, array $filters): array
    {
        $search = isset($filters['search']) && is_string($filters['search']) && trim($filters['search']) !== '' ? trim($filters['search']) : null;
        $status = (string) ($filters['status'] ?? 'all');
        $level = (string) ($filters['level'] ?? 'all');
        $page = max(1, (int) ($filters['page'] ?? 1));
        $pageSize = max(1, min(100, (int) ($filters['pageSize'] ?? 20)));
        $offset = ($page - 1) * $pageSize;

        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $search,
                $status,
                $level,
                $pageSize,
                $offset,
                $page,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_list_locations(?, ?, ?, ?, ?)',
                    [$search, $status, $level, $pageSize, $offset],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : null;
                if (! is_array($decoded)) {
                    return ['ok' => false, 'status' => 500, 'errorCode' => 'SERVER_ERROR'];
                }

                return ['ok' => true, 'status' => 200, 'payload' => $decoded, 'page' => $page, 'pageSize' => $pageSize];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }
    }

    /**
     * POST /api/v1/admin/locations
     * Enforces city (`parent_id IS NULL`) -> district (`parent_id` must reference an existing top-level city).
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    public function createLocation(string $actorId, array $input): array
    {
        $slug = strtolower(trim((string) ($input['slug'] ?? '')));
        $nameAr = trim((string) ($input['nameAr'] ?? ''));
        $nameEn = trim((string) ($input['nameEn'] ?? ''));
        $parentId = isset($input['parentId']) && trim((string) $input['parentId']) !== '' ? trim((string) $input['parentId']) : null;
        $rawLevel = isset($input['level']) && is_string($input['level']) ? strtolower(trim($input['level'])) : ($parentId === null ? 'city' : 'district');
        $countryCode = strtoupper(trim((string) ($input['countryCode'] ?? 'YE')));
        $latitude = array_key_exists('latitude', $input) && $input['latitude'] !== null && $input['latitude'] !== '' ? (float) $input['latitude'] : null;
        $longitude = array_key_exists('longitude', $input) && $input['longitude'] !== null && $input['longitude'] !== '' ? (float) $input['longitude'] : null;
        $sortOrder = max(0, min(9999, (int) ($input['sortOrder'] ?? 0)));
        $isActive = array_key_exists('isActive', $input) ? (bool) $input['isActive'] : true;

        if (
            $slug === '' || mb_strlen($nameAr, 'UTF-8') < 2 || mb_strlen($nameEn, 'UTF-8') < 2
            || preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/', $slug) !== 1
            || ! in_array($rawLevel, ['city', 'district'], true)
            || preg_match('/^[A-Z]{2}$/', $countryCode) !== 1
        ) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }
        if (($rawLevel === 'city' && $parentId !== null) || ($rawLevel === 'district' && $parentId === null)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'INVALID_PARENT_LOCATION'];
        }
        if ($parentId !== null && ! $this->isUuid($parentId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            $res = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $slug,
                $nameAr,
                $nameEn,
                $rawLevel,
                $parentId,
                $countryCode,
                $latitude,
                $longitude,
                $sortOrder,
                $isActive,
            ): array {
                if ($parentId !== null) {
                    $parent = $conn->selectOne('SELECT id, parent_id, level FROM public.locations WHERE id = ?::uuid', [$parentId]);
                    if ($parent === null || $parent->parent_id !== null || (string) $parent->level !== 'city') {
                        return ['ok' => false, 'status' => 422, 'errorCode' => 'INVALID_PARENT_LOCATION'];
                    }
                }

                $row = $conn->selectOne(
                    'INSERT INTO public.locations (slug, name_ar, name_en, level, parent_id, country_code, latitude, longitude, sort_order, is_active)
                     VALUES (?, ?, ?, ?::public.location_level, ?::uuid, ?, ?, ?, ?, ?::boolean)
                     RETURNING id, slug, name_ar, name_en, level, parent_id, country_code, latitude, longitude, sort_order, is_active, created_at, updated_at',
                    [$slug, $nameAr, $nameEn, $rawLevel, $parentId, $countryCode, $latitude, $longitude, $sortOrder, $isActive ? 'true' : 'false'],
                );

                return ['ok' => true, 'status' => 201, 'location' => self::formatLocation($row)];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }

        if ($res['ok']) {
            PublicCatalogService::invalidatePublicCatalogCaches();
        }

        return $res;
    }

    /**
     * PATCH /api/v1/admin/locations/{id}
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    public function updateLocation(string $actorId, string $locationId, array $input): array
    {
        if (! $this->isUuid($locationId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $sets = [];
        $bindings = [];
        $checkParentId = false;
        $newParentId = null;

        if (array_key_exists('slug', $input)) {
            $slug = strtolower(trim((string) $input['slug']));
            if ($slug === '' || preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/', $slug) !== 1) {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
            }
            $sets[] = 'slug = ?';
            $bindings[] = $slug;
        }
        if (array_key_exists('nameAr', $input)) {
            $v = trim((string) $input['nameAr']);
            if ($v === '') {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
            }
            $sets[] = 'name_ar = ?';
            $bindings[] = $v;
        }
        if (array_key_exists('nameEn', $input)) {
            $v = trim((string) $input['nameEn']);
            if ($v === '') {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
            }
            $sets[] = 'name_en = ?';
            $bindings[] = $v;
        }
        if (array_key_exists('parentId', $input)) {
            $rawP = $input['parentId'];
            $p = is_string($rawP) && trim($rawP) !== '' ? trim($rawP) : null;
            if ($p !== null) {
                if (! $this->isUuid($p) || $p === $locationId) {
                    return ['ok' => false, 'status' => 422, 'errorCode' => 'INVALID_PARENT_LOCATION'];
                }
                $checkParentId = true;
                $newParentId = $p;
            }
            $sets[] = 'parent_id = ?::uuid';
            $bindings[] = $p;
            $sets[] = 'level = ?::public.location_level';
            $bindings[] = $p === null ? 'city' : 'district';
        }
        if (array_key_exists('countryCode', $input)) {
            $cc = strtoupper(trim((string) $input['countryCode']));
            if (preg_match('/^[A-Z]{2}$/', $cc) !== 1) {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
            }
            $sets[] = 'country_code = ?';
            $bindings[] = $cc;
        }
        if (array_key_exists('latitude', $input)) {
            $sets[] = 'latitude = ?';
            $bindings[] = $input['latitude'] !== null && $input['latitude'] !== '' ? (float) $input['latitude'] : null;
        }
        if (array_key_exists('longitude', $input)) {
            $sets[] = 'longitude = ?';
            $bindings[] = $input['longitude'] !== null && $input['longitude'] !== '' ? (float) $input['longitude'] : null;
        }
        if (array_key_exists('sortOrder', $input)) {
            $sets[] = 'sort_order = ?';
            $bindings[] = max(0, min(9999, (int) $input['sortOrder']));
        }
        if (array_key_exists('isActive', $input)) {
            $sets[] = 'is_active = ?::boolean';
            $bindings[] = ((bool) $input['isActive']) ? 'true' : 'false';
        }
        if ($sets === []) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }
        $bindings[] = $locationId;

        try {
            $res = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $locationId,
                $sets,
                $bindings,
                $checkParentId,
                $newParentId,
            ): array {
                if ($checkParentId && $newParentId !== null) {
                    $parent = $conn->selectOne('SELECT id, parent_id FROM public.locations WHERE id = ?::uuid', [$newParentId]);
                    if ($parent === null || $parent->parent_id !== null) {
                        return ['ok' => false, 'status' => 422, 'errorCode' => 'INVALID_PARENT_LOCATION'];
                    }
                    $hasChildren = (bool) $conn->scalar('SELECT EXISTS (SELECT 1 FROM public.locations WHERE parent_id = ?::uuid)', [$locationId]);
                    if ($hasChildren) {
                        return ['ok' => false, 'status' => 422, 'errorCode' => 'LOCATION_HAS_CHILDREN'];
                    }
                }

                $row = $conn->selectOne(
                    'UPDATE public.locations SET '.implode(', ', $sets).'
                     WHERE id = ?::uuid
                     RETURNING id, slug, name_ar, name_en, level, parent_id, country_code, latitude, longitude, sort_order, is_active, created_at, updated_at',
                    $bindings,
                );
                if ($row === null) {
                    return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
                }

                return ['ok' => true, 'status' => 200, 'location' => self::formatLocation($row)];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }

        if ($res['ok']) {
            PublicCatalogService::invalidatePublicCatalogCaches();
        }

        return $res;
    }

    /**
     * DELETE /api/v1/admin/locations/{id} (`public.admin_delete_location`)
     *
     * @return array<string, mixed>
     */
    public function deleteLocation(string $actorId, string $locationId, ?string $reassignLocationId = null): array
    {
        if (! $this->isUuid($locationId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }
        if ($reassignLocationId !== null && $reassignLocationId !== '' && ! $this->isUuid($reassignLocationId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            $res = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($locationId, $reassignLocationId): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_delete_location(?::uuid, ?::uuid)',
                    [$locationId, $reassignLocationId !== '' ? $reassignLocationId : null],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                return ['ok' => true, 'status' => 200, 'result' => is_array($decoded) ? $decoded : []];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }

        PublicCatalogService::invalidatePublicCatalogCaches();

        return $res;
    }

    /**
     * POST /api/v1/admin/locations/swap-order (`public.admin_swap_location_order`)
     *
     * @return array<string, mixed>
     */
    public function swapLocationOrder(string $actorId, string $firstId, string $secondId): array
    {
        if (! $this->isUuid($firstId) || ! $this->isUuid($secondId) || $firstId === $secondId) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            $res = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($firstId, $secondId): array {
                $raw = $conn->scalar('SELECT public.admin_swap_location_order(?::uuid, ?::uuid)', [$firstId, $secondId]);
                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                return ['ok' => true, 'status' => 200, 'result' => is_array($decoded) ? $decoded : []];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }

        PublicCatalogService::invalidatePublicCatalogCaches();

        return $res;
    }

    // -------------------------------------------------------------------------
    // F-056: Providers & Qualifications
    // -------------------------------------------------------------------------

    /**
     * GET /api/v1/admin/providers (`public.admin_list_providers` + optional pending qualifications)
     *
     * @param  array<string, mixed>  $filters
     * @return array<string, mixed>
     */
    public function listProviders(string $actorId, array $filters): array
    {
        $search = isset($filters['search']) && is_string($filters['search']) && trim($filters['search']) !== '' ? trim($filters['search']) : null;
        $verification = (string) ($filters['verificationStatus'] ?? 'all');
        $publication = (string) ($filters['publicationStatus'] ?? 'all');
        $availability = (string) ($filters['availability'] ?? 'all');
        $categoryId = isset($filters['categoryId']) && is_string($filters['categoryId']) && $this->isUuid($filters['categoryId'])
            ? trim($filters['categoryId'])
            : null;
        $city = isset($filters['city']) && is_string($filters['city']) && trim($filters['city']) !== '' ? trim($filters['city']) : null;
        $queueOnly = (bool) ($filters['queueOnly'] ?? false);
        $page = max(1, (int) ($filters['page'] ?? 1));
        $pageSize = max(1, min(100, (int) ($filters['pageSize'] ?? 20)));
        $offset = ($page - 1) * $pageSize;

        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $search,
                $verification,
                $publication,
                $availability,
                $categoryId,
                $city,
                $queueOnly,
                $pageSize,
                $offset,
                $page,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_list_providers(?, ?, ?, ?, ?::uuid, ?, ?::boolean, ?, ?)',
                    [
                        $search,
                        $verification,
                        $publication,
                        $availability,
                        $categoryId,
                        $city,
                        $queueOnly ? 'true' : 'false',
                        $pageSize,
                        $offset,
                    ],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : null;
                if (! is_array($decoded)) {
                    return ['ok' => false, 'status' => 500, 'errorCode' => 'SERVER_ERROR'];
                }

                return ['ok' => true, 'status' => 200, 'payload' => $decoded, 'page' => $page, 'pageSize' => $pageSize];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }
    }

    /**
     * GET /api/v1/admin/providers?view=pending_qualifications
     *
     * @return array<string, mixed>
     */
    public function listPendingQualifications(string $actorId, int $limit = 30, int $offset = 0): array
    {
        $safeLimit = max(1, min(100, $limit));
        $safeOffset = max(0, $offset);

        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($safeLimit, $safeOffset): array {
                $raw = $conn->scalar('SELECT public.admin_list_pending_qualifications(?, ?)', [$safeLimit, $safeOffset]);
                $decoded = is_string($raw) ? json_decode($raw, true) : null;

                return ['ok' => true, 'status' => 200, 'payload' => is_array($decoded) ? $decoded : ['items' => [], 'total_count' => 0]];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }
    }

    /**
     * GET /api/v1/admin/providers/{id} (`public.admin_get_provider_detail` + live readiness snapshot)
     *
     * @return array<string, mixed>
     */
    public function getProviderDetail(string $actorId, string $providerId): array
    {
        if (! $this->isUuid($providerId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($providerId): array {
                $raw = $conn->scalar('SELECT public.admin_get_provider_detail(?::uuid)', [$providerId]);
                $decoded = is_string($raw) ? json_decode($raw, true) : null;
                if (! is_array($decoded)) {
                    return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
                }

                $readinessRaw = $conn->scalar('SELECT public.get_provider_readiness(?::uuid)', [$providerId]);
                $readiness = is_string($readinessRaw) ? json_decode($readinessRaw, true) : null;

                return [
                    'ok' => true,
                    'status' => 200,
                    'detail' => $decoded,
                    'readiness' => is_array($readiness) ? $readiness : null,
                ];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }
    }

    /**
     * POST /api/v1/admin/providers/{id}/verification (`public.admin_review_provider_verification`)
     *
     * @return array<string, mixed>
     */
    public function reviewProviderVerification(
        string $actorId,
        string $providerId,
        string $decision,
        ?string $rejectionReason,
        ?string $verificationNotes,
    ): array {
        if (! $this->isUuid($providerId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            $res = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $providerId,
                $decision,
                $rejectionReason,
                $verificationNotes,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_review_provider_verification(?::uuid, ?, ?, ?)',
                    [
                        $providerId,
                        strtolower(trim($decision)),
                        $rejectionReason !== null && trim($rejectionReason) !== '' ? trim($rejectionReason) : null,
                        $verificationNotes !== null && trim($verificationNotes) !== '' ? trim($verificationNotes) : null,
                    ],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                return ['ok' => true, 'status' => 200, 'result' => is_array($decoded) ? $decoded : []];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }

        PublicCatalogService::invalidatePublicCatalogCaches();

        return $res;
    }

    /**
     * PATCH /api/v1/admin/providers/{id}/publication (`public.admin_set_provider_publication_status`)
     *
     * @return array<string, mixed>
     */
    public function setProviderPublicationStatus(
        string $actorId,
        string $providerId,
        bool $isPublished,
        ?string $reason,
    ): array {
        if (! $this->isUuid($providerId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            $res = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($providerId, $isPublished, $reason): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_set_provider_publication_status(?::uuid, ?::boolean, ?)',
                    [
                        $providerId,
                        $isPublished ? 'true' : 'false',
                        $reason !== null && trim($reason) !== '' ? trim($reason) : null,
                    ],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                return ['ok' => true, 'status' => 200, 'result' => is_array($decoded) ? $decoded : []];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }

        PublicCatalogService::invalidatePublicCatalogCaches();

        return $res;
    }

    /**
     * PATCH /api/v1/admin/providers/{id}/restrictions (`public.admin_set_provider_service_restriction`)
     *
     * @return array<string, mixed>
     */
    public function setProviderServiceRestriction(
        string $actorId,
        string $providerId,
        bool $restrictCreation,
        bool $restrictPublication,
        string $reason,
    ): array {
        if (! $this->isUuid($providerId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $cleanReason = trim($reason);
        if (mb_strlen($cleanReason, 'UTF-8') < 10) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'REASON_REQUIRED'];
        }

        try {
            $res = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $providerId,
                $restrictCreation,
                $restrictPublication,
                $cleanReason,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_set_provider_service_restriction(?::uuid, ?::boolean, ?::boolean, ?)',
                    [
                        $providerId,
                        $restrictCreation ? 'true' : 'false',
                        $restrictPublication ? 'true' : 'false',
                        $cleanReason,
                    ],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                return ['ok' => true, 'status' => 200, 'result' => is_array($decoded) ? $decoded : []];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }

        PublicCatalogService::invalidatePublicCatalogCaches();

        return $res;
    }

    /**
     * POST /api/v1/admin/qualifications/{id}/review (`public.admin_review_qualification`)
     *
     * @return array<string, mixed>
     */
    public function reviewQualification(
        string $actorId,
        string $qualificationId,
        string $decision,
        ?string $rejectionReason,
    ): array {
        if (! $this->isUuid($qualificationId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            $res = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $qualificationId,
                $decision,
                $rejectionReason,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_review_qualification(?::uuid, ?, ?)',
                    [
                        $qualificationId,
                        strtolower(trim($decision)),
                        $rejectionReason !== null && trim($rejectionReason) !== '' ? trim($rejectionReason) : null,
                    ],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                return ['ok' => true, 'status' => 200, 'result' => is_array($decoded) ? $decoded : []];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }

        PublicCatalogService::invalidatePublicCatalogCaches();

        return $res;
    }

    // -------------------------------------------------------------------------
    // F-057: Services Moderation
    // -------------------------------------------------------------------------

    /**
     * GET /api/v1/admin/services (`public.admin_list_services`)
     *
     * @param  array<string, mixed>  $filters
     * @return array<string, mixed>
     */
    public function listServices(string $actorId, array $filters): array
    {
        $search = isset($filters['search']) && is_string($filters['search']) && trim($filters['search']) !== '' ? trim($filters['search']) : null;
        $status = (string) ($filters['status'] ?? 'all');
        $categoryId = isset($filters['categoryId']) && is_string($filters['categoryId']) && $this->isUuid($filters['categoryId'])
            ? trim($filters['categoryId'])
            : null;
        $subcategoryId = isset($filters['subcategoryId']) && is_string($filters['subcategoryId']) && $this->isUuid($filters['subcategoryId'])
            ? trim($filters['subcategoryId'])
            : null;
        $pricingModel = (string) ($filters['pricingModel'] ?? 'all');
        $city = isset($filters['city']) && is_string($filters['city']) && trim($filters['city']) !== '' ? trim($filters['city']) : null;
        $providerId = isset($filters['providerId']) && is_string($filters['providerId']) && $this->isUuid($filters['providerId'])
            ? trim($filters['providerId'])
            : null;
        $page = max(1, (int) ($filters['page'] ?? 1));
        $pageSize = max(1, min(100, (int) ($filters['pageSize'] ?? 20)));
        $offset = ($page - 1) * $pageSize;

        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $search,
                $status,
                $categoryId,
                $subcategoryId,
                $pricingModel,
                $city,
                $providerId,
                $pageSize,
                $offset,
                $page,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_list_services(?, ?, ?::uuid, ?::uuid, ?, ?, ?::uuid, ?, ?)',
                    [$search, $status, $categoryId, $subcategoryId, $pricingModel, $city, $providerId, $pageSize, $offset],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : null;
                if (! is_array($decoded)) {
                    return ['ok' => false, 'status' => 500, 'errorCode' => 'SERVER_ERROR'];
                }

                return ['ok' => true, 'status' => 200, 'payload' => $decoded, 'page' => $page, 'pageSize' => $pageSize];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }
    }

    /**
     * GET /api/v1/admin/services/{id} (`public.admin_get_service_detail`)
     *
     * @return array<string, mixed>
     */
    public function getServiceDetail(string $actorId, string $serviceId): array
    {
        if (! $this->isUuid($serviceId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($serviceId): array {
                $raw = $conn->scalar('SELECT public.admin_get_service_detail(?::uuid)', [$serviceId]);
                $decoded = is_string($raw) ? json_decode($raw, true) : null;
                if (! is_array($decoded)) {
                    return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
                }

                return ['ok' => true, 'status' => 200, 'detail' => $decoded];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }
    }

    /**
     * POST /api/v1/admin/services/{id}/moderation (`deactivate` | `reactivate` | `recategorize`)
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    public function moderateService(string $actorId, string $serviceId, array $input): array
    {
        if (! $this->isUuid($serviceId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $action = strtolower(trim((string) ($input['action'] ?? '')));
        $reason = isset($input['reason']) && is_string($input['reason']) && trim($input['reason']) !== '' ? trim($input['reason']) : null;

        try {
            $res = ActorContext::runAs($actorId, function (ConnectionInterface $conn) use ($serviceId, $action, $reason, $input): array {
                if ($action === 'deactivate') {
                    if ($reason === null || mb_strlen($reason, 'UTF-8') < 10) {
                        return ['ok' => false, 'status' => 422, 'errorCode' => 'REASON_REQUIRED'];
                    }
                    $raw = $conn->scalar('SELECT public.admin_deactivate_service(?::uuid, ?)', [$serviceId, $reason]);
                } elseif ($action === 'reactivate') {
                    $raw = $conn->scalar('SELECT public.admin_reactivate_service(?::uuid, ?)', [$serviceId, $reason]);
                } elseif ($action === 'recategorize') {
                    $categoryId = trim((string) ($input['categoryId'] ?? ''));
                    $subcategoryId = isset($input['subcategoryId']) && trim((string) $input['subcategoryId']) !== ''
                        ? trim((string) $input['subcategoryId'])
                        : null;
                    if (! $this->isUuid($categoryId) || ($subcategoryId !== null && ! $this->isUuid($subcategoryId))) {
                        return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
                    }
                    $raw = $conn->scalar(
                        'SELECT public.admin_recategorize_service(?::uuid, ?::uuid, ?::uuid, ?)',
                        [$serviceId, $categoryId, $subcategoryId, $reason],
                    );
                } else {
                    return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
                }

                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                return ['ok' => true, 'status' => 200, 'result' => is_array($decoded) ? $decoded : []];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }

        if ($res['ok']) {
            PublicCatalogService::invalidatePublicCatalogCaches();
        }

        return $res;
    }

    /**
     * DELETE /api/v1/admin/services/{id} (`public.admin_delete_service`)
     *
     * @return array<string, mixed>
     */
    public function deleteService(string $actorId, string $serviceId, string $reason): array
    {
        if (! $this->isUuid($serviceId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }
        $cleanReason = trim($reason);
        if (mb_strlen($cleanReason, 'UTF-8') < 10) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'REASON_REQUIRED'];
        }

        try {
            $res = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($serviceId, $cleanReason): array {
                $raw = $conn->scalar('SELECT public.admin_delete_service(?::uuid, ?)', [$serviceId, $cleanReason]);
                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                return ['ok' => true, 'status' => 200, 'result' => is_array($decoded) ? $decoded : []];
            });
        } catch (Throwable $e) {
            return $this->mapException($e);
        }

        PublicCatalogService::invalidatePublicCatalogCaches();

        return $res;
    }

    /**
     * @return array<string, mixed>
     */
    private static function formatCategory(object $r): array
    {
        return [
            'id' => (string) $r->id,
            'slug' => (string) $r->slug,
            'nameAr' => (string) $r->name_ar,
            'nameEn' => (string) $r->name_en,
            'descriptionAr' => $r->description_ar !== null ? (string) $r->description_ar : null,
            'descriptionEn' => $r->description_en !== null ? (string) $r->description_en : null,
            'iconName' => $r->icon_name !== null ? (string) $r->icon_name : null,
            'sortOrder' => (int) $r->sort_order,
            'isActive' => (bool) $r->is_active,
            'createdAt' => (string) $r->created_at,
            'updatedAt' => (string) $r->updated_at,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private static function formatSubcategory(object $r): array
    {
        return [
            'id' => (string) $r->id,
            'categoryId' => (string) $r->category_id,
            'slug' => (string) $r->slug,
            'nameAr' => (string) $r->name_ar,
            'nameEn' => (string) $r->name_en,
            'descriptionAr' => $r->description_ar !== null ? (string) $r->description_ar : null,
            'descriptionEn' => $r->description_en !== null ? (string) $r->description_en : null,
            'iconName' => $r->icon_name !== null ? (string) $r->icon_name : null,
            'sortOrder' => (int) $r->sort_order,
            'isActive' => (bool) $r->is_active,
            'createdAt' => (string) $r->created_at,
            'updatedAt' => (string) $r->updated_at,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private static function formatLocation(object $r): array
    {
        return [
            'id' => (string) $r->id,
            'slug' => (string) $r->slug,
            'nameAr' => (string) $r->name_ar,
            'nameEn' => (string) $r->name_en,
            'level' => (string) ($r->level ?? ($r->parent_id === null ? 'city' : 'district')),
            'parentId' => $r->parent_id !== null ? (string) $r->parent_id : null,
            'countryCode' => isset($r->country_code) ? trim((string) $r->country_code) : 'YE',
            'latitude' => isset($r->latitude) && $r->latitude !== null ? (float) $r->latitude : null,
            'longitude' => isset($r->longitude) && $r->longitude !== null ? (float) $r->longitude : null,
            'sortOrder' => (int) $r->sort_order,
            'isActive' => (bool) $r->is_active,
            'createdAt' => (string) $r->created_at,
            'updatedAt' => isset($r->updated_at) ? (string) $r->updated_at : (string) $r->created_at,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function mapException(Throwable $e): array
    {
        $msg = $e->getMessage();

        foreach ([
            'CATEGORY_HAS_SERVICES' => [409, 'CATEGORY_HAS_SERVICES'],
            'CATEGORY_HAS_PROVIDERS' => [409, 'CATEGORY_HAS_PROVIDERS'],
            'CATEGORY_HAS_SUBCATEGORIES' => [409, 'CATEGORY_HAS_SUBCATEGORIES'],
            'SUBCATEGORY_HAS_SERVICES' => [409, 'SUBCATEGORY_HAS_SERVICES'],
            'LOCATION_HAS_CHILDREN' => [409, 'LOCATION_HAS_CHILDREN'],
            'LOCATION_HAS_SERVICES' => [409, 'LOCATION_HAS_SERVICES'],
            'LOCATION_HAS_PROVIDERS' => [409, 'LOCATION_HAS_PROVIDERS'],
            'LOCATION_HAS_PROFILES' => [409, 'LOCATION_HAS_PROFILES'],
            'SERVICE_HAS_ACTIVE_REQUESTS' => [409, 'SERVICE_HAS_ACTIVE_REQUESTS'],
            'SERVICE_HAS_HISTORICAL_REQUESTS' => [409, 'SERVICE_HAS_HISTORICAL_REQUESTS'],
            'INVALID_SUBCATEGORY' => [422, 'INVALID_SUBCATEGORY'],
            'INVALID_CATEGORY' => [422, 'INVALID_CATEGORY'],
            'CATEGORY_INACTIVE' => [422, 'CATEGORY_INACTIVE'],
            'SUBCATEGORY_INACTIVE' => [422, 'SUBCATEGORY_INACTIVE'],
            'PROVIDER_ACCOUNT_SUSPENDED' => [422, 'PROVIDER_ACCOUNT_SUSPENDED'],
            'PROVIDER_UNPUBLISHED' => [422, 'PROVIDER_UNPUBLISHED'],
            'PROVIDER_IDENTITY_UNAPPROVED' => [422, 'PROVIDER_IDENTITY_UNAPPROVED'],
            'PROVIDER_PUBLICATION_RESTRICTED' => [422, 'PROVIDER_PUBLICATION_RESTRICTED'],
            'PROVIDER_REQUIREMENTS_INCOMPLETE' => [422, 'PROVIDER_REQUIREMENTS_INCOMPLETE'],
            'REJECTION_REASON_REQUIRED' => [422, 'REJECTION_REASON_REQUIRED'],
            'REASON_REQUIRED' => [422, 'REASON_REQUIRED'],
            'NO_STATUS_CHANGE' => [409, 'NO_STATUS_CHANGE'],
            'NO_CATEGORY_CHANGE' => [409, 'NO_CATEGORY_CHANGE'],
            'INVALID_STATE_TRANSITION' => [409, 'INVALID_STATE_TRANSITION'],
            'SAME_REASSIGN_TARGET' => [422, 'SAME_REASSIGN_TARGET'],
            'INVALID_REASSIGN_CITY_TARGET' => [422, 'INVALID_REASSIGN_CITY_TARGET'],
            'INVALID_REASSIGN_TARGET' => [422, 'INVALID_REASSIGN_TARGET'],
        ] as $needle => [$status, $code]) {
            if (str_contains($msg, $needle)) {
                return ['ok' => false, 'status' => $status, 'errorCode' => $code];
            }
        }

        if (str_contains($msg, '23505')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'DUPLICATE_CONFLICT'];
        }
        if (str_contains($msg, '23503')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'REFERENTIAL_CONFLICT'];
        }
        if (str_contains($msg, 'NOT_FOUND') || str_contains($msg, 'Not found')) {
            return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
        }
        if (str_contains($msg, 'FORBIDDEN') || str_contains($msg, '42501') || str_contains($msg, 'row-level security')) {
            return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
        }

        return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
    }

    private function isUuid(string $value): bool
    {
        return preg_match(self::UUID_REGEX, trim($value)) === 1;
    }
}
