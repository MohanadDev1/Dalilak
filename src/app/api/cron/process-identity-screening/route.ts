import { NextResponse, type NextRequest } from "next/server";

import { runIdentityScreeningWorkerBatch } from "@/features/identity-verification/server/screening-worker";
import { verifyCronBearerToken } from "@/features/requests/lib/cron-auth-verify";
import { getCronSecret } from "@/lib/env";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
} as const;

async function handleScheduledIdentityScreening(request: NextRequest) {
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

  const result = await runIdentityScreeningWorkerBatch({
    includeRetentionPurge: true,
  });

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
      claimedCount: result.claimedCount,
      completedCount: result.completedCount,
      retriedCount: result.retriedCount,
      manualFallbackCount: result.manualFallbackCount,
      budgetSkippedCount: result.budgetSkippedCount,
      purgedSubmissionsCount: result.purgedSubmissionsCount,
      executedAt: result.executedAt,
    },
    { status: 200, headers: NO_STORE_HEADERS },
  );
}

export async function GET(request: NextRequest) {
  return handleScheduledIdentityScreening(request);
}

export async function POST(request: NextRequest) {
  return handleScheduledIdentityScreening(request);
}
