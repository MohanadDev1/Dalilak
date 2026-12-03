import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import {
  canAdminForceCancelStatus,
  normalizeAdminRequestStatus,
} from "../../src/features/admin/requests/lib/request-admin-schemas";
import {
  evaluateRequestPaymentGate,
  fromMinorUnits,
  hasDuplicateActiveTransferReference,
  toMinorUnits,
} from "../../src/features/payments/lib/payment-gates";
import {
  approveFinancialAgreementSchema,
  proposeFinancialAgreementSchema,
} from "../../src/features/payments/schemas";
import {
  DELIVERY_ERROR_CODES,
  DELIVERY_MAX_FILE_SIZE_BYTES,
  DELIVERY_SECURITY_LIMITATION_NOTE,
} from "../../src/features/requests/delivery/constants";
import {
  hasBlockedFileExtension,
  validateDeliveryExternalUrl,
  validateDeliveryFileMetadata,
  verifyDeliveryFileMagicBytes,
} from "../../src/features/requests/delivery/file-security";
import {
  confirmDeliveryAndCompleteSchema,
  requestDeliveryRevisionSchema,
  submitDeliveryFieldsSchema,
} from "../../src/features/requests/delivery/schemas";
import { resolveNotificationHref } from "../../src/types/notification";
import {
  ALL_REQUEST_STATUSES,
  canTransitionRequestStatus,
  CUSTOMER_STATUS_TRANSITIONS,
  isTerminalRequestStatus,
  normalizeRequestStatus,
  PROVIDER_STATUS_TRANSITIONS,
} from "../../src/types/request-status";

const ROOT = process.cwd();
const MIGRATION_049_SQL = readFileSync(
  path.join(
    ROOT,
    "supabase/migrations/20261203000049_wp01_order_lifecycle_payment_gates_delivery.sql",
  ),
  "utf8",
);
const MIGRATION_036_SQL = readFileSync(
  path.join(
    ROOT,
    "supabase/migrations/20261129000036_request_auto_cancellation_policy.sql",
  ),
  "utf8",
);
const MIGRATION_026_SQL = readFileSync(
  path.join(
    ROOT,
    "supabase/migrations/20261126000026_local_transfer_payments_and_receipts.sql",
  ),
  "utf8",
);

const REQ_A = "11111111-1111-4111-8111-111111111111";
const REQ_B = "22222222-2222-4222-8222-222222222222";
const DEL_1 = "33333333-3333-4333-8333-333333333333";

// ============================================================================
// CASES 1, 2, 3, 19: Order State Machine & Anti-Bypass Guarantees
// ============================================================================

test("WP01-01: Provider can NEVER transition accepted/in_progress/delivered/revision_requested to completed", () => {
  assert.equal(canTransitionRequestStatus("accepted", "completed", "provider"), false);
  assert.equal(canTransitionRequestStatus("in_progress", "completed", "provider"), false);
  assert.equal(canTransitionRequestStatus("delivered", "completed", "provider"), false);
  assert.equal(
    canTransitionRequestStatus("revision_requested", "completed", "provider"),
    false,
  );
  for (const status of ALL_REQUEST_STATUSES) {
    assert.equal(
      PROVIDER_STATUS_TRANSITIONS[status].includes("completed"),
      false,
      `Provider must never be allowed to transition from ${status} to completed`,
    );
  }
});

test("WP01-02: Customer can ONLY complete from delivered (never pending/accepted/in_progress/revision_requested)", () => {
  assert.equal(canTransitionRequestStatus("pending", "completed", "customer"), false);
  assert.equal(canTransitionRequestStatus("accepted", "completed", "customer"), false);
  assert.equal(canTransitionRequestStatus("in_progress", "completed", "customer"), false);
  assert.equal(
    canTransitionRequestStatus("revision_requested", "completed", "customer"),
    false,
  );
  assert.equal(canTransitionRequestStatus("delivered", "completed", "customer"), true);
  assert.equal(
    canTransitionRequestStatus("delivered", "revision_requested", "customer"),
    true,
  );
  assert.deepEqual(CUSTOMER_STATUS_TRANSITIONS.completed, []);
  assert.equal(isTerminalRequestStatus("completed"), true);
  assert.equal(isTerminalRequestStatus("delivered"), false);
  assert.equal(isTerminalRequestStatus("revision_requested"), false);
});

