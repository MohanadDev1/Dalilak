"use server";

import crypto from "node:crypto";
import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import {
  getCurrentAuthUser,
  resolveActiveMutationUser,
} from "@/features/authentication/queries";
import { DEFAULT_LOCALE } from "@/lib/constants";
import { isLaravelR07AdapterEnabled, isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
import { createSupabaseServerClient, safeRemoveStoragePaths } from "@/lib/supabase";
import type { ActionResult, Locale } from "@/types";
import type {
  DisputeAppealStatus,
  DisputeCaseEntryItem,
  DisputeCaseEvidenceItem,
  DisputeEntryType,
  DisputePriority,
  DisputeReasonCategory,
  DisputeResolutionOutcome,
  DisputeStatus,
  OpenRequestDisputeInput,
  RequestDisputeAppealInput,
  RequestDisputeItem,
  RequestDisputesData,
  SubmitDisputeResponseInput,
} from "@/types/dispute";
import {
  ALL_DISPUTE_REASON_CATEGORIES,
  DISPUTE_ERROR_CODES,
} from "./constants";
import {
  buildDisputeEvidenceStoragePath,
  DISPUTE_EVIDENCE_BUCKET,
  DISPUTE_EVIDENCE_SIGNED_URL_TTL_SECONDS,
  isValidDisputeUuid,
  validateDisputeEvidenceFile,
} from "./evidence-security";
import {
  openRequestDisputeSchema,
  requestDisputeAppealSchema,
  submitDisputeResponseSchema,
} from "./schemas";

interface RawDisputeRow {
  id: string;
  case_number?: string | null;
  request_id: string;
  opened_by: string;
  opened_by_role: string;
  reason_category: string;
  summary: string;
  status: string;
  priority?: string | null;
  preserve_evidence_hold: boolean;
  assigned_admin_id?: string | null;
  findings_summary?: string | null;
  resolution_outcome: string | null;
  resolution_note: string | null;
  participant_visible_reason?: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  appeal_eligible_until?: string | null;
  appealed_at?: string | null;
  appeal_reason?: string | null;
  appeal_status?: string | null;
  appeal_reviewer_id?: string | null;
  appeal_decision_note?: string | null;
  appeal_decided_at?: string | null;
  admin_handling_deadline_at?: string | null;
  admin_handling_overdue_at?: string | null;
  retention_release_at?: string | null;
  created_at: string;
  updated_at: string;
}

interface RawEntryRow {
  id: string;
  dispute_id: string;
  author_id: string | null;
  author_role: string;
  entry_type: string;
  visibility: string;
  body: string;
  metadata?: Record<string, unknown> | null;
  created_at: string;
}

interface RawEvidenceRow {
  id: string;
  dispute_id: string;
  request_id: string;
  uploaded_by: string;
  uploader_role: string;
  storage_path: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  description: string | null;
  visibility: string;
  created_at: string;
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
  if ((ALL_DISPUTE_REASON_CATEGORIES as readonly string[]).includes(raw)) {
    return raw as DisputeReasonCategory;
  }
  return "other";
}

function normalizeDisputeStatus(raw: string): DisputeStatus {
  const valid: readonly DisputeStatus[] = [
    "submitted",
    "open",
    "awaiting_response",
    "under_review",
    "awaiting_evidence",
    "resolved",
    "resolved_resume",
    "resolved_cancelled",
    "resolved_completed",
    "dismissed",
    "appealed",
  ];
  return (valid as readonly string[]).includes(raw)
    ? (raw as DisputeStatus)
    : "submitted";
}

function normalizePriority(raw: string | null | undefined): DisputePriority {
  if (raw === "low" || raw === "normal" || raw === "high" || raw === "urgent") {
    return raw;
  }
  return "normal";
}

function normalizeAppealStatus(
  raw: string | null | undefined,
): DisputeAppealStatus {
  if (
    raw === "none" ||
    raw === "pending" ||
    raw === "upheld" ||
    raw === "overturned"
  ) {
    return raw;
  }
  return "none";
}

function normalizeResolutionOutcome(
  raw: string | null,
): DisputeResolutionOutcome | null {
  const valid: readonly DisputeResolutionOutcome[] = [
    "request_additional_evidence",
    "return_for_revision",
    "dismiss_dispute",
    "restore_transaction",
    "resume_normal_workflow",
    "admin_cancel_order",
    "record_confirmed_settlement",
    "refer_trust_safety",
    "exceptional_complete_order",
  ];
  return raw && (valid as readonly string[]).includes(raw)
    ? (raw as DisputeResolutionOutcome)
    : null;
}

function normalizeEntryType(raw: string): DisputeEntryType {
  const valid: readonly DisputeEntryType[] = [
    "case_opened",
    "participant_response",
    "internal_note",
    "evidence_request",
    "status_change",
    "decision",
    "appeal_request",
    "appeal_decision",
  ];
  return (valid as readonly string[]).includes(raw)
    ? (raw as DisputeEntryType)
    : "participant_response";
}

function revalidateDisputeRoutes(requestId: string): void {
  revalidatePath("/ar/customer/requests");
  revalidatePath("/en/customer/requests");
  revalidatePath(`/ar/customer/requests/${requestId}`);
  revalidatePath(`/en/customer/requests/${requestId}`);
  revalidatePath(`/ar/customer/requests/${requestId}/disputes`);
  revalidatePath(`/en/customer/requests/${requestId}/disputes`);

  revalidatePath("/ar/provider/requests");
  revalidatePath("/en/provider/requests");
  revalidatePath(`/ar/provider/requests/${requestId}`);
  revalidatePath(`/en/provider/requests/${requestId}`);
  revalidatePath(`/ar/provider/requests/${requestId}/disputes`);
  revalidatePath(`/en/provider/requests/${requestId}/disputes`);

  revalidatePath("/ar/admin/requests");
  revalidatePath("/en/admin/requests");
  revalidatePath(`/ar/admin/requests/${requestId}`);
  revalidatePath(`/en/admin/requests/${requestId}`);

  revalidatePath("/ar/admin/disputes");
  revalidatePath("/en/admin/disputes");
}

/**
 * Fetches dispute cases, participant-visible timeline entries, and private
 * evidence metadata for an authorized transaction participant (RLS-enforced).
 * Never exposes `admins_only` internal notes or raw storage paths.
 */
export async function getRequestDisputesData(
  requestId: string,
): Promise<RequestDisputesData | null> {
  if (!requestId) {
    return null;
  }

  if (isLaravelR07AdapterEnabled()) {
    const trimmedId = requestId.trim();
    if (!isValidDisputeUuid(trimmedId)) {
      return null;
    }

    const token = await getLaravelSessionToken();
    if (!token) {
      return null;
    }

    const res = await laravelFetch<{ disputesData?: RequestDisputesData }>(
      `/api/v1/requests/${encodeURIComponent(trimmedId)}/disputes`,
      {
        method: "GET",
        bearerToken: token,
      },
    );

    if (!res.ok || !res.data?.disputesData) {
      return null;
    }

    return res.data.disputesData;
  }

  if (!isSupabaseConfigured()) {
    return null;
  }

  try {
    const user = await getCurrentAuthUser();
    if (!user) return null;

    const supabase = await createSupabaseServerClient();
    const trimmedId = requestId.trim();

    const [reqRes, extendedDisputesRes] = await Promise.all([
      supabase
        .from("service_requests")
        .select(
          "id, has_active_dispute, evidence_preservation_hold, active_dispute_id",
        )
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
          "id, case_number, request_id, opened_by, opened_by_role, reason_category, summary, status, priority, preserve_evidence_hold, resolution_outcome, participant_visible_reason, resolved_by, resolved_at, appeal_eligible_until, appealed_at, appeal_reason, appeal_status, appeal_reviewer_id, appeal_decision_note, appeal_decided_at, admin_handling_deadline_at, admin_handling_overdue_at, retention_release_at, created_at, updated_at",
        )
        .eq("request_id", trimmedId)
        .order("created_at", { ascending: false }),
    ]);

    if (reqRes.error && isMissingSchemaOrRpcError(reqRes.error)) {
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

    let rawDisputes: RawDisputeRow[] = [];
    if (!extendedDisputesRes.error) {
      rawDisputes = (extendedDisputesRes.data ?? []) as RawDisputeRow[];
    } else if (isMissingSchemaOrRpcError(extendedDisputesRes.error)) {
      // Graceful fallback when WP05 migration 057 has not been applied yet
      const legacyRes = await supabase
        .from("request_disputes")
        .select(
          "id, request_id, opened_by, opened_by_role, reason_category, summary, status, preserve_evidence_hold, resolution_outcome, participant_visible_reason, resolved_by, resolved_at, created_at, updated_at",
        )
        .eq("request_id", trimmedId)
        .order("created_at", { ascending: false });
      rawDisputes = legacyRes.error
        ? []
        : ((legacyRes.data ?? []) as RawDisputeRow[]);
    }

    const disputeIds = rawDisputes.map((d) => d.id);
    let rawEntries: RawEntryRow[] = [];
    let rawEvidence: RawEvidenceRow[] = [];

    if (disputeIds.length > 0) {
      const [entriesRes, evidenceRes] = await Promise.all([
        supabase
          .from("dispute_case_entries")
          .select(
            "id, dispute_id, author_id, author_role, entry_type, visibility, body, metadata, created_at",
          )
          .in("dispute_id", disputeIds)
          .eq("visibility", "participants_and_admins")
          .order("created_at", { ascending: true }),
        supabase
          .from("dispute_case_evidence")
          .select(
            "id, dispute_id, request_id, uploaded_by, uploader_role, storage_path, file_name, mime_type, file_size, description, visibility, created_at",
          )
          .in("dispute_id", disputeIds)
          .eq("visibility", "participants_and_admins")
          .order("created_at", { ascending: false }),
      ]);

      if (!entriesRes.error && Array.isArray(entriesRes.data)) {
        rawEntries = entriesRes.data as RawEntryRow[];
      }
      if (!evidenceRes.error && Array.isArray(evidenceRes.data)) {
        rawEvidence = evidenceRes.data as RawEvidenceRow[];
      }
    }

    const actorIds = new Set<string>();
    for (const d of rawDisputes) {
      actorIds.add(d.opened_by);
      if (d.resolved_by) actorIds.add(d.resolved_by);
      if (d.assigned_admin_id) actorIds.add(d.assigned_admin_id);
      if (d.appeal_reviewer_id) actorIds.add(d.appeal_reviewer_id);
    }
    for (const e of rawEntries) {
      if (e.author_id) actorIds.add(e.author_id);
    }
    for (const ev of rawEvidence) {
      actorIds.add(ev.uploaded_by);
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

    const entriesByDispute = new Map<string, DisputeCaseEntryItem[]>();
    for (const e of rawEntries) {
      const list = entriesByDispute.get(e.dispute_id) ?? [];
      list.push({
        id: e.id,
        disputeId: e.dispute_id,
        authorId: e.author_id,
        authorName: e.author_id ? (actorNames.get(e.author_id) ?? null) : null,
        authorRole:
          e.author_role === "customer" ||
          e.author_role === "provider" ||
          e.author_role === "admin"
            ? e.author_role
            : "system",
        entryType: normalizeEntryType(e.entry_type),
        visibility: "participants_and_admins",
        body: e.body,
        metadata: e.metadata ?? undefined,
        createdAt: e.created_at,
      });
      entriesByDispute.set(e.dispute_id, list);
    }

    const evidenceByDispute = new Map<string, DisputeCaseEvidenceItem[]>();
    for (const ev of rawEvidence) {
      const list = evidenceByDispute.get(ev.dispute_id) ?? [];
      list.push({
        id: ev.id,
        disputeId: ev.dispute_id,
        requestId: ev.request_id,
        uploadedBy: ev.uploaded_by,
        uploaderName: actorNames.get(ev.uploaded_by) ?? null,
        uploaderRole:
          ev.uploader_role === "provider" || ev.uploader_role === "admin"
            ? ev.uploader_role
            : "customer",
        fileName: ev.file_name,
        mimeType: ev.mime_type,
        fileSize: ev.file_size,
        description: ev.description,
        visibility: "participants_and_admins",
        createdAt: ev.created_at,
      });
      evidenceByDispute.set(ev.dispute_id, list);
    }

    const disputes: RequestDisputeItem[] = rawDisputes.map((d) => ({
      id: d.id,
      caseNumber: d.case_number || `DSP-${d.id.slice(0, 8).toUpperCase()}`,
      requestId: d.request_id,
      openedBy: d.opened_by,
      openedByName: actorNames.get(d.opened_by) ?? null,
      openedByRole: d.opened_by_role === "provider" ? "provider" : "customer",
      reasonCategory: normalizeReasonCategory(d.reason_category),
      summary: d.summary,
      status: normalizeDisputeStatus(d.status),
      priority: normalizePriority(d.priority),
      preserveEvidenceHold: Boolean(d.preserve_evidence_hold),
      assignedAdminId: d.assigned_admin_id ?? null,
      assignedAdminName: d.assigned_admin_id
        ? (actorNames.get(d.assigned_admin_id) ?? null)
        : null,
      findingsSummary: null, // Internal findings stay scoped to admin console
      resolutionOutcome: normalizeResolutionOutcome(d.resolution_outcome),
      resolutionNote: d.participant_visible_reason ?? d.resolution_note,
      participantVisibleReason:
        d.participant_visible_reason ?? d.resolution_note,
      resolvedBy: d.resolved_by,
      resolvedByName: d.resolved_by
        ? (actorNames.get(d.resolved_by) ?? null)
        : null,
      resolvedAt: d.resolved_at,
      appealEligibleUntil: d.appeal_eligible_until ?? null,
      appealedAt: d.appealed_at ?? null,
      appealReason: d.appeal_reason ?? null,
      appealStatus: normalizeAppealStatus(d.appeal_status),
      appealReviewerId: d.appeal_reviewer_id ?? null,
      appealReviewerName: d.appeal_reviewer_id
        ? (actorNames.get(d.appeal_reviewer_id) ?? null)
        : null,
      appealDecisionNote: d.appeal_decision_note ?? null,
      appealDecidedAt: d.appeal_decided_at ?? null,
      adminHandlingDeadlineAt: d.admin_handling_deadline_at ?? null,
      adminHandlingOverdueAt: d.admin_handling_overdue_at ?? null,
      retentionReleaseAt: d.retention_release_at ?? null,
      entries: entriesByDispute.get(d.id) ?? [],
      evidence: evidenceByDispute.get(d.id) ?? [],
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

export async function openRequestDisputeAction(
  rawInput: OpenRequestDisputeInput,
  localeInput?: Locale,
): Promise<ActionResult<RequestDisputesData>> {
  const locale = resolveSafeLocale(localeInput);
  const tReq = await getTranslations({ locale, namespace: "Requests" });

  if (isLaravelR07AdapterEnabled()) {
    const auth = await resolveActiveMutationUser(
      locale,
      DISPUTE_ERROR_CODES.UNAUTHORIZED,
      tReq("feedback.unauthorizedError"),
    );
    if (!auth.ok) {
      return auth.result;
    }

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

    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: DISPUTE_ERROR_CODES.UNAUTHORIZED,
          message: tReq("feedback.unauthorizedError"),
        },
      };
    }

    const res = await laravelFetch<{ disputesData?: RequestDisputesData }>(
      `/api/v1/requests/${encodeURIComponent(parsed.data.requestId)}/disputes`,
      {
        method: "POST",
        locale,
        bearerToken: token,
        body: {
          reasonCategory: parsed.data.reasonCategory,
          summary: parsed.data.summary,
        },
      },
    );

    if (!res.ok || !res.data?.disputesData) {
      const code = !res.ok ? res.error.code : DISPUTE_ERROR_CODES.SAVE_FAILED;
      if (code === "DISPUTE_ALREADY_OPEN") {
        return {
          success: false,
          error: {
            code: DISPUTE_ERROR_CODES.DISPUTE_ALREADY_OPEN,
            message: tReq("dispute.feedback.alreadyOpenError"),
          },
        };
      }
      if (code === "REQUEST_NOT_ELIGIBLE") {
        return {
          success: false,
          error: {
            code: DISPUTE_ERROR_CODES.REQUEST_NOT_ELIGIBLE,
            message: tReq("dispute.feedback.notEligibleError"),
          },
        };
      }
      if (code === "FORBIDDEN" || code === "UNAUTHORIZED") {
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
          message: tReq("dispute.feedback.openFailedError"),
        },
      };
    }

    revalidateDisputeRoutes(parsed.data.requestId);
    return { success: true, data: res.data.disputesData };
  }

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
  if (!auth.ok) {
    return auth.result;
  }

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
          message: tReq("dispute.feedback.alreadyOpenError"),
        },
      };
    }
    if (msg.includes("REQUEST_NOT_ELIGIBLE")) {
      return {
        success: false,
        error: {
          code: DISPUTE_ERROR_CODES.REQUEST_NOT_ELIGIBLE,
          message: tReq("dispute.feedback.notEligibleError"),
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
        message: tReq("dispute.feedback.openFailedError"),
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
        message: tReq("dispute.feedback.openFailedError"),
      },
    };
  }

  return { success: true, data: refreshed };
}

