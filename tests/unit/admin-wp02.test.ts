import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  doesCategoryRequireReassignment,
  parseCategoryRpcErrorCode,
  resolveReassignFeedback,
} from "@/features/admin/categories/lib/category-delete-policy";
import { createSwapCategoryOrderSchema } from "@/features/admin/categories/lib/category-validation";
import { parseAdminOverviewStatsRpcPayload } from "@/features/admin/lib/admin-stats-mapper";
import {
  mapRawAdminAssignment,
  mapRawAuditLogsMeta,
  normalizeAuditPagination,
  parseAdminUserListRpcPayload,
} from "@/features/admin/users/lib/admin-user-mappers";

const PROJECT_ROOT = process.cwd();

function readProjectFile(relativePath: string): string {
  return fs.readFileSync(path.join(PROJECT_ROOT, relativePath), "utf8");
}

function collectLeafKeys(
  obj: Record<string, unknown>,
  prefix = "",
): Map<string, string> {
  const result = new Map<string, string>();
  for (const [key, value] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      for (const [childKey, childType] of collectLeafKeys(
        value as Record<string, unknown>,
        fullKey,
      )) {
        result.set(childKey, childType);
      }
    } else {
      result.set(fullKey, typeof value);
    }
  }
  return result;
}

describe("WP-02 — Category deletion & reassignment policy", () => {
  it("allows direct deletion only when services, providers, and subcategories are all zero", () => {
    assert.equal(
      doesCategoryRequireReassignment({
        servicesCount: 0,
        providersCount: 0,
        subcategoriesCount: 0,
      }),
      false,
    );
  });

  it("blocks direct deletion when servicesCount = 0 AND providersCount > 0", () => {
    assert.equal(
      doesCategoryRequireReassignment({
        servicesCount: 0,
        providersCount: 3,
        subcategoriesCount: 0,
      }),
      true,
    );
  });

  it("blocks direct deletion when services or subcategories exist", () => {
    assert.equal(
      doesCategoryRequireReassignment({
        servicesCount: 2,
        providersCount: 0,
        subcategoriesCount: 0,
      }),
      true,
    );
    assert.equal(
      doesCategoryRequireReassignment({
        servicesCount: 0,
        providersCount: 0,
        subcategoriesCount: 1,
      }),
      true,
    );
  });

  it("produces accurate reassignment feedback for all four count combinations", () => {
    assert.deepEqual(
      resolveReassignFeedback({
        reassignedServicesCount: 4,
        reassignedProvidersCount: 2,
      }),
      { kind: "both", servicesCount: 4, providersCount: 2 },
    );

    assert.deepEqual(
      resolveReassignFeedback({
        reassignedServicesCount: 5,
        reassignedProvidersCount: 0,
      }),
      { kind: "services", servicesCount: 5 },
    );

    // Critical WP-02 regression check: never report "0 services reassigned" when providers moved
    assert.deepEqual(
      resolveReassignFeedback({
        reassignedServicesCount: 0,
        reassignedProvidersCount: 3,
      }),
      { kind: "providers", providersCount: 3 },
    );

    assert.deepEqual(
      resolveReassignFeedback({
        reassignedServicesCount: 0,
        reassignedProvidersCount: 0,
      }),
      { kind: "none" },
    );
  });

  it("maps deterministic atomic RPC exception prefixes safely without leaking raw SQL", () => {
    assert.deepEqual(
      parseCategoryRpcErrorCode("CATEGORY_HAS_PROVIDERS:4"),
      { code: "CATEGORY_HAS_PROVIDERS", count: 4 },
    );
    assert.deepEqual(
      parseCategoryRpcErrorCode("CATEGORY_HAS_SERVICES:12"),
      { code: "CATEGORY_HAS_SERVICES", count: 12 },
    );
    assert.deepEqual(
      parseCategoryRpcErrorCode("CATEGORY_HAS_SUBCATEGORIES:2"),
      { code: "CATEGORY_HAS_SUBCATEGORIES", count: 2 },
    );
    assert.deepEqual(
      parseCategoryRpcErrorCode("SUBCATEGORY_HAS_SERVICES:6"),
      { code: "SUBCATEGORY_HAS_SERVICES", count: 6 },
    );
    assert.deepEqual(
      parseCategoryRpcErrorCode(
        "INVALID_REASSIGN_SUBCATEGORY_TARGET: inactive subcategory",
      ),
      { code: "INVALID_REASSIGN_TARGET", isSubcategoryTarget: true },
    );
    assert.deepEqual(
      parseCategoryRpcErrorCode(
        "INVALID_REASSIGN_TARGET: target category must be active",
      ),
      { code: "INVALID_REASSIGN_TARGET", isSubcategoryTarget: false },
    );
    assert.deepEqual(
      parseCategoryRpcErrorCode(
        "REASSIGN_CATEGORY_REQUIRED: destination category missing",
      ),
      { code: "VALIDATION_ERROR", isReassignCategoryRequired: true },
    );
    assert.deepEqual(
      parseCategoryRpcErrorCode("SAME_REASSIGN_TARGET: same id"),
      { code: "SAME_REASSIGN_TARGET" },
    );
    assert.deepEqual(
      parseCategoryRpcErrorCode("FORBIDDEN: categories:manage required"),
      { code: "FORBIDDEN" },
    );
    assert.deepEqual(
      parseCategoryRpcErrorCode("NOT_FOUND: missing category"),
      { code: "NOT_FOUND" },
    );
    assert.deepEqual(
      parseCategoryRpcErrorCode(
        'deadlock detected on relation "public.services"',
        "40P01",
      ),
      { code: "SERVER_ERROR" },
    );
    assert.deepEqual(
      parseCategoryRpcErrorCode("permission denied for table categories", "42501"),
      { code: "FORBIDDEN" },
    );
  });

  it("validates swap category order input and rejects identical IDs", () => {
    const schema = createSwapCategoryOrderSchema();
    const idA = "11111111-1111-4111-8111-111111111111";
    const idB = "22222222-2222-4222-8222-222222222222";

    assert.equal(
      schema.safeParse({ firstCategoryId: idA, secondCategoryId: idB }).success,
      true,
    );
    assert.equal(
      schema.safeParse({ firstCategoryId: idA, secondCategoryId: idA }).success,
      false,
    );
    assert.equal(
      schema.safeParse({ firstCategoryId: "bad-id", secondCategoryId: idB })
        .success,
      false,
    );
  });
});

