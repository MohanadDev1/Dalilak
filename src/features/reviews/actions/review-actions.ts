"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getTranslations } from "next-intl/server";

import {
  ADMIN_PERMISSIONS,
  getAuthorizedAdminContext,
  hasAdminPermission,
} from "@/features/admin/lib/admin-permissions";
import { resolveActiveMutationUser } from "@/features/authentication/queries";
import {
  PUBLIC_CACHE_TAGS,
  revalidatePublicCatalogTags,
} from "@/lib/cache/public-cache";
import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import {
  isLaravelCatalogAdapterEnabled,
  isLaravelR06AdapterEnabled,
  isSupabaseConfigured,
} from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
import { createSupabaseServerClient } from "@/lib/supabase";
import type {
  ActionResult,
  Database,
  Locale,
  ProfileRow,
  ProviderProfileRow,
} from "@/types";
import type {
  CreateReviewInput,
  Review,
  ReviewSummary,
  ReviewValidationMessages,
  UpdateReviewInput,
} from "@/types/review";
import {
  calculateReviewSummary,
  createReviewFormSchema,
  MAX_RATING,
  MIN_RATING,
  REVIEW_ERROR_CODES,
} from "../lib/review-validation";

function getReviewsTable(supabase: SupabaseClient<Database>) {
  return supabase.from("reviews");
}

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

async function getServerReviewValidationMessages(
  locale: Locale,
): Promise<ReviewValidationMessages> {
  const [tVal, tRev] = await Promise.all([
    getTranslations({ locale, namespace: "Validation" }),
    getTranslations({ locale, namespace: "Reviews" }),
  ]);

  return {
    required: tVal("required"),
    ratingRequired: tRev("ratingLabel") + " - " + tVal("required"),
    ratingRange: tRev("ratingPlaceholder"),
    commentRequired: tRev("commentLabel") + " - " + tVal("required"),
    commentMinLength: tVal("minLength"),
    commentMaxLength: tVal("maxLength"),
    selfReviewPrevented: tRev("feedback.selfReviewError"),
    duplicateReviewPrevented: tRev("feedback.duplicateReviewError"),
    unverifiedRequest: tRev("feedback.unverifiedRequestError"),
  };
}

function revalidateProviderProfileRoutes(
  providerSlug?: string,
  serviceRequestId?: string | null,
): void {
  if (providerSlug) {
    revalidatePath(`/ar${ROUTES.providers}/${providerSlug}`);
    revalidatePath(`/en${ROUTES.providers}/${providerSlug}`);
  }
  revalidatePath("/ar/provider/dashboard");
  revalidatePath("/en/provider/dashboard");
  revalidatePath("/ar/customer/dashboard");
  revalidatePath("/en/customer/dashboard");
  revalidatePath("/ar/workspace");
  revalidatePath("/en/workspace");
  revalidatePath(`/ar${ROUTES.search}`);
  revalidatePath(`/en${ROUTES.search}`);
  revalidatePath("/ar/admin/dashboard");
  revalidatePath("/en/admin/dashboard");
  if (serviceRequestId) {
    revalidatePath(`/ar/customer/requests/${serviceRequestId}`);
    revalidatePath(`/en/customer/requests/${serviceRequestId}`);
    revalidatePath(`/ar/provider/requests/${serviceRequestId}`);
    revalidatePath(`/en/provider/requests/${serviceRequestId}`);
  }
  revalidatePublicCatalogTags(
    PUBLIC_CACHE_TAGS.reviews,
    PUBLIC_CACHE_TAGS.providers,
    PUBLIC_CACHE_TAGS.services,
    PUBLIC_CACHE_TAGS.home,
  );
}

/**
 * Server Action: Create a verified review for a service provider.
 *
 * Business Rules & Verification:
 * 1. Requires an authenticated customer session (`getCurrentAuthUser()`).
 * 2. Self-Review Prevention: A provider cannot review their own profile.
 * 3. Duplicate Prevention: A customer cannot submit duplicate reviews for the same request.
 * 4. Completed-Request Verification:
 *    - Verifies eligibility against `public.service_requests` when the table is migrated
 *      (status must be 'completed', customer must match authenticated user).
 *    - If `service_requests` is unavailable in the database, enforces safe database
 *      foundations and unique constraints per request as documented dependency.
 */
