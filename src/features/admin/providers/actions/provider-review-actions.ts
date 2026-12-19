"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import type { ZodError } from "zod";

import {
  ADMIN_PERMISSIONS,
  type AdminPermission,
  requireAdminPermission,
} from "@/features/admin/lib/admin-permissions";
import { getQualificationDocumentSignedUrlAction } from "@/features/providers/actions";
import { parseProviderReadinessRpcPayload } from "@/features/providers/readiness";
import { getAuthoritativeProviderReadinessForAdmin } from "@/features/providers/server/readiness-server";
import {
  PUBLIC_CACHE_TAGS,
  revalidatePublicCatalogTags,
} from "@/lib/cache/public-cache";
import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import { isLaravelR08AdapterEnabled, isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { laravelFetch } from "@/lib/laravel/client";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  buildAdminQueryString,
  laravelAdminFetch,
} from "@/features/admin/lib/laravel-admin-client";
import type {
  ActionResult,
  CategoryRow,
  Locale,
  ProfileRow,
  ProviderProfileRow,
  QualificationRow,
} from "@/types";
import {
  ADMIN_PROVIDERS_ERROR_CODES,
  adminProviderListFilterSchema,
  adminProviderUuidSchema,
  createReviewProviderVerificationSchema,
  createReviewQualificationSchema,
  createSetProviderPublicationSchema,
  createSetProviderServiceRestrictionSchema,
  parseAdminPendingQualificationsRpcPayload,
  parseAdminProviderDetailRpcPayload,
  parseAdminProviderListRpcPayload,
  parseAdminProviderRpcError,
  type ProviderReviewValidationMessages,
} from "../lib/provider-review-schemas";
import type {
  AdminPendingQualificationsResult,
  AdminProviderCategoryFilterOption,
  AdminProviderDetail,
  AdminProviderErrorCode,
  AdminProviderListFilters,
  AdminProviderListItem,
  AdminProviderListResult,
  AdminQualificationDocumentPreview,
  ReviewProviderVerificationInput,
  ReviewProviderVerificationResult,
  ReviewQualificationInput,
  ReviewQualificationResult,
  SetProviderPublicationStatusInput,
  SetProviderPublicationStatusResult,
  SetProviderServiceRestrictionInput,
  SetProviderServiceRestrictionResult,
} from "../types";

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

function isMissingRpcError(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    Boolean(error.message?.includes("Could not find the function"))
  );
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

function asRpcObject(data: unknown): Record<string, unknown> | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return null;
  }
  return data as Record<string, unknown>;
}

async function getValidationMessages(
  locale: Locale,
): Promise<ProviderReviewValidationMessages> {
  const t = await getTranslations({ locale, namespace: "AdminProviders" });
  return {
    invalidId: t("validation.invalidId"),
    invalidDecision: t("validation.invalidDecision"),
    rejectionReasonRequired: t("validation.rejectionReasonRequired"),
    rejectionReasonMinLength: t("validation.rejectionReasonMinLength"),
    rejectionReasonMaxLength: t("validation.rejectionReasonMaxLength"),
    notesMaxLength: t("validation.notesMaxLength"),
    unpublishReasonRequired: t("validation.unpublishReasonRequired"),
  };
}

async function authorizeAdminProviderActor(
  locale: Locale,
  requiredPermission: AdminPermission,
): Promise<
  | { ok: true; adminUserId: string }
  | {
      ok: false;
      result: { success: false; error: { code: string; message: string } };
    }
> {
  const t = await getTranslations({ locale, namespace: "AdminProviders" });

  if (!isLaravelR08AdapterEnabled() && !isSupabaseConfigured()) {
    return {
      ok: false,
      result: {
        success: false,
        error: {
          code: ADMIN_PROVIDERS_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
          message: t("feedback.supabaseNotConfigured"),
        },
      },
    };
  }

  const permCheck = await requireAdminPermission(requiredPermission, locale);
  if (!permCheck.ok) {
    const isUnauth = permCheck.code === "UNAUTHORIZED";
    return {
      ok: false,
      result: {
        success: false,
        error: {
          code: isUnauth
            ? ADMIN_PROVIDERS_ERROR_CODES.UNAUTHORIZED
            : ADMIN_PROVIDERS_ERROR_CODES.FORBIDDEN,
          message: isUnauth
            ? t("feedback.unauthorized")
            : requiredPermission === ADMIN_PERMISSIONS.PROVIDERS_VERIFY
              ? t("feedback.verifyPermissionDenied")
              : requiredPermission === ADMIN_PERMISSIONS.PROVIDERS_MANAGE
                ? t("feedback.managePermissionDenied")
                : t("feedback.forbidden"),
        },
      },
    };
  }

  return { ok: true, adminUserId: permCheck.admin.userId };
}

function mapRpcErrorToLocalized(
  error: { code?: string; message?: string } | null | undefined,
  t: Awaited<ReturnType<typeof getTranslations<"AdminProviders">>>,
): { code: AdminProviderErrorCode; message: string } {
  const code = parseAdminProviderRpcError(error?.message, error?.code);
  switch (code) {
    case "FORBIDDEN":
      return { code, message: t("feedback.verifyPermissionDenied") };
    case "NOT_FOUND":
      return { code, message: t("feedback.notFound") };
    case "REJECTION_REASON_REQUIRED":
      return { code, message: t("validation.rejectionReasonRequired") };
    case "REASON_REQUIRED":
      return { code, message: t("validation.unpublishReasonRequired") };
    case "NO_STATUS_CHANGE":
      return { code, message: t("feedback.noStatusChange") };
    case "INVALID_STATE_TRANSITION":
      return { code, message: t("feedback.invalidStateTransition") };
    case "VALIDATION_ERROR":
      return { code, message: t("feedback.validationError") };
    default:
      return {
        code: ADMIN_PROVIDERS_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.genericError"),
      };
  }
}

