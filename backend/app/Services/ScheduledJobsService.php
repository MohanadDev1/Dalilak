<?php

namespace App\Services;

use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Throwable;

/**
 * R07 Single Local Scheduler Runner for the Exact 4 Migrated Vercel Cron Jobs
 * (`F-047`, `F-048`, `F-049`, `F-031`, `T-JOB-01`, `T-JOB-02`, `T-JOB-03`).
 *
 * Security & Reliability Guarantees:
 * - Closed allowlist of ONLY 4 jobs — NEVER an arbitrary job dispatcher!
 *   1. `cancel-expired-requests` (03:00 UTC)
 *   2. `process-identity-screening` (04:00 UTC)
 *   3. `process-transaction-deadlines` (06:00 UTC; configurable via `DALILAK_DEADLINE_JOB_CRON`)
 *   4. `reconcile-trust-enforcement` (07:00 UTC)
 * - Runs strictly under least-privilege `pgsql_auth` (`dalilak_auth`) connection.
 * - Non-overlap protection via atomic `Cache::lock` (`300s` TTL) + PostgreSQL `FOR UPDATE SKIP LOCKED`
 *   / `pg_try_advisory_xact_lock`.
 * - Bounded batches, controlled bounded retries (`maxAttempts = 1..3`), structured failure logging,
 *   private DB observability (`app_private.scheduler_job_runs`), and deterministic UTC clock
 *   (`CarbonImmutable::now('UTC')`, respecting `Carbon::setTestNow(...)` in tests).
 */
final class ScheduledJobsService
{
    public const JOB_CANCEL_EXPIRED_REQUESTS = 'cancel-expired-requests';

    public const JOB_PROCESS_IDENTITY_SCREENING = 'process-identity-screening';

    public const JOB_PROCESS_TRANSACTION_DEADLINES = 'process-transaction-deadlines';

    public const JOB_RECONCILE_TRUST_ENFORCEMENT = 'reconcile-trust-enforcement';

    /** @var array<int, string> */
    public const ALLOWED_JOBS = [
        self::JOB_CANCEL_EXPIRED_REQUESTS,
        self::JOB_PROCESS_IDENTITY_SCREENING,
        self::JOB_PROCESS_TRANSACTION_DEADLINES,
        self::JOB_RECONCILE_TRUST_ENFORCEMENT,
    ];

    public const DEFAULT_LOCK_TTL_SECONDS = 300;

    public const DEFAULT_MAX_RETRIES = 3;

    public function __construct(
        private readonly IdentityVerificationService $identity,
    ) {}

    public static function isAllowedJob(string $jobName): bool
    {
        return in_array(strtolower(trim($jobName)), self::ALLOWED_JOBS, true);
    }

    public static function lockKey(string $jobName): string
    {
        return 'dalilak:scheduler:'.strtolower(trim($jobName));
    }

