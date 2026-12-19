"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import type { ZodError } from "zod";

import {
  ADMIN_PERMISSIONS,
  type AdminPermission,
  requireAdminPermission,
} from "@/features/admin/lib/admin-permissions";
import {
  PUBLIC_CACHE_TAGS,
  revalidatePublicCatalogTags,
} from "@/lib/cache/public-cache";
import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import { isLaravelR08AdapterEnabled, isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  buildAdminQueryString,
  laravelAdminFetch,
} from "@/features/admin/lib/laravel-admin-client";
import type {
  ActionResult,
  AdminCategoriesOverviewData,
  AdminCategoryMutationInput,
  AdminCategoryRecord,
  AdminCategoryStats,
  AdminSubcategoryMutationInput,
  AdminSubcategoryRecord,
  CategoryManagementErrorCode,
  CategoryRow,
  CategoryValidationMessages,
  DeleteAdminCategoryInput,
  DeleteAdminCategoryResult,
  DeleteAdminSubcategoryInput,
  DeleteAdminSubcategoryResult,
  Locale,
  ReassignCategoryServicesInput,
  ReassignCategoryServicesResult,
  SubcategoryRow,
  SwapAdminCategoryOrderInput,
  SwapAdminCategoryOrderResult,
  ToggleCategoryStatusInput,
  ToggleSubcategoryStatusInput,
  UpdateAdminCategoryInput,
  UpdateAdminSubcategoryInput,
} from "@/types";
import { parseCategoryRpcErrorCode } from "../lib/category-delete-policy";
import {
  CATEGORY_MANAGEMENT_ERROR_CODES,
  createCategoryFormSchema,
  createDeleteCategorySchema,
  createDeleteSubcategorySchema,
  createReassignCategoryServicesSchema,
  createSubcategoryFormSchema,
  createSwapCategoryOrderSchema,
  createToggleStatusSchema,
  uuidParamSchema,
} from "../lib/category-validation";

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

function formatZodFieldErrors(error: ZodError): Record<string, string[]> {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "root");
    if (!fieldErrors[key]) {
      fieldErrors[key] = [];
    }
    fieldErrors[key].push(issue.message);
  }
  return fieldErrors;
}

async function getServerCategoryValidationMessages(
  locale: Locale,
): Promise<CategoryValidationMessages> {
  const t = await getTranslations({ locale, namespace: "AdminCategories" });
  return {
    required: t("validation.required"),
    invalidId: t("validation.invalidId"),
    slugInvalid: t("validation.slugInvalid"),
    slugMinLength: t("validation.slugMinLength"),
    slugMaxLength: t("validation.slugMaxLength"),
    nameMinLength: t("validation.nameMinLength"),
    nameMaxLength: t("validation.nameMaxLength"),
    descriptionMaxLength: t("validation.descriptionMaxLength"),
    iconInvalid: t("validation.iconInvalid"),
    sortOrderInvalid: t("validation.sortOrderInvalid"),
    parentCategoryRequired: t("validation.parentCategoryRequired"),
    sameReassignTarget: t("validation.sameReassignTarget"),
    reassignCategoryRequired: t("validation.reassignCategoryRequired"),
  };
}

async function authorizeAdminActor(
  locale: Locale,
  requiredPermission: AdminPermission,
): Promise<
  | { ok: true; adminUserId: string }
  | {
      ok: false;
      result: { success: false; error: { code: string; message: string } };
    }
> {
  const t = await getTranslations({ locale, namespace: "AdminCategories" });

  if (!isLaravelR08AdapterEnabled() && !isSupabaseConfigured()) {
    return {
      ok: false,
      result: {
        success: false,
        error: {
          code: CATEGORY_MANAGEMENT_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
          message: t("feedback.supabaseNotConfigured"),
        },
      },
    };
  }

  const permCheck = await requireAdminPermission(requiredPermission, locale);
  if (!permCheck.ok) {
    return {
      ok: false,
      result: {
        success: false,
        error: {
          code:
            permCheck.code === "UNAUTHORIZED"
              ? CATEGORY_MANAGEMENT_ERROR_CODES.UNAUTHORIZED
              : CATEGORY_MANAGEMENT_ERROR_CODES.FORBIDDEN,
          message:
            permCheck.code === "UNAUTHORIZED"
              ? t("feedback.unauthorized")
              : requiredPermission === ADMIN_PERMISSIONS.CATEGORIES_MANAGE
                ? t("feedback.managePermissionDenied")
                : t("feedback.forbidden"),
        },
      },
    };
  }

  return { ok: true, adminUserId: permCheck.admin.userId };
}

function mapCategoryRow(
  row: CategoryRow,
  subcategories: AdminSubcategoryRecord[],
  servicesCount: number,
  providersCount: number,
): AdminCategoryRecord {
  return {
    id: row.id,
    slug: row.slug,
    nameAr: row.name_ar,
    nameEn: row.name_en,
    descriptionAr: row.description_ar,
    descriptionEn: row.description_en,
    iconName: row.icon_name,
    sortOrder: row.sort_order,
    isActive: row.is_active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    servicesCount,
    providersCount,
    subcategories,
  };
}

function mapSubcategoryRow(
  row: SubcategoryRow,
  servicesCount: number,
): AdminSubcategoryRecord {
  return {
    id: row.id,
    categoryId: row.category_id,
    slug: row.slug,
    nameAr: row.name_ar,
    nameEn: row.name_en,
    descriptionAr: row.description_ar,
    descriptionEn: row.description_en,
    iconName: row.icon_name ?? null,
    sortOrder: row.sort_order,
    isActive: row.is_active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    servicesCount,
  };
}

interface PostgrestErrorShape {
  code?: string;
  message?: string;
  details?: string;
  hint?: string;
}

function mapCategoryDbError(
  error: PostgrestErrorShape | null | undefined,
  entity: "category" | "subcategory",
  t: Awaited<ReturnType<typeof getTranslations<"AdminCategories">>>,
): {
  code: CategoryManagementErrorCode;
  message: string;
  fieldErrors?: Record<string, string[]>;
} {
  if (!error) {
    return {
      code: CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
      message: t("feedback.genericError"),
    };
  }

  const combinedText =
    `${error.message ?? ""} ${error.details ?? ""}`.toLowerCase();

  if (error.code === "23505") {
    if (combinedText.includes("name_ar")) {
      return {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.NAME_AR_CONFLICT,
        message: t("feedback.nameArConflict"),
        fieldErrors: { nameAr: [t("feedback.nameArConflict")] },
      };
    }
    if (combinedText.includes("name_en")) {
      return {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.NAME_EN_CONFLICT,
        message: t("feedback.nameEnConflict"),
        fieldErrors: { nameEn: [t("feedback.nameEnConflict")] },
      };
    }
    return {
      code: CATEGORY_MANAGEMENT_ERROR_CODES.SLUG_CONFLICT,
      message: t("feedback.slugConflict"),
      fieldErrors: { slug: [t("feedback.slugConflict")] },
    };
  }

  if (error.code === "23503") {
    if (entity === "subcategory") {
      return {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.SUBCATEGORY_HAS_SERVICES,
        message: t("feedback.subcategoryHasServicesGeneric"),
      };
    }
    return {
      code: CATEGORY_MANAGEMENT_ERROR_CODES.CATEGORY_HAS_SERVICES,
      message: t("feedback.categoryHasServicesGeneric"),
    };
  }

  if (
    error.code === "42501" ||
    combinedText.includes("row-level security") ||
    combinedText.includes("permission denied")
  ) {
    return {
      code: CATEGORY_MANAGEMENT_ERROR_CODES.FORBIDDEN,
      message: t("feedback.forbidden"),
    };
  }

  return {
    code: CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
    message: t("feedback.genericError"),
  };
}

