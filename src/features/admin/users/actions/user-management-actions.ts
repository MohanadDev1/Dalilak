"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import { getCurrentAuthUser } from "@/features/authentication/queries";
import { checkUserIsAdmin } from "@/features/admin/lib/admin-permissions";
import {
  PUBLIC_CACHE_TAGS,
  revalidatePublicCatalogTags,
} from "@/lib/cache/public-cache";
import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import { isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import {
  createSupabaseAdminClient,
  isSupabaseAdminConfigured,
} from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type {
  ActionResult,
  AdminAuditActionType,
  AdminAuditLogEntry,
  AdminAuditLogRow,
  AdminManagedProviderDetail,
  AdminManagedUserDetail,
  AdminManagedUserListItem,
  AdminUserListFilters,
  AdminUserListResult,
  Locale,
  PlatformRole,
  ProfileRow,
  ProviderProfileRow,
  UpdateUserStatusInput,
  UpdateUserStatusResult,
  UserAccountStatus,
} from "@/types";
import {
  ADMIN_USERS_DEFAULT_PAGE_SIZE,
  adminUserListFilterSchema,
  createUpdateUserStatusSchema,
  USER_MANAGEMENT_ERROR_CODES,
  uuidParamSchema,
} from "../lib/user-management-validation";

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

function isMissingRpcError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    Boolean(error.message?.includes("Could not find the function"))
  );
}

interface RpcClient {
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { code?: string; message?: string } | null }>;
}

async function authorizeAdminActor(locale: Locale): Promise<
  | { ok: true; adminUserId: string }
  | {
      ok: false;
      result: { success: false; error: { code: string; message: string } };
    }
> {
  const tAdminUsers = await getTranslations({
    locale,
    namespace: "AdminUsers",
  });

  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      result: {
        success: false,
        error: {
          code: USER_MANAGEMENT_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
          message: tAdminUsers("feedback.supabaseNotConfigured"),
        },
      },
    };
  }

  const user = await getCurrentAuthUser();
  if (!user) {
    return {
      ok: false,
      result: {
        success: false,
        error: {
          code: USER_MANAGEMENT_ERROR_CODES.UNAUTHORIZED,
          message: tAdminUsers("feedback.unauthorizedError"),
        },
      },
    };
  }

  // `checkUserIsAdmin` enforces Fail-Closed active profile verification and
  // reuses per-request memoization (`React.cache`) when invoked during SSR.
  const isAdmin = await checkUserIsAdmin(user.id);
  if (!isAdmin) {
    return {
      ok: false,
      result: {
        success: false,
        error: {
          code: USER_MANAGEMENT_ERROR_CODES.FORBIDDEN,
          message: tAdminUsers("feedback.forbiddenError"),
        },
      },
    };
  }

  return { ok: true, adminUserId: user.id };
}

function normalizeStatus(
  rawStatus: unknown,
  fallbackIsActive: unknown,
): UserAccountStatus {
  if (rawStatus === "suspended") return "suspended";
  if (rawStatus === "active") return "active";
  return fallbackIsActive === false ? "suspended" : "active";
}

