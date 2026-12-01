import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  parseAnnouncementRpcError,
  parseAnnouncementsHistoryPayload,
  sendSystemAnnouncementSchema,
} from "../../src/features/admin/announcements/lib/announcement-schemas";
import {
  adminAuditFilterSchema,
  sanitizeAuditPayload,
  serializeAuditLogsToCsv,
} from "../../src/features/admin/audit-logs/lib/audit-log-schemas";
import {
  ADMIN_NAV_SECTIONS,
  ADMIN_PERMISSIONS,
} from "../../src/features/admin/constants";
import {
  filterAdminNavForPermissions,
  filterAdminQuickPages,
  resolveAdminRouteMeta,
  resolveAuditEntityHref,
} from "../../src/features/admin/lib/admin-shell-helpers";
import {
  createLocationSchema,
  doesLocationRequireReassignment,
  LOCATION_ERROR_CODES,
  parseLocationRpcError,
  updateLocationSchema,
} from "../../src/features/admin/locations/lib/location-schemas";
import {
  localPaymentPolicySchema,
  operationsPolicySchema,
  parseAutoCancelDryRunPayload,
  parseAutoCancelLastRunValue,
  parseLocalPaymentPolicyValue,
  parseOperationsPolicyValue,
  parseRequestPolicyValue,
  requestPolicySchema,
  shouldBypassMaintenanceMode,
} from "../../src/features/admin/settings/lib/platform-settings-schemas";
import { ADMIN_ROUTE_NAMESPACES } from "../../src/lib/i18n/messages";

const ROOT = process.cwd();
const UUID_1 = "11111111-1111-4111-8111-111111111111";
const UUID_2 = "22222222-2222-4222-8222-222222222222";

const MIGRATION_046_PATH = path.join(
  ROOT,
  "supabase",
  "migrations",
  "20261201000046_admin_audit_locations_announcements_settings.sql",
);

const SUPER_ADMIN = {
  role: "super_admin" as const,
  permissions: ["*"],
  isActive: true,
};

const SUPPORT_ADMIN = {
  role: "support_admin" as const,
  permissions: [
    ADMIN_PERMISSIONS.USERS_READ,
    ADMIN_PERMISSIONS.PROVIDERS_READ,
    ADMIN_PERMISSIONS.REQUESTS_READ,
    ADMIN_PERMISSIONS.REVIEWS_READ,
    ADMIN_PERMISSIONS.PAYMENTS_READ,
  ],
  isActive: true,
};

const AUDIT_ONLY_ADMIN = {
  role: "admin" as const,
  permissions: [ADMIN_PERMISSIONS.AUDIT_READ],
  isActive: true,
};

const LOCATIONS_ADMIN = {
  role: "admin" as const,
  permissions: [ADMIN_PERMISSIONS.LOCATIONS_MANAGE],
  isActive: true,
};

const SETTINGS_READ_ADMIN = {
  role: "admin" as const,
  permissions: [ADMIN_PERMISSIONS.SETTINGS_READ],
  isActive: true,
};