function mapCategoryRpcError(
  error: PostgrestErrorShape | null | undefined,
  entity: "category" | "subcategory",
  t: Awaited<ReturnType<typeof getTranslations<"AdminCategories">>>,
): {
  code: CategoryManagementErrorCode;
  message: string;
} {
  if (!error) {
    return {
      code: CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
      message: t("feedback.genericError"),
    };
  }

  const parsed = parseCategoryRpcErrorCode(error.message, error.code);

  switch (parsed.code) {
    case "FORBIDDEN":
      return {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.FORBIDDEN,
        message: t("feedback.managePermissionDenied"),
      };
    case "NOT_FOUND":
      return {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.NOT_FOUND,
        message: t("feedback.notFound"),
      };
    case "SAME_REASSIGN_TARGET":
      return {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.SAME_REASSIGN_TARGET,
        message: t("validation.sameReassignTarget"),
      };
    case "VALIDATION_ERROR":
      return {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.VALIDATION_ERROR,
        message: parsed.isReassignCategoryRequired
          ? t("validation.reassignCategoryRequired")
          : t("feedback.validationError"),
      };
    case "INVALID_REASSIGN_TARGET":
      return {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.INVALID_REASSIGN_TARGET,
        message: parsed.isSubcategoryTarget
          ? t("feedback.invalidReassignSubcategoryTarget")
          : t("feedback.invalidReassignTarget"),
      };
    case "CATEGORY_HAS_SERVICES":
      return {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.CATEGORY_HAS_SERVICES,
        message:
          typeof parsed.count === "number"
            ? t("feedback.categoryHasServices", { count: parsed.count })
            : t("feedback.categoryHasServicesGeneric"),
      };
    case "CATEGORY_HAS_PROVIDERS":
      return {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.CATEGORY_HAS_PROVIDERS,
        message:
          typeof parsed.count === "number"
            ? t("feedback.categoryHasProviders", { count: parsed.count })
            : t("feedback.categoryHasProvidersGeneric"),
      };
    case "CATEGORY_HAS_SUBCATEGORIES":
      return {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.CATEGORY_HAS_SUBCATEGORIES,
        message: t("feedback.categoryHasSubcategories", {
          count: parsed.count ?? 1,
        }),
      };
    case "SUBCATEGORY_HAS_SERVICES":
      return {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.SUBCATEGORY_HAS_SERVICES,
        message:
          typeof parsed.count === "number"
            ? t("feedback.subcategoryHasServices", { count: parsed.count })
            : t("feedback.subcategoryHasServicesGeneric"),
      };
    default:
      return mapCategoryDbError(error, entity, t);
  }
}

function asRpcObject(data: unknown): Record<string, unknown> | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return null;
  }
  return data as Record<string, unknown>;
}