function revalidateProviderAdminAndPublicPaths(
  providerId?: string | null,
  providerSlug?: string | null,
): void {
  const staticPaths = [
    "/admin/providers",
    "/admin/dashboard",
    "/admin/users",
    ROUTES.providers,
    ROUTES.search,
    ROUTES.provider.root,
    ROUTES.provider.profile,
  ];

  for (const path of staticPaths) {
    revalidatePath(`/ar${path}`);
    revalidatePath(`/en${path}`);
  }

  if (providerId) {
    revalidatePath(`/ar/admin/providers/${providerId}`);
    revalidatePath(`/en/admin/providers/${providerId}`);
  }

  if (providerSlug) {
    revalidatePath(`/ar${ROUTES.providers}/${providerSlug}`);
    revalidatePath(`/en${ROUTES.providers}/${providerSlug}`);
  }

  revalidatePublicCatalogTags(
    PUBLIC_CACHE_TAGS.providers,
    PUBLIC_CACHE_TAGS.home,
    PUBLIC_CACHE_TAGS.services,
  );
}

/**
 * Lists providers with search, verification/publication/availability/category/city
 * filtering, summary counts, and review queue prioritization.
 * Requires `providers:read` (implied by `providers:verify` / `providers:manage`).
 */
export async function listAdminProvidersAction(
  rawFilters: AdminProviderListFilters = {},
  localeInput?: Locale,
): Promise<ActionResult<AdminProviderListResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminProviderActor(
    locale,
    ADMIN_PERMISSIONS.PROVIDERS_READ,
  );
  if (!auth.ok) return auth.result;

  const t = await getTranslations({ locale, namespace: "AdminProviders" });

  const parsedFilters = adminProviderListFilterSchema.safeParse(rawFilters);
  if (!parsedFilters.success) {
    return {
      success: false,
      error: {
        code: ADMIN_PROVIDERS_ERROR_CODES.VALIDATION_ERROR,
        message: t("feedback.validationError"),
      },
    };
  }

  const {
    search,
    verificationStatus,
    publicationStatus,
    availability,
    categoryId,
    city,
    queueOnly,
    page,
    pageSize,
  } = parsedFilters.data;
  const offset = (page - 1) * pageSize;

  if (isLaravelR08AdapterEnabled()) {
    const [catsRes, provRes] = await Promise.all([
      laravelFetch<{ categories?: Array<{ id: string; nameAr: string; nameEn: string }> }>(
        "/api/v1/public/categories",
        { method: "GET", locale },
      ),
      laravelAdminFetch<{ payload: unknown }>(
        `/api/v1/admin/providers${buildAdminQueryString({
          search: search || undefined,
          verificationStatus,
          publicationStatus,
          availability,
          categoryId: categoryId || undefined,
          city: city || undefined,
          queueOnly: queueOnly ? "true" : undefined,
          page,
          pageSize,
        })}`,
        { method: "GET", locale },
      ),
    ]);
    if (!provRes.ok) {
      return {
        success: false,
        error: { code: ADMIN_PROVIDERS_ERROR_CODES.SERVER_ERROR, message: t("feedback.loadError") },
      };
    }
    const categoryOptions: AdminProviderCategoryFilterOption[] = (
      catsRes.ok ? (catsRes.data.categories ?? []) : []
    ).map((c) => ({ id: c.id, nameAr: c.nameAr, nameEn: c.nameEn }));
    const parsed = parseAdminProviderListRpcPayload(
      provRes.data.payload,
      categoryOptions,
      page,
      pageSize,
    );
    if (!parsed) {
      return {
        success: false,
        error: { code: ADMIN_PROVIDERS_ERROR_CODES.SERVER_ERROR, message: t("feedback.loadError") },
      };
    }
    return { success: true, data: parsed };
  }

  try {
    const supabase = await createSupabaseServerClient();

    const [categoriesRes, rpcRes] = await Promise.all([
      supabase
        .from("categories")
        .select("id, name_ar, name_en")
        .order("sort_order", { ascending: true })
        .returns<Array<Pick<CategoryRow, "id" | "name_ar" | "name_en">>>(),
      supabase.rpc("admin_list_providers", {
        p_search: search || undefined,
        p_verification_status: verificationStatus,
        p_publication_status: publicationStatus,
        p_availability: availability,
        p_category_id: categoryId || undefined,
        p_city: city || undefined,
        p_queue_only: queueOnly,
        p_limit: pageSize,
        p_offset: offset,
      }),
    ]);

    const categoryOptions: AdminProviderCategoryFilterOption[] = (
      categoriesRes.data ?? []
    ).map((c) => ({
      id: c.id,
      nameAr: c.name_ar,
      nameEn: c.name_en,
    }));

    if (!rpcRes.error) {
      const parsed = parseAdminProviderListRpcPayload(
        rpcRes.data,
        categoryOptions,
        page,
        pageSize,
      );
      if (parsed) {
        return { success: true, data: parsed };
      }
    }

    if (rpcRes.error && !isMissingRpcError(rpcRes.error)) {
      return {
        success: false,
        error: {
          code: ADMIN_PROVIDERS_ERROR_CODES.SERVER_ERROR,
          message: t("feedback.loadError"),
        },
      };
    }

    // Read-only fallback when migration 040 RPC is not yet applied on connected DB
    const [providersRes, profilesRes, qualsRes] = await Promise.all([
      supabase
        .from("provider_profiles")
        .select("*")
        .order("updated_at", { ascending: false })
        .returns<ProviderProfileRow[]>(),
      supabase
        .from("profiles")
        .select("id, full_name, email, avatar_url, account_status")
        .returns<
          Array<
            Pick<
              ProfileRow,
              "id" | "full_name" | "email" | "avatar_url" | "account_status"
            >
          >
        >(),
      supabase
        .from("qualifications")
        .select("id, provider_id, verification_status")
        .returns<
          Array<
            Pick<QualificationRow, "id" | "provider_id" | "verification_status">
          >
        >(),
    ]);

    if (providersRes.error) {
      return {
        success: false,
        error: {
          code: ADMIN_PROVIDERS_ERROR_CODES.SERVER_ERROR,
          message: t("feedback.loadError"),
        },
      };
    }

    const providers = providersRes.data ?? [];
    const profileMap = new Map(
      (profilesRes.data ?? []).map((p) => [p.id, p] as const),
    );
    const categoryMap = new Map(
      categoryOptions.map((c) => [c.id, c] as const),
    );

    const qualStatsByProvider = new Map<
      string,
      { total: number; pending: number; verified: number }
    >();
    let totalPendingQuals = 0;
    for (const q of qualsRes.data ?? []) {
      const stats = qualStatsByProvider.get(q.provider_id) ?? {
        total: 0,
        pending: 0,
        verified: 0,
      };
      stats.total += 1;
      if (q.verification_status === "pending") {
        stats.pending += 1;
        totalPendingQuals += 1;
      }
      if (q.verification_status === "verified") {
        stats.verified += 1;
      }
      qualStatsByProvider.set(q.provider_id, stats);
    }

    const citiesSet = new Set<string>();
    for (const pp of providers) {
      if (pp.city?.trim()) citiesSet.add(pp.city.trim());
    }

    const summary = {
      totalProviders: providers.length,
      pendingProviders: providers.filter(
        (p) => p.verification_status === "pending",
      ).length,
      unverifiedProviders: providers.filter(
        (p) => p.verification_status === "unverified",
      ).length,
      verifiedProviders: providers.filter(
        (p) => p.verification_status === "verified",
      ).length,
      rejectedProviders: providers.filter(
        (p) => p.verification_status === "rejected",
      ).length,
      publishedProviders: providers.filter((p) => p.is_published).length,
      pendingQualifications: totalPendingQuals,
    };

    const normalizedSearch = search.toLowerCase();
    const mappedAll: AdminProviderListItem[] = providers.map((pp) => {
      const owner = profileMap.get(pp.user_id);
      const cat = pp.primary_category_id
        ? categoryMap.get(pp.primary_category_id)
        : undefined;
      const qStats = qualStatsByProvider.get(pp.id) ?? {
        total: 0,
        pending: 0,
        verified: 0,
      };

      return {
        id: pp.id,
        userId: pp.user_id,
        slug: pp.slug,
        displayName: pp.display_name,
        ownerName: owner?.full_name ?? "",
        ownerEmail: owner?.email ?? null,
        ownerAvatarUrl: owner?.avatar_url ?? null,
        ownerAccountStatus:
          owner?.account_status === "suspended" ? "suspended" : "active",
        primaryCategoryId: pp.primary_category_id,
        categoryNameAr: cat?.nameAr ?? null,
        categoryNameEn: cat?.nameEn ?? null,
        primarySpecialization: pp.primary_specialization,
        city: pp.city,
        area: pp.area,
        deliveryPreference: pp.delivery_preference,
        verificationStatus: pp.verification_status,
        verifiedAt: pp.verified_at,
        verifiedBy: pp.verified_by ?? null,
        isPublished: pp.is_published,
        isAvailable: pp.is_available,
        yearsOfExperience: pp.years_of_experience,
        createdAt: pp.created_at,
        updatedAt: pp.updated_at,
        qualificationsCount: qStats.total,
        pendingQualificationsCount: qStats.pending,
        verifiedQualificationsCount: qStats.verified,
        servicesCount: 0,
      };
    });

    const filtered = mappedAll.filter((item) => {
      if (
        verificationStatus !== "all" &&
        item.verificationStatus !== verificationStatus
      ) {
        return false;
      }
      if (publicationStatus === "published" && !item.isPublished) return false;
      if (publicationStatus === "draft" && item.isPublished) return false;
      if (availability === "available" && !item.isAvailable) return false;
      if (availability === "unavailable" && item.isAvailable) return false;
      if (categoryId && item.primaryCategoryId !== categoryId) return false;
      if (city && (item.city ?? "").trim().toLowerCase() !== city.toLowerCase()) {
        return false;
      }
      if (
        queueOnly &&
        item.verificationStatus !== "pending" &&
        item.pendingQualificationsCount === 0
      ) {
        return false;
      }
      if (normalizedSearch) {
        const haystack = [
          item.displayName,
          item.slug,
          item.primarySpecialization ?? "",
          item.ownerName,
          item.ownerEmail ?? "",
          item.city ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(normalizedSearch)) return false;
      }
      return true;
    });

    const totalCount = filtered.length;
    const paged = filtered.slice(offset, offset + pageSize);

    return {
      success: true,
      data: {
        items: paged,
        totalCount,
        summary,
        cities: Array.from(citiesSet).sort((a, b) => a.localeCompare(b)),
        categories: categoryOptions,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(totalCount / pageSize)),
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: ADMIN_PROVIDERS_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.loadError"),
      },
    };
  }
}

