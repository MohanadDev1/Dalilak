<?php

namespace App\Console\Commands;

use App\Services\ScheduledJobsService;
use Illuminate\Console\Command;

final class RunProcessIdentityScreeningJob extends Command
{
    protected $signature = 'dalilak:jobs:process-identity-screening
        {--batch-limit=5 : Bounded identity screening batch size (1..20)}
        {--skip-retention : Skip expired KYC document retention purge}
        {--source=artisan : Trigger source (scheduler|artisan)}';

    protected $description = 'Process queued KYC identity screening jobs locally and purge expired KYC documents (04:00 UTC).';

    public function handle(ScheduledJobsService $scheduler): int
    {
        $result = $scheduler->runJob(
            ScheduledJobsService::JOB_PROCESS_IDENTITY_SCREENING,
            (string) $this->option('source'),
            [
                'batchLimit' => (int) $this->option('batch-limit'),
                'includeRetentionPurge' => ! (bool) $this->option('skip-retention'),
            ],
        );

        $this->line(json_encode($result, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE));

        return $result['ok'] || ($result['skippedOverlap'] ?? false)
            ? self::SUCCESS
            : self::FAILURE;
    }
}
