<?php

namespace App\Http\Controllers;

use App\Services\ScheduledJobsService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * R07 Internal Scheduled Job Endpoint (`POST /api/v1/internal/scheduler/{job}`).
 *
 * Security Invariants (`T-SEC-23`):
 * - Strictly closed allowlist of ONLY the 4 migrated Vercel jobs — NEVER an arbitrary job dispatcher!
 * - Fail-closed `CRON_SECRET` verification (`>= 16` chars, non-placeholder, constant-time `hash_equals`).
 * - Strictly reads `Authorization: Bearer <CRON_SECRET>` header ONLY (never query strings).
 * - Returns `503 CRON_NOT_CONFIGURED` if secret unset, `401 UNAUTHORIZED` with `WWW-Authenticate` on invalid token,
 *   `404 UNSUPPORTED_SCHEDULED_JOB` on unknown job name, and `409 JOB_ALREADY_RUNNING` if non-overlap lock is held.
 */
final class InternalSchedulerController
{
    private const PLACEHOLDER_SECRETS = [
        'your-cron-secret-here',
        'changeme',
    ];

    public function __construct(
        private readonly ScheduledJobsService $scheduler,
    ) {}

    /**
     * POST /api/v1/internal/scheduler/{job}
     */
    public function run(Request $request, string $job): JsonResponse
    {
        $expectedSecret = trim((string) config('dalilak.cron_secret', env('CRON_SECRET', '')));
        if (
            strlen($expectedSecret) < 16
            || in_array(strtolower($expectedSecret), self::PLACEHOLDER_SECRETS, true)
        ) {
            return response()->json([
                'success' => false,
                'error' => [
                    'code' => 'CRON_NOT_CONFIGURED',
                    'message' => 'Scheduled job authentication secret is not configured.',
                ],
                'meta' => [
                    'requestId' => (string) ($request->attributes->get('request_id') ?? ''),
                ],
            ], 503)->header('Cache-Control', 'no-store, max-age=0');
        }

        $authHeader = trim((string) $request->header('Authorization', ''));
        $provided = str_starts_with($authHeader, 'Bearer ')
            ? trim(substr($authHeader, 7))
            : '';

        if ($provided === '' || ! hash_equals($expectedSecret, $provided)) {
            return response()->json([
                'success' => false,
                'error' => [
                    'code' => 'UNAUTHORIZED',
                    'message' => 'Unauthorized scheduled job invocation.',
                ],
                'meta' => [
                    'requestId' => (string) ($request->attributes->get('request_id') ?? ''),
                ],
            ], 401)
                ->header('Cache-Control', 'no-store, max-age=0')
                ->header('WWW-Authenticate', 'Bearer realm="dalilak-cron"');
        }

        if (! ScheduledJobsService::isAllowedJob($job)) {
            return response()->json([
                'success' => false,
                'error' => [
                    'code' => 'UNSUPPORTED_SCHEDULED_JOB',
                    'message' => 'Scheduled job is not recognized.',
                ],
                'meta' => [
                    'requestId' => (string) ($request->attributes->get('request_id') ?? ''),
                ],
            ], 404)->header('Cache-Control', 'no-store, max-age=0');
        }

        $options = [];
        if ($request->has('batchLimit') && is_numeric($request->input('batchLimit'))) {
            $options['batchLimit'] = (int) $request->input('batchLimit');
        }
        if ($request->has('maxBatches') && is_numeric($request->input('maxBatches'))) {
            $options['maxBatches'] = (int) $request->input('maxBatches');
        }
        if ($request->has('includeRetentionPurge')) {
            $options['includeRetentionPurge'] = (bool) $request->boolean('includeRetentionPurge', true);
        }

        $outcome = $this->scheduler->runJob($job, 'internal_http', $options);

        if (! $outcome['ok']) {
            return response()->json([
                'success' => false,
                'error' => [
                    'code' => (string) ($outcome['errorCode'] ?? 'EXECUTION_FAILED'),
                    'message' => (string) ($outcome['errorCode'] === 'JOB_ALREADY_RUNNING'
                        ? 'Another instance of this scheduled job is currently running.'
                        : 'Scheduled job execution failed.'),
                ],
                'meta' => [
                    'requestId' => (string) ($request->attributes->get('request_id') ?? ''),
                    'runId' => $outcome['runId'] ?? null,
                ],
            ], (int) ($outcome['status'] ?? 500))->header('Cache-Control', 'no-store, max-age=0');
        }

        return response()->json([
            'success' => true,
            'data' => [
                'job' => $outcome['job'],
                'runId' => $outcome['runId'],
                'attempts' => $outcome['attempts'],
                'durationMs' => $outcome['durationMs'],
                'effectiveNowUtc' => $outcome['effectiveNowUtc'],
                ...((array) ($outcome['result'] ?? [])),
            ],
            'meta' => [
                'requestId' => (string) ($request->attributes->get('request_id') ?? ''),
            ],
        ], 200)->header('Cache-Control', 'no-store, max-age=0');
    }
}
