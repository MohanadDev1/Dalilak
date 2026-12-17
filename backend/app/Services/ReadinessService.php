<?php

namespace App\Services;

use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Redis;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Throwable;

final class ReadinessService
{
    /**
     * Executes actual dependency checks for PostgreSQL, cache (and Redis when active/required),
     * and configured storage disks without disclosing secrets, hosts, paths, or stack traces.
     *
     * @return array{healthy: bool, checks: array<string, array<string, string>>, checkedAt: string}
     */
    public function check(): array
    {
        $checks = [
            'database' => $this->checkDatabase(),
            'cache' => $this->checkCache(),
            'storage' => $this->checkStorage(),
        ];

        if ($this->shouldProbeRedis()) {
            $checks['redis'] = $this->checkRedis();
        }

        $healthy = true;
        foreach ($checks as $result) {
            if (($result['status'] ?? 'unavailable') !== 'ok') {
                $healthy = false;
                break;
            }
        }

        return [
            'healthy' => $healthy,
            'checks' => $checks,
            'checkedAt' => now()->utc()->toISOString(),
        ];
    }

    /**
     * @return array{status: string}
     */
    private function checkDatabase(): array
    {
        try {
            $ping = DB::scalar('SELECT 1');
            if ((int) $ping !== 1) {
                return ['status' => 'unavailable'];
            }

            if (DB::getDriverName() === 'pgsql') {
                $leastPrivilegeOk = DB::scalar(<<<'SQL'
                    SELECT current_user = 'dalilak_reader'
                       AND NOT rolsuper AND NOT rolbypassrls
                       AND NOT pg_has_role(current_user, 'dalilak_owner', 'MEMBER')
                       AND NOT has_table_privilege('public.users', 'SELECT')
                       AND row_security_active('public.categories')
                       AND row_security_active('public.locations')
                       AND row_security_active('public.subcategories')
                    FROM pg_roles WHERE rolname = current_user
                    SQL);

                if ($leastPrivilegeOk !== true) {
                    return ['status' => 'unavailable'];
                }
            }

            return ['status' => 'ok'];
        } catch (Throwable $e) {
            Log::warning('Readiness database probe failed.', [
                'check' => 'database',
                'exception' => $e::class,
            ]);

            return ['status' => 'unavailable'];
        }
    }

    /**
     * @return array{status: string, driver: string}
     */
    private function checkCache(): array
    {
        $storeName = (string) config('cache.default', 'file');
        $driver = (string) config("cache.stores.{$storeName}.driver", $storeName);
        $probeKey = 'dalilak:health:ready:'.Str::uuid()->toString();
        $probeValue = Str::random(16);

        try {
            $store = Cache::store($storeName);
            $written = $store->put($probeKey, $probeValue, 15);
            $readBack = $store->get($probeKey);
            $store->forget($probeKey);

            if ($written !== true || $readBack !== $probeValue) {
                return ['status' => 'unavailable', 'driver' => $driver];
            }

            return ['status' => 'ok', 'driver' => $driver];
        } catch (Throwable $e) {
            Log::warning('Readiness cache probe failed.', [
                'check' => 'cache',
                'driver' => $driver,
                'exception' => $e::class,
            ]);

            return ['status' => 'unavailable', 'driver' => $driver];
        }
    }

    /**
     * @return array{status: string}
     */
    private function checkStorage(): array
    {
        $disks = config('dalilak.readiness.storage_disks', ['local', 'public']);
        if (! is_array($disks) || $disks === []) {
            return ['status' => 'unavailable'];
        }

        foreach ($disks as $diskName) {
            if (! is_string($diskName) || $diskName === '') {
                continue;
            }
            $probePath = '.health/probe-'.Str::uuid()->toString().'.tmp';
            $payload = 'ok-'.Str::random(12);
            try {
                $disk = Storage::disk($diskName);
                $written = $disk->put($probePath, $payload);
                $readBack = $written ? $disk->get($probePath) : null;
                $disk->delete($probePath);

                if ($written !== true || $readBack !== $payload) {
                    return ['status' => 'unavailable'];
                }
            } catch (Throwable $e) {
                Log::warning('Readiness storage probe failed.', [
                    'check' => 'storage',
                    'disk' => $diskName,
                    'exception' => $e::class,
                ]);

                return ['status' => 'unavailable'];
            }
        }

        return ['status' => 'ok'];
    }

    private function shouldProbeRedis(): bool
    {
        if ((bool) config('dalilak.readiness.check_redis', false)) {
            return true;
        }

        $cacheStore = (string) config('cache.default', 'file');
        $cacheDriver = (string) config("cache.stores.{$cacheStore}.driver", $cacheStore);
        $queueConn = (string) config('queue.default', 'sync');
        $queueDriver = (string) config("queue.connections.{$queueConn}.driver", $queueConn);

        return $cacheDriver === 'redis' || $queueDriver === 'redis';
    }

    /**
     * @return array{status: string}
     */
    private function checkRedis(): array
    {
        try {
            // Prefer Laravel Redis manager if phpredis/predis is available
            if (extension_loaded('redis') || class_exists(\Predis\Client::class)) {
                $pong = Redis::connection('default')->ping();
                $ok = $pong === true
                    || $pong === 'PONG'
                    || $pong === '+PONG'
                    || (is_object($pong) && method_exists($pong, '__toString') && strtoupper((string) $pong) === 'PONG');

                return ['status' => $ok ? 'ok' : 'unavailable'];
            }

            // Lightweight native RESP PING probe when Redis is required without phpredis/predis
            $host = (string) config('database.redis.default.host', '127.0.0.1');
            $port = (int) config('database.redis.default.port', 6379);
            $password = config('database.redis.default.password');
            $timeout = (float) config('dalilak.readiness.redis_timeout_seconds', 1.5);

            $socket = @fsockopen($host, $port, $errno, $errstr, $timeout);
            if ($socket === false) {
                return ['status' => 'unavailable'];
            }

            try {
                stream_set_timeout($socket, (int) ceil($timeout));
                if (is_string($password) && $password !== '') {
                    $authCmd = sprintf("*2\r\n\$4\r\nAUTH\r\n\$%d\r\n%s\r\n", strlen($password), $password);
                    fwrite($socket, $authCmd);
                    $authReply = fgets($socket, 256);
                    if (! is_string($authReply) || ! str_starts_with($authReply, '+OK')) {
                        return ['status' => 'unavailable'];
                    }
                }

                fwrite($socket, "*1\r\n\$4\r\nPING\r\n");
                $reply = fgets($socket, 256);

                return ['status' => (is_string($reply) && str_starts_with(strtoupper(trim($reply)), '+PONG')) ? 'ok' : 'unavailable'];
            } finally {
                fclose($socket);
            }
        } catch (Throwable $e) {
            Log::warning('Readiness Redis probe failed.', [
                'check' => 'redis',
                'exception' => $e::class,
            ]);

            return ['status' => 'unavailable'];
        }
    }
}
