import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { ADMIN_PERMISSIONS } from "@/features/admin/constants";
import { hasAdminPermission } from "@/features/admin/lib/admin-rbac";
import { resolveAdminRouteMeta } from "@/features/admin/lib/admin-shell-helpers";
import { normalizePermissionsForRole } from "@/features/admin/roles/lib/role-admin-schemas";
import {
  DEFAULT_TRUST_ENFORCEMENT_POLICY,
  DEFAULT_TRUST_THRESHOLDS,
  TRUST_VIOLATION_CATEGORIES,
} from "@/features/trust/constants";
import {
  adminApproveTrustViolationSchema,
  adminDecideTrustAppealSchema,
  adminRecordTrustViolationSchema,
  adminReverseTrustViolationSchema,
  requestTrustViolationAppealSchema,
  trustThresholdsSchema,
  updateTrustPolicySchema,
} from "@/features/trust/schemas";
import {
  calculateActiveViolationPoints,
  computeProviderTransactionSuccessMetric,
  evaluateCapabilityAgainstRestrictions,
  resolveProgressiveEnforcementTier,
  type ActiveRestrictionRecord,
  type TransactionSuccessCandidate,
} from "@/features/trust/trust-engine";
import { resolveNotificationHref } from "@/types/notification";
import type { TrustRestrictionType } from "@/types/trust";

const ROOT = process.cwd();

function makeTx(
  overrides: Partial<TransactionSuccessCandidate> & { id: string },
): TransactionSuccessCandidate {
  return {
    providerId: "prov-1",
    providerUserId: "user-prov-1",
    customerId: `cust-${overrides.id}`,
    serviceId: "svc-1",
    status: "completed",
    hasActiveDispute: false,
    providerAttributableFailure: false,
    excludeFromTrustMetrics: false,
    finalizedAtIso: "2026-11-15T10:00:00.000Z",
    ...overrides,
  };
}

describe("WP06 — Authoritative Transaction Success Rate Engine", () => {
  it("returns null success rate below minimum sample size (10) so new accounts never show misleading 100%", () => {
    const nineCompleted = Array.from({ length: 9 }, (_, i) =>
      makeTx({ id: String(i + 1) }),
    );
    const res = computeProviderTransactionSuccessMetric({
      transactions: nineCompleted,
    });

    assert.equal(res.successfulCount, 9);
    assert.equal(res.providerFailureCount, 0);
    assert.equal(res.eligibleFinalizedCount, 9);
    assert.equal(res.minSampleSize, 10);
    assert.equal(res.hasSufficientSample, false);
    assert.equal(res.successRatePercent, null);
    assert.equal(res.calculationPeriod, "all_time");
  });

  it("handles zero transactions safely without division by zero", () => {
    const res = computeProviderTransactionSuccessMetric({ transactions: [] });
    assert.equal(res.successfulCount, 0);
    assert.equal(res.eligibleFinalizedCount, 0);
    assert.equal(res.hasSufficientSample, false);
    assert.equal(res.successRatePercent, null);
  });

  it("computes accurate percentage once minimum sample size is reached, including provider-attributable failures only", () => {
    const txs: TransactionSuccessCandidate[] = [
      ...Array.from({ length: 9 }, (_, i) => makeTx({ id: `ok-${i}` })),
      makeTx({
        id: "fail-1",
        status: "cancelled",
        providerAttributableFailure: true,
      }),
      // Excluded records:
      makeTx({ id: "pending-1", status: "pending" }),
      makeTx({ id: "active-1", status: "in_progress" }),
      makeTx({ id: "delivered-1", status: "delivered" }),
      makeTx({ id: "rejected-1", status: "rejected" }), // ordinary pre-acceptance rejection excluded
      makeTx({
        id: "neutral-cancel-1",
        status: "cancelled",
        providerAttributableFailure: false, // neutral/customer cancellation excluded
      }),
      makeTx({
        id: "active-dispute-1",
        status: "completed",
        hasActiveDispute: true, // unresolved dispute excluded
      }),
      makeTx({
        id: "flagged-fraud-1",
        status: "completed",
        excludeFromTrustMetrics: true, // flagged fraudulent order excluded
      }),
      makeTx({
        id: "self-order-1",
        customerId: "user-prov-1", // self-order excluded
        status: "completed",
      }),
    ];

    const res = computeProviderTransactionSuccessMetric({ transactions: txs });
    assert.equal(res.successfulCount, 9);
    assert.equal(res.providerFailureCount, 1);
    assert.equal(res.eligibleFinalizedCount, 10);
    assert.equal(res.hasSufficientSample, true);
    assert.equal(res.successRatePercent, 90);
  });

  it("deduplicates same-day repeated completions by the exact same customer+service to resist metric padding", () => {
    const padded = Array.from({ length: 12 }, (_, i) =>
      makeTx({
        id: `dup-${i}`,
        customerId: "same-customer",
        serviceId: "same-service",
        finalizedAtIso: "2026-11-20T12:00:00.000Z",
      }),
    );

    const res = computeProviderTransactionSuccessMetric({
      transactions: padded,
    });
    assert.equal(res.successfulCount, 1);
    assert.equal(res.eligibleFinalizedCount, 1);
    assert.equal(res.hasSufficientSample, false);
    assert.equal(res.successRatePercent, null);
  });

  it("supports configurable rolling window periods cleanly", () => {
    const nowMs = Date.parse("2026-12-01T00:00:00.000Z");
    const txs: TransactionSuccessCandidate[] = [
      // 4 recent completions inside 90d window
      ...Array.from({ length: 4 }, (_, i) =>
        makeTx({
          id: `recent-${i}`,
          finalizedAtIso: "2026-11-10T10:00:00.000Z",
        }),
      ),
      // 1 old failure outside 90d window
      makeTx({
        id: "old-fail",
        status: "cancelled",
        providerAttributableFailure: true,
        finalizedAtIso: "2026-01-01T10:00:00.000Z",
      }),
    ];

    const res = computeProviderTransactionSuccessMetric({
      transactions: txs,
      minSampleSize: 4,
      windowDays: 90,
      nowMs,
    });

    assert.equal(res.calculationPeriod, "rolling_90d");
    assert.equal(res.successfulCount, 4);
    assert.equal(res.providerFailureCount, 0);
    assert.equal(res.successRatePercent, 100);
  });
});

