import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { ADMIN_PERMISSIONS, isAdminRole } from "@/features/admin/constants";
import {
  evaluateAccountStatusModeration,
  hasAdminPermission,
  isSuperAdminContext,
  resolveAdminRoleAssignment,
} from "@/features/admin/lib/admin-rbac";

const PROJECT_ROOT = process.cwd();

function readProjectFile(relativePath: string): string {
  return fs.readFileSync(path.join(PROJECT_ROOT, relativePath), "utf8");
}

describe("RBAC — super_admin, admin, and support_admin separation", () => {
  it("grants super_admin all operational permissions AND roles:manage", () => {
    const superAdmin = {
      role: "super_admin" as const,
      permissions: ["*"],
      isActive: true,
    };

    assert.equal(isSuperAdminContext(superAdmin), true);
    for (const permission of Object.values(ADMIN_PERMISSIONS)) {
      if (permission === ADMIN_PERMISSIONS.ALL) continue;
      assert.equal(
        hasAdminPermission(superAdmin, permission),
        true,
        `super_admin must hold ${permission}`,
      );
    }
  });

  it("grants explicit admin operational permissions but denies roles:manage and super_admin clearance", () => {
    const standardAdmin = {
      role: "admin" as const,
      permissions: ["all"],
      isActive: true,
      isLegacyProfileAdmin: false,
    };

    assert.equal(isSuperAdminContext(standardAdmin), false);
    assert.equal(
      hasAdminPermission(standardAdmin, ADMIN_PERMISSIONS.USERS_READ),
      true,
    );
    assert.equal(
      hasAdminPermission(standardAdmin, ADMIN_PERMISSIONS.USERS_MANAGE),
      true,
    );
    assert.equal(
      hasAdminPermission(standardAdmin, ADMIN_PERMISSIONS.CATEGORIES_MANAGE),
      true,
    );
    assert.equal(
      hasAdminPermission(standardAdmin, ADMIN_PERMISSIONS.SETTINGS_MANAGE),
      true,
    );
    assert.equal(
      hasAdminPermission(standardAdmin, ADMIN_PERMISSIONS.REVIEWS_MANAGE),
      true,
    );
    assert.equal(
      hasAdminPermission(standardAdmin, ADMIN_PERMISSIONS.ROLES_MANAGE),
      false,
    );
  });

  it("preserves legacy profiles.role = 'admin' compatibility when no explicit admin_roles row exists", () => {
    const legacy = resolveAdminRoleAssignment([], "admin");
    assert.ok(legacy);
    assert.equal(legacy.isLegacyProfileAdmin, true);
    assert.equal(legacy.isSuperAdmin, true);

    const subject = {
      role: legacy.role,
      permissions: legacy.permissions,
      isActive: true,
      isLegacyProfileAdmin: legacy.isLegacyProfileAdmin,
    };
    assert.equal(isSuperAdminContext(subject), true);
    assert.equal(
      hasAdminPermission(subject, ADMIN_PERMISSIONS.ROLES_MANAGE),
      true,
    );
  });

  it("restricts support_admin strictly to granted individual permissions", () => {
    const readOnlySupport = {
      role: "support_admin" as const,
      permissions: [
        ADMIN_PERMISSIONS.USERS_READ,
        ADMIN_PERMISSIONS.CATEGORIES_READ,
        ADMIN_PERMISSIONS.SETTINGS_READ,
      ],
      isActive: true,
    };

    assert.equal(isSuperAdminContext(readOnlySupport), false);
    assert.equal(
      hasAdminPermission(readOnlySupport, ADMIN_PERMISSIONS.USERS_READ),
      true,
    );
    assert.equal(
      hasAdminPermission(readOnlySupport, ADMIN_PERMISSIONS.CATEGORIES_READ),
      true,
    );
    assert.equal(
      hasAdminPermission(readOnlySupport, ADMIN_PERMISSIONS.SETTINGS_READ),
      true,
    );

    // Must be denied all write/manage capabilities
    assert.equal(
      hasAdminPermission(readOnlySupport, ADMIN_PERMISSIONS.USERS_MANAGE),
      false,
    );
    assert.equal(
      hasAdminPermission(readOnlySupport, ADMIN_PERMISSIONS.CATEGORIES_MANAGE),
      false,
    );
    assert.equal(
      hasAdminPermission(readOnlySupport, ADMIN_PERMISSIONS.SETTINGS_MANAGE),
      false,
    );
    assert.equal(
      hasAdminPermission(readOnlySupport, ADMIN_PERMISSIONS.REVIEWS_MANAGE),
      false,
    );
    assert.equal(
      hasAdminPermission(readOnlySupport, ADMIN_PERMISSIONS.ROLES_MANAGE),
      false,
    );
    assert.equal(
      hasAdminPermission(readOnlySupport, ADMIN_PERMISSIONS.PAYMENTS_READ),
      false,
    );
  });

  it("implies domain read capability when support_admin holds write capability, without granting other domains", () => {
    const categoryEditor = {
      role: "support_admin" as const,
      permissions: [ADMIN_PERMISSIONS.CATEGORIES_MANAGE],
      isActive: true,
    };

    assert.equal(
      hasAdminPermission(categoryEditor, ADMIN_PERMISSIONS.CATEGORIES_MANAGE),
      true,
    );
    assert.equal(
      hasAdminPermission(categoryEditor, ADMIN_PERMISSIONS.CATEGORIES_READ),
      true,
    );
    assert.equal(
      hasAdminPermission(categoryEditor, ADMIN_PERMISSIONS.USERS_READ),
      false,
    );
    assert.equal(
      hasAdminPermission(categoryEditor, ADMIN_PERMISSIONS.USERS_MANAGE),
      false,
    );
  });

  it("honors wildcard 'all' and '*' for support_admin operational permissions while STILL blocking roles:manage", () => {
    for (const wildcard of ["all", "*"]) {
      const wildcardSupport = {
        role: "support_admin" as const,
        permissions: [wildcard],
        isActive: true,
      };

      assert.equal(isSuperAdminContext(wildcardSupport), false);
      assert.equal(
        hasAdminPermission(wildcardSupport, ADMIN_PERMISSIONS.USERS_MANAGE),
        true,
      );
      assert.equal(
        hasAdminPermission(wildcardSupport, ADMIN_PERMISSIONS.CATEGORIES_MANAGE),
        true,
      );
      assert.equal(
        hasAdminPermission(wildcardSupport, ADMIN_PERMISSIONS.SETTINGS_MANAGE),
        true,
      );
      assert.equal(
        hasAdminPermission(wildcardSupport, ADMIN_PERMISSIONS.ROLES_MANAGE),
        false,
        `support_admin with '${wildcard}' must NEVER hold roles:manage`,
      );
    }
  });

  it("denies every permission for inactive or suspended admin accounts (fail-closed)", () => {
    const inactiveSuperAdmin = {
      role: "super_admin" as const,
      permissions: ["*", "all", ADMIN_PERMISSIONS.ROLES_MANAGE],
      isActive: false,
      isLegacyProfileAdmin: true,
    };

    assert.equal(isSuperAdminContext(inactiveSuperAdmin), false);
    assert.equal(
      hasAdminPermission(inactiveSuperAdmin, ADMIN_PERMISSIONS.USERS_READ),
      false,
    );
    assert.equal(
      hasAdminPermission(inactiveSuperAdmin, ADMIN_PERMISSIONS.ROLES_MANAGE),
      false,
    );
    assert.equal(hasAdminPermission(inactiveSuperAdmin, ""), false);
  });

  it("denies non-admin roles even if permissions array is populated", () => {
    const nonAdmin = {
      role: "user" as const,
      permissions: ["*", "all"],
      isActive: true,
    };

    assert.equal(isAdminRole(nonAdmin.role), false);
    assert.equal(isSuperAdminContext(nonAdmin), false);
    assert.equal(
      hasAdminPermission(nonAdmin, ADMIN_PERMISSIONS.USERS_READ),
      false,
    );
  });
});