export async function submitDisputeResponseAction(
  rawInput: SubmitDisputeResponseInput,
  localeInput?: Locale,
): Promise<ActionResult<RequestDisputesData>> {
  const locale = resolveSafeLocale(localeInput);
  const tReq = await getTranslations({ locale, namespace: "Requests" });

  if (isLaravelR07AdapterEnabled()) {
    const auth = await resolveActiveMutationUser(
      locale,
      DISPUTE_ERROR_CODES.UNAUTHORIZED,
      tReq("feedback.unauthorizedError"),
    );
    if (!auth.ok) return auth.result;

    const parsed = submitDisputeResponseSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        success: false,
        error: {
          code: DISPUTE_ERROR_CODES.VALIDATION_ERROR,
          message: tReq("dispute.feedback.responseRequired"),
        },
      };
    }

    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: DISPUTE_ERROR_CODES.UNAUTHORIZED,
          message: tReq("feedback.unauthorizedError"),
        },
      };
    }

    const res = await laravelFetch<{ disputesData?: RequestDisputesData }>(
      `/api/v1/disputes/${encodeURIComponent(parsed.data.disputeId)}/responses`,
      {
        method: "POST",
        locale,
        bearerToken: token,
        body: { message: parsed.data.message },
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code:
            res.error.code === "FORBIDDEN"
              ? DISPUTE_ERROR_CODES.FORBIDDEN
              : DISPUTE_ERROR_CODES.SAVE_FAILED,
          message: tReq("dispute.feedback.responseFailedError"),
        },
      };
    }

    revalidateDisputeRoutes(parsed.data.requestId);
    const refreshed =
      res.data?.disputesData ??
      (await getRequestDisputesData(parsed.data.requestId));
    if (!refreshed) {
      return {
        success: false,
        error: {
          code: DISPUTE_ERROR_CODES.SAVE_FAILED,
          message: tReq("dispute.feedback.responseFailedError"),
        },
      };
    }

    return { success: true, data: refreshed };
  }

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

  const parsed = submitDisputeResponseSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: DISPUTE_ERROR_CODES.VALIDATION_ERROR,
        message: tReq("dispute.feedback.responseRequired"),
      },
    };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("submit_dispute_participant_response", {
    p_dispute_id: parsed.data.disputeId,
    p_message: parsed.data.message,
  });

  if (error) {
    if (isMissingSchemaOrRpcError(error)) {
      return {
        success: false,
        error: {
          code: DISPUTE_ERROR_CODES.MIGRATION_REQUIRED,
          message: tReq("dispute.feedback.migrationRequired"),
        },
      };
    }
    return {
      success: false,
      error: {
        code: DISPUTE_ERROR_CODES.SAVE_FAILED,
        message: tReq("dispute.feedback.responseFailedError"),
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
        message: tReq("dispute.feedback.responseFailedError"),
      },
    };
  }

  return { success: true, data: refreshed };
}

