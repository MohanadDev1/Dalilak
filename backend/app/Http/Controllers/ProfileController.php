<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Services\ProfileService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Storage;
use Symfony\Component\HttpFoundation\BinaryFileResponse;

final class ProfileController
{
    public function __construct(
        private readonly ProfileService $profiles,
    ) {}

    /**
     * GET /api/v1/me/profile
     */
    public function show(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $en = $this->prefersEnglish($request);

        $profile = $this->profiles->getOwnProfile($user->id, (string) $user->email);
        if ($profile === null) {
            return $this->error(
                $request,
                404,
                'NOT_FOUND',
                $en ? 'Profile not found.' : 'الملف الشخصي غير موجود.',
            );
        }

        return $this->ok($request, ['profile' => $profile]);
    }

    /**
     * PATCH /api/v1/me/profile
     */
    public function update(Request $request): JsonResponse
    {
        $en = $this->prefersEnglish($request);

        // Strictly reject mass-assignment attempts of privileged columns (`T-SEC-10`)
        foreach (ProfileService::PRIVILEGED_PROFILE_FIELDS as $forbidden) {
            if ($request->exists($forbidden)) {
                return $this->error(
                    $request,
                    422,
                    'PRIVILEGED_FIELD_FORBIDDEN',
                    $en ? 'Privileged profile fields cannot be modified.' : 'لا يمكن تعديل حقول الحساب المميزة.',
                );
            }
        }

        /** @var User $user */
        $user = $request->user();

        // Cross-account modification guard if targetUserId is ever supplied
        $targetUserId = $request->input('targetUserId');
        if (is_string($targetUserId) && trim($targetUserId) !== '' && trim($targetUserId) !== $user->id) {
            return $this->error(
                $request,
                403,
                'FORBIDDEN',
                $en ? 'You cannot modify another user profile.' : 'لا يمكنك تعديل الملف الشخصي لمستخدم آخر.',
            );
        }

        $validated = $request->validate([
            'fullName' => ['required', 'string', 'min:2', 'max:120'],
            'bio' => ['present', 'nullable', 'string', 'max:500'],
            'city' => [
                'present',
                'nullable',
                'string',
                'max:80',
                function (string $attribute, mixed $value, \Closure $fail) use ($en): void {
                    if (is_string($value)) {
                        $len = mb_strlen(trim($value));
                        if ($len > 0 && $len < 2) {
                            $fail($en ? 'City name must be at least 2 characters.' : 'يجب أن يكون اسم المدينة حرفين على الأقل.');
                        }
                    }
                },
            ],
            'area' => [
                'present',
                'nullable',
                'string',
                'max:100',
                function (string $attribute, mixed $value, \Closure $fail) use ($en): void {
                    if (is_string($value)) {
                        $len = mb_strlen(trim($value));
                        if ($len > 0 && $len < 2) {
                            $fail($en ? 'Area name must be at least 2 characters.' : 'يجب أن يكون اسم المنطقة حرفين على الأقل.');
                        }
                    }
                },
            ],
            'phone' => [
                'present',
                'nullable',
                'string',
                function (string $attribute, mixed $value, \Closure $fail) use ($en): void {
                    if (is_string($value) && trim($value) !== '' && preg_match('/^\+?[0-9]{7,15}$/', trim($value)) !== 1) {
                        $fail($en ? 'Please enter a valid phone number.' : 'يرجى إدخال رقم هاتف صالح.');
                    }
                },
            ],
            'contactEmail' => ['present', 'nullable', 'string', 'email', 'max:254'],
            'isPhoneVisible' => ['required', 'boolean'],
            'isEmailVisible' => ['required', 'boolean'],
            'preferredLocale' => ['required', 'string', 'in:ar,en'],
        ]);

        $updated = $this->profiles->updateOwnProfile($user->id, (string) $user->email, $validated);
        if ($updated === null) {
            return $this->error(
                $request,
                500,
                'UPDATE_FAILED',
                $en ? 'Could not update profile.' : 'تعذر تحديث الملف الشخصي.',
            );
        }

        return $this->ok($request, ['profile' => $updated]);
    }