export async function createReviewAction(
  input: CreateReviewInput | FormData,
  localeInput?: Locale,
): Promise<ActionResult<Review>> {
  const locale = resolveSafeLocale(localeInput);
  const [tRev, validationMessages] = await Promise.all([
    getTranslations({ locale, namespace: "Reviews" }),
    getServerReviewValidationMessages(locale),
  ]);

  if (isLaravelR06AdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: REVIEW_ERROR_CODES.UNAUTHORIZED,
          message: tRev("feedback.unauthorizedError"),
        },
      };
    }

    const rawRating =
      input instanceof FormData ? input.get("rating") : input.rating;
    const rawComment =
      input instanceof FormData ? input.get("comment") : input.comment;
    const rawProviderId =
      input instanceof FormData ? input.get("provider_id") : input.provider_id;
    const rawRequestId =
      input instanceof FormData
        ? input.get("service_request_id")
        : input.service_request_id;

    const schema = createReviewFormSchema(validationMessages);
    const parsed = schema.safeParse({
      rating: rawRating,
      comment: rawComment,
      provider_id: rawProviderId,
      service_request_id: rawRequestId || null,
    });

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
          code: REVIEW_ERROR_CODES.VALIDATION_ERROR,
          message:
            parsed.error.issues[0]?.message ?? tRev("feedback.genericError"),
          fieldErrors,
        },
      };
    }

    const res = await laravelFetch<{ review: Review }>("/api/v1/reviews", {
      method: "POST",
      bearerToken: token,
      locale,
      body: {
        provider_id: parsed.data.provider_id,
        service_request_id: parsed.data.service_request_id,
        rating: parsed.data.rating,
        comment: parsed.data.comment,
      },
    });

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code || REVIEW_ERROR_CODES.SAVE_FAILED,
          message: res.error.message || tRev("feedback.genericError"),
        },
      };
    }

    revalidateProviderProfileRoutes(undefined, parsed.data.service_request_id);
    return { success: true, data: res.data.review };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: REVIEW_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tRev("feedback.genericError"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    locale,
    REVIEW_ERROR_CODES.UNAUTHORIZED,
    tRev("feedback.unauthorizedError"),
  );
  if (!auth.ok) {
    return auth.result;
  }
  const user = auth.user;

  // Parse input from FormData or plain object
  const rawRating =
    input instanceof FormData ? input.get("rating") : input.rating;
  const rawComment =
    input instanceof FormData ? input.get("comment") : input.comment;
  const rawProviderId =
    input instanceof FormData ? input.get("provider_id") : input.provider_id;
  const rawRequestId =
    input instanceof FormData
      ? input.get("service_request_id")
      : input.service_request_id;

  const schema = createReviewFormSchema(validationMessages);
  const parsed = schema.safeParse({
    rating: rawRating,
    comment: rawComment,
    provider_id: rawProviderId,
    service_request_id: rawRequestId || null,
  });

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
        code: REVIEW_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? tRev("feedback.genericError"),
        fieldErrors,
      },
    };
  }

  const { rating, comment, provider_id, service_request_id } = parsed.data;
  const supabase = await createSupabaseServerClient();

  // 1. Check provider existence and prevent self-review
  const { data: provider, error: providerError } = await supabase
    .from("provider_profiles")
    .select("id, slug, user_id")
    .eq("id", provider_id)
    .maybeSingle<Pick<ProviderProfileRow, "id" | "slug" | "user_id">>();

  if (providerError || !provider) {
    return {
      success: false,
      error: {
        code: REVIEW_ERROR_CODES.PROVIDER_NOT_FOUND,
        message: tRev("feedback.genericError"),
      },
    };
  }

  if (provider.user_id === user.id) {
    return {
      success: false,
      error: {
        code: REVIEW_ERROR_CODES.SELF_REVIEW,
        message: tRev("feedback.selfReviewError"),
      },
    };
  }

  // 2. Require an explicit linked `service_request_id` (reviews are strictly bound to a completed request)
  const uuidRegex =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!service_request_id || !uuidRegex.test(service_request_id)) {
    return {
      success: false,
      error: {
        code: REVIEW_ERROR_CODES.ELIGIBILITY_FAILED,
        message: tRev("feedback.unverifiedRequestError"),
      },
    };
  }

  // 3. Prevent duplicate review for the same request
  const { data: existingForRequest } = await getReviewsTable(supabase)
    .select("id")
    .eq("service_request_id", service_request_id)
    .maybeSingle();

  if (existingForRequest) {
    return {
      success: false,
      error: {
        code: REVIEW_ERROR_CODES.DUPLICATE_REVIEW,
        message: tRev("feedback.duplicateReviewError"),
      },
    };
  }

  // 4. Completed-Request Verification (payment confirmation alone NEVER unlocks reviews)
  const { data: reqData, error: reqError } = await supabase
    .from("service_requests")
    .select("id, customer_id, provider_id, status")
    .eq("id", service_request_id)
    .maybeSingle();

  if (
    reqError ||
    !reqData ||
    reqData.customer_id !== user.id ||
    reqData.provider_id !== provider_id ||
    reqData.status !== "completed"
  ) {
    return {
      success: false,
      error: {
        code: REVIEW_ERROR_CODES.ELIGIBILITY_FAILED,
        message: tRev("feedback.unverifiedRequestError"),
      },
    };
  }

  // 5. Insert review row
  const { data: insertedReview, error: insertError } = await getReviewsTable(
    supabase,
  )
    .insert({
      customer_id: user.id,
      provider_id: provider.id,
      service_request_id,
      rating,
      comment,
      is_visible: true,
    })
    .select("*")
    .single();

  if (insertError || !insertedReview) {
    if (insertError?.code === "23505") {
      return {
        success: false,
        error: {
          code: REVIEW_ERROR_CODES.DUPLICATE_REVIEW,
          message: tRev("feedback.duplicateReviewError"),
        },
      };
    }
    return {
      success: false,
      error: {
        code: REVIEW_ERROR_CODES.SAVE_FAILED,
        message: tRev("feedback.genericError"),
      },
    };
  }

  // 6. Fetch reviewer profile for immediate client-side render
  const { data: profile } = await supabase
    .from("public_profiles")
    .select("id, full_name, avatar_url")
    .eq("id", user.id)
    .maybeSingle<Pick<ProfileRow, "id" | "full_name" | "avatar_url">>();

  revalidateProviderProfileRoutes(provider.slug, service_request_id);

  const review: Review = {
    id: insertedReview.id,
    customer_id: insertedReview.customer_id,
    provider_id: insertedReview.provider_id,
    service_request_id: insertedReview.service_request_id,
    rating: insertedReview.rating,
    comment: insertedReview.comment,
    is_visible: insertedReview.is_visible,
    created_at: insertedReview.created_at,
    updated_at: insertedReview.updated_at,
    customer: profile
      ? {
          id: profile.id,
          full_name: profile.full_name,
          avatar_url: profile.avatar_url,
        }
      : null,
  };

  return {
    success: true,
    data: review,
  };
}

