import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  ADMIN_NAV_SECTIONS,
  ADMIN_PERMISSIONS,
} from "../../src/features/admin/constants";
import {
  hasAdminPermission,
  type AdminPermissionSubject,
} from "../../src/features/admin/lib/admin-rbac";
import {
  buildAttentionQueueItems,
  filterAdminQuickPages,
  resolveAdminRouteMeta,
  resolveAuditEntityHref,
} from "../../src/features/admin/lib/admin-shell-helpers";
import {
  ADMIN_PAYMENT_RECEIPT_STATUSES,
  ADMIN_RECEIPT_SIGNED_URL_TTL_SECONDS,
  PAYMENT_OVERDUE_THRESHOLD_HOURS,
  PAYMENT_REPEATED_REJECTION_THRESHOLD,
  adminPaymentListFilterSchema,
  adminPaymentReceiptUuidSchema,
  computeReceiptPendingAge,
  evaluateReceiptDisputeTriage,
  maskAccountIdentifier,
  normalizePaymentCurrencyFilter,
  normalizePaymentDateFilter,
  normalizePaymentStatusFilter,
} from "../../src/features/admin/payments/lib/payment-admin-schemas";
import { ADMIN_ROUTE_NAMESPACES } from "../../src/lib/i18n/messages";

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, "../..");
const UUID_1 = "11111111-1111-4111-8111-111111111111";

describe("WP-08 — RBAC enforcement for payments:read", () => {
  it("denies support_admin without payments:read and inactive admins (fail-closed)", () => {
    const requestsOnlySupport: AdminPermissionSubject = {
      role: "support_admin",
      permissions: [ADMIN_PERMISSIONS.REQUESTS_READ],
      isActive: true,
    };
    const inactiveAdmin: AdminPermissionSubject = {
      role: "super_admin",
      permissions: ["all"],
      isActive: false,
    };

    assert.equal(
      hasAdminPermission(requestsOnlySupport, ADMIN_PERMISSIONS.PAYMENTS_READ),
      false,
    );
    assert.equal(
      hasAdminPermission(inactiveAdmin, ADMIN_PERMISSIONS.PAYMENTS_READ),
      false,
    );
  });

  it("allows support_admin with payments:read, standard admin, and super_admin", () => {
    const paymentsSupport: AdminPermissionSubject = {
      role: "support_admin",
      permissions: [ADMIN_PERMISSIONS.PAYMENTS_READ],
      isActive: true,
    };
    const standardAdmin: AdminPermissionSubject = {
      role: "admin",
      permissions: [],
      isActive: true,
    };
    const superAdmin: AdminPermissionSubject = {
      role: "super_admin",
      permissions: ["all"],
      isActive: true,
    };

    assert.equal(
      hasAdminPermission(paymentsSupport, ADMIN_PERMISSIONS.PAYMENTS_READ),
      true,
    );
    assert.equal(
      hasAdminPermission(standardAdmin, ADMIN_PERMISSIONS.PAYMENTS_READ),
      true,
    );
    assert.equal(
      hasAdminPermission(superAdmin, ADMIN_PERMISSIONS.PAYMENTS_READ),
      true,
    );
  });
});

