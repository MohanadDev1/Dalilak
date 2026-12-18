<?php

namespace App\Services;

use App\Support\ActorContext;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

final class ProfileService
{
    public const MAX_AVATAR_BYTES = 2 * 1024 * 1024; // 2 MB

    public const ALLOWED_AVATAR_MIMES = [
        'image/jpeg' => 'jpg',
        'image/png' => 'png',
        'image/webp' => 'webp',
    ];

    public const PRIVILEGED_PROFILE_FIELDS = [
        'id',
        'email',
        'role',
        'is_active',
        'isActive',
        'account_status',
        'accountStatus',
        'suspended_at',
        'suspendedAt',
        'suspended_by',
        'suspendedBy',
        'suspension_reason',
        'suspensionReason',
        'terms_accepted_at',
        'termsAcceptedAt',
        'terms_version',
        'termsVersion',
        'service_policy_version',
        'servicePolicyVersion',
        'created_at',
        'createdAt',
    ];

    /**
     * Reads the authenticated user's own profile strictly under `dalilak_app` RLS
     * with transaction-local `dalilak.actor_id`.
     *
     * @return array<string, mixed>|null
     */
    public function getOwnProfile(string $userId, string $authEmail): ?array
    {
        $row = ActorContext::runAs($userId, static function (ConnectionInterface $conn) use ($userId) {
            return $conn->table('profiles')
                ->where('id', $userId)
                ->first();
        });

        if ($row === null) {
            return null;
        }

        return $this->toViewModel((array) $row, $authEmail);
    }

    /**
     * Updates ONLY the 9 editable personal fields for the authenticated user under RLS.
     * Resolves `location_id` from `public.locations` when city is set, and clears both
     * `location_id` and `area` when city is empty (`BUG-04` parity).
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>|null
     */
    public function updateOwnProfile(string $userId, string $authEmail, array $input): ?array
    {
        $fullName = trim((string) ($input['fullName'] ?? ''));
        $bio = $this->nullIfEmpty($input['bio'] ?? null);
        $city = $this->nullIfEmpty($input['city'] ?? null);
        $area = $city !== null ? $this->nullIfEmpty($input['area'] ?? null) : null;
        $phone = $this->nullIfEmpty($input['phone'] ?? null);
        $contactEmail = $this->nullIfEmpty($input['contactEmail'] ?? null);
        $isPhoneVisible = (bool) ($input['isPhoneVisible'] ?? false);
        $isEmailVisible = (bool) ($input['isEmailVisible'] ?? false);
        $preferredLocale = ($input['preferredLocale'] ?? 'ar') === 'en' ? 'en' : 'ar';

        $updated = ActorContext::runAs($userId, function (ConnectionInterface $conn) use (
            $userId,
            $fullName,
            $bio,
            $city,
            $area,
            $phone,
            $contactEmail,
            $isPhoneVisible,
            $isEmailVisible,
            $preferredLocale,
        ) {
            $locationId = $city !== null ? $this->resolveCityLocationId($conn, $city) : null;

            $affected = $conn->table('profiles')
                ->where('id', $userId)
                ->update([
                    'full_name' => $fullName,
                    'bio' => $bio,
                    'city' => $city,
                    'area' => $area,
                    'location_id' => $locationId,
                    'phone' => $phone,
                    'contact_email' => $contactEmail,
                    'is_phone_visible' => $isPhoneVisible,
                    'is_email_visible' => $isEmailVisible,
                    'preferred_locale' => $preferredLocale,
                    'updated_at' => now()->utc()->toISOString(),
                ]);

            if ($affected !== 1) {
                return null;
            }

            $row = $conn->table('profiles')->where('id', $userId)->first();

            return $row !== null ? (array) $row : null;
        });

        return $updated !== null ? $this->toViewModel($updated, $authEmail) : null;
    }

