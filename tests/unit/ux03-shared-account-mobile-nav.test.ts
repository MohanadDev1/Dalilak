import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { createChangePasswordSchema } from "@/features/authentication/schemas";
import { calculateProfileCompletion as calculateDashboardProfileCompletion } from "@/features/customer-dashboard/lib/dashboard-data";
import { calculateProfileCompletion as calculateCanonicalProfileCompletion } from "@/features/users/utils";

const ROOT = process.cwd();

function readProjectFile(relativePath: string): string {
  return fs.readFileSync(path.join(ROOT, relativePath), "utf8");
}

function collectLeafKeys(obj: Record<string, unknown>, prefix = ""): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      keys.push(...collectLeafKeys(v as Record<string, unknown>, full));
    } else {
      keys.push(full);
    }
  }
  return keys.sort();
}

describe("UX03 — Secure Authenticated Password Change Validation", () => {
  const schema = createChangePasswordSchema();

  it("rejects missing current password, weak password, mismatch, and reusing current password", () => {
    assert.equal(
      schema.safeParse({
        currentPassword: "",
        newPassword: "NewPassword123",
        confirmPassword: "NewPassword123",
      }).success,
      false,
    );

    assert.equal(
      schema.safeParse({
        currentPassword: "OldPassword123",
        newPassword: "weak",
        confirmPassword: "weak",
      }).success,
      false,
    );

    assert.equal(
      schema.safeParse({
        currentPassword: "OldPassword123",
        newPassword: "NewPassword123",
        confirmPassword: "DifferentPassword123",
      }).success,
      false,
    );

    const samePasswordRes = schema.safeParse({
      currentPassword: "SamePassword123",
      newPassword: "SamePassword123",
      confirmPassword: "SamePassword123",
    });
    assert.equal(samePasswordRes.success, false);
  });

  it("accepts a valid password change payload and verifies server reauthentication wiring", () => {
    assert.equal(
      schema.safeParse({
        currentPassword: "OldPassword123",
        newPassword: "NewPassword456",
        confirmPassword: "NewPassword456",
      }).success,
      true,
    );

    const authActions = readProjectFile("src/features/authentication/actions.ts");
    assert.ok(authActions.includes("export async function changePasswordAction"));
    assert.ok(authActions.includes('enforceAuthIpRateLimit("change_password"'));
    assert.ok(authActions.includes("createSupabasePublicClient()"));
    assert.ok(authActions.includes("verifierClient.auth.signInWithPassword"));
    assert.ok(authActions.includes("supabase.auth.updateUser"));
  });
});

describe("UX03 — Unified Customer Profile Completion", () => {
  it("produces identical percentage, completedCount, and totalCount across /profile and /customer/dashboard", () => {
    const samples = [
      {
        fullName: "Test User",
        avatarUrl: null,
        bio: null,
        city: null,
        area: null,
        phone: null,
        contactEmail: null,
      },
      {
        fullName: "Test User",
        avatarUrl: "https://example.com/avatar.png",
        bio: "Short bio",
        city: "Sanaa",
        area: "Hadda",
        phone: null,
        contactEmail: "contact@example.com",
      },
      {
        fullName: "Test User",
        avatarUrl: "https://example.com/avatar.png",
        bio: "Short bio",
        city: "Sanaa",
        area: null,
        phone: "+967770000000",
        contactEmail: null,
      },
    ];

    for (const s of samples) {
      const canonical = calculateCanonicalProfileCompletion(s);
      const dashboard = calculateDashboardProfileCompletion({
        full_name: s.fullName,
        avatar_url: s.avatarUrl,
        bio: s.bio,
        city: s.city,
        area: s.area,
        phone: s.phone,
        contact_email: s.contactEmail,
      });

      assert.equal(dashboard.totalCount, 5);
      assert.equal(dashboard.totalCount, canonical.totalCount);
      assert.equal(dashboard.completedCount, canonical.completedCount);
      assert.equal(dashboard.percentage, canonical.percentage);
      assert.equal(dashboard.isComplete, canonical.state === "complete");
    }
  });
});

