<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Services\ProviderPortfolioService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class ProviderPortfolioController
{
    public function __construct(
        private readonly ProviderPortfolioService $portfolio,
    ) {}

    /**
     * GET /api/v1/provider/portfolio
     */
    public function index(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $result = $this->portfolio->listOwn($user->id);

        return $this->ok($request, [
            'items' => $result['items'],
            'providerSlug' => $result['providerSlug'],
        ]);
    }

    /**
     * POST /api/v1/provider/portfolio
     */
    public function store(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $result = $this->portfolio->create(
            $user->id,
            $request->only(['title', 'description', 'isPublished']),
            $request->file('image'),
            $request->getSchemeAndHttpHost(),
        );

        if (! $result['ok']) {
            $code = (string) ($result['errorCode'] ?? 'VALIDATION_ERROR');

            return $this->error($request, (int) ($result['status'] ?? 422), $code, $this->messageForCode($request, $code));
        }

        return $this->ok($request, [
            'item' => $result['item'],
            'providerSlug' => $result['providerSlug'],
        ], 201);
    }

    /**
     * PATCH|POST /api/v1/provider/portfolio/{id}
     */
    public function update(Request $request, string $id): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $fields = [];
        foreach (['title', 'description', 'isPublished'] as $key) {
            if ($request->exists($key)) {
                $fields[$key] = $request->input($key);
            }
        }

        $result = $this->portfolio->update(
            $user->id,
            $id,
            $fields,
            $request->file('image'),
            $request->getSchemeAndHttpHost(),
        );

        if (! $result['ok']) {
            $code = (string) ($result['errorCode'] ?? 'VALIDATION_ERROR');

            return $this->error($request, (int) ($result['status'] ?? 422), $code, $this->messageForCode($request, $code));
        }

        return $this->ok($request, [
            'item' => $result['item'],
            'providerSlug' => $result['providerSlug'],
        ]);
    }

    /**
     * DELETE /api/v1/provider/portfolio/{id}
     */
    public function destroy(Request $request, string $id): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $result = $this->portfolio->delete($user->id, $id);

        if (! $result['ok']) {
            $code = (string) ($result['errorCode'] ?? 'NOT_FOUND');

            return $this->error($request, (int) ($result['status'] ?? 404), $code, $this->messageForCode($request, $code));
        }

        return $this->ok($request, [
            'deletedId' => $result['id'],
            'providerSlug' => $result['providerSlug'],
        ]);
    }

    private function messageForCode(Request $request, string $code): string
    {
        $en = $request->getPreferredLanguage(['ar', 'en']) === 'en';

        return match ($code) {
            'IMAGE_REQUIRED' => $en ? 'A portfolio showcase image is required.' : 'صورة العمل مطلوبة.',
            'IMAGE_TOO_LARGE' => $en ? 'Portfolio image exceeds the 5 MB size limit.' : 'يتجاوز حجم صورة العمل الحد الأقصى البالغ 5 ميجابايت.',
            'INVALID_FILE_TYPE' => $en ? 'Upload a valid JPG, PNG, or WebP image.' : 'يرجى رفع صورة صالحة بصيغة JPG أو PNG أو WebP.',
            'PROVIDER_REQUIRED' => $en ? 'Create your provider profile first.' : 'يرجى إنشاء ملف مقدم الخدمة أولاً.',
            'NOT_FOUND' => $en ? 'Portfolio item not found.' : 'عنصر معرض الأعمال غير موجود.',
            default => $en ? 'Please check the submitted portfolio item details.' : 'يرجى التحقق من بيانات معرض الأعمال.',
        };
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function ok(Request $request, array $data, int $status = 200): JsonResponse
    {
        return response()->json([
            'success' => true,
            'data' => $data,
            'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
        ], $status)->header('Cache-Control', 'no-store, max-age=0');
    }

    private function error(Request $request, int $status, string $code, string $message): JsonResponse
    {
        return response()->json([
            'success' => false,
            'error' => ['code' => $code, 'message' => $message],
            'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
        ], $status)->header('Cache-Control', 'no-store, max-age=0');
    }
}
