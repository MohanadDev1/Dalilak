<?php

namespace App\Services;

use App\Support\ActorContext;
use App\Support\IdentityDocumentSecurity;
use App\Support\ProviderStorageManager;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Http\UploadedFile;

/**
 * Provider Portfolio Items CRUD & Public Image Storage Lifecycle (`F-027`, `T-PRT-01`).
 *
 * Schema columns on `public.portfolio_items`:
 * `id, provider_id, title, description, image_url (NOT NULL), is_published, created_at, updated_at`.
 */
final class ProviderPortfolioService
{
    private const UUID_REGEX = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i';

    public function __construct(
        private readonly ProviderStorageManager $storage,
    ) {}

    /**
     * @return array{ok: bool, items: array<int, array<string, mixed>>, providerSlug: ?string}
     */
    public function listOwn(string $userId): array
    {
        return ActorContext::runAs($userId, function (ConnectionInterface $conn) use ($userId): array {
            $provider = $conn->table('provider_profiles')
                ->where('user_id', $userId)
                ->first(['id', 'slug']);

            if ($provider === null) {
                return ['ok' => true, 'items' => [], 'providerSlug' => null];
            }

            $rows = $conn->table('portfolio_items')
                ->where('provider_id', $provider->id)
                ->orderByDesc('created_at')
                ->get([
                    'id',
                    'provider_id',
                    'title',
                    'description',
                    'image_url',
                    'is_published',
                    'created_at',
                    'updated_at',
                ]);

            $items = [];
            foreach ($rows as $row) {
                $items[] = $this->formatItem($row);
            }

            return [
                'ok' => true,
                'items' => $items,
                'providerSlug' => $provider->slug !== null ? (string) $provider->slug : null,
            ];
        });
    }

    /**
     * @param  array<string, mixed>  $fields
     * @return array{ok: bool, item?: array<string, mixed>, providerSlug?: ?string, errorCode?: string, status?: int}
     */
    public function create(string $userId, array $fields, ?UploadedFile $image, ?string $baseUrl = null): array
    {
        $title = trim((string) ($fields['title'] ?? ''));
        $description = isset($fields['description']) && is_string($fields['description'])
            ? (trim($fields['description']) !== '' ? trim($fields['description']) : null)
            : null;
        $isPublished = array_key_exists('isPublished', $fields)
            ? (filter_var($fields['isPublished'], FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE) ?? true)
            : true;

        if (mb_strlen($title, 'UTF-8') < 2 || mb_strlen($title, 'UTF-8') > 160) {
            return ['ok' => false, 'errorCode' => 'VALIDATION_ERROR', 'status' => 422];
        }
        if ($description !== null && mb_strlen($description, 'UTF-8') > 2000) {
            return ['ok' => false, 'errorCode' => 'VALIDATION_ERROR', 'status' => 422];
        }
        if ($image === null) {
            return ['ok' => false, 'errorCode' => 'IMAGE_REQUIRED', 'status' => 422];
        }

        $validatedImage = $this->validatePublicImage($image);
        if (! $validatedImage['ok']) {
            return ['ok' => false, 'errorCode' => $validatedImage['code'], 'status' => 422];
        }

        $uploadedPath = null;

        try {
            $result = ActorContext::runAs($userId, function (ConnectionInterface $conn) use (
                $userId,
                $title,
                $description,
                $isPublished,
                $validatedImage,
                $baseUrl,
                &$uploadedPath,
            ): array {
                $trust = TrustEngineService::evaluateCapabilityOnConnection($conn, 'manage_portfolio');
                if (! $trust['allowed']) {
                    return [
                        'ok' => false,
                        'errorCode' => 'TRUST_RESTRICTION_BLOCKED',
                        'status' => 403,
                    ];
                }

                $provider = $conn->table('provider_profiles')
                    ->where('user_id', $userId)
                    ->first(['id', 'slug']);

                if ($provider === null) {
                    return ['ok' => false, 'errorCode' => 'PROVIDER_REQUIRED', 'status' => 403];
                }

                $uploadedPath = ProviderStorageManager::buildOwnerScopedPath($userId, $validatedImage['ext']);
                $this->storage->storeAndRecord(
                    $conn,
                    ProviderStorageManager::BUCKET_PORTFOLIO,
                    $uploadedPath,
                    $validatedImage['bytes'],
                    $validatedImage['mime'],
                );
                $imageUrl = $this->storage->buildPublicUrl(
                    ProviderStorageManager::BUCKET_PORTFOLIO,
                    $uploadedPath,
                    $baseUrl,
                );

                $inserted = $conn->selectOne(
                    <<<'SQL'
                    INSERT INTO public.portfolio_items (
                        provider_id,
                        title,
                        description,
                        image_url,
                        is_published
                    ) VALUES (?, ?, ?, ?, ?)
                    RETURNING id, provider_id, title, description, image_url, is_published, created_at, updated_at
                    SQL,
                    [
                        $provider->id,
                        $title,
                        $description,
                        $imageUrl,
                        $isPublished,
                    ],
                );

                return $inserted !== null
                    ? [
                        'ok' => true,
                        'item' => $this->formatItem($inserted),
                        'providerSlug' => $provider->slug !== null ? (string) $provider->slug : null,
                    ]
                    : ['ok' => false, 'errorCode' => 'CREATE_FAILED', 'status' => 500];
            });

            if (! $result['ok'] && $uploadedPath !== null) {
                $this->storage->rollbackUncommitted($userId, ProviderStorageManager::BUCKET_PORTFOLIO, [$uploadedPath]);
            }

            if ($result['ok']) {
                PublicCatalogService::invalidatePublicCatalogCaches();
            }

            return $result;
        } catch (\Throwable $e) {
            if ($uploadedPath !== null) {
                $this->storage->rollbackUncommitted($userId, ProviderStorageManager::BUCKET_PORTFOLIO, [$uploadedPath]);
            }

            throw $e;
        }
    }

