import { expect, test } from "@playwright/test";

import {
  expectRedirectedToLogin,
  loginAs,
  requireCredentials,
} from "./helpers";

test.describe("Authentication — public forms", () => {
  for (const [locale, dir] of [
    ["en", "ltr"],
    ["ar", "rtl"],
  ] as const) {
    test(`login page renders labelled fields (${locale}, ${dir})`, async ({
      page,
    }) => {
      await page.goto(`/${locale}/login`);

      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await expect(page.locator("html")).toHaveAttribute("dir", dir);

      // Password-only login form renders labelled email & password inputs directly.
      await expect(page.locator('[data-auth-tab="otp"]')).toHaveCount(0);
      await expect(page.locator("label[for='login-email']")).toBeVisible();
      await expect(page.locator("label[for='login-password']")).toBeVisible();
      await expect(page.locator("#login-email")).toHaveAttribute("type", "email");
      await expect(page.locator("#login-password")).toHaveAttribute(
        "autocomplete",
        "current-password",
      );
      await expect(page.locator('button[type="submit"]')).toBeEnabled();
    });
  }

  test("login rejects an empty submission with field-level validation", async ({
    page,
  }) => {
    await page.goto("/en/login");
    await page.locator('button[type="submit"]').click();

    await expect(page.locator("#login-email")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await expect(page).toHaveURL(/\/en\/login/);
  });

  test("login shows an error (and stays on the page) for unknown credentials", async ({
    page,
  }) => {
    await page.goto("/en/login");
    await page
      .locator("#login-email")
      .fill(`e2e-unknown-${Date.now()}@example.com`);
    await page.locator("#login-password").fill("Not-A-Real-Password-123");
    await page.locator('button[type="submit"]').click();

    await expect(page.getByRole("alert").first()).toBeVisible({
      timeout: 20_000,
    });
    await expect(page).toHaveURL(/\/en\/login/);
  });

  test("register page exposes labelled fields and validates client-side", async ({
    page,
  }) => {
    await page.goto("/en/register");

    const inputs = page.locator("form input:not([type='hidden'])");
    const count = await inputs.count();
    expect(count).toBeGreaterThanOrEqual(3);

    for (let index = 0; index < count; index += 1) {
      const input = inputs.nth(index);
      const id = await input.getAttribute("id");
      const ariaLabel = await input.getAttribute("aria-label");
      const hasLabel = id
        ? (await page.locator(`label[for="${id}"]`).count()) > 0
        : false;
      expect(
        hasLabel || Boolean(ariaLabel),
        `register input #${index} (${id ?? "no id"}) needs a label`,
      ).toBe(true);
    }

    await page.locator("form button[type='submit']").click();
    await expect(page).toHaveURL(/\/en\/register/);
    await expect(
      page.locator("form [aria-invalid='true']").first(),
    ).toBeVisible();
  });

  test("forgot-password page is reachable from login", async ({ page }) => {
    await page.goto("/en/login");
    await page.locator("a[href$='/forgot-password']").first().click();
    await expect(page).toHaveURL(/\/en\/forgot-password/);
    await expect(page.locator("input[type='email']")).toBeVisible();
  });

  test("reset-password shows expired session state for unauthenticated visitors", async ({
    page,
  }) => {
    await page.goto("/en/reset-password");
    await expect(page.locator('[data-reset-session-expired="true"]')).toBeVisible();
    await expect(page.locator("#reset-password")).toHaveCount(0);
    await expect(page.locator("a[href$='/forgot-password']").first()).toBeVisible();

    await page.goto("/ar/reset-password");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.locator('[data-reset-session-expired="true"]')).toBeVisible();
    await expect(page.locator("#reset-password")).toHaveCount(0);
  });
});

test.describe("Authentication — route protection (guest)", () => {
  const protectedPaths = [
    "/account",
    "/profile",
    "/profile/edit",
    "/customer/dashboard",
    "/customer/requests",
    "/customer/requests/new",
    "/provider/dashboard",
    "/provider/requests",
    "/provider/portfolio",
    "/provider/services",
    "/workspace",
    "/workspace/profile",
  ];

  for (const protectedPath of protectedPaths) {
    test(`guest is redirected to login from /en${protectedPath}`, async ({
      page,
    }) => {
      await page.goto(`/en${protectedPath}`);
      await expectRedirectedToLogin(page, "en");
    });
  }

  test("guest redirect keeps the Arabic locale", async ({ page }) => {
    await page.goto("/ar/customer/dashboard");
    await expectRedirectedToLogin(page, "ar");
  });
});

test.describe("Authentication — signed-in session", () => {
  test("customer can sign in, reach the workspace and sign out", async ({
    page,
  }) => {
    requireCredentials("customer");

    await loginAs(page, "customer");
    await expect(page).not.toHaveURL(/\/login/);

    // Guest-only pages bounce a signed-in user away.
    await page.goto("/en/login");
    await expect(page).not.toHaveURL(/\/en\/login/);

    await page.goto("/en/account");
    const signOut = page
      .getByRole("button", { name: /sign out/i })
      .first();
    await expect(signOut).toBeVisible();
    await signOut.click();

    await page.goto("/en/customer/dashboard");
    await expectRedirectedToLogin(page, "en");
  });
});
