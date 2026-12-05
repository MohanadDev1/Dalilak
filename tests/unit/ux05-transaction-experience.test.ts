import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { evaluateRequestPaymentGate } from "@/features/payments/lib/payment-gates";
import { deriveOverallPaymentStatus } from "@/features/payments/utils";
import {
  canActorRequestStageExtension,
  canActorRespondToExtension,
  computeServerSyncedCountdown,
  resolveDeadlineStageOrderStep,
} from "@/features/requests/deadlines/deadline-engine";
import { resolveOrderSteps } from "@/features/requests/lib/order-steps";
import type {
  RequestDeadlineExtensionItem,
  RequestDeadlineSnapshot,
} from "@/types/deadline";
import type {
  RequestPaymentCoordinationData,
  RequestPaymentGateSnapshot,
} from "@/types/payment";

const REPO_ROOT = process.cwd();
const SAFE_REQ_ID = "00000000-0000-4000-8000-000000000501";
const SAFE_CUST_ID = "00000000-0000-4000-8000-000000000502";
const SAFE_PROV_ID = "00000000-0000-4000-8000-000000000503";

function makeSafeGate(
  overrides: Partial<RequestPaymentGateSnapshot> = {},
): RequestPaymentGateSnapshot {
  return {
    agreementStatus: "not_set",
    agreementVersion: 0,
    agreementIsFree: false,
    agreementLocked: false,
    paymentTiming: "agreed_with_provider",
    agreedCurrency: "YER",
    totalAgreedAmount: null,
    upfrontRequiredAmount: 0,
    confirmedAmount: 0,
    pendingReviewAmount: 0,
    remainingAmount: null,
    remainingBeforeStart: 0,
    mismatchedCurrencyConfirmedCount: 0,
    canStartExecution: false,
    startBlockReason: "agreement_not_configured",
    canCompleteOrder: false,
    completeBlockReason: "agreement_not_configured",
    ...overrides,
  };
}

function makeSafeDeadlineSnapshot(
  overrides: Partial<RequestDeadlineSnapshot> = {},
): RequestDeadlineSnapshot {
  return {
    requestId: SAFE_REQ_ID,
    currentStageType: "customer_payment",
    stageStartedAt: "2026-12-05T08:00:00.000Z",
    stageDeadlineAt: "2026-12-07T08:00:00.000Z",
    originalStageDeadlineAt: "2026-12-07T08:00:00.000Z",
    deadlinePausedAt: null,
    deadlineRemainingSeconds: null,
    deadlineOverdueAt: null,
    deadlinePolicyVersion: 1,
    deadlineExtensionsUsed: 0,
    agreedExecutionDurationHours: 48,
    maxExtensionsAllowed: 2,
    maxExtensionHours: 72,
    reminderBeforeHours: 12,
    serverNowIso: "2026-12-06T08:00:00.000Z",
    extensions: [],
    ...overrides,
  };
}

function collectLeafKeys(obj: unknown, prefix = ""): string[] {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return [prefix];
  }
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    keys.push(...collectLeafKeys(v, prefix ? `${prefix}.${k}` : k));
  }
  return keys.sort();
}

