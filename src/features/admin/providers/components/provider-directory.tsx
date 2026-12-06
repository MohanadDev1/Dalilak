"use client";

import * as React from "react";
import {
  Award,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  FileText,
  Filter,
  IdCard,
  Loader2,
  Lock,
  MapPin,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
  X,
  XCircle,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Link, usePathname, useRouter } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type {
  Locale,
  ProviderVerificationStatus,
} from "@/types";
import type {
  AdminPendingQualificationQueueItem,
  AdminPendingQualificationsResult,
  AdminProviderAvailabilityFilter,
  AdminProviderListItem,
  AdminProviderListResult,
  AdminProviderPublicationFilter,
  AdminProviderVerificationFilter,
  AdminProviderViewTab,
  AdminQualificationReviewDecision,
} from "../types";
import type { AdminIdentityQueueResult } from "@/features/identity-verification";
import { IdentityVerificationReviewPanel } from "./identity-verification-review-panel";
import { QualificationReviewDialog } from "./provider-review-dialogs";
import { QualificationDocumentPreviewDialog } from "./qualification-document-preview-dialog";

export interface ProviderDirectoryProps {
  data: AdminProviderListResult;
  pendingQualifications: AdminPendingQualificationsResult;
  identityQueue?: AdminIdentityQueueResult | null;
  identityLoadError?: string | null;
  canReadProviders?: boolean;
  canVerifyProviders: boolean;
  canManageProviders: boolean;
  canReviewIdentity?: boolean;
  currentAdminId?: string;
  initialSubmissionId?: string | null;
  activeTab: AdminProviderViewTab;
  initialSearch: string;
  initialVerificationStatus: AdminProviderVerificationFilter;
  initialPublicationStatus: AdminProviderPublicationFilter;
  initialAvailability: AdminProviderAvailabilityFilter;
  initialCategoryId: string;
  initialCity: string;
  locale: Locale;
}

function getInitials(name?: string | null): string {
  if (!name || !name.trim()) return "P";
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0]?.slice(0, 2).toUpperCase() ?? "P";
  return `${parts[0]?.[0] ?? ""}${parts[parts.length - 1]?.[0] ?? ""}`.toUpperCase();
}