    /**
     * @param  array<string, mixed>  $fields
     * @return array{ok: bool, item?: array<string, mixed>, providerSlug?: ?string, errorCode?: string, status?: int}
     */
    public function update(string $userId, string $itemId, array $fields, ?UploadedFile $image = null, ?string $baseUrl = null): array
    {
        $normalizedId = strtolower(trim($itemId));
        if (preg_match(self::UUID_REGEX, $normalizedId) !== 1) {
            return ['ok' => false, 'errorCode' => 'VALIDATION_ERROR', 'status' => 422];
        }

        $validatedImage = null;
        if ($image !== null) {
            $validatedImage = $this->validatePublicImage($image);
            if (! $validatedImage['ok']) {
                return ['ok' => false, 'errorCode' => $validatedImage['code'], 'status' => 422];
            }
        }

        $uploadedPath = null;
        $oldImagePathToCleanup = null;

        try {
            $result = ActorContext::runAs($userId, function (ConnectionInterface $conn) use (
                $userId,
                $normalizedId,
                $fields,
                $validatedImage,
                $baseUrl,
                &$uploadedPath,
                &$oldImagePathToCleanup,
            ): array {
                $trust = TrustEngineService::evaluateCapabilityOnConnection($conn, 'manage_portfolio');
                if (! $trust['allowed']) {
                    return [
                        'ok' => false,
                        'errorCode' => 'TRUST_RESTRICTION_BLOCKED',
                        'status' => 403,
                    ];
                }

                $provider = $conn->table('provider_profiles')
                    ->where('user_id', $userId)
                    ->first(['id', 'slug']);

                if ($provider === null) {
                    return ['ok' => false, 'errorCode' => 'PROVIDER_REQUIRED', 'status' => 403];
                }

                $existing = $conn->table('portfolio_items')
                    ->where('id', $normalizedId)
                    ->where('provider_id', $provider->id)
                    ->first();

                if ($existing === null) {
                    return ['ok' => false, 'errorCode' => 'NOT_FOUND', 'status' => 404];
                }

                $updateData = ['updated_at' => now()->utc()->toISOString()];

                if (array_key_exists('title', $fields)) {
                    $title = trim((string) $fields['title']);
                    if (mb_strlen($title, 'UTF-8') < 2 || mb_strlen($title, 'UTF-8') > 160) {
                        return ['ok' => false, 'errorCode' => 'VALIDATION_ERROR', 'status' => 422];
                    }
                    $updateData['title'] = $title;
                }

                if (array_key_exists('description', $fields)) {
                    $desc = is_string($fields['description']) && trim($fields['description']) !== ''
                        ? trim($fields['description'])
                        : null;
                    if ($desc !== null && mb_strlen($desc, 'UTF-8') > 2000) {
                        return ['ok' => false, 'errorCode' => 'VALIDATION_ERROR', 'status' => 422];
                    }
                    $updateData['description'] = $desc;
                }

                if (array_key_exists('isPublished', $fields)) {
                    $updateData['is_published'] = filter_var($fields['isPublished'], FILTER_VALIDATE_BOOLEAN);
                }

                if ($validatedImage !== null) {
                    $existingRelPath = $this->storage->extractRelativePathFromPublicUrl(
                        (string) $existing->image_url,
                        ProviderStorageManager::BUCKET_PORTFOLIO,
                    );
                    $uploadedPath = ProviderStorageManager::buildOwnerScopedPath($userId, $validatedImage['ext']);
                    $this->storage->storeAndRecord(
                        $conn,
                        ProviderStorageManager::BUCKET_PORTFOLIO,
                        $uploadedPath,
                        $validatedImage['bytes'],
                        $validatedImage['mime'],
                    );
                    $updateData['image_url'] = $this->storage->buildPublicUrl(
                        ProviderStorageManager::BUCKET_PORTFOLIO,
                        $uploadedPath,
                        $baseUrl,
                    );
                    $oldImagePathToCleanup = $existingRelPath;
                }

                $conn->table('portfolio_items')
                    ->where('id', $normalizedId)
                    ->where('provider_id', $provider->id)
                    ->update($updateData);

                $saved = $conn->table('portfolio_items')
                    ->where('id', $normalizedId)
                    ->where('provider_id', $provider->id)
                    ->first();

                return $saved !== null
                    ? [
                        'ok' => true,
                        'item' => $this->formatItem($saved),
                        'providerSlug' => $provider->slug !== null ? (string) $provider->slug : null,
                    ]
                    : ['ok' => false, 'errorCode' => 'UPDATE_FAILED', 'status' => 500];
            });

            if (! $result['ok'] && $uploadedPath !== null) {
                $this->storage->rollbackUncommitted($userId, ProviderStorageManager::BUCKET_PORTFOLIO, [$uploadedPath]);
            }

            if ($result['ok']) {
                if ($oldImagePathToCleanup !== null) {
                    $this->storage->rollbackUncommitted($userId, ProviderStorageManager::BUCKET_PORTFOLIO, [$oldImagePathToCleanup]);
                }
                PublicCatalogService::invalidatePublicCatalogCaches();
            }

            return $result;
        } catch (\Throwable $e) {
            if ($uploadedPath !== null) {
                $this->storage->rollbackUncommitted($userId, ProviderStorageManager::BUCKET_PORTFOLIO, [$uploadedPath]);
            }

            throw $e;
        }
    }