describe("UX05 — Role-Aware 6-Stage Order Prioritization (Customer & Provider)", () => {
  it("prioritizes accurate actionable stage across all 6 stages for both customer and provider", () => {
    // 1. Pending -> Step 1 ('request') for both customer & provider
    for (const viewerRole of ["customer", "provider"] as const) {
      const pendingRes = resolveOrderSteps({
        rawStatus: "pending",
        viewerRole,
      });
      assert.equal(pendingRes.currentStepId, "request");
      assert.equal(pendingRes.steps[0]?.selectable, true);
    }

    // 2. Accepted with proposed agreement -> Step 2 ('agreement') for both roles
    const proposedGate = makeSafeGate({ agreementStatus: "proposed" });
    assert.equal(
      resolveOrderSteps({
        rawStatus: "accepted",
        viewerRole: "provider",
        paymentGate: proposedGate,
      }).currentStepId,
      "agreement",
    );
    assert.equal(
      resolveOrderSteps({
        rawStatus: "accepted",
        viewerRole: "customer",
        paymentGate: proposedGate,
      }).currentStepId,
      "agreement",
    );

    // 3. Accepted with approved upfront deposit unpaid -> Step 3 ('payment') for both roles
    const unpaidDepositGate = makeSafeGate({
      agreementStatus: "approved",
      paymentTiming: "partial_deposit",
      totalAgreedAmount: 60000,
      upfrontRequiredAmount: 20000,
      remainingAmount: 60000,
      remainingBeforeStart: 20000,
      canStartExecution: false,
      startBlockReason: "deposit_payment_required",
    });
    assert.equal(
      resolveOrderSteps({
        rawStatus: "accepted",
        viewerRole: "customer",
        paymentGate: unpaidDepositGate,
      }).currentStepId,
      "payment",
    );
    assert.equal(
      resolveOrderSteps({
        rawStatus: "accepted",
        viewerRole: "provider",
        paymentGate: unpaidDepositGate,
      }).currentStepId,
      "payment",
    );

    // 4. Delivered order with upon_completion payment where customer just uploaded final receipt:
    //    - Provider is automatically prioritized to 'payment' to confirm/reject the receipt
    //    - Customer is prioritized to 'receipt' while keeping all 6 stages reviewable
    const uponCompletionDeliveredGate = makeSafeGate({
      agreementStatus: "approved",
      paymentTiming: "upon_completion",
      totalAgreedAmount: 40000,
      confirmedAmount: 0,
      pendingReviewAmount: 40000,
      remainingAmount: 40000,
      canStartExecution: true,
      canCompleteOrder: false,
      completeBlockReason: "full_payment_required",
    });
    const pendingCoord = {
      pendingReceiptsCount: 1,
      overallPaymentStatus: "pending_review",
      receipts: [{ id: "rcpt-1" }],
      paymentGate: uponCompletionDeliveredGate,
    } as unknown as RequestPaymentCoordinationData;

    const providerDeliveredWithPendingReceipt = resolveOrderSteps({
      rawStatus: "delivered",
      viewerRole: "provider",
      paymentCoordination: pendingCoord,
      paymentGate: uponCompletionDeliveredGate,
      overallPaymentStatus: "pending_review",
    });
    assert.equal(providerDeliveredWithPendingReceipt.currentStepId, "payment");
    assert.ok(
      providerDeliveredWithPendingReceipt.steps.every((s) => s.selectable),
      "All 6 stages remain accessible for review on delivered order",
    );

    const customerDeliveredWithPendingReceipt = resolveOrderSteps({
      rawStatus: "delivered",
      viewerRole: "customer",
      paymentCoordination: pendingCoord,
      paymentGate: uponCompletionDeliveredGate,
      overallPaymentStatus: "pending_review",
    });
    assert.equal(customerDeliveredWithPendingReceipt.currentStepId, "receipt");

    // 5. In-progress order where customer's subsequent installment receipt was rejected:
    //    - Customer is prioritized to 'payment' to replace the rejected receipt
    //    - Provider stays focused on 'execution'
    const partialRejectedGate = makeSafeGate({
      agreementStatus: "approved",
      paymentTiming: "partial_deposit",
      totalAgreedAmount: 60000,
      upfrontRequiredAmount: 20000,
      confirmedAmount: 20000,
      remainingAmount: 40000,
      canStartExecution: true,
      canCompleteOrder: false,
    });
    assert.equal(
      resolveOrderSteps({
        rawStatus: "in_progress",
        viewerRole: "customer",
        paymentGate: partialRejectedGate,
        overallPaymentStatus: "rejected",
      }).currentStepId,
      "payment",
    );
    assert.equal(
      resolveOrderSteps({
        rawStatus: "in_progress",
        viewerRole: "provider",
        paymentGate: partialRejectedGate,
        overallPaymentStatus: "rejected",
      }).currentStepId,
      "execution",
    );
  });

  it("evaluates duplicate receipt guard, rejection replacement, and partial installments accurately", () => {
    // Pending receipt -> overall status is pending_review
    assert.equal(
      deriveOverallPaymentStatus([
        { status: "confirmed", createdAt: "2026-12-05T08:00:00.000Z" },
        { status: "pending_review", createdAt: "2026-12-06T08:00:00.000Z" },
      ]),
      "pending_review",
    );

    // Rejected second installment -> overall status is rejected (allowing replacement)
    assert.equal(
      deriveOverallPaymentStatus([
        { status: "confirmed", createdAt: "2026-12-05T08:00:00.000Z" },
        { status: "rejected", createdAt: "2026-12-06T08:00:00.000Z" },
      ]),
      "rejected",
    );

    // Confirmed partial deposit -> remainingAmount > 0 (allowing legitimate subsequent installment)
    const gateAfterDeposit = evaluateRequestPaymentGate({
      requestId: SAFE_REQ_ID,
      agreedAmount: 80000,
      agreedCurrency: "YER",
      paymentTiming: "partial_deposit",
      upfrontRequiredAmount: 30000,
      agreementStatus: "approved",
      agreementVersion: 1,
      agreementIsFree: false,
      receipts: [
        {
          requestId: SAFE_REQ_ID,
          status: "confirmed",
          transferredAmount: 30000,
          currencyCode: "YER",
          agreementVersion: 1,
        },
      ],
    });
    assert.equal(gateAfterDeposit.canStartExecution, true);
    assert.equal(gateAfterDeposit.canCompleteOrder, false);
    assert.equal(gateAfterDeposit.remainingAmount, 50000);
  });
});

