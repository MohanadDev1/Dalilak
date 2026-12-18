<?php

namespace App\Support;

/**
 * Payment-method-specific account / transfer identifier validator.
 *
 * Mirrors `public.is_valid_provider_payment_method_identifier(text, text)` in
 * Migration `055` and `src/features/payments/lib/payment-method-validation.ts` 1:1.
 */
final class PaymentMethodValidator
{
    public const METHOD_TYPES = ['kuraimi', 'yemeni_bank', 'exchange_company', 'local_network'];

    public const CURRENCIES = ['YER', 'SAR', 'USD'];

    public const MAX_METHODS_PER_PROVIDER = 12;

    private const YEMENI_MOBILE_REGEX = '/^(?:(?:\+|00)?967)?7[01378]\d{7}$/';

    private const IBAN_REGEX = '/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/';

    /**
     * @return array{valid: bool, reasonCode: ?string}
     */
    public static function validateIdentifier(?string $methodType, ?string $identifier): array
    {
        $type = strtolower(trim((string) $methodType));
        $raw = trim((string) $identifier);

        if (! in_array($type, self::METHOD_TYPES, true)) {
            return ['valid' => false, 'reasonCode' => 'unsupported_method_type'];
        }

        $len = mb_strlen($raw, 'UTF-8');
        if ($len < 4 || $len > 120) {
            return ['valid' => false, 'reasonCode' => 'too_short_or_long'];
        }

        if (preg_match('/[\r\n\t]/', $raw) === 1) {
            return ['valid' => false, 'reasonCode' => 'control_characters'];
        }

        $compact = preg_replace('/[\s\-_\/.()]+/', '', $raw) ?? '';
        if (mb_strlen($compact, 'UTF-8') < 4) {
            return ['valid' => false, 'reasonCode' => 'too_short_or_long'];
        }

        // Reject repeated single-character placeholders like "000000" or "aaaaaa"
        if (preg_match('/^(.)\1{3,}$/u', $compact) === 1) {
            return ['valid' => false, 'reasonCode' => 'placeholder_sequence'];
        }

        $digits = preg_replace('/[^0-9]+/', '', $raw) ?? '';
        $digitsLen = strlen($digits);

        if ($type === 'kuraimi') {
            if (preg_match('/^[0-9][0-9\s-]{5,24}$/', $raw) === 1 && $digitsLen >= 6 && $digitsLen <= 20) {
                return ['valid' => true, 'reasonCode' => null];
            }
            if (preg_match(self::YEMENI_MOBILE_REGEX, $compact) === 1) {
                return ['valid' => true, 'reasonCode' => null];
            }
            if (preg_match('/^[A-Za-z0-9][A-Za-z0-9\s\-_]{4,35}$/', $raw) === 1 && $digitsLen >= 5 && $digitsLen <= 20) {
                return ['valid' => true, 'reasonCode' => null];
            }

            return ['valid' => false, 'reasonCode' => 'invalid_kuraimi_format'];
        }

        if ($type === 'yemeni_bank') {
            if (preg_match('/^[0-9][0-9\s-]{5,34}$/', $raw) === 1 && $digitsLen >= 6 && $digitsLen <= 28) {
                return ['valid' => true, 'reasonCode' => null];
            }
            if (preg_match(self::IBAN_REGEX, strtoupper($compact)) === 1) {
                return ['valid' => true, 'reasonCode' => null];
            }

            return ['valid' => false, 'reasonCode' => 'invalid_yemeni_bank_format'];
        }

        if ($type === 'local_network') {
            if (preg_match(self::YEMENI_MOBILE_REGEX, $compact) === 1) {
                return ['valid' => true, 'reasonCode' => null];
            }
            if (preg_match('/^[0-9][0-9\s-]{4,24}$/', $raw) === 1 && $digitsLen >= 5 && $digitsLen <= 20) {
                return ['valid' => true, 'reasonCode' => null];
            }
            if (
                preg_match('/^[A-Za-z0-9][A-Za-z0-9\s\-_.@]{3,39}$/', $raw) === 1
                && strlen($compact) >= 4
                && strlen($compact) <= 32
            ) {
                return ['valid' => true, 'reasonCode' => null];
            }

            return ['valid' => false, 'reasonCode' => 'invalid_local_network_format'];
        }

        // exchange_company: phone, exchange account number, or meaningful branch/desk remittance details
        if (preg_match('/^\+?[0-9]{7,15}$/', $compact) === 1) {
            return ['valid' => true, 'reasonCode' => null];
        }
        if (preg_match('/^[0-9][0-9\s-]{4,28}$/', $raw) === 1 && $digitsLen >= 5 && $digitsLen <= 24) {
            return ['valid' => true, 'reasonCode' => null];
        }
        $meaningful = preg_replace('/[^0-9A-Za-z\x{0600}-\x{06FF}]+/u', '', $raw) ?? '';
        if (mb_strlen($meaningful, 'UTF-8') >= 4) {
            return ['valid' => true, 'reasonCode' => null];
        }

        return ['valid' => false, 'reasonCode' => 'invalid_exchange_company_format'];
    }

    /**
     * @param  array<string, mixed>|object  $method
     */
    public static function isValidActiveMethod(array|object $method): bool
    {
        $row = (array) $method;
        $isActive = array_key_exists('isActive', $row) ? (bool) $row['isActive'] : (bool) ($row['is_active'] ?? false);
        if (! $isActive) {
            return false;
        }

        $providerName = trim((string) ($row['providerName'] ?? $row['provider_name'] ?? ''));
        $beneficiaryName = trim((string) ($row['beneficiaryName'] ?? $row['beneficiary_name'] ?? ''));
        if (mb_strlen($providerName, 'UTF-8') < 2 || mb_strlen($beneficiaryName, 'UTF-8') < 2) {
            return false;
        }

        $methodType = (string) ($row['methodType'] ?? $row['method_type'] ?? '');
        $identifier = (string) ($row['accountIdentifier'] ?? $row['account_identifier'] ?? '');

        return self::validateIdentifier($methodType, $identifier)['valid'];
    }

    /**
     * @param  iterable<array<string, mixed>|object>  $methods
     */
    public static function countValidActiveMethods(iterable $methods): int
    {
        $count = 0;
        foreach ($methods as $method) {
            if (self::isValidActiveMethod($method)) {
                $count++;
            }
        }

        return $count;
    }

    public static function isPaidRemoteCapableService(?string $deliveryType, float|int|string|null $priceAmount): bool
    {
        $normalized = strtolower(trim((string) ($deliveryType ?? 'in_person')));
        if ($normalized !== 'remote' && $normalized !== 'both') {
            return false;
        }
        if ($priceAmount === null || $priceAmount === '') {
            return true;
        }

        return (float) $priceAmount > 0.0;
    }
}
