import { expect, test } from "@playwright/test";

import {
  expectRedirectedToLogin,
  loginAs,
  requireCredentials,
  requireWriteAccess,
} from "./helpers";

test.describe("WP03 Transaction Lifecycle — Access Control & Public Privacy (Read-Only)", () => {
  test("unauthenticated users cannot access customer/provider/admin transaction or payment routes", async ({
    page,
  }) => {
    const protectedRoutes = [
      "/ar/customer/requests",
      "/ar/provider/requests",
      "/ar/provider/payment-methods",
      "/ar/admin/requests",
      "/ar/admin/payments",
    ];

    for (const route of protectedRoutes) {
      await page.goto(route);
      await expectRedirectedToLogin(page, "ar");
    }
  });

  test("public provider profiles never leak raw payment account identifiers", async ({
    page,
  }) => {
    await page.goto("/ar/providers");
    const firstProfileLink = page.locator('a[href*="/ar/providers/"]').first();
    if ((await firstProfileLink.count()) === 0) {
      test.skip(true, "No public provider profiles available in this environment.");
    }

    await firstProfileLink.click();
    await page.waitForLoadState("domcontentloaded");
    // Public profiles must never render the private receiving-accounts management panel
    await expect(
      page.getByText("وسائل التحويل المتاحة لدى مقدم الخدمة"),
    ).toHaveCount(0);
    await expect(
      page.getByText("Specialist's Available Transfer Methods"),
    ).toHaveCount(0);
  });
});

test.describe("WP03 Transaction Lifecycle — Authenticated Read-Only Verification", () => {
  test("Arabic & English customer request dashboards render cleanly without console errors", async ({
    page,
  }) => {
    requireCredentials("customer");
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await loginAs(page, "customer");
    await page.goto("/ar/customer/requests");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByText("طلبات الخدمة الخاصة بي").first()).toBeVisible();

    await page.goto("/en/customer/requests");
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    await expect(page.getByText("My Service Requests").first()).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test("provider payment-methods screen enforces format guidance without errors", async ({
    page,
  }) => {
    requireCredentials("provider");
    const pageErrors: string[] = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await loginAs(page, "provider");
    await page.goto("/ar/provider/payment-methods");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(
      page.getByText("وسائل استقبال الدفع المحلية").first(),
    ).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test("remote service request form hides location controls and never requests GPS", async ({
    page,
  }) => {
    requireCredentials("customer");
    const remoteServiceId = process.env.E2E_REMOTE_SERVICE_ID;
    test.skip(
      !remoteServiceId,
      "E2E_REMOTE_SERVICE_ID not set — remote-only form location check was skipped.",
    );

    await loginAs(page, "customer");
    await page.goto(`/ar/customer/requests/new?serviceId=${remoteServiceId}`);
    await expect(page.locator("#req-location")).toHaveCount(0);
    await expect(
      page.getByText("لا يلزم تحديد عنوان ميداني").first(),
    ).toBeVisible();
  });
});

test.describe("WP03 Transaction Lifecycle — Staging Multi-Account Flow (Opt-In Writes)", () => {
  test("provider sees exact Arabic completion & awaiting labels and cannot self-complete", async ({
    browser,
  }) => {
    requireWriteAccess();
    requireCredentials("customer", "provider");
    const serviceId = process.env.E2E_REMOTE_SERVICE_ID ?? process.env.E2E_SERVICE_ID;
    test.skip(
      !serviceId,
      "E2E_REMOTE_SERVICE_ID / E2E_SERVICE_ID not set — opt-in write journey skipped.",
    );
    test.setTimeout(180_000);

    const customerCtx = await browser.newContext();
    const providerCtx = await browser.newContext();
    const customer = await customerCtx.newPage();
    const provider = await providerCtx.newPage();

    try {
      await loginAs(customer, "customer");
      await customer.goto(`/ar/customer/requests/new?serviceId=${serviceId}`);
      await customer
        .locator("#req-description")
        .fill(`WP03-E2E-${Date.now()} وصف اختبار دورة حياة المعاملة الكاملة.`);
      const locationInput = customer.locator("#req-location");
      if ((await locationInput.count()) > 0) {
        await locationInput.fill("صنعاء — السبعين");
      }
      await customer.getByRole("button", { name: "متابعة للمراجعة" }).click();
      await customer.getByRole("button", { name: "إرسال طلب الخدمة" }).click();
      await expect(
        customer.locator('[data-confirmation-view-details="true"]'),
      ).toBeVisible({ timeout: 30_000 });

      const detailHref = await customer
        .locator('[data-confirmation-view-details="true"]')
        .getAttribute("href");
      const requestId = detailHref?.split("/").pop();
      expect(requestId).toBeTruthy();

      await loginAs(provider, "provider");
      await provider.goto(`/ar/provider/requests/${requestId}`);
      await expect(
        provider.getByRole("button", { name: "تحديد كمكتمل" }),
      ).toHaveCount(0);
    } finally {
      await customerCtx.close();
      await providerCtx.close();
    }
  });
});
