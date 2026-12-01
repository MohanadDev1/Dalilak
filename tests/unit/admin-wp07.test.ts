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
  filterAdminQuickPages,
  resolveAdminRouteMeta,
  resolveAuditEntityHref,
} from "../../src/features/admin/lib/admin-shell-helpers";
import {
  ADMIN_REVIEWS_ERROR_CODES,
  ALLOWED_ADMIN_REVIEW_MODERATION_COLUMNS,
  IMMUTABLE_ADMIN_REVIEW_CONTENT_COLUMNS,
  adminReviewListFilterSchema,
  buildStarDistributionBars,
  createDeleteReviewSchema,
  createHideReviewSchema,
  createUnhideReviewSchema,
  isValidDeleteConfirmationToken,
  mapAdminReviewListRpcPayload,
  normalizeRatingFilter,
  normalizeVisibilityFilter,
  parseAdminReviewRpcError,
  validateAdminReviewModerationColumns,
  type AdminReviewValidationMessages,
} from "../../src/features/admin/reviews/lib/review-admin-schemas";
import { ADMIN_ROUTE_NAMESPACES } from "../../src/lib/i18n/messages";

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, "../..");
const UUID_1 = "11111111-1111-4111-8111-111111111111";
const UUID_2 = "22222222-2222-4222-8222-222222222222";
const UUID_3 = "33333333-3333-4333-8333-333333333333";

const VALIDATION_MESSAGES: AdminReviewValidationMessages = {
  invalidId: "Invalid review ID",
  reasonRequired: "Reason is required",
  reasonMinLength: "Reason must be at least 5 characters",
  reasonMaxLength: "Reason cannot exceed 500 characters",
  confirmationRequired: "Checkbox confirmation is required",
  confirmationWordMismatch: "Type DELETE or حذف to confirm",
};

