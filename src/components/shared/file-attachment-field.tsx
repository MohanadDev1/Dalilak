"use client";

import * as React from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileText,
  FileWarning,
  ImageIcon,
  Loader2,
  RefreshCw,
  Trash2,
  UploadCloud,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type FileUploadStatus =
  | "idle"
  | "selected"
  | "uploading"
  | "success"
  | "error_invalid_type"
  | "error_too_large"
  | "error_upload_failed";

export interface FileAttachmentFieldProps {
  id: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  accept: string;
  selectedFile?: File | null;
  previewUrl?: string | null;
  previewAlt?: string;
  existingFileLabel?: string;
  status: FileUploadStatus;
  statusMessage?: string | null;
  hintText?: string;
  disabled?: boolean;
  allowPdf?: boolean;
  openPdfLabel?: string;
  removeLabel?: string;
  replaceLabel?: string;
  chooseFileLabel?: string;
  onFileSelect: (file: File | null) => void;
  onRemove: () => void;
  previewTestAttr?: string;
  className?: string;
}

function formatReadableBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

/**
 * Reusable, responsive, aspect-ratio-safe image & attachment upload field (T-063).
 *
 * - Renders image previews strictly inside a fixed-height responsive frame
 *   (`h-44 sm:h-52`, `object-contain`) so tall screenshots or large camera
 *   photos never distort page layout, cause horizontal overflow, or push form
 *   submit buttons off-screen.
 * - Provides explicit Replace and Remove controls with guaranteed input reset
 *   so removed/outdated files can never be submitted accidentally.
 * - Visualizes all 7 upload states inline right beside the upload control:
 *   idle, selected, uploading, success, invalid file type, file too large, and
 *   upload failed.
 */
