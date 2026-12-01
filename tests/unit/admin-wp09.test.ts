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
  filterAdminNavForPermissions,
  filterAdminQuickPages,
  resolveAdminRouteMeta,
  resolveAuditEntityHref,
} from "@/features/admin/lib/admin-shell-helpers";
import {
  ADMIN_ROLE_ERROR_CODES,
  evaluateAdminRoleMutationPolicy,
  normalizePermissionsForRole,
  parseAdminRoleRpcError,
  parseAdminRolesDirectoryPayload,
  parsePromotableUsersPayload,
  SUPPORT_ADMIN_OPERATIONAL_PERMISSIONS,
} from "@/features/admin/roles/lib/role-admin-schemas";
import {
  CSV_UTF8_BOM,
  escapeCsvCell,
  serializeAdminUsersToCsv,
} from "@/features/admin/users/lib/admin-user-csv";
import {
  mapRawAdminAssignment,
  mapRawAuditLogsMeta,
  mapRawProviderQualifications,
  mapRawRecentRequests,
  mapRawRecentReviews,
  normalizeAuditPagination,
  parseAdminUserListRpcPayload,
} from "@/features/admin/users/lib/admin-user-mappers";
import {
  adminUserListFilterSchema,
  createUpdateUserStatusSchema,
  MIN_SUSPENSION_REASON_LENGTH,
  normalizeAdminUsersPageSize,
} from "@/features/admin/users/lib/user-management-validation";
import type { AdminManagedUserListItem } from "@/types";

const PROJECT_ROOT = process.cwd();

function readProjectFile(relativePath: string): string {
  return fs.readFileSync(path.join(PROJECT_ROOT, relativePath), "utf8");
}

const SUPER_ADMIN_ACTOR = {
  userId: "11111111-1111-4111-8111-111111111111",
  role: "super_admin" as const,
  permissions: ["*"],
  isActive: true,
};

const STANDARD_ADMIN_ACTOR = {
  userId: "22222222-2222-4222-8222-222222222222",
  role: "admin" as const,
  permissions: ["all"],
  isActive: true,
  isLegacyProfileAdmin: false,
};

const SUPPORT_ADMIN_ACTOR = {
  userId: "33333333-3333-4333-8333-333333333333",
  role: "support_admin" as const,
  permissions: [ADMIN_PERMISSIONS.USERS_READ, ADMIN_PERMISSIONS.USERS_MANAGE],
  isActive: true,
};

const TARGET_USER_ID = "44444444-4444-4444-8444-444444444444";

