"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { z } from "zod";

import { ADMIN_PERMISSIONS } from "@/features/admin/constants";
import { requireAdminPermission } from "@/features/admin/lib/admin-permissions";
import { DEFAULT_LOCALE } from "@/lib/constants";
import { isLaravelR08AdapterEnabled, isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  buildAdminQueryString,
  laravelAdminFetch,
} from "@/features/admin/lib/laravel-admin-client";
import type { ActionResult, Locale } from "@/types";
import type { AdminResolveDisputeInput } from "@/types/dispute";
import type {
  AdminDecideAppealInput,
  AdminDisputeCaseDetail,
  AdminDisputesQueueResult,
  AdminManageDisputeInput,
  AdminManageSafetyReportInput,
  AdminSafetyReportsQueueResult,
} from "../types";

const UUID_SCHEMA = z.string().trim().uuid();

const MANAGE_DISPUTE_SCHEMA = z.object({
  disputeId: UUID_SCHEMA,
  action: z.enum([
    "assign",
    "set_priority",
    "request_evidence",
    "request_response",
    "add_internal_note",
    "mark_under_review",
  ]),
  priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
  assignedAdminId: UUID_SCHEMA.optional().nullable(),
  note: z.string().trim().max(2000).optional().nullable(),
});

const RESOLVE_DISPUTE_SCHEMA = z.object({
  disputeId: UUID_SCHEMA,
  resolutionOutcome: z.enum([
    "return_for_revision",
    "dismiss_dispute",
    "restore_transaction",
    "resume_normal_workflow",
    "admin_cancel_order",
    "record_confirmed_settlement",
    "refer_trust_safety",
    "exceptional_complete_order",
  ]),
  resolutionNote: z.string().trim().min(10).max(2000),
  findingsSummary: z.string().trim().min(10).max(2000).optional(),
  participantVisibleReason: z.string().trim().min(10).max(2000).optional(),
  keepEvidenceHold: z.boolean().optional(),
});

const DECIDE_APPEAL_SCHEMA = z.object({
  disputeId: UUID_SCHEMA,
  appealDecision: z.enum(["upheld", "overturned"]),
  decisionNote: z.string().trim().min(10).max(2000),
  confirmSoleReviewer: z.boolean().optional(),
});

const MANAGE_SAFETY_REPORT_SCHEMA = z.object({
  reportId: UUID_SCHEMA,
  status: z.enum(["under_review", "awaiting_evidence", "resolved", "dismissed"]),
  resolutionAction: z
    .enum([
      "no_violation_found",
      "warning_recorded",
      "content_flagged_for_review",
      "referred_to_trust_safety",
      "dismissed",
    ])
    .optional()
    .nullable(),
  findingsSummary: z.string().trim().max(2000).optional().nullable(),
  participantVisibleReason: z.string().trim().max(2000).optional().nullable(),
  internalNote: z.string().trim().max(2000).optional().nullable(),
});

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

function revalidateAdminDisputeRoutes(disputeId?: string) {
  revalidatePath("/ar/admin/disputes");
  revalidatePath("/en/admin/disputes");
  if (disputeId) {
    revalidatePath(`/ar/admin/disputes/${disputeId}`);
    revalidatePath(`/en/admin/disputes/${disputeId}`);
  }
}