/**
 * Lists pending qualifications across all providers for the dedicated review queue tab.
 * Requires `providers:read`. Strictly omits private `document_storage_path`.
 */
export async function listPendingQualificationsAction(
  options?: { limit?: number; offset?: number },
  localeInput?: Locale,
): Promise<ActionResult<AdminPendingQualificationsResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminProviderActor(
    locale,
    ADMIN_PERMISSIONS.PROVIDERS_READ,
  );
  if (!auth.ok) return auth.result;

  const t = await getTranslations({ locale, namespace: "AdminProviders" });
  const limit = Math.min(Math.max(Math.floor(options?.limit ?? 30), 1), 100);
  const offset = Math.max(Math.floor(options?.offset ?? 0), 0);

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ payload: unknown }>(
      `/api/v1/admin/providers${buildAdminQueryString({
        view: "pending_qualifications",
        limit,
        offset,
      })}`,
      { method: "GET", locale },
    );
    if (!res.ok) {
      return {
        success: false,
        error: { code: ADMIN_PROVIDERS_ERROR_CODES.SERVER_ERROR, message: t("feedback.loadError") },
      };
    }
    const parsed = parseAdminPendingQualificationsRpcPayload(res.data.payload);
    if (!parsed) {
      return {
        success: false,
        error: { code: ADMIN_PROVIDERS_ERROR_CODES.SERVER_ERROR, message: t("feedback.loadError") },
      };
    }
    return { success: true, data: parsed };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc(
      "admin_list_pending_qualifications",
      {
        p_limit: limit,
        p_offset: offset,
      },
    );

    if (!error) {
      const parsed = parseAdminPendingQualificationsRpcPayload(data);
      if (parsed) {
        return { success: true, data: parsed };
      }
    }

    if (error && !isMissingRpcError(error)) {
      return {
        success: false,
        error: {
          code: ADMIN_PROVIDERS_ERROR_CODES.SERVER_ERROR,
          message: t("feedback.loadError"),
        },
      };
    }

    // Fallback when migration 040 is not yet applied
    const { data: rows, error: rowsErr } = await supabase
      .from("qualifications")
      .select(
        "id, provider_id, title, institution_name, credential_type, issue_year, document_storage_path, document_file_name, verification_status, created_at",
      )
      .eq("verification_status", "pending")
      .order("created_at", { ascending: true })
      .range(offset, offset + limit - 1)
      .returns<
        Array<
          Pick<
            QualificationRow,
            | "id"
            | "provider_id"
            | "title"
            | "institution_name"
            | "credential_type"
            | "issue_year"
            | "document_storage_path"
            | "document_file_name"
            | "verification_status"
            | "created_at"
          >
        >
      >();

    if (rowsErr) {
      return {
        success: false,
        error: {
          code: ADMIN_PROVIDERS_ERROR_CODES.SERVER_ERROR,
          message: t("feedback.loadError"),
        },
      };
    }

    const providerIds = Array.from(
      new Set((rows ?? []).map((r) => r.provider_id)),
    );
    const providerMap = new Map<
      string,
      Pick<
        ProviderProfileRow,
        "id" | "display_name" | "slug" | "verification_status"
      >
    >();
    if (providerIds.length > 0) {
      const { data: provs } = await supabase
        .from("provider_profiles")
        .select("id, display_name, slug, verification_status")
        .in("id", providerIds)
        .returns<
          Array<
            Pick<
              ProviderProfileRow,
              "id" | "display_name" | "slug" | "verification_status"
            >
          >
        >();
      for (const prov of provs ?? []) {
        providerMap.set(prov.id, prov);
      }
    }

    return {
      success: true,
      data: {
        items: (rows ?? []).map((q) => {
          const prov = providerMap.get(q.provider_id);
          return {
            id: q.id,
            providerId: q.provider_id,
            providerDisplayName: prov?.display_name ?? "",
            providerSlug: prov?.slug ?? "",
            providerVerificationStatus:
              prov?.verification_status ?? "unverified",
            title: q.title,
            institutionName: q.institution_name,
            credentialType: q.credential_type,
            issueYear: q.issue_year,
            hasSupportingDocument: Boolean(q.document_storage_path),
            documentFileName: q.document_file_name,
            verificationStatus: q.verification_status,
            createdAt: q.created_at,
          };
        }),
        totalCount: (rows ?? []).length,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: ADMIN_PROVIDERS_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.loadError"),
      },
    };
  }
}