function mapRawListItem(raw: Record<string, unknown>): AdminManagedUserListItem {
  const isActive = raw.is_active !== false;
  const accountStatus = normalizeStatus(raw.account_status, isActive);
  const rawProvider =
    raw.provider_summary && typeof raw.provider_summary === "object"
      ? (raw.provider_summary as Record<string, unknown>)
      : null;

  return {
    id: String(raw.id),
    fullName: String(raw.full_name ?? ""),
    email: raw.email ? String(raw.email) : null,
    contactEmail: raw.contact_email ? String(raw.contact_email) : null,
    phone: raw.phone ? String(raw.phone) : null,
    avatarUrl: raw.avatar_url ? String(raw.avatar_url) : null,
    role: (raw.role as PlatformRole) ?? "user",
    accountStatus,
    isActive,
    city: raw.city ? String(raw.city) : null,
    area: raw.area ? String(raw.area) : null,
    preferredLocale: raw.preferred_locale === "en" ? "en" : "ar",
    createdAt: String(raw.created_at ?? ""),
    updatedAt: String(raw.updated_at ?? raw.created_at ?? ""),
    suspendedAt: raw.suspended_at ? String(raw.suspended_at) : null,
    suspensionReason: raw.suspension_reason
      ? String(raw.suspension_reason)
      : null,
    hasProviderProfile: Boolean(raw.has_provider_profile ?? rawProvider),
    providerSummary: rawProvider
      ? {
          id: String(rawProvider.id),
          slug: String(rawProvider.slug ?? ""),
          displayName: String(rawProvider.display_name ?? ""),
          verificationStatus:
            (rawProvider.verification_status as AdminManagedUserListItem["providerSummary"] extends infer T
              ? T extends { verificationStatus: infer V }
                ? V
                : never
              : never) ?? "unverified",
          isPublished: Boolean(rawProvider.is_published),
        }
      : null,
  };
}

function mapRawAuditLog(raw: Record<string, unknown>): AdminAuditLogEntry {
  return {
    id: String(raw.id),
    adminId: String(raw.admin_id),
    adminName: raw.admin_name ? String(raw.admin_name) : null,
    adminEmail: raw.admin_email ? String(raw.admin_email) : null,
    targetUserId: String(raw.target_user_id),
    actionType:
      raw.action_type === "reactivate_user"
        ? "reactivate_user"
        : ("suspend_user" as AdminAuditActionType),
    previousStatus: raw.previous_status
      ? normalizeStatus(raw.previous_status, raw.previous_status === "active")
      : null,
    newStatus: normalizeStatus(raw.new_status, raw.new_status === "active"),
    reason: raw.reason ? String(raw.reason) : null,
    createdAt: String(raw.created_at ?? ""),
  };
}

function revalidateAdminUserRoutes(targetUserId?: string, providerSlug?: string): void {
  revalidatePath("/ar/admin/users");
  revalidatePath("/en/admin/users");
  revalidatePath("/ar/admin/dashboard");
  revalidatePath("/en/admin/dashboard");
  revalidatePath(`/ar${ROUTES.providers}`);
  revalidatePath(`/en${ROUTES.providers}`);
  revalidatePath(`/ar${ROUTES.services}`);
  revalidatePath(`/en${ROUTES.services}`);

  if (targetUserId) {
    revalidatePath(`/ar/admin/users/${targetUserId}`);
    revalidatePath(`/en/admin/users/${targetUserId}`);
  }
  if (providerSlug) {
    revalidatePath(`/ar${ROUTES.providers}/${providerSlug}`);
    revalidatePath(`/en${ROUTES.providers}/${providerSlug}`);
  }
  revalidatePublicCatalogTags(
    PUBLIC_CACHE_TAGS.providers,
    PUBLIC_CACHE_TAGS.services,
    PUBLIC_CACHE_TAGS.home,
  );
}

/**
 * Lists user accounts and attached provider summaries for authorized administrators.
 * Supports server-validated search (by name/email/provider name), status filtering, role filtering, and pagination.
 */
