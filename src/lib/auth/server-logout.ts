"use server";

import { revalidatePath } from "next/cache";

import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import { isLaravelAuthAdapterEnabled, isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import {
  clearAllLaravelAuthCookies,
  getLaravelSessionToken,
} from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
import { createSupabaseServerClient } from "@/lib/supabase";
import type { ActionResult, Locale } from "@/types";

/**
 * Unified server-side sign-out action shared across all 4 navigation shells
 * (`DashboardSidebar`, `MobileNavigationDrawer`, `UserMenu`, `AdminSidebar`)
 * and `logoutAction` (`src/features/authentication/actions.ts`).
 *
 * Security:
 * - Zero browser Supabase SDK usage.
 * - In Laravel auth mode (`DALILAK_AUTH_ADAPTER_ENABLED=true`): revokes the active
 *   Sanctum token server-side (`POST /api/v1/auth/logout`) and clears HttpOnly
 *   `dalilak_session` & `dalilak_recovery_session` cookies unconditionally.
 * - In legacy mode: signs out through the server-only Supabase SSR client.
 */
export async function serverSignOutAction(
  locale?: Locale,
): Promise<ActionResult<{ redirectTo: string }>> {
  const resolvedLocale: Locale =
    locale && isValidLocale(locale) ? locale : DEFAULT_LOCALE;

  if (isLaravelAuthAdapterEnabled()) {
    try {
      const token = await getLaravelSessionToken();
      if (token) {
        await laravelFetch("/api/v1/auth/logout", {
          method: "POST",
          body: {},
          bearerToken: token,
          locale: resolvedLocale,
          timeoutMs: 5_000,
        });
      }
    } finally {
      await clearAllLaravelAuthCookies();
      revalidatePath("/", "layout");
    }

    return {
      success: true,
      data: { redirectTo: ROUTES.auth.login },
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: true,
      data: { redirectTo: ROUTES.auth.login },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut();
    revalidatePath("/", "layout");
  } catch {
    // Always return safe redirect target so UI shells complete sign-out navigation
  }

  return {
    success: true,
    data: { redirectTo: ROUTES.auth.login },
  };
}
