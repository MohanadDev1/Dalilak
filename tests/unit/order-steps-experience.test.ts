import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  ORDER_STEP_IDS,
  parseOrderStepParam,
  resolveOrderSteps,
} from "@/features/requests/lib/order-steps";
import type { RequestPaymentGateSnapshot } from "@/types/payment";

const REPO_ROOT = process.cwd();

function makeGate(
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

describe("Task 02 — Step-based order lifecycle resolver", () => {
  it("defines the exact 6 ordered transaction stages and parses step params safely", () => {
    assert.deepEqual(ORDER_STEP_IDS, [
      "request",
      "agreement",
      "payment",
      "execution",
      "delivery",
      "receipt",
    ]);
    assert.equal(parseOrderStepParam("payment"), "payment");
    assert.equal(parseOrderStepParam("RECEIPT"), "receipt");
    assert.equal(parseOrderStepParam(["delivery", "request"]), "delivery");
    assert.equal(parseOrderStepParam("unknown"), null);
    assert.equal(parseOrderStepParam(undefined), null);
  });

  it("prioritizes Request & Acceptance when pending", () => {
    const res = resolveOrderSteps({ rawStatus: "pending" });
    assert.equal(res.currentStepId, "request");
    assert.equal(res.isClosedEarly, false);
    assert.equal(res.steps[0]?.status, "current");
    assert.equal(res.steps[0]?.selectable, true);
    assert.equal(res.steps[1]?.selectable, false);
  });

  it("prioritizes Financial Agreement when accepted without approved terms", () => {
    const res = resolveOrderSteps({
      rawStatus: "accepted",
      paymentGate: makeGate({ agreementStatus: "proposed" }),
    });
    assert.equal(res.currentStepId, "agreement");
    assert.equal(res.steps[0]?.status, "completed");
    assert.equal(res.steps[1]?.status, "current");
    assert.equal(res.steps[0]?.selectable, true);
    assert.equal(res.steps[1]?.selectable, true);
  });

  it("prioritizes Payment when accepted with approved upfront/deposit terms not yet settled", () => {
    const res = resolveOrderSteps({
      rawStatus: "accepted",
      paymentGate: makeGate({
        agreementStatus: "approved",
        paymentTiming: "partial_deposit",
        totalAgreedAmount: 50000,
        upfrontRequiredAmount: 20000,
        confirmedAmount: 0,
        remainingAmount: 50000,
        remainingBeforeStart: 20000,
        canStartExecution: false,
        startBlockReason: "deposit_payment_required",
      }),
    });
    assert.equal(res.currentStepId, "payment");
    assert.equal(res.steps[0]?.status, "completed");
    assert.equal(res.steps[1]?.status, "completed");
    assert.equal(res.steps[2]?.status, "current");
  });

  it("advances to Execution when upfront payment is confirmed, service is free, or payment is upon completion", () => {
    const paidUpfront = resolveOrderSteps({
      rawStatus: "accepted",
      paymentGate: makeGate({
        agreementStatus: "approved",
        paymentTiming: "upfront_full",
        totalAgreedAmount: 30000,
        upfrontRequiredAmount: 30000,
        confirmedAmount: 30000,
        remainingAmount: 0,
        canStartExecution: true,
        startBlockReason: null,
        canCompleteOrder: true,
        completeBlockReason: null,
      }),
    });
    assert.equal(paidUpfront.currentStepId, "execution");
    assert.equal(paidUpfront.steps[2]?.status, "completed");

    const freeService = resolveOrderSteps({
      rawStatus: "accepted",
      paymentGate: makeGate({
        agreementStatus: "approved",
        agreementIsFree: true,
        paymentTiming: "free_service",
        canStartExecution: true,
        startBlockReason: null,
        canCompleteOrder: true,
        completeBlockReason: null,
      }),
    });
    assert.equal(freeService.currentStepId, "execution");
    assert.equal(freeService.steps[2]?.status, "completed");

    const uponCompletion = resolveOrderSteps({
      rawStatus: "accepted",
      paymentGate: makeGate({
        agreementStatus: "approved",
        paymentTiming: "upon_completion",
        totalAgreedAmount: 40000,
        upfrontRequiredAmount: 0,
        confirmedAmount: 0,
        remainingAmount: 40000,
        canStartExecution: true,
        startBlockReason: null,
        canCompleteOrder: false,
        completeBlockReason: "full_payment_required",
      }),
    });
    assert.equal(uponCompletion.currentStepId, "execution");
    assert.equal(uponCompletion.steps[2]?.selectable, true);
  });

  it("keeps Execution active during in_progress and revision_requested while unlocking Delivery", () => {
    for (const st of ["in_progress", "revision_requested"] as const) {
      const res = resolveOrderSteps({
        rawStatus: st,
        paymentGate: makeGate({
          agreementStatus: "approved",
          canStartExecution: true,
        }),
      });
      assert.equal(res.currentStepId, "execution");
      assert.equal(res.steps[4]?.selectable, true, `delivery should be selectable in ${st}`);
      assert.equal(res.steps[0]?.selectable, true, "request review remains accessible");
    }
  });

  it("prioritizes Receipt Confirmation when delivered and allows jumping to any stage including Payment", () => {
    const res = resolveOrderSteps({
      rawStatus: "delivered",
      paymentGate: makeGate({
        agreementStatus: "approved",
        paymentTiming: "upon_completion",
        totalAgreedAmount: 40000,
        confirmedAmount: 0,
        remainingAmount: 40000,
        canStartExecution: true,
        canCompleteOrder: false,
      }),
    });
    assert.equal(res.currentStepId, "receipt");
    assert.equal(res.steps[3]?.status, "completed");
    assert.equal(res.steps[4]?.status, "completed");
    assert.equal(res.steps[5]?.status, "current");
    assert.ok(res.steps.every((s) => s.selectable));
  });

  it("marks all 6 stages completed & reviewable when order is completed", () => {
    const res = resolveOrderSteps({ rawStatus: "completed" });
    assert.equal(res.currentStepId, "receipt");
    assert.ok(res.steps.every((s) => s.status === "completed" && s.selectable));
  });

  it("handles cancelled/rejected orders cleanly while keeping recorded prior activity accessible", () => {
    const res = resolveOrderSteps({
      rawStatus: "cancelled",
      paymentGate: makeGate({ agreementStatus: "approved" }),
    });
    assert.equal(res.isClosedEarly, true);
    assert.equal(res.currentStepId, "request");
    assert.equal(res.steps[0]?.status, "closed");
    assert.equal(res.steps[1]?.selectable, true);
    assert.equal(res.steps[4]?.selectable, false);
  });
});

describe("Task 02 — Dedicated chat & disputes routing and preserved safety warnings", () => {
  it("moves chat and disputes out of inline RequestDetails into dedicated authorized routes", () => {
    const detailsSrc = fs.readFileSync(
      path.join(REPO_ROOT, "src/features/requests/components/request-details.tsx"),
      "utf8",
    );
    assert.doesNotMatch(detailsSrc, /<OrderChatPanel\b/);
    assert.doesNotMatch(detailsSrc, /<RequestDisputeBanner\b/);
    assert.match(detailsSrc, /data-order-chat-link="true"/);
    assert.match(detailsSrc, /data-order-chat-unread-badge="true"/);
    assert.match(detailsSrc, /data-order-disputes-link="true"/);
    assert.match(detailsSrc, /countUnreadMessages/);
    assert.match(detailsSrc, /#order-chat-panel/);

    const routes = [
      "src/app/[locale]/customer/requests/[id]/chat/page.tsx",
      "src/app/[locale]/customer/requests/[id]/disputes/page.tsx",
      "src/app/[locale]/provider/requests/[id]/chat/page.tsx",
      "src/app/[locale]/provider/requests/[id]/disputes/page.tsx",
    ];
    for (const rel of routes) {
      const full = path.join(REPO_ROOT, rel);
      assert.ok(fs.existsSync(full), `Missing dedicated route ${rel}`);
      const content = fs.readFileSync(full, "utf8");
      assert.match(content, /requireAuthenticatedUser/);
      assert.match(
        content,
        rel.includes("/customer/")
          ? /getCustomerRequestById/
          : /getProviderRequestById/,
      );
    }
  });

  it("preserves essential financial, security, and dispute warnings across focused views", () => {
    const paymentSrc = fs.readFileSync(
      path.join(REPO_ROOT, "src/features/payments/components/request-payment-panel.tsx"),
      "utf8",
    );
    const deliverySrc = fs.readFileSync(
      path.join(
        REPO_ROOT,
        "src/features/requests/delivery/components/request-delivery-panel.tsx",
      ),
      "utf8",
    );
    const detailsSrc = fs.readFileSync(
      path.join(REPO_ROOT, "src/features/requests/components/request-details.tsx"),
      "utf8",
    );

    assert.match(paymentSrc, /requestPanel\.independentTrackNotice/);
    assert.match(paymentSrc, /customerMethods\.verifyBeneficiaryWarning/);
    assert.match(paymentSrc, /upload\.privateStorageNotice/);
    assert.match(deliverySrc, /chat\.closeDeletesChatWarning/);
    assert.match(deliverySrc, /chat\.closeHoldPreservesChatNotice/);
    assert.doesNotMatch(deliverySrc, /openRequestDisputeAction/);
    assert.match(detailsSrc, /dispute\.activeHoldTitle/);
    assert.match(detailsSrc, /dispute\.evidenceHoldOnlyTitle/);
  });

  it("enforces top-prioritized actions, exact pending receipt UX, collapsible history, and atomic DB/server dedup", () => {
    const ar = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "messages/ar.json"), "utf8"),
    ) as {
      Payments: {
        upload: Record<string, string>;
        terms: Record<string, string>;
        audit: Record<string, string>;
        feedback: Record<string, string>;
      };
      Requests: { steps: Record<string, string> };
    };
    const en = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "messages/en.json"), "utf8"),
    ) as typeof ar;

    // 1. Exact required Arabic pending receipt status text + bilingual parity
    assert.equal(
      ar.Payments.upload.submittedAwaitingProviderBanner,
      "تم إرسال إشعار التحويل — بانتظار تأكيد مقدم الخدمة",
    );
    assert.ok(
      en.Payments.upload.submittedAwaitingProviderBanner &&
        en.Payments.upload.submittedAwaitingProviderBanner.length > 10,
    );
    assert.ok(ar.Payments.feedback.pendingReceiptAlreadyExistsError);
    assert.ok(en.Payments.feedback.pendingReceiptAlreadyExistsError);
    assert.ok(ar.Payments.feedback.paymentAlreadySatisfiedError);
    assert.ok(en.Payments.feedback.paymentAlreadySatisfiedError);
    assert.ok(ar.Payments.audit.toggleButton);
    assert.ok(en.Payments.audit.toggleButton);
    assert.ok(ar.Requests.steps.olderDeliveryVersionsToggle);
    assert.ok(en.Requests.steps.olderDeliveryVersionsToggle);

    // 2. Payment panel UX: hide upload form while pending/settled, top customer approval, top provider receipts, collapsible audit
    const paymentSrc = fs.readFileSync(
      path.join(
        REPO_ROOT,
        "src/features/payments/components/request-payment-panel.tsx",
      ),
      "utf8",
    );
    assert.match(paymentSrc, /const hasPendingReceipt =/);
    assert.match(paymentSrc, /const hasOutstandingObligation =/);
    assert.match(paymentSrc, /hasOutstandingObligation &&\s*!hasPendingReceipt/);
    assert.match(paymentSrc, /data-payment-pending-confirmation=/);
    assert.match(paymentSrc, /upload\.submittedAwaitingProviderBanner/);
    assert.match(paymentSrc, /data-toggle-payment-audit="true"/);

    // Agreement approval CTA must appear ABOVE the agreed-amount summary grid
    const approvalBannerIdx = paymentSrc.indexOf(
      'data-approve-agreement-banner="true"',
    );
    const termsGridIdx = paymentSrc.indexOf('tPay("terms.agreedAmountLabel")');
    assert.ok(approvalBannerIdx > 0, "agreement approval banner missing");
    assert.ok(
      termsGridIdx > 0,
      "agreement terms summary grid missing",
    );
    const agreementSectionStart = paymentSrc.indexOf("{showAgreementSection && (");
    const termsGridInsideAgreementIdx = paymentSrc.indexOf(
      'tPay("terms.agreedAmountLabel")',
      agreementSectionStart,
    );
    assert.ok(
      approvalBannerIdx < termsGridInsideAgreementIdx,
      "Customer agreement approval CTA must appear above the terms grid",
    );

    // Provider receipts review list must appear ABOVE secondary provider receiving-methods summary
    const receiptsListIdx = paymentSrc.indexOf("orderedReceipts.map");
    const providerMethodsIdx = paymentSrc.indexOf(
      'providerRequestMethods.summaryTitle',
    );
    assert.ok(
      receiptsListIdx > 0 && providerMethodsIdx > receiptsListIdx,
      "Provider pending receipts list must render above receiving methods summary",
    );

    // 3. Delivery panel UX: older delivery versions collapsed behind toggle
    const deliverySrc = fs.readFileSync(
      path.join(
        REPO_ROOT,
        "src/features/requests/delivery/components/request-delivery-panel.tsx",
      ),
      "utf8",
    );
    assert.match(deliverySrc, /data-toggle-older-deliveries="true"/);

    // 4. RequestDetails: provider top pending-receipt shortcut across other steps
    const detailsSrc = fs.readFileSync(
      path.join(REPO_ROOT, "src/features/requests/components/request-details.tsx"),
      "utf8",
    );
    assert.match(detailsSrc, /data-provider-pending-receipt-shortcut="true"/);

    // 5. Server Action + Migration 063 atomic dedup protections
    const actionSrc = fs.readFileSync(
      path.join(
        REPO_ROOT,
        "src/features/payments/actions/payment-receipt-actions.ts",
      ),
      "utf8",
    );
    assert.match(actionSrc, /PAYMENT_ERROR_CODES\.PENDING_RECEIPT_EXISTS/);
    assert.match(actionSrc, /PAYMENT_ERROR_CODES\.PAYMENT_ALREADY_SATISFIED/);
    assert.match(actionSrc, /DUPLICATE_PENDING_RECEIPT/);

    const mig063Path = path.join(
      REPO_ROOT,
      "supabase/migrations/20261205000063_prevent_duplicate_pending_payment_receipts.sql",
    );
    assert.ok(fs.existsSync(mig063Path), "Migration 063 file must exist");
    const mig063 = fs.readFileSync(mig063Path, "utf8");
    assert.match(mig063, /pg_advisory_xact_lock/);
    assert.match(mig063, /DUPLICATE_PENDING_RECEIPT:/);
    assert.match(mig063, /PAYMENT_ALREADY_SATISFIED:/);
    assert.match(mig063, /SECURITY DEFINER/);
    assert.match(mig063, /SET search_path = public, pg_catalog/);
    assert.match(mig063, /REVOKE ALL ON FUNCTION public\.prevent_duplicate_pending_payment_receipt/);
    assert.doesNotMatch(mig063, /\bDELETE\s+FROM\b/i);
    assert.doesNotMatch(mig063, /\bUPDATE\s+public\.payment_receipts\b/i);
  });
});