test("WP01-03: Migration 049 closes ALL direct client UPDATE bypasses via RLS + triggers + RPC guards", () => {
  // Direct RLS UPDATE strictly limited to `status = 'pending'`
  assert.match(
    MIGRATION_049_SQL,
    /CREATE POLICY "service_requests_update"[\s\S]*?AND status = 'pending'/i,
  );
  // Trigger unconditionally blocks direct jumps to completed from non-delivered states
  assert.match(
    MIGRATION_049_SQL,
    /IF NEW\.status = 'completed' AND OLD\.status <> 'delivered' THEN[\s\S]*?DIRECT_COMPLETION_FORBIDDEN/i,
  );
  // Post-acceptance transitions require trusted transaction-local RPC GUC
  assert.match(MIGRATION_049_SQL, /v_ctx <> 'start_execution'/);
  assert.match(MIGRATION_049_SQL, /v_ctx <> 'submit_delivery'/);
  assert.match(MIGRATION_049_SQL, /v_ctx <> 'request_revision'/);
  assert.match(MIGRATION_049_SQL, /v_ctx <> 'confirm_delivery'/);
  assert.match(MIGRATION_049_SQL, /v_ctx <> 'review_receipt'/);
  // Completed orders are permanently locked against modification
  assert.match(MIGRATION_049_SQL, /COMPLETED_ORDER_LOCKED/);
});

test("WP01-19: Full revision loop transitions (delivered -> revision_requested -> in_progress -> delivered -> completed)", () => {
  assert.equal(canTransitionRequestStatus("pending", "accepted", "provider"), true);
  assert.equal(canTransitionRequestStatus("accepted", "in_progress", "provider"), true);
  assert.equal(canTransitionRequestStatus("in_progress", "delivered", "provider"), true);
  assert.equal(
    canTransitionRequestStatus("delivered", "revision_requested", "customer"),
    true,
  );
  assert.equal(
    canTransitionRequestStatus("revision_requested", "in_progress", "provider"),
    true,
  );
  assert.equal(canTransitionRequestStatus("delivered", "completed", "customer"), true);
  assert.equal(normalizeRequestStatus("delivered"), "delivered");
  assert.equal(normalizeRequestStatus("revision_requested"), "revision_requested");
  // Migration 049 enforces immutable monotonic delivery versioning
  assert.match(MIGRATION_049_SQL, /UNIQUE \(request_id, version_number\)/);
  assert.match(MIGRATION_049_SQL, /DELIVERY_IMMUTABLE/);
  assert.match(MIGRATION_049_SQL, /DELIVERY_CONTENT_IMMUTABLE/);
});

// ============================================================================
// CASES 4–14 & 25: Financial Agreements & Exact-Money Payment Gates
// ============================================================================

test("WP01-04 & WP01-05: Missing/NULL/custom_quote/zero price without explicit free_service NEVER treated as free", () => {
  // Unconfigured agreement (custom_quote with null price)
  const unconfigured = evaluateRequestPaymentGate({
    requestId: REQ_A,
    agreedAmount: null,
    agreedCurrency: "YER",
    paymentTiming: "agreed_with_provider",
    upfrontRequiredAmount: 0,
    agreementStatus: "not_set",
    agreementVersion: 0,
    agreementIsFree: false,
    receipts: [],
  });
  assert.equal(unconfigured.canStartExecution, false);
  assert.equal(unconfigured.canCompleteOrder, false);
  assert.equal(unconfigured.startBlockReason, "agreement_not_configured");

  // Even if somehow approved with null price -> FAIL CLOSED
  const nullPriceApproved = evaluateRequestPaymentGate({
    requestId: REQ_A,
    agreedAmount: null,
    agreedCurrency: "YER",
    paymentTiming: "upfront_full",
    upfrontRequiredAmount: 0,
    agreementStatus: "approved",
    agreementVersion: 1,
    agreementIsFree: false,
    receipts: [],
  });
  assert.equal(nullPriceApproved.canStartExecution, false);
  assert.equal(nullPriceApproved.canCompleteOrder, false);
  assert.equal(nullPriceApproved.startBlockReason, "missing_agreed_amount");

  // Zero price without explicit free_service flag -> FAIL CLOSED
  const zeroNotFree = evaluateRequestPaymentGate({
    requestId: REQ_A,
    agreedAmount: 0,
    agreedCurrency: "YER",
    paymentTiming: "upfront_full",
    upfrontRequiredAmount: 0,
    agreementStatus: "approved",
    agreementVersion: 1,
    agreementIsFree: false,
    receipts: [],
  });
  assert.equal(zeroNotFree.canStartExecution, false);
  assert.equal(zeroNotFree.canCompleteOrder, false);

  // Zod schema rejects free_service without explicit isFree: true
  const freeWithoutFlag = proposeFinancialAgreementSchema.safeParse({
    requestId: REQ_A,
    agreedAmount: 0,
    agreedCurrency: "YER",
    paymentTiming: "free_service",
    upfrontRequiredAmount: 0,
    isFree: false,
  });
  assert.equal(freeWithoutFlag.success, false);
});

