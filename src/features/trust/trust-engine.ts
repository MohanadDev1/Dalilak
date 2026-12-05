import type {
  TrustCapability,
  TrustEnforcementThresholds,
  TrustRestrictionType,
  TrustStandingTier,
} from "@/types/trust";
import {
  DEFAULT_TRUST_MIN_SAMPLE_SIZE,
  DEFAULT_TRUST_THRESHOLDS,
} from "./constants";

export interface TransactionSuccessCandidate {
  id: string;
  providerId: string;
  providerUserId: string;
  customerId: string;
  serviceId: string;
  status: string;
  hasActiveDispute: boolean;
  providerAttributableFailure: boolean;
  excludeFromTrustMetrics: boolean;
  finalizedAtIso: string | null;
}

export interface ComputedTransactionSuccessMetric {
  successfulCount: number;
  providerFailureCount: number;
  eligibleFinalizedCount: number;
  successRatePercent: number | null;
  minSampleSize: number;
  hasSufficientSample: boolean;
  calculationPeriod: string;
}

/**
 * Pure authoritative transaction success metric calculator (WP06).
 *
 * Rules:
 * - Includes ONLY legitimately completed transactions AND finalized cancellations
 *   explicitly attributable to the provider under documented findings.
 * - Excludes pending, active, unresolved disputes, pre-acceptance rejections,
 *   neutral/customer cancellations, self-orders, flagged manipulation, and
 *   same-day duplicate customer+service completions.
 * - Below `minSampleSize` (default 10), `successRatePercent` is ALWAYS `null`
 *   so new accounts never display a misleading 100% rate.
 */
export function computeProviderTransactionSuccessMetric(params: {
  transactions: readonly TransactionSuccessCandidate[];
  minSampleSize?: number;
  windowDays?: number | null;
  nowMs?: number;
}): ComputedTransactionSuccessMetric {
  const minSampleSize = Math.max(
    3,
    Math.min(100, Math.trunc(params.minSampleSize ?? DEFAULT_TRUST_MIN_SAMPLE_SIZE)),
  );
  const nowMs = params.nowMs ?? Date.now();
  const cutoffMs =
    params.windowDays && params.windowDays > 0
      ? nowMs - params.windowDays * 86_400_000
      : null;

  let successfulCount = 0;
  let providerFailureCount = 0;
  const seenSameDayPairs = new Set<string>();

  for (const tx of params.transactions) {
    if (tx.excludeFromTrustMetrics) continue;
    if (tx.hasActiveDispute) continue;
    // Block self-orders
    if (tx.customerId === tx.providerUserId) continue;

    if (cutoffMs !== null && tx.finalizedAtIso) {
      const txMs = Date.parse(tx.finalizedAtIso);
      if (Number.isFinite(txMs) && txMs < cutoffMs) continue;
    }

    if (tx.status === "completed") {
      // Anti-manipulation: de-duplicate same-day repeat completions for exact same customer+service
      const utcDay = tx.finalizedAtIso
        ? tx.finalizedAtIso.slice(0, 10)
        : "unknown";
      const pairKey = `${tx.providerId}:${tx.customerId}:${tx.serviceId}:${utcDay}`;
      if (seenSameDayPairs.has(pairKey)) continue;
      seenSameDayPairs.add(pairKey);
      successfulCount += 1;
    } else if (tx.status === "cancelled" && tx.providerAttributableFailure) {
      providerFailureCount += 1;
    }
    // Note: pending, accepted, in_progress, delivered, revision_requested,
    // rejected (ordinary pre-acceptance decline), and neutral/customer cancellations
    // are intentionally excluded!
  }

  const eligibleFinalizedCount = successfulCount + providerFailureCount;
  const hasSufficientSample = eligibleFinalizedCount >= minSampleSize;
  const successRatePercent = hasSufficientSample
    ? Math.round((successfulCount / eligibleFinalizedCount) * 1000) / 10
    : null;

  return {
    successfulCount,
    providerFailureCount,
    eligibleFinalizedCount,
    successRatePercent,
    minSampleSize,
    hasSufficientSample,
    calculationPeriod:
      params.windowDays && params.windowDays > 0
        ? `rolling_${params.windowDays}d`
        : "all_time",
  };
}

export interface LedgerPointCalculationRow {
  id?: string;
  reversesEntryId?: string | null;
  entryKind: "violation" | "reversal";
  approvalStatus: "approved" | "pending_approval" | "rejected";
  appealStatus: "none" | "pending" | "upheld" | "overturned";
  points: number;
  expiresAtIso: string | null;
}

