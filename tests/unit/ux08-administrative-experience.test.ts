import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  ADMIN_NAV_SECTIONS,
  ADMIN_PERMISSIONS,
} from "../../src/features/admin/constants";
import { hasAdminPermission } from "../../src/features/admin/lib/admin-rbac";
import {
  buildAttentionQueueItems,
  buildPermissionScopedTaskCounters,
  canAccessAdminHref,
  filterAdminNavForPermissions,
  filterAdminQuickPages,
  resolveAdminNavItemHref,
  resolveAdminRouteMeta,
} from "../../src/features/admin/lib/admin-shell-helpers";
import {
  ADMIN_OPT_IN_SENSITIVE_PERMISSIONS,
  ADMIN_ROLE_ERROR_CODES,
  normalizePermissionsForRole,
} from "../../src/features/admin/roles/lib/role-admin-schemas";
import type {
  AdminOperationalQueueCounts,
  AdminOverviewStats,
} from "../../src/types";

const ROOT = process.cwd();

const MOCK_OVERVIEW_STATS: AdminOverviewStats = {
  totalUsers: 120,
  activeUsers: 115,
  suspendedUsers: 5,
  totalProviders: 40,
  verifiedProviders: 30,
  pendingProviders: 4,
  totalCategories: 10,
  activeCategories: 9,
  pendingQualifications: 3,
  totalServices: 60,
  totalServiceRequests: 200,
  pendingRequests: 14,
  expiredPendingRequests: 5,
  totalReviews: 90,
  pendingPaymentReceipts: 2,
  newUsers7d: 8,
  newUsers30d: 25,
  newProviders7d: 3,
  newProviders30d: 10,
  newRequests7d: 18,
  newRequests30d: 65,
};

const MOCK_OPERATIONAL_COUNTS: AdminOperationalQueueCounts = {
  pendingIdentityReviews: 7,
  activeDisputes: 4,
  activeSafetyReports: 6,
  stageOverdueRequests: 3,
  pendingTrustAppeals: 2,
  pendingTrustApprovals: 1,
};

describe("UX08: Permission-Aware Navigation & Route Scoping", () => {
  it("allows identity:review-only admins to discover /admin/providers?tab=identity without exposing other modules", () => {
    const identityOnlyAdmin = {
      role: "support_admin" as const,
      permissions: [ADMIN_PERMISSIONS.IDENTITY_REVIEW],
      isActive: true,
    };

    const visibleNav = filterAdminNavForPermissions(
      ADMIN_NAV_SECTIONS,
      identityOnlyAdmin,
    );
    assert.deepEqual(
      visibleNav.map((item) => item.id),
      ["dashboard", "providers"],
    );

    const providersItem = visibleNav.find((item) => item.id === "providers")!;
    assert.equal(
      resolveAdminNavItemHref(providersItem, identityOnlyAdmin),
      "/admin/providers?tab=identity",
    );

    const providersReadAdmin = {
      role: "support_admin" as const,
      permissions: [ADMIN_PERMISSIONS.PROVIDERS_READ],
      isActive: true,
    };
    assert.equal(
      resolveAdminNavItemHref(providersItem, providersReadAdmin),
      "/admin/providers",
    );

    const quickHits = filterAdminQuickPages("هوية", identityOnlyAdmin);
    assert.equal(
      quickHits.some((p) => p.href === "/admin/providers?tab=identity"),
      true,
    );

    assert.equal(
      canAccessAdminHref("/admin/providers?tab=identity", identityOnlyAdmin),
      true,
    );
    assert.equal(
      canAccessAdminHref("/admin/providers/prov-123", identityOnlyAdmin),
      false,
    );
  });

  it("allows reports:read-only admins to discover /admin/disputes?tab=reports without exposing dispute case details", () => {
    const reportsOnlyAdmin = {
      role: "support_admin" as const,
      permissions: [ADMIN_PERMISSIONS.REPORTS_READ],
      isActive: true,
    };

    const visibleNav = filterAdminNavForPermissions(
      ADMIN_NAV_SECTIONS,
      reportsOnlyAdmin,
    );
    assert.deepEqual(
      visibleNav.map((item) => item.id),
      ["dashboard", "disputes"],
    );

    const disputesItem = visibleNav.find((item) => item.id === "disputes")!;
    assert.equal(
      resolveAdminNavItemHref(disputesItem, reportsOnlyAdmin),
      "/admin/disputes?tab=reports",
    );

    const disputesReadAdmin = {
      role: "support_admin" as const,
      permissions: [ADMIN_PERMISSIONS.DISPUTES_READ],
      isActive: true,
    };
    assert.equal(
      resolveAdminNavItemHref(disputesItem, disputesReadAdmin),
      "/admin/disputes",
    );

    assert.equal(
      canAccessAdminHref("/admin/disputes?tab=reports", reportsOnlyAdmin),
      true,
    );
    assert.equal(
      canAccessAdminHref(
        "/admin/disputes/11111111-1111-4111-8111-111111111111",
        reportsOnlyAdmin,
      ),
      false,
    );
  });

  it("provides a 3-crumb trail for /admin/disputes/[id] while keeping nav.disputes titleKey", () => {
    const meta = resolveAdminRouteMeta(
      "/ar/admin/disputes/11111111-1111-4111-8111-111111111111",
    );
    assert.equal(meta.titleKey, "nav.disputes");
    assert.deepEqual(meta.breadcrumbs, [
      { labelKey: "title", href: "/admin/dashboard" },
      { labelKey: "nav.disputes", href: "/admin/disputes" },
      { labelKey: "breadcrumbs.disputeDetail", href: null },
    ]);
  });
});

