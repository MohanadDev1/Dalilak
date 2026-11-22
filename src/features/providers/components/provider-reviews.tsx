"use client";

import * as React from "react";
import { Loader2, Plus, Star } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui";
import { deleteReviewAction } from "@/features/reviews/actions/review-actions";
import { ReviewForm } from "@/features/reviews/components/review-form";
import { ReviewList } from "@/features/reviews/components/review-list";
import type { Locale } from "@/types";
import type { Review } from "@/types/review";
import type { ProviderReviewItem } from "../types";

export interface ProviderReviewsProps {
  providerId: string;
  reviews?: readonly (Review | ProviderReviewItem)[] | null;
  locale?: Locale;
  canReview?: boolean;
  serviceRequestId?: string | null;
  currentUserId?: string;
  className?: string;
}

export function ProviderReviews({
  providerId,
  reviews: propReviews,
  locale = "ar",
  canReview = false,
  serviceRequestId = null,
  currentUserId,
  className = "",
}: ProviderReviewsProps) {
  const t = useTranslations("Reviews");
  const tProvider = useTranslations("ProviderProfile");

  // Normalize incoming reviews to standard Review[] format
  const normalizedReviews: Review[] = React.useMemo(() => {
    if (!propReviews || propReviews.length === 0) return [];

    return propReviews.map((item) => {
      // Check if legacy ProviderReviewItem
      if ("reviewerName" in item) {
        const legacy = item as ProviderReviewItem;
        return {
          id: legacy.id,
          customer_id: "",
          provider_id: providerId,
          service_request_id: legacy.serviceId ?? null,
          rating: legacy.rating,
          comment: legacy.comment,
          created_at: legacy.createdAt,
          updated_at: legacy.createdAt,
          customer: {
            full_name: legacy.reviewerName,
            avatar_url: legacy.reviewerAvatarUrl,
          },
        };
      }

      return item as Review;
    });
  }, [propReviews, providerId]);

  const [reviewsList, setReviewsList] = React.useState<Review[]>(normalizedReviews);
  const [isFormOpen, setIsFormOpen] = React.useState(false);
  const [editingReview, setEditingReview] = React.useState<Review | null>(null);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);
  const [isDeleting, setIsDeleting] = React.useState(false);

  React.useEffect(() => {
    setReviewsList(normalizedReviews);
  }, [normalizedReviews]);

  const handleCreateSuccess = (newReview: Review) => {
    setReviewsList((prev) => [newReview, ...prev]);
    setIsFormOpen(false);
  };

  const handleEditSuccess = (updatedReview: Review) => {
    setReviewsList((prev) =>
      prev.map((r) => (r.id === updatedReview.id ? updatedReview : r)),
    );
    setIsFormOpen(false);
    setEditingReview(null);
  };

  const handleEditRequest = (rev: Review) => {
    setEditingReview(rev);
    setIsFormOpen(true);
  };

  const handleDeleteRequest = (id: string) => {
    setDeletingId(id);
  };

  const handleConfirmDelete = async () => {
    if (!deletingId) return;
    try {
      setIsDeleting(true);
      const res = await deleteReviewAction(deletingId, locale);
      if (res.success) {
        setReviewsList((prev) => prev.filter((r) => r.id !== deletingId));
      }
    } finally {
      setIsDeleting(false);
      setDeletingId(null);
    }
  };

  return (
    <Card
      className={`border-border/90 bg-emerald-card-gradient shadow-xs ${className}`.trim()}
    >
      <CardHeader className="flex flex-row items-center justify-between gap-3 pb-4">
        <div className="flex items-center gap-2">
          <Star className="size-5 fill-brand text-brand" aria-hidden="true" />
          <CardTitle className="text-lg font-semibold text-foreground">
            {tProvider("publicProfile.reviewsSectionTitle")}
          </CardTitle>
        </div>

        <div className="flex items-center gap-3">
          {reviewsList.length > 0 && (
            <Badge variant="secondary" className="tabular-nums font-mono text-xs">
              {reviewsList.length}
            </Badge>
          )}

          {canReview && (
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setEditingReview(null);
                setIsFormOpen(true);
              }}
              className="gap-1.5 shadow-xs"
            >
              <Plus className="size-4" />
              <span>{t("writeReviewButton")}</span>
            </Button>
          )}
        </div>
      </CardHeader>

      <CardContent>
        <ReviewList
          reviews={reviewsList}
          locale={locale}
          currentUserId={currentUserId}
          onEdit={handleEditRequest}
          onDelete={handleDeleteRequest}
        />
      </CardContent>

      {/* Write / Edit Review Modal Dialog */}
      <Dialog
        open={isFormOpen}
        onOpenChange={(open) => {
          setIsFormOpen(open);
          if (!open) setEditingReview(null);
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {editingReview ? t("editReviewButton") : t("writeReviewButton")}
            </DialogTitle>
            <DialogDescription>
              {t("subtitle")}
            </DialogDescription>
          </DialogHeader>

          <ReviewForm
            providerId={providerId}
            serviceRequestId={serviceRequestId}
            review={editingReview}
            locale={locale}
            onSuccess={editingReview ? handleEditSuccess : handleCreateSuccess}
            onCancel={() => {
              setIsFormOpen(false);
              setEditingReview(null);
            }}
          />
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog
        open={Boolean(deletingId)}
        onOpenChange={(open) => {
          if (!open) setDeletingId(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t("deleteConfirmTitle")}</DialogTitle>
            <DialogDescription>
              {t("deleteConfirmDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeletingId(null)}
              disabled={isDeleting}
            >
              {t("cancelButton")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleConfirmDelete}
              disabled={isDeleting}
              className="gap-2"
            >
              {isDeleting ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  <span>{t("deleting")}</span>
                </>
              ) : (
                <span>{t("confirmDeleteButton")}</span>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
