<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Services\ProviderProfileService;
use App\Services\ProviderReadinessService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class ProviderProfileController
{
    public function __construct(
        private readonly ProviderProfileService $profiles,
        private readonly ProviderReadinessService $readiness,
    ) {}

    /**
     * GET /api/v1/provider/workspace
     */
    public function workspace(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();

        return $this->ok($request, $this->profiles->getWorkspace($user->id));
    }

    /**
     * GET /api/v1/provider/readiness
     *
     * Strictly server-authoritative (`T-PRV-04`): ignores all client-supplied
     * `providerId`, `userId`, or readiness override flags.
     */
    public function readiness(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $bundle = $this->readiness->evaluateWithIdentityForUser($user->id);

        return $this->ok($request, [
            'readiness' => $bundle['readiness'],
            'ownIdentityStatus' => $bundle['ownIdentityStatus'],
        ]);
    }

    /**
     * PUT /api/v1/provider/profile
     */
    public function upsertProfile(Request $request): JsonResponse
    {
        $forbidden = $this->checkPrivilegedFields($request);
        if ($forbidden !== null) {
            return $forbidden;
        }

        /** @var User $user */
        $user = $request->user();
        $result = $this->profiles->upsertProfile($user->id, $request->all(), isDraft: false);

        return $this->respondProfileMutation($request, $result);
    }

    /**
     * POST /api/v1/provider/profile/draft
     */
    public function saveDraft(Request $request): JsonResponse
    {
        $forbidden = $this->checkPrivilegedFields($request);
        if ($forbidden !== null) {
            return $forbidden;
        }

        /** @var User $user */
        $user = $request->user();
        $result = $this->profiles->upsertProfile($user->id, $request->all(), isDraft: true);

        return $this->respondProfileMutation($request, $result);
    }

    /**
     * POST /api/v1/provider/profile/publish
     */
    public function publishOnboarding(Request $request): JsonResponse
    {
        $forbidden = $this->checkPrivilegedFields($request);
        if ($forbidden !== null) {
            return $forbidden;
        }

        /** @var User $user */
        $user = $request->user();
        $publishDraftServices = (bool) $request->input('publishDraftServices', false);
        $result = $this->profiles->publishOnboarding($user->id, $publishDraftServices);

        if (! $result['ok']) {
            return $this->error(
                $request,
                (int) ($result['status'] ?? 422),
                (string) ($result['errorCode'] ?? 'PROFILE_INCOMPLETE_FOR_PUBLISH'),
                $this->messageForCode($request, (string) ($result['errorCode'] ?? 'PROFILE_INCOMPLETE_FOR_PUBLISH')),
                isset($result['readiness']) ? ['readiness' => $result['readiness']] : null,
            );
        }

        return $this->ok($request, [
            'provider' => $result['provider'],
            'readiness' => $result['readiness'],
            'publishedDraftServicesCount' => $result['publishedDraftServicesCount'] ?? 0,
        ]);
    }

    /**
     * PATCH /api/v1/provider/profile/status
     */
    public function toggleStatus(Request $request): JsonResponse
    {
        $forbidden = $this->checkPrivilegedFields($request);
        if ($forbidden !== null) {
            return $forbidden;
        }

        $en = $this->prefersEnglish($request);
        $hasAvailable = $request->exists('isAvailable');
        $hasPublished = $request->exists('isPublished');
        if (! $hasAvailable && ! $hasPublished) {
            return $this->error(
                $request,
                422,
                'VALIDATION_ERROR',
                $en ? 'Provide isAvailable or isPublished.' : 'يرجى تحديد حالة التوفر أو النشر.',
            );
        }

        /** @var User $user */
        $user = $request->user();
        $result = $this->profiles->toggleStatus(
            $user->id,
            $hasAvailable ? filter_var($request->input('isAvailable'), FILTER_VALIDATE_BOOLEAN) : null,
            $hasPublished ? filter_var($request->input('isPublished'), FILTER_VALIDATE_BOOLEAN) : null,
        );

        return $this->respondProfileMutation($request, $result);
    }

    /**
     * POST /api/v1/provider/terms/accept
     */
    public function acceptTerms(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $version = $request->input('termsVersion');
        $result = $this->profiles->acceptTerms($user->id, is_string($version) ? $version : null);

        if (! $result['ok']) {
            $code = (string) ($result['errorCode'] ?? 'SAVE_FAILED');

            return $this->error($request, (int) ($result['status'] ?? 422), $code, $this->messageForCode($request, $code));
        }

        return $this->ok($request, [
            'acceptedAt' => $result['acceptedAt'],
            'termsVersion' => $result['termsVersion'],
            'readiness' => $result['readiness'],
        ]);
    }

    /**
     * POST /api/v1/provider/qualifications
     */
    public function addQualification(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $document = $request->file('document');

        $result = $this->profiles->addQualification($user->id, [
            'title' => $request->input('title'),
            'institutionName' => $request->input('institutionName'),
            'credentialType' => $request->input('credentialType', 'certificate'),
            'issueYear' => $request->input('issueYear'),
        ], $document);

        if (! $result['ok']) {
            $code = (string) ($result['errorCode'] ?? 'VALIDATION_ERROR');

            return $this->error($request, (int) ($result['status'] ?? 422), $code, $this->messageForCode($request, $code));
        }

        return $this->ok($request, ['qualification' => $result['qualification']], 201);
    }

    /**
     * DELETE /api/v1/provider/qualifications/{id}
     */
    public function deleteQualification(Request $request, string $id): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $result = $this->profiles->deleteQualification($user->id, $id);

        if (! $result['ok']) {
            $code = (string) ($result['errorCode'] ?? 'NOT_FOUND');

            return $this->error($request, (int) ($result['status'] ?? 404), $code, $this->messageForCode($request, $code));
        }

        return $this->ok($request, ['deletedId' => $result['id']]);
    }

    /**
     * POST /api/v1/provider/qualifications/{id}/document-url
     */
    public function issueQualificationDocumentUrl(Request $request, string $id): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        $result = $this->profiles->issueQualificationDocumentSignedUrl($user->id, $id);

        if (! $result['ok']) {
            $code = (string) ($result['errorCode'] ?? 'FORBIDDEN');

            return $this->error($request, (int) ($result['status'] ?? 403), $code, $this->messageForCode($request, $code));
        }

        return $this->ok($request, [
            'signedUrl' => $result['signedUrl'],
            'fileName' => $result['fileName'] ?? 'document.pdf',
            'mimeType' => $result['mimeType'] ?? 'application/pdf',
            'expiresInSeconds' => $result['expiresInSeconds'],
            'expiresAt' => $result['expiresAt'] ?? now()->addSeconds(300)->utc()->toISOString(),
        ]);
    }

    private function checkPrivilegedFields(Request $request): ?JsonResponse
    {
        $en = $this->prefersEnglish($request);
        foreach (ProviderProfileService::PRIVILEGED_PROVIDER_FIELDS as $field) {
            if ($request->exists($field)) {
                return $this->error(
                    $request,
                    422,
                    'PRIVILEGED_FIELD_FORBIDDEN',
                    $en ? 'Privileged provider fields cannot be modified.' : 'لا يمكن تعديل حقول التوثيق أو القيود الإدارية.',
                );
            }
        }

        return null;
    }

    /**
     * @param  array<string, mixed>  $result
     */
    private function respondProfileMutation(Request $request, array $result): JsonResponse
    {
        if (! $result['ok']) {
            $code = (string) ($result['errorCode'] ?? 'SAVE_FAILED');
            $details = [];
            if (isset($result['readiness'])) {
                $details['readiness'] = $result['readiness'];
            }
            if (isset($result['missingFields'])) {
                $details['missingFields'] = $result['missingFields'];
            }

            return $this->error(
                $request,
                (int) ($result['status'] ?? 422),
                $code,
                $this->messageForCode($request, $code),
                $details !== [] ? $details : null,
            );
        }

        return $this->ok($request, [
            'provider' => $result['provider'],
            'readiness' => $result['readiness'],
        ]);
    }

    private function prefersEnglish(Request $request): bool
    {
        return $request->getPreferredLanguage(['ar', 'en']) === 'en';
    }

    private function messageForCode(Request $request, string $code): string
    {
        $en = $this->prefersEnglish($request);

        return match ($code) {
            'SLUG_TAKEN' => $en ? 'This profile link slug is already in use.' : 'الرابط المهني مستخدم بالفعل.',
            'PROFILE_INCOMPLETE_FOR_PUBLISH' => $en ? 'Complete all mandatory provider readiness requirements before publishing.' : 'يرجى استكمال جميع متطلبات جاهزية مقدم الخدمة الإلزامية قبل النشر.',
            'TERMS_VERSION_MISMATCH' => $en ? 'Provider terms version does not match the current platform policy.' : 'إصدار شروط مقدم الخدمة لا يطابق الإصدار الحالي.',
            'PROVIDER_PROFILE_REQUIRED' => $en ? 'Create your provider profile first.' : 'يرجى إنشاء ملف مقدم الخدمة أولاً.',
            'DOCUMENT_INVALID_TYPE' => $en ? 'Unsupported file format. Upload a PDF, JPG, PNG, or WebP document.' : 'صيغة الملف غير مدعومة. يرجى رفع PDF أو JPG أو PNG أو WebP.',
            'DOCUMENT_TOO_LARGE' => $en ? 'Document exceeds the 5 MB limit.' : 'يتجاوز حجم المستند الحد الأقصى البالغ 5 ميجابايت.',
            'FORBIDDEN' => $en ? 'You are not authorized to perform this action.' : 'غير مصرح لك بتنفيذ هذا الإجراء.',
            'NOT_FOUND' => $en ? 'Requested resource was not found.' : 'المورد المطلوب غير موجود.',
            default => $en ? 'Please check the submitted provider information.' : 'يرجى التحقق من البيانات المدخلة.',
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

    /**
     * @param  array<string, mixed>|null  $details
     */
    private function error(Request $request, int $status, string $code, string $message, ?array $details = null): JsonResponse
    {
        $error = ['code' => $code, 'message' => $message];
        if ($details !== null) {
            $error['details'] = $details;
        }

        return response()->json([
            'success' => false,
            'error' => $error,
            'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
        ], $status)->header('Cache-Control', 'no-store, max-age=0');
    }
}