describe("WP-10: Centralized Audit Center (/admin/audit-logs)", () => {
  it("strips sensitive credentials, tokens, storage paths, and signed URLs recursively", () => {
    const raw = {
      status: "suspended",
      password_hash: "bcrypt$secret",
      access_token: "eyJhbGciOi...",
      nested: {
        secret_key: "sk_live_123",
        storage_path: "private/receipts/abc.png",
        signed_url: "https://example.supabase.co/storage/v1/object/sign/...",
        safeField: "kept-value",
      },
      items: [{ authorization: "Bearer xxx", label: "ok" }],
    };

    const sanitized = sanitizeAuditPayload(raw) as Record<string, unknown>;
    assert.equal(sanitized.status, "suspended");
    assert.equal("password_hash" in sanitized, false);
    assert.equal("access_token" in sanitized, false);

    const nested = sanitized.nested as Record<string, unknown>;
    assert.equal(nested.safeField, "kept-value");
    assert.equal("secret_key" in nested, false);
    assert.equal("storage_path" in nested, false);
    assert.equal("signed_url" in nested, false);

    const items = sanitized.items as Array<Record<string, unknown>>;
    assert.equal(items[0]?.label, "ok");
    assert.equal("authorization" in (items[0] ?? {}), false);
  });

  it("validates audit filter schema bounds and rejects malformed dates or admin UUIDs", () => {
    const valid = adminAuditFilterSchema.safeParse({
      adminId: UUID_1,
      actionType: "update_platform_setting",
      entityType: "platform_setting",
      dateFrom: "2026-11-01",
      dateTo: "2026-12-01",
      search: "auto_cancel",
      page: 2,
      pageSize: 25,
    });
    assert.equal(valid.success, true);

    const badDate = adminAuditFilterSchema.safeParse({ dateFrom: "12/01/2026" });
    assert.equal(badDate.success, false);

    const badAdmin = adminAuditFilterSchema.safeParse({ adminId: "not-a-uuid" });
    assert.equal(badAdmin.success, false);
  });

  it("exports UTF-8 BOM CSV with formula-injection protection and zero secrets", () => {
    const csv = serializeAuditLogsToCsv(
      [
        {
          id: UUID_1,
          createdAt: "2026-12-01T10:00:00.000Z",
          adminId: UUID_2,
          adminName: "=CMD|' /C calc'!A0",
          adminEmail: "admin@dalilak.test",
          actionType: "update_platform_setting",
          entityType: "platform_setting",
          entityId: "request_auto_cancel_days",
          reason: "+MALICIOUS, \"quoted\" reason",
          previousData: { secret: "SHOULD_NEVER_EXPORT" },
          newData: { days: 14 },
          targetHref: "/admin/settings",
        },
      ],
      {
        headers: {
          id: "ID",
          timestamp: "Timestamp",
          adminName: "Administrator",
          actionType: "Action",
          entityType: "Entity Type",
          entityId: "Entity ID",
          reason: "Reason",
        },
        unknownAdmin: "Unknown Admin",
      },
    );

    assert.equal(csv.startsWith("\uFEFF"), true);
    assert.equal(csv.includes("'=CMD"), true);
    assert.equal(csv.includes("'+MALICIOUS"), true);
    assert.equal(csv.includes("SHOULD_NEVER_EXPORT"), false);
  });

  it("enforces audit:read RBAC and unified immutable logging in actions and SQL migration 046", () => {
    const actionsSource = fs.readFileSync(
      path.join(
        ROOT,
        "src",
        "features",
        "admin",
        "audit-logs",
        "actions",
        "audit-log-actions.ts",
      ),
      "utf8",
    );
    assert.match(actionsSource, /requireAdminPermission\(\s*ADMIN_PERMISSIONS\.AUDIT_READ/);
    assert.doesNotMatch(actionsSource, /checkUserIsAdmin\(/);

    const sql = fs.readFileSync(MIGRATION_046_PATH, "utf8");
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.admin_list_activity_logs/);
    assert.match(sql, /trg_mirror_platform_setting_audit_to_activity/);
    assert.match(sql, /public\.has_admin_permission\('audit:read'\)/);
  });
});

describe("WP-10: Locations CRUD & Referential Integrity (/admin/locations)", () => {
  it("enforces city vs district hierarchy rules in create/update schemas", () => {
    const validCity = createLocationSchema.safeParse({
      nameAr: "صنعاء",
      nameEn: "Sana'a",
      slug: "Sanaa City",
      level: "city",
      parentId: null,
      isActive: true,
      sortOrder: 1,
    });
    assert.equal(validCity.success, true);
    if (validCity.success) {
      assert.equal(validCity.data.slug, "sanaa-city");
    }

    const districtMissingParent = createLocationSchema.safeParse({
      nameAr: "السبعين",
      nameEn: "Al-Sabeen",
      slug: "al-sabeen",
      level: "district",
      parentId: null,
      isActive: true,
      sortOrder: 2,
    });
    assert.equal(districtMissingParent.success, false);

    const cityWithParent = createLocationSchema.safeParse({
      nameAr: "عدن",
      nameEn: "Aden",
      slug: "aden",
      level: "city",
      parentId: UUID_1,
      isActive: true,
      sortOrder: 2,
    });
    assert.equal(cityWithParent.success, false);

    const validDistrictUpdate = updateLocationSchema.safeParse({
      id: UUID_2,
      nameAr: "السبعين",
      nameEn: "Al-Sabeen",
      slug: "al-sabeen",
      level: "district",
      parentId: UUID_1,
      isActive: true,
      sortOrder: 5,
    });
    assert.equal(validDistrictUpdate.success, true);
  });

  it("detects linked usage requiring reassignment and maps all SQL RPC errors accurately", () => {
    assert.equal(
      doesLocationRequireReassignment({
        childrenCount: 0,
        profilesCount: 0,
        providersCount: 0,
        servicesCount: 0,
      }),
      false,
    );
    assert.equal(
      doesLocationRequireReassignment({
        childrenCount: 0,
        profilesCount: 0,
        providersCount: 2,
        servicesCount: 0,
      }),
      true,
    );

    assert.deepEqual(parseLocationRpcError("LOCATION_HAS_CHILDREN:4"), {
      code: LOCATION_ERROR_CODES.LOCATION_HAS_CHILDREN,
      count: 4,
    });
    assert.deepEqual(parseLocationRpcError("LOCATION_HAS_SERVICES:12"), {
      code: LOCATION_ERROR_CODES.LOCATION_HAS_SERVICES,
      count: 12,
    });
    assert.deepEqual(parseLocationRpcError("LOCATION_HAS_PROVIDERS:3"), {
      code: LOCATION_ERROR_CODES.LOCATION_HAS_PROVIDERS,
      count: 3,
    });
    assert.deepEqual(parseLocationRpcError("LOCATION_HAS_PROFILES:7"), {
      code: LOCATION_ERROR_CODES.LOCATION_HAS_PROFILES,
      count: 7,
    });
    assert.equal(
      parseLocationRpcError("INVALID_REASSIGN_CITY_TARGET: must be a city").code,
      LOCATION_ERROR_CODES.INVALID_REASSIGN_CITY_TARGET,
    );
  });

  it("enforces locations:manage RBAC, cache invalidation, and atomic SQL delete/swap RPCs", () => {
    const actionsSource = fs.readFileSync(
      path.join(
        ROOT,
        "src",
        "features",
        "admin",
        "locations",
        "actions",
        "location-actions.ts",
      ),
      "utf8",
    );
    assert.match(actionsSource, /ADMIN_PERMISSIONS\.LOCATIONS_MANAGE/);
    assert.match(actionsSource, /revalidatePublicCatalogTags/);
    assert.doesNotMatch(actionsSource, /checkUserIsAdmin\(/);

    const sql = fs.readFileSync(MIGRATION_046_PATH, "utf8");
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.admin_list_locations/);
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.admin_swap_location_order/);
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.admin_delete_location/);
    assert.match(sql, /trg_locations_record_admin_activity/);
  });
});

