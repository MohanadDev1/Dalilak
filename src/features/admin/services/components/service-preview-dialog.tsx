"use client";

import * as React from "react";
import Image from "next/image";
import {
  AlertCircle,
  Ban,
  Briefcase,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  FolderSync,
  Layers,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Star,
  Trash2,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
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
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { formatServicePrice } from "@/features/services/utils";
import { Link } from "@/lib/i18n/navigation";
import { shouldBypassImageOptimization } from "@/lib/utils/image";
import type { Locale, ServicePublicationStatus } from "@/types";
import { getAdminServiceDetailAction } from "../actions/service-admin-actions";
import type { AdminServiceDetail, AdminServiceListItem } from "../types";

export interface ServicePreviewDialogProps {
  open: boolean;
  service: AdminServiceListItem | null;
  canManageServices: boolean;
  locale: Locale;
  onOpenChange: (open: boolean) => void;
  onRequestDeactivate: (service: AdminServiceListItem) => void;
  onRequestReactivate: (service: AdminServiceListItem) => void;
  onRequestRecategorize: (service: AdminServiceListItem) => void;
  onRequestDelete: (service: AdminServiceListItem) => void;
}

function getStatusBadgeVariant(
  status: ServicePublicationStatus,
): "success" | "warning" | "secondary" {
  if (status === "published") return "success";
  if (status === "draft") return "warning";
  return "secondary";
}

function formatDateTime(iso: string, locale: Locale): string {
  try {
    return new Intl.DateTimeFormat(locale === "ar" ? "ar-YE" : "en-US", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function ServicePreviewDialog({
  open,
  service,
  canManageServices,
  locale,
  onOpenChange,
  onRequestDeactivate,
  onRequestReactivate,
  onRequestRecategorize,
  onRequestDelete,
}: ServicePreviewDialogProps) {
  const t = useTranslations("AdminServices");
  const [detail, setDetail] = React.useState<AdminServiceDetail | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  const loadDetail = React.useCallback(
    async (serviceId: string) => {
      setLoading(true);
      setErrorMessage(null);
      const res = await getAdminServiceDetailAction(serviceId, locale);
      if (!res.success) {
        setDetail(null);
        setErrorMessage(res.error.message);
      } else {
        setDetail(res.data);
      }
      setLoading(false);
    },
    [locale],
  );

  React.useEffect(() => {
    if (open && service?.id) {
      void loadDetail(service.id);
    } else if (!open) {
      setDetail(null);
      setErrorMessage(null);
    }
  }, [open, service?.id, loadDetail]);

  if (!service) return null;

  const activeData = detail ?? null;
  const formattedPrice = formatServicePrice(
    activeData ? activeData.priceAmount : service.priceAmount,
    activeData ? activeData.currencyCode : service.currencyCode,
    activeData ? activeData.pricingUnit : service.pricingUnit,
    locale,
    activeData ? activeData.pricingModel : service.pricingModel,
  );

  const currentStatus = activeData ? activeData.status : service.status;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={getStatusBadgeVariant(currentStatus)}>
              {t(`statuses.${currentStatus}`)}
            </Badge>
            <Badge variant="outline">
              {t(`pricingModels.${activeData?.pricingModel ?? service.pricingModel}`)}
            </Badge>
            <span className="font-mono text-xs text-muted-foreground">
              /{service.slug}
            </span>
          </div>
          <DialogTitle className="pt-1 text-start text-lg sm:text-xl">
            {locale === "ar"
              ? service.titleAr
              : service.titleEn || service.titleAr}
          </DialogTitle>
          {service.titleEn && locale === "ar" ? (
            <DialogDescription className="text-start" dir="ltr">
              {service.titleEn}
            </DialogDescription>
          ) : locale === "en" && service.titleAr ? (
            <DialogDescription className="text-start" dir="rtl">
              {service.titleAr}
            </DialogDescription>
          ) : null}
        </DialogHeader>

        {loading ? (
          <div className="space-y-4 py-2" aria-busy="true">
            <Skeleton className="aspect-video w-full rounded-xl" />
            <div className="grid grid-cols-2 gap-3">
              <Skeleton className="h-16 rounded-lg" />
              <Skeleton className="h-16 rounded-lg" />
            </div>
            <Skeleton className="h-24 w-full rounded-lg" />
          </div>
        ) : errorMessage ? (
          <Alert variant="destructive">
            <AlertCircle className="size-4" aria-hidden="true" />
            <AlertTitle>{t("feedback.loadErrorTitle")}</AlertTitle>
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
              <span>{errorMessage}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void loadDetail(service.id)}
                className="gap-1.5"
              >
                <RefreshCw className="size-3.5" aria-hidden="true" />
                {t("actions.retry")}
              </Button>
            </AlertDescription>
          </Alert>
        ) : activeData ? (
          <div className="space-y-5">
            {/* Cover Image */}
            {activeData.coverImageUrl ? (
              <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-border/80 bg-muted">
                <Image
                  src={activeData.coverImageUrl}
                  alt={activeData.titleAr}
                  fill
                  sizes="(max-width: 768px) 100vw, 640px"
                  className="object-cover"
                  unoptimized={shouldBypassImageOptimization(
                    activeData.coverImageUrl,
                  )}
                />
              </div>
            ) : (
              <div className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-border/80 bg-muted/40 py-8 text-sm text-muted-foreground">
                <Briefcase className="size-5" aria-hidden="true" />
                <span>{t("preview.noCoverImage")}</span>
              </div>
            )}

            {/* Pricing, Rating & Requests Summary */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-border/80 bg-card p-3.5">
                <p className="text-xs text-muted-foreground">
                  {t("preview.pricingLabel")}
                </p>
                <p className="mt-1 text-sm font-semibold text-foreground">
                  {formattedPrice}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {t(`pricingModels.${activeData.pricingModel}`)}
                </p>
              </div>

              <div className="rounded-xl border border-border/80 bg-card p-3.5">
                <p className="text-xs text-muted-foreground">
                  {t("preview.ratingLabel")}
                </p>
                <div className="mt-1 flex items-center gap-1.5">
                  <Star
                    className="size-4 fill-warning text-warning"
                    aria-hidden="true"
                  />
                  <span className="text-sm font-semibold text-foreground">
                    {activeData.ratings.serviceReviewsCount > 0
                      ? activeData.ratings.serviceAverageRating.toFixed(1)
                      : activeData.ratings.providerTotalReviews > 0
                        ? activeData.ratings.providerAverageRating.toFixed(1)
                        : t("preview.noRatings")}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {activeData.ratings.serviceReviewsCount > 0
                    ? t("preview.serviceReviewsCount", {
                        count: activeData.ratings.serviceReviewsCount,
                      })
                    : t("preview.providerReviewsCount", {
                        count: activeData.ratings.providerTotalReviews,
                      })}
                </p>
              </div>

              <div className="rounded-xl border border-border/80 bg-card p-3.5">
                <p className="text-xs text-muted-foreground">
                  {t("preview.requestsLabel")}
                </p>
                <p className="mt-1 text-sm font-semibold text-foreground">
                  {activeData.requests.total}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {t("preview.requestsBreakdown", {
                    active: activeData.requests.active,
                    completed: activeData.requests.completed,
                  })}
                </p>
              </div>
            </div>

            {/* Descriptions */}
            <div className="space-y-3 rounded-xl border border-border/80 bg-muted/20 p-4">
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {t("preview.descriptionArLabel")}
                </h4>
                <p
                  className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-foreground"
                  dir="rtl"
                >
                  {activeData.descriptionAr}
                </p>
              </div>
              {activeData.descriptionEn ? (
                <>
                  <Separator />
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      {t("preview.descriptionEnLabel")}
                    </h4>
                    <p
                      className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-foreground"
                      dir="ltr"
                    >
                      {activeData.descriptionEn}
                    </p>
                  </div>
                </>
              ) : null}
            </div>

            {/* Category, Location & Provider Metadata (Public/Operational Only) */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-2 rounded-xl border border-border/80 p-3.5">
                <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  <Layers className="size-3.5" aria-hidden="true" />
                  <span>{t("preview.taxonomyLocationTitle")}</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-sm">
                  <Badge variant={activeData.category.isActive ? "outline" : "destructive"}>
                    {locale === "ar"
                      ? activeData.category.nameAr
                      : activeData.category.nameEn}
                  </Badge>
                  {activeData.subcategory ? (
                    <Badge
                      variant={activeData.subcategory.isActive ? "secondary" : "destructive"}
                    >
                      {locale === "ar"
                        ? activeData.subcategory.nameAr
                        : activeData.subcategory.nameEn}
                    </Badge>
                  ) : null}
                </div>
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <MapPin className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    {[activeData.city, activeData.area].filter(Boolean).join(" — ") ||
                      t("table.noCity")}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Clock className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>{formatDateTime(activeData.createdAt, locale)}</span>
                </div>
              </div>

              <div className="space-y-2 rounded-xl border border-border/80 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted-foreground">
                    {t("preview.providerTitle")}
                  </span>
                  <Link
                    href={`/admin/providers/${activeData.provider.id}`}
                    className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                  >
                    {t("preview.openProvider")}
                    <ExternalLink className="size-3" aria-hidden="true" />
                  </Link>
                </div>
                <div className="flex items-center gap-2.5">
                  <Avatar className="size-9 border border-border">
                    <AvatarImage
                      src={activeData.provider.avatarUrl ?? undefined}
                      alt={activeData.provider.displayName}
                    />
                    <AvatarFallback className="text-xs font-semibold">
                      {activeData.provider.displayName.slice(0, 2).toUpperCase()}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-foreground">
                      {activeData.provider.displayName}
                    </p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {activeData.provider.verificationStatus === "verified" ? (
                        <Badge variant="success" className="gap-1 text-[10px]">
                          <ShieldCheck className="size-3" aria-hidden="true" />
                          {t("providerFlags.verified")}
                        </Badge>
                      ) : null}
                      {!activeData.provider.isPublished ? (
                        <Badge variant="warning" className="text-[10px]">
                          {t("providerFlags.unpublished")}
                        </Badge>
                      ) : null}
                      {activeData.provider.accountStatus === "suspended" ||
                      !activeData.provider.profileIsActive ? (
                        <Badge variant="destructive" className="text-[10px]">
                          {t("providerFlags.suspended")}
                        </Badge>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Permission-scoped Recent Audit Activity */}
            {activeData.canReadAudit ? (
              <div className="space-y-2 rounded-xl border border-border/80 p-3.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                  <FileText className="size-3.5 text-primary" aria-hidden="true" />
                  <span>{t("preview.auditTitle")}</span>
                </div>
                {activeData.auditLogs.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {t("preview.auditEmpty")}
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {activeData.auditLogs.slice(0, 5).map((entry) => (
                      <li
                        key={entry.id}
                        className="rounded-lg border border-border/60 bg-muted/30 p-2.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-foreground">
                            {entry.actionType}
                          </span>
                          <span className="text-muted-foreground">
                            {entry.adminName} ·{" "}
                            {formatDateTime(entry.createdAt, locale)}
                          </span>
                        </div>
                        {entry.reason ? (
                          <p className="mt-1 text-muted-foreground">
                            {entry.reason}
                          </p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}
          </div>
        ) : null}

        <DialogFooter className="flex-wrap gap-2 sm:justify-between">
          {canManageServices ? (
            <div className="flex flex-wrap gap-2">
              {currentStatus !== "inactive" ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="gap-1.5 text-warning-subtle-foreground"
                  onClick={() => {
                    onOpenChange(false);
                    onRequestDeactivate(service);
                  }}
                >
                  <Ban className="size-3.5" aria-hidden="true" />
                  {t("actions.deactivate")}
                </Button>
              ) : null}
              {currentStatus !== "published" ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="gap-1.5 text-success-subtle-foreground"
                  onClick={() => {
                    onOpenChange(false);
                    onRequestReactivate(service);
                  }}
                >
                  <CheckCircle2 className="size-3.5" aria-hidden="true" />
                  {t("actions.reactivate")}
                </Button>
              ) : null}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="gap-1.5"
                onClick={() => {
                  onOpenChange(false);
                  onRequestRecategorize(service);
                }}
              >
                <FolderSync className="size-3.5" aria-hidden="true" />
                {t("actions.recategorize")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="gap-1.5 text-destructive hover:text-destructive"
                onClick={() => {
                  onOpenChange(false);
                  onRequestDelete(service);
                }}
              >
                <Trash2 className="size-3.5" aria-hidden="true" />
                {t("actions.delete")}
              </Button>
            </div>
          ) : (
            <div />
          )}

          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            {t("actions.close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
