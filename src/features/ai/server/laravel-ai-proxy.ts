import "server-only";

import { NextResponse, type NextRequest } from "next/server";

import { AiServiceError } from "@/lib/ai";
import { getLaravelApiConfig } from "@/lib/env";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import type { Locale } from "@/types";
import { buildAiErrorResponse } from "./http-response";

const ALLOWED_FORWARD_HEADERS = [
  "content-type",
  "x-ratelimit-limit",
  "x-ratelimit-remaining",
  "x-ratelimit-reset",
  "retry-after",
  "x-accel-buffering",
] as const;

function sanitizeForwardPath(apiPath: string): string {
  const trimmed = apiPath.trim();
  if (
    !trimmed.startsWith("/api/v1/ai/") ||
    trimmed.includes("..") ||
    trimmed.includes("://") ||
    /[\r\n\0]/.test(trimmed)
  ) {
    throw new AiServiceError({
      code: "AI_INVALID_INPUT",
      message: "Invalid Laravel AI endpoint path.",
    });
  }
  return trimmed;
}

/**
 * Server-only Next.js BFF -> Laravel `/api/v1/ai/*` proxy (`R09`).
 *
 * Security & Streaming Guarantees:
 * - Reads HttpOnly `dalilak_session` token server-side ONLY (never exposed to browser).
 * - Never exposes `AI_API_KEY` or upstream credentials to browsers or Flutter.
 * - Forwards both JSON and real-time `application/x-ndjson` streams with `X-Accel-Buffering: no`,
 *   `Cache-Control: no-store`, rate-limit headers, and client abort signal propagation.
 * - Zero silent fallback to Supabase or local TS AI execution when enabled.
 */
export async function proxyAiRequestToLaravel(params: {
  request: NextRequest;
  apiPath: string;
  method: "GET" | "POST" | "DELETE";
  body?: unknown;
  locale?: Locale;
  isStreaming?: boolean;
}): Promise<Response> {
  const locale: Locale = params.locale === "en" ? "en" : "ar";

  try {
    const config = getLaravelApiConfig();
    if (!config.baseUrl) {
      return buildAiErrorResponse(
        new AiServiceError({
          code: "AI_NOT_CONFIGURED",
          message: "Laravel AI backend base URL is not configured.",
        }),
        locale,
      );
    }

    const safePath = sanitizeForwardPath(params.apiPath);
    const targetUrl = `${config.baseUrl}${safePath}`;
    const sessionToken = await getLaravelSessionToken();

    const headers: Record<string, string> = {
      Accept: params.isStreaming
        ? "application/x-ndjson, application/json"
        : "application/json",
      "Accept-Language": locale,
    };

    if (sessionToken) {
      headers.Authorization = `Bearer ${sessionToken}`;
    }

    const forwardedFor = params.request.headers.get("x-forwarded-for");
    const realIp = params.request.headers.get("x-real-ip");
    if (forwardedFor) {
      headers["X-Forwarded-For"] = forwardedFor;
    }
    if (realIp) {
      headers["X-Real-IP"] = realIp;
    }

    let serializedBody: string | undefined;
    if (params.method === "POST") {
      headers["Content-Type"] = "application/json";
      serializedBody = JSON.stringify(params.body ?? {});
    }

    // Allow generous timeout for multi-round LLM streaming turns while honoring client abort
    const timeoutMs = params.isStreaming
      ? Math.max(config.timeoutMs, 55_000)
      : Math.max(config.timeoutMs, 35_000);
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const combinedSignal =
      typeof AbortSignal.any === "function"
        ? AbortSignal.any([timeoutSignal, params.request.signal])
        : timeoutSignal;

    const upstream = await fetch(targetUrl, {
      method: params.method,
      headers,
      body: serializedBody,
      cache: "no-store",
      signal: combinedSignal,
    });

    const outHeaders = new Headers();
    outHeaders.set("Cache-Control", "no-store");
    for (const hName of ALLOWED_FORWARD_HEADERS) {
      const val = upstream.headers.get(hName);
      if (val) {
        outHeaders.set(hName, val);
      }
    }

    const contentType = (upstream.headers.get("content-type") ?? "").toLowerCase();
    if (contentType.includes("application/x-ndjson") && upstream.body) {
      outHeaders.set("Content-Type", "application/x-ndjson; charset=utf-8");
      outHeaders.set("X-Accel-Buffering", "no");
      return new Response(upstream.body, {
        status: upstream.status,
        headers: outHeaders,
      });
    }

    const rawText = await upstream.text();
    try {
      const parsed = JSON.parse(rawText) as unknown;
      return NextResponse.json(parsed, {
        status: upstream.status,
        headers: Object.fromEntries(outHeaders.entries()),
      });
    } catch {
      return buildAiErrorResponse(
        new AiServiceError({
          code: "AI_UPSTREAM_ERROR",
          message: "Laravel AI backend returned non-JSON response.",
        }),
        locale,
      );
    }
  } catch (err) {
    const isAbort =
      err instanceof Error &&
      (err.name === "TimeoutError" || err.name === "AbortError");
    return buildAiErrorResponse(
      new AiServiceError({
        code: isAbort ? "AI_TIMEOUT" : "AI_NETWORK_ERROR",
        message: isAbort
          ? "Laravel AI upstream request timed out."
          : "Could not reach Laravel AI backend.",
      }),
      locale,
    );
  }
}
