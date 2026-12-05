import type { RequestDeliveriesData } from "@/types/delivery";
import type {
  OverallRequestPaymentStatus,
  RequestPaymentCoordinationData,
  RequestPaymentGateSnapshot,
} from "@/types/payment";
import {
  normalizeRequestStatus,
  type RequestActorRole,
  type RequestStatus,
} from "@/types/request-status";

export type OrderStepId =
  | "request"
  | "agreement"
  | "payment"
  | "execution"
  | "delivery"
  | "receipt";

export type OrderStepVisualStatus =
  | "completed"
  | "current"
  | "upcoming"
  | "closed";

export interface OrderStepDefinition {
  id: OrderStepId;
  index: number;
  status: OrderStepVisualStatus;
  /** Whether the user can click to inspect this stage right now. */
  selectable: boolean;
  /** Whether this stage already has persisted data or activity worth reviewing. */
  hasActivity: boolean;
}

export const ORDER_STEP_IDS: readonly OrderStepId[] = [
  "request",
  "agreement",
  "payment",
  "execution",
  "delivery",
  "receipt",
] as const;

export const ORDER_STEP_SET: ReadonlySet<string> = new Set(ORDER_STEP_IDS);

export function parseOrderStepParam(
  raw: string | string[] | null | undefined,
): OrderStepId | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) return null;
  const normalized = value.trim().toLowerCase();
  return ORDER_STEP_SET.has(normalized) ? (normalized as OrderStepId) : null;
}

export interface ResolveOrderStepsInput {
  rawStatus: RequestStatus | string;
  viewerRole?: RequestActorRole | null;
  paymentCoordination?: RequestPaymentCoordinationData | null;
  paymentGate?: RequestPaymentGateSnapshot | null;
  overallPaymentStatus?: OverallRequestPaymentStatus | null;
  deliveriesData?: RequestDeliveriesData | null;
}

export interface ResolvedOrderStepsResult {
  normalizedStatus: RequestStatus;
  /** The single primary actionable stage for this order right now. */
  currentStepId: OrderStepId;
  /** Zero-based index of `currentStepId` within `ORDER_STEP_IDS`. */
  currentStepIndex: number;
  /** Whether the request ended early (`rejected` or `cancelled`). */
  isClosedEarly: boolean;
  steps: OrderStepDefinition[];
}

/**
 * Resolves the authoritative 6-stage order progression strictly from the
 * existing request lifecycle, financial agreement, payment gate, and delivery
 * state — without introducing any new backend state or altering business rules.
 */