    /**
     * Executes one of the 4 allowed scheduled jobs with non-overlap locking,
     * bounded batches, controlled retries, and structured failure observability.
     *
     * @param  array<string, mixed>  $options
     * @return array<string, mixed>
     */
    public function runJob(
        string $jobName,
        string $triggerSource = 'artisan',
        array $options = [],
    ): array {
        $normalizedJob = strtolower(trim($jobName));
        if (! self::isAllowedJob($normalizedJob)) {
            return [
                'ok' => false,
                'status' => 404,
                'errorCode' => 'UNSUPPORTED_SCHEDULED_JOB',
                'message' => 'Scheduled job is not recognized.',
            ];
        }

        $safeSource = in_array($triggerSource, ['scheduler', 'artisan', 'internal_http'], true)
            ? $triggerSource
            : 'artisan';
        $effectiveNow = CarbonImmutable::now('UTC');
        $runId = (string) Str::uuid();
        $startedAtHr = hrtime(true);
        $lock = Cache::lock(self::lockKey($normalizedJob), self::DEFAULT_LOCK_TTL_SECONDS);

        if (! $lock->get()) {
            $durationMs = (int) round((hrtime(true) - $startedAtHr) / 1_000_000);
            $this->recordRunObservability(
                $runId,
                $normalizedJob,
                $safeSource,
                'skipped_overlap',
                1,
                $durationMs,
                $effectiveNow,
                ['skippedOverlap' => true],
                'JOB_ALREADY_RUNNING',
                'Non-overlap lock is currently held by another active worker.',
            );

            Log::warning('dalilak.scheduler.skipped_overlap', [
                'run_id' => $runId,
                'job' => $normalizedJob,
                'trigger_source' => $safeSource,
                'effective_now_utc' => $effectiveNow->toIso8601String(),
            ]);

            return [
                'ok' => false,
                'status' => 409,
                'errorCode' => 'JOB_ALREADY_RUNNING',
                'skippedOverlap' => true,
                'job' => $normalizedJob,
                'runId' => $runId,
                'effectiveNowUtc' => $effectiveNow->toIso8601String(),
            ];
        }

        $maxAttempts = max(1, min(self::DEFAULT_MAX_RETRIES, (int) ($options['maxAttempts'] ?? self::DEFAULT_MAX_RETRIES)));
        $attempts = 0;
        $lastException = null;

        try {
            while ($attempts < $maxAttempts) {
                $attempts++;
                try {
                    $payload = match ($normalizedJob) {
                        self::JOB_CANCEL_EXPIRED_REQUESTS => $this->executeCancelExpiredRequests($options, $effectiveNow),
                        self::JOB_PROCESS_IDENTITY_SCREENING => $this->executeProcessIdentityScreening($options, $effectiveNow),
                        self::JOB_PROCESS_TRANSACTION_DEADLINES => $this->executeProcessTransactionDeadlines($options, $effectiveNow),
                        self::JOB_RECONCILE_TRUST_ENFORCEMENT => $this->executeReconcileTrustEnforcement($options, $effectiveNow),
                    };

                    $durationMs = (int) round((hrtime(true) - $startedAtHr) / 1_000_000);
                    $this->recordRunObservability(
                        $runId,
                        $normalizedJob,
                        $safeSource,
                        'succeeded',
                        $attempts,
                        $durationMs,
                        $effectiveNow,
                        $payload,
                        null,
                        null,
                    );

                    Log::info('dalilak.scheduler.succeeded', [
                        'run_id' => $runId,
                        'job' => $normalizedJob,
                        'trigger_source' => $safeSource,
                        'attempts' => $attempts,
                        'duration_ms' => $durationMs,
                        'effective_now_utc' => $effectiveNow->toIso8601String(),
                    ]);

                    return [
                        'ok' => true,
                        'status' => 200,
                        'job' => $normalizedJob,
                        'runId' => $runId,
                        'triggerSource' => $safeSource,
                        'attempts' => $attempts,
                        'durationMs' => $durationMs,
                        'effectiveNowUtc' => $effectiveNow->toIso8601String(),
                        'result' => $payload,
                    ];
                } catch (Throwable $e) {
                    $lastException = $e;
                    $msg = $e->getMessage();

                    // Do not retry non-transient DB overlap / authorization errors
                    if (str_contains($msg, 'EXECUTION_IN_PROGRESS')) {
                        $durationMs = (int) round((hrtime(true) - $startedAtHr) / 1_000_000);
                        $this->recordRunObservability(
                            $runId,
                            $normalizedJob,
                            $safeSource,
                            'skipped_overlap',
                            $attempts,
                            $durationMs,
                            $effectiveNow,
                            ['skippedOverlap' => true],
                            'EXECUTION_IN_PROGRESS',
                            'PostgreSQL advisory lock prevented overlapping job run.',
                        );

                        return [
                            'ok' => false,
                            'status' => 409,
                            'errorCode' => 'JOB_ALREADY_RUNNING',
                            'skippedOverlap' => true,
                            'job' => $normalizedJob,
                            'runId' => $runId,
                            'effectiveNowUtc' => $effectiveNow->toIso8601String(),
                        ];
                    }

                    if ($attempts < $maxAttempts && ! app()->runningUnitTests()) {
                        usleep(150_000 * $attempts);
                    }
                }
            }

            $durationMs = (int) round((hrtime(true) - $startedAtHr) / 1_000_000);
            $safeErr = $lastException !== null
                ? mb_substr(preg_replace('/\s+/', ' ', $lastException->getMessage()) ?: 'Job execution failed', 0, 300, 'UTF-8')
                : 'Job execution failed';

            $this->recordRunObservability(
                $runId,
                $normalizedJob,
                $safeSource,
                'failed',
                max(1, $attempts),
                $durationMs,
                $effectiveNow,
                [],
                'EXECUTION_FAILED',
                $safeErr,
            );

            Log::error('dalilak.scheduler.failed', [
                'run_id' => $runId,
                'job' => $normalizedJob,
                'trigger_source' => $safeSource,
                'attempts' => $attempts,
                'duration_ms' => $durationMs,
                'error' => $safeErr,
            ]);

            return [
                'ok' => false,
                'status' => 500,
                'errorCode' => 'EXECUTION_FAILED',
                'job' => $normalizedJob,
                'runId' => $runId,
                'attempts' => $attempts,
                'durationMs' => $durationMs,
                'effectiveNowUtc' => $effectiveNow->toIso8601String(),
            ];
        } finally {
            try {
                $lock->release();
            } catch (Throwable) {
                // lock already expired or released
            }
        }
    }