describe("WP-09 — 1 & 2. Super-admin-only access to /admin/roles & navigation visibility", () => {
  it("exposes /admin/roles in ADMIN_NAV_SECTIONS and quick pages ONLY to super_admin", () => {
    const rolesNav = ADMIN_NAV_SECTIONS.find((item) => item.id === "roles");
    assert.ok(rolesNav, "roles nav item must exist in ADMIN_NAV_SECTIONS");
    assert.equal(rolesNav.href, "/admin/roles");
    assert.equal(rolesNav.requiredPermission, ADMIN_PERMISSIONS.ROLES_MANAGE);

    const superNav = filterAdminNavForPermissions(
      ADMIN_NAV_SECTIONS,
      SUPER_ADMIN_ACTOR,
    );
    assert.ok(
      superNav.some((item) => item.id === "roles"),
      "super_admin must see /admin/roles in navigation",
    );

    const standardNav = filterAdminNavForPermissions(
      ADMIN_NAV_SECTIONS,
      STANDARD_ADMIN_ACTOR,
    );
    assert.equal(
      standardNav.some((item) => item.id === "roles"),
      false,
      "standard admin must NOT see /admin/roles in navigation",
    );

    const supportNav = filterAdminNavForPermissions(
      ADMIN_NAV_SECTIONS,
      SUPPORT_ADMIN_ACTOR,
    );
    assert.equal(
      supportNav.some((item) => item.id === "roles"),
      false,
      "support_admin must NOT see /admin/roles in navigation",
    );

    // Quick command search pages respect the same super_admin gate
    assert.ok(
      filterAdminQuickPages("roles", SUPER_ADMIN_ACTOR).some(
        (p) => p.href === "/admin/roles",
      ),
    );
    assert.equal(
      filterAdminQuickPages("roles", STANDARD_ADMIN_ACTOR).some(
        (p) => p.href === "/admin/roles",
      ),
      false,
    );
    assert.equal(
      filterAdminQuickPages("roles", SUPPORT_ADMIN_ACTOR).some(
        (p) => p.href === "/admin/roles",
      ),
      false,
    );
  });

  it("resolves /admin/roles route metadata and admin_role audit entity links", () => {
    const meta = resolveAdminRouteMeta("/ar/admin/roles");
    assert.equal(meta.titleKey, "nav.roles");
    assert.equal(meta.subtitleKey, "modules.rolesDesc");
    assert.equal(
      resolveAuditEntityHref("admin_role", TARGET_USER_ID),
      `/admin/roles?highlight=${TARGET_USER_ID}`,
    );
  });

  it("blocks admin and support_admin from mutating roles in policy, page, and server actions", () => {
    assert.equal(
      hasAdminPermission(STANDARD_ADMIN_ACTOR, ADMIN_PERMISSIONS.ROLES_MANAGE),
      false,
    );
    assert.equal(
      hasAdminPermission(SUPPORT_ADMIN_ACTOR, ADMIN_PERMISSIONS.ROLES_MANAGE),
      false,
    );

    for (const nonSuper of [STANDARD_ADMIN_ACTOR, SUPPORT_ADMIN_ACTOR]) {
      const assignCheck = evaluateAdminRoleMutationPolicy({
        actor: nonSuper,
        targetUserId: TARGET_USER_ID,
        operation: "assign",
        nextRole: "support_admin",
        nextPermissions: [ADMIN_PERMISSIONS.USERS_READ],
      });
      assert.deepEqual(assignCheck, {
        ok: false,
        code: ADMIN_ROLE_ERROR_CODES.FORBIDDEN,
      });

      const updateCheck = evaluateAdminRoleMutationPolicy({
        actor: nonSuper,
        targetUserId: TARGET_USER_ID,
        operation: "update",
        nextRole: "super_admin",
      });
      assert.deepEqual(updateCheck, {
        ok: false,
        code: ADMIN_ROLE_ERROR_CODES.FORBIDDEN,
      });

      const deactivateCheck = evaluateAdminRoleMutationPolicy({
        actor: nonSuper,
        targetUserId: TARGET_USER_ID,
        operation: "deactivate",
      });
      assert.deepEqual(deactivateCheck, {
        ok: false,
        code: ADMIN_ROLE_ERROR_CODES.FORBIDDEN,
      });
    }

    const rolesPageSrc = readProjectFile("src/app/[locale]/admin/roles/page.tsx");
    assert.match(rolesPageSrc, /isSuperAdminContext\(admin\)/);
    assert.match(rolesPageSrc, /accessDenied\.title/);

    const rolesActionsSrc = readProjectFile(
      "src/features/admin/roles/actions/role-admin-actions.ts",
    );
    assert.match(rolesActionsSrc, /ADMIN_PERMISSIONS\.ROLES_MANAGE/);
    assert.match(rolesActionsSrc, /isSuperAdminContext/);
    assert.equal(
      rolesActionsSrc.includes("createSupabaseAdminClient"),
      false,
      "role-admin-actions.ts must never bypass RLS/auth.uid() via admin client",
    );
  });
});

