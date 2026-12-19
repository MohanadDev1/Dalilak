"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import { ADMIN_PERMISSIONS } from "@/features/admin/constants";
import {
  hasAdminPermission,
  requireAdminPermission,
} from "@/features/admin/lib/admin-permissions";
import {
  DEFAULT_TRUST_ENFORCEMENT_POLICY,
  TRUST_POLICY_SETTING_KEY,
} from "@/features/trust/constants";
import {
  adminApproveTrustViolationSchema,
  adminDecideTrustAppealSchema,
  adminRecordTrustViolationSchema,
  adminReverseTrustViolationSchema,
  updateTrustPolicySchema,
} from "@/features/trust/schemas";
import { DEFAULT_LOCALE } from "@/lib/constants";
import { isLaravelR08AdapterEnabled, isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  buildAdminQueryString,
  laravelAdminFetch,
} from "@/features/admin/lib/laravel-admin-client";
import type { ActionResult, Locale } from "@/types";
import type { Json } from "@/types/database";
import type {
  AdminTrustLedgerItem,
  TrustEnforcementPolicy,
  TrustRoleContext,
  TrustViolationCategory,
} from "@/types/trust";

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

function revalidateTrustRoutes() {
  revalidatePath("/ar/admin/trust-safety");
  revalidatePath("/en/admin/trust-safety");
  revalidatePath("/ar/customer/trust-center");
  revalidatePath("/en/customer/trust-center");
}

export interface AdminTrustLedgerPageResult {
  items: AdminTrustLedgerItem[];
  total: number;
  page: number;
  pageSize: number;
}

export async function listAdminTrustLedgerAction(
  params: {
    filter?: "all" | "pending_approval" | "pending_appeals" | "reversals";
    search?: string;
    page?: number;
    pageSize?: number;
  },
  localeInput?: Locale,
): Promise<ActionResult<AdminTrustLedgerPageResult>> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "AdminTrust" });

  if (!isLaravelR08AdapterEnabled() && !isSupabaseConfigured()) {
    return {
      success: false,
      error: { code: "SUPABASE_NOT_CONFIGURED", message: t("errors.loadFailed") },
    };
  }

  const perm = await requireAdminPermission(
    ADMIN_PERMISSIONS.TRUST_READ,
    locale,
  );
  if (!perm.ok) {
    return {
      success: false,
      error: { code: perm.code, message: t("errors.forbidden") },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ ledger: AdminTrustLedgerPageResult }>(
      `/api/v1/admin/trust/ledger${buildAdminQueryString({
        view: "ledger",
        filter: params.filter ?? "all",
        search: params.search?.trim() || undefined,
        page: params.page ?? 1,
        pageSize: params.pageSize ?? 20,
      })}`,
      { method: "GET", locale },
    );
    if (!res.ok || !res.data.ledger) {
      return { success: false, error: { code: "LOAD_FAILED", message: t("errors.loadFailed") } };
    }
    return { success: true, data: res.data.ledger };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_list_trust_ledger", {
    p_filter: params.filter ?? "all",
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
    data: data as unknown as AdminTrustLedgerPageResult,
  };
}

