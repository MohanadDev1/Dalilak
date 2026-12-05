"use client";

import * as React from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Info,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { Locale } from "@/types";
import type {
  UserTrustCenterData,
  UserTrustViolationItem,
} from "@/types/trust";
import { requestTrustViolationAppealAction } from "../actions";
import { resolveProgressiveEnforcementTier } from "../trust-engine";

export interface UserTrustCenterProps {
  initialData: UserTrustCenterData;
  locale: Locale;
}

function formatDate(iso: string | null, locale: Locale): string {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat(locale === "ar" ? "ar-YE" : "en-US", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function UserTrustCenter({
  initialData,
  locale,
}: UserTrustCenterProps) {
  const t = useTranslations("TrustCenter");
  const [data, setData] = React.useState<UserTrustCenterData>(initialData);
  const [appealTargetId, setAppealTargetId] = React.useState<string | null>(
    null,
  );
  const [appealReason, setAppealReason] = React.useState("");
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [feedback, setFeedback] = React.useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const tier = resolveProgressiveEnforcementTier(data.activePoints, {
    normalMax: data.thresholds?.normal_max ?? 9,
    warningMax: data.thresholds?.warning_max ?? 19,
    targetedRestrictionMax: data.thresholds?.targeted_restriction_max ?? 39,
    transactionRestrictionMax:
      data.thresholds?.transaction_restriction_max ?? 59,
    temporarySuspensionMax: data.thresholds?.temporary_suspension_max ?? 79,
    elevatedReviewMin: data.thresholds?.elevated_review_min ?? 80,
  });

  const activeRestrictions = data.restrictions.filter((r) => r.isActive);

  const isAppealable = (v: UserTrustViolationItem): boolean => {
    if (v.entryKind !== "violation") return false;
    if (v.appealStatus !== "none") return false;
    if (!v.appealEligibleUntil) return false;
    return Date.now() <= Date.parse(v.appealEligibleUntil);
  };

  const handleSubmitAppeal = async (
    event: React.FormEvent,
    entryId: string,
  ) => {
    event.preventDefault();
    if (isSubmitting) return;
    setFeedback(null);
    setIsSubmitting(true);
    try {
      const res = await requestTrustViolationAppealAction(
        { entryId, appealReason: appealReason.trim() },
        locale,
      );
      if (!res.success) {
        setFeedback({ type: "error", message: res.error.message });
        return;
      }
      setData(res.data);
      setAppealReason("");
      setAppealTargetId(null);
      setFeedback({
        type: "success",
        message: t("feedback.appealSubmittedSuccess"),
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-w-0 space-y-6" data-user-trust-center="true">
      <div className="space-y-1">
        <div className="flex items-center gap-2 text-primary">
          <ShieldCheck className="size-5 shrink-0" aria-hidden="true" />
          <h1 className="text-xl font-bold text-foreground sm:text-2xl">
            {t("pageTitle")}
          </h1>
        </div>
        <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
          {t("pageSubtitle")}
        </p>
      </div>

      {feedback && (
        <Alert variant={feedback.type === "error" ? "destructive" : "success"}>
          {feedback.type === "success" ? (
            <CheckCircle2 className="size-4" aria-hidden="true" />
          ) : (
            <AlertCircle className="size-4" aria-hidden="true" />
          )}
          <AlertDescription className="text-xs">{feedback.message}</AlertDescription>
        </Alert>
      )}

      {/* Account Standing & Separate Dimensions Overview */}
      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="border-border/80">
          <CardHeader className="pb-2">
            <CardDescription className="text-xs">
              {t("standing.label")}
            </CardDescription>
            <CardTitle className="text-base font-bold">
              {t(`standing.tiers.${tier}`)}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {t(`standing.tierDesc.${tier}`)}
          </CardContent>
        </Card>

        <Card className="border-border/80">
          <CardHeader className="pb-2">
            <CardDescription className="text-xs">
              {t("standing.activePointsLabel")}
            </CardDescription>
            <CardTitle className="text-2xl font-bold font-numeric">
              {data.activePoints}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {t("standing.activePointsNote")}
          </CardContent>
        </Card>

        <Card className="border-border/80">
          <CardHeader className="pb-2">
            <CardDescription className="text-xs">
              {t("standing.activeRestrictionsLabel")}
            </CardDescription>
            <CardTitle className="text-2xl font-bold font-numeric">
              {activeRestrictions.length}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {t("standing.obligationsPreservedNote")}
          </CardContent>
        </Card>
      </div>

      {/* Ongoing Obligations Protection Notice */}
      <Alert className="border-primary/25 bg-primary/5">
        <Info className="size-4 text-primary" aria-hidden="true" />
        <AlertTitle className="text-xs font-semibold">
          {t("obligationsBanner.title")}
        </AlertTitle>
        <AlertDescription className="text-xs leading-relaxed">
          {t("obligationsBanner.description")}
        </AlertDescription>
      </Alert>

      {/* Active Restrictions */}
      <Card className="border-border/80">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <ShieldAlert className="size-4 text-warning" aria-hidden="true" />
            <span>{t("restrictions.title")}</span>
          </CardTitle>
          <CardDescription className="text-xs">
            {t("restrictions.description")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          {activeRestrictions.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border/80 bg-muted/20 py-5 text-center text-muted-foreground">
              {t("restrictions.noneActive")}
            </p>
          ) : (
            activeRestrictions.map((r) => (
              <div
                key={r.id}
                className="rounded-lg border border-warning/45 bg-warning-subtle/20 p-3.5 space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-foreground">
                    {t(`restrictions.types.${r.restrictionType}`)}
                  </span>
                  <Badge variant="outline" className="text-[11px] font-numeric">
                    <Clock className="size-3 me-1" aria-hidden="true" />
                    {r.expiresAt
                      ? t("restrictions.expiresAt", {
                          date: formatDate(r.expiresAt, locale),
                        })
                      : t("restrictions.requiresReview")}
                  </Badge>
                </div>
                <p className="text-foreground/90 leading-relaxed">
                  {r.reasonVisible}
                </p>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {/* Confirmed Violations & Auditable Reversals Ledger */}
      <Card className="border-border/80">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-semibold">
            {t("violations.title")}
          </CardTitle>
          <CardDescription className="text-xs">
            {t("violations.description")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          {data.violations.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border/80 bg-muted/20 py-6 text-center text-muted-foreground">
              {t("violations.empty")}
            </p>
          ) : (
            data.violations.map((v) => {
              const canAppeal = isAppealable(v);
              return (
                <div
                  key={v.id}
                  className="rounded-lg border border-border/75 bg-background/70 p-3.5 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-foreground">
                        {v.caseCode}
                      </span>
                      <Badge
                        variant={
                          v.entryKind === "reversal" ? "secondary" : "outline"
                        }
                        className="text-[11px] font-numeric"
                      >
                        {v.points > 0 ? `+${v.points}` : v.points}{" "}
                        {t("violations.pointsUnit")}
                      </Badge>
                      <Badge variant="secondary" className="text-[10px]">
                        {t(`violations.categories.${v.violationCategory}`)}
                      </Badge>
                    </div>
                    <span className="text-[11px] text-muted-foreground font-numeric">
                      {formatDate(v.effectiveAt, locale)}
                    </span>
                  </div>

                  <p className="leading-relaxed text-foreground/90 whitespace-pre-line">
                    {v.participantVisibleReason}
                  </p>

                  {v.expiresAt && v.entryKind === "violation" && (
                    <p className="text-[11px] text-muted-foreground font-numeric">
                      {t("violations.expiresLabel")}:{" "}
                      {formatDate(v.expiresAt, locale)}
                    </p>
                  )}

                  {v.appealStatus !== "none" && (
                    <div className="rounded-md border border-info/35 bg-info-subtle/25 p-2 text-[11px] space-y-1">
                      <span className="font-semibold text-foreground">
                        {t(`violations.appealStatuses.${v.appealStatus}`)}
                      </span>
                      {v.appealDecisionNote && (
                        <p className="text-muted-foreground">
                          {v.appealDecisionNote}
                        </p>
                      )}
                    </div>
                  )}

                  {canAppeal && appealTargetId !== v.id && (
                    <div className="flex justify-end pt-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setAppealTargetId(v.id)}
                        className="h-7 gap-1 text-xs"
                      >
                        <RotateCcw className="size-3" aria-hidden="true" />
                        <span>{t("violations.requestAppealButton")}</span>
                      </Button>
                    </div>
                  )}

                  {canAppeal && appealTargetId === v.id && (
                    <form
                      onSubmit={(e) => void handleSubmitAppeal(e, v.id)}
                      className="space-y-2 border-t border-border/60 pt-2"
                    >
                      <Label className="text-xs">
                        {t("violations.appealReasonLabel")}
                      </Label>
                      <Textarea
                        rows={3}
                        minLength={15}
                        maxLength={2000}
                        required
                        disabled={isSubmitting}
                        value={appealReason}
                        onChange={(e) => setAppealReason(e.target.value)}
                        placeholder={t("violations.appealReasonPlaceholder")}
                        className="text-xs"
                      />
                      <div className="flex justify-end gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={isSubmitting}
                          onClick={() => setAppealTargetId(null)}
                        >
                          {t("violations.cancelButton")}
                        </Button>
                        <Button
                          type="submit"
                          size="sm"
                          disabled={isSubmitting}
                        >
                          {t("violations.submitAppealButton")}
                        </Button>
                      </div>
                    </form>
                  )}
                </div>
              );
            })
          )}
        </CardContent>
      </Card>
    </div>
  );
}