/**
 * Pure append-only ledger active points calculator.
 * Prevents double-deduction on overturned/reversed entries and prevents expired
 * reversals from creating permanent negative-point credits.
 */
export function calculateActiveViolationPoints(
  entries: readonly LedgerPointCalculationRow[],
  nowMs: number = Date.now(),
): number {
  const reversedOriginIds = new Set<string>();
  for (const e of entries) {
    if (
      e.entryKind === "reversal" &&
      e.approvalStatus === "approved" &&
      e.reversesEntryId
    ) {
      reversedOriginIds.add(e.reversesEntryId);
    }
  }

  let total = 0;
  for (const e of entries) {
    if (e.approvalStatus !== "approved") continue;
    if (e.appealStatus === "overturned") continue;
    if (e.expiresAtIso) {
      const expMs = Date.parse(e.expiresAtIso);
      if (Number.isFinite(expMs) && expMs <= nowMs) continue;
    }

    if (e.entryKind === "violation") {
      if (e.id && reversedOriginIds.has(e.id)) continue;
      total += e.points;
    } else if (e.entryKind === "reversal") {
      // Linked reversals already exclude their target violation via `reversedOriginIds`
      // so they never double-deduct or create permanent negative credits after expiry.
      if (e.reversesEntryId) continue;
      total += e.points;
    }
  }
  return Math.max(0, total);
}

/**
 * Maps active proven misconduct points to the progressive enforcement tier
 * using configurable policy thresholds.
 */
export function resolveProgressiveEnforcementTier(
  activePoints: number,
  thresholds: TrustEnforcementThresholds = DEFAULT_TRUST_THRESHOLDS,
): TrustStandingTier {
  const pts = Math.max(0, Math.trunc(activePoints));
  if (pts <= thresholds.normalMax) return "normal";
  if (pts <= thresholds.warningMax) return "formal_warning";
  if (pts <= thresholds.targetedRestrictionMax) return "targeted_restriction";
  if (pts <= thresholds.transactionRestrictionMax) {
    return "transaction_restriction";
  }
  if (pts <= thresholds.temporarySuspensionMax) return "temporary_suspension";
  return "elevated_review";
}

const CAPABILITY_BLOCKING_RESTRICTIONS: Record<
  TrustCapability,
  readonly TrustRestrictionType[]
> = {
  create_service_request: [
    "restrict_new_requests",
    "restrict_new_transactions",
    "temporary_suspension",
    "elevated_review_hold",
  ],
  accept_order: [
    "restrict_accept_orders",
    "restrict_new_transactions",
    "temporary_suspension",
    "elevated_review_hold",
  ],
  create_service: [
    "restrict_create_services",
    "temporary_suspension",
    "elevated_review_hold",
  ],
  publish_service: [
    "restrict_publish_services",
    "temporary_suspension",
    "elevated_review_hold",
  ],
  initiate_transaction: [
    "restrict_new_transactions",
    "restrict_new_requests",
    "restrict_accept_orders",
    "temporary_suspension",
    "elevated_review_hold",
  ],
  send_message: ["restrict_messaging", "temporary_suspension"],
};

export interface ActiveRestrictionRecord {
  id: string;
  restrictionType: TrustRestrictionType;
  source: "progressive_engine" | "manual_admin";
  isActive: boolean;
  startsAtIso: string;
  expiresAtIso: string | null;
}

/**
 * Pure centralized capability authorization evaluator (mirrors SQL
 * `evaluate_user_trust_capability`).
 *
 * Notice:
 * - Restrictions are user-scoped (switching customer/provider mode cannot evade!).
 * - Expired temporary restrictions are ignored; manual security suspensions remain enforced.
 * - Never blocks existing order inspection, ongoing obligations, disputes, or appeals.
 */
export function evaluateCapabilityAgainstRestrictions(params: {
  capability: TrustCapability;
  restrictions: readonly ActiveRestrictionRecord[];
  nowMs?: number;
}): { allowed: boolean; blockedBy?: TrustRestrictionType } {
  const nowMs = params.nowMs ?? Date.now();
  const blockers = CAPABILITY_BLOCKING_RESTRICTIONS[params.capability];

  for (const r of params.restrictions) {
    if (!r.isActive) continue;
    const startMs = Date.parse(r.startsAtIso);
    if (Number.isFinite(startMs) && startMs > nowMs) continue;
    if (r.expiresAtIso) {
      const expMs = Date.parse(r.expiresAtIso);
      if (Number.isFinite(expMs) && expMs <= nowMs) continue;
    }
    if (blockers.includes(r.restrictionType)) {
      return { allowed: false, blockedBy: r.restrictionType };
    }
  }

  return { allowed: true };
}
