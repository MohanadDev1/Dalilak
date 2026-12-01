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
  ADMIN_SERVICES_ERROR_CODES,
  adminServiceListFilterSchema,
  createDeactivateServiceSchema,
  createDeleteServiceSchema,
  createReactivateServiceSchema,
  createRecategorizeServiceSchema,
  evaluateServiceDeletionEligibility,
  evaluateServiceReactivationEligibility,
  parseAdminServiceDetailRpcPayload,
  parseAdminServiceListRpcPayload,
  parseAdminServiceRpcError,
  type ServiceAdminValidationMessages,
} from "@/features/admin/services/lib/service-admin-schemas";

const PROJECT_ROOT = process.cwd();
const UUID_1 = "11111111-1111-4111-8111-111111111111";
const UUID_2 = "22222222-2222-4222-8222-222222222222";
const UUID_3 = "33333333-3333-4333-8333-333333333333";

const VALIDATION_MESSAGES: ServiceAdminValidationMessages = {
  invalidId: "Invalid service ID",
  reasonRequired: "Reason is required",
  reasonMinLength: "Reason must be at least 5 characters",
  reasonMaxLength: "Reason cannot exceed 500 characters",
  categoryRequired: "Category is required",
  invalidSubcategory: "Subcategory is invalid",
  confirmationRequired: "Confirmation is required",
};

function readProjectFile(relativePath: string): string {
  return fs.readFileSync(path.join(PROJECT_ROOT, relativePath), "utf8");
}

function fileExists(relativePath: string): boolean {
  return fs.existsSync(path.join(PROJECT_ROOT, relativePath));
}

describe("WP-05 — RBAC separation for services:read and services:manage", () => {
  it("blocks reading and mutating services for admins lacking services:read", () => {
    const usersOnlySupport = {
      role: "support_admin" as const,
      permissions: [ADMIN_PERMISSIONS.USERS_READ],
      isActive: true,
    };

    assert.equal(
      hasAdminPermission(usersOnlySupport, ADMIN_PERMISSIONS.SERVICES_READ),
      false,
    );
    assert.equal(
      hasAdminPermission(usersOnlySupport, ADMIN_PERMISSIONS.SERVICES_MANAGE),
      false,
    );
  });

  it("allows reading services with services:read while blocking all mutations without services:manage", () => {
    const readOnlySupport = {
      role: "support_admin" as const,
      permissions: [ADMIN_PERMISSIONS.SERVICES_READ],
      isActive: true,
    };

    assert.equal(
      hasAdminPermission(readOnlySupport, ADMIN_PERMISSIONS.SERVICES_READ),
      true,
    );
    assert.equal(
      hasAdminPermission(readOnlySupport, ADMIN_PERMISSIONS.SERVICES_MANAGE),
      false,
    );
  });

  it("grants both read and manage when support_admin holds services:manage, and for admin/super_admin", () => {
    const servicesManager = {
      role: "support_admin" as const,
      permissions: [ADMIN_PERMISSIONS.SERVICES_MANAGE],
      isActive: true,
    };
    assert.equal(
      hasAdminPermission(servicesManager, ADMIN_PERMISSIONS.SERVICES_READ),
      true,
    );
    assert.equal(
      hasAdminPermission(servicesManager, ADMIN_PERMISSIONS.SERVICES_MANAGE),
      true,
    );

    for (const role of ["admin", "super_admin"] as const) {
      const subject = { role, permissions: ["all"], isActive: true };
      assert.equal(
        hasAdminPermission(subject, ADMIN_PERMISSIONS.SERVICES_READ),
        true,
      );
      assert.equal(
        hasAdminPermission(subject, ADMIN_PERMISSIONS.SERVICES_MANAGE),
        true,
      );
    }
  });
});

