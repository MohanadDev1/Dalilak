import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  AppClientError,
  classifyClientError,
  getErrorTranslationKey,
  isSafeUserMessage,
  resolveUserFacingErrorMessage,
} from "@/lib/errors/classify-error";

describe("classifyClientError", () => {
  it("preserves explicit AppClientError kind, statusCode, and code", () => {
    const err = new AppClientError("custom", {
      kind: "forbidden",
      statusCode: 403,
      code: "ADMIN_ONLY",
    });

    const result = classifyClientError(err);
    assert.equal(result.kind, "forbidden");
    assert.equal(result.statusCode, 403);
    assert.equal(result.code, "ADMIN_ONLY");
    assert.equal(result.isRetryable, false);
    assert.equal(result.requiresReauth, false);
  });

  it("classifies dynamic chunk loading errors and flags reload", () => {
    const err = new Error("Loading chunk 42 failed after deployment.");
    err.name = "ChunkLoadError";

    const result = classifyClientError(err);
    assert.equal(result.kind, "chunk_load");
    assert.equal(result.isRetryable, true);
    assert.equal(result.requiresReload, true);
  });

  it("classifies network and timeout errors accurately", () => {
    const networkResult = classifyClientError(new TypeError("Failed to fetch"));
    assert.equal(networkResult.kind, "network");
    assert.equal(networkResult.isRetryable, true);

    const timeoutByStatus = classifyClientError(new Error("Gateway"), {
      statusCode: 504,
    });
    assert.equal(timeoutByStatus.kind, "timeout");
    assert.equal(timeoutByStatus.isRetryable, true);

    const timeoutByCode = classifyClientError({
      message: "aborted",
      code: "TIMEOUT",
    });
    assert.equal(timeoutByCode.kind, "timeout");
  });

  it("classifies auth, permission, not-found, validation, and server errors", () => {
    const expired = classifyClientError(new Error("JWT expired"));
    assert.equal(expired.kind, "session_expired");
    assert.equal(expired.requiresReauth, true);

    const forbidden = classifyClientError(
      new Error("new row violates row-level security policy"),
    );
    assert.equal(forbidden.kind, "forbidden");

    const notFound = classifyClientError(new Error("PGRST116: no rows returned"));
    assert.equal(notFound.kind, "not_found");

    const validation = classifyClientError(new Error("bad request"), {
      statusCode: 422,
    });
    assert.equal(validation.kind, "validation");

    const server = classifyClientError({ message: "boom", digest: "12345" });
    assert.equal(server.kind, "server");
    assert.equal(server.digest, "12345");
    assert.equal(server.isRetryable, true);
  });

  it("falls back to unexpected for unknown errors", () => {
    const result = classifyClientError("something vague");
    assert.equal(result.kind, "unexpected");
    assert.equal(result.isRetryable, true);
  });
});

describe("isSafeUserMessage & resolveUserFacingErrorMessage", () => {
  it("accepts concise Arabic and English user messages", () => {
    assert.equal(isSafeUserMessage("تم حفظ التغييرات بنجاح."), true);
    assert.equal(isSafeUserMessage("Please select a valid category."), true);
  });

  it("rejects technical leaks, stack traces, SQL errors, and oversized text", () => {
    assert.equal(isSafeUserMessage(""), false);
    assert.equal(isSafeUserMessage(null), false);
    assert.equal(isSafeUserMessage("a".repeat(321)), false);
    assert.equal(
      isSafeUserMessage("TypeError: Cannot read properties of undefined"),
      false,
    );
    assert.equal(
      isSafeUserMessage("PGRST116 violates unique constraint profiles_pkey"),
      false,
    );
    assert.equal(
      isSafeUserMessage("Error happened\n  at renderComponent (app.js:12:4)"),
      false,
    );
    assert.equal(isSafeUserMessage("NEXT_REDIRECT /login"), false);
  });

  it("uses safe domainMessage and strips unsafe technical domainMessage", () => {
    const safe = resolveUserFacingErrorMessage(new Error("ignored"), "en", {
      domainMessage: "Your receipt is currently under review.",
    });
    assert.equal(safe, "Your receipt is currently under review.");

    const sanitized = resolveUserFacingErrorMessage(
      new Error("Failed to fetch"),
      "ar",
      {
        domainMessage: "Supabase postgres SQLSTATE 42501 permission denied",
      },
    );
    assert.ok(sanitized.includes("الإنترنت"));
    assert.equal(sanitized.toLowerCase().includes("postgres"), false);
  });

  it("honors explicit fallback for unexpected errors and maps translation keys", () => {
    const fallbackMsg = resolveUserFacingErrorMessage({}, "en", {
      fallback: "Custom safe fallback.",
    });
    assert.equal(fallbackMsg, "Custom safe fallback.");

    assert.equal(getErrorTranslationKey("network"), "networkError");
    assert.equal(getErrorTranslationKey("session_expired"), "sessionExpiredError");
    assert.equal(getErrorTranslationKey("chunk_load"), "chunkLoadDescription");
    assert.equal(getErrorTranslationKey("unexpected"), "unexpectedError");
  });
});
