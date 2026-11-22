import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

import { getSupabasePublicConfig } from "@/lib/env";
import type { Database } from "@/types";

/**
 * Creates a typed Supabase client for browser / Client Components (`"use client"`).
 *
 * SECURITY:
 * - Uses only public `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
 * - Enforces Row Level Security (RLS) on every database query.
 * - Never exposes `SUPABASE_SERVICE_ROLE_KEY`.
 */
export function createSupabaseBrowserClient(): SupabaseClient<Database> {
  const { url, anonKey } = getSupabasePublicConfig();
  return createBrowserClient<Database>(url, anonKey);
}
