import { NextResponse, type NextRequest } from "next/server";

import { verifyCronBearerToken } from "@/features/requests/lib/cron-auth-verify";
import { runAutoCancelExpiredRequestsJob } from "@/features/requests/server/auto-cancel-expired-requests";
import { getCronSecret } from "@/lib/env";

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
