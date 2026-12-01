import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  ADMIN_NAV_SECTIONS,
  ADMIN_PERMISSIONS,
} from "@/features/admin/constants";
import {
  buildAttentionQueueItems,
  buildPermissionScopedTaskCounters,
  filterAdminNavForPermissions,
  filterAdminQuickPages,
  getAdminRoleLabel,
  resolveAdminRoleKey,
  resolveAdminRouteMeta,
  resolveAuditEntityHref,
} from "@/features/admin/lib/admin-shell-helpers";
import type { AdminOverviewStats } from "@/types";
import { resolveNotificationHref } from "@/types/notification";

const PROJECT_ROOT = process.cwd();

function readProjectFile(relativePath: string): string {
  return fs.readFileSync(path.join(PROJECT_ROOT, relativePath), "utf8");
}

function fileExists(relativePath: string): boolean {
  return fs.existsSync(path.join(PROJECT_ROOT, relativePath));
}

const SAMPLE_STATS: AdminOverviewStats = {
  totalUsers: 120,
  activeUsers: 115,
  suspendedUsers: 5,
  totalProviders: 42,
  verifiedProviders: 30,
  pendingProviders: 7,
  pendingQualifications: 4,
  totalCategories: 15,
  activeCategories: 12,
  totalServices: 88,
  totalServiceRequests: 210,
  pendingRequests: 19,
  expiredPendingRequests: 3,
  pendingPaymentReceipts: 2,
  totalReviews: 64,
  newUsers7d: 14,
  newUsers30d: 48,
  newProviders7d: 5,
  newProviders30d: 18,
  newRequests7d: 26,
  newRequests30d: 92,
};

describe("WP-04 — Unified role labels (getAdminRoleLabel & resolveAdminRoleKey)", () => {
  it("resolves every supported admin role key accurately and falls back safely", () => {
    assert.equal(resolveAdminRoleKey("super_admin"), "roles.super_admin");
    assert.equal(resolveAdminRoleKey("admin"), "roles.admin");
    assert.equal(resolveAdminRoleKey("support_admin"), "roles.support_admin");
    assert.equal(resolveAdminRoleKey("moderator"), "roles.moderator");
    assert.equal(resolveAdminRoleKey("  SUPER_ADMIN  "), "roles.super_admin");
    assert.equal(resolveAdminRoleKey("unknown_role"), "roles.admin");
    assert.equal(resolveAdminRoleKey(null), "roles.admin");
    assert.equal(resolveAdminRoleKey(undefined), "roles.admin");
  });

  it("delegates localized role formatting cleanly through getAdminRoleLabel", () => {
    const mockTranslate = (key: string) => `[i18n:${key}]`;
    assert.equal(
      getAdminRoleLabel("super_admin", mockTranslate),
      "[i18n:roles.super_admin]",
    );
    assert.equal(
      getAdminRoleLabel("support_admin", mockTranslate),
      "[i18n:roles.support_admin]",
    );
    assert.equal(
      getAdminRoleLabel("moderator", mockTranslate),
      "[i18n:roles.moderator]",
    );
    assert.equal(getAdminRoleLabel("admin", mockTranslate), "[i18n:roles.admin]");
  });
});