export async function listAdminDisputeCasesAction(
  params: {
    status?: string;
    priority?: string;
    search?: string;
    assignedToMe?: boolean;
    page?: number;
    pageSize?: number;
  },
  localeInput?: Locale,
): Promise<ActionResult<AdminDisputesQueueResult>> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "AdminDisputes" });

  if (!isLaravelR08AdapterEnabled() && !isSupabaseConfigured()) {
    return {
      success: false,
      error: { code: "SUPABASE_NOT_CONFIGURED", message: t("errors.loadFailed") },
    };
  }

  const perm = await requireAdminPermission(
    ADMIN_PERMISSIONS.DISPUTES_READ,
    locale,
  );
  if (!perm.ok) {
    return {
      success: false,
      error: { code: perm.code, message: t("errors.forbidden") },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ queue: AdminDisputesQueueResult }>(
      `/api/v1/admin/disputes${buildAdminQueryString({
        status: params.status && params.status !== "all" ? params.status : undefined,
        priority: params.priority && params.priority !== "all" ? params.priority : undefined,
        search: params.search?.trim() || undefined,
        assignedToMe: params.assignedToMe ? "true" : undefined,
        page: params.page ?? 1,
        pageSize: params.pageSize ?? 20,
      })}`,
      { method: "GET", locale },
    );
    if (!res.ok || !res.data.queue) {
      return { success: false, error: { code: "LOAD_FAILED", message: t("errors.loadFailed") } };
    }
    return { success: true, data: res.data.queue };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_list_dispute_cases", {
    p_status: params.status && params.status !== "all" ? params.status : null,
    p_priority:
      params.priority && params.priority !== "all" ? params.priority : null,
    p_search: params.search?.trim() || null,
    p_assigned_to_me: Boolean(params.assignedToMe),
    p_page: params.page ?? 1,
    p_page_size: params.pageSize ?? 20,
  });

  if (error || !data || typeof data !== "object" || Array.isArray(data)) {
    return {
      success: false,
      error: { code: "LOAD_FAILED", message: t("errors.loadFailed") },
    };
  }

  return {
    success: true,
    data: data as unknown as AdminDisputesQueueResult,
  };
}

export async function getAdminDisputeCaseDetailAction(
  disputeId: string,
  localeInput?: Locale,
): Promise<ActionResult<AdminDisputeCaseDetail>> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "AdminDisputes" });

  if ((!isLaravelR08AdapterEnabled() && !isSupabaseConfigured()) || !UUID_SCHEMA.safeParse(disputeId).success) {
    return {
      success: false,
      error: { code: "VALIDATION_ERROR", message: t("errors.notFound") },
    };
  }

  const perm = await requireAdminPermission(
    ADMIN_PERMISSIONS.DISPUTES_READ,
    locale,
  );
  if (!perm.ok) {
    return {
      success: false,
      error: { code: perm.code, message: t("errors.forbidden") },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ detail: AdminDisputeCaseDetail }>(
      `/api/v1/admin/disputes/${encodeURIComponent(disputeId.trim())}`,
      { method: "GET", locale },
    );
    if (!res.ok || !res.data.detail) {
      if (res.status === 403) {
        return { success: false, error: { code: "FORBIDDEN", message: t("errors.forbidden") } };
      }
      if (res.status === 404) {
        return { success: false, error: { code: "NOT_FOUND", message: t("errors.notFound") } };
      }
      return { success: false, error: { code: "LOAD_FAILED", message: t("errors.loadFailed") } };
    }
    return { success: true, data: res.data.detail };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_get_dispute_case_detail", {
    p_dispute_id: disputeId.trim(),
  });

  if (error) {
    const rawMsg = (error.message ?? "").toUpperCase();
    if (error.code === "42501" || rawMsg.includes("FORBIDDEN")) {
      return {
        success: false,
        error: { code: "FORBIDDEN", message: t("errors.forbidden") },
      };
    }
    if (rawMsg.includes("NOT_FOUND") || rawMsg.includes("NOT FOUND")) {
      return {
        success: false,
        error: { code: "NOT_FOUND", message: t("errors.notFound") },
      };
    }
    return {
      success: false,
      error: { code: "LOAD_FAILED", message: t("errors.loadFailed") },
    };
  }

  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return {
      success: false,
      error: { code: "NOT_FOUND", message: t("errors.notFound") },
    };
  }

  return {
    success: true,
    data: data as unknown as AdminDisputeCaseDetail,
  };
}

