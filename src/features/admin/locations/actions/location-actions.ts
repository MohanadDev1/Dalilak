"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import {
  ADMIN_PERMISSIONS,
  requireAdminPermission,
} from "@/features/admin/lib/admin-permissions";
import {
  PUBLIC_CACHE_TAGS,
  revalidatePublicCatalogTags,
} from "@/lib/cache/public-cache";
import { DEFAULT_LOCALE } from "@/lib/constants";
import { isLaravelR08AdapterEnabled, isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  buildAdminQueryString,
  laravelAdminFetch,
} from "@/features/admin/lib/laravel-admin-client";
import type { ActionResult, Locale, LocationRow } from "@/types";
import {
  adminLocationFilterSchema,
  createLocationSchema,
  deleteLocationSchema,
  LOCATION_ERROR_CODES,
  type LocationErrorCode,
  parseAdminLocationsRpcPayload,
  parseLocationRpcError,
  swapLocationOrderSchema,
  toggleLocationStatusSchema,
  updateLocationSchema,
} from "../lib/location-schemas";
import type {
  AdminLocationCityOption,
  AdminLocationRecord,
  AdminLocationsListFilters,
  AdminLocationsListResult,
  CreateLocationInput,
  DeleteLocationInput,
  DeleteLocationResult,
  SwapLocationOrderInput,
  ToggleLocationStatusInput,
  UpdateLocationInput,
} from "../types";

interface RpcClient {
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => Promise<{
    data: unknown;
    error: { code?: string; message?: string } | null;
  }>;
}

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

function isMissingRpcError(
  error: { code?: string; message?: string } | null,
): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    Boolean(error.message?.includes("Could not find the function"))
  );
}

async function authorizeLocationsAdmin(locale: Locale): Promise<
  | { ok: true; adminUserId: string }
  | {
      ok: false;
      result: { success: false; error: { code: string; message: string } };
    }
> {
  const t = await getTranslations({ locale, namespace: "AdminLocations" });

  if (!isLaravelR08AdapterEnabled() && !isSupabaseConfigured()) {
    return {
      ok: false,
      result: {
        success: false,
        error: {
          code: LOCATION_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
          message: t("feedback.supabaseNotConfigured"),
        },
      },
    };
  }

  const permCheck = await requireAdminPermission(
    ADMIN_PERMISSIONS.LOCATIONS_MANAGE,
    locale,
  );
  if (!permCheck.ok) {
    return {
      ok: false,
      result: {
        success: false,
        error: {
          code:
            permCheck.code === "UNAUTHORIZED"
              ? LOCATION_ERROR_CODES.UNAUTHORIZED
              : LOCATION_ERROR_CODES.FORBIDDEN,
          message:
            permCheck.code === "UNAUTHORIZED"
              ? t("feedback.unauthorized")
              : t("feedback.forbidden"),
        },
      },
    };
  }

  return { ok: true, adminUserId: permCheck.admin.userId };
}

function revalidateLocationRoutes(): void {
  revalidatePath("/ar/admin/locations");
  revalidatePath("/en/admin/locations");
  revalidatePath("/ar/admin/audit-logs");
  revalidatePath("/en/admin/audit-logs");
  revalidatePublicCatalogTags(
    PUBLIC_CACHE_TAGS.catalog,
    PUBLIC_CACHE_TAGS.home,
    PUBLIC_CACHE_TAGS.providers,
    PUBLIC_CACHE_TAGS.services,
  );
}

