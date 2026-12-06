"use client";

import * as React from "react";
import { AlertCircle } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  FileAttachmentField,
  type FileUploadStatus,
} from "@/components/shared/file-attachment-field";
import {
  FormFieldError,
  RequiredFieldsLegend,
} from "@/components/shared/form-field-error";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  AiWritingTriggerButton,
  DescriptionRefineToolbar,
  detectPredominantTextLanguage,
  useContextualAiField,
} from "@/features/ai/provider/components/description-refine-toolbar";
import { focusFirstInvalidField } from "@/lib/form-validation";
import { logFrontendError, resolveUserFacingErrorMessage } from "@/lib/errors";
import type { Locale } from "@/types";
import type { PortfolioItem } from "@/types/portfolio";
import {
  createPortfolioItemAction,
  updatePortfolioItemAction,
} from "../actions/portfolio-actions";
import {
  ALLOWED_PORTFOLIO_IMAGE_MIME_TYPES,
  MAX_PORTFOLIO_DESC_LENGTH,
  MAX_PORTFOLIO_IMAGE_BYTES,
  MAX_PORTFOLIO_TITLE_LENGTH,
  MIN_PORTFOLIO_TITLE_LENGTH,
  isAllowedPortfolioImageMimeType,
} from "../lib/portfolio-validation";

export interface PortfolioProviderWritingContext {
  categoryName?: string;
  specialization?: string;
  skills?: readonly string[];
}

export interface PortfolioFormProps {
  item?: PortfolioItem | null;
  locale?: Locale;
  providerContext?: PortfolioProviderWritingContext;
  onSuccess?: (item: PortfolioItem) => void;
  onCancel?: () => void;
}