/**
 * Server Action: Update a review (author only).
 */
export async function updateReviewAction(
  id: string,
  input: UpdateReviewInput | FormData,
  localeInput?: Locale,
): Promise<ActionResult<Review>> {
  const locale = resolveSafeLocale(localeInput);
  const tRev = await getTranslations({ locale, namespace: "Reviews" });

  if (isLaravelR06AdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: REVIEW_ERROR_CODES.UNAUTHORIZED,
          message: tRev("feedback.unauthorizedError"),
        },
      };
    }

    const rawRating =
      input instanceof FormData ? input.get("rating") : input.rating;
    const rawComment =
      input instanceof FormData ? input.get("comment") : input.comment;

    const payload: Record<string, unknown> = {};
    if (rawRating !== undefined && rawRating !== null) {
      payload.rating = Number(rawRating);
    }
    if (rawComment !== undefined && rawComment !== null) {
      payload.comment = String(rawComment).trim();
    }

    const res = await laravelFetch<{ review: Review }>(
      `/api/v1/reviews/${encodeURIComponent(id.trim())}`,
      {
        method: "PATCH",
        bearerToken: token,
        locale,
        body: payload,
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code || REVIEW_ERROR_CODES.SAVE_FAILED,
          message: res.error.message || tRev("feedback.genericError"),
        },
      };
    }

    revalidateProviderProfileRoutes(
      undefined,
      res.data.review.service_request_id,
    );
    return { success: true, data: res.data.review };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: REVIEW_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tRev("feedback.genericError"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    locale,
    REVIEW_ERROR_CODES.UNAUTHORIZED,
    tRev("feedback.unauthorizedError"),
  );
  if (!auth.ok) {
    return auth.result;
  }
  const user = auth.user;

  const supabase = await createSupabaseServerClient();

  // 1. Fetch existing review and enforce ownership
  const { data: existingReview } = await getReviewsTable(supabase)
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (!existingReview) {
    return {
      success: false,
      error: {
        code: REVIEW_ERROR_CODES.NOT_FOUND,
        message: tRev("feedback.genericError"),
      },
    };
  }

  if (existingReview.customer_id !== user.id) {
    return {
      success: false,
      error: {
        code: REVIEW_ERROR_CODES.UNAUTHORIZED,
        message: tRev("feedback.unauthorizedError"),
      },
    };
  }

  const rawRating =
    input instanceof FormData ? input.get("rating") : input.rating;
  const rawComment =
    input instanceof FormData ? input.get("comment") : input.comment;

  const newRating =
    rawRating !== undefined && rawRating !== null
      ? Number(rawRating)
      : existingReview.rating;
  const newComment =
    rawComment !== undefined && rawComment !== null
      ? String(rawComment).trim()
      : existingReview.comment;

  if (
    !Number.isInteger(newRating) ||
    newRating < MIN_RATING ||
    newRating > MAX_RATING
  ) {
    return {
      success: false,
      error: {
        code: REVIEW_ERROR_CODES.VALIDATION_ERROR,
        message: tRev("ratingPlaceholder"),
      },
    };
  }

  if (newComment.length < 5 || newComment.length > 2000) {
    return {
      success: false,
      error: {
        code: REVIEW_ERROR_CODES.VALIDATION_ERROR,
        message: tRev("feedback.genericError"),
      },
    };
  }

  const { data: updatedReview, error: updateError } = await getReviewsTable(
    supabase,
  )
    .update({
      rating: newRating,
      comment: newComment,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("customer_id", user.id)
    .select("*")
    .single();

  if (updateError || !updatedReview) {
    return {
      success: false,
      error: {
        code: REVIEW_ERROR_CODES.SAVE_FAILED,
        message: tRev("feedback.genericError"),
      },
    };
  }

  const { data: provider } = await supabase
    .from("provider_profiles")
    .select("slug")
    .eq("id", existingReview.provider_id)
    .maybeSingle<Pick<ProviderProfileRow, "slug">>();

  revalidateProviderProfileRoutes(
    provider?.slug,
    existingReview.service_request_id,
  );

  return {
    success: true,
    data: updatedReview as Review,
  };
}

/**
 * Server Action: Delete a review (author or admin only).
 */
export async function deleteReviewAction(
  id: string,
  localeInput?: Locale,
): Promise<ActionResult<void>> {
  const locale = resolveSafeLocale(localeInput);
  const tRev = await getTranslations({ locale, namespace: "Reviews" });

  if (isLaravelR06AdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: REVIEW_ERROR_CODES.UNAUTHORIZED,
          message: tRev("feedback.unauthorizedError"),
        },
      };
    }

    const res = await laravelFetch<{ deletedId: string }>(
      `/api/v1/reviews/${encodeURIComponent(id.trim())}`,
      {
        method: "DELETE",
        bearerToken: token,
        locale,
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code || REVIEW_ERROR_CODES.DELETE_FAILED,
          message: res.error.message || tRev("feedback.genericError"),
        },
      };
    }

    revalidateProviderProfileRoutes();
    return { success: true, data: undefined };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: REVIEW_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tRev("feedback.genericError"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    locale,
    REVIEW_ERROR_CODES.UNAUTHORIZED,
    tRev("feedback.unauthorizedError"),
  );
  if (!auth.ok) {
    return auth.result;
  }
  const user = auth.user;

  const supabase = await createSupabaseServerClient();

  // 1. Verify review existence and ownership
  const { data: existingReview } = await getReviewsTable(supabase)
    .select("id, customer_id, provider_id, service_request_id")
    .eq("id", id)
    .maybeSingle();

  if (!existingReview) {
    return {
      success: false,
      error: {
        code: REVIEW_ERROR_CODES.NOT_FOUND,
        message: tRev("feedback.genericError"),
      },
    };
  }

  const isOwner = existingReview.customer_id === user.id;
  let canModerateReviews = false;
  if (!isOwner) {
    const adminAuth = await getAuthorizedAdminContext();
    canModerateReviews =
      adminAuth.ok &&
      hasAdminPermission(adminAuth.admin, ADMIN_PERMISSIONS.REVIEWS_MANAGE);
  }

  if (!isOwner && !canModerateReviews) {
    return {
      success: false,
      error: {
        code: REVIEW_ERROR_CODES.UNAUTHORIZED,
        message: tRev("feedback.unauthorizedError"),
      },
    };
  }

  let deleteQuery = getReviewsTable(supabase).delete().eq("id", id);
  if (!canModerateReviews) {
    deleteQuery = deleteQuery.eq("customer_id", user.id);
  }

  const { error: deleteError } = await deleteQuery;

  if (deleteError) {
    return {
      success: false,
      error: {
        code: REVIEW_ERROR_CODES.DELETE_FAILED,
        message: tRev("feedback.genericError"),
      },
    };
  }

  const { data: provider } = await supabase
    .from("provider_profiles")
    .select("slug")
    .eq("id", existingReview.provider_id)
    .maybeSingle<Pick<ProviderProfileRow, "slug">>();

  revalidateProviderProfileRoutes(
    provider?.slug,
    existingReview.service_request_id,
  );

  return {
    success: true,
    data: undefined,
  };
}

