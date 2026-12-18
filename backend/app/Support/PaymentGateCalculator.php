<?php

namespace App\Support;

/**
 * Exact-Money Payment Gate Engine (1:1 parity with `src/features/payments/lib/payment-gates.ts`
 * and `public.compute_request_payment_gate(uuid)`).
 *
 * Uses integer minor-unit arithmetic (1/100th of currency unit matching PostgreSQL `numeric(12, 2)`)
 * so floating-point precision drift can NEVER cause a false payment gate pass or block.
 */
final class PaymentGateCalculator
{
    public const MINOR_UNIT_SCALE = 100;

    public const MAX_AMOUNT_MINOR = 99_999_999_900; // 999,999,999.00

    public const VALID_CURRENCIES = ['YER', 'SAR', 'USD'];

    /**
     * Converts a finite non-negative numeric/decimal string into exact integer minor units.
     * Returns null for invalid, negative, or non-finite values.
     */
    public static function toMinorUnits(int|float|string|null $value): ?int
    {
        if ($value === null) {
            return null;
        }

        if (is_int($value)) {
            if ($value < 0 || $value > 999_999_999) {
                return null;
            }

            return $value * self::MINOR_UNIT_SCALE;
        }

        if (is_float($value)) {
            if (! is_finite($value) || $value < 0) {
                return null;
            }
            $raw = number_format($value, 2, '.', '');
        } else {
            $raw = trim($value);
        }

        if ($raw === '' || preg_match('/^\d+(?:\.\d{1,6})?$/', $raw) !== 1) {
            return null;
        }

        $parts = explode('.', $raw, 2);
        $wholePart = $parts[0];
        $fracPart = $parts[1] ?? '';

        if (strlen($wholePart) > 12) {
            return null;
        }

        $whole = (int) $wholePart;
        $padded = str_pad($fracPart, 3, '0');
        $cents = (int) substr($padded, 0, 2);
        $thirdDigit = (int) substr($padded, 2, 1);

        if ($thirdDigit >= 5) {
            $cents += 1;
        }

        $total = ($whole * self::MINOR_UNIT_SCALE) + $cents;

        return $total >= 0 && $total <= self::MAX_AMOUNT_MINOR ? $total : null;
    }

    /**
     * Converts exact integer minor units back to a 2-decimal-safe float for JSON output.
     */
    public static function fromMinorUnits(int $minorUnits): float
    {
        return round($minorUnits / self::MINOR_UNIT_SCALE, 2);
    }

    /**
     * Formats exact integer minor units as a canonical PostgreSQL numeric(12, 2) string.
     */
    public static function toDecimalString(int $minorUnits): string
    {
        $abs = abs($minorUnits);
        $sign = $minorUnits < 0 ? '-' : '';
        $whole = intdiv($abs, self::MINOR_UNIT_SCALE);
        $cents = $abs % self::MINOR_UNIT_SCALE;

        return sprintf('%s%d.%02d', $sign, $whole, $cents);
    }

    public static function normalizeTransferReference(?string $reference): ?string
    {
        if ($reference === null) {
            return null;
        }
        $trimmed = mb_strtolower(trim($reference), 'UTF-8');

        return mb_strlen($trimmed, 'UTF-8') >= 3 ? $trimmed : null;
    }