function toSafeCount(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

function revalidateCategoryAdminAndPublicPaths(
  categorySlugs: readonly string[] = [],
): void {
  const staticPaths = [
    "/admin/categories",
    "/admin/dashboard",
    ROUTES.categories,
    ROUTES.services,
    ROUTES.provider.services,
    ROUTES.search,
    ROUTES.providers,
  ];

  for (const path of staticPaths) {
    revalidatePath(`/ar${path}`);
    revalidatePath(`/en${path}`);
  }

  const uniqueSlugs = Array.from(
    new Set(categorySlugs.map((s) => s.trim()).filter(Boolean)),
  );
  for (const slug of uniqueSlugs) {
    revalidatePath(`/ar${ROUTES.categories}/${slug}`);
    revalidatePath(`/en${ROUTES.categories}/${slug}`);
  }
  revalidatePublicCatalogTags(
    PUBLIC_CACHE_TAGS.categories,
    PUBLIC_CACHE_TAGS.home,
    PUBLIC_CACHE_TAGS.services,
    PUBLIC_CACHE_TAGS.providers,
  );
}

interface EmbeddedCountRow {
  count?: number | string | null;
}

interface CategoryWithAggregateCountsRow extends CategoryRow {
  services?: EmbeddedCountRow[] | EmbeddedCountRow | null;
  provider_profiles?: EmbeddedCountRow[] | EmbeddedCountRow | null;
}

interface SubcategoryWithAggregateCountsRow extends SubcategoryRow {
  services?: EmbeddedCountRow[] | EmbeddedCountRow | null;
}

function extractEmbeddedAggregateCount(rel: unknown): number {
  if (Array.isArray(rel) && rel.length > 0) {
    const parsed = Number((rel[0] as EmbeddedCountRow | null)?.count ?? 0);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
  }
  if (rel && typeof rel === "object" && "count" in rel) {
    const parsed = Number((rel as EmbeddedCountRow).count ?? 0);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
  }
  return 0;
}

/**
 * Fallback exact-count helper using `{ count: "exact", head: true }` in bounded batches
 * (zero row payloads transferred) if PostgREST embedded count syntax ever errors.
 */
async function countByColumnValuesExactHead(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  target:
    | { table: "services"; column: "category_id" | "subcategory_id" }
    | { table: "provider_profiles"; column: "primary_category_id" },
  ids: readonly string[],
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  const batchSize = 12;

  for (let i = 0; i < ids.length; i += batchSize) {
    const batch = ids.slice(i, i + batchSize);
    const results = await Promise.all(
      batch.map(async (id) => {
        const { count } =
          target.table === "services"
            ? await supabase
                .from("services")
                .select("id", { count: "exact", head: true })
                .eq(target.column, id)
            : await supabase
                .from("provider_profiles")
                .select("id", { count: "exact", head: true })
                .eq(target.column, id);
        return [id, count ?? 0] as const;
      }),
    );
    for (const [id, count] of results) {
      counts.set(id, count);
    }
  }

  return counts;
}

async function getCategoryDependencyCounts(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  categoryId: string,
): Promise<{
  servicesCount: number;
  providersCount: number;
  subcategoriesCount: number;
}> {
  const [servicesRes, providersRes, subcategoriesRes] = await Promise.all([
    supabase
      .from("services")
      .select("id", { count: "exact", head: true })
      .eq("category_id", categoryId),
    supabase
      .from("provider_profiles")
      .select("id", { count: "exact", head: true })
      .eq("primary_category_id", categoryId),
    supabase
      .from("subcategories")
      .select("id", { count: "exact", head: true })
      .eq("category_id", categoryId),
  ]);

  return {
    servicesCount: servicesRes.count ?? 0,
    providersCount: providersRes.count ?? 0,
    subcategoriesCount: subcategoriesRes.count ?? 0,
  };
}

async function hydrateAdminCategoryRecord(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  categoryRow: CategoryRow,
): Promise<AdminCategoryRecord> {
  const [deps, subsRes] = await Promise.all([
    getCategoryDependencyCounts(supabase, categoryRow.id),
    supabase
      .from("subcategories")
      .select("*, services(count)")
      .eq("category_id", categoryRow.id)
      .order("sort_order", { ascending: true })
      .order("name_en", { ascending: true })
      .returns<SubcategoryWithAggregateCountsRow[]>(),
  ]);

  let mappedSubs: AdminSubcategoryRecord[];

  if (!subsRes.error && subsRes.data) {
    mappedSubs = subsRes.data.map((s) =>
      mapSubcategoryRow(s, extractEmbeddedAggregateCount(s.services)),
    );
  } else {
    const fallbackSubsRes = await supabase
      .from("subcategories")
      .select("*")
      .eq("category_id", categoryRow.id)
      .order("sort_order", { ascending: true })
      .order("name_en", { ascending: true })
      .returns<SubcategoryRow[]>();

    const fallbackSubs = fallbackSubsRes.data ?? [];
    const subCountMap = await countByColumnValuesExactHead(
      supabase,
      { table: "services", column: "subcategory_id" },
      fallbackSubs.map((s) => s.id),
    );
    mappedSubs = fallbackSubs.map((s) =>
      mapSubcategoryRow(s, subCountMap.get(s.id) ?? 0),
    );
  }

  return mapCategoryRow(
    categoryRow,
    mappedSubs,
    deps.servicesCount,
    deps.providersCount,
  );
}

/**
 * Fetches all categories (active & inactive) with their nested subcategories
 * and live service/provider relationship counts for authorized administrators.
 * Computes all counts directly in PostgreSQL via PostgREST embedded `count`
 * aggregation (with `{ count: "exact", head: true }` fallback) — zero 1,000-row loops.
 */
export async function getAdminCategoriesOverviewAction(
  localeInput?: Locale,
): Promise<ActionResult<AdminCategoriesOverviewData>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminActor(locale, ADMIN_PERMISSIONS.CATEGORIES_READ);
  if (!auth.ok) {
    return auth.result;
  }

  const t = await getTranslations({ locale, namespace: "AdminCategories" });

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<AdminCategoriesOverviewData>(
      "/api/v1/admin/categories",
      { method: "GET", locale },
    );
    if (!res.ok) {
      return {
        success: false,
        error: {
          code:
            res.status === 403
              ? CATEGORY_MANAGEMENT_ERROR_CODES.FORBIDDEN
              : CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
          message: t("feedback.loadError"),
        },
      };
    }
    return { success: true, data: res.data };
  }

  try {
    const supabase = await createSupabaseServerClient();

    const [categoriesAggRes, subcategoriesAggRes, totalServicesRes] =
      await Promise.all([
        supabase
          .from("categories")
          .select("*, services(count), provider_profiles(count)")
          .order("sort_order", { ascending: true })
          .order("name_en", { ascending: true })
          .returns<CategoryWithAggregateCountsRow[]>(),
        supabase
          .from("subcategories")
          .select("*, services(count)")
          .order("sort_order", { ascending: true })
          .order("name_en", { ascending: true })
          .returns<SubcategoryWithAggregateCountsRow[]>(),
        supabase
          .from("services")
          .select("id", { count: "exact", head: true }),
      ]);

    let categoryRows: CategoryRow[];
    let subcategoryRows: SubcategoryRow[];
    const serviceCountByCategory = new Map<string, number>();
    const providerCountByCategory = new Map<string, number>();
    const serviceCountBySubcategory = new Map<string, number>();

    if (
      !categoriesAggRes.error &&
      !subcategoriesAggRes.error &&
      categoriesAggRes.data &&
      subcategoriesAggRes.data
    ) {
      categoryRows = categoriesAggRes.data;
      subcategoryRows = subcategoriesAggRes.data;

      for (const catRow of categoriesAggRes.data) {
        serviceCountByCategory.set(
          catRow.id,
          extractEmbeddedAggregateCount(catRow.services),
        );
        providerCountByCategory.set(
          catRow.id,
          extractEmbeddedAggregateCount(catRow.provider_profiles),
        );
      }
      for (const subRow of subcategoriesAggRes.data) {
        serviceCountBySubcategory.set(
          subRow.id,
          extractEmbeddedAggregateCount(subRow.services),
        );
      }
    } else {
      // Fallback: plain metadata queries + exact head-only counts (zero row scans)
      const [categoriesRes, subcategoriesRes] = await Promise.all([
        supabase
          .from("categories")
          .select("*")
          .order("sort_order", { ascending: true })
          .order("name_en", { ascending: true })
          .returns<CategoryRow[]>(),
        supabase
          .from("subcategories")
          .select("*")
          .order("sort_order", { ascending: true })
          .order("name_en", { ascending: true })
          .returns<SubcategoryRow[]>(),
      ]);

      if (categoriesRes.error || subcategoriesRes.error) {
        const mapped = mapCategoryDbError(
          categoriesRes.error ?? subcategoriesRes.error,
          "category",
          t,
        );
        return { success: false, error: mapped };
      }

      categoryRows = categoriesRes.data ?? [];
      subcategoryRows = subcategoriesRes.data ?? [];

      const categoryIds = categoryRows.map((c) => c.id);
      const subcategoryIds = subcategoryRows.map((s) => s.id);

      const [catSvcCounts, catProvCounts, subSvcCounts] = await Promise.all([
        countByColumnValuesExactHead(
          supabase,
          { table: "services", column: "category_id" },
          categoryIds,
        ),
        countByColumnValuesExactHead(
          supabase,
          { table: "provider_profiles", column: "primary_category_id" },
          categoryIds,
        ),
        countByColumnValuesExactHead(
          supabase,
          { table: "services", column: "subcategory_id" },
          subcategoryIds,
        ),
      ]);

      for (const [id, count] of catSvcCounts) {
        serviceCountByCategory.set(id, count);
      }
      for (const [id, count] of catProvCounts) {
        providerCountByCategory.set(id, count);
      }
      for (const [id, count] of subSvcCounts) {
        serviceCountBySubcategory.set(id, count);
      }
    }

    const subcategoriesByCategoryId = new Map<
      string,
      AdminSubcategoryRecord[]
    >();

    for (const subRow of subcategoryRows) {
      const mappedSub = mapSubcategoryRow(
        subRow,
        serviceCountBySubcategory.get(subRow.id) ?? 0,
      );
      const list = subcategoriesByCategoryId.get(subRow.category_id);
      if (list) {
        list.push(mappedSub);
      } else {
        subcategoriesByCategoryId.set(subRow.category_id, [mappedSub]);
      }
    }

    const categories: AdminCategoryRecord[] = categoryRows.map((catRow) => {
      const childSubs = (subcategoriesByCategoryId.get(catRow.id) ?? [])
        .slice()
        .sort((a, b) =>
          a.sortOrder !== b.sortOrder
            ? a.sortOrder - b.sortOrder
            : a.nameEn.localeCompare(b.nameEn),
        );
      return mapCategoryRow(
        catRow,
        childSubs,
        serviceCountByCategory.get(catRow.id) ?? 0,
        providerCountByCategory.get(catRow.id) ?? 0,
      );
    });

    const summedServices = categories.reduce(
      (sum, c) => sum + c.servicesCount,
      0,
    );
    const totalLinkedServices =
      typeof totalServicesRes.count === "number"
        ? totalServicesRes.count
        : summedServices;

    const stats: AdminCategoryStats = {
      totalCategories: categories.length,
      activeCategories: categories.filter((c) => c.isActive).length,
      inactiveCategories: categories.filter((c) => !c.isActive).length,
      totalSubcategories: subcategoryRows.length,
      activeSubcategories: subcategoryRows.filter((s) => s.is_active).length,
      totalLinkedServices,
    };

    return {
      success: true,
      data: {
        categories,
        stats,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.loadError"),
      },
    };
  }
}