/**
 * Fetches full administrative inspection details for `/admin/providers/[id]`
 * including owner identity, qualifications (without raw storage paths), and
 * bounded administrative audit trail. Requires `providers:read`.
 */
export async function getAdminProviderDetailAction(
  providerId: string,
  localeInput?: Locale,
): Promise<ActionResult<AdminProviderDetail>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminProviderActor(
    locale,
    ADMIN_PERMISSIONS.PROVIDERS_READ,
  );
  if (!auth.ok) return auth.result;

  const t = await getTranslations({ locale, namespace: "AdminProviders" });

  const parsedId = adminProviderUuidSchema.safeParse(providerId);
  if (!parsedId.success) {
    return {
      success: false,
      error: {
        code: ADMIN_PROVIDERS_ERROR_CODES.NOT_FOUND,
        message: t("feedback.notFound"),
      },
    };
  }

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ detail: unknown; readiness: unknown }>(
      `/api/v1/admin/providers/${encodeURIComponent(parsedId.data)}`,
      { method: "GET", locale },
    );
    if (!res.ok) {
      return {
        success: false,
        error: {
          code:
            res.status === 404
              ? ADMIN_PROVIDERS_ERROR_CODES.NOT_FOUND
              : ADMIN_PROVIDERS_ERROR_CODES.SERVER_ERROR,
          message: res.status === 404 ? t("feedback.notFound") : t("feedback.loadError"),
        },
      };
    }
    const parsed = parseAdminProviderDetailRpcPayload(res.data.detail);
    if (!parsed) {
      return {
        success: false,
        error: { code: ADMIN_PROVIDERS_ERROR_CODES.SERVER_ERROR, message: t("feedback.loadError") },
      };
    }
    const readiness =
      parsed.readiness ?? parseProviderReadinessRpcPayload(res.data.readiness);
    return { success: true, data: { ...parsed, readiness } };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_get_provider_detail", {
      p_provider_id: parsedId.data,
    });

    if (!error) {
      if (!data) {
        return {
          success: false,
          error: {
            code: ADMIN_PROVIDERS_ERROR_CODES.NOT_FOUND,
            message: t("feedback.notFound"),
          },
        };
      }

      const parsed = parseAdminProviderDetailRpcPayload(data);
      if (parsed) {
        const readiness =
          parsed.readiness ??
          (await getAuthoritativeProviderReadinessForAdmin(
            parsed.id,
            supabase,
          ));
        return { success: true, data: { ...parsed, readiness } };
      }
    }

    if (error && !isMissingRpcError(error)) {
      return {
        success: false,
        error: {
          code: ADMIN_PROVIDERS_ERROR_CODES.SERVER_ERROR,
          message: t("feedback.loadError"),
        },
      };
    }

    // Read-only fallback when migration 040 is not yet deployed
    const { data: pp, error: ppErr } = await supabase
      .from("provider_profiles")
      .select("*")
      .eq("id", parsedId.data)
      .maybeSingle<ProviderProfileRow>();

    if (ppErr || !pp) {
      return {
        success: false,
        error: {
          code: ADMIN_PROVIDERS_ERROR_CODES.NOT_FOUND,
          message: t("feedback.notFound"),
        },
      };
    }

    const [
      ownerRes,
      catRes,
      qualsRes,
      servicesCountRes,
      publishedSvcRes,
      portfolioRes,
      reviewsRes,
    ] = await Promise.all([
      supabase
        .from("profiles")
        .select(
          "id, full_name, email, phone, avatar_url, account_status, preferred_locale",
        )
        .eq("id", pp.user_id)
        .maybeSingle<
          Pick<
            ProfileRow,
            | "id"
            | "full_name"
            | "email"
            | "phone"
            | "avatar_url"
            | "account_status"
            | "preferred_locale"
          >
        >(),
      pp.primary_category_id
        ? supabase
            .from("categories")
            .select("slug, name_ar, name_en")
            .eq("id", pp.primary_category_id)
            .maybeSingle<Pick<CategoryRow, "slug" | "name_ar" | "name_en">>()
        : Promise.resolve({ data: null }),
      supabase
        .from("qualifications")
        .select("*")
        .eq("provider_id", pp.id)
        .order("created_at", { ascending: false })
        .returns<QualificationRow[]>(),
      supabase
        .from("services")
        .select("id", { count: "exact", head: true })
        .eq("provider_id", pp.id),
      supabase
        .from("services")
        .select("id", { count: "exact", head: true })
        .eq("provider_id", pp.id)
        .eq("status", "published")
        .eq("is_active", true),
      supabase
        .from("portfolio_items")
        .select("id", { count: "exact", head: true })
        .eq("provider_id", pp.id),
      supabase
        .from("reviews")
        .select("id", { count: "exact", head: true })
        .eq("provider_id", pp.id),
    ]);

    const owner = ownerRes.data;

    const readiness = await getAuthoritativeProviderReadinessForAdmin(
      pp.id,
      supabase,
    );

    return {
      success: true,
      data: {
        id: pp.id,
        userId: pp.user_id,
        slug: pp.slug,
        displayName: pp.display_name,
        headlineAr: pp.headline_ar,
        headlineEn: pp.headline_en,
        bioAr: pp.bio_ar,
        bioEn: pp.bio_en,
        primaryCategoryId: pp.primary_category_id,
        categorySlug: catRes.data?.slug ?? null,
        categoryNameAr: catRes.data?.name_ar ?? null,
        categoryNameEn: catRes.data?.name_en ?? null,
        primarySpecialization: pp.primary_specialization,
        skills: Array.isArray(pp.skills) ? pp.skills : [],
        yearsOfExperience: pp.years_of_experience,
        experienceSummary: pp.experience_summary,
        city: pp.city,
        area: pp.area,
        deliveryPreference: pp.delivery_preference,
        verificationStatus: pp.verification_status,
        verifiedAt: pp.verified_at,
        verifiedBy: pp.verified_by ?? null,
        verifiedByName: null,
        verifiedByEmail: null,
        verificationNotes: pp.verification_notes ?? null,
        rejectionReason: pp.rejection_reason ?? null,
        isAvailable: pp.is_available,
        isPublished: pp.is_published,
        createdAt: pp.created_at,
        updatedAt: pp.updated_at,
        owner: {
          id: owner?.id ?? pp.user_id,
          fullName: owner?.full_name ?? pp.display_name,
          email: owner?.email ?? null,
          phone: owner?.phone ?? null,
          avatarUrl: owner?.avatar_url ?? null,
          accountStatus:
            owner?.account_status === "suspended" ? "suspended" : "active",
          preferredLocale: owner?.preferred_locale === "en" ? "en" : "ar",
        },
        counts: {
          servicesCount: servicesCountRes.count ?? 0,
          publishedServicesCount: publishedSvcRes.count ?? 0,
          portfolioCount: portfolioRes.count ?? 0,
          reviewsCount: reviewsRes.count ?? 0,
        },
        qualifications: (qualsRes.data ?? []).map((q) => ({
          id: q.id,
          providerId: q.provider_id,
          title: q.title,
          institutionName: q.institution_name,
          credentialType: q.credential_type,
          issueYear: q.issue_year,
          hasSupportingDocument: Boolean(q.document_storage_path),
          documentFileName: q.document_file_name,
          verificationStatus: q.verification_status,
          verifiedAt: q.verified_at,
          verifiedBy: q.verified_by,
          verifiedByName: null,
          rejectionReason: q.rejection_reason ?? null,
          createdAt: q.created_at,
          updatedAt: q.updated_at,
        })),
        auditLogs: [],
        readiness,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: ADMIN_PROVIDERS_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.loadError"),
      },
    };
  }
}

