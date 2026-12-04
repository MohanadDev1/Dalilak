"use client";

import * as React from "react";
import {
  AlertCircle,
  CheckCircle2,
  PlusCircle,
  RotateCcw,
  Save,
  ShieldAlert,
  Sliders,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { TRUST_VIOLATION_CATEGORIES } from "@/features/trust/constants";
import { useRouter } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import type {
  AdminTrustLedgerItem,
  TrustEnforcementPolicy,
  TrustRoleContext,
  TrustViolationCategory,
} from "@/types/trust";
import {
  approveAdminTrustViolationAction,
  decideAdminTrustAppealAction,
  listAdminTrustLedgerAction,
  recordAdminTrustViolationAction,
  reverseAdminTrustViolationAction,
  updateAdminTrustPolicyAction,
  type AdminTrustLedgerPageResult,
} from "../actions/admin-trust-actions";

export interface AdminTrustConsoleProps {
  initialLedger: AdminTrustLedgerPageResult;
  initialPolicy: TrustEnforcementPolicy;
  canManage: boolean;
  canApprove: boolean;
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

export function AdminTrustConsole({
  initialLedger,
  initialPolicy,
  canManage,
  canApprove,
  locale,
}: AdminTrustConsoleProps) {
  const t = useTranslations("AdminTrust");
  const router = useRouter();

  const [ledger, setLedger] =
    React.useState<AdminTrustLedgerPageResult>(initialLedger);
  const [filter, setFilter] = React.useState<
    "all" | "pending_approval" | "pending_appeals" | "reversals"
  >("all");
  const [search, setSearch] = React.useState("");
  const [policy, setPolicy] =
    React.useState<TrustEnforcementPolicy>(initialPolicy);

  // Record confirmed violation form
  const [subjectUserId, setSubjectUserId] = React.useState("");
  const [roleContext, setRoleContext] =
    React.useState<TrustRoleContext>("provider");
  const [category, setCategory] = React.useState<TrustViolationCategory>(
    "repeated_intentional_non_delivery",
  );
  const [evidenceRef, setEvidenceRef] = React.useState("");
  const [findingsSummary, setFindingsSummary] = React.useState("");
  const [visibleReason, setVisibleReason] = React.useState("");
  const [relatedDisputeId, setRelatedDisputeId] = React.useState("");

  // Inline approval / reversal / appeal action state
  const [activeActionEntry, setActiveActionEntry] = React.useState<{
    entry: AdminTrustLedgerItem;
    mode: "approve" | "reverse" | "appeal";
  } | null>(null);
  const [actionDecision, setActionDecision] = React.useState<string>("approved");
  const [actionReason, setActionReason] = React.useState("");

  const [isBusy, setIsBusy] = React.useState(false);
  const [feedback, setFeedback] = React.useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const reloadLedger = async (
    nextFilter = filter,
    nextSearch = search,
    page = 1,
  ) => {
    setIsBusy(true);
    try {
      const res = await listAdminTrustLedgerAction(
        { filter: nextFilter, search: nextSearch, page },
        locale,
      );
      if (res.success) setLedger(res.data);
    } finally {
      setIsBusy(false);
    }
  };

  const handleRecordViolation = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canManage || isBusy) return;
    setFeedback(null);
    setIsBusy(true);
    try {
      const res = await recordAdminTrustViolationAction(
        {
          subjectUserId: subjectUserId.trim(),
          roleContext,
          violationCategory: category,
          evidenceReference: evidenceRef.trim(),
          findingsSummary: findingsSummary.trim(),
          participantVisibleReason: visibleReason.trim(),
          relatedDisputeId: relatedDisputeId.trim() || null,
        },
        locale,
      );
      if (!res.success) {
        setFeedback({ type: "error", message: res.error.message });
        return;
      }
      setSubjectUserId("");
      setEvidenceRef("");
      setFindingsSummary("");
      setVisibleReason("");
      setRelatedDisputeId("");
      setFeedback({
        type: "success",
        message: t("record.savedSuccess", {
          caseCode: res.data.caseCode,
          status: res.data.approvalStatus,
        }),
      });
      await reloadLedger();
      router.refresh();
    } finally {
      setIsBusy(false);
    }
  };

  const handleConfirmInlineAction = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeActionEntry || !canApprove || isBusy) return;
    setFeedback(null);
    setIsBusy(true);
    try {
      let res;
      if (activeActionEntry.mode === "approve") {
        res = await approveAdminTrustViolationAction(
          {
            entryId: activeActionEntry.entry.id,
            decision:
              actionDecision === "rejected" ? "rejected" : "approved",
            reason: actionReason.trim(),
          },
          locale,
        );
      } else if (activeActionEntry.mode === "reverse") {
        res = await reverseAdminTrustViolationAction(
          {
            entryId: activeActionEntry.entry.id,
            reversalReason: actionReason.trim(),
          },
          locale,
        );
      } else {
        res = await decideAdminTrustAppealAction(
          {
            entryId: activeActionEntry.entry.id,
            appealDecision:
              actionDecision === "overturned" ? "overturned" : "upheld",
            decisionNote: actionReason.trim(),
          },
          locale,
        );
      }

      if (!res.success) {
        setFeedback({ type: "error", message: res.error.message });
        return;
      }
      setActiveActionEntry(null);
      setActionReason("");
      setFeedback({ type: "success", message: t("ledger.actionSuccess") });
      await reloadLedger();
      router.refresh();
    } finally {
      setIsBusy(false);
    }
  };

  const handleSavePolicy = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canApprove || isBusy) return;
    setFeedback(null);
    setIsBusy(true);
    try {
      const res = await updateAdminTrustPolicyAction(
        {
          minSampleSize: policy.minSampleSize,
          successRateWindowDays: policy.successRateWindowDays,
          appealWindowDays: policy.appealWindowDays,
          thresholds: policy.thresholds,
        },
        locale,
      );
      if (!res.success) {
        setFeedback({ type: "error", message: res.error.message });
        return;
      }
      setPolicy(res.data);
      setFeedback({
        type: "success",
        message: t("policy.savedSuccess", { version: res.data.policyVersion }),
      });
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="space-y-6" data-admin-trust-console="true">
      <div className="space-y-1">
        <div className="flex items-center gap-2 text-primary">
          <ShieldAlert className="size-5 shrink-0" aria-hidden="true" />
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

      <Tabs defaultValue="ledger" className="space-y-4">
        <TabsList className="grid w-full max-w-xl grid-cols-3">
          <TabsTrigger value="ledger" className="text-xs">
            {t("tabs.ledger")} ({ledger.total})
          </TabsTrigger>
          <TabsTrigger value="record" disabled={!canManage} className="text-xs">
            {t("tabs.record")}
          </TabsTrigger>
          <TabsTrigger value="policy" className="text-xs">
            {t("tabs.policy")} (v{policy.policyVersion})
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: Append-Only Violation Ledger, Approvals & Appeals */}
        <TabsContent value="ledger" className="space-y-4">
          <Card className="border-border/80">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold">
                {t("ledger.title")}
              </CardTitle>
              <CardDescription className="text-xs">
                {t("ledger.description")}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap gap-2">
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("ledger.searchPlaceholder")}
                  className="max-w-xs text-xs"
                />
                <Select
                  value={filter}
                  onValueChange={(v) => {
                    const next = v as typeof filter;
                    setFilter(next);
                    void reloadLedger(next, search, 1);
                  }}
                >
                  <SelectTrigger className="w-48 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{t("ledger.filters.all")}</SelectItem>
                    <SelectItem value="pending_approval">{t("ledger.filters.pending_approval")}</SelectItem>
                    <SelectItem value="pending_appeals">{t("ledger.filters.pending_appeals")}</SelectItem>
                    <SelectItem value="reversals">{t("ledger.filters.reversals")}</SelectItem>
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  size="sm"
                  disabled={isBusy}
                  onClick={() => void reloadLedger(filter, search, 1)}
                >
                  {t("ledger.applyFilter")}
                </Button>
              </div>

              {ledger.items.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border/80 bg-muted/20 py-8 text-center text-xs text-muted-foreground">
                  {t("ledger.empty")}
                </p>
              ) : (
                <div className="space-y-3">
                  {ledger.items.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-lg border border-border/75 bg-background/60 p-3.5 text-xs space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-foreground">
                            {item.caseCode}
                          </span>
                          <Badge
                            variant={
                              item.entryKind === "reversal"
                                ? "secondary"
                                : "destructive"
                            }
                            className="font-numeric text-[10px]"
                          >
                            {item.points > 0 ? `+${item.points}` : item.points} pts
                          </Badge>
                          <Badge variant="outline" className="text-[10px]">
                            {item.approvalStatus}
                          </Badge>
                          {item.appealStatus !== "none" && (
                            <Badge variant="secondary" className="text-[10px]">
                              appeal: {item.appealStatus}
                            </Badge>
                          )}
                        </div>
                        <span className="text-[11px] text-muted-foreground font-numeric">
                          {formatDate(item.effectiveAt, locale)}
                        </span>
                      </div>

                      <p className="font-medium text-foreground">
                        {item.subjectName || item.subjectUserId} ·{" "}
                        {item.violationCategory} ({item.roleContext})
                      </p>
                      <p className="text-muted-foreground whitespace-pre-line">
                        {item.findingsSummary}
                      </p>

                      {canApprove && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          {item.approvalStatus === "pending_approval" && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs"
                              onClick={() => {
                                setActiveActionEntry({
                                  entry: item,
                                  mode: "approve",
                                });
                                setActionDecision("approved");
                                setActionReason("");
                              }}
                            >
                              {t("ledger.reviewApprovalButton")}
                            </Button>
                          )}
                          {item.appealStatus === "pending" && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs"
                              onClick={() => {
                                setActiveActionEntry({
                                  entry: item,
                                  mode: "appeal",
                                });
                                setActionDecision("upheld");
                                setActionReason("");
                              }}
                            >
                              {t("ledger.decideAppealButton")}
                            </Button>
                          )}
                          {item.entryKind === "violation" &&
                            item.approvalStatus === "approved" && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 gap-1 text-xs"
                                onClick={() => {
                                  setActiveActionEntry({
                                    entry: item,
                                    mode: "reverse",
                                  });
                                  setActionReason("");
                                }}
                              >
                                <RotateCcw className="size-3" aria-hidden="true" />
                                <span>{t("ledger.reverseButton")}</span>
                              </Button>
                            )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {activeActionEntry && canApprove && (
                <form
                  onSubmit={handleConfirmInlineAction}
                  className="space-y-3 rounded-xl border border-primary/35 bg-primary/5 p-4 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold">
                      {activeActionEntry.entry.caseCode} — {activeActionEntry.mode}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setActiveActionEntry(null)}
                    >
                      {t("common.cancel")}
                    </Button>
                  </div>

                  {activeActionEntry.mode !== "reverse" && (
                    <Select
                      value={actionDecision}
                      onValueChange={setActionDecision}
                    >
                      <SelectTrigger className="text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {activeActionEntry.mode === "approve" ? (
                          <>
                            <SelectItem value="approved">approved</SelectItem>
                            <SelectItem value="rejected">rejected</SelectItem>
                          </>
                        ) : (
                          <>
                            <SelectItem value="upheld">upheld</SelectItem>
                            <SelectItem value="overturned">overturned</SelectItem>
                          </>
                        )}
                      </SelectContent>
                    </Select>
                  )}

                  <Textarea
                    rows={3}
                    minLength={10}
                    required
                    value={actionReason}
                    onChange={(e) => setActionReason(e.target.value)}
                    placeholder={t("ledger.actionReasonPlaceholder")}
                    className="text-xs"
                  />

                  <div className="flex justify-end">
                    <Button type="submit" size="sm" disabled={isBusy}>
                      {t("ledger.confirmActionButton")}
                    </Button>
                  </div>
                </form>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 2: Record Confirmed Violation (`trust:manage`) */}
        {canManage && (
          <TabsContent value="record">
            <Card className="border-border/80">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-semibold flex items-center gap-2">
                  <PlusCircle className="size-4 text-primary" aria-hidden="true" />
                  <span>{t("record.title")}</span>
                </CardTitle>
                <CardDescription className="text-xs">
                  {t("record.description")}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form
                  onSubmit={handleRecordViolation}
                  className="space-y-3.5 text-xs"
                >
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label className="text-xs">{t("record.subjectUserLabel")}</Label>
                      <Input
                        required
                        value={subjectUserId}
                        onChange={(e) => setSubjectUserId(e.target.value)}
                        placeholder="UUID"
                        className="font-mono text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">{t("record.roleContextLabel")}</Label>
                      <Select
                        value={roleContext}
                        onValueChange={(v) =>
                          setRoleContext(v as TrustRoleContext)
                        }
                      >
                        <SelectTrigger className="text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="provider">provider</SelectItem>
                          <SelectItem value="customer">customer</SelectItem>
                          <SelectItem value="both">both</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label className="text-xs">{t("record.categoryLabel")}</Label>
                      <Select
                        value={category}
                        onValueChange={(v) =>
                          setCategory(v as TrustViolationCategory)
                        }
                      >
                        <SelectTrigger className="text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {TRUST_VIOLATION_CATEGORIES.map((c) => (
                            <SelectItem key={c} value={c} className="text-xs">
                              {c}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">
                        {t("record.relatedDisputeLabel")}
                      </Label>
                      <Input
                        value={relatedDisputeId}
                        onChange={(e) => setRelatedDisputeId(e.target.value)}
                        placeholder="Optional resolved dispute UUID"
                        className="font-mono text-xs"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">{t("record.evidenceRefLabel")}</Label>
                    <Input
                      required
                      minLength={5}
                      value={evidenceRef}
                      onChange={(e) => setEvidenceRef(e.target.value)}
                      placeholder={t("record.evidenceRefPlaceholder")}
                      className="text-xs"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">{t("record.findingsLabel")}</Label>
                    <Textarea
                      required
                      minLength={15}
                      rows={3}
                      value={findingsSummary}
                      onChange={(e) => setFindingsSummary(e.target.value)}
                      className="text-xs"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs">
                      {t("record.visibleReasonLabel")}
                    </Label>
                    <Textarea
                      required
                      minLength={10}
                      rows={3}
                      value={visibleReason}
                      onChange={(e) => setVisibleReason(e.target.value)}
                      className="text-xs"
                    />
                  </div>

                  <Button type="submit" size="sm" disabled={isBusy}>
                    {t("record.submitButton")}
                  </Button>
                </form>
              </CardContent>
            </Card>
          </TabsContent>
        )}

        {/* TAB 3: Versioned Policy & Progressive Thresholds Editor */}
        <TabsContent value="policy">
          <Card className="border-border/80">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-sm font-semibold flex items-center gap-2">
                  <Sliders className="size-4 text-primary" aria-hidden="true" />
                  <span>{t("policy.title")}</span>
                </CardTitle>
                <Badge variant="outline" className="font-numeric text-xs">
                  v{policy.policyVersion}
                </Badge>
              </div>
              <CardDescription className="text-xs">
                {t("policy.description")}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSavePolicy} className="space-y-4 text-xs">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1">
                    <Label className="text-xs">{t("policy.minSampleLabel")}</Label>
                    <Input
                      type="number"
                      min={3}
                      max={100}
                      disabled={!canApprove || isBusy}
                      value={policy.minSampleSize}
                      onChange={(e) =>
                        setPolicy((p) => ({
                          ...p,
                          minSampleSize: Number(e.target.value) || 10,
                        }))
                      }
                      className="font-numeric"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">
                      {t("policy.appealWindowLabel")}
                    </Label>
                    <Input
                      type="number"
                      min={3}
                      max={30}
                      disabled={!canApprove || isBusy}
                      value={policy.appealWindowDays}
                      onChange={(e) =>
                        setPolicy((p) => ({
                          ...p,
                          appealWindowDays: Number(e.target.value) || 14,
                        }))
                      }
                      className="font-numeric"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">
                      {t("policy.elevatedMinLabel")}
                    </Label>
                    <Input
                      type="number"
                      min={25}
                      max={250}
                      disabled={!canApprove || isBusy}
                      value={policy.thresholds.elevatedReviewMin}
                      onChange={(e) =>
                        setPolicy((p) => ({
                          ...p,
                          thresholds: {
                            ...p.thresholds,
                            elevatedReviewMin: Number(e.target.value) || 80,
                          },
                        }))
                      }
                      className="font-numeric"
                    />
                  </div>
                </div>

                {canApprove && (
                  <div className="flex justify-end">
                    <Button
                      type="submit"
                      size="sm"
                      disabled={isBusy}
                      className="gap-1.5"
                    >
                      <Save className="size-3.5" aria-hidden="true" />
                      <span>{t("policy.saveButton")}</span>
                    </Button>
                  </div>
                )}
              </form>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
