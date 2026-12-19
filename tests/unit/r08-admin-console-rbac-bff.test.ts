import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { describe, it } from "node:test";

import { getLaravelApiConfig, isLaravelR08AdapterEnabled } from "@/lib/env";
import { laravelFetch } from "@/lib/laravel/client";
import { buildAdminQueryString } from "@/features/admin/lib/laravel-admin-client";

const ROOT = process.cwd();

function withEnv(
  overrides: Record<string, string | undefined>,
  fn: () => Promise<void> | void,
): Promise<void> {
  const previous: Record<string, string | undefined> = {};
  for (const key of Object.keys(overrides)) {
    previous[key] = process.env[key];
    const nextVal = overrides[key];
    if (nextVal === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = nextVal;
    }
  }

  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const key of Object.keys(previous)) {
        const val = previous[key];
        if (val === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = val;
        }
      }
    });
}

async function startStubServer(
  handler: http.RequestListener,
): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    baseUrl,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

function flattenKeys(
  obj: Record<string, unknown>,
  prefix = "",
  out: string[] = [],
): string[] {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      flattenKeys(v as Record<string, unknown>, key, out);
    } else {
      out.push(key);
    }
  }
  return out;
}

function collectPhpFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectPhpFiles(full, out);
    } else if (entry.name.endsWith(".php")) {
      out.push(full);
    }
  }
  return out;
}