/**
 * Creates a new marketplace category. Strictly authorized for admins.
 */
export async function createAdminCategoryAction(
  rawInput: AdminCategoryMutationInput,
  localeInput?: Locale,
): Promise<ActionResult<AdminCategoryRecord>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminActor(
    locale,
    ADMIN_PERMISSIONS.CATEGORIES_MANAGE,
  );
  if (!auth.ok) {
    return auth.result;
  }

  const [t, validationMessages] = await Promise.all([
    getTranslations({ locale, namespace: "AdminCategories" }),
    getServerCategoryValidationMessages(locale),
  ]);

  const schema = createCategoryFormSchema(validationMessages);
  const parsed = schema.safeParse({
    slug: rawInput.slug ?? "",
    nameAr: rawInput.nameAr ?? "",
    nameEn: rawInput.nameEn ?? "",
    descriptionAr: rawInput.descriptionAr ?? "",
    descriptionEn: rawInput.descriptionEn ?? "",
    iconName: rawInput.iconName ?? "",
    sortOrder: rawInput.sortOrder ?? 0,
    isActive: Boolean(rawInput.isActive),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? t("feedback.validationError"),
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  const values = parsed.data;

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ category: AdminCategoryRecord }>(
      "/api/v1/admin/categories",
      { method: "POST", body: values, locale },
    );
    if (!res.ok) {
      return {
        success: false,
        error: mapCategoryRpcError(
          { code: res.error.code, message: res.error.code },
          "category",
          t,
        ),
      };
    }
    revalidateCategoryAdminAndPublicPaths([res.data.category.slug]);
    return {
      success: true,
      data: {
        ...res.data.category,
        servicesCount: res.data.category.servicesCount ?? 0,
        providersCount: res.data.category.providersCount ?? 0,
        subcategories: res.data.category.subcategories ?? [],
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("categories")
      .insert({
        slug: values.slug,
        name_ar: values.nameAr,
        name_en: values.nameEn,
        description_ar: values.descriptionAr || null,
        description_en: values.descriptionEn || null,
        icon_name: values.iconName || null,
        sort_order: values.sortOrder,
        is_active: values.isActive,
      })
      .select("*")
      .single<CategoryRow>();

    if (error || !data) {
      return {
        success: false,
        error: mapCategoryDbError(error, "category", t),
      };
    }

    revalidateCategoryAdminAndPublicPaths([data.slug]);

    return {
      success: true,
      data: mapCategoryRow(data, [], 0, 0),
    };
  } catch {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.genericError"),
      },
    };
  }
}

/**
 * Updates an existing category's names, descriptions, icon, slug, sort order,
 * or active status while keeping all linked services and subcategories intact.
 */
export async function updateAdminCategoryAction(
  rawInput: UpdateAdminCategoryInput,
  localeInput?: Locale,
): Promise<ActionResult<AdminCategoryRecord>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminActor(
    locale,
    ADMIN_PERMISSIONS.CATEGORIES_MANAGE,
  );
  if (!auth.ok) {
    return auth.result;
  }

  const [t, validationMessages] = await Promise.all([
    getTranslations({ locale, namespace: "AdminCategories" }),
    getServerCategoryValidationMessages(locale),
  ]);

  const parsedId = uuidParamSchema.safeParse(rawInput.categoryId);
  if (!parsedId.success) {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.NOT_FOUND,
        message: t("feedback.notFound"),
      },
    };
  }

  const schema = createCategoryFormSchema(validationMessages);
  const parsed = schema.safeParse({
    slug: rawInput.slug ?? "",
    nameAr: rawInput.nameAr ?? "",
    nameEn: rawInput.nameEn ?? "",
    descriptionAr: rawInput.descriptionAr ?? "",
    descriptionEn: rawInput.descriptionEn ?? "",
    iconName: rawInput.iconName ?? "",
    sortOrder: rawInput.sortOrder ?? 0,
    isActive: Boolean(rawInput.isActive),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? t("feedback.validationError"),
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  const categoryId = parsedId.data;
  const values = parsed.data;

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ category: AdminCategoryRecord }>(
      `/api/v1/admin/categories/${encodeURIComponent(categoryId)}`,
      { method: "PATCH", body: values, locale },
    );
    if (!res.ok) {
      return {
        success: false,
        error: mapCategoryRpcError(
          { code: res.error.code, message: res.error.code },
          "category",
          t,
        ),
      };
    }
    revalidateCategoryAdminAndPublicPaths([res.data.category.slug]);
    return {
      success: true,
      data: {
        ...res.data.category,
        servicesCount: res.data.category.servicesCount ?? 0,
        providersCount: res.data.category.providersCount ?? 0,
        subcategories: res.data.category.subcategories ?? [],
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();

    const { data: existing, error: fetchError } = await supabase
      .from("categories")
      .select("id, slug")
      .eq("id", categoryId)
      .maybeSingle<Pick<CategoryRow, "id" | "slug">>();

    if (fetchError) {
      return {
        success: false,
        error: mapCategoryDbError(fetchError, "category", t),
      };
    }

    if (!existing) {
      return {
        success: false,
        error: {
          code: CATEGORY_MANAGEMENT_ERROR_CODES.NOT_FOUND,
          message: t("feedback.notFound"),
        },
      };
    }

    const { data: updated, error: updateError } = await supabase
      .from("categories")
      .update({
        slug: values.slug,
        name_ar: values.nameAr,
        name_en: values.nameEn,
        description_ar: values.descriptionAr || null,
        description_en: values.descriptionEn || null,
        icon_name: values.iconName || null,
        sort_order: values.sortOrder,
        is_active: values.isActive,
      })
      .eq("id", categoryId)
      .select("*")
      .single<CategoryRow>();

    if (updateError || !updated) {
      return {
        success: false,
        error: mapCategoryDbError(updateError, "category", t),
      };
    }

    const hydrated = await hydrateAdminCategoryRecord(supabase, updated);

    revalidateCategoryAdminAndPublicPaths([existing.slug, updated.slug]);

    return {
      success: true,
      data: hydrated,
    };
  } catch {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.genericError"),
      },
    };
  }
}

