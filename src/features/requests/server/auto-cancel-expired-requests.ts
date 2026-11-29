import "server-only";

import { revalidatePath } from "next/cache";

import { DEFAULT_REQUEST_AUTO_CANCEL_DAYS } from "@/features/admin/settings/lib/request-expiration-policy";
import { isSupabaseConfigured } from "@/lib/env";
import {
  createSupabaseAdminClient,
  isSupabaseAdminConfigured,
} from "@/lib/supabase/admin";

const DEFAULT_BATCH_LIMIT = 200;
const MAX_BATCH_LIMIT = 500;
const MAX_BATCHES_PER_RUN = 10;

interface RawAutoCancelRpcResult {
  cancelled_count?: number;
  cancelled_request_ids?: string[];
  expiration_days?: number;
  cutoff_at?: string;
  batch_limit?: number;
  has_more?: boolean;
  executed_at?: string;
}

export interface AutoCancelExpiredRequestsResult {
  ok: true;
  cancelledCount: number;
  batchesExecuted: number;
  hasMore: boolean;
  expirationDays: number;
  cutoffAt: string | null;
  executedAt: string;
}

export interface AutoCancelExpiredRequestsFailure {
  ok: false;
  code:
    | "SUPABASE_NOT_CONFIGURED"
    | "MIGRATION_REQUIRED"
    | "EXECUTION_FAILED";
  message: string;
}

function isMissingRpcError(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    Boolean(error.message?.includes("Could not find the function"))
  );
}

function revalidateAffectedRequestRoutes(cancelledRequestIds: readonly string[]): void {
  try {
    revalidatePath("/ar/customer/dashboard");
    revalidatePath("/en/customer/dashboard");
    revalidatePath("/ar/account");
    revalidatePath("/en/account");
    revalidatePath("/ar/customer/requests");
    revalidatePath("/en/customer/requests");
    revalidatePath("/ar/provider/dashboard");
    revalidatePath("/en/provider/dashboard");
    revalidatePath("/ar/workspace");
    revalidatePath("/en/workspace");
    revalidatePath("/ar/provider/requests");
    revalidatePath("/en/provider/requests");
    revalidatePath("/ar/admin/dashboard");
    revalidatePath("/en/admin/dashboard");
    revalidatePath("/ar/admin/settings");
    revalidatePath("/en/admin/settings");

    // Revalidate up to 50 individual detail pages directly; larger backlogs
    // are dynamic routes anyway and refresh on navigation.
    for (const id of cancelledRequestIds.slice(0, 50)) {
      revalidatePath(`/ar/customer/requests/${id}`);
      revalidatePath(`/en/customer/requests/${id}`);
      revalidatePath(`/ar/provider/requests/${id}`);
      revalidatePath(`/en/provider/requests/${id}`);
    }
  } catch {
    // Revalidation is best-effort outside interactive render contexts.
  }
}

/**
 * Server-only scheduled job runner that invokes the concurrency-safe,
 * idempotent PostgreSQL RPC `public.cancel_expired_pending_service_requests`.
 *
 * Security:
 * - Strictly `server-only` (never importable from client code or Server Actions directly).
 * - Uses `createSupabaseAdminClient()` (`service_role`), which is the ONLY non-superuser
 *   role granted `EXECUTE` on `cancel_expired_pending_service_requests`.
 * - Loops safely in bounded batches (`FOR UPDATE SKIP LOCKED` inside Postgres) so large
 *   backlogs drain reliably without blocking concurrent provider/customer actions.
 */
export async function runAutoCancelExpiredRequestsJob(options?: {
  batchLimit?: number;
  maxBatches?: number;
}): Promise<AutoCancelExpiredRequestsResult | AutoCancelExpiredRequestsFailure> {
  if (!isSupabaseConfigured() || !isSupabaseAdminConfigured()) {
    return {
      ok: false,
      code: "SUPABASE_NOT_CONFIGURED",
      message: "Supabase server administration credentials are not configured.",
    };
  }

  const batchLimit = Math.min(
    MAX_BATCH_LIMIT,
    Math.max(1, Math.trunc(options?.batchLimit ?? DEFAULT_BATCH_LIMIT)),
  );
  const maxBatches = Math.min(
    MAX_BATCHES_PER_RUN,
    Math.max(1, Math.trunc(options?.maxBatches ?? MAX_BATCHES_PER_RUN)),
  );

  const adminClient = createSupabaseAdminClient();

  let totalCancelled = 0;
  let batchesExecuted = 0;
  let hasMore = false;
  let expirationDays = DEFAULT_REQUEST_AUTO_CANCEL_DAYS;
  let cutoffAt: string | null = null;
  let executedAt = new Date().toISOString();
  const cancelledIds: string[] = [];

  for (let batch = 0; batch < maxBatches; batch += 1) {
    const { data, error } = await adminClient.rpc(
      "cancel_expired_pending_service_requests",
      { p_batch_limit: batchLimit },
    );

    if (error) {
      if (isMissingRpcError(error)) {
        return {
          ok: false,
          code: "MIGRATION_REQUIRED",
          message:
            "Automatic cancellation database migration has not been applied yet.",
        };
      }

      return {
        ok: false,
        code: "EXECUTION_FAILED",
        message: "Automatic cancellation job failed during database execution.",
      };
    }

    const payload = (data ?? {}) as RawAutoCancelRpcResult;
    const batchCount = Number(payload.cancelled_count ?? 0);
    batchesExecuted += 1;
    totalCancelled += Number.isFinite(batchCount) ? batchCount : 0;

    if (Array.isArray(payload.cancelled_request_ids)) {
      for (const id of payload.cancelled_request_ids) {
        if (typeof id === "string" && id.length > 0) {
          cancelledIds.push(id);
        }
      }
    }

    if (typeof payload.expiration_days === "number") {
      expirationDays = payload.expiration_days;
    }
    if (typeof payload.cutoff_at === "string") {
      cutoffAt = payload.cutoff_at;
    }
    if (typeof payload.executed_at === "string") {
      executedAt = payload.executed_at;
    }

    hasMore = Boolean(payload.has_more);

    if (!hasMore || batchCount === 0) {
      break;
    }
  }

  if (totalCancelled > 0) {
    revalidateAffectedRequestRoutes(cancelledIds);
  }

  return {
    ok: true,
    cancelledCount: totalCancelled,
    batchesExecuted,
    hasMore,
    expirationDays,
    cutoffAt,
    executedAt,
  };
}