    /**
     * Validates magic bytes, size, MIME, and filename safety, stores avatar under a
     * server-generated UUID path on the `public` disk, updates `profiles.avatar_url`
     * under RLS, and cleans up the previous avatar after DB success.
     *
     * @return array{ok: true, avatarUrl: string}|array{ok: false, code: string}
     */
    public function uploadAvatar(string $userId, UploadedFile $file): array
    {
        if (! $file->isValid()) {
            return ['ok' => false, 'code' => 'AVATAR_INVALID_TYPE'];
        }

        $originalName = (string) $file->getClientOriginalName();
        $originalPath = method_exists($file, 'getClientOriginalPath')
            ? (string) $file->getClientOriginalPath()
            : $originalName;
        foreach ([$originalName, $originalPath] as $candidateName) {
            if (
                str_contains($candidateName, '..')
                || str_contains($candidateName, '/')
                || str_contains($candidateName, '\\')
                || str_contains($candidateName, "\0")
            ) {
                return ['ok' => false, 'code' => 'AVATAR_INVALID_TYPE'];
            }
        }

        $size = (int) $file->getSize();
        if ($size <= 0 || $size > self::MAX_AVATAR_BYTES) {
            return ['ok' => false, 'code' => 'AVATAR_TOO_LARGE'];
        }

        $bytes = @file_get_contents($file->getRealPath());
        if (! is_string($bytes) || strlen($bytes) === 0 || strlen($bytes) > self::MAX_AVATAR_BYTES) {
            return ['ok' => false, 'code' => 'AVATAR_TOO_LARGE'];
        }

        $detectedMime = $this->detectVerifiedImageMime($bytes);
        if ($detectedMime === null) {
            return ['ok' => false, 'code' => 'AVATAR_INVALID_TYPE'];
        }

        $claimedMime = strtolower(trim((string) $file->getClientMimeType()));
        if ($claimedMime !== '' && $claimedMime !== 'application/octet-stream' && $claimedMime !== $detectedMime) {
            // Reject spoofed MIME mismatches (e.g. text/html or image/png header with JPEG bytes)
            return ['ok' => false, 'code' => 'AVATAR_INVALID_TYPE'];
        }

        $extension = self::ALLOWED_AVATAR_MIMES[$detectedMime];
        $filename = Str::uuid()->toString().'.'.$extension;
        $storagePath = "avatars/{$userId}/{$filename}";

        $disk = Storage::disk('public');
        if (! $disk->put($storagePath, $bytes)) {
            return ['ok' => false, 'code' => 'UPDATE_FAILED'];
        }

        $baseUrl = rtrim((string) config('app.url', 'http://127.0.0.1:8000'), '/');
        $publicUrl = "{$baseUrl}/storage/avatars/{$userId}/{$filename}";

        try {
            $previousAvatarUrl = ActorContext::runAs($userId, static function (ConnectionInterface $conn) use ($userId, $publicUrl) {
                $existing = $conn->table('profiles')
                    ->select(['avatar_url'])
                    ->where('id', $userId)
                    ->first();

                $affected = $conn->table('profiles')
                    ->where('id', $userId)
                    ->update([
                        'avatar_url' => $publicUrl,
                        'updated_at' => now()->utc()->toISOString(),
                    ]);

                if ($affected !== 1) {
                    throw new \RuntimeException('Profile avatar update rejected by RLS.');
                }

                return $existing?->avatar_url !== null ? (string) $existing->avatar_url : null;
            });
        } catch (\Throwable) {
            $disk->delete($storagePath);

            return ['ok' => false, 'code' => 'UPDATE_FAILED'];
        }

        // Best-effort cleanup of replaced avatar strictly scoped to caller's directory
        $oldPath = $this->extractOwnedAvatarStoragePath($previousAvatarUrl, $userId);
        if ($oldPath !== null && $oldPath !== $storagePath) {
            $disk->delete($oldPath);
        }

        return ['ok' => true, 'avatarUrl' => $publicUrl];
    }

    /**
     * Removes the authenticated user's avatar URL under RLS and cleans up stored file.
     */
    public function removeAvatar(string $userId): bool
    {
        try {
            $previousAvatarUrl = ActorContext::runAs($userId, static function (ConnectionInterface $conn) use ($userId) {
                $existing = $conn->table('profiles')
                    ->select(['avatar_url'])
                    ->where('id', $userId)
                    ->first();

                $affected = $conn->table('profiles')
                    ->where('id', $userId)
                    ->update([
                        'avatar_url' => null,
                        'updated_at' => now()->utc()->toISOString(),
                    ]);

                if ($affected !== 1) {
                    throw new \RuntimeException('Profile avatar removal rejected by RLS.');
                }

                return $existing?->avatar_url !== null ? (string) $existing->avatar_url : null;
            });
        } catch (\Throwable) {
            return false;
        }

        $oldPath = $this->extractOwnedAvatarStoragePath($previousAvatarUrl, $userId);
        if ($oldPath !== null) {
            Storage::disk('public')->delete($oldPath);
        }

        return true;
    }

    /**
     * Strictly verifies JPEG / PNG / WebP magic bytes + valid image dimensions.
     */
    public function detectVerifiedImageMime(string $bytes): ?string
    {
        if (strlen($bytes) < 12) {
            return null;
        }

        $magicMime = null;
        if (str_starts_with($bytes, "\xFF\xD8\xFF")) {
            $magicMime = 'image/jpeg';
        } elseif (str_starts_with($bytes, "\x89PNG\r\n\x1A\n")) {
            $magicMime = 'image/png';
        } elseif (substr($bytes, 0, 4) === 'RIFF' && substr($bytes, 8, 4) === 'WEBP') {
            $magicMime = 'image/webp';
        }

        if ($magicMime === null) {
            return null;
        }

        $info = @getimagesizefromstring($bytes);
        if (! is_array($info) || ($info[0] ?? 0) < 1 || ($info[1] ?? 0) < 1) {
            return null;
        }

        return (($info['mime'] ?? null) === $magicMime) ? $magicMime : null;
    }

