import { NextResponse, type NextRequest } from "next/server";

import { verifyCronBearerToken } from "@/features/requests/lib/cron-auth-verify";
import { runAutoCancelExpiredRequestsJob } from "@/features/requests/server/auto-cancel-expired-requests";
import { getCronSecret, isLaravelR07AdapterEnabled } from "@/lib/env";
import { laravelFetch } from "@/lib/laravel/client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
} as const;

async function handleScheduledAutoCancel(request: NextRequest) {
  // 1. Fail-closed verification of server-only CRON_SECRET
  const expectedSecret = getCronSecret();
  if (!expectedSecret) {
    return NextResponse.json(
      {
        ok: false,
        code: "CRON_NOT_CONFIGURED",
        error: "Scheduled job authentication secret is not configured.",
      },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  // 2. Strictly require Authorization: Bearer <CRON_SECRET> (never accept query params)
  const authHeader = request.headers.get("authorization");
  if (!verifyCronBearerToken(authHeader, expectedSecret)) {
    return NextResponse.json(
      {
        ok: false,
        code: "UNAUTHORIZED",
        error: "Unauthorized scheduled job invocation.",
      },
      {
        status: 401,
        headers: {
          ...NO_STORE_HEADERS,
          "WWW-Authenticate": 'Bearer realm="dalilak-cron"',
        },
      },
    );
  }

  if (isLaravelR07AdapterEnabled()) {
    const res = await laravelFetch<{
      cancelledCount?: number;
      batchesExecuted?: number;
      hasMore?: boolean;
      expirationDays?: number;
      cutoffAt?: string | null;
      executedAt?: string;
    }>("/api/v1/internal/scheduler/cancel-expired-requests", {
      method: "POST",
      bearerToken: expectedSecret,
      body: {},
    });

    if (!res.ok) {
      return NextResponse.json(
        { ok: false, code: res.error.code, error: res.error.message },
        {
          status: res.status >= 400 ? res.status : 503,
          headers: NO_STORE_HEADERS,
        },
      );
    }

    return NextResponse.json(
      {
        ok: true,
        cancelledCount: res.data.cancelledCount ?? 0,
        batchesExecuted: res.data.batchesExecuted ?? 1,
        hasMore: Boolean(res.data.hasMore),
        expirationDays: res.data.expirationDays ?? 30,
        cutoffAt: res.data.cutoffAt ?? null,
        executedAt: res.data.executedAt ?? new Date().toISOString(),
      },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  }

  // 3. Execute idempotent, concurrency-safe batch auto-cancellation
  const result = await runAutoCancelExpiredRequestsJob();

  if (!result.ok) {
    const status =
      result.code === "SUPABASE_NOT_CONFIGURED" ||
      result.code === "MIGRATION_REQUIRED"
        ? 503
        : 500;

    return NextResponse.json(
      {
        ok: false,
        code: result.code,
        error: result.message,
      },
      { status, headers: NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(
    {
      ok: true,
      cancelledCount: result.cancelledCount,
      batchesExecuted: result.batchesExecuted,
      hasMore: result.hasMore,
      expirationDays: result.expirationDays,
      cutoffAt: result.cutoffAt,
      executedAt: result.executedAt,
    },
    { status: 200, headers: NO_STORE_HEADERS },
  );
}

/**
 * Vercel Cron invokes scheduled endpoints with HTTP GET and
 * `Authorization: Bearer <CRON_SECRET>`.
 */
export async function GET(request: NextRequest) {
  return handleScheduledAutoCancel(request);
}

/**
 * External schedulers (e.g., GitHub Actions, server cron, Supabase pg_net)
 * may invoke this endpoint with HTTP POST and `Authorization: Bearer <CRON_SECRET>`.
 */
export async function POST(request: NextRequest) {
  return handleScheduledAutoCancel(request);
}
