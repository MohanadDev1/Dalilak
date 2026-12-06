"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { Flag } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import type { Locale } from "@/types";
import type { SafetyReportTargetType } from "@/types/dispute";

const loadSafetyReportModal = () =>
  import("./safety-report-dialog-content").then(
    (mod) => mod.SafetyReportDialogModal,
  );

const LazySafetyReportDialogModal = dynamic(loadSafetyReportModal, {
  ssr: false,
});

export interface SafetyReportDialogProps {
  targetType: SafetyReportTargetType;
  targetId?: string | null;
  locale: Locale;
  className?: string;
}

/**
 * Subtle, non-dominant general safety reporting dialog trigger (WP05).
 * Lazily loads the Radix Dialog, Select, and Server Action form strictly when
 * the user clicks (or hovers/focuses) the report button so public service and
 * provider detail pages ship ~0 KB of reporting dialog overhead on initial load.
 */
export function SafetyReportDialog({
  targetType,
  targetId = null,
  locale,
  className,
}: SafetyReportDialogProps) {
  const t = useTranslations("SafetyReports");
  const [open, setOpen] = React.useState(false);
  const [hasRequestedModal, setHasRequestedModal] = React.useState(false);

  const prefetchModal = React.useCallback(() => {
    void loadSafetyReportModal();
  }, []);

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onPointerEnter={prefetchModal}
        onFocus={prefetchModal}
        onClick={() => {
          setHasRequestedModal(true);
          setOpen(true);
        }}
        className={
          className ??
          "gap-1.5 text-xs text-muted-foreground hover:text-foreground h-8 px-2.5"
        }
        data-safety-report-trigger="true"
      >
        <Flag className="size-3.5" aria-hidden="true" />
        <span>{t("triggerLabel")}</span>
      </Button>

      {(hasRequestedModal || open) && (
        <LazySafetyReportDialogModal
          open={open}
          onOpenChange={setOpen}
          targetType={targetType}
          targetId={targetId}
          locale={locale}
        />
      )}
    </>
  );
}
