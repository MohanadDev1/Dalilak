<?php

namespace App\Services;

use App\Support\ActorContext;
use App\Support\IdentityDocumentSecurity;
use App\Support\PaymentMethodValidator;
use App\Support\ProviderStorageManager;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\QueryException;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Str;

/**
 * Provider Services Management (`F-026`, `T-SRV-01`, `T-SRV-02`).
 *
 * Enforces server-side:
 * - Provider readiness gating (all 8 mandatory checks) before creation & publication
 * - Administrative trust capability checks (`create_service`, `publish_service`)
 * - Paid remote-capable service payment-method requirement (`remote`/`both` & price null or > 0)
 * - Active category & composite `(subcategory_id, category_id)` integrity
 * - Active-order delete guard (`service_requests` FK `ON DELETE RESTRICT`)
 * - `service-images` public upload lifecycle + cleanup + catalog cache invalidation
 */
final class ProviderServicesService
{
    private const UUID_REGEX = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i';

    private const PRICING_MODELS = ['fixed', 'starting_at', 'hourly', 'custom_quote'];

    private const DELIVERY_TYPES = ['in_person', 'remote', 'both'];

    private const STATUSES = ['draft', 'published', 'inactive'];

    private const CURRENCIES = ['YER', 'SAR', 'USD'];

    public function __construct(
        private readonly ProviderReadinessService $readiness,
        private readonly ProviderStorageManager $storage,
    ) {}

    /**
     * @return array{ok: bool, services: array<int, array<string, mixed>>, providerSlug: ?string, readiness: array<string, mixed>}
     */
    public function listOwn(string $userId): array
    {
        return ActorContext::runAs($userId, function (ConnectionInterface $conn) use ($userId): array {
            $provider = $conn->table('provider_profiles')
                ->where('user_id', $userId)
                ->first(['id', 'slug']);

            $readiness = $this->readiness->evaluateInConnection($conn, $userId)['readiness'];

            if ($provider === null) {
                return [
                    'ok' => true,
                    'services' => [],
                    'providerSlug' => null,
                    'readiness' => $readiness,
                ];
            }

            $rows = $conn->select(
                <<<'SQL'
                SELECT
                    s.*,
                    c.name_ar AS category_name_ar,
                    c.name_en AS category_name_en,
                    sc.name_ar AS subcategory_name_ar,
                    sc.name_en AS subcategory_name_en,
                    (SELECT count(*)::integer FROM public.service_requests sr WHERE sr.service_id = s.id) AS requests_count
                FROM public.services s
                LEFT JOIN public.categories c ON c.id = s.category_id
                LEFT JOIN public.subcategories sc ON sc.id = s.subcategory_id
                WHERE s.provider_id = ?
                ORDER BY s.updated_at DESC, s.created_at DESC
                SQL,
                [$provider->id],
            );

            $services = [];
            foreach ($rows as $row) {
                $services[] = $this->formatService($row);
            }

            return [
                'ok' => true,
                'services' => $services,
                'providerSlug' => $provider->slug !== null ? (string) $provider->slug : null,
                'readiness' => $readiness,
            ];
        });
    }

