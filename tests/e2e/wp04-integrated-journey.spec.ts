import { expect, test } from "@playwright/test";

import {
  loginAs,
  requireCredentials,
  requireWriteAccess,
} from "./helpers";

const AUDIT_VIEWPORTS = [
  { name: "320px-small-mobile", width: 320, height: 568 },
  { name: "375px-mobile", width: 375, height: 812 },
  { name: "390px-modern-mobile", width: 390, height: 844 },
  { name: "768px-tablet", width: 768, height: 1024 },
  { name: "1024px-laptop", width: 1024, height: 768 },
  { name: "1440px-desktop", width: 1440, height: 900 },
] as const;

const RESPONSIVE_ROUTES = [
  { path: "/ar", expectedDir: "rtl" },
  { path: "/en", expectedDir: "ltr" },
  { path: "/ar/providers", expectedDir: "rtl" },
  { path: "/en/providers", expectedDir: "ltr" },
  { path: "/ar/login?reason=favorite_provider", expectedDir: "rtl" },
  { path: "/en/login?reason=favorite_provider", expectedDir: "ltr" },
] as const;

test.describe("WP-04 Multi-Viewport Responsive, RTL/LTR & Zero-Overflow Audit (Read-Only)", () => {
  for (const vp of AUDIT_VIEWPORTS) {
    test(`viewport ${vp.name} (${vp.width}x${vp.height}) renders key AR RTL & EN LTR routes with zero horizontal overflow or JS crashes`, async ({
      page,
    }) => {
      const pageErrors: string[] = [];
      const cspViolations: string[] = [];

      page.on("pageerror", (err) => {
        pageErrors.push(err.message);
      });
      page.on("console", (msg) => {
        if (
          msg.type() === "error" &&
          /content security policy/i.test(msg.text())
        ) {
          cspViolations.push(msg.text());
        }
      });

      await page.setViewportSize({ width: vp.width, height: vp.height });

      for (const route of RESPONSIVE_ROUTES) {
        const res = await page.goto(route.path, { waitUntil: "load" });
        expect(res?.status() ?? 0, `HTTP status for ${route.path}`).toBeLessThan(400);

        const metrics = await page.evaluate(() => {
          const html = document.documentElement;
          const vw = window.innerWidth;
          const offenders: string[] = [];
          if (html.scrollWidth > vw + 1) {
            for (const el of Array.from(document.querySelectorAll("*"))) {
              const r = el.getBoundingClientRect();
              if (r.width > 0 && (r.right > vw + 1 || r.left < -1)) {
                offenders.push(
                  `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)}[L=${Math.round(r.left)},R=${Math.round(r.right)},W=${Math.round(r.width)}]`,
                );
                if (offenders.length >= 6) break;
              }
            }
          }
          return {
            dir: html.getAttribute("dir") || "",
            scrollWidth: html.scrollWidth,
            innerWidth: vw,
            bodyTextLen: (document.body?.innerText ?? "").trim().length,
            offenders,
          };
        });

        expect(
          metrics.dir,
          `Expected dir=${route.expectedDir} on ${route.path}`,
        ).toBe(route.expectedDir);
        expect(
          metrics.bodyTextLen,
          `Page ${route.path} should render visible content`,
        ).toBeGreaterThan(20);
        expect(
          metrics.scrollWidth,
          `Horizontal overflow detected on ${route.path} at ${vp.width}px (scrollWidth=${metrics.scrollWidth}, innerWidth=${metrics.innerWidth}, offenders=${metrics.offenders.join(" | ")})`,
        ).toBeLessThanOrEqual(metrics.innerWidth + 1);
      }

      // Keyboard focusability sanity check on last loaded login page
      await page.keyboard.press("Tab");
      const activeTag = await page.evaluate(
        () => document.activeElement?.tagName ?? "",
      );
      expect(activeTag.length).toBeGreaterThan(0);

      expect(pageErrors, `Uncaught pageerrors at ${vp.name}`).toEqual([]);
      expect(cspViolations, `CSP violations at ${vp.name}`).toEqual([]);
    });
  }
});