describe("WP-02 — Admin platform overview statistics mapper", () => {
  const validRpcPayload = {
    total_users: 120,
    active_users: 115,
    suspended_users: 5,
    total_providers: 34,
    verified_providers: 26,
    pending_providers: 4,
    total_categories: 10,
    active_categories: 8,
    pending_qualifications: 6,
    total_services: 75,
    total_service_requests: 210,
    pending_requests: 19,
    expired_pending_requests: 3,
    total_reviews: 64,
    pending_payment_receipts: 7,
    new_users_7d: 11,
    new_users_30d: 42,
    new_providers_7d: 3,
    new_providers_30d: 12,
    new_requests_7d: 25,
    new_requests_30d: 88,
  };

  it("maps complete live RPC payload including bigint string counts accurately", () => {
    const parsed = parseAdminOverviewStatsRpcPayload({
      ...validRpcPayload,
      total_users: "120",
      pending_payment_receipts: "7",
    });

    assert.ok(parsed);
    assert.equal(parsed.totalUsers, 120);
    assert.equal(parsed.activeUsers, 115);
    assert.equal(parsed.suspendedUsers, 5);
    assert.equal(parsed.activeCategories, 8);
    assert.equal(parsed.totalCategories, 10);
    assert.equal(parsed.pendingQualifications, 6);
    assert.equal(parsed.pendingRequests, 19);
    assert.equal(parsed.expiredPendingRequests, 3);
    assert.equal(parsed.pendingPaymentReceipts, 7);
    assert.equal(parsed.newUsers7d, 11);
    assert.equal(parsed.newUsers30d, 42);
    assert.equal(parsed.newProviders7d, 3);
    assert.equal(parsed.newProviders30d, 12);
    assert.equal(parsed.newRequests7d, 25);
    assert.equal(parsed.newRequests30d, 88);
  });

  it("returns null on malformed, incomplete, or null payloads instead of zero-filling", () => {
    assert.equal(parseAdminOverviewStatsRpcPayload(null), null);
    assert.equal(parseAdminOverviewStatsRpcPayload(undefined), null);
    assert.equal(parseAdminOverviewStatsRpcPayload([]), null);
    assert.equal(parseAdminOverviewStatsRpcPayload({}), null);

    const missingField = { ...validRpcPayload } as Record<string, unknown>;
    delete missingField.pending_payment_receipts;
    assert.equal(parseAdminOverviewStatsRpcPayload(missingField), null);

    assert.equal(
      parseAdminOverviewStatsRpcPayload({
        ...validRpcPayload,
        active_users: -1,
      }),
      null,
    );
  });
});