describe("WP-05 — Filter, Search, Pagination & Mutation Validation Schemas", () => {
  it("parses all statuses, pricing models, taxonomy IDs, city, provider, search, and pagination", () => {
    for (const status of ["all", "published", "draft", "inactive"] as const) {
      const res = adminServiceListFilterSchema.safeParse({ status });
      assert.equal(res.success, true);
      if (res.success) assert.equal(res.data.status, status);
    }

    for (const pricingModel of [
      "all",
      "fixed",
      "starting_at",
      "hourly",
      "custom_quote",
    ] as const) {
      const res = adminServiceListFilterSchema.safeParse({ pricingModel });
      assert.equal(res.success, true);
      if (res.success) assert.equal(res.data.pricingModel, pricingModel);
    }

    const full = adminServiceListFilterSchema.safeParse({
      search: "  design  ",
      status: "inactive",
      categoryId: UUID_1,
      subcategoryId: UUID_2,
      pricingModel: "hourly",
      city: "  Sana'a  ",
      providerId: UUID_3,
      page: "3",
      pageSize: "25",
    });
    assert.equal(full.success, true);
    if (full.success) {
      assert.equal(full.data.search, "design");
      assert.equal(full.data.categoryId, UUID_1);
      assert.equal(full.data.subcategoryId, UUID_2);
      assert.equal(full.data.city, "Sana'a");
      assert.equal(full.data.providerId, UUID_3);
      assert.equal(full.data.page, 3);
      assert.equal(full.data.pageSize, 25);
    }

    // Rejects invalid category UUID or oversized pageSize
    assert.equal(
      adminServiceListFilterSchema.safeParse({ categoryId: "not-a-uuid" }).success,
      false,
    );
    assert.equal(
      adminServiceListFilterSchema.safeParse({ pageSize: 500 }).success,
      false,
    );
  });

  it("enforces mandatory reason on deactivation and confirmation + reason on deletion", () => {
    const deactivateSchema = createDeactivateServiceSchema(VALIDATION_MESSAGES);
    assert.equal(
      deactivateSchema.safeParse({ serviceId: UUID_1, reason: "   " }).success,
      false,
    );
    assert.equal(
      deactivateSchema.safeParse({ serviceId: UUID_1, reason: "abc" }).success,
      false,
    );
    assert.equal(
      deactivateSchema.safeParse({
        serviceId: UUID_1,
        reason: "Violates marketplace listing guidelines",
      }).success,
      true,
    );

    const deleteSchema = createDeleteServiceSchema(VALIDATION_MESSAGES);
    assert.equal(
      deleteSchema.safeParse({
        serviceId: UUID_1,
        reason: "Duplicate test service",
        confirmed: false,
      }).success,
      false,
    );
    assert.equal(
      deleteSchema.safeParse({
        serviceId: UUID_1,
        reason: "ok",
        confirmed: true,
      }).success,
      false,
    );
    assert.equal(
      deleteSchema.safeParse({
        serviceId: UUID_1,
        reason: "Duplicate listing requested for removal",
        confirmed: true,
      }).success,
      true,
    );
  });

  it("validates reactivation and recategorization payloads", () => {
    const reactivateSchema = createReactivateServiceSchema(VALIDATION_MESSAGES);
    assert.equal(
      reactivateSchema.safeParse({ serviceId: UUID_1 }).success,
      true,
    );
    assert.equal(
      reactivateSchema.safeParse({ serviceId: "bad-id" }).success,
      false,
    );

    const recatSchema = createRecategorizeServiceSchema(VALIDATION_MESSAGES);
    assert.equal(
      recatSchema.safeParse({
        serviceId: UUID_1,
        categoryId: UUID_2,
        subcategoryId: "",
      }).success,
      true,
    );
    const parsedNullSub = recatSchema.safeParse({
      serviceId: UUID_1,
      categoryId: UUID_2,
      subcategoryId: "",
    });
    if (parsedNullSub.success) {
      assert.equal(parsedNullSub.data.subcategoryId, null);
    }
    assert.equal(
      recatSchema.safeParse({
        serviceId: UUID_1,
        categoryId: "bad",
      }).success,
      false,
    );
  });
});