export async function getAdminTrustPolicyAction(
  localeInput?: Locale,
): Promise<ActionResult<TrustEnforcementPolicy>> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "AdminTrust" });

  const perm = await requireAdminPermission(
    ADMIN_PERMISSIONS.TRUST_READ,
    locale,
  );
  if (!perm.ok) {
    return {
      success: false,
      error: { code: perm.code, message: t("errors.forbidden") },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ policy: Record<string, unknown> }>(
      "/api/v1/admin/trust/policy",
      { method: "GET", locale },
    );
    if (!res.ok || !res.data.policy) {
      return { success: true, data: { ...DEFAULT_TRUST_ENFORCEMENT_POLICY } };
    }
    const r = res.data.policy;
    const th = (r.thresholds ?? {}) as Record<string, unknown>;
    return {
      success: true,
      data: {
        ...DEFAULT_TRUST_ENFORCEMENT_POLICY,
        policyVersion: Number(r.policy_version ?? 1) || 1,
        minSampleSize: Number(r.min_sample_size ?? 10) || 10,
        successRateWindowDays:
          r.success_rate_window_days === null || r.success_rate_window_days === undefined
            ? null
            : Number(r.success_rate_window_days) || null,
        appealWindowDays: Number(r.appeal_window_days ?? 14) || 14,
        thresholds: {
          normalMax: Number(th.normal_max ?? 9),
          warningMax: Number(th.warning_max ?? 19),
          targetedRestrictionMax: Number(th.targeted_restriction_max ?? 39),
          transactionRestrictionMax: Number(th.transaction_restriction_max ?? 59),
          temporarySuspensionMax: Number(th.temporary_suspension_max ?? 79),
          elevatedReviewMin: Number(th.elevated_review_min ?? 80),
        },
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data } = await supabase
      .from("platform_settings")
      .select("value")
      .eq("key", TRUST_POLICY_SETTING_KEY)
      .maybeSingle<{ value: unknown }>();

    if (!data?.value || typeof data.value !== "object" || Array.isArray(data.value)) {
      return { success: true, data: { ...DEFAULT_TRUST_ENFORCEMENT_POLICY } };
    }

    const r = data.value as Record<string, unknown>;
    const th = (r.thresholds ?? {}) as Record<string, unknown>;
    return {
      success: true,
      data: {
        ...DEFAULT_TRUST_ENFORCEMENT_POLICY,
        policyVersion: Number(r.policy_version ?? 1) || 1,
        minSampleSize: Number(r.min_sample_size ?? 10) || 10,
        successRateWindowDays:
          r.success_rate_window_days === null ||
          r.success_rate_window_days === undefined
            ? null
            : Number(r.success_rate_window_days) || null,
        appealWindowDays: Number(r.appeal_window_days ?? 14) || 14,
        thresholds: {
          normalMax: Number(th.normal_max ?? 9),
          warningMax: Number(th.warning_max ?? 19),
          targetedRestrictionMax: Number(th.targeted_restriction_max ?? 39),
          transactionRestrictionMax: Number(
            th.transaction_restriction_max ?? 59,
          ),
          temporarySuspensionMax: Number(th.temporary_suspension_max ?? 79),
          elevatedReviewMin: Number(th.elevated_review_min ?? 80),
        },
      },
    };
  } catch {
    return { success: true, data: { ...DEFAULT_TRUST_ENFORCEMENT_POLICY } };
  }
}

export async function recordAdminTrustViolationAction(
  input: {
    subjectUserId: string;
    roleContext: TrustRoleContext;
    violationCategory: TrustViolationCategory;
    evidenceReference: string;
    findingsSummary: string;
    participantVisibleReason: string;
    relatedDisputeId?: string | null;
    relatedSafetyReportId?: string | null;
    relatedRequestId?: string | null;
    incidentKey?: string | null;
  },
  localeInput?: Locale,
): Promise<ActionResult<{ caseCode: string; approvalStatus: string }>> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "AdminTrust" });

  const perm = await requireAdminPermission(
    ADMIN_PERMISSIONS.TRUST_MANAGE,
    locale,
  );
  if (!perm.ok) {
    return {
      success: false,
      error: { code: perm.code, message: t("errors.manageForbidden") },
    };
  }

  const parsed = adminRecordTrustViolationSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: t("errors.validationFailed"),
      },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ violation: { case_code?: string; approval_status?: string } }>(
      "/api/v1/admin/trust/ledger",
      { method: "POST", body: parsed.data, locale },
    );
    if (!res.ok) {
      if (res.error.code === "CONFLICT_OF_INTEREST") {
        return { success: false, error: { code: "CONFLICT_OF_INTEREST", message: t("errors.conflictOfInterest") } };
      }
      if (res.error.code === "UNRESOLVED_CASE_FORBIDDEN") {
        return { success: false, error: { code: "UNRESOLVED_CASE_FORBIDDEN", message: t("errors.unresolvedCase") } };
      }
      if (res.error.code === "DUPLICATE_INCIDENT") {
        return { success: false, error: { code: "DUPLICATE_INCIDENT", message: t("errors.duplicateIncident") } };
      }
      return { success: false, error: { code: "ACTION_FAILED", message: t("errors.actionFailed") } };
    }
    revalidateTrustRoutes();
    return {
      success: true,
      data: {
        caseCode: String(res.data.violation?.case_code ?? ""),
        approvalStatus: String(res.data.violation?.approval_status ?? "approved"),
      },
    };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_record_trust_violation", {
    p_subject_user_id: parsed.data.subjectUserId,
    p_role_context: parsed.data.roleContext,
    p_violation_category: parsed.data.violationCategory,
    p_evidence_reference: parsed.data.evidenceReference,
    p_findings_summary: parsed.data.findingsSummary,
    p_participant_visible_reason: parsed.data.participantVisibleReason,
    p_related_dispute_id: parsed.data.relatedDisputeId ?? null,
    p_related_safety_report_id: parsed.data.relatedSafetyReportId ?? null,
    p_related_request_id: parsed.data.relatedRequestId ?? null,
    p_incident_key: parsed.data.incidentKey ?? null,
  });

  if (error) {
    const msg = error.message ?? "";
    if (msg.includes("CONFLICT_OF_INTEREST")) {
      return {
        success: false,
        error: { code: "CONFLICT_OF_INTEREST", message: t("errors.conflictOfInterest") },
      };
    }
    if (msg.includes("UNRESOLVED_CASE_FORBIDDEN")) {
      return {
        success: false,
        error: { code: "UNRESOLVED_CASE_FORBIDDEN", message: t("errors.unresolvedCase") },
      };
    }
    if (msg.includes("uq_trust_ledger_incident_dedup")) {
      return {
        success: false,
        error: { code: "DUPLICATE_INCIDENT", message: t("errors.duplicateIncident") },
      };
    }
    return {
      success: false,
      error: { code: "ACTION_FAILED", message: t("errors.actionFailed") },
    };
  }

  revalidateTrustRoutes();
  const payload = (data ?? {}) as {
    case_code?: string;
    approval_status?: string;
  };
  return {
    success: true,
    data: {
      caseCode: String(payload.case_code ?? ""),
      approvalStatus: String(payload.approval_status ?? "approved"),
    },
  };
}