/**
 * Activates or deactivates a category without altering any existing service
 * or subcategory foreign-key relationships.
 */
export async function toggleCategoryActiveStatusAction(
  rawInput: ToggleCategoryStatusInput,
  localeInput?: Locale,
): Promise<ActionResult<AdminCategoryRecord>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminActor(
    locale,
    ADMIN_PERMISSIONS.CATEGORIES_MANAGE,
  );
  if (!auth.ok) {
    return auth.result;
  }

  const [t, validationMessages] = await Promise.all([
    getTranslations({ locale, namespace: "AdminCategories" }),
    getServerCategoryValidationMessages(locale),
  ]);

  const parsed = createToggleStatusSchema(validationMessages).safeParse({
    id: rawInput.categoryId,
    isActive: Boolean(rawInput.isActive),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? t("feedback.validationError"),
      },
    };
  }

  const { id: categoryId, isActive } = parsed.data;

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ category: AdminCategoryRecord }>(
      `/api/v1/admin/categories/${encodeURIComponent(categoryId)}`,
      { method: "PATCH", body: { isActive }, locale },
    );
    if (!res.ok) {
      return {
        success: false,
        error: mapCategoryRpcError(
          { code: res.error.code, message: res.error.code },
          "category",
          t,
        ),
      };
    }
    revalidateCategoryAdminAndPublicPaths([res.data.category.slug]);
    return {
      success: true,
      data: {
        ...res.data.category,
        servicesCount: res.data.category.servicesCount ?? 0,
        providersCount: res.data.category.providersCount ?? 0,
        subcategories: res.data.category.subcategories ?? [],
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();

    const { data: updated, error } = await supabase
      .from("categories")
      .update({ is_active: isActive })
      .eq("id", categoryId)
      .select("*")
      .maybeSingle<CategoryRow>();

    if (error) {
      return {
        success: false,
        error: mapCategoryDbError(error, "category", t),
      };
    }

    if (!updated) {
      return {
        success: false,
        error: {
          code: CATEGORY_MANAGEMENT_ERROR_CODES.NOT_FOUND,
          message: t("feedback.notFound"),
        },
      };
    }

    const hydrated = await hydrateAdminCategoryRecord(supabase, updated);

    revalidateCategoryAdminAndPublicPaths([updated.slug]);

    return {
      success: true,
      data: hydrated,
    };
  } catch {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.genericError"),
      },
    };
  }
}

/**
 * Atomically reassigns all services and primary provider categories from a source
 * category to an active target category (and optional subcategory belonging to
 * that target category) inside a single PostgreSQL transaction with audit logging.
 */
export async function reassignCategoryServicesAction(
  rawInput: ReassignCategoryServicesInput,
  localeInput?: Locale,
): Promise<ActionResult<ReassignCategoryServicesResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminActor(
    locale,
    ADMIN_PERMISSIONS.CATEGORIES_MANAGE,
  );
  if (!auth.ok) {
    return auth.result;
  }

  const [t, validationMessages] = await Promise.all([
    getTranslations({ locale, namespace: "AdminCategories" }),
    getServerCategoryValidationMessages(locale),
  ]);

  const parsed = createReassignCategoryServicesSchema(
    validationMessages,
  ).safeParse(rawInput);

  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? t("feedback.validationError"),
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  const { sourceCategoryId, targetCategoryId, targetSubcategoryId } =
    parsed.data;

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ result: Record<string, unknown> }>(
      `/api/v1/admin/categories/${encodeURIComponent(sourceCategoryId)}/reassign-services`,
      {
        method: "POST",
        body: { targetCategoryId, targetSubcategoryId: targetSubcategoryId ?? null },
        locale,
      },
    );
    if (!res.ok) {
      return {
        success: false,
        error: mapCategoryRpcError(
          { code: res.error.code, message: res.error.code },
          "category",
          t,
        ),
      };
    }
    const payload = res.data.result ?? {};
    revalidateCategoryAdminAndPublicPaths([
      typeof payload.source_slug === "string" ? payload.source_slug : "",
      typeof payload.target_slug === "string" ? payload.target_slug : "",
    ]);
    return {
      success: true,
      data: {
        sourceCategoryId: String(payload.source_category_id ?? sourceCategoryId),
        targetCategoryId: String(payload.target_category_id ?? targetCategoryId),
        targetSubcategoryId:
          typeof payload.target_subcategory_id === "string"
            ? payload.target_subcategory_id
            : null,
        reassignedServicesCount: toSafeCount(payload.reassigned_services_count),
        reassignedProvidersCount: toSafeCount(payload.reassigned_providers_count),
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();

    const { data, error } = await supabase.rpc(
      "admin_reassign_category_services",
      {
        p_source_category_id: sourceCategoryId,
        p_target_category_id: targetCategoryId,
        p_target_subcategory_id: targetSubcategoryId ?? undefined,
      },
    );

    if (error) {
      return {
        success: false,
        error: mapCategoryRpcError(error, "category", t),
      };
    }

    const payload = asRpcObject(data);
    if (!payload) {
      return {
        success: false,
        error: {
          code: CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
          message: t("feedback.genericError"),
        },
      };
    }

    const slugs = [
      typeof payload.source_slug === "string" ? payload.source_slug : "",
      typeof payload.target_slug === "string" ? payload.target_slug : "",
    ].filter(Boolean);

    revalidateCategoryAdminAndPublicPaths(slugs);

    return {
      success: true,
      data: {
        sourceCategoryId: String(payload.source_category_id ?? sourceCategoryId),
        targetCategoryId: String(payload.target_category_id ?? targetCategoryId),
        targetSubcategoryId:
          typeof payload.target_subcategory_id === "string"
            ? payload.target_subcategory_id
            : null,
        reassignedServicesCount: toSafeCount(payload.reassigned_services_count),
        reassignedProvidersCount: toSafeCount(
          payload.reassigned_providers_count,
        ),
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.genericError"),
      },
    };
  }
}