describe("WP-07 — RBAC permissions for reviews:read and reviews:manage", () => {
  it("blocks support_admin without reviews permissions from reading or moderating reviews", () => {
    const usersOnlySupport: AdminPermissionSubject = {
      role: "support_admin",
      permissions: [ADMIN_PERMISSIONS.USERS_READ],
      isActive: true,
    };

    assert.equal(
      hasAdminPermission(usersOnlySupport, ADMIN_PERMISSIONS.REVIEWS_READ),
      false,
    );
    assert.equal(
      hasAdminPermission(usersOnlySupport, ADMIN_PERMISSIONS.REVIEWS_MANAGE),
      false,
    );
  });

  it("allows support_admin with reviews:read to view reviews while denying moderation", () => {
    const readOnlySupport: AdminPermissionSubject = {
      role: "support_admin",
      permissions: [ADMIN_PERMISSIONS.REVIEWS_READ],
      isActive: true,
    };

    assert.equal(
      hasAdminPermission(readOnlySupport, ADMIN_PERMISSIONS.REVIEWS_READ),
      true,
    );
    assert.equal(
      hasAdminPermission(readOnlySupport, ADMIN_PERMISSIONS.REVIEWS_MANAGE),
      false,
    );
  });

  it("implies reviews:read from reviews:manage and grants full access to admin & super_admin", () => {
    const moderatorSupport: AdminPermissionSubject = {
      role: "support_admin",
      permissions: [ADMIN_PERMISSIONS.REVIEWS_MANAGE],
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
    const inactiveAdmin: AdminPermissionSubject = {
      role: "super_admin",
      permissions: ["all"],
      isActive: false,
    };

    assert.equal(
      hasAdminPermission(moderatorSupport, ADMIN_PERMISSIONS.REVIEWS_READ),
      true,
    );
    assert.equal(
      hasAdminPermission(moderatorSupport, ADMIN_PERMISSIONS.REVIEWS_MANAGE),
      true,
    );
    assert.equal(
      hasAdminPermission(standardAdmin, ADMIN_PERMISSIONS.REVIEWS_MANAGE),
      true,
    );
    assert.equal(
      hasAdminPermission(superAdmin, ADMIN_PERMISSIONS.REVIEWS_MANAGE),
      true,
    );
    assert.equal(
      hasAdminPermission(inactiveAdmin, ADMIN_PERMISSIONS.REVIEWS_READ),
      false,
    );
    assert.equal(
      hasAdminPermission(inactiveAdmin, ADMIN_PERMISSIONS.REVIEWS_MANAGE),
      false,
    );
  });
});

describe("WP-07 — Content Immutability, Moderation Validation & Payload Mappers", () => {
  it("prevents modifying rating, comment, customer_id, and other original content fields", () => {
    const allowedCheck = validateAdminReviewModerationColumns([
      ...ALLOWED_ADMIN_REVIEW_MODERATION_COLUMNS,
    ]);
    assert.equal(allowedCheck.ok, true);

    for (const immutableCol of IMMUTABLE_ADMIN_REVIEW_CONTENT_COLUMNS) {
      const check = validateAdminReviewModerationColumns([
        "is_visible",
        immutableCol,
      ]);
      assert.equal(check.ok, false);
      if (!check.ok) {
        assert.ok(check.forbiddenFields.includes(immutableCol));
      }
    }
  });

  it("enforces mandatory moderation reason on hide and validates unhide inputs", () => {
    const hideSchema = createHideReviewSchema(VALIDATION_MESSAGES);
    const unhideSchema = createUnhideReviewSchema(VALIDATION_MESSAGES);

    assert.equal(
      hideSchema.safeParse({ reviewId: UUID_1, reason: "" }).success,
      false,
    );
    assert.equal(
      hideSchema.safeParse({ reviewId: UUID_1, reason: "bad" }).success,
      false,
    );
    assert.equal(
      hideSchema.safeParse({ reviewId: UUID_1, reason: "x".repeat(501) })
        .success,
      false,
    );
    const validHide = hideSchema.safeParse({
      reviewId: UUID_1,
      reason: "Abusive language violating community guidelines",
    });
    assert.equal(validHide.success, true);

    const validUnhideEmpty = unhideSchema.safeParse({
      reviewId: UUID_1,
      reason: "   ",
    });
    assert.equal(validUnhideEmpty.success, true);
    if (validUnhideEmpty.success) {
      assert.equal(validUnhideEmpty.data.reason, undefined);
    }

    const validUnhideWithNote = unhideSchema.safeParse({
      reviewId: UUID_1,
      reason: "Reviewed appeal and confirmed review is genuine",
    });
    assert.equal(validUnhideWithNote.success, true);
  });

  it("enforces double confirmation (checkbox + DELETE/حذف word + reason) on permanent delete", () => {
    const deleteSchema = createDeleteReviewSchema(VALIDATION_MESSAGES);

    assert.equal(isValidDeleteConfirmationToken("DELETE"), true);
    assert.equal(isValidDeleteConfirmationToken("delete"), true);
    assert.equal(isValidDeleteConfirmationToken("حذف"), true);
    assert.equal(isValidDeleteConfirmationToken("REMOVE"), false);

    // Missing checkbox
    assert.equal(
      deleteSchema.safeParse({
        reviewId: UUID_1,
        reason: "Fraudulent spam review",
        confirmed: false,
        confirmationText: "DELETE",
      }).success,
      false,
    );

    // Wrong confirmation word
    assert.equal(
      deleteSchema.safeParse({
        reviewId: UUID_1,
        reason: "Fraudulent spam review",
        confirmed: true,
        confirmationText: "YES",
      }).success,
      false,
    );

    // Missing reason
    assert.equal(
      deleteSchema.safeParse({
        reviewId: UUID_1,
        reason: "   ",
        confirmed: true,
        confirmationText: "DELETE",
      }).success,
      false,
    );

    // Valid English double confirmation
    assert.equal(
      deleteSchema.safeParse({
        reviewId: UUID_1,
        reason: "Verified spam / hate speech violation",
        confirmed: true,
        confirmationText: "DELETE",
      }).success,
      true,
    );

    // Valid Arabic double confirmation
    assert.equal(
      deleteSchema.safeParse({
        reviewId: UUID_1,
        reason: "تقييم مخالف يحتوي على إساءة واضحة",
        confirmed: true,
        confirmationText: "حذف",
      }).success,
      true,
    );
  });

  it("validates list filters, rating/visibility normalizers, and star distribution bars", () => {
    assert.equal(normalizeRatingFilter("5"), 5);
    assert.equal(normalizeRatingFilter("1"), 1);
    assert.equal(normalizeRatingFilter("6"), null);
    assert.equal(normalizeRatingFilter("all"), null);
    assert.equal(normalizeVisibilityFilter("hidden"), "hidden");
    assert.equal(normalizeVisibilityFilter("visible"), "visible");
    assert.equal(normalizeVisibilityFilter("invalid"), "all");

    const parsedFilters = adminReviewListFilterSchema.safeParse({
      search: "ممتاز",
      rating: 5,
      visibility: "visible",
      providerId: UUID_1,
      customerId: UUID_2,
      page: 2,
      pageSize: 20,
    });
    assert.equal(parsedFilters.success, true);

    assert.equal(
      adminReviewListFilterSchema.safeParse({ rating: 0 }).success,
      false,
    );
    assert.equal(
      adminReviewListFilterSchema.safeParse({ providerId: "not-a-uuid" })
        .success,
      false,
    );

    const bars = buildStarDistributionBars({
      total: 10,
      ratingDistribution: { 1: 1, 2: 0, 3: 2, 4: 3, 5: 4 },
    });
    assert.deepEqual(
      bars.map((b) => [b.star, b.count, b.percentage]),
      [
        [5, 4, 40],
        [4, 3, 30],
        [3, 2, 20],
        [2, 0, 0],
        [1, 1, 10],
      ],
    );
  });

  it("maps deterministic RPC error prefixes safely without leaking SQL details", () => {
    assert.equal(
      parseAdminReviewRpcError("FORBIDDEN: reviews:manage permission required."),
      ADMIN_REVIEWS_ERROR_CODES.FORBIDDEN,
    );
    assert.equal(
      parseAdminReviewRpcError("REASON_REQUIRED: at least 5 chars"),
      ADMIN_REVIEWS_ERROR_CODES.REASON_REQUIRED,
    );
    assert.equal(
      parseAdminReviewRpcError("NOT_FOUND: review does not exist."),
      ADMIN_REVIEWS_ERROR_CODES.NOT_FOUND,
    );
    assert.equal(
      parseAdminReviewRpcError("ALREADY_HIDDEN: review is already hidden."),
      ADMIN_REVIEWS_ERROR_CODES.ALREADY_HIDDEN,
    );
    assert.equal(
      parseAdminReviewRpcError("ALREADY_VISIBLE: review is already visible."),
      ADMIN_REVIEWS_ERROR_CODES.ALREADY_VISIBLE,
    );
    assert.equal(
      parseAdminReviewRpcError(
        "FORBIDDEN: administrators may only update review moderation fields and cannot alter rating, comment, or ownership fields.",
      ),
      ADMIN_REVIEWS_ERROR_CODES.IMMUTABLE_CONTENT_FORBIDDEN,
    );
    assert.equal(
      parseAdminReviewRpcError("relation pg_internal_secret does not exist"),
      ADMIN_REVIEWS_ERROR_CODES.OPERATION_FAILED,
    );
  });

  it("maps admin_list_reviews RPC payload accurately including moderation metadata and stats", () => {
    const mapped = mapAdminReviewListRpcPayload(
      {
        items: [
          {
            id: UUID_1,
            rating: 2,
            comment: "Delayed arrival without notice",
            is_visible: false,
            service_request_id: UUID_3,
            moderated_by: UUID_2,
            moderated_by_name: "Super Admin",
            moderated_at: "2026-12-01T14:00:00Z",
            moderation_reason: "Pending dispute review",
            created_at: "2026-11-30T10:00:00Z",
            updated_at: "2026-12-01T14:00:00Z",
            customer: {
              id: UUID_2,
              full_name: "Ahmed Ali",
              email: "ahmed@example.com",
              avatar_url: null,
              account_status: "active",
            },
            provider: {
              id: UUID_3,
              user_id: UUID_1,
              display_name: "Al-Noor Electrical",
              slug: "al-noor-electrical",
              avatar_url: null,
              verification_status: "verified",
              average_rating: "4.67",
              visible_reviews_count: 3,
            },
            service: {
              id: UUID_1,
              slug: "home-wiring",
              title_ar: "تمديدات كهربائية",
              title_en: "Home Wiring",
            },
          },
        ],
        total_count: 1,
        stats: {
          total: 5,
          visible: 4,
          hidden: 1,
          average_visible_rating: "4.50",
          rating_distribution: { "1": 0, "2": 1, "3": 0, "4": 2, "5": 2 },
        },
        filter_options: {
          providers: [{ id: UUID_3, display_name: "Al-Noor Electrical" }],
          customers: [
            { id: UUID_2, full_name: "Ahmed Ali", email: "ahmed@example.com" },
          ],
        },
      },
      1,
      20,
    );

    assert.ok(mapped);
    assert.equal(mapped.totalCount, 1);
    assert.equal(mapped.stats.total, 5);
    assert.equal(mapped.stats.visible, 4);
    assert.equal(mapped.stats.hidden, 1);
    assert.equal(mapped.stats.averageVisibleRating, 4.5);
    assert.equal(mapped.stats.ratingDistribution[5], 2);
    assert.equal(mapped.items[0]?.isVisible, false);
    assert.equal(mapped.items[0]?.moderationReason, "Pending dispute review");
    assert.equal(mapped.items[0]?.moderatedByName, "Super Admin");
    assert.equal(mapped.items[0]?.provider.averageRating, 4.67);
    assert.equal(mapped.items[0]?.provider.visibleReviewsCount, 3);
    assert.equal(mapped.filterOptions.providers.length, 1);
    assert.equal(mapped.filterOptions.customers.length, 1);
  });
});

describe("WP-07 — SQL Migration 044, Audit, Cache Revalidation & Navigation Invariants", () => {
  it("creates migration 044 with moderation columns, column-protection trigger, RLS, audit logging, and live rating recalculation", () => {
    const sqlPath = path.join(
      WORKSPACE_ROOT,
      "supabase/migrations/20261201000044_admin_reviews_management.sql",
    );
    const sql = fs.readFileSync(sqlPath, "utf8");

    // Moderation columns
    assert.match(sql, /ADD COLUMN IF NOT EXISTS moderated_by uuid NULL/);
    assert.match(sql, /ADD COLUMN IF NOT EXISTS moderated_at timestamptz NULL/);
    assert.match(sql, /ADD COLUMN IF NOT EXISTS moderation_reason text NULL/);
    assert.match(sql, /fk_reviews_moderated_by/);
    assert.match(sql, /chk_reviews_moderation_reason_length/);

    // Granular RBAC helper & RLS policies
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.can_read_admin_reviews\(\)/);
    assert.match(sql, /CREATE POLICY "reviews_select_public"/);
    assert.match(sql, /CREATE POLICY "reviews_update_customer_or_admin"/);

    // Column-protection trigger forbidding rating/comment/customer_id mutation
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.guard_review_moderation_columns\(\)/);
    assert.match(sql, /NEW\.rating IS DISTINCT FROM OLD\.rating/);
    assert.match(sql, /NEW\.comment IS DISTINCT FROM OLD\.comment/);
    assert.match(sql, /NEW\.customer_id IS DISTINCT FROM OLD\.customer_id/);
    assert.match(sql, /NEW\.moderated_by IS DISTINCT FROM OLD\.moderated_by/);
    assert.match(sql, /NEW\.moderated_at IS DISTINCT FROM OLD\.moderated_at/);
    assert.match(sql, /NEW\.moderation_reason IS DISTINCT FROM OLD\.moderation_reason/);
    assert.match(sql, /CREATE TRIGGER trg_reviews_guard_moderation_columns/);

    // Atomic RPCs + row lock + immutable audit + provider rating recomputation
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.admin_list_reviews\(/);
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.admin_hide_review\(/);
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.admin_unhide_review\(/);
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.admin_delete_review\(/);
    assert.match(sql, /'hide_review'/);
    assert.match(sql, /'unhide_review'/);
    assert.match(sql, /'delete_review'/);
    assert.match(sql, /app_private\.record_admin_activity\(/);
    assert.match(sql, /FOR UPDATE;/);
    assert.match(sql, /'provider_average_rating'/);
    assert.match(sql, /'provider_visible_reviews_count'/);
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.admin_hide_review/);
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.admin_unhide_review/);
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.admin_delete_review/);
  });

  it("enforces RBAC, cache revalidation, and zero service_role or content editing in Server Actions & UI", () => {
    const actionsPath = path.join(
      WORKSPACE_ROOT,
      "src/features/admin/reviews/actions/review-admin-actions.ts",
    );
    const managerPath = path.join(
      WORKSPACE_ROOT,
      "src/features/admin/reviews/components/admin-reviews-manager.tsx",
    );
    const dialogsPath = path.join(
      WORKSPACE_ROOT,
      "src/features/admin/reviews/components/review-moderation-dialogs.tsx",
    );

    const actions = fs.readFileSync(actionsPath, "utf8");
    const manager = fs.readFileSync(managerPath, "utf8");
    const dialogs = fs.readFileSync(dialogsPath, "utf8");

    assert.match(actions, /requireAdminPermission/);
    assert.match(actions, /ADMIN_PERMISSIONS\.REVIEWS_READ/);
    assert.match(actions, /ADMIN_PERMISSIONS\.REVIEWS_MANAGE/);
    assert.match(actions, /revalidatePublicCatalogTags\(/);
    assert.match(actions, /PUBLIC_CACHE_TAGS\.reviews/);
    assert.match(actions, /PUBLIC_CACHE_TAGS\.providers/);
    assert.match(actions, /ROUTES\.providers/);
    assert.match(actions, /ROUTES\.search/);
    assert.doesNotMatch(actions, /service_role|createSupabaseAdminClient/);
    assert.doesNotMatch(manager, /service_role|as never/);
    assert.doesNotMatch(dialogs, /service_role|as never/);
  });

  it("activates /admin/reviews in navigation, breadcrumbs, audit links, quick search, and namespaces", () => {
    const reviewsNav = ADMIN_NAV_SECTIONS.find((item) => item.id === "reviews");
    assert.ok(reviewsNav);
    assert.equal(reviewsNav.href, "/admin/reviews");
    assert.equal(reviewsNav.isComingSoon, false);
    assert.equal(reviewsNav.requiredPermission, ADMIN_PERMISSIONS.REVIEWS_READ);

    const routeMeta = resolveAdminRouteMeta("/en/admin/reviews");
    assert.equal(routeMeta.titleKey, "nav.reviews");
    assert.equal(routeMeta.subtitleKey, "modules.reviewsDesc");

    assert.equal(resolveAuditEntityHref("review", UUID_1), "/admin/reviews");

    const reviewsAdmin: AdminPermissionSubject = {
      role: "support_admin",
      permissions: [ADMIN_PERMISSIONS.REVIEWS_READ],
      isActive: true,
    };
    assert.ok(
      filterAdminQuickPages("reviews", reviewsAdmin).some(
        (p) => p.href === "/admin/reviews",
      ),
    );
    assert.ok(
      filterAdminQuickPages("تقييمات", reviewsAdmin).some(
        (p) => p.href === "/admin/reviews",
      ),
    );

    assert.ok(
      (ADMIN_ROUTE_NAMESPACES as readonly string[]).includes("AdminReviews"),
    );
  });
});