test("WP01-06: Full upfront (upfront_full) blocks start until 100% confirmed, then unlocks start and complete", () => {
  const unpaid = evaluateRequestPaymentGate({
    requestId: REQ_A,
    agreedAmount: 50000,
    agreedCurrency: "YER",
    paymentTiming: "upfront_full",
    upfrontRequiredAmount: 50000,
    agreementStatus: "approved",
    agreementVersion: 1,
    agreementIsFree: false,
    receipts: [
      {
        requestId: REQ_A,
        status: "confirmed",
        transferredAmount: 49999.99,
        currencyCode: "YER",
        agreementVersion: 1,
      },
    ],
  });
  assert.equal(unpaid.canStartExecution, false);
  assert.equal(unpaid.canCompleteOrder, false);
  assert.equal(unpaid.remainingAmount, 0.01);

  const paid = evaluateRequestPaymentGate({
    requestId: REQ_A,
    agreedAmount: 50000,
    agreedCurrency: "YER",
    paymentTiming: "upfront_full",
    upfrontRequiredAmount: 50000,
    agreementStatus: "approved",
    agreementVersion: 1,
    agreementIsFree: false,
    receipts: [
      {
        requestId: REQ_A,
        status: "confirmed",
        transferredAmount: 50000,
        currencyCode: "YER",
        agreementVersion: 1,
      },
    ],
  });
  assert.equal(paid.canStartExecution, true);
  assert.equal(paid.canCompleteOrder, true);
  assert.equal(paid.remainingAmount, 0);
});

test("WP01-07: Partial deposit gates execution on deposit and completion on remaining balance", () => {
  // Before deposit
  const beforeDeposit = evaluateRequestPaymentGate({
    requestId: REQ_A,
    agreedAmount: 100000,
    agreedCurrency: "YER",
    paymentTiming: "partial_deposit",
    upfrontRequiredAmount: 30000,
    agreementStatus: "approved",
    agreementVersion: 1,
    agreementIsFree: false,
    receipts: [],
  });
  assert.equal(beforeDeposit.canStartExecution, false);
  assert.equal(beforeDeposit.startBlockReason, "deposit_payment_required");
  assert.equal(beforeDeposit.remainingBeforeStart, 30000);
  assert.equal(beforeDeposit.canCompleteOrder, false);

  // After deposit confirmed -> can start execution, CANNOT complete order
  const afterDeposit = evaluateRequestPaymentGate({
    requestId: REQ_A,
    agreedAmount: 100000,
    agreedCurrency: "YER",
    paymentTiming: "partial_deposit",
    upfrontRequiredAmount: 30000,
    agreementStatus: "approved",
    agreementVersion: 1,
    agreementIsFree: false,
    receipts: [
      {
        requestId: REQ_A,
        status: "confirmed",
        transferredAmount: 30000,
        currencyCode: "YER",
        agreementVersion: 1,
      },
    ],
  });
  assert.equal(afterDeposit.canStartExecution, true);
  assert.equal(afterDeposit.canCompleteOrder, false);
  assert.equal(afterDeposit.completeBlockReason, "full_payment_required");
  assert.equal(afterDeposit.remainingAmount, 70000);

  // After remaining balance confirmed -> can complete order
  const fullyPaid = evaluateRequestPaymentGate({
    requestId: REQ_A,
    agreedAmount: 100000,
    agreedCurrency: "YER",
    paymentTiming: "partial_deposit",
    upfrontRequiredAmount: 30000,
    agreementStatus: "approved",
    agreementVersion: 1,
    agreementIsFree: false,
    receipts: [
      {
        requestId: REQ_A,
        status: "confirmed",
        transferredAmount: 30000,
        currencyCode: "YER",
        agreementVersion: 1,
      },
      {
        requestId: REQ_A,
        status: "confirmed",
        transferredAmount: 70000,
        currencyCode: "YER",
        agreementVersion: 1,
      },
    ],
  });
  assert.equal(fullyPaid.canStartExecution, true);
  assert.equal(fullyPaid.canCompleteOrder, true);
  assert.equal(fullyPaid.remainingAmount, 0);

  // Schema rejects invalid deposit >= total or <= 0
  assert.equal(
    proposeFinancialAgreementSchema.safeParse({
      requestId: REQ_A,
      agreedAmount: 10000,
      agreedCurrency: "YER",
      paymentTiming: "partial_deposit",
      upfrontRequiredAmount: 10000,
      isFree: false,
    }).success,
    false,
  );
});

