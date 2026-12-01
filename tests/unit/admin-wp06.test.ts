import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  ADMIN_NAV_SECTIONS,
  ADMIN_PERMISSIONS,
} from "@/features/admin/constants";
import { hasAdminPermission } from "@/features/admin/lib/admin-rbac";
import {
  filterAdminQuickPages,
  resolveAdminRouteMeta,
  resolveAuditEntityHref,
} from "@/features/admin/lib/admin-shell-helpers";
import {
  ADMIN_REQUESTS_ERROR_CODES,
  adminRequestListFilterSchema,
  canAdminForceCancelStatus,
  computePendingExpiryState,
  computeWarningHoursForPolicy,
  createAdminForceCancelSchema,
  normalizeAdminRequestStatus,
  parseAdminRequestDetailRpcPayload,
  parseAdminRequestListRpcPayload,
  parseAdminRequestRpcError,
  type AdminRequestValidationMessages,
} from "@/features/admin/requests/lib/request-admin-schemas";

const PROJECT_ROOT = process.cwd();
const UUID_1 = "11111111-1111-4111-8111-111111111111";
const UUID_2 = "22222222-2222-4222-8222-222222222222";
const UUID_3 = "33333333-3333-4333-8333-333333333333";

const VALIDATION_MESSAGES: AdminRequestValidationMessages = {
  invalidId: "Invalid request ID",
  reasonRequired: "Reason is required",
  reasonMinLength: "Reason must be at least 5 characters",
  reasonMaxLength: "Reason cannot exceed 500 characters",
};

function readProjectFile(relativePath: string): string {
  return fs.readFileSync(path.join(PROJECT_ROOT, relativePath), "utf8");
}

function fileExists(relativePath: string): boolean {
  return fs.existsSync(path.join(PROJECT_ROOT, relativePath));
}

describe("WP-06 — RBAC permissions for requests:read and requests:manage", () => {
  it("blocks admins without requests:read from reading or cancelling requests", () => {
    const categoriesSupport = {
      role: "support_admin" as const,
      permissions: [ADMIN_PERMISSIONS.CATEGORIES_READ],
      isActive: true,
    };

    assert.equal(
      hasAdminPermission(categoriesSupport, ADMIN_PERMISSIONS.REQUESTS_READ),
      false,
    );
    assert.equal(
      hasAdminPermission(categoriesSupport, ADMIN_PERMISSIONS.REQUESTS_MANAGE),
      false,
    );
  });

  it("allows reading requests with requests:read while denying force-cancel without requests:manage", () => {
    const readOnlySupport = {
      role: "support_admin" as const,
      permissions: [ADMIN_PERMISSIONS.REQUESTS_READ],
      isActive: true,
    };

    assert.equal(
      hasAdminPermission(readOnlySupport, ADMIN_PERMISSIONS.REQUESTS_READ),
      true,
    );
    assert.equal(
      hasAdminPermission(readOnlySupport, ADMIN_PERMISSIONS.REQUESTS_MANAGE),
      false,
    );
  });

  it("implies requests:read from requests:manage and grants full access to admin/super_admin", () => {
    const managerSupport = {
      role: "support_admin" as const,
      permissions: [ADMIN_PERMISSIONS.REQUESTS_MANAGE],
      isActive: true,
    };
    assert.equal(
      hasAdminPermission(managerSupport, ADMIN_PERMISSIONS.REQUESTS_READ),
      true,
    );
    assert.equal(
      hasAdminPermission(managerSupport, ADMIN_PERMISSIONS.REQUESTS_MANAGE),
      true,
    );

    for (const role of ["admin", "super_admin"] as const) {
      const subject = { role, permissions: ["all"], isActive: true };
      assert.equal(
        hasAdminPermission(subject, ADMIN_PERMISSIONS.REQUESTS_READ),
        true,
      );
      assert.equal(
        hasAdminPermission(subject, ADMIN_PERMISSIONS.REQUESTS_MANAGE),
        true,
      );
    }
  });
});