    /**
     * @param  array<string, mixed>  $fields
     * @return array{ok: bool, service?: array<string, mixed>, readiness?: array<string, mixed>, errorCode?: string, status?: int}
     */
    public function create(string $userId, array $fields, ?UploadedFile $coverImage = null, ?string $baseUrl = null): array
    {
        $validated = $this->validateServiceFields($fields, requireAll: true);
        if (! $validated['ok']) {
            return ['ok' => false, 'errorCode' => $validated['code'], 'status' => 422];
        }

        $validatedCover = null;
        if ($coverImage !== null) {
            $validatedCover = $this->validateCoverImage($coverImage);
            if (! $validatedCover['ok']) {
                return ['ok' => false, 'errorCode' => $validatedCover['code'], 'status' => 422];
            }
        }

        $uploadedPath = null;

        try {
            $result = ActorContext::runAs($userId, function (ConnectionInterface $conn) use (
                $userId,
                $validated,
                $validatedCover,
                $baseUrl,
                &$uploadedPath,
            ): array {
                $provider = $conn->table('provider_profiles')
                    ->where('user_id', $userId)
                    ->first(['id', 'slug', 'city', 'area']);

                if ($provider === null) {
                    return ['ok' => false, 'errorCode' => 'PROVIDER_PROFILE_REQUIRED', 'status' => 403];
                }

                // 1. Server-side readiness gate
                $readiness = $this->readiness->evaluateInConnection($conn, $userId)['readiness'];
                if (! $readiness['canCreateService']) {
                    return [
                        'ok' => false,
                        'errorCode' => 'PROVIDER_NOT_ELIGIBLE_CREATE',
                        'readiness' => $readiness,
                        'status' => 403,
                    ];
                }

                $targetStatus = $validated['status'];
                if ($targetStatus === 'published' && ! $readiness['canPublishService']) {
                    return [
                        'ok' => false,
                        'errorCode' => 'PROVIDER_NOT_ELIGIBLE_PUBLISH',
                        'readiness' => $readiness,
                        'status' => 403,
                    ];
                }

                // 2. Trust restriction capability check
                $createTrust = $this->evaluateTrustCapability($conn, 'create_service');
                if (! $createTrust['allowed']) {
                    return ['ok' => false, 'errorCode' => 'SERVICE_CREATION_RESTRICTED', 'status' => 403];
                }
                if ($targetStatus === 'published') {
                    $publishTrust = $this->evaluateTrustCapability($conn, 'publish_service');
                    if (! $publishTrust['allowed']) {
                        return ['ok' => false, 'errorCode' => 'SERVICE_PUBLICATION_RESTRICTED', 'status' => 403];
                    }
                }

                // 3. Paid remote-capable payment method gate
                if (
                    $targetStatus === 'published'
                    && PaymentMethodValidator::isPaidRemoteCapableService($validated['deliveryType'], $validated['priceAmount'])
                    && $readiness['activePaymentMethodsCount'] < 1
                ) {
                    return [
                        'ok' => false,
                        'errorCode' => 'PAYMENT_METHOD_REQUIRED_FOR_REMOTE_SERVICE',
                        'readiness' => $readiness,
                        'status' => 422,
                    ];
                }

                // 4. Category & composite (subcategory_id, category_id) validation
                $catError = $this->validateCategoryHierarchy($conn, $validated['categoryId'], $validated['subcategoryId']);
                if ($catError !== null) {
                    return ['ok' => false, 'errorCode' => $catError, 'status' => 422];
                }

                // 5. Optional cover image storage
                $coverUrl = null;
                if ($validatedCover !== null) {
                    $uploadedPath = ProviderStorageManager::buildOwnerScopedPath($userId, $validatedCover['ext']);
                    $this->storage->storeAndRecord(
                        $conn,
                        ProviderStorageManager::BUCKET_SERVICE_IMAGES,
                        $uploadedPath,
                        $validatedCover['bytes'],
                        $validatedCover['mime'],
                    );
                    $coverUrl = $this->storage->buildPublicUrl(
                        ProviderStorageManager::BUCKET_SERVICE_IMAGES,
                        $uploadedPath,
                        $baseUrl,
                    );
                }

                $slug = $this->generateUniqueSlug($conn, $validated['titleEn'] ?? $validated['titleAr']);
                $deliveryMode = $this->mapDeliveryMode($validated['deliveryType']);
                $isActive = $targetStatus === 'published';
                $city = $validated['city'] ?? ($provider->city !== null ? (string) $provider->city : null);
                $area = $validated['area'] ?? ($provider->area !== null ? (string) $provider->area : null);

                $inserted = $conn->selectOne(
                    <<<'SQL'
                    INSERT INTO public.services (
                        provider_id,
                        category_id,
                        subcategory_id,
                        slug,
                        title_ar,
                        title_en,
                        description_ar,
                        description_en,
                        pricing_model,
                        price_amount,
                        pricing_unit,
                        currency_code,
                        delivery_mode,
                        delivery_type,
                        city,
                        area,
                        cover_image_url,
                        status,
                        is_active
                    ) VALUES (
                        ?, ?, ?, ?, ?, ?, ?, ?,
                        ?::public.service_pricing_model, ?, ?, ?,
                        ?::public.service_delivery_mode, ?::public.provider_delivery_preference,
                        ?, ?, ?, ?::public.service_publication_status, ?
                    )
                    RETURNING *
                    SQL,
                    [
                        $provider->id,
                        $validated['categoryId'],
                        $validated['subcategoryId'],
                        $slug,
                        $validated['titleAr'],
                        $validated['titleEn'],
                        $validated['descriptionAr'],
                        $validated['descriptionEn'],
                        $validated['pricingModel'],
                        $validated['priceAmount'],
                        $validated['pricingUnit'],
                        $validated['currencyCode'],
                        $deliveryMode,
                        $validated['deliveryType'],
                        $city,
                        $area,
                        $coverUrl,
                        $targetStatus,
                        $isActive,
                    ],
                );

                return $inserted !== null
                    ? [
                        'ok' => true,
                        'service' => $this->formatService($inserted),
                        'readiness' => $this->readiness->evaluateInConnection($conn, $userId)['readiness'],
                    ]
                    : ['ok' => false, 'errorCode' => 'CREATE_FAILED', 'status' => 500];
            });

            if (! $result['ok'] && $uploadedPath !== null) {
                $this->storage->rollbackUncommitted($userId, ProviderStorageManager::BUCKET_SERVICE_IMAGES, [$uploadedPath]);
            }

            if ($result['ok']) {
                PublicCatalogService::invalidatePublicCatalogCaches();
            }

            return $result;
        } catch (QueryException $e) {
            if ($uploadedPath !== null) {
                $this->storage->rollbackUncommitted($userId, ProviderStorageManager::BUCKET_SERVICE_IMAGES, [$uploadedPath]);
            }

            return $this->mapServiceQueryException($e);
        } catch (\Throwable $e) {
            if ($uploadedPath !== null) {
                $this->storage->rollbackUncommitted($userId, ProviderStorageManager::BUCKET_SERVICE_IMAGES, [$uploadedPath]);
            }

            throw $e;
        }
    }