describe("WP-04 — Dynamic Breadcrumbs, Titles, and Subtitles per admin route", () => {
  it("resolves dashboard metadata for /admin, /admin/dashboard, and localized prefixes", () => {
    for (const route of [
      "/admin",
      "/admin/dashboard",
      "/ar/admin/dashboard",
      "/en/admin/dashboard/",
    ]) {
      const meta = resolveAdminRouteMeta(route);
      assert.equal(meta.titleKey, "dashboardTitle");
      assert.equal(meta.subtitleKey, "dashboardSubtitle");
      assert.deepEqual(meta.breadcrumbs, [
        { labelKey: "title", href: "/admin/dashboard" },
        { labelKey: "nav.overview", href: null },
      ]);
    }
  });

  it("resolves list and detail routes for users, providers, categories, and settings", () => {
    const usersMeta = resolveAdminRouteMeta("/en/admin/users");
    assert.equal(usersMeta.titleKey, "nav.users");
    assert.equal(usersMeta.breadcrumbs.length, 2);

    const userDetailMeta = resolveAdminRouteMeta(
      "/ar/admin/users/11111111-1111-4111-8111-111111111111",
    );
    assert.equal(userDetailMeta.titleKey, "breadcrumbs.userDetail");
    assert.deepEqual(userDetailMeta.breadcrumbs, [
      { labelKey: "title", href: "/admin/dashboard" },
      { labelKey: "nav.users", href: "/admin/users" },
      { labelKey: "breadcrumbs.userDetail", href: null },
    ]);

    const providersMeta = resolveAdminRouteMeta("/admin/providers");
    assert.equal(providersMeta.titleKey, "nav.providers");
    assert.equal(providersMeta.subtitleKey, "modules.providersDesc");

    const providerDetailMeta = resolveAdminRouteMeta(
      "/en/admin/providers/22222222-2222-4222-8222-222222222222",
    );
    assert.equal(providerDetailMeta.titleKey, "breadcrumbs.providerDetail");
    assert.deepEqual(providerDetailMeta.breadcrumbs, [
      { labelKey: "title", href: "/admin/dashboard" },
      { labelKey: "nav.providers", href: "/admin/providers" },
      { labelKey: "breadcrumbs.providerDetail", href: null },
    ]);

    const categoriesMeta = resolveAdminRouteMeta("/ar/admin/categories");
    assert.equal(categoriesMeta.titleKey, "nav.categories");
    assert.equal(categoriesMeta.subtitleKey, "modules.categoriesDesc");

    const settingsMeta = resolveAdminRouteMeta("/en/admin/settings");
    assert.equal(settingsMeta.titleKey, "nav.settings");
    assert.equal(settingsMeta.subtitleKey, "modules.settingsDesc");
  });

  it("falls back to Admin 404 metadata for unknown /admin/* routes", () => {
    const unknownMeta = resolveAdminRouteMeta("/en/admin/non-existent-module");
    assert.equal(unknownMeta.titleKey, "notFound.title");
    assert.equal(unknownMeta.subtitleKey, "notFound.subtitle");
    assert.deepEqual(unknownMeta.breadcrumbs, [
      { labelKey: "title", href: "/admin/dashboard" },
      { labelKey: "notFound.title", href: null },
    ]);
  });
});

describe("WP-04 — Permission-scoped Task Counters, Attention Queue & Navigation", () => {
  it("exposes all pending counters and attention queue items for full admins", () => {
    const fullAdmin = {
      role: "admin" as const,
      permissions: ["all"],
      isActive: true,
    };

    const counters = buildPermissionScopedTaskCounters(SAMPLE_STATS, fullAdmin);
    assert.equal(counters.pendingProviders, 7);
    assert.equal(counters.pendingQualifications, 4);
    assert.equal(counters.expiredPendingRequests, 3);
    assert.equal(counters.pendingPaymentReceipts, 2);
    assert.equal(counters.totalPendingTasks, 16);

    const queue = buildAttentionQueueItems(counters);
    assert.equal(queue.length, 4);
    assert.equal(queue[0]?.href, "/admin/providers?status=pending");
    assert.equal(queue[1]?.href, "/admin/providers?tab=qualifications");
    assert.equal(queue[2]?.href, "/admin/requests?expiry=overdue&status=pending");
    assert.equal(queue[3]?.href, "/admin/payments?status=pending_review");
    assert.equal(queue[3]?.isUpcoming, undefined);
  });

  it("masks unauthorized domain counters as null and hides them from Attention Queue", () => {
    const categoriesOnlyAdmin = {
      role: "support_admin" as const,
      permissions: [ADMIN_PERMISSIONS.CATEGORIES_READ],
      isActive: true,
    };

    const counters = buildPermissionScopedTaskCounters(
      SAMPLE_STATS,
      categoriesOnlyAdmin,
    );
    assert.equal(counters.pendingProviders, null);
    assert.equal(counters.pendingQualifications, null);
    assert.equal(counters.expiredPendingRequests, null);
    assert.equal(counters.pendingPaymentReceipts, null);
    assert.equal(counters.totalPendingTasks, 0);

    const queue = buildAttentionQueueItems(counters);
    assert.equal(queue.length, 0);
  });

  it("scopes provider-only support_admin strictly to provider verification tasks", () => {
    const providerReviewer = {
      role: "support_admin" as const,
      permissions: [ADMIN_PERMISSIONS.PROVIDERS_READ],
      isActive: true,
    };

    const counters = buildPermissionScopedTaskCounters(
      SAMPLE_STATS,
      providerReviewer,
    );
    assert.equal(counters.pendingProviders, 7);
    assert.equal(counters.pendingQualifications, 4);
    assert.equal(counters.expiredPendingRequests, null);
    assert.equal(counters.pendingPaymentReceipts, null);
    assert.equal(counters.totalPendingTasks, 11);

    const queue = buildAttentionQueueItems(counters);
    assert.deepEqual(
      queue.map((item) => item.id),
      ["pending_providers", "pending_qualifications"],
    );
  });

  it("filters sidebar navigation and quick search pages by caller permissions", () => {
    const userOnlyAdmin = {
      role: "support_admin" as const,
      permissions: [ADMIN_PERMISSIONS.USERS_READ],
      isActive: true,
    };

    const visibleNav = filterAdminNavForPermissions(
      ADMIN_NAV_SECTIONS,
      userOnlyAdmin,
    );
    assert.deepEqual(
      visibleNav.map((item) => item.id),
      ["dashboard", "users"],
    );

    const quickPagesAll = filterAdminQuickPages("", userOnlyAdmin);
    assert.deepEqual(
      quickPagesAll.map((p) => p.href),
      ["/admin/dashboard", "/admin/users"],
    );

    // Searching for "providers" must NOT reveal unauthorized provider route
    const forbiddenQuery = filterAdminQuickPages("providers", userOnlyAdmin);
    assert.equal(forbiddenQuery.length, 0);

    // Arabic keyword search works on permitted routes
    const arabicQuery = filterAdminQuickPages("مستخدمين", userOnlyAdmin);
    assert.deepEqual(
      arabicQuery.map((p) => p.href),
      ["/admin/users"],
    );
  });

  it("resolves audit entity hrefs safely across all known entity types", () => {
    assert.equal(resolveAuditEntityHref("user", "abc-123"), "/admin/users/abc-123");
    assert.equal(
      resolveAuditEntityHref("provider", "prov-9"),
      "/admin/providers/prov-9",
    );
    assert.equal(resolveAuditEntityHref("category", "cat-1"), "/admin/categories");
    assert.equal(
      resolveAuditEntityHref("subcategory", "sub-1"),
      "/admin/categories",
    );
    assert.equal(
      resolveAuditEntityHref("platform_setting", "key-1"),
      "/admin/settings",
    );
    assert.equal(
      resolveAuditEntityHref("qualification", "qual-1"),
      "/admin/providers?tab=qualifications",
    );
    assert.equal(resolveAuditEntityHref("unknown_type", "x"), null);
    assert.equal(resolveAuditEntityHref("user", "   "), null);
  });
});