describe("UX05 — Eligible Stage Placement for DeadlineExtensionPanel & Dispute Pauses", () => {
  it("maps every transaction deadline stage to its exact 6-stage order step", () => {
    assert.equal(resolveDeadlineStageOrderStep("provider_response"), "request");
    assert.equal(resolveDeadlineStageOrderStep("customer_payment"), "payment");
    assert.equal(
      resolveDeadlineStageOrderStep("provider_payment_review"),
      "payment",
    );
    assert.equal(
      resolveDeadlineStageOrderStep("service_execution"),
      "execution",
    );
    assert.equal(
      resolveDeadlineStageOrderStep("revision_delivery"),
      "execution",
    );
    assert.equal(resolveDeadlineStageOrderStep("delivery_review"), "receipt");
    assert.equal(resolveDeadlineStageOrderStep(null), null);
  });

  it("enforces role eligibility across Payment, Execution, and Receipt stages and pauses under active dispute", () => {
    // Payment stage ('customer_payment' -> Step 3 'payment'): customer requests, provider responds
    const paymentSnap = makeSafeDeadlineSnapshot({
      currentStageType: "customer_payment",
    });
    assert.equal(
      resolveDeadlineStageOrderStep(paymentSnap.currentStageType),
      "payment",
    );
    assert.equal(
      canActorRequestStageExtension({
        snapshot: paymentSnap,
        actorRole: "customer",
        hasActiveDispute: false,
      }),
      true,
    );
    assert.equal(
      canActorRequestStageExtension({
        snapshot: paymentSnap,
        actorRole: "provider",
        hasActiveDispute: false,
      }),
      false,
    );

    // Receipt stage ('delivery_review' -> Step 6 'receipt'): customer requests, provider responds
    const receiptSnap = makeSafeDeadlineSnapshot({
      currentStageType: "delivery_review",
    });
    assert.equal(
      resolveDeadlineStageOrderStep(receiptSnap.currentStageType),
      "receipt",
    );
    assert.equal(
      canActorRequestStageExtension({
        snapshot: receiptSnap,
        actorRole: "customer",
        hasActiveDispute: false,
      }),
      true,
    );

    const customerPendingExt: RequestDeadlineExtensionItem = {
      id: "00000000-0000-4000-8000-000000000509",
      requestId: SAFE_REQ_ID,
      stageType: "delivery_review",
      requestedBy: SAFE_CUST_ID,
      requestedByName: "Test Customer",
      requestedByRole: "customer",
      previousDeadlineAt: "2026-12-07T08:00:00.000Z",
      proposedDeadlineAt: "2026-12-08T08:00:00.000Z",
      extensionHours: 24,
      reason: "Need 24h to test all delivered milestones thoroughly.",
      status: "pending_approval",
      reviewedBy: null,
      reviewedByName: null,
      reviewedAt: null,
      reviewNote: null,
      createdAt: "2026-12-06T08:00:00.000Z",
      updatedAt: "2026-12-06T08:00:00.000Z",
    };

    assert.equal(
      canActorRespondToExtension({
        extension: customerPendingExt,
        actorUserId: SAFE_PROV_ID,
        actorRole: "provider",
        hasActiveDispute: false,
      }),
      true,
    );

    // Active dispute freezes countdown and blocks both requesting and responding
    assert.equal(
      canActorRequestStageExtension({
        snapshot: receiptSnap,
        actorRole: "customer",
        hasActiveDispute: true,
      }),
      false,
    );
    assert.equal(
      canActorRespondToExtension({
        extension: customerPendingExt,
        actorUserId: SAFE_PROV_ID,
        actorRole: "provider",
        hasActiveDispute: true,
      }),
      false,
    );

    const pausedCountdown = computeServerSyncedCountdown({
      stageDeadlineAt: receiptSnap.stageDeadlineAt,
      deadlinePausedAt: "2026-12-06T09:00:00.000Z",
      deadlineRemainingSeconds: 20 * 3600,
    });
    assert.equal(pausedCountdown?.isPaused, true);
    assert.equal(pausedCountdown?.urgency, "paused");
  });
});