describe("RBAC — multi-row admin_roles resolution (PGRST116 immunity)", () => {
  it("merges permissions and picks the highest rank across multiple active admin_roles rows", () => {
    const resolved = resolveAdminRoleAssignment(
      [
        {
          role: "support_admin",
          permissions: ["users:read", "categories:read"],
          is_active: true,
        },
        {
          role: "admin",
          permissions: ["categories:manage", "users:read"],
          is_active: true,
        },
        {
          role: "super_admin",
          permissions: ["*"],
          is_active: false, // inactive row MUST be ignored
        },
      ],
      "user",
    );

    assert.ok(resolved);
    assert.equal(resolved.role, "admin");
    assert.equal(resolved.isExplicitAdmin, true);
    assert.equal(resolved.isSuperAdmin, false);
    assert.deepEqual(resolved.permissions.sort(), [
      "categories:manage",
      "categories:read",
      "users:read",
    ]);
  });

  it("elevates to super_admin when an active super_admin row coexists with support_admin", () => {
    const resolved = resolveAdminRoleAssignment(
      [
        {
          role: "support_admin",
          permissions: ["users:read"],
          is_active: true,
        },
        {
          role: "super_admin",
          permissions: ["all"],
          is_active: true,
        },
      ],
      "user",
    );

    assert.ok(resolved);
    assert.equal(resolved.role, "super_admin");
    assert.equal(resolved.isSuperAdmin, true);
    assert.ok(resolved.permissions.includes("users:read"));
    assert.ok(resolved.permissions.includes("all"));
  });

  it("returns null when no active admin_roles row exists and profile role is user", () => {
    const resolved = resolveAdminRoleAssignment(
      [{ role: "super_admin", permissions: ["*"], is_active: false }],
      "user",
    );
    assert.equal(resolved, null);
  });
});

