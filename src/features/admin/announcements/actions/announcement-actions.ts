"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import {
  ADMIN_PERMISSIONS,
  hasAdminPermission,
  requireAdminPermission,
} from "@/features/admin/lib/admin-permissions";
import { DEFAULT_LOCALE } from "@/lib/constants";
import { isLaravelR08AdapterEnabled, isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  buildAdminQueryString,
  laravelAdminFetch,
} from "@/features/admin/lib/laravel-admin-client";
import type { ActionResult, Locale, ProfileRow } from "@/types";
import {
  ANNOUNCEMENT_ERROR_CODES,
  type AnnouncementErrorCode,
  ANNOUNCEMENTS_DEFAULT_PAGE_SIZE,
  parseAnnouncementRpcError,
  parseAnnouncementsHistoryPayload,
  sendSystemAnnouncementSchema,
} from "../lib/announcement-schemas";
import type {
  AnnouncementAudience,
  AnnouncementTargetUserOption,
  SendSystemAnnouncementInput,
  SendSystemAnnouncementResult,
  SystemAnnouncementHistoryResult,
} from "../types";

interface RpcClient {
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => Promise<{
    data: unknown;
    error: { code?: string; message?: string } | null;
  }>;
}

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

function isMissingRpcOrTableError(
  error: { code?: string; message?: string } | null,
): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    error.code === "42P01" ||
    Boolean(error.message?.includes("Could not find the function")) ||
    Boolean(error.message?.includes("does not exist"))
  );
}

function mapAnnouncementError(
  code: AnnouncementErrorCode,
  t: Awaited<ReturnType<typeof getTranslations<"AdminAnnouncements">>>,
): string {
  switch (code) {
    case ANNOUNCEMENT_ERROR_CODES.FORBIDDEN:
      return t("feedback.forbidden");
    case ANNOUNCEMENT_ERROR_CODES.DUPLICATE_ANNOUNCEMENT:
      return t("feedback.duplicateError");
    case ANNOUNCEMENT_ERROR_CODES.USER_NOT_FOUND:
      return t("feedback.userNotFound");
    case ANNOUNCEMENT_ERROR_CODES.TARGET_ACCOUNT_INACTIVE:
      return t("feedback.targetInactive");
    case ANNOUNCEMENT_ERROR_CODES.VALIDATION_ERROR:
      return t("feedback.validationError");
    case ANNOUNCEMENT_ERROR_CODES.MIGRATION_REQUIRED:
      return t("feedback.migrationRequired");
    default:
      return t("feedback.serverError");
  }
}