/**
 * Atomically deletes a category inside a single PostgreSQL transaction.
 * Blocks direct deletion when services, providers, or subcategories depend on
 * the category unless a valid active destination category is provided, and
 * rolls back completely on any failure while logging the mutation.
 */
export async function deleteAdminCategoryAction(
  rawInput: DeleteAdminCategoryInput,
  localeInput?: Locale,
): Promise<ActionResult<DeleteAdminCategoryResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminActor(
    locale,
    ADMIN_PERMISSIONS.CATEGORIES_MANAGE,
  );
  if (!auth.ok) {
    return auth.result;
  }

  const [t, validationMessages] = await Promise.all([
    getTranslations({ locale, namespace: "AdminCategories" }),
    getServerCategoryValidationMessages(locale),
  ]);

  const parsed = createDeleteCategorySchema(validationMessages).safeParse(
    rawInput,
  );
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? t("feedback.validationError"),
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  const { categoryId, reassignToCategoryId, reassignToSubcategoryId } =
    parsed.data;

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ result: Record<string, unknown> }>(
      `/api/v1/admin/categories/${encodeURIComponent(categoryId)}${buildAdminQueryString({
        reassignToCategoryId: reassignToCategoryId ?? undefined,
        reassignToSubcategoryId: reassignToSubcategoryId ?? undefined,
      })}`,
      { method: "DELETE", locale },
    );
    if (!res.ok) {
      return {
        success: false,
        error: mapCategoryRpcError(
          { code: res.error.code, message: res.error.code },
          "category",
          t,
        ),
      };
    }
    const payload = res.data.result ?? {};
    revalidateCategoryAdminAndPublicPaths([
      typeof payload.deleted_slug === "string" ? payload.deleted_slug : "",
      typeof payload.target_slug === "string" ? payload.target_slug : "",
    ]);
    return {
      success: true,
      data: {
        deletedCategoryId: String(payload.deleted_category_id ?? categoryId),
        reassignedServicesCount: toSafeCount(payload.reassigned_services_count),
        reassignedProvidersCount: toSafeCount(payload.reassigned_providers_count),
        deletedSubcategoriesCount: toSafeCount(payload.deleted_subcategories_count),
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();

    const { data, error } = await supabase.rpc("admin_delete_category", {
      p_category_id: categoryId,
      p_reassign_to_category_id: reassignToCategoryId ?? undefined,
      p_reassign_to_subcategory_id: reassignToSubcategoryId ?? undefined,
    });

    if (error) {
      return {
        success: false,
        error: mapCategoryRpcError(error, "category", t),
      };
    }

    const payload = asRpcObject(data);
    if (!payload) {
      return {
        success: false,
        error: {
          code: CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
          message: t("feedback.genericError"),
        },
      };
    }

    const slugs = [
      typeof payload.deleted_slug === "string" ? payload.deleted_slug : "",
      typeof payload.target_slug === "string" ? payload.target_slug : "",
    ].filter(Boolean);

    revalidateCategoryAdminAndPublicPaths(slugs);

    return {
      success: true,
      data: {
        deletedCategoryId: String(payload.deleted_category_id ?? categoryId),
        reassignedServicesCount: toSafeCount(payload.reassigned_services_count),
        reassignedProvidersCount: toSafeCount(
          payload.reassigned_providers_count,
        ),
        deletedSubcategoriesCount: toSafeCount(
          payload.deleted_subcategories_count,
        ),
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.genericError"),
      },
    };
  }
}

/**
 * Atomically swaps the display order of two categories within a single
 * PostgreSQL transaction and records an administrative audit entry.
 */
export async function swapAdminCategoryOrderAction(
  rawInput: SwapAdminCategoryOrderInput,
  localeInput?: Locale,
): Promise<ActionResult<SwapAdminCategoryOrderResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminActor(
    locale,
    ADMIN_PERMISSIONS.CATEGORIES_MANAGE,
  );
  if (!auth.ok) {
    return auth.result;
  }

  const [t, validationMessages] = await Promise.all([
    getTranslations({ locale, namespace: "AdminCategories" }),
    getServerCategoryValidationMessages(locale),
  ]);

  const parsed = createSwapCategoryOrderSchema(validationMessages).safeParse(
    rawInput,
  );
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? t("feedback.validationError"),
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  const { firstCategoryId, secondCategoryId } = parsed.data;

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ result: Record<string, unknown> }>(
      "/api/v1/admin/categories/swap-order",
      {
        method: "POST",
        body: { firstCategoryId, secondCategoryId },
        locale,
      },
    );
    if (!res.ok) {
      return {
        success: false,
        error: mapCategoryRpcError(
          { code: res.error.code, message: res.error.code },
          "category",
          t,
        ),
      };
    }
    const payload = res.data.result ?? {};
    revalidateCategoryAdminAndPublicPaths([
      typeof payload.first_slug === "string" ? payload.first_slug : "",
      typeof payload.second_slug === "string" ? payload.second_slug : "",
    ]);
    return {
      success: true,
      data: {
        firstCategoryId: String(payload.first_category_id ?? firstCategoryId),
        firstSortOrder: toSafeCount(payload.first_sort_order),
        secondCategoryId: String(payload.second_category_id ?? secondCategoryId),
        secondSortOrder: toSafeCount(payload.second_sort_order),
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();

    const { data, error } = await supabase.rpc("admin_swap_category_order", {
      p_first_category_id: firstCategoryId,
      p_second_category_id: secondCategoryId,
    });

    if (error) {
      return {
        success: false,
        error: mapCategoryRpcError(error, "category", t),
      };
    }

    const payload = asRpcObject(data);
    if (!payload) {
      return {
        success: false,
        error: {
          code: CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
          message: t("feedback.orderUpdateError"),
        },
      };
    }

    const slugs = [
      typeof payload.first_slug === "string" ? payload.first_slug : "",
      typeof payload.second_slug === "string" ? payload.second_slug : "",
    ].filter(Boolean);

    revalidateCategoryAdminAndPublicPaths(slugs);

    return {
      success: true,
      data: {
        firstCategoryId: String(payload.first_category_id ?? firstCategoryId),
        firstSortOrder: toSafeCount(payload.first_sort_order),
        secondCategoryId: String(
          payload.second_category_id ?? secondCategoryId,
        ),
        secondSortOrder: toSafeCount(payload.second_sort_order),
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.orderUpdateError"),
      },
    };
  }
}

/**
 * Creates a new subcategory under a verified parent category.
 */