describe("WP-05 — Reactivation & Deletion Business Policies + Payload & Error Mappers", () => {
  it("allows reactivation ONLY when provider is active & published and taxonomy is active", () => {
    assert.deepEqual(
      evaluateServiceReactivationEligibility({
        status: "inactive",
        providerAccountStatus: "active",
        providerProfileIsActive: true,
        providerIsPublished: true,
        categoryIsActive: true,
        hasSubcategory: true,
        subcategoryIsActive: true,
      }),
      { canReactivate: true, blockReason: null },
    );

    assert.deepEqual(
      evaluateServiceReactivationEligibility({
        status: "draft",
        providerAccountStatus: "suspended",
        providerProfileIsActive: false,
        providerIsPublished: true,
        categoryIsActive: true,
        hasSubcategory: false,
        subcategoryIsActive: null,
      }),
      { canReactivate: false, blockReason: "provider_suspended" },
    );

    assert.deepEqual(
      evaluateServiceReactivationEligibility({
        status: "inactive",
        providerAccountStatus: "active",
        providerProfileIsActive: true,
        providerIsPublished: false,
        categoryIsActive: true,
        hasSubcategory: false,
        subcategoryIsActive: null,
      }),
      { canReactivate: false, blockReason: "provider_unpublished" },
    );

    assert.deepEqual(
      evaluateServiceReactivationEligibility({
        status: "inactive",
        providerAccountStatus: "active",
        providerProfileIsActive: true,
        providerIsPublished: true,
        categoryIsActive: false,
        hasSubcategory: false,
        subcategoryIsActive: null,
      }),
      { canReactivate: false, blockReason: "category_inactive" },
    );

    assert.deepEqual(
      evaluateServiceReactivationEligibility({
        status: "inactive",
        providerAccountStatus: "active",
        providerProfileIsActive: true,
        providerIsPublished: true,
        categoryIsActive: true,
        hasSubcategory: true,
        subcategoryIsActive: false,
      }),
      { canReactivate: false, blockReason: "subcategory_inactive" },
    );
  });

  it("blocks deletion when active or historical requests exist and allows when requests are zero", () => {
    assert.deepEqual(
      evaluateServiceDeletionEligibility({
        activeRequestsCount: 2,
        totalRequestsCount: 5,
      }),
      { canDelete: false, reason: "active_requests" },
    );
    assert.deepEqual(
      evaluateServiceDeletionEligibility({
        activeRequestsCount: 0,
        totalRequestsCount: 3,
      }),
      { canDelete: false, reason: "historical_requests" },
    );
    assert.deepEqual(
      evaluateServiceDeletionEligibility({
        activeRequestsCount: 0,
        totalRequestsCount: 0,
      }),
      { canDelete: true, reason: null },
    );
  });

  it("maps deterministic RPC error prefixes safely without leaking raw SQL errors", () => {
    assert.deepEqual(
      parseAdminServiceRpcError("SERVICE_HAS_ACTIVE_REQUESTS:4"),
      {
        code: ADMIN_SERVICES_ERROR_CODES.SERVICE_HAS_ACTIVE_REQUESTS,
        count: 4,
      },
    );
    assert.deepEqual(
      parseAdminServiceRpcError("SERVICE_HAS_HISTORICAL_REQUESTS:7"),
      {
        code: ADMIN_SERVICES_ERROR_CODES.SERVICE_HAS_HISTORICAL_REQUESTS,
        count: 7,
      },
    );
    assert.equal(
      parseAdminServiceRpcError("PROVIDER_ACCOUNT_SUSPENDED: blocked").code,
      ADMIN_SERVICES_ERROR_CODES.PROVIDER_ACCOUNT_SUSPENDED,
    );
    assert.equal(
      parseAdminServiceRpcError("PROVIDER_UNPUBLISHED: hidden").code,
      ADMIN_SERVICES_ERROR_CODES.PROVIDER_UNPUBLISHED,
    );
    assert.equal(
      parseAdminServiceRpcError("INVALID_SUBCATEGORY: mismatch").code,
      ADMIN_SERVICES_ERROR_CODES.INVALID_SUBCATEGORY,
    );
    assert.equal(
      parseAdminServiceRpcError("FORBIDDEN: services:manage required").code,
      ADMIN_SERVICES_ERROR_CODES.FORBIDDEN,
    );
    // Unexpected internal DB error falls back cleanly without echoing internal SQL
    assert.equal(
      parseAdminServiceRpcError("ERROR: relation public.foo does not exist").code,
      ADMIN_SERVICES_ERROR_CODES.ACTION_FAILED,
    );
  });

  it("maps admin_list_services and admin_get_service_detail RPC payloads accurately", () => {
    const listParsed = parseAdminServiceListRpcPayload(
      {
        items: [
          {
            id: UUID_1,
            slug: "home-plumbing-repair",
            title_ar: "إصلاح السباكة المنزلية",
            title_en: "Home Plumbing Repair",
            description_ar: "خدمة سباكة شاملة",
            description_en: "Complete plumbing repair",
            cover_image_url: null,
            pricing_model: "starting_at",
            price_amount: "15000",
            currency_code: "YER",
            pricing_unit: "زيارة",
            delivery_type: "in_person",
            city: "صنعاء",
            area: "حدة",
            status: "inactive",
            is_active: false,
            created_at: "2026-11-20T10:00:00Z",
            updated_at: "2026-11-21T10:00:00Z",
            provider: {
              id: UUID_2,
              user_id: UUID_3,
              display_name: "أحمد السباك",
              slug: "ahmed-plumber",
              avatar_url: null,
              verification_status: "verified",
              is_published: false,
              account_status: "active",
              profile_is_active: true,
              average_rating: 4.8,
              total_reviews: 12,
            },
            category: {
              id: UUID_2,
              name_ar: "الصيانة",
              name_en: "Maintenance",
              is_active: true,
            },
            subcategory: null,
            requests_count: 3,
            active_requests_count: 1,
            completed_requests_count: 2,
            can_delete: false,
            can_reactivate: false,
            reactivation_block_reason: "provider_unpublished",
          },
        ],
        total_count: 45,
        summary: {
          total: 45,
          published: 30,
          draft: 10,
          inactive: 5,
          with_active_requests: 8,
        },
        filter_options: {
          categories: [{ id: UUID_2, name_ar: "الصيانة", name_en: "Maintenance", is_active: true }],
          subcategories: [],
          cities: ["صنعاء", "عدن"],
          providers: [{ id: UUID_2, display_name: "أحمد السباك", is_published: false, verification_status: "verified" }],
        },
      },
      2,
      20,
    );

    assert.ok(listParsed);
    assert.equal(listParsed.items.length, 1);
    assert.equal(listParsed.totalCount, 45);
    assert.equal(listParsed.totalPages, 3);
    assert.equal(listParsed.items[0]?.priceAmount, 15000);
    assert.equal(listParsed.items[0]?.provider.isPublished, false);
    assert.equal(listParsed.items[0]?.canDelete, false);
    assert.equal(
      listParsed.items[0]?.reactivationBlockReason,
      "provider_unpublished",
    );

    const detailParsed = parseAdminServiceDetailRpcPayload({
      id: UUID_1,
      slug: "home-plumbing-repair",
      title_ar: "إصلاح السباكة المنزلية",
      title_en: "Home Plumbing Repair",
      description_ar: "وصف تفصيلي",
      description_en: null,
      cover_image_url: null,
      pricing_model: "fixed",
      price_amount: 12000,
      currency_code: "YER",
      pricing_unit: null,
      delivery_type: "both",
      city: "صنعاء",
      area: null,
      status: "published",
      is_active: true,
      created_at: "2026-11-20T10:00:00Z",
      updated_at: "2026-11-21T10:00:00Z",
      provider: {
        id: UUID_2,
        user_id: UUID_3,
        display_name: "أحمد",
        slug: "ahmed",
        avatar_url: null,
        verification_status: "verified",
        is_published: true,
        account_status: "active",
        profile_is_active: true,
        average_rating: 4.9,
        total_reviews: 9,
      },
      category: { id: UUID_2, name_ar: "الصيانة", name_en: "Maintenance", is_active: true },
      subcategory: null,
      requests: { total: 4, active: 1, pending: 1, accepted: 0, in_progress: 0, completed: 3, cancelled: 0, declined: 0 },
      ratings: { service_average_rating: 4.75, service_reviews_count: 3, provider_average_rating: 4.9, provider_total_reviews: 9 },
      can_delete: false,
      can_reactivate: false,
      reactivation_block_reason: "already_published",
      can_read_audit: true,
      audit_logs: [],
    });

    assert.ok(detailParsed);
    assert.equal(detailParsed.ratings.serviceAverageRating, 4.75);
    assert.equal(detailParsed.requests.active, 1);
    assert.equal(detailParsed.canReadAudit, true);
  });
});

