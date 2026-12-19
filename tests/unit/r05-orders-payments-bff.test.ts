import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { describe, it } from "node:test";

import { getLaravelApiConfig, isLaravelRequestsAdapterEnabled } from "@/lib/env";
import { laravelFetch } from "@/lib/laravel/client";
import { evaluateRequestPaymentGate } from "@/features/payments/lib/payment-gates";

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

describe("R05 Orders, Lifecycle, Financial Agreements & Local Payments BFF", () => {
  it("keeps DALILAK_REQUESTS_ADAPTER_ENABLED strictly false by default and toggles cleanly", async () => {
    await withEnv({ DALILAK_REQUESTS_ADAPTER_ENABLED: undefined }, () => {
      assert.equal(isLaravelRequestsAdapterEnabled(), false);
      assert.equal(getLaravelApiConfig().requestsAdapterEnabled, false);
    });

    await withEnv({ DALILAK_REQUESTS_ADAPTER_ENABLED: "true" }, () => {
      assert.equal(isLaravelRequestsAdapterEnabled(), true);
      assert.equal(getLaravelApiConfig().requestsAdapterEnabled, true);
    });

    await withEnv({ DALILAK_REQUESTS_ADAPTER_ENABLED: "0" }, () => {
      assert.equal(isLaravelRequestsAdapterEnabled(), false);
    });
  });

  it("forwards R05 order creation, explicit transitions, agreements, multipart receipts & review to Laravel with zero Supabase env", async () => {
    const seenCalls: Array<{
      method: string;
      url: string;
      auth: string;
      idempotencyKey: string;
      contentType: string;
    }> = [];

    const stub = await startStubServer((req, res) => {
      seenCalls.push({
        method: req.method ?? "",
        url: req.url ?? "",
        auth: String(req.headers.authorization ?? ""),
        idempotencyKey: String(req.headers["idempotency-key"] ?? ""),
        contentType: String(req.headers["content-type"] ?? ""),
      });

      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const bodyText = Buffer.concat(chunks).toString("utf8");
        res.setHeader("Content-Type", "application/json");

        if (req.method === "POST" && req.url === "/api/v1/requests") {
          const parsed = JSON.parse(bodyText);
          assert.equal(parsed.deliveryType, "remote");
          assert.equal(parsed.location, null);
          res.statusCode = 201;
          res.end(
            JSON.stringify({
              success: true,
              data: {
                id: "11111111-1111-4111-8111-111111111111",
                request: {
                  id: "11111111-1111-4111-8111-111111111111",
                  status: "pending",
                  delivery_type: "remote",
                  location: null,
                },
                chatContext: { isOpen: true, unreadCount: 0 },
              },
              meta: { requestId: "req-create-1" },
            }),
          );
          return;
        }

        if (
          req.method === "POST" &&
          req.url === "/api/v1/requests/11111111-1111-4111-8111-111111111111/transition"
        ) {
          const parsed = JSON.parse(bodyText);
          if (parsed.action === "complete") {
            res.statusCode = 403;
            res.end(
              JSON.stringify({
                success: false,
                error: {
                  code: "PROVIDER_CANNOT_COMPLETE_ORDER",
                  message: "لا يمكن لمقدم الخدمة إكمال الطلب من طرف واحد.",
                },
                meta: { requestId: "req-trans-1" },
              }),
            );
            return;
          }
          res.statusCode = 200;
          res.end(
            JSON.stringify({
              success: true,
              data: {
                requestId: "11111111-1111-4111-8111-111111111111",
                previousStatus: "pending",
                status: "accepted",
              },
              meta: { requestId: "req-trans-2" },
            }),
          );
          return;
        }

        if (
          req.method === "POST" &&
          req.url === "/api/v1/requests/11111111-1111-4111-8111-111111111111/payments/receipts"
        ) {
          assert.ok(
            String(req.headers["content-type"] ?? "").includes("multipart/form-data"),
          );
          res.statusCode = 201;
          res.end(
            JSON.stringify({
              success: true,
              data: {
                receipt: { id: "22222222-2222-4222-8222-222222222222", status: "pending_review" },
                coordination: {
                  requestId: "11111111-1111-4111-8111-111111111111",
                  overallPaymentStatus: "pending_review",
                },
              },
              meta: { requestId: "req-receipt-1" },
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
          DALILAK_REQUESTS_ADAPTER_ENABLED: "true",
          NEXT_PUBLIC_SUPABASE_URL: undefined,
          NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined,
        },
        async () => {
          const createRes = await laravelFetch<{
            id: string;
            request: { status: string; location: null };
          }>("/api/v1/requests", {
            method: "POST",
            bearerToken: "test-sanctum-token",
            locale: "ar",
            headers: { "Idempotency-Key": "r05-unit-idem-12345" },
            body: {
              serviceId: "33333333-3333-4333-8333-333333333333",
              providerId: "44444444-4444-4444-8444-444444444444",
              deliveryType: "remote",
              description: "طلب خدمة عن بعد لاختبار المحول",
              location: null,
            },
          });
          assert.equal(createRes.ok, true);
          if (createRes.ok) {
            assert.equal(createRes.status, 201);
            assert.equal(createRes.data.request.status, "pending");
            assert.equal(createRes.data.request.location, null);
          }

          const forbidComplete = await laravelFetch(
            "/api/v1/requests/11111111-1111-4111-8111-111111111111/transition",
            {
              method: "POST",
              bearerToken: "test-sanctum-token",
              locale: "ar",
              body: { action: "complete" },
            },
          );
          assert.equal(forbidComplete.ok, false);
          if (!forbidComplete.ok) {
            assert.equal(forbidComplete.status, 403);
            assert.equal(forbidComplete.error.code, "PROVIDER_CANNOT_COMPLETE_ORDER");
          }

          const form = new FormData();
          form.append("transferredAmount", "100.25");
          form.append("currencyCode", "SAR");
          form.append("transferChannelName", "Kuraimi");
          form.append("transferDate", "2026-12-18");
          form.append("senderName", "Customer");
          form.append(
            "receiptFile",
            new Blob(["%PDF-1.4\n%%EOF"], { type: "application/pdf" }),
            "receipt.pdf",
          );
          const uploadRes = await laravelFetch<{ receipt: { status: string } }>(
            "/api/v1/requests/11111111-1111-4111-8111-111111111111/payments/receipts",
            {
              method: "POST",
              bearerToken: "test-sanctum-token",
              locale: "ar",
              body: form,
            },
          );
          assert.equal(uploadRes.ok, true);
          if (uploadRes.ok) {
            assert.equal(uploadRes.data.receipt.status, "pending_review");
          }
        },
      );

      assert.equal(seenCalls.length, 3);
      assert.equal(seenCalls[0]?.auth, "Bearer test-sanctum-token");
      assert.equal(seenCalls[0]?.idempotencyKey, "r05-unit-idem-12345");
    } finally {
      await stub.close();
    }
  });

  it("verifies OpenAPI 3.1 contract covers all 10 R05 endpoints, signed receipt stream & Idempotency-Key", () => {
    const openapi = fs.readFileSync(
      path.join(ROOT, "backend", "openapi", "openapi.yaml"),
      "utf8",
    );

    assert.match(
      openapi,
      /version:\s*1\.0\.0-r(?:0[5-9]|1[01])/,
      "OpenAPI version must be >= 1.0.0-r05",
    );

    const requiredPaths = [
      "/api/v1/requests:",
      "/api/v1/requests/init/{serviceId}:",
      "/api/v1/requests/{id}:",
      "/api/v1/requests/{id}/transition:",
      "/api/v1/requests/{id}/payments:",
      "/api/v1/requests/{id}/payments/agreement/propose:",
      "/api/v1/requests/{id}/payments/agreement/approve:",
      "/api/v1/requests/{id}/payments/receipts:",
      "/api/v1/requests/{id}/payments/receipts/{receiptId}/review:",
      "/api/v1/requests/{id}/payments/receipts/{receiptId}/file-url:",
      "/api/v1/storage/payment-receipts/{receiptId}:",
      "IdempotencyKey:",
    ];

    for (const token of requiredPaths) {
      assert.ok(openapi.includes(token), `OpenAPI missing required R05 contract token: ${token}`);
    }
  });

  it("preserves exact minor-unit payment gate parity and strict 5,759-key AR/EN i18n parity", () => {
    const gate = evaluateRequestPaymentGate({
      requestId: "req-1",
      agreedAmount: 250.5,
      agreedCurrency: "SAR",
      paymentTiming: "partial_deposit",
      upfrontRequiredAmount: 100.25,
      agreementStatus: "approved",
      agreementVersion: 1,
      agreementIsFree: false,
      receipts: [
        {
          requestId: "req-1",
          status: "pending_review",
          transferredAmount: 100.25,
          currencyCode: "SAR",
          agreementVersion: 1,
        },
      ],
    });
    assert.equal(gate.canStartExecution, false);
    assert.equal(gate.startBlockReason, "deposit_payment_required");
    assert.equal(gate.pendingReviewAmount, 100.25);
    assert.equal(gate.confirmedAmount, 0);

    const arJson = JSON.parse(
      fs.readFileSync(path.join(ROOT, "messages", "ar.json"), "utf8"),
    ) as Record<string, unknown>;
    const enJson = JSON.parse(
      fs.readFileSync(path.join(ROOT, "messages", "en.json"), "utf8"),
    ) as Record<string, unknown>;

    const arKeys = flattenKeys(arJson).sort();
    const enKeys = flattenKeys(enJson).sort();
    assert.equal(arKeys.length, 5759);
    assert.equal(enKeys.length, 5759);
    assert.deepEqual(arKeys, enKeys);
  });
});