export async function listAdminUsersAction(
  rawFilters: AdminUserListFilters = {},
  localeInput?: Locale,
): Promise<ActionResult<AdminUserListResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminActor(locale);
  if (!auth.ok) {
    return auth.result;
  }

  const tAdminUsers = await getTranslations({
    locale,
    namespace: "AdminUsers",
  });

  const parsedFilters = adminUserListFilterSchema.safeParse(rawFilters);
  if (!parsedFilters.success) {
    return {
      success: false,
      error: {
        code: USER_MANAGEMENT_ERROR_CODES.VALIDATION_ERROR,
        message: tAdminUsers("feedback.validationError"),
      },
    };
  }

  const { search, status, role, page, pageSize } = parsedFilters.data;
  const offset = (page - 1) * pageSize;

  try {
    const supabase = await createSupabaseServerClient();
    const rpcClient = supabase as unknown as RpcClient;

    const { data: rpcData, error: rpcError } = await rpcClient.rpc(
      "admin_list_users",
      {
        p_search: search || null,
        p_status: status,
        p_role: role,
        p_limit: pageSize,
        p_offset: offset,
      },
    );

    if (!rpcError && rpcData && typeof rpcData === "object") {
      const payload = rpcData as Record<string, unknown>;
      const rawItems = Array.isArray(payload.items)
        ? (payload.items as Record<string, unknown>[])
        : [];
      const totalCount = Number(payload.total_count ?? 0);
      const activeCount = Number(payload.active_count ?? 0);
      const suspendedCount = Number(payload.suspended_count ?? 0);
      const providersCount = Number(payload.providers_count ?? 0);

      return {
        success: true,
        data: {
          items: rawItems.map(mapRawListItem),
          totalCount,
          activeCount,
          suspendedCount,
          providersCount,
          page,
          pageSize,
          totalPages: Math.max(1, Math.ceil(totalCount / pageSize)),
        },
      };
    }

    if (rpcError && !isMissingRpcError(rpcError)) {
      return {
        success: false,
        error: {
          code: USER_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
          message: tAdminUsers("feedback.loadError"),
        },
      };
    }

    // Fallback when migration 025 RPC is not yet applied on the connected Postgres DB
    const [profilesRes, providersRes] = await Promise.all([
      supabase
        .from("profiles")
        .select("*")
        .order("created_at", { ascending: false }),
      supabase
        .from("provider_profiles")
        .select("id, user_id, slug, display_name, verification_status, is_published"),
    ]);

    if (profilesRes.error) {
      return {
        success: false,
        error: {
          code: USER_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
          message: tAdminUsers("feedback.loadError"),
        },
      };
    }

    const profiles = (profilesRes.data ?? []) as ProfileRow[];
    const providers = (providersRes.data ?? []) as Pick<
      ProviderProfileRow,
      "id" | "user_id" | "slug" | "display_name" | "verification_status" | "is_published"
    >[];

    const providerByUserId = new Map<
      string,
      Pick<
        ProviderProfileRow,
        "id" | "user_id" | "slug" | "display_name" | "verification_status" | "is_published"
      >
    >();
    for (const pp of providers) {
      providerByUserId.set(pp.user_id, pp);
    }

    const activeCount = profiles.filter((p) => p.is_active).length;
    const suspendedCount = profiles.filter((p) => !p.is_active).length;
    const providersCount = providers.length;

    const normalizedSearch = search.trim().toLowerCase();
    const filtered = profiles.filter((p) => {
      const derivedStatus: UserAccountStatus = p.is_active
        ? "active"
        : "suspended";
      if (status !== "all" && derivedStatus !== status) return false;
      if (role !== "all" && p.role !== role) return false;

      if (normalizedSearch.length > 0) {
        const provider = providerByUserId.get(p.id);
        const haystack = [
          p.full_name,
          p.email ?? "",
          p.contact_email ?? "",
          provider?.display_name ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(normalizedSearch)) return false;
      }
      return true;
    });

    const totalCount = filtered.length;
    const paged = filtered.slice(offset, offset + pageSize).map((p) => {
      const pp = providerByUserId.get(p.id);
      return {
        id: p.id,
        fullName: p.full_name,
        email: p.email ?? p.contact_email ?? null,
        contactEmail: p.contact_email ?? null,
        phone: p.phone ?? null,
        avatarUrl: p.avatar_url ?? null,
        role: p.role,
        accountStatus: (p.is_active ? "active" : "suspended") as UserAccountStatus,
        isActive: p.is_active,
        city: p.city ?? null,
        area: p.area ?? null,
        preferredLocale: p.preferred_locale,
        createdAt: p.created_at,
        updatedAt: p.updated_at,
        suspendedAt: p.suspended_at ?? null,
        suspensionReason: p.suspension_reason ?? null,
        hasProviderProfile: Boolean(pp),
        providerSummary: pp
          ? {
              id: pp.id,
              slug: pp.slug,
              displayName: pp.display_name,
              verificationStatus: pp.verification_status,
              isPublished: pp.is_published,
            }
          : null,
      } satisfies AdminManagedUserListItem;
    });

    return {
      success: true,
      data: {
        items: paged,
        totalCount,
        activeCount,
        suspendedCount,
        providersCount,
        page,
        pageSize: pageSize || ADMIN_USERS_DEFAULT_PAGE_SIZE,
        totalPages: Math.max(1, Math.ceil(totalCount / pageSize)),
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: USER_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
        message: tAdminUsers("feedback.loadError"),
      },
    };
  }
}

