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
  adminProviderListFilterSchema,
  computeSignedUrlExpiry,
  createReviewProviderVerificationSchema,
  createReviewQualificationSchema,
  createSetProviderPublicationSchema,
  isQualificationDocumentPathOwnedByUser,
  parseAdminPendingQualificationsRpcPayload,
  parseAdminProviderDetailRpcPayload,
  parseAdminProviderListRpcPayload,
  parseAdminProviderRpcError,
} from "@/features/admin/providers/lib/provider-review-schemas";
import { QUALIFICATION_SIGNED_URL_TTL_SECONDS } from "@/features/providers/constants";

const PROJECT_ROOT = process.cwd();
const VALID_UUID_1 = "11111111-1111-4111-8111-111111111111";
const VALID_UUID_2 = "22222222-2222-4222-8222-222222222222";

function readProjectFile(relativePath: string): string {
  return fs.readFileSync(path.join(PROJECT_ROOT, relativePath), "utf8");
}

describe("WP-03 — RBAC separation for provider verification & moderation", () => {
  it("prevents a read-only support_admin (providers:read) from verifying or unpublishing providers", () => {
    const readOnlySupport = {
      role: "support_admin" as const,
      permissions: [ADMIN_PERMISSIONS.PROVIDERS_READ],
      isActive: true,
    };

    assert.equal(
      hasAdminPermission(readOnlySupport, ADMIN_PERMISSIONS.PROVIDERS_READ),
      true,
    );
    assert.equal(
      hasAdminPermission(readOnlySupport, ADMIN_PERMISSIONS.PROVIDERS_VERIFY),
      false,
    );
    assert.equal(
      hasAdminPermission(readOnlySupport, ADMIN_PERMISSIONS.PROVIDERS_MANAGE),
      false,
    );
  });

  it("allows a verifier support_admin (providers:verify) to read & verify, but blocks unpublishing without providers:manage", () => {
    const verifierSupport = {
      role: "support_admin" as const,
      permissions: [ADMIN_PERMISSIONS.PROVIDERS_VERIFY],
      isActive: true,
    };

    assert.equal(
      hasAdminPermission(verifierSupport, ADMIN_PERMISSIONS.PROVIDERS_READ),
      true,
    );
    assert.equal(
      hasAdminPermission(verifierSupport, ADMIN_PERMISSIONS.PROVIDERS_VERIFY),
      true,
    );
    assert.equal(
      hasAdminPermission(verifierSupport, ADMIN_PERMISSIONS.PROVIDERS_MANAGE),
      false,
    );
  });

  it("denies a support_admin without provider permissions from reading providers or previewing documents", () => {
    const categoriesOnlyAdmin = {
      role: "support_admin" as const,
      permissions: [ADMIN_PERMISSIONS.CATEGORIES_MANAGE],
      isActive: true,
    };

    assert.equal(
      hasAdminPermission(categoriesOnlyAdmin, ADMIN_PERMISSIONS.PROVIDERS_READ),
      false,
    );
    assert.equal(
      hasAdminPermission(
        categoriesOnlyAdmin,
        ADMIN_PERMISSIONS.PROVIDERS_VERIFY,
      ),
      false,
    );
  });

  it("grants full verification and publication moderation to active admin and super_admin", () => {
    for (const role of ["admin", "super_admin"] as const) {
      const subject = { role, permissions: ["all"], isActive: true };
      assert.equal(
        hasAdminPermission(subject, ADMIN_PERMISSIONS.PROVIDERS_READ),
        true,
      );
      assert.equal(
        hasAdminPermission(subject, ADMIN_PERMISSIONS.PROVIDERS_VERIFY),
        true,
      );
      assert.equal(
        hasAdminPermission(subject, ADMIN_PERMISSIONS.PROVIDERS_MANAGE),
        true,
      );
    }
  });
});

