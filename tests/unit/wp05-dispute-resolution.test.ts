import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { ADMIN_PERMISSIONS } from "@/features/admin/constants";
import { hasAdminPermission } from "@/features/admin/lib/admin-rbac";
import { normalizePermissionsForRole } from "@/features/admin/roles/lib/role-admin-schemas";
import {
  buildDisputeEvidenceStoragePath,
  DISPUTE_EVIDENCE_MAX_BYTES,
  validateDisputeEvidenceFile,
} from "@/features/requests/disputes/evidence-security";
import {
  openRequestDisputeSchema,
  requestDisputeAppealSchema,
  submitDisputeResponseSchema,
} from "@/features/requests/disputes/schemas";
import { submitSafetyReportSchema } from "@/features/safety-reports/schemas";
import { scrubSensitiveText } from "@/lib/errors/error-logger";
import { resolveNotificationHref } from "@/types/notification";

const REPO_ROOT = process.cwd();
const MIGRATION_057 = fs.readFileSync(
  path.join(
    REPO_ROOT,
    "supabase/migrations/20261204000057_wp05_dispute_resolution_safety_reports_case_management.sql",
  ),
  "utf8",
);

describe("WP05 — Granular RBAC Boundaries for Disputes & Safety Reports", () => {
  it("NEVER grants disputes:* or reports:* by default to generic admin or support_admin even with all/* or requests:manage", () => {
    const genericAdmin = {
      role: "admin" as const,
      permissions: ["all", "*", "requests:manage", "requests:read"],
      isActive: true,
      isLegacyProfileAdmin: false,
    };

    assert.equal(hasAdminPermission(genericAdmin, ADMIN_PERMISSIONS.REQUESTS_MANAGE), true);
    assert.equal(hasAdminPermission(genericAdmin, ADMIN_PERMISSIONS.DISPUTES_READ), false);
    assert.equal(hasAdminPermission(genericAdmin, ADMIN_PERMISSIONS.DISPUTES_MANAGE), false);
    assert.equal(hasAdminPermission(genericAdmin, ADMIN_PERMISSIONS.DISPUTES_RESOLVE), false);
    assert.equal(hasAdminPermission(genericAdmin, ADMIN_PERMISSIONS.REPORTS_READ), false);
    assert.equal(hasAdminPermission(genericAdmin, ADMIN_PERMISSIONS.REPORTS_MANAGE), false);

    const genericSupport = {
      role: "support_admin" as const,
      permissions: ["all", "*", "requests:manage"],
      isActive: true,
      isLegacyProfileAdmin: false,
    };
    assert.equal(hasAdminPermission(genericSupport, ADMIN_PERMISSIONS.DISPUTES_READ), false);
    assert.equal(hasAdminPermission(genericSupport, ADMIN_PERMISSIONS.REPORTS_READ), false);
  });

  it("enforces explicit within-domain permission hierarchy and grants super_admin full access", () => {
    const disputeReader = {
      role: "support_admin" as const,
      permissions: ["disputes:read"],
      isActive: true,
      isLegacyProfileAdmin: false,
    };
    assert.equal(hasAdminPermission(disputeReader, ADMIN_PERMISSIONS.DISPUTES_READ), true);
    assert.equal(hasAdminPermission(disputeReader, ADMIN_PERMISSIONS.DISPUTES_MANAGE), false);
    assert.equal(hasAdminPermission(disputeReader, ADMIN_PERMISSIONS.DISPUTES_RESOLVE), false);
    assert.equal(hasAdminPermission(disputeReader, ADMIN_PERMISSIONS.REPORTS_READ), false);

    const disputeResolver = {
      role: "admin" as const,
      permissions: ["all", "disputes:resolve"],
      isActive: true,
      isLegacyProfileAdmin: false,
    };
    assert.equal(hasAdminPermission(disputeResolver, ADMIN_PERMISSIONS.DISPUTES_READ), true);
    assert.equal(hasAdminPermission(disputeResolver, ADMIN_PERMISSIONS.DISPUTES_MANAGE), true);
    assert.equal(hasAdminPermission(disputeResolver, ADMIN_PERMISSIONS.DISPUTES_RESOLVE), true);
    assert.equal(hasAdminPermission(disputeResolver, ADMIN_PERMISSIONS.REPORTS_MANAGE), false);

    const reportManager = {
      role: "support_admin" as const,
      permissions: ["reports:manage"],
      isActive: true,
      isLegacyProfileAdmin: false,
    };
    assert.equal(hasAdminPermission(reportManager, ADMIN_PERMISSIONS.REPORTS_READ), true);
    assert.equal(hasAdminPermission(reportManager, ADMIN_PERMISSIONS.REPORTS_MANAGE), true);
    assert.equal(hasAdminPermission(reportManager, ADMIN_PERMISSIONS.DISPUTES_READ), false);

    const superAdmin = {
      role: "super_admin" as const,
      permissions: ["*"],
      isActive: true,
      isLegacyProfileAdmin: false,
    };
    assert.equal(hasAdminPermission(superAdmin, ADMIN_PERMISSIONS.DISPUTES_RESOLVE), true);
    assert.equal(hasAdminPermission(superAdmin, ADMIN_PERMISSIONS.REPORTS_MANAGE), true);

    const normalized = normalizePermissionsForRole("admin", ["disputes:read", "reports:manage"]);
    assert.equal(normalized.ok, true);
    if (normalized.ok) {
      assert.ok(normalized.permissions.includes("disputes:read"));
      assert.ok(normalized.permissions.includes("reports:manage"));
      assert.equal(normalized.permissions.includes("disputes:resolve"), false);
    }
  });
});

