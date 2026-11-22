import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";

import { getSupabasePublicConfig } from "@/lib/env";
import type { Database } from "@/types";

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