describe("UX08: Explicit Sensitive Permission Opt-In for Operations Admins", () => {
  it("never grants sensitive permissions automatically when promoting or saving an admin with empty permissions", () => {
    const normalized = normalizePermissionsForRole("admin", []);
    assert.deepEqual(normalized, { ok: true, permissions: ["all"] });

    const adminSubject = {
      role: "admin" as const,
      permissions: normalized.ok ? normalized.permissions : [],
      isActive: true,
    };

    assert.equal(
      hasAdminPermission(adminSubject, ADMIN_PERMISSIONS.USERS_READ),
      true,
    );
    for (const sensitivePerm of ADMIN_OPT_IN_SENSITIVE_PERMISSIONS) {
      assert.equal(
        hasAdminPermission(adminSubject, sensitivePerm),
        false,
        `Sensitive permission ${sensitivePerm} must never be auto-granted to admin`,
      );
    }
  });

  it("preserves explicit opt-in sensitive permissions on admin role and rejects privilege escalation tokens", () => {
    const normalized = normalizePermissionsForRole("admin", [
      ADMIN_PERMISSIONS.IDENTITY_REVIEW,
      ADMIN_PERMISSIONS.DISPUTES_READ,
      ADMIN_PERMISSIONS.TRUST_READ,
      ADMIN_PERMISSIONS.USERS_READ,
    ]);
    assert.deepEqual(normalized, {
      ok: true,
      permissions: [
        "all",
        ADMIN_PERMISSIONS.IDENTITY_REVIEW,
        ADMIN_PERMISSIONS.DISPUTES_READ,
        ADMIN_PERMISSIONS.TRUST_READ,
      ],
    });

    const adminWithSensitive = {
      role: "admin" as const,
      permissions: normalized.ok ? normalized.permissions : [],
      isActive: true,
    };
    assert.equal(
      hasAdminPermission(adminWithSensitive, ADMIN_PERMISSIONS.IDENTITY_REVIEW),
      true,
    );
    assert.equal(
      hasAdminPermission(adminWithSensitive, ADMIN_PERMISSIONS.DISPUTES_READ),
      true,
    );
    assert.equal(
      hasAdminPermission(
        adminWithSensitive,
        ADMIN_PERMISSIONS.DISPUTES_RESOLVE,
      ),
      false,
    );

    const strippedRolesManage = normalizePermissionsForRole("admin", [
      ADMIN_PERMISSIONS.ROLES_MANAGE,
    ]);
    assert.deepEqual(strippedRolesManage, { ok: true, permissions: ["all"] });
    assert.equal(
      hasAdminPermission(
        { role: "admin", permissions: ["all"], isActive: true },
        ADMIN_PERMISSIONS.ROLES_MANAGE,
      ),
      false,
    );

    const supportEscalated = normalizePermissionsForRole("support_admin", [
      ADMIN_PERMISSIONS.ROLES_MANAGE,
    ]);
    assert.deepEqual(supportEscalated, {
      ok: false,
      code: ADMIN_ROLE_ERROR_CODES.ESCALATION_FORBIDDEN,
    });
  });
});