describe("WP-02 — Admin user list pagination & detail mappers", () => {
  it("parses paginated admin_list_users payload and recognizes admin_roles admins", () => {
    const result = parseAdminUserListRpcPayload(
      {
        items: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            full_name: "Support Admin",
            email: "support@dalilak.test",
            role: "admin",
            admin_role: "support_admin",
            account_status: "active",
            is_active: true,
            preferred_locale: "ar",
            created_at: "2026-11-01T10:00:00Z",
            updated_at: "2026-11-01T10:00:00Z",
            has_provider_profile: false,
            provider_summary: null,
          },
        ],
        total_count: 45,
        active_count: 40,
        suspended_count: 5,
        providers_count: 18,
      },
      2,
      20,
    );

    assert.ok(result);
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0]?.role, "admin");
    assert.equal(result.totalCount, 45);
    assert.equal(result.totalPages, 3);
    assert.equal(result.page, 2);
    assert.equal(result.pageSize, 20);
  });

  it("clamps audit pagination bounds safely", () => {
    assert.deepEqual(normalizeAuditPagination(), { limit: 25, offset: 0 });
    assert.deepEqual(normalizeAuditPagination({ limit: 500, offset: -10 }), {
      limit: 100,
      offset: 0,
    });
    assert.deepEqual(normalizeAuditPagination({ limit: 0, offset: 20 }), {
      limit: 1,
      offset: 20,
    });
  });

  it("maps admin_assignment and audit_logs_meta from admin_get_user_detail", () => {
    const assignment = mapRawAdminAssignment({
      role: "support_admin",
      permissions: ["users:read", "categories:read", "audit:read"],
      is_active: true,
      is_super_admin: false,
      is_legacy_profile_admin: false,
      notes: "Tier-1 support",
      assigned_by: "99999999-9999-4999-8999-999999999999",
      assigned_by_name: "Root Super Admin",
      created_at: "2026-11-01T00:00:00Z",
      updated_at: "2026-11-02T00:00:00Z",
    });

    assert.ok(assignment);
    assert.equal(assignment.role, "support_admin");
    assert.equal(assignment.isSuperAdmin, false);
    assert.deepEqual(assignment.permissions, [
      "users:read",
      "categories:read",
      "audit:read",
    ]);

    assert.equal(mapRawAdminAssignment(null), null);

    const meta = mapRawAuditLogsMeta(
      { total_count: 42, limit: 25, offset: 0, has_more: true },
      25,
      25,
      0,
    );
    assert.deepEqual(meta, {
      totalCount: 42,
      limit: 25,
      offset: 0,
      hasMore: true,
    });
  });
});

