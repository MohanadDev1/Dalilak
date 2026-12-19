"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import { resolveActiveMutationUser } from "@/features/authentication/queries";
import { DEFAULT_LOCALE } from "@/lib/constants";
import { isLaravelR07AdapterEnabled, isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
import { createSupabaseServerClient } from "@/lib/supabase";
import type { ActionResult, Locale } from "@/types";
import type { SubmitSafetyReportInput } from "@/types/dispute";
import { SAFETY_REPORT_ERROR_CODES } from "./constants";
import { submitSafetyReportSchema } from "./schemas";

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

/**
 * Server Action: Submits a General Safety Report (strictly separate from
 * order transaction disputes). Never imposes automatic penalties on any account
 * or listing — routes safely into the `reports:read` / `reports:manage` queue.
 */
export async function submitSafetyReportAction(
  input: SubmitSafetyReportInput,
  localeInput?: Locale,
): Promise<ActionResult<{ reportId: string; caseNumber: string }>> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "SafetyReports" });

  if (isLaravelR07AdapterEnabled()) {
    const auth = await resolveActiveMutationUser(
      locale,
      SAFETY_REPORT_ERROR_CODES.UNAUTHORIZED,
      t("feedback.unauthorizedError"),
    );
    if (!auth.ok) {
      return auth.result;
    }

    const parsed = submitSafetyReportSchema.safeParse(input);
    if (!parsed.success) {
      return {
        success: false,
        error: {
          code: SAFETY_REPORT_ERROR_CODES.VALIDATION_ERROR,
          message: t("feedback.descriptionRequired"),
        },
      };
    }

    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: SAFETY_REPORT_ERROR_CODES.UNAUTHORIZED,
          message: t("feedback.unauthorizedError"),
        },
      };
    }

    const res = await laravelFetch<{ reportId?: string; caseNumber?: string }>(
      "/api/v1/safety-reports",
      {
        method: "POST",
        locale,
        bearerToken: token,
        body: {
          targetType: parsed.data.targetType,
          targetId: parsed.data.targetId ?? null,
          category: parsed.data.category,
          description: parsed.data.description,
        },
      },
    );

    if (!res.ok) {
      const code = res.error.code;
      if (code === "RATE_LIMIT_EXCEEDED" || res.status === 429) {
        return {
          success: false,
          error: {
            code: SAFETY_REPORT_ERROR_CODES.RATE_LIMIT_EXCEEDED,
            message: t("feedback.rateLimitError"),
          },
        };
      }
      if (code === "DUPLICATE_OPEN_REPORT") {
        return {
          success: false,
          error: {
            code: SAFETY_REPORT_ERROR_CODES.DUPLICATE_OPEN_REPORT,
            message: t("feedback.duplicateError"),
          },
        };
      }
      if (code === "SELF_REPORT_FORBIDDEN") {
        return {
          success: false,
          error: {
            code: SAFETY_REPORT_ERROR_CODES.SELF_REPORT_FORBIDDEN,
            message: t("feedback.selfReportError"),
          },
        };
      }
      if (code === "UNAUTHORIZED" || res.status === 401) {
        return {
          success: false,
          error: {
            code: SAFETY_REPORT_ERROR_CODES.UNAUTHORIZED,
            message: t("feedback.unauthorizedError"),
          },
        };
      }
      if (code === "VALIDATION_ERROR") {
        return {
          success: false,
          error: {
            code: SAFETY_REPORT_ERROR_CODES.VALIDATION_ERROR,
            message: t("feedback.descriptionRequired"),
          },
        };
      }

      return {
        success: false,
        error: {
          code: SAFETY_REPORT_ERROR_CODES.SAVE_FAILED,
          message: t("feedback.genericError"),
        },
      };
    }

    revalidatePath("/ar/admin/disputes");
    revalidatePath("/en/admin/disputes");

    return {
      success: true,
      data: {
        reportId: String(res.data?.reportId ?? ""),
        caseNumber: String(res.data?.caseNumber ?? ""),
      },
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: SAFETY_REPORT_ERROR_CODES.SAVE_FAILED,
        message: t("feedback.genericError"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    locale,
    SAFETY_REPORT_ERROR_CODES.UNAUTHORIZED,
    t("feedback.unauthorizedError"),
  );
  if (!auth.ok) {
    return auth.result;
  }

  const parsed = submitSafetyReportSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: SAFETY_REPORT_ERROR_CODES.VALIDATION_ERROR,
        message: t("feedback.descriptionRequired"),
      },
    };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("submit_safety_report", {
    p_target_type: parsed.data.targetType,
    p_target_id: parsed.data.targetId ?? null,
    p_category: parsed.data.category,
    p_description: parsed.data.description,
  });

  if (error) {
    const msg = error.message ?? "";
    if (error.code === "PGRST202" || error.code === "42883") {
      return {
        success: false,
        error: {
          code: SAFETY_REPORT_ERROR_CODES.MIGRATION_REQUIRED,
          message: t("feedback.migrationRequired"),
        },
      };
    }
    if (msg.includes("RATE_LIMIT_EXCEEDED")) {
      return {
        success: false,
        error: {
          code: SAFETY_REPORT_ERROR_CODES.RATE_LIMIT_EXCEEDED,
          message: t("feedback.rateLimitError"),
        },
      };
    }
    if (msg.includes("DUPLICATE_OPEN_REPORT")) {
      return {
        success: false,
        error: {
          code: SAFETY_REPORT_ERROR_CODES.DUPLICATE_OPEN_REPORT,
          message: t("feedback.duplicateError"),
        },
      };
    }
    if (msg.includes("SELF_REPORT_FORBIDDEN")) {
      return {
        success: false,
        error: {
          code: SAFETY_REPORT_ERROR_CODES.SELF_REPORT_FORBIDDEN,
          message: t("feedback.selfReportError"),
        },
      };
    }

    return {
      success: false,
      error: {
        code: SAFETY_REPORT_ERROR_CODES.SAVE_FAILED,
        message: t("feedback.genericError"),
      },
    };
  }

  const payload = (data ?? {}) as { report_id?: string; case_number?: string };
  revalidatePath("/ar/admin/disputes");
  revalidatePath("/en/admin/disputes");

  return {
    success: true,
    data: {
      reportId: String(payload.report_id ?? ""),
      caseNumber: String(payload.case_number ?? ""),
    },
  };
}
