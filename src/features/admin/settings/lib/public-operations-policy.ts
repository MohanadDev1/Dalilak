import { unstable_cache } from "next/cache";

import {
  isLaravelCatalogAdapterEnabled,
  isLaravelR08AdapterEnabled,
  isSupabaseConfigured,
} from "@/lib/env";
import { laravelFetch } from "@/lib/laravel/client";
import { createSupabasePublicClient } from "@/lib/supabase/server";
import {
  DEFAULT_OPERATIONS_POLICY,
  OPERATIONS_POLICY_SETTING_KEY,
  parseOperationsPolicyValue,
  type OperationsPolicySettings,
} from "./platform-settings-schemas";

export const OPERATIONS_POLICY_CACHE_TAG = "platform-operations-policy" as const;

const fetchCachedOperationsPolicy = unstable_cache(
  async (): Promise<OperationsPolicySettings> => {
    if (!isSupabaseConfigured()) {
      return { ...DEFAULT_OPERATIONS_POLICY };
    }

    try {
      const supabase = createSupabasePublicClient();
      const { data, error } = await supabase
        .from("platform_settings")
        .select("value")
        .eq("key", OPERATIONS_POLICY_SETTING_KEY)
        .maybeSingle();

      if (error || !data) {
        return { ...DEFAULT_OPERATIONS_POLICY };
      }

      return parseOperationsPolicyValue(data.value);
    } catch {
      return { ...DEFAULT_OPERATIONS_POLICY };
    }
  },
  ["public-platform-operations-policy"],
  {
    revalidate: 60,
    tags: [OPERATIONS_POLICY_CACHE_TAG],
  },
);

/**
 * Reads the cached public operations policy (`announcementBanner*` & `maintenanceMode`).
 * Fails open to defaults if Supabase is unavailable or before migration 047 is applied.
 */
export async function getPublicOperationsPolicy(): Promise<OperationsPolicySettings> {
  if (isLaravelCatalogAdapterEnabled() || isLaravelR08AdapterEnabled()) {
    try {
      const res = await laravelFetch<{ policy?: Record<string, unknown> }>(
        "/api/v1/public/operations-policy",
        { method: "GET" },
      );
      const raw = res.ok ? res.data?.policy : null;
      if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        return parseOperationsPolicyValue({
          announcement_banner_enabled:
            raw.announcementBannerEnabled ?? raw.announcement_banner_enabled,
          announcement_banner_ar:
            raw.announcementBannerAr ?? raw.announcement_banner_ar,
          announcement_banner_en:
            raw.announcementBannerEn ?? raw.announcement_banner_en,
          maintenance_mode: raw.maintenanceMode ?? raw.maintenance_mode,
          maintenance_message_ar:
            raw.maintenanceMessageAr ?? raw.maintenance_message_ar,
          maintenance_message_en:
            raw.maintenanceMessageEn ?? raw.maintenance_message_en,
        });
      }
    } catch {
      return { ...DEFAULT_OPERATIONS_POLICY };
    }
    return { ...DEFAULT_OPERATIONS_POLICY };
  }

  return fetchCachedOperationsPolicy();
}