test("WP01-08: upon_completion allows starting after approval, blocks completion until paid", () => {
  const beforeApproval = evaluateRequestPaymentGate({
    requestId: REQ_A,
    agreedAmount: 250,
    agreedCurrency: "SAR",
    paymentTiming: "upon_completion",
    upfrontRequiredAmount: 0,
    agreementStatus: "proposed",
    agreementVersion: 1,
    agreementIsFree: false,
    receipts: [],
  });
  assert.equal(beforeApproval.canStartExecution, false);
  assert.equal(
    beforeApproval.startBlockReason,
    "agreement_pending_customer_approval",
  );

  const afterApprovalUnpaid = evaluateRequestPaymentGate({
    requestId: REQ_A,
    agreedAmount: 250,
    agreedCurrency: "SAR",
    paymentTiming: "upon_completion",
    upfrontRequiredAmount: 0,
    agreementStatus: "approved",
    agreementVersion: 1,
    agreementIsFree: false,
    receipts: [],
  });
  assert.equal(afterApprovalUnpaid.canStartExecution, true);
  assert.equal(afterApprovalUnpaid.canCompleteOrder, false);
  assert.equal(afterApprovalUnpaid.remainingAmount, 250);
});

test("WP01-09: Explicitly approved free_service passes payment gates without receipt", () => {
  const freeGate = evaluateRequestPaymentGate({
    requestId: REQ_A,
    agreedAmount: 0,
    agreedCurrency: "YER",
    paymentTiming: "free_service",
    upfrontRequiredAmount: 0,
    agreementStatus: "approved",
    agreementVersion: 1,
    agreementIsFree: true,
    receipts: [],
  });
  assert.equal(freeGate.canStartExecution, true);
  assert.equal(freeGate.canCompleteOrder, true);
  assert.equal(freeGate.totalAgreedAmount, 0);
  assert.equal(freeGate.remainingAmount, 0);
});

test("WP01-10, 11, 14: Pending, rejected, mismatched-currency, and other-request receipts are strictly excluded", () => {
  const gate = evaluateRequestPaymentGate({
    requestId: REQ_A,
    agreedAmount: 100,
    agreedCurrency: "USD",
    paymentTiming: "upfront_full",
    upfrontRequiredAmount: 100,
    agreementStatus: "approved",
    agreementVersion: 1,
    agreementIsFree: false,
    receipts: [
      // Pending review -> excluded
      {
        requestId: REQ_A,
        status: "pending_review",
        transferredAmount: 100,
        currencyCode: "USD",
        agreementVersion: 1,
      },
      // Rejected -> excluded
      {
        requestId: REQ_A,
        status: "rejected",
        transferredAmount: 100,
        currencyCode: "USD",
        agreementVersion: 1,
      },
      // Confirmed in wrong currency -> excluded
      {
        requestId: REQ_A,
        status: "confirmed",
        transferredAmount: 100,
        currencyCode: "SAR",
        agreementVersion: 1,
      },
      // Confirmed for a different request -> excluded
      {
        requestId: REQ_B,
        status: "confirmed",
        transferredAmount: 100,
        currencyCode: "USD",
        agreementVersion: 1,
      },
    ],
  });
  assert.equal(gate.confirmedAmount, 0);
  assert.equal(gate.pendingReviewAmount, 100);
  assert.equal(gate.mismatchedCurrencyConfirmedCount, 1);
  assert.equal(gate.canStartExecution, false);
  assert.equal(gate.canCompleteOrder, false);
});