export function FileAttachmentField({
  id,
  inputRef: externalInputRef,
  accept,
  selectedFile = null,
  previewUrl = null,
  previewAlt,
  existingFileLabel,
  status,
  statusMessage,
  hintText,
  disabled = false,
  allowPdf = false,
  openPdfLabel,
  removeLabel,
  replaceLabel,
  chooseFileLabel,
  onFileSelect,
  onRemove,
  previewTestAttr,
  className,
}: FileAttachmentFieldProps) {
  const tUpload = useTranslations("Common.fileUpload");
  const internalInputRef = React.useRef<HTMLInputElement | null>(null);
  const fileInputRef = externalInputRef ?? internalInputRef;

  const [isDragging, setIsDragging] = React.useState(false);

  const isUploading = status === "uploading";
  const isDisabled = disabled || isUploading;
  const isError =
    status === "error_invalid_type" ||
    status === "error_too_large" ||
    status === "error_upload_failed";

  const isPdfSelected =
    allowPdf &&
    Boolean(selectedFile) &&
    selectedFile?.type.toLowerCase() === "application/pdf";

  const hasPreview = Boolean(selectedFile || previewUrl);
  const displayFileName =
    selectedFile?.name || existingFileLabel || tUpload("attachedFileFallback");
  const displayFileSize = selectedFile
    ? formatReadableBytes(selectedFile.size)
    : null;

  const triggerFilePicker = () => {
    if (isDisabled) return;
    fileInputRef.current?.click();
  };

  const handleInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    // Reset native input immediately so re-selecting the same filename works reliably
    event.target.value = "";
    if (!file) {
      return;
    }
    onFileSelect(file);
  };

  const handleDragOver = (event: React.DragEvent) => {
    event.preventDefault();
    if (!isDisabled) {
      setIsDragging(true);
    }
  };

  const handleDragLeave = (event: React.DragEvent) => {
    event.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (event: React.DragEvent) => {
    event.preventDefault();
    setIsDragging(false);
    if (isDisabled) return;
    const droppedFile = event.dataTransfer.files?.[0] ?? null;
    if (droppedFile) {
      onFileSelect(droppedFile);
    }
  };

  const handleRemoveClick = () => {
    if (isDisabled) return;
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
    onRemove();
  };

  const errorHeading =
    status === "error_invalid_type"
      ? tUpload("stateInvalidType")
      : status === "error_too_large"
        ? tUpload("stateTooLarge")
        : tUpload("stateUploadFailed");

  const ErrorIcon =
    status === "error_invalid_type"
      ? FileWarning
      : status === "error_too_large"
        ? AlertTriangle
        : AlertCircle;

  return (
    <div
      data-file-upload-field="true"
      data-field-container="true"
      data-upload-status={status}
      className={cn("w-full max-w-full min-w-0 scroll-mt-28 space-y-2.5", className)}
    >
      <input
        ref={fileInputRef}
        id={id}
        type="file"
        accept={accept}
        onChange={handleInputChange}
        disabled={isDisabled}
        aria-invalid={isError || undefined}
        className="sr-only"
      />

      {hasPreview ? (
        <div
          data-file-attachment-preview="true"
          {...(previewTestAttr ? { [previewTestAttr]: "true" } : {})}
          className={cn(
            "relative w-full max-w-full min-w-0 overflow-hidden rounded-xl border transition-colors",
            status === "error_upload_failed"
              ? "border-destructive/50 bg-destructive-subtle/20"
              : status === "success"
                ? "border-success/45 bg-success-subtle/20"
                : "border-brand/40 bg-surface/75",
          )}
        >
          {/* Uploading progress rail */}
          {isUploading ? (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 z-20 h-[3px] overflow-hidden bg-brand/15"
            >
              <div className="dalilak-indeterminate-bar h-full w-2/5 rounded-full bg-gradient-to-r rtl:bg-gradient-to-l from-transparent via-brand to-accent" />
            </div>
          ) : null}

          {/* Header Bar: Status Badge + Truncated File Name & Size */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/75 bg-card/85 px-3 py-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              {isPdfSelected ? (
                <FileText
                  className="size-4 shrink-0 text-brand"
                  aria-hidden="true"
                />
              ) : (
                <ImageIcon
                  className="size-4 shrink-0 text-brand"
                  aria-hidden="true"
                />
              )}
              <span
                title={displayFileName}
                className="min-w-0 truncate text-xs font-semibold text-foreground"
              >
                {displayFileName}
              </span>
              {displayFileSize ? (
                <span
                  dir="ltr"
                  className="font-numeric shrink-0 rounded bg-surface px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
                >
                  {displayFileSize}
                </span>
              ) : null}
            </div>

            <Badge
              variant={
                isUploading
                  ? "secondary"
                  : status === "success"
                    ? "success"
                    : status === "error_upload_failed"
                      ? "destructive"
                      : "outline"
              }
              className="shrink-0 gap-1 text-[10px]"
            >
              {isUploading ? (
                <>
                  <Loader2
                    className="size-3 animate-spin motion-reduce:animate-none"
                    aria-hidden="true"
                  />
                  <span>{tUpload("stateUploading")}</span>
                </>
              ) : status === "success" ? (
                <>
                  <CheckCircle2 className="size-3" aria-hidden="true" />
                  <span>{tUpload("stateSuccess")}</span>
                </>
              ) : status === "error_upload_failed" ? (
                <>
                  <AlertCircle className="size-3" aria-hidden="true" />
                  <span>{tUpload("stateUploadFailed")}</span>
                </>
              ) : (
                <>
                  <CheckCircle2
                    className="size-3 text-brand"
                    aria-hidden="true"
                  />
                  <span>{tUpload("stateSelected")}</span>
                </>
              )}
            </Badge>
          </div>

          {/* Constrained Preview Stage */}
          <div className="p-2.5 sm:p-3">
            {isPdfSelected ? (
              <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-border/80 bg-card p-3 text-xs">
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand-subtle text-brand">
                    <FileText className="size-4.5" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-foreground">
                      {displayFileName}
                    </p>
                    {displayFileSize ? (
                      <p
                        dir="ltr"
                        className="font-numeric text-[11px] text-muted-foreground text-start"
                      >
                        PDF · {displayFileSize}
                      </p>
                    ) : null}
                  </div>
                </div>

                {previewUrl ? (
                  <a
                    href={previewUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-brand/35 bg-brand-subtle/75 px-2.5 py-1.5 text-xs font-semibold text-brand-text transition-colors hover:bg-brand-subtle"
                  >
                    <span>{openPdfLabel ?? tUpload("openPdfPreview")}</span>
                    <ExternalLink className="size-3.5" aria-hidden="true" />
                  </a>
                ) : null}
              </div>
            ) : previewUrl ? (
              <div
                data-attachment-preview-frame="true"
                className="relative flex h-44 sm:h-52 w-full max-w-full items-center justify-center overflow-hidden rounded-lg border border-border/80 bg-background/90 p-2"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={previewUrl}
                  alt={previewAlt ?? displayFileName}
                  className="max-h-full max-w-full h-auto w-auto rounded object-contain"
                />

                {isUploading ? (
                  <div
                    role="status"
                    aria-live="polite"
                    className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/75 backdrop-blur-[2px] text-xs font-semibold text-foreground"
                  >
                    <Loader2
                      className="size-5 animate-spin text-brand motion-reduce:animate-none"
                      aria-hidden="true"
                    />
                    <span>{tUpload("stateUploading")}</span>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Explicit Replace & Remove Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/75 bg-card/75 px-3 py-2">
            <span className="text-[11px] text-muted-foreground">
              {isUploading
                ? tUpload("uploadingHint")
                : tUpload("readyToSubmitHint")}
            </span>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isDisabled}
                onClick={triggerFilePicker}
                data-attachment-replace="true"
                className="h-8 gap-1.5 px-2.5 text-xs"
              >
                <RefreshCw className="size-3.5" aria-hidden="true" />
                <span>{replaceLabel ?? tUpload("replaceButton")}</span>
              </Button>

              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={isDisabled}
                onClick={handleRemoveClick}
                data-attachment-remove="true"
                className="h-8 gap-1.5 px-2.5 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
              >
                <Trash2 className="size-3.5" aria-hidden="true" />
                <span>{removeLabel ?? tUpload("removeButton")}</span>
              </Button>
            </div>
          </div>
        </div>
      ) : (
        /* Empty / No-File-Selected Dropzone */
        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={cn(
            "flex w-full max-w-full min-w-0 flex-col items-center justify-center gap-2.5 rounded-xl border-2 border-dashed px-4 py-5 text-center transition-colors",
            isDragging
              ? "border-brand bg-brand-subtle/60"
              : isError
                ? "border-destructive/65 bg-destructive-subtle/30"
                : "border-border/90 bg-surface/45 hover:border-brand/50 hover:bg-surface/75",
            isDisabled && "opacity-65 pointer-events-none",
          )}
        >
          <div
            aria-hidden="true"
            className={cn(
              "flex size-10 items-center justify-center rounded-full border shadow-2xs",
              isError
                ? "border-destructive/30 bg-destructive/10 text-destructive"
                : "border-brand/25 bg-card text-brand",
            )}
          >
            {isError ? (
              <ErrorIcon className="size-5" />
            ) : (
              <UploadCloud className="size-5" />
            )}
          </div>

          <div className="space-y-1 max-w-full">
            <p className="text-xs sm:text-sm font-semibold text-foreground">
              {isDragging
                ? tUpload("dropHereActive")
                : tUpload("noFileSelectedTitle")}
            </p>
            {hintText ? (
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                {hintText}
              </p>
            ) : null}
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isDisabled}
            onClick={triggerFilePicker}
            data-attachment-choose="true"
            className="h-8.5 gap-1.5 px-3.5 text-xs bg-card"
          >
            <UploadCloud className="size-3.5 text-brand" aria-hidden="true" />
            <span>{chooseFileLabel ?? tUpload("chooseFileButton")}</span>
          </Button>
        </div>
      )}

      {/* Inline Status / Validation Error Feedback (Always directly beneath upload control) */}
      {isError && statusMessage ? (
        <div
          role="alert"
          data-file-upload-error={status}
          className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-destructive/45 bg-destructive-subtle/80 px-3 py-2.5 text-xs text-destructive-subtle-foreground"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <ErrorIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <div className="min-w-0 space-y-0.5">
              <p className="font-bold">{errorHeading}</p>
              <p className="leading-relaxed text-foreground/90">
                {statusMessage}
              </p>
            </div>
          </div>

          {!isDisabled ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={triggerFilePicker}
              className="h-7 shrink-0 border-destructive/35 bg-card px-2.5 text-[11px] text-foreground hover:bg-surface"
            >
              {tUpload("chooseAnotherButton")}
            </Button>
          ) : null}
        </div>
      ) : null}

      {status === "success" && statusMessage && !hasPreview ? (
        <div
          role="status"
          aria-live="polite"
          data-file-upload-success="true"
          className="flex items-start gap-2 rounded-xl border border-success/40 bg-success-subtle/70 px-3 py-2.5 text-xs text-success-subtle-foreground"
        >
          <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span className="leading-relaxed font-medium">{statusMessage}</span>
        </div>
      ) : null}
    </div>
  );
}
