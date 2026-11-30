import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { createSupabaseServerClient } from "@/lib/supabase";
import type { Database } from "@/types";
import type { PortfolioItem } from "@/types/portfolio";

function getPortfolioTable(supabase: SupabaseClient<Database>) {
  return supabase.from("portfolio_items");
}

/**
 * Server-only query helper to fetch portfolio items for a provider.
 * Never exported from a `"use server"` module.
 */
export async function getProviderPortfolioItems(
  providerId: string,
  isOwner = false,
): Promise<PortfolioItem[]> {
  try {
    const supabase = await createSupabaseServerClient();
    const query = getPortfolioTable(supabase)
      .select("*")
      .eq("provider_id", providerId);

    if (!isOwner) {
      query.eq("is_published", true);
    }

    const { data } = await query.order("created_at", { ascending: false });

    return (data as PortfolioItem[]) ?? [];
  } catch {
    return [];
  }
}