describe("WP-10: System Announcements (/admin/announcements)", () => {
  it("validates bilingual announcement content and audience/target consistency", () => {
    const validAll = sendSystemAnnouncementSchema.safeParse({
      titleAr: "إشعار صيانة",
      bodyAr: "ستتوقف المنصة لمدة 5 دقائق.",
      titleEn: "Maintenance Notice",
      bodyEn: "The platform will be briefly unavailable for 5 minutes.",
      audience: "all",
      targetUserId: null,
    });
    assert.equal(validAll.success, true);

    const whitespaceRejected = sendSystemAnnouncementSchema.safeParse({
      titleAr: "   ",
      bodyAr: "نص صالح",
      titleEn: "Valid",
      bodyEn: "Valid body",
      audience: "all",
      targetUserId: null,
    });
    assert.equal(whitespaceRejected.success, false);

    const specificMissingUser = sendSystemAnnouncementSchema.safeParse({
      titleAr: "تنبيه",
      bodyAr: "تفاصيل",
      titleEn: "Alert",
      bodyEn: "Details",
      audience: "specific_user",
      targetUserId: null,
    });
    assert.equal(specificMissingUser.success, false);

    const broadcastWithUser = sendSystemAnnouncementSchema.safeParse({
      titleAr: "تنبيه",
      bodyAr: "تفاصيل",
      titleEn: "Alert",
      bodyEn: "Details",
      audience: "providers",
      targetUserId: UUID_1,
    });
    assert.equal(broadcastWithUser.success, false);
  });

  it("parses genuine read rate or null without fabricating metrics, and maps duplicate errors", () => {
    assert.equal(
      parseAnnouncementRpcError("DUPLICATE_ANNOUNCEMENT: sent moments ago"),
      "DUPLICATE_ANNOUNCEMENT",
    );

    const parsed = parseAnnouncementsHistoryPayload(
      {
        total_count: 2,
        page: 1,
        page_size: 15,
        items: [
          {
            id: UUID_1,
            title_ar: "عنوان",
            body_ar: "نص",
            title_en: "Title",
            body_en: "Body",
            audience: "all",
            recipient_count: 100,
            delivered_count: 100,
            read_count: 42,
            read_rate_pct: 42,
            created_by: UUID_2,
            created_by_name: "Admin",
            created_at: "2026-12-01T12:00:00Z",
          },
          {
            id: UUID_2,
            title_ar: "عنوان 2",
            body_ar: "نص 2",
            title_en: "Title 2",
            body_en: "Body 2",
            audience: "providers",
            recipient_count: 0,
            delivered_count: 0,
            read_count: 0,
            read_rate_pct: null,
            created_by: UUID_2,
            created_by_name: "Admin",
            created_at: "2026-12-01T11:00:00Z",
          },
        ],
      },
      1,
      15,
      true,
    );

    assert.ok(parsed);
    assert.equal(parsed.items[0]?.readRatePct, 42);
    assert.equal(parsed.items[1]?.readRatePct, null);
  });

  it("reuses existing system_announcement notification type with 500-row keyset batching", () => {
    const sql = fs.readFileSync(MIGRATION_046_PATH, "utf8");
    assert.match(sql, /'system_announcement'/);
    assert.match(sql, /v_batch_size constant integer := 500;/);
    assert.match(sql, /DUPLICATE_ANNOUNCEMENT/);
    assert.match(sql, /'send_system_announcement'/);
    // Must not introduce a new enum/constraint notification type
    assert.doesNotMatch(sql, /ALTER TABLE public\.notifications DROP CONSTRAINT chk_notifications_type/i);
  });
});