function mapLocationErrorMessage(
  code: LocationErrorCode,
  t: Awaited<ReturnType<typeof getTranslations<"AdminLocations">>>,
  count?: number,
): string {
  switch (code) {
    case LOCATION_ERROR_CODES.FORBIDDEN:
      return t("feedback.forbidden");
    case LOCATION_ERROR_CODES.DUPLICATE_SLUG_OR_NAME:
      return t("feedback.duplicateError");
    case LOCATION_ERROR_CODES.LOCATION_HAS_CHILDREN:
      return t("feedback.hasChildrenError", { count: count ?? 1 });
    case LOCATION_ERROR_CODES.LOCATION_HAS_SERVICES:
      return t("feedback.hasServicesError", { count: count ?? 1 });
    case LOCATION_ERROR_CODES.LOCATION_HAS_PROVIDERS:
      return t("feedback.hasProvidersError", { count: count ?? 1 });
    case LOCATION_ERROR_CODES.LOCATION_HAS_PROFILES:
      return t("feedback.hasProfilesError", { count: count ?? 1 });
    case LOCATION_ERROR_CODES.SAME_REASSIGN_TARGET:
      return t("feedback.sameTargetError");
    case LOCATION_ERROR_CODES.INVALID_REASSIGN_CITY_TARGET:
      return t("feedback.invalidCityTargetError");
    case LOCATION_ERROR_CODES.INVALID_REASSIGN_TARGET:
      return t("feedback.invalidTargetError");
    case LOCATION_ERROR_CODES.NOT_FOUND:
      return t("feedback.notFound");
    case LOCATION_ERROR_CODES.VALIDATION_ERROR:
      return t("feedback.validationError");
    default:
      return t("feedback.serverError");
  }
}

export async function listAdminLocationsAction(
  rawFilters: AdminLocationsListFilters = {},
  localeInput?: Locale,
): Promise<ActionResult<AdminLocationsListResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeLocationsAdmin(locale);
  if (!auth.ok) return auth.result;

  const t = await getTranslations({ locale, namespace: "AdminLocations" });
  const parsed = adminLocationFilterSchema.safeParse(rawFilters);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: LOCATION_ERROR_CODES.VALIDATION_ERROR,
        message: t("feedback.validationError"),
      },
    };
  }

  const { search, status, level, page, pageSize } = parsed.data;
  const offset = (page - 1) * pageSize;

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ payload: unknown }>(
      `/api/v1/admin/locations${buildAdminQueryString({
        search: search || undefined,
        status,
        level,
        page,
        pageSize,
      })}`,
      { method: "GET", locale },
    );
    if (!res.ok) {
      return {
        success: false,
        error: { code: LOCATION_ERROR_CODES.SERVER_ERROR, message: t("feedback.loadError") },
      };
    }
    const mapped = parseAdminLocationsRpcPayload(res.data.payload, page, pageSize);
    if (!mapped) {
      return {
        success: false,
        error: { code: LOCATION_ERROR_CODES.SERVER_ERROR, message: t("feedback.loadError") },
      };
    }
    return { success: true, data: mapped };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const rpcClient = supabase as unknown as RpcClient;

    const { data, error } = await rpcClient.rpc("admin_list_locations", {
      p_search: search || null,
      p_status: status,
      p_level: level,
      p_limit: pageSize,
      p_offset: offset,
    });

    if (!error) {
      const mapped = parseAdminLocationsRpcPayload(data, page, pageSize);
      if (mapped) {
        return { success: true, data: mapped };
      }
    }

    if (error && !isMissingRpcError(error)) {
      return {
        success: false,
        error: {
          code: LOCATION_ERROR_CODES.SERVER_ERROR,
          message: t("feedback.loadError"),
        },
      };
    }

    // Fallback when migration 046 RPC is not yet deployed
    const { data: rows, error: tableError } = await supabase
      .from("locations")
      .select("*")
      .order("sort_order", { ascending: true })
      .order("name_ar", { ascending: true })
      .returns<LocationRow[]>();

    if (tableError) {
      return {
        success: false,
        error: {
          code: LOCATION_ERROR_CODES.SERVER_ERROR,
          message: t("feedback.loadError"),
        },
      };
    }

    const allRows = rows ?? [];
    const byId = new Map(allRows.map((r) => [r.id, r]));
    const term = search.toLowerCase();

    const filtered = allRows.filter((row) => {
      if (status === "active" && !row.is_active) return false;
      if (status === "inactive" && row.is_active) return false;
      if (level !== "all" && row.level !== level) return false;
      if (term) {
        const hay = `${row.name_ar} ${row.name_en} ${row.slug}`.toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });

    const paged: AdminLocationRecord[] = filtered
      .slice(offset, offset + pageSize)
      .map((row) => {
        const parent = row.parent_id ? byId.get(row.parent_id) : null;
        return {
          id: row.id,
          parentId: row.parent_id,
          parentNameAr: parent?.name_ar ?? null,
          parentNameEn: parent?.name_en ?? null,
          level: row.level,
          slug: row.slug,
          nameAr: row.name_ar,
          nameEn: row.name_en,
          countryCode: row.country_code,
          sortOrder: row.sort_order,
          isActive: row.is_active,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
          childrenCount: allRows.filter((r) => r.parent_id === row.id).length,
          profilesCount: 0,
          providersCount: 0,
          servicesCount: 0,
        };
      });

    const cities: AdminLocationCityOption[] = allRows
      .filter((r) => r.level === "city")
      .map((c) => ({
        id: c.id,
        slug: c.slug,
        nameAr: c.name_ar,
        nameEn: c.name_en,
        isActive: c.is_active,
        sortOrder: c.sort_order,
      }));

    return {
      success: true,
      data: {
        items: paged,
        totalCount: filtered.length,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(filtered.length / pageSize)),
        cities,
        summary: {
          totalCount: allRows.length,
          activeCount: allRows.filter((r) => r.is_active).length,
          inactiveCount: allRows.filter((r) => !r.is_active).length,
          citiesCount: cities.length,
          districtsCount: allRows.length - cities.length,
        },
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: LOCATION_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.loadError"),
      },
    };
  }
}

