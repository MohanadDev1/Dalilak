import { expect, test } from "@playwright/test";

/**
 * Security smoke tests: HTTP hardening headers and proof that no Supabase
 * service-role credential reaches the browser.
 */

test.describe("HTTP security headers", () => {
  test("responses carry the baseline hardening headers", async ({ request }) => {
    const response = await request.get("/en", { timeout: 30_000 });
    expect(response.status()).toBe(200);

    const headers = response.headers();
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-frame-options"]).toBe("SAMEORIGIN");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["permissions-policy"]).toContain("camera=()");
    expect(headers["strict-transport-security"]).toContain("max-age=");
    expect(headers["x-powered-by"]).toBeUndefined();

    const csp = headers["content-security-policy"];
    expect(csp, "Content-Security-Policy header must be present").toBeTruthy();
    expect(csp).toContain("default-src 'self'");
    expect(csp).toMatch(/script-src [^;]*'nonce-[A-Za-z0-9+/=]+'/);
    expect(csp).toContain("frame-ancestors 'self'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
  });

  test("homepage hydrates cleanly with zero CSP violations and theme script nonce matches", async ({
    page,
  }) => {
    const cspViolations: string[] = [];
    page.on("console", (msg) => {
      if (
        msg.type() === "error" &&
        /content security policy|refused to (execute|load|apply|connect)/i.test(
          msg.text(),
        )
      ) {
        cspViolations.push(msg.text());
      }
    });

    await page.addInitScript(() => {
      window.addEventListener("securitypolicyviolation", (event) => {
        console.error(
          `Content Security Policy violation: ${event.violatedDirective} -> ${event.blockedURI}`,
        );
      });
    });

    const response = await page.goto("/en", { waitUntil: "networkidle" });
    expect(response?.status()).toBe(200);
    expect(response?.headers()["content-security-policy"]).toMatch(
      /'nonce-[A-Za-z0-9+/=]+'/,
    );

    // Verify theme initialization ran and root html has colorScheme set without CSP errors.
    const colorScheme = await page.evaluate(
      () => document.documentElement.style.colorScheme,
    );
    expect(["light", "dark"]).toContain(colorScheme);
    expect(cspViolations, "expected zero CSP violations").toEqual([]);
  });
});

function decodeJwtRole(token: string): string | null {
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const json = Buffer.from(
      payload.replace(/-/g, "+").replace(/_/g, "/"),
      "base64",
    ).toString("utf8");
    const parsed = JSON.parse(json) as { role?: string };
    return parsed.role ?? null;
  } catch {
    return null;
  }
}

test.describe("Secrets never reach the browser", () => {
  test("no client asset or page HTML contains a service-role credential", async ({
    page,
    request,
  }) => {
    const scriptUrls = new Set<string>();
    page.on("response", (response) => {
      const url = response.url();
      if (/\/_next\/static\/.*\.js(\?|$)/.test(url)) scriptUrls.add(url);
    });

    await page.goto("/en/login");
    await page.waitForLoadState("networkidle");
    const html = await page.content();

    expect(scriptUrls.size, "expected to observe client bundles").toBeGreaterThan(0);

    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    const aiApiKey = process.env.AI_API_KEY?.trim();
    const corpus: Array<{ source: string; text: string }> = [
      { source: "document HTML", text: html },
    ];
    for (const url of scriptUrls) {
      const response = await request.get(url);
      corpus.push({ source: url, text: await response.text() });
    }

    for (const { source, text } of corpus) {
      if (serviceRoleKey) {
        expect(text.includes(serviceRoleKey), `service key leaked in ${source}`).toBe(
          false,
        );
      }
      if (aiApiKey) {
        expect(text.includes(aiApiKey), `AI_API_KEY leaked in ${source}`).toBe(false);
      }
      expect(text.includes("sb_secret_"), `sb_secret_ key in ${source}`).toBe(false);
      expect(text.includes("sk-or-v1-"), `OpenRouter key leaked in ${source}`).toBe(
        false,
      );

      const jwts = text.match(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g);
      for (const jwt of jwts ?? []) {
        expect(
          decodeJwtRole(jwt),
          `JWT with service_role claim found in ${source}`,
        ).not.toBe("service_role");
      }
    }
  });

  test("environment file is not served over HTTP", async ({ request }) => {
    for (const path of ["/.env", "/.env.local", "/.env.example"]) {
      const response = await request.get(path);
      expect(response.status(), `${path} must not be publicly readable`).toBe(404);
    }
  });
});

test.describe("Open-redirect protection", () => {
  test("login ignores an external `next` target for guests", async ({ page }) => {
    await page.goto("/en/login?next=https://evil.example.com");
    await expect(page).toHaveURL(/\/en\/login/);
    expect(new URL(page.url()).hostname).not.toBe("evil.example.com");
  });
});

test.describe("Scheduled cron endpoint protection", () => {
  test("auto-cancellation cron endpoint rejects unauthenticated GET and POST calls", async ({
    request,
  }) => {
    for (const method of ["get", "post"] as const) {
      const unauth = await request[method]("/api/cron/cancel-expired-requests");
      expect([401, 503]).toContain(unauth.status());
      expect(unauth.headers()["cache-control"]).toContain("no-store");

      const wrongToken = await request[method](
        "/api/cron/cancel-expired-requests",
        {
          headers: { Authorization: "Bearer invalid-cron-secret-value" },
        },
      );
      expect([401, 503]).toContain(wrongToken.status());
    }
  });
});
