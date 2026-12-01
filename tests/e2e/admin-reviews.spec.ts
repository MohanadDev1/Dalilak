import { expect, test } from "@playwright/test";

import {
  expectRedirectedToLogin,
  loginAs,
  requireCredentials,
} from "./helpers";

test.describe("Admin Reviews — access control", () => {
  test("guest is redirected to English login from /en/admin/reviews", async ({
    page,
  }) => {
    await page.goto("/en/admin/reviews");
    await expectRedirectedToLogin(page, "en");
    await expect(page).toHaveURL(/next=(%2F|\/)admin(%2F|\/)reviews/);
  });

  test("guest is redirected to Arabic login from /ar/admin/reviews", async ({
    page,
  }) => {
    await page.goto("/ar/admin/reviews");
    await expectRedirectedToLogin(page, "ar");
  });

  test("non-admin customer is denied /en/admin/reviews", async ({ page }) => {
    requireCredentials("customer");
    await loginAs(page, "customer");

    await page.goto("/en/admin/reviews");
    await expect(page).not.toHaveURL(/\/admin/);
    await expect(page).toHaveURL(/error=admin_access_denied/);
  });
});

test.describe("Admin Reviews — administrator workflows", () => {
  test.beforeEach(async ({ page }) => {
    requireCredentials("admin");
    await loginAs(page, "admin");
  });

  test("loads English reviews console, star distribution, and URL-synced filters", async ({
    page,
  }) => {
    await page.goto("/en/admin/reviews");
    await expect(
      page.getByRole("heading", { name: /Reviews Management & Moderation/i }),
    ).toBeVisible();
    await expect(page.getByText("Star Rating Distribution")).toBeVisible();

    const searchBox = page.getByLabel(/Search reviews/i);
    await searchBox.fill("service");
    await page.getByRole("button", { name: /^Search$/i }).click();
    await expect(page).toHaveURL(/q=service/);

    const clearBtn = page.getByRole("button", { name: /Clear filters/i });
    if (await clearBtn.isVisible()) {
      await clearBtn.click();
      await expect(page).toHaveURL(/\/en\/admin\/reviews$/);
    }
  });

  test("enforces mandatory reason on hide dialog and double confirmation on delete dialog", async ({
    page,
  }) => {
    await page.goto("/en/admin/reviews");

    const hideBtn = page.getByRole("button", { name: /^Hide$/i }).first();
    if ((await hideBtn.count()) > 0 && (await hideBtn.isVisible())) {
      await hideBtn.click();
      await expect(
        page.getByText("Hide Review from Public View"),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: /Confirm Hide/i }),
      ).toBeDisabled();
      await page.getByRole("button", { name: /^Cancel$/i }).click();
    }

    const deleteBtn = page
      .getByRole("button", { name: /Permanent Delete/i })
      .first();
    if ((await deleteBtn.count()) > 0 && (await deleteBtn.isVisible())) {
      await deleteBtn.click();
      await expect(page.getByText("Permanently Delete Review")).toBeVisible();
      await expect(
        page.getByRole("button", { name: /Delete Permanently/i }),
      ).toBeDisabled();
      await page.getByRole("button", { name: /^Cancel$/i }).click();
    }
  });

  test("renders Arabic RTL reviews console cleanly on desktop and mobile", async ({
    page,
  }) => {
    await page.goto("/ar/admin/reviews");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(
      page.getByRole("heading", { name: /إدارة ومراجعة التقييمات/ }),
    ).toBeVisible();
  });
});