export async function createAdminLocationAction(
  rawInput: CreateLocationInput,
  localeInput?: Locale,
): Promise<ActionResult<{ id: string }>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeLocationsAdmin(locale);
  if (!auth.ok) return auth.result;

  const t = await getTranslations({ locale, namespace: "AdminLocations" });
  const parsed = createLocationSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: LOCATION_ERROR_CODES.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? t("feedback.validationError"),
      },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ location: { id: string } }>("/api/v1/admin/locations", {
      method: "POST",
      body: {
        level: parsed.data.level,
        parentId: parsed.data.level === "district" ? parsed.data.parentId : null,
        slug: parsed.data.slug,
        nameAr: parsed.data.nameAr,
        nameEn: parsed.data.nameEn,
        sortOrder: parsed.data.sortOrder,
        isActive: parsed.data.isActive,
      },
      locale,
    });
    if (!res.ok) {
      const mapped = parseLocationRpcError(res.error.code, String(res.status));
      return {
        success: false,
        error: { code: mapped.code, message: mapLocationErrorMessage(mapped.code, t, mapped.count) },
      };
    }
    revalidateLocationRoutes();
    return { success: true, data: { id: res.data.location.id } };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("locations")
      .insert({
        level: parsed.data.level,
        parent_id: parsed.data.level === "district" ? parsed.data.parentId : null,
        slug: parsed.data.slug,
        name_ar: parsed.data.nameAr,
        name_en: parsed.data.nameEn,
        sort_order: parsed.data.sortOrder,
        is_active: parsed.data.isActive,
      })
      .select("id")
      .single<{ id: string }>();

    if (error || !data) {
      const mapped = parseLocationRpcError(error?.message, error?.code);
      return {
        success: false,
        error: {
          code: mapped.code,
          message: mapLocationErrorMessage(mapped.code, t, mapped.count),
        },
      };
    }

    revalidateLocationRoutes();
    return { success: true, data: { id: data.id } };
  } catch {
    return {
      success: false,
      error: {
        code: LOCATION_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.serverError"),
      },
    };
  }
}