describe("WP-09 — 3, 4, 5 & 6. Anti-escalation, self-modification, last super_admin, promotion & support_admin permissions", () => {
  it("prevents self-promotion, self-modification, and self-revocation even for super_admin", () => {
    for (const operation of [
      "assign",
      "update",
      "deactivate",
      "reactivate",
    ] as const) {
      const result = evaluateAdminRoleMutationPolicy({
        actor: SUPER_ADMIN_ACTOR,
        targetUserId: SUPER_ADMIN_ACTOR.userId,
        operation,
        nextRole: "super_admin",
      });
      assert.deepEqual(result, {
        ok: false,
        code: ADMIN_ROLE_ERROR_CODES.SELF_ROLE_MODIFICATION_FORBIDDEN,
      });
    }
  });

  it("prevents demoting or deactivating the last active super_admin", () => {
    const demoteLast = evaluateAdminRoleMutationPolicy({
      actor: SUPER_ADMIN_ACTOR,
      targetUserId: TARGET_USER_ID,
      operation: "update",
      nextRole: "admin",
      targetCurrentlyActiveSuperAdmin: true,
      activeSuperAdminCount: 1,
    });
    assert.deepEqual(demoteLast, {
      ok: false,
      code: ADMIN_ROLE_ERROR_CODES.LAST_SUPER_ADMIN_PROTECTED,
    });

    const deactivateLast = evaluateAdminRoleMutationPolicy({
      actor: SUPER_ADMIN_ACTOR,
      targetUserId: TARGET_USER_ID,
      operation: "deactivate",
      targetCurrentlyActiveSuperAdmin: true,
      activeSuperAdminCount: 1,
    });
    assert.deepEqual(deactivateLast, {
      ok: false,
      code: ADMIN_ROLE_ERROR_CODES.LAST_SUPER_ADMIN_PROTECTED,
    });

    // Allowed when at least 2 active super_admins exist
    const demoteSafe = evaluateAdminRoleMutationPolicy({
      actor: SUPER_ADMIN_ACTOR,
      targetUserId: TARGET_USER_ID,
      operation: "update",
      nextRole: "admin",
      targetCurrentlyActiveSuperAdmin: true,
      activeSuperAdminCount: 2,
    });
    assert.equal(demoteSafe.ok, true);
  });

  it("permits promoting an existing user and normalizes support_admin operational permissions strictly", () => {
    const promoteSupport = evaluateAdminRoleMutationPolicy({
      actor: SUPER_ADMIN_ACTOR,
      targetUserId: TARGET_USER_ID,
      operation: "assign",
      nextRole: "support_admin",
      nextPermissions: [
        ADMIN_PERMISSIONS.PROVIDERS_VERIFY,
        ADMIN_PERMISSIONS.USERS_READ,
        ADMIN_PERMISSIONS.USERS_READ,
      ],
    });
    assert.deepEqual(promoteSupport, {
      ok: true,
      normalizedPermissions: ["providers:verify", "users:read"],
    });

    const promoteAdmin = evaluateAdminRoleMutationPolicy({
      actor: SUPER_ADMIN_ACTOR,
      targetUserId: TARGET_USER_ID,
      operation: "assign",
      nextRole: "admin",
    });
    assert.deepEqual(promoteAdmin, {
      ok: true,
      normalizedPermissions: ["all"],
    });

    const promoteSuper = evaluateAdminRoleMutationPolicy({
      actor: SUPER_ADMIN_ACTOR,
      targetUserId: TARGET_USER_ID,
      operation: "assign",
      nextRole: "super_admin",
    });
    assert.deepEqual(promoteSuper, {
      ok: true,
      normalizedPermissions: ["*"],
    });

    // Rejects escalation attempts on support_admin
    for (const forbiddenToken of ["roles:manage", "*", "all"]) {
      assert.deepEqual(
        normalizePermissionsForRole("support_admin", [
          ADMIN_PERMISSIONS.USERS_READ,
          forbiddenToken,
        ]),
        { ok: false, code: ADMIN_ROLE_ERROR_CODES.ESCALATION_FORBIDDEN },
      );
    }

    // Rejects empty permissions or unknown permissions on support_admin
    assert.deepEqual(normalizePermissionsForRole("support_admin", []), {
      ok: false,
      code: ADMIN_ROLE_ERROR_CODES.PERMISSIONS_REQUIRED,
    });
    assert.deepEqual(
      normalizePermissionsForRole("support_admin", ["fake:permission"]),
      {
        ok: false,
        code: ADMIN_ROLE_ERROR_CODES.VALIDATION_ERROR,
      },
    );

    assert.equal(
      (SUPPORT_ADMIN_OPERATIONAL_PERMISSIONS as readonly string[]).includes(
        ADMIN_PERMISSIONS.ROLES_MANAGE,
      ),
      false,
    );
  });

  it("maps SQL RPC errors deterministically and parses role directory & promotable candidate payloads", () => {
    assert.equal(
      parseAdminRoleRpcError("SELF_ROLE_MODIFICATION_FORBIDDEN: blocked"),
      ADMIN_ROLE_ERROR_CODES.SELF_ROLE_MODIFICATION_FORBIDDEN,
    );
    assert.equal(
      parseAdminRoleRpcError("LAST_SUPER_ADMIN_PROTECTED: cannot deactivate"),
      ADMIN_ROLE_ERROR_CODES.LAST_SUPER_ADMIN_PROTECTED,
    );
    assert.equal(
      parseAdminRoleRpcError("ESCALATION_FORBIDDEN: roles:manage"),
      ADMIN_ROLE_ERROR_CODES.ESCALATION_FORBIDDEN,
    );
    assert.equal(
      parseAdminRoleRpcError("USER_NOT_FOUND: missing auth user"),
      ADMIN_ROLE_ERROR_CODES.USER_NOT_FOUND,
    );
    assert.equal(
      parseAdminRoleRpcError("TARGET_ACCOUNT_INACTIVE: suspended"),
      ADMIN_ROLE_ERROR_CODES.TARGET_ACCOUNT_INACTIVE,
    );
    assert.equal(
      parseAdminRoleRpcError("ALREADY_ASSIGNED: active role exists"),
      ADMIN_ROLE_ERROR_CODES.ALREADY_ASSIGNED,
    );

    const parsedDir = parseAdminRolesDirectoryPayload({
      items: [
        {
          id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          user_id: TARGET_USER_ID,
          full_name: "Support Operator",
          email: "support@dalilak.test",
          account_status: "active",
          profile_is_active: true,
          role: "support_admin",
          permissions: ["users:read", "providers:verify"],
          is_active: true,
          is_super_admin: false,
          is_legacy_profile_admin: false,
          notes: "Verification reviewer",
          assigned_by: SUPER_ADMIN_ACTOR.userId,
          assigned_by_name: "Root Admin",
          created_at: "2026-11-15T10:00:00Z",
          updated_at: "2026-11-20T12:00:00Z",
        },
      ],
      summary: {
        total_count: 1,
        active_count: 1,
        inactive_count: 0,
        super_admin_count: 0,
        admin_count: 0,
        support_admin_count: 1,
        active_super_admin_count: 1,
      },
    });
    assert.ok(parsedDir);
    assert.equal(parsedDir.items.length, 1);
    assert.equal(parsedDir.items[0]?.role, "support_admin");
    assert.equal(parsedDir.summary.activeSuperAdminCount, 1);

    const candidates = parsePromotableUsersPayload({
      items: [
        {
          user_id: TARGET_USER_ID,
          full_name: "Existing Customer",
          email: "existing@dalilak.test",
          account_status: "active",
          profile_is_active: true,
          profile_role: "user",
          existing_admin_role: null,
          existing_admin_active: null,
          is_currently_active_admin: false,
          created_at: "2026-11-10T08:00:00Z",
        },
      ],
    });
    assert.equal(candidates.length, 1);
    assert.equal(candidates[0]?.isCurrentlyActiveAdmin, false);
  });
});