export async function createAdminSubcategoryAction(
  rawInput: AdminSubcategoryMutationInput,
  localeInput?: Locale,
): Promise<ActionResult<AdminSubcategoryRecord>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminActor(
    locale,
    ADMIN_PERMISSIONS.CATEGORIES_MANAGE,
  );
  if (!auth.ok) {
    return auth.result;
  }

  const [t, validationMessages] = await Promise.all([
    getTranslations({ locale, namespace: "AdminCategories" }),
    getServerCategoryValidationMessages(locale),
  ]);

  const schema = createSubcategoryFormSchema(validationMessages);
  const parsed = schema.safeParse({
    categoryId: rawInput.categoryId ?? "",
    slug: rawInput.slug ?? "",
    nameAr: rawInput.nameAr ?? "",
    nameEn: rawInput.nameEn ?? "",
    descriptionAr: rawInput.descriptionAr ?? "",
    descriptionEn: rawInput.descriptionEn ?? "",
    iconName: rawInput.iconName ?? "",
    sortOrder: rawInput.sortOrder ?? 0,
    isActive: Boolean(rawInput.isActive),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? t("feedback.validationError"),
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  const values = parsed.data;

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ subcategory: AdminSubcategoryRecord }>(
      "/api/v1/admin/subcategories",
      { method: "POST", body: values, locale },
    );
    if (!res.ok) {
      return {
        success: false,
        error: mapCategoryRpcError(
          { code: res.error.code, message: res.error.code },
          "subcategory",
          t,
        ),
      };
    }
    revalidateCategoryAdminAndPublicPaths();
    return {
      success: true,
      data: { ...res.data.subcategory, servicesCount: res.data.subcategory.servicesCount ?? 0 },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();

    const { data: parentCat, error: parentErr } = await supabase
      .from("categories")
      .select("id, slug")
      .eq("id", values.categoryId)
      .maybeSingle<Pick<CategoryRow, "id" | "slug">>();

    if (parentErr) {
      return {
        success: false,
        error: mapCategoryDbError(parentErr, "category", t),
      };
    }

    if (!parentCat) {
      return {
        success: false,
        error: {
          code: CATEGORY_MANAGEMENT_ERROR_CODES.PARENT_NOT_FOUND,
          message: t("feedback.parentNotFound"),
        },
      };
    }

    const { data: created, error: insertError } = await supabase
      .from("subcategories")
      .insert({
        category_id: parentCat.id,
        slug: values.slug,
        name_ar: values.nameAr,
        name_en: values.nameEn,
        description_ar: values.descriptionAr || null,
        description_en: values.descriptionEn || null,
        icon_name: values.iconName || null,
        sort_order: values.sortOrder,
        is_active: values.isActive,
      })
      .select("*")
      .single<SubcategoryRow>();

    if (insertError || !created) {
      return {
        success: false,
        error: mapCategoryDbError(insertError, "subcategory", t),
      };
    }

    revalidateCategoryAdminAndPublicPaths([parentCat.slug]);

    return {
      success: true,
      data: mapSubcategoryRow(created, 0),
    };
  } catch {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.genericError"),
      },
    };
  }
}

/**
 * Updates an existing subcategory. Prevents changing `categoryId` if any
 * services reference this subcategory so composite FK relationships remain valid.
 */
export async function updateAdminSubcategoryAction(
  rawInput: UpdateAdminSubcategoryInput,
  localeInput?: Locale,
): Promise<ActionResult<AdminSubcategoryRecord>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminActor(
    locale,
    ADMIN_PERMISSIONS.CATEGORIES_MANAGE,
  );
  if (!auth.ok) {
    return auth.result;
  }

  const [t, validationMessages] = await Promise.all([
    getTranslations({ locale, namespace: "AdminCategories" }),
    getServerCategoryValidationMessages(locale),
  ]);

  const parsedId = uuidParamSchema.safeParse(rawInput.subcategoryId);
  if (!parsedId.success) {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.NOT_FOUND,
        message: t("feedback.notFound"),
      },
    };
  }

  const schema = createSubcategoryFormSchema(validationMessages);
  const parsed = schema.safeParse({
    categoryId: rawInput.categoryId ?? "",
    slug: rawInput.slug ?? "",
    nameAr: rawInput.nameAr ?? "",
    nameEn: rawInput.nameEn ?? "",
    descriptionAr: rawInput.descriptionAr ?? "",
    descriptionEn: rawInput.descriptionEn ?? "",
    iconName: rawInput.iconName ?? "",
    sortOrder: rawInput.sortOrder ?? 0,
    isActive: Boolean(rawInput.isActive),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? t("feedback.validationError"),
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  const subcategoryId = parsedId.data;
  const values = parsed.data;

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ subcategory: AdminSubcategoryRecord }>(
      `/api/v1/admin/subcategories/${encodeURIComponent(subcategoryId)}`,
      { method: "PATCH", body: values, locale },
    );
    if (!res.ok) {
      return {
        success: false,
        error: mapCategoryRpcError(
          { code: res.error.code, message: res.error.code },
          "subcategory",
          t,
        ),
      };
    }
    revalidateCategoryAdminAndPublicPaths();
    return {
      success: true,
      data: { ...res.data.subcategory, servicesCount: res.data.subcategory.servicesCount ?? 0 },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();

    const { data: existing, error: fetchErr } = await supabase
      .from("subcategories")
      .select("id, category_id")
      .eq("id", subcategoryId)
      .maybeSingle<Pick<SubcategoryRow, "id" | "category_id">>();

    if (fetchErr) {
      return {
        success: false,
        error: mapCategoryDbError(fetchErr, "subcategory", t),
      };
    }

    if (!existing) {
      return {
        success: false,
        error: {
          code: CATEGORY_MANAGEMENT_ERROR_CODES.NOT_FOUND,
          message: t("feedback.notFound"),
        },
      };
    }

    const { count: linkedServicesCount } = await supabase
      .from("services")
      .select("id", { count: "exact", head: true })
      .eq("subcategory_id", subcategoryId);

    const servicesCount = linkedServicesCount ?? 0;

    if (existing.category_id !== values.categoryId && servicesCount > 0) {
      return {
        success: false,
        error: {
          code: CATEGORY_MANAGEMENT_ERROR_CODES.SUBCATEGORY_HAS_SERVICES,
          message: t("feedback.subcategoryMoveBlockedByServices", {
            count: servicesCount,
          }),
          fieldErrors: {
            categoryId: [
              t("feedback.subcategoryMoveBlockedByServices", {
                count: servicesCount,
              }),
            ],
          },
        },
      };
    }

    const { data: targetParent, error: parentErr } = await supabase
      .from("categories")
      .select("id, slug")
      .eq("id", values.categoryId)
      .maybeSingle<Pick<CategoryRow, "id" | "slug">>();

    if (parentErr) {
      return {
        success: false,
        error: mapCategoryDbError(parentErr, "category", t),
      };
    }

    if (!targetParent) {
      return {
        success: false,
        error: {
          code: CATEGORY_MANAGEMENT_ERROR_CODES.PARENT_NOT_FOUND,
          message: t("feedback.parentNotFound"),
        },
      };
    }

    const { data: updated, error: updateErr } = await supabase
      .from("subcategories")
      .update({
        category_id: targetParent.id,
        slug: values.slug,
        name_ar: values.nameAr,
        name_en: values.nameEn,
        description_ar: values.descriptionAr || null,
        description_en: values.descriptionEn || null,
        icon_name: values.iconName || null,
        sort_order: values.sortOrder,
        is_active: values.isActive,
      })
      .eq("id", subcategoryId)
      .select("*")
      .single<SubcategoryRow>();

    if (updateErr || !updated) {
      return {
        success: false,
        error: mapCategoryDbError(updateErr, "subcategory", t),
      };
    }

    const slugs = [targetParent.slug];
    if (existing.category_id !== targetParent.id) {
      const { data: oldParent } = await supabase
        .from("categories")
        .select("slug")
        .eq("id", existing.category_id)
        .maybeSingle<Pick<CategoryRow, "slug">>();
      if (oldParent?.slug) {
        slugs.push(oldParent.slug);
      }
    }

    revalidateCategoryAdminAndPublicPaths(slugs);

    return {
      success: true,
      data: mapSubcategoryRow(updated, servicesCount),
    };
  } catch {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.genericError"),
      },
    };
  }
}

