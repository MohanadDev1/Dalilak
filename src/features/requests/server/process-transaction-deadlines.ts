import "server-only";

import { isSupabaseConfigured } from "@/lib/env";
import {
  createSupabaseAdminClient,
  isSupabaseAdminConfigured,
} from "@/lib/supabase/admin";

const DEFAULT_BATCH_LIMIT = 100;
const MAX_BATCH_LIMIT = 250;

interface RawDeadlineCronPayload {
  reminders_sent?: number;
  overdue_marked?: number;
  overdue_notified?: number;
  dispute_sla_overdue?: number;
  batch_limit?: number;
  executed_at?: string;
}

export interface ProcessTransactionDeadlinesSuccess {
  ok: true;
  remindersSent: number;
  overdueMarked: number;
  overdueNotified: number;
  disputeSlaOverdue: number;
  batchLimit: number;
  executedAt: string;
}

export interface ProcessTransactionDeadlinesFailure {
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

/**
 * Server-only scheduled job runner for WP04 transaction deadlines & reminders.
 *
 * Security & Safety Guarantees:
 * - Strictly `server-only` (never importable from client components or browser code).
 * - Invokes `public.process_transaction_deadlines_and_reminders` via `service_role`.
 * - Bounded batch size + `FOR UPDATE SKIP LOCKED` inside Postgres for concurrency safety.
 * - Deduplicates reminders via `public.request_deadline_reminders` unique index.
 * - NEVER auto-completes an order and NEVER confiscates funds or imposes penalties.
 */
export async function runProcessTransactionDeadlinesJob(options?: {
  batchLimit?: number;
}): Promise<
  ProcessTransactionDeadlinesSuccess | ProcessTransactionDeadlinesFailure
> {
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

  const adminClient = createSupabaseAdminClient();

  try {
    const { data, error } = await adminClient.rpc(
      "process_transaction_deadlines_and_reminders",
      { p_batch_limit: batchLimit },
    );

    if (error) {
      if (isMissingRpcError(error)) {
        return {
          ok: false,
          code: "MIGRATION_REQUIRED",
          message:
            "WP04 database migration (056) has not been applied yet on this database.",
        };
      }
      return {
        ok: false,
        code: "EXECUTION_FAILED",
        message: "Failed to process transaction deadlines and reminders.",
      };
    }

    const payload = (data ?? {}) as RawDeadlineCronPayload;
    return {
      ok: true,
      remindersSent: Number(payload.reminders_sent ?? 0) || 0,
      overdueMarked: Number(payload.overdue_marked ?? 0) || 0,
      overdueNotified: Number(payload.overdue_notified ?? 0) || 0,
      disputeSlaOverdue: Number(payload.dispute_sla_overdue ?? 0) || 0,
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
      message: "Unexpected error while processing transaction deadlines.",
    };
  }
}