describe("WP-09 — 8, 9 & 10. Users directory filters, sorting, page size, and safe UTF-8 CSV export", () => {
  it("validates accountType, verificationStatus, adminRole, sortBy, and pageSize (20/50)", () => {
    const parsed = adminUserListFilterSchema.parse({
      search: "Ahmed",
      status: "active",
      accountType: "providers",
      verificationStatus: "pending",
      adminRole: "support_admin",
      sortBy: "last_sign_in_desc",
      page: 2,
      pageSize: 50,
    });
    assert.equal(parsed.accountType, "providers");
    assert.equal(parsed.verificationStatus, "pending");
    assert.equal(parsed.adminRole, "support_admin");
    assert.equal(parsed.sortBy, "last_sign_in_desc");
    assert.equal(parsed.pageSize, 50);

    assert.equal(normalizeAdminUsersPageSize(50), 50);
    assert.equal(normalizeAdminUsersPageSize("50"), 50);
    assert.equal(normalizeAdminUsersPageSize(20), 20);
    assert.equal(normalizeAdminUsersPageSize("999"), 20);
    assert.equal(normalizeAdminUsersPageSize(undefined), 20);

    assert.equal(
      adminUserListFilterSchema.safeParse({ sortBy: "sql_injection" }).success,
      false,
    );
    assert.equal(
      adminUserListFilterSchema.safeParse({ accountType: "bots" }).success,
      false,
    );
  });

  it("parses adminRole and lastSignInAt from upgraded admin_list_users payload", () => {
    const list = parseAdminUserListRpcPayload(
      {
        items: [
          {
            id: TARGET_USER_ID,
            full_name: "أحمد علي",
            email: "ahmed@dalilak.test",
            role: "admin",
            admin_role: "support_admin",
            is_legacy_profile_admin: false,
            account_status: "active",
            is_active: true,
            preferred_locale: "ar",
            last_sign_in_at: "2026-12-01T14:30:00Z",
            created_at: "2026-11-01T10:00:00Z",
            updated_at: "2026-11-01T10:00:00Z",
            has_provider_profile: false,
            provider_summary: null,
          },
        ],
        total_count: 1,
        active_count: 1,
        suspended_count: 0,
        providers_count: 0,
      },
      1,
      50,
    );
    assert.ok(list);
    assert.equal(list.pageSize, 50);
    assert.equal(list.items[0]?.adminRole, "support_admin");
    assert.equal(list.items[0]?.lastSignInAt, "2026-12-01T14:30:00Z");
  });

  it("generates UTF-8 BOM CSV with Arabic text, formula-injection escaping, and ZERO sensitive secrets", () => {
    assert.equal(escapeCsvCell("=CMD|' /C calc'!A0"), "'=CMD|' /C calc'!A0");
    assert.equal(escapeCsvCell("+123456"), "'+123456");
    assert.equal(escapeCsvCell('أحمد, "المهندس"'), '"أحمد, ""المهندس"""');

    const sampleRows: AdminManagedUserListItem[] = [
      {
        id: TARGET_USER_ID,
        fullName: "أحمد المنصور",
        email: "ahmed@dalilak.test",
        contactEmail: "private-contact@secret.test",
        phone: "+967777123456",
        avatarUrl: null,
        role: "user",
        adminRole: null,
        accountStatus: "active",
        isActive: true,
        city: "صنعاء",
        area: "حدة",
        preferredLocale: "ar",
        lastSignInAt: "2026-12-01T12:00:00Z",
        createdAt: "2026-11-01T10:00:00Z",
        updatedAt: "2026-11-01T10:00:00Z",
        suspendedAt: null,
        suspensionReason: "CONFIDENTIAL_INTERNAL_REASON",
        hasProviderProfile: true,
        providerSummary: {
          id: "55555555-5555-4555-8555-555555555555",
          slug: "ahmed-mansour",
          displayName: "مكتب أحمد الهندسي",
          verificationStatus: "verified",
          isPublished: true,
        },
      },
    ];

    const csv = serializeAdminUsersToCsv(sampleRows, {
      headers: {
        userId: "معرف المستخدم",
        fullName: "الاسم الكامل",
        email: "البريد الإلكتروني",
        accountType: "نوع الحساب",
        platformRole: "دور المنصة",
        adminRole: "الرتبة الإدارية",
        accountStatus: "حالة الحساب",
        providerVerification: "حالة توثيق مقدم الخدمة",
        city: "المدينة",
        joinedAt: "تاريخ الانضمام",
        lastSignInAt: "آخر تسجيل دخول",
      },
      values: {
        customer: "عميل",
        provider: "مقدم خدمة",
        none: "—",
        roles: { user: "مستخدم", moderator: "مشرف", admin: "مدير نظام" },
        adminRoles: {
          super_admin: "مشرف عام",
          admin: "مشرف عمليات",
          support_admin: "مشرف دعم",
        },
        statuses: { active: "نشط", suspended: "موقوف" },
        verifications: {
          pending: "قيد المراجعة",
          verified: "موثق",
          unverified: "غير موثق",
          rejected: "مرفوض",
        },
      },
    });

    assert.ok(csv.startsWith(CSV_UTF8_BOM), "CSV must start with UTF-8 BOM");
    assert.ok(csv.includes("أحمد المنصور"), "CSV must preserve Arabic UTF-8");
    assert.ok(csv.includes("موثق"), "CSV must include localized verification");
    assert.equal(
      csv.includes("+967777123456"),
      false,
      "CSV must not expose unnecessary personal phone numbers",
    );
    assert.equal(
      csv.includes("CONFIDENTIAL_INTERNAL_REASON"),
      false,
      "CSV must not leak internal moderation notes",
    );
  });
});