describe("WP-08 — Status/Currency Filters, 48h Overdue Detection & Dispute Triage", () => {
  it("validates real DB receipt statuses (pending_review, confirmed, rejected) and currencies (YER, SAR, USD)", () => {
    assert.deepEqual(ADMIN_PAYMENT_RECEIPT_STATUSES, [
      "pending_review",
      "confirmed",
      "rejected",
    ]);

    assert.equal(normalizePaymentStatusFilter("pending_review"), "pending_review");
    assert.equal(normalizePaymentStatusFilter("confirmed"), "confirmed");
    assert.equal(normalizePaymentStatusFilter("rejected"), "rejected");
    assert.equal(normalizePaymentStatusFilter("paid"), "all");

    assert.equal(normalizePaymentCurrencyFilter("yer"), "YER");
    assert.equal(normalizePaymentCurrencyFilter("SAR"), "SAR");
    assert.equal(normalizePaymentCurrencyFilter("usd"), "USD");
    assert.equal(normalizePaymentCurrencyFilter("EUR"), "all");

    assert.equal(normalizePaymentDateFilter("2026-12-01"), "2026-12-01");
    assert.equal(normalizePaymentDateFilter("12/01/2026"), "");

    const validFilters = adminPaymentListFilterSchema.safeParse({
      search: "KUR-1002",
      status: "pending_review",
      currency: "YER",
      overdueOnly: true,
      dateFrom: "2026-11-01",
      dateTo: "2026-12-01",
      page: 1,
      pageSize: 20,
    });
    assert.equal(validFilters.success, true);

    assert.equal(
      adminPaymentListFilterSchema.safeParse({ currency: "EUR" }).success,
      false,
    );
    assert.equal(
      adminPaymentListFilterSchema.safeParse({ status: "approved" }).success,
      false,
    );
    assert.equal(adminPaymentReceiptUuidSchema.safeParse(UUID_1).success, true);
    assert.equal(
      adminPaymentReceiptUuidSchema.safeParse("bad-id").success,
      false,
    );
  });

  it("accurately computes >48h overdue pending receipts and never marks confirmed/rejected as overdue", () => {
    const nowMs = Date.parse("2026-12-01T12:00:00.000Z");

    // 47 hours pending -> NOT overdue
    const recentPending = computeReceiptPendingAge(
      "pending_review",
      "2026-11-29T13:00:00.000Z",
      nowMs,
    );
    assert.equal(recentPending.isOverdue48h, false);
    assert.equal(recentPending.pendingHours, 47);

    // Exactly 48 hours pending -> OVERDUE
    const exact48Pending = computeReceiptPendingAge(
      "pending_review",
      "2026-11-29T12:00:00.000Z",
      nowMs,
    );
    assert.equal(exact48Pending.isOverdue48h, true);
    assert.equal(exact48Pending.pendingHours, PAYMENT_OVERDUE_THRESHOLD_HOURS);

    // 72 hours confirmed -> NEVER overdue
    const oldConfirmed = computeReceiptPendingAge(
      "confirmed",
      "2026-11-28T12:00:00.000Z",
      nowMs,
    );
    assert.equal(oldConfirmed.isOverdue48h, false);
    assert.equal(oldConfirmed.pendingHours, 0);

    // 96 hours rejected -> NEVER overdue
    const oldRejected = computeReceiptPendingAge(
      "rejected",
      "2026-11-27T12:00:00.000Z",
      nowMs,
    );
    assert.equal(oldRejected.isOverdue48h, false);
  });

  it("flags repeated rejections (>=2) and escalates severity cleanly for dispute triage", () => {
    const nowMs = Date.parse("2026-12-01T12:00:00.000Z");

    const repeatedOnly = evaluateReceiptDisputeTriage({
      status: "rejected",
      createdAt: "2026-12-01T08:00:00.000Z",
      requestRejectedReceiptsCount: PAYMENT_REPEATED_REJECTION_THRESHOLD,
      nowMs,
    });
    assert.equal(repeatedOnly.hasRepeatedRejections, true);
    assert.equal(repeatedOnly.isOverdue48h, false);
    assert.equal(repeatedOnly.severity, "warning");

    const overdueAndRepeated = evaluateReceiptDisputeTriage({
      status: "pending_review",
      createdAt: "2026-11-29T00:00:00.000Z",
      requestRejectedReceiptsCount: 2,
      nowMs,
    });
    assert.equal(overdueAndRepeated.isOverdue48h, true);
    assert.equal(overdueAndRepeated.hasRepeatedRejections, true);
    assert.equal(overdueAndRepeated.severity, "high");

    // Financial privacy helper masks account identifiers
    assert.equal(maskAccountIdentifier("3019884712"), "••••4712");
    assert.equal(maskAccountIdentifier("123"), "••••");
    assert.equal(maskAccountIdentifier(null), null);
  });
});

