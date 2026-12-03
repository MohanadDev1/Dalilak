import type {
  FinancialAgreementStatus,
  PaymentCurrencyCode,
  PaymentGateBlockReason,
  PaymentReceiptStatus,
  PaymentTimingOption,
  RequestPaymentGateSnapshot,
} from "@/types/payment";

/**
 * Exact-Money Payment Gate Engine (WP-01).
 *
 * Uses integer minor-unit arithmetic (1/100th of currency unit, matching
 * PostgreSQL `numeric(12, 2)`) so floating-point precision drift (e.g. `0.1 + 0.2`)
 * can NEVER cause a false payment gate pass or block.
 *
 * Mirrors `public.compute_request_payment_gate(uuid)` 1:1.
 */

const MINOR_UNIT_SCALE = 100;

/**
 * Converts a finite monetary amount (number or decimal string) into exact
 * integer minor units (e.g. `125.50 -> 12550`, `0.1 -> 10`).
 * Returns `null` for non-finite, negative, or invalid inputs.
 */
export function toMinorUnits(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;

  const raw =
    typeof value === "number"
      ? Number.isFinite(value)
        ? value.toFixed(2)
        : ""
      : value.trim();

  if (!raw || !/^\d+(?:\.\d{1,6})?$/.test(raw)) {
    return null;
  }

  const parts = raw.split(".");
  const wholePart = parts[0] ?? "0";
  const fracPart = parts[1] ?? "";
  const whole = Number.parseInt(wholePart, 10);
  if (!Number.isSafeInteger(whole)) {
    return null;
  }

  // Round half-up to 2 decimal places deterministically using integer digits
  const padded = fracPart.padEnd(3, "0");
  let cents = Number.parseInt(padded.slice(0, 2), 10);
  const thirdDigit = Number.parseInt(padded.slice(2, 3), 10);
  if (thirdDigit >= 5) {
    cents += 1;
  }

  const total = whole * MINOR_UNIT_SCALE + cents;
  return Number.isSafeInteger(total) ? total : null;
}

/**
 * Converts exact integer minor units back to a 2-decimal-safe JS number.
 */
export function fromMinorUnits(minorUnits: number): number {
  if (!Number.isFinite(minorUnits)) return 0;
  return Math.round(minorUnits) / MINOR_UNIT_SCALE;
}

export interface PaymentGateReceiptInput {
  requestId: string;
  status: PaymentReceiptStatus;
  transferredAmount: number | string;
  currencyCode: PaymentCurrencyCode;
  agreementVersion?: number | null;
}

export interface EvaluatePaymentGateInput {
  requestId: string;
  agreedAmount: number | string | null;
  agreedCurrency: PaymentCurrencyCode;
  paymentTiming: PaymentTimingOption;
  upfrontRequiredAmount: number | string | null;
  agreementStatus: FinancialAgreementStatus;
  agreementVersion: number;
  agreementIsFree: boolean;
  receipts: readonly PaymentGateReceiptInput[];
}

/**
 * Single authoritative TypeScript calculation for WP-01 payment gates.
 *
 * Mandatory Exclusions:
 * - Receipts belonging to any other `requestId`
 * - Receipts in `pending_review` or `rejected` status
 * - Receipts whose `currencyCode` does not match `agreedCurrency`
 * - Receipts tied to a different `agreementVersion` (when version is present)
 * - Missing / `null` / non-positive `agreedAmount` is NEVER treated as free!
 */
