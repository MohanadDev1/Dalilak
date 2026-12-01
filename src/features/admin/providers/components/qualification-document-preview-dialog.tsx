"use client";

import * as React from "react";
import {
  AlertCircle,
  Clock,
  ExternalLink,
  FileText,
  Loader2,
  ShieldCheck,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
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
import type { Locale } from "@/types";
import { previewAdminQualificationDocumentAction } from "../actions/provider-review-actions";
import type { AdminQualificationDocumentPreview } from "../types";

export interface QualificationDocumentPreviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  qualificationId: string | null;
  qualificationTitle: string;
  locale: Locale;
}

/**
 * Ephemeral server-signed document preview dialog for administrators holding
 * `providers:read`. Signed URLs live strictly in transient client state while
 * open, are never persisted, and expire after 5 minutes.
 */
export function QualificationDocumentPreviewDialog({
  open,
  onOpenChange,
  qualificationId,
  qualificationTitle,
  locale,
}: QualificationDocumentPreviewDialogProps) {
  const t = useTranslations("AdminProviders");
  const [loading, setLoading] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [preview, setPreview] =
    React.useState<AdminQualificationDocumentPreview | null>(null);

  React.useEffect(() => {
    if (!open || !qualificationId) {
      setPreview(null);
      setErrorMsg(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    setPreview(null);

    void previewAdminQualificationDocumentAction(qualificationId, locale)
      .then((res) => {
        if (cancelled) return;
        if (!res.success) {
          setErrorMsg(res.error.message || t("documentPreview.errorFallback"));
          return;
        }
        setPreview(res.data);
      })
      .catch(() => {
        if (!cancelled) {
          setErrorMsg(t("documentPreview.errorFallback"));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [locale, open, qualificationId, t]);

  const expiryMinutes = preview
    ? Math.max(1, Math.round(preview.expiresInSeconds / 60))
    : 5;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <div className="flex size-8 items-center justify-center rounded-lg bg-info-subtle text-info-subtle-foreground">
              <FileText className="size-4" aria-hidden="true" />
            </div>
            <DialogTitle className="text-base">
              {t("documentPreview.title")}
            </DialogTitle>
          </div>
          <DialogDescription className="text-xs">
            {qualificationTitle}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="size-3.5 text-primary" aria-hidden="true" />
              <span>
                {t("documentPreview.ephemeralNotice", {
                  minutes: expiryMinutes,
                })}
              </span>
            </span>
            {preview && (
              <Badge variant="outline" className="font-mono text-[10px]">
                <Clock className="me-1 size-3" aria-hidden="true" />
                {preview.fileName}
              </Badge>
            )}
          </div>

          {loading && (
            <div className="flex min-h-64 flex-col items-center justify-center gap-2 rounded-lg border border-border/70 bg-surface/50 p-8 text-center">
              <Loader2 className="size-6 animate-spin text-primary" />
              <p className="text-xs text-muted-foreground">
                {t("documentPreview.loading")}
              </p>
            </div>
          )}

          {errorMsg && !loading && (
            <Alert variant="destructive">
              <AlertCircle className="size-4" />
              <AlertDescription className="text-xs">{errorMsg}</AlertDescription>
            </Alert>
          )}

          {preview && !loading && (
            <div className="overflow-hidden rounded-lg border border-border bg-background">
              {preview.mimeType === "application/pdf" ? (
                <iframe
                  src={preview.signedUrl}
                  title={preview.fileName}
                  className="h-[60vh] w-full bg-white"
                />
              ) : (
                <div className="flex max-h-[60vh] items-center justify-center overflow-auto bg-muted/20 p-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={preview.signedUrl}
                    alt={preview.fileName}
                    className="max-h-[56vh] w-auto rounded-md object-contain"
                  />
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="gap-2 pt-2">
          {preview && (
            <Button asChild variant="outline" size="sm" className="gap-1.5">
              <a
                href={preview.signedUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink className="size-3.5" aria-hidden="true" />
                <span>{t("actions.openInNewTab")}</span>
              </a>
            </Button>
          )}
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            {t("actions.closePreview")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