describe("WP06 — Append-Only Violation Ledger, Active Points & Progressive Enforcement", () => {
  it("calculates active violation points excluding pending_approval, rejected, overturned, and expired entries, and subtracts reversals", () => {
    const nowMs = Date.parse("2026-12-01T00:00:00.000Z");
    const total = calculateActiveViolationPoints(
      [
        {
          entryKind: "violation",
          approvalStatus: "approved",
          appealStatus: "none",
          points: 25,
          expiresAtIso: "2027-06-01T00:00:00.000Z",
        },
        {
          entryKind: "violation",
          approvalStatus: "pending_approval", // awaiting trust:approve
          appealStatus: "none",
          points: 40,
          expiresAtIso: "2027-06-01T00:00:00.000Z",
        },
        {
          entryKind: "violation",
          approvalStatus: "rejected",
          appealStatus: "none",
          points: 45,
          expiresAtIso: "2027-06-01T00:00:00.000Z",
        },
        {
          entryKind: "violation",
          approvalStatus: "approved",
          appealStatus: "overturned",
          points: 15,
          expiresAtIso: "2027-06-01T00:00:00.000Z",
        },
        {
          entryKind: "violation",
          approvalStatus: "approved",
          appealStatus: "none",
          points: 30,
          expiresAtIso: "2026-11-01T00:00:00.000Z", // expired
        },
        {
          entryKind: "reversal",
          approvalStatus: "approved",
          appealStatus: "none",
          points: -10,
          expiresAtIso: null,
        },
      ],
      nowMs,
    );

    assert.equal(total, 15);
  });

  it("floors negative reversal totals at 0", () => {
    const total = calculateActiveViolationPoints([
      {
        entryKind: "reversal",
        approvalStatus: "approved",
        appealStatus: "none",
        points: -40,
        expiresAtIso: null,
      },
    ]);
    assert.equal(total, 0);
  });

  it("maps progressive thresholds accurately across all 6 tiers", () => {
    assert.equal(resolveProgressiveEnforcementTier(0), "normal");
    assert.equal(resolveProgressiveEnforcementTier(9), "normal");
    assert.equal(resolveProgressiveEnforcementTier(10), "formal_warning");
    assert.equal(resolveProgressiveEnforcementTier(19), "formal_warning");
    assert.equal(resolveProgressiveEnforcementTier(20), "targeted_restriction");
    assert.equal(resolveProgressiveEnforcementTier(39), "targeted_restriction");
    assert.equal(resolveProgressiveEnforcementTier(40), "transaction_restriction");
    assert.equal(resolveProgressiveEnforcementTier(59), "transaction_restriction");
    assert.equal(resolveProgressiveEnforcementTier(60), "temporary_suspension");
    assert.equal(resolveProgressiveEnforcementTier(79), "temporary_suspension");
    assert.equal(resolveProgressiveEnforcementTier(80), "elevated_review");
    assert.equal(resolveProgressiveEnforcementTier(140), "elevated_review");
  });

  it("validates strictly increasing policy thresholds and rejects malformed inputs", () => {
    assert.equal(
      trustThresholdsSchema.safeParse(DEFAULT_TRUST_THRESHOLDS).success,
      true,
    );
    assert.equal(
      trustThresholdsSchema.safeParse({
        ...DEFAULT_TRUST_THRESHOLDS,
        warningMax: 9, // not > normalMax
      }).success,
      false,
    );
    assert.equal(
      updateTrustPolicySchema.safeParse({
        minSampleSize: 10,
        successRateWindowDays: null,
        appealWindowDays: 14,
        thresholds: DEFAULT_TRUST_THRESHOLDS,
      }).success,
      true,
    );
    assert.equal(
      requestTrustViolationAppealSchema.safeParse({
        entryId: "11111111-1111-4111-8111-111111111111",
        appealReason: "short",
      }).success,
      false,
    );
    assert.equal(
      adminRecordTrustViolationSchema.safeParse({
        subjectUserId: "11111111-1111-4111-8111-111111111111",
        roleContext: "provider",
        violationCategory: "repeated_intentional_non_delivery",
        evidenceReference: "DISP-2026-001",
        findingsSummary: "Documented repeated intentional non-delivery across resolved disputes.",
        participantVisibleReason: "Confirmed repeated non-delivery following resolved order review.",
      }).success,
      true,
    );
    assert.equal(
      adminApproveTrustViolationSchema.safeParse({
        entryId: "11111111-1111-4111-8111-111111111111",
        decision: "approved",
        reason: "Reviewed evidence and confirmed severe finding.",
      }).success,
      true,
    );
    assert.equal(
      adminReverseTrustViolationSchema.safeParse({
        entryId: "11111111-1111-4111-8111-111111111111",
        reversalReason: "Reversing points following verified new delivery documentation.",
      }).success,
      true,
    );
    assert.equal(
      adminDecideTrustAppealSchema.safeParse({
        entryId: "11111111-1111-4111-8111-111111111111",
        appealDecision: "overturned",
        decisionNote: "Independent reviewer overturned violation and credited points back.",
      }).success,
      true,
    );
  });

  it("enforces user-scoped capabilities across customer/provider modes, respects expiration, and preserves unrelated capabilities", () => {
    const nowMs = Date.parse("2026-12-01T12:00:00.000Z");
    const activeTransactionHold: ActiveRestrictionRecord = {
      id: "r-1",
      restrictionType: "restrict_new_transactions",
      source: "progressive_engine",
      isActive: true,
      startsAtIso: "2026-12-01T00:00:00.000Z",
      expiresAtIso: "2026-12-15T00:00:00.000Z",
    };

    // Blocks BOTH customer request creation AND provider order acceptance (mode switching cannot evade)
    assert.equal(
      evaluateCapabilityAgainstRestrictions({
        capability: "create_service_request",
        restrictions: [activeTransactionHold],
        nowMs,
      }).allowed,
      false,
    );
    assert.equal(
      evaluateCapabilityAgainstRestrictions({
        capability: "accept_order",
        restrictions: [activeTransactionHold],
        nowMs,
      }).allowed,
      false,
    );

    // Does NOT block messaging on existing transactions under a new-transactions restriction
    assert.equal(
      evaluateCapabilityAgainstRestrictions({
        capability: "send_message",
        restrictions: [activeTransactionHold],
        nowMs,
      }).allowed,
      true,
    );

    // Expired temporary restriction is automatically ignored after expiry
    const expiredRestriction: ActiveRestrictionRecord = {
      ...activeTransactionHold,
      expiresAtIso: "2026-11-30T23:59:59.000Z",
    };
    assert.equal(
      evaluateCapabilityAgainstRestrictions({
        capability: "create_service_request",
        restrictions: [expiredRestriction],
        nowMs,
      }).allowed,
      true,
    );

    // Non-expiring elevated review hold stays enforced
    const elevatedHold: ActiveRestrictionRecord = {
      id: "r-2",
      restrictionType: "elevated_review_hold",
      source: "manual_admin",
      isActive: true,
      startsAtIso: "2026-11-01T00:00:00.000Z",
      expiresAtIso: null,
    };
    assert.equal(
      evaluateCapabilityAgainstRestrictions({
        capability: "publish_service",
        restrictions: [elevatedHold],
        nowMs,
      }).allowed,
      false,
    );
  });
});