/**
 * Fetches comprehensive safe user profile, provider profile, activity counts,
 * and administrative audit history for `/admin/users/[id]`.
 */
export async function getAdminUserDetailAction(
  targetUserId: string,
  localeInput?: Locale,
): Promise<ActionResult<AdminManagedUserDetail>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminActor(locale);
  if (!auth.ok) {
    return auth.result;
  }

  const tAdminUsers = await getTranslations({
    locale,
    namespace: "AdminUsers",
  });

  const parsedId = uuidParamSchema.safeParse(targetUserId);
  if (!parsedId.success) {
    return {
      success: false,
      error: {
        code: USER_MANAGEMENT_ERROR_CODES.NOT_FOUND,
        message: tAdminUsers("feedback.userNotFound"),
      },
    };
  }

  const safeUserId = parsedId.data;

  try {
    const supabase = await createSupabaseServerClient();
    const rpcClient = supabase as unknown as RpcClient;

    const { data: rpcData, error: rpcError } = await rpcClient.rpc(
      "admin_get_user_detail",
      { p_target_user_id: safeUserId },
    );

    if (!rpcError) {
      if (!rpcData) {
        return {
          success: false,
          error: {
            code: USER_MANAGEMENT_ERROR_CODES.NOT_FOUND,
            message: tAdminUsers("feedback.userNotFound"),
          },
        };
      }

      const payload = rpcData as Record<string, unknown>;
      const rawUser = payload.user as Record<string, unknown>;
      const rawProvider = payload.provider_profile
        ? (payload.provider_profile as Record<string, unknown>)
        : null;
      const rawActivity = (payload.activity_summary ?? {}) as Record<
        string,
        unknown
      >;
      const rawAuditLogs = Array.isArray(payload.audit_logs)
        ? (payload.audit_logs as Record<string, unknown>[])
        : [];

      const isActive = rawUser.is_active !== false;
      const accountStatus = normalizeStatus(rawUser.account_status, isActive);

      const providerProfile: AdminManagedProviderDetail | null = rawProvider
        ? {
            id: String(rawProvider.id),
            slug: String(rawProvider.slug ?? ""),
            displayName: String(rawProvider.display_name ?? ""),
            headlineAr: rawProvider.headline_ar
              ? String(rawProvider.headline_ar)
              : null,
            headlineEn: rawProvider.headline_en
              ? String(rawProvider.headline_en)
              : null,
            bioAr: rawProvider.bio_ar ? String(rawProvider.bio_ar) : null,
            bioEn: rawProvider.bio_en ? String(rawProvider.bio_en) : null,
            primarySpecialization: rawProvider.primary_specialization
              ? String(rawProvider.primary_specialization)
              : null,
            skills: Array.isArray(rawProvider.skills)
              ? rawProvider.skills.map(String)
              : [],
            yearsOfExperience: Number(rawProvider.years_of_experience ?? 0),
            verificationStatus:
              (rawProvider.verification_status as AdminManagedProviderDetail["verificationStatus"]) ??
              "unverified",
            verifiedAt: rawProvider.verified_at
              ? String(rawProvider.verified_at)
              : null,
            isAvailable: Boolean(rawProvider.is_available),
            isPublished: Boolean(rawProvider.is_published),
            deliveryPreference:
              (rawProvider.delivery_preference as AdminManagedProviderDetail["deliveryPreference"]) ??
              "both",
            city: rawProvider.city ? String(rawProvider.city) : null,
            area: rawProvider.area ? String(rawProvider.area) : null,
            createdAt: String(rawProvider.created_at ?? ""),
            updatedAt: String(rawProvider.updated_at ?? ""),
            servicesCount: Number(rawProvider.services_count ?? 0),
            portfolioCount: Number(rawProvider.portfolio_count ?? 0),
            qualificationsCount: Number(rawProvider.qualifications_count ?? 0),
          }
        : null;

      return {
        success: true,
        data: {
          id: String(rawUser.id),
          fullName: String(rawUser.full_name ?? ""),
          email: rawUser.email ? String(rawUser.email) : null,
          contactEmail: rawUser.contact_email
            ? String(rawUser.contact_email)
            : null,
          phone: rawUser.phone ? String(rawUser.phone) : null,
          avatarUrl: rawUser.avatar_url ? String(rawUser.avatar_url) : null,
          bio: rawUser.bio ? String(rawUser.bio) : null,
          city: rawUser.city ? String(rawUser.city) : null,
          area: rawUser.area ? String(rawUser.area) : null,
          role: (rawUser.role as PlatformRole) ?? "user",
          accountStatus,
          isActive,
          preferredLocale: rawUser.preferred_locale === "en" ? "en" : "ar",
          isPhoneVisible: Boolean(rawUser.is_phone_visible),
          isEmailVisible: Boolean(rawUser.is_email_visible),
          emailConfirmedAt: rawUser.email_confirmed_at
            ? String(rawUser.email_confirmed_at)
            : null,
          lastSignInAt: rawUser.last_sign_in_at
            ? String(rawUser.last_sign_in_at)
            : null,
          createdAt: String(rawUser.created_at ?? ""),
          updatedAt: String(rawUser.updated_at ?? ""),
          suspendedAt: rawUser.suspended_at
            ? String(rawUser.suspended_at)
            : null,
          suspendedBy: rawUser.suspended_by
            ? String(rawUser.suspended_by)
            : null,
          suspendedByName: rawUser.suspended_by_name
            ? String(rawUser.suspended_by_name)
            : null,
          suspensionReason: rawUser.suspension_reason
            ? String(rawUser.suspension_reason)
            : null,
          providerProfile,
          activitySummary: {
            requestsAsCustomerCount: Number(
              rawActivity.requests_as_customer_count ?? 0,
            ),
            reviewsWrittenCount: Number(
              rawActivity.reviews_written_count ?? 0,
            ),
            servicesCount: Number(rawActivity.services_count ?? 0),
            requestsAsProviderCount: Number(
              rawActivity.requests_as_provider_count ?? 0,
            ),
          },
          auditLogs: rawAuditLogs.map(mapRawAuditLog),
        },
      };
    }

    if (!isMissingRpcError(rpcError)) {
      return {
        success: false,
        error: {
          code: USER_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
          message: tAdminUsers("feedback.loadError"),
        },
      };
    }

    // Fallback when migration 025 RPC is not yet deployed
    const [profileRes, providerRes, customerReqsRes, reviewsRes] =
      await Promise.all([
        supabase
          .from("profiles")
          .select("*")
          .eq("id", safeUserId)
          .maybeSingle<ProfileRow>(),
        supabase
          .from("provider_profiles")
          .select("*")
          .eq("user_id", safeUserId)
          .maybeSingle<ProviderProfileRow>(),
        supabase
          .from("service_requests")
          .select("id", { count: "exact", head: true })
          .eq("customer_id", safeUserId),
        supabase
          .from("reviews")
          .select("id", { count: "exact", head: true })
          .eq("customer_id", safeUserId),
      ]);

    const profile = profileRes.data;
    if (!profile) {
      return {
        success: false,
        error: {
          code: USER_MANAGEMENT_ERROR_CODES.NOT_FOUND,
          message: tAdminUsers("feedback.userNotFound"),
        },
      };
    }

    const pp = providerRes.data;
    let servicesCount = 0;
    let portfolioCount = 0;
    let qualificationsCount = 0;
    let providerReqsCount = 0;

    if (pp) {
      const [sRes, pRes, qRes, rRes] = await Promise.all([
        supabase
          .from("services")
          .select("id", { count: "exact", head: true })
          .eq("provider_id", pp.id),
        supabase
          .from("portfolio_items")
          .select("id", { count: "exact", head: true })
          .eq("provider_id", pp.id),
        supabase
          .from("qualifications")
          .select("id", { count: "exact", head: true })
          .eq("provider_id", pp.id),
        supabase
          .from("service_requests")
          .select("id", { count: "exact", head: true })
          .eq("provider_id", pp.id),
      ]);
      servicesCount = sRes.count ?? 0;
      portfolioCount = pRes.count ?? 0;
      qualificationsCount = qRes.count ?? 0;
      providerReqsCount = rRes.count ?? 0;
    }

    return {
      success: true,
      data: {
        id: profile.id,
        fullName: profile.full_name,
        email: profile.email ?? profile.contact_email ?? null,
        contactEmail: profile.contact_email ?? null,
        phone: profile.phone ?? null,
        avatarUrl: profile.avatar_url ?? null,
        bio: profile.bio ?? null,
        city: profile.city ?? null,
        area: profile.area ?? null,
        role: profile.role,
        accountStatus: profile.is_active ? "active" : "suspended",
        isActive: profile.is_active,
        preferredLocale: profile.preferred_locale,
        isPhoneVisible: profile.is_phone_visible,
        isEmailVisible: profile.is_email_visible,
        emailConfirmedAt: null,
        lastSignInAt: null,
        createdAt: profile.created_at,
        updatedAt: profile.updated_at,
        suspendedAt: profile.suspended_at ?? null,
        suspendedBy: profile.suspended_by ?? null,
        suspendedByName: null,
        suspensionReason: profile.suspension_reason ?? null,
        providerProfile: pp
          ? {
              id: pp.id,
              slug: pp.slug,
              displayName: pp.display_name,
              headlineAr: pp.headline_ar,
              headlineEn: pp.headline_en,
              bioAr: pp.bio_ar,
              bioEn: pp.bio_en,
              primarySpecialization: pp.primary_specialization,
              skills: pp.skills ?? [],
              yearsOfExperience: pp.years_of_experience,
              verificationStatus: pp.verification_status,
              verifiedAt: pp.verified_at,
              isAvailable: pp.is_available,
              isPublished: pp.is_published,
              deliveryPreference: pp.delivery_preference,
              city: pp.city,
              area: pp.area,
              createdAt: pp.created_at,
              updatedAt: pp.updated_at,
              servicesCount,
              portfolioCount,
              qualificationsCount,
            }
          : null,
        activitySummary: {
          requestsAsCustomerCount: customerReqsRes.count ?? 0,
          reviewsWrittenCount: reviewsRes.count ?? 0,
          servicesCount,
          requestsAsProviderCount: providerReqsCount,
        },
        auditLogs: [],
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: USER_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
        message: tAdminUsers("feedback.loadError"),
      },
    };
  }
}

