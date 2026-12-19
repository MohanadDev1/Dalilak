<?php

namespace App\Support;

use Illuminate\Database\ConnectionInterface;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use RuntimeException;

/**
 * Unified Public/Private Storage Separation, Owner-Bound File Inventory,
 * Retry-Safe Cleanup, and Orphan Reconciliation Manager for R04 Buckets.
 *
 * Separation invariant:
 * - Public buckets (`portfolio`, `service-images`, `avatars`) live on the `public`
 *   disk and are served via symlink-free validated routes (`/storage/<bucket>/<userId>/<file>`).
 * - Private buckets (`provider-documents`, `provider-identity-documents`) live
 *   strictly on the private `local` disk (`storage/app/private/<bucket>/...`) and
 *   are NEVER directly routable without signed URL or audited reviewer streaming.
 */
final class ProviderStorageManager
{
    public const BUCKET_PORTFOLIO = 'portfolio';

    public const BUCKET_SERVICE_IMAGES = 'service-images';

    public const BUCKET_PROVIDER_DOCUMENTS = 'provider-documents';

    public const BUCKET_IDENTITY_DOCUMENTS = 'provider-identity-documents';

    public const BUCKET_PAYMENT_RECEIPTS = 'payment-receipts';

    public const BUCKET_REQUEST_DELIVERIES = 'request-deliveries';

    public const BUCKET_DISPUTE_EVIDENCE = 'dispute-evidence';

    private const PUBLIC_BUCKETS = [
        self::BUCKET_PORTFOLIO => true,
        self::BUCKET_SERVICE_IMAGES => true,
    ];

    private const PRIVATE_BUCKETS = [
        self::BUCKET_PROVIDER_DOCUMENTS => true,
        self::BUCKET_IDENTITY_DOCUMENTS => true,
        self::BUCKET_PAYMENT_RECEIPTS => true,
        self::BUCKET_REQUEST_DELIVERIES => true,
        self::BUCKET_DISPUTE_EVIDENCE => true,
    ];

    public static function diskForBucket(string $bucket): string
    {
        if (isset(self::PUBLIC_BUCKETS[$bucket])) {
            return 'public';
        }
        if (isset(self::PRIVATE_BUCKETS[$bucket])) {
            return 'local';
        }

        throw new RuntimeException("Unsupported storage bucket [{$bucket}].");
    }

    public static function buildOwnerScopedPath(string $userId, string $extension, ?string $subFolder = null): string
    {
        $cleanExt = preg_replace('/[^a-z0-9]/', '', strtolower($extension)) ?: 'bin';
        $uuid = (string) Str::uuid();
        $prefix = $subFolder !== null && trim($subFolder) !== ''
            ? trim($userId, '/').'/'.trim($subFolder, '/')
            : trim($userId, '/');

        return "{$prefix}/{$uuid}.{$cleanExt}";
    }

    public static function buildRequestReceiptPath(string $requestId, string $customerId, string $extension): string
    {
        $cleanExt = preg_replace('/[^a-z0-9]/', '', strtolower($extension)) ?: 'jpg';
        $uuid = (string) Str::uuid();

        return trim($requestId, '/').'/'.trim($customerId, '/')."/{$uuid}.{$cleanExt}";
    }

    public static function buildRequestDeliveryPath(string $requestId, string $providerUserId, string $extension): string
    {
        $cleanExt = preg_replace('/[^a-z0-9]/', '', strtolower($extension)) ?: 'bin';
        $uuid = (string) Str::uuid();

        return trim($requestId, '/').'/'.trim($providerUserId, '/')."/{$uuid}.{$cleanExt}";
    }

    public static function buildDisputeEvidencePath(string $disputeId, string $userId, string $extension): string
    {
        $cleanExt = preg_replace('/[^a-z0-9]/', '', strtolower($extension)) ?: 'bin';
        $uuid = (string) Str::uuid();

        return trim($disputeId, '/').'/'.trim($userId, '/')."/{$uuid}.{$cleanExt}";
    }

    /**
     * Stores bytes on the appropriate public/private disk and records an
     * owner-bound row in `app_private.file_inventory` inside the actor's RLS context.
     */
    public function storeAndRecord(
        ConnectionInterface $actorConn,
        string $bucket,
        string $relativePath,
        string $bytes,
        string $mimeType,
    ): void {
        if (str_contains($relativePath, '..') || str_contains($relativePath, '\\')) {
            throw new RuntimeException('Invalid storage path.');
        }

        $disk = Storage::disk(self::diskForBucket($bucket));
        $fullDiskPath = "{$bucket}/{$relativePath}";

        $written = $disk->put($fullDiskPath, $bytes);
        if (! $written) {
            throw new RuntimeException("Failed writing object to bucket [{$bucket}].");
        }

        try {
            $actorConn->statement(
                'SELECT app_private.record_file_inventory(?, ?, ?::jsonb)',
                [
                    $bucket,
                    $relativePath,
                    json_encode([
                        'size' => strlen($bytes),
                        'mimetype' => $mimeType,
                    ], JSON_THROW_ON_ERROR),
                ],
            );
        } catch (\Throwable $e) {
            $this->deletePhysicalFileWithRetry($bucket, $relativePath);
            throw $e;
        }
    }