/**
 * Query: Fetch reviews for a specific provider.
 * Joins customer profile sanitized identity for public rendering.
 */
export async function getProviderReviews(
  providerId: string,
): Promise<Review[]> {
  if (isLaravelR06AdapterEnabled() || isLaravelCatalogAdapterEnabled()) {
    const trimmed = providerId?.trim();
    if (!trimmed) return [];

    const res = await laravelFetch<{ reviews: Review[] }>(
      `/api/v1/public/providers/${encodeURIComponent(trimmed)}/reviews`,
      { method: "GET" },
    );
    return res.ok && Array.isArray(res.data.reviews) ? res.data.reviews : [];
  }

  try {
    const supabase = await createSupabaseServerClient();

    const { data: rawReviews, error } = await supabase
      .from("reviews")
      .select("*")
      .eq("provider_id", providerId)
      .eq("is_visible", true)
      .order("created_at", { ascending: false });

    if (error || !rawReviews || rawReviews.length === 0) {
      return [];
    }

    const customerIds = Array.from(
      new Set(rawReviews.map((r) => r.customer_id)),
    );

    const { data: profiles } = await supabase
      .from("public_profiles")
      .select("id, full_name, avatar_url")
      .in("id", customerIds)
      .returns<Pick<ProfileRow, "id" | "full_name" | "avatar_url">[]>();

    const profileMap = new Map<string, Pick<ProfileRow, "id" | "full_name" | "avatar_url">>();
    if (profiles) {
      for (const p of profiles) {
        profileMap.set(p.id, p);
      }
    }

    return rawReviews.map((r: {
      id: string;
      customer_id: string;
      provider_id: string;
      service_request_id: string | null;
      rating: number;
      comment: string;
      is_visible: boolean;
      created_at: string;
      updated_at: string;
    }) => {
      const p = profileMap.get(r.customer_id);
      return {
        id: r.id,
        customer_id: r.customer_id,
        provider_id: r.provider_id,
        service_request_id: r.service_request_id,
        rating: r.rating,
        comment: r.comment,
        is_visible: r.is_visible,
        created_at: r.created_at,
        updated_at: r.updated_at,
        customer: p
          ? {
              id: p.id,
              full_name: p.full_name,
              avatar_url: p.avatar_url,
            }
          : null,
      };
    });
  } catch {
    return [];
  }
}

/**
 * Query: Fetch review metrics summary for a provider.
 */
export async function getProviderReviewSummary(
  providerId: string,
): Promise<ReviewSummary> {
  const reviews = await getProviderReviews(providerId);
  return calculateReviewSummary(reviews);
}