describe("WP-06 — Filters, Force-Cancel Rules, Auto-Cancel Expiry & Payload Mappers", () => {
  it("validates all 6 statuses, expiry urgency, date range, customer, provider, search, and pagination", () => {
    for (const status of [
      "all",
      "pending",
      "accepted",
      "in_progress",
      "completed",
      "rejected",
      "cancelled",
    ] as const) {
      const parsed = adminRequestListFilterSchema.safeParse({ status });
      assert.equal(parsed.success, true);
    }

    const full = adminRequestListFilterSchema.safeParse({
      search: "  plumbing  ",
      status: "pending",
      expiryState: "overdue",
      customerId: UUID_1,
      providerId: UUID_2,
      dateFrom: "2026-11-01",
      dateTo: "2026-12-01",
      page: "2",
      pageSize: "25",
    });
    assert.equal(full.success, true);
    if (full.success) {
      assert.equal(full.data.search, "plumbing");
      assert.equal(full.data.expiryState, "overdue");
      assert.equal(full.data.customerId, UUID_1);
      assert.equal(full.data.providerId, UUID_2);
      assert.equal(full.data.dateFrom, "2026-11-01");
      assert.equal(full.data.dateTo, "2026-12-01");
      assert.equal(full.data.page, 2);
      assert.equal(full.data.pageSize, 25);
    }

    // Rejects malformed date or customer UUID
    assert.equal(
      adminRequestListFilterSchema.safeParse({ dateFrom: "01-12-2026" }).success,
      false,
    );
    assert.equal(
      adminRequestListFilterSchema.safeParse({ customerId: "invalid" }).success,
      false,
    );
  });

  it("enforces mandatory force-cancel reason and blocks terminal statuses", () => {
    const schema = createAdminForceCancelSchema(VALIDATION_MESSAGES);
    assert.equal(
      schema.safeParse({ requestId: UUID_1, reason: "   " }).success,
      false,
    );
    assert.equal(
      schema.safeParse({ requestId: UUID_1, reason: "1234" }).success,
      false,
    );
    assert.equal(
      schema.safeParse({
        requestId: UUID_1,
        reason: "Provider became unreachable during dispute resolution",
      }).success,
      true,
    );

    // Allowed active statuses
    assert.equal(canAdminForceCancelStatus("pending"), true);
    assert.equal(canAdminForceCancelStatus("accepted"), true);
    assert.equal(canAdminForceCancelStatus("in_progress"), true);

    // Strictly forbidden terminal statuses
    assert.equal(canAdminForceCancelStatus("completed"), false);
    assert.equal(canAdminForceCancelStatus("rejected"), false);
    assert.equal(canAdminForceCancelStatus("declined"), false);
    assert.equal(canAdminForceCancelStatus("cancelled"), false);
    assert.equal(normalizeAdminRequestStatus("declined"), "rejected");
  });

  it("accurately classifies overdue, expiring_soon, within_window, and non-pending requests", () => {
    const now = Date.UTC(2026, 11, 1, 12, 0, 0); // 2026-12-01T12:00:00Z
    assert.equal(computeWarningHoursForPolicy(30), 72);
    assert.equal(computeWarningHoursForPolicy(4), 24);
    assert.equal(computeWarningHoursForPolicy(8), 48);

    // Created 35 days ago with 30-day policy -> overdue
    const overdue = computePendingExpiryState({
      status: "pending",
      createdAt: new Date(now - 35 * 24 * 60 * 60 * 1000).toISOString(),
      autoCancelDays: 30,
      nowMs: now,
    });
    assert.equal(overdue.expiryState, "overdue");
    assert.ok(overdue.autoCancelAt);

    // Created 28 days ago with 30-day policy (2 days remaining <= 72h warning) -> expiring_soon
    const expiringSoon = computePendingExpiryState({
      status: "pending",
      createdAt: new Date(now - 28 * 24 * 60 * 60 * 1000).toISOString(),
      autoCancelDays: 30,
      nowMs: now,
    });
    assert.equal(expiringSoon.expiryState, "expiring_soon");

    // Created 5 days ago with 30-day policy -> within_window
    const withinWindow = computePendingExpiryState({
      status: "pending",
      createdAt: new Date(now - 5 * 24 * 60 * 60 * 1000).toISOString(),
      autoCancelDays: 30,
      nowMs: now,
    });
    assert.equal(withinWindow.expiryState, "within_window");

    // Non-pending status -> none
    const nonPending = computePendingExpiryState({
      status: "accepted",
      createdAt: new Date(now - 40 * 24 * 60 * 60 * 1000).toISOString(),
      autoCancelDays: 30,
      nowMs: now,
    });
    assert.equal(nonPending.expiryState, "none");
    assert.equal(nonPending.autoCancelAt, null);
  });

  it("maps concurrency, terminal-status, and duplicate-cancel RPC errors safely", () => {
    assert.equal(
      parseAdminRequestRpcError("ALREADY_CANCELLED: already done").code,
      ADMIN_REQUESTS_ERROR_CODES.ALREADY_CANCELLED,
    );
    assert.deepEqual(
      parseAdminRequestRpcError("TERMINAL_STATUS_FORBIDDEN:completed"),
      {
        code: ADMIN_REQUESTS_ERROR_CODES.TERMINAL_STATUS_FORBIDDEN,
        statusName: "completed",
      },
    );
    assert.equal(
      parseAdminRequestRpcError("CONCURRENT_STATE_CHANGE: race detected").code,
      ADMIN_REQUESTS_ERROR_CODES.CONCURRENT_STATE_CHANGE,
    );
    assert.equal(
      parseAdminRequestRpcError("FORBIDDEN: requests:manage required").code,
      ADMIN_REQUESTS_ERROR_CODES.FORBIDDEN,
    );
    assert.equal(
      parseAdminRequestRpcError("ERROR: unexpected internal pg failure").code,
      ADMIN_REQUESTS_ERROR_CODES.ACTION_FAILED,
    );
  });

  it("maps list stats and full detail payload with chronological history and receipts without storage paths", () => {
    const listParsed = parseAdminRequestListRpcPayload(
      {
        items: [
          {
            id: UUID_1,
            status: "pending",
            delivery_type: "in_person",
            location: "صنعاء",
            description: "Need plumbing inspection",
            agreed_amount: 20000,
            agreed_currency: "YER",
            payment_timing: "partial_deposit",
            payment_status: "pending_review",
            receipts_count: 1,
            pending_receipts_count: 1,
            created_at: "2026-10-15T10:00:00Z",
            updated_at: "2026-10-15T10:00:00Z",
            auto_cancel_at: "2026-11-14T10:00:00Z",
            expiry_state: "overdue",
            can_force_cancel: true,
            customer: {
              id: UUID_2,
              full_name: "أحمد العميل",
              email: "customer@example.com",
              avatar_url: null,
              account_status: "active",
            },
            provider: {
              id: UUID_3,
              user_id: UUID_2,
              display_name: "مؤسسة الأمل",
              slug: "alamal",
              verification_status: "verified",
              avatar_url: null,
            },
            service: {
              id: UUID_3,
              slug: "plumbing",
              title_ar: "صيانة سباكة",
              title_en: "Plumbing Maintenance",
            },
          },
        ],
        total_count: 24,
        auto_cancel_days: 30,
        warning_hours: 72,
        stats: {
          total: 24,
          pending: 5,
          accepted: 4,
          in_progress: 3,
          completed: 7,
          rejected: 2,
          cancelled: 3,
          overdue_pending: 2,
          expiring_soon_pending: 1,
        },
        filter_options: {
          customers: [{ id: UUID_2, full_name: "أحمد العميل", email: "customer@example.com" }],
          providers: [{ id: UUID_3, display_name: "مؤسسة الأمل" }],
        },
      },
      1,
      20,
    );

    assert.ok(listParsed);
    assert.equal(listParsed.stats.pending, 5);
    assert.equal(listParsed.stats.accepted, 4);
    assert.equal(listParsed.stats.inProgress, 3);
    assert.equal(listParsed.stats.completed, 7);
    assert.equal(listParsed.stats.rejected, 2);
    assert.equal(listParsed.stats.cancelled, 3);
    assert.equal(listParsed.stats.overduePending, 2);
    assert.equal(listParsed.items[0]?.expiryState, "overdue");

    const detailParsed = parseAdminRequestDetailRpcPayload({
      id: UUID_1,
      status: "cancelled",
      description: "Detailed request description",
      location: "صنعاء",
      delivery_type: "in_person",
      created_at: "2026-11-01T10:00:00Z",
      updated_at: "2026-11-05T10:00:00Z",
      auto_cancel_days: 30,
      warning_hours: 72,
      auto_cancel_at: null,
      expiry_state: "none",
      can_force_cancel: false,
      customer: {
        id: UUID_2,
        full_name: "أحمد",
        email: "a@example.com",
        avatar_url: null,
        account_status: "active",
        city: "صنعاء",
      },
      provider: {
        id: UUID_3,
        user_id: UUID_2,
        display_name: "خالد",
        slug: "khaled",
        verification_status: "verified",
        is_published: true,
        avatar_url: null,
        account_status: "active",
        city: "صنعاء",
      },
      service: {
        id: UUID_3,
        slug: "repair",
        title_ar: "صيانة",
        title_en: "Repair",
        pricing_model: "fixed",
        price_amount: 10000,
        currency_code: "YER",
        pricing_unit: null,
        status: "published",
        category_name_ar: "الصيانة",
        category_name_en: "Maintenance",
      },
      payment: {
        agreed_amount: 10000,
        agreed_currency: "YER",
        payment_timing: "upfront_full",
        payment_terms_note: "Kuraimi transfer",
        overall_status: "confirmed",
        receipts: [
          {
            id: UUID_1,
            sender_name: "أحمد",
            transfer_channel_name: "الكريمي",
            transferred_amount: 10000,
            currency_code: "YER",
            transfer_reference: "REF-123",
            transfer_date: "2026-11-02",
            customer_note: null,
            receipt_file_name: "receipt.jpg",
            receipt_mime_type: "image/jpeg",
            receipt_file_size: 40960,
            status: "confirmed",
            reviewed_at: "2026-11-02T12:00:00Z",
            reviewer_name: "خالد",
            provider_review_note: "Received",
            rejection_reason: null,
            created_at: "2026-11-02T10:00:00Z",
          },
        ],
      },
      history: [
        {
          id: UUID_1,
          previous_status: null,
          new_status: "pending",
          actor_type: "customer",
          changed_by: UUID_2,
          actor_name: "أحمد",
          reason_code: null,
          reason: null,
          metadata: null,
          created_at: "2026-11-01T10:00:00Z",
        },
        {
          id: UUID_2,
          previous_status: "pending",
          new_status: "cancelled",
          actor_type: "admin",
          changed_by: UUID_3,
          actor_name: "Super Admin",
          reason_code: "admin_force_cancelled",
          reason: "Escalated customer support intervention",
          metadata: { intervention: "admin_force_cancel" },
          created_at: "2026-11-05T10:00:00Z",
        },
      ],
      can_read_audit: true,
      audit_logs: [],
    });

    assert.ok(detailParsed);
    assert.equal(detailParsed.history.length, 2);
    assert.equal(detailParsed.history[1]?.actorType, "admin");
    assert.equal(detailParsed.history[1]?.reasonCode, "admin_force_cancelled");
    assert.equal(detailParsed.payment.receipts.length, 1);
    assert.equal("receipt_storage_path" in (detailParsed.payment.receipts[0] ?? {}), false);
  });
});