export async function updateAdminLocationAction(
  rawInput: UpdateLocationInput,
  localeInput?: Locale,
): Promise<ActionResult<{ id: string }>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeLocationsAdmin(locale);
  if (!auth.ok) return auth.result;

  const t = await getTranslations({ locale, namespace: "AdminLocations" });
  const parsed = updateLocationSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: LOCATION_ERROR_CODES.VALIDATION_ERROR,
        message: parsed.error.issues[0]?.message ?? t("feedback.validationError"),
      },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ location: { id: string } }>(
      `/api/v1/admin/locations/${encodeURIComponent(parsed.data.id)}`,
      {
        method: "PATCH",
        body: {
          level: parsed.data.level,
          parentId: parsed.data.level === "district" ? parsed.data.parentId : null,
          slug: parsed.data.slug,
          nameAr: parsed.data.nameAr,
          nameEn: parsed.data.nameEn,
          sortOrder: parsed.data.sortOrder,
          isActive: parsed.data.isActive,
        },
        locale,
      },
    );
    if (!res.ok) {
      const mapped = parseLocationRpcError(res.error.code, String(res.status));
      return {
        success: false,
        error: { code: mapped.code, message: mapLocationErrorMessage(mapped.code, t, mapped.count) },
      };
    }
    revalidateLocationRoutes();
    return { success: true, data: { id: res.data.location.id } };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("locations")
      .update({
        level: parsed.data.level,
        parent_id: parsed.data.level === "district" ? parsed.data.parentId : null,
        slug: parsed.data.slug,
        name_ar: parsed.data.nameAr,
        name_en: parsed.data.nameEn,
        sort_order: parsed.data.sortOrder,
        is_active: parsed.data.isActive,
      })
      .eq("id", parsed.data.id)
      .select("id")
      .maybeSingle<{ id: string }>();

    if (error) {
      const mapped = parseLocationRpcError(error.message, error.code);
      return {
        success: false,
        error: {
          code: mapped.code,
          message: mapLocationErrorMessage(mapped.code, t, mapped.count),
        },
      };
    }

    if (!data) {
      return {
        success: false,
        error: {
          code: LOCATION_ERROR_CODES.NOT_FOUND,
          message: t("feedback.notFound"),
        },
      };
    }

    revalidateLocationRoutes();
    return { success: true, data: { id: data.id } };
  } catch {
    return {
      success: false,
      error: {
        code: LOCATION_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.serverError"),
      },
    };
  }
}

export async function toggleAdminLocationStatusAction(
  rawInput: ToggleLocationStatusInput,
  localeInput?: Locale,
): Promise<ActionResult<{ id: string; isActive: boolean }>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeLocationsAdmin(locale);
  if (!auth.ok) return auth.result;

  const t = await getTranslations({ locale, namespace: "AdminLocations" });
  const parsed = toggleLocationStatusSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: LOCATION_ERROR_CODES.VALIDATION_ERROR,
        message: t("feedback.validationError"),
      },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ location: { id: string; isActive: boolean } }>(
      `/api/v1/admin/locations/${encodeURIComponent(parsed.data.locationId)}`,
      { method: "PATCH", body: { isActive: parsed.data.isActive }, locale },
    );
    if (!res.ok) {
      const mapped = parseLocationRpcError(res.error.code, String(res.status));
      return {
        success: false,
        error: { code: mapped.code, message: mapLocationErrorMessage(mapped.code, t, mapped.count) },
      };
    }
    revalidateLocationRoutes();
    return { success: true, data: { id: res.data.location.id, isActive: res.data.location.isActive } };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("locations")
      .update({ is_active: parsed.data.isActive })
      .eq("id", parsed.data.locationId)
      .select("id, is_active")
      .maybeSingle<{ id: string; is_active: boolean }>();

    if (error || !data) {
      const mapped = parseLocationRpcError(error?.message, error?.code);
      return {
        success: false,
        error: {
          code: !data && !error ? LOCATION_ERROR_CODES.NOT_FOUND : mapped.code,
          message:
            !data && !error
              ? t("feedback.notFound")
              : mapLocationErrorMessage(mapped.code, t, mapped.count),
        },
      };
    }

    revalidateLocationRoutes();
    return { success: true, data: { id: data.id, isActive: data.is_active } };
  } catch {
    return {
      success: false,
      error: {
        code: LOCATION_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.serverError"),
      },
    };
  }
}

