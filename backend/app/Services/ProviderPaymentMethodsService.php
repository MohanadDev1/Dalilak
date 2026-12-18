<?php

namespace App\Services;

use App\Support\ActorContext;
use App\Support\PaymentMethodValidator;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\QueryException;

/**
 * Provider Local Payment Receiving Methods CRUD (`F-033`, `T-PAY-01`).
 *
 * All operations execute strictly inside transaction-local `ActorContext::runAs(...)`
 * on least-privilege `dalilak_app` (`dalilak_member` RLS).
 */
final class ProviderPaymentMethodsService
{
    private const UUID_REGEX = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i';

    /**
     * @return array{ok: bool, items?: array<int, array<string, mixed>>, errorCode?: string, status?: int}
     */
    public function listOwn(string $userId): array
    {
        return ActorContext::runAs($userId, function (ConnectionInterface $conn) use ($userId): array {
            $provider = $conn->table('provider_profiles')
                ->where('user_id', $userId)
                ->first(['id']);

            if ($provider === null) {
                return ['ok' => true, 'items' => []];
            }

            $rows = $conn->table('provider_payment_methods')
                ->where('provider_id', $provider->id)
                ->orderByDesc('is_active')
                ->orderBy('sort_order')
                ->orderByDesc('updated_at')
                ->get([
                    'id',
                    'provider_id',
                    'method_type',
                    'provider_name',
                    'beneficiary_name',
                    'account_identifier',
                    'account_label',
                    'currency_code',
                    'instructions',
                    'is_active',
                    'sort_order',
                    'created_at',
                    'updated_at',
                ]);

            $items = [];
            foreach ($rows as $row) {
                $items[] = $this->formatMethod($row);
            }

            return ['ok' => true, 'items' => $items];
        });
    }