    /**
     * Reads recent scheduler run history from `app_private.scheduler_job_runs` (`pgsql_auth`).
     *
     * @return array<int, array<string, mixed>>
     */
    public function recentRuns(?string $jobName = null, int $limit = 20): array
    {
        $raw = DB::connection('pgsql_auth')->scalar(
            'SELECT app_private.scheduler_recent_runs(?, ?)',
            [$jobName !== null ? strtolower(trim($jobName)) : null, max(1, min(100, $limit))],
        );
        $decoded = is_string($raw) ? json_decode($raw, true) : [];

        return is_array($decoded) ? $decoded : [];
    }

    /**
     * Job 1 (03:00 UTC): Auto-cancel expired pending service requests in bounded batches (`F-047`, `T-JOB-01`).
     *
     * @param  array<string, mixed>  $options
     * @return array<string, mixed>
     */
    private function executeCancelExpiredRequests(array $options, CarbonImmutable $effectiveNow): array
    {
        $batchLimit = max(1, min(500, (int) ($options['batchLimit'] ?? 200)));
        $maxBatches = max(1, min(10, (int) ($options['maxBatches'] ?? 10)));
        $authConn = DB::connection('pgsql_auth');

        $totalCancelled = 0;
        $batchesExecuted = 0;
        $hasMore = false;
        $expirationDays = 30;
        $cutoffAt = null;
        $executedAt = $effectiveNow->toIso8601String();
        $skippedDisabled = false;

        for ($batch = 0; $batch < $maxBatches; $batch++) {
            $raw = $authConn->scalar(
                'SELECT public.cancel_expired_pending_service_requests(?)',
                [$batchLimit],
            );
            $decoded = is_string($raw) ? json_decode($raw, true) : [];
            if (! is_array($decoded)) {
                throw new \RuntimeException('Unexpected response from cancel_expired_pending_service_requests.');
            }

            $batchCount = max(0, (int) ($decoded['cancelled_count'] ?? 0));
            $batchesExecuted++;
            $totalCancelled += $batchCount;
            if (isset($decoded['expiration_days']) && is_numeric($decoded['expiration_days'])) {
                $expirationDays = (int) $decoded['expiration_days'];
            }
            if (isset($decoded['cutoff_at']) && is_string($decoded['cutoff_at'])) {
                $cutoffAt = $decoded['cutoff_at'];
            }
            if (isset($decoded['executed_at']) && is_string($decoded['executed_at'])) {
                $executedAt = $decoded['executed_at'];
            }
            $skippedDisabled = (bool) ($decoded['skipped_disabled'] ?? false);
            $hasMore = (bool) ($decoded['has_more'] ?? false);

            if ($skippedDisabled || ! $hasMore || $batchCount === 0) {
                break;
            }
        }

        return [
            'cancelledCount' => $totalCancelled,
            'batchesExecuted' => $batchesExecuted,
            'hasMore' => $hasMore,
            'expirationDays' => $expirationDays,
            'cutoffAt' => $cutoffAt,
            'skippedDisabled' => $skippedDisabled,
            'executedAt' => $executedAt,
        ];
    }

    /**
     * Job 2 (04:00 UTC): Process KYC identity screening queue + expired document retention purge (`F-031`).
     *
     * @param  array<string, mixed>  $options
     * @return array<string, mixed>
     */
    private function executeProcessIdentityScreening(array $options, CarbonImmutable $effectiveNow): array
    {
        $batchSize = isset($options['batchLimit']) && is_numeric($options['batchLimit'])
            ? max(1, min(20, (int) $options['batchLimit']))
            : null;
        $includeRetention = array_key_exists('includeRetentionPurge', $options)
            ? (bool) $options['includeRetentionPurge']
            : true;

        $batch = $this->identity->runScreeningBatch('laravel-scheduler', $batchSize, $includeRetention);

        return [
            'claimedCount' => (int) ($batch['claimed'] ?? 0),
            'completedCount' => (int) ($batch['succeeded'] ?? 0),
            'retriedCount' => 0,
            'manualFallbackCount' => (int) ($batch['failed'] ?? 0),
            'budgetSkippedCount' => 0,
            'purgedSubmissionsCount' => (int) ($batch['retention']['purgedSubmissions'] ?? 0),
            'purgedFilesCount' => (int) ($batch['retention']['purgedFiles'] ?? 0),
            'screeningMode' => (string) ($batch['screeningMode'] ?? 'local_only'),
            'executedAt' => $effectiveNow->toIso8601String(),
        ];
    }