export async function swapAdminLocationOrderAction(
  rawInput: SwapLocationOrderInput,
  localeInput?: Locale,
): Promise<ActionResult<{ swapped: true }>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeLocationsAdmin(locale);
  if (!auth.ok) return auth.result;

  const t = await getTranslations({ locale, namespace: "AdminLocations" });
  const parsed = swapLocationOrderSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: LOCATION_ERROR_CODES.VALIDATION_ERROR,
        message: t("feedback.validationError"),
      },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ result: unknown }>("/api/v1/admin/locations/swap-order", {
      method: "POST",
      body: {
        firstLocationId: parsed.data.firstLocationId,
        secondLocationId: parsed.data.secondLocationId,
      },
      locale,
    });
    if (!res.ok) {
      const mapped = parseLocationRpcError(res.error.code, String(res.status));
      return {
        success: false,
        error: { code: mapped.code, message: mapLocationErrorMessage(mapped.code, t, mapped.count) },
      };
    }
    revalidateLocationRoutes();
    return { success: true, data: { swapped: true } };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const rpcClient = supabase as unknown as RpcClient;
    const { error } = await rpcClient.rpc("admin_swap_location_order", {
      p_first_location_id: parsed.data.firstLocationId,
      p_second_location_id: parsed.data.secondLocationId,
    });

    if (error) {
      if (isMissingRpcError(error)) {
        return {
          success: false,
          error: {
            code: LOCATION_ERROR_CODES.MIGRATION_REQUIRED,
            message: t("feedback.migrationRequired"),
          },
        };
      }
      const mapped = parseLocationRpcError(error.message, error.code);
      return {
        success: false,
        error: {
          code: mapped.code,
          message: mapLocationErrorMessage(mapped.code, t, mapped.count),
        },
      };
    }

    revalidateLocationRoutes();
    return { success: true, data: { swapped: true } };
  } catch {
    return {
      success: false,
      error: {
        code: LOCATION_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.serverError"),
      },
    };
  }
}

/**
 * Deletes a location via atomic RPC `public.admin_delete_location` which enforces
 * referential integrity and reassigns all linked profiles/providers/services/children
 * inside one transaction when a replacement target is provided.
 */
export async function deleteAdminLocationAction(
  rawInput: DeleteLocationInput,
  localeInput?: Locale,
): Promise<ActionResult<DeleteLocationResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeLocationsAdmin(locale);
  if (!auth.ok) return auth.result;

  const t = await getTranslations({ locale, namespace: "AdminLocations" });
  const parsed = deleteLocationSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: LOCATION_ERROR_CODES.VALIDATION_ERROR,
        message: t("feedback.validationError"),
      },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ result: Record<string, unknown> }>(
      `/api/v1/admin/locations/${encodeURIComponent(parsed.data.locationId)}${buildAdminQueryString({
        reassignToLocationId: parsed.data.reassignToLocationId ?? undefined,
      })}`,
      { method: "DELETE", locale },
    );
    if (!res.ok) {
      const mapped = parseLocationRpcError(res.error.code, String(res.status));
      return {
        success: false,
        error: { code: mapped.code, message: mapLocationErrorMessage(mapped.code, t, mapped.count) },
      };
    }
    const record = res.data.result ?? {};
    revalidateLocationRoutes();
    return {
      success: true,
      data: {
        deletedLocationId: String(record.deleted_location_id ?? parsed.data.locationId),
        reassignedChildrenCount: Number(record.reassigned_children_count ?? 0) || 0,
        reassignedProfilesCount: Number(record.reassigned_profiles_count ?? 0) || 0,
        reassignedProvidersCount: Number(record.reassigned_providers_count ?? 0) || 0,
        reassignedServicesCount: Number(record.reassigned_services_count ?? 0) || 0,
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const rpcClient = supabase as unknown as RpcClient;

    const { data, error } = await rpcClient.rpc("admin_delete_location", {
      p_location_id: parsed.data.locationId,
      p_reassign_to_location_id: parsed.data.reassignToLocationId ?? null,
    });

    if (error) {
      if (isMissingRpcError(error)) {
        return {
          success: false,
          error: {
            code: LOCATION_ERROR_CODES.MIGRATION_REQUIRED,
            message: t("feedback.migrationRequired"),
          },
        };
      }
      const mapped = parseLocationRpcError(error.message, error.code);
      return {
        success: false,
        error: {
          code: mapped.code,
          message: mapLocationErrorMessage(mapped.code, t, mapped.count),
        },
      };
    }

    const record = (data ?? {}) as Record<string, unknown>;
    revalidateLocationRoutes();

    return {
      success: true,
      data: {
        deletedLocationId: String(
          record.deleted_location_id ?? parsed.data.locationId,
        ),
        reassignedChildrenCount: Number(record.reassigned_children_count ?? 0) || 0,
        reassignedProfilesCount: Number(record.reassigned_profiles_count ?? 0) || 0,
        reassignedProvidersCount: Number(record.reassigned_providers_count ?? 0) || 0,
        reassignedServicesCount: Number(record.reassigned_services_count ?? 0) || 0,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: LOCATION_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.serverError"),
      },
    };
  }
}
