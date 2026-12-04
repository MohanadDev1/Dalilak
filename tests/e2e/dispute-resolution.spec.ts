import { expect, test } from "@playwright/test";

test.describe("WP05 — Dispute Resolution & Safety Reports Route Security (Read-Only)", () => {
  test("Admin disputes console redirects unauthenticated visitors and leaks zero case data", async ({
    page,
  }) => {
    await page.goto("/ar/admin/disputes");
    await expect(page).toHaveURL(/\/ar\/login/);
    await expect(page.locator("[data-admin-disputes-console='true']")).toHaveCount(0);
  });

  test("Admin dispute detail route blocks anonymous access with zero evidence disclosure", async ({
    page,
  }) => {
    await page.goto("/ar/admin/disputes/11111111-1111-4111-8111-111111111111");
    await expect(page).toHaveURL(/\/ar\/login/);
    await expect(page.locator("[data-admin-dispute-detail='true']")).toHaveCount(0);
  });

  test("English admin disputes route is equally protected for anonymous visitors", async ({
    page,
  }) => {
    await page.goto("/en/admin/disputes");
    await expect(page).toHaveURL(/\/en\/login/);
    await expect(page.locator("[data-admin-disputes-console='true']")).toHaveCount(0);
  });
});
