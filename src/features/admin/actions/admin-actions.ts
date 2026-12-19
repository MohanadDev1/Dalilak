"use server";

import { isLaravelR08AdapterEnabled, isSupabaseConfigured } from "@/lib/env";
import type { ActionResult, AdminOverviewStats } from "@/types";
import { getAuthorizedAdminContext } from "../lib/admin-permissions";
import { getCachedAdminOverviewStats } from "../lib/admin-shell-queries";

/**
 * Retrieves genuine aggregated administrative metrics for the admin overview dashboard
 * via the per-request memoized `public.get_admin_platform_stats()` RPC.
 *
 * Enforces strict server-side authorization and explicitly propagates failures
 * instead of silently masking backend errors as zeros.
 */
export async function getAdminOverviewStatsAction(): Promise<
  ActionResult<AdminOverviewStats>
> {
  try {
    if (!isLaravelR08AdapterEnabled() && !isSupabaseConfigured()) {
      return {
        success: false,
        error: {
          code: "SUPABASE_NOT_CONFIGURED",
          message: "Database service is not configured.",
        },
      };
    }

    const auth = await getAuthorizedAdminContext();
    if (!auth.ok) {
      return {
        success: false,
        error:
          auth.reason === "unauthenticated"
            ? {
                code: "UNAUTHORIZED",
                message: "Authentication required to access administrator metrics.",
              }
            : {
                code: "FORBIDDEN",
                message: "Administrator authorization required.",
              },
      };
    }

    const statsRes = await getCachedAdminOverviewStats();
    if (!statsRes.ok) {
      return {
        success: false,
        error: {
          code: statsRes.code,
          message: "Failed to load administrative overview statistics.",
        },
      };
    }

    return {
      success: true,
      data: statsRes.stats,
    };
  } catch {
    return {
      success: false,
      error: {
        code: "SERVER_ERROR",
        message: "Failed to load administrative overview statistics.",
      },
    };
  }
}

/**
 * Server Action to verify current user's administrative clearance.
 */
export async function verifyAdminAccessAction(): Promise<
  ActionResult<{ isAdmin: boolean; userId: string }>
> {
  try {
    const auth = await getAuthorizedAdminContext();
    if (!auth.ok) {
      return {
        success: false,
        error:
          auth.reason === "unauthenticated"
            ? {
                code: "UNAUTHORIZED",
                message: "Authentication required.",
              }
            : {
                code: "FORBIDDEN",
                message: "Administrative privileges not found.",
              },
      };
    }

    return {
      success: true,
      data: {
        isAdmin: true,
        userId: auth.admin.userId,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: "SERVER_ERROR",
        message: "Verification failed.",
      },
    };
  }
}