/**
 * Server Action: Uploads private evidence to `dispute-evidence` bucket after
 * strict magic-byte & filename verification, then commits metadata atomically
 * via `attach_dispute_evidence` (cleaning up orphaned storage on failure).
 */
export async function uploadDisputeEvidenceAction(
  formData: FormData,
  localeInput?: Locale,
): Promise<ActionResult<RequestDisputesData>> {
  const locale = resolveSafeLocale(localeInput);
  const tReq = await getTranslations({ locale, namespace: "Requests" });

  if (isLaravelR07AdapterEnabled()) {
    const auth = await resolveActiveMutationUser(
      locale,
      DISPUTE_ERROR_CODES.UNAUTHORIZED,
      tReq("feedback.unauthorizedError"),
    );
    if (!auth.ok) return auth.result;

    const disputeId = String(formData.get("disputeId") ?? "").trim();
    const requestId = String(formData.get("requestId") ?? "").trim();
    const description = String(formData.get("description") ?? "").trim() || null;
    const fileEntry = formData.get("file");

    if (!isValidDisputeUuid(disputeId) || !isValidDisputeUuid(requestId)) {
      return {
        success: false,
        error: {
          code: DISPUTE_ERROR_CODES.VALIDATION_ERROR,
          message: tReq("dispute.feedback.evidenceInvalidError"),
        },
      };
    }

    if (!(fileEntry instanceof File)) {
      return {
        success: false,
        error: {
          code: DISPUTE_ERROR_CODES.EVIDENCE_INVALID,
          message: tReq("dispute.feedback.evidenceInvalidError"),
        },
      };
    }

    const arrayBuffer = await fileEntry.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);
    const check = validateDisputeEvidenceFile({
      fileName: fileEntry.name,
      mimeType: fileEntry.type,
      fileSize: bytes.byteLength,
      headerBytes: bytes,
    });
    if (!check.ok || !check.safeExt) {
      return {
        success: false,
        error: {
          code: DISPUTE_ERROR_CODES.EVIDENCE_INVALID,
          message: tReq("dispute.feedback.evidenceInvalidError"),
        },
      };
    }

    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: DISPUTE_ERROR_CODES.UNAUTHORIZED,
          message: tReq("feedback.unauthorizedError"),
        },
      };
    }

    const forwardForm = new FormData();
    forwardForm.set(
      "file",
      new Blob([bytes], { type: fileEntry.type || "application/octet-stream" }),
      fileEntry.name,
    );
    if (description) {
      forwardForm.set("description", description.slice(0, 500));
    }

    const res = await laravelFetch<{ disputesData?: RequestDisputesData }>(
      `/api/v1/disputes/${encodeURIComponent(disputeId)}/evidence`,
      {
        method: "POST",
        locale,
        bearerToken: token,
        body: forwardForm,
        timeoutMs: 25_000,
      },
    );

    if (!res.ok) {
      if (res.error.code === "EVIDENCE_LIMIT_REACHED") {
        return {
          success: false,
          error: {
            code: DISPUTE_ERROR_CODES.EVIDENCE_LIMIT_REACHED,
            message: tReq("dispute.feedback.evidenceLimitError"),
          },
        };
      }
      if (res.error.code === "EVIDENCE_INVALID") {
        return {
          success: false,
          error: {
            code: DISPUTE_ERROR_CODES.EVIDENCE_INVALID,
            message: tReq("dispute.feedback.evidenceInvalidError"),
          },
        };
      }
      if (res.error.code === "FORBIDDEN") {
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
          message: tReq("dispute.feedback.evidenceUploadFailedError"),
        },
      };
    }

    revalidateDisputeRoutes(requestId);
    const refreshed =
      res.data?.disputesData ?? (await getRequestDisputesData(requestId));
    if (!refreshed) {
      return {
        success: false,
        error: {
          code: DISPUTE_ERROR_CODES.SAVE_FAILED,
          message: tReq("dispute.feedback.evidenceUploadFailedError"),
        },
      };
    }

    return { success: true, data: refreshed };
  }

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

  const disputeId = String(formData.get("disputeId") ?? "").trim();
  const requestId = String(formData.get("requestId") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim() || null;
  const fileEntry = formData.get("file");

  if (!isValidDisputeUuid(disputeId) || !isValidDisputeUuid(requestId)) {
    return {
      success: false,
      error: {
        code: DISPUTE_ERROR_CODES.VALIDATION_ERROR,
        message: tReq("dispute.feedback.evidenceInvalidError"),
      },
    };
  }

  if (!(fileEntry instanceof File)) {
    return {
      success: false,
      error: {
        code: DISPUTE_ERROR_CODES.EVIDENCE_INVALID,
        message: tReq("dispute.feedback.evidenceInvalidError"),
      },
    };
  }

  const supabase = await createSupabaseServerClient();

  // Authorize active dispute participation BEFORE buffering up to 10 MB into memory
  const { data: authorizedDispute, error: authDisputeError } = await supabase
    .from("request_disputes")
    .select("id, status, request_id")
    .eq("id", disputeId)
    .eq("request_id", requestId)
    .maybeSingle<{ id: string; status: string; request_id: string }>();

  const activeUploadStatuses = new Set([
    "submitted",
    "open",
    "awaiting_response",
    "under_review",
    "awaiting_evidence",
    "appealed",
  ]);
  if (
    authDisputeError ||
    !authorizedDispute ||
    !activeUploadStatuses.has(authorizedDispute.status)
  ) {
    return {
      success: false,
      error: {
        code: DISPUTE_ERROR_CODES.FORBIDDEN,
        message: tReq("feedback.unauthorizedError"),
      },
    };
  }

  const arrayBuffer = await fileEntry.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  const check = validateDisputeEvidenceFile({
    fileName: fileEntry.name,
    mimeType: fileEntry.type,
    fileSize: bytes.byteLength,
    headerBytes: bytes,
  });

  if (!check.ok || !check.safeExt) {
    return {
      success: false,
      error: {
        code: DISPUTE_ERROR_CODES.EVIDENCE_INVALID,
        message: tReq("dispute.feedback.evidenceInvalidError"),
      },
    };
  }

  const safeDisplayFileName =
    fileEntry.name
      .trim()
      .replace(/[\x00-\x1f"\\/]+/g, "_")
      .slice(0, 255) || `evidence.${check.safeExt}`;

  const storagePath = buildDisputeEvidenceStoragePath({
    disputeId,
    userId: auth.user.id,
    fileUuid: crypto.randomUUID(),
    safeExt: check.safeExt,
  });

  const { error: uploadError } = await supabase.storage
    .from(DISPUTE_EVIDENCE_BUCKET)
    .upload(storagePath, bytes, {
      contentType: fileEntry.type.trim().toLowerCase(),
      upsert: false,
    });

  if (uploadError) {
    return {
      success: false,
      error: {
        code: DISPUTE_ERROR_CODES.SAVE_FAILED,
        message: tReq("dispute.feedback.evidenceUploadFailedError"),
      },
    };
  }

  const { error: rpcError } = await supabase.rpc("attach_dispute_evidence", {
    p_dispute_id: disputeId,
    p_storage_path: storagePath,
    p_file_name: safeDisplayFileName,
    p_mime_type: fileEntry.type.trim().toLowerCase(),
    p_file_size: bytes.byteLength,
    p_description: description ? description.slice(0, 500) : null,
  });

  if (rpcError) {
    // Clean up uncommitted private storage object on failure
    await safeRemoveStoragePaths(supabase, DISPUTE_EVIDENCE_BUCKET, [
      storagePath,
    ]);
    const msg = rpcError.message ?? "";
    if (msg.includes("EVIDENCE_LIMIT_REACHED")) {
      return {
        success: false,
        error: {
          code: DISPUTE_ERROR_CODES.EVIDENCE_LIMIT_REACHED,
          message: tReq("dispute.feedback.evidenceLimitError"),
        },
      };
    }
    return {
      success: false,
      error: {
        code: DISPUTE_ERROR_CODES.SAVE_FAILED,
        message: tReq("dispute.feedback.evidenceUploadFailedError"),
      },
    };
  }

  revalidateDisputeRoutes(requestId);
  const refreshed = await getRequestDisputesData(requestId);
  if (!refreshed) {
    return {
      success: false,
      error: {
        code: DISPUTE_ERROR_CODES.SAVE_FAILED,
        message: tReq("dispute.feedback.evidenceUploadFailedError"),
      },
    };
  }

  return { success: true, data: refreshed };
}

/**
 * Issues a short-lived (60s) private Signed URL for an authorized dispute
 * evidence attachment (never public URLs; forces safe attachment download).
 */
export async function getDisputeEvidenceSignedUrlAction(
  evidenceId: string,
  localeInput?: Locale,
): Promise<ActionResult<{ signedUrl: string; fileName: string }>> {
  const locale = resolveSafeLocale(localeInput);
  const tReq = await getTranslations({ locale, namespace: "Requests" });

  if (!isValidDisputeUuid(evidenceId)) {
    return {
      success: false,
      error: {
        code: DISPUTE_ERROR_CODES.VALIDATION_ERROR,
        message: tReq("feedback.genericError"),
      },
    };
  }

  if (isLaravelR07AdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: DISPUTE_ERROR_CODES.UNAUTHORIZED,
          message: tReq("feedback.unauthorizedError"),
        },
      };
    }

    const res = await laravelFetch<{ signedUrl?: string; fileName?: string }>(
      `/api/v1/disputes/evidence/${encodeURIComponent(evidenceId.trim())}/download-url`,
      {
        method: "GET",
        locale,
        bearerToken: token,
      },
    );

    if (!res.ok || !res.data?.signedUrl) {
      const code = !res.ok ? res.error.code : DISPUTE_ERROR_CODES.SAVE_FAILED;
      if (code === "FORBIDDEN" || (!res.ok && res.status === 403)) {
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
          message: tReq("feedback.genericError"),
        },
      };
    }

    return {
      success: true,
      data: {
        signedUrl: res.data.signedUrl,
        fileName: res.data.fileName ?? "evidence",
      },
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: DISPUTE_ERROR_CODES.VALIDATION_ERROR,
        message: tReq("feedback.genericError"),
      },
    };
  }

  const user = await getCurrentAuthUser();
  if (!user) {
    return {
      success: false,
      error: {
        code: DISPUTE_ERROR_CODES.UNAUTHORIZED,
        message: tReq("feedback.unauthorizedError"),
      },
    };
  }

  const supabase = await createSupabaseServerClient();
  const { data: row, error } = await supabase
    .from("dispute_case_evidence")
    .select("id, storage_path, file_name")
    .eq("id", evidenceId.trim())
    .maybeSingle<{ id: string; storage_path: string; file_name: string }>();

  if (error || !row) {
    return {
      success: false,
      error: {
        code: DISPUTE_ERROR_CODES.FORBIDDEN,
        message: tReq("feedback.unauthorizedError"),
      },
    };
  }

  const { data: signed, error: signErr } = await supabase.storage
    .from(DISPUTE_EVIDENCE_BUCKET)
    .createSignedUrl(row.storage_path, DISPUTE_EVIDENCE_SIGNED_URL_TTL_SECONDS, {
      download: row.file_name,
    });

  if (signErr || !signed?.signedUrl) {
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
    data: {
      signedUrl: signed.signedUrl,
      fileName: row.file_name,
    },
  };
}

