"use client";

import * as React from "react";
import { AlertCircle, Star } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  FormFieldError,
  RequiredFieldsLegend,
} from "@/components/shared/form-field-error";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { focusFirstInvalidField } from "@/lib/form-validation";
import { logFrontendError, resolveUserFacingErrorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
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
  const tVal = useTranslations("Validation");
  const isEditing = Boolean(review);

  const [rating, setRating] = React.useState<number>(review?.rating ?? 5);
  const [hoverRating, setHoverRating] = React.useState<number>(0);
  const [comment, setComment] = React.useState<string>(review?.comment ?? "");

  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [generalError, setGeneralError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});
  const formRef = React.useRef<HTMLFormElement | null>(null);

  const activeRating = hoverRating > 0 ? hoverRating : rating;

  const clearFieldError = (field: string) => {
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setGeneralError(null);
    setFieldErrors({});

    const errors: Record<string, string> = {};

    if (!rating || rating < MIN_RATING || rating > MAX_RATING) {
      errors.rating = tVal("reviewRatingRequired");
    }

    const trimmedComment = comment.trim();
    if (!trimmedComment) {
      errors.comment = tVal("reviewCommentRequired");
    } else if (trimmedComment.length < MIN_COMMENT_LENGTH) {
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
      focusFirstInvalidField(
        formRef.current,
        ["review-rating-group", "review-comment"],
        { requireAriaInvalid: true },
      );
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
          focusFirstInvalidField(
            formRef.current,
            ["review-rating-group", "review-comment"],
            { requireAriaInvalid: true },
          );
        }
        setGeneralError(
          resolveUserFacingErrorMessage(result.error, locale, {
            domainMessage: result.error.message,
            fallback: t("feedback.genericError"),
          }),
        );
        return;
      }

      onSuccess?.(result.data);
    } catch (err: unknown) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "ReviewForm.submit",
      });
      setGeneralError(
        resolveUserFacingErrorMessage(err, locale, {
          fallback: t("feedback.genericError"),
        }),
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      noValidate
      className="space-y-6"
    >
      <RequiredFieldsLegend />

      {generalError && (
        <Alert variant="destructive">
          <AlertCircle className="size-4" />
          <AlertDescription>{generalError}</AlertDescription>
        </Alert>
      )}

      {/* 1. Star Rating Input */}
      <div className="space-y-2">
        <Label required className="text-sm font-medium">
          {t("ratingLabel")}
        </Label>

        <div
          id="review-rating-group"
          className={cn(
            "flex items-center gap-1.5 pt-1 scroll-mt-28 rounded-md",
            fieldErrors.rating && "border border-destructive/70 p-2",
          )}
          role="radiogroup"
          aria-required="true"
          aria-label={t("ratingLabel")}
          aria-invalid={Boolean(fieldErrors.rating)}
          aria-describedby={
            fieldErrors.rating ? "review-rating-error" : undefined
          }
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
              onClick={() => {
                setRating(star);
                clearFieldError("rating");
              }}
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

        <FormFieldError
          id="review-rating-error"
          message={fieldErrors.rating}
        />
      </div>

      {/* 2. Comment Textarea */}
      <div className="space-y-2">
        <Label htmlFor="review-comment" required className="text-sm font-medium">
          {t("commentLabel")}
        </Label>
        <Textarea
          id="review-comment"
          name="comment"
          value={comment}
          onChange={(e) => {
            setComment(e.target.value);
            clearFieldError("comment");
          }}
          placeholder={t("commentPlaceholder")}
          disabled={isSubmitting}
          rows={4}
          maxLength={MAX_COMMENT_LENGTH}
          aria-required="true"
          aria-invalid={Boolean(fieldErrors.comment)}
          aria-describedby={
            fieldErrors.comment ? "review-comment-error" : "review-comment-hint"
          }
        />
        <div className="flex justify-between items-start gap-2 text-xs text-muted-foreground">
          <div className="min-w-0 flex-1">
            {fieldErrors.comment ? (
              <FormFieldError
                id="review-comment-error"
                message={fieldErrors.comment}
              />
            ) : (
              <span id="review-comment-hint">
                {t("minCharactersHint", { min: MIN_COMMENT_LENGTH })}
              </span>
            )}
          </div>
          <span className="shrink-0 font-mono tabular-nums">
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