/**
 * Activates or deactivates a subcategory without modifying service links.
 */
export async function toggleSubcategoryActiveStatusAction(
  rawInput: ToggleSubcategoryStatusInput,
  localeInput?: Locale,
): Promise<ActionResult<AdminSubcategoryRecord>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminActor(
    locale,
    ADMIN_PERMISSIONS.CATEGORIES_MANAGE,
  );
  if (!auth.ok) {
    return auth.result;
  }

  const [t, validationMessages] = await Promise.all([
    getTranslations({ locale, namespace: "AdminCategories" }),
    getServerCategoryValidationMessages(locale),
  ]);

  const parsed = createToggleStatusSchema(validationMessages).safeParse({
    id: rawInput.subcategoryId,
    isActive: Boolean(rawInput.isActive),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? t("feedback.validationError"),
      },
    };
  }

  const { id: subcategoryId, isActive } = parsed.data;

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ subcategory: AdminSubcategoryRecord }>(
      `/api/v1/admin/subcategories/${encodeURIComponent(subcategoryId)}`,
      { method: "PATCH", body: { isActive }, locale },
    );
    if (!res.ok) {
      return {
        success: false,
        error: mapCategoryRpcError(
          { code: res.error.code, message: res.error.code },
          "subcategory",
          t,
        ),
      };
    }
    revalidateCategoryAdminAndPublicPaths();
    return {
      success: true,
      data: { ...res.data.subcategory, servicesCount: res.data.subcategory.servicesCount ?? 0 },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();

    const { data: updated, error } = await supabase
      .from("subcategories")
      .update({ is_active: isActive })
      .eq("id", subcategoryId)
      .select("*")
      .maybeSingle<SubcategoryRow>();

    if (error) {
      return {
        success: false,
        error: mapCategoryDbError(error, "subcategory", t),
      };
    }

    if (!updated) {
      return {
        success: false,
        error: {
          code: CATEGORY_MANAGEMENT_ERROR_CODES.NOT_FOUND,
          message: t("feedback.notFound"),
        },
      };
    }

    const [{ count: servicesCount }, { data: parentCat }] = await Promise.all([
      supabase
        .from("services")
        .select("id", { count: "exact", head: true })
        .eq("subcategory_id", subcategoryId),
      supabase
        .from("categories")
        .select("slug")
        .eq("id", updated.category_id)
        .maybeSingle<Pick<CategoryRow, "slug">>(),
    ]);

    revalidateCategoryAdminAndPublicPaths(
      parentCat?.slug ? [parentCat.slug] : [],
    );

    return {
      success: true,
      data: mapSubcategoryRow(updated, servicesCount ?? 0),
    };
  } catch {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.genericError"),
      },
    };
  }
}

/**
 * Atomically deletes a subcategory inside a single PostgreSQL transaction,
 * optionally reassigning linked services to an active sibling subcategory or
 * clearing their optional subcategory reference while logging the audit entry.
 */
export async function deleteAdminSubcategoryAction(
  rawInput: DeleteAdminSubcategoryInput,
  localeInput?: Locale,
): Promise<ActionResult<DeleteAdminSubcategoryResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminActor(
    locale,
    ADMIN_PERMISSIONS.CATEGORIES_MANAGE,
  );
  if (!auth.ok) {
    return auth.result;
  }

  const [t, validationMessages] = await Promise.all([
    getTranslations({ locale, namespace: "AdminCategories" }),
    getServerCategoryValidationMessages(locale),
  ]);

  const parsed = createDeleteSubcategorySchema(validationMessages).safeParse(
    rawInput,
  );
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? t("feedback.validationError"),
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  const { subcategoryId, reassignToSubcategoryId, clearSubcategoryReference } =
    parsed.data;

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ result: Record<string, unknown> }>(
      `/api/v1/admin/subcategories/${encodeURIComponent(subcategoryId)}${buildAdminQueryString({
        reassignToSubcategoryId: reassignToSubcategoryId ?? undefined,
        clearSubcategoryReference: clearSubcategoryReference ? "true" : undefined,
      })}`,
      { method: "DELETE", locale },
    );
    if (!res.ok) {
      return {
        success: false,
        error: mapCategoryRpcError(
          { code: res.error.code, message: res.error.code },
          "subcategory",
          t,
        ),
      };
    }
    const payload = res.data.result ?? {};
    revalidateCategoryAdminAndPublicPaths(
      typeof payload.parent_slug === "string" && payload.parent_slug.length > 0
        ? [payload.parent_slug]
        : [],
    );
    return {
      success: true,
      data: {
        deletedSubcategoryId: String(payload.deleted_subcategory_id ?? subcategoryId),
        reassignedServicesCount: toSafeCount(payload.reassigned_services_count),
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();

    const { data, error } = await supabase.rpc("admin_delete_subcategory", {
      p_subcategory_id: subcategoryId,
      p_reassign_to_subcategory_id: reassignToSubcategoryId ?? undefined,
      p_clear_subcategory_reference: Boolean(clearSubcategoryReference),
    });

    if (error) {
      return {
        success: false,
        error: mapCategoryRpcError(error, "subcategory", t),
      };
    }

    const payload = asRpcObject(data);
    if (!payload) {
      return {
        success: false,
        error: {
          code: CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
          message: t("feedback.genericError"),
        },
      };
    }

    const parentSlug =
      typeof payload.parent_slug === "string" && payload.parent_slug.length > 0
        ? [payload.parent_slug]
        : [];

    revalidateCategoryAdminAndPublicPaths(parentSlug);

    return {
      success: true,
      data: {
        deletedSubcategoryId: String(
          payload.deleted_subcategory_id ?? subcategoryId,
        ),
        reassignedServicesCount: toSafeCount(payload.reassigned_services_count),
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.genericError"),
      },
    };
  }
}