    /**
     * @param  array<string, mixed>  $payload
     * @return array{ok: bool, method?: array<string, mixed>, errorCode?: string, reasonCode?: ?string, status?: int}
     */
    public function upsert(string $userId, array $payload): array
    {
        $methodId = isset($payload['id']) && is_string($payload['id']) && trim($payload['id']) !== ''
            ? strtolower(trim($payload['id']))
            : null;
        if ($methodId !== null && preg_match(self::UUID_REGEX, $methodId) !== 1) {
            return ['ok' => false, 'errorCode' => 'VALIDATION_ERROR', 'status' => 422];
        }

        $methodType = strtolower(trim((string) ($payload['methodType'] ?? '')));
        $providerName = trim((string) ($payload['providerName'] ?? ''));
        $beneficiaryName = trim((string) ($payload['beneficiaryName'] ?? ''));
        $accountIdentifier = trim((string) ($payload['accountIdentifier'] ?? ''));
        $accountLabel = isset($payload['accountLabel']) && is_string($payload['accountLabel'])
            ? (trim($payload['accountLabel']) !== '' ? trim($payload['accountLabel']) : null)
            : null;
        $currencyCode = strtoupper(trim((string) ($payload['currencyCode'] ?? $payload['currency'] ?? 'YER')));
        $instructions = isset($payload['instructions']) && is_string($payload['instructions'])
            ? (trim($payload['instructions']) !== '' ? trim($payload['instructions']) : null)
            : null;
        $isActive = array_key_exists('isActive', $payload) ? (bool) $payload['isActive'] : true;
        $sortOrder = isset($payload['sortOrder']) && is_numeric($payload['sortOrder'])
            ? max(0, min(999, (int) $payload['sortOrder']))
            : 0;

        if (
            ! in_array($methodType, PaymentMethodValidator::METHOD_TYPES, true)
            || ! in_array($currencyCode, PaymentMethodValidator::CURRENCIES, true)
            || mb_strlen($providerName, 'UTF-8') < 2 || mb_strlen($providerName, 'UTF-8') > 160
            || mb_strlen($beneficiaryName, 'UTF-8') < 2 || mb_strlen($beneficiaryName, 'UTF-8') > 160
            || ($accountLabel !== null && mb_strlen($accountLabel, 'UTF-8') > 80)
            || ($instructions !== null && mb_strlen($instructions, 'UTF-8') > 500)
        ) {
            return ['ok' => false, 'errorCode' => 'VALIDATION_ERROR', 'status' => 422];
        }

        $idCheck = PaymentMethodValidator::validateIdentifier($methodType, $accountIdentifier);
        if (! $idCheck['valid']) {
            return [
                'ok' => false,
                'errorCode' => 'INVALID_ACCOUNT_FORMAT',
                'reasonCode' => $idCheck['reasonCode'],
                'status' => 422,
            ];
        }

        try {
            return ActorContext::runAs($userId, function (ConnectionInterface $conn) use (
                $userId,
                $methodId,
                $methodType,
                $providerName,
                $beneficiaryName,
                $accountIdentifier,
                $accountLabel,
                $currencyCode,
                $instructions,
                $isActive,
                $sortOrder,
            ): array {
                $provider = $conn->table('provider_profiles')
                    ->where('user_id', $userId)
                    ->first(['id']);

                if ($provider === null) {
                    return ['ok' => false, 'errorCode' => 'PROVIDER_REQUIRED', 'status' => 403];
                }

                $now = now()->utc()->toISOString();

                if ($methodId !== null) {
                    $existing = $conn->table('provider_payment_methods')
                        ->where('id', $methodId)
                        ->where('provider_id', $provider->id)
                        ->first(['id']);

                    if ($existing === null) {
                        return ['ok' => false, 'errorCode' => 'NOT_FOUND', 'status' => 404];
                    }

                    $conn->table('provider_payment_methods')
                        ->where('id', $methodId)
                        ->where('provider_id', $provider->id)
                        ->update([
                            'method_type' => $methodType,
                            'provider_name' => $providerName,
                            'beneficiary_name' => $beneficiaryName,
                            'account_identifier' => $accountIdentifier,
                            'account_label' => $accountLabel,
                            'currency_code' => $currencyCode,
                            'instructions' => $instructions,
                            'is_active' => $isActive,
                            'sort_order' => $sortOrder,
                            'updated_at' => $now,
                        ]);

                    $saved = $conn->table('provider_payment_methods')
                        ->where('id', $methodId)
                        ->where('provider_id', $provider->id)
                        ->first();

                    return $saved !== null
                        ? ['ok' => true, 'method' => $this->formatMethod($saved)]
                        : ['ok' => false, 'errorCode' => 'UPDATE_FAILED', 'status' => 500];
                }

                $count = (int) $conn->table('provider_payment_methods')
                    ->where('provider_id', $provider->id)
                    ->count();

                if ($count >= PaymentMethodValidator::MAX_METHODS_PER_PROVIDER) {
                    return ['ok' => false, 'errorCode' => 'LIMIT_EXCEEDED', 'status' => 422];
                }

                $inserted = $conn->selectOne(
                    <<<'SQL'
                    INSERT INTO public.provider_payment_methods (
                        provider_id,
                        method_type,
                        provider_name,
                        beneficiary_name,
                        account_identifier,
                        account_label,
                        currency_code,
                        instructions,
                        is_active,
                        sort_order
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    RETURNING id, provider_id, method_type, provider_name, beneficiary_name, account_identifier, account_label, currency_code, instructions, is_active, sort_order, created_at, updated_at
                    SQL,
                    [
                        $provider->id,
                        $methodType,
                        $providerName,
                        $beneficiaryName,
                        $accountIdentifier,
                        $accountLabel,
                        $currencyCode,
                        $instructions,
                        $isActive,
                        $sortOrder,
                    ],
                );

                return $inserted !== null
                    ? ['ok' => true, 'method' => $this->formatMethod($inserted)]
                    : ['ok' => false, 'errorCode' => 'CREATE_FAILED', 'status' => 500];
            });
        } catch (QueryException $e) {
            if (str_contains($e->getMessage(), 'INVALID_PAYMENT_ACCOUNT_FORMAT')) {
                return ['ok' => false, 'errorCode' => 'INVALID_ACCOUNT_FORMAT', 'status' => 422];
            }

            throw $e;
        }
    }

    /**
     * @return array{ok: bool, method?: array<string, mixed>, errorCode?: string, status?: int}
     */
    public function toggleActive(string $userId, string $methodId, bool $isActive): array
    {
        $normalizedId = strtolower(trim($methodId));
        if (preg_match(self::UUID_REGEX, $normalizedId) !== 1) {
            return ['ok' => false, 'errorCode' => 'VALIDATION_ERROR', 'status' => 422];
        }

        return ActorContext::runAs($userId, function (ConnectionInterface $conn) use ($userId, $normalizedId, $isActive): array {
            $provider = $conn->table('provider_profiles')
                ->where('user_id', $userId)
                ->first(['id']);

            if ($provider === null) {
                return ['ok' => false, 'errorCode' => 'PROVIDER_REQUIRED', 'status' => 403];
            }

            $updated = $conn->table('provider_payment_methods')
                ->where('id', $normalizedId)
                ->where('provider_id', $provider->id)
                ->update([
                    'is_active' => $isActive,
                    'updated_at' => now()->utc()->toISOString(),
                ]);

            if ($updated === 0) {
                return ['ok' => false, 'errorCode' => 'NOT_FOUND', 'status' => 404];
            }

            $row = $conn->table('provider_payment_methods')
                ->where('id', $normalizedId)
                ->where('provider_id', $provider->id)
                ->first();

            return $row !== null
                ? ['ok' => true, 'method' => $this->formatMethod($row)]
                : ['ok' => false, 'errorCode' => 'NOT_FOUND', 'status' => 404];
        });
    }

    /**
     * @return array{ok: bool, id?: string, errorCode?: string, status?: int}
     */
    public function delete(string $userId, string $methodId): array
    {
        $normalizedId = strtolower(trim($methodId));
        if (preg_match(self::UUID_REGEX, $normalizedId) !== 1) {
            return ['ok' => false, 'errorCode' => 'VALIDATION_ERROR', 'status' => 422];
        }

        return ActorContext::runAs($userId, function (ConnectionInterface $conn) use ($userId, $normalizedId): array {
            $provider = $conn->table('provider_profiles')
                ->where('user_id', $userId)
                ->first(['id']);

            if ($provider === null) {
                return ['ok' => false, 'errorCode' => 'PROVIDER_REQUIRED', 'status' => 403];
            }

            $deleted = $conn->table('provider_payment_methods')
                ->where('id', $normalizedId)
                ->where('provider_id', $provider->id)
                ->delete();

            if ($deleted === 0) {
                return ['ok' => false, 'errorCode' => 'NOT_FOUND', 'status' => 404];
            }

            return ['ok' => true, 'id' => $normalizedId];
        });
    }

    /**
     * @return array<string, mixed>
     */
    public function formatMethod(object $row): array
    {
        return [
            'id' => (string) $row->id,
            'providerId' => (string) $row->provider_id,
            'methodType' => (string) $row->method_type,
            'providerName' => (string) $row->provider_name,
            'beneficiaryName' => (string) $row->beneficiary_name,
            'accountIdentifier' => (string) $row->account_identifier,
            'accountLabel' => $row->account_label !== null ? (string) $row->account_label : null,
            'currencyCode' => (string) $row->currency_code,
            'instructions' => $row->instructions !== null ? (string) $row->instructions : null,
            'isActive' => (bool) $row->is_active,
            'sortOrder' => (int) ($row->sort_order ?? 0),
            'createdAt' => (string) $row->created_at,
            'updatedAt' => (string) $row->updated_at,
        ];
    }
}