export async function approveAdminTrustViolationAction(
  input: { entryId: string; decision: "approved" | "rejected"; reason: string },
  localeInput?: Locale,
): Promise<ActionResult<{ ok: true }>> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "AdminTrust" });

  const perm = await requireAdminPermission(
    ADMIN_PERMISSIONS.TRUST_APPROVE,
    locale,
  );
  if (!perm.ok) {
    return {
      success: false,
      error: { code: perm.code, message: t("errors.approveForbidden") },
    };
  }

  const parsed = adminApproveTrustViolationSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: { code: "VALIDATION_ERROR", message: t("errors.validationFailed") },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ result: unknown }>(
      `/api/v1/admin/trust/ledger/${encodeURIComponent(parsed.data.entryId)}/approve`,
      { method: "POST", body: { decision: parsed.data.decision, reason: parsed.data.reason }, locale },
    );
    if (!res.ok) {
      return { success: false, error: { code: "ACTION_FAILED", message: t("errors.actionFailed") } };
    }
    revalidateTrustRoutes();
    return { success: true, data: { ok: true } };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("admin_approve_trust_violation", {
    p_entry_id: parsed.data.entryId,
    p_decision: parsed.data.decision,
    p_reason: parsed.data.reason,
  });

  if (error) {
    return {
      success: false,
      error: { code: "ACTION_FAILED", message: t("errors.actionFailed") },
    };
  }

  revalidateTrustRoutes();
  return { success: true, data: { ok: true } };
}

export async function reverseAdminTrustViolationAction(
  input: { entryId: string; reversalReason: string },
  localeInput?: Locale,
): Promise<ActionResult<{ ok: true }>> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "AdminTrust" });

  const perm = await requireAdminPermission(
    ADMIN_PERMISSIONS.TRUST_APPROVE,
    locale,
  );
  if (!perm.ok) {
    return {
      success: false,
      error: { code: perm.code, message: t("errors.approveForbidden") },
    };
  }

  const parsed = adminReverseTrustViolationSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: { code: "VALIDATION_ERROR", message: t("errors.validationFailed") },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ reversal: unknown }>(
      `/api/v1/admin/trust/ledger/${encodeURIComponent(parsed.data.entryId)}/reverse`,
      { method: "POST", body: { reversalReason: parsed.data.reversalReason }, locale },
    );
    if (!res.ok) {
      return { success: false, error: { code: "ACTION_FAILED", message: t("errors.actionFailed") } };
    }
    revalidateTrustRoutes();
    return { success: true, data: { ok: true } };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("admin_reverse_trust_violation", {
    p_entry_id: parsed.data.entryId,
    p_reversal_reason: parsed.data.reversalReason,
  });

  if (error) {
    return {
      success: false,
      error: { code: "ACTION_FAILED", message: t("errors.actionFailed") },
    };
  }

  revalidateTrustRoutes();
  return { success: true, data: { ok: true } };
}