describe("WP05 — Private Dispute Evidence Security & Telemetry Scrubbing", () => {
  it("blocks malicious filenames, double extensions, spoofed magic bytes, SVG/HTML, and oversized files", () => {
    const validPngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const validPdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
    const htmlPayload = new TextEncoder().encode("<html><script>alert(1)</script></html>");
    const svgPayload = new TextEncoder().encode("<svg onload=alert(1)></svg>");

    assert.equal(
      validateDisputeEvidenceFile({
        fileName: "receipt.png",
        mimeType: "image/png",
        fileSize: validPngBytes.length,
        headerBytes: validPngBytes,
      }).ok,
      true,
    );

    assert.equal(
      validateDisputeEvidenceFile({
        fileName: "contract.pdf",
        mimeType: "application/pdf",
        fileSize: validPdfBytes.length,
        headerBytes: validPdfBytes,
      }).ok,
      true,
    );

    // Double extension attack
    assert.equal(
      validateDisputeEvidenceFile({
        fileName: "evidence.pdf.exe",
        mimeType: "application/pdf",
        fileSize: validPdfBytes.length,
        headerBytes: validPdfBytes,
      }).code,
      "DANGEROUS_FILENAME",
    );

    // Path traversal attack
    assert.equal(
      validateDisputeEvidenceFile({
        fileName: "../../etc/passwd",
        mimeType: "text/plain",
        fileSize: 20,
        headerBytes: new TextEncoder().encode("plain text"),
      }).code,
      "DANGEROUS_FILENAME",
    );

    // Spoofed PNG magic bytes
    assert.equal(
      validateDisputeEvidenceFile({
        fileName: "fake.png",
        mimeType: "image/png",
        fileSize: htmlPayload.length,
        headerBytes: htmlPayload,
      }).code,
      "MAGIC_BYTES_MISMATCH",
    );

    // SVG / HTML disguised as text/plain
    assert.equal(
      validateDisputeEvidenceFile({
        fileName: "notes.txt",
        mimeType: "text/plain",
        fileSize: svgPayload.length,
        headerBytes: svgPayload,
      }).code,
      "MAGIC_BYTES_MISMATCH",
    );

    // Oversized file (> 10 MB)
    assert.equal(
      validateDisputeEvidenceFile({
        fileName: "huge.pdf",
        mimeType: "application/pdf",
        fileSize: DISPUTE_EVIDENCE_MAX_BYTES + 1,
        headerBytes: validPdfBytes,
      }).code,
      "FILE_TOO_LARGE",
    );
  });

  it("constructs strict case-bound private storage paths and scrubs signed URLs from telemetry", () => {
    const pathBuilt = buildDisputeEvidenceStoragePath({
      disputeId: "11111111-1111-4111-8111-111111111111",
      userId: "22222222-2222-4222-8222-222222222222",
      fileUuid: "33333333-3333-4333-8333-333333333333",
      safeExt: "pdf",
    });
    assert.equal(
      pathBuilt,
      "11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/33333333-3333-4333-8333-333333333333.pdf",
    );

    const scrubbed = scrubSensitiveText(
      "Signed URL https://proj.supabase.co/storage/v1/object/sign/dispute-evidence/case-1/user-1/secret.pdf?token=abc123",
    );
    assert.equal(scrubbed.includes("dispute-evidence"), false);
    assert.equal(scrubbed.includes("secret.pdf"), false);
  });
});