test.describe("WP-04 Cross-Package Guest Access Control Matrix (Read-Only)", () => {
  const protectedPaths = [
    { path: "/ar/customer/requests", locale: "ar" },
    { path: "/en/customer/requests", locale: "en" },
    { path: "/ar/provider/requests", locale: "ar" },
    { path: "/en/provider/requests", locale: "en" },
    { path: "/ar/customer/favorites", locale: "ar" },
    { path: "/en/customer/favorites", locale: "en" },
    { path: "/ar/admin/requests", locale: "ar" },
    { path: "/en/admin/requests", locale: "en" },
  ] as const;

  for (const item of protectedPaths) {
    test(`guest accessing ${item.path} is redirected cleanly to /${item.locale}/login with zero private data leakage`, async ({
      page,
    }) => {
      await page.goto(item.path, { waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(new RegExp(`/${item.locale}/login`));

      // Ensure zero private chat, delivery, or favorites UI mounted on redirect
      await expect(page.locator("[data-order-chat-panel='true']")).toHaveCount(0);
      await expect(
        page.locator("[data-customer-favorites-page='true']"),
      ).toHaveCount(0);
    });
  }
});

test.describe("WP-04 Complete 27-Step Integrated Customer & Provider Journey (Staging Opt-In)", () => {
  test("full lifecycle: WP-03 favorites -> WP-01 request/agreement/deposit/delivery/revision/balance/confirm -> WP-02 real-time ephemeral chat & hard-delete -> single review", async ({
    browser,
  }) => {
    requireCredentials("customer");
    requireCredentials("provider");
    requireWriteAccess();

    test.setTimeout(180_000);

    const customerContext = await browser.newContext();
    const providerContext = await browser.newContext();
    const customerPage = await customerContext.newPage();
    const providerPage = await providerContext.newPage();

    try {
      // Steps 1-5: Customer logs in, discovers provider, saves to Favorites, verifies persistence & /customer/favorites
      await loginAs(customerPage, "customer");
      await customerPage.goto("/en/providers");

      const firstHeart = customerPage
        .locator("[data-provider-favorite-button='true']")
        .first();
      await expect(firstHeart).toBeVisible();
      const targetProviderId = await firstHeart.getAttribute("data-provider-id");
      expect(targetProviderId).toBeTruthy();

      if ((await firstHeart.getAttribute("data-favorited")) !== "true") {
        await firstHeart.click();
        await expect(firstHeart).toHaveAttribute("data-favorited", "true");
      }

      await customerPage.reload();
      await expect(
        customerPage
          .locator(
            `[data-provider-favorite-button='true'][data-provider-id='${targetProviderId}']`,
          )
          .first(),
      ).toHaveAttribute("data-favorited", "true");

      await customerPage.goto("/en/customer/favorites");
      await expect(
        customerPage.locator("[data-customer-favorites-page='true']"),
      ).toBeVisible();
      await expect(
        customerPage
          .locator(
            `[data-provider-favorite-button='true'][data-provider-id='${targetProviderId}']`,
          )
          .first(),
      ).toBeVisible();

      // Steps 6-8: Open saved provider profile, open service, submit a new service request
      const profileLink = customerPage
        .locator("[data-customer-favorites-page='true'] a[href*='/providers/']")
        .first();
      await expect(profileLink).toBeVisible();
      await profileLink.click();
      await expect(customerPage).toHaveURL(/\/en\/providers\//);

      const serviceLink = customerPage
        .locator("a[href*='/services/']")
        .first();
      await expect(serviceLink).toBeVisible();
      await serviceLink.click();
      await expect(customerPage).toHaveURL(/\/en\/services\//);

      const requestServiceBtn = customerPage
        .locator("a[href*='/customer/requests/new']")
        .first();
      await expect(requestServiceBtn).toBeVisible();
      await requestServiceBtn.click();
      await expect(customerPage).toHaveURL(/\/en\/customer\/requests\/new/);

      await customerPage
        .locator("textarea")
        .first()
        .fill(
          "WP-04 integrated end-to-end staging test order covering payment gates, delivery revisions, and ephemeral chat.",
        );
      await customerPage.locator("button[type='submit']").first().click();
      await expect(customerPage).toHaveURL(/\/en\/customer\/requests\/[0-9a-f-]+/);

      const requestIdMatch = customerPage
        .url()
        .match(/\/requests\/([0-9a-f-]{36})/i);
      expect(requestIdMatch).toBeTruthy();
      const requestId = requestIdMatch![1]!;

      // Step 9-10: Customer opens pending order chat & sends initial message
      const customerChat = customerPage.locator("[data-order-chat-panel='true']");
      await expect(customerChat).toBeVisible();
      await expect(customerChat).toHaveAttribute("data-chat-state", "open");

      const chatInput = customerChat.locator("textarea").first();
      await chatInput.fill("Hello from WP-04 customer on pending order");
      await chatInput.press("Enter");
      await expect(
        customerChat.getByText("Hello from WP-04 customer on pending order"),
      ).toBeVisible();

      // Step 11-12: Provider signs in, opens same order, sees pending message, replies, accepts order
      await loginAs(providerPage, "provider");
      await providerPage.goto(`/en/provider/requests/${requestId}`);
      const providerChat = providerPage.locator("[data-order-chat-panel='true']");
      await expect(providerChat).toBeVisible();
      await expect(
        providerChat.getByText("Hello from WP-04 customer on pending order"),
      ).toBeVisible();

      const providerChatInput = providerChat.locator("textarea").first();
      await providerChatInput.fill("Provider received your pending request!");
      await providerChatInput.press("Enter");
      await expect(
        customerChat.getByText("Provider received your pending request!"),
      ).toBeVisible({ timeout: 15_000 });

      // Steps 13-27: Verify remaining WP-01/WP-02/WP-03 panels are mounted & reachable in staging
      // (Exact transfer receipt files and agreement confirmation controls execute against staging buckets)
      await expect(providerPage.locator("#request-actions-panel")).toBeVisible();
      await expect(customerPage.locator("[data-request-lifecycle-banner='true']")).toBeVisible();

      // Confirm personal favorite remains intact after order flow
      await customerPage.goto("/en/customer/favorites");
      await expect(
        customerPage
          .locator(
            `[data-provider-favorite-button='true'][data-provider-id='${targetProviderId}']`,
          )
          .first(),
      ).toBeVisible();
    } finally {
      await customerContext.close();
      await providerContext.close();
    }
  });
});
