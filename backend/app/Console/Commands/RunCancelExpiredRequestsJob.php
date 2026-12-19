<?php

namespace App\Console\Commands;

use App\Services\ScheduledJobsService;
use Illuminate\Console\Command;

final class RunCancelExpiredRequestsJob extends Command
{
    protected $signature = 'dalilak:jobs:cancel-expired-requests
        {--batch-limit=200 : Bounded batch size per SQL iteration (1..500)}
        {--max-batches=10 : Maximum bounded batches per invocation (1..10)}
        {--source=artisan : Trigger source (scheduler|artisan)}';

    protected $description = 'Auto-cancel expired pending service requests in bounded concurrency-safe batches (03:00 UTC).';

    public function handle(ScheduledJobsService $scheduler): int
    {
        $result = $scheduler->runJob(
            ScheduledJobsService::JOB_CANCEL_EXPIRED_REQUESTS,
            (string) $this->option('source'),
            [
                'batchLimit' => (int) $this->option('batch-limit'),
                'maxBatches' => (int) $this->option('max-batches'),
            ],
        );

        $this->line(json_encode($result, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE));

        return $result['ok'] || ($result['skippedOverlap'] ?? false)
            ? self::SUCCESS
            : self::FAILURE;
    }
}
