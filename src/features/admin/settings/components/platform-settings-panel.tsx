"use client";

import * as React from "react";
import {
  AlertCircle,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  History,
  Info,
  Lock,
  Save,
  Server,
  ShieldCheck,
} from "lucide-react";
import { useTranslations } from "next-intl";

import {
  FormFieldError,
  RequiredFieldsLegend,
} from "@/components/shared/form-field-error";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { focusFirstInvalidField } from "@/lib/form-validation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import { updateRequestAutoCancelDaysAction } from "../actions/settings-actions";
import {
  createRequestAutoCancelSettingSchema,
  MAX_REQUEST_AUTO_CANCEL_DAYS,
  MIN_REQUEST_AUTO_CANCEL_DAYS,
  PRESET_REQUEST_AUTO_CANCEL_DAYS,
  type RequestAutoCancelPolicySnapshot,
} from "../lib/request-expiration-policy";

export interface PlatformSettingsPanelProps {
  initialData: RequestAutoCancelPolicySnapshot;
  locale: Locale;
}

function formatDateTime(isoDate: string | null, locale: Locale): string {
  if (!isoDate) return "";
  try {
    const date = new Date(isoDate);
    if (Number.isNaN(date.getTime())) return isoDate;
    return new Intl.DateTimeFormat(locale === "ar" ? "ar-YE" : "en-US", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(date);
  } catch {
    return isoDate;
  }
}

export function PlatformSettingsPanel({
  initialData,
  locale,
}: PlatformSettingsPanelProps) {
  const t = useTranslations("AdminSettings");
  const [snapshot, setSnapshot] =
    React.useState<RequestAutoCancelPolicySnapshot>(initialData);
  const [daysInput, setDaysInput] = React.useState<string>(
    String(initialData.expirationDays),
  );
  const [fieldError, setFieldError] = React.useState<string | null>(null);
  const [statusFeedback, setStatusFeedback] = React.useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [isSaving, setIsSaving] = React.useState(false);

  const formRef = React.useRef<HTMLFormElement | null>(null);

  React.useEffect(() => {
    setSnapshot(initialData);
    setDaysInput(String(initialData.expirationDays));
  }, [initialData]);

  const parsedDraftDays = Number(daysInput.trim());
  const isDirty =
    Number.isInteger(parsedDraftDays) &&
    parsedDraftDays !== snapshot.expirationDays;

  const isEditingDisabled =
    !snapshot.canEdit || snapshot.migrationPending || isSaving;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isEditingDisabled) return;

    setStatusFeedback(null);

    const schema = createRequestAutoCancelSettingSchema({
      required: t("validation.daysRequired"),
      integer: t("validation.daysInteger"),
      min: t("validation.daysMin", { min: MIN_REQUEST_AUTO_CANCEL_DAYS }),
      max: t("validation.daysMax", { max: MAX_REQUEST_AUTO_CANCEL_DAYS }),
    });

    const parsed = schema.safeParse({ days: daysInput });
    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message ?? t("validation.daysRequired");
      setFieldError(msg);
      focusFirstInvalidField(formRef.current, ["setting-auto-cancel-days"], {
        requireAriaInvalid: true,
      });
      return;
    }

    setFieldError(null);
    setIsSaving(true);

    try {
      const res = await updateRequestAutoCancelDaysAction(
        { days: parsed.data.days },
        locale,
      );

      if (!res.success) {
        const nextFieldError = res.error.fieldErrors?.days?.[0] ?? null;
        if (nextFieldError) {
          setFieldError(nextFieldError);
          focusFirstInvalidField(
            formRef.current,
            ["setting-auto-cancel-days"],
            { requireAriaInvalid: true },
          );
        }
        setStatusFeedback({
          type: "error",
          message: res.error.message,
        });
        return;
      }

      setSnapshot(res.data);
      setDaysInput(String(res.data.expirationDays));
      setStatusFeedback({
        type: "success",
        message: t("feedback.saveSuccess", { days: res.data.expirationDays }),
      });
    } catch {
      setStatusFeedback({
        type: "error",
        message: t("feedback.saveError"),
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-6" data-admin-settings-panel="true">
      {/* Page Header */}
      <div className="flex flex-col gap-3 border-b border-border/80 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className="border-primary/35 bg-primary/10 text-[11px] font-semibold text-primary"
            >
              <ShieldCheck className="me-1 size-3" aria-hidden="true" />
              {t("securityBadge")}
            </Badge>
            <Badge
              variant="secondary"
              className="font-mono text-[10px] text-muted-foreground"
            >
              {snapshot.settingKey}
            </Badge>
          </div>
          <h2 className="font-heading text-xl font-bold tracking-tight text-foreground sm:text-2xl">
            {t("pageTitle")}
          </h2>
          <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground sm:text-sm">
            {t("pageSubtitle")}
          </p>
        </div>

        <div className="rounded-xl border border-brand/30 bg-emerald-card-gradient px-4 py-3 text-start shadow-2xs">
          <span className="block text-[11px] font-medium text-muted-foreground">
            {t("currentPolicyLabel")}
          </span>
          <div className="mt-0.5 flex items-baseline gap-1.5">
            <span
              className="font-heading text-2xl font-bold text-foreground font-numeric"
              data-current-expiration-days={snapshot.expirationDays}
            >
              {snapshot.expirationDays}
            </span>
            <span className="text-xs font-semibold text-primary">
              {t("daysUnit")}
            </span>
            {snapshot.isDefaultFallback && (
              <Badge variant="secondary" className="ms-1 text-[10px]">
                {t("defaultBadge")}
              </Badge>
            )}
          </div>
        </div>
      </div>

      {/* Pre-migration Notice (non-crashing read-only fallback) */}
      {snapshot.migrationPending && (
        <Alert className="border-warning/40 bg-warning-subtle/40 text-foreground">
          <AlertTriangle className="size-4 text-warning" aria-hidden="true" />
          <AlertTitle className="text-sm font-semibold">
            {t("migrationPendingTitle")}
          </AlertTitle>
          <AlertDescription className="text-xs leading-relaxed text-foreground/90">
            {t("migrationPendingDesc", { days: snapshot.defaultDays })}
          </AlertDescription>
        </Alert>
      )}

      {/* Read-Only Permission Notice */}
      {!snapshot.canEdit && (
        <Alert className="border-border bg-muted/50">
          <Lock className="size-4 text-muted-foreground" aria-hidden="true" />
          <AlertTitle className="text-sm font-semibold">
            {t("readOnlyTitle")}
          </AlertTitle>
          <AlertDescription className="text-xs leading-relaxed">
            {t("readOnlyDesc")}
          </AlertDescription>
        </Alert>
      )}

      {/* Live Read-Only Impact Overview Cards */}
      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="border border-border/85 bg-emerald-card-gradient shadow-2xs">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t("metrics.activePeriodTitle")}
            </CardTitle>
            <div className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <CalendarClock className="size-4" aria-hidden="true" />
            </div>
          </CardHeader>
          <CardContent>
            <p className="font-heading text-2xl font-bold text-foreground font-numeric">
              {t("daysValue", { days: snapshot.expirationDays })}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {snapshot.updatedAt
                ? t("metrics.lastUpdatedAt", {
                    date: formatDateTime(snapshot.updatedAt, locale),
                  })
                : t("metrics.usingDefaultPolicy", {
                    days: snapshot.defaultDays,
                  })}
            </p>
          </CardContent>
        </Card>

        <Card className="border border-border/85 bg-emerald-card-gradient shadow-2xs">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t("metrics.pendingRequestsTitle")}
            </CardTitle>
            <div className="flex size-8 items-center justify-center rounded-lg bg-info-subtle text-info-subtle-foreground">
              <Clock className="size-4" aria-hidden="true" />
            </div>
          </CardHeader>
          <CardContent>
            <p className="font-heading text-2xl font-bold text-foreground font-numeric">
              {snapshot.pendingRequestsCount}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {t("metrics.pendingRequestsDesc")}
            </p>
          </CardContent>
        </Card>

        <Card className="border border-border/85 bg-emerald-card-gradient shadow-2xs">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t("metrics.eligibleNowTitle")}
            </CardTitle>
            <div
              className={cn(
                "flex size-8 items-center justify-center rounded-lg",
                snapshot.currentlyExpiredPendingCount > 0
                  ? "bg-warning-subtle text-warning-subtle-foreground"
                  : "bg-success-subtle text-success-subtle-foreground",
              )}
            >
              <AlertCircle className="size-4" aria-hidden="true" />
            </div>
          </CardHeader>
          <CardContent>
            <p className="font-heading text-2xl font-bold text-foreground font-numeric">
              {snapshot.currentlyExpiredPendingCount}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {t("metrics.eligibleNowDesc", { days: snapshot.expirationDays })}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Main Configuration Form & Policy Safeguards Grid */}
      <div className="grid gap-6 lg:grid-cols-12 items-start">
        {/* Configuration Form */}
        <Card className="lg:col-span-7 border border-border/85 bg-surface shadow-xs">
          <CardHeader className="border-b border-border/60 pb-4">
            <CardTitle className="text-base font-bold text-foreground">
              {t("form.cardTitle")}
            </CardTitle>
            <CardDescription className="text-xs leading-relaxed">
              {t("form.cardDescription")}
            </CardDescription>
          </CardHeader>

          <CardContent className="pt-5">
            <form
              ref={formRef}
              onSubmit={handleSubmit}
              noValidate
              className="space-y-5"
            >
              <RequiredFieldsLegend />

              {statusFeedback && (
                <Alert
                  variant={
                    statusFeedback.type === "error" ? "destructive" : "default"
                  }
                  className={cn(
                    statusFeedback.type === "success" &&
                      "border-success/40 bg-success-subtle/40 text-success-subtle-foreground",
                  )}
                >
                  {statusFeedback.type === "success" ? (
                    <CheckCircle2 className="size-4" aria-hidden="true" />
                  ) : (
                    <AlertCircle className="size-4" aria-hidden="true" />
                  )}
                  <AlertDescription className="text-xs font-medium">
                    {statusFeedback.message}
                  </AlertDescription>
                </Alert>
              )}

              <div className="space-y-2">
                <Label
                  htmlFor="setting-auto-cancel-days"
                  required
                  className="text-sm font-semibold text-foreground"
                >
                  {t("form.daysLabel")}
                </Label>

                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <div className="relative flex-1 max-w-xs">
                    <Input
                      id="setting-auto-cancel-days"
                      name="days"
                      type="number"
                      inputMode="numeric"
                      min={snapshot.minDays}
                      max={snapshot.maxDays}
                      step={1}
                      value={daysInput}
                      disabled={isEditingDisabled}
                      aria-invalid={Boolean(fieldError)}
                      aria-describedby={
                        fieldError
                          ? "setting-auto-cancel-days-error setting-auto-cancel-days-hint"
                          : "setting-auto-cancel-days-hint"
                      }
                      onChange={(e) => {
                        setDaysInput(e.target.value);
                        if (fieldError) setFieldError(null);
                        if (statusFeedback) setStatusFeedback(null);
                      }}
                      className="pe-16 font-numeric"
                    />
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 end-3 flex items-center text-xs font-medium text-muted-foreground"
                    >
                      {t("daysUnit")}
                    </span>
                  </div>

                  <span
                    id="setting-auto-cancel-days-hint"
                    className="text-xs text-muted-foreground"
                  >
                    {t("form.daysRangeHint", {
                      min: snapshot.minDays,
                      max: snapshot.maxDays,
                      defaultDays: snapshot.defaultDays,
                    })}
                  </span>
                </div>

                <FormFieldError
                  id="setting-auto-cancel-days-error"
                  message={fieldError}
                />
              </div>

              {/* Quick Preset Chips */}
              <div className="space-y-2">
                <span className="block text-xs font-medium text-muted-foreground">
                  {t("form.presetsLabel")}
                </span>
                <div className="flex flex-wrap gap-2">
                  {PRESET_REQUEST_AUTO_CANCEL_DAYS.map((preset) => {
                    const isSelected = daysInput.trim() === String(preset);
                    return (
                      <Button
                        key={preset}
                        type="button"
                        size="sm"
                        variant={isSelected ? "default" : "outline"}
                        disabled={isEditingDisabled}
                        onClick={() => {
                          setDaysInput(String(preset));
                          setFieldError(null);
                          setStatusFeedback(null);
                        }}
                        className="h-8 px-3 text-xs font-numeric"
                      >
                        {t("daysValue", { days: preset })}
                      </Button>
                    );
                  })}
                </div>
              </div>

              <Separator />

              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="text-[11px] text-muted-foreground">
                  {snapshot.updatedByName && snapshot.updatedAt ? (
                    <span>
                      {t("form.lastModifiedBy", {
                        admin: snapshot.updatedByName,
                        date: formatDateTime(snapshot.updatedAt, locale),
                      })}
                    </span>
                  ) : (
                    <span>
                      {t("form.defaultPolicyNotice", {
                        days: snapshot.defaultDays,
                      })}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {isDirty && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={isSaving}
                      onClick={() => {
                        setDaysInput(String(snapshot.expirationDays));
                        setFieldError(null);
                        setStatusFeedback(null);
                      }}
                    >
                      {t("form.resetButton")}
                    </Button>
                  )}

                  <Button
                    type="submit"
                    disabled={isEditingDisabled}
                    className="gap-2"
                    data-save-auto-cancel-setting="true"
                  >
                    <Save className="size-4" aria-hidden="true" />
                    <span>
                      {isSaving ? t("form.savingButton") : t("form.saveButton")}
                    </span>
                  </Button>
                </div>
              </div>
            </form>
          </CardContent>
        </Card>

        {/* Policy Rules & Scheduled Execution Info */}
        <div className="lg:col-span-5 space-y-4">
          <Card className="border border-border/85 bg-surface shadow-2xs">
            <CardHeader className="pb-3">
              <div className="flex items-center gap-2 text-primary">
                <Info className="size-4 shrink-0" aria-hidden="true" />
                <CardTitle className="text-sm font-semibold">
                  {t("policyRules.title")}
                </CardTitle>
              </div>
            </CardHeader>
            <CardContent className="space-y-3 text-xs leading-relaxed text-muted-foreground">
              <ul className="space-y-2 list-disc ps-4">
                <li>{t("policyRules.ruleEligible")}</li>
                <li>{t("policyRules.ruleProtected")}</li>
                <li>{t("policyRules.ruleHistory")}</li>
                <li>{t("policyRules.ruleNotifications")}</li>
              </ul>
            </CardContent>
          </Card>

          <Card className="border border-border/85 bg-surface shadow-2xs">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-primary">
                  <Server className="size-4 shrink-0" aria-hidden="true" />
                  <CardTitle className="text-sm font-semibold">
                    {t("scheduler.title")}
                  </CardTitle>
                </div>
                <Badge
                  variant={snapshot.cronSecretConfigured ? "success" : "secondary"}
                  className="text-[10px]"
                >
                  {snapshot.cronSecretConfigured
                    ? t("scheduler.secretConfigured")
                    : t("scheduler.secretPending")}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-2 text-xs leading-relaxed text-muted-foreground">
              <p>{t("scheduler.description")}</p>
              <div className="rounded-lg border border-border/70 bg-muted/40 px-3 py-2 font-mono text-[11px] text-foreground/90" dir="ltr">
                /api/cron/cancel-expired-requests
              </div>
              <p className="text-[11px]">{t("scheduler.securityNote")}</p>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Policy Change Audit History */}
      <Card className="border border-border/85 bg-surface shadow-2xs">
        <CardHeader className="pb-3">
          <div className="flex items-center gap-2 text-primary">
            <History className="size-4 shrink-0" aria-hidden="true" />
            <CardTitle className="text-sm font-semibold">
              {t("audit.title")}
            </CardTitle>
          </div>
          <CardDescription className="text-xs">
            {t("audit.description")}
          </CardDescription>
        </CardHeader>

        <CardContent>
          {snapshot.auditLogs.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border/80 bg-muted/25 px-4 py-5 text-center text-xs text-muted-foreground">
              {t("audit.empty")}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-start text-xs">
                <thead>
                  <tr className="border-b border-border/70 text-muted-foreground">
                    <th className="py-2.5 pe-4 font-semibold text-start">
                      {t("audit.colChange")}
                    </th>
                    <th className="py-2.5 px-4 font-semibold text-start">
                      {t("audit.colAdmin")}
                    </th>
                    <th className="py-2.5 ps-4 font-semibold text-start">
                      {t("audit.colDate")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {snapshot.auditLogs.map((entry) => (
                    <tr key={entry.id}>
                      <td className="py-2.5 pe-4 font-medium text-foreground">
                        {entry.previousDays !== null
                          ? t("audit.changedFromTo", {
                              from: entry.previousDays,
                              to: entry.newDays,
                            })
                          : t("audit.setTo", { to: entry.newDays })}
                      </td>
                      <td className="py-2.5 px-4 text-muted-foreground">
                        {entry.changedByName || t("audit.unknownAdmin")}
                      </td>
                      <td className="py-2.5 ps-4 text-muted-foreground font-numeric">
                        <time dateTime={entry.createdAt}>
                          {formatDateTime(entry.createdAt, locale)}
                        </time>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
