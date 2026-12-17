import { NextResponse, type NextRequest } from "next/server";

import { isLaravelTimeAdapterEnabled } from "@/lib/env";
import { laravelFetch } from "@/lib/laravel/client";
import {
  buildPrivateNoStoreHeaders,
  resolvePreferredLocale,
  resolveSafeRequestId,
} from "@/lib/laravel/headers";
import { getLocalizedLaravelErrorMessage } from "@/lib/laravel/errors";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ISO_UTC_TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;

function isValidUtcIsoTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_UTC_TIMESTAMP_PATTERN.test(value)) {
    return false;
  }
  return Number.isFinite(Date.parse(value));
}

/**
 * Lightweight authoritative UTC server clock endpoint used by
 * `StageCountdownBanner` ONLY for resynchronization after network
 * reconnection or returning from a long background tab sleep.
 *
 * Returns zero PII, performs zero database queries, and is never cached.
 *
 * When `DALILAK_LARAVEL_TIME_ADAPTER_ENABLED=true`, delegates strictly to
 * Laravel `GET /api/v1/time` with no silent fallback, preserving the exact
 * `{ serverNow }` shape and `Cache-Control: no-store, max-age=0` headers.
 */
export async function GET(request: NextRequest) {
  const requestId = resolveSafeRequestId(request.headers.get("x-request-id"));

  if (!isLaravelTimeAdapterEnabled()) {
    return NextResponse.json(
      {
        serverNow: new Date().toISOString(),
      },
      {
        status: 200,
        headers: buildPrivateNoStoreHeaders(requestId),
      },
    );
  }

  const locale = resolvePreferredLocale(request.headers.get("accept-language"));
  const upstream = await laravelFetch<{ serverNow?: unknown }>("/api/v1/time", {
    method: "GET",
    locale,
    requestId,
    timeoutMs: 5_000,
  });

  if (!upstream.ok) {
    const status = upstream.status === 504 ? 504 : 503;
    return NextResponse.json(
      {
        error: {
          code: upstream.error.code,
          message: upstream.error.message,
        },
        requestId: upstream.requestId,
      },
      {
        status,
        headers: buildPrivateNoStoreHeaders(upstream.requestId),
      },
    );
  }

  if (!isValidUtcIsoTimestamp(upstream.data?.serverNow)) {
    return NextResponse.json(
      {
        error: {
          code: "INVALID_UPSTREAM_RESPONSE",
          message: getLocalizedLaravelErrorMessage(
            "INVALID_UPSTREAM_RESPONSE",
            502,
            locale,
          ),
        },
        requestId: upstream.requestId,
      },
      {
        status: 503,
        headers: buildPrivateNoStoreHeaders(upstream.requestId),
      },
    );
  }

  return NextResponse.json(
    {
      serverNow: upstream.data.serverNow,
    },
    {
      status: 200,
      headers: buildPrivateNoStoreHeaders(upstream.requestId),
    },
  );
}
