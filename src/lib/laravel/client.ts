import "server-only";

import { getLaravelApiConfig } from "@/lib/env";
import {
  sanitizeSensitiveExtra,
  scrubSensitiveText,
} from "@/lib/errors/error-logger";
import {
  getLocalizedLaravelErrorMessage,
  normalizeUpstreamErrorEnvelope,
} from "./errors";
import { resolvePreferredLocale, resolveSafeRequestId } from "./headers";
import type {
  LaravelApiFailure,
  LaravelApiResult,
  LaravelFetchOptions,
} from "./types";

function assertServerOnlyContext(): void {
  if (typeof window !== "undefined") {
    throw new Error(
      "Security Violation: Next.js Laravel BFF client cannot be imported or executed in client-side bundles.",
    );
  }
}

function validateRelativeApiPath(path: string): string {
  const trimmed = path.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("://") ||
    /[\r\n\0]/.test(trimmed)
  ) {
    throw new Error("Invalid Laravel API path: must be a safe relative path starting with '/'.");
  }
  return trimmed;
}

function parseRetryAfterSeconds(raw: string | null): number | undefined {
  if (!raw) return undefined;
  const parsed = Number(raw.trim());
  if (Number.isFinite(parsed) && parsed >= 0) {
    return Math.ceil(parsed);
  }
  return undefined;
}

function logSanitizedTransportError(
  event: string,
  details: Record<string, unknown>,
): void {
  const safeDetails = sanitizeSensitiveExtra(details) ?? {};
  console.error(
    `[DalilakBFF] ${scrubSensitiveText(event, 160)}`,
    safeDetails,
  );
}

function buildFailure(params: {
  status: number;
  code: string;
  locale: "ar" | "en";
  requestId: string;
  headers?: Headers;
  retryAfterSeconds?: number;
}): LaravelApiFailure {
  const { status, code, locale, requestId, headers, retryAfterSeconds } = params;
  return {
    ok: false,
    status,
    requestId,
    ...(headers ? { headers } : {}),
    error: {
      code,
      message: getLocalizedLaravelErrorMessage(code, status, locale),
      status,
      requestId,
      ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
    },
  };
}

/**
 * Central typed server-only Next.js BFF transport for the versioned Laravel API.
 *
 * Guarantees:
 * - Strictly server-only (`import "server-only"` + runtime browser guard).
 * - Per-request timeout via `AbortSignal.timeout`.
 * - Always `cache: "no-store"` and `redirect: "error"`.
 * - Forwards safe `X-Request-Id`, normalized `Accept-Language`, and optional
 *   HttpOnly session token as `Authorization: Bearer <token>`.
 * - Enforces request payload byte limits and normalizes all Arabic/English
 *   errors & validation `fieldErrors` without leaking secrets or stack traces.
 */