export async function decideAdminTrustAppealAction(
  input: {
    entryId: string;
    appealDecision: "upheld" | "overturned";
    decisionNote: string;
  },
  localeInput?: Locale,
): Promise<ActionResult<{ ok: true }>> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "AdminTrust" });

  const perm = await requireAdminPermission(
    ADMIN_PERMISSIONS.TRUST_APPROVE,
    locale,
  );
  if (!perm.ok) {
    return {
      success: false,
      error: { code: perm.code, message: t("errors.approveForbidden") },
    };
  }

  const parsed = adminDecideTrustAppealSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: { code: "VALIDATION_ERROR", message: t("errors.validationFailed") },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ appeal: unknown }>(
      `/api/v1/admin/trust/ledger/${encodeURIComponent(parsed.data.entryId)}/appeal-decision`,
      {
        method: "POST",
        body: { appealDecision: parsed.data.appealDecision, decisionNote: parsed.data.decisionNote },
        locale,
      },
    );
    if (!res.ok) {
      if (res.error.code === "APPEAL_REQUIRES_DIFFERENT_REVIEWER") {
        return {
          success: false,
          error: { code: "APPEAL_REQUIRES_DIFFERENT_REVIEWER", message: t("errors.differentReviewerRequired") },
        };
      }
      return { success: false, error: { code: "ACTION_FAILED", message: t("errors.actionFailed") } };
    }
    revalidateTrustRoutes();
    return { success: true, data: { ok: true } };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("admin_decide_trust_appeal", {
    p_entry_id: parsed.data.entryId,
    p_appeal_decision: parsed.data.appealDecision,
    p_decision_note: parsed.data.decisionNote,
  });

  if (error) {
    const msg = error.message ?? "";
    if (msg.includes("APPEAL_REQUIRES_DIFFERENT_REVIEWER")) {
      return {
        success: false,
        error: {
          code: "APPEAL_REQUIRES_DIFFERENT_REVIEWER",
          message: t("errors.differentReviewerRequired"),
        },
      };
    }
    return {
      success: false,
      error: { code: "ACTION_FAILED", message: t("errors.actionFailed") },
    };
  }

  revalidateTrustRoutes();
  return { success: true, data: { ok: true } };
}

export async function updateAdminTrustPolicyAction(
  input: {
    minSampleSize: number;
    successRateWindowDays: number | null;
    appealWindowDays: number;
    thresholds: {
      normalMax: number;
      warningMax: number;
      targetedRestrictionMax: number;
      transactionRestrictionMax: number;
      temporarySuspensionMax: number;
      elevatedReviewMin: number;
    };
  },
  localeInput?: Locale,
): Promise<ActionResult<TrustEnforcementPolicy>> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "AdminTrust" });

  const perm = await requireAdminPermission(
    ADMIN_PERMISSIONS.TRUST_APPROVE,
    locale,
  );
  if (!perm.ok) {
    return {
      success: false,
      error: { code: perm.code, message: t("errors.approveForbidden") },
    };
  }

  const parsed = updateTrustPolicySchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: { code: "VALIDATION_ERROR", message: t("errors.validationFailed") },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ policy: Record<string, unknown> }>(
      "/api/v1/admin/trust/policy",
      { method: "PUT", body: parsed.data, locale },
    );
    if (!res.ok) {
      return { success: false, error: { code: "SAVE_FAILED", message: t("errors.actionFailed") } };
    }
    const nextVersion = Number(res.data.policy?.policy_version ?? 2) || 2;
    revalidateTrustRoutes();
    return {
      success: true,
      data: {
        ...DEFAULT_TRUST_ENFORCEMENT_POLICY,
        policyVersion: nextVersion,
        minSampleSize: parsed.data.minSampleSize,
        successRateWindowDays: parsed.data.successRateWindowDays,
        appealWindowDays: parsed.data.appealWindowDays,
        thresholds: parsed.data.thresholds,
      },
    };
  }

  const supabase = await createSupabaseServerClient();
  const { data: savedPolicy, error } = await supabase.rpc(
    "admin_update_trust_enforcement_policy",
    {
      p_min_sample_size: parsed.data.minSampleSize,
      p_success_rate_window_days: parsed.data.successRateWindowDays,
      p_appeal_window_days: parsed.data.appealWindowDays,
      p_thresholds: {
        normal_max: parsed.data.thresholds.normalMax,
        warning_max: parsed.data.thresholds.warningMax,
        targeted_restriction_max: parsed.data.thresholds.targetedRestrictionMax,
        transaction_restriction_max:
          parsed.data.thresholds.transactionRestrictionMax,
        temporary_suspension_max: parsed.data.thresholds.temporarySuspensionMax,
        elevated_review_min: parsed.data.thresholds.elevatedReviewMin,
      } as Json,
    },
  );

  if (error) {
    return {
      success: false,
      error: { code: "SAVE_FAILED", message: t("errors.actionFailed") },
    };
  }

  const savedObj =
    savedPolicy && typeof savedPolicy === "object" && !Array.isArray(savedPolicy)
      ? (savedPolicy as Record<string, unknown>)
      : {};
  const nextVersion = Number(savedObj.policy_version ?? 2) || 2;

  revalidateTrustRoutes();
  return {
    success: true,
    data: {
      ...DEFAULT_TRUST_ENFORCEMENT_POLICY,
      policyVersion: nextVersion,
      minSampleSize: parsed.data.minSampleSize,
      successRateWindowDays: parsed.data.successRateWindowDays,
      appealWindowDays: parsed.data.appealWindowDays,
      thresholds: parsed.data.thresholds,
    },
  };
}

