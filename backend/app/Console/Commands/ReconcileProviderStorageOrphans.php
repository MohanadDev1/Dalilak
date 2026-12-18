<?php

namespace App\Console\Commands;

use App\Support\ProviderStorageManager;
use Illuminate\Console\Command;

final class ReconcileProviderStorageOrphans extends Command
{
    protected $signature = 'dalilak:storage:reconcile-orphans
        {--minutes=60 : Minimum age in minutes before an unreferenced upload is considered orphaned}
        {--limit=100 : Maximum orphan candidates to reconcile per bucket}';

    protected $description = 'Reconcile and remove stale uncommitted orphan files across R04 storage buckets while protecting committed KYC documents.';

    public function handle(ProviderStorageManager $storage): int
    {
        $minutes = max(0, (int) $this->option('minutes'));
        $limit = max(1, min(500, (int) $this->option('limit')));

        $summary = $storage->reconcileOrphans($minutes, $limit);
        $this->line(json_encode(['reconciled' => $summary], JSON_THROW_ON_ERROR));

        return self::SUCCESS;
    }
}
