<?php

namespace App\Http\Controllers;

use App\Services\AdminOverviewAndUsersService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

final class AdminOverviewAndUsersController
{
    public function __construct(
        private readonly AdminOverviewAndUsersService $service,
    ) {}

    /**
     * GET /api/v1/admin/stats
     */
    public function stats(Request $request): JsonResponse
    {
        $actorId = (string) $request->user()->getAuthIdentifier();
        /** @var array<string, mixed> $admin */
        $admin = (array) $request->attributes->get('admin_context', []);

        $res = $this->service->getOverviewStats($actorId, $admin);
        if (! $res['ok']) {
            return $this->error($request, (int) $res['status'], (string) $res['errorCode']);
        }

        return $this->ok($request, [
            'stats' => $res['stats'],
            'operationalCounts' => $res['operationalCounts'],
            'recentActivity' => $res['recentActivity'],
        ]);
    }

    /**
     * GET /api/v1/admin/quick-search
     */
    public function quickSearch(Request $request): JsonResponse
    {
        $actorId = (string) $request->user()->getAuthIdentifier();
        /** @var array<string, mixed> $admin */
        $admin = (array) $request->attributes->get('admin_context', []);
        $q = (string) $request->query('q', '');

        $res = $this->service->quickSearch($actorId, $admin, $q);
        if (! $res['ok']) {
            return $this->error($request, (int) $res['status'], (string) $res['errorCode']);
        }

        return $this->ok($request, $res['results']);
    }

    /**
     * GET /api/v1/admin/users (supports `?format=csv`)
     */
    public function listUsers(Request $request): Response
    {
        $actorId = (string) $request->user()->getAuthIdentifier();
        $filters = [
            'search' => $request->query('search', $request->query('q')),
            'status' => $request->query('status', 'all'),
            'role' => $request->query('role', 'all'),
            'accountType' => $request->query('accountType', $request->query('account_type', 'all')),
            'verificationStatus' => $request->query('verificationStatus', $request->query('verification_status', 'all')),
            'adminRole' => $request->query('adminRole', $request->query('admin_role', 'all')),
            'sortBy' => $request->query('sortBy', $request->query('sort_by', 'created_desc')),
            'page' => (int) $request->query('page', '1'),
            'pageSize' => (int) $request->query('pageSize', $request->query('page_size', '20')),
        ];

        if (strtolower((string) $request->query('format', 'json')) === 'csv') {
            $csvRes = $this->service->exportUsersCsv($actorId, $filters);
            if (! $csvRes['ok']) {
                return $this->error($request, (int) $csvRes['status'], (string) $csvRes['errorCode']);
            }

            return response((string) $csvRes['csv'], 200, [
                'Content-Type' => 'text/csv; charset=UTF-8',
                'Content-Disposition' => 'attachment; filename="dalilak-users.csv"',
                'Cache-Control' => 'no-store, max-age=0',
                'X-Content-Type-Options' => 'nosniff',
                'X-Export-Row-Count' => (string) $csvRes['rowCount'],
                'X-Export-Total-Count' => (string) $csvRes['totalCount'],
                'X-Export-Truncated' => $csvRes['truncated'] ? 'true' : 'false',
            ]);
        }

        $res = $this->service->listUsers($actorId, $filters);
        if (! $res['ok']) {
            return $this->error($request, (int) $res['status'], (string) $res['errorCode']);
        }

        return $this->ok($request, [
            'payload' => $res['payload'],
            'page' => $res['page'],
            'pageSize' => $res['pageSize'],
        ]);
    }

    /**
     * GET /api/v1/admin/users/{id}
     */
    public function getUserDetail(Request $request, string $id): JsonResponse
    {
        $actorId = (string) $request->user()->getAuthIdentifier();
        $auditLimit = (int) $request->query('auditLimit', $request->query('audit_limit', '25'));
        $auditOffset = (int) $request->query('auditOffset', $request->query('audit_offset', '0'));

        $res = $this->service->getUserDetail($actorId, $id, $auditLimit, $auditOffset);
        if (! $res['ok']) {
            return $this->error($request, (int) $res['status'], (string) $res['errorCode']);
        }

        return $this->ok($request, ['detail' => $res['detail']]);
    }

    /**
     * PATCH /api/v1/admin/users/{id}/status
     */
    public function updateUserStatus(Request $request, string $id): JsonResponse
    {
        $actorId = (string) $request->user()->getAuthIdentifier();
        $newStatus = (string) ($request->input('newStatus') ?? $request->input('status') ?? '');
        $reason = $request->input('reason');

        $res = $this->service->updateUserAccountStatus(
            $actorId,
            $id,
            $newStatus,
            is_string($reason) ? $reason : null,
        );
        if (! $res['ok']) {
            return $this->error($request, (int) $res['status'], (string) $res['errorCode']);
        }

        return $this->ok($request, ['result' => $res['result']]);
    }