export async function requestDisputeAppealAction(
  rawInput: RequestDisputeAppealInput,
  localeInput?: Locale,
): Promise<ActionResult<RequestDisputesData>> {
  const locale = resolveSafeLocale(localeInput);
  const tReq = await getTranslations({ locale, namespace: "Requests" });

  if (isLaravelR07AdapterEnabled()) {
    const auth = await resolveActiveMutationUser(
      locale,
      DISPUTE_ERROR_CODES.UNAUTHORIZED,
      tReq("feedback.unauthorizedError"),
    );
    if (!auth.ok) return auth.result;

    const parsed = requestDisputeAppealSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        success: false,
        error: {
          code: DISPUTE_ERROR_CODES.VALIDATION_ERROR,
          message: tReq("dispute.feedback.appealReasonRequired"),
        },
      };
    }

    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: DISPUTE_ERROR_CODES.UNAUTHORIZED,
          message: tReq("feedback.unauthorizedError"),
        },
      };
    }

    const res = await laravelFetch<{ disputesData?: RequestDisputesData }>(
      `/api/v1/disputes/${encodeURIComponent(parsed.data.disputeId)}/appeal`,
      {
        method: "POST",
        locale,
        bearerToken: token,
        body: { appealReason: parsed.data.appealReason },
      },
    );

    if (!res.ok) {
      if (res.error.code === "APPEAL_WINDOW_EXPIRED") {
        return {
          success: false,
          error: {
            code: DISPUTE_ERROR_CODES.APPEAL_WINDOW_EXPIRED,
            message: tReq("dispute.feedback.appealWindowExpired"),
          },
        };
      }
      if (res.error.code === "APPEAL_ALREADY_SUBMITTED") {
        return {
          success: false,
          error: {
            code: DISPUTE_ERROR_CODES.APPEAL_ALREADY_SUBMITTED,
            message: tReq("dispute.feedback.appealAlreadySubmitted"),
          },
        };
      }
      return {
        success: false,
        error: {
          code: DISPUTE_ERROR_CODES.SAVE_FAILED,
          message: tReq("dispute.feedback.appealFailedError"),
        },
      };
    }

    revalidateDisputeRoutes(parsed.data.requestId);
    const refreshed =
      res.data?.disputesData ??
      (await getRequestDisputesData(parsed.data.requestId));
    if (!refreshed) {
      return {
        success: false,
        error: {
          code: DISPUTE_ERROR_CODES.SAVE_FAILED,
          message: tReq("dispute.feedback.appealFailedError"),
        },
      };
    }

    return { success: true, data: refreshed };
  }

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

  const parsed = requestDisputeAppealSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: DISPUTE_ERROR_CODES.VALIDATION_ERROR,
        message: tReq("dispute.feedback.appealReasonRequired"),
      },
    };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("request_dispute_appeal", {
    p_dispute_id: parsed.data.disputeId,
    p_appeal_reason: parsed.data.appealReason,
  });

  if (error) {
    const msg = error.message ?? "";
    if (msg.includes("APPEAL_WINDOW_EXPIRED")) {
      return {
        success: false,
        error: {
          code: DISPUTE_ERROR_CODES.APPEAL_WINDOW_EXPIRED,
          message: tReq("dispute.feedback.appealWindowExpired"),
        },
      };
    }
    if (msg.includes("APPEAL_ALREADY_SUBMITTED")) {
      return {
        success: false,
        error: {
          code: DISPUTE_ERROR_CODES.APPEAL_ALREADY_SUBMITTED,
          message: tReq("dispute.feedback.appealAlreadySubmitted"),
        },
      };
    }
    return {
      success: false,
      error: {
        code: DISPUTE_ERROR_CODES.SAVE_FAILED,
        message: tReq("dispute.feedback.appealFailedError"),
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
        message: tReq("dispute.feedback.appealFailedError"),
      },
    };
  }

  return { success: true, data: refreshed };
}