export function evaluateRequestPaymentGate(
  input: EvaluatePaymentGateInput,
): RequestPaymentGateSnapshot {
  let confirmedMinor = 0;
  let pendingMinor = 0;
  let mismatchedCurrencyConfirmedCount = 0;
  let hasAnyConfirmedReceipt = false;

  for (const r of input.receipts) {
    if (r.requestId !== input.requestId) {
      continue;
    }

    if (r.status === "confirmed") {
      hasAnyConfirmedReceipt = true;

      if (r.currencyCode !== input.agreedCurrency) {
        mismatchedCurrencyConfirmedCount += 1;
        continue;
      }

      if (
        r.agreementVersion !== undefined &&
        r.agreementVersion !== null &&
        r.agreementVersion !== input.agreementVersion
      ) {
        continue;
      }

      const minor = toMinorUnits(r.transferredAmount);
      if (minor !== null && minor > 0) {
        confirmedMinor += minor;
      }
    } else if (r.status === "pending_review") {
      if (r.currencyCode === input.agreedCurrency) {
        const minor = toMinorUnits(r.transferredAmount);
        if (minor !== null && minor > 0) {
          pendingMinor += minor;
        }
      }
    }
  }

  const confirmedAmount = fromMinorUnits(confirmedMinor);
  const pendingReviewAmount = fromMinorUnits(pendingMinor);
  const agreementLocked =
    input.agreementStatus === "approved" || hasAnyConfirmedReceipt;

  // 1. Agreement MUST be approved by customer before any gate can pass
  if (input.agreementStatus !== "approved") {
    const totalMinor = toMinorUnits(input.agreedAmount);
    const upfrontMinor = toMinorUnits(input.upfrontRequiredAmount) ?? 0;
    const reason: PaymentGateBlockReason =
      input.agreementStatus === "proposed"
        ? "agreement_pending_customer_approval"
        : "agreement_not_configured";

    return {
      agreementStatus: input.agreementStatus,
      agreementVersion: input.agreementVersion,
      agreementIsFree: input.agreementIsFree,
      agreementLocked,
      paymentTiming: input.paymentTiming,
      agreedCurrency: input.agreedCurrency,
      totalAgreedAmount: totalMinor !== null ? fromMinorUnits(totalMinor) : null,
      upfrontRequiredAmount: fromMinorUnits(upfrontMinor),
      confirmedAmount,
      pendingReviewAmount,
      remainingAmount:
        totalMinor !== null
          ? fromMinorUnits(Math.max(0, totalMinor - confirmedMinor))
          : null,
      remainingBeforeStart: fromMinorUnits(
        Math.max(0, upfrontMinor - confirmedMinor),
      ),
      mismatchedCurrencyConfirmedCount,
      canStartExecution: false,
      startBlockReason: reason,
      canCompleteOrder: false,
      completeBlockReason: reason,
    };
  }

  // 2. Explicitly approved free service (0 cost ONLY with explicit flag + timing)
  const agreedMinor = toMinorUnits(input.agreedAmount);
  if (
    input.paymentTiming === "free_service" &&
    input.agreementIsFree === true &&
    agreedMinor === 0
  ) {
    return {
      agreementStatus: "approved",
      agreementVersion: input.agreementVersion,
      agreementIsFree: true,
      agreementLocked: true,
      paymentTiming: "free_service",
      agreedCurrency: input.agreedCurrency,
      totalAgreedAmount: 0,
      upfrontRequiredAmount: 0,
      confirmedAmount,
      pendingReviewAmount,
      remainingAmount: 0,
      remainingBeforeStart: 0,
      mismatchedCurrencyConfirmedCount,
      canStartExecution: true,
      startBlockReason: null,
      canCompleteOrder: true,
      completeBlockReason: null,
    };
  }

  // 3. Fail-closed: missing/null/non-positive price is NEVER free
  if (agreedMinor === null || agreedMinor <= 0) {
    return {
      agreementStatus: "approved",
      agreementVersion: input.agreementVersion,
      agreementIsFree: false,
      agreementLocked,
      paymentTiming: input.paymentTiming,
      agreedCurrency: input.agreedCurrency,
      totalAgreedAmount: null,
      upfrontRequiredAmount: 0,
      confirmedAmount,
      pendingReviewAmount,
      remainingAmount: null,
      remainingBeforeStart: null,
      mismatchedCurrencyConfirmedCount,
      canStartExecution: false,
      startBlockReason: "missing_agreed_amount",
      canCompleteOrder: false,
      completeBlockReason: "missing_agreed_amount",
    };
  }

  // 4. Paid approved agreements
  let effectiveUpfrontMinor = 0;
  let invalidDeposit = false;

  if (input.paymentTiming === "upfront_full") {
    effectiveUpfrontMinor = agreedMinor;
  } else if (input.paymentTiming === "partial_deposit") {
    const requestedUpfrontMinor = toMinorUnits(input.upfrontRequiredAmount) ?? 0;
    if (requestedUpfrontMinor <= 0 || requestedUpfrontMinor >= agreedMinor) {
      invalidDeposit = true;
    }
    effectiveUpfrontMinor = requestedUpfrontMinor;
  } else if (input.paymentTiming === "upon_completion") {
    effectiveUpfrontMinor = 0;
  } else {
    const requestedUpfrontMinor = toMinorUnits(input.upfrontRequiredAmount) ?? 0;
    effectiveUpfrontMinor = Math.max(0, Math.min(requestedUpfrontMinor, agreedMinor));
  }

  const remainingMinor = Math.max(0, agreedMinor - confirmedMinor);
  const remainingBeforeStartMinor = Math.max(
    0,
    effectiveUpfrontMinor - confirmedMinor,
  );

  if (invalidDeposit) {
    return {
      agreementStatus: "approved",
      agreementVersion: input.agreementVersion,
      agreementIsFree: false,
      agreementLocked,
      paymentTiming: input.paymentTiming,
      agreedCurrency: input.agreedCurrency,
      totalAgreedAmount: fromMinorUnits(agreedMinor),
      upfrontRequiredAmount: fromMinorUnits(effectiveUpfrontMinor),
      confirmedAmount,
      pendingReviewAmount,
      remainingAmount: fromMinorUnits(remainingMinor),
      remainingBeforeStart: fromMinorUnits(remainingBeforeStartMinor),
      mismatchedCurrencyConfirmedCount,
      canStartExecution: false,
      startBlockReason: "invalid_deposit_configuration",
      canCompleteOrder: false,
      completeBlockReason: "invalid_deposit_configuration",
    };
  }

  const canStartExecution = confirmedMinor >= effectiveUpfrontMinor;
  const startBlockReason: PaymentGateBlockReason | null = canStartExecution
    ? null
    : input.paymentTiming === "partial_deposit"
      ? "deposit_payment_required"
      : "upfront_payment_required";

  const canCompleteOrder = confirmedMinor >= agreedMinor;
  const completeBlockReason: PaymentGateBlockReason | null = canCompleteOrder
    ? null
    : "full_payment_required";

  return {
    agreementStatus: "approved",
    agreementVersion: input.agreementVersion,
    agreementIsFree: false,
    agreementLocked,
    paymentTiming: input.paymentTiming,
    agreedCurrency: input.agreedCurrency,
    totalAgreedAmount: fromMinorUnits(agreedMinor),
    upfrontRequiredAmount: fromMinorUnits(effectiveUpfrontMinor),
    confirmedAmount,
    pendingReviewAmount,
    remainingAmount: fromMinorUnits(remainingMinor),
    remainingBeforeStart: fromMinorUnits(remainingBeforeStartMinor),
    mismatchedCurrencyConfirmedCount,
    canStartExecution,
    startBlockReason,
    canCompleteOrder,
    completeBlockReason,
  };
}