/**
 * Immediately synchronizes Supabase Auth session & ban state when an admin
 * suspends or reactivates an account:
 * - On `suspended`: sets an indefinite Auth ban (`ban_duration: "876000h"`) to
 *   block logins, password recovery, and token refreshes AND purges active rows
 *   from `auth.sessions` / `auth.refresh_tokens` via `revoke_user_auth_sessions`.
 *   (Note: `@supabase/auth-js`'s `auth.admin.signOut(jwt, scope)` requires an
 *   active user access JWT rather than a `userId`, so banning + DB session
 *   revocation reliably invalidates all active sessions for `targetUserId`.)
 * - On `active`: clears the Auth ban (`ban_duration: "none"`) so the reactivated
 *   user can sign in again.
 */
async function syncSuspendedUserAuthState(
  targetUserId: string,
  newStatus: UserAccountStatus,
): Promise<void> {
  if (!isSupabaseAdminConfigured()) {
    return;
  }

  try {
    const admin = createSupabaseAdminClient();

    if (newStatus === "suspended") {
      await Promise.allSettled([
        admin.auth.admin.updateUserById(targetUserId, {
          ban_duration: "876000h",
        }),
        Promise.resolve(
          admin.rpc("revoke_user_auth_sessions", {
            p_target_user_id: targetUserId,
          }),
        ).catch(() => undefined),
      ]);
    } else {
      await admin.auth.admin.updateUserById(targetUserId, {
        ban_duration: "none",
      });
    }
  } catch (error) {
    console.error(
      "[Dalilak Admin] Failed to synchronize Supabase Auth session state:",
      error instanceof Error ? error.message : "unknown_error",
    );
  }
}