describe("WP-03 — Validation schemas (approve, reject, revoke, qualifications, publication, filters)", () => {
  it("parses and normalizes provider directory filters across all supported states", () => {
    for (const status of [
      "all",
      "pending",
      "unverified",
      "verified",
      "rejected",
    ] as const) {
      const parsed = adminProviderListFilterSchema.safeParse({
        search: "  Ahmed  ",
        verificationStatus: status,
        publicationStatus: "published",
        availability: "available",
        categoryId: VALID_UUID_1,
        city: "Sana'a",
        queueOnly: status === "pending",
        page: 2,
        pageSize: 20,
      });
      assert.equal(parsed.success, true, `Status ${status} must validate`);
      if (parsed.success) {
        assert.equal(parsed.data.search, "Ahmed");
        assert.equal(parsed.data.verificationStatus, status);
      }
    }

    assert.equal(
      adminProviderListFilterSchema.safeParse({
        verificationStatus: "invalid_status",
      }).success,
      false,
    );
    assert.equal(
      adminProviderListFilterSchema.safeParse({ categoryId: "not-a-uuid" })
        .success,
      false,
    );
  });

  it("validates provider verification approval, blocks rejection without reason, and allows valid rejection/revocation", () => {
    const schema = createReviewProviderVerificationSchema();

    // Approve without rejection reason -> valid
    assert.equal(
      schema.safeParse({
        providerId: VALID_UUID_1,
        decision: "approve",
        verificationNotes: "Verified national ID and certificates.",
      }).success,
      true,
    );

    // Reject without reason -> MUST fail
    const missingReason = schema.safeParse({
      providerId: VALID_UUID_1,
      decision: "reject",
      rejectionReason: "   ",
    });
    assert.equal(missingReason.success, false);

    // Reject with too-short reason -> MUST fail
    assert.equal(
      schema.safeParse({
        providerId: VALID_UUID_1,
        decision: "reject",
        rejectionReason: "no",
      }).success,
      false,
    );

    // Reject with valid reason -> succeeds
    assert.equal(
      schema.safeParse({
        providerId: VALID_UUID_1,
        decision: "reject",
        rejectionReason: "Supporting certificate is illegible; please re-upload.",
      }).success,
      true,
    );

    // Revoke without reason -> MUST fail; with reason -> succeeds
    assert.equal(
      schema.safeParse({
        providerId: VALID_UUID_1,
        decision: "revoke",
        rejectionReason: "",
      }).success,
      false,
    );
    assert.equal(
      schema.safeParse({
        providerId: VALID_UUID_1,
        decision: "revoke",
        rejectionReason: "License expired and requires renewal verification.",
      }).success,
      true,
    );
  });

  it("validates qualification approval & requires reason on qualification rejection", () => {
    const schema = createReviewQualificationSchema();

    assert.equal(
      schema.safeParse({
        qualificationId: VALID_UUID_2,
        decision: "approve",
      }).success,
      true,
    );

    assert.equal(
      schema.safeParse({
        qualificationId: VALID_UUID_2,
        decision: "reject",
        rejectionReason: "",
      }).success,
      false,
    );

    assert.equal(
      schema.safeParse({
        qualificationId: VALID_UUID_2,
        decision: "reject",
        rejectionReason: "Issuing institution stamp is missing.",
      }).success,
      true,
    );
  });

  it("requires a documented violation reason when unpublishing a provider profile", () => {
    const schema = createSetProviderPublicationSchema();

    assert.equal(
      schema.safeParse({
        providerId: VALID_UUID_1,
        isPublished: false,
        reason: "",
      }).success,
      false,
    );

    assert.equal(
      schema.safeParse({
        providerId: VALID_UUID_1,
        isPublished: false,
        reason: "Misleading claims in profile description violating platform terms.",
      }).success,
      true,
    );

    assert.equal(
      schema.safeParse({
        providerId: VALID_UUID_1,
        isPublished: true,
      }).success,
      true,
    );
  });
});