/**
 * Atomically approves, rejects, or revokes a provider's verification status
 * via `public.admin_review_provider_verification` (single transaction: DB update +
 * `admin_activity_logs` entry + localized `verification_updated` notification).
 * Strictly requires `providers:verify`.
 */
export async function reviewProviderVerificationAction(
  rawInput: ReviewProviderVerificationInput,
  localeInput?: Locale,
): Promise<ActionResult<ReviewProviderVerificationResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminProviderActor(
    locale,
    ADMIN_PERMISSIONS.PROVIDERS_VERIFY,
  );
  if (!auth.ok) return auth.result;

  const [t, validationMessages] = await Promise.all([
    getTranslations({ locale, namespace: "AdminProviders" }),
    getValidationMessages(locale),
  ]);

  const parsed =
    createReviewProviderVerificationSchema(validationMessages).safeParse(
      rawInput,
    );

  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: ADMIN_PROVIDERS_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? t("feedback.validationError"),
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  const { providerId, decision, rejectionReason, verificationNotes } =
    parsed.data;

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ result: Record<string, unknown> }>(
      `/api/v1/admin/providers/${encodeURIComponent(providerId)}/verification`,
      {
        method: "POST",
        body: { decision, rejectionReason: rejectionReason ?? null, verificationNotes: verificationNotes ?? null },
        locale,
      },
    );
    if (!res.ok) {
      return { success: false, error: mapRpcErrorToLocalized({ code: res.error.code, message: res.error.code }, t) };
    }
    const payload = res.data.result ?? {};
    const slug = typeof payload.slug === "string" ? payload.slug : null;
    revalidateProviderAdminAndPublicPaths(providerId, slug);
    return {
      success: true,
      data: {
        providerId: String(payload.provider_id ?? providerId),
        slug: slug ?? "",
        previousStatus: String(payload.previous_status ?? "unverified") as ReviewProviderVerificationResult["previousStatus"],
        verificationStatus: String(payload.verification_status ?? "unverified") as ReviewProviderVerificationResult["verificationStatus"],
        verifiedAt: typeof payload.verified_at === "string" ? payload.verified_at : null,
        verifiedBy: String(payload.verified_by ?? auth.adminUserId),
        verificationNotes: typeof payload.verification_notes === "string" ? payload.verification_notes : null,
        rejectionReason: typeof payload.rejection_reason === "string" ? payload.rejection_reason : null,
        notificationId: typeof payload.notification_id === "string" ? payload.notification_id : null,
        notificationLocale: payload.notification_locale === "en" ? "en" : "ar",
        auditLogId: typeof payload.audit_log_id === "string" ? payload.audit_log_id : null,
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc(
      "admin_review_provider_verification",
      {
        p_provider_id: providerId,
        p_decision: decision,
        p_rejection_reason: rejectionReason ?? undefined,
        p_verification_notes: verificationNotes ?? undefined,
      },
    );

    if (error) {
      return {
        success: false,
        error: mapRpcErrorToLocalized(error, t),
      };
    }

    const payload = asRpcObject(data);
    if (!payload) {
      return {
        success: false,
        error: {
          code: ADMIN_PROVIDERS_ERROR_CODES.SERVER_ERROR,
          message: t("feedback.genericError"),
        },
      };
    }

    const slug = typeof payload.slug === "string" ? payload.slug : null;
    revalidateProviderAdminAndPublicPaths(providerId, slug);

    return {
      success: true,
      data: {
        providerId: String(payload.provider_id ?? providerId),
        slug: slug ?? "",
        previousStatus: String(
          payload.previous_status ?? "unverified",
        ) as ReviewProviderVerificationResult["previousStatus"],
        verificationStatus: String(
          payload.verification_status ?? "unverified",
        ) as ReviewProviderVerificationResult["verificationStatus"],
        verifiedAt:
          typeof payload.verified_at === "string" ? payload.verified_at : null,
        verifiedBy: String(payload.verified_by ?? auth.adminUserId),
        verificationNotes:
          typeof payload.verification_notes === "string"
            ? payload.verification_notes
            : null,
        rejectionReason:
          typeof payload.rejection_reason === "string"
            ? payload.rejection_reason
            : null,
        notificationId:
          typeof payload.notification_id === "string"
            ? payload.notification_id
            : null,
        notificationLocale:
          payload.notification_locale === "en" ? "en" : "ar",
        auditLogId:
          typeof payload.audit_log_id === "string"
            ? payload.audit_log_id
            : null,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: ADMIN_PROVIDERS_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.genericError"),
      },
    };
  }
}