describe("RBAC — account suspension hierarchy policy", () => {
  it("prevents support_admin (even with users:manage) from suspending an admin or super_admin", () => {
    const supportAdmin = {
      userId: "00000000-0000-0000-0000-000000000001",
      role: "support_admin" as const,
      permissions: [ADMIN_PERMISSIONS.USERS_MANAGE],
      isActive: true,
    };

    const vsProfileAdmin = evaluateAccountStatusModeration(
      supportAdmin,
      {
        userId: "00000000-0000-0000-0000-000000000002",
        profileRole: "admin",
        activeAdminRoles: [],
      },
      "suspended",
    );
    assert.deepEqual(vsProfileAdmin, {
      allowed: false,
      reason: "admin_target_requires_super_admin",
    });

    const vsExplicitSuperAdmin = evaluateAccountStatusModeration(
      supportAdmin,
      {
        userId: "00000000-0000-0000-0000-000000000003",
        profileRole: "user",
        activeAdminRoles: [{ role: "super_admin", is_active: true }],
      },
      "suspended",
    );
    assert.deepEqual(vsExplicitSuperAdmin, {
      allowed: false,
      reason: "admin_target_requires_super_admin",
    });

    // Allowed against a standard customer account
    const vsCustomer = evaluateAccountStatusModeration(
      supportAdmin,
      {
        userId: "00000000-0000-0000-0000-000000000004",
        profileRole: "user",
        activeAdminRoles: [],
      },
      "suspended",
    );
    assert.equal(vsCustomer.allowed, true);
  });

  it("blocks read-only support_admin from suspending even regular customers", () => {
    const readOnlySupport = {
      userId: "00000000-0000-0000-0000-000000000001",
      role: "support_admin" as const,
      permissions: [ADMIN_PERMISSIONS.USERS_READ],
      isActive: true,
    };

    const result = evaluateAccountStatusModeration(
      readOnlySupport,
      {
        userId: "00000000-0000-0000-0000-000000000004",
        profileRole: "user",
        activeAdminRoles: [],
      },
      "suspended",
    );
    assert.deepEqual(result, {
      allowed: false,
      reason: "insufficient_permission",
    });
  });

  it("blocks self-suspension even for super_admin, while allowing super_admin to moderate another admin", () => {
    const superAdmin = {
      userId: "00000000-0000-0000-0000-000000000010",
      role: "super_admin" as const,
      permissions: ["*"],
      isActive: true,
    };

    assert.deepEqual(
      evaluateAccountStatusModeration(
        superAdmin,
        {
          userId: superAdmin.userId,
          profileRole: "admin",
          activeAdminRoles: [{ role: "super_admin", is_active: true }],
        },
        "suspended",
      ),
      { allowed: false, reason: "self_suspension" },
    );

    const vsOtherAdmin = evaluateAccountStatusModeration(
      superAdmin,
      {
        userId: "00000000-0000-0000-0000-000000000011",
        profileRole: "user",
        activeAdminRoles: [{ role: "support_admin", is_active: true }],
      },
      "suspended",
    );
    assert.deepEqual(vsOtherAdmin, {
      allowed: true,
      targetIsAdmin: true,
      targetIsSuperAdmin: false,
    });
  });
});