describe("WP-03 — Payload mappers, RPC error sanitization & Signed URL invariants", () => {
  it("parses admin_list_providers and admin_list_pending_qualifications payloads cleanly", () => {
    const listResult = parseAdminProviderListRpcPayload(
      {
        items: [
          {
            id: VALID_UUID_1,
            user_id: VALID_UUID_2,
            slug: "eng-salem",
            display_name: "Eng. Salem",
            owner_name: "Salem Ali",
            owner_email: "salem@example.com",
            owner_account_status: "active",
            primary_category_id: VALID_UUID_1,
            category_name_ar: "الهندسة",
            category_name_en: "Engineering",
            city: "Sana'a",
            delivery_preference: "both",
            verification_status: "pending",
            is_published: true,
            is_available: true,
            years_of_experience: 6,
            created_at: "2026-11-10T09:00:00Z",
            updated_at: "2026-11-15T12:00:00Z",
            qualifications_count: 2,
            pending_qualifications_count: 1,
            verified_qualifications_count: 1,
            services_count: 3,
          },
        ],
        total_count: 25,
        summary: {
          total_providers: 25,
          pending_providers: 4,
          unverified_providers: 10,
          verified_providers: 9,
          rejected_providers: 2,
          published_providers: 18,
          pending_qualifications: 6,
        },
        cities: ["Aden", "Sana'a"],
      },
      [{ id: VALID_UUID_1, nameAr: "الهندسة", nameEn: "Engineering" }],
      1,
      20,
    );

    assert.ok(listResult);
    assert.equal(listResult.items.length, 1);
    assert.equal(listResult.totalPages, 2);
    assert.equal(listResult.summary.pendingProviders, 4);
    assert.equal(listResult.summary.pendingQualifications, 6);
    assert.equal(listResult.items[0]?.pendingQualificationsCount, 1);

    const pendingQuals = parseAdminPendingQualificationsRpcPayload({
      items: [
        {
          id: VALID_UUID_2,
          provider_id: VALID_UUID_1,
          provider_display_name: "Eng. Salem",
          provider_slug: "eng-salem",
          provider_verification_status: "pending",
          title: "BSc Civil Engineering",
          institution_name: "Sana'a University",
          credential_type: "academic_degree",
          issue_year: 2020,
          has_supporting_document: true,
          document_file_name: "degree.pdf",
          verification_status: "pending",
          created_at: "2026-11-14T10:00:00Z",
        },
      ],
      total_count: 1,
    });

    assert.ok(pendingQuals);
    assert.equal(pendingQuals.totalCount, 1);
    assert.equal(pendingQuals.items[0]?.hasSupportingDocument, true);
  });

  it("parses admin_get_provider_detail payload without exposing raw storage paths", () => {
    const detail = parseAdminProviderDetailRpcPayload({
      provider: {
        id: VALID_UUID_1,
        user_id: VALID_UUID_2,
        slug: "eng-salem",
        display_name: "Eng. Salem",
        verification_status: "verified",
        verified_at: "2026-11-16T10:00:00Z",
        verified_by: VALID_UUID_2,
        verified_by_name: "Root Admin",
        verification_notes: "All documents verified.",
        rejection_reason: null,
        is_available: true,
        is_published: true,
        delivery_preference: "both",
        skills: ["AutoCAD", "Structural Analysis"],
        years_of_experience: 6,
        created_at: "2026-11-10T09:00:00Z",
        updated_at: "2026-11-16T10:00:00Z",
      },
      owner: {
        id: VALID_UUID_2,
        full_name: "Salem Ali",
        email: "salem@example.com",
        account_status: "active",
        preferred_locale: "en",
      },
      counts: {
        services_count: 3,
        published_services_count: 2,
        portfolio_count: 4,
        reviews_count: 5,
      },
      qualifications: [
        {
          id: VALID_UUID_2,
          provider_id: VALID_UUID_1,
          title: "BSc Civil Engineering",
          institution_name: "Sana'a University",
          credential_type: "academic_degree",
          issue_year: 2020,
          has_supporting_document: true,
          document_file_name: "degree.pdf",
          verification_status: "verified",
          verified_at: "2026-11-16T09:50:00Z",
          verified_by: VALID_UUID_2,
          verified_by_name: "Root Admin",
          rejection_reason: null,
          created_at: "2026-11-14T10:00:00Z",
          updated_at: "2026-11-16T09:50:00Z",
        },
      ],
      audit_logs: [
        {
          id: "33333333-3333-4333-8333-333333333333",
          admin_id: VALID_UUID_2,
          admin_name: "Root Admin",
          entity_type: "provider",
          entity_id: VALID_UUID_1,
          action_type: "approve_provider_verification",
          reason: "All documents verified.",
          created_at: "2026-11-16T10:00:00Z",
        },
      ],
    });

    assert.ok(detail);
    assert.equal(detail.owner.preferredLocale, "en");
    assert.equal(detail.verifiedByName, "Root Admin");
    assert.equal(detail.qualifications.length, 1);
    assert.equal(
      "document_storage_path" in (detail.qualifications[0] as object),
      false,
    );
    assert.equal(detail.auditLogs.length, 1);
  });

  it("validates qualification storage path ownership and computes exact Signed URL TTL expiry", () => {
    assert.equal(
      isQualificationDocumentPathOwnedByUser(
        `${VALID_UUID_2}/abc-123.pdf`,
        VALID_UUID_2,
      ),
      true,
    );

    // Cross-tenant & path traversal attacks MUST be rejected
    assert.equal(
      isQualificationDocumentPathOwnedByUser(
        `${VALID_UUID_1}/abc-123.pdf`,
        VALID_UUID_2,
      ),
      false,
    );
    assert.equal(
      isQualificationDocumentPathOwnedByUser(
        `${VALID_UUID_2}/../${VALID_UUID_1}/secret.pdf`,
        VALID_UUID_2,
      ),
      false,
    );
    assert.equal(
      isQualificationDocumentPathOwnedByUser(
        `/${VALID_UUID_2}/secret.pdf`,
        VALID_UUID_2,
      ),
      false,
    );

    const fixedNow = Date.parse("2026-12-01T12:00:00.000Z");
    const expiry = computeSignedUrlExpiry(
      QUALIFICATION_SIGNED_URL_TTL_SECONDS,
      fixedNow,
    );
    assert.equal(expiry.expiresInSeconds, 300);
    assert.equal(expiry.expiresAt, "2026-12-01T12:05:00.000Z");
  });

  it("maps RPC errors deterministically without exposing raw PostgreSQL messages", () => {
    assert.equal(
      parseAdminProviderRpcError("FORBIDDEN: providers:verify required"),
      "FORBIDDEN",
    );
    assert.equal(
      parseAdminProviderRpcError("REJECTION_REASON_REQUIRED: min 5 chars"),
      "REJECTION_REASON_REQUIRED",
    );
    assert.equal(
      parseAdminProviderRpcError("REASON_REQUIRED: min 5 chars"),
      "REASON_REQUIRED",
    );
    assert.equal(
      parseAdminProviderRpcError("INVALID_STATE_TRANSITION: not verified"),
      "INVALID_STATE_TRANSITION",
    );
    assert.equal(
      parseAdminProviderRpcError("NO_STATUS_CHANGE: already verified"),
      "NO_STATUS_CHANGE",
    );
    assert.equal(
      parseAdminProviderRpcError('relation "public.provider_profiles" locked'),
      "SERVER_ERROR",
    );
  });
});