export async function listSystemAnnouncementsAction(
  pageInput = 1,
  localeInput?: Locale,
): Promise<ActionResult<SystemAnnouncementHistoryResult>> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "AdminAnnouncements" });

  if (!isLaravelR08AdapterEnabled() && !isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: ANNOUNCEMENT_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: t("feedback.supabaseNotConfigured"),
      },
    };
  }

  const permCheck = await requireAdminPermission(
    ADMIN_PERMISSIONS.SETTINGS_READ,
    locale,
  );
  if (!permCheck.ok) {
    return {
      success: false,
      error: {
        code:
          permCheck.code === "UNAUTHORIZED"
            ? ANNOUNCEMENT_ERROR_CODES.UNAUTHORIZED
            : ANNOUNCEMENT_ERROR_CODES.FORBIDDEN,
        message:
          permCheck.code === "UNAUTHORIZED"
            ? t("feedback.unauthorized")
            : t("feedback.forbidden"),
      },
    };
  }

  const canSend = hasAdminPermission(
    permCheck.admin,
    ADMIN_PERMISSIONS.SETTINGS_MANAGE,
  );
  const page = Number.isInteger(pageInput) && pageInput >= 1 ? pageInput : 1;
  const pageSize = ANNOUNCEMENTS_DEFAULT_PAGE_SIZE;
  const offset = (page - 1) * pageSize;

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ payload: unknown; canSend?: boolean }>(
      `/api/v1/admin/announcements${buildAdminQueryString({ page, pageSize })}`,
      { method: "GET", locale },
    );
    if (!res.ok) {
      return {
        success: false,
        error: { code: ANNOUNCEMENT_ERROR_CODES.SERVER_ERROR, message: t("feedback.loadError") },
      };
    }
    const mapped = parseAnnouncementsHistoryPayload(
      res.data.payload,
      page,
      pageSize,
      res.data.canSend ?? canSend,
    );
    if (!mapped) {
      return {
        success: false,
        error: { code: ANNOUNCEMENT_ERROR_CODES.SERVER_ERROR, message: t("feedback.loadError") },
      };
    }
    return { success: true, data: mapped };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const rpcClient = supabase as unknown as RpcClient;

    const { data, error } = await rpcClient.rpc(
      "admin_list_system_announcements",
      {
        p_limit: pageSize,
        p_offset: offset,
      },
    );

    if (error) {
      if (isMissingRpcOrTableError(error)) {
        return {
          success: true,
          data: {
            items: [],
            totalCount: 0,
            page: 1,
            pageSize,
            totalPages: 1,
            canSend,
            migrationPending: true,
          },
        };
      }
      return {
        success: false,
        error: {
          code: ANNOUNCEMENT_ERROR_CODES.SERVER_ERROR,
          message: t("feedback.loadError"),
        },
      };
    }

    const mapped = parseAnnouncementsHistoryPayload(
      data,
      page,
      pageSize,
      canSend,
    );
    if (!mapped) {
      return {
        success: false,
        error: {
          code: ANNOUNCEMENT_ERROR_CODES.SERVER_ERROR,
          message: t("feedback.loadError"),
        },
      };
    }

    return { success: true, data: mapped };
  } catch {
    return {
      success: false,
      error: {
        code: ANNOUNCEMENT_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.loadError"),
      },
    };
  }
}

export async function searchAnnouncementTargetUsersAction(
  searchInput: string,
  localeInput?: Locale,
): Promise<ActionResult<AnnouncementTargetUserOption[]>> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "AdminAnnouncements" });

  if (!isLaravelR08AdapterEnabled() && !isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: ANNOUNCEMENT_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: t("feedback.supabaseNotConfigured"),
      },
    };
  }

  const permCheck = await requireAdminPermission(
    ADMIN_PERMISSIONS.SETTINGS_MANAGE,
    locale,
  );
  if (!permCheck.ok) {
    return {
      success: false,
      error: {
        code: ANNOUNCEMENT_ERROR_CODES.FORBIDDEN,
        message: t("feedback.forbidden"),
      },
    };
  }

  const queryText = searchInput.trim().slice(0, 80);

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ users: AnnouncementTargetUserOption[] }>(
      `/api/v1/admin/announcements${buildAdminQueryString({ searchUsers: queryText })}`,
      { method: "GET", locale },
    );
    if (!res.ok) {
      return {
        success: false,
        error: { code: ANNOUNCEMENT_ERROR_CODES.SERVER_ERROR, message: t("feedback.loadError") },
      };
    }
    return { success: true, data: res.data.users ?? [] };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("profiles")
      .select("id, full_name, email, contact_email")
      .eq("is_active", true)
      .eq("account_status", "active")
      .order("created_at", { ascending: false })
      .limit(50)
      .returns<
        Array<Pick<ProfileRow, "id" | "full_name" | "email" | "contact_email">>
      >();

    if (error) {
      return {
        success: false,
        error: {
          code: ANNOUNCEMENT_ERROR_CODES.SERVER_ERROR,
          message: t("feedback.loadError"),
        },
      };
    }

    const term = queryText.toLowerCase();
    const matched = (data ?? [])
      .filter((p) => {
        if (!term) return true;
        return `${p.full_name} ${p.email ?? ""} ${p.contact_email ?? ""}`
          .toLowerCase()
          .includes(term);
      })
      .slice(0, 15)
      .map((p) => ({
        id: p.id,
        fullName: p.full_name,
        email: p.email ?? p.contact_email ?? null,
      }));

    return { success: true, data: matched };
  } catch {
    return {
      success: false,
      error: {
        code: ANNOUNCEMENT_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.loadError"),
      },
    };
  }
}

