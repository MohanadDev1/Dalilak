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

test.describe("Core journey — WP-01 secure order, agreement, delivery & review", () => {
  // This scenario CREATES a service request, delivery, and review in the connected
  // staging database. It is opt-in and needs: customer + provider accounts,
  // E2E_ALLOW_WRITES=1, and E2E_SERVICE_ID = a published service owned by the
  // provider account (and not by the customer account).
  test.describe.configure({ mode: "serial" });

  test("customer requests, agrees terms, provider delivers, customer confirms receipt & reviews", async ({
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
      // 1. Customer signs in, completes details, reviews summary, and submits a request.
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

      // 2. Provider receives and accepts the request.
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
      const requestId = provider.url().split("/").pop() ?? "";

      await provider.getByRole("button", { name: "Accept Request" }).click();
      await provider.waitForLoadState("networkidle");

      // WP-01 Security Invariant: Provider NEVER has a direct "Mark as Completed" button.
      await expect(
        provider.getByRole("button", { name: "Mark as Completed" }),
      ).toHaveCount(0);

      // 3. Provider proposes an explicit free_service financial agreement for E2E verification.
      await provider
        .getByRole("button", { name: "Propose / Edit Agreement" })
        .click();
      await provider.locator("#terms-timing").click();
      await provider
        .getByRole("option", { name: "Free service (explicitly agreed)" })
        .click();
      await provider.locator('input[type="checkbox"]').check();
      await provider
        .getByRole("button", { name: "Propose Agreement for Client Approval" })
        .click();
      await provider.waitForLoadState("networkidle");

      // 4. Customer approves and locks the financial agreement.
      await customer.goto(`/en/customer/requests/${requestId}`);
      await customer
        .getByRole("button", { name: "Approve & Lock Financial Agreement" })
        .click();
      await customer.waitForLoadState("networkidle");

      // 5. Provider starts execution and submits a valid in-person proof delivery.
      await provider.reload();
      await provider
        .getByRole("button", { name: "Start Work (In Progress)" })
        .click();
      await provider.waitForLoadState("networkidle");

      await provider.locator("#delivery-mode").click();
      await provider
        .getByRole("option", {
          name: "In-Person / Consultation / Tutoring Proof",
        })
        .click();
      await provider
        .locator("#delivery-summary")
        .fill(`${marker} completed full delivery summary for client review.`);
      await provider
        .locator("#delivery-proof-note")
        .fill(`${marker} verified completion handover note with client.`);
      await provider
        .getByRole("button", { name: "Submit Delivery for Client Review" })
        .click();
      await provider.waitForLoadState("networkidle");
      await expect(provider.getByText("Delivered").first()).toBeVisible();

      // 6. Customer reviews delivery, confirms receipt, and completes the order.
      await customer.reload();
      await expect(customer.getByText("Delivered").first()).toBeVisible({
        timeout: 30_000,
      });
      await customer
        .getByRole("button", { name: "Confirm Receipt & Complete Order" })
        .click();
      await customer
        .getByRole("button", { name: "Yes, Confirm Receipt & Complete" })
        .click();
      await customer.waitForLoadState("networkidle");
      await expect(customer.getByText("Completed").first()).toBeVisible({
        timeout: 30_000,
      });

      // 7. Customer verifies notification menu and submits verified review.
      await customer.getByRole("button", { name: "Open notifications" }).click();
      await expect(
        customer.getByRole("dialog").or(customer.getByRole("menu")).first(),
      ).toBeVisible();

      await customer.locator("a[href*='/providers/']").first().click();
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
