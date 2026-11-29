"use client";

import * as React from "react";
import Image from "next/image";
import {
  Eye,
  EyeOff,
  Image as ImageIcon,
  Loader2,
  MoreVertical,
  Pencil,
  Trash2,
} from "lucide-react";
import { useTranslations } from "next-intl";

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
      {/* 1. Project Image Container (compact on mobile, 16:10 on sm+) */}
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

        {/* Owner Quick Actions Dropdown */}
        {isOwner && (
          <div className="absolute top-2 end-2 z-10">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="secondary"
                  size="icon"
                  className="size-8 rounded-full bg-background/80 shadow-xs backdrop-blur-xs hover:bg-background"
                  aria-label={t("actions")}
                >
                  <MoreVertical className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                {onEdit && (
                  <DropdownMenuItem
                    onClick={() => onEdit(item)}
                    className="cursor-pointer"
                  >
                    <Pencil className="me-2 size-4 text-muted-foreground" />
                    <span>{t("editItemButton")}</span>
                  </DropdownMenuItem>
                )}
                {onTogglePublish && (
                  <DropdownMenuItem
                    onClick={handleTogglePublish}
                    disabled={isToggling}
                    className="cursor-pointer"
                  >
                    {isToggling ? (
                      <Loader2 className="me-2 size-4 animate-spin text-muted-foreground" />
                    ) : item.is_published ? (
                      <EyeOff className="me-2 size-4 text-muted-foreground" />
                    ) : (
                      <Eye className="me-2 size-4 text-muted-foreground" />
                    )}
                    <span>
                      {item.is_published ? t("statusDraft") : t("statusPublished")}
                    </span>
                  </DropdownMenuItem>
                )}
                {onDelete && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onClick={() => onDelete(item.id)}
                      className="cursor-pointer text-destructive focus:text-destructive"
                    >
                      <Trash2 className="me-2 size-4" />
                      <span>{t("deleteItemButton")}</span>
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </div>

      {/* 2. Project Details */}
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

        {/* Owner footer button controls */}
        {isOwner && (
          <div className="mt-4 flex items-center justify-between gap-2 border-t border-border/60 pt-3">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onEdit?.(item)}
              className="h-8 gap-1.5 text-xs font-medium"
            >
              <Pencil className="size-3.5" />
              <span>{t("editItemButton")}</span>
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleTogglePublish}
              disabled={isToggling}
              className="h-8 gap-1.5 text-xs text-muted-foreground hover:text-foreground"
            >
              {isToggling ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : item.is_published ? (
                <>
                  <EyeOff className="size-3.5" />
                  <span>{t("statusDraft")}</span>
                </>
              ) : (
                <>
                  <Eye className="size-3.5" />
                  <span>{t("statusPublished")}</span>
                </>
              )}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
