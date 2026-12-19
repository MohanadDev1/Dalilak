import "server-only";

import { laravelFetch } from "@/lib/laravel/client";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import type { LaravelApiResult, LaravelFetchOptions } from "@/lib/laravel/types";
import type { Locale } from "@/types";

export function buildAdminQueryString(
  params: Record<string, string | number | boolean | null | undefined>,
): string {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") {
      continue;
    }
    qs.set(key, String(value));
  }
  const encoded = qs.toString();
  return encoded ? `?${encoded}` : "";
}

/**
 * Authenticated Next.js BFF -> Laravel `/api/v1/admin/*` transport helper.
 * Reads the HttpOnly `dalilak_session` cookie server-side and forwards it as
 * `Authorization: Bearer <token>`. Never falls back to Supabase.
 */
export async function laravelAdminFetch<T>(
  path: string,
  options: Omit<LaravelFetchOptions, "bearerToken"> & { locale?: Locale | string } = {},
): Promise<LaravelApiResult<T>> {
  const token = await getLaravelSessionToken();
  if (!token) {
    return {
      ok: false,
      status: 401,
      requestId: "",
      error: {
        code: "UNAUTHORIZED",
        message:
          options.locale === "en"
            ? "Please sign in to access the administration console."
            : "يرجى تسجيل الدخول للوصول إلى لوحة الإدارة.",
        status: 401,
        requestId: "",
      },
    };
  }

  return laravelFetch<T>(path, {
    ...options,
    bearerToken: token,
  });
}

/**
 * Authenticated raw text fetch (used for CSV downloads from `/api/v1/admin/users?format=csv`
 * and `/api/v1/admin/audit-logs?format=csv`).
 */
export async function laravelAdminFetchCsv(
  path: string,
  locale: Locale = "ar",
): Promise<
  | { ok: true; csv: string; rowCount: number; totalCount: number; truncated: boolean }
  | { ok: false; status: number; code: string; message: string }
> {
  const token = await getLaravelSessionToken();
  const baseUrl = (process.env.DALILAK_API_BASE_URL ?? "").trim().replace(/\/+$/, "");
  if (!token) {
    return {
      ok: false,
      status: 401,
      code: "UNAUTHORIZED",
      message: locale === "en" ? "Authentication required." : "يلزم تسجيل الدخول.",
    };
  }
  if (!baseUrl) {
    return {
      ok: false,
      status: 503,
      code: "LARAVEL_API_NOT_CONFIGURED",
      message: locale === "en" ? "API server is not configured." : "خادم الواجهة البرمجية غير مُعد.",
    };
  }

  try {
    const res = await fetch(`${baseUrl}${path}`, {
      method: "GET",
      headers: {
        Accept: "text/csv, application/json",
        Authorization: `Bearer ${token}`,
        "Accept-Language": locale,
      },
      cache: "no-store",
    });

    if (!res.ok) {
      let code = "SERVER_ERROR";
      let message = locale === "en" ? "Export failed." : "تعذّر التصدير.";
      try {
        const json = (await res.json()) as { error?: { code?: string; message?: string } };
        if (json?.error?.code) code = json.error.code;
        if (json?.error?.message) message = json.error.message;
      } catch {
        // ignore JSON parse errors
      }
      return { ok: false, status: res.status, code, message };
    }

    const csv = await res.text();
    const rowCount = Number(res.headers.get("x-export-row-count") ?? "0") || 0;
    const totalCount = Number(res.headers.get("x-export-total-count") ?? String(rowCount)) || rowCount;
    const truncated = res.headers.get("x-export-truncated") === "true";

    return { ok: true, csv, rowCount, totalCount, truncated };
  } catch {
    return {
      ok: false,
      status: 503,
      code: "BACKEND_UNAVAILABLE",
      message: locale === "en" ? "Unable to reach backend service." : "تعذّر الاتصال بالخادم الخلفي.",
    };
  }
}