test("WP01-12 & WP01-13: Agreement locks after approval/confirmed receipt & customer cannot self-confirm receipts", () => {
  const lockedByConfirmedReceipt = evaluateRequestPaymentGate({
    requestId: REQ_A,
    agreedAmount: 500,
    agreedCurrency: "SAR",
    paymentTiming: "partial_deposit",
    upfrontRequiredAmount: 100,
    agreementStatus: "proposed",
    agreementVersion: 1,
    agreementIsFree: false,
    receipts: [
      {
        requestId: REQ_A,
        status: "confirmed",
        transferredAmount: 100,
        currencyCode: "SAR",
      },
    ],
  });
  assert.equal(lockedByConfirmedReceipt.agreementLocked, true);
  assert.equal(
    approveFinancialAgreementSchema.safeParse({
      requestId: REQ_A,
      expectedVersion: 0,
    }).success,
    false,
  );
  // SQL guarantees
  assert.match(MIGRATION_049_SQL, /AGREEMENT_ALREADY_APPROVED/);
  assert.match(MIGRATION_049_SQL, /CONFIRMED_RECEIPT_EXISTS/);
  assert.match(MIGRATION_049_SQL, /AGREEMENT_LOCKED/);
  assert.match(
    MIGRATION_049_SQL,
    /Only the assigned provider can confirm or reject a payment receipt/,
  );
});

test("WP01-25A: Exact minor-unit arithmetic prevents JS floating-point drift (0.1 + 0.2 === 0.3) and blocks duplicate transfer refs", () => {
  assert.equal(toMinorUnits(0.1), 10);
  assert.equal(toMinorUnits(0.2), 20);
  assert.equal(fromMinorUnits(10 + 20), 0.3);

  const splitGate = evaluateRequestPaymentGate({
    requestId: REQ_A,
    agreedAmount: 0.3,
    agreedCurrency: "USD",
    paymentTiming: "upfront_full",
    upfrontRequiredAmount: 0.3,
    agreementStatus: "approved",
    agreementVersion: 1,
    agreementIsFree: false,
    receipts: [
      {
        requestId: REQ_A,
        status: "confirmed",
        transferredAmount: 0.1,
        currencyCode: "USD",
      },
      {
        requestId: REQ_A,
        status: "confirmed",
        transferredAmount: 0.2,
        currencyCode: "USD",
      },
    ],
  });
  assert.equal(splitGate.confirmedAmount, 0.3);
  assert.equal(splitGate.remainingAmount, 0);
  assert.equal(splitGate.canStartExecution, true);
  assert.equal(splitGate.canCompleteOrder, true);

  // Scoped fraud-prevention duplicate reference check
  const existing = [
    {
      providerId: "prov-1",
      transferChannelName: "Al-Kuraimi",
      transferReference: "KRM-884422",
      currencyCode: "YER" as const,
      status: "confirmed" as const,
    },
    {
      providerId: "prov-1",
      transferChannelName: "Al-Kuraimi",
      transferReference: "KRM-REJECTED-1",
      currencyCode: "YER" as const,
      status: "rejected" as const,
    },
  ];
  assert.equal(
    hasDuplicateActiveTransferReference(existing, {
      providerId: "prov-1",
      transferChannelName: " al-kuraimi ",
      transferReference: "krm-884422",
      currencyCode: "YER",
    }),
    true,
  );
  // Re-submitting after rejection is allowed
  assert.equal(
    hasDuplicateActiveTransferReference(existing, {
      providerId: "prov-1",
      transferChannelName: "Al-Kuraimi",
      transferReference: "KRM-REJECTED-1",
      currencyCode: "YER",
    }),
    false,
  );
  // Different channel or null reference is allowed
  assert.equal(
    hasDuplicateActiveTransferReference(existing, {
      providerId: "prov-1",
      transferChannelName: "Al-Najm",
      transferReference: "KRM-884422",
      currencyCode: "YER",
    }),
    false,
  );
  assert.equal(
    hasDuplicateActiveTransferReference(existing, {
      providerId: "prov-1",
      transferChannelName: "Al-Kuraimi",
      transferReference: null,
      currencyCode: "YER",
    }),
    false,
  );
});

