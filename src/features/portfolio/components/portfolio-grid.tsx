"use client";

import * as React from "react";
import { FolderKanban, Plus } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  StaggerContainer,
  StaggerItem,
} from "@/components/shared/motion-primitives";
import { Button } from "@/components/ui/button";
import { Heading, Text } from "@/components/ui/typography";
import type { PortfolioItem } from "@/types/portfolio";
import { PortfolioCard } from "./portfolio-card";

export interface PortfolioGridProps {
  items: readonly PortfolioItem[];
  isOwner?: boolean;
  onEdit?: (item: PortfolioItem) => void;
  onDelete?: (id: string) => void | Promise<void>;
  onTogglePublish?: (id: string, isPublished: boolean) => void | Promise<void>;
  onAddNew?: () => void;
}

export function PortfolioGrid({
  items,
  isOwner = false,
  onEdit,
  onDelete,
  onTogglePublish,
  onAddNew,
}: PortfolioGridProps) {
  const t = useTranslations("Portfolio");

  if (!items || items.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border/80 bg-surface/40 p-10 text-center">
        <div className="flex size-14 items-center justify-center rounded-full bg-primary/10 text-primary mb-4">
          <FolderKanban className="size-7 stroke-[1.5]" aria-hidden="true" />
        </div>
        <Heading
          variant="subsection"
          as="h3"
          className="text-lg font-semibold text-foreground mb-1"
        >
          {t("emptyTitle")}
        </Heading>
        <Text
          variant="muted"
          className="max-w-md text-sm text-muted-foreground mb-6"
        >
          {t("emptySubtitle")}
        </Text>
        {isOwner && onAddNew && (
          <Button
            type="button"
            onClick={onAddNew}
            className="gap-2 shadow-xs"
          >
            <Plus className="size-4" />
            <span>{t("addItemButton")}</span>
          </Button>
        )}
      </div>
    );
  }

  return (
    <StaggerContainer
      staggerChildren={0.03}
      delayChildren={0.01}
      className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3"
    >
      {items.map((item) => (
        <StaggerItem key={item.id} className="h-full">
          <PortfolioCard
            item={item}
            isOwner={isOwner}
            onEdit={onEdit}
            onDelete={onDelete}
            onTogglePublish={onTogglePublish}
          />
        </StaggerItem>
      ))}
    </StaggerContainer>
  );
}
