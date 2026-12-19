<?php

namespace App\Http\Controllers;

use App\Services\AdminCatalogProvidersServicesService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class AdminCatalogProvidersServicesController
{
    public function __construct(
        private readonly AdminCatalogProvidersServicesService $service,
    ) {}

    // --- Categories & Subcategories ---

    public function listCategories(Request $request): JsonResponse
    {
        $res = $this->service->getCategoriesOverview((string) $request->user()->getAuthIdentifier());

        return $res['ok'] ? $this->ok($request, $res['overview']) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function createCategory(Request $request): JsonResponse
    {
        $res = $this->service->createCategory((string) $request->user()->getAuthIdentifier(), $request->all());

        return $res['ok'] ? $this->ok($request, ['category' => $res['category']], 201) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function updateCategory(Request $request, string $id): JsonResponse
    {
        $res = $this->service->updateCategory((string) $request->user()->getAuthIdentifier(), $id, $request->all());

        return $res['ok'] ? $this->ok($request, ['category' => $res['category']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function deleteCategory(Request $request, string $id): JsonResponse
    {
        $reassignCat = $request->input('reassignToCategoryId', $request->query('reassignToCategoryId'));
        $reassignSub = $request->input('reassignToSubcategoryId', $request->query('reassignToSubcategoryId'));

        $res = $this->service->deleteCategory(
            (string) $request->user()->getAuthIdentifier(),
            $id,
            is_string($reassignCat) ? $reassignCat : null,
            is_string($reassignSub) ? $reassignSub : null,
        );

        return $res['ok'] ? $this->ok($request, ['result' => $res['result']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function swapCategoryOrder(Request $request): JsonResponse
    {
        $res = $this->service->swapCategoryOrder(
            (string) $request->user()->getAuthIdentifier(),
            (string) $request->input('firstCategoryId', ''),
            (string) $request->input('secondCategoryId', ''),
        );

        return $res['ok'] ? $this->ok($request, ['result' => $res['result']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function reassignCategoryServices(Request $request, string $id): JsonResponse
    {
        $targetCat = (string) $request->input('targetCategoryId', '');
        $targetSub = $request->input('targetSubcategoryId');

        $res = $this->service->reassignCategoryServices(
            (string) $request->user()->getAuthIdentifier(),
            $id,
            $targetCat,
            is_string($targetSub) ? $targetSub : null,
        );

        return $res['ok'] ? $this->ok($request, ['result' => $res['result']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function createSubcategory(Request $request): JsonResponse
    {
        $res = $this->service->createSubcategory((string) $request->user()->getAuthIdentifier(), $request->all());

        return $res['ok'] ? $this->ok($request, ['subcategory' => $res['subcategory']], 201) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function updateSubcategory(Request $request, string $id): JsonResponse
    {
        $res = $this->service->updateSubcategory((string) $request->user()->getAuthIdentifier(), $id, $request->all());

        return $res['ok'] ? $this->ok($request, ['subcategory' => $res['subcategory']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function deleteSubcategory(Request $request, string $id): JsonResponse
    {
        $reassignSub = $request->input('reassignToSubcategoryId', $request->query('reassignToSubcategoryId'));
        $clearRef = (bool) $request->input('clearSubcategoryReference', $request->query('clearSubcategoryReference', false));

        $res = $this->service->deleteSubcategory(
            (string) $request->user()->getAuthIdentifier(),
            $id,
            is_string($reassignSub) ? $reassignSub : null,
            $clearRef,
        );

        return $res['ok'] ? $this->ok($request, ['result' => $res['result']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    // --- Locations ---

    public function listLocations(Request $request): JsonResponse
    {
        $res = $this->service->listLocations((string) $request->user()->getAuthIdentifier(), [
            'search' => $request->query('search', $request->query('q')),
            'status' => $request->query('status', 'all'),
            'level' => $request->query('level', 'all'),
            'page' => (int) $request->query('page', '1'),
            'pageSize' => (int) $request->query('pageSize', '20'),
        ]);

        return $res['ok']
            ? $this->ok($request, ['payload' => $res['payload'], 'page' => $res['page'], 'pageSize' => $res['pageSize']])
            : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function createLocation(Request $request): JsonResponse
    {
        $res = $this->service->createLocation((string) $request->user()->getAuthIdentifier(), $request->all());

        return $res['ok'] ? $this->ok($request, ['location' => $res['location']], 201) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function updateLocation(Request $request, string $id): JsonResponse
    {
        $res = $this->service->updateLocation((string) $request->user()->getAuthIdentifier(), $id, $request->all());

        return $res['ok'] ? $this->ok($request, ['location' => $res['location']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function deleteLocation(Request $request, string $id): JsonResponse
    {
        $reassign = $request->input('reassignToLocationId', $request->query('reassignToLocationId'));
        $res = $this->service->deleteLocation(
            (string) $request->user()->getAuthIdentifier(),
            $id,
            is_string($reassign) ? $reassign : null,
        );

        return $res['ok'] ? $this->ok($request, ['result' => $res['result']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function swapLocationOrder(Request $request): JsonResponse
    {
        $res = $this->service->swapLocationOrder(
            (string) $request->user()->getAuthIdentifier(),
            (string) $request->input('firstLocationId', ''),
            (string) $request->input('secondLocationId', ''),
        );

        return $res['ok'] ? $this->ok($request, ['result' => $res['result']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    // --- Providers & Qualifications ---

    public function listProviders(Request $request): JsonResponse
    {
        $actorId = (string) $request->user()->getAuthIdentifier();
        if (strtolower((string) $request->query('view', '')) === 'pending_qualifications') {
            $res = $this->service->listPendingQualifications(
                $actorId,
                (int) $request->query('limit', '30'),
                (int) $request->query('offset', '0'),
            );

            return $res['ok'] ? $this->ok($request, ['payload' => $res['payload']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
        }

        $res = $this->service->listProviders($actorId, [
            'search' => $request->query('search', $request->query('q')),
            'verificationStatus' => $request->query('verificationStatus', 'all'),
            'publicationStatus' => $request->query('publicationStatus', 'all'),
            'availability' => $request->query('availability', 'all'),
            'categoryId' => $request->query('categoryId'),
            'city' => $request->query('city'),
            'queueOnly' => filter_var($request->query('queueOnly', 'false'), FILTER_VALIDATE_BOOLEAN),
            'page' => (int) $request->query('page', '1'),
            'pageSize' => (int) $request->query('pageSize', '20'),
        ]);

        return $res['ok']
            ? $this->ok($request, ['payload' => $res['payload'], 'page' => $res['page'], 'pageSize' => $res['pageSize']])
            : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function getProviderDetail(Request $request, string $id): JsonResponse
    {
        $res = $this->service->getProviderDetail((string) $request->user()->getAuthIdentifier(), $id);

        return $res['ok']
            ? $this->ok($request, ['detail' => $res['detail'], 'readiness' => $res['readiness']])
            : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function reviewProviderVerification(Request $request, string $id): JsonResponse
    {
        $res = $this->service->reviewProviderVerification(
            (string) $request->user()->getAuthIdentifier(),
            $id,
            (string) $request->input('decision', ''),
            is_string($request->input('rejectionReason')) ? $request->input('rejectionReason') : null,
            is_string($request->input('verificationNotes')) ? $request->input('verificationNotes') : null,
        );

        return $res['ok'] ? $this->ok($request, ['result' => $res['result']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function setProviderPublication(Request $request, string $id): JsonResponse
    {
        $res = $this->service->setProviderPublicationStatus(
            (string) $request->user()->getAuthIdentifier(),
            $id,
            (bool) $request->input('isPublished', false),
            is_string($request->input('reason')) ? $request->input('reason') : null,
        );

        return $res['ok'] ? $this->ok($request, ['result' => $res['result']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function setProviderRestrictions(Request $request, string $id): JsonResponse
    {
        $res = $this->service->setProviderServiceRestriction(
            (string) $request->user()->getAuthIdentifier(),
            $id,
            (bool) $request->input('restrictCreation', false),
            (bool) $request->input('restrictPublication', false),
            (string) $request->input('reason', ''),
        );

        return $res['ok'] ? $this->ok($request, ['result' => $res['result']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function reviewQualification(Request $request, string $id): JsonResponse
    {
        $res = $this->service->reviewQualification(
            (string) $request->user()->getAuthIdentifier(),
            $id,
            (string) $request->input('decision', ''),
            is_string($request->input('rejectionReason')) ? $request->input('rejectionReason') : null,
        );

        return $res['ok'] ? $this->ok($request, ['result' => $res['result']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    // --- Services Moderation ---

    public function listServices(Request $request): JsonResponse
    {
        $res = $this->service->listServices((string) $request->user()->getAuthIdentifier(), [
            'search' => $request->query('search', $request->query('q')),
            'status' => $request->query('status', 'all'),
            'categoryId' => $request->query('categoryId'),
            'subcategoryId' => $request->query('subcategoryId'),
            'pricingModel' => $request->query('pricingModel', 'all'),
            'city' => $request->query('city'),
            'providerId' => $request->query('providerId'),
            'page' => (int) $request->query('page', '1'),
            'pageSize' => (int) $request->query('pageSize', '20'),
        ]);

        return $res['ok']
            ? $this->ok($request, ['payload' => $res['payload'], 'page' => $res['page'], 'pageSize' => $res['pageSize']])
            : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function getServiceDetail(Request $request, string $id): JsonResponse
    {
        $res = $this->service->getServiceDetail((string) $request->user()->getAuthIdentifier(), $id);

        return $res['ok'] ? $this->ok($request, ['detail' => $res['detail']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function moderateService(Request $request, string $id): JsonResponse
    {
        $res = $this->service->moderateService((string) $request->user()->getAuthIdentifier(), $id, $request->all());

        return $res['ok'] ? $this->ok($request, ['result' => $res['result']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function deleteService(Request $request, string $id): JsonResponse
    {
        $reason = (string) ($request->input('reason') ?? $request->query('reason') ?? '');
        $res = $this->service->deleteService((string) $request->user()->getAuthIdentifier(), $id, $reason);

        return $res['ok'] ? $this->ok($request, ['result' => $res['result']]) : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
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

    private function error(Request $request, int $status, string $code): JsonResponse
    {
        $en = $request->getPreferredLanguage(['ar', 'en']) === 'en';

        return response()->json([
            'success' => false,
            'error' => [
                'code' => $code,
                'message' => $en ? 'Administrative operation failed: '.$code : 'تعذّر تنفيذ الإجراء الإداري: '.$code,
            ],
            'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
        ], $status)->header('Cache-Control', 'no-store, max-age=0');
    }
}