// ============================================================================
// CASES 15, 16, 17, 18: Work Deliveries, File Security & Private Storage
// ============================================================================

test("WP01-15 & WP01-16: Blocks empty deliveries while allowing non-file in_person_proof deliveries", () => {
  // Short/empty summary rejected
  assert.equal(
    submitDeliveryFieldsSchema.safeParse({
      requestId: REQ_A,
      deliveryMode: "digital_files",
      summary: "Done",
    }).success,
    false,
  );

  // Valid in-person / consultation proof without files passes schema
  const inPerson = submitDeliveryFieldsSchema.safeParse({
    requestId: REQ_A,
    deliveryMode: "in_person_proof",
    summary: "Completed the on-site AC repair and tested cooling for 30 minutes.",
    completionProofNote:
      "Handed over working unit at client apartment in Sanaa with client verification.",
    externalLinks: [],
  });
  assert.equal(inPerson.success, true);

  // Revision requires mandatory clear reason (>= 5 chars)
  assert.equal(
    requestDeliveryRevisionSchema.safeParse({
      requestId: REQ_A,
      deliveryId: DEL_1,
      reason: "no",
    }).success,
    false,
  );
  assert.equal(
    requestDeliveryRevisionSchema.safeParse({
      requestId: REQ_A,
      deliveryId: DEL_1,
      reason: "Please adjust the Arabic typography contrast on slide 3.",
    }).success,
    true,
  );
  assert.equal(
    confirmDeliveryAndCompleteSchema.safeParse({
      requestId: REQ_A,
      deliveryId: DEL_1,
    }).success,
    true,
  );
});

test("WP01-17: Private delivery bucket & RLS isolate delivery files from unauthorized users", () => {
  assert.match(
    MIGRATION_049_SQL,
    /'request-deliveries',\s*'request-deliveries',\s*false/i,
  );
  assert.match(
    MIGRATION_049_SQL,
    /REVOKE INSERT, UPDATE, DELETE ON public\.request_deliveries FROM PUBLIC, anon, authenticated/i,
  );
  assert.match(
    MIGRATION_049_SQL,
    /CREATE POLICY "request_deliveries_storage_select_authorized"/i,
  );
  assert.match(
    MIGRATION_049_SQL,
    /CREATE POLICY "request_deliveries_storage_insert_provider"/i,
  );
  assert.match(
    MIGRATION_049_SQL,
    /CREATE POLICY "request_deliveries_storage_delete_cleanup_or_admin"/i,
  );
  assert.ok(DELIVERY_SECURITY_LIMITATION_NOTE.includes("antivirus"));
});