describe("WP-04 — Architectural, Security & Type-Safety Invariants", () => {
  it("contains zero `as never` casts in upgraded Admin Shell and Overview files", () => {
    const files = [
      "src/features/admin/components/admin-sidebar.tsx",
      "src/features/admin/components/admin-header.tsx",
      "src/features/admin/components/admin-overview.tsx",
      "src/features/admin/components/admin-command-palette.tsx",
      "src/features/admin/components/admin-layout.tsx",
      "src/features/admin/components/admin-stats-error-state.tsx",
    ];
    for (const file of files) {
      const content = readProjectFile(file);
      assert.equal(
        /\bas\s+never\b/.test(content),
        false,
        `Found forbidden 'as never' cast in ${file}`,
      );
    }
  });

  it("renders serverGuarded badge only in AdminHeader and removes static Security Foundation cards from AdminOverview", () => {
    const header = readProjectFile(
      "src/features/admin/components/admin-header.tsx",
    );
    const overview = readProjectFile(
      "src/features/admin/components/admin-overview.tsx",
    );

    assert.match(header, /serverGuarded/);
    assert.equal(
      overview.includes('tAdmin("serverGuarded")'),
      false,
      "Duplicate serverGuarded badge must not appear in AdminOverview",
    );
    assert.equal(
      overview.includes("securityOverviewTitle"),
      false,
      "Static Security Foundation section must be removed from AdminOverview",
    );
    assert.equal(
      overview.includes("security.rlsTitle"),
      false,
      "Static security cards must be removed from AdminOverview",
    );
  });

  it("uses unified getAdminRoleLabel and startNavigationProgress in AdminSidebar and AdminHeader", () => {
    const sidebar = readProjectFile(
      "src/features/admin/components/admin-sidebar.tsx",
    );
    const header = readProjectFile(
      "src/features/admin/components/admin-header.tsx",
    );
    const overview = readProjectFile(
      "src/features/admin/components/admin-overview.tsx",
    );

    assert.match(sidebar, /getAdminRoleLabel/);
    assert.match(sidebar, /startNavigationProgress/);
    assert.match(header, /getAdminRoleLabel/);
    assert.match(header, /resolveAdminRouteMeta/);
    assert.match(header, /Bell/);
    assert.match(overview, /getAdminRoleLabel/);
  });

  it("enforces Ctrl+K shortcut and permission-scoped server search without leaking sensitive fields", () => {
    const palette = readProjectFile(
      "src/features/admin/components/admin-command-palette.tsx",
    );
    const searchAction = readProjectFile(
      "src/features/admin/actions/admin-quick-search-action.ts",
    );

    assert.match(palette, /ctrlKey\s*\|\|\s*event\.metaKey/);
    assert.match(palette, /adminQuickSearchAction/);

    assert.match(searchAction, /getAuthorizedAdminContext/);
    assert.match(searchAction, /ADMIN_PERMISSIONS\.USERS_READ/);
    assert.match(searchAction, /ADMIN_PERMISSIONS\.CATEGORIES_READ/);
    assert.match(searchAction, /ADMIN_PERMISSIONS\.PROVIDERS_READ/);
    assert.match(searchAction, /ADMIN_PERMISSIONS\.SERVICES_READ/);
    assert.match(searchAction, /ADMIN_PERMISSIONS\.REQUESTS_READ/);

    const selectMatches = [...searchAction.matchAll(/\.select\(\s*["'`]([^"'`]+)["'`]\s*\)/g)].map(
      (match) => match[1] ?? "",
    );
    assert.equal(selectMatches.length, 5, "Expected explicit column projections for users, categories, providers, services, and requests");
    for (const projection of selectMatches) {
      assert.equal(
        /\*|password|secret|token|phone|storage_path|document_url|whatsapp/i.test(
          projection,
        ),
        false,
        `Unsafe column projection in adminQuickSearchAction: ${projection}`,
      );
    }
  });

  it("routes verification_updated and system_announcement notifications safely without broken request links", () => {
    assert.equal(
      resolveNotificationHref({
        type: "verification_updated",
        related_entity_id: "11111111-1111-4111-8111-111111111111",
      }),
      "/provider/dashboard",
    );
    assert.equal(
      resolveNotificationHref({
        type: "system_announcement",
        related_entity_id: "11111111-1111-4111-8111-111111111111",
      }),
      null,
    );
    assert.equal(
      resolveNotificationHref({
        type: "request_cancelled",
        related_entity_id: "req-1",
      }),
      "/provider/requests/req-1",
    );
    assert.equal(
      resolveNotificationHref({
        type: "request_status_changed",
        related_entity_id: "req-1",
      }),
      "/customer/requests/req-1",
    );
    assert.equal(
      resolveNotificationHref({
        type: "request_auto_cancelled",
        related_entity_id: "req-1",
      }),
      "/customer/requests/req-1",
    );
  });

  it("deduplicates admin platform stats per request via React cache() and gates audit log by audit:read", () => {
    const queries = readProjectFile(
      "src/features/admin/lib/admin-shell-queries.ts",
    );
    const adminActions = readProjectFile(
      "src/features/admin/actions/admin-actions.ts",
    );
    const messagesConfig = readProjectFile("src/lib/i18n/messages.ts");

    assert.match(queries, /import\s*\{\s*cache\s*\}\s*from\s*"react"/);
    assert.match(queries, /ADMIN_PERMISSIONS\.AUDIT_READ/);
    assert.match(queries, /admin_activity_logs/);
    assert.match(adminActions, /getCachedAdminOverviewStats/);
    assert.match(messagesConfig, /"AdminProviders"/);
  });

  it("provides dedicated Admin 404, catch-all route, and tailored loading skeletons for every active admin route", () => {
    const requiredFiles = [
      "src/app/[locale]/admin/not-found.tsx",
      "src/app/[locale]/admin/[...rest]/page.tsx",
      "src/app/[locale]/admin/loading.tsx",
      "src/app/[locale]/admin/dashboard/loading.tsx",
      "src/app/[locale]/admin/users/loading.tsx",
      "src/app/[locale]/admin/users/[id]/loading.tsx",
      "src/app/[locale]/admin/categories/loading.tsx",
      "src/app/[locale]/admin/providers/loading.tsx",
      "src/app/[locale]/admin/providers/[id]/loading.tsx",
      "src/app/[locale]/admin/settings/loading.tsx",
    ];

    for (const relPath of requiredFiles) {
      assert.equal(
        fileExists(relPath),
        true,
        `Missing required admin route file: ${relPath}`,
      );
    }
  });
});
