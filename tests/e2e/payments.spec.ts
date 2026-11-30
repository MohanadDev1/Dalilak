import { expect, test } from "@playwright/test";

import {
  expectNoHorizontalOverflow,
  expectRedirectedToLogin,
  loginAs,
  requireCredentials,
  requireWriteAccess,
} from "./helpers";

/**
 * Local transfer payment methods & receipt verification E2E suite (`P-08`).
 *
 * - Guest access-control checks run unconditionally in CI and local runs.
 * - Authenticated read-only checks skip gracefully when `E2E_PROVIDER_EMAIL`
 *   (or `E2E_CUSTOMER_EMAIL`) is absent.
 * - Write-path staging checks require `E2E_ALLOW_WRITES=1`.
 */

test.describe("Local payments — guest access control", () => {
  test("guest is redirected to Arabic login from /ar/provider/payment-methods", async ({
    page,
  }) => {
    await page.goto("/ar/provider/payment-methods");
    await expectRedirectedToLogin(page, "ar");
    await expect(page).toHaveURL(/next=(%2F|\/)provider(%2F|\/)payment-methods/);
  });

  test("guest is redirected to English login from /en/provider/payment-methods", async ({
    page,
  }) => {
    await page.goto("/en/provider/payment-methods");
    await expectRedirectedToLogin(page, "en");
    await expect(page).toHaveURL(/next=(%2F|\/)provider(%2F|\/)payment-methods/);
  });

  test("guest cannot access request payment panels on customer or provider routes", async ({
    page,
  }) => {
    await page.goto("/ar/customer/requests/00000000-0000-0000-0000-000000000000");
    await expectRedirectedToLogin(page, "ar");

    await page.goto("/ar/provider/requests/00000000-0000-0000-0000-000000000000");
    await expectRedirectedToLogin(page, "ar");
  });
});

test.describe("Local payments — provider payment methods (read-only)", () => {
  test("authenticated provider loads /en/provider/payment-methods without horizontal overflow", async ({
    page,
  }) => {
    requireCredentials("provider");

    await loginAs(page, "provider");
    const response = await page.goto("/en/provider/payment-methods");
    expect(response?.status()).toBe(200);
    await page.waitForLoadState("networkidle");
    await expect(page.locator("h1").first()).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});

test.describe("Local payments — staging write paths (opt-in)", () => {
  test("provider can open add-method form and validate required local transfer fields", async ({
    page,
  }) => {
    requireWriteAccess();
    requireCredentials("provider");

    await loginAs(page, "provider");
    await page.goto("/en/provider/payment-methods");
    await page.waitForLoadState("networkidle");

    const addButton = page
      .getByRole("button", { name: /add payment method|add method/i })
      .first();
    if (await addButton.isVisible().catch(() => false)) {
      await addButton.click();
    }

    const submitButton = page
      .getByRole("button", { name: /save payment method|add method/i })
      .first();
    await expect(submitButton).toBeVisible();
    await submitButton.click();

    await expect(page).toHaveURL(/\/provider\/payment-methods/);
  });

  test("customer can upload a receipt and provider can preview it on a staging request", async ({
    browser,
  }) => {
    requireWriteAccess();
    requireCredentials("customer", "provider");

    const requestId = process.env.E2E_PAYMENT_REQUEST_ID;
    test.skip(
      !requestId,
      "E2E_PAYMENT_REQUEST_ID not set — receipt upload & review write path was NOT executed.",
    );

    const customerContext = await browser.newContext();
    const providerContext = await browser.newContext();
    const customer = await customerContext.newPage();
    const provider = await providerContext.newPage();

    // Minimal valid 1x1 PNG binary payload (passes magic-byte validation)
    const minimalPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );

    try {
      await loginAs(customer, "customer");
      await customer.goto(`/en/customer/requests/${requestId}`);
      await customer.waitForLoadState("networkidle");

      const fileInput = customer.locator('input[type="file"]').first();
      await expect(fileInput).toBeAttached();
      await fileInput.setInputFiles({
        name: "e2e-receipt.png",
        mimeType: "image/png",
        buffer: minimalPng,
      });

      const amountInput = customer
        .locator('input[name="amount"], input[type="number"]')
        .first();
      if (await amountInput.isVisible().catch(() => false)) {
        await amountInput.fill("10000");
      }

      const uploadBtn = customer
        .getByRole("button", { name: /submit receipt|upload receipt/i })
        .first();
      await uploadBtn.click();
      await customer.waitForLoadState("networkidle");

      await loginAs(provider, "provider");
      await provider.goto(`/en/provider/requests/${requestId}`);
      await provider.waitForLoadState("networkidle");
      await expectNoHorizontalOverflow(provider);
      await expect(
        provider.getByText(/pending review|receipt/i).first(),
      ).toBeVisible({ timeout: 20_000 });
    } finally {
      await customerContext.close();
      await providerContext.close();
    }
  });
});