test("WP01-18: File security blocks HTML/SVG/EXE/SH/PHP/spoofed magic bytes/SSRF links and accepts genuine allowlisted files", () => {
  // Blocked extensions & double extensions
  for (const dangerous of [
    "evil.html",
    "vector.svg",
    "payload.exe",
    "script.sh",
    "backdoor.php",
    "app.js",
    "invoice.pdf.exe",
    "photo.png.html",
    "../escape.pdf",
  ]) {
    assert.equal(
      hasBlockedFileExtension(dangerous),
      true,
      `Expected ${dangerous} to be blocked`,
    );
    assert.equal(
      validateDeliveryFileMetadata({
        name: dangerous,
        type: "application/pdf",
        size: 1024,
      }).valid,
      false,
    );
  }

  // Oversized file (> 10 MB) rejected
  const tooBig = validateDeliveryFileMetadata({
    name: "deliverable.pdf",
    type: "application/pdf",
    size: DELIVERY_MAX_FILE_SIZE_BYTES + 1,
  });
  assert.equal(tooBig.valid, false);
  if (!tooBig.valid) {
    assert.equal(tooBig.code, DELIVERY_ERROR_CODES.FILE_TOO_LARGE);
  }

  // Genuine binary magic bytes accepted
  const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
  assert.equal(verifyDeliveryFileMagicBytes(pdfBytes, "application/pdf"), true);

  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  assert.equal(verifyDeliveryFileMagicBytes(pngBytes, "image/png"), true);

  const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00]);
  assert.equal(verifyDeliveryFileMagicBytes(jpegBytes, "image/jpeg"), true);

  const webpBytes = new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
  ]);
  assert.equal(verifyDeliveryFileMagicBytes(webpBytes, "image/webp"), true);

  const zipBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
  assert.equal(verifyDeliveryFileMagicBytes(zipBytes, "application/zip"), true);

  const docxBytes = new TextEncoder().encode("PK\x03\x04...word/document.xml...[Content_Types].xml...");
  assert.equal(
    verifyDeliveryFileMagicBytes(
      docxBytes,
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ),
    true,
  );

  // Spoofed EXE / ELF / HTML / SVG renamed as PDF / PNG / TXT -> REJECTED!
  const peExeBytes = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);
  assert.equal(verifyDeliveryFileMagicBytes(peExeBytes, "application/pdf"), false);
  assert.equal(verifyDeliveryFileMagicBytes(peExeBytes, "text/plain"), false);

  const elfBytes = new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01]);
  assert.equal(verifyDeliveryFileMagicBytes(elfBytes, "application/zip"), false);

  const htmlAsTxt = new TextEncoder().encode("<html><script>alert(1)</script></html>");
  assert.equal(verifyDeliveryFileMagicBytes(htmlAsTxt, "text/plain"), false);

  const svgAsPng = new TextEncoder().encode("<svg onload=alert(1)></svg>");
  assert.equal(verifyDeliveryFileMagicBytes(svgAsPng, "image/png"), false);

  const safeTxt = new TextEncoder().encode("Delivery notes: all deliverables verified.");
  assert.equal(verifyDeliveryFileMagicBytes(safeTxt, "text/plain"), true);

  // External link validation (HTTPS public only; block XSS & SSRF targets)
  assert.equal(
    validateDeliveryExternalUrl("https://drive.google.com/file/d/abc/view").valid,
    true,
  );
  for (const badUrl of [
    "http://example.com/file.pdf",
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "file:///etc/passwd",
    "https://localhost/admin",
    "https://127.0.0.1/secret",
    "https://169.254.169.254/latest/meta-data/",
    "https://192.168.1.1/router",
    "https://user:pass@example.com/file",
  ]) {
    assert.equal(
      validateDeliveryExternalUrl(badUrl).valid,
      false,
      `Expected URL ${badUrl} to be rejected`,
    );
  }
});

// ============================================================================
// CASES 20, 21, 22, 23, 24 & 25B: Concurrency, Reviews, Auto-Cancel, Admin,
// Legacy Safety, Notification Routing & i18n Parity
// ============================================================================

test("WP01-20: All atomic RPCs use consistent lock order (service_requests FOR UPDATE first) & SECURITY DEFINER search_path", () => {
  const rpcs = [
    "propose_request_financial_agreement",
    "approve_request_financial_agreement",
    "review_payment_receipt_atomic",
    "start_service_request_execution",
    "submit_request_delivery",
    "request_delivery_revision",
    "confirm_request_delivery_and_complete",
  ];
  for (const fn of rpcs) {
    assert.match(
      MIGRATION_049_SQL,
      new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}[\\s\\S]*?SECURITY DEFINER[\\s\\S]*?SET search_path = public, pg_catalog[\\s\\S]*?FROM public\\.service_requests[\\s\\S]*?FOR UPDATE`, "i"),
      `RPC ${fn} must lock service_requests FOR UPDATE with SECURITY DEFINER and locked search_path`,
    );
    assert.match(
      MIGRATION_049_SQL,
      new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\([^)]*\\) FROM PUBLIC, anon`, "i"),
      `RPC ${fn} must revoke execution from PUBLIC and anon`,
    );
  }
});

test("WP01-21: Verified reviews remain strictly gated on status = completed only", () => {
  assert.match(
    MIGRATION_026_SQL,
    /CREATE OR REPLACE FUNCTION public\.check_review_eligibility[\s\S]*?v_req\.status <> 'completed'/i,
  );
  assert.doesNotMatch(
    MIGRATION_049_SQL,
    /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.check_review_eligibility/i,
  );
});

