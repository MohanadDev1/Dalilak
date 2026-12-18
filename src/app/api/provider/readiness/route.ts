import { NextResponse } from "next/server";

import { getCurrentAuthUser } from "@/features/authentication/queries";
import type { ProviderReadinessResult } from "@/features/providers/readiness";
import { getAuthoritativeProviderReadinessForUser } from "@/features/providers/server/readiness-server";
import {
  isLaravelProviderAdapterEnabled,
  isSupabaseConfigured,
} from "@/lib/env";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, private",
} as const;

/**
 * GET `/api/provider/readiness`
 *
 * Returns the server-authoritative provider readiness evaluation for the
 * currently authenticated user. Never accepts client-supplied provider IDs,
 * percentages, or eligibility flags.
 */
export async function GET(): Promise<NextResponse> {
  if (isLaravelProviderAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: "UNAUTHORIZED",
            message: "Authentication required.",
          },
        },
        { status: 401, headers: NO_STORE_HEADERS },
      );
    }

    const res = await laravelFetch<{ readiness: ProviderReadinessResult }>(
      "/api/v1/provider/readiness",
      {
        method: "GET",
        bearerToken: token,
      },
    );

    if (!res.ok) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: res.error.code,
            message: res.error.message,
          },
        },
        {
          status: res.status >= 400 ? res.status : 500,
          headers: NO_STORE_HEADERS,
        },
      );
    }

    return NextResponse.json(
      {
        success: true,
        data: res.data.readiness,
      },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  }

  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "SUPABASE_NOT_CONFIGURED",
          message: "Service temporarily unavailable.",
        },
      },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  const user = await getCurrentAuthUser();
  if (!user) {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "UNAUTHORIZED",
          message: "Authentication required.",
        },
      },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }

  try {
    const readiness = await getAuthoritativeProviderReadinessForUser(user.id);
    return NextResponse.json(
      {
        success: true,
        data: readiness,
      },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  } catch {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "READINESS_EVALUATION_FAILED",
          message: "Unable to evaluate provider readiness right now.",
        },
      },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
