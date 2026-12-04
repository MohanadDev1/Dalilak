import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  ADMIN_REQUESTS_ERROR_CODES,
  createAdminEvidenceHoldSchema,
  createAdminResolveDisputeSchema,
  parseAdminRequestDetailRpcPayload,
  parseAdminRequestListRpcPayload,
  parseAdminRequestRpcError,
} from "../../src/features/admin/requests/lib/request-admin-schemas";
import {
  countValidActivePaymentMethods,
  hasValidActivePaymentMethod,
  isPaidRemoteCapableService,
  isValidActivePaymentMethod,
  validatePaymentMethodIdentifier,
} from "../../src/features/payments/lib/payment-method-validation";
import {
  evaluateRequestPaymentGate,
  fromMinorUnits,
  hasDuplicateActiveTransferReference,
  toMinorUnits,
} from "../../src/features/payments/lib/payment-gates";
import {
  providerPaymentMethodSchema,
  uploadPaymentReceiptFieldsSchema,
} from "../../src/features/payments/schemas";
import { openRequestDisputeSchema } from "../../src/features/requests/disputes/schemas";
import { createServiceRequestFormSchema } from "../../src/features/requests/lib/request-validation";
import { resolveNotificationHref } from "../../src/types/notification";
import type { ProviderPaymentMethodItem } from "../../src/types/payment";
import {
  canTransitionRequestStatus,
  getAllowedStatusTransitions,
} from "../../src/types/request-status";

const REPO_ROOT = process.cwd();

function readRepoFile(relativePath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relativePath), "utf8");
}

function collectKeyPaths(
  obj: unknown,
  prefix = "",
  out: Set<string> = new Set(),
): Set<string> {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return out;
  }
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const next = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      collectKeyPaths(v, next, out);
    } else {
      out.add(next);
    }
  }
  return out;
}

const MIGRATION_055 = readRepoFile(
  "supabase/migrations/20261204000055_wp03_transaction_lifecycle_remote_disputes.sql",
);
const AR_MESSAGES = JSON.parse(readRepoFile("messages/ar.json")) as Record<
  string,
  unknown
>;
const EN_MESSAGES = JSON.parse(readRepoFile("messages/en.json")) as Record<
  string,
  unknown
>;