describe("WP-03 — SQL migration 040, Signed URL hardening, navigation & UI invariants", () => {
  const migrationSql = readProjectFile(
    "supabase/migrations/20261201000040_admin_provider_verification.sql",
  );
  const providersActionsSrc = readProjectFile(
    "src/features/providers/actions.ts",
  );
  const adminProviderActionsSrc = readProjectFile(
    "src/features/admin/providers/actions/provider-review-actions.ts",
  );

  it("extends provider_profiles and qualifications and enforces atomic audit + localized verification_updated notifications", () => {
    assert.ok(migrationSql.includes("ADD COLUMN IF NOT EXISTS verified_by uuid"));
    assert.ok(
      migrationSql.includes("ADD COLUMN IF NOT EXISTS verification_notes text"),
    );
    assert.ok(
      migrationSql.includes("ADD COLUMN IF NOT EXISTS rejection_reason text"),
    );

    for (const rpcName of [
      "public.admin_review_provider_verification",
      "public.admin_review_qualification",
      "public.admin_set_provider_publication_status",
      "public.admin_list_providers",
      "public.admin_list_pending_qualifications",
      "public.admin_get_provider_detail",
    ]) {
      assert.ok(
        migrationSql.includes(`CREATE OR REPLACE FUNCTION ${rpcName}`),
        `Migration 040 must define ${rpcName}`,
      );
    }

    assert.ok(
      migrationSql.includes("public.has_admin_permission('providers:verify')"),
      "Verification RPCs and triggers must enforce providers:verify",
    );
    assert.ok(
      migrationSql.includes("public.has_admin_permission('providers:manage')"),
      "Publication moderation RPC must enforce providers:manage",
    );
    assert.ok(
      migrationSql.includes("app_private.record_admin_activity("),
      "Verification RPCs must record audit logs in admin_activity_logs",
    );
    assert.ok(
      migrationSql.includes("'verification_updated'"),
      "Verification RPCs must insert verification_updated notifications",
    );
    assert.ok(
      migrationSql.includes("preferred_locale = 'en'"),
      "Notifications must localize title/message by owner preferred_locale ('ar' / 'en')",
    );
    assert.ok(
      migrationSql.includes("public.can_read_admin_providers()"),
      "Storage provider-documents SELECT policy must restrict staff access via can_read_admin_providers()",
    );
  });

  it("hardens getQualificationDocumentSignedUrlAction and reuses it from admin provider preview", () => {
    assert.ok(
      providersActionsSrc.includes("ADMIN_PERMISSIONS.PROVIDERS_READ"),
      "getQualificationDocumentSignedUrlAction must check providers:read instead of generic admin flag",
    );
    assert.ok(
      providersActionsSrc.includes("isQualificationDocumentPathOwnedByUser("),
      "getQualificationDocumentSignedUrlAction must verify document storage path ownership",
    );
    assert.ok(
      providersActionsSrc.includes("QUALIFICATION_SIGNED_URL_TTL_SECONDS"),
      "Signed URL must enforce finite TTL",
    );
    assert.ok(
      adminProviderActionsSrc.includes("getQualificationDocumentSignedUrlAction"),
      "Admin preview action must reuse getQualificationDocumentSignedUrlAction",
    );
  });

  it("activates Providers module in ADMIN_NAV_SECTIONS and provides dedicated pages + loading skeletons", () => {
    const providersNav = ADMIN_NAV_SECTIONS.find((s) => s.id === "providers");
    assert.ok(providersNav);
    assert.equal(providersNav.isComingSoon, false);
    assert.equal(providersNav.href, "/admin/providers");

    for (const file of [
      "src/app/[locale]/admin/providers/page.tsx",
      "src/app/[locale]/admin/providers/loading.tsx",
      "src/app/[locale]/admin/providers/[id]/page.tsx",
      "src/app/[locale]/admin/providers/[id]/loading.tsx",
    ]) {
      assert.equal(
        fs.existsSync(path.join(PROJECT_ROOT, file)),
        true,
        `${file} must exist`,
      );
    }
  });
});