    /**
     * POST /api/v1/me/avatar
     */
    public function uploadAvatar(Request $request): JsonResponse
    {
        $en = $this->prefersEnglish($request);
        /** @var User $user */
        $user = $request->user();

        $targetUserId = $request->input('userId');
        if (is_string($targetUserId) && trim($targetUserId) !== '' && trim($targetUserId) !== $user->id) {
            return $this->error(
                $request,
                403,
                'FORBIDDEN',
                $en ? 'You cannot modify another user avatar.' : 'لا يمكنك تعديل صورة مستخدم آخر.',
            );
        }

        $file = $request->file('avatar');
        if ($file === null) {
            return $this->error(
                $request,
                422,
                'AVATAR_INVALID_TYPE',
                $en ? 'Please upload a valid JPEG, PNG, or WebP image.' : 'يرجى رفع صورة صالحة بصيغة JPEG أو PNG أو WebP.',
            );
        }

        $result = $this->profiles->uploadAvatar($user->id, $file);
        if (! $result['ok']) {
            return match ($result['code']) {
                'AVATAR_TOO_LARGE' => $this->error($request, 422, 'AVATAR_TOO_LARGE', $en ? 'Profile image exceeds the 2 MB size limit.' : 'يتجاوز حجم الصورة الشخصية الحد الأقصى البالغ 2 ميجابايت.'),
                'AVATAR_INVALID_TYPE' => $this->error($request, 422, 'AVATAR_INVALID_TYPE', $en ? 'Unsupported file format. Upload a JPEG, PNG, or WebP image.' : 'صيغة الملف غير مدعومة. يرجى رفع صورة JPEG أو PNG أو WebP.'),
                default => $this->error($request, 500, 'UPDATE_FAILED', $en ? 'Could not update profile avatar.' : 'تعذر تحديث الصورة الشخصية.'),
            };
        }

        return $this->ok($request, ['avatarUrl' => $result['avatarUrl']]);
    }

    /**
     * DELETE /api/v1/me/avatar
     */
    public function removeAvatar(Request $request): JsonResponse
    {
        $en = $this->prefersEnglish($request);
        /** @var User $user */
        $user = $request->user();

        if (! $this->profiles->removeAvatar($user->id)) {
            return $this->error(
                $request,
                500,
                'UPDATE_FAILED',
                $en ? 'Could not remove profile avatar.' : 'تعذر حذف الصورة الشخصية.',
            );
        }

        return $this->ok($request, ['removed' => true]);
    }

    /**
     * GET /storage/avatars/{userId}/{filename}
     * Safe symlink-free public avatar delivery with strict UUID/extension regex validation.
     */
    public function servePublicAvatar(string $userId, string $filename): BinaryFileResponse
    {
        if (
            preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $userId) !== 1
            || preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/i', $filename) !== 1
        ) {
            abort(404);
        }

        $relativePath = "avatars/{$userId}/{$filename}";
        $disk = Storage::disk('public');
        if (! $disk->exists($relativePath)) {
            abort(404);
        }

        $ext = strtolower(pathinfo($filename, PATHINFO_EXTENSION));
        $mime = match ($ext) {
            'png' => 'image/png',
            'webp' => 'image/webp',
            default => 'image/jpeg',
        };

        return response()->file($disk->path($relativePath), [
            'Content-Type' => $mime,
            'X-Content-Type-Options' => 'nosniff',
            'Cache-Control' => 'public, max-age=31536000, immutable',
        ]);
    }

    private function prefersEnglish(Request $request): bool
    {
        return $request->getPreferredLanguage(['ar', 'en']) === 'en';
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function ok(Request $request, array $data): JsonResponse
    {
        return response()->json([
            'success' => true,
            'data' => $data,
            'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
        ])->header('Cache-Control', 'no-store, max-age=0');
    }

    private function error(Request $request, int $status, string $code, string $message): JsonResponse
    {
        return response()->json([
            'success' => false,
            'error' => [
                'code' => $code,
                'message' => $message,
            ],
            'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
        ], $status)->header('Cache-Control', 'no-store, max-age=0');
    }
}
