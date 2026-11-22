"use client";

import * as React from "react";
import {
  AlertCircle,
  ImageIcon,
  Upload,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";

import {
  Alert,
  AlertDescription,
  Button,
  Input,
  Label,
  Switch,
  Text,
  Textarea,
} from "@/components/ui";
import type { Locale } from "@/types";
import type { PortfolioItem } from "@/types/portfolio";
import {
  createPortfolioItemAction,
  updatePortfolioItemAction,
} from "../actions/portfolio-actions";
import {
  ALLOWED_PORTFOLIO_IMAGE_MIME_TYPES,
  MIN_PORTFOLIO_TITLE_LENGTH,
  validatePortfolioImage,
} from "../lib/portfolio-validation";

export interface PortfolioFormProps {
  item?: PortfolioItem | null;
  locale?: Locale;
  onSuccess?: (item: PortfolioItem) => void;
  onCancel?: () => void;
}

export function PortfolioForm({
  item,
  locale = "ar",
  onSuccess,
  onCancel,
}: PortfolioFormProps) {
  const t = useTranslations("Portfolio");
  const isEditing = Boolean(item);

  const [title, setTitle] = React.useState(item?.title ?? "");
  const [description, setDescription] = React.useState(
    item?.description ?? "",
  );
  const [isPublished, setIsPublished] = React.useState(
    item?.is_published ?? true,
  );
  const [selectedFile, setSelectedFile] = React.useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(
    item?.image_url ?? null,
  );

  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [generalError, setGeneralError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});
  const [isDragging, setIsDragging] = React.useState(false);

  const fileInputRef = React.useRef<HTMLInputElement>(null);

  // Clean up object URL on unmount or file change
  React.useEffect(() => {
    return () => {
      if (previewUrl && previewUrl.startsWith("blob:")) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  const handleFileChange = (file: File | null) => {
    setGeneralError(null);
    setFieldErrors((prev) => {
      const copy = { ...prev };
      delete copy.image;
      return copy;
    });

    if (!file) {
      setSelectedFile(null);
      if (!item?.image_url) {
        setPreviewUrl(null);
      }
      return;
    }

    const check = validatePortfolioImage(file);
    if (!check.valid) {
      setFieldErrors((prev) => ({
        ...prev,
        image: check.error ?? t("imageHint"),
      }));
      return;
    }

    if (previewUrl && previewUrl.startsWith("blob:")) {
      URL.revokeObjectURL(previewUrl);
    }

    setSelectedFile(file);
    setPreviewUrl(URL.createObjectURL(file));
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const files = e.dataTransfer.files;
    if (files && files.length > 0) {
      const file = files[0];
      if (file) {
        handleFileChange(file);
      }
    }
  };

  const handleRemoveImage = () => {
    if (previewUrl && previewUrl.startsWith("blob:")) {
      URL.revokeObjectURL(previewUrl);
    }
    setSelectedFile(null);
    setPreviewUrl(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setGeneralError(null);
    setFieldErrors({});

    const errors: Record<string, string> = {};

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      errors.title = t("titleLabel") + " - " + t("feedback.genericError");
    } else if (trimmedTitle.length < MIN_PORTFOLIO_TITLE_LENGTH) {
      errors.title = `${t("titleLabel")} must be at least ${MIN_PORTFOLIO_TITLE_LENGTH} characters.`;
    }

    if (!isEditing && !selectedFile && !previewUrl) {
      errors.image = t("imageLabel") + " is required.";
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    const formData = new FormData();
    formData.append("title", trimmedTitle);
    formData.append("description", description.trim());
    formData.append("is_published", String(isPublished));

    if (selectedFile) {
      formData.append("image", selectedFile);
    } else if (item?.image_url) {
      formData.append("image_url", item.image_url);
    }

    try {
      setIsSubmitting(true);
      let result;

      if (isEditing && item) {
        result = await updatePortfolioItemAction(item.id, formData, locale);
      } else {
        result = await createPortfolioItemAction(formData, locale);
      }

      if (!result.success) {
        if (result.error.fieldErrors) {
          const map: Record<string, string> = {};
          for (const [key, msgs] of Object.entries(result.error.fieldErrors)) {
            const first = msgs[0];
            if (first) {
              map[key] = first;
            }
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

      {/* 1. Project Title */}
      <div className="space-y-2">
        <Label htmlFor="portfolio-title" className="text-sm font-medium">
          {t("titleLabel")} <span className="text-destructive">*</span>
        </Label>
        <Input
          id="portfolio-title"
          name="title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={t("titlePlaceholder")}
          disabled={isSubmitting}
          aria-invalid={Boolean(fieldErrors.title)}
          className={fieldErrors.title ? "border-destructive" : ""}
          required
        />
        {fieldErrors.title && (
          <Text variant="caption" className="text-xs text-destructive">
            {fieldErrors.title}
          </Text>
        )}
      </div>

      {/* 2. Project Description */}
      <div className="space-y-2">
        <Label htmlFor="portfolio-description" className="text-sm font-medium">
          {t("descriptionLabel")}
        </Label>
        <Textarea
          id="portfolio-description"
          name="description"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder={t("descriptionPlaceholder")}
          disabled={isSubmitting}
          rows={4}
          maxLength={2000}
        />
        <div className="flex justify-end">
          <span className="text-xs text-muted-foreground">
            {description.length}/2000
          </span>
        </div>
        {fieldErrors.description && (
          <Text variant="caption" className="text-xs text-destructive">
            {fieldErrors.description}
          </Text>
        )}
      </div>

      {/* 3. Image Upload & Preview */}
      <div className="space-y-2">
        <Label className="text-sm font-medium">
          {t("imageLabel")}{" "}
          {!isEditing && <span className="text-destructive">*</span>}
        </Label>

        {previewUrl ? (
          <div className="relative aspect-[16/9] w-full overflow-hidden rounded-lg border border-border bg-muted/40">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={previewUrl}
              alt={t("imagePreviewAlt")}
              className="h-full w-full object-cover"
            />
            <div className="absolute top-2 end-2 flex gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                disabled={isSubmitting}
                className="bg-background/80 shadow-xs backdrop-blur-xs hover:bg-background"
              >
                {t("changeImage")}
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="icon-sm"
                onClick={handleRemoveImage}
                disabled={isSubmitting}
                aria-label={t("removeImage")}
              >
                <X className="size-4" aria-hidden="true" />
              </Button>
            </div>
          </div>
        ) : (
          <div
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed p-6 text-center transition-colors ${
              isDragging
                ? "border-primary bg-primary/5"
                : fieldErrors.image
                  ? "border-destructive/80 bg-destructive/5"
                  : "border-border hover:border-primary/60 hover:bg-surface/60"
            }`}
          >
            <div className="flex size-12 items-center justify-center rounded-full bg-surface shadow-xs mb-3 text-muted-foreground">
              {isDragging ? (
                <Upload className="size-6 text-primary animate-bounce" />
              ) : (
                <ImageIcon className="size-6" />
              )}
            </div>
            <p className="text-sm font-medium text-foreground mb-1">
              {t("dropImageHere")}
            </p>
            <p className="text-xs text-muted-foreground">{t("imageHint")}</p>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept={ALLOWED_PORTFOLIO_IMAGE_MIME_TYPES.join(",")}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              handleFileChange(file);
            }
          }}
          className="hidden"
          disabled={isSubmitting}
        />

        {fieldErrors.image && (
          <Text variant="caption" className="text-xs text-destructive">
            {fieldErrors.image}
          </Text>
        )}
      </div>

      {/* 4. Publish / Draft Toggle */}
      <div className="flex items-center justify-between rounded-lg border border-border p-4 bg-surface/40">
        <div className="space-y-0.5 pe-4">
          <Label htmlFor="portfolio-published" className="text-sm font-medium cursor-pointer">
            {t("publishedLabel")}
          </Label>
          <p className="text-xs text-muted-foreground leading-relaxed">
            {t("publishedHint")}
          </p>
        </div>
        <Switch
          id="portfolio-published"
          checked={isPublished}
          onCheckedChange={setIsPublished}
          disabled={isSubmitting}
        />
      </div>

      {/* 5. Form Actions */}
      <div className="flex items-center justify-end gap-3 pt-4 border-t border-border">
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
          <span>{isSubmitting ? t("saving") : t("saveItemButton")}</span>
        </Button>
      </div>
    </form>
  );
}