describe("WP-06 — Migration 042 Concurrency, Audit, Notifications & Security Invariants", () => {
  it("creates migration 042 with FOR UPDATE locking, actor_type='admin', audit log, and dual notifications", () => {
    const sqlPath =
      "supabase/migrations/20261201000042_admin_requests_management.sql";
    assert.equal(fileExists(sqlPath), true);
    const sql = readProjectFile(sqlPath);

    // RBAC helper & RPCs
    assert.match(sql, /FUNCTION public\.can_read_admin_requests\(\)/);
    assert.match(sql, /FUNCTION public\.admin_list_service_requests\(/);
    assert.match(sql, /FUNCTION public\.admin_get_request_detail\(/);
    assert.match(sql, /FUNCTION public\.admin_force_cancel_service_request\(/);

    // Concurrency & race-condition protection
    assert.match(sql, /FOR UPDATE;/);
    assert.match(sql, /ALREADY_CANCELLED:/);
    assert.match(sql, /TERMINAL_STATUS_FORBIDDEN:/);
    assert.match(sql, /CONCURRENT_STATE_CHANGE:/);
    assert.match(sql, /AND status = v_previous_status;/);

    // History actor_type='admin' & reason_code='admin_force_cancelled'
    assert.match(sql, /'admin_force_cancelled'/);
    assert.match(sql, /v_actor_type := 'admin';/);

    // Audit logging
    assert.match(
      sql,
      /app_private\.record_admin_activity\(\s*v_admin_id,\s*'service_request'/,
    );
    assert.match(sql, /'force_cancel_request'/);

    // Dual notifications (customer + provider) under admin force-cancel branch
    assert.match(sql, /NEW\.customer_id,\s*'request_status_changed'/);
    assert.match(sql, /v_provider_user_id,\s*'request_cancelled'/);

    // Never exposes raw receipt_storage_path in admin_get_request_detail SQL body
    const detailFnStart = sql.indexOf("FUNCTION public.admin_get_request_detail");
    const detailFnEnd = sql.indexOf("FUNCTION public.admin_force_cancel_service_request");
    const detailFnSqlNoComments = sql
      .slice(detailFnStart, detailFnEnd)
      .replace(/--.*$/gm, "");
    assert.equal(
      detailFnSqlNoComments.includes("receipt_storage_path"),
      false,
      "admin_get_request_detail must never expose raw receipt_storage_path",
    );
  });

  it("enforces RBAC inside every Server Action and avoids service_role or `as never` in client UI", () => {
    const actionsSrc = readProjectFile(
      "src/features/admin/requests/actions/request-admin-actions.ts",
    );
    assert.match(actionsSrc, /ADMIN_PERMISSIONS\.REQUESTS_READ/);
    assert.match(actionsSrc, /ADMIN_PERMISSIONS\.REQUESTS_MANAGE/);
    assert.match(actionsSrc, /admin_force_cancel_service_request/);
    assert.match(actionsSrc, /getPaymentReceiptSignedUrlAction/);

    const clientFiles = [
      "src/features/admin/requests/components/admin-requests-directory.tsx",
      "src/features/admin/requests/components/admin-request-detail-view.tsx",
      "src/features/admin/requests/components/admin-force-cancel-dialog.tsx",
    ];
    for (const file of clientFiles) {
      const content = readProjectFile(file);
      assert.equal(
        /service_role|createSupabaseAdminClient/i.test(content),
        false,
        `Forbidden service_role reference in ${file}`,
      );
      assert.equal(
        /\bas\s+never\b/.test(content),
        false,
        `Forbidden 'as never' cast in ${file}`,
      );
    }
  });

  it("activates /admin/requests and /admin/requests/[id] in nav, breadcrumbs, quick search, namespaces, and routes", () => {
    const requestsNav = ADMIN_NAV_SECTIONS.find((s) => s.id === "requests");
    assert.ok(requestsNav);
    assert.equal(requestsNav.href, "/admin/requests");
    assert.equal(requestsNav.isComingSoon, false);
    assert.equal(requestsNav.requiredPermission, ADMIN_PERMISSIONS.REQUESTS_READ);

    const listMeta = resolveAdminRouteMeta("/en/admin/requests");
    assert.equal(listMeta.titleKey, "nav.requests");

    const detailMeta = resolveAdminRouteMeta(`/ar/admin/requests/${UUID_1}`);
    assert.equal(detailMeta.titleKey, "breadcrumbs.requestDetail");
    assert.equal(detailMeta.breadcrumbs.length, 3);
    assert.equal(
      resolveAuditEntityHref("service_request", UUID_1),
      `/admin/requests/${UUID_1}`,
    );

    const requestsAdmin = {
      role: "support_admin" as const,
      permissions: [ADMIN_PERMISSIONS.REQUESTS_READ],
      isActive: true,
    };
    assert.deepEqual(
      filterAdminQuickPages("requests", requestsAdmin).map((p) => p.href),
      ["/admin/requests"],
    );

    assert.equal(fileExists("src/app/[locale]/admin/requests/page.tsx"), true);
    assert.equal(fileExists("src/app/[locale]/admin/requests/loading.tsx"), true);
    assert.equal(fileExists("src/app/[locale]/admin/requests/[id]/page.tsx"), true);
    assert.equal(
      fileExists("src/app/[locale]/admin/requests/[id]/loading.tsx"),
      true,
    );
    assert.match(
      readProjectFile("src/lib/i18n/messages.ts"),
      /"AdminRequests"/,
    );
  });
});