describe("WP-09 — 11, 12, 13 & 14. User details, qualifications, real activity, mandatory suspension reason & audit pagination", () => {
  it("maps provider qualifications, recent requests, and recent reviews without raw storage paths", () => {
    const quals = mapRawProviderQualifications([
      {
        id: "q-1",
        title: "بكالوريوس هندسة كهربائية",
        institution_name: "جامعة صنعاء",
        credential_type: "degree",
        issue_year: 2020,
        verification_status: "verified",
        verified_at: "2026-11-20T09:00:00Z",
        rejection_reason: null,
        has_supporting_document: true,
        created_at: "2026-11-18T09:00:00Z",
      },
    ]);
    assert.equal(quals.length, 1);
    assert.equal(quals[0]?.title, "بكالوريوس هندسة كهربائية");
    assert.equal(quals[0]?.verificationStatus, "verified");
    assert.equal(quals[0]?.hasSupportingDocument, true);

    const requests = mapRawRecentRequests([
      {
        id: "req-1",
        status: "in_progress",
        role_in_request: "provider",
        service_id: "svc-1",
        service_title_ar: "صيانة كهرباء منزلية",
        service_title_en: "Home Electrical Maintenance",
        counterpart_name: "سالم محمد",
        agreed_amount: 15000,
        agreed_currency: "YER",
        created_at: "2026-11-29T12:00:00Z",
      },
    ]);
    assert.equal(requests.length, 1);
    assert.equal(requests[0]?.roleInRequest, "provider");
    assert.equal(requests[0]?.agreedAmount, 15000);

    const reviews = mapRawRecentReviews([
      {
        id: "rev-1",
        rating: 5,
        comment: "خدمة ممتازة وسريعة",
        is_visible: true,
        role_in_review: "recipient",
        service_request_id: "req-1",
        counterpart_name: "سالم محمد",
        created_at: "2026-11-30T15:00:00Z",
      },
    ]);
    assert.equal(reviews.length, 1);
    assert.equal(reviews[0]?.rating, 5);
    assert.equal(reviews[0]?.roleInReview, "recipient");

    // Admin assignment + bounded audit pagination meta
    const assignment = mapRawAdminAssignment({
      role: "support_admin",
      permissions: ["users:read"],
      is_active: true,
      is_super_admin: false,
      is_legacy_profile_admin: false,
      notes: "Ops support",
      assigned_by: SUPER_ADMIN_ACTOR.userId,
      assigned_by_name: "Super Admin",
      created_at: "2026-11-01T00:00:00Z",
      updated_at: "2026-11-02T00:00:00Z",
    });
    assert.ok(assignment);
    assert.equal(assignment.role, "support_admin");

    const bounded = normalizeAuditPagination({ limit: 10, offset: 10 });
    assert.deepEqual(bounded, { limit: 10, offset: 10 });
    const meta = mapRawAuditLogsMeta(
      { total_count: 24, limit: 10, offset: 10, has_more: true },
      10,
      10,
      10,
    );
    assert.equal(meta.hasMore, true);
    assert.equal(meta.totalCount, 24);
  });

  it("enforces mandatory suspension reason (>= 10 chars) while keeping reactivation reason optional", () => {
    const schema = createUpdateUserStatusSchema();

    // Missing suspension reason -> REJECTED
    const missingReason = schema.safeParse({
      targetUserId: TARGET_USER_ID,
      newStatus: "suspended",
    });
    assert.equal(missingReason.success, false);

    // Too-short suspension reason (< 10 chars) -> REJECTED
    const shortReason = schema.safeParse({
      targetUserId: TARGET_USER_ID,
      newStatus: "suspended",
      reason: "   spam   ",
    });
    assert.equal(shortReason.success, false);

    // Valid suspension reason (>= 10 chars) -> ACCEPTED
    const validSuspend = schema.safeParse({
      targetUserId: TARGET_USER_ID,
      newStatus: "suspended",
      reason: "Repeated policy violation confirmed by support review.",
    });
    assert.equal(validSuspend.success, true);
    assert.equal(MIN_SUSPENSION_REASON_LENGTH, 10);

    // Reactivation with empty reason -> ACCEPTED (optional)
    const validReactivate = schema.safeParse({
      targetUserId: TARGET_USER_ID,
      newStatus: "active",
    });
    assert.equal(validReactivate.success, true);
  });
});

