import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { isLaravelProviderAdapterEnabled } from "@/lib/env";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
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
  if (isLaravelProviderAdapterEnabled() && isOwner) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return [];
    }

    const res = await laravelFetch<{
      items?: Array<{
        id: string;
        providerId: string;
        title: string;
        description: string | null;
        imageUrl: string;
        isPublished: boolean;
        createdAt: string;
        updatedAt: string;
      }>;
    }>("/api/v1/provider/portfolio", {
      method: "GET",
      bearerToken: token,
    });

    if (!res.ok || !Array.isArray(res.data.items)) {
      return [];
    }

    return res.data.items.map((item) => ({
      id: item.id,
      provider_id: item.providerId,
      title: item.title,
      description: item.description,
      image_url: item.imageUrl,
      is_published: Boolean(item.isPublished),
      created_at: item.createdAt,
      updated_at: item.updatedAt,
    }));
  }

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