    /**
     * @param  array<string, mixed>  $fields
     * @return array{ok: bool, service?: array<string, mixed>, readiness?: array<string, mixed>, errorCode?: string, status?: int}
     */
    public function update(string $userId, string $serviceId, array $fields, ?UploadedFile $coverImage = null, ?string $baseUrl = null): array
    {
        $normalizedId = strtolower(trim($serviceId));
        if (preg_match(self::UUID_REGEX, $normalizedId) !== 1) {
            return ['ok' => false, 'errorCode' => 'VALIDATION_ERROR', 'status' => 422];
        }

        $validatedCover = null;
        if ($coverImage !== null) {
            $validatedCover = $this->validateCoverImage($coverImage);
            if (! $validatedCover['ok']) {
                return ['ok' => false, 'errorCode' => $validatedCover['code'], 'status' => 422];
            }
        }

        $uploadedPath = null;
        $oldCoverToCleanup = null;

        try {
            $result = ActorContext::runAs($userId, function (ConnectionInterface $conn) use (
                $userId,
                $normalizedId,
                $fields,
                $validatedCover,
                $baseUrl,
                &$uploadedPath,
                &$oldCoverToCleanup,
            ): array {
                $provider = $conn->table('provider_profiles')
                    ->where('user_id', $userId)
                    ->first(['id']);

                if ($provider === null) {
                    return ['ok' => false, 'errorCode' => 'PROVIDER_PROFILE_REQUIRED', 'status' => 403];
                }

                $existing = $conn->table('services')
                    ->where('id', $normalizedId)
                    ->where('provider_id', $provider->id)
                    ->first();

                if ($existing === null) {
                    return ['ok' => false, 'errorCode' => 'NOT_FOUND', 'status' => 404];
                }

                // Merge incoming fields onto existing values for consistent validation
                $merged = [
                    'titleAr' => $fields['titleAr'] ?? (string) $existing->title_ar,
                    'titleEn' => array_key_exists('titleEn', $fields) ? $fields['titleEn'] : $existing->title_en,
                    'descriptionAr' => $fields['descriptionAr'] ?? (string) $existing->description_ar,
                    'descriptionEn' => array_key_exists('descriptionEn', $fields) ? $fields['descriptionEn'] : $existing->description_en,
                    'categoryId' => $fields['categoryId'] ?? (string) $existing->category_id,
                    'subcategoryId' => array_key_exists('subcategoryId', $fields) ? $fields['subcategoryId'] : $existing->subcategory_id,
                    'pricingModel' => $fields['pricingModel'] ?? (string) $existing->pricing_model,
                    'priceAmount' => array_key_exists('priceAmount', $fields) ? $fields['priceAmount'] : $existing->price_amount,
                    'pricingUnit' => array_key_exists('pricingUnit', $fields) ? $fields['pricingUnit'] : $existing->pricing_unit,
                    'currencyCode' => $fields['currencyCode'] ?? trim((string) $existing->currency_code),
                    'deliveryType' => $fields['deliveryType'] ?? (string) $existing->delivery_type,
                    'city' => array_key_exists('city', $fields) ? $fields['city'] : $existing->city,
                    'area' => array_key_exists('area', $fields) ? $fields['area'] : $existing->area,
                    'status' => $fields['status'] ?? (string) $existing->status,
                ];

                $validated = $this->validateServiceFields($merged, requireAll: true);
                if (! $validated['ok']) {
                    return ['ok' => false, 'errorCode' => $validated['code'], 'status' => 422];
                }

                $catError = $this->validateCategoryHierarchy($conn, $validated['categoryId'], $validated['subcategoryId']);
                if ($catError !== null) {
                    return ['ok' => false, 'errorCode' => $catError, 'status' => 422];
                }

                $targetStatus = $validated['status'];
                $wasPublished = (string) $existing->status === 'published';
                $readiness = $this->readiness->evaluateInConnection($conn, $userId)['readiness'];

                if ($targetStatus === 'published') {
                    if (! $wasPublished && ! $readiness['canPublishService']) {
                        return [
                            'ok' => false,
                            'errorCode' => 'PROVIDER_NOT_ELIGIBLE_PUBLISH',
                            'readiness' => $readiness,
                            'status' => 403,
                        ];
                    }

                    $publishTrust = $this->evaluateTrustCapability($conn, 'publish_service');
                    if (! $wasPublished && ! $publishTrust['allowed']) {
                        return ['ok' => false, 'errorCode' => 'SERVICE_PUBLICATION_RESTRICTED', 'status' => 403];
                    }

                    if (
                        PaymentMethodValidator::isPaidRemoteCapableService($validated['deliveryType'], $validated['priceAmount'])
                        && $readiness['activePaymentMethodsCount'] < 1
                    ) {
                        return [
                            'ok' => false,
                            'errorCode' => 'PAYMENT_METHOD_REQUIRED_FOR_REMOTE_SERVICE',
                            'readiness' => $readiness,
                            'status' => 422,
                        ];
                    }
                }

                $coverUrl = $existing->cover_image_url !== null ? (string) $existing->cover_image_url : null;
                $existingRelPath = $this->storage->extractRelativePathFromPublicUrl(
                    $coverUrl,
                    ProviderStorageManager::BUCKET_SERVICE_IMAGES,
                );
                $removeCover = filter_var($fields['removeCoverImage'] ?? false, FILTER_VALIDATE_BOOLEAN);

                if ($validatedCover !== null) {
                    $uploadedPath = ProviderStorageManager::buildOwnerScopedPath($userId, $validatedCover['ext']);
                    $this->storage->storeAndRecord(
                        $conn,
                        ProviderStorageManager::BUCKET_SERVICE_IMAGES,
                        $uploadedPath,
                        $validatedCover['bytes'],
                        $validatedCover['mime'],
                    );
                    $coverUrl = $this->storage->buildPublicUrl(
                        ProviderStorageManager::BUCKET_SERVICE_IMAGES,
                        $uploadedPath,
                        $baseUrl,
                    );
                    $oldCoverToCleanup = $existingRelPath;
                } elseif ($removeCover) {
                    $coverUrl = null;
                    $oldCoverToCleanup = $existingRelPath;
                }

                $deliveryMode = $this->mapDeliveryMode($validated['deliveryType']);
                $isActive = $targetStatus === 'published';

                $updated = $conn->selectOne(
                    <<<'SQL'
                    UPDATE public.services
                    SET
                        category_id = ?,
                        subcategory_id = ?,
                        title_ar = ?,
                        title_en = ?,
                        description_ar = ?,
                        description_en = ?,
                        pricing_model = ?::public.service_pricing_model,
                        price_amount = ?,
                        pricing_unit = ?,
                        currency_code = ?,
                        delivery_mode = ?::public.service_delivery_mode,
                        delivery_type = ?::public.provider_delivery_preference,
                        city = ?,
                        area = ?,
                        cover_image_url = ?,
                        status = ?::public.service_publication_status,
                        is_active = ?,
                        updated_at = timezone('utc', now())
                    WHERE id = ? AND provider_id = ?
                    RETURNING *
                    SQL,
                    [
                        $validated['categoryId'],
                        $validated['subcategoryId'],
                        $validated['titleAr'],
                        $validated['titleEn'],
                        $validated['descriptionAr'],
                        $validated['descriptionEn'],
                        $validated['pricingModel'],
                        $validated['priceAmount'],
                        $validated['pricingUnit'],
                        $validated['currencyCode'],
                        $deliveryMode,
                        $validated['deliveryType'],
                        $validated['city'],
                        $validated['area'],
                        $coverUrl,
                        $targetStatus,
                        $isActive,
                        $normalizedId,
                        $provider->id,
                    ],
                );

                return $updated !== null
                    ? [
                        'ok' => true,
                        'service' => $this->formatService($updated),
                        'readiness' => $this->readiness->evaluateInConnection($conn, $userId)['readiness'],
                    ]
                    : ['ok' => false, 'errorCode' => 'UPDATE_FAILED', 'status' => 500];
            });

            if (! $result['ok'] && $uploadedPath !== null) {
                $this->storage->rollbackUncommitted($userId, ProviderStorageManager::BUCKET_SERVICE_IMAGES, [$uploadedPath]);
            }

            if ($result['ok']) {
                if ($oldCoverToCleanup !== null) {
                    $this->storage->rollbackUncommitted($userId, ProviderStorageManager::BUCKET_SERVICE_IMAGES, [$oldCoverToCleanup]);
                }
                PublicCatalogService::invalidatePublicCatalogCaches();
            }

            return $result;
        } catch (QueryException $e) {
            if ($uploadedPath !== null) {
                $this->storage->rollbackUncommitted($userId, ProviderStorageManager::BUCKET_SERVICE_IMAGES, [$uploadedPath]);
            }

            return $this->mapServiceQueryException($e);
        } catch (\Throwable $e) {
            if ($uploadedPath !== null) {
                $this->storage->rollbackUncommitted($userId, ProviderStorageManager::BUCKET_SERVICE_IMAGES, [$uploadedPath]);
            }

            throw $e;
        }
    }