describe("WP-08 — Read-Only Boundary, 5-Minute Signed URL & Security Invariants", () => {
  it("enforces strict 5-minute (300s) Signed URL TTL, payments:read RBAC, and zero confirm/reject mutations", () => {
    assert.equal(ADMIN_RECEIPT_SIGNED_URL_TTL_SECONDS, 300);

    const actionsPath = path.join(
      WORKSPACE_ROOT,
      "src/features/admin/payments/actions/payment-admin-actions.ts",
    );
    const queriesPath = path.join(
      WORKSPACE_ROOT,
      "src/features/admin/payments/queries/admin-payment-queries.ts",
    );
    const managerPath = path.join(
      WORKSPACE_ROOT,
      "src/features/admin/payments/components/admin-payments-manager.tsx",
    );
    const detailPath = path.join(
      WORKSPACE_ROOT,
      "src/features/admin/payments/components/admin-payment-receipt-detail.tsx",
    );

    const actions = fs.readFileSync(actionsPath, "utf8");
    const queries = fs.readFileSync(queriesPath, "utf8");
    const manager = fs.readFileSync(managerPath, "utf8");
    const detail = fs.readFileSync(detailPath, "utf8");

    // Strictly gated by `payments:read` and 300s signed URL on private bucket
    assert.match(actions, /requireAdminPermission\(\s*ADMIN_PERMISSIONS\.PAYMENTS_READ/);
    assert.match(actions, /PAYMENT_RECEIPTS_BUCKET/);
    assert.match(actions, /createSignedUrl\(/);
    assert.match(actions, /ADMIN_RECEIPT_SIGNED_URL_TTL_SECONDS/);

    // Audit log query included
    assert.match(queries, /from\("payment_receipt_audit_logs"\)/);
    assert.match(queries, /order\("created_at",\s*\{\s*ascending:\s*true\s*\}\)/);

    // Strictly read-only: NO update/insert/delete on payment_receipts and NO confirm/reject actions
    assert.doesNotMatch(actions, /\.update\(|\.insert\(|\.delete\(/);
    assert.doesNotMatch(actions, /reviewPaymentReceiptAction|confirmPayment|rejectPayment/i);
    assert.doesNotMatch(actions, /service_role|createSupabaseAdminClient/);
    assert.doesNotMatch(queries, /\.update\(|\.insert\(|\.delete\(|service_role/);
    assert.doesNotMatch(manager, /reviewPaymentReceiptAction|confirmPayment|rejectReceipt|service_role|as never/);
    assert.doesNotMatch(detail, /reviewPaymentReceiptAction|confirmPayment|rejectReceipt|service_role|as never/);

    // Never leaks raw storage path into list/detail safe select projection
    const safeSelectMatch = queries.match(
      /const SAFE_RECEIPT_SELECT = \[[\s\S]*?\]\.join/,
    );
    assert.ok(safeSelectMatch);
    assert.doesNotMatch(safeSelectMatch[0], /receipt_storage_path/);
  });

  it("activates /admin/payments in navigation, breadcrumbs, attention queue, quick search, and namespaces", () => {
    const paymentsNav = ADMIN_NAV_SECTIONS.find((i) => i.id === "payments");
    assert.ok(paymentsNav);
    assert.equal(paymentsNav.href, "/admin/payments");
    assert.equal(paymentsNav.isComingSoon, false);
    assert.equal(paymentsNav.requiredPermission, ADMIN_PERMISSIONS.PAYMENTS_READ);

    const listMeta = resolveAdminRouteMeta("/en/admin/payments");
    assert.equal(listMeta.titleKey, "nav.payments");
    assert.equal(listMeta.subtitleKey, "modules.paymentsDesc");

    const detailMeta = resolveAdminRouteMeta(`/ar/admin/payments/${UUID_1}`);
    assert.equal(detailMeta.titleKey, "breadcrumbs.paymentDetail");
    assert.equal(detailMeta.breadcrumbs[1]?.href, "/admin/payments");

    assert.equal(
      resolveAuditEntityHref("payment_receipt", UUID_1),
      `/admin/payments/${UUID_1}`,
    );

    const queue = buildAttentionQueueItems({
      pendingProviders: null,
      pendingQualifications: null,
      expiredPendingRequests: null,
      pendingPaymentReceipts: 3,
      totalPendingTasks: 3,
    });
    assert.equal(queue[0]?.id, "pending_receipts");
    assert.equal(queue[0]?.href, "/admin/payments?status=pending_review");

    const paymentsAdmin: AdminPermissionSubject = {
      role: "support_admin",
      permissions: [ADMIN_PERMISSIONS.PAYMENTS_READ],
      isActive: true,
    };
    assert.ok(
      filterAdminQuickPages("payments", paymentsAdmin).some(
        (p) => p.href === "/admin/payments",
      ),
    );
    assert.ok(
      filterAdminQuickPages("إيصالات", paymentsAdmin).some(
        (p) => p.href === "/admin/payments",
      ),
    );

    assert.ok(
      (ADMIN_ROUTE_NAMESPACES as readonly string[]).includes("AdminPayments"),
    );
  });
});