describe("UX08: Operational Dashboard Counters & Strict Permission Masking", () => {
  it("masks unauthorized operational queue counts to null and computes accurate authorized totals", () => {
    const identityAndReportsAdmin = {
      role: "support_admin" as const,
      permissions: [
        ADMIN_PERMISSIONS.IDENTITY_REVIEW,
        ADMIN_PERMISSIONS.REPORTS_READ,
      ],
      isActive: true,
    };

    const scoped = buildPermissionScopedTaskCounters(
      MOCK_OVERVIEW_STATS,
      identityAndReportsAdmin,
      MOCK_OPERATIONAL_COUNTS,
    );

    assert.equal(scoped.pendingIdentityReviews, 7);
    assert.equal(scoped.activeSafetyReports, 6);
    assert.equal(scoped.activeDisputes, null);
    assert.equal(scoped.pendingTrustAppeals, null);
    assert.equal(scoped.pendingTrustApprovals, null);
    assert.equal(scoped.pendingProviders, null);
    assert.equal(scoped.expiredPendingRequests, null);
    assert.equal(scoped.totalPendingTasks, 13);

    const queue = buildAttentionQueueItems(scoped);
    assert.deepEqual(
      queue.map((item) => ({ id: item.id, href: item.href, count: item.count })),
      [
        {
          id: "pending_identity_reviews",
          href: "/admin/providers?tab=identity",
          count: 7,
        },
        {
          id: "active_safety_reports",
          href: "/admin/disputes?tab=reports",
          count: 6,
        },
      ],
    );
  });
});