    /**
     * Updates a service's status (`draft` / `published` / `inactive`).
     *
     * @return array{ok: bool, service?: array<string, mixed>, readiness?: array<string, mixed>, errorCode?: string, status?: int}
     */
    public function updateStatus(string $userId, string $serviceId, string $targetStatus): array
    {
        $normalizedId = strtolower(trim($serviceId));
        $status = strtolower(trim($targetStatus));
        if (preg_match(self::UUID_REGEX, $normalizedId) !== 1 || ! in_array($status, self::STATUSES, true)) {
            return ['ok' => false, 'errorCode' => 'VALIDATION_ERROR', 'status' => 422];
        }

        try {
            $result = ActorContext::runAs($userId, function (ConnectionInterface $conn) use ($userId, $normalizedId, $status): array {
                $provider = $conn->table('provider_profiles')
                    ->where('user_id', $userId)
                    ->first(['id']);

                if ($provider === null) {
                    return ['ok' => false, 'errorCode' => 'PROVIDER_PROFILE_REQUIRED', 'status' => 403];
                }

                $existing = $conn->table('services')
                    ->where('id', $normalizedId)
                    ->where('provider_id', $provider->id)
                    ->first();

                if ($existing === null) {
                    return ['ok' => false, 'errorCode' => 'NOT_FOUND', 'status' => 404];
                }

                $readiness = $this->readiness->evaluateInConnection($conn, $userId)['readiness'];
                if ($status === 'published') {
                    if (! $readiness['canPublishService']) {
                        return [
                            'ok' => false,
                            'errorCode' => 'PROVIDER_NOT_ELIGIBLE_PUBLISH',
                            'readiness' => $readiness,
                            'status' => 403,
                        ];
                    }

                    $publishTrust = $this->evaluateTrustCapability($conn, 'publish_service');
                    if (! $publishTrust['allowed']) {
                        return ['ok' => false, 'errorCode' => 'SERVICE_PUBLICATION_RESTRICTED', 'status' => 403];
                    }

                    if (
                        PaymentMethodValidator::isPaidRemoteCapableService((string) $existing->delivery_type, $existing->price_amount)
                        && $readiness['activePaymentMethodsCount'] < 1
                    ) {
                        return [
                            'ok' => false,
                            'errorCode' => 'PAYMENT_METHOD_REQUIRED_FOR_REMOTE_SERVICE',
                            'readiness' => $readiness,
                            'status' => 422,
                        ];
                    }
                }

                $updated = $conn->selectOne(
                    <<<'SQL'
                    UPDATE public.services
                    SET
                        status = ?::public.service_publication_status,
                        is_active = ?,
                        updated_at = timezone('utc', now())
                    WHERE id = ? AND provider_id = ?
                    RETURNING *
                    SQL,
                    [
                        $status,
                        $status === 'published',
                        $normalizedId,
                        $provider->id,
                    ],
                );

                return $updated !== null
                    ? [
                        'ok' => true,
                        'service' => $this->formatService($updated),
                        'readiness' => $this->readiness->evaluateInConnection($conn, $userId)['readiness'],
                    ]
                    : ['ok' => false, 'errorCode' => 'UPDATE_FAILED', 'status' => 500];
            });

            if ($result['ok']) {
                PublicCatalogService::invalidatePublicCatalogCaches();
            }

            return $result;
        } catch (QueryException $e) {
            return $this->mapServiceQueryException($e);
        }
    }