export async function manageAdminDisputeCaseAction(
  input: AdminManageDisputeInput,
  localeInput?: Locale,
): Promise<ActionResult<{ ok: true }>> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "AdminDisputes" });

  const perm = await requireAdminPermission(
    ADMIN_PERMISSIONS.DISPUTES_MANAGE,
    locale,
  );
  if (!perm.ok) {
    return {
      success: false,
      error: { code: perm.code, message: t("errors.forbidden") },
    };
  }

  const parsed = MANAGE_DISPUTE_SCHEMA.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: { code: "VALIDATION_ERROR", message: t("errors.validationFailed") },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ result: unknown }>(
      `/api/v1/admin/disputes/${encodeURIComponent(parsed.data.disputeId)}`,
      {
        method: "PATCH",
        body: {
          action: parsed.data.action,
          priority: parsed.data.priority ?? null,
          assignedAdminId: parsed.data.assignedAdminId ?? null,
          note: parsed.data.note ?? null,
        },
        locale,
      },
    );
    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code === "CONFLICT_OF_INTEREST" ? "CONFLICT_OF_INTEREST" : "ACTION_FAILED",
          message: res.error.code === "CONFLICT_OF_INTEREST" ? t("errors.conflictOfInterest") : t("errors.actionFailed"),
        },
      };
    }
    revalidateAdminDisputeRoutes(parsed.data.disputeId);
    return { success: true, data: { ok: true } };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("admin_manage_dispute_case", {
    p_dispute_id: parsed.data.disputeId,
    p_action: parsed.data.action,
    p_priority: parsed.data.priority ?? null,
    p_assigned_admin_id: parsed.data.assignedAdminId ?? null,
    p_note: parsed.data.note ?? null,
  });

  if (error) {
    const msg = error.message ?? "";
    return {
      success: false,
      error: {
        code: msg.includes("CONFLICT_OF_INTEREST")
          ? "CONFLICT_OF_INTEREST"
          : "ACTION_FAILED",
        message: msg.includes("CONFLICT_OF_INTEREST")
          ? t("errors.conflictOfInterest")
          : t("errors.actionFailed"),
      },
    };
  }

  revalidateAdminDisputeRoutes(parsed.data.disputeId);
  return { success: true, data: { ok: true } };
}

export async function resolveAdminDisputeCaseAction(
  input: AdminResolveDisputeInput,
  localeInput?: Locale,
): Promise<ActionResult<{ ok: true }>> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "AdminDisputes" });

  const perm = await requireAdminPermission(
    ADMIN_PERMISSIONS.DISPUTES_RESOLVE,
    locale,
  );
  if (!perm.ok) {
    return {
      success: false,
      error: { code: perm.code, message: t("errors.resolveForbidden") },
    };
  }

  const parsed = RESOLVE_DISPUTE_SCHEMA.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: { code: "VALIDATION_ERROR", message: t("errors.validationFailed") },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ resolution: unknown }>(
      `/api/v1/admin/disputes/${encodeURIComponent(parsed.data.disputeId)}/resolve`,
      {
        method: "POST",
        body: {
          resolutionOutcome: parsed.data.resolutionOutcome,
          resolutionNote: parsed.data.resolutionNote,
          keepEvidenceHold: Boolean(parsed.data.keepEvidenceHold),
          findingsSummary: parsed.data.findingsSummary ?? null,
          participantVisibleReason: parsed.data.participantVisibleReason ?? null,
        },
        locale,
      },
    );
    if (!res.ok) {
      if (res.error.code === "CONFLICT_OF_INTEREST") {
        return { success: false, error: { code: "CONFLICT_OF_INTEREST", message: t("errors.conflictOfInterest") } };
      }
      if (res.error.code === "PAYMENT_GATE_BLOCKED") {
        return { success: false, error: { code: "PAYMENT_GATE_BLOCKED", message: t("errors.paymentGateBlocked") } };
      }
      return { success: false, error: { code: "ACTION_FAILED", message: t("errors.actionFailed") } };
    }
    revalidateAdminDisputeRoutes(parsed.data.disputeId);
    return { success: true, data: { ok: true } };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("admin_resolve_request_dispute", {
    p_dispute_id: parsed.data.disputeId,
    p_resolution_outcome: parsed.data.resolutionOutcome,
    p_resolution_note: parsed.data.resolutionNote,
    p_keep_evidence_hold: Boolean(parsed.data.keepEvidenceHold),
    p_findings_summary: parsed.data.findingsSummary ?? null,
    p_participant_visible_reason: parsed.data.participantVisibleReason ?? null,
  });

  if (error) {
    const msg = error.message ?? "";
    if (msg.includes("CONFLICT_OF_INTEREST")) {
      return {
        success: false,
        error: {
          code: "CONFLICT_OF_INTEREST",
          message: t("errors.conflictOfInterest"),
        },
      };
    }
    if (msg.includes("PAYMENT_GATE_BLOCKED")) {
      return {
        success: false,
        error: {
          code: "PAYMENT_GATE_BLOCKED",
          message: t("errors.paymentGateBlocked"),
        },
      };
    }
    return {
      success: false,
      error: { code: "ACTION_FAILED", message: t("errors.actionFailed") },
    };
  }

  revalidateAdminDisputeRoutes(parsed.data.disputeId);
  return { success: true, data: { ok: true } };
}