describe("WP-05 — SQL Migration 041, Audit, Notification, Cache & Security Invariants", () => {
  it("creates migration 041 with hardened RLS, atomic RPCs, audit logging, and provider notifications", () => {
    const sqlPath =
      "supabase/migrations/20261201000041_admin_services_management.sql";
    assert.equal(fileExists(sqlPath), true);
    const sql = readProjectFile(sqlPath);

    // RBAC helper & tightened RLS (zero duplicate policy names)
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.can_read_admin_services\(\)/);
    assert.match(sql, /has_admin_permission\('services:read'\)/);
    assert.match(sql, /has_admin_permission\('services:manage'\)/);

    // All 6 RPCs defined & locked down with SET search_path and REVOKE FROM PUBLIC/anon
    for (const fnName of [
      "admin_list_services",
      "admin_get_service_detail",
      "admin_deactivate_service",
      "admin_reactivate_service",
      "admin_recategorize_service",
      "admin_delete_service",
    ]) {
      assert.ok(sql.includes(`FUNCTION public.${fnName}`), `Missing RPC ${fnName}`);
      assert.ok(
        sql.includes(`REVOKE ALL ON FUNCTION public.${fnName}`),
        `Missing REVOKE on ${fnName}`,
      );
    }

    // Audit logging & localized provider notifications inside mutation RPCs
    const auditMatches = sql.match(/app_private\.record_admin_activity\(/g) ?? [];
    assert.equal(
      auditMatches.length,
      4,
      "Expected record_admin_activity in all 4 mutation RPCs",
    );

    const notifMatches = sql.match(/INSERT INTO public\.notifications/g) ?? [];
    assert.equal(
      notifMatches.length,
      4,
      "Expected provider notification insert in all 4 mutation RPCs",
    );

    // Relationship integrity check before delete
    assert.match(sql, /SERVICE_HAS_ACTIVE_REQUESTS:/);
    assert.match(sql, /SERVICE_HAS_HISTORICAL_REQUESTS:/);
    assert.match(sql, /PROVIDER_ACCOUNT_SUSPENDED:/);
    assert.match(sql, /PROVIDER_UNPUBLISHED:/);
    assert.match(sql, /CATEGORY_INACTIVE:/);
    assert.match(sql, /SUBCATEGORY_INACTIVE:/);
  });

  it("enforces RBAC, Zod, cache revalidation, and zero service_role in client components", () => {
    const actionsSrc = readProjectFile(
      "src/features/admin/services/actions/service-admin-actions.ts",
    );
    assert.match(actionsSrc, /ADMIN_PERMISSIONS\.SERVICES_READ/);
    assert.match(actionsSrc, /ADMIN_PERMISSIONS\.SERVICES_MANAGE/);
    assert.match(actionsSrc, /revalidatePublicCatalogTags/);
    assert.match(actionsSrc, /PUBLIC_CACHE_TAGS\.services/);
    assert.match(actionsSrc, /revalidatePath\(["']\/ar\/admin\/services["']\)/);
    assert.match(actionsSrc, /revalidatePath\(["']\/en\/admin\/services["']\)/);

    const clientFiles = [
      "src/features/admin/services/components/admin-services-manager.tsx",
      "src/features/admin/services/components/service-preview-dialog.tsx",
      "src/features/admin/services/components/service-action-dialogs.tsx",
    ];
    for (const file of clientFiles) {
      const content = readProjectFile(file);
      assert.equal(
        /service_role|createSupabaseAdminClient/i.test(content),
        false,
        `Forbidden service_role reference in client component ${file}`,
      );
      assert.equal(
        /\bas\s+never\b/.test(content),
        false,
        `Forbidden 'as never' cast in ${file}`,
      );
    }
  });

  it("activates /admin/services in navigation, breadcrumbs, quick search, namespaces, and routes", () => {
    const servicesNav = ADMIN_NAV_SECTIONS.find((s) => s.id === "services");
    assert.ok(servicesNav);
    assert.equal(servicesNav.href, "/admin/services");
    assert.equal(servicesNav.isComingSoon, false);
    assert.equal(servicesNav.requiredPermission, ADMIN_PERMISSIONS.SERVICES_READ);

    const routeMeta = resolveAdminRouteMeta("/en/admin/services");
    assert.equal(routeMeta.titleKey, "nav.services");
    assert.equal(routeMeta.subtitleKey, "modules.servicesDesc");
    assert.equal(resolveAuditEntityHref("service", UUID_1), "/admin/services");

    const servicesAdmin = {
      role: "support_admin" as const,
      permissions: [ADMIN_PERMISSIONS.SERVICES_READ],
      isActive: true,
    };
    const quickHits = filterAdminQuickPages("services", servicesAdmin);
    assert.deepEqual(
      quickHits.map((p) => p.href),
      ["/admin/services"],
    );

    assert.equal(fileExists("src/app/[locale]/admin/services/page.tsx"), true);
    assert.equal(fileExists("src/app/[locale]/admin/services/loading.tsx"), true);
    assert.match(
      readProjectFile("src/lib/i18n/messages.ts"),
      /"AdminServices"/,
    );
  });
});
