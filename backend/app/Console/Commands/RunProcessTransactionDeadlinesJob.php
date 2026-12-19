<?php

namespace App\Console\Commands;

use App\Services\ScheduledJobsService;
use Illuminate\Console\Command;

final class RunProcessTransactionDeadlinesJob extends Command
{
    protected $signature = 'dalilak:jobs:process-transaction-deadlines
        {--batch-limit=100 : Bounded batch size per execution (1..250)}
        {--source=artisan : Trigger source (scheduler|artisan)}';

    protected $description = 'Send deduplicated deadline reminders, mark overdue stages/dispute SLAs, and release expired retention holds (06:00 UTC).';

    public function handle(ScheduledJobsService $scheduler): int
    {
        $result = $scheduler->runJob(
            ScheduledJobsService::JOB_PROCESS_TRANSACTION_DEADLINES,
            (string) $this->option('source'),
            [
                'batchLimit' => (int) $this->option('batch-limit'),
            ],
        );

        $this->line(json_encode($result, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE));

        return $result['ok'] || ($result['skippedOverlap'] ?? false)
            ? self::SUCCESS
            : self::FAILURE;
    }
}
