import "server-only";

import { isSupabaseConfigured } from "@/lib/env";
import {
  createSupabaseAdminClient,
  isSupabaseAdminConfigured,
} from "@/lib/supabase/admin";

export interface ReconcileTrustSuccess {
  ok: true;
  reconciledUsers: number;
  batchLimit: number;
  executedAt: string;
}

export interface ReconcileTrustFailure {
  ok: false;
  code:
    | "SUPABASE_NOT_CONFIGURED"
    | "MIGRATION_REQUIRED"
    | "EXECUTION_FAILED";
  message: string;
}

/**
 * Server-only idempotent reconciliation runner for expired temporary trust
 * restrictions and expired violation points.
 * NEVER lifts independent manual security suspensions.
 */
export async function runReconcileTrustEnforcementJob(options?: {
  batchLimit?: number;
}): Promise<ReconcileTrustSuccess | ReconcileTrustFailure> {
  if (!isSupabaseConfigured() || !isSupabaseAdminConfigured()) {
    return {
      ok: false,
      code: "SUPABASE_NOT_CONFIGURED",
      message: "Supabase server administration credentials are not configured.",
    };
  }

  const batchLimit = Math.min(
    250,
    Math.max(1, Math.trunc(options?.batchLimit ?? 100)),
  );
  const adminClient = createSupabaseAdminClient();

  try {
    const { data, error } = await adminClient.rpc(
      "reconcile_expired_trust_enforcements",
      { p_batch_limit: batchLimit },
    );

    if (error) {
      if (error.code === "PGRST202" || error.code === "42883") {
        return {
          ok: false,
          code: "MIGRATION_REQUIRED",
          message: "WP06 database migration (058) has not been applied yet.",
        };
      }
      return {
        ok: false,
        code: "EXECUTION_FAILED",
        message: "Failed to reconcile expired trust enforcements.",
      };
    }

    const payload = (data ?? {}) as {
      reconciled_users?: number;
      batch_limit?: number;
      executed_at?: string;
    };

    return {
      ok: true,
      reconciledUsers: Number(payload.reconciled_users ?? 0) || 0,
      batchLimit: Number(payload.batch_limit ?? batchLimit) || batchLimit,
      executedAt:
        typeof payload.executed_at === "string"
          ? payload.executed_at
          : new Date().toISOString(),
    };
  } catch {
    return {
      ok: false,
      code: "EXECUTION_FAILED",
      message: "Unexpected error reconciling expired trust enforcements.",
    };
  }
}