describe("RBAC — Migration 038 SQL/RLS & Codebase Security Invariants", () => {
  const migrationSql = readProjectFile(
    "supabase/migrations/20261201000038_admin_rbac_hardening.sql",
  );

  it("enforces super_admin-only writes on admin_roles and last-super-admin protection in SQL", () => {
    assert.match(
      migrationSql,
      /CREATE OR REPLACE FUNCTION public\.is_super_admin\(\)/,
    );
    assert.match(
      migrationSql,
      /CREATE OR REPLACE FUNCTION public\.has_admin_permission\(p_permission text\)/,
    );
    assert.match(
      migrationSql,
      /ADD CONSTRAINT uq_admin_roles_user_id UNIQUE \(user_id\)/,
    );
    assert.match(
      migrationSql,
      /CREATE POLICY "Admins can update admin_roles"[\s\S]*?TO authenticated[\s\S]*?USING \(public\.is_super_admin\(\)\)[\s\S]*?WITH CHECK \(public\.is_super_admin\(\)\)/,
    );
    assert.match(
      migrationSql,
      /cannot demote or deactivate the last active super administrator/i,
    );
    assert.match(
      migrationSql,
      /cannot delete the last active super administrator/i,
    );
  });

  it("hardens admin_set_user_account_status with users:manage, super_admin hierarchy, last-admin guard, and session revocation", () => {
    assert.match(
      migrationSql,
      /CREATE OR REPLACE FUNCTION public\.admin_set_user_account_status/,
    );
    assert.match(
      migrationSql,
      /NOT public\.has_admin_permission\('users:manage'\)/,
    );
    assert.match(
      migrationSql,
      /IF v_target_is_admin AND NOT public\.is_super_admin\(\) THEN/,
    );
    assert.match(
      migrationSql,
      /PERFORM public\.revoke_user_auth_sessions\(p_target_user_id\);/,
    );
  });

  it("narrows categories, subcategories, and locations admin write policies to TO authenticated", () => {
    for (const table of ["categories", "subcategories", "locations"]) {
      for (const op of ["insert", "update", "delete"]) {
        const pattern = new RegExp(
          `CREATE POLICY "${table}_${op}_admin_only"[\\s\\S]*?TO authenticated`,
        );
        assert.match(
          migrationSql,
          pattern,
          `${table}_${op}_admin_only must target TO authenticated`,
        );
      }
    }
  });

  it("adds reviews admin moderation UPDATE policy with DB trigger blocking rating/comment/customer_id changes", () => {
    assert.match(
      migrationSql,
      /CREATE POLICY "reviews_update_admin_moderation"[\s\S]*?ON public\.reviews[\s\S]*?FOR UPDATE[\s\S]*?TO authenticated[\s\S]*?USING \(public\.has_admin_permission\('reviews:manage'\)\)/,
    );
    assert.match(
      migrationSql,
      /CREATE OR REPLACE FUNCTION public\.guard_review_moderation_columns\(\)/,
    );
    assert.match(
      migrationSql,
      /NEW\.rating IS DISTINCT FROM OLD\.rating[\s\S]*?NEW\.comment IS DISTINCT FROM OLD\.comment/,
    );
    assert.match(
      migrationSql,
      /CREATE TRIGGER trg_reviews_guard_moderation_columns[\s\S]*?BEFORE UPDATE ON public\.reviews/,
    );
  });

  it("never uses .maybeSingle() on admin_roles in proxy, admin-permissions, or auth queries", () => {
    const filesToCheck = [
      "src/proxy.ts",
      "src/features/admin/lib/admin-permissions.ts",
      "src/features/authentication/queries.ts",
    ];

    for (const relPath of filesToCheck) {
      const src = readProjectFile(relPath);
      const adminRolesChunks = src.match(/from\("admin_roles"\)[\s\S]{0,260}/g) ?? [];
      assert.ok(
        adminRolesChunks.length > 0,
        `Expected admin_roles query in ${relPath}`,
      );
      for (const chunk of adminRolesChunks) {
        assert.equal(
          chunk.includes(".maybeSingle"),
          false,
          `${relPath} must not call .maybeSingle() on admin_roles`,
        );
      }
    }
  });

  it("wires Admin Console entrypoints in navigation menus via server-computed isAdmin (not user.role === 'admin')", () => {
    const navFiles = [
      "src/components/navigation/user-menu.tsx",
      "src/components/layouts/dashboard-sidebar.tsx",
      "src/components/navigation/mobile-navigation-drawer.tsx",
    ];

    for (const relPath of navFiles) {
      const src = readProjectFile(relPath);
      assert.equal(
        /user\??\.role\s*===\s*["']admin["']/.test(src),
        false,
        `${relPath} must not gate Admin Console link solely on user.role === "admin"`,
      );
      assert.match(
        src,
        /showAdminConsole/,
        `${relPath} must evaluate server-computed isAdmin flag`,
      );
    }
  });

  it("enforces requireAdminPermission across user, category, and settings admin Server Actions", () => {
    const actionFiles = [
      "src/features/admin/users/actions/user-management-actions.ts",
      "src/features/admin/categories/actions/category-actions.ts",
      "src/features/admin/settings/actions/settings-actions.ts",
    ];

    for (const relPath of actionFiles) {
      const src = readProjectFile(relPath);
      assert.match(
        src,
        /requireAdminPermission/,
        `${relPath} must enforce granular permissions via requireAdminPermission`,
      );
      assert.equal(
        src.includes("checkUserIsAdmin("),
        false,
        `${relPath} must not authorize admin writes using coarse checkUserIsAdmin()`,
      );
    }
  });
});
