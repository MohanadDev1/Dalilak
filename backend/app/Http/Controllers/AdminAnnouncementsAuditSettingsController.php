<?php

namespace App\Http\Controllers;

use App\Services\AdminAnnouncementsAuditSettingsService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

final class AdminAnnouncementsAuditSettingsController
{
    public function __construct(
        private readonly AdminAnnouncementsAuditSettingsService $service,
    ) {}

    // --- F-063: System Announcements ---

    public function listAnnouncements(Request $request): JsonResponse
    {
        /** @var array<string, mixed> $admin */
        $admin = (array) $request->attributes->get('admin_context', []);
        $searchUsers = $request->query->has('searchUsers') ? (string) $request->query('searchUsers', '') : null;

        $res = $this->service->listAnnouncements(
            (string) $request->user()->getAuthIdentifier(),
            $admin,
            (int) $request->query('page', '1'),
            (int) $request->query('pageSize', '20'),
            $searchUsers,
        );
        if (! $res['ok']) {
            return $this->error($request, (int) $res['status'], (string) $res['errorCode']);
        }

        unset($res['ok'], $res['status']);

        return $this->ok($request, $res);
    }

    public function sendAnnouncement(Request $request): JsonResponse
    {
        $res = $this->service->sendAnnouncement((string) $request->user()->getAuthIdentifier(), $request->all());

        return $res['ok']
            ? $this->ok($request, ['announcement' => $res['announcement']], 201)
            : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    // --- F-064: Immutable Audit Logs (+ CSV Export) ---

    public function listAuditLogs(Request $request): Response
    {
        $actorId = (string) $request->user()->getAuthIdentifier();
        /** @var array<string, mixed> $admin */
        $admin = (array) $request->attributes->get('admin_context', []);

        $filters = [
            'adminId' => $request->query('adminId'),
            'actionType' => $request->query('actionType', 'all'),
            'entityType' => $request->query('entityType', 'all'),
            'dateFrom' => $request->query('dateFrom'),
            'dateTo' => $request->query('dateTo'),
            'search' => $request->query('search', $request->query('q')),
            'page' => (int) $request->query('page', '1'),
            'pageSize' => (int) $request->query('pageSize', '25'),
        ];

        if (strtolower((string) $request->query('format', 'json')) === 'csv') {
            $csvRes = $this->service->exportAuditLogsCsv($actorId, $admin, $filters);
            if (! $csvRes['ok']) {
                return $this->error($request, (int) $csvRes['status'], (string) $csvRes['errorCode']);
            }

            return response((string) $csvRes['csv'], 200, [
                'Content-Type' => 'text/csv; charset=UTF-8',
                'Content-Disposition' => 'attachment; filename="dalilak-audit-logs.csv"',
                'Cache-Control' => 'no-store, max-age=0',
                'X-Content-Type-Options' => 'nosniff',
                'X-Export-Row-Count' => (string) $csvRes['rowCount'],
                'X-Export-Total-Count' => (string) $csvRes['totalCount'],
                'X-Export-Truncated' => $csvRes['truncated'] ? 'true' : 'false',
            ]);
        }

        $res = $this->service->listAuditLogs($actorId, $admin, $filters);
        if (! $res['ok']) {
            return $this->error($request, (int) $res['status'], (string) $res['errorCode']);
        }

        return $this->ok($request, [
            'payload' => $res['payload'],
            'page' => $res['page'],
            'pageSize' => $res['pageSize'],
            'canInspectPayloads' => $res['canInspectPayloads'],
        ]);
    }

    // --- F-065: Platform Settings Workspace & Auto-Cancel Preview/Execute ---

    public function getSettings(Request $request): JsonResponse
    {
        /** @var array<string, mixed> $admin */
        $admin = (array) $request->attributes->get('admin_context', []);
        $res = $this->service->getSettingsWorkspace((string) $request->user()->getAuthIdentifier(), $admin);

        return $res['ok']
            ? $this->ok($request, ['workspace' => $res['workspace']])
            : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function updateSetting(Request $request): JsonResponse
    {
        $key = (string) $request->input('key', '');
        $value = is_array($request->input('value')) ? $request->input('value') : [];

        $res = $this->service->updateSetting((string) $request->user()->getAuthIdentifier(), $key, $value);

        return $res['ok']
            ? $this->ok($request, ['setting' => $res['setting']])
            : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function previewAutoCancel(Request $request): JsonResponse
    {
        $limit = (int) $request->query('limit', '25');
        $res = $this->service->previewAutoCancel((string) $request->user()->getAuthIdentifier(), $limit);

        return $res['ok']
            ? $this->ok($request, ['preview' => $res['preview']])
            : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
    }

    public function executeAutoCancel(Request $request): JsonResponse
    {
        $batchLimit = (int) $request->input('batchLimit', 200);
        $res = $this->service->executeAutoCancel((string) $request->user()->getAuthIdentifier(), $batchLimit);

        return $res['ok']
            ? $this->ok($request, ['result' => $res['result']])
            : $this->error($request, (int) $res['status'], (string) $res['errorCode']);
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
