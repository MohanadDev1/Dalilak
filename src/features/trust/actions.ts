"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import { getCurrentAuthUser } from "@/features/authentication/queries";
import { DEFAULT_LOCALE } from "@/lib/constants";
import { isLaravelR07AdapterEnabled, isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { ActionResult, Locale } from "@/types";
import type { UserTrustCenterData } from "@/types/trust";
import { requestTrustViolationAppealSchema } from "./schemas";

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

/**
 * Fetches the authenticated user's own Trust Center standing, confirmed approved
 * violations/reversals, active restrictions, and appeal eligibility.
 * Note: even restricted or temporarily suspended users retain read access to
 * their own Trust Center and appeal workflow to protect due process!
 */
export async function getMyTrustCenterAction(
  localeInput?: Locale,
): Promise<ActionResult<UserTrustCenterData>> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "TrustCenter" });

  if (isLaravelR07AdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: { code: "UNAUTHORIZED", message: t("feedback.unauthorized") },
      };
    }

    const res = await laravelFetch<{ trustCenter?: UserTrustCenterData }>(
      "/api/v1/trust/me",
      {
        method: "GET",
        locale,
        bearerToken: token,
      },
    );

    if (!res.ok || !res.data?.trustCenter) {
      if (!res.ok && (res.status === 401 || res.error.code === "UNAUTHORIZED")) {
        return {
          success: false,
          error: { code: "UNAUTHORIZED", message: t("feedback.unauthorized") },
        };
      }
      return {
        success: false,
        error: { code: "LOAD_FAILED", message: t("feedback.loadError") },
      };
    }

    return {
      success: true,
      data: res.data.trustCenter,
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: { code: "SUPABASE_NOT_CONFIGURED", message: t("feedback.loadError") },
    };
  }

  const user = await getCurrentAuthUser();
  if (!user) {
    return {
      success: false,
      error: { code: "UNAUTHORIZED", message: t("feedback.unauthorized") },
    };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("get_my_trust_center");

  if (error) {
    if (error.code === "PGRST202" || error.code === "42883") {
      return {
        success: true,
        data: {
          accountStatus: "active",
          activePoints: 0,
          thresholds: {
            normal_max: 9,
            warning_max: 19,
            targeted_restriction_max: 39,
            transaction_restriction_max: 59,
            temporary_suspension_max: 79,
            elevated_review_min: 80,
          },
          policyVersion: 1,
          violations: [],
          restrictions: [],
          providerMetrics: null,
        },
      };
    }

    return {
      success: false,
      error: { code: "LOAD_FAILED", message: t("feedback.loadError") },
    };
  }

  return {
    success: true,
    data: data as unknown as UserTrustCenterData,
  };
}

/**
 * Allows the subject user to file a formal appeal on an approved violation
 * within `appeal_eligible_until`. Preserves the original decision immutably.
 */
export async function requestTrustViolationAppealAction(
  input: { entryId: string; appealReason: string },
  localeInput?: Locale,
): Promise<ActionResult<UserTrustCenterData>> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "TrustCenter" });

  const user = await getCurrentAuthUser();
  if (!user) {
    return {
      success: false,
      error: { code: "UNAUTHORIZED", message: t("feedback.unauthorized") },
    };
  }

  const parsed = requestTrustViolationAppealSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: t("feedback.appealReasonRequired"),
      },
    };
  }

  if (isLaravelR07AdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: { code: "UNAUTHORIZED", message: t("feedback.unauthorized") },
      };
    }

    const res = await laravelFetch<{ trustCenter?: UserTrustCenterData | null }>(
      `/api/v1/trust/violations/${encodeURIComponent(parsed.data.entryId)}/appeal`,
      {
        method: "POST",
        locale,
        bearerToken: token,
        body: {
          appealReason: parsed.data.appealReason,
        },
      },
    );

    if (!res.ok) {
      if (res.error.code === "APPEAL_WINDOW_EXPIRED") {
        return {
          success: false,
          error: {
            code: "APPEAL_WINDOW_EXPIRED",
            message: t("feedback.appealWindowExpired"),
          },
        };
      }
      if (res.error.code === "APPEAL_ALREADY_SUBMITTED") {
        return {
          success: false,
          error: {
            code: "APPEAL_ALREADY_SUBMITTED",
            message: t("feedback.appealAlreadySubmitted"),
          },
        };
      }
      return {
        success: false,
        error: { code: "ACTION_FAILED", message: t("feedback.appealFailed") },
      };
    }

    revalidatePath("/ar/customer/trust-center");
    revalidatePath("/en/customer/trust-center");
    revalidatePath("/ar/admin/trust-safety");
    revalidatePath("/en/admin/trust-safety");

    if (res.data?.trustCenter) {
      return {
        success: true,
        data: res.data.trustCenter,
      };
    }

    return getMyTrustCenterAction(locale);
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("request_trust_violation_appeal", {
    p_entry_id: parsed.data.entryId,
    p_appeal_reason: parsed.data.appealReason,
  });

  if (error) {
    const msg = error.message ?? "";
    if (msg.includes("APPEAL_WINDOW_EXPIRED")) {
      return {
        success: false,
        error: {
          code: "APPEAL_WINDOW_EXPIRED",
          message: t("feedback.appealWindowExpired"),
        },
      };
    }
    if (msg.includes("APPEAL_ALREADY_SUBMITTED")) {
      return {
        success: false,
        error: {
          code: "APPEAL_ALREADY_SUBMITTED",
          message: t("feedback.appealAlreadySubmitted"),
        },
      };
    }
    return {
      success: false,
      error: { code: "ACTION_FAILED", message: t("feedback.appealFailed") },
    };
  }

  revalidatePath("/ar/customer/trust-center");
  revalidatePath("/en/customer/trust-center");
  revalidatePath("/ar/admin/trust-safety");
  revalidatePath("/en/admin/trust-safety");

  return getMyTrustCenterAction(locale);
}
