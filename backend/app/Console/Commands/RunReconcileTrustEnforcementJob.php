<?php

namespace App\Console\Commands;

use App\Services\ScheduledJobsService;
use Illuminate\Console\Command;

final class RunReconcileTrustEnforcementJob extends Command
{
    protected $signature = 'dalilak:jobs:reconcile-trust-enforcement
        {--batch-limit=100 : Bounded user batch size per execution (1..250)}
        {--source=artisan : Trigger source (scheduler|artisan)}';

    protected $description = 'Expire elapsed temporary progressive trust restrictions while preserving manual suspensions (07:00 UTC).';

    public function handle(ScheduledJobsService $scheduler): int
    {
        $result = $scheduler->runJob(
            ScheduledJobsService::JOB_RECONCILE_TRUST_ENFORCEMENT,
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