describe("WP05 — Input Schemas, Notification Routing & SQL Safety Invariants", () => {
  it("validates dispute opening, responses, appeals, and separate general safety reports", () => {
    assert.equal(
      openRequestDisputeSchema.safeParse({
        requestId: "11111111-1111-4111-8111-111111111111",
        reasonCategory: "incomplete_delivery",
        summary: "Delivered files are missing the agreed design source assets.",
      }).success,
      true,
    );

    assert.equal(
      submitDisputeResponseSchema.safeParse({
        disputeId: "11111111-1111-4111-8111-111111111111",
        requestId: "22222222-2222-4222-8222-222222222222",
        message: "Here is my clarification with timestamped evidence.",
      }).success,
      true,
    );

    assert.equal(
      requestDisputeAppealSchema.safeParse({
        disputeId: "11111111-1111-4111-8111-111111111111",
        requestId: "22222222-2222-4222-8222-222222222222",
        appealReason: "The decision did not consider the attached transfer confirmation.",
      }).success,
      true,
    );

    // Safety report requires targetId for provider_profile/service/user
    assert.equal(
      submitSafetyReportSchema.safeParse({
        targetType: "provider_profile",
        targetId: null,
        category: "fraud_or_impersonation",
        description: "This profile is impersonating a licensed company.",
      }).success,
      false,
    );

    assert.equal(
      submitSafetyReportSchema.safeParse({
        targetType: "service",
        targetId: "11111111-1111-4111-8111-111111111111",
        category: "misleading_service",
        description: "The service listing advertises prohibited activities.",
      }).success,
      true,
    );
  });

  it("routes all WP05 notification types to the right workspace", () => {
    const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    assert.equal(
      resolveNotificationHref({ type: "dispute_queue_alert_for_admin", related_entity_id: id }),
      `/admin/disputes/${id}`,
    );
    assert.equal(
      resolveNotificationHref({ type: "safety_report_updated", related_entity_id: id }),
      "/account",
    );
    assert.equal(
      resolveNotificationHref({ type: "dispute_response_for_provider", related_entity_id: id }),
      `/provider/requests/${id}`,
    );
    assert.equal(
      resolveNotificationHref({ type: "dispute_appeal_for_customer", related_entity_id: id }),
      `/customer/requests/${id}`,
    );
  });

  it("verifies Migration 057 security, hold, appeal fairness, and zero-auto-penalty invariants", () => {
    assert.ok(MIGRATION_057.includes("uq_request_disputes_one_active_per_request"));
    assert.ok(MIGRATION_057.includes("CONFLICT_OF_INTEREST"));
    assert.ok(MIGRATION_057.includes("APPEAL_REQUIRES_DIFFERENT_REVIEWER"));
    assert.ok(MIGRATION_057.includes("RATE_LIMIT_EXCEEDED"));
    assert.ok(MIGRATION_057.includes("DUPLICATE_OPEN_REPORT"));
    assert.ok(MIGRATION_057.includes("SELF_REPORT_FORBIDDEN"));
    assert.ok(MIGRATION_057.includes("retention_release_at"));
    assert.ok(MIGRATION_057.includes("dispute_case_entries_select_authorized"));
    assert.ok(MIGRATION_057.includes("entry_type <> 'internal_note' OR visibility = 'admins_only'"));

    // Verify submit_safety_report NEVER mutates profiles.account_status or services.is_active
    const safetyFnStart = MIGRATION_057.indexOf("CREATE OR REPLACE FUNCTION public.submit_safety_report");
    const safetyFnEnd = MIGRATION_057.indexOf("REVOKE ALL ON FUNCTION public.submit_safety_report");
    const safetyFnBody = MIGRATION_057.slice(safetyFnStart, safetyFnEnd);
    assert.equal(safetyFnBody.includes("UPDATE public.profiles"), false);
    assert.equal(safetyFnBody.includes("UPDATE public.services"), false);
    assert.equal(safetyFnBody.includes("UPDATE public.provider_profiles"), false);

    // Verify admin_resolve_request_dispute NEVER fabricates payment confirmation
    const resolveStart = MIGRATION_057.indexOf("CREATE OR REPLACE FUNCTION public.admin_resolve_request_dispute");
    const resolveEnd = MIGRATION_057.indexOf("REVOKE ALL ON FUNCTION public.admin_resolve_request_dispute");
    const resolveBody = MIGRATION_057.slice(resolveStart, resolveEnd);
    assert.equal(resolveBody.includes("UPDATE public.payment_receipts"), false);
    assert.equal(resolveBody.includes("INSERT INTO public.payment_receipts"), false);
  });

  it("contains required Arabic contextual labels and 100% AR/EN i18n parity for WP05 keys", () => {
    const ar = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "messages/ar.json"), "utf8"),
    ) as Record<string, unknown>;
    const en = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "messages/en.json"), "utf8"),
    ) as Record<string, unknown>;

    const arDispute = (ar.Requests as Record<string, unknown>).dispute as Record<string, unknown>;
    assert.equal(arDispute.openTriggerButton, "لدي مشكلة في الطلب");
    assert.equal(arDispute.requestInterventionLabel, "طلب تدخل الإدارة");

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

    for (const ns of ["SafetyReports", "AdminDisputes"] as const) {
      assert.deepEqual(collectLeafKeys(ar[ns]), collectLeafKeys(en[ns]));
    }
    assert.deepEqual(
      collectLeafKeys((ar.Requests as Record<string, unknown>).dispute),
      collectLeafKeys((en.Requests as Record<string, unknown>).dispute),
    );
  });
});
