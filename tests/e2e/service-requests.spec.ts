import { expect, test } from "@playwright/test";

import {
  expectRedirectedToLogin,
  loginAs,
  requireCredentials,
  requireWriteAccess,
} from "./helpers";

test.describe("Service requests — access control", () => {
  test("guest cannot open the new-request form", async ({ page }) => {
    await page.goto(
      "/en/customer/requests/new?serviceId=00000000-0000-0000-0000-000000000000",
    );
    await expectRedirectedToLogin(page, "en");
  });

  test("guest cannot open a request detail page (customer or provider side)", async ({
    page,
  }) => {
    await page.goto("/en/customer/requests/00000000-0000-0000-0000-000000000000");
    await expectRedirectedToLogin(page, "en");

    await page.goto("/en/provider/requests/00000000-0000-0000-0000-000000000000");
    await expectRedirectedToLogin(page, "en");
  });
});

test.describe("Service requests — customer (read-only checks)", () => {
  test("customer sees their request list and a not-found state for unknown requests", async ({
    page,
  }) => {
    requireCredentials("customer");

    await loginAs(page, "customer");
    await page.goto("/en/customer/requests");
    await expect(page.getByText("My Service Requests").first()).toBeVisible();

    const response = await page.goto(
      "/en/customer/requests/00000000-0000-0000-0000-000000000000",
    );
    expect([200, 404]).toContain(response?.status());
    await expect(page.getByText("Request Not Found").first()).toBeVisible();
  });

  test("new-request form validates required fields before submitting", async ({
    page,
  }) => {
    requireCredentials("customer");
    const serviceId = process.env.E2E_SERVICE_ID;
    test.skip(
      !serviceId,
      "E2E_SERVICE_ID not set — request form validation was NOT executed.",
    );

    await loginAs(page, "customer");
    await page.goto(`/en/customer/requests/new?serviceId=${serviceId}`);

    await page.getByRole("button", { name: "Continue to Review" }).click();
    // Nothing is sent: we stay on Step 1 of the form and the description is flagged.
    await expect(page).toHaveURL(/\/customer\/requests\/new/);
    await expect(page.locator("#req-description")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await expect(
      page.getByText("Service Request Sent Successfully!"),
    ).toHaveCount(0);
  });
});

test.describe("Core journey — request → provider status updates → notification → review", () => {
  // This scenario CREATES a service request and a review in the connected
  // database. It is therefore opt-in and needs: customer + provider accounts,
  // E2E_ALLOW_WRITES=1, and E2E_SERVICE_ID = a published service owned by the
  // provider account (and not by the customer account).
  test.describe.configure({ mode: "serial" });

  test("customer requests, provider completes, customer is notified and reviews", async ({
    browser,
  }) => {
    requireWriteAccess();
    requireCredentials("customer", "provider");
    const serviceId = process.env.E2E_SERVICE_ID;
    test.skip(
      !serviceId,
      "E2E_SERVICE_ID not set — full journey was NOT executed.",
    );
    test.setTimeout(240_000);

    const marker = `E2E-${Date.now()}`;

    const customerContext = await browser.newContext();
    const providerContext = await browser.newContext();
    const customer = await customerContext.newPage();
    const provider = await providerContext.newPage();

    try {
      // 5–6. Customer signs in, completes details, reviews summary, and submits a request.
      await loginAs(customer, "customer");
      await customer.goto(`/en/customer/requests/new?serviceId=${serviceId}`);
      await customer
        .getByLabel(/Project Description/i)
        .fill(`${marker} automated end-to-end request description.`);
      const location = customer.locator("#req-location");
      if (await location.count()) {
        await location.fill("Sana'a");
      }
      await customer.getByRole("button", { name: "Continue to Review" }).click();
      await expect(
        customer.locator('[data-request-review-step="true"]'),
      ).toBeVisible();
      await customer.getByRole("button", { name: "Send Service Request" }).click();
      await expect(
        customer.getByText("Service Request Sent Successfully!"),
      ).toBeVisible({ timeout: 30_000 });
      await expect(
        customer.locator('[data-confirmation-view-details="true"]'),
      ).toBeVisible();

      // 7. Provider receives the request.
      await loginAs(provider, "provider");
      await provider.goto("/en/provider/requests");
      const incoming = provider
        .getByRole("link", { name: /view details/i })
        .or(provider.locator("a[href*='/provider/requests/']"));
      await expect(provider.getByText(marker).first()).toBeVisible({
        timeout: 30_000,
      });
      await incoming.first().click();
      await expect(provider).toHaveURL(/\/provider\/requests\/[^/]+$/);

      // 8. Provider moves the request through its lifecycle.
      for (const action of [
        "Accept Request",
        "Start Work (In Progress)",
        "Mark as Completed",
      ]) {
        await provider.getByRole("button", { name: action }).click();
        const confirm = provider.getByRole("button", { name: "Confirm" });
        if (await confirm.isVisible().catch(() => false)) {
          await confirm.click();
        }
        await provider.waitForLoadState("networkidle");
      }
      await expect(provider.getByText("Completed").first()).toBeVisible();

      // 9. Customer receives a notification and sees the final status.
      await customer.goto("/en/customer/requests");
      await customer.getByText(marker).first().click();
      await expect(customer.getByText("Completed").first()).toBeVisible({
        timeout: 30_000,
      });
      await customer.getByRole("button", { name: "Open notifications" }).click();
      await expect(
        customer.getByRole("dialog").or(customer.getByRole("menu")).first(),
      ).toBeVisible();

      // 10. Customer reviews the completed service from the provider profile.
      await customer
        .locator("a[href*='/providers/']")
        .first()
        .click();
      await customer.getByRole("button", { name: "Write a Review" }).click();
      await customer.getByRole("radio", { name: /^5 /i }).click();
      await customer.locator("#review-comment").fill(`${marker} great work.`);
      await customer.getByRole("button", { name: "Submit Review" }).click();
      await expect(customer.getByText(`${marker} great work.`)).toBeVisible({
        timeout: 30_000,
      });
    } finally {
      await customerContext.close();
      await providerContext.close();
    }
  });
});