/**
 * Dispatches a bilingual `system_announcement` notification to the chosen audience
 * via batched, deduplicated, audited SQL RPC `public.admin_send_system_announcement`.
 */
export async function sendSystemAnnouncementAction(
  rawInput: SendSystemAnnouncementInput,
  localeInput?: Locale,
): Promise<ActionResult<SendSystemAnnouncementResult>> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "AdminAnnouncements" });

  if (!isLaravelR08AdapterEnabled() && !isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: ANNOUNCEMENT_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: t("feedback.supabaseNotConfigured"),
      },
    };
  }

  const permCheck = await requireAdminPermission(
    ADMIN_PERMISSIONS.SETTINGS_MANAGE,
    locale,
  );
  if (!permCheck.ok) {
    return {
      success: false,
      error: {
        code:
          permCheck.code === "UNAUTHORIZED"
            ? ANNOUNCEMENT_ERROR_CODES.UNAUTHORIZED
            : ANNOUNCEMENT_ERROR_CODES.FORBIDDEN,
        message:
          permCheck.code === "UNAUTHORIZED"
            ? t("feedback.unauthorized")
            : t("feedback.forbidden"),
      },
    };
  }

  const parsed = sendSystemAnnouncementSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: ANNOUNCEMENT_ERROR_CODES.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? t("feedback.validationError"),
      },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ announcement: Record<string, unknown> }>(
      "/api/v1/admin/announcements",
      { method: "POST", body: parsed.data, locale },
    );
    if (!res.ok) {
      const code = parseAnnouncementRpcError(res.error.code, String(res.status));
      return { success: false, error: { code, message: mapAnnouncementError(code, t) } };
    }
    const record = res.data.announcement ?? {};
    revalidatePath("/ar/admin/announcements");
    revalidatePath("/en/admin/announcements");
    revalidatePath("/ar/admin/audit-logs");
    revalidatePath("/en/admin/audit-logs");
    return {
      success: true,
      data: {
        id: String(record.id ?? ""),
        audience: (record.audience ?? parsed.data.audience) as AnnouncementAudience,
        targetUserId: record.target_user_id ? String(record.target_user_id) : null,
        recipientCount: Number(record.recipient_count ?? 0) || 0,
        createdAt: String(record.created_at ?? new Date().toISOString()),
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const rpcClient = supabase as unknown as RpcClient;

    const { data, error } = await rpcClient.rpc(
      "admin_send_system_announcement",
      {
        p_title_ar: parsed.data.titleAr,
        p_body_ar: parsed.data.bodyAr,
        p_title_en: parsed.data.titleEn,
        p_body_en: parsed.data.bodyEn,
        p_audience: parsed.data.audience,
        p_target_user_id: parsed.data.targetUserId ?? null,
        p_idempotency_key: parsed.data.idempotencyKey ?? null,
      },
    );

    if (error) {
      if (isMissingRpcOrTableError(error)) {
        return {
          success: false,
          error: {
            code: ANNOUNCEMENT_ERROR_CODES.MIGRATION_REQUIRED,
            message: t("feedback.migrationRequired"),
          },
        };
      }
      const code = parseAnnouncementRpcError(error.message, error.code);
      return {
        success: false,
        error: {
          code,
          message: mapAnnouncementError(code, t),
        },
      };
    }

    const record = (data ?? {}) as Record<string, unknown>;
    revalidatePath("/ar/admin/announcements");
    revalidatePath("/en/admin/announcements");
    revalidatePath("/ar/admin/audit-logs");
    revalidatePath("/en/admin/audit-logs");

    return {
      success: true,
      data: {
        id: String(record.id ?? ""),
        audience: (record.audience ?? parsed.data.audience) as AnnouncementAudience,
        targetUserId: record.target_user_id
          ? String(record.target_user_id)
          : null,
        recipientCount: Number(record.recipient_count ?? 0) || 0,
        createdAt: String(record.created_at ?? new Date().toISOString()),
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: ANNOUNCEMENT_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.serverError"),
      },
    };
  }
}
