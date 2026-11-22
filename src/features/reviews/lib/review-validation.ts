import { z } from "zod";

import type { Review, ReviewSummary, ReviewValidationMessages } from "@/types/review";

export const MIN_RATING = 1;
export const MAX_RATING = 5;
export const MIN_COMMENT_LENGTH = 5;
export const MAX_COMMENT_LENGTH = 2000;

export const REVIEW_ERROR_CODES = {
  UNAUTHORIZED: "REVIEW_UNAUTHORIZED",
  SELF_REVIEW: "REVIEW_SELF_REVIEW",
  DUPLICATE_REVIEW: "REVIEW_DUPLICATE_REVIEW",
  ELIGIBILITY_FAILED: "REVIEW_ELIGIBILITY_FAILED",
  PROVIDER_NOT_FOUND: "REVIEW_PROVIDER_NOT_FOUND",
  VALIDATION_ERROR: "REVIEW_VALIDATION_ERROR",
  NOT_FOUND: "REVIEW_NOT_FOUND",
  SAVE_FAILED: "REVIEW_SAVE_FAILED",
  DELETE_FAILED: "REVIEW_DELETE_FAILED",
  SUPABASE_NOT_CONFIGURED: "REVIEW_SUPABASE_NOT_CONFIGURED",
} as const;

export type ReviewErrorCode =
  (typeof REVIEW_ERROR_CODES)[keyof typeof REVIEW_ERROR_CODES];

/**
 * Deterministically computes average rating, count, and 1-to-5 star breakdown.
 * Enforces business rule: "Only calculate ratings from actual reviews."
 */
export function calculateReviewSummary(
  reviews: readonly Pick<Review, "rating">[],
): ReviewSummary {
  const distribution: Record<1 | 2 | 3 | 4 | 5, number> = {
    1: 0,
    2: 0,
    3: 0,
    4: 0,
    5: 0,
  };

  const total = reviews.length;
  if (total === 0) {
    return {
      averageRating: 0,
      totalReviews: 0,
      ratingDistribution: distribution,
    };
  }

  let ratingSum = 0;
  for (const r of reviews) {
    const star = Math.min(
      Math.max(Math.round(r.rating), MIN_RATING),
      MAX_RATING,
    ) as 1 | 2 | 3 | 4 | 5;
    distribution[star] = (distribution[star] ?? 0) + 1;
    ratingSum += star;
  }

  const rawAverage = ratingSum / total;
  const averageRating = Math.round(rawAverage * 10) / 10;

  return {
    averageRating,
    totalReviews: total,
    ratingDistribution: distribution,
  };
}

/**
 * Zod validation schema builder for creating or editing a review.
 */
export function createReviewFormSchema(
  messages?: Partial<ReviewValidationMessages>,
) {
  return z.object({
    rating: z.coerce
      .number({
        required_error:
          messages?.ratingRequired ?? messages?.required ?? "Rating is required",
      })
      .int()
      .min(MIN_RATING, {
        message:
          messages?.ratingRange ??
          `Rating must be between ${MIN_RATING} and ${MAX_RATING}`,
      })
      .max(MAX_RATING, {
        message:
          messages?.ratingRange ??
          `Rating must be between ${MIN_RATING} and ${MAX_RATING}`,
      }),
    comment: z
      .string()
      .trim()
      .min(MIN_COMMENT_LENGTH, {
        message:
          messages?.commentMinLength ??
          `Comment must be at least ${MIN_COMMENT_LENGTH} characters`,
      })
      .max(MAX_COMMENT_LENGTH, {
        message:
          messages?.commentMaxLength ??
          `Comment cannot exceed ${MAX_COMMENT_LENGTH} characters`,
      }),
    provider_id: z.string().trim().min(1, {
      message: messages?.required ?? "Provider is required",
    }),
    service_request_id: z.string().trim().optional().nullable(),
  });
}

export const reviewSchema = createReviewFormSchema();
export type ReviewFormValues = z.infer<typeof reviewSchema>;