describe("UX08: UI, Pagination, Mobile Cards, Security & AR/EN Parity Invariants", () => {
  it("verifies operational overview, identity review queue nav, disputes/trust pagination & user picker, settings dirty states, and dedicated loading states", () => {
    const overviewSrc = fs.readFileSync(
      path.join(ROOT, "src/features/admin/components/admin-overview.tsx"),
      "utf8",
    );
    assert.match(overviewSrc, /modules\.disputesTitle/);
    assert.match(overviewSrc, /modules\.trustSafetyTitle/);
    assert.match(overviewSrc, /operationalSummary\.sectionTitle/);

    const identityPanelSrc = fs.readFileSync(
      path.join(
        ROOT,
        "src/features/admin/providers/components/identity-verification-review-panel.tsx",
      ),
      "utf8",
    );
    assert.match(identityPanelSrc, /data-admin-identity-panel="true"/);
    assert.match(identityPanelSrc, /reviewModal\.prevSubmission/);
    assert.match(identityPanelSrc, /reviewModal\.nextSubmission/);
    assert.match(identityPanelSrc, /lg:grid-cols-12/);

    const disputesConsoleSrc = fs.readFileSync(
      path.join(
        ROOT,
        "src/features/admin/disputes/components/admin-disputes-console.tsx",
      ),
      "utf8",
    );
    assert.match(disputesConsoleSrc, /data-admin-disputes-console="true"/);
    assert.match(disputesConsoleSrc, /md:hidden/);
    assert.match(disputesConsoleSrc, /Pagination/);
    assert.doesNotMatch(disputesConsoleSrc, /<h1\b/);

    const disputeDetailSrc = fs.readFileSync(
      path.join(
        ROOT,
        "src/features/admin/disputes/components/admin-dispute-detail-view.tsx",
      ),
      "utf8",
    );
    assert.match(disputeDetailSrc, /data-admin-dispute-detail="true"/);
    assert.match(disputeDetailSrc, /data-resolve-dispute-submit="true"/);
    assert.match(disputeDetailSrc, /openRequestLink/);
    assert.doesNotMatch(disputeDetailSrc, /<h1\b/);

    const trustConsoleSrc = fs.readFileSync(
      path.join(
        ROOT,
        "src/features/admin/trust/components/admin-trust-console.tsx",
      ),
      "utf8",
    );
    assert.match(trustConsoleSrc, /data-admin-trust-console="true"/);
    assert.match(trustConsoleSrc, /searchAdminTrustUsersAction/);
    assert.match(trustConsoleSrc, /Pagination/);
    assert.doesNotMatch(trustConsoleSrc, /placeholder="UUID"/);
    assert.doesNotMatch(trustConsoleSrc, /<h1\b/);

    const settingsPanelSrc = fs.readFileSync(
      path.join(
        ROOT,
        "src/features/admin/settings/components/platform-settings-panel.tsx",
      ),
      "utf8",
    );
    assert.match(settingsPanelSrc, /data-admin-settings-panel="true"/);
    assert.match(settingsPanelSrc, /data-current-expiration-days=/);
    assert.match(settingsPanelSrc, /data-save-auto-cancel-setting="true"/);
    assert.match(settingsPanelSrc, /data-deadline-policy-card="true"/);
    assert.match(settingsPanelSrc, /data-dry-run-auto-cancel="true"/);
    assert.match(settingsPanelSrc, /isRequestPolicyDirty/);
    assert.match(settingsPanelSrc, /isDeadlinePolicyDirty/);
    assert.match(settingsPanelSrc, /isPaymentPolicyDirty/);
    assert.match(settingsPanelSrc, /isOperationsPolicyDirty/);
    assert.match(settingsPanelSrc, /unsavedChangesBadge/);

    const locationsSrc = fs.readFileSync(
      path.join(
        ROOT,
        "src/features/admin/locations/components/locations-manager.tsx",
      ),
      "utf8",
    );
    assert.match(locationsSrc, /hidden overflow-hidden[\s\S]*?md:block/);
    assert.match(locationsSrc, /md:hidden/);
    assert.match(locationsSrc, /hasActiveFilters/);

    const announcementsSrc = fs.readFileSync(
      path.join(
        ROOT,
        "src/features/admin/announcements/components/announcements-manager.tsx",
      ),
      "utf8",
    );
    assert.match(announcementsSrc, /PaginationNav/);
    assert.match(announcementsSrc, /md:hidden/);
    assert.doesNotMatch(announcementsSrc, />\s*system_announcement\s*</);

    for (const relPath of [
      "src/app/[locale]/admin/disputes/loading.tsx",
      "src/app/[locale]/admin/disputes/[id]/loading.tsx",
      "src/app/[locale]/admin/trust-safety/loading.tsx",
    ]) {
      assert.equal(
        fs.existsSync(path.join(ROOT, relPath)),
        true,
        `Expected ${relPath} to exist`,
      );
    }
  });

  it("preserves strict admin security boundaries and 100% AR/EN translation key parity", () => {
    function walkFiles(dir: string): string[] {
      return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return walkFiles(full);
        return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
      });
    }

    const adminFeatureFiles = walkFiles(path.join(ROOT, "src/features/admin"));
    const forbiddenPrivatePatterns = new RegExp(
      [
        "request_" + "messages",
        "request_chat_" + "read_states",
        "provider_" + "favorites",
        "dangerouslySetInnerHTML",
      ].join("|"),
    );

    for (const file of adminFeatureFiles) {
      const content = fs.readFileSync(file, "utf8");
      assert.doesNotMatch(
        content,
        forbiddenPrivatePatterns,
        `Forbidden private data or XSS pattern in ${file}`,
      );
      if (!file.endsWith("user-management-actions.ts")) {
        assert.doesNotMatch(
          content,
          /SUPABASE_SERVICE_ROLE_KEY|createSupabaseAdminClient/,
          `Forbidden service_role usage in ${file}`,
        );
      }
    }

    const ar = JSON.parse(
      fs.readFileSync(path.join(ROOT, "messages/ar.json"), "utf8"),
    ) as Record<string, unknown>;
    const en = JSON.parse(
      fs.readFileSync(path.join(ROOT, "messages/en.json"), "utf8"),
    ) as Record<string, unknown>;

    function collectKeys(obj: unknown, prefix = ""): string[] {
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
        return [`${prefix}:${Array.isArray(obj) ? "array" : typeof obj}`];
      }
      return Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) =>
        collectKeys(v, prefix ? `${prefix}.${k}` : k),
      );
    }

    assert.deepEqual(collectKeys(ar).sort(), collectKeys(en).sort());
  });
});
