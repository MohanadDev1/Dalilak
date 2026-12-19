import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { describe, it } from "node:test";

import {
  getLaravelApiConfig,
  isLaravelR07AdapterEnabled,
} from "@/lib/env";
import { laravelFetch } from "@/lib/laravel/client";
import { validateDisputeEvidenceFile } from "@/features/requests/disputes/evidence-security";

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

describe("R07 Disputes, Safety Reports, Trust Center & Local Scheduler BFF", () => {
  it("keeps DALILAK_R07_ADAPTER_ENABLED strictly opt-in (false by default)", async () => {
    await withEnv(
      {
        DALILAK_R07_ADAPTER_ENABLED: undefined,
      },
      () => {
        assert.equal(isLaravelR07AdapterEnabled(), false);
        assert.equal(getLaravelApiConfig().r07AdapterEnabled, false);
      },
    );

    await withEnv(
      {
        DALILAK_R07_ADAPTER_ENABLED: "false",
      },
      () => {
        assert.equal(isLaravelR07AdapterEnabled(), false);
      },
    );

    await withEnv(
      {
        DALILAK_R07_ADAPTER_ENABLED: "true",
      },
      () => {
        assert.equal(isLaravelR07AdapterEnabled(), true);
        assert.equal(getLaravelApiConfig().r07AdapterEnabled, true);
      },
    );
  });

  it("forwards disputes, safety reports, trust center, capability & internal scheduler calls cleanly through laravelFetch", async () => {
    const seen: Array<{ method: string; url: string; auth: string | undefined; contentType: string | undefined }> = [];

    const stub = await startStubServer((req, res) => {
      seen.push({
        method: req.method ?? "GET",
        url: req.url ?? "",
        auth: req.headers.authorization,
        contentType: req.headers["content-type"],
      });

      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        res.setHeader("Content-Type", "application/json");
        if (req.url === "/api/v1/requests/11111111-1111-4111-8111-111111111111/disputes" && req.method === "POST") {
          res.statusCode = 201;
          res.end(
            JSON.stringify({
              success: true,
              data: {
                disputeId: "22222222-2222-4222-8222-222222222222",
                caseNumber: "DSP-2026-000001",
                disputesData: {
                  requestId: "11111111-1111-4111-8111-111111111111",
                  hasActiveDispute: true,
                  evidencePreservationHold: true,
                  activeDisputeId: "22222222-2222-4222-8222-222222222222",
                  disputes: [],
                },
              },
            }),
          );
          return;
        }

        if (req.url === "/api/v1/disputes/22222222-2222-4222-8222-222222222222/evidence" && req.method === "POST") {
          res.statusCode = 201;
          res.end(
            JSON.stringify({
              success: true,
              data: {
                evidenceId: "33333333-3333-4333-8333-333333333333",
                disputesData: {
                  requestId: "11111111-1111-4111-8111-111111111111",
                  hasActiveDispute: true,
                  evidencePreservationHold: true,
                  activeDisputeId: "22222222-2222-4222-8222-222222222222",
                  disputes: [],
                },
              },
            }),
          );
          return;
        }

        if (req.url === "/api/v1/safety-reports" && req.method === "POST") {
          res.statusCode = 201;
          res.end(
            JSON.stringify({
              success: true,
              data: {
                reportId: "44444444-4444-4444-8444-444444444444",
                caseNumber: "RPT-2026-000001",
              },
            }),
          );
          return;
        }

        if (req.url === "/api/v1/trust/me" && req.method === "GET") {
          res.statusCode = 200;
          res.end(
            JSON.stringify({
              success: true,
              data: {
                trustCenter: {
                  accountStatus: "active",
                  activePoints: 0,
                  thresholds: {
                    normal_max: 9,
                    warning_max: 19,
                    targeted_restriction_max: 39,
                    transaction_restriction_max: 59,
                    temporary_suspension_max: 79,
                    elevated_review_min: 80,
                  },
                  policyVersion: 1,
                  violations: [],
                  restrictions: [],
                  providerMetrics: null,
                },
              },
            }),
          );
          return;
        }

        if (req.url === "/api/v1/trust/capability?capability=create_service_request") {
          res.statusCode = 200;
          res.end(
            JSON.stringify({
              success: true,
              data: {
                evaluation: {
                  allowed: false,
                  reasonCode: "TRUST_RESTRICTION_ACTIVE",
                  restrictionType: "restrict_new_transactions",
                  roleScope: "both",
                },
              },
            }),
          );
          return;
        }

        if (req.url === "/api/v1/internal/scheduler/cancel-expired-requests" && req.method === "POST") {
          if (req.headers.authorization !== "Bearer test-cron-secret-value-123456") {
            res.statusCode = 401;
            res.end(
              JSON.stringify({
                success: false,
                error: { code: "UNAUTHORIZED", message: "Unauthorized" },
              }),
            );
            return;
          }
          res.statusCode = 200;
          res.end(
            JSON.stringify({
              success: true,
              data: {
                job: "cancel-expired-requests",
                cancelledCount: 2,
                batchesExecuted: 1,
                hasMore: false,
                expirationDays: 30,
                executedAt: "2026-12-19T03:00:00Z",
              },
            }),
          );
          return;
        }

        res.statusCode = 404;
        res.end(JSON.stringify({ success: false, error: { code: "NOT_FOUND", message: "Not found" } }));
      });
    });

    try {
      await withEnv(
        {
          DALILAK_API_BASE_URL: stub.baseUrl,
          DALILAK_R07_ADAPTER_ENABLED: "true",
        },
        async () => {
          const openRes = await laravelFetch<{ caseNumber: string }>(
            "/api/v1/requests/11111111-1111-4111-8111-111111111111/disputes",
            {
              method: "POST",
              bearerToken: "session-token-r07",
              body: { reasonCategory: "non_delivery", summary: "Missing deliverables." },
            },
          );
          assert.equal(openRes.ok, true);
          if (openRes.ok) {
            assert.equal(openRes.data.caseNumber, "DSP-2026-000001");
          }

          const form = new FormData();
          form.set("file", new Blob(["%PDF-1.7\n%%EOF\n"], { type: "application/pdf" }), "proof.pdf");
          form.set("description", "PDF receipt proof");
          const evRes = await laravelFetch<{ evidenceId: string }>(
            "/api/v1/disputes/22222222-2222-4222-8222-222222222222/evidence",
            {
              method: "POST",
              bearerToken: "session-token-r07",
              body: form,
            },
          );
          assert.equal(evRes.ok, true);

          const reportRes = await laravelFetch<{ caseNumber: string }>("/api/v1/safety-reports", {
            method: "POST",
            bearerToken: "session-token-r07",
            body: {
              targetType: "platform_safety",
              targetId: null,
              category: "spam_or_abuse",
              description: "Suspicious message pattern reported for review.",
            },
          });
          assert.equal(reportRes.ok, true);
          if (reportRes.ok) {
            assert.equal(reportRes.data.caseNumber, "RPT-2026-000001");
          }

          const trustRes = await laravelFetch<{ trustCenter: { activePoints: number } }>("/api/v1/trust/me", {
            method: "GET",
            bearerToken: "session-token-r07",
          });
          assert.equal(trustRes.ok, true);
          if (trustRes.ok) {
            assert.equal(trustRes.data.trustCenter.activePoints, 0);
          }

          const capRes = await laravelFetch<{ evaluation: { allowed: boolean; restrictionType: string } }>(
            "/api/v1/trust/capability?capability=create_service_request",
            { method: "GET", bearerToken: "session-token-r07" },
          );
          assert.equal(capRes.ok, true);
          if (capRes.ok) {
            assert.equal(capRes.data.evaluation.allowed, false);
            assert.equal(capRes.data.evaluation.restrictionType, "restrict_new_transactions");
          }

          const badCron = await laravelFetch("/api/v1/internal/scheduler/cancel-expired-requests", {
            method: "POST",
            bearerToken: "wrong-secret",
            body: {},
          });
          assert.equal(badCron.ok, false);
          if (!badCron.ok) {
            assert.equal(badCron.status, 401);
          }

          const okCron = await laravelFetch<{ cancelledCount: number }>(
            "/api/v1/internal/scheduler/cancel-expired-requests",
            {
              method: "POST",
              bearerToken: "test-cron-secret-value-123456",
              body: {},
            },
          );
          assert.equal(okCron.ok, true);
          if (okCron.ok) {
            assert.equal(okCron.data.cancelledCount, 2);
          }
        },
      );

      assert.equal(seen.length, 7);
      assert.ok(seen[1]?.contentType?.includes("multipart/form-data"));
    } finally {
      await stub.close();
    }
  });

  it("validates dispute evidence magic bytes, anti-polyglot rules, and double extensions locally", () => {
    const pdfBytes = new TextEncoder().encode("%PDF-1.7\n1 0 obj\n%%EOF\n");
    assert.equal(
      validateDisputeEvidenceFile({
        fileName: "evidence.pdf",
        mimeType: "application/pdf",
        fileSize: pdfBytes.byteLength,
        headerBytes: pdfBytes,
      }).ok,
      true,
    );

    const exeSpoof = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);
    assert.equal(
      validateDisputeEvidenceFile({
        fileName: "receipt.pdf",
        mimeType: "application/pdf",
        fileSize: exeSpoof.byteLength,
        headerBytes: exeSpoof,
      }).ok,
      false,
    );

    assert.equal(
      validateDisputeEvidenceFile({
        fileName: "receipt.pdf.exe",
        mimeType: "application/pdf",
        fileSize: pdfBytes.byteLength,
        headerBytes: pdfBytes,
      }).ok,
      false,
    );
  });

  it("verifies closed 4-job local Laravel scheduler parity with vercel.json, OpenAPI 1.0.0-r07 & R07 adapters", () => {
    const vercelRaw = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8")) as {
      crons: Array<{ path: string; schedule: string }>;
    };
    assert.equal(vercelRaw.crons.length, 4);
    const expectedCronPaths = [
      "/api/cron/cancel-expired-requests",
      "/api/cron/process-identity-screening",
      "/api/cron/process-transaction-deadlines",
      "/api/cron/reconcile-trust-enforcement",
    ];
    for (const cronPath of expectedCronPaths) {
      assert.ok(
        vercelRaw.crons.some((c) => c.path === cronPath),
        `Missing expected cron path ${cronPath} in vercel.json`,
      );
    }

    const consolePhp = fs.readFileSync(path.join(ROOT, "backend", "routes", "console.php"), "utf8");
    for (const cmd of [
      "dalilak:jobs:cancel-expired-requests",
      "dalilak:jobs:process-identity-screening",
      "dalilak:jobs:process-transaction-deadlines",
      "dalilak:jobs:reconcile-trust-enforcement",
    ]) {
      assert.ok(consolePhp.includes(cmd), `Missing scheduled command ${cmd} in backend/routes/console.php`);
    }
    assert.ok(consolePhp.includes("withoutOverlapping"), "Scheduler must prevent overlapping runs");
    assert.ok(consolePhp.includes("onOneServer"), "Scheduler must guard single-server execution");
    assert.ok(consolePhp.includes("timezone('UTC')"), "Scheduler must run explicitly in UTC");

    const openapi = fs.readFileSync(path.join(ROOT, "backend", "openapi", "openapi.yaml"), "utf8");
    assert.match(openapi, /version:\s*1\.0\.0-r(0[7-9]|1\d)/, "OpenAPI spec must be at least 1.0.0-r07");
    for (const routePath of [
      "/api/v1/requests/{id}/disputes:",
      "/api/v1/disputes/{id}/responses:",
      "/api/v1/disputes/{id}/evidence:",
      "/api/v1/disputes/{id}/evidence/{evidenceId}/download-url:",
      "/api/v1/disputes/{id}/appeal:",
      "/api/v1/safety-reports:",
      "/api/v1/trust/me:",
      "/api/v1/trust/capability:",
      "/api/v1/trust/violations/{id}/appeal:",
      "/api/v1/internal/scheduler/{job}:",
    ]) {
      assert.ok(openapi.includes(routePath), `OpenAPI spec missing R07 endpoint ${routePath}`);
    }

    // All 4 cron route handlers forward to Laravel when DALILAK_R07_ADAPTER_ENABLED=true
    for (const job of [
      "cancel-expired-requests",
      "process-identity-screening",
      "process-transaction-deadlines",
      "reconcile-trust-enforcement",
    ]) {
      const routeSrc = fs.readFileSync(
        path.join(ROOT, "src", "app", "api", "cron", job, "route.ts"),
        "utf8",
      );
      assert.ok(
        routeSrc.includes("isLaravelR07AdapterEnabled()") &&
          routeSrc.includes(`/api/v1/internal/scheduler/${job}`),
        `Cron route ${job} must forward to Laravel R07 scheduler when enabled`,
      );
    }

    // Ensure runtime Laravel app/routes/config NEVER connects as dalilak_owner
    // (ReadinessService explicitly asserts `NOT pg_has_role(current_user, 'dalilak_owner', 'MEMBER')`)
    for (const dir of ["app", "routes", "config"]) {
      const fullDir = path.join(ROOT, "backend", dir);
      const stack = [fullDir];
      while (stack.length > 0) {
        const current = stack.pop()!;
        for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
          const entryPath = path.join(current, entry.name);
          if (entry.isDirectory()) {
            stack.push(entryPath);
          } else if (entry.name.endsWith(".php")) {
            const content = fs.readFileSync(entryPath, "utf8");
            const strippedGuard = content.replaceAll(
              "NOT pg_has_role(current_user, 'dalilak_owner', 'MEMBER')",
              "",
            );
            assert.equal(
              strippedGuard.includes("dalilak_owner"),
              false,
              `Security violation: dalilak_owner found in runtime file ${entryPath}`,
            );
          }
        }
      }
    }
  });

  it("preserves exact 5,759-key Arabic and English i18n parity without modifying existing UI assets", () => {
    const ar = JSON.parse(fs.readFileSync(path.join(ROOT, "messages", "ar.json"), "utf8")) as Record<string, unknown>;
    const en = JSON.parse(fs.readFileSync(path.join(ROOT, "messages", "en.json"), "utf8")) as Record<string, unknown>;

    const arKeys = flattenKeys(ar).sort();
    const enKeys = flattenKeys(en).sort();

    assert.equal(arKeys.length, 5759, `Expected 5759 AR i18n keys, found ${arKeys.length}`);
    assert.equal(enKeys.length, 5759, `Expected 5759 EN i18n keys, found ${enKeys.length}`);
    assert.deepEqual(arKeys, enKeys);
  });
});
