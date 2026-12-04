import { NextResponse } from "next/server";

import { getCurrentAuthUser } from "@/features/authentication/queries";
import { getAuthoritativeProviderReadinessForUser } from "@/features/providers/server/readiness-server";
import { isSupabaseConfigured } from "@/lib/env";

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