function formatDate(dateStr: string | null | undefined, locale: Locale): string {
  if (!dateStr) return "—";
  try {
    return new Intl.DateTimeFormat(locale === "ar" ? "ar-YE" : "en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(new Date(dateStr));
  } catch {
    return dateStr;
  }
}

function getVerificationBadgeVariant(
  status: ProviderVerificationStatus,
): "success" | "warning" | "destructive" | "outline" {
  if (status === "verified") return "success";
  if (status === "pending") return "warning";
  if (status === "rejected") return "destructive";
  return "outline";
}

export function ProviderDirectory({
  data,
  pendingQualifications,
  identityQueue = null,
  identityLoadError = null,
  canReadProviders = true,
  canVerifyProviders,
  canManageProviders,
  canReviewIdentity = false,
  currentAdminId = "",
  initialSubmissionId = null,
  activeTab,
  initialSearch,
  initialVerificationStatus,
  initialPublicationStatus,
  initialAvailability,
  initialCategoryId,
  initialCity,
  locale,
}: ProviderDirectoryProps) {
  const t = useTranslations("AdminProviders");
  const router = useRouter();
  const pathname = usePathname();
  const [isNavigating, startTransition] = React.useTransition();

  const [searchInput, setSearchInput] = React.useState(initialSearch);
  const [feedback, setFeedback] = React.useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const [previewDoc, setPreviewDoc] = React.useState<{
    open: boolean;
    qualificationId: string | null;
    title: string;
  }>({ open: false, qualificationId: null, title: "" });

  const [qualDialog, setQualDialog] = React.useState<{
    open: boolean;
    qualificationId: string | null;
    title: string;
    decision: AdminQualificationReviewDecision;
  }>({ open: false, qualificationId: null, title: "", decision: "approve" });

  React.useEffect(() => {
    setSearchInput(initialSearch);
  }, [initialSearch]);

  const navigateWithParams = React.useCallback(
    (next: {
      tab?: AdminProviderViewTab;
      q?: string;
      status?: AdminProviderVerificationFilter;
      publication?: AdminProviderPublicationFilter;
      availability?: AdminProviderAvailabilityFilter;
      category?: string;
      city?: string;
      page?: number;
    }) => {
      const params = new URLSearchParams();
      const tabVal = next.tab ?? activeTab;
      const qVal = (next.q ?? searchInput).trim();
      const statusVal = next.status ?? initialVerificationStatus;
      const pubVal = next.publication ?? initialPublicationStatus;
      const availVal = next.availability ?? initialAvailability;
      const catVal = next.category ?? initialCategoryId;
      const cityVal = next.city ?? initialCity;
      const pageVal = next.page ?? 1;

      if (tabVal !== "directory") params.set("tab", tabVal);
      if (qVal) params.set("q", qVal);
      if (statusVal !== "all") params.set("status", statusVal);
      if (pubVal !== "all") params.set("publication", pubVal);
      if (availVal !== "all") params.set("availability", availVal);
      if (catVal && catVal !== "all") params.set("category", catVal);
      if (cityVal && cityVal !== "all") params.set("city", cityVal);
      if (pageVal > 1) params.set("page", String(pageVal));

      const qs = params.toString();
      const targetUrl = qs ? `${pathname}?${qs}` : pathname;
      startTransition(() => {
        router.push(targetUrl);
      });
    },
    [
      activeTab,
      initialAvailability,
      initialCategoryId,
      initialCity,
      initialPublicationStatus,
      initialVerificationStatus,
      pathname,
      router,
      searchInput,
    ],
  );

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    navigateWithParams({ q: searchInput, page: 1 });
  };

  const handleResetFilters = () => {
    setSearchInput("");
    const targetUrl =
      activeTab !== "directory" ? `${pathname}?tab=${activeTab}` : pathname;
    startTransition(() => {
      router.push(targetUrl);
    });
  };

  const hasActiveFilters =
    Boolean(initialSearch.trim()) ||
    initialVerificationStatus !== "all" ||
    initialPublicationStatus !== "all" ||
    initialAvailability !== "all" ||
    Boolean(initialCategoryId) ||
    Boolean(initialCity);

  const numberLocale = locale === "ar" ? "ar-YE" : "en-US";
  const summary = data.summary;
  const queueTotal = summary.pendingProviders + summary.pendingQualifications;

  const statCards = [
    {
      id: "total",
      label: t("summary.totalProviders"),
      value: summary.totalProviders,
      icon: ShieldCheck,
      tone: "bg-primary-subtle text-primary",
    },
    {
      id: "pending",
      label: t("summary.pendingVerification"),
      value: summary.pendingProviders,
      icon: Clock,
      tone: "bg-warning-subtle text-warning-subtle-foreground",
    },
    {
      id: "verified",
      label: t("summary.verifiedProviders"),
      value: summary.verifiedProviders,
      icon: CheckCircle2,
      tone: "bg-success-subtle text-success-subtle-foreground",
    },
    {
      id: "rejected",
      label: t("summary.rejectedProviders"),
      value: summary.rejectedProviders,
      icon: ShieldAlert,
      tone: "bg-destructive-subtle text-destructive-subtle-foreground",
    },
    {
      id: "pending-quals",
      label: t("summary.pendingQualifications"),
      value: summary.pendingQualifications,
      icon: Award,
      tone: "bg-info-subtle text-info-subtle-foreground",
    },
  ];

  const verificationTabs: Array<{
    value: AdminProviderVerificationFilter;
    label: string;
    count: number;
  }> = [
    { value: "all", label: t("filters.all"), count: summary.totalProviders },
    {
      value: "pending",
      label: t("verification.pending"),
      count: summary.pendingProviders,
    },
    {
      value: "unverified",
      label: t("verification.unverified"),
      count: summary.unverifiedProviders,
    },
    {
      value: "verified",
      label: t("verification.verified"),
      count: summary.verifiedProviders,
    },
    {
      value: "rejected",
      label: t("verification.rejected"),
      count: summary.rejectedProviders,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-heading text-xl font-bold tracking-tight text-foreground sm:text-2xl">
            {t("pageTitle")}
          </h2>
          <p className="text-xs text-muted-foreground sm:text-sm">
            {t("pageSubtitle")}
          </p>
        </div>
        {isNavigating && (
          <div className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin text-primary" />
            <span>{t("loading")}</span>
          </div>
        )}
      </div>

      {/* Read-Only Permission Banner (shown only when viewing provider directory without verify/manage rights) */}
      {canReadProviders && !canVerifyProviders && !canManageProviders && (
        <Alert className="border-border bg-muted/50">
          <Lock className="size-4 text-muted-foreground" aria-hidden="true" />
          <AlertTitle className="text-sm font-semibold">
            {t("readOnly.title")}
          </AlertTitle>
          <AlertDescription className="text-xs leading-relaxed">
            {t("readOnly.description")}
          </AlertDescription>
        </Alert>
      )}

      {/* Action Feedback Banner */}
      {feedback && (
        <Alert
          variant={feedback.type === "error" ? "destructive" : "success"}
          className="flex items-start justify-between gap-3"
        >
          <div className="space-y-0.5">
            <AlertTitle className="text-sm">
              {feedback.type === "error"
                ? t("feedback.errorBannerTitle")
                : t("feedback.successBannerTitle")}
            </AlertTitle>
            <AlertDescription className="text-xs">
              {feedback.message}
            </AlertDescription>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => setFeedback(null)}
            className="size-8 shrink-0"
          >
            <X className="size-3.5" />
          </Button>
        </Alert>
      )}

      {/* Summary Stats (shown only when authorized for provider directory) */}
      {canReadProviders && (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-5">
          {statCards.map((stat, idx) => {
            const Icon = stat.icon;
            const isOddLast =
              statCards.length % 2 === 1 && idx === statCards.length - 1;
            return (
              <div
                key={stat.id}
                className={cn(isOddLast && "col-span-2 lg:col-span-1")}
              >
                <Card className="h-full border border-border/90 bg-emerald-card-gradient shadow-xs">
                  <CardHeader className="flex flex-row items-center justify-between gap-2 p-3.5 pb-1.5 sm:p-5 sm:pb-2">
                    <CardTitle className="text-xs font-medium text-muted-foreground">
                      {stat.label}
                    </CardTitle>
                    <div
                      className={cn(
                        "flex size-8 shrink-0 items-center justify-center rounded-lg",
                        stat.tone,
                      )}
                    >
                      <Icon className="size-4" aria-hidden="true" />
                    </div>
                  </CardHeader>
                  <CardContent className="p-3.5 pt-0 sm:p-5 sm:pt-0">
                    <div className="font-heading font-numeric text-xl font-bold text-foreground sm:text-2xl">
                      {stat.value.toLocaleString(numberLocale)}
                    </div>
                  </CardContent>
                </Card>
              </div>
            );
          })}
        </div>
      )}

      {/* Mode Switcher Tabs: All Providers / Verification Queue / Pending Qualifications / Identity */}
      <div
        role="tablist"
        aria-label={t("pageTitle")}
        className="flex flex-wrap items-center gap-2 border-b border-border/80 pb-3"
      >
        {canReadProviders && (
          <>
            <Button
              type="button"
              role="tab"
              aria-selected={activeTab === "directory"}
              variant={activeTab === "directory" ? "default" : "outline"}
              size="sm"
              onClick={() => navigateWithParams({ tab: "directory", page: 1 })}
              className="min-h-10 gap-1.5 text-xs"
            >
              <span>{t("tabs.directory")}</span>
              <Badge
                variant="secondary"
                className="font-numeric px-1.5 py-0 text-[10px]"
              >
                {summary.totalProviders}
              </Badge>
            </Button>

            <Button
              type="button"
              role="tab"
              aria-selected={activeTab === "queue"}
              variant={activeTab === "queue" ? "default" : "outline"}
              size="sm"
              onClick={() =>
                navigateWithParams({ tab: "queue", status: "all", page: 1 })
              }
              className="min-h-10 gap-1.5 text-xs"
            >
              <Clock className="size-3.5" aria-hidden="true" />
              <span>{t("tabs.queue")}</span>
              <Badge
                variant={queueTotal > 0 ? "warning" : "secondary"}
                className="font-numeric px-1.5 py-0 text-[10px]"
              >
                {queueTotal}
              </Badge>
            </Button>

            <Button
              type="button"
              role="tab"
              aria-selected={activeTab === "qualifications"}
              variant={activeTab === "qualifications" ? "default" : "outline"}
              size="sm"
              onClick={() =>
                navigateWithParams({ tab: "qualifications", page: 1 })
              }
              className="min-h-10 gap-1.5 text-xs"
            >
              <Award className="size-3.5" aria-hidden="true" />
              <span>{t("tabs.qualifications")}</span>
              <Badge
                variant={
                  summary.pendingQualifications > 0 ? "warning" : "secondary"
                }
                className="font-numeric px-1.5 py-0 text-[10px]"
              >
                {summary.pendingQualifications}
              </Badge>
            </Button>
          </>
        )}

        {canReviewIdentity && (
          <Button
            type="button"
            role="tab"
            aria-selected={activeTab === "identity"}
            variant={activeTab === "identity" ? "default" : "outline"}
            size="sm"
            onClick={() => navigateWithParams({ tab: "identity", page: 1 })}
            className="min-h-10 gap-1.5 text-xs"
          >
            <IdCard className="size-3.5" aria-hidden="true" />
            <span>{t("tabs.identity")}</span>
            <Badge
              variant={
                (identityQueue?.summary.pendingReview ?? 0) > 0
                  ? "warning"
                  : "secondary"
              }
              className="font-numeric px-1.5 py-0 text-[10px]"
            >
              {identityQueue?.summary.pendingReview ?? 0}
            </Badge>
          </Button>
        )}
      </div>

      {/* TAB 4: Dedicated Provider Identity Verification Queue (strictly gated by identity:review) */}
      {activeTab === "identity" ? (
        canReviewIdentity ? (
          <IdentityVerificationReviewPanel
            initialData={identityQueue}
            initialError={identityLoadError}
            canReadProviders={canReadProviders}
            currentAdminId={currentAdminId}
            initialSubmissionId={initialSubmissionId}
            locale={locale}
          />
        ) : (
          <Alert variant="destructive">
            <Lock className="size-4" aria-hidden="true" />
            <AlertTitle className="text-sm font-semibold">
              {t("readOnly.title")}
            </AlertTitle>
            <AlertDescription className="text-xs">
              {t("feedback.forbidden")}
            </AlertDescription>
          </Alert>
        )
      ) : activeTab === "qualifications" ? (
        <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
          <CardHeader>
            <CardTitle className="text-base">
              {t("qualificationsQueue.title")}
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              {t("qualificationsQueue.description")}
            </p>
          </CardHeader>
          <CardContent>
            {pendingQualifications.items.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border/80 bg-muted/20 py-12 text-center">
                <Award className="mb-2 size-8 text-muted-foreground/60" />
                <h3 className="text-sm font-semibold text-foreground">
                  {t("qualificationsQueue.emptyTitle")}
                </h3>
                <p className="mt-1 max-w-md text-xs text-muted-foreground">
                  {t("qualificationsQueue.emptyDesc")}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {pendingQualifications.items.map(
                  (qual: AdminPendingQualificationQueueItem) => (
                    <div
                      key={qual.id}
                      className="flex flex-col gap-3 rounded-xl border border-border/80 bg-surface/70 p-4 lg:flex-row lg:items-center lg:justify-between"
                    >
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-foreground">
                            {qual.title}
                          </span>
                          <Badge variant="outline" className="text-[11px]">
                            {t(`qualificationTypes.${qual.credentialType}`)}
                          </Badge>
                          <Badge variant="warning" className="text-[11px]">
                            <Clock className="size-3" />
                            <span>{t("qualificationStatus.pending")}</span>
                          </Badge>
                        </div>

                        <p className="text-xs text-muted-foreground">
                          {qual.institutionName}
                          {qual.issueYear
                            ? ` · ${t("details.qualificationIssued", { year: qual.issueYear })}`
                            : ""}
                        </p>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                          <span>
                            {t("qualificationsQueue.providerLabel")}:{" "}
                            <Link
                              href={`/admin/providers/${qual.providerId}`}
                              className="font-medium text-primary hover:underline"
                            >
                              {qual.providerDisplayName}
                            </Link>
                          </span>
                          <span>
                            {t("qualificationsQueue.submittedAt")}:{" "}
                            {formatDate(qual.createdAt, locale)}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {qual.hasSupportingDocument ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              setPreviewDoc({
                                open: true,
                                qualificationId: qual.id,
                                title: qual.title,
                              })
                            }
                            className="min-h-9 gap-1.5 text-xs"
                          >
                            <FileText className="size-3.5" />
                            <span>{t("actions.previewDocument")}</span>
                          </Button>
                        ) : (
                          <Badge variant="secondary" className="text-[11px]">
                            {t("qualificationsQueue.noDocument")}
                          </Badge>
                        )}

                        <Button
                          asChild
                          variant="ghost"
                          size="sm"
                          className="min-h-9 text-xs"
                        >
                          <Link href={`/admin/providers/${qual.providerId}`}>
                            {t("qualificationsQueue.viewProvider")}
                          </Link>
                        </Button>

                        {canVerifyProviders && (
                          <>
                            <Button
                              type="button"
                              variant="default"
                              size="sm"
                              onClick={() =>
                                setQualDialog({
                                  open: true,
                                  qualificationId: qual.id,
                                  title: qual.title,
                                  decision: "approve",
                                })
                              }
                              className="min-h-9 gap-1 text-xs"
                            >
                              <CheckCircle2 className="size-3.5" />
                              <span>{t("actions.approveQualification")}</span>
                            </Button>
                            <Button
                              type="button"
                              variant="destructive"
                              size="sm"
                              onClick={() =>
                                setQualDialog({
                                  open: true,
                                  qualificationId: qual.id,
                                  title: qual.title,
                                  decision: "reject",
                                })
                              }
                              className="min-h-9 gap-1 text-xs"
                            >
                              <XCircle className="size-3.5" />
                              <span>{t("actions.rejectQualification")}</span>
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  ),
                )}
              </div>
            )}
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Search & Filters Card */}
          <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
            <CardContent className="space-y-4 p-4 sm:p-5">
              <form
                onSubmit={handleSearchSubmit}
                className="flex flex-col gap-3 lg:flex-row lg:items-center"
              >
                <div className="relative min-w-0 flex-1">
                  <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    type="search"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder={t("filters.searchPlaceholder")}
                    aria-label={t("filters.searchLabel")}
                    className="min-h-11 ps-9 sm:min-h-10"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="submit"
                    size="sm"
                    disabled={isNavigating}
                    className="min-h-10 gap-1.5"
                  >
                    <Search className="size-3.5" />
                    <span>{t("filters.searchButton")}</span>
                  </Button>

                  {hasActiveFilters && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={handleResetFilters}
                      className="min-h-10 gap-1.5 text-xs text-muted-foreground"
                    >
                      <RotateCcw className="size-3.5" />
                      <span>{t("filters.resetButton")}</span>
                    </Button>
                  )}
                </div>
              </form>

              {/* Secondary Dropdown Filters */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                <Select
                  value={initialPublicationStatus}
                  onValueChange={(val) =>
                    navigateWithParams({
                      publication: val as AdminProviderPublicationFilter,
                      page: 1,
                    })
                  }
                >
                  <SelectTrigger aria-label={t("filters.publicationLabel")}>
                    <SelectValue placeholder={t("filters.publicationLabel")} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">
                      {t("filters.publicationLabel")}: {t("filters.all")}
                    </SelectItem>
                    <SelectItem value="published">
                      {t("filters.published")}
                    </SelectItem>
                    <SelectItem value="draft">{t("filters.draft")}</SelectItem>
                  </SelectContent>
                </Select>

                <Select
                  value={initialAvailability}
                  onValueChange={(val) =>
                    navigateWithParams({
                      availability: val as AdminProviderAvailabilityFilter,
                      page: 1,
                    })
                  }
                >
                  <SelectTrigger aria-label={t("filters.availabilityLabel")}>
                    <SelectValue placeholder={t("filters.availabilityLabel")} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">
                      {t("filters.availabilityLabel")}: {t("filters.all")}
                    </SelectItem>
                    <SelectItem value="available">
                      {t("filters.available")}
                    </SelectItem>
                    <SelectItem value="unavailable">
                      {t("filters.unavailable")}
                    </SelectItem>
                  </SelectContent>
                </Select>

                <Select
                  value={initialCategoryId || "all"}
                  onValueChange={(val) =>
                    navigateWithParams({
                      category: val === "all" ? "" : val,
                      page: 1,
                    })
                  }
                >
                  <SelectTrigger aria-label={t("filters.categoryLabel")}>
                    <SelectValue placeholder={t("filters.allCategories")} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">
                      {t("filters.allCategories")}
                    </SelectItem>
                    {data.categories.map((cat) => (
                      <SelectItem key={cat.id} value={cat.id}>
                        {locale === "ar" ? cat.nameAr : cat.nameEn}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <Select
                  value={initialCity || "all"}
                  onValueChange={(val) =>
                    navigateWithParams({
                      city: val === "all" ? "" : val,
                      page: 1,
                    })
                  }
                >
                  <SelectTrigger aria-label={t("filters.cityLabel")}>
                    <SelectValue placeholder={t("filters.allCities")} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{t("filters.allCities")}</SelectItem>
                    {data.cities.map((c) => (
                      <SelectItem key={c} value={c}>
                        {c}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Verification Status Quick Pills */}
              {activeTab === "directory" && (
                <div className="flex flex-wrap items-center gap-2 border-t border-border/65 pt-3">
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
                    <Filter className="size-3" aria-hidden="true" />
                    <span>{t("filters.verificationStatusLabel")}:</span>
                  </span>
                  {verificationTabs.map((tab) => {
                    const isSelected = initialVerificationStatus === tab.value;
                    return (
                      <Button
                        key={tab.value}
                        type="button"
                        variant={isSelected ? "default" : "outline"}
                        size="sm"
                        onClick={() =>
                          navigateWithParams({ status: tab.value, page: 1 })
                        }
                        className="h-8 gap-1.5 text-xs"
                      >
                        <span>{tab.label}</span>
                        <span
                          className={cn(
                            "font-numeric rounded px-1.5 py-0.5 text-[10px]",
                            isSelected
                              ? "bg-primary-foreground/20 text-primary-foreground"
                              : "bg-surface-subtle text-muted-foreground",
                          )}
                        >
                          {tab.count}
                        </span>
                      </Button>
                    );
                  })}

                  <span className="font-numeric ms-auto text-xs text-muted-foreground">
                    {t("filters.resultsCount", { count: data.totalCount })}
                  </span>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Empty State OR Table + Mobile Cards */}
          {data.items.length === 0 ? (
            <Card className="border-dashed border-border/80 bg-emerald-card-gradient shadow-xs">
              <CardContent className="flex flex-col items-center justify-center py-14 text-center">
                <div className="mb-3 flex size-12 items-center justify-center rounded-full border border-brand/25 bg-brand-subtle text-brand-text">
                  <ShieldQuestion className="size-6" />
                </div>
                <h3 className="text-base font-semibold text-foreground">
                  {t("empty.title")}
                </h3>
                <p className="mt-1 max-w-md text-xs text-muted-foreground">
                  {activeTab === "queue"
                    ? t("empty.queueDescription")
                    : hasActiveFilters
                      ? t("empty.filteredDescription")
                      : t("empty.defaultDescription")}
                </p>
                {hasActiveFilters && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleResetFilters}
                    className="mt-4 gap-1.5"
                  >
                    <RotateCcw className="size-3.5" />
                    <span>{t("filters.resetButton")}</span>
                  </Button>
                )}
              </CardContent>
            </Card>
          ) : (
            <>
              {/* Desktop Table */}
              <Card className="hidden overflow-hidden border border-border/90 bg-emerald-card-gradient shadow-xs md:block">
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-start text-sm">
                    <thead>
                      <tr className="border-b border-border/80 bg-surface/80 text-xs font-semibold text-muted-foreground">
                        <th className="px-4 py-3 text-start">
                          {t("table.provider")}
                        </th>
                        <th className="px-4 py-3 text-start">
                          {t("table.categoryAndCity")}
                        </th>
                        <th className="px-4 py-3 text-start">
                          {t("table.verificationStatus")}
                        </th>
                        <th className="px-4 py-3 text-start">
                          {t("table.publicationAndAvailability")}
                        </th>
                        <th className="px-4 py-3 text-start">
                          {t("table.qualifications")}
                        </th>
                        <th className="px-4 py-3 text-start">
                          {t("table.updatedAt")}
                        </th>
                        <th className="px-4 py-3 text-end">
                          {t("table.actions")}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/65">
                      {data.items.map((item: AdminProviderListItem) => {
                        const categoryLabel =
                          locale === "ar"
                            ? (item.categoryNameAr ?? item.categoryNameEn)
                            : (item.categoryNameEn ?? item.categoryNameAr);
                        return (
                          <tr
                            key={item.id}
                            className="transition-colors hover:bg-surface/65"
                          >
                            <td className="px-4 py-3.5">
                              <div className="flex items-center gap-3">
                                <Avatar className="size-9 border border-border">
                                  {item.ownerAvatarUrl ? (
                                    <AvatarImage
                                      src={item.ownerAvatarUrl}
                                      alt={item.displayName}
                                    />
                                  ) : null}
                                  <AvatarFallback className="bg-primary/10 text-xs font-bold text-primary">
                                    {getInitials(item.displayName)}
                                  </AvatarFallback>
                                </Avatar>
                                <div className="min-w-0">
                                  <p className="truncate font-semibold text-foreground">
                                    {item.displayName}
                                  </p>
                                  <p className="truncate text-xs text-muted-foreground">
                                    {item.ownerName}
                                    {item.ownerEmail
                                      ? ` · ${item.ownerEmail}`
                                      : ""}
                                  </p>
                                </div>
                              </div>
                            </td>

                            <td className="px-4 py-3.5 text-xs">
                              <p className="font-medium text-foreground">
                                {categoryLabel ?? t("table.noCategory")}
                              </p>
                              <p className="mt-0.5 inline-flex items-center gap-1 text-muted-foreground">
                                <MapPin className="size-3" />
                                <span>{item.city ?? t("table.noCity")}</span>
                              </p>
                            </td>

                            <td className="px-4 py-3.5">
                              <Badge
                                variant={getVerificationBadgeVariant(
                                  item.verificationStatus,
                                )}
                              >
                                <ShieldCheck className="size-3" />
                                <span>
                                  {t(`verification.${item.verificationStatus}`)}
                                </span>
                              </Badge>
                            </td>

                            <td className="px-4 py-3.5">
                              <div className="flex flex-wrap gap-1.5">
                                <Badge
                                  variant={
                                    item.isPublished ? "info" : "secondary"
                                  }
                                  className="text-[11px]"
                                >
                                  {item.isPublished ? (
                                    <Eye className="size-3" />
                                  ) : (
                                    <EyeOff className="size-3" />
                                  )}
                                  <span>
                                    {item.isPublished
                                      ? t("publication.published")
                                      : t("publication.draft")}
                                  </span>
                                </Badge>
                                <Badge
                                  variant={
                                    item.isAvailable ? "success" : "outline"
                                  }
                                  className="text-[11px]"
                                >
                                  {item.isAvailable
                                    ? t("availability.available")
                                    : t("availability.unavailable")}
                                </Badge>
                              </div>
                            </td>

                            <td className="px-4 py-3.5">
                              <div className="flex flex-col gap-1">
                                <span className="font-numeric text-xs text-muted-foreground">
                                  {t("table.qualificationsTotal", {
                                    count: item.qualificationsCount,
                                  })}
                                </span>
                                {item.pendingQualificationsCount > 0 && (
                                  <Badge
                                    variant="warning"
                                    className="font-numeric w-fit text-[10px]"
                                  >
                                    {t("table.pendingQualsBadge", {
                                      count: item.pendingQualificationsCount,
                                    })}
                                  </Badge>
                                )}
                              </div>
                            </td>

                            <td className="px-4 py-3.5 text-xs text-muted-foreground tabular-nums">
                              {formatDate(item.updatedAt, locale)}
                            </td>

                            <td className="px-4 py-3.5 text-end">
                              <Button
                                asChild
                                variant="outline"
                                size="sm"
                                className="gap-1.5 text-xs"
                              >
                                <Link href={`/admin/providers/${item.id}`}>
                                  <Eye className="size-3.5" />
                                  <span>{t("table.viewDetails")}</span>
                                </Link>
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Card>

              {/* Mobile Cards */}
              <div className="space-y-3 md:hidden">
                {data.items.map((item: AdminProviderListItem) => {
                  const categoryLabel =
                    locale === "ar"
                      ? (item.categoryNameAr ?? item.categoryNameEn)
                      : (item.categoryNameEn ?? item.categoryNameAr);
                  return (
                    <Card
                      key={item.id}
                      className="border border-border/90 bg-emerald-card-gradient shadow-xs"
                    >
                      <CardContent className="space-y-3 p-4">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-3">
                            <Avatar className="size-10 border border-border">
                              {item.ownerAvatarUrl ? (
                                <AvatarImage
                                  src={item.ownerAvatarUrl}
                                  alt={item.displayName}
                                />
                              ) : null}
                              <AvatarFallback className="bg-primary/10 text-xs font-bold text-primary">
                                {getInitials(item.displayName)}
                              </AvatarFallback>
                            </Avatar>
                            <div className="min-w-0">
                              <h3 className="truncate text-sm font-semibold text-foreground">
                                {item.displayName}
                              </h3>
                              <p className="truncate text-xs text-muted-foreground">
                                {categoryLabel ?? t("table.noCategory")} ·{" "}
                                {item.city ?? t("table.noCity")}
                              </p>
                            </div>
                          </div>

                          <Badge
                            variant={getVerificationBadgeVariant(
                              item.verificationStatus,
                            )}
                            className="shrink-0"
                          >
                            {t(`verification.${item.verificationStatus}`)}
                          </Badge>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge
                            variant={item.isPublished ? "info" : "secondary"}
                            className="text-[11px]"
                          >
                            {item.isPublished
                              ? t("publication.published")
                              : t("publication.draft")}
                          </Badge>
                          <Badge
                            variant={item.isAvailable ? "success" : "outline"}
                            className="text-[11px]"
                          >
                            {item.isAvailable
                              ? t("availability.available")
                              : t("availability.unavailable")}
                          </Badge>
                          {item.pendingQualificationsCount > 0 && (
                            <Badge variant="warning" className="text-[11px]">
                              {t("table.pendingQualsBadge", {
                                count: item.pendingQualificationsCount,
                              })}
                            </Badge>
                          )}
                        </div>

                        <div className="flex items-center justify-between border-t border-border/60 pt-2.5">
                          <span className="text-[11px] text-muted-foreground tabular-nums">
                            {formatDate(item.updatedAt, locale)}
                          </span>
                          <Button
                            asChild
                            variant="outline"
                            size="sm"
                            className="min-h-10 gap-1.5 text-xs"
                          >
                            <Link href={`/admin/providers/${item.id}`}>
                              <Eye className="size-3.5" />
                              <span>{t("table.viewDetails")}</span>
                            </Link>
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>

              {/* Pagination */}
              {data.totalPages > 1 && (
                <div className="flex items-center justify-between gap-3 pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={data.page <= 1 || isNavigating}
                    onClick={() =>
                      navigateWithParams({ page: Math.max(1, data.page - 1) })
                    }
                  >
                    {t("pagination.previous")}
                  </Button>
                  <span className="font-numeric text-xs text-muted-foreground">
                    {t("pagination.pageInfo", {
                      page: data.page,
                      totalPages: data.totalPages,
                    })}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={data.page >= data.totalPages || isNavigating}
                    onClick={() =>
                      navigateWithParams({
                        page: Math.min(data.totalPages, data.page + 1),
                      })
                    }
                  >
                    {t("pagination.next")}
                  </Button>
                </div>
              )}
            </>
          )}
        </>
      )}

      {/* Ephemeral Signed URL Document Preview Dialog */}
      <QualificationDocumentPreviewDialog
        open={previewDoc.open}
        onOpenChange={(open) => setPreviewDoc((prev) => ({ ...prev, open }))}
        qualificationId={previewDoc.qualificationId}
        qualificationTitle={previewDoc.title}
        locale={locale}
      />

      {/* Qualification Approve / Reject Confirmation Dialog */}
      <QualificationReviewDialog
        open={qualDialog.open}
        onOpenChange={(open) => setQualDialog((prev) => ({ ...prev, open }))}
        qualificationId={qualDialog.qualificationId}
        qualificationTitle={qualDialog.title}
        decision={qualDialog.decision}
        locale={locale}
        onCompleted={(msg) => {
          setFeedback({ type: "success", message: msg });
          router.refresh();
        }}
      />
    </div>
  );
}