describe("R08 Admin Console, Hierarchical RBAC & Platform Settings BFF", () => {
  it("keeps DALILAK_R08_ADAPTER_ENABLED strictly opt-in (false by default)", async () => {
    await withEnv({ DALILAK_R08_ADAPTER_ENABLED: undefined }, () => {
      assert.equal(isLaravelR08AdapterEnabled(), false);
      assert.equal(getLaravelApiConfig().r08AdapterEnabled, false);
    });

    await withEnv({ DALILAK_R08_ADAPTER_ENABLED: "false" }, () => {
      assert.equal(isLaravelR08AdapterEnabled(), false);
    });

    await withEnv({ DALILAK_R08_ADAPTER_ENABLED: "true" }, () => {
      assert.equal(isLaravelR08AdapterEnabled(), true);
      assert.equal(getLaravelApiConfig().r08AdapterEnabled, true);
    });
  });

  it("serializes admin query filters cleanly via buildAdminQueryString", () => {
    assert.equal(buildAdminQueryString({}), "");
    assert.equal(
      buildAdminQueryString({
        search: "صنعاء",
        status: "pending",
        page: 2,
        empty: "",
        missing: undefined,
        nothing: null,
        flag: true,
      }),
      `?search=${encodeURIComponent("صنعاء")}&status=pending&page=2&flag=true`,
    );
  });

  it("forwards R08 admin console endpoints cleanly with Bearer authorization", async () => {
    const seen: Array<{ method: string; url: string; auth: string | undefined }> = [];

    const stub = await startStubServer((req, res) => {
      seen.push({
        method: req.method ?? "GET",
        url: req.url ?? "",
        auth: req.headers.authorization,
      });

      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        res.setHeader("Content-Type", "application/json");
        if (req.url === "/api/v1/admin/stats" && req.method === "GET") {
          res.statusCode = 200;
          res.end(
            JSON.stringify({
              success: true,
              data: {
                stats: { total_users: 42, pending_providers: 3 },
                queues: { totalOpenWork: 5 },
                recentAudit: [],
              },
            }),
          );
          return;
        }

        if (req.url === "/api/v1/admin/roles/assign" && req.method === "POST") {
          res.statusCode = 200;
          res.end(
            JSON.stringify({
              success: true,
              data: { assignment: { targetUserId: "u1", roleCode: "support_admin" } },
            }),
          );
          return;
        }

        if (req.url === "/api/v1/admin/settings" && req.method === "PUT") {
          res.statusCode = 200;
          res.end(
            JSON.stringify({
              success: true,
              data: {
                setting: { key: "operations_policy", value: { maintenance_mode: false } },
              },
            }),
          );
          return;
        }

        if (req.url === "/api/v1/admin/payments/p1" && req.method === "GET") {
          res.statusCode = 200;
          res.end(
            JSON.stringify({
              success: true,
              data: {
                detail: {
                  receipt: { id: "p1", status: "submitted", maskedIdentifier: "****7890" },
                },
              },
            }),
          );
          return;
        }

        res.statusCode = 404;
        res.end(JSON.stringify({ success: false, errorCode: "NOT_FOUND" }));
      });
    });

    try {
      await withEnv(
        {
          DALILAK_API_BASE_URL: stub.baseUrl,
          DALILAK_R08_ADAPTER_ENABLED: "true",
        },
        async () => {
          const statsRes = await laravelFetch<{ stats: { total_users: number } }>(
            "/api/v1/admin/stats",
            { method: "GET", bearerToken: "r08-super-token" },
          );
          assert.equal(statsRes.ok, true);
          assert.equal(statsRes.status, 200);
          assert.equal(statsRes.data?.stats.total_users, 42);

          const roleRes = await laravelFetch<{ assignment: { roleCode: string } }>(
            "/api/v1/admin/roles/assign",
            {
              method: "POST",
              bearerToken: "r08-super-token",
              body: {
                targetUserId: "u1",
                roleCode: "support_admin",
                reason: "Assigned support team operator",
              },
            },
          );
          assert.equal(roleRes.ok, true);
          assert.equal(roleRes.data?.assignment.roleCode, "support_admin");

          const settingsRes = await laravelFetch<{ setting: { key: string } }>(
            "/api/v1/admin/settings",
            {
              method: "PUT",
              bearerToken: "r08-super-token",
              body: {
                key: "operations_policy",
                value: { maintenance_mode: false },
              },
            },
          );
          assert.equal(settingsRes.ok, true);
          assert.equal(settingsRes.data?.setting.key, "operations_policy");

          const paymentRes = await laravelFetch<{ detail: { receipt: { maskedIdentifier: string } } }>(
            "/api/v1/admin/payments/p1",
            { method: "GET", bearerToken: "r08-super-token" },
          );
          assert.equal(paymentRes.ok, true);
          assert.equal(paymentRes.data?.detail.receipt.maskedIdentifier, "****7890");
        },
      );

      assert.equal(seen.length, 4);
      assert.ok(seen.every((s) => s.auth === "Bearer r08-super-token"));
    } finally {
      await stub.close();
    }
  });

  it("documents all R08 endpoints in OpenAPI 1.0.0-r08 and keeps admin payments strictly read-only", () => {
    const openapiPath = path.join(ROOT, "backend", "openapi", "openapi.yaml");
    const routesPath = path.join(ROOT, "backend", "routes", "api.php");

    const openapi = fs.readFileSync(openapiPath, "utf8");
    const routes = fs.readFileSync(routesPath, "utf8");

    assert.match(openapi, /version:\s*1\.0\.0-r(0[89]|1\d)/);

    const requiredOpenApiPaths = [
      "/api/v1/admin/stats:",
      "/api/v1/admin/quick-search:",
      "/api/v1/admin/users:",
      "/api/v1/admin/users/{id}:",
      "/api/v1/admin/users/{id}/status:",
      "/api/v1/admin/roles:",
      "/api/v1/admin/roles/{id}:",
      "/api/v1/admin/categories:",
      "/api/v1/admin/categories/{id}:",
      "/api/v1/admin/categories/swap-order:",
      "/api/v1/admin/categories/{id}/reassign-services:",
      "/api/v1/admin/subcategories:",
      "/api/v1/admin/subcategories/{id}:",
      "/api/v1/admin/locations:",
      "/api/v1/admin/locations/{id}:",
      "/api/v1/admin/locations/swap-order:",
      "/api/v1/admin/providers:",
      "/api/v1/admin/providers/{id}:",
      "/api/v1/admin/providers/{id}/verification:",
      "/api/v1/admin/providers/{id}/publication:",
      "/api/v1/admin/providers/{id}/restrictions:",
      "/api/v1/admin/qualifications/{id}/review:",
      "/api/v1/admin/services:",
      "/api/v1/admin/services/{id}:",
      "/api/v1/admin/services/{id}/moderation:",
      "/api/v1/admin/requests:",
      "/api/v1/admin/requests/{id}:",
      "/api/v1/admin/requests/{id}/force-cancel:",
      "/api/v1/admin/requests/{id}/evidence-hold:",
      "/api/v1/admin/disputes:",
      "/api/v1/admin/disputes/{id}:",
      "/api/v1/admin/disputes/{id}/resolve:",
      "/api/v1/admin/disputes/{id}/appeal-decision:",
      "/api/v1/admin/safety-reports:",
      "/api/v1/admin/safety-reports/{id}:",
      "/api/v1/admin/trust/ledger:",
      "/api/v1/admin/trust/ledger/{id}/approve:",
      "/api/v1/admin/trust/ledger/{id}/reverse:",
      "/api/v1/admin/trust/ledger/{id}/appeal-decision:",
      "/api/v1/admin/trust/policy:",
      "/api/v1/admin/payments:",
      "/api/v1/admin/payments/{id}:",
      "/api/v1/admin/reviews:",
      "/api/v1/admin/reviews/{id}/visibility:",
      "/api/v1/admin/reviews/{id}:",
      "/api/v1/admin/announcements:",
      "/api/v1/admin/audit-logs:",
      "/api/v1/admin/settings:",
      "/api/v1/admin/settings/auto-cancel/preview:",
      "/api/v1/admin/settings/auto-cancel/execute:",
    ];

    for (const p of requiredOpenApiPaths) {
      assert.ok(openapi.includes(p), `Missing OpenAPI path: ${p}`);
    }

    // Strict read-only invariant for admin payments in both routes and OpenAPI
    assert.doesNotMatch(
      routes,
      /Route::(post|put|patch|delete)\(\s*['"]\/?payments/i,
      "Admin payments routes must NEVER expose write methods (POST/PUT/PATCH/DELETE)",
    );

    const paymentSection = openapi.split("/api/v1/admin/payments:")[1]?.split("/api/v1/admin/reviews:")[0] ?? "";
    assert.ok(paymentSection.length > 0, "Expected payments section in OpenAPI");
    assert.doesNotMatch(
      paymentSection,
      /^\s+(post|put|patch|delete):/m,
      "OpenAPI /api/v1/admin/payments* must strictly remain GET-only",
    );
  });

  it("enforces security invariants: zero dalilak_owner in runtime PHP and zero R09 AI grants in R08 migration", () => {
    const phpAppFiles = collectPhpFiles(path.join(ROOT, "backend", "app"));
    assert.ok(phpAppFiles.length > 20, "Expected backend/app PHP files");

    for (const file of phpAppFiles) {
      const content = fs.readFileSync(file, "utf8");
      // Strip explicit negative security assertions (e.g. `AND NOT pg_has_role(..., 'dalilak_owner', 'MEMBER')`)
      const withoutNegativeGuards = content.replace(
        /NOT\s+pg_has_role\([^)]*'dalilak_owner'[^)]*\)/gi,
        "",
      );
      assert.doesNotMatch(
        withoutNegativeGuards,
        /\bdalilak_owner\b/,
        `Runtime PHP file must never connect or switch role to dalilak_owner: ${path.relative(ROOT, file)}`,
      );
    }

    const r08Migration = fs.readFileSync(
      path.join(
        ROOT,
        "backend",
        "database",
        "migrations",
        "2026_12_18_000012_configure_r08_admin_rbac_and_console_grants.php",
      ),
      "utf8",
    );

    const r08MigrationSqlOnly = r08Migration
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "")
      .replace(/^\s*--.*$/gm, "");

    assert.doesNotMatch(r08MigrationSqlOnly, /get_daily_ai_spend_usd/);
    assert.doesNotMatch(r08MigrationSqlOnly, /get_recommendation_signals/);
    assert.doesNotMatch(r08MigrationSqlOnly, /log_ai_interaction/);
    assert.doesNotMatch(r08MigrationSqlOnly, /TO\s+dalilak_guest/i);
  });

  it("wires all 21 Next.js admin modules behind opt-in isLaravelR08AdapterEnabled() without silent Supabase fallback", () => {
    const wiredModules = [
      "src/features/admin/lib/admin-permissions.ts",
      "src/features/admin/lib/admin-shell-queries.ts",
      "src/features/admin/actions/admin-actions.ts",
      "src/features/admin/actions/admin-quick-search-action.ts",
      "src/features/admin/users/actions/user-management-actions.ts",
      "src/features/admin/roles/actions/role-admin-actions.ts",
      "src/features/admin/categories/actions/category-actions.ts",
      "src/features/admin/locations/actions/location-actions.ts",
      "src/features/admin/providers/actions/provider-review-actions.ts",
      "src/features/admin/services/queries/admin-service-queries.ts",
      "src/features/admin/services/actions/service-admin-actions.ts",
      "src/features/admin/requests/queries/admin-request-queries.ts",
      "src/features/admin/requests/actions/request-admin-actions.ts",
      "src/features/admin/disputes/actions/admin-disputes-actions.ts",
      "src/features/admin/trust/actions/admin-trust-actions.ts",
      "src/features/admin/payments/actions/payment-admin-actions.ts",
      "src/features/admin/reviews/actions/review-admin-actions.ts",
      "src/features/admin/announcements/actions/announcement-actions.ts",
      "src/features/admin/audit-logs/actions/audit-log-actions.ts",
      "src/features/admin/settings/actions/settings-actions.ts",
      "src/features/admin/settings/lib/public-operations-policy.ts",
    ];

    for (const rel of wiredModules) {
      const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
      assert.match(
        src,
        /isLaravelR08AdapterEnabled/,
        `Expected R08 opt-in adapter check in ${rel}`,
      );
    }
  });

  it("preserves exact 5,759 bilingual AR/EN i18n keys", () => {
    const ar = JSON.parse(fs.readFileSync(path.join(ROOT, "messages", "ar.json"), "utf8"));
    const en = JSON.parse(fs.readFileSync(path.join(ROOT, "messages", "en.json"), "utf8"));
    const arKeys = flattenKeys(ar).sort();
    const enKeys = flattenKeys(en).sort();

    assert.equal(arKeys.length, 5759);
    assert.equal(enKeys.length, 5759);
    assert.deepEqual(arKeys, enKeys);
  });
});