export interface AdminTrustQueueSummary {
  pendingApprovals: number;
  pendingAppeals: number;
}

export interface TrustTargetUserOption {
  id: string;
  fullName: string;
  email: string | null;
  accountStatus: string;
  isActive: boolean;
}

export interface TrustResolvedDisputeOption {
  id: string;
  caseNumber: string;
  customerName: string | null;
  providerName: string | null;
  serviceTitleAr: string | null;
  serviceTitleEn: string | null;
}

const TRUST_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function getAdminTrustQueueSummaryAction(
  localeInput?: Locale,
): Promise<ActionResult<AdminTrustQueueSummary>> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "AdminTrust" });

  if (!isLaravelR08AdapterEnabled() && !isSupabaseConfigured()) {
    return {
      success: true,
      data: { pendingApprovals: 0, pendingAppeals: 0 },
    };
  }

  const perm = await requireAdminPermission(
    ADMIN_PERMISSIONS.TRUST_READ,
    locale,
  );
  if (!perm.ok) {
    return {
      success: false,
      error: { code: perm.code, message: t("errors.forbidden") },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ summary: AdminTrustQueueSummary }>(
      "/api/v1/admin/trust/ledger?view=summary",
      { method: "GET", locale },
    );
    if (!res.ok || !res.data.summary) {
      return { success: false, error: { code: "LOAD_FAILED", message: t("errors.loadFailed") } };
    }
    return { success: true, data: res.data.summary };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const [approvalsRes, appealsRes] = await Promise.all([
      supabase.rpc("admin_list_trust_ledger", {
        p_filter: "pending_approval",
        p_search: null,
        p_page: 1,
        p_page_size: 1,
      }),
      supabase.rpc("admin_list_trust_ledger", {
        p_filter: "pending_appeals",
        p_search: null,
        p_page: 1,
        p_page_size: 1,
      }),
    ]);

    const parseTotal = (res: { data: unknown; error: unknown }): number => {
      if (res.error || !res.data || typeof res.data !== "object") return 0;
      const val = Number((res.data as Record<string, unknown>).total ?? 0);
      return Number.isFinite(val) && val >= 0 ? val : 0;
    };

    return {
      success: true,
      data: {
        pendingApprovals: parseTotal(approvalsRes),
        pendingAppeals: parseTotal(appealsRes),
      },
    };
  } catch {
    return {
      success: false,
      error: { code: "LOAD_FAILED", message: t("errors.loadFailed") },
    };
  }
}