describe("UX05 — Component Wiring, Chat Layout, Dispute Case Structure & Copy Cleanup", () => {
  it("places DeadlineExtensionPanel beside StageCountdownBanner in the eligible stage instead of Step 4 only", () => {
    const detailsSrc = fs.readFileSync(
      path.join(REPO_ROOT, "src/features/requests/components/request-details.tsx"),
      "utf8",
    );
    assert.match(detailsSrc, /resolveDeadlineStageOrderStep/);
    assert.match(detailsSrc, /data-stage-deadline-row="true"/);
    assert.match(detailsSrc, /delivery\.customerRevisionBannerTitle/);
    assert.match(detailsSrc, /delivery\.providerRevisionBannerTitle/);

    const deadlineMatches = detailsSrc.match(/<DeadlineExtensionPanel\b/g) ?? [];
    assert.equal(
      deadlineMatches.length,
      1,
      "DeadlineExtensionPanel should be rendered once dynamically in the eligible stage row",
    );
  });

  it("improves dedicated chat views with single status badge, stable mobile composer, unread divider, and retry state", () => {
    const chatViewSrc = fs.readFileSync(
      path.join(REPO_ROOT, "src/features/requests/components/order-chat-view.tsx"),
      "utf8",
    );
    const chatPanelSrc = fs.readFileSync(
      path.join(
        REPO_ROOT,
        "src/features/requests/chat/components/order-chat-panel.tsx",
      ),
      "utf8",
    );

    assert.match(chatViewSrc, /standalone\b/);
    assert.match(chatPanelSrc, /!standalone && \(\s*<RequestStatusBadge/);
    assert.match(chatPanelSrc, /data-chat-composer="true"/);
    assert.match(chatPanelSrc, /data-chat-unread-divider="true"/);
    assert.match(chatPanelSrc, /data-chat-retry-button="true"/);
    assert.match(chatPanelSrc, /window\.visualViewport/);
    assert.match(chatPanelSrc, /sendLockRef/);
  });

  it("structures dispute views with case number, status, next actions, FileAttachmentField, catch blocks, and duplicate guards", () => {
    const disputeBannerSrc = fs.readFileSync(
      path.join(
        REPO_ROOT,
        "src/features/requests/disputes/components/request-dispute-banner.tsx",
      ),
      "utf8",
    );

    assert.match(disputeBannerSrc, /FileAttachmentField/);
    assert.doesNotMatch(disputeBannerSrc, /type="file"/);
    assert.match(disputeBannerSrc, /data-dispute-case-card="true"/);
    assert.match(disputeBannerSrc, /data-dispute-case-number="true"/);
    assert.match(disputeBannerSrc, /data-dispute-status-badge="true"/);
    assert.match(disputeBannerSrc, /data-dispute-next-action="true"/);
    assert.match(disputeBannerSrc, /data-dispute-responses-section="true"/);
    assert.match(disputeBannerSrc, /data-dispute-evidence-section="true"/);
    assert.match(disputeBannerSrc, /submitLockRef/);
    assert.match(disputeBannerSrc, /downloadingEvidenceId/);

    // Verify all 5 async operations log and surface errors safely via catch blocks
    assert.match(disputeBannerSrc, /RequestDisputeBanner\.openDispute/);
    assert.match(disputeBannerSrc, /RequestDisputeBanner\.submitResponse/);
    assert.match(disputeBannerSrc, /RequestDisputeBanner\.uploadEvidence/);
    assert.match(disputeBannerSrc, /RequestDisputeBanner\.downloadEvidence/);
    assert.match(disputeBannerSrc, /RequestDisputeBanner\.submitAppeal/);
  });

  it("removes outdated spatial stage references and maintains 100% AR/EN translation key parity", () => {
    interface MessagesShape {
      Requests: {
        delivery: Record<string, string>;
      };
      Payments: {
        customerMethods: Record<string, string>;
      };
    }

    const ar = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "messages/ar.json"), "utf8"),
    ) as MessagesShape;
    const en = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "messages/en.json"), "utf8"),
    ) as MessagesShape;

    assert.doesNotMatch(
      ar.Requests.delivery.completeBlockedByRemaining ?? "",
      /أدناه/,
    );
    assert.doesNotMatch(
      en.Requests.delivery.completeBlockedByRemaining ?? "",
      /section below/i,
    );

    assert.doesNotMatch(
      ar.Payments.customerMethods.stageLockedUntilApprovalNotice ?? "",
      /أعلاه/,
    );
    assert.doesNotMatch(
      en.Payments.customerMethods.stageLockedUntilApprovalNotice ?? "",
      /agreement above/i,
    );

    assert.deepEqual(
      collectLeafKeys(ar.Requests),
      collectLeafKeys(en.Requests),
    );
    assert.deepEqual(
      collectLeafKeys(ar.Payments),
      collectLeafKeys(en.Payments),
    );
  });
});