    /**
     * Deletes a service strictly if it has NO referencing `service_requests` (`T-SRV-01`).
     *
     * @return array{ok: bool, id?: string, errorCode?: string, status?: int}
     */
    public function delete(string $userId, string $serviceId): array
    {
        $normalizedId = strtolower(trim($serviceId));
        if (preg_match(self::UUID_REGEX, $normalizedId) !== 1) {
            return ['ok' => false, 'errorCode' => 'VALIDATION_ERROR', 'status' => 422];
        }

        $coverPathToCleanup = null;

        try {
            $result = ActorContext::runAs($userId, function (ConnectionInterface $conn) use ($userId, $normalizedId, &$coverPathToCleanup): array {
                $provider = $conn->table('provider_profiles')
                    ->where('user_id', $userId)
                    ->first(['id']);

                if ($provider === null) {
                    return ['ok' => false, 'errorCode' => 'PROVIDER_PROFILE_REQUIRED', 'status' => 403];
                }

                $existing = $conn->table('services')
                    ->where('id', $normalizedId)
                    ->where('provider_id', $provider->id)
                    ->first(['id', 'cover_image_url']);

                if ($existing === null) {
                    return ['ok' => false, 'errorCode' => 'NOT_FOUND', 'status' => 404];
                }

                $hasRequests = $conn->table('service_requests')
                    ->where('service_id', $normalizedId)
                    ->exists();

                if ($hasRequests) {
                    return ['ok' => false, 'errorCode' => 'ACTIVE_REQUESTS_EXIST', 'status' => 409];
                }

                $coverPathToCleanup = $this->storage->extractRelativePathFromPublicUrl(
                    $existing->cover_image_url !== null ? (string) $existing->cover_image_url : null,
                    ProviderStorageManager::BUCKET_SERVICE_IMAGES,
                );

                $conn->table('services')
                    ->where('id', $normalizedId)
                    ->where('provider_id', $provider->id)
                    ->delete();

                return ['ok' => true, 'id' => $normalizedId];
            });

            if ($result['ok']) {
                if ($coverPathToCleanup !== null) {
                    $this->storage->rollbackUncommitted($userId, ProviderStorageManager::BUCKET_SERVICE_IMAGES, [$coverPathToCleanup]);
                }
                PublicCatalogService::invalidatePublicCatalogCaches();
            }

            return $result;
        } catch (QueryException $e) {
            if (str_contains($e->getMessage(), '23503') || str_contains($e->getMessage(), 'fk_service_requests_service')) {
                return ['ok' => false, 'errorCode' => 'ACTIVE_REQUESTS_EXIST', 'status' => 409];
            }

            throw $e;
        }
    }

