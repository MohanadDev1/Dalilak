import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import {
  getServerServiceRoleKey,
  getSupabasePublicConfig,
  isSupabaseConfigured,
} from "@/lib/env";
import type { Database } from "@/types";

/**
 * Checks whether both public Supabase config and the server-only
 * `SUPABASE_SERVICE_ROLE_KEY` are available in the current server environment.
 */
export function isSupabaseAdminConfigured(): boolean {
  if (typeof window !== "undefined" || !isSupabaseConfigured()) {
    return false;
  }

  try {
    return Boolean(getServerServiceRoleKey());
  } catch {
    return false;
  }
}

/**
 * Creates a strictly server-only Supabase admin client using `SUPABASE_SERVICE_ROLE_KEY`.
 *
 * SECURITY:
 * - Throws immediately if called from a browser environment.
 * - Never imported in Client Components or exported from shared barrels.
 * - Disables session persistence and auto-refresh.
 */
export function createSupabaseAdminClient(): SupabaseClient<Database> {
  if (typeof window !== "undefined") {
    throw new Error(
      "Security Violation: createSupabaseAdminClient() cannot be invoked in client-side code.",
    );
  }

  const { url } = getSupabasePublicConfig();
  const serviceRoleKey = getServerServiceRoleKey();

  return createClient<Database>(url, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}
