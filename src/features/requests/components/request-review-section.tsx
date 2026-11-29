"use client";

import * as React from "react";
import { CheckCircle2, Lock, Pencil, ShieldCheck, Star } from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ReviewForm } from "@/features/reviews/components/review-form";
import { formatProfileDate } from "@/features/users/utils";
import type { Locale } from "@/types";
import type { RequestActorRole, RequestStatus } from "@/types/request-status";
import type { Review } from "@/types/review";

export interface RequestReviewSectionProps {
  requestId: string;
  providerId: string;
  requestStatus: RequestStatus;
  role: RequestActorRole;
  initialReview?: Review | null;
  locale?: Locale;
  onReviewChanged?: (review: Review | null) => void;
}

export function RequestReviewSection({
  requestId,
  providerId,
  requestStatus,
  role,
  initialReview = null,
  locale = "ar",
  onReviewChanged,
}: RequestReviewSectionProps) {
  const tReq = useTranslations("Requests");
  const tRev = useTranslations("Reviews");

  const [review, setReview] = React.useState<Review | null>(initialReview);
  const [isEditing, setIsEditing] = React.useState(false);

  React.useEffect(() => {
    setReview(initialReview ?? null);
  }, [initialReview]);

  const isCompleted = requestStatus === "completed";

  if (role === "provider" && !isCompleted) {
    return null;
  }

  const handleSuccess = (savedReview: Review) => {
    setReview(savedReview);
    setIsEditing(false);
    onReviewChanged?.(savedReview);
  };

  return (
    <Card className="border border-border/80 bg-surface shadow-2xs">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-primary">
            <Star className="size-4 shrink-0 fill-brand text-brand" />
            <CardTitle className="text-sm font-semibold text-foreground">
              {tReq("reviewSection.title")}
            </CardTitle>
          </div>

          {!isCompleted ? (
            <Badge variant="outline" className="gap-1 text-[11px]">
              <Lock className="size-3" />
              <span>{tReq("reviewSection.lockedBadge")}</span>
            </Badge>
          ) : review ? (
            <Badge
              variant="secondary"
              className="gap-1 bg-success-subtle text-success-subtle-foreground text-[11px]"
            >
              <CheckCircle2 className="size-3" />
              <span>{tReq("reviewSection.submittedBadge")}</span>
            </Badge>
          ) : (
            <Badge variant="secondary" className="gap-1 text-[11px]">
              <ShieldCheck className="size-3 text-primary" />
              <span>{tReq("reviewSection.eligibleBadge")}</span>
            </Badge>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {role === "customer" && !isCompleted && (
          <div className="flex items-start gap-3 rounded-lg border border-border/60 bg-background/60 p-4 text-xs text-muted-foreground leading-relaxed">
            <Lock className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <p>{tReq("reviewSection.customerLockedNotice")}</p>
          </div>
        )}

        {role === "customer" && isCompleted && (!review || isEditing) && (
          <div className="space-y-4">
            <p className="text-xs text-muted-foreground leading-relaxed">
              {tReq("reviewSection.customerEligibleSubtitle")}
            </p>
            <div className="rounded-lg border border-border/60 bg-background/60 p-4">
              <ReviewForm
                providerId={providerId}
                serviceRequestId={requestId}
                review={isEditing ? review : null}
                locale={locale}
                onSuccess={handleSuccess}
                onCancel={isEditing ? () => setIsEditing(false) : undefined}
              />
            </div>
          </div>
        )}

        {isCompleted && review && !isEditing && (
          <div className="space-y-3 rounded-lg border border-border/60 bg-background/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {[1, 2, 3, 4, 5].map((star) => (
                  <Star
                    key={star}
                    className={`size-4 ${
                      star <= review.rating
                        ? "fill-brand text-brand"
                        : "fill-transparent text-muted-foreground/30"
                    }`}
                    aria-hidden="true"
                  />
                ))}
                <span className="ms-1.5 font-mono text-xs font-bold text-foreground">
                  {review.rating} / 5
                </span>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-[11px] text-muted-foreground">
                  {formatProfileDate(review.created_at, locale)}
                </span>
                {role === "customer" && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1 px-2.5 text-xs"
                    onClick={() => setIsEditing(true)}
                  >
                    <Pencil className="size-3" />
                    <span>{tRev("editReviewButton")}</span>
                  </Button>
                )}
              </div>
            </div>

            <p className="text-sm leading-relaxed text-foreground whitespace-pre-line">
              {review.comment}
            </p>
          </div>
        )}

        {role === "provider" && isCompleted && !review && (
          <div className="rounded-lg border border-border/60 bg-background/60 p-4 text-xs text-muted-foreground leading-relaxed">
            {tReq("reviewSection.providerAwaitingNotice")}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
