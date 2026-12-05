import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  CURRENT_SERVICE_POLICY_VERSION,
  CURRENT_TERMS_OF_SERVICE_VERSION,
  REGISTRATION_POLICY_LINKS,
} from "@/features/authentication/constants";
import { OFFICIAL_SUPPORT_EMAIL, ROUTES } from "@/lib/constants";
import { resolveProviderEnrollmentTarget } from "@/lib/constants/provider-cta";
import { sanitizeRedirectPath } from "@/lib/supabase/middleware";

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

describe("UX01 — Provider enrollment CTA unification", () => {
  it("routes guests to registration with validated next=/workspace/profile", () => {
    const target = resolveProviderEnrollmentTarget({
      isAuthenticated: false,
      hasProviderProfile: false,
      isProviderPublished: false,
    });
    assert.equal(target.variant, "guest_register");
    assert.equal(target.href, "/register?next=%2Fworkspace%2Fprofile");
  });

  it("routes authenticated customers without provider profile to /workspace/profile", () => {
    const target = resolveProviderEnrollmentTarget({
      isAuthenticated: true,
      hasProviderProfile: false,
      isProviderPublished: false,
    });
    assert.equal(target.variant, "activate_profile");
    assert.equal(target.href, ROUTES.provider.profile);
  });

  it("routes authenticated providers with unpublished draft profile to /workspace/profile", () => {
    const target = resolveProviderEnrollmentTarget({
      isAuthenticated: true,
      hasProviderProfile: true,
      isProviderPublished: false,
    });
    assert.equal(target.variant, "continue_setup");
    assert.equal(target.href, ROUTES.provider.profile);
  });

  it("routes published providers to /provider/dashboard", () => {
    const target = resolveProviderEnrollmentTarget({
      isAuthenticated: true,
      hasProviderProfile: true,
      isProviderPublished: true,
    });
    assert.equal(target.variant, "manage_workspace");
    assert.equal(target.href, ROUTES.provider.dashboard);
  });
});

describe("UX01 — Open redirect protection & next destination preservation", () => {
  it("preserves valid internal paths and query parameters", () => {
    assert.equal(
      sanitizeRedirectPath("/workspace/profile"),
      "/workspace/profile",
    );
    assert.equal(
      sanitizeRedirectPath("/customer/requests/new?serviceId=svc-1"),
      "/customer/requests/new?serviceId=svc-1",
    );
    assert.equal(
      sanitizeRedirectPath("/ar/workspace/profile"),
      "/workspace/profile",
    );
  });

  it("blocks external URLs, protocol-relative URLs, backslashes, control chars, and auth route loops", () => {
    assert.equal(
      sanitizeRedirectPath("https://evil.example/phish"),
      ROUTES.customer.root,
    );
    assert.equal(
      sanitizeRedirectPath("//evil.example/phish"),
      ROUTES.customer.root,
    );
    assert.equal(sanitizeRedirectPath("/\\evil.example"), ROUTES.customer.root);
    assert.equal(
      sanitizeRedirectPath("/workspace/profile\r\nSet-Cookie:x=1"),
      ROUTES.customer.root,
    );
    assert.equal(sanitizeRedirectPath("/login"), ROUTES.customer.root);
    assert.equal(sanitizeRedirectPath("/en/register"), ROUTES.customer.root);
  });

  it("forwards nextPath between RegisterForm and LoginForm", () => {
    const registerForm = readProjectFile(
      "src/features/authentication/components/register-form.tsx",
    );
    const loginForm = readProjectFile(
      "src/features/authentication/components/login-form.tsx",
    );
    assert.ok(
      registerForm.includes(
        "`${ROUTES.auth.login}?next=${encodeURIComponent(nextPath)}`",
      ),
    );
    assert.ok(
      loginForm.includes(
        "`${ROUTES.auth.register}?next=${encodeURIComponent(nextPath)}`",
      ),
    );
  });
});