/**
 * Suspends or reactivates a user account with full server-side validation
 * and mandatory administrative audit log tracing.
 */
export async function updateUserAccountStatusAction(
  rawInput: UpdateUserStatusInput,
  localeInput?: Locale,
): Promise<ActionResult<UpdateUserStatusResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminActor(locale);
  if (!auth.ok) {
    return auth.result;
  }

  const tAdminUsers = await getTranslations({
    locale,
    namespace: "AdminUsers",
  });

  const schema = createUpdateUserStatusSchema({
    invalidUserId: tAdminUsers("validation.invalidUserId"),
    invalidStatus: tAdminUsers("validation.invalidStatus"),
    reasonMaxLength: tAdminUsers("validation.reasonMaxLength"),
  });

  const parsed = schema.safeParse(rawInput);
  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "root");
      if (!fieldErrors[key]) fieldErrors[key] = [];
      fieldErrors[key].push(issue.message);
    }

    return {
      success: false,
      error: {
        code: USER_MANAGEMENT_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ??
          tAdminUsers("feedback.validationError"),
        fieldErrors,
      },
    };
  }

  const { targetUserId, newStatus, reason } = parsed.data;

  // Guard: Administrators cannot suspend their own account
  if (targetUserId === auth.adminUserId && newStatus === "suspended") {
    return {
      success: false,
      error: {
        code: USER_MANAGEMENT_ERROR_CODES.SELF_SUSPENSION_NOT_ALLOWED,
        message: tAdminUsers("feedback.selfSuspensionError"),
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();

    // Check target account existence and provider slug (for cache revalidation)
    const [targetRes, providerRes] = await Promise.all([
      supabase
        .from("profiles")
        .select("id, is_active")
        .eq("id", targetUserId)
        .maybeSingle<Pick<ProfileRow, "id" | "is_active">>(),
      supabase
        .from("provider_profiles")
        .select("slug")
        .eq("user_id", targetUserId)
        .maybeSingle<Pick<ProviderProfileRow, "slug">>(),
    ]);

    const targetProfile = targetRes.data;
    if (!targetProfile) {
      return {
        success: false,
        error: {
          code: USER_MANAGEMENT_ERROR_CODES.NOT_FOUND,
          message: tAdminUsers("feedback.userNotFound"),
        },
      };
    }

    const currentStatus: UserAccountStatus = targetProfile.is_active
      ? "active"
      : "suspended";

    if (currentStatus === newStatus) {
      return {
        success: false,
        error: {
          code: USER_MANAGEMENT_ERROR_CODES.NO_STATUS_CHANGE,
          message: tAdminUsers("feedback.noStatusChange"),
        },
      };
    }

    const rpcClient = supabase as unknown as RpcClient;
    const { data: rpcData, error: rpcError } = await rpcClient.rpc(
      "admin_set_user_account_status",
      {
        p_target_user_id: targetUserId,
        p_new_status: newStatus,
        p_reason: reason ?? null,
      },
    );

    if (!rpcError && rpcData && typeof rpcData === "object") {
      const payload = rpcData as Record<string, unknown>;
      const rawAudit = (payload.audit_log ?? {}) as Record<string, unknown>;
      await syncSuspendedUserAuthState(targetUserId, newStatus);
      revalidateAdminUserRoutes(targetUserId, providerRes.data?.slug);

      return {
        success: true,
        data: {
          targetUserId: String(payload.target_user_id ?? targetUserId),
          accountStatus: normalizeStatus(
            payload.account_status,
            newStatus === "active",
          ),
          isActive: Boolean(payload.is_active),
          suspendedAt: payload.suspended_at
            ? String(payload.suspended_at)
            : null,
          suspensionReason: payload.suspension_reason
            ? String(payload.suspension_reason)
            : null,
          auditLog: mapRawAuditLog(rawAudit),
        },
      };
    }

    if (rpcError && !isMissingRpcError(rpcError)) {
      return {
        success: false,
        error: {
          code: USER_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
          message: tAdminUsers("feedback.statusUpdateError"),
        },
      };
    }

    // Fallback when migration 025 RPC is not yet deployed:
    // Updates `profiles.is_active` under admin RLS and records audit log if table exists.
    const nextIsActive = newStatus === "active";
    const nowIso = new Date().toISOString();

    const { error: updateError } = await supabase
      .from("profiles")
      .update({
        is_active: nextIsActive,
      })
      .eq("id", targetUserId);

    if (updateError) {
      return {
        success: false,
        error: {
          code: USER_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
          message: tAdminUsers("feedback.statusUpdateError"),
        },
      };
    }

    const actionType: AdminAuditActionType =
      newStatus === "suspended" ? "suspend_user" : "reactivate_user";

    const { data: insertedAudit } = await supabase
      .from("admin_audit_logs")
      .insert({
        admin_id: auth.adminUserId,
        target_user_id: targetUserId,
        action_type: actionType,
        previous_status: currentStatus,
        new_status: newStatus,
        reason: reason ?? null,
      })
      .select("*")
      .maybeSingle<AdminAuditLogRow>();

    await syncSuspendedUserAuthState(targetUserId, newStatus);
    revalidateAdminUserRoutes(targetUserId, providerRes.data?.slug);

    return {
      success: true,
      data: {
        targetUserId,
        accountStatus: newStatus,
        isActive: nextIsActive,
        suspendedAt: newStatus === "suspended" ? nowIso : null,
        suspensionReason:
          newStatus === "suspended" ? (reason ?? null) : null,
        auditLog: insertedAudit
          ? {
              id: insertedAudit.id,
              adminId: insertedAudit.admin_id,
              adminName: null,
              adminEmail: null,
              targetUserId: insertedAudit.target_user_id,
              actionType: insertedAudit.action_type,
              previousStatus: insertedAudit.previous_status,
              newStatus: insertedAudit.new_status,
              reason: insertedAudit.reason,
              createdAt: insertedAudit.created_at,
            }
          : {
              id: `audit-${Date.now()}`,
              adminId: auth.adminUserId,
              adminName: null,
              adminEmail: null,
              targetUserId,
              actionType,
              previousStatus: currentStatus,
              newStatus,
              reason: reason ?? null,
              createdAt: nowIso,
            },
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: USER_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
        message: tAdminUsers("feedback.statusUpdateError"),
      },
    };
  }
}
