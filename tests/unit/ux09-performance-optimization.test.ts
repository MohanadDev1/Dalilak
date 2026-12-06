import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const REPO_ROOT = process.cwd();

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), "utf8");
}

describe("UX09 — Performance & Navigation Optimization Invariants", () => {
  it("optimizes middleware guest cookie fast-path and parallel admin_roles lookup while preserving fail-closed auth", () => {
    const mw = readProjectFile("src/lib/supabase/middleware.ts");
    const proxy = readProjectFile("src/proxy.ts");

    assert.match(mw, /hasSupabaseSessionCookie/);
    assert.match(mw, /shouldPrefetchAdminRoles/);
    assert.match(mw, /Promise\.all\(\[/);
    assert.match(mw, /error",\s*"account_deactivated"/);
    assert.match(proxy, /sessionContext\.adminRoles/);
  });

  it("reduces duplicate database queries and sequential waterfalls without cross-account private caching", () => {
    const reqActions = readProjectFile(
      "src/features/requests/actions/request-actions.ts",
    );
    const notifActions = readProjectFile(
      "src/features/notifications/actions/notification-actions.ts",
    );
    const custDash = readProjectFile(
      "src/features/customer-dashboard/actions/dashboard-actions.ts",
    );
    const provDash = readProjectFile(
      "src/features/provider-dashboard/actions/dashboard-actions.ts",
    );
    const readinessServer = readProjectFile(
      "src/features/providers/server/readiness-server.ts",
    );
    const providerQueries = readProjectFile("src/features/providers/queries.ts");

    // 1. Bounded single-roundtrip status scan with exact PostgreSQL fallback
    assert.match(reqActions, /FAST_STATUS_COUNT_SCAN_CAP/);
    assert.match(reqActions, /\.select\("status",\s*\{\s*count:\s*"exact"\s*\}\)/);
    assert.match(reqActions, /getAuthenticatedAccountContext/);

    // 2. Strictly per-request React.cache() on notifications (never unstable_cache on private user rows)
    assert.match(notifActions, /getPerRequestUnreadCount\s*=\s*cache\(/);
    assert.equal(
      notifActions.includes("unstable_cache"),
      false,
      "Private notifications must never use cross-request unstable_cache",
    );

    // 3. Dashboards & workspace reuse per-request account context & preloaded collections
    assert.match(custDash, /getAuthenticatedAccountContext/);
    assert.match(provDash, /getAuthenticatedAccountContext/);
    assert.equal(custDash.includes("unstable_cache"), false);
    assert.equal(provDash.includes("unstable_cache"), false);
    assert.equal(readinessServer.includes("unstable_cache"), false);
    assert.match(readinessServer, /getActiveCategoriesWithSubcategories/);
    assert.match(providerQueries, /services:\s*rawServiceRows/);
  });

  it("code-splits FloatingAiChatbotWidget, SafetyReportDialog, ProviderProfileForm tabs, and trims motion/react from shells", () => {
    const launcher = readProjectFile(
      "src/features/ai/customer/components/floating-ai-chatbot-launcher.tsx",
    );
    const safetyDialog = readProjectFile(
      "src/features/safety-reports/components/safety-report-dialog.tsx",
    );
    const profileExp = readProjectFile(
      "src/features/providers/components/provider-profile-experience.tsx",
    );
    const profileForm = readProjectFile(
      "src/features/providers/components/provider-profile-form.tsx",
    );
    const dashSidebar = readProjectFile(
      "src/components/layouts/dashboard-sidebar.tsx",
    );
    const adminSidebar = readProjectFile(
      "src/features/admin/components/admin-sidebar.tsx",
    );
    const mobileDrawer = readProjectFile(
      "src/components/navigation/mobile-navigation-drawer.tsx",
    );
    const motionPrimitives = readProjectFile(
      "src/components/shared/motion-primitives.tsx",
    );

    assert.match(launcher, /dynamic\(loadFloatingAiChatbotWidget/);
    assert.match(safetyDialog, /dynamic\(loadSafetyReportModal/);
    assert.match(profileExp, /LazyProviderOnboardingJourney/);
    assert.match(profileExp, /LazyProviderProfileForm/);
    assert.match(profileForm, /import\("@\/features\/ai\/provider\/components\/profile-improve-assistant"\)/);

    assert.equal(dashSidebar.includes("motion/react"), false);
    assert.equal(adminSidebar.includes("motion/react"), false);
    assert.equal(mobileDrawer.includes("motion-primitives"), false);
    assert.match(motionPrimitives, /motion\/react-m/);
    assert.match(motionPrimitives, /LazyMotion/);
  });

  it("provides route loading boundaries and selective prefetching while preserving all homepage sections", () => {
    const requiredLoadingBoundaries = [
      "src/app/[locale]/(public)/services/loading.tsx",
      "src/app/[locale]/(public)/categories/loading.tsx",
      "src/app/[locale]/customer/dashboard/loading.tsx",
      "src/app/[locale]/customer/requests/loading.tsx",
      "src/app/[locale]/customer/requests/[id]/loading.tsx",
      "src/app/[locale]/provider/dashboard/loading.tsx",
      "src/app/[locale]/provider/requests/loading.tsx",
      "src/app/[locale]/provider/requests/[id]/loading.tsx",
      "src/app/[locale]/(provider)/provider/services/loading.tsx",
    ];

    for (const rel of requiredLoadingBoundaries) {
      assert.equal(
        fs.existsSync(path.join(REPO_ROOT, rel)),
        true,
        `Missing loading boundary: ${rel}`,
      );
    }

    const bottomNav = readProjectFile(
      "src/components/navigation/mobile-bottom-nav.tsx",
    );
    const serviceCard = readProjectFile(
      "src/features/services/components/service-card.tsx",
    );
    const providerCard = readProjectFile(
      "src/features/providers/components/provider-card-shared.tsx",
    );

    assert.match(bottomNav, /prefetch=\{false\}/);
    assert.match(serviceCard, /prefetch=\{false\}/);
    assert.match(providerCard, /prefetch=\{false\}/);

    // Homepage sections & scroll animations remain 100% intact
    const homePage = readProjectFile("src/app/[locale]/page.tsx");
    for (const section of [
      "HomepageScrollExperience",
      "HeroSection",
      "HomeDynamicSections",
      "HowItWorks",
      "WhyDalilakSection",
      "ProviderBenefitsSection",
      "HomeFaqSection",
      "CallToAction",
      "FloatingAiChatbotLauncher",
    ]) {
      assert.ok(
        homePage.includes(section),
        `Homepage must preserve ${section}`,
      );
    }
  });
});
