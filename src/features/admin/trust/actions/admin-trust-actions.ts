"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import { ADMIN_PERMISSIONS } from "@/features/admin/constants";
import { requireAdminPermission } from "@/features/admin/lib/admin-permissions";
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
import { isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { createSupabaseServerClient } from "@/lib/supabase/server";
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

  if (!isSupabaseConfigured()) {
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

  const supabase = await createSupabaseServerClient();
  const { data: existing } = await supabase
    .from("platform_settings")
    .select("value")
    .eq("key", TRUST_POLICY_SETTING_KEY)
    .maybeSingle<{ value: unknown }>();

  const existingObj =
    existing?.value &&
    typeof existing.value === "object" &&
    !Array.isArray(existing.value)
      ? (existing.value as Record<string, unknown>)
      : {};
  const nextVersion = (Number(existingObj.policy_version ?? 1) || 1) + 1;

  const nextValue: Record<string, unknown> = {
    ...existingObj,
    policy_version: nextVersion,
    min_sample_size: parsed.data.minSampleSize,
    success_rate_window_days: parsed.data.successRateWindowDays,
    appeal_window_days: parsed.data.appealWindowDays,
    thresholds: {
      normal_max: parsed.data.thresholds.normalMax,
      warning_max: parsed.data.thresholds.warningMax,
      targeted_restriction_max: parsed.data.thresholds.targetedRestrictionMax,
      transaction_restriction_max:
        parsed.data.thresholds.transactionRestrictionMax,
      temporary_suspension_max: parsed.data.thresholds.temporarySuspensionMax,
      elevated_review_min: parsed.data.thresholds.elevatedReviewMin,
    },
  };

  const { error } = await supabase.from("platform_settings").upsert(
    {
      key: TRUST_POLICY_SETTING_KEY,
      value: nextValue as Json,
      description:
        "WP06 versioned trust metrics, misconduct points catalog, progressive enforcement thresholds, and expiration windows.",
      updated_by: perm.admin.userId,
    },
    { onConflict: "key" },
  );

  if (error) {
    return {
      success: false,
      error: { code: "SAVE_FAILED", message: t("errors.actionFailed") },
    };
  }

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