export async function decideAdminDisputeAppealAction(
  input: AdminDecideAppealInput,
  localeInput?: Locale,
): Promise<ActionResult<{ ok: true }>> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "AdminDisputes" });

  const perm = await requireAdminPermission(
    ADMIN_PERMISSIONS.DISPUTES_RESOLVE,
    locale,
  );
  if (!perm.ok) {
    return {
      success: false,
      error: { code: perm.code, message: t("errors.resolveForbidden") },
    };
  }

  const parsed = DECIDE_APPEAL_SCHEMA.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: { code: "VALIDATION_ERROR", message: t("errors.validationFailed") },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ appeal: unknown }>(
      `/api/v1/admin/disputes/${encodeURIComponent(parsed.data.disputeId)}/appeal-decision`,
      {
        method: "POST",
        body: {
          appealDecision: parsed.data.appealDecision,
          decisionNote: parsed.data.decisionNote,
          confirmSoleReviewer: Boolean(parsed.data.confirmSoleReviewer),
        },
        locale,
      },
    );
    if (!res.ok) {
      if (res.error.code === "APPEAL_REQUIRES_DIFFERENT_REVIEWER") {
        return {
          success: false,
          error: { code: "APPEAL_REQUIRES_DIFFERENT_REVIEWER", message: t("errors.appealDifferentReviewerRequired") },
        };
      }
      return { success: false, error: { code: "ACTION_FAILED", message: t("errors.actionFailed") } };
    }
    revalidateAdminDisputeRoutes(parsed.data.disputeId);
    return { success: true, data: { ok: true } };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("admin_decide_dispute_appeal", {
    p_dispute_id: parsed.data.disputeId,
    p_appeal_decision: parsed.data.appealDecision,
    p_decision_note: parsed.data.decisionNote,
    p_confirm_sole_reviewer: Boolean(parsed.data.confirmSoleReviewer),
  });

  if (error) {
    const msg = error.message ?? "";
    if (msg.includes("APPEAL_REQUIRES_DIFFERENT_REVIEWER")) {
      return {
        success: false,
        error: {
          code: "APPEAL_REQUIRES_DIFFERENT_REVIEWER",
          message: t("errors.appealDifferentReviewerRequired"),
        },
      };
    }
    return {
      success: false,
      error: { code: "ACTION_FAILED", message: t("errors.actionFailed") },
    };
  }

  revalidateAdminDisputeRoutes(parsed.data.disputeId);
  return { success: true, data: { ok: true } };
}