    /**
     * @param  array<string, mixed>  $fields
     * @return array<string, mixed>
     */
    private function validateServiceFields(array $fields, bool $requireAll): array
    {
        $titleAr = trim((string) ($fields['titleAr'] ?? ''));
        $titleEnRaw = isset($fields['titleEn']) && is_string($fields['titleEn']) ? trim($fields['titleEn']) : '';
        $titleEn = $titleEnRaw !== '' ? $titleEnRaw : null;

        $descriptionAr = trim((string) ($fields['descriptionAr'] ?? ''));
        $descriptionEnRaw = isset($fields['descriptionEn']) && is_string($fields['descriptionEn']) ? trim($fields['descriptionEn']) : '';
        $descriptionEn = $descriptionEnRaw !== '' ? $descriptionEnRaw : null;

        $categoryId = strtolower(trim((string) ($fields['categoryId'] ?? '')));
        $subcategoryIdRaw = isset($fields['subcategoryId']) && is_string($fields['subcategoryId'])
            ? strtolower(trim($fields['subcategoryId']))
            : '';
        $subcategoryId = $subcategoryIdRaw !== '' ? $subcategoryIdRaw : null;

        $pricingModel = strtolower(trim((string) ($fields['pricingModel'] ?? 'fixed')));
        $rawPrice = $fields['priceAmount'] ?? null;
        $priceAmount = ($rawPrice === null || $rawPrice === '') ? null : (float) $rawPrice;
        $pricingUnitRaw = isset($fields['pricingUnit']) && is_string($fields['pricingUnit']) ? trim($fields['pricingUnit']) : '';
        $pricingUnit = $pricingUnitRaw !== '' ? $pricingUnitRaw : null;
        $currencyCode = strtoupper(trim((string) ($fields['currencyCode'] ?? 'YER')));
        $deliveryType = strtolower(trim((string) ($fields['deliveryType'] ?? 'both')));
        $status = strtolower(trim((string) ($fields['status'] ?? 'draft')));

        $cityRaw = isset($fields['city']) && is_string($fields['city']) ? trim($fields['city']) : '';
        $city = $cityRaw !== '' ? $cityRaw : null;
        $areaRaw = isset($fields['area']) && is_string($fields['area']) ? trim($fields['area']) : '';
        $area = $areaRaw !== '' ? $areaRaw : null;

        if ($requireAll) {
            if (mb_strlen($titleAr, 'UTF-8') < 3 || mb_strlen($titleAr, 'UTF-8') > 160) {
                return ['ok' => false, 'code' => 'VALIDATION_ERROR'];
            }
            if ($titleEn !== null && (mb_strlen($titleEn, 'UTF-8') < 3 || mb_strlen($titleEn, 'UTF-8') > 160)) {
                return ['ok' => false, 'code' => 'VALIDATION_ERROR'];
            }
            if (mb_strlen($descriptionAr, 'UTF-8') < 10 || mb_strlen($descriptionAr, 'UTF-8') > 4000) {
                return ['ok' => false, 'code' => 'VALIDATION_ERROR'];
            }
            if ($descriptionEn !== null && mb_strlen($descriptionEn, 'UTF-8') > 4000) {
                return ['ok' => false, 'code' => 'VALIDATION_ERROR'];
            }
            if (preg_match(self::UUID_REGEX, $categoryId) !== 1) {
                return ['ok' => false, 'code' => 'VALIDATION_ERROR'];
            }
            if ($subcategoryId !== null && preg_match(self::UUID_REGEX, $subcategoryId) !== 1) {
                return ['ok' => false, 'code' => 'VALIDATION_ERROR'];
            }
            if (! in_array($pricingModel, self::PRICING_MODELS, true)) {
                return ['ok' => false, 'code' => 'VALIDATION_ERROR'];
            }
            if ($pricingModel !== 'custom_quote' && ($priceAmount === null || $priceAmount < 0)) {
                return ['ok' => false, 'code' => 'VALIDATION_ERROR'];
            }
            if ($pricingModel === 'custom_quote' && $priceAmount !== null && $priceAmount < 0) {
                return ['ok' => false, 'code' => 'VALIDATION_ERROR'];
            }
            if ($pricingUnit !== null && mb_strlen($pricingUnit, 'UTF-8') > 60) {
                return ['ok' => false, 'code' => 'VALIDATION_ERROR'];
            }
            if (! in_array($currencyCode, self::CURRENCIES, true)) {
                return ['ok' => false, 'code' => 'VALIDATION_ERROR'];
            }
            if (! in_array($deliveryType, self::DELIVERY_TYPES, true)) {
                return ['ok' => false, 'code' => 'VALIDATION_ERROR'];
            }
            if (! in_array($status, self::STATUSES, true)) {
                return ['ok' => false, 'code' => 'VALIDATION_ERROR'];
            }
            if ($city !== null && (mb_strlen($city, 'UTF-8') < 2 || mb_strlen($city, 'UTF-8') > 80)) {
                return ['ok' => false, 'code' => 'VALIDATION_ERROR'];
            }
            if ($area !== null && (mb_strlen($area, 'UTF-8') < 2 || mb_strlen($area, 'UTF-8') > 100)) {
                return ['ok' => false, 'code' => 'VALIDATION_ERROR'];
            }
        }

        return [
            'ok' => true,
            'titleAr' => $titleAr,
            'titleEn' => $titleEn,
            'descriptionAr' => $descriptionAr,
            'descriptionEn' => $descriptionEn,
            'categoryId' => $categoryId,
            'subcategoryId' => $subcategoryId,
            'pricingModel' => $pricingModel,
            'priceAmount' => $priceAmount,
            'pricingUnit' => $pricingUnit,
            'currencyCode' => $currencyCode,
            'deliveryType' => $deliveryType,
            'status' => $status,
            'city' => $city,
            'area' => $area,
        ];
    }