describe("WP-10: Admin Settings Upgrade, Manual Auto-Cancel & Cron Safety (/admin/settings)", () => {
  it("validates Request, Local Payments (no wallet/gateway), and Operations schemas", () => {
    assert.equal(
      requestPolicySchema.safeParse({
        autoCancelEnabled: true,
        maxActiveRequestsPerCustomer: 10,
      }).success,
      true,
    );
    assert.equal(
      requestPolicySchema.safeParse({
        autoCancelEnabled: true,
        maxActiveRequestsPerCustomer: 0,
      }).success,
      false,
    );

    assert.equal(
      localPaymentPolicySchema.safeParse({
        defaultCurrency: "YER",
        enabledCurrencies: ["YER", "SAR", "USD"],
        maxReceiptSizeMb: 5,
        allowedMethods: ["kuraimi", "yemeni_bank", "exchange_company", "local_network"],
      }).success,
      true,
    );

    // Default currency must belong to enabled currencies
    assert.equal(
      localPaymentPolicySchema.safeParse({
        defaultCurrency: "USD",
        enabledCurrencies: ["YER", "SAR"],
        maxReceiptSizeMb: 5,
        allowedMethods: ["kuraimi"],
      }).success,
      false,
    );

    assert.equal(
      operationsPolicySchema.safeParse({
        announcementBannerEnabled: true,
        announcementBannerAr: "مرحباً",
        announcementBannerEn: "Welcome",
        maintenanceMode: false,
        maintenanceMessageAr: "",
        maintenanceMessageEn: "",
      }).success,
      true,
    );

    assert.equal(parseRequestPolicyValue(null).autoCancelEnabled, true);
    assert.equal(parseLocalPaymentPolicyValue(null).defaultCurrency, "YER");
    assert.equal(parseOperationsPolicyValue(null).maintenanceMode, false);
  });

  it("guarantees maintenance mode NEVER locks out active admins or /admin/* routes", () => {
    assert.equal(
      shouldBypassMaintenanceMode({
        isActiveAdmin: true,
        pathnameWithoutLocale: "/",
      }),
      true,
    );
    assert.equal(
      shouldBypassMaintenanceMode({
        isActiveAdmin: false,
        pathnameWithoutLocale: "/admin/settings",
      }),
      true,
    );
    assert.equal(
      shouldBypassMaintenanceMode({
        isActiveAdmin: false,
        pathnameWithoutLocale: "/login",
      }),
      true,
    );
    assert.equal(
      shouldBypassMaintenanceMode({
        isActiveAdmin: false,
        pathnameWithoutLocale: "/services",
      }),
      false,
    );
  });

  it("parses Dry-Run and Last-Run payloads and enforces confirmation + advisory lock + zero secrets", () => {
    const dryRun = parseAutoCancelDryRunPayload({
      dry_run: true,
      auto_cancel_enabled: true,
      expiration_days: 14,
      cutoff_at: "2026-11-17T00:00:00Z",
      evaluated_at: "2026-12-01T00:00:00Z",
      total_eligible_count: 1,
      items: [
        {
          id: UUID_1,
          service_title_ar: "تصميم موقع",
          service_title_en: "Website Design",
          customer_name: "Ali",
          provider_name: "Nabil",
          created_at: "2026-11-10T00:00:00Z",
          days_pending: 21,
        },
      ],
    });
    assert.equal(dryRun?.dryRun, true);
    assert.equal(dryRun?.totalEligibleCount, 1);
    assert.equal(dryRun?.items[0]?.daysPending, 21);

    const lastRun = parseAutoCancelLastRunValue({
      last_run_at: "2026-12-01T08:00:00Z",
      last_cancelled_count: 3,
      triggered_by: UUID_2,
      triggered_by_name: "Super Admin",
      trigger_source: "manual_admin",
    });
    assert.equal(lastRun.lastCancelledCount, 3);
    assert.equal(lastRun.triggerSource, "manual_admin");

    const actionsSource = fs.readFileSync(
      path.join(
        ROOT,
        "src",
        "features",
        "admin",
        "settings",
        "actions",
        "settings-actions.ts",
      ),
      "utf8",
    );
    assert.match(actionsSource, /export async function getRequestAutoCancelSettingsAction/);
    assert.match(actionsSource, /export async function updateRequestAutoCancelDaysAction/);
    assert.match(actionsSource, /export async function previewAutoCancelExpiredRequestsAction/);
    assert.match(actionsSource, /export async function executeAutoCancelExpiredRequestsAction/);
    assert.match(actionsSource, /if \(input\?\.confirmed !== true\)/);
    assert.doesNotMatch(actionsSource, /checkUserIsAdmin\(/);

    const sql = fs.readFileSync(MIGRATION_046_PATH, "utf8");
    assert.match(sql, /pg_try_advisory_xact_lock/);
    assert.match(sql, /admin_preview_expired_pending_requests/);
    assert.match(sql, /admin_execute_auto_cancel_expired_requests/);
    assert.match(sql, /admin_get_schema_health/);

    // Verify vercel.json configures the approved Hobby-compatible daily cron schedule
    const vercelJsonPath = path.join(ROOT, "vercel.json");
    assert.equal(fs.existsSync(vercelJsonPath), true, "vercel.json must exist");
    const vercelJson = JSON.parse(fs.readFileSync(vercelJsonPath, "utf8")) as {
      crons?: Array<{ path?: string; schedule?: string }>;
    };
    const autoCancelCron = (vercelJson.crons ?? []).find(
      (c) => c.path === "/api/cron/cancel-expired-requests",
    );
    assert.equal(autoCancelCron?.schedule, "0 3 * * *");

    // Verify Migration 047 hardens WP-08 payment RLS & narrow public operations policy
    const migration047Sql = fs.readFileSync(
      path.join(
        ROOT,
        "supabase",
        "migrations",
        "20261201000047_admin_payments_rls_and_public_operations.sql",
      ),
      "utf8",
    );
    assert.match(migration047Sql, /CREATE OR REPLACE FUNCTION public\.can_read_admin_payments/);
    assert.match(migration047Sql, /payment_receipt_audit_logs_select_participants_or_staff/);
    assert.match(migration047Sql, /payment_receipts_storage_select_authorized/);
    assert.match(migration047Sql, /platform_settings_select_public_operations_anon/);
    assert.match(migration047Sql, /USING \(key = 'operations_policy'\)/);
  });
});

describe("WP-10: Admin Shell Navigation, Quick Search & AR/EN i18n Parity", () => {
  it("registers Locations, Announcements, and Audit Center with strict permission filtering", () => {
    const locationsNav = ADMIN_NAV_SECTIONS.find((i) => i.id === "locations");
    const announcementsNav = ADMIN_NAV_SECTIONS.find(
      (i) => i.id === "announcements",
    );
    const auditNav = ADMIN_NAV_SECTIONS.find((i) => i.id === "audit-logs");

    assert.equal(locationsNav?.requiredPermission, ADMIN_PERMISSIONS.LOCATIONS_MANAGE);
    assert.equal(announcementsNav?.requiredPermission, ADMIN_PERMISSIONS.SETTINGS_READ);
    assert.equal(auditNav?.requiredPermission, ADMIN_PERMISSIONS.AUDIT_READ);

    const supportNavIds = filterAdminNavForPermissions(
      ADMIN_NAV_SECTIONS,
      SUPPORT_ADMIN,
    ).map((i) => i.id);
    assert.equal(supportNavIds.includes("locations"), false);
    assert.equal(supportNavIds.includes("announcements"), false);
    assert.equal(supportNavIds.includes("audit-logs"), false);

    assert.equal(
      filterAdminNavForPermissions(ADMIN_NAV_SECTIONS, AUDIT_ONLY_ADMIN).some(
        (i) => i.id === "audit-logs",
      ),
      true,
    );
    assert.equal(
      filterAdminNavForPermissions(ADMIN_NAV_SECTIONS, LOCATIONS_ADMIN).some(
        (i) => i.id === "locations",
      ),
      true,
    );
    assert.equal(
      filterAdminNavForPermissions(ADMIN_NAV_SECTIONS, SETTINGS_READ_ADMIN).some(
        (i) => i.id === "announcements",
      ),
      true,
    );

    assert.equal(resolveAdminRouteMeta("/en/admin/audit-logs").titleKey, "nav.auditLogs");
    assert.equal(resolveAdminRouteMeta("/ar/admin/locations").titleKey, "nav.locations");
    assert.equal(
      resolveAdminRouteMeta("/en/admin/announcements").titleKey,
      "nav.announcements",
    );
    assert.equal(resolveAuditEntityHref("location", UUID_1), "/admin/locations");
    assert.equal(
      resolveAuditEntityHref("announcement", UUID_1),
      "/admin/announcements",
    );

    assert.equal(
      filterAdminQuickPages("audit", SUPER_ADMIN).some(
        (p) => p.href === "/admin/audit-logs",
      ),
      true,
    );
    assert.equal(
      filterAdminQuickPages("مواقع", SUPER_ADMIN).some(
        (p) => p.href === "/admin/locations",
      ),
      true,
    );
    assert.equal(
      filterAdminQuickPages("إعلانات", SUPER_ADMIN).some(
        (p) => p.href === "/admin/announcements",
      ),
      true,
    );
  });

  it("includes new namespaces in ADMIN_ROUTE_NAMESPACES and maintains 100% AR/EN key parity", () => {
    const nsList = ADMIN_ROUTE_NAMESPACES as readonly string[];
    assert.equal(nsList.includes("AdminAuditLogs"), true);
    assert.equal(nsList.includes("AdminLocations"), true);
    assert.equal(nsList.includes("AdminAnnouncements"), true);

    const ar = JSON.parse(
      fs.readFileSync(path.join(ROOT, "messages", "ar.json"), "utf8"),
    ) as Record<string, unknown>;
    const en = JSON.parse(
      fs.readFileSync(path.join(ROOT, "messages", "en.json"), "utf8"),
    ) as Record<string, unknown>;

    function collectKeys(obj: unknown, prefix = ""): string[] {
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
        return [prefix];
      }
      return Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) =>
        collectKeys(v, prefix ? `${prefix}.${k}` : k),
      );
    }

    for (const ns of [
      "AdminAuditLogs",
      "AdminLocations",
      "AdminAnnouncements",
      "AdminSettings",
    ]) {
      assert.deepEqual(
        collectKeys(ar[ns]).sort(),
        collectKeys(en[ns]).sort(),
        `AR/EN key mismatch in namespace ${ns}`,
      );
    }
  });
});