export async function listAdminSafetyReportsAction(
  params: {
    status?: string;
    priority?: string;
    search?: string;
    page?: number;
    pageSize?: number;
  },
  localeInput?: Locale,
): Promise<ActionResult<AdminSafetyReportsQueueResult>> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "AdminDisputes" });

  if (!isLaravelR08AdapterEnabled() && !isSupabaseConfigured()) {
    return {
      success: false,
      error: { code: "SUPABASE_NOT_CONFIGURED", message: t("errors.loadFailed") },
    };
  }

  const perm = await requireAdminPermission(
    ADMIN_PERMISSIONS.REPORTS_READ,
    locale,
  );
  if (!perm.ok) {
    return {
      success: false,
      error: { code: perm.code, message: t("errors.forbidden") },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ queue: AdminSafetyReportsQueueResult }>(
      `/api/v1/admin/safety-reports${buildAdminQueryString({
        status: params.status && params.status !== "all" ? params.status : undefined,
        priority: params.priority && params.priority !== "all" ? params.priority : undefined,
        search: params.search?.trim() || undefined,
        page: params.page ?? 1,
        pageSize: params.pageSize ?? 20,
      })}`,
      { method: "GET", locale },
    );
    if (!res.ok || !res.data.queue) {
      return { success: false, error: { code: "LOAD_FAILED", message: t("errors.loadFailed") } };
    }
    return { success: true, data: res.data.queue };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_list_safety_reports", {
    p_status: params.status && params.status !== "all" ? params.status : null,
    p_priority:
      params.priority && params.priority !== "all" ? params.priority : null,
    p_search: params.search?.trim() || null,
    p_page: params.page ?? 1,
    p_page_size: params.pageSize ?? 20,
  });

  if (error || !data || typeof data !== "object" || Array.isArray(data)) {
    return {
      success: false,
      error: { code: "LOAD_FAILED", message: t("errors.loadFailed") },
    };
  }

  return {
    success: true,
    data: data as unknown as AdminSafetyReportsQueueResult,
  };
}

export async function manageAdminSafetyReportAction(
  input: AdminManageSafetyReportInput,
  localeInput?: Locale,
): Promise<ActionResult<{ ok: true }>> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "AdminDisputes" });

  const perm = await requireAdminPermission(
    ADMIN_PERMISSIONS.REPORTS_MANAGE,
    locale,
  );
  if (!perm.ok) {
    return {
      success: false,
      error: { code: perm.code, message: t("errors.forbidden") },
    };
  }

  const parsed = MANAGE_SAFETY_REPORT_SCHEMA.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: { code: "VALIDATION_ERROR", message: t("errors.validationFailed") },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ report: unknown }>(
      `/api/v1/admin/safety-reports/${encodeURIComponent(parsed.data.reportId)}`,
      {
        method: "PATCH",
        body: {
          status: parsed.data.status,
          resolutionAction: parsed.data.resolutionAction ?? null,
          findingsSummary: parsed.data.findingsSummary ?? null,
          participantVisibleReason: parsed.data.participantVisibleReason ?? null,
          internalNote: parsed.data.internalNote ?? null,
        },
        locale,
      },
    );
    if (!res.ok) {
      return { success: false, error: { code: "ACTION_FAILED", message: t("errors.actionFailed") } };
    }
    revalidateAdminDisputeRoutes();
    return { success: true, data: { ok: true } };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("admin_manage_safety_report", {
    p_report_id: parsed.data.reportId,
    p_status: parsed.data.status,
    p_resolution_action: parsed.data.resolutionAction ?? null,
    p_findings_summary: parsed.data.findingsSummary ?? null,
    p_participant_visible_reason: parsed.data.participantVisibleReason ?? null,
    p_internal_note: parsed.data.internalNote ?? null,
  });

  if (error) {
    return {
      success: false,
      error: { code: "ACTION_FAILED", message: t("errors.actionFailed") },
    };
  }

  revalidateAdminDisputeRoutes();
  return { success: true, data: { ok: true } };
}
