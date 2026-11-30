import { expect, test } from "@playwright/test";

import {
  expectNoHorizontalOverflow,
  expectRedirectedToLogin,
  loginAs,
  requireCredentials,
  requireWriteAccess,
} from "./helpers";

test.describe("Provider dashboard — access control", () => {
  for (const route of [
    "/provider/dashboard",
    "/provider/requests",
    "/provider/portfolio",
    "/provider/services",
    "/provider/services/new",
    "/workspace",
    "/workspace/profile",
  ]) {
    test(`guest cannot open /en${route}`, async ({ page }) => {
      await page.goto(`/en${route}`);
      await expectRedirectedToLogin(page, "en");
    });
  }
});

test.describe("Provider dashboard — signed-in provider", () => {
  test.beforeEach(async ({ page }) => {
    requireCredentials("provider");
    await loginAs(page, "provider");
  });

  test("dashboard renders without errors and without horizontal overflow", async ({
    page,
  }) => {
    await page.goto("/en/provider/dashboard");
    await expect(page.locator("h1").first()).toBeVisible();
    await expect(page.getByText("Something went wrong")).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
  });

  test("incoming requests page loads", async ({ page }) => {
    await page.goto("/en/provider/requests");
    await expect(page.getByText("Incoming Service Requests").first()).toBeVisible();
  });

  test("portfolio management page loads", async ({ page }) => {
    await page.goto("/en/provider/portfolio");
    await expect(page.locator("h1").first()).toBeVisible();
    await expect(page.getByText("Something went wrong")).toHaveCount(0);
  });

  test("service management page loads and offers adding a service", async ({
    page,
  }) => {
    await page.goto("/en/provider/services");
    await expect(page.locator("h1").first()).toBeVisible();
    await expect(page.locator("a[href$='/provider/services/new']").first()).toBeVisible();
  });

  test("provider profile management page loads", async ({ page }) => {
    await page.goto("/en/workspace/profile");
    await expect(page.locator("h1").first()).toBeVisible();
    await expect(page.getByText("Something went wrong")).toHaveCount(0);
  });

  test("provider dashboard works on a Arabic RTL locale", async ({ page }) => {
    await page.goto("/ar/provider/dashboard");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.locator("h1").first()).toBeVisible();
  });

  test("published provider visiting /workspace is redirected to /provider/dashboard", async ({
    page,
  }) => {
    await page.goto("/en/workspace");
    await expect(page).toHaveURL(/\/en\/provider\/dashboard(\?|$)/);

    await page.goto("/ar/workspace");
    await expect(page).toHaveURL(/\/ar\/provider\/dashboard(\?|$)/);
  });
});

test.describe("Provider workspace — unpublished draft onboarding resumption", () => {
  test("unpublished draft stays in onboarding wizard after saving step 1 and reloading /workspace", async ({
    page,
  }) => {
    requireCredentials("customer");
    requireWriteAccess();

    await loginAs(page, "customer", "ar");
    await page.goto("/ar/workspace?step=basic");

    await expect(page.locator('[data-provider-onboarding="true"]')).toBeVisible();

    const displayNameInput = page.locator("#onb-display-name");
    await expect(displayNameInput).toBeVisible();
    const existingDisplayName = (await displayNameInput.inputValue()).trim();
    const draftDisplayName =
      existingDisplayName.length >= 2 ? existingDisplayName : "Dalilak Draft Provider";
    await displayNameInput.fill(draftDisplayName);

    const cityInput = page.locator("#onb-city");
    if (await cityInput.isVisible()) {
      if ((await cityInput.inputValue()).trim().length < 2) {
        await cityInput.fill("صنعاء");
      }
    }

    const areaInput = page.locator("#onb-area");
    if (await areaInput.isVisible()) {
      if ((await areaInput.inputValue()).trim().length < 2) {
        await areaInput.fill("حدة");
      }
    }

    await page.locator('[data-onboarding-next="basic"]').click();
    await expect(page.locator('[data-onboarding-panel="expertise"]')).toBeVisible();

    // Revisiting and reloading `/ar/workspace` must keep the unpublished draft
    // inside the onboarding wizard instead of redirecting to `/provider/dashboard`.
    await page.goto("/ar/workspace");
    await expect(page).toHaveURL(/\/ar\/workspace(\?|$)/);
    await expect(page.locator('[data-provider-onboarding="true"]')).toBeVisible();
    await expect(page.locator('[data-onboarding-panel="expertise"]')).toBeVisible();

    await page.reload();
    await expect(page).toHaveURL(/\/ar\/workspace(\?|$)/);
    await expect(page.locator('[data-provider-onboarding="true"]')).toBeVisible();
    await expect(page.locator('[data-onboarding-panel="expertise"]')).toBeVisible();

    // Switching back to step 1 confirms previously saved draft data is preserved.
    await page.locator('[data-onboarding-step-tab="basic"]').click();
    await expect(page.locator("#onb-display-name")).toHaveValue(draftDisplayName);

    // Same guarantee on `/en/workspace` (LTR).
    await page.goto("/en/workspace");
    await expect(page).toHaveURL(/\/en\/workspace(\?|$)/);
    await expect(page.locator('[data-provider-onboarding="true"]')).toBeVisible();
  });
});