describe("UX01 — Public legal/info pages, homepage preservation & registration consent", () => {
  it("preserves all 6 original homepage sections and adds the 3 complementary sections", () => {
    const homePage = readProjectFile("src/app/[locale]/page.tsx");
    for (const symbol of [
      "HeroSection",
      "FloatingShowcaseCarousel",
      "CategorySection",
      "FeaturedProviders",
      "HowItWorks",
      "CallToAction",
      "WhyDalilakSection",
      "ProviderBenefitsSection",
      "HomeFaqSection",
    ]) {
      assert.ok(homePage.includes(symbol), `Missing homepage section: ${symbol}`);
    }
  });

  it("publishes all 7 public pages with approved policies and the official support email", () => {
    const policyPages = [
      "src/app/[locale]/(public)/terms/page.tsx",
      "src/app/[locale]/(public)/privacy/page.tsx",
      "src/app/[locale]/(public)/service-policy/page.tsx",
      "src/app/[locale]/(public)/payment-cancellation-policy/page.tsx",
    ];
    for (const pagePath of policyPages) {
      const content = readProjectFile(pagePath);
      assert.equal(
        content.includes("draftNotice={{"),
        false,
        `Approved policy page ${pagePath} should not render a draftNotice banner`,
      );
      assert.ok(
        content.includes("versionBadge={"),
        `Approved policy page ${pagePath} should render versionBadge`,
      );
    }

    const infoPages = [
      "src/app/[locale]/(public)/about/page.tsx",
      "src/app/[locale]/(public)/faq/page.tsx",
      "src/app/[locale]/(public)/contact/page.tsx",
    ];
    for (const pagePath of infoPages) {
      assert.equal(fs.existsSync(path.join(ROOT, pagePath)), true);
    }

    assert.equal(OFFICIAL_SUPPORT_EMAIL, "info.dalilak.softdevs@gmail.com");

    const contactPage = readProjectFile(
      "src/app/[locale]/(public)/contact/page.tsx",
    );
    assert.ok(contactPage.includes('data-official-contact-card="true"'));
    assert.ok(contactPage.includes("OFFICIAL_SUPPORT_EMAIL"));
    assert.doesNotMatch(contactPage, /\+967\s?\d/);

    const footer = readProjectFile("src/components/layouts/public-footer.tsx");
    assert.ok(footer.includes("OFFICIAL_SUPPORT_EMAIL"));
  });

  it("connects registration consent links to approved /terms and /service-policy without changing policy versions", () => {
    assert.equal(CURRENT_TERMS_OF_SERVICE_VERSION, "2026-12-v1");
    assert.equal(CURRENT_SERVICE_POLICY_VERSION, "2026-12-v1");
    assert.equal(REGISTRATION_POLICY_LINKS.termsOfServiceHref, ROUTES.terms);
    assert.equal(
      REGISTRATION_POLICY_LINKS.servicePolicyHref,
      ROUTES.servicePolicy,
    );
    assert.equal(REGISTRATION_POLICY_LINKS.isDraftPendingApproval, false);
  });

  it("maintains full AR/EN i18n key parity and removes draft suffixes from approved footer links", () => {
    const ar = JSON.parse(readProjectFile("messages/ar.json"));
    const en = JSON.parse(readProjectFile("messages/en.json"));

    assert.equal(ar.Navigation.footer.termsLink.includes("مسودة"), false);
    assert.equal(en.Navigation.footer.termsLink.includes("Draft"), false);
    assert.equal(ar.Navigation.footer.privacyLink.includes("مسودة"), false);
    assert.equal(en.Navigation.footer.privacyLink.includes("Draft"), false);

    assert.deepEqual(
      collectLeafKeys(ar.PublicPages),
      collectLeafKeys(en.PublicPages),
    );
    assert.deepEqual(
      collectLeafKeys(ar.Home.whyDalilak),
      collectLeafKeys(en.Home.whyDalilak),
    );
    assert.deepEqual(
      collectLeafKeys(ar.Home.providerBenefits),
      collectLeafKeys(en.Home.providerBenefits),
    );
    assert.deepEqual(collectLeafKeys(ar.Home.faq), collectLeafKeys(en.Home.faq));
    assert.deepEqual(
      collectLeafKeys(ar.Navigation.footer),
      collectLeafKeys(en.Navigation.footer),
    );
    assert.deepEqual(
      collectLeafKeys(ar.Authentication.termsAcceptance),
      collectLeafKeys(en.Authentication.termsAcceptance),
    );
  });
});
