<?php

namespace App\Jobs;

use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Cache;

final class HealthCheckSmokeJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public function __construct(
        public readonly string $markerKey,
        public readonly string $markerValue,
        public readonly ?string $cacheStore = null,
    ) {}

    public function handle(): void
    {
        $store = $this->cacheStore !== null
            ? Cache::store($this->cacheStore)
            : Cache::store();

        $store->put($this->markerKey, $this->markerValue, 60);
    }
}