    /**
     * @return array{ok: bool, id?: string, providerSlug?: ?string, errorCode?: string, status?: int}
     */
    public function delete(string $userId, string $itemId): array
    {
        $normalizedId = strtolower(trim($itemId));
        if (preg_match(self::UUID_REGEX, $normalizedId) !== 1) {
            return ['ok' => false, 'errorCode' => 'VALIDATION_ERROR', 'status' => 422];
        }

        $imagePathToCleanup = null;

        $result = ActorContext::runAs($userId, function (ConnectionInterface $conn) use ($userId, $normalizedId, &$imagePathToCleanup): array {
            $trust = TrustEngineService::evaluateCapabilityOnConnection($conn, 'manage_portfolio');
            if (! $trust['allowed']) {
                return [
                    'ok' => false,
                    'errorCode' => 'TRUST_RESTRICTION_BLOCKED',
                    'status' => 403,
                ];
            }

            $provider = $conn->table('provider_profiles')
                ->where('user_id', $userId)
                ->first(['id', 'slug']);

            if ($provider === null) {
                return ['ok' => false, 'errorCode' => 'PROVIDER_REQUIRED', 'status' => 403];
            }

            $existing = $conn->table('portfolio_items')
                ->where('id', $normalizedId)
                ->where('provider_id', $provider->id)
                ->first(['id', 'image_url']);

            if ($existing === null) {
                return ['ok' => false, 'errorCode' => 'NOT_FOUND', 'status' => 404];
            }

            $imagePathToCleanup = $this->storage->extractRelativePathFromPublicUrl(
                (string) $existing->image_url,
                ProviderStorageManager::BUCKET_PORTFOLIO,
            );

            $conn->table('portfolio_items')
                ->where('id', $normalizedId)
                ->where('provider_id', $provider->id)
                ->delete();

            return [
                'ok' => true,
                'id' => $normalizedId,
                'providerSlug' => $provider->slug !== null ? (string) $provider->slug : null,
            ];
        });

        if ($result['ok']) {
            if ($imagePathToCleanup !== null) {
                $this->storage->rollbackUncommitted($userId, ProviderStorageManager::BUCKET_PORTFOLIO, [$imagePathToCleanup]);
            }
            PublicCatalogService::invalidatePublicCatalogCaches();
        }

        return $result;
    }

    /**
     * @return array{ok: true, bytes: string, mime: string, ext: string}|array{ok: false, code: string}
     */
    private function validatePublicImage(UploadedFile $file): array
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

        $ext = IdentityDocumentSecurity::MIME_TO_EXTENSION[$mime] ?? 'jpg';

        return ['ok' => true, 'bytes' => $bytes, 'mime' => $mime, 'ext' => $ext];
    }

    /**
     * @return array<string, mixed>
     */
    public function formatItem(object $row): array
    {
        return [
            'id' => (string) $row->id,
            'providerId' => (string) $row->provider_id,
            'title' => (string) $row->title,
            'description' => $row->description !== null ? (string) $row->description : null,
            'imageUrl' => (string) $row->image_url,
            'isPublished' => (bool) $row->is_published,
            'createdAt' => (string) $row->created_at,
            'updatedAt' => (string) $row->updated_at,
        ];
    }
}
