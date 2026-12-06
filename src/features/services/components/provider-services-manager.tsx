"use client";

import * as React from "react";
import Image from "next/image";
import {
  CheckCircle2,
  Edit3,
  Eye,
  FileText,
  LayoutDashboard,
  MapPin,
  MoreVertical,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useTranslations } from "next-intl";

import {
  FadeIn,
  StaggerContainer,
  StaggerItem,
} from "@/components/shared/motion-primitives";
import { shouldBypassImageOptimization } from "@/lib/utils/image";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Heading, Text } from "@/components/ui/typography";
import { CategoryIcon } from "@/features/categories/components/category-icon";
import { ProviderReadinessChecklist } from "@/features/providers/components/provider-readiness-checklist";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import type { Locale, ServicePublicationStatus } from "@/types";
import { deleteServiceAction, updateServiceStatusAction } from "../actions";
import type {
  ProviderServicesWorkspaceViewModel,
  ServiceItemViewModel,
} from "../types";
import { formatServicePrice, resolveLocalizedServiceText } from "../utils";

export interface ProviderServicesManagerProps {
  workspace: ProviderServicesWorkspaceViewModel;
  locale: Locale;
}

export function ProviderServicesManager({
  workspace,
  locale,
}: ProviderServicesManagerProps) {
  const tServices = useTranslations("Services");
  const tCommon = useTranslations("Common");

  const [services, setServices] = React.useState<readonly ServiceItemViewModel[]>(
    workspace.services,
  );
  const [statusFilter, setStatusFilter] = React.useState<
    "all" | ServicePublicationStatus
  >("all");
  const [busyServiceId, setBusyServiceId] = React.useState<string | null>(null);
  const [serviceToDelete, setServiceToDelete] =
    React.useState<ServiceItemViewModel | null>(null);
  const [feedbackMessage, setFeedbackMessage] = React.useState<string | null>(
    null,
  );
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  React.useEffect(() => {
    setServices(workspace.services);
  }, [workspace.services]);

  if (!workspace.hasProviderProfile) {
    return (
      <FadeIn className="space-y-6">
        <div className="space-y-1">
          <Heading variant="page">{tServices("providerServicesTitle")}</Heading>
          <Text variant="muted">{tServices("providerServicesSubtitle")}</Text>
        </div>

        <Card>
          <CardContent className="p-10 text-center space-y-4">
            <Heading variant="section" as="h2">
              {tServices("providerActivationRequiredTitle")}
            </Heading>
            <Text variant="muted" className="max-w-md mx-auto">
              {tServices("providerActivationRequiredDesc")}
            </Text>
            <div className="pt-2">
              <Button asChild>
                <Link href={ROUTES.provider.profile}>
                  {tServices("activateProviderProfileButton")}
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </FadeIn>
    );
  }

  const filteredServices = services.filter((item) =>
    statusFilter === "all" ? true : item.status === statusFilter,
  );

  const handleStatusChange = async (
    serviceId: string,
    nextStatus: ServicePublicationStatus,
  ) => {
    setBusyServiceId(serviceId);
    setFeedbackMessage(null);
    setErrorMessage(null);

    try {
      const result = await updateServiceStatusAction(
        serviceId,
        nextStatus,
        locale,
      );
      if (!result.success) {
        setErrorMessage(result.error.message);
        return;
      }

      setServices((prev) =>
        prev.map((item) =>
          item.id === serviceId
            ? { ...item, status: result.data.status }
            : item,
        ),
      );
      setFeedbackMessage(tServices("feedback.statusUpdated"));
    } finally {
      setBusyServiceId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!serviceToDelete) {
      return;
    }

    const targetId = serviceToDelete.id;
    setBusyServiceId(targetId);
    setFeedbackMessage(null);
    setErrorMessage(null);

    try {
      const result = await deleteServiceAction(targetId, locale);
      if (!result.success) {
        setErrorMessage(result.error.message);
        return;
      }

      setServices((prev) => prev.filter((item) => item.id !== targetId));
      setFeedbackMessage(tServices("feedback.serviceDeleted"));
      setServiceToDelete(null);
    } finally {
      setBusyServiceId(null);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-1">
          <Heading variant="page">{tServices("providerServicesTitle")}</Heading>
          <Text variant="muted">{tServices("providerServicesSubtitle")}</Text>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="sm" className="gap-1.5">
            <Link href={ROUTES.provider.dashboard}>
              <LayoutDashboard className="size-4" aria-hidden="true" />
              <span>{tServices("backToDashboardButton")}</span>
            </Link>
          </Button>
          <Button asChild size="sm">
            <Link href={ROUTES.provider.serviceNew}>
              <Plus className="size-4" aria-hidden="true" />
              <span>{tServices("createServiceButton")}</span>
            </Link>
          </Button>
        </div>
      </div>

      {errorMessage && (
        <Alert variant="destructive">
          <AlertTitle>{tCommon("status")}</AlertTitle>
          <AlertDescription>{errorMessage}</AlertDescription>
        </Alert>
      )}

      {(!workspace.readiness.canCreateService ||
        !workspace.readiness.canPublishService) && (
        <ProviderReadinessChecklist
          readiness={workspace.readiness}
          locale={locale}
          variant="compact"
          context={
            workspace.readiness.canCreateService
              ? "publish_service"
              : "create_service"
          }
        />
      )}

      {feedbackMessage && (
        <Alert variant="success">
          <CheckCircle2 className="size-4" aria-hidden="true" />
          <AlertTitle>{feedbackMessage}</AlertTitle>
        </Alert>
      )}

      {/* Status Filter Pills */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            "all",
            "published",
            "draft",
            "inactive",
          ] as const
        ).map((tab) => {
          const count =
            tab === "all"
              ? services.length
              : services.filter((s) => s.status === tab).length;
          return (
            <Button
              key={tab}
              type="button"
              size="sm"
              variant={statusFilter === tab ? "default" : "outline"}
              onClick={() => setStatusFilter(tab)}
              className="gap-1.5"
            >
              <span>{tServices(`status.${tab}`)}</span>
              <Badge variant="secondary" className="text-[11px] tabular-nums">
                {count}
              </Badge>
            </Button>
          );
        })}
      </div>

      {filteredServices.length === 0 ? (
        <FadeIn>
          <Card>
            <CardContent className="p-10 text-center space-y-4">
              <Heading variant="section" as="h2">
                {tServices("providerEmptyTitle")}
              </Heading>
              <Text variant="muted" className="max-w-md mx-auto">
                {tServices("providerEmptyDesc")}
              </Text>
              <div className="pt-2">
                <Button asChild>
                  <Link href={ROUTES.provider.serviceNew}>
                    <Plus className="size-4" aria-hidden="true" />
                    <span>{tServices("createServiceButton")}</span>
                  </Link>
                </Button>
              </div>
            </CardContent>
          </Card>
        </FadeIn>
      ) : (
        <StaggerContainer className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {filteredServices.map((service) => {
            const { title, description } = resolveLocalizedServiceText(
              service,
              locale,
            );
            const categoryName = service.category
              ? locale === "ar"
                ? service.category.nameAr
                : service.category.nameEn
              : null;
            const subcategoryName = service.subcategory
              ? locale === "ar"
                ? service.subcategory.nameAr
                : service.subcategory.nameEn
              : null;
            const formattedPrice = formatServicePrice(
              service.priceAmount,
              service.currencyCode,
              service.pricingUnit,
              locale,
              service.pricingModel,
            );
            const deliveryLabel =
              service.deliveryType === "in_person"
                ? tServices("deliveryTypes.in_person")
                : service.deliveryType === "remote"
                  ? tServices("deliveryTypes.remote")
                  : tServices("deliveryTypes.both");
            const locationDisplay = [service.city, service.area]
              .filter(Boolean)
              .join(" — ");
            const isBusy = busyServiceId === service.id;

            return (
              <StaggerItem key={service.id}>
                <Card className="h-full flex flex-col justify-between overflow-hidden">
                  <div>
                    {/* Cover Image */}
                    <div className="relative aspect-[16/9] w-full overflow-hidden bg-surface border-b border-border/60">
                      {service.coverImageUrl ? (
                        <Image
                          src={service.coverImageUrl}
                          alt={title}
                          fill
                          sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                          unoptimized={shouldBypassImageOptimization(
                            service.coverImageUrl,
                          )}
                          className="object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-primary/12 via-surface to-accent/12 p-4">
                          <div className="flex size-11 items-center justify-center rounded-xl bg-card/80 text-primary shadow-2xs ring-1 ring-border">
                            <CategoryIcon
                              iconName={service.category?.iconName}
                              className="size-5"
                            />
                          </div>
                        </div>
                      )}

                      <div className="absolute top-3 start-3">
                        <Badge
                          variant={
                            service.status === "published"
                              ? "success"
                              : service.status === "draft"
                                ? "secondary"
                                : "outline"
                          }
                        >
                          {tServices(`status.${service.status}`)}
                        </Badge>
                      </div>
                    </div>

                    <CardContent className="p-5 space-y-3">
                      <div className="flex flex-wrap gap-1.5">
                        {categoryName && (
                          <Badge variant="outline" className="text-xs">
                            {categoryName}
                          </Badge>
                        )}
                        {subcategoryName && (
                          <Badge variant="secondary" className="text-xs">
                            {subcategoryName}
                          </Badge>
                        )}
                      </div>

                      <div className="space-y-1">
                        <Heading
                          variant="subsection"
                          as="h3"
                          className="text-base line-clamp-2"
                        >
                          {title}
                        </Heading>
                        <Text variant="muted" className="text-xs line-clamp-2">
                          {description}
                        </Text>
                      </div>

                      <div className="text-sm font-bold text-primary tabular-nums">
                        {formattedPrice}
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                        {locationDisplay && (
                          <span className="inline-flex items-center gap-1">
                            <MapPin
                              className="size-3.5 text-primary"
                              aria-hidden="true"
                            />
                            <span>{locationDisplay}</span>
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1">
                          <Sparkles
                            className="size-3.5 text-primary"
                            aria-hidden="true"
                          />
                          <span>{deliveryLabel}</span>
                        </span>
                      </div>
                    </CardContent>
                  </div>

                  {/* Simplified Provider Management Actions (Zero Duplication) */}
                  <div
                    data-service-card-actions="true"
                    className="flex items-center justify-between gap-2 border-t border-border/60 px-5 pb-4 pt-3"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Button asChild size="sm" variant="outline" className="gap-1.5">
                        <Link
                          href={`${ROUTES.provider.services}/${service.id}/edit`}
                        >
                          <Edit3 className="size-3.5" aria-hidden="true" />
                          <span>{tServices("actions.edit")}</span>
                        </Link>
                      </Button>

                      {service.status !== "published" ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="default"
                          disabled={
                            isBusy || !workspace.readiness.canPublishService
                          }
                          onClick={() =>
                            void handleStatusChange(service.id, "published")
                          }
                        >
                          {tServices("actions.publish")}
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          disabled={isBusy}
                          onClick={() =>
                            void handleStatusChange(service.id, "inactive")
                          }
                        >
                          {tServices("actions.deactivate")}
                        </Button>
                      )}
                    </div>

                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          disabled={isBusy}
                          aria-label={tServices("actions.moreActions")}
                          className="size-8 shrink-0"
                        >
                          <MoreVertical className="size-4" aria-hidden="true" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-44">
                        <DropdownMenuItem asChild className="cursor-pointer">
                          <Link href={`${ROUTES.services}/${service.id}`}>
                            <Eye className="me-2 size-4 text-muted-foreground" />
                            <span>{tServices("actions.viewPublic")}</span>
                          </Link>
                        </DropdownMenuItem>

                        {service.status !== "draft" && (
                          <DropdownMenuItem
                            onClick={() =>
                              void handleStatusChange(service.id, "draft")
                            }
                            disabled={isBusy}
                            className="cursor-pointer"
                          >
                            <FileText className="me-2 size-4 text-muted-foreground" />
                            <span>{tServices("actions.moveToDraft")}</span>
                          </DropdownMenuItem>
                        )}

                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          onClick={() => setServiceToDelete(service)}
                          disabled={isBusy}
                          className="cursor-pointer text-destructive focus:text-destructive"
                        >
                          <Trash2 className="me-2 size-4" />
                          <span>{tServices("actions.delete")}</span>
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </Card>
              </StaggerItem>
            );
          })}
        </StaggerContainer>
      )}

      {/* Delete Confirmation Dialog */}
      <Dialog
        open={Boolean(serviceToDelete)}
        onOpenChange={(open) => {
          if (!open) {
            setServiceToDelete(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tServices("actions.deleteConfirmTitle")}</DialogTitle>
            <DialogDescription>
              {tServices("actions.deleteConfirmDesc", {
                title: serviceToDelete
                  ? resolveLocalizedServiceText(serviceToDelete, locale).title
                  : "",
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setServiceToDelete(null)}
            >
              {tCommon("cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              isLoading={Boolean(
                serviceToDelete && busyServiceId === serviceToDelete.id,
              )}
              onClick={() => void handleConfirmDelete()}
            >
              {tServices("actions.delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
