"use server";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getCurrentAuthUser } from "@/features/authentication/queries";
import type { ActionResult, AdminOverviewStats } from "@/types";
import { checkUserIsAdmin } from "../lib/admin-permissions";

/**
 * Retrieves genuine aggregated administrative metrics for the admin overview dashboard.
 * Enforces strict server-side authorization: caller must hold an active administrator role.
 */
export async function getAdminOverviewStatsAction(): Promise<
  ActionResult<AdminOverviewStats>
> {
  try {
    const user = await getCurrentAuthUser();
    if (!user) {
      return {
        success: false,
        error: {
          code: "UNAUTHORIZED",
          message: "Authentication required to access administrator metrics.",
        },
      };
    }

    const isAdmin = await checkUserIsAdmin(user.id);
    if (!isAdmin) {
      return {
        success: false,
        error: {
          code: "FORBIDDEN",
          message: "Administrator authorization required.",
        },
      };
    }

    const supabase = await createSupabaseServerClient();

    // Query exact counts from real tables in parallel
    const [
      usersResult,
      providersResult,
      verifiedProvidersResult,
      pendingProvidersResult,
      servicesResult,
      requestsResult,
      reviewsResult,
    ] = await Promise.all([
      supabase.from("profiles").select("id", { count: "exact", head: true }),
      supabase
        .from("provider_profiles")
        .select("id", { count: "exact", head: true }),
      supabase
        .from("provider_profiles")
        .select("id", { count: "exact", head: true })
        .eq("verification_status", "verified"),
      supabase
        .from("provider_profiles")
        .select("id", { count: "exact", head: true })
        .eq("verification_status", "pending"),
      supabase.from("services").select("id", { count: "exact", head: true }),
      supabase
        .from("service_requests")
        .select("id", { count: "exact", head: true }),
      supabase.from("reviews").select("id", { count: "exact", head: true }),
    ]);

    const stats: AdminOverviewStats = {
      totalUsers: usersResult.count ?? 0,
      totalProviders: providersResult.count ?? 0,
      verifiedProviders: verifiedProvidersResult.count ?? 0,
      pendingProviders: pendingProvidersResult.count ?? 0,
      totalServices: servicesResult.count ?? 0,
      totalServiceRequests: requestsResult.count ?? 0,
      totalReviews: reviewsResult.count ?? 0,
    };

    return {
      success: true,
      data: stats,
    };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Failed to load administrative overview statistics.";
    return {
      success: false,
      error: {
        code: "SERVER_ERROR",
        message,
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
    const user = await getCurrentAuthUser();
    if (!user) {
      return {
        success: false,
        error: {
          code: "UNAUTHORIZED",
          message: "Authentication required.",
        },
      };
    }

    const isAdmin = await checkUserIsAdmin(user.id);
    if (!isAdmin) {
      return {
        success: false,
        error: {
          code: "FORBIDDEN",
          message: "Administrative privileges not found.",
        },
      };
    }

    return {
      success: true,
      data: {
        isAdmin: true,
        userId: user.id,
      },
    };
  } catch (error) {
    return {
      success: false,
      error: {
        code: "SERVER_ERROR",
        message: error instanceof Error ? error.message : "Verification failed",
      },
    };
  }
}