/**
 * Atomically approves or rejects a qualification via `public.admin_review_qualification`
 * (single transaction: DB update + audit log + localized `verification_updated` notification).
 * Strictly requires `providers:verify`.
 */
export async function reviewQualificationAction(
  rawInput: ReviewQualificationInput,
  localeInput?: Locale,
): Promise<ActionResult<ReviewQualificationResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminProviderActor(
    locale,
    ADMIN_PERMISSIONS.PROVIDERS_VERIFY,
  );
  if (!auth.ok) return auth.result;

  const [t, validationMessages] = await Promise.all([
    getTranslations({ locale, namespace: "AdminProviders" }),
    getValidationMessages(locale),
  ]);

  const parsed =
    createReviewQualificationSchema(validationMessages).safeParse(rawInput);

  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: ADMIN_PROVIDERS_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? t("feedback.validationError"),
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  const { qualificationId, decision, rejectionReason } = parsed.data;

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ result: Record<string, unknown> }>(
      `/api/v1/admin/qualifications/${encodeURIComponent(qualificationId)}/review`,
      {
        method: "POST",
        body: { decision, rejectionReason: rejectionReason ?? null },
        locale,
      },
    );
    if (!res.ok) {
      return { success: false, error: mapRpcErrorToLocalized({ code: res.error.code, message: res.error.code }, t) };
    }
    const payload = res.data.result ?? {};
    const provId = typeof payload.provider_id === "string" ? payload.provider_id : null;
    const provSlug = typeof payload.provider_slug === "string" ? payload.provider_slug : null;
    revalidateProviderAdminAndPublicPaths(provId, provSlug);
    return {
      success: true,
      data: {
        qualificationId: String(payload.qualification_id ?? qualificationId),
        providerId: provId ?? "",
        providerSlug: provSlug ?? "",
        previousStatus: String(payload.previous_status ?? "pending") as ReviewQualificationResult["previousStatus"],
        verificationStatus: String(payload.verification_status ?? "pending") as ReviewQualificationResult["verificationStatus"],
        verifiedAt: typeof payload.verified_at === "string" ? payload.verified_at : null,
        verifiedBy: String(payload.verified_by ?? auth.adminUserId),
        rejectionReason: typeof payload.rejection_reason === "string" ? payload.rejection_reason : null,
        notificationId: typeof payload.notification_id === "string" ? payload.notification_id : null,
        notificationLocale: payload.notification_locale === "en" ? "en" : "ar",
        auditLogId: typeof payload.audit_log_id === "string" ? payload.audit_log_id : null,
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("admin_review_qualification", {
      p_qualification_id: qualificationId,
      p_decision: decision,
      p_rejection_reason: rejectionReason ?? undefined,
    });

    if (error) {
      return {
        success: false,
        error: mapRpcErrorToLocalized(error, t),
      };
    }

    const payload = asRpcObject(data);
    if (!payload) {
      return {
        success: false,
        error: {
          code: ADMIN_PROVIDERS_ERROR_CODES.SERVER_ERROR,
          message: t("feedback.genericError"),
        },
      };
    }

    const providerId =
      typeof payload.provider_id === "string" ? payload.provider_id : null;
    const providerSlug =
      typeof payload.provider_slug === "string" ? payload.provider_slug : null;
    revalidateProviderAdminAndPublicPaths(providerId, providerSlug);

    return {
      success: true,
      data: {
        qualificationId: String(payload.qualification_id ?? qualificationId),
        providerId: providerId ?? "",
        providerSlug: providerSlug ?? "",
        previousStatus: String(
          payload.previous_status ?? "pending",
        ) as ReviewQualificationResult["previousStatus"],
        verificationStatus: String(
          payload.verification_status ?? "pending",
        ) as ReviewQualificationResult["verificationStatus"],
        verifiedAt:
          typeof payload.verified_at === "string" ? payload.verified_at : null,
        verifiedBy: String(payload.verified_by ?? auth.adminUserId),
        rejectionReason:
          typeof payload.rejection_reason === "string"
            ? payload.rejection_reason
            : null,
        notificationId:
          typeof payload.notification_id === "string"
            ? payload.notification_id
            : null,
        notificationLocale:
          payload.notification_locale === "en" ? "en" : "ar",
        auditLogId:
          typeof payload.audit_log_id === "string"
            ? payload.audit_log_id
            : null,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: ADMIN_PROVIDERS_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.genericError"),
      },
    };
  }
}