    /**
     * Deletes an object from disk (with bounded retries) and removes its
     * inventory row inside the actor's context.
     *
     * Note: `app_private.delete_file_inventory` strictly blocks deleting committed
     * KYC identity documents (`COMMITTED_DOCUMENT_DELETE_BLOCKED`, `T-SEC-16`).
     */
    public function deleteOwned(
        ConnectionInterface $actorConn,
        string $bucket,
        string $relativePath,
    ): bool {
        if ($relativePath === '' || str_contains($relativePath, '..') || str_contains($relativePath, '\\')) {
            return false;
        }

        // Check & delete inventory FIRST so committed KYC documents are NEVER deleted from disk!
        $deletedInventory = (bool) $actorConn->scalar(
            'SELECT app_private.delete_file_inventory(?, ?)',
            [$bucket, $relativePath],
        );

        $this->deletePhysicalFileWithRetry($bucket, $relativePath);

        return $deletedInventory;
    }

    /**
     * Best-effort rollback helper for uncommitted uploads when a DB write fails.
     *
     * @param  array<int, string>  $paths
     */
    public function rollbackUncommitted(string $actorId, string $bucket, array $paths): void
    {
        foreach ($paths as $path) {
            if (! is_string($path) || trim($path) === '') {
                continue;
            }
            try {
                ActorContext::runAs($actorId, function (ConnectionInterface $conn) use ($bucket, $path): void {
                    $this->deleteOwned($conn, $bucket, $path);
                });
            } catch (\Throwable) {
                // If committed, deleteOwned threw before touching disk; otherwise ensure physical cleanup only if non-protected
                if (
                    $bucket !== self::BUCKET_IDENTITY_DOCUMENTS
                    && $bucket !== self::BUCKET_PAYMENT_RECEIPTS
                    && $bucket !== self::BUCKET_REQUEST_DELIVERIES
                    && $bucket !== self::BUCKET_DISPUTE_EVIDENCE
                ) {
                    $this->deletePhysicalFileWithRetry($bucket, $path);
                }
            }
        }
    }

    public function buildPublicUrl(string $bucket, string $relativePath, ?string $baseUrl = null): string
    {
        $origin = rtrim($baseUrl ?? (string) config('app.url', 'http://127.0.0.1:8000'), '/');

        return "{$origin}/storage/{$bucket}/{$relativePath}";
    }

    public function extractRelativePathFromPublicUrl(?string $url, string $bucket): ?string
    {
        if (! is_string($url) || trim($url) === '') {
            return null;
        }
        $marker = "/storage/{$bucket}/";
        $pos = strpos($url, $marker);
        if ($pos === false) {
            return null;
        }
        $rel = substr($url, $pos + strlen($marker));
        $rel = explode('?', $rel, 2)[0];
        if ($rel === '' || str_contains($rel, '..') || str_contains($rel, '\\')) {
            return null;
        }

        return $rel;
    }

    public function readPrivateBytes(string $bucket, string $relativePath): ?string
    {
        if (! isset(self::PRIVATE_BUCKETS[$bucket])) {
            return null;
        }
        if ($relativePath === '' || str_contains($relativePath, '..') || str_contains($relativePath, '\\')) {
            return null;
        }
        $disk = Storage::disk('local');
        $fullPath = "{$bucket}/{$relativePath}";
        if (! $disk->exists($fullPath)) {
            return null;
        }

        $bytes = $disk->get($fullPath);

        return is_string($bytes) ? $bytes : null;
    }

    public function deletePhysicalFileWithRetry(string $bucket, string $relativePath, int $maxAttempts = 3): bool
    {
        if ($relativePath === '' || str_contains($relativePath, '..') || str_contains($relativePath, '\\')) {
            return false;
        }
        $disk = Storage::disk(self::diskForBucket($bucket));
        $fullPath = "{$bucket}/{$relativePath}";

        for ($attempt = 1; $attempt <= $maxAttempts; $attempt++) {
            try {
                if (! $disk->exists($fullPath)) {
                    return true;
                }
                if ($disk->delete($fullPath)) {
                    return true;
                }
            } catch (\Throwable) {
                // retry
            }
            if ($attempt < $maxAttempts) {
                usleep(25_000 * $attempt);
            }
        }

        return ! $disk->exists($fullPath);
    }

    /**
     * Reconciles and deletes stale uncommitted orphan files across all 4 R04 buckets
     * via the least-privilege `pgsql_auth` worker helpers (never touches committed KYC docs).
     *
     * @return array<string, int>
     */
    public function reconcileOrphans(int $olderThanMinutes = 60, int $limitPerBucket = 100): array
    {
        $buckets = [
            self::BUCKET_PORTFOLIO,
            self::BUCKET_SERVICE_IMAGES,
            self::BUCKET_PROVIDER_DOCUMENTS,
            self::BUCKET_IDENTITY_DOCUMENTS,
            self::BUCKET_PAYMENT_RECEIPTS,
            self::BUCKET_REQUEST_DELIVERIES,
            self::BUCKET_DISPUTE_EVIDENCE,
        ];
        $deletedByBucket = [];

        foreach ($buckets as $bucket) {
            $raw = DB::connection('pgsql_auth')->scalar(
                'SELECT app_private.storage_list_orphan_candidates(?, ?, ?)',
                [$bucket, $olderThanMinutes, $limitPerBucket],
            );
            $paths = is_string($raw) ? json_decode($raw, true) : [];
            $deleted = 0;

            if (is_array($paths)) {
                foreach ($paths as $path) {
                    if (! is_string($path) || trim($path) === '') {
                        continue;
                    }
                    $removedInventory = (bool) DB::connection('pgsql_auth')->scalar(
                        'SELECT app_private.storage_delete_orphan_inventory(?, ?)',
                        [$bucket, $path],
                    );
                    if ($removedInventory) {
                        $this->deletePhysicalFileWithRetry($bucket, $path);
                        $deleted++;
                    }
                }
            }

            $deletedByBucket[$bucket] = $deleted;
        }

        return $deletedByBucket;
    }
}