export function PortfolioForm({
  item,
  locale = "ar",
  providerContext,
  onSuccess,
  onCancel,
}: PortfolioFormProps) {
  const t = useTranslations("Portfolio");
  const tVal = useTranslations("Validation");
  const tUpload = useTranslations("Common.fileUpload");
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
  const [hasRemovedExistingImage, setHasRemovedExistingImage] =
    React.useState(false);
  const [fileUploadStatus, setFileUploadStatus] =
    React.useState<FileUploadStatus>(() =>
      item?.image_url ? "selected" : "idle",
    );
  const [fileUploadError, setFileUploadError] = React.useState<string | null>(
    null,
  );

  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [generalError, setGeneralError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>(
    {},
  );

  const formRef = React.useRef<HTMLFormElement | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const submitLockRef = React.useRef(false);

  const clearFieldError = (field: string) => {
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const applyPortfolioDescription = React.useCallback((next: string) => {
    setDescription(next);
    setFieldErrors((prev) => {
      if (!prev.description) return prev;
      const copy = { ...prev };
      delete copy.description;
      return copy;
    });
  }, []);

  const descAi = useContextualAiField({
    currentValue: description,
    onApplyValue: applyPortfolioDescription,
    maxChars: MAX_PORTFOLIO_DESC_LENGTH,
  });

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
    clearFieldError("image");

    if (!file) {
      return;
    }

    if (!isAllowedPortfolioImageMimeType(file.type)) {
      if (previewUrl && previewUrl.startsWith("blob:")) {
        URL.revokeObjectURL(previewUrl);
      }
      setSelectedFile(null);
      setPreviewUrl(null);
      setHasRemovedExistingImage(true);
      setFileUploadStatus("error_invalid_type");
      setFileUploadError(tVal("portfolioImageInvalidType"));
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      return;
    }

    if (file.size <= 0 || file.size > MAX_PORTFOLIO_IMAGE_BYTES) {
      if (previewUrl && previewUrl.startsWith("blob:")) {
        URL.revokeObjectURL(previewUrl);
      }
      setSelectedFile(null);
      setPreviewUrl(null);
      setHasRemovedExistingImage(true);
      setFileUploadStatus("error_too_large");
      setFileUploadError(tVal("portfolioImageTooLarge"));
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      return;
    }

    if (previewUrl && previewUrl.startsWith("blob:")) {
      URL.revokeObjectURL(previewUrl);
    }

    setSelectedFile(file);
    setPreviewUrl(URL.createObjectURL(file));
    setHasRemovedExistingImage(false);
    setFileUploadStatus("selected");
    setFileUploadError(null);
  };

  const handleRemoveImage = () => {
    if (previewUrl && previewUrl.startsWith("blob:")) {
      URL.revokeObjectURL(previewUrl);
    }
    setSelectedFile(null);
    setPreviewUrl(null);
    setHasRemovedExistingImage(true);
    setFileUploadStatus("idle");
    setFileUploadError(null);
    clearFieldError("image");
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || submitLockRef.current) return;
    setGeneralError(null);
    setFieldErrors({});

    const errors: Record<string, string> = {};

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      errors.title = tVal("portfolioTitleRequired");
    } else if (trimmedTitle.length < MIN_PORTFOLIO_TITLE_LENGTH) {
      errors.title = tVal("portfolioTitleMinLength");
    } else if (trimmedTitle.length > MAX_PORTFOLIO_TITLE_LENGTH) {
      errors.title = tVal("portfolioTitleMaxLength");
    }

    if (description.trim().length > MAX_PORTFOLIO_DESC_LENGTH) {
      errors.description = tVal("portfolioDescMaxLength");
    }

    const hasValidImage =
      Boolean(selectedFile) ||
      (isEditing && Boolean(item?.image_url) && !hasRemovedExistingImage);

    if (!hasValidImage) {
      errors.image = tVal("portfolioImageRequired");
      setFileUploadStatus("error_upload_failed");
      setFileUploadError(tVal("portfolioImageRequired"));
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      focusFirstInvalidField(
        formRef.current,
        ["portfolio-title", "portfolio-description", "portfolio-image-input"],
        { requireAriaInvalid: true },
      );
      return;
    }

    const formData = new FormData();
    formData.append("title", trimmedTitle);
    formData.append("description", description.trim());
    formData.append("is_published", String(isPublished));

    if (selectedFile) {
      formData.append("image", selectedFile);
    } else if (item?.image_url && !hasRemovedExistingImage) {
      formData.append("image_url", item.image_url);
    }

    submitLockRef.current = true;
    try {
      setIsSubmitting(true);
      setFileUploadStatus("uploading");
      setFileUploadError(null);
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
          if (map.image) {
            setFileUploadStatus("error_upload_failed");
            setFileUploadError(map.image);
          }
          focusFirstInvalidField(
            formRef.current,
            ["portfolio-title", "portfolio-description", "portfolio-image-input"],
            { requireAriaInvalid: true },
          );
        }
        const msg = resolveUserFacingErrorMessage(result.error, locale, {
          domainMessage: result.error.message,
          fallback: t("feedback.genericError"),
        });
        setGeneralError(msg);
        if (!result.error.fieldErrors?.image) {
          setFileUploadStatus("error_upload_failed");
          setFileUploadError(msg);
        }
        return;
      }

      setFileUploadStatus("success");
      onSuccess?.(result.data);
    } catch (err: unknown) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "PortfolioForm.submit",
      });
      const msg = resolveUserFacingErrorMessage(err, locale, {
        fallback: t("feedback.genericError"),
      });
      setGeneralError(msg);
      setFileUploadStatus("error_upload_failed");
      setFileUploadError(msg);
    } finally {
      submitLockRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      noValidate
      className="min-w-0 space-y-5"
    >
      <RequiredFieldsLegend />

      {generalError && (
        <Alert variant="destructive">
          <AlertCircle className="size-4" />
          <AlertDescription>{generalError}</AlertDescription>
        </Alert>
      )}

      {/* 1. Project Title */}
      <div className="space-y-2">
        <Label htmlFor="portfolio-title" required className="text-sm font-medium">
          {t("titleLabel")}
        </Label>
        <Input
          id="portfolio-title"
          name="title"
          value={title}
          onChange={(e) => {
            setTitle(e.target.value);
            clearFieldError("title");
          }}
          placeholder={t("titlePlaceholder")}
          disabled={isSubmitting}
          aria-required="true"
          aria-invalid={Boolean(fieldErrors.title)}
          aria-describedby={
            fieldErrors.title ? "portfolio-title-error" : undefined
          }
        />
        <FormFieldError
          id="portfolio-title-error"
          message={fieldErrors.title}
        />
      </div>

      {/* 2. Project Description */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label htmlFor="portfolio-description" className="text-sm font-medium">
            {t("descriptionLabel")}
          </Label>
          <AiWritingTriggerButton
            fieldId="portfolio-description"
            isOpen={descAi.isOpen}
            onToggle={descAi.toggleOpen}
            canUndo={descAi.canUndo}
            onUndo={descAi.undoLastApply}
            disabled={isSubmitting}
          />
        </div>
        <Textarea
          id="portfolio-description"
          name="description"
          value={description}
          onChange={(e) => {
            setDescription(e.target.value);
            clearFieldError("description");
          }}
          placeholder={t("descriptionPlaceholder")}
          disabled={isSubmitting}
          rows={3}
          maxLength={MAX_PORTFOLIO_DESC_LENGTH}
          aria-invalid={Boolean(fieldErrors.description)}
          aria-describedby={
            fieldErrors.description ? "portfolio-description-error" : undefined
          }
        />
        {descAi.isOpen && (
          <DescriptionRefineToolbar
            fieldType="portfolio_description"
            targetLanguage={detectPredominantTextLanguage(description, locale)}
            locale={locale}
            currentTitle={title}
            currentDescription={description}
            categoryName={providerContext?.categoryName}
            specialization={providerContext?.specialization}
            skills={providerContext?.skills ?? []}
            maxChars={MAX_PORTFOLIO_DESC_LENGTH}
            disabled={isSubmitting}
            canExternalUndo={descAi.canUndo}
            onExternalUndo={descAi.undoLastApply}
            onApplyDescription={descAi.applyGeneratedText}
            onClose={() => descAi.setIsOpen(false)}
          />
        )}
        <div className="flex justify-between items-start gap-2">
          <div className="min-w-0 flex-1">
            <FormFieldError
              id="portfolio-description-error"
              message={fieldErrors.description}
            />
          </div>
          <span className="shrink-0 text-xs text-muted-foreground font-numeric">
            {description.length}/{MAX_PORTFOLIO_DESC_LENGTH}
          </span>
        </div>
      </div>

      {/* 3. Constrained Image Upload & Preview */}
      <div className="min-w-0 space-y-2">
        <Label
          htmlFor="portfolio-image-input"
          required
          className="text-sm font-medium"
        >
          {t("imageLabel")}
        </Label>

        <FileAttachmentField
          id="portfolio-image-input"
          inputRef={fileInputRef}
          accept={ALLOWED_PORTFOLIO_IMAGE_MIME_TYPES.join(",")}
          selectedFile={selectedFile}
          previewUrl={previewUrl}
          previewAlt={t("imagePreviewAlt")}
          existingFileLabel={item?.title || tUpload("attachedFileFallback")}
          status={fileUploadStatus}
          statusMessage={fileUploadError ?? fieldErrors.image ?? null}
          hintText={t("imageHint")}
          disabled={isSubmitting}
          replaceLabel={t("changeImage")}
          removeLabel={t("removeImage")}
          onFileSelect={handleFileChange}
          onRemove={handleRemoveImage}
        />
      </div>

      {/* 4. Publish / Draft Toggle */}
      <div className="flex items-center justify-between gap-3 rounded-lg border border-border p-3.5 bg-surface/40">
        <div className="min-w-0 space-y-0.5 pe-2">
          <Label
            htmlFor="portfolio-published"
            className="text-sm font-medium cursor-pointer"
          >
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
      <div className="flex flex-wrap items-center justify-end gap-2.5 pt-3 border-t border-border">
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