    private function validateCategoryHierarchy(ConnectionInterface $conn, string $categoryId, ?string $subcategoryId): ?string
    {
        $category = $conn->table('categories')
            ->where('id', $categoryId)
            ->where('is_active', true)
            ->first(['id']);

        if ($category === null) {
            return 'INVALID_CATEGORY';
        }

        if ($subcategoryId !== null) {
            $sub = $conn->table('subcategories')
                ->where('id', $subcategoryId)
                ->where('category_id', $categoryId)
                ->where('is_active', true)
                ->first(['id']);

            if ($sub === null) {
                return 'INVALID_SUBCATEGORY';
            }
        }

        return null;
    }

    /**
     * @return array{allowed: bool, reasonCode: ?string}
     */
    private function evaluateTrustCapability(ConnectionInterface $conn, string $capability): array
    {
        $raw = $conn->scalar('SELECT app_private.evaluate_actor_trust_capability(?)', [$capability]);
        $decoded = is_string($raw) ? json_decode($raw, true) : null;
        if (! is_array($decoded)) {
            return ['allowed' => true, 'reasonCode' => null];
        }

        return [
            'allowed' => (bool) ($decoded['allowed'] ?? true),
            'reasonCode' => isset($decoded['reason_code']) && is_string($decoded['reason_code']) ? $decoded['reason_code'] : null,
        ];
    }

    /**
     * @return array{ok: true, bytes: string, mime: string, ext: string}|array{ok: false, code: string}
     */
    private function validateCoverImage(UploadedFile $file): array
    {
        if (! $file->isValid()) {
            return ['ok' => false, 'code' => 'INVALID_FILE_TYPE'];
        }
        $bytes = file_get_contents($file->getRealPath());
        if (! is_string($bytes) || $bytes === '') {
            return ['ok' => false, 'code' => 'INVALID_FILE_TYPE'];
        }
        if (strlen($bytes) > IdentityDocumentSecurity::MAX_FILE_BYTES) {
            return ['ok' => false, 'code' => 'IMAGE_TOO_LARGE'];
        }
        $mime = IdentityDocumentSecurity::detectImageMimeFromMagicBytes($bytes);
        if ($mime === null || IdentityDocumentSecurity::containsDangerousPolyglotPayload($bytes)) {
            return ['ok' => false, 'code' => 'INVALID_FILE_TYPE'];
        }

        return [
            'ok' => true,
            'bytes' => $bytes,
            'mime' => $mime,
            'ext' => IdentityDocumentSecurity::MIME_TO_EXTENSION[$mime] ?? 'jpg',
        ];
    }

