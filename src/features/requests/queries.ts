import "server-only";

import { isLaravelRequestsAdapterEnabled } from "@/lib/env";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
import { createSupabaseServerClient } from "@/lib/supabase";
import type {
  ProfileRow,
  ProviderProfileRow,
  PublicProfileViewRow,
  ServiceRow,
} from "@/types";
import {
  ACTIVE_REQUEST_STATUSES,
  normalizeRequestStatus,
  type RequestStatus,
} from "@/types/request-status";

/**
 * Server-only query helper to prepare the new service request page data.
 * Never exported from a `"use server"` module.
 */
export async function getServiceRequestInitData(
  serviceId: string,
  userId: string,
) {
  if (isLaravelRequestsAdapterEnabled()) {
    const trimmedId = serviceId.trim();
    if (!trimmedId) {
      return null;
    }
    const token = await getLaravelSessionToken();
    if (!token) {
      return null;
    }
    const res = await laravelFetch<{
      service: ServiceRow;
      provider: ProviderProfileRow & { avatar_url: string | null };
      customerProfile: ProfileRow | null;
      existingActiveRequest: {
        id: string;
        status: RequestStatus;
        hasActiveDispute: boolean;
      } | null;
    }>(`/api/v1/requests/init/${encodeURIComponent(trimmedId)}`, {
      method: "GET",
      bearerToken: token,
    });
    if (!res.ok) {
      return null;
    }
    return res.data;
  }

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

    const [providerPublicProfileRes, existingActiveRes] = await Promise.all([
      supabase
        .from("public_profiles")
        .select("avatar_url")
        .eq("id", provider.user_id)
        .maybeSingle<Pick<PublicProfileViewRow, "avatar_url">>(),
      supabase
        .from("service_requests")
        .select("id, status, has_active_dispute")
        .eq("customer_id", userId)
        .eq("provider_id", provider.id)
        .eq("service_id", service.id)
        .or(
          `status.in.(${ACTIVE_REQUEST_STATUSES.join(",")}),has_active_dispute.eq.true`,
        )
        .order("created_at", { ascending: false })
        .limit(1),
    ]);

    const providerPublicProfile = providerPublicProfileRes.data;
    const rawActive =
      Array.isArray(existingActiveRes.data) && existingActiveRes.data.length > 0
        ? (existingActiveRes.data[0] as {
            id: string;
            status: string;
            has_active_dispute?: boolean | null;
          })
        : null;

    const existingActiveRequest: {
      id: string;
      status: RequestStatus;
      hasActiveDispute: boolean;
    } | null = rawActive
      ? {
          id: rawActive.id,
          status: normalizeRequestStatus(rawActive.status),
          hasActiveDispute: Boolean(rawActive.has_active_dispute),
        }
      : null;

    return {
      service,
      provider: {
        ...provider,
        avatar_url: providerPublicProfile?.avatar_url ?? null,
      },
      customerProfile: profileRes.data ?? null,
      existingActiveRequest,
    };
  } catch {
    return null;
  }
}