export async function searchAdminTrustUsersAction(
  searchInput: string,
  localeInput?: Locale,
): Promise<ActionResult<TrustTargetUserOption[]>> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "AdminTrust" });

  if (!isLaravelR08AdapterEnabled() && !isSupabaseConfigured()) {
    return { success: true, data: [] };
  }

  const perm = await requireAdminPermission(
    ADMIN_PERMISSIONS.TRUST_MANAGE,
    locale,
  );
  if (!perm.ok) {
    return {
      success: false,
      error: { code: perm.code, message: t("errors.manageForbidden") },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ users: TrustTargetUserOption[] }>(
      `/api/v1/admin/trust/ledger${buildAdminQueryString({
        view: "search_users",
        search: String(searchInput ?? "").trim() || undefined,
      })}`,
      { method: "GET", locale },
    );
    if (!res.ok) {
      return { success: false, error: { code: "LOAD_FAILED", message: t("errors.loadFailed") } };
    }
    return { success: true, data: res.data.users ?? [] };
  }

  const trimmed = String(searchInput ?? "").trim();
  const sanitized = trimmed.replace(/[%_\\,()]/g, "").slice(0, 80);

  try {
    const supabase = await createSupabaseServerClient();
    let query = supabase
      .from("profiles")
      .select("id, full_name, email, account_status, is_active")
      .neq("id", perm.admin.userId);

    if (TRUST_UUID_REGEX.test(trimmed)) {
      query = query.eq("id", trimmed);
    } else if (sanitized.length > 0) {
      query = query.or(
        `full_name.ilike.%${sanitized}%,email.ilike.%${sanitized}%`,
      );
    }

    const { data, error } = await query
      .order("created_at", { ascending: false })
      .limit(15)
      .returns<
        Array<{
          id: string;
          full_name: string | null;
          email: string | null;
          account_status: string | null;
          is_active: boolean | null;
        }>
      >();

    if (error) {
      return {
        success: false,
        error: { code: "LOAD_FAILED", message: t("errors.loadFailed") },
      };
    }

    return {
      success: true,
      data: (data ?? []).map((row) => ({
        id: row.id,
        fullName: row.full_name || row.email || row.id.slice(0, 8),
        email: row.email,
        accountStatus: row.account_status ?? "active",
        isActive: row.is_active !== false,
      })),
    };
  } catch {
    return {
      success: false,
      error: { code: "LOAD_FAILED", message: t("errors.loadFailed") },
    };
  }
}

export async function searchAdminResolvedDisputesAction(
  searchInput: string,
  localeInput?: Locale,
): Promise<ActionResult<TrustResolvedDisputeOption[]>> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "AdminTrust" });

  if (!isLaravelR08AdapterEnabled() && !isSupabaseConfigured()) {
    return { success: true, data: [] };
  }

  const perm = await requireAdminPermission(
    ADMIN_PERMISSIONS.TRUST_MANAGE,
    locale,
  );
  if (!perm.ok) {
    return {
      success: false,
      error: { code: perm.code, message: t("errors.manageForbidden") },
    };
  }

  if (!hasAdminPermission(perm.admin, ADMIN_PERMISSIONS.DISPUTES_READ)) {
    return { success: true, data: [] };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ disputes: TrustResolvedDisputeOption[] }>(
      `/api/v1/admin/trust/ledger${buildAdminQueryString({
        view: "search_resolved_disputes",
        search: searchInput.trim() || undefined,
      })}`,
      { method: "GET", locale },
    );
    if (!res.ok) {
      return { success: true, data: [] };
    }
    return { success: true, data: res.data.disputes ?? [] };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_list_dispute_cases", {
      p_status: "resolved",
      p_priority: null,
      p_search: searchInput.trim() || null,
      p_assigned_to_me: false,
      p_page: 1,
      p_page_size: 20,
    });

    if (error || !data || typeof data !== "object" || Array.isArray(data)) {
      return { success: true, data: [] };
    }

    const rawItems = Array.isArray((data as Record<string, unknown>).items)
      ? ((data as Record<string, unknown>).items as Array<
          Record<string, unknown>
        >)
      : [];

    return {
      success: true,
      data: rawItems.map((item) => ({
        id: String(item.id ?? ""),
        caseNumber: String(item.caseNumber ?? item.case_number ?? ""),
        customerName:
          typeof item.customerName === "string"
            ? item.customerName
            : typeof item.customer_name === "string"
              ? item.customer_name
              : null,
        providerName:
          typeof item.providerName === "string"
            ? item.providerName
            : typeof item.provider_name === "string"
              ? item.provider_name
              : null,
        serviceTitleAr:
          typeof item.serviceTitleAr === "string"
            ? item.serviceTitleAr
            : typeof item.service_title_ar === "string"
              ? item.service_title_ar
              : null,
        serviceTitleEn:
          typeof item.serviceTitleEn === "string"
            ? item.serviceTitleEn
            : typeof item.service_title_en === "string"
              ? item.service_title_en
              : null,
      })),
    };
  } catch {
    return { success: true, data: [] };
  }
}