export async function laravelFetch<TData>(
  path: string,
  options: LaravelFetchOptions = {},
): Promise<LaravelApiResult<TData>> {
  assertServerOnlyContext();

  const config = getLaravelApiConfig();
  const locale = resolvePreferredLocale(options.locale);
  const requestId = resolveSafeRequestId(options.requestId);
  const method = options.method ?? "GET";
  const safePath = validateRelativeApiPath(path);

  const baseUrl = (options.baseUrlOverride ?? config.baseUrl)?.replace(/\/+$/, "") ?? null;
  if (!baseUrl) {
    return buildFailure({
      status: 503,
      code: "LARAVEL_API_NOT_CONFIGURED",
      locale,
      requestId,
    });
  }

  let serializedBody: string | FormData | undefined;
  const isFormData =
    typeof FormData !== "undefined" && options.body instanceof FormData;

  if (options.body !== undefined) {
    if (isFormData) {
      serializedBody = options.body as FormData;
    } else {
      const jsonBody = JSON.stringify(options.body);
      const maxBytes = options.maxBodyBytes ?? config.maxRequestBytes;
      const byteLength = Buffer.byteLength(jsonBody, "utf8");
      if (byteLength > maxBytes) {
        return buildFailure({
          status: 413,
          code: "PAYLOAD_TOO_LARGE",
          locale,
          requestId,
        });
      }
      serializedBody = jsonBody;
    }
  }

  const headers = new Headers({
    Accept: "application/json",
    "Accept-Language": locale,
    "X-Request-Id": requestId,
  });

  if (serializedBody !== undefined && !isFormData) {
    headers.set("Content-Type", "application/json");
  }

  if (options.headers) {
    for (const [k, v] of Object.entries(options.headers)) {
      if (v !== undefined) {
        headers.set(k, v);
      }
    }
  }

  const bearerToken = options.bearerToken?.trim();
  if (bearerToken) {
    headers.set("Authorization", `Bearer ${bearerToken}`);
  }

  const internalToken = options.internalToken?.trim();
  if (internalToken) {
    headers.set("X-Internal-Token", internalToken);
  }

  const timeoutMs =
    typeof options.timeoutMs === "number" && Number.isFinite(options.timeoutMs)
      ? Math.min(30_000, Math.max(500, Math.trunc(options.timeoutMs)))
      : config.timeoutMs;

  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = options.signal
    ? AbortSignal.any([options.signal, timeoutSignal])
    : timeoutSignal;

  const targetUrl = `${baseUrl}${safePath}`;
  const doFetch = options.fetchImpl ?? fetch;

  let response: Response;
  try {
    response = await doFetch(targetUrl, {
      method,
      headers,
      ...(serializedBody !== undefined ? { body: serializedBody } : {}),
      cache: "no-store",
      redirect: "error",
      signal,
    });
  } catch (error) {
    const errName = error instanceof Error ? error.name : "Error";
    const errMessage = error instanceof Error ? error.message : String(error);
    const isTimeout =
      errName === "TimeoutError" ||
      (errName === "AbortError" && timeoutSignal.aborted);

    logSanitizedTransportError("Laravel upstream request failed", {
      path: safePath,
      method,
      requestId,
      errorName: errName,
      errorMessage: errMessage,
      timedOut: isTimeout,
    });

    return buildFailure({
      status: isTimeout ? 504 : 503,
      code: isTimeout ? "TIMEOUT" : "UPSTREAM_UNAVAILABLE",
      locale,
      requestId,
    });
  }

  const upstreamRequestId = resolveSafeRequestId(
    response.headers.get("x-request-id") ?? requestId,
  );
  const retryAfterSeconds = parseRetryAfterSeconds(
    response.headers.get("retry-after"),
  );

  let parsedBody: unknown;
  try {
    const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
    if (!contentType.includes("application/json")) {
      throw new Error("Non-JSON upstream response");
    }
    parsedBody = await response.json();
  } catch (error) {
    logSanitizedTransportError("Laravel upstream returned non-JSON body", {
      path: safePath,
      method,
      status: response.status,
      requestId: upstreamRequestId,
      errorMessage: error instanceof Error ? error.message : "parse_failed",
    });

    return buildFailure({
      status: response.status >= 400 ? response.status : 502,
      code: "INVALID_UPSTREAM_RESPONSE",
      locale,
      requestId: upstreamRequestId,
      headers: response.headers,
      retryAfterSeconds,
    });
  }

  if (!response.ok) {
    const normalized = normalizeUpstreamErrorEnvelope({
      status: response.status,
      payload: parsedBody,
      locale,
      requestId: upstreamRequestId,
      retryAfterSeconds,
    });

    if (response.status >= 500) {
      logSanitizedTransportError("Laravel upstream returned 5xx error", {
        path: safePath,
        method,
        status: response.status,
        code: normalized.code,
        requestId: upstreamRequestId,
      });
    }

    return {
      ok: false,
      status: response.status,
      error: normalized,
      requestId: upstreamRequestId,
      headers: response.headers,
    };
  }

  // Unwrap standard Dalilak envelope `{ success: true, data: ... }` cleanly
  const record =
    parsedBody && typeof parsedBody === "object" && !Array.isArray(parsedBody)
      ? (parsedBody as Record<string, unknown>)
      : null;

  if (!record || record.success !== true || !("data" in record)) {
    logSanitizedTransportError("Laravel upstream envelope missing success/data", {
      path: safePath,
      method,
      status: response.status,
      requestId: upstreamRequestId,
    });

    return buildFailure({
      status: 502,
      code: "INVALID_UPSTREAM_RESPONSE",
      locale,
      requestId: upstreamRequestId,
      headers: response.headers,
    });
  }

  return {
    ok: true,
    status: response.status,
    data: record.data as TData,
    requestId: upstreamRequestId,
    headers: response.headers,
  };
}