describe("WP06 — Granular Opt-In Trust RBAC & Notification Routing", () => {
  it("NEVER grants trust:read, trust:manage, or trust:approve by default to generic admin or support_admin", () => {
    const genericAdmin = {
      role: "admin" as const,
      permissions: ["all", "*"],
      isActive: true,
      isLegacyProfileAdmin: false,
    };
    assert.equal(hasAdminPermission(genericAdmin, ADMIN_PERMISSIONS.TRUST_READ), false);
    assert.equal(hasAdminPermission(genericAdmin, ADMIN_PERMISSIONS.TRUST_MANAGE), false);
    assert.equal(hasAdminPermission(genericAdmin, ADMIN_PERMISSIONS.TRUST_APPROVE), false);

    const genericSupport = {
      role: "support_admin" as const,
      permissions: ["users:read", "disputes:read"],
      isActive: true,
    };
    assert.equal(hasAdminPermission(genericSupport, ADMIN_PERMISSIONS.TRUST_READ), false);

    // Explicit opt-in with within-domain hierarchy
    const trustApprover = {
      role: "admin" as const,
      permissions: ["all", ADMIN_PERMISSIONS.TRUST_APPROVE],
      isActive: true,
      isLegacyProfileAdmin: false,
    };
    assert.equal(hasAdminPermission(trustApprover, ADMIN_PERMISSIONS.TRUST_APPROVE), true);
    assert.equal(hasAdminPermission(trustApprover, ADMIN_PERMISSIONS.TRUST_MANAGE), true);
    assert.equal(hasAdminPermission(trustApprover, ADMIN_PERMISSIONS.TRUST_READ), true);

    const trustManager = {
      role: "support_admin" as const,
      permissions: [ADMIN_PERMISSIONS.TRUST_MANAGE],
      isActive: true,
    };
    assert.equal(hasAdminPermission(trustManager, ADMIN_PERMISSIONS.TRUST_READ), true);
    assert.equal(hasAdminPermission(trustManager, ADMIN_PERMISSIONS.TRUST_MANAGE), true);
    assert.equal(hasAdminPermission(trustManager, ADMIN_PERMISSIONS.TRUST_APPROVE), false);

    // Super admin retains full clearance
    const superAdmin = {
      role: "super_admin" as const,
      permissions: ["*"],
      isActive: true,
    };
    assert.equal(hasAdminPermission(superAdmin, ADMIN_PERMISSIONS.TRUST_APPROVE), true);

    // Admin permission normalization keeps explicit opt-in trust permissions
    const norm = normalizePermissionsForRole("admin", [
      ADMIN_PERMISSIONS.TRUST_READ,
      ADMIN_PERMISSIONS.TRUST_APPROVE,
    ]);
    assert.equal(norm.ok, true);
    if (norm.ok) {
      assert.ok(norm.permissions.includes(ADMIN_PERMISSIONS.TRUST_READ));
      assert.ok(norm.permissions.includes(ADMIN_PERMISSIONS.TRUST_APPROVE));
    }
  });

  it("routes all 4 trust notifications to /customer/trust-center even without related_entity_id", () => {
    const types = [
      "trust_violation_finalized",
      "trust_restriction_started",
      "trust_restriction_expired",
      "trust_appeal_resolved",
    ] as const;

    for (const type of types) {
      assert.equal(
        resolveNotificationHref({ type, related_entity_id: null }),
        "/customer/trust-center",
      );
      assert.equal(
        resolveNotificationHref({ type, related_entity_id: "entry-1" }),
        "/customer/trust-center",
      );
    }
  });
});