    /**
     * Evaluates payment gates in integer minor units (1:1 with `evaluateRequestPaymentGate`).
     *
     * @param  array<int, array{
     *   requestId: string,
     *   status: string,
     *   transferredAmount: int|float|string,
     *   currencyCode: string,
     *   agreementVersion?: int|null
     * }>  $receipts
     * @return array<string, mixed>
     */
    public static function evaluateRequestPaymentGate(
        string $requestId,
        int|float|string|null $agreedAmount,
        string $agreedCurrency,
        string $paymentTiming,
        int|float|string|null $upfrontRequiredAmount,
        string $agreementStatus,
        int $agreementVersion,
        bool $agreementIsFree,
        array $receipts,
    ): array {
        $confirmedMinor = 0;
        $pendingMinor = 0;
        $mismatchedCurrencyConfirmedCount = 0;
        $hasAnyConfirmedReceipt = false;

        foreach ($receipts as $r) {
            if (($r['requestId'] ?? '') !== $requestId) {
                continue;
            }

            $status = (string) ($r['status'] ?? '');
            $currency = (string) ($r['currencyCode'] ?? '');

            if ($status === 'confirmed') {
                $hasAnyConfirmedReceipt = true;

                if ($currency !== $agreedCurrency) {
                    $mismatchedCurrencyConfirmedCount++;

                    continue;
                }

                $receiptVersion = $r['agreementVersion'] ?? null;
                if ($receiptVersion !== null && (int) $receiptVersion !== $agreementVersion) {
                    continue;
                }

                $minor = self::toMinorUnits($r['transferredAmount'] ?? null);
                if ($minor !== null && $minor > 0) {
                    $confirmedMinor += $minor;
                }
            } elseif ($status === 'pending_review') {
                if ($currency === $agreedCurrency) {
                    $minor = self::toMinorUnits($r['transferredAmount'] ?? null);
                    if ($minor !== null && $minor > 0) {
                        $pendingMinor += $minor;
                    }
                }
            }
        }

        $confirmedAmount = self::fromMinorUnits($confirmedMinor);
        $pendingReviewAmount = self::fromMinorUnits($pendingMinor);
        $agreementLocked = $agreementStatus === 'approved' || $hasAnyConfirmedReceipt;

        // 1. Agreement MUST be approved by customer before any gate can pass
        if ($agreementStatus !== 'approved') {
            $totalMinor = self::toMinorUnits($agreedAmount);
            $upfrontMinor = self::toMinorUnits($upfrontRequiredAmount) ?? 0;
            $reason = $agreementStatus === 'proposed'
                ? 'agreement_pending_customer_approval'
                : 'agreement_not_configured';

            return [
                'agreementStatus' => $agreementStatus,
                'agreementVersion' => $agreementVersion,
                'agreementIsFree' => $agreementIsFree,
                'agreementLocked' => $agreementLocked,
                'paymentTiming' => $paymentTiming,
                'agreedCurrency' => $agreedCurrency,
                'totalAgreedAmount' => $totalMinor !== null ? self::fromMinorUnits($totalMinor) : null,
                'upfrontRequiredAmount' => self::fromMinorUnits($upfrontMinor),
                'confirmedAmount' => $confirmedAmount,
                'pendingReviewAmount' => $pendingReviewAmount,
                'remainingAmount' => $totalMinor !== null ? self::fromMinorUnits(max(0, $totalMinor - $confirmedMinor)) : null,
                'remainingBeforeStart' => self::fromMinorUnits(max(0, $upfrontMinor - $confirmedMinor)),
                'remainingAmountMinor' => $totalMinor !== null ? max(0, $totalMinor - $confirmedMinor) : null,
                'mismatchedCurrencyConfirmedCount' => $mismatchedCurrencyConfirmedCount,
                'canStartExecution' => false,
                'startBlockReason' => $reason,
                'canCompleteOrder' => false,
                'completeBlockReason' => $reason,
            ];
        }

        // 2. Explicitly approved free service (0 cost ONLY with explicit flag + timing)
        $agreedMinor = self::toMinorUnits($agreedAmount);
        if ($paymentTiming === 'free_service' && $agreementIsFree === true && $agreedMinor === 0) {
            return [
                'agreementStatus' => 'approved',
                'agreementVersion' => $agreementVersion,
                'agreementIsFree' => true,
                'agreementLocked' => true,
                'paymentTiming' => 'free_service',
                'agreedCurrency' => $agreedCurrency,
                'totalAgreedAmount' => 0.0,
                'upfrontRequiredAmount' => 0.0,
                'confirmedAmount' => $confirmedAmount,
                'pendingReviewAmount' => $pendingReviewAmount,
                'remainingAmount' => 0.0,
                'remainingBeforeStart' => 0.0,
                'remainingAmountMinor' => 0,
                'mismatchedCurrencyConfirmedCount' => $mismatchedCurrencyConfirmedCount,
                'canStartExecution' => true,
                'startBlockReason' => null,
                'canCompleteOrder' => true,
                'completeBlockReason' => null,
            ];
        }

        // 3. Fail-closed: missing/null/non-positive price is NEVER free
        if ($agreedMinor === null || $agreedMinor <= 0) {
            return [
                'agreementStatus' => 'approved',
                'agreementVersion' => $agreementVersion,
                'agreementIsFree' => false,
                'agreementLocked' => $agreementLocked,
                'paymentTiming' => $paymentTiming,
                'agreedCurrency' => $agreedCurrency,
                'totalAgreedAmount' => null,
                'upfrontRequiredAmount' => 0.0,
                'confirmedAmount' => $confirmedAmount,
                'pendingReviewAmount' => $pendingReviewAmount,
                'remainingAmount' => null,
                'remainingBeforeStart' => null,
                'remainingAmountMinor' => null,
                'mismatchedCurrencyConfirmedCount' => $mismatchedCurrencyConfirmedCount,
                'canStartExecution' => false,
                'startBlockReason' => 'missing_agreed_amount',
                'canCompleteOrder' => false,
                'completeBlockReason' => 'missing_agreed_amount',
            ];
        }

        // 4. Paid approved agreements
        $effectiveUpfrontMinor = 0;
        $invalidDeposit = false;

        if ($paymentTiming === 'upfront_full') {
            $effectiveUpfrontMinor = $agreedMinor;
        } elseif ($paymentTiming === 'partial_deposit') {
            $requestedUpfrontMinor = self::toMinorUnits($upfrontRequiredAmount) ?? 0;
            if ($requestedUpfrontMinor <= 0 || $requestedUpfrontMinor >= $agreedMinor) {
                $invalidDeposit = true;
            }
            $effectiveUpfrontMinor = $requestedUpfrontMinor;
        } elseif ($paymentTiming === 'upon_completion') {
            $effectiveUpfrontMinor = 0;
        } else {
            $requestedUpfrontMinor = self::toMinorUnits($upfrontRequiredAmount) ?? 0;
            $effectiveUpfrontMinor = max(0, min($requestedUpfrontMinor, $agreedMinor));
        }

        $remainingMinor = max(0, $agreedMinor - $confirmedMinor);
        $remainingBeforeStartMinor = max(0, $effectiveUpfrontMinor - $confirmedMinor);

        if ($invalidDeposit) {
            return [
                'agreementStatus' => 'approved',
                'agreementVersion' => $agreementVersion,
                'agreementIsFree' => false,
                'agreementLocked' => $agreementLocked,
                'paymentTiming' => $paymentTiming,
                'agreedCurrency' => $agreedCurrency,
                'totalAgreedAmount' => self::fromMinorUnits($agreedMinor),
                'upfrontRequiredAmount' => self::fromMinorUnits($effectiveUpfrontMinor),
                'confirmedAmount' => $confirmedAmount,
                'pendingReviewAmount' => $pendingReviewAmount,
                'remainingAmount' => self::fromMinorUnits($remainingMinor),
                'remainingBeforeStart' => self::fromMinorUnits($remainingBeforeStartMinor),
                'remainingAmountMinor' => $remainingMinor,
                'mismatchedCurrencyConfirmedCount' => $mismatchedCurrencyConfirmedCount,
                'canStartExecution' => false,
                'startBlockReason' => 'invalid_deposit_configuration',
                'canCompleteOrder' => false,
                'completeBlockReason' => 'invalid_deposit_configuration',
            ];
        }

        $canStartExecution = $confirmedMinor >= $effectiveUpfrontMinor;
        $startBlockReason = $canStartExecution
            ? null
            : ($paymentTiming === 'partial_deposit' ? 'deposit_payment_required' : 'upfront_payment_required');

        $canCompleteOrder = $confirmedMinor >= $agreedMinor;
        $completeBlockReason = $canCompleteOrder ? null : 'full_payment_required';

        return [
            'agreementStatus' => 'approved',
            'agreementVersion' => $agreementVersion,
            'agreementIsFree' => false,
            'agreementLocked' => $agreementLocked,
            'paymentTiming' => $paymentTiming,
            'agreedCurrency' => $agreedCurrency,
            'totalAgreedAmount' => self::fromMinorUnits($agreedMinor),
            'upfrontRequiredAmount' => self::fromMinorUnits($effectiveUpfrontMinor),
            'confirmedAmount' => $confirmedAmount,
            'pendingReviewAmount' => $pendingReviewAmount,
            'remainingAmount' => self::fromMinorUnits($remainingMinor),
            'remainingBeforeStart' => self::fromMinorUnits($remainingBeforeStartMinor),
            'remainingAmountMinor' => $remainingMinor,
            'mismatchedCurrencyConfirmedCount' => $mismatchedCurrencyConfirmedCount,
            'canStartExecution' => $canStartExecution,
            'startBlockReason' => $startBlockReason,
            'canCompleteOrder' => $canCompleteOrder,
            'completeBlockReason' => $completeBlockReason,
        ];
    }
}
