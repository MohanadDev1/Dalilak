import "server-only";

import { createSupabaseServerClient } from "@/lib/supabase";
import type {
  ProfileRow,
  ProviderProfileRow,
  PublicProfileViewRow,
  ServiceRow,
} from "@/types";

/**
 * Server-only query helper to prepare the new service request page data.
 * Never exported from a `"use server"` module.
 */
export async function getServiceRequestInitData(
  serviceId: string,
  userId: string,
) {
  try {
    const supabase = await createSupabaseServerClient();

    const [serviceRes, profileRes] = await Promise.all([
      supabase
        .from("services")
        .select(
          "id, slug, title_ar, title_en, description_ar, description_en, pricing_model, price_amount, currency_code, pricing_unit, delivery_type, city, area, cover_image_url, status, is_active, provider_id",
        )
        .eq("id", serviceId)
        .maybeSingle<ServiceRow>(),
      supabase
        .from("profiles")
        .select("id, full_name, avatar_url, city, area, phone")
        .eq("id", userId)
        .maybeSingle<ProfileRow>(),
    ]);

    const service = serviceRes.data;
    if (!service || !service.is_active || service.status !== "published") {
      return null;
    }

    const { data: provider } = await supabase
      .from("provider_profiles")
      .select(
        "id, slug, display_name, headline_ar, headline_en, user_id, is_available, is_published",
      )
      .eq("id", service.provider_id)
      .maybeSingle<ProviderProfileRow>();

    if (!provider || !provider.is_published || !provider.is_available) {
      return null;
    }

    const { data: providerPublicProfile } = await supabase
      .from("public_profiles")
      .select("avatar_url")
      .eq("id", provider.user_id)
      .maybeSingle<Pick<PublicProfileViewRow, "avatar_url">>();

    return {
      service,
      provider: {
        ...provider,
        avatar_url: providerPublicProfile?.avatar_url ?? null,
      },
      customerProfile: profileRes.data ?? null,
    };
  } catch {
    return null;
  }
}
