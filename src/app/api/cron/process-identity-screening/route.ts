import { NextResponse, type NextRequest } from "next/server";

import { runIdentityScreeningWorkerBatch } from "@/features/identity-verification/server/screening-worker";
import { verifyCronBearerToken } from "@/features/requests/lib/cron-auth-verify";
import {
  getCronSecret,
  isLaravelProviderAdapterEnabled,
  isLaravelR07AdapterEnabled,
} from "@/lib/env";
import { laravelFetch } from "@/lib/laravel/client";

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

  if (isLaravelR07AdapterEnabled()) {
    const res = await laravelFetch<{
      claimedCount?: number;
      completedCount?: number;
      manualFallbackCount?: number;
      purgedSubmissionsCount?: number;
      executedAt?: string;
    }>("/api/v1/internal/scheduler/process-identity-screening", {
      method: "POST",
      bearerToken: expectedSecret,
      body: { includeRetentionPurge: true },
    });

    if (!res.ok) {
      return NextResponse.json(
        {
          ok: false,
          code: res.error.code,
          error: res.error.message,
        },
        {
          status: res.status >= 400 ? res.status : 503,
          headers: NO_STORE_HEADERS,
        },
      );
    }

    return NextResponse.json(
      {
        ok: true,
        claimedCount: res.data.claimedCount ?? 0,
        completedCount: res.data.completedCount ?? 0,
        retriedCount: 0,
        manualFallbackCount: res.data.manualFallbackCount ?? 0,
        budgetSkippedCount: 0,
        purgedSubmissionsCount: res.data.purgedSubmissionsCount ?? 0,
        executedAt: res.data.executedAt ?? new Date().toISOString(),
      },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  }

  if (isLaravelProviderAdapterEnabled()) {
    const res = await laravelFetch<{
      claimed?: number;
      succeeded?: number;
      failed?: number;
      retention?: { purgedSubmissions?: number };
    }>("/api/v1/internal/identity/screening/process", {
      method: "POST",
      bearerToken: expectedSecret,
      body: { includeRetentionPurge: true },
    });

    if (!res.ok) {
      return NextResponse.json(
        {
          ok: false,
          code: res.error.code,
          error: res.error.message,
        },
        {
          status: res.status >= 400 ? res.status : 503,
          headers: NO_STORE_HEADERS,
        },
      );
    }

    return NextResponse.json(
      {
        ok: true,
        claimedCount: res.data.claimed ?? 0,
        completedCount: res.data.succeeded ?? 0,
        retriedCount: 0,
        manualFallbackCount: res.data.failed ?? 0,
        budgetSkippedCount: 0,
        purgedSubmissionsCount: res.data.retention?.purgedSubmissions ?? 0,
        executedAt: new Date().toISOString(),
      },
      { status: 200, headers: NO_STORE_HEADERS },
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
