import { expect, test } from "@playwright/test";

const SAMPLE_UUID_1 = "11111111-1111-4111-8111-111111111111";
const SAMPLE_UUID_2 = "22222222-2222-4222-8222-222222222222";

test.describe("WP01 Identity Verification — Live Server Security & Access Boundaries (Read-Only)", () => {
  test("blocks unauthenticated access to private identity document preview API with no-store headers", async ({
    request,
  }) => {
    const response = await request.get(
      `/api/admin/identity/documents/${SAMPLE_UUID_1}/${SAMPLE_UUID_2}`,
      { maxRedirects: 0 },
    );
    expect([401, 403]).toContain(response.status());
    const cacheControl = response.headers()["cache-control"] ?? "";
    expect(cacheControl.toLowerCase()).toContain("no-store");
    expect(response.headers()["x-content-type-options"]).toBe("nosniff");
  });

  test("blocks unauthenticated invocation of scheduled identity screening endpoint", async ({
    request,
  }) => {
    const response = await request.get("/api/cron/process-identity-screening", {
      maxRedirects: 0,
    });
    expect([401, 503]).toContain(response.status());
    const cacheControl = response.headers()["cache-control"] ?? "";
    expect(cacheControl.toLowerCase()).toContain("no-store");
  });

  test("redirects unauthenticated guests away from provider identity onboarding and admin identity queue", async ({
    request,
  }) => {
    const workspaceRes = await request.get("/ar/workspace?step=identity", {
      maxRedirects: 0,
    });
    expect([302, 303, 307, 308]).toContain(workspaceRes.status());
    expect(workspaceRes.headers()["location"] ?? "").toContain("/ar/login");

    const adminRes = await request.get("/ar/admin/providers?tab=identity", {
      maxRedirects: 0,
    });
    expect([302, 303, 307, 308]).toContain(adminRes.status());
    expect(adminRes.headers()["location"] ?? "").toContain("/ar/login");
  });

  test("serves ordinary customer registration without requiring identity document file uploads and enforces CSP", async ({
    request,
  }) => {
    const registerRes = await request.get("/ar/register");
    expect(registerRes.status()).toBe(200);
    const csp = registerRes.headers()["content-security-policy"] ?? "";
    expect(csp).toContain("object-src 'none'");
    const html = await registerRes.text();
    expect(html).not.toContain('type="file"');
    expect(html).not.toContain("provider-identity-documents");
  });
});
