import { unstable_cache } from "next/cache";

import { isSupabaseConfigured } from "@/lib/env";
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
  return fetchCachedOperationsPolicy();
}