describe("UX03 — Account Settings Organization, Mobile Bottom Nav, Trust Center & Dashboard Error States", () => {
  it("organizes /profile/edit into all 6 account settings sections with accessible jump links", () => {
    const editForm = readProjectFile(
      "src/features/users/components/profile-edit-form.tsx",
    );
    const changePasswordCard = readProjectFile(
      "src/features/users/components/change-password-card.tsx",
    );

    assert.ok(editForm.includes('data-account-settings-nav="true"'));
    for (const id of [
      'id="personal-info"',
      'id="contact-info"',
      'id="privacy"',
      'id="language"',
      'id="trust-center"',
    ]) {
      assert.ok(editForm.includes(id), `Missing settings section ${id}`);
    }
    assert.ok(editForm.includes("<ChangePasswordCard"));
    assert.ok(changePasswordCard.includes('id="security"'));
  });

  it("mounts role-aware mobile bottom navigation and avoids AI widget overlap", () => {
    const bottomNav = readProjectFile(
      "src/components/navigation/mobile-bottom-nav.tsx",
    );
    const customerLayout = readProjectFile(
      "src/components/layouts/customer-layout.tsx",
    );
    const providerLayout = readProjectFile(
      "src/components/layouts/provider-layout.tsx",
    );
    const aiWidget = readProjectFile(
      "src/features/ai/customer/components/floating-ai-chatbot-widget.tsx",
    );

    assert.ok(bottomNav.includes("ROUTES.home"));
    assert.ok(bottomNav.includes("ROUTES.services"));
    assert.ok(bottomNav.includes("ROUTES.customer.requests"));
    assert.ok(bottomNav.includes("ROUTES.customer.favorites"));
    assert.ok(bottomNav.includes("ROUTES.provider.dashboard"));
    assert.ok(bottomNav.includes("ROUTES.provider.requests"));
    assert.ok(bottomNav.includes("ROUTES.provider.serviceNew"));
    assert.ok(bottomNav.includes("ROUTES.provider.services"));

    assert.ok(customerLayout.includes('<MobileBottomNav role="customer" />'));
    assert.ok(customerLayout.includes("pb-20 md:pb-0"));
    assert.ok(customerLayout.includes("overflow-x-clip"));

    assert.ok(providerLayout.includes('<MobileBottomNav role="provider" />'));
    assert.ok(providerLayout.includes("pb-20 md:pb-0"));
    assert.ok(providerLayout.includes("overflow-x-clip"));

    assert.ok(aiWidget.includes("bottom-20 md:bottom-6"));
  });

  it("adds Trust & Safety Center link to MobileNavigationDrawer and UserMenu and fixes page Container", () => {
    const drawer = readProjectFile(
      "src/components/navigation/mobile-navigation-drawer.tsx",
    );
    const userMenu = readProjectFile("src/components/navigation/user-menu.tsx");
    const trustPage = readProjectFile(
      "src/app/[locale]/customer/trust-center/page.tsx",
    );

    assert.ok(drawer.includes("ROUTES.customer.trustCenter"));
    assert.ok(userMenu.includes("ROUTES.customer.trustCenter"));
    assert.ok(trustPage.includes('<Container as="div" className="py-6 sm:py-10">'));
  });

  it("eliminates silent dashboard loading failures with explicit error + retry states", () => {
    const customerDashPage = readProjectFile(
      "src/app/[locale]/customer/dashboard/page.tsx",
    );
    const customerDash = readProjectFile(
      "src/features/customer-dashboard/components/customer-dashboard.tsx",
    );
    const providerDashPage = readProjectFile(
      "src/app/[locale]/provider/dashboard/page.tsx",
    );
    const providerDash = readProjectFile(
      "src/features/provider-dashboard/components/provider-dashboard.tsx",
    );

    assert.ok(customerDashPage.includes("initialError={initialError}"));
    assert.ok(customerDash.includes('data-dashboard-load-error="true"'));
    assert.ok(providerDashPage.includes("initialError={initialError}"));
    assert.ok(providerDash.includes('data-dashboard-load-error="true"'));
  });

  it("removes personal example data, distinguishes order waiting vs dispute review, and keeps AR/EN parity", () => {
    const arRaw = readProjectFile("messages/ar.json");
    const enRaw = readProjectFile("messages/en.json");
    assert.equal(arRaw.includes("مهند هاني"), false);
    assert.equal(enRaw.includes("مهند هاني"), false);
    assert.equal(arRaw.includes("mohaned@example.com"), false);
    assert.equal(enRaw.includes("mohaned@example.com"), false);

    const ar = JSON.parse(arRaw);
    const en = JSON.parse(enRaw);

    assert.notEqual(
      ar.Requests.statusPending,
      ar.Requests.dispute.statuses.under_review,
    );
    assert.notEqual(
      ar.Requests.statusPending,
      ar.Requests.dispute.statusBadgeOpen,
    );
    assert.notEqual(
      en.Requests.statusPending,
      en.Requests.dispute.statuses.under_review,
    );
    assert.notEqual(
      en.Requests.statusPending,
      en.Requests.dispute.statusBadgeOpen,
    );

    assert.deepEqual(
      collectLeafKeys(ar.Authentication.changePassword),
      collectLeafKeys(en.Authentication.changePassword),
    );
    assert.deepEqual(
      collectLeafKeys(ar.UserProfile.sections),
      collectLeafKeys(en.UserProfile.sections),
    );
    assert.deepEqual(
      collectLeafKeys(ar.Navigation.mobileBottom),
      collectLeafKeys(en.Navigation.mobileBottom),
    );
    assert.deepEqual(
      collectLeafKeys(ar.CustomerDashboard),
      collectLeafKeys(en.CustomerDashboard),
    );
    assert.deepEqual(
      collectLeafKeys(ar.ProviderDashboard),
      collectLeafKeys(en.ProviderDashboard),
    );
  });
});
