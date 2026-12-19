<?php

namespace App\Support\Ai;

use Illuminate\Support\Facades\DB;
use Throwable;

/**
 * Compact AI Usage Telemetry & Daily USD Budget Guard (`public.ai_usage_logs`).
 *
 * Security invariants:
 * - Writes exclusively via `pgsql_auth` (`dalilak_auth`) -> `app_private.record_ai_usage_log(...)`.
 * - Reads daily spend exclusively via `pgsql_auth` -> `public.get_daily_ai_spend_usd()`.
 * - Fails CLOSED on budget DB errors (prevents runaway spend during telemetry outages).
 * - Never persists chat transcripts, user prompts, API keys, or PII.
 * - Never throws on telemetry insert failure so user-facing flows stay resilient.
 */
final class AiUsageService
{
    /**
     * @return array{withinBudget: bool, spentTodayUsd: float, budgetUsd: float|null}
     */
    public function checkDailyBudget(): array
    {
        $runtime = AiConfig::runtime();
        $budgetUsd = $runtime['dailyBudgetUsd'] ?? null;
        if ($budgetUsd === null) {
            return [
                'withinBudget' => true,
                'spentTodayUsd' => 0.0,
                'budgetUsd' => null,
            ];
        }

        try {
            $raw = DB::connection('pgsql_auth')->scalar('SELECT public.get_daily_ai_spend_usd()');
            if ($raw === null || ! is_numeric($raw)) {
                return [
                    'withinBudget' => false,
                    'spentTodayUsd' => $budgetUsd,
                    'budgetUsd' => $budgetUsd,
                ];
            }

            $spent = round(max(0.0, (float) $raw), 6);

            return [
                'withinBudget' => $spent < $budgetUsd,
                'spentTodayUsd' => $spent,
                'budgetUsd' => $budgetUsd,
            ];
        } catch (Throwable) {
            // Fail closed on DB failure when an explicit daily budget cap is configured
            return [
                'withinBudget' => false,
                'spentTodayUsd' => $budgetUsd,
                'budgetUsd' => $budgetUsd,
            ];
        }
    }

    /**
     * @param  array{
     *   userId?: string|null,
     *   actorScope: string,
     *   feature: string,
     *   status: string,
     *   locale: string,
     *   usage?: array<string, mixed>|null,
     *   metadata?: array<string, mixed>
     * }  $input
     */
    public function recordUsageLog(array $input): void
    {
        $usage = is_array($input['usage'] ?? null) ? $input['usage'] : [];
        $promptTokens = max(0, (int) ($usage['promptTokens'] ?? 0));
        $completionTokens = max(0, (int) ($usage['completionTokens'] ?? 0));
        $totalTokens = max(0, (int) ($usage['totalTokens'] ?? ($promptTokens + $completionTokens)));
        $estimatedCost = max(0.0, (float) ($usage['estimatedCostUsd'] ?? 0.0));
        $latencyMs = max(0, (int) ($usage['latencyMs'] ?? 0));

        // Free-plan storage optimization: skip persisting zero-token local fallbacks
        if (($input['status'] ?? '') === 'fallback' && $totalTokens <= 0 && $estimatedCost <= 0.0) {
            return;
        }

        $runtime = AiConfig::runtime();
        $model = AiSecurity::redactSecrets(
            (string) ($usage['model'] ?? $runtime['model'] ?? 'deterministic-fallback'),
            100,
        );
        $providerName = AiSecurity::redactSecrets(
            (string) ($usage['providerName'] ?? $runtime['providerName'] ?? 'local-fallback'),
            64,
        );

        $safeMeta = [];
        foreach (($input['metadata'] ?? []) as $k => $v) {
            if (! is_string($k) || $k === '') {
                continue;
            }
            if (is_string($v)) {
                $safeMeta[$k] = AiSecurity::redactSecrets($v, 120);
            } elseif (is_int($v) || is_float($v) || is_bool($v) || $v === null) {
                $safeMeta[$k] = $v;
            }
        }

        try {
            DB::connection('pgsql_auth')->scalar(
                'SELECT app_private.record_ai_usage_log(?::uuid, ?, ?, ?, ?, ?, ?, ?, ?, ?::numeric, ?, ?, ?::jsonb)',
                [
                    $input['userId'] ?? null,
                    (string) ($input['actorScope'] ?? 'guest'),
                    (string) ($input['feature'] ?? 'customer_chat'),
                    $model,
                    $providerName,
                    (string) ($input['status'] ?? 'success'),
                    $promptTokens,
                    $completionTokens,
                    $totalTokens,
                    number_format($estimatedCost, 6, '.', ''),
                    $latencyMs,
                    ($input['locale'] ?? 'ar') === 'en' ? 'en' : 'ar',
                    json_encode($safeMeta, JSON_UNESCAPED_UNICODE) ?: '{}',
                ],
            );
        } catch (Throwable) {
            // Telemetry failure must never interrupt user-facing flows
        }
    }
}