    /**
     * Job 3 (06:00 UTC): Process transaction stage deadlines, deduplicated reminders, overdue escalation,
     * dispute SLA tracking, and expired `retention_release_at` chat-only purge (`F-048`, `T-JOB-02`).
     *
     * @param  array<string, mixed>  $options
     * @return array<string, mixed>
     */
    private function executeProcessTransactionDeadlines(array $options, CarbonImmutable $effectiveNow): array
    {
        $batchLimit = max(1, min(250, (int) ($options['batchLimit'] ?? 100)));
        $raw = DB::connection('pgsql_auth')->scalar(
            'SELECT public.process_transaction_deadlines_and_reminders(?)',
            [$batchLimit],
        );
        $decoded = is_string($raw) ? json_decode($raw, true) : [];
        if (! is_array($decoded)) {
            throw new \RuntimeException('Unexpected response from process_transaction_deadlines_and_reminders.');
        }

        return [
            'remindersSent' => max(0, (int) ($decoded['reminders_sent'] ?? 0)),
            'overdueMarked' => max(0, (int) ($decoded['overdue_marked'] ?? 0)),
            'overdueNotified' => max(0, (int) ($decoded['overdue_notified'] ?? 0)),
            'disputeSlaOverdue' => max(0, (int) ($decoded['dispute_sla_overdue'] ?? 0)),
            'retentionHoldsReleased' => max(0, (int) ($decoded['retention_holds_released'] ?? 0)),
            'batchLimit' => max(1, (int) ($decoded['batch_limit'] ?? $batchLimit)),
            'executedAt' => is_string($decoded['executed_at'] ?? null)
                ? $decoded['executed_at']
                : $effectiveNow->toIso8601String(),
        ];
    }

    /**
     * Job 4 (07:00 UTC): Reconcile expired temporary progressive trust restrictions and points while
     * strictly preserving manual admin restrictions & security account suspensions (`F-049`, `T-JOB-03`).
     *
     * @param  array<string, mixed>  $options
     * @return array<string, mixed>
     */
    private function executeReconcileTrustEnforcement(array $options, CarbonImmutable $effectiveNow): array
    {
        $batchLimit = max(1, min(250, (int) ($options['batchLimit'] ?? 100)));
        $raw = DB::connection('pgsql_auth')->scalar(
            'SELECT public.reconcile_expired_trust_enforcements(?)',
            [$batchLimit],
        );
        $decoded = is_string($raw) ? json_decode($raw, true) : [];
        if (! is_array($decoded)) {
            throw new \RuntimeException('Unexpected response from reconcile_expired_trust_enforcements.');
        }

        return [
            'reconciledUsers' => max(0, (int) ($decoded['reconciled_users'] ?? 0)),
            'batchLimit' => max(1, (int) ($decoded['batch_limit'] ?? $batchLimit)),
            'executedAt' => is_string($decoded['executed_at'] ?? null)
                ? $decoded['executed_at']
                : $effectiveNow->toIso8601String(),
        ];
    }

    /**
     * @param  array<string, mixed>  $summary
     */
    private function recordRunObservability(
        string $runId,
        string $jobName,
        string $triggerSource,
        string $status,
        int $attempts,
        int $durationMs,
        CarbonImmutable $effectiveNow,
        array $summary,
        ?string $errorCode,
        ?string $errorMessage,
    ): void {
        try {
            DB::connection('pgsql_auth')->scalar(
                'SELECT app_private.scheduler_record_run(?::uuid, ?, ?, ?, ?::smallint, ?::integer, ?::timestamptz, ?::jsonb, ?, ?)',
                [
                    $runId,
                    $jobName,
                    $triggerSource,
                    $status,
                    $attempts,
                    $durationMs,
                    $effectiveNow->toIso8601String(),
                    json_encode($summary, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE),
                    $errorCode,
                    $errorMessage,
                ],
            );
        } catch (Throwable) {
            // Observability write failure must never mask primary job outcome
        }
    }
}
