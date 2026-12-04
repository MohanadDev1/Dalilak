"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import {
  getCurrentAuthUser,
  resolveActiveMutationUser,
} from "@/features/authentication/queries";
import { DEFAULT_LOCALE } from "@/lib/constants";
import { isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { createSupabaseServerClient } from "@/lib/supabase";
import type { ActionResult, Locale } from "@/types";
import type {
  DisputeReasonCategory,
  DisputeResolutionOutcome,
  DisputeStatus,
  OpenRequestDisputeInput,
  RequestDisputeItem,
  RequestDisputesData,
} from "@/types/dispute";
import { DISPUTE_ERROR_CODES } from "./constants";
import { openRequestDisputeSchema } from "./schemas";

interface RawDisputeRow {
  id: string;
  request_id: string;
  opened_by: string;
  opened_by_role: string;
  reason_category: string;
  summary: string;
  status: string;
  preserve_evidence_hold: boolean;
  resolution_outcome: string | null;
  resolution_note: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

function isMissingSchemaOrRpcError(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "42703" ||
    error.code === "PGRST202" ||
    error.code === "42883" ||
    Boolean(error.message?.includes("Could not find the function")) ||
    Boolean(
      error.message?.includes("relation") &&
        error.message?.includes("does not exist"),
    )
  );
}

function normalizeReasonCategory(raw: string): DisputeReasonCategory {
  if (
    raw === "delivery_quality" ||
    raw === "non_delivery" ||
    raw === "payment_disagreement" ||
    raw === "unresponsive_party"
  ) {
    return raw;
  }
  return "other";
}

function normalizeDisputeStatus(raw: string): DisputeStatus {
  if (
    raw === "open" ||
    raw === "under_review" ||
    raw === "resolved_resume" ||
    raw === "resolved_cancelled" ||
    raw === "resolved_completed" ||
    raw === "dismissed"
  ) {
    return raw;
  }
  return "open";
}

function normalizeResolutionOutcome(
  raw: string | null,
): DisputeResolutionOutcome | null {
  if (
    raw === "resume_normal_workflow" ||
    raw === "admin_cancel_order" ||
    raw === "exceptional_complete_order" ||
    raw === "dismiss_dispute"
  ) {
    return raw;
  }
  return null;
}

function revalidateDisputeRoutes(requestId: string): void {
  revalidatePath("/ar/customer/requests");
  revalidatePath("/en/customer/requests");
  revalidatePath(`/ar/customer/requests/${requestId}`);
  revalidatePath(`/en/customer/requests/${requestId}`);

  revalidatePath("/ar/provider/requests");
  revalidatePath("/en/provider/requests");
  revalidatePath(`/ar/provider/requests/${requestId}`);
  revalidatePath(`/en/provider/requests/${requestId}`);

  revalidatePath("/ar/admin/requests");
  revalidatePath("/en/admin/requests");
  revalidatePath(`/ar/admin/requests/${requestId}`);
  revalidatePath(`/en/admin/requests/${requestId}`);

  revalidatePath("/ar/admin/payments");
  revalidatePath("/en/admin/payments");
}

/**
 * Fetches dispute records and evidence-preservation hold flags for an
 * authorized transaction participant using user-scoped RLS.
 */
export async function getRequestDisputesData(
  requestId: string,
): Promise<RequestDisputesData | null> {
  if (!isSupabaseConfigured() || !requestId) {
    return null;
  }

  try {
    const user = await getCurrentAuthUser();
    if (!user) return null;

    const supabase = await createSupabaseServerClient();
    const trimmedId = requestId.trim();

    const [reqRes, disputesRes] = await Promise.all([
      supabase
        .from("service_requests")
        .select("id, has_active_dispute, evidence_preservation_hold, active_dispute_id")
        .eq("id", trimmedId)
        .maybeSingle<{
          id: string;
          has_active_dispute?: boolean | null;
          evidence_preservation_hold?: boolean | null;
          active_dispute_id?: string | null;
        }>(),
      supabase
        .from("request_disputes")
        .select(
          "id, request_id, opened_by, opened_by_role, reason_category, summary, status, preserve_evidence_hold, resolution_outcome, resolution_note, resolved_by, resolved_at, created_at, updated_at",
        )
        .eq("request_id", trimmedId)
        .order("created_at", { ascending: false }),
    ]);

    if (
      (reqRes.error && isMissingSchemaOrRpcError(reqRes.error)) ||
      (disputesRes.error && isMissingSchemaOrRpcError(disputesRes.error))
    ) {
      return {
        requestId: trimmedId,
        hasActiveDispute: false,
        evidencePreservationHold: false,
        activeDisputeId: null,
        disputes: [],
      };
    }

    if (!reqRes.data) {
      return null;
    }

    const rawDisputes = (disputesRes.data ?? []) as RawDisputeRow[];
    const actorIds = new Set<string>();
    for (const d of rawDisputes) {
      actorIds.add(d.opened_by);
      if (d.resolved_by) actorIds.add(d.resolved_by);
    }

    const actorNames = new Map<string, string | null>();
    if (actorIds.size > 0) {
      const { data: profiles } = await supabase
        .from("public_profiles")
        .select("id, full_name")
        .in("id", Array.from(actorIds));

      for (const p of (profiles ?? []) as Array<{
        id: string;
        full_name: string | null;
      }>) {
        actorNames.set(p.id, p.full_name);
      }
    }

    const disputes: RequestDisputeItem[] = rawDisputes.map((d) => ({
      id: d.id,
      requestId: d.request_id,
      openedBy: d.opened_by,
      openedByName: actorNames.get(d.opened_by) ?? null,
      openedByRole: d.opened_by_role === "provider" ? "provider" : "customer",
      reasonCategory: normalizeReasonCategory(d.reason_category),
      summary: d.summary,
      status: normalizeDisputeStatus(d.status),
      preserveEvidenceHold: Boolean(d.preserve_evidence_hold),
      resolutionOutcome: normalizeResolutionOutcome(d.resolution_outcome),
      resolutionNote: d.resolution_note,
      resolvedBy: d.resolved_by,
      resolvedByName: d.resolved_by
        ? (actorNames.get(d.resolved_by) ?? null)
        : null,
      resolvedAt: d.resolved_at,
      createdAt: d.created_at,
      updatedAt: d.updated_at,
    }));

    return {
      requestId: reqRes.data.id,
      hasActiveDispute: Boolean(reqRes.data.has_active_dispute),
      evidencePreservationHold: Boolean(reqRes.data.evidence_preservation_hold),
      activeDisputeId: reqRes.data.active_dispute_id ?? null,
      disputes,
    };
  } catch {
    return null;
  }
}

/**
 * Server Action: Customer or assigned provider opens a formal administrative
 * assistance dispute on an active post-acceptance order via `open_request_dispute`.
 *
 * Atomically sets `has_active_dispute = true` and `evidence_preservation_hold = true`,
 * pausing normal completion and protecting ephemeral chat from deletion pending review.
 */
export async function openRequestDisputeAction(
  rawInput: OpenRequestDisputeInput,
  localeInput?: Locale,
): Promise<ActionResult<RequestDisputesData>> {
  const locale = resolveSafeLocale(localeInput);
  const tReq = await getTranslations({ locale, namespace: "Requests" });

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: DISPUTE_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tReq("feedback.genericError"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    locale,
    DISPUTE_ERROR_CODES.UNAUTHORIZED,
    tReq("feedback.unauthorizedError"),
  );
  if (!auth.ok) return auth.result;

  const parsed = openRequestDisputeSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: DISPUTE_ERROR_CODES.VALIDATION_ERROR,
        message: tReq("dispute.feedback.summaryRequired"),
      },
    };
  }

  const supabase = await createSupabaseServerClient();
  const { error: rpcError } = await supabase.rpc("open_request_dispute", {
    p_request_id: parsed.data.requestId,
    p_reason_category: parsed.data.reasonCategory,
    p_summary: parsed.data.summary,
  });

  if (rpcError) {
    if (isMissingSchemaOrRpcError(rpcError)) {
      return {
        success: false,
        error: {
          code: DISPUTE_ERROR_CODES.MIGRATION_REQUIRED,
          message: tReq("dispute.feedback.migrationRequired"),
        },
      };
    }

    const msg = rpcError.message ?? "";
    if (msg.includes("DISPUTE_ALREADY_OPEN")) {
      return {
        success: false,
        error: {
          code: DISPUTE_ERROR_CODES.DISPUTE_ALREADY_OPEN,
          message: tReq("dispute.feedback.alreadyOpen"),
        },
      };
    }
    if (msg.includes("REQUEST_NOT_ELIGIBLE")) {
      return {
        success: false,
        error: {
          code: DISPUTE_ERROR_CODES.REQUEST_NOT_ELIGIBLE,
          message: tReq("dispute.feedback.requestNotEligible"),
        },
      };
    }
    if (msg.includes("DISPUTE_SUMMARY_REQUIRED")) {
      return {
        success: false,
        error: {
          code: DISPUTE_ERROR_CODES.VALIDATION_ERROR,
          message: tReq("dispute.feedback.summaryRequired"),
        },
      };
    }
    if (msg.includes("FORBIDDEN")) {
      return {
        success: false,
        error: {
          code: DISPUTE_ERROR_CODES.FORBIDDEN,
          message: tReq("feedback.unauthorizedError"),
        },
      };
    }

    return {
      success: false,
      error: {
        code: DISPUTE_ERROR_CODES.SAVE_FAILED,
        message: tReq("dispute.feedback.openFailed"),
      },
    };
  }

  revalidateDisputeRoutes(parsed.data.requestId);
  const refreshed = await getRequestDisputesData(parsed.data.requestId);
  if (!refreshed) {
    return {
      success: false,
      error: {
        code: DISPUTE_ERROR_CODES.SAVE_FAILED,
        message: tReq("feedback.genericError"),
      },
    };
  }

  return {
    success: true,
    data: refreshed,
  };
}