export function resolveOrderSteps({
  rawStatus,
  viewerRole = null,
  paymentCoordination,
  paymentGate: explicitGate,
  overallPaymentStatus,
  deliveriesData,
}: ResolveOrderStepsInput): ResolvedOrderStepsResult {
  const status = normalizeRequestStatus(rawStatus);
  const gate = explicitGate ?? paymentCoordination?.paymentGate ?? null;
  const terms = paymentCoordination?.terms ?? null;

  const agreementStatus =
    gate?.agreementStatus ?? terms?.agreementStatus ?? "not_set";
  const agreementApproved = agreementStatus === "approved";
  const agreementIsFree = Boolean(
    gate?.agreementIsFree ?? terms?.agreementIsFree,
  );
  const paymentTiming =
    gate?.paymentTiming ?? terms?.paymentTiming ?? "agreed_with_provider";

  const receiptsCount = paymentCoordination?.receipts.length ?? 0;
  const pendingReceiptsCount = paymentCoordination?.pendingReceiptsCount ?? 0;
  const effectivePaymentStatus =
    overallPaymentStatus ??
    paymentCoordination?.overallPaymentStatus ??
    "not_uploaded";
  const hasPendingReceiptReview =
    pendingReceiptsCount > 0 || effectivePaymentStatus === "pending_review";
  const hasConfirmedPayment =
    (gate?.confirmedAmount ?? 0) > 0 ||
    effectivePaymentStatus === "confirmed";
  const hasOutstandingObligation =
    !agreementIsFree &&
    (gate?.remainingAmount === null ||
      gate?.remainingAmount === undefined ||
      gate.remainingAmount > 0);
  const canStartExecution = Boolean(gate?.canStartExecution);
  const canCompleteOrder = Boolean(gate?.canCompleteOrder);

  const deliveriesCount = deliveriesData?.deliveries.length ?? 0;

  const isClosedEarly = status === "rejected" || status === "cancelled";

  // 1. Determine the current actionable stage according to actual transaction state & viewer role
  let currentStepId: OrderStepId;
  if (status === "pending" || isClosedEarly) {
    currentStepId = "request";
  } else if (status === "completed") {
    currentStepId = "receipt";
  } else if (viewerRole === "provider" && hasPendingReceiptReview) {
    // Provider has an unreviewed transfer receipt awaiting confirmation/rejection
    currentStepId = "payment";
  } else if (
    viewerRole === "customer" &&
    (status === "accepted" ||
      status === "in_progress" ||
      status === "revision_requested") &&
    agreementApproved &&
    hasOutstandingObligation &&
    effectivePaymentStatus === "rejected"
  ) {
    // Customer's latest transfer receipt was rejected while an obligation remains -> replace receipt
    currentStepId = "payment";
  } else if (status === "accepted") {
    if (!agreementApproved) {
      currentStepId = "agreement";
    } else if (agreementIsFree || canStartExecution) {
      // Free service, upon-completion payment, or upfront payment already confirmed -> ready to start execution
      currentStepId = "execution";
    } else {
      // Upfront full or partial deposit required before starting execution
      currentStepId = "payment";
    }
  } else if (status === "in_progress" || status === "revision_requested") {
    currentStepId = "execution";
  } else {
    // delivered
    currentStepId = "receipt";
  }

  const currentStepIndex = ORDER_STEP_IDS.indexOf(currentStepId);

  // 2. Determine each stage's visual status, activity, and selectability
  const paymentSatisfied =
    agreementIsFree ||
    canCompleteOrder ||
    (status === "accepted" &&
      agreementApproved &&
      paymentTiming !== "upon_completion" &&
      canStartExecution) ||
    status === "completed";

  const hasAgreementData =
    agreementStatus !== "not_set" || (terms?.agreementVersion ?? 0) > 0;
  const hasPaymentData =
    receiptsCount > 0 ||
    hasConfirmedPayment ||
    agreementIsFree ||
    (agreementApproved && paymentTiming !== "upon_completion");
  const hasExecutionData =
    status === "in_progress" ||
    status === "revision_requested" ||
    status === "delivered" ||
    status === "completed";
  const hasDeliveryData = deliveriesCount > 0;
  const hasReceiptData = status === "delivered" || status === "completed";

  const steps: OrderStepDefinition[] = ORDER_STEP_IDS.map((id, index) => {
    if (isClosedEarly) {
      const hasActivity =
        id === "request" ||
        (id === "agreement" && hasAgreementData) ||
        (id === "payment" && hasPaymentData) ||
        (id === "delivery" && hasDeliveryData);

      return {
        id,
        index,
        status: id === "request" ? "closed" : hasActivity ? "completed" : "upcoming",
        selectable: id === "request" || hasActivity,
        hasActivity,
      };
    }

    if (status === "completed") {
      return {
        id,
        index,
        status: "completed",
        selectable: true,
        hasActivity: true,
      };
    }

    let stepStatus: OrderStepVisualStatus;
    if (id === currentStepId) {
      stepStatus = "current";
    } else if (id === "request") {
      stepStatus = status === "pending" ? "current" : "completed";
    } else if (id === "agreement") {
      stepStatus = agreementApproved ? "completed" : "upcoming";
    } else if (id === "payment") {
      if (paymentSatisfied) {
        stepStatus = "completed";
      } else if (index < currentStepIndex) {
        // e.g. upon_completion while in execution: accessible, not yet settled
        stepStatus = "upcoming";
      } else {
        stepStatus = "upcoming";
      }
    } else if (id === "execution") {
      if (status === "delivered") {
        stepStatus = "completed";
      } else {
        stepStatus = "upcoming";
      }
    } else if (id === "delivery") {
      if (status === "delivered") {
        stepStatus = "completed";
      } else {
        stepStatus = "upcoming";
      }
    } else {
      // receipt
      stepStatus = "upcoming";
    }

    // Selectability: users can always review previous/current stages, plus:
    // - Once accepted, agreement & payment are always accessible (e.g. to check/pay remaining balance)
    // - Once in_progress / revision_requested, delivery is accessible (to submit or inspect versions)
    // - Once delivered, all 6 steps are accessible
    let selectable = index <= currentStepIndex;
    if (status === "accepted") {
      selectable =
        id === "request" ||
        id === "agreement" ||
        id === "payment" ||
        id === "execution";
    } else if (status === "in_progress" || status === "revision_requested") {
      selectable = id !== "receipt" || hasDeliveryData;
    } else if (status === "delivered") {
      selectable = true;
    }

    const hasActivity =
      id === "request" ||
      (id === "agreement" && hasAgreementData) ||
      (id === "payment" && hasPaymentData) ||
      (id === "execution" && hasExecutionData) ||
      (id === "delivery" && hasDeliveryData) ||
      (id === "receipt" && hasReceiptData);

    return {
      id,
      index,
      status: stepStatus,
      selectable,
      hasActivity,
    };
  });

  return {
    normalizedStatus: status,
    currentStepId,
    currentStepIndex,
    isClosedEarly,
    steps,
  };
}
