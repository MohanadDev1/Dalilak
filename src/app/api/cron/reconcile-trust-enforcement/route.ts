import { NextResponse, type NextRequest } from "next/server";

import { verifyCronBearerToken } from "@/features/requests/lib/cron-auth-verify";
import { runReconcileTrustEnforcementJob } from "@/features/trust/server/reconcile-trust-enforcement";
import { getCronSecret, isLaravelR07AdapterEnabled } from "@/lib/env";
import { laravelFetch } from "@/lib/laravel/client";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
} as const;

async function handleReconcileTrust(request: NextRequest) {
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
      reconciledUsers?: number;
      batchLimit?: number;
      executedAt?: string;
    }>("/api/v1/internal/scheduler/reconcile-trust-enforcement", {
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
        reconciledUsers: res.data.reconciledUsers ?? 0,
        batchLimit: res.data.batchLimit ?? 100,
        executedAt: res.data.executedAt ?? new Date().toISOString(),
      },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  }

  const result = await runReconcileTrustEnforcementJob();
  if (!result.ok) {
    const status =
      result.code === "SUPABASE_NOT_CONFIGURED" ||
      result.code === "MIGRATION_REQUIRED"
        ? 503
        : 500;
    return NextResponse.json(
      { ok: false, code: result.code, error: result.message },
      { status, headers: NO_STORE_HEADERS },
    );
  }

  return NextResponse.json(result, { status: 200, headers: NO_STORE_HEADERS });
}

export async function GET(request: NextRequest) {
  return handleReconcileTrust(request);
}

export async function POST(request: NextRequest) {
  return handleReconcileTrust(request);
}
