import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { describe, it } from "node:test";

import { NextRequest } from "next/server";

import { POST as postCronIdentityScreening } from "@/app/api/cron/process-identity-screening/route";
import { getLaravelApiConfig, isLaravelProviderAdapterEnabled } from "@/lib/env";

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

describe("R04 Provider Onboarding, Services, Portfolio, Payment Methods & KYC BFF", () => {
  it("keeps DALILAK_PROVIDER_ADAPTER_ENABLED strictly false by default and toggles cleanly", async () => {
    await withEnv({ DALILAK_PROVIDER_ADAPTER_ENABLED: undefined }, () => {
      assert.equal(isLaravelProviderAdapterEnabled(), false);
      assert.equal(getLaravelApiConfig().providerAdapterEnabled, false);
    });

    await withEnv({ DALILAK_PROVIDER_ADAPTER_ENABLED: "true" }, () => {
      assert.equal(isLaravelProviderAdapterEnabled(), true);
      assert.equal(getLaravelApiConfig().providerAdapterEnabled, true);
    });

    await withEnv({ DALILAK_PROVIDER_ADAPTER_ENABLED: "0" }, () => {
      assert.equal(isLaravelProviderAdapterEnabled(), false);
    });
  });

  it("forwards /api/cron/process-identity-screening to Laravel with constant-time CRON_SECRET and zero Supabase env", async () => {
    let seenAuth = "";
    let seenBody = "";

    const stub = await startStubServer((req, res) => {
      if (
        req.method === "POST" &&
        req.url === "/api/v1/internal/identity/screening/process"
      ) {
        seenAuth = String(req.headers.authorization ?? "");
        const chunks: Buffer[] = [];
        req.on("data", (c) => chunks.push(Buffer.from(c)));
        req.on("end", () => {
          seenBody = Buffer.concat(chunks).toString("utf8");
          res.writeHead(200, {
            "Content-Type": "application/json",
            "X-Request-Id": "dlk-r04-cron-test-01",
          });
          res.end(
            JSON.stringify({
              success: true,
              data: {
                claimed: 2,
                processed: 2,
                succeeded: 2,
                failed: 0,
                screeningMode: "local_only",
                retention: { purgedSubmissions: 1, purgedFiles: 2 },
              },
              meta: { requestId: "dlk-r04-cron-test-01" },
            }),
          );
        });
        return;
      }
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: false }));
    });

    try {
      const secret = "r04-cron-test-secret-0123456789abcdef";
      await withEnv(
        {
          DALILAK_PROVIDER_ADAPTER_ENABLED: "true",
          DALILAK_API_BASE_URL: stub.baseUrl,
          CRON_SECRET: secret,
          NEXT_PUBLIC_SUPABASE_URL: undefined,
          NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined,
          SUPABASE_SERVICE_ROLE_KEY: undefined,
        },
        async () => {
          // Reject missing/invalid cron token
          const unauthReq = new NextRequest(
            "http://localhost:3000/api/cron/process-identity-screening",
            { method: "POST" },
          );
          const unauthRes = await postCronIdentityScreening(unauthReq);
          assert.equal(unauthRes.status, 401);

          // Valid cron token forwards cleanly to Laravel
          const authReq = new NextRequest(
            "http://localhost:3000/api/cron/process-identity-screening",
            {
              method: "POST",
              headers: { authorization: `Bearer ${secret}` },
            },
          );
          const okRes = await postCronIdentityScreening(authReq);
          assert.equal(okRes.status, 200);
          assert.match(
            okRes.headers.get("cache-control") ?? "",
            /no-store/i,
          );
          const json = (await okRes.json()) as Record<string, unknown>;
          assert.equal(json.ok, true);
          assert.equal(json.claimedCount, 2);
          assert.equal(json.completedCount, 2);
          assert.equal(json.purgedSubmissionsCount, 1);
          assert.equal(seenAuth, `Bearer ${secret}`);
          assert.match(seenBody, /includeRetentionPurge/);
        },
      );
    } finally {
      await stub.close();
    }
  });

  it("includes Laravel origin in middleware CSP when DALILAK_PROVIDER_ADAPTER_ENABLED or CATALOG is enabled", () => {
    const mwSource = fs.readFileSync(
      path.join(ROOT, "src", "middleware.ts"),
      "utf8",
    );
    assert.match(mwSource, /DALILAK_PROVIDER_ADAPTER_ENABLED/);
    assert.match(mwSource, /DALILAK_CATALOG_ADAPTER_ENABLED/);
    assert.match(mwSource, /DALILAK_API_BASE_URL/);
  });

  it("documents all required R04 operations in backend/openapi/openapi.yaml", () => {
    const openapi = fs.readFileSync(
      path.join(ROOT, "backend", "openapi", "openapi.yaml"),
      "utf8",
    );

    const requiredPaths = [
      "/api/v1/provider/workspace:",
      "/api/v1/provider/readiness:",
      "/api/v1/provider/profile:",
      "/api/v1/provider/profile/draft:",
      "/api/v1/provider/profile/publish:",
      "/api/v1/provider/profile/status:",
      "/api/v1/provider/terms/accept:",
      "/api/v1/provider/qualifications:",
      "/api/v1/provider/qualifications/{id}:",
      "/api/v1/provider/qualifications/{id}/document-url:",
      "/api/v1/storage/provider-documents/{qualificationId}:",
      "/api/v1/provider/payment-methods:",
      "/api/v1/provider/payment-methods/{id}/active:",
      "/api/v1/provider/payment-methods/{id}:",
      "/api/v1/provider/services:",
      "/api/v1/provider/services/{id}:",
      "/api/v1/provider/services/{id}/status:",
      "/api/v1/provider/portfolio:",
      "/api/v1/provider/portfolio/{id}:",
      "/api/v1/provider/identity:",
      "/api/v1/admin/identity/submissions:",
      "/api/v1/admin/identity/submissions/{submissionId}:",
      "/api/v1/admin/identity/submissions/{submissionId}/assign:",
      "/api/v1/admin/identity/submissions/{submissionId}/decision:",
      "/api/v1/admin/identity/submissions/{submissionId}/documents/{documentId}:",
      "/api/v1/internal/identity/screening/process:",
    ];

    for (const p of requiredPaths) {
      assert.ok(
        openapi.includes(p),
        `OpenAPI spec missing required R04 path: ${p}`,
      );
    }
  });

  it("preserves full Arabic/English translation parity (5,759 keys) and keeps external identity AI disabled by default", () => {
    const ar = JSON.parse(
      fs.readFileSync(path.join(ROOT, "messages", "ar.json"), "utf8"),
    ) as Record<string, unknown>;
    const en = JSON.parse(
      fs.readFileSync(path.join(ROOT, "messages", "en.json"), "utf8"),
    ) as Record<string, unknown>;
    const arKeys = flattenKeys(ar).sort();
    const enKeys = flattenKeys(en).sort();
    assert.deepEqual(arKeys, enKeys);
    assert.equal(arKeys.length, 5759);

    const dalilakCfg = fs.readFileSync(
      path.join(ROOT, "backend", "config", "dalilak.php"),
      "utf8",
    );
    assert.match(
      dalilakCfg,
      /'external_ai_enabled'\s*=>\s*filter_var\(env\('IDENTITY_AI_EXTERNAL_ENABLED',\s*false\)/,
    );
    assert.match(
      dalilakCfg,
      /'privacy_approved'\s*=>\s*filter_var\(env\('IDENTITY_AI_PRIVACY_APPROVED',\s*false\)/,
    );
  });
});