    private function mapDeliveryMode(string $deliveryType): string
    {
        return match ($deliveryType) {
            'in_person' => 'onsite',
            'remote' => 'remote',
            default => 'hybrid',
        };
    }

    private function generateUniqueSlug(ConnectionInterface $conn, string $title): string
    {
        $base = Str::slug($title);
        if ($base === '' || preg_match('/^[a-z0-9]+(-[a-z0-9]+)*$/', $base) !== 1) {
            $base = 'service';
        }
        $base = substr($base, 0, 48);

        for ($i = 0; $i < 6; $i++) {
            $candidate = $base.'-'.strtolower(Str::random(6));
            if (! $conn->table('services')->where('slug', $candidate)->exists()) {
                return $candidate;
            }
        }

        return 'service-'.strtolower(Str::random(10));
    }

    /**
     * @return array{ok: false, errorCode: string, status: int}
     */
    private function mapServiceQueryException(QueryException $e): array
    {
        $msg = $e->getMessage();
        if (str_contains($msg, 'PAYMENT_METHOD_REQUIRED_FOR_REMOTE_SERVICE')) {
            return ['ok' => false, 'errorCode' => 'PAYMENT_METHOD_REQUIRED_FOR_REMOTE_SERVICE', 'status' => 422];
        }
        if (str_contains($msg, 'PROVIDER_NOT_ELIGIBLE_CREATE')) {
            return ['ok' => false, 'errorCode' => 'PROVIDER_NOT_ELIGIBLE_CREATE', 'status' => 403];
        }
        if (str_contains($msg, 'PROVIDER_NOT_ELIGIBLE_PUBLISH')) {
            return ['ok' => false, 'errorCode' => 'PROVIDER_NOT_ELIGIBLE_PUBLISH', 'status' => 403];
        }
        if (str_contains($msg, 'TRUST_RESTRICTION_BLOCKED')) {
            return ['ok' => false, 'errorCode' => 'SERVICE_PUBLICATION_RESTRICTED', 'status' => 403];
        }
        if (str_contains($msg, 'fk_services_subcategory_category')) {
            return ['ok' => false, 'errorCode' => 'INVALID_SUBCATEGORY', 'status' => 422];
        }

        throw $e;
    }

    /**
     * @return array<string, mixed>
     */
    public function formatService(object $row): array
    {
        return [
            'id' => (string) $row->id,
            'providerId' => (string) $row->provider_id,
            'categoryId' => (string) $row->category_id,
            'subcategoryId' => $row->subcategory_id !== null ? (string) $row->subcategory_id : null,
            'categoryNameAr' => isset($row->category_name_ar) && $row->category_name_ar !== null ? (string) $row->category_name_ar : null,
            'categoryNameEn' => isset($row->category_name_en) && $row->category_name_en !== null ? (string) $row->category_name_en : null,
            'subcategoryNameAr' => isset($row->subcategory_name_ar) && $row->subcategory_name_ar !== null ? (string) $row->subcategory_name_ar : null,
            'subcategoryNameEn' => isset($row->subcategory_name_en) && $row->subcategory_name_en !== null ? (string) $row->subcategory_name_en : null,
            'slug' => (string) $row->slug,
            'titleAr' => (string) $row->title_ar,
            'titleEn' => $row->title_en !== null ? (string) $row->title_en : null,
            'descriptionAr' => (string) $row->description_ar,
            'descriptionEn' => $row->description_en !== null ? (string) $row->description_en : null,
            'pricingModel' => (string) $row->pricing_model,
            'priceAmount' => $row->price_amount !== null ? (float) $row->price_amount : null,
            'pricingUnit' => $row->pricing_unit !== null ? (string) $row->pricing_unit : null,
            'currencyCode' => trim((string) $row->currency_code),
            'deliveryMode' => (string) $row->delivery_mode,
            'deliveryType' => (string) $row->delivery_type,
            'city' => $row->city !== null ? (string) $row->city : null,
            'area' => $row->area !== null ? (string) $row->area : null,
            'coverImageUrl' => $row->cover_image_url !== null ? (string) $row->cover_image_url : null,
            'status' => (string) $row->status,
            'isActive' => (bool) $row->is_active,
            'requestsCount' => isset($row->requests_count) ? (int) $row->requests_count : 0,
            'createdAt' => (string) $row->created_at,
            'updatedAt' => (string) $row->updated_at,
        ];
    }
}
