"use server";

import { z } from "zod";

import { isLaravelR08AdapterEnabled, isSupabaseConfigured } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { buildAdminQueryString, laravelAdminFetch } from "../lib/laravel-admin-client";
import type {
  ActionResult,
  CategoryRow,
  ProfileRow,
  ProviderProfileRow,
  ServiceRequestRow,
  ServiceRow,
} from "@/types";
import { ADMIN_PERMISSIONS } from "../constants";
import { getAuthorizedAdminContext, hasAdminPermission } from "../lib/admin-permissions";

const quickSearchQuerySchema = z.string().trim().min(1).max(80);

export interface AdminQuickSearchUserHit {
  id: string;
  fullName: string;
  email: string | null;
  accountStatus: "active" | "suspended";
  href: string;
}

export interface AdminQuickSearchCategoryHit {
  id: string;
  nameAr: string;
  nameEn: string;
  slug: string;
  isActive: boolean;
  href: string;
}

export interface AdminQuickSearchProviderHit {
  id: string;
  displayName: string;
  slug: string;
  verificationStatus: string;
  href: string;
}

export interface AdminQuickSearchServiceHit {
  id: string;
  titleAr: string;
  titleEn: string | null;
  slug: string;
  status: string;
  href: string;
}

export interface AdminQuickSearchRequestHit {
  id: string;
  status: string;
  location: string | null;
  href: string;
}

export interface AdminQuickSearchResult {
  users: AdminQuickSearchUserHit[];
  categories: AdminQuickSearchCategoryHit[];
  providers: AdminQuickSearchProviderHit[];
  services: AdminQuickSearchServiceHit[];
  requests: AdminQuickSearchRequestHit[];
}

function escapePostgrestIlike(input: string): string {
  return input.replace(/[%_\\,()]/g, "");
}

/**
 * Permission-scoped global Quick Search (`Ctrl+K`) Server Action.
 *
 * Security:
 * - Strictly enforces active administrator authentication.
 * - Only queries entity groups the current administrator is authorized to read
 *   (`users:read`, `categories:read`, `providers:read`).
 * - Returns ONLY safe navigation display fields (zero passwords, tokens, phone
 *   numbers, or private storage paths).
 */
