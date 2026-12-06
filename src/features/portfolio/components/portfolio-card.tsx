"use client";

import * as React from "react";
import Image from "next/image";
import {
  Eye,
  EyeOff,
  Image as ImageIcon,
  Loader2,
  Pencil,
  Trash2,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Heading, Text } from "@/components/ui/typography";
import { shouldBypassImageOptimization } from "@/lib/utils/image";
import type { PortfolioItem } from "@/types/portfolio";

export interface PortfolioCardProps {
  item: PortfolioItem;
  isOwner?: boolean;
  onEdit?: (item: PortfolioItem) => void;
  onDelete?: (id: string) => void | Promise<void>;
  onTogglePublish?: (id: string, isPublished: boolean) => void | Promise<void>;
}

export function PortfolioCard({
  item,
  isOwner = false,
  onEdit,
  onDelete,
  onTogglePublish,
}: PortfolioCardProps) {
  const t = useTranslations("Portfolio");
  const [imageError, setImageError] = React.useState(false);
  const [isToggling, setIsToggling] = React.useState(false);

  const handleTogglePublish = async () => {
    if (!onTogglePublish || isToggling) return;
    try {
      setIsToggling(true);
      await onTogglePublish(item.id, !item.is_published);
    } finally {
      setIsToggling(false);
    }
  };

  return (
    <Card className="group relative flex h-full flex-col overflow-hidden border border-border/90 bg-emerald-card-gradient shadow-xs transition-[border-color,box-shadow] duration-200 hover:shadow-lg hover:border-brand/45">
      {/* 1. Project Image Container */}
      <div className="relative aspect-[2/1] max-h-40 sm:max-h-none sm:aspect-[16/10] w-full overflow-hidden bg-surface border-b border-border/70">
        {item.image_url && !imageError ? (
          <Image
            src={item.image_url}
            alt={item.title}
            fill
            sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
            unoptimized={shouldBypassImageOptimization(item.image_url)}
            onError={() => setImageError(true)}
            className="object-cover transition-transform duration-300 motion-reduce:transition-none group-hover:scale-[1.04]"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-emerald-surface-gradient text-muted-foreground">
            <ImageIcon className="size-8 stroke-[1.5]" aria-hidden="true" />
            <span className="text-xs">{item.title}</span>
          </div>
        )}

        {/* Status Badge (for owner) */}
        {isOwner && (
          <div className="absolute top-2.5 start-2.5 z-10">
            <Badge
              variant={item.is_published ? "default" : "secondary"}
              className="text-xs shadow-xs"
            >
              {item.is_published ? (
                <span className="flex items-center gap-1">
                  <span className="size-1.5 rounded-full bg-success" />
                  {t("statusPublished")}
                </span>
              ) : (
                <span className="flex items-center gap-1">
                  <span className="size-1.5 rounded-full bg-muted-foreground" />
                  {t("statusDraft")}
                </span>
              )}
            </Badge>
          </div>
        )}
      </div>

      {/* 2. Project Details & Single Unified Owner Action Row */}
      <CardContent className="flex flex-1 flex-col justify-between p-3 sm:p-4">
        <div className="space-y-1 sm:space-y-1.5">
          <Heading
            variant="subsection"
            as="h3"
            className="line-clamp-1 text-sm sm:text-base font-semibold text-foreground group-hover:text-primary transition-colors"
          >
            {item.title}
          </Heading>
          {item.description ? (
            <Text
              variant="muted"
              className="line-clamp-2 sm:line-clamp-3 text-[11px] sm:text-xs leading-relaxed text-muted-foreground"
            >
              {item.description}
            </Text>
          ) : (
            <Text
              variant="muted"
              className="text-xs italic text-muted-foreground/60"
            >
              —
            </Text>
          )}
        </div>

        {isOwner && (
          <div
            data-portfolio-card-actions="true"
            className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3"
          >
            <div className="flex flex-wrap items-center gap-1.5">
              {onEdit && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onEdit(item)}
                  className="h-8 gap-1.5 text-xs font-medium"
                >
                  <Pencil className="size-3.5" aria-hidden="true" />
                  <span>{t("editItemButton")}</span>
                </Button>
              )}

              {onTogglePublish && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleTogglePublish}
                  disabled={isToggling}
                  className="h-8 gap-1.5 text-xs text-muted-foreground hover:text-foreground"
                >
                  {isToggling ? (
                    <Loader2
                      className="size-3.5 animate-spin"
                      aria-hidden="true"
                    />
                  ) : item.is_published ? (
                    <>
                      <EyeOff className="size-3.5" aria-hidden="true" />
                      <span>{t("unpublishItemAction")}</span>
                    </>
                  ) : (
                    <>
                      <Eye className="size-3.5" aria-hidden="true" />
                      <span>{t("publishItemAction")}</span>
                    </>
                  )}
                </Button>
              )}
            </div>

            {onDelete && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => void onDelete(item.id)}
                aria-label={t("deleteItemButton")}
                className="size-8 shrink-0 text-destructive hover:text-destructive"
              >
                <Trash2 className="size-4" aria-hidden="true" />
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
