"use client";

import * as React from "react";
import {
  AlertCircle,
  CheckCircle2,
  FolderKanban,
  Loader2,
  Plus,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Heading, Text } from "@/components/ui/typography";
import type { Locale } from "@/types";
import type { PortfolioItem } from "@/types/portfolio";
import {
  deletePortfolioItemAction,
  togglePortfolioItemPublishAction,
} from "../actions/portfolio-actions";
import {
  PortfolioForm,
  type PortfolioProviderWritingContext,
} from "./portfolio-form";
import { PortfolioGrid } from "./portfolio-grid";

export interface PortfolioManagerProps {
  initialItems: PortfolioItem[];
  locale?: Locale;
  providerContext?: PortfolioProviderWritingContext;
}

export function PortfolioManager({
  initialItems,
  locale = "ar",
  providerContext,
}: PortfolioManagerProps) {
  const t = useTranslations("Portfolio");

  const [items, setItems] = React.useState<PortfolioItem[]>(initialItems);
  const [isFormOpen, setIsFormOpen] = React.useState(false);
  const [editingItem, setEditingItem] = React.useState<PortfolioItem | null>(null);

  const [deletingItemId, setDeletingItemId] = React.useState<string | null>(null);
  const [isDeleting, setIsDeleting] = React.useState(false);

  const [feedback, setFeedback] = React.useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  // Auto-dismiss feedback after 4 seconds
  React.useEffect(() => {
    if (feedback) {
      const timer = setTimeout(() => setFeedback(null), 4000);
      return () => clearTimeout(timer);
    }
  }, [feedback]);

  const publishedCount = items.filter((i) => i.is_published).length;
  const draftCount = items.length - publishedCount;

  const handleAddNew = () => {
    setEditingItem(null);
    setIsFormOpen(true);
  };

  const handleEdit = (item: PortfolioItem) => {
    setEditingItem(item);
    setIsFormOpen(true);
  };

  const handleFormSuccess = (savedItem: PortfolioItem) => {
    if (editingItem) {
      setItems((prev) =>
        prev.map((i) => (i.id === savedItem.id ? savedItem : i)),
      );
      setFeedback({
        type: "success",
        message: t("feedback.itemUpdated"),
      });
    } else {
      setItems((prev) => [savedItem, ...prev]);
      setFeedback({
        type: "success",
        message: t("feedback.itemCreated"),
      });
    }
    setIsFormOpen(false);
    setEditingItem(null);
  };

  const handleDeleteRequest = (id: string) => {
    setDeletingItemId(id);
  };

  const handleConfirmDelete = async () => {
    if (!deletingItemId) return;

    try {
      setIsDeleting(true);
      const res = await deletePortfolioItemAction(deletingItemId, locale);
      if (!res.success) {
        setFeedback({
          type: "error",
          message: res.error.message || t("feedback.genericError"),
        });
        return;
      }

      setItems((prev) => prev.filter((i) => i.id !== deletingItemId));
      setFeedback({
        type: "success",
        message: t("feedback.itemDeleted"),
      });
    } catch {
      setFeedback({
        type: "error",
        message: t("feedback.genericError"),
      });
    } finally {
      setIsDeleting(false);
      setDeletingItemId(null);
    }
  };

  const handleTogglePublish = async (id: string, isPublished: boolean) => {
    // Optimistic update
    setItems((prev) =>
      prev.map((i) => (i.id === id ? { ...i, is_published: isPublished } : i)),
    );

    try {
      const res = await togglePortfolioItemPublishAction(id, isPublished, locale);
      if (!res.success) {
        // Rollback
        setItems((prev) =>
          prev.map((i) =>
            i.id === id ? { ...i, is_published: !isPublished } : i,
          ),
        );
        setFeedback({
          type: "error",
          message: res.error.message || t("feedback.genericError"),
        });
        return;
      }

      setFeedback({
        type: "success",
        message: t("feedback.statusToggled"),
      });
    } catch {
      // Rollback
      setItems((prev) =>
        prev.map((i) =>
          i.id === id ? { ...i, is_published: !isPublished } : i,
        ),
      );
      setFeedback({
        type: "error",
        message: t("feedback.genericError"),
      });
    }
  };

  return (
    <div className="space-y-8">
      {/* 1. Header Section */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-border/80 pb-6">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <FolderKanban className="size-5" />
            </div>
            <Heading variant="section" as="h1" className="text-2xl font-bold tracking-tight text-foreground">
              {t("title")}
            </Heading>
          </div>
          <Text variant="muted" className="text-sm max-w-2xl text-muted-foreground">
            {t("subtitle")}
          </Text>
          <div className="flex flex-wrap items-center gap-2 pt-2">
            <Badge variant="outline" className="text-xs">
              {t("totalCount", { count: items.length })}
            </Badge>
            <Badge variant="secondary" className="text-xs">
              {t("publishedCount", { count: publishedCount })}
            </Badge>
            {draftCount > 0 && (
              <Badge variant="outline" className="text-xs text-muted-foreground">
                {t("draftCount", { count: draftCount })}
              </Badge>
            )}
          </div>
        </div>

        <div>
          <Button
            type="button"
            onClick={handleAddNew}
            className="w-full sm:w-auto gap-2 shadow-xs"
          >
            <Plus className="size-4" />
            <span>{t("addItemButton")}</span>
          </Button>
        </div>
      </div>

      {/* 2. Feedback Notification */}
      {feedback && (
        <Alert
          variant={feedback.type === "success" ? "success" : "destructive"}
          className={
            feedback.type === "success"
              ? "border-success/40 bg-success-subtle"
              : "border-destructive/40 bg-destructive-subtle"
          }
        >
          {feedback.type === "success" ? (
            <CheckCircle2 className="size-4" aria-hidden="true" />
          ) : (
            <AlertCircle className="size-4" aria-hidden="true" />
          )}
          <AlertTitle className="text-sm font-semibold">
            {feedback.message}
          </AlertTitle>
        </Alert>
      )}

      {/* 3. Items Grid */}
      <PortfolioGrid
        items={items}
        isOwner={true}
        onEdit={handleEdit}
        onDelete={handleDeleteRequest}
        onTogglePublish={handleTogglePublish}
        onAddNew={handleAddNew}
      />

      {/* 4. Add / Edit Portfolio Item Dialog */}
      <Dialog
        open={isFormOpen}
        onOpenChange={(open) => {
          setIsFormOpen(open);
          if (!open) setEditingItem(null);
        }}
      >
        <DialogContent className="max-w-lg sm:max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editingItem ? t("editItemTitle") : t("createItemTitle")}
            </DialogTitle>
            <DialogDescription>
              {editingItem ? t("editItemSubtitle") : t("createItemSubtitle")}
            </DialogDescription>
          </DialogHeader>

          <PortfolioForm
            item={editingItem}
            locale={locale}
            providerContext={providerContext}
            onSuccess={handleFormSuccess}
            onCancel={() => {
              setIsFormOpen(false);
              setEditingItem(null);
            }}
          />
        </DialogContent>
      </Dialog>

      {/* 5. Delete Confirmation Dialog */}
      <Dialog
        open={Boolean(deletingItemId)}
        onOpenChange={(open) => {
          if (!open) setDeletingItemId(null);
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
              onClick={() => setDeletingItemId(null)}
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
    </div>
  );
}
