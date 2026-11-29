import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";

import { getSupabasePublicConfig } from "@/lib/env";
import type { Database } from "@/types";

let cachedPublicClient: SupabaseClient<Database> | null = null;
let cachedPublicClientKey: string | null = null;

/**
 * Creates a cookie-free, read-only public Supabase client for strictly public,
 * anonymous-visible catalog queries (e.g. active categories, published services,
 * published providers).
 *
 * SECURITY:
 * - Uses only the public anon key with `persistSession: false` (never reads
 *   cookies and never carries any user session), so PostgreSQL RLS enforces the
 *   exact anonymous public visibility rules.
 * - Safe to invoke inside Next.js `unstable_cache` without triggering dynamic
 *   `cookies()` opt-outs.
 */
export function createSupabasePublicClient(): SupabaseClient<Database> {
  const { url, anonKey } = getSupabasePublicConfig();
  const configKey = `${url}::${anonKey}`;

  if (cachedPublicClient && cachedPublicClientKey === configKey) {
    return cachedPublicClient;
  }

  cachedPublicClient = createClient<Database>(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  cachedPublicClientKey = configKey;
  return cachedPublicClient;
}

/**
 * Creates a typed Supabase client for Server Components, Server Actions, and Route Handlers.
 *
 * SECURITY:
 * - Reads and writes session cookies via Next.js `cookies()` with secure defaults.
 * - Uses the public anon key so all queries execute under Row Level Security (RLS).
 * - Never exposes or uses the service role key for user-scoped operations.
 */
export async function createSupabaseServerClient(): Promise<
  SupabaseClient<Database>
> {
  const { url, anonKey } = getSupabasePublicConfig();
  const cookieStore = await cookies();

  return createServerClient<Database>(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, {
              ...options,
              sameSite: options?.sameSite ?? "lax",
              secure: options?.secure ?? process.env.NODE_ENV === "production",
              path: options?.path ?? "/",
            });
          });
        } catch {
          // `setAll` can be called from a Server Component where mutating cookies is not allowed.
          // Safe to ignore because Middleware (`src/middleware.ts`) refreshes and persists session cookies.
        }
      },
    },
  });
}