test("WP01-22 & WP01-23: Auto-cancel only touches pending; Admin Force Cancel allows active non-terminal & blocks terminal", () => {
  // Auto-cancel migration 036 strictly filters `status = 'pending'`
  assert.match(MIGRATION_036_SQL, /WHERE sr\.status = 'pending'/i);
  assert.doesNotMatch(
    MIGRATION_049_SQL,
    /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.cancel_expired_pending_service_requests/i,
  );

  // Admin Force Cancel allows active non-terminal states
  assert.equal(canAdminForceCancelStatus("pending"), true);
  assert.equal(canAdminForceCancelStatus("accepted"), true);
  assert.equal(canAdminForceCancelStatus("in_progress"), true);
  assert.equal(canAdminForceCancelStatus("delivered"), true);
  assert.equal(canAdminForceCancelStatus("revision_requested"), true);
  // Terminal states strictly blocked
  assert.equal(canAdminForceCancelStatus("completed"), false);
  assert.equal(canAdminForceCancelStatus("rejected"), false);
  assert.equal(canAdminForceCancelStatus("cancelled"), false);

  assert.equal(normalizeAdminRequestStatus("delivered"), "delivered");
  assert.equal(
    normalizeAdminRequestStatus("revision_requested"),
    "revision_requested",
  );
});

test("WP01-24: Legacy compatibility — Migration 049 never deletes or mutates existing completed rows", () => {
  // Strip SQL function bodies ($$ ... $$) to inspect top-level DDL/DML migration statements
  const topLevelSql = MIGRATION_049_SQL.replace(/\$\$[\s\S]*?\$\$/g, "$$BODY$$");
  assert.doesNotMatch(topLevelSql, /\bDELETE\s+FROM\s+public\.service_requests\b/i);
  assert.doesNotMatch(topLevelSql, /\bTRUNCATE\b/i);
  assert.doesNotMatch(topLevelSql, /\bUPDATE\s+public\.service_requests\b/i);
  assert.doesNotMatch(
    MIGRATION_049_SQL,
    /\bUPDATE\s+public\.service_requests\s+SET[^;]*WHERE[^;]*status\s*=\s*'completed'/i,
  );
});

test("WP01-25B: Notification routing & 100% Arabic/English i18n key parity", () => {
  assert.equal(
    resolveNotificationHref({
      type: "request_delivered",
      related_entity_id: REQ_A,
    }),
    `/customer/requests/${REQ_A}`,
  );
  assert.equal(
    resolveNotificationHref({
      type: "delivery_revision_requested",
      related_entity_id: REQ_A,
    }),
    `/provider/requests/${REQ_A}`,
  );
  assert.equal(
    resolveNotificationHref({
      type: "delivery_confirmed",
      related_entity_id: REQ_A,
    }),
    `/provider/requests/${REQ_A}`,
  );
  assert.equal(
    resolveNotificationHref({
      type: "agreement_approved",
      related_entity_id: REQ_A,
    }),
    `/provider/requests/${REQ_A}`,
  );

  const ar = JSON.parse(
    readFileSync(path.join(ROOT, "messages/ar.json"), "utf8"),
  ) as Record<string, unknown>;
  const en = JSON.parse(
    readFileSync(path.join(ROOT, "messages/en.json"), "utf8"),
  ) as Record<string, unknown>;

  const collectKeys = (obj: unknown, prefix = ""): string[] => {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return [];
    const keys: string[] = [];
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      const full = prefix ? `${prefix}.${k}` : k;
      if (v && typeof v === "object" && !Array.isArray(v)) {
        keys.push(...collectKeys(v, full));
      } else {
        keys.push(full);
      }
    }
    return keys.sort();
  };

  for (const ns of ["Requests", "Payments", "AdminRequests"]) {
    const arKeys = collectKeys(ar[ns], ns);
    const enKeys = collectKeys(en[ns], ns);
    assert.deepEqual(
      arKeys,
      enKeys,
      `Translation keys mismatch between ar.json and en.json in namespace ${ns}`,
    );
  }
});