export async function adminQuickSearchAction(
  rawQuery: string,
): Promise<ActionResult<AdminQuickSearchResult>> {
  const auth = await getAuthorizedAdminContext();
  if (!auth.ok) {
    return {
      success: false,
      error: {
        code: auth.reason === "unauthenticated" ? "UNAUTHORIZED" : "FORBIDDEN",
        message: "Administrator authorization required.",
      },
    };
  }

  const emptyResult: AdminQuickSearchResult = {
    users: [],
    categories: [],
    providers: [],
    services: [],
    requests: [],
  };

  const parsed = quickSearchQuerySchema.safeParse(rawQuery);
  if (!parsed.success) {
    return {
      success: true,
      data: emptyResult,
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<AdminQuickSearchResult>(
      `/api/v1/admin/quick-search${buildAdminQueryString({ q: parsed.data })}`,
      { method: "GET" },
    );
    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code || "SERVER_ERROR",
          message: res.error.message || "Quick search failed.",
        },
      };
    }
    return { success: true, data: res.data ?? emptyResult };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: true,
      data: emptyResult,
    };
  }

  const sanitized = escapePostgrestIlike(parsed.data);
  if (!sanitized) {
    return {
      success: true,
      data: emptyResult,
    };
  }

  const pattern = `%${sanitized}%`;
  const canReadUsers = hasAdminPermission(
    auth.admin,
    ADMIN_PERMISSIONS.USERS_READ,
  );
  const canReadCategories = hasAdminPermission(
    auth.admin,
    ADMIN_PERMISSIONS.CATEGORIES_READ,
  );
  const canReadProviders = hasAdminPermission(
    auth.admin,
    ADMIN_PERMISSIONS.PROVIDERS_READ,
  );
  const canReadServices = hasAdminPermission(
    auth.admin,
    ADMIN_PERMISSIONS.SERVICES_READ,
  );
  const canReadRequests = hasAdminPermission(
    auth.admin,
    ADMIN_PERMISSIONS.REQUESTS_READ,
  );

  try {
    const supabase = await createSupabaseServerClient();

    const [usersRes, categoriesRes, providersRes, servicesRes, requestsRes] =
      await Promise.all([
        canReadUsers
          ? supabase
              .from("profiles")
              .select("id, full_name, email, account_status, is_active")
              .or(`full_name.ilike.${pattern},email.ilike.${pattern}`)
              .order("created_at", { ascending: false })
              .limit(5)
              .returns<
                Array<
                  Pick<
                    ProfileRow,
                    "id" | "full_name" | "email" | "account_status" | "is_active"
                  >
                >
              >()
          : Promise.resolve({ data: [] }),
        canReadCategories
          ? supabase
              .from("categories")
              .select("id, name_ar, name_en, slug, is_active")
              .or(
                `name_ar.ilike.${pattern},name_en.ilike.${pattern},slug.ilike.${pattern}`,
              )
              .order("sort_order", { ascending: true })
              .limit(5)
              .returns<
                Array<
                  Pick<
                    CategoryRow,
                    "id" | "name_ar" | "name_en" | "slug" | "is_active"
                  >
                >
              >()
          : Promise.resolve({ data: [] }),
        canReadProviders
          ? supabase
              .from("provider_profiles")
              .select("id, display_name, slug, verification_status")
              .or(
                `display_name.ilike.${pattern},slug.ilike.${pattern},primary_specialization.ilike.${pattern}`,
              )
              .order("updated_at", { ascending: false })
              .limit(5)
              .returns<
                Array<
                  Pick<
                    ProviderProfileRow,
                    "id" | "display_name" | "slug" | "verification_status"
                  >
                >
              >()
          : Promise.resolve({ data: [] }),
        canReadServices
          ? supabase
              .from("services")
              .select("id, title_ar, title_en, slug, status")
              .or(
                `title_ar.ilike.${pattern},title_en.ilike.${pattern},slug.ilike.${pattern}`,
              )
              .order("created_at", { ascending: false })
              .limit(5)
              .returns<
                Array<
                  Pick<
                    ServiceRow,
                    "id" | "title_ar" | "title_en" | "slug" | "status"
                  >
                >
              >()
          : Promise.resolve({ data: [] }),
        canReadRequests
          ? supabase
              .from("service_requests")
              .select("id, status, location")
              .or(`description.ilike.${pattern},location.ilike.${pattern}`)
              .order("created_at", { ascending: false })
              .limit(5)
              .returns<
                Array<Pick<ServiceRequestRow, "id" | "status" | "location">>
              >()
          : Promise.resolve({ data: [] }),
      ]);

    return {
      success: true,
      data: {
        users: (usersRes.data ?? []).map((u) => ({
          id: u.id,
          fullName: u.full_name,
          email: u.email,
          accountStatus:
            u.account_status === "suspended" || u.is_active === false
              ? "suspended"
              : "active",
          href: `/admin/users/${u.id}`,
        })),
        categories: (categoriesRes.data ?? []).map((c) => ({
          id: c.id,
          nameAr: c.name_ar,
          nameEn: c.name_en,
          slug: c.slug,
          isActive: c.is_active,
          href: `/admin/categories?q=${encodeURIComponent(c.slug)}`,
        })),
        providers: (providersRes.data ?? []).map((p) => ({
          id: p.id,
          displayName: p.display_name,
          slug: p.slug,
          verificationStatus: p.verification_status,
          href: `/admin/providers/${p.id}`,
        })),
        services: (servicesRes.data ?? []).map((s) => ({
          id: s.id,
          titleAr: s.title_ar,
          titleEn: s.title_en,
          slug: s.slug,
          status: s.status,
          href: `/admin/services?q=${encodeURIComponent(s.slug)}`,
        })),
        requests: (requestsRes.data ?? []).map((r) => ({
          id: r.id,
          status: r.status,
          location: r.location,
          href: `/admin/requests/${r.id}`,
        })),
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: "SERVER_ERROR",
        message: "Quick search failed.",
      },
    };
  }
}