function makePaymentMethod(
  overrides: Partial<ProviderPaymentMethodItem> = {},
): ProviderPaymentMethodItem {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    providerId: "22222222-2222-4222-8222-222222222222",
    methodType: "kuraimi",
    providerName: "بنك الكريمي",
    beneficiaryName: "أحمد محمد صالح",
    accountIdentifier: "301234567",
    accountLabel: "حاسب",
    currencyCode: "YER",
    instructions: null,
    isActive: true,
    sortOrder: 0,
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

describe("WP03 — 1. Remote Service Payment-Method Validation & Eligibility", () => {
  it("validates method-specific account/transfer identifiers including non-bank local channels", () => {
    // Al-Kuraimi account / Haseb
    assert.equal(validatePaymentMethodIdentifier("kuraimi", "301234567").valid, true);
    assert.equal(validatePaymentMethodIdentifier("kuraimi", "HASEB-301234").valid, true);
    assert.equal(validatePaymentMethodIdentifier("kuraimi", "123").valid, false);
    assert.equal(validatePaymentMethodIdentifier("kuraimi", "حساب-١٢٣").valid, false);

    // Yemeni banks / IBAN
    assert.equal(
      validatePaymentMethodIdentifier("yemeni_bank", "YE12TADH00001234567890").valid,
      true,
    );
    assert.equal(validatePaymentMethodIdentifier("yemeni_bank", "00123456").valid, true);
    assert.equal(validatePaymentMethodIdentifier("yemeni_bank", "12345").valid, false);

    // Exchange companies (remittance mobile/branch/name — NOT forced to bank account format)
    assert.equal(
      validatePaymentMethodIdentifier("exchange_company", "771234567").valid,
      true,
    );
    assert.equal(
      validatePaymentMethodIdentifier(
        "exchange_company",
        "حوالة باسم المستفيد - 771234567",
      ).valid,
      true,
    );
    assert.equal(validatePaymentMethodIdentifier("exchange_company", "12").valid, false);

    // Local transfer networks / mobile wallets (Jawali, Cash, OneCash, etc.)
    assert.equal(
      validatePaymentMethodIdentifier("local_network", "+967 771234567").valid,
      true,
    );
    assert.equal(
      validatePaymentMethodIdentifier("local_network", "JAWALI-771234567").valid,
      true,
    );
    assert.equal(validatePaymentMethodIdentifier("local_network", "12").valid, false);
  });

  it("rejects malformed identifiers in providerPaymentMethodSchema and counts only valid active methods", () => {
    const invalidKuraimi = providerPaymentMethodSchema.safeParse({
      methodType: "kuraimi",
      providerName: "بنك الكريمي",
      beneficiaryName: "أحمد علي",
      accountIdentifier: "123",
      currencyCode: "YER",
      isActive: true,
    });
    assert.equal(invalidKuraimi.success, false);

    const validExchange = providerPaymentMethodSchema.safeParse({
      methodType: "exchange_company",
      providerName: "شركة النجم للصرافة",
      beneficiaryName: "أحمد علي",
      accountIdentifier: "771234567 — استلام بالاسم",
      currencyCode: "YER",
      isActive: true,
    });
    assert.equal(validExchange.success, true);

    const methods = [
      makePaymentMethod({ isActive: false }),
      makePaymentMethod({ accountIdentifier: "12" }),
      makePaymentMethod({
        methodType: "local_network",
        accountIdentifier: "771234567",
        isActive: true,
      }),
    ];
    assert.equal(isValidActivePaymentMethod(methods[0]!), false);
    assert.equal(isValidActivePaymentMethod(methods[1]!), false);
    assert.equal(isValidActivePaymentMethod(methods[2]!), true);
    assert.equal(countValidActivePaymentMethods(methods), 1);
    assert.equal(hasValidActivePaymentMethod(methods), true);
    assert.equal(hasValidActivePaymentMethod(methods.slice(0, 2)), false);
  });

  it("identifies paid remote-capable services accurately (remote & both require method; free 0 fixed & in_person do not)", () => {
    assert.equal(isPaidRemoteCapableService("remote", 15000), true);
    assert.equal(isPaidRemoteCapableService("both", null), true);
    assert.equal(isPaidRemoteCapableService("remote", 0), false);
    assert.equal(isPaidRemoteCapableService("in_person", 25000), false);
  });

  it("enforces remote payment method & stage-scoped RLS in Migration 055 while preserving providers:read", () => {
    assert.match(
      MIGRATION_055,
      /CREATE OR REPLACE FUNCTION public\.is_valid_provider_payment_method_identifier/,
    );
    assert.match(
      MIGRATION_055,
      /CREATE OR REPLACE FUNCTION public\.provider_has_valid_active_payment_method/,
    );
    assert.match(
      MIGRATION_055,
      /PROVIDER_NOT_ELIGIBLE_PUBLISH:remote_payment_method_required/,
    );
    assert.match(MIGRATION_055, /REMOTE_PAYMENT_METHOD_REQUIRED/);
    assert.match(
      MIGRATION_055,
      /CREATE POLICY "provider_payment_methods_select_authorized"[\s\S]*public\.can_read_admin_payments\(\)[\s\S]*public\.has_admin_permission\('providers:read'\)[\s\S]*sr\.agreement_is_free = false[\s\S]*sr\.agreement_status = 'approved'/,
    );
  });
});

describe("WP03 — 2. Conditional Location Validation (Remote vs On-Site)", () => {
  const schema = createServiceRequestFormSchema({
    descriptionRequired: "desc required",
    descriptionMinLength: "desc min",
    descriptionMaxLength: "desc max",
    locationRequired: "location required",
  });

  it("allows omitted or blank location for remote requests while requiring location for in_person and both", () => {
    const base = {
      service_id: "11111111-1111-4111-8111-111111111111",
      provider_id: "22222222-2222-4222-8222-222222222222",
    };

    const remoteEmpty = schema.safeParse({
      ...base,
      description: "أحتاج تصميم شعار وهوية بصرية كاملة عن بُعد.",
      delivery_type: "remote",
      location: "",
    });
    assert.equal(remoteEmpty.success, true);

    const remoteMissing = schema.safeParse({
      ...base,
      description: "أحتاج جلسة استشارية برمجية عن بُعد لمدة ساعتين.",
      delivery_type: "remote",
    });
    assert.equal(remoteMissing.success, true);

    const inPersonMissing = schema.safeParse({
      ...base,
      description: "أحتاج صيانة شبكة كهربائية داخل المنزل.",
      delivery_type: "in_person",
      location: "",
    });
    assert.equal(inPersonMissing.success, false);

    const bothMissing = schema.safeParse({
      ...base,
      description: "أحتاج تدريب مرن حضوري أو أونلاين على المحاسبة.",
      delivery_type: "both",
      location: " ",
    });
    assert.equal(bothMissing.success, false);

    const inPersonValid = schema.safeParse({
      ...base,
      description: "أحتاج صيانة شبكة كهربائية داخل المنزل.",
      delivery_type: "in_person",
      location: "صنعاء — السبعين",
    });
    assert.equal(inPersonValid.success, true);
  });

  it("hides location controls & never requests GPS in RequestForm, stores NULL for remote in server & DB", () => {
    const requestFormSrc = readRepoFile(
      "src/features/requests/components/request-form.tsx",
    );
    const requestActionsSrc = readRepoFile(
      "src/features/requests/actions/request-actions.ts",
    );

    assert.doesNotMatch(requestFormSrc, /navigator\.geolocation/);
    assert.match(requestFormSrc, /isLocationRequired/);
    assert.match(requestFormSrc, /effectiveLocation = isRemoteSelected[\s\S]*\?\s*null/);
    assert.match(
      requestActionsSrc,
      /values\.delivery_type === "remote"[\s\S]*\?\s*null/,
    );
    assert.match(MIGRATION_055, /LOCATION_REQUIRED_FOR_ONSITE/);
    assert.match(
      MIGRATION_055,
      /IF NEW\.delivery_type = 'remote' THEN[\s\S]*NEW\.location := v_clean_location/,
    );
  });
});

describe("WP03 — 3. Authoritative 8-State Transaction State Machine", () => {
  it("blocks provider self-completion and premature direct completion across all statuses", () => {
    const allStatuses = [
      "pending",
      "accepted",
      "in_progress",
      "delivered",
      "revision_requested",
      "completed",
      "rejected",
      "cancelled",
    ] as const;

    for (const status of allStatuses) {
      assert.equal(
        canTransitionRequestStatus(status, "completed", "provider"),
        false,
        `Provider must NEVER complete an order from ${status}`,
      );
      assert.equal(
        getAllowedStatusTransitions(status, "provider").includes("completed"),
        false,
      );
    }

    // Direct accepted -> completed and in_progress -> completed must be blocked for everyone
    assert.equal(
      canTransitionRequestStatus("accepted", "completed", "customer"),
      false,
    );
    assert.equal(
      canTransitionRequestStatus("in_progress", "completed", "customer"),
      false,
    );
    assert.equal(
      canTransitionRequestStatus("revision_requested", "completed", "customer"),
      false,
    );

    // Normal valid path
    assert.equal(canTransitionRequestStatus("pending", "accepted", "provider"), true);
    assert.equal(canTransitionRequestStatus("pending", "rejected", "provider"), true);
    assert.equal(canTransitionRequestStatus("pending", "cancelled", "customer"), true);
    assert.equal(
      canTransitionRequestStatus("accepted", "in_progress", "provider"),
      true,
    );
    assert.equal(
      canTransitionRequestStatus("in_progress", "delivered", "provider"),
      true,
    );
    assert.equal(
      canTransitionRequestStatus("delivered", "revision_requested", "customer"),
      true,
    );
    assert.equal(
      canTransitionRequestStatus("revision_requested", "in_progress", "provider"),
      true,
    );
    assert.equal(
      canTransitionRequestStatus("delivered", "completed", "customer"),
      true,
    );
  });

  it("enforces dispute hold blocking in DB completion RPC and trigger, with zero auto-completion on timeout", () => {
    assert.match(
      MIGRATION_055,
      /CREATE OR REPLACE FUNCTION public\.confirm_request_delivery_and_complete[\s\S]*DISPUTE_HOLD_ACTIVE/,
    );
    assert.match(
      MIGRATION_055,
      /CREATE OR REPLACE FUNCTION public\.validate_service_request_status_transition[\s\S]*DISPUTE_HOLD_ACTIVE/,
    );

    // Ensure cron route NEVER auto-completes delivered orders
    const cronRoute = readRepoFile(
      "src/app/api/cron/cancel-expired-requests/route.ts",
    );
    assert.doesNotMatch(cronRoute, /status.*completed/i);
  });
});

describe("WP03 — 4. Financial Agreement, Exact Decimal Arithmetic & Two-Sided Confirmation", () => {
  it("uses exact integer minor-unit arithmetic without floating-point drift", () => {
    assert.equal(toMinorUnits("0.1"), 10);
    assert.equal(toMinorUnits("0.2"), 20);
    assert.equal(fromMinorUnits(10 + 20), 0.3);

    const gate = evaluateRequestPaymentGate({
      requestId: "req-1",
      agreedAmount: "100.00",
      agreedCurrency: "USD",
      paymentTiming: "partial_deposit",
      upfrontRequiredAmount: "30.33",
      agreementStatus: "approved",
      agreementVersion: 1,
      agreementIsFree: false,
      receipts: [
        // Exact deposit confirmed
        {
          requestId: "req-1",
          status: "confirmed",
          transferredAmount: "30.33",
          currencyCode: "USD",
          agreementVersion: 1,
        },
        // Pending balance does NOT count toward completion!
        {
          requestId: "req-1",
          status: "pending_review",
          transferredAmount: "69.67",
          currencyCode: "USD",
          agreementVersion: 1,
        },
        // Cross-order receipt MUST be ignored!
        {
          requestId: "req-OTHER",
          status: "confirmed",
          transferredAmount: "999.00",
          currencyCode: "USD",
          agreementVersion: 1,
        },
        // Wrong currency MUST be ignored!
        {
          requestId: "req-1",
          status: "confirmed",
          transferredAmount: "50000",
          currencyCode: "YER",
          agreementVersion: 1,
        },
      ],
    });

    assert.equal(gate.confirmedAmount, 30.33);
    assert.equal(gate.pendingReviewAmount, 69.67);
    assert.equal(gate.remainingAmount, 69.67);
    assert.equal(gate.mismatchedCurrencyConfirmedCount, 1);
    assert.equal(gate.canStartExecution, true);
    assert.equal(gate.canCompleteOrder, false);
    assert.equal(gate.completeBlockReason, "full_payment_required");

    // Once remaining balance is confirmed -> exact 100.00 -> completion unlocked
    const completedGate = evaluateRequestPaymentGate({
      requestId: "req-1",
      agreedAmount: "100.00",
      agreedCurrency: "USD",
      paymentTiming: "partial_deposit",
      upfrontRequiredAmount: "30.33",
      agreementStatus: "approved",
      agreementVersion: 1,
      agreementIsFree: false,
      receipts: [
        {
          requestId: "req-1",
          status: "confirmed",
          transferredAmount: "30.33",
          currencyCode: "USD",
          agreementVersion: 1,
        },
        {
          requestId: "req-1",
          status: "confirmed",
          transferredAmount: "69.67",
          currencyCode: "USD",
          agreementVersion: 1,
        },
      ],
    });
    assert.equal(completedGate.confirmedAmount, 100);
    assert.equal(completedGate.remainingAmount, 0);
    assert.equal(completedGate.canCompleteOrder, true);
  });

  it("requires explicit customer transferSentConfirmed declaration and detects duplicate references", () => {
    const missingDecl = uploadPaymentReceiptFieldsSchema.safeParse({
      requestId: "11111111-1111-4111-8111-111111111111",
      transferredAmount: 5000,
      currencyCode: "YER",
      transferChannelName: "بنك الكريمي",
      transferDate: "2026-12-04",
      senderName: "خالد سعيد",
      transferReference: "KRM-998877",
      transferSentConfirmed: false,
    });
    assert.equal(missingDecl.success, false);

    const validDecl = uploadPaymentReceiptFieldsSchema.safeParse({
      requestId: "11111111-1111-4111-8111-111111111111",
      transferredAmount: 5000,
      currencyCode: "YER",
      transferChannelName: "بنك الكريمي",
      transferDate: "2026-12-04",
      senderName: "خالد سعيد",
      transferReference: "KRM-998877",
      transferSentConfirmed: true,
    });
    assert.equal(validDecl.success, true);

    assert.equal(
      hasDuplicateActiveTransferReference(
        [
          {
            providerId: "prov-1",
            transferChannelName: "بنك الكريمي",
            transferReference: "KRM-998877",
            currencyCode: "YER",
            status: "confirmed",
          },
        ],
        {
          providerId: "prov-1",
          transferChannelName: "بنك الكريمي",
          transferReference: " krm-998877 ",
          currencyCode: "YER",
        },
      ),
      true,
    );

    assert.match(MIGRATION_055, /customer_transfer_confirmed_at/);
    assert.match(MIGRATION_055, /STAGED_RECEIPT_MISSING/);
  });
});

describe("WP03 — 5. Mandatory Arabic Completion Labels & 100% AR/EN i18n Parity", () => {
  it("contains exact required Arabic strings for completion request and awaiting customer confirmation", () => {
    const requestsAr = AR_MESSAGES.Requests as Record<string, unknown>;
    const deliveryAr = requestsAr.delivery as Record<string, unknown>;
    const journeyAr = requestsAr.journey as Record<string, unknown>;
    const paymentsAr = AR_MESSAGES.Payments as Record<string, unknown>;
    const requestPanelAr = paymentsAr.requestPanel as Record<string, unknown>;

    assert.equal(deliveryAr.submitDeliveryButton, "إرسال طلب إتمام الخدمة");
    assert.equal(deliveryAr.goToSubmitDeliveryButton, "إرسال طلب إتمام الخدمة");
    assert.equal(
      requestsAr.statusDeliveredProvider,
      "تم التسليم — بانتظار تأكيد العميل",
    );
    assert.ok(
      String(journeyAr.nextStepProviderDelivered).includes(
        "تم التسليم — بانتظار تأكيد العميل",
      ),
    );
    // Explicit non-escrow / non-bank-verification disclosure
    assert.match(String(requestPanelAr.independentTrackNotice), /Escrow|حجز أموال/);
  });

  it("maintains 100% recursive key parity between messages/ar.json and messages/en.json", () => {
    const arKeys = collectKeyPaths(AR_MESSAGES);
    const enKeys = collectKeyPaths(EN_MESSAGES);

    const missingInEn = [...arKeys].filter((k) => !enKeys.has(k));
    const missingInAr = [...enKeys].filter((k) => !arKeys.has(k));

    assert.deepEqual(
      missingInEn,
      [],
      `Keys missing in messages/en.json: ${missingInEn.join(", ")}`,
    );
    assert.deepEqual(
      missingInAr,
      [],
      `Keys missing in messages/ar.json: ${missingInAr.join(", ")}`,
    );
  });
});

describe("WP03 — 6. Ephemeral Chat Hold Integration & Dispute Oversight Boundaries", () => {
  it("defers temporary chat deletion while an active dispute or evidence-preservation hold exists", () => {
    const purgeMatch = MIGRATION_055.match(
      /CREATE OR REPLACE FUNCTION public\.purge_ephemeral_order_chat_on_close[\s\S]*?REVOKE ALL ON FUNCTION public\.purge_ephemeral_order_chat_on_close/,
    );
    assert.ok(purgeMatch, "Migration 055 must update purge_ephemeral_order_chat_on_close");
    const body = purgeMatch[0];
    assert.match(body, /has_active_dispute/);
    assert.match(body, /evidence_preservation_hold/);
    assert.match(body, /preserve_evidence_hold = true/);
    assert.match(body, /DELETE FROM public\.request_messages/);
    assert.doesNotMatch(body, /DELETE FROM public\.payment_receipts/);
    assert.doesNotMatch(body, /DELETE FROM public\.request_deliveries/);
    assert.doesNotMatch(body, /DELETE FROM public\.request_disputes/);
    assert.doesNotMatch(body, /DELETE FROM public\.request_status_history/);
  });

  it("validates dispute schemas, admin RPC error parsing, payload mappers, and directional notifications", () => {
    assert.equal(
      openRequestDisputeSchema.safeParse({
        requestId: "11111111-1111-4111-8111-111111111111",
        reasonCategory: "delivery_quality",
        summary: "short",
      }).success,
      false,
    );
    assert.equal(
      openRequestDisputeSchema.safeParse({
        requestId: "11111111-1111-4111-8111-111111111111",
        reasonCategory: "delivery_quality",
        summary: "الملفات المسلّمة ناقصة ولم تشمل النسخة النهائية المتفق عليها.",
      }).success,
      true,
    );

    const resolveSchema = createAdminResolveDisputeSchema({
      invalidId: "bad id",
      noteRequired: "req",
      noteMinLength: "min",
      noteMaxLength: "max",
    });
    assert.equal(
      resolveSchema.safeParse({
        disputeId: "11111111-1111-4111-8111-111111111111",
        resolutionOutcome: "resume_normal_workflow",
        resolutionNote: "تمت مراجعة أدلة التسليم والاتفاق بين الطرفين واستئناف الطلب.",
        keepEvidenceHold: false,
      }).success,
      true,
    );

    const holdSchema = createAdminEvidenceHoldSchema({
      invalidId: "bad id",
      noteRequired: "req",
      noteMinLength: "min",
      noteMaxLength: "max",
    });
    assert.equal(
      holdSchema.safeParse({
        requestId: "11111111-1111-4111-8111-111111111111",
        hold: true,
        reason: "تفعيل حجز الأدلة لحين استكمال المراجعة الإدارية.",
      }).success,
      true,
    );

    assert.equal(
      parseAdminRequestRpcError("CONFLICT_OF_INTEREST: same user").code,
      ADMIN_REQUESTS_ERROR_CODES.CONFLICT_OF_INTEREST,
    );
    assert.equal(
      parseAdminRequestRpcError("ACTIVE_DISPUTE_REQUIRES_HOLD: still open").code,
      ADMIN_REQUESTS_ERROR_CODES.ACTIVE_DISPUTE_REQUIRES_HOLD,
    );
    assert.equal(
      parseAdminRequestRpcError("PAYMENT_GATE_BLOCKED: full_payment_required").code,
      ADMIN_REQUESTS_ERROR_CODES.PAYMENT_GATE_BLOCKED,
    );

    const listParsed = parseAdminRequestListRpcPayload(
      {
        items: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            status: "delivered",
            delivery_type: "remote",
            description: "Remote design",
            agreed_amount: 100,
            agreed_currency: "USD",
            payment_timing: "upfront_full",
            agreement_status: "approved",
            payment_status: "confirmed",
            receipts_count: 1,
            pending_receipts_count: 0,
            deliveries_count: 1,
            disputes_count: 1,
            has_active_dispute: true,
            evidence_preservation_hold: true,
            created_at: "2026-12-04T00:00:00Z",
            updated_at: "2026-12-04T01:00:00Z",
          },
        ],
        total_count: 1,
        stats: { total: 1, delivered: 1, active_disputes: 1, evidence_holds: 1 },
      },
      1,
      20,
    );
    assert.ok(listParsed);
    assert.equal(listParsed.stats.activeDisputes, 1);
    assert.equal(listParsed.stats.evidenceHolds, 1);
    assert.equal(listParsed.items[0]?.hasActiveDispute, true);

    const detailParsed = parseAdminRequestDetailRpcPayload({
      id: "11111111-1111-4111-8111-111111111111",
      status: "delivered",
      description: "Remote design",
      delivery_type: "remote",
      created_at: "2026-12-04T00:00:00Z",
      updated_at: "2026-12-04T01:00:00Z",
      completed_at: null,
      completed_by: null,
      completed_by_name: null,
      has_active_dispute: true,
      evidence_preservation_hold: true,
      active_dispute_id: "33333333-3333-4333-8333-333333333333",
      payment: {
        agreed_amount: 100,
        agreed_currency: "USD",
        payment_timing: "upfront_full",
        agreement_status: "approved",
        agreement_version: 1,
        agreement_is_free: false,
        overall_status: "confirmed",
        payment_gate: {
          agreement_status: "approved",
          agreement_version: 1,
          agreement_is_free: false,
          agreement_locked: true,
          payment_timing: "upfront_full",
          agreed_currency: "USD",
          total_agreed_amount: 100,
          upfront_required_amount: 100,
          confirmed_amount: 100,
          pending_review_amount: 0,
          remaining_amount: 0,
          remaining_before_start: 0,
          mismatched_currency_confirmed_count: 0,
          can_start_execution: true,
          can_complete_order: true,
        },
        receipts: [
          {
            id: "44444444-4444-4444-8444-444444444444",
            sender_name: "Customer",
            transfer_channel_name: "Kuraimi",
            transferred_amount: 100,
            currency_code: "USD",
            transfer_date: "2026-12-04",
            customer_transfer_confirmed_at: "2026-12-04T00:10:00Z",
            receipt_file_name: "slip.png",
            receipt_mime_type: "image/png",
            receipt_file_size: 2048,
            status: "confirmed",
            created_at: "2026-12-04T00:10:00Z",
          },
        ],
      },
      disputes: [
        {
          id: "33333333-3333-4333-8333-333333333333",
          request_id: "11111111-1111-4111-8111-111111111111",
          opened_by: "55555555-5555-4555-8555-555555555555",
          opened_by_name: "Customer",
          opened_by_role: "customer",
          reason_category: "delivery_quality",
          summary: "Issue with delivered logo files.",
          status: "open",
          preserve_evidence_hold: true,
          created_at: "2026-12-04T00:30:00Z",
          updated_at: "2026-12-04T00:30:00Z",
        },
      ],
    });

    assert.ok(detailParsed);
    assert.equal(detailParsed.hasActiveDispute, true);
    assert.equal(detailParsed.payment.paymentGate?.canCompleteOrder, true);
    assert.equal(
      detailParsed.payment.receipts[0]?.customerTransferConfirmedAt,
      "2026-12-04T00:10:00Z",
    );
    assert.equal(detailParsed.disputes?.length, 1);

    // Directional dispute notifications route each party to their own dashboard
    assert.equal(
      resolveNotificationHref({
        type: "dispute_opened_for_customer",
        related_entity_id: "req-99",
      }),
      "/customer/requests/req-99",
    );
    assert.equal(
      resolveNotificationHref({
        type: "dispute_opened_for_provider",
        related_entity_id: "req-99",
      }),
      "/provider/requests/req-99",
    );
    assert.equal(
      resolveNotificationHref({
        type: "dispute_resolved_for_customer",
        related_entity_id: "req-99",
      }),
      "/customer/requests/req-99",
    );
    assert.equal(
      resolveNotificationHref({
        type: "dispute_resolved_for_provider",
        related_entity_id: "req-99",
      }),
      "/provider/requests/req-99",
    );

    // Admin payments actions remain strictly read-only (no receipt confirmation mutations!)
    const adminPaymentActions = readRepoFile(
      "src/features/admin/payments/actions/payment-admin-actions.ts",
    );
    assert.doesNotMatch(adminPaymentActions, /\.update\(/);
    assert.doesNotMatch(adminPaymentActions, /\.insert\(/);
    assert.doesNotMatch(adminPaymentActions, /\.delete\(/);
    assert.doesNotMatch(adminPaymentActions, /confirm.*receipt|reject.*receipt/i);
  });
});