describe("WP06 — Static Security, SQL Invariants & Localization Audit", () => {
  it("verifies Migration 058 enforces immutability, deduplication, RBAC, anti-manipulation, and manual-suspension preservation", () => {
    const migrationPath = path.join(
      ROOT,
      "supabase",
      "migrations",
      "20261204000058_wp06_trust_engine_success_metrics_progressive_enforcement.sql",
    );
    const sql = fs.readFileSync(migrationPath, "utf8");

    const requiredTokens = [
      "trg_guard_trust_violation_ledger_immutable",
      "uq_trust_ledger_incident_dedup",
      "uq_trust_ledger_one_reversal_per_entry",
      "trg_guard_service_request_trust_metric_flags",
      "trg_enforce_trust_restrictions_on_requests",
      "trg_enforce_trust_restrictions_on_services",
      "get_public_provider_trust_metrics",
      "evaluate_user_trust_capability",
      "reconcile_expired_trust_enforcements",
      "UNRESOLVED_CASE_FORBIDDEN",
      "CONFLICT_OF_INTEREST",
      "ESCALATION_FORBIDDEN",
      "APPEAL_REQUIRES_DIFFERENT_REVIEWER",
      "SELF_ORDER_FORBIDDEN",
      "TRUST_RESTRICTION_BLOCKED",
      "source = 'progressive_engine'",
      "GRANT EXECUTE ON FUNCTION public.reconcile_expired_trust_enforcements(integer) TO service_role",
    ];

    for (const token of requiredTokens) {
      assert.ok(sql.includes(token), `Missing required SQL invariant: ${token}`);
    }
  });

  it("enforces exact Arabic insufficient-sample text and complete enum parity in messages/ar.json & messages/en.json", () => {
    const ar = JSON.parse(
      fs.readFileSync(path.join(ROOT, "messages", "ar.json"), "utf8"),
    );
    const en = JSON.parse(
      fs.readFileSync(path.join(ROOT, "messages", "en.json"), "utf8"),
    );

    assert.equal(
      ar.ProviderProfile.trustMetrics.insufficientSample,
      "لا توجد معاملات كافية لحساب نسبة النجاح",
    );

    for (const cat of TRUST_VIOLATION_CATEGORIES) {
      assert.ok(
        ar.TrustCenter.violations.categories[cat],
        `Missing AR label for category ${cat}`,
      );
      assert.ok(
        en.TrustCenter.violations.categories[cat],
        `Missing EN label for category ${cat}`,
      );
      assert.ok(
        DEFAULT_TRUST_ENFORCEMENT_POLICY.violationCatalog[cat],
        `Missing policy entry for category ${cat}`,
      );
    }

    const restrictionTypes: readonly TrustRestrictionType[] = [
      "formal_warning",
      "restrict_new_requests",
      "restrict_accept_orders",
      "restrict_create_services",
      "restrict_publish_services",
      "restrict_new_transactions",
      "restrict_messaging",
      "temporary_suspension",
      "elevated_review_hold",
    ];
    for (const rType of restrictionTypes) {
      assert.ok(
        ar.TrustCenter.restrictions.types[rType],
        `Missing AR label for restriction ${rType}`,
      );
      assert.ok(
        en.TrustCenter.restrictions.types[rType],
        `Missing EN label for restriction ${rType}`,
      );
    }
  });

  it("guarantees zero private chat/favorites table references in admin trust code and registers reconciliation Cron", () => {
    const adminTrustDir = path.join(ROOT, "src", "features", "admin", "trust");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.isFile()) files.push(full);
      }
    };
    walk(adminTrustDir);

    for (const file of files) {
      const content = fs.readFileSync(file, "utf8");
      assert.equal(content.includes("request_messages"), false, `Forbidden table in ${file}`);
      assert.equal(content.includes("request_chat_read_states"), false, `Forbidden table in ${file}`);
      assert.equal(content.includes("provider_favorites"), false, `Forbidden table in ${file}`);
    }

    const vercelJson = JSON.parse(
      fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8"),
    ) as { crons?: Array<{ path: string; schedule: string }> };
    assert.ok(
      vercelJson.crons?.some(
        (c) => c.path === "/api/cron/reconcile-trust-enforcement",
      ),
      "Missing /api/cron/reconcile-trust-enforcement cron registration in vercel.json",
    );

    const cronRoute = fs.readFileSync(
      path.join(
        ROOT,
        "src",
        "app",
        "api",
        "cron",
        "reconcile-trust-enforcement",
        "route.ts",
      ),
      "utf8",
    );
    assert.ok(cronRoute.includes("getCronSecret"));
    assert.ok(cronRoute.includes("verifyCronBearerToken"));
    assert.ok(cronRoute.includes("no-store"));

    // Verify AdminHeader route meta resolves both WP05 & WP06 admin pages cleanly
    assert.equal(resolveAdminRouteMeta("/ar/admin/trust-safety").titleKey, "nav.trustSafety");
    assert.equal(resolveAdminRouteMeta("/en/admin/trust-safety").titleKey, "nav.trustSafety");
    assert.equal(resolveAdminRouteMeta("/ar/admin/disputes").titleKey, "nav.disputes");
    assert.equal(
      resolveAdminRouteMeta("/ar/admin/disputes/11111111-1111-4111-8111-111111111111").titleKey,
      "nav.disputes",
    );
  });
});
