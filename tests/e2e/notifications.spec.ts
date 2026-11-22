import { expect, test } from "@playwright/test";

import { loginAs, requireCredentials } from "./helpers";

test.describe("Notifications", () => {
  test("guests do not see the notification bell", async ({ page }) => {
    await page.goto("/en");
    await expect(
      page.getByRole("button", { name: "Open notifications" }),
    ).toHaveCount(0);
  });

  test("signed-in customer sees an accessible bell that opens the notification panel", async ({
    page,
  }) => {
    requireCredentials("customer");
    await loginAs(page, "customer");
    await page.goto("/en/customer/dashboard");

    const bell = page.getByRole("button", { name: "Open notifications" }).first();
    await expect(bell).toBeVisible();

    // Keyboard operable: focus + Enter opens the panel.
    await bell.focus();
    await page.keyboard.press("Enter");
    await expect(
      page
        .getByText("Notifications", { exact: true })
        .or(page.getByText("No notifications yet"))
        .first(),
    ).toBeVisible();

    await page.keyboard.press("Escape");
  });

  test("signed-in provider sees the notification bell", async ({ page }) => {
    requireCredentials("provider");
    await loginAs(page, "provider");
    await page.goto("/en/provider/dashboard");
    await expect(
      page.getByRole("button", { name: "Open notifications" }).first(),
    ).toBeVisible();
  });

  test("Arabic locale exposes a localized notification bell label", async ({
    page,
  }) => {
    requireCredentials("customer");
    await loginAs(page, "customer", "ar");
    await page.goto("/ar/customer/dashboard");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(
      page.getByRole("button", { name: "فتح الإشعارات" }).first(),
    ).toBeVisible();
  });
});
