"use client";

import * as React from "react";
import { AlertCircle, Star } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  Alert,
  AlertDescription,
  Button,
  Label,
  Text,
  Textarea,
} from "@/components/ui";
import type { Locale } from "@/types";
import type { Review } from "@/types/review";
import {
  createReviewAction,
  updateReviewAction,
} from "../actions/review-actions";
import {
  MAX_COMMENT_LENGTH,
  MAX_RATING,
  MIN_COMMENT_LENGTH,
  MIN_RATING,
} from "../lib/review-validation";

export interface ReviewFormProps {
  providerId: string;
  serviceRequestId?: string | null;
  review?: Review | null;
  locale?: Locale;
  onSuccess?: (review: Review) => void;
  onCancel?: () => void;
}

export function ReviewForm({
  providerId,
  serviceRequestId,
  review,
  locale = "ar",
  onSuccess,
  onCancel,
}: ReviewFormProps) {
  const t = useTranslations("Reviews");
  const isEditing = Boolean(review);

  const [rating, setRating] = React.useState<number>(review?.rating ?? 5);
  const [hoverRating, setHoverRating] = React.useState<number>(0);
  const [comment, setComment] = React.useState<string>(review?.comment ?? "");

  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [generalError, setGeneralError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});

  const activeRating = hoverRating > 0 ? hoverRating : rating;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setGeneralError(null);
    setFieldErrors({});

    const errors: Record<string, string> = {};

    if (!rating || rating < MIN_RATING || rating > MAX_RATING) {
      errors.rating = t("ratingPlaceholder");
    }

    const trimmedComment = comment.trim();
    if (trimmedComment.length < MIN_COMMENT_LENGTH) {
      errors.comment = t("validation.commentMinLength", {
        min: MIN_COMMENT_LENGTH,
      });
    } else if (trimmedComment.length > MAX_COMMENT_LENGTH) {
      errors.comment = t("validation.commentMaxLength", {
        max: MAX_COMMENT_LENGTH,
      });
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    try {
      setIsSubmitting(true);
      let result;

      if (isEditing && review) {
        result = await updateReviewAction(
          review.id,
          {
            rating,
            comment: trimmedComment,
          },
          locale,
        );
      } else {
        result = await createReviewAction(
          {
            provider_id: providerId,
            service_request_id: serviceRequestId ?? null,
            rating,
            comment: trimmedComment,
          },
          locale,
        );
      }

      if (!result.success) {
        if (result.error.fieldErrors) {
          const map: Record<string, string> = {};
          for (const [key, msgs] of Object.entries(result.error.fieldErrors)) {
            const first = msgs[0];
            if (first) map[key] = first;
          }
          setFieldErrors(map);
        }
        setGeneralError(result.error.message || t("feedback.genericError"));
        return;
      }

      onSuccess?.(result.data);
    } catch (err: unknown) {
      setGeneralError(
        err instanceof Error ? err.message : t("feedback.genericError"),
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {generalError && (
        <Alert variant="destructive">
          <AlertCircle className="size-4" />
          <AlertDescription>{generalError}</AlertDescription>
        </Alert>
      )}

      {/* 1. Star Rating Input */}
      <div className="space-y-2">
        <Label className="text-sm font-medium">
          {t("ratingLabel")} <span className="text-destructive">*</span>
        </Label>

        <div
          className="flex items-center gap-1.5 pt-1"
          role="radiogroup"
          aria-label={t("ratingLabel")}
        >
          {[1, 2, 3, 4, 5].map((star) => (
            <button
              key={star}
              type="button"
              role="radio"
              aria-checked={rating === star}
              aria-label={`${star} ${t("starsCount", { count: star })}`}
              onMouseEnter={() => setHoverRating(star)}
              onMouseLeave={() => setHoverRating(0)}
              onClick={() => setRating(star)}
              disabled={isSubmitting}
              className="p-1 rounded-sm transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Star
                className={`size-7 transition-colors ${
                  star <= activeRating
                    ? "fill-brand text-brand"
                    : "text-muted-foreground/30 fill-transparent"
                }`}
              />
            </button>
          ))}
          <span className="ms-3 text-sm font-semibold font-mono text-foreground">
            {activeRating} / 5
          </span>
        </div>

        {fieldErrors.rating && (
          <Text variant="caption" className="text-xs text-destructive">
            {fieldErrors.rating}
          </Text>
        )}
      </div>

      {/* 2. Comment Textarea */}
      <div className="space-y-2">
        <Label htmlFor="review-comment" className="text-sm font-medium">
          {t("commentLabel")} <span className="text-destructive">*</span>
        </Label>
        <Textarea
          id="review-comment"
          name="comment"
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder={t("commentPlaceholder")}
          disabled={isSubmitting}
          rows={4}
          maxLength={MAX_COMMENT_LENGTH}
          className={fieldErrors.comment ? "border-destructive" : ""}
          required
        />
        <div className="flex justify-between items-center text-xs text-muted-foreground">
          <span>{fieldErrors.comment ? (
            <span className="text-destructive">{fieldErrors.comment}</span>
          ) : (
            t("minCharactersHint", { min: MIN_COMMENT_LENGTH })
          )}</span>
          <span className="font-mono tabular-nums">
            {comment.length}/{MAX_COMMENT_LENGTH}
          </span>
        </div>
      </div>

      {/* 3. Form Buttons */}
      <div className="flex items-center justify-end gap-3 pt-3 border-t border-border">
        {onCancel && (
          <Button
            type="button"
            variant="outline"
            onClick={onCancel}
            disabled={isSubmitting}
          >
            {t("cancelButton")}
          </Button>
        )}
        <Button
          type="submit"
          isLoading={isSubmitting}
          className="min-w-28 gap-2"
        >
          <span>
            {isSubmitting
              ? t("submitting")
              : isEditing
                ? t("updateReview")
                : t("submitReview")}
          </span>
        </Button>
      </div>
    </form>
  );
}