    /**
     * GET /api/v1/admin/roles (optionally `?searchPromotable=...&limit=15`)
     */
    public function listRoles(Request $request): JsonResponse
    {
        $actorId = (string) $request->user()->getAuthIdentifier();
        if ($request->query->has('searchPromotable')) {
            $search = $request->query('searchPromotable');
            $limit = (int) $request->query('limit', '15');
            $res = $this->service->searchPromotableUsers($actorId, is_string($search) ? $search : null, $limit);
            if (! $res['ok']) {
                return $this->error($request, (int) $res['status'], (string) $res['errorCode']);
            }

            return $this->ok($request, ['candidates' => $res['candidates']]);
        }

        $res = $this->service->listAdminRoles($actorId);
        if (! $res['ok']) {
            return $this->error($request, (int) $res['status'], (string) $res['errorCode']);
        }

        return $this->ok($request, ['directory' => $res['directory']]);
    }

    /**
     * POST /api/v1/admin/roles
     */
    public function assignRole(Request $request): JsonResponse
    {
        $actorId = (string) $request->user()->getAuthIdentifier();
        $targetUserId = (string) ($request->input('targetUserId') ?? $request->input('userId') ?? '');
        $role = (string) ($request->input('role') ?? '');
        $permissions = is_array($request->input('permissions')) ? array_values($request->input('permissions')) : [];
        $notes = $request->input('notes');

        $res = $this->service->assignAdminRole(
            $actorId,
            $targetUserId,
            $role,
            $permissions,
            is_string($notes) ? $notes : null,
        );
        if (! $res['ok']) {
            return $this->error($request, (int) $res['status'], (string) $res['errorCode']);
        }

        return $this->ok($request, ['assignment' => $res['assignment']], 201);
    }

    /**
     * PATCH /api/v1/admin/roles/{id}
     */
    public function updateRole(Request $request, string $id): JsonResponse
    {
        $actorId = (string) $request->user()->getAuthIdentifier();
        $role = is_string($request->input('role')) ? $request->input('role') : null;
        $permissions = is_array($request->input('permissions')) ? array_values($request->input('permissions')) : null;
        $notes = is_string($request->input('notes')) ? $request->input('notes') : null;
        $isActive = $request->has('isActive') ? (bool) $request->input('isActive') : null;
        $reason = is_string($request->input('reason')) ? $request->input('reason') : null;

        $res = $this->service->updateAdminRoleOrStatus($actorId, $id, $role, $permissions, $notes, $isActive, $reason);
        if (! $res['ok']) {
            return $this->error($request, (int) $res['status'], (string) $res['errorCode']);
        }

        return $this->ok($request, ['assignment' => $res['assignment']]);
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
        $message = match ($code) {
            'FORBIDDEN' => $en ? 'You do not have permission for this administrative action.' : 'لا تملك الصلاحية لهذا الإجراء الإداري.',
            'LAST_SUPER_ADMIN_PROTECTED' => $en ? 'Cannot demote, deactivate, or suspend the last active super administrator.' : 'لا يمكن إيقاف أو خفض صلاحيات آخر مشرف عام نشط.',
            'SELF_ACTION_FORBIDDEN' => $en ? 'Administrators cannot suspend or modify their own role status.' : 'لا يمكن للمشرف إيقاف حسابه أو تعديل دوره الشخصي.',
            'REASON_REQUIRED' => $en ? 'A documented reason of at least 10 characters is required.' : 'يجب إدخال سبب موثّق لا يقل عن 10 أحرف.',
            'ACTIVE_TRANSACTIONS_REQUIRE_TRUST_APPROVE' => $en ? 'Accounts with active transactions require super_admin or trust:approve authorization.' : 'تتطلب الحسابات ذات الطلبات النشطة موافقة مشرف عام أو صلاحية اعتماد الثقة.',
            'NOT_FOUND' => $en ? 'The requested administrative record was not found.' : 'السجل الإداري المطلوب غير موجود.',
            default => $en ? 'Unable to complete the administrative request.' : 'تعذّر إتمام الطلب الإداري.',
        };

        return response()->json([
            'success' => false,
            'error' => ['code' => $code, 'message' => $message],
            'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
        ], $status)->header('Cache-Control', 'no-store, max-age=0');
    }
}