describe("WP-09 — 7. SQL Migration 045 & UI/Backend Integration Invariants", () => {
  const migration045 = readProjectFile(
    "supabase/migrations/20261201000045_admin_roles_and_users_upgrade.sql",
  );
  const userActionsSrc = readProjectFile(
    "src/features/admin/users/actions/user-management-actions.ts",
  );
  const userDetailsSrc = readProjectFile(
    "src/features/admin/users/components/user-details.tsx",
  );
  const userStatusControlSrc = readProjectFile(
    "src/features/admin/users/components/user-status-control.tsx",
  );

  it("defines all super_admin-only role RPCs, audit logging, legacy fallback closure, and mandatory suspension reason in SQL 045", () => {
    for (const rpcName of [
      "public.admin_list_admin_roles",
      "public.admin_search_promotable_users",
      "public.admin_assign_admin_role",
      "public.admin_update_admin_role",
      "public.admin_set_admin_role_status",
      "public.admin_list_users",
      "public.admin_get_user_detail",
      "public.admin_set_user_account_status",
    ]) {
      assert.ok(
        migration045.includes(`CREATE OR REPLACE FUNCTION ${rpcName}`),
        `Migration 045 must define ${rpcName}`,
      );
    }

    // Anti-escalation & last super_admin guards in SQL
    assert.ok(migration045.includes("SELF_ROLE_MODIFICATION_FORBIDDEN"));
    assert.ok(migration045.includes("ESCALATION_FORBIDDEN"));
    assert.ok(migration045.includes("LAST_SUPER_ADMIN_PROTECTED"));
    assert.ok(migration045.includes("INNER JOIN auth.users au ON au.id = p.id"));
    assert.ok(
      migration045.includes("UPDATE public.profiles\n      SET role = 'user'"),
      "deactivating an admin role must close legacy profiles.role = 'admin' fallback",
    );

    // Unified immutable audit logging for every role change
    assert.ok(migration045.includes("'admin_role'"));
    assert.ok(migration045.includes("'assign_admin_role'"));
    assert.ok(migration045.includes("'update_admin_role'"));
    assert.ok(migration045.includes("'deactivate_admin_role'"));
    assert.ok(migration045.includes("'reactivate_admin_role'"));

    // Mandatory suspension reason in SQL RPC
    assert.ok(
      migration045.includes("REASON_REQUIRED: suspension reason of at least 10 characters is required."),
    );

    // Upgraded admin_list_users drops old 5-arg signature cleanly before recreating
    assert.ok(
      migration045.includes(
        "DROP FUNCTION IF EXISTS public.admin_list_users(text, text, text, integer, integer);",
      ),
    );
    assert.ok(migration045.includes("p_account_type"));
    assert.ok(migration045.includes("p_verification_status"));
    assert.ok(migration045.includes("p_admin_role"));
    assert.ok(migration045.includes("p_sort_by"));

    // Upgraded admin_get_user_detail returns qualifications + recent requests + recent reviews without exposing raw storage path
    assert.ok(migration045.includes("'provider_qualifications'"));
    assert.ok(migration045.includes("'recent_requests'"));
    assert.ok(migration045.includes("'recent_reviews'"));
    assert.equal(
      migration045.includes("'document_storage_path'"),
      false,
      "admin_get_user_detail must never serialize raw document_storage_path",
    );
  });

  it("wires CSV export, Load More audit pagination, real activity lists, and mandatory reason UI", () => {
    assert.match(userActionsSrc, /export async function exportAdminUsersCsvAction/);
    assert.match(userActionsSrc, /export async function loadMoreUserAuditLogsAction/);
    assert.match(userActionsSrc, /reason_required/);

    assert.match(userDetailsSrc, /loadMoreUserAuditLogsAction/);
    assert.match(userDetailsSrc, /\/admin\/roles\?highlight=/);
    assert.match(userDetailsSrc, /\/admin\/providers\/\$\{provider\.id\}/);
    assert.match(userDetailsSrc, /\/admin\/requests\/\$\{req\.id\}/);
    assert.match(userDetailsSrc, /audit\.loadMoreButton/);

    assert.match(userStatusControlSrc, /MIN_SUSPENSION_REASON_LENGTH/);
    assert.match(userStatusControlSrc, /!isSuspensionReasonValid/);
    assert.match(userStatusControlSrc, /reactivateTemplates/);
  });
});