describe("WP-02 — SQL migration 039 & codebase security invariants", () => {
  const migrationSql = readProjectFile(
    "supabase/migrations/20261201000039_admin_audit_and_atomic_categories.sql",
  );
  const categoryActionsSrc = readProjectFile(
    "src/features/admin/categories/actions/category-actions.ts",
  );
  const adminActionsSrc = readProjectFile(
    "src/features/admin/actions/admin-actions.ts",
  );
  const dashboardPageSrc = readProjectFile(
    "src/app/[locale]/admin/dashboard/page.tsx",
  );
  const deleteDialogSrc = readProjectFile(
    "src/features/admin/categories/components/category-delete-reassign-dialog.tsx",
  );

  it("creates immutable admin_activity_logs with strict audit:read RLS and no client write grants", () => {
    for (const column of [
      "entity_type",
      "entity_id",
      "action_type",
      "previous_data",
      "new_data",
      "reason",
      "admin_id",
      "created_at",
    ]) {
      assert.ok(
        migrationSql.includes(column),
        `admin_activity_logs must define column ${column}`,
      );
    }

    assert.ok(
      migrationSql.includes("public.has_admin_permission('audit:read')"),
      "admin_activity_logs SELECT policy must require audit:read",
    );
    assert.ok(
      migrationSql.includes(
        "REVOKE ALL ON TABLE public.admin_activity_logs FROM PUBLIC, anon;",
      ) &&
        migrationSql.includes(
          "REVOKE INSERT, UPDATE, DELETE ON TABLE public.admin_activity_logs FROM authenticated;",
        ),
      "client roles must not be able to forge admin_activity_logs rows",
    );
    assert.ok(
      migrationSql.includes("trg_prevent_admin_activity_log_mutation") &&
        migrationSql.includes("trg_prevent_admin_audit_log_mutation") &&
        migrationSql.includes("BEFORE UPDATE OR DELETE"),
      "both admin_activity_logs and legacy admin_audit_logs must enforce immutability triggers",
    );
    assert.ok(
      migrationSql.includes("trg_mirror_admin_audit_log_to_activity"),
      "legacy admin_audit_logs inserts must mirror into admin_activity_logs",
    );
  });

  it("audits all category and subcategory mutations and runs delete/reassign/reorder atomically", () => {
    assert.ok(migrationSql.includes("trg_categories_record_admin_activity"));
    assert.ok(migrationSql.includes("trg_subcategories_record_admin_activity"));

    for (const rpcName of [
      "public.admin_reassign_category_services",
      "public.admin_delete_category",
      "public.admin_delete_subcategory",
      "public.admin_swap_category_order",
    ]) {
      assert.ok(
        migrationSql.includes(`CREATE OR REPLACE FUNCTION ${rpcName}`),
        `Migration 039 must define atomic RPC ${rpcName}`,
      );
    }

    assert.ok(
      migrationSql.includes(
        "v_services_count > 0 OR v_providers_count > 0 OR v_subcategories_count > 0",
      ),
      "admin_delete_category must block direct delete when providersCount > 0",
    );
    assert.ok(
      migrationSql.includes("CATEGORY_HAS_PROVIDERS:%"),
      "admin_delete_category must raise deterministic CATEGORY_HAS_PROVIDERS error",
    );
    assert.ok(
      migrationSql.includes("FOR UPDATE"),
      "atomic category RPCs must lock target rows with FOR UPDATE",
    );
  });

  it("optimizes admin_list_users with window count + admin_roles filter and bounds admin_get_user_detail", () => {
    assert.ok(
      migrationSql.includes("count(*) OVER()"),
      "admin_list_users must use count(*) OVER() window function",
    );
    assert.ok(
      migrationSql.includes(
        "v_role = 'admin' AND (p.role = 'admin' OR ar.id IS NOT NULL)",
      ),
      "admin_list_users role='admin' filter must recognize both profiles.role and active admin_roles",
    );
    assert.ok(
      migrationSql.includes("p_audit_limit integer DEFAULT 25") &&
        migrationSql.includes("'admin_assignment', v_admin_assignment") &&
        migrationSql.includes("'audit_logs_meta'"),
      "admin_get_user_detail must return admin_assignment and bounded audit_logs_meta",
    );
  });

  it("routes category delete/reassign/reorder actions strictly through atomic RPCs", () => {
    assert.ok(
      categoryActionsSrc.includes('"admin_reassign_category_services"'),
    );
    assert.ok(categoryActionsSrc.includes('"admin_delete_category"'));
    assert.ok(categoryActionsSrc.includes('"admin_delete_subcategory"'));
    assert.ok(categoryActionsSrc.includes('"admin_swap_category_order"'));

    // Ensure non-atomic direct table deletes were completely removed
    assert.equal(
      /\.from\(["']categories["']\)\s*\.delete\(\)/.test(categoryActionsSrc),
      false,
      "category-actions.ts must not perform direct non-atomic categories deletes",
    );
    assert.equal(
      /\.from\(["']subcategories["']\)\s*\.delete\(\)/.test(categoryActionsSrc),
      false,
      "category-actions.ts must not perform direct non-atomic subcategories deletes",
    );
  });

  it("wires admin dashboard to get_admin_platform_stats() with explicit error UI and zero silent zeros", () => {
    const shellQueriesSrc = readProjectFile(
      "src/features/admin/lib/admin-shell-queries.ts",
    );
    const statsPipelineSrc = `${adminActionsSrc}\n${shellQueriesSrc}`;

    assert.ok(statsPipelineSrc.includes('"get_admin_platform_stats"'));
    assert.ok(statsPipelineSrc.includes("parseAdminOverviewStatsRpcPayload"));
    assert.ok(dashboardPageSrc.includes("AdminStatsErrorState"));
    assert.equal(
      dashboardPageSrc.includes("fallbackStats"),
      false,
      "dashboard/page.tsx must not substitute failed stats with fallbackStats zeros",
    );
    assert.ok(deleteDialogSrc.includes("doesCategoryRequireReassignment"));
    assert.ok(deleteDialogSrc.includes("resolveReassignFeedback"));
  });

  it("maintains 100% recursive key and leaf type parity between messages/ar.json and messages/en.json", () => {
    const ar = JSON.parse(readProjectFile("messages/ar.json")) as Record<
      string,
      unknown
    >;
    const en = JSON.parse(readProjectFile("messages/en.json")) as Record<
      string,
      unknown
    >;

    const arKeys = collectLeafKeys(ar);
    const enKeys = collectLeafKeys(en);

    const missingInEn = [...arKeys.keys()].filter((k) => !enKeys.has(k));
    const missingInAr = [...enKeys.keys()].filter((k) => !arKeys.has(k));
    const typeMismatches = [...arKeys.entries()]
      .filter(([k, t]) => enKeys.has(k) && enKeys.get(k) !== t)
      .map(([k]) => k);

    assert.deepEqual(missingInEn, [], "Keys present in ar.json missing from en.json");
    assert.deepEqual(missingInAr, [], "Keys present in en.json missing from ar.json");
    assert.deepEqual(typeMismatches, [], "Leaf value types must match between ar.json and en.json");
  });
});