/**
 * Atomically hides (unpublishes) a violating provider profile or restores publication
 * via `public.admin_set_provider_publication_status`.
 * Requires dedicated `providers:manage` permission separate from `providers:verify`.
 */
export async function setAdminProviderPublicationStatusAction(
  rawInput: SetProviderPublicationStatusInput,
  localeInput?: Locale,
): Promise<ActionResult<SetProviderPublicationStatusResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminProviderActor(
    locale,
    ADMIN_PERMISSIONS.PROVIDERS_MANAGE,
  );
  if (!auth.ok) return auth.result;

  const [t, validationMessages] = await Promise.all([
    getTranslations({ locale, namespace: "AdminProviders" }),
    getValidationMessages(locale),
  ]);

  const parsed =
    createSetProviderPublicationSchema(validationMessages).safeParse(rawInput);

  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: ADMIN_PROVIDERS_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? t("feedback.validationError"),
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  const { providerId, isPublished, reason } = parsed.data;

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ result: Record<string, unknown> }>(
      `/api/v1/admin/providers/${encodeURIComponent(providerId)}/publication`,
      { method: "PATCH", body: { isPublished, reason: reason ?? null }, locale },
    );
    if (!res.ok) {
      const mapped = mapRpcErrorToLocalized({ code: res.error.code, message: res.error.code }, t);
      return {
        success: false,
        error: mapped.code === "FORBIDDEN" ? { code: mapped.code, message: t("feedback.managePermissionDenied") } : mapped,
      };
    }
    const payload = res.data.result ?? {};
    const slug = typeof payload.slug === "string" ? payload.slug : null;
    revalidateProviderAdminAndPublicPaths(providerId, slug);
    return {
      success: true,
      data: {
        providerId: String(payload.provider_id ?? providerId),
        slug: slug ?? "",
        isPublished: Boolean(payload.is_published),
        reason: typeof payload.reason === "string" ? payload.reason : null,
        notificationId: typeof payload.notification_id === "string" ? payload.notification_id : null,
        auditLogId: typeof payload.audit_log_id === "string" ? payload.audit_log_id : null,
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc(
      "admin_set_provider_publication_status",
      {
        p_provider_id: providerId,
        p_is_published: isPublished,
        p_reason: reason ?? undefined,
      },
    );

    if (error) {
      const mapped = mapRpcErrorToLocalized(error, t);
      if (mapped.code === "FORBIDDEN") {
        return {
          success: false,
          error: {
            code: mapped.code,
            message: t("feedback.managePermissionDenied"),
          },
        };
      }
      return { success: false, error: mapped };
    }

    const payload = asRpcObject(data);
    if (!payload) {
      return {
        success: false,
        error: {
          code: ADMIN_PROVIDERS_ERROR_CODES.SERVER_ERROR,
          message: t("feedback.genericError"),
        },
      };
    }

    const slug = typeof payload.slug === "string" ? payload.slug : null;
    revalidateProviderAdminAndPublicPaths(providerId, slug);

    return {
      success: true,
      data: {
        providerId: String(payload.provider_id ?? providerId),
        slug: slug ?? "",
        isPublished: Boolean(payload.is_published),
        reason: typeof payload.reason === "string" ? payload.reason : null,
        notificationId:
          typeof payload.notification_id === "string"
            ? payload.notification_id
            : null,
        auditLogId:
          typeof payload.audit_log_id === "string"
            ? payload.audit_log_id
            : null,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: ADMIN_PROVIDERS_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.genericError"),
      },
    };
  }
}

