"use client";

import * as React from "react";
import {
  Calendar,
  CheckCircle2,
  MoreVertical,
  Pencil,
  Star,
  Trash2,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Text } from "@/components/ui/typography";
import { formatProfileDate, getProfileInitials } from "@/features/users/utils";
import type { Locale } from "@/types";
import type { Review } from "@/types/review";

export interface ReviewCardProps {
  review: Review;
  locale?: Locale;
  currentUserId?: string;
  onEdit?: (review: Review) => void;
  onDelete?: (id: string) => void | Promise<void>;
}

export function ReviewCard({
  review,
  locale = "ar",
  currentUserId,
  onEdit,
  onDelete,
}: ReviewCardProps) {
  const t = useTranslations("Reviews");

  const isAuthor = Boolean(
    currentUserId && currentUserId === review.customer_id,
  );

  const displayName =
    review.customer?.full_name || t("verifiedClient");
  const avatarUrl = review.customer?.avatar_url;
  const initials = getProfileInitials(displayName);
  const formattedDate = formatProfileDate(review.created_at, locale);

  return (
    <Card className="border border-border/80 bg-surface/40 shadow-2xs transition-[background-color,box-shadow] hover:bg-surface/80 hover:shadow-xs">
      <CardContent className="p-5 space-y-3">
        {/* Top bar: Reviewer Info + Rating + Actions */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <Avatar size="sm">
              {avatarUrl && (
                <AvatarImage src={avatarUrl} alt={displayName} />
              )}
              <AvatarFallback className="bg-primary/10 text-primary text-xs font-semibold">
                {initials}
              </AvatarFallback>
            </Avatar>

            <div>
              <div className="flex items-center gap-2">
                <span className="font-semibold text-sm text-foreground">
                  {displayName}
                </span>
                <Badge
                  variant="outline"
                  className="gap-1 text-[11px] py-0 px-1.5 border-success/40 text-success-subtle-foreground bg-success-subtle font-normal"
                >
                  <CheckCircle2 className="size-3" aria-hidden="true" />
                  <span>{t("verifiedClient")}</span>
                </Badge>
              </div>

              <div className="flex items-center gap-1.5 text-xs text-muted-foreground mt-0.5">
                <Calendar className="size-3" aria-hidden="true" />
                <time dateTime={review.created_at}>{formattedDate}</time>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Star Rating Display */}
            <div
              className="flex items-center gap-0.5"
              aria-label={`${review.rating} of 5 stars`}
            >
              {[1, 2, 3, 4, 5].map((star) => (
                <Star
                  key={star}
                  className={`size-4 ${
                    star <= review.rating
                      ? "fill-brand text-brand"
                      : "text-muted-foreground/30 fill-transparent"
                  }`}
                  aria-hidden="true"
                />
              ))}
            </div>

            {/* Author Actions */}
            {isAuthor && (onEdit || onDelete) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7 rounded-full text-muted-foreground hover:text-foreground"
                    aria-label={t("actions")}
                  >
                    <MoreVertical className="size-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-36">
                  {onEdit && (
                    <DropdownMenuItem
                      onClick={() => onEdit(review)}
                      className="cursor-pointer"
                    >
                      <Pencil className="me-2 size-3.5 text-muted-foreground" />
                      <span>{t("editReviewButton")}</span>
                    </DropdownMenuItem>
                  )}
                  {onDelete && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onClick={() => onDelete(review.id)}
                        className="cursor-pointer text-destructive focus:text-destructive"
                      >
                        <Trash2 className="me-2 size-3.5" />
                        <span>{t("deleteReviewButton")}</span>
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>

        {/* Review Comment Body */}
        <Text
          variant="body"
          className="text-sm leading-relaxed text-foreground/90 whitespace-pre-line"
        >
          {review.comment}
        </Text>
      </CardContent>
    </Card>
  );
}