    /**
     * Exact 5-step profile completion calculation matching src/features/users/utils.ts.
     *
     * @param  array<string, mixed>  $row
     * @return array<string, mixed>
     */
    public function toViewModel(array $row, string $authEmail): array
    {
        $fullName = (string) ($row['full_name'] ?? '');
        $avatarUrl = $row['avatar_url'] !== null ? (string) $row['avatar_url'] : null;
        $bio = $row['bio'] !== null ? (string) $row['bio'] : null;
        $city = $row['city'] !== null ? (string) $row['city'] : null;
        $area = $row['area'] !== null ? (string) $row['area'] : null;
        $phone = $row['phone'] !== null ? (string) $row['phone'] : null;
        $contactEmail = $row['contact_email'] !== null ? (string) $row['contact_email'] : null;

        $steps = [
            ['key' => 'fullName', 'isComplete' => mb_strlen(trim($fullName)) >= 2],
            ['key' => 'avatar', 'isComplete' => $avatarUrl !== null && trim($avatarUrl) !== ''],
            ['key' => 'bio', 'isComplete' => $bio !== null && trim($bio) !== ''],
            [
                'key' => 'location',
                'isComplete' => $city !== null && mb_strlen(trim($city)) >= 2
                    && $area !== null && mb_strlen(trim($area)) >= 2,
            ],
            [
                'key' => 'contact',
                'isComplete' => ($phone !== null && mb_strlen(trim($phone)) >= 7)
                    || ($contactEmail !== null && mb_strlen(trim($contactEmail)) >= 3),
            ],
        ];

        $totalCount = count($steps);
        $completedCount = count(array_filter($steps, static fn (array $s): bool => $s['isComplete']));
        $percentage = (int) round(($completedCount / $totalCount) * 100);
        $state = $percentage === 100 ? 'complete' : ($percentage >= 40 ? 'in_progress' : 'incomplete');

        return [
            'id' => (string) ($row['id'] ?? ''),
            'authEmail' => $authEmail,
            'fullName' => $fullName,
            'avatarUrl' => $avatarUrl,
            'bio' => $bio,
            'city' => $city,
            'area' => $area,
            'locationId' => $row['location_id'] !== null ? (string) $row['location_id'] : null,
            'phone' => $phone,
            'contactEmail' => $contactEmail,
            'isPhoneVisible' => (bool) ($row['is_phone_visible'] ?? false),
            'isEmailVisible' => (bool) ($row['is_email_visible'] ?? false),
            'role' => (string) ($row['role'] ?? 'user'),
            'preferredLocale' => ($row['preferred_locale'] ?? 'ar') === 'en' ? 'en' : 'ar',
            'createdAt' => (string) ($row['created_at'] ?? ''),
            'updatedAt' => (string) ($row['updated_at'] ?? ''),
            'completion' => [
                'percentage' => $percentage,
                'completedCount' => $completedCount,
                'totalCount' => $totalCount,
                'state' => $state,
                'steps' => $steps,
            ],
        ];
    }

    private function resolveCityLocationId(ConnectionInterface $conn, string $city): ?string
    {
        $normalized = mb_strtolower(trim($city));
        $row = $conn->table('locations')
            ->select(['id'])
            ->where('level', 'city')
            ->where('is_active', true)
            ->where(static function ($q) use ($normalized): void {
                $q->whereRaw('lower(btrim(name_ar)) = ?', [$normalized])
                    ->orWhereRaw('lower(btrim(name_en)) = ?', [$normalized])
                    ->orWhereRaw('lower(btrim(slug)) = ?', [$normalized]);
            })
            ->first();

        return $row !== null ? (string) $row->id : null;
    }

    private function extractOwnedAvatarStoragePath(?string $avatarUrl, string $userId): ?string
    {
        if ($avatarUrl === null || trim($avatarUrl) === '') {
            return null;
        }

        $path = (string) parse_url($avatarUrl, PHP_URL_PATH);
        $prefix = "/storage/avatars/{$userId}/";
        $pos = strpos($path, $prefix);
        if ($pos === false) {
            return null;
        }

        $filename = substr($path, $pos + strlen($prefix));
        if (preg_match('/^[0-9a-f-]{36}\.(jpg|png|webp)$/i', $filename) !== 1) {
            return null;
        }

        return "avatars/{$userId}/{$filename}";
    }

    private function nullIfEmpty(mixed $value): ?string
    {
        if (! is_string($value)) {
            return null;
        }
        $trimmed = trim($value);

        return $trimmed === '' ? null : $trimmed;
    }
}