/**
 * Generates an ephemeral, server-signed (5-minute TTL) preview URL for a
 * qualification's private supporting document by enforcing `providers:read`
 * and delegating to the hardened `getQualificationDocumentSignedUrlAction`.
 * Never persists the URL and never exposes raw `document_storage_path` or keys.
 */
export async function previewAdminQualificationDocumentAction(
  qualificationId: string,
  localeInput?: Locale,
): Promise<ActionResult<AdminQualificationDocumentPreview>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminProviderActor(
    locale,
    ADMIN_PERMISSIONS.PROVIDERS_READ,
  );
  if (!auth.ok) return auth.result;

  const t = await getTranslations({ locale, namespace: "AdminProviders" });

  const parsedId = adminProviderUuidSchema.safeParse(qualificationId);
  if (!parsedId.success) {
    return {
      success: false,
      error: {
        code: ADMIN_PROVIDERS_ERROR_CODES.NOT_FOUND,
        message: t("feedback.documentUnavailable"),
      },
    };
  }

  return getQualificationDocumentSignedUrlAction(parsedId.data, locale);
}

/**
 * Atomically applies or lifts an administrative service-creation / publication
 * restriction on a provider via `public.admin_set_provider_service_restriction`.
 *
 * Security & Governance:
 * - Strictly requires `providers:manage` permission.
 * - Requires an explicit administrative reason (>= 10 chars) for both applying
 *   and lifting restrictions, logged immutably in `admin_activity_logs` +
 *   notifying the provider.
 * - NEVER bypasses mandatory identity verification or security checks.
 */
export async function setAdminProviderServiceRestrictionAction(
  rawInput: SetProviderServiceRestrictionInput,
  localeInput?: Locale,
): Promise<ActionResult<SetProviderServiceRestrictionResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminProviderActor(
    locale,
    ADMIN_PERMISSIONS.PROVIDERS_MANAGE,
  );
  if (!auth.ok) return auth.result;

  const [t, validationMessages] = await Promise.all([
    getTranslations({ locale, namespace: "AdminProviders" }),
    getValidationMessages(locale),
  ]);

  const parsed = createSetProviderServiceRestrictionSchema({
    ...validationMessages,
    unpublishReasonRequired: t("readiness.restrictionReasonRequired"),
  }).safeParse(rawInput);

  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: ADMIN_PROVIDERS_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? t("feedback.validationError"),
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  const { providerId, restrictCreation, restrictPublication, reason } =
    parsed.data;

  if (isLaravelR08AdapterEnabled()) {
    const res = await laravelAdminFetch<{ result: Record<string, unknown> }>(
      `/api/v1/admin/providers/${encodeURIComponent(providerId)}/restrictions`,
      {
        method: "PATCH",
        body: { restrictCreation, restrictPublication, reason },
        locale,
      },
    );
    if (!res.ok) {
      const mapped = mapRpcErrorToLocalized({ code: res.error.code, message: res.error.code }, t);
      return {
        success: false,
        error: mapped.code === "FORBIDDEN" ? { code: mapped.code, message: t("feedback.managePermissionDenied") } : mapped,
      };
    }
    const payload = res.data.result ?? {};
    const slug = typeof payload.slug === "string" ? payload.slug : null;
    revalidateProviderAdminAndPublicPaths(providerId, slug);
    return {
      success: true,
      data: {
        providerId: String(payload.provider_id ?? providerId),
        slug: slug ?? "",
        serviceCreationRestricted: Boolean(payload.service_creation_restricted),
        servicePublicationRestricted: Boolean(payload.service_publication_restricted),
        reason: typeof payload.service_restriction_reason === "string" ? payload.service_restriction_reason : null,
        notificationId: typeof payload.notification_id === "string" ? payload.notification_id : null,
        auditLogId: typeof payload.audit_log_id === "string" ? payload.audit_log_id : null,
        readiness: parseProviderReadinessRpcPayload(payload.readiness),
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc(
      "admin_set_provider_service_restriction",
      {
        p_provider_id: providerId,
        p_restrict_creation: restrictCreation,
        p_restrict_publication: restrictPublication,
        p_reason: reason,
      },
    );

    if (error) {
      const mapped = mapRpcErrorToLocalized(error, t);
      if (mapped.code === "FORBIDDEN") {
        return {
          success: false,
          error: {
            code: mapped.code,
            message: t("feedback.managePermissionDenied"),
          },
        };
      }
      return { success: false, error: mapped };
    }

    const payload = asRpcObject(data);
    if (!payload) {
      return {
        success: false,
        error: {
          code: ADMIN_PROVIDERS_ERROR_CODES.SERVER_ERROR,
          message: t("feedback.genericError"),
        },
      };
    }

    const slug = typeof payload.slug === "string" ? payload.slug : null;
    revalidateProviderAdminAndPublicPaths(providerId, slug);

    return {
      success: true,
      data: {
        providerId: String(payload.provider_id ?? providerId),
        slug: slug ?? "",
        serviceCreationRestricted: Boolean(payload.service_creation_restricted),
        servicePublicationRestricted: Boolean(
          payload.service_publication_restricted,
        ),
        reason:
          typeof payload.service_restriction_reason === "string"
            ? payload.service_restriction_reason
            : null,
        notificationId:
          typeof payload.notification_id === "string"
            ? payload.notification_id
            : null,
        auditLogId:
          typeof payload.audit_log_id === "string"
            ? payload.audit_log_id
            : null,
        readiness: parseProviderReadinessRpcPayload(payload.readiness),
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: ADMIN_PROVIDERS_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.genericError"),
      },
    };
  }
}