/**
 * Normalizes a local transfer reference for duplicate-fraud comparison.
 */
export function normalizeTransferReference(
  ref: string | null | undefined,
): string | null {
  if (!ref) return null;
  const trimmed = ref.trim().toLowerCase();
  return trimmed.length >= 3 ? trimmed : null;
}

/**
 * Detects whether a candidate transfer reference collides with an existing
 * active (`pending_review`) or `confirmed` receipt for the same provider,
 * channel, and currency. Rejected receipts and omitted references are allowed.
 */
export function hasDuplicateActiveTransferReference(
  existingReceipts: ReadonlyArray<{
    providerId: string;
    transferChannelName: string;
    transferReference: string | null;
    currencyCode: PaymentCurrencyCode;
    status: PaymentReceiptStatus;
  }>,
  candidate: {
    providerId: string;
    transferChannelName: string;
    transferReference: string | null | undefined;
    currencyCode: PaymentCurrencyCode;
  },
): boolean {
  const normalizedRef = normalizeTransferReference(candidate.transferReference);
  if (!normalizedRef) return false;

  const normalizedChannel = candidate.transferChannelName.trim().toLowerCase();
  return existingReceipts.some(
    (r) =>
      (r.status === "pending_review" || r.status === "confirmed") &&
      r.providerId === candidate.providerId &&
      r.currencyCode === candidate.currencyCode &&
      r.transferChannelName.trim().toLowerCase() === normalizedChannel &&
      normalizeTransferReference(r.transferReference) === normalizedRef,
  );
}
