"use client";

import * as React from "react";
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  Inbox,
  MapPin,
  MessageSquare,
  Plus,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { StateTransition } from "@/components/shared/motion-primitives";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Heading, Text } from "@/components/ui/typography";
import { RequestStatusBadge } from "@/features/requests/components/request-status-badge";
import { formatProfileDate, getProfileInitials } from "@/features/users/utils";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import type { ServiceRequest } from "@/types/service-request";

export interface ProviderRecentRequestsProps {
  requests: ServiceRequest[];
  locale?: Locale;
  isLoading?: boolean;
}

export function RecentRequests({
  requests,
  locale = "ar",
  isLoading = false,
}: ProviderRecentRequestsProps) {
  const tDash = useTranslations("ProviderDashboard");
  const tReq = useTranslations("Requests");

  const ForwardIcon = locale === "ar" ? ArrowLeft : ArrowRight;
  const contentStateKey = isLoading
    ? "loading"
    : requests.length === 0
      ? "empty"
      : "list";

  return (
    <Card className="min-w-0 border border-border/90 bg-emerald-card-gradient shadow-xs">
      <CardHeader className="flex flex-col gap-2 border-b border-border/75 p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:p-5 sm:pb-4">
        <div className="min-w-0 space-y-0.5">
          <CardTitle className="text-base font-semibold text-foreground">
            {tDash("recentRequests.title")}
          </CardTitle>
          <Text variant="muted" className="text-xs">
            {tDash("recentRequests.subtitle")}
          </Text>
        </div>

        <Button
          asChild
          variant="ghost"
          size="sm"
          className="shrink-0 self-start gap-1.5 px-2 text-xs text-brand-text hover:bg-brand-subtle/60 hover:text-brand-text sm:self-auto sm:px-3"
        >
          <Link href={ROUTES.provider.requests}>
            <span>{tDash("recentRequests.viewAll")}</span>
            <ForwardIcon className="size-3.5" />
          </Link>
        </Button>
      </CardHeader>

      <CardContent className="p-0">
        <StateTransition stateKey={contentStateKey}>
          {isLoading ? (
            <div className="divide-y divide-border/60 p-5" aria-busy="true">
              {[1, 2, 3].map((idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between gap-4 py-3.5 first:pt-0 last:pb-0"
                >
                  <div className="flex flex-1 items-center gap-3.5">
                    <Skeleton className="size-9 shrink-0 rounded-full" />
                    <div className="flex-1 space-y-2">
                      <Skeleton className="h-4 w-48 rounded-md" />
                      <Skeleton className="h-3 w-32 rounded-md" />
                    </div>
                  </div>
                  <Skeleton className="h-7 w-20 rounded-md" />
                </div>
              ))}
            </div>
          ) : requests.length === 0 ? (
            <div className="space-y-4 p-10 text-center">
              <div className="mx-auto flex size-12 items-center justify-center rounded-full border border-brand/25 bg-brand-subtle text-brand-text">
                <Inbox className="size-6" aria-hidden="true" />
              </div>
              <div className="mx-auto max-w-md space-y-1">
                <Heading
                  variant="subsection"
                  as="h3"
                  className="text-sm font-semibold text-foreground"
                >
                  {tDash("recentRequests.emptyTitle")}
                </Heading>
                <Text variant="muted" className="text-xs leading-relaxed">
                  {tDash("recentRequests.emptyDescription")}
                </Text>
              </div>

              <div className="pt-1">
                <Button asChild size="sm" className="gap-1.5">
                  <Link href={ROUTES.provider.serviceNew}>
                    <Plus className="size-4" />
                    <span>{tDash("recentRequests.addServiceCta")}</span>
                  </Link>
                </Button>
              </div>
            </div>
          ) : (
            <div className="divide-y divide-border/65">
              {requests.map((request) => {
                const serviceTitle = request.service
                  ? locale === "ar"
                    ? request.service.title_ar
                    : request.service.title_en || request.service.title_ar
                  : tReq("serviceInfoSection");

                const customerName =
                  request.customer?.full_name ?? tReq("customerLabel");
                const formattedDate = formatProfileDate(
                  request.created_at,
                  locale,
                );
                const unreadChatCount = request.unread_chat_count ?? 0;
                const canOpenChat = request.status !== "rejected";

                return (
                  <div
                    key={request.id}
                    className="flex min-w-0 flex-col justify-between gap-3 p-4 transition-colors duration-150 hover:bg-surface/60 sm:flex-row sm:items-center sm:gap-4 sm:p-5"
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <Avatar size="sm" className="mt-0.5 shrink-0">
                        {request.customer?.avatar_url && (
                          <AvatarImage
                            src={request.customer.avatar_url}
                            alt={customerName}
                          />
                        )}
                        <AvatarFallback className="bg-brand-subtle text-xs font-semibold text-brand-text">
                          {getProfileInitials(customerName)}
                        </AvatarFallback>
                      </Avatar>

                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-start gap-x-2 gap-y-1.5 sm:items-center">
                          <Link
                            href={`/provider/requests/${request.id}`}
                            className="min-w-0 max-w-full break-words line-clamp-2 text-sm font-semibold leading-snug text-foreground transition-colors hover:text-brand-text sm:truncate sm:line-clamp-none"
                          >
                            {serviceTitle}
                          </Link>
                          <RequestStatusBadge
                            status={request.status}
                            role="provider"
                            size="sm"
                          />
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
                          <span className="min-w-0 break-words font-medium text-foreground/85">
                            {customerName}
                          </span>
                          <span aria-hidden="true">•</span>
                          <span className="inline-flex items-center gap-1 whitespace-nowrap">
                            <Calendar className="size-3 shrink-0" />
                            <span>{formattedDate}</span>
                          </span>
                          {request.location && (
                            <>
                              <span aria-hidden="true">•</span>
                              <span className="inline-flex max-w-full items-center gap-1 truncate sm:max-w-[160px]">
                                <MapPin className="size-3 shrink-0" />
                                <span className="truncate">
                                  {request.location}
                                </span>
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center justify-end gap-2">
                      {canOpenChat && (
                        <Button
                          asChild
                          variant="ghost"
                          size="sm"
                          className="gap-1.5 text-xs"
                        >
                          <Link href={`/provider/requests/${request.id}/chat`}>
                            <MessageSquare
                              className="size-3.5"
                              aria-hidden="true"
                            />
                            {unreadChatCount > 0 && (
                              <Badge variant="default" className="h-4 px-1.5 text-[10px]">
                                {unreadChatCount}
                              </Badge>
                            )}
                          </Link>
                        </Button>
                      )}
                      <Button
                        asChild
                        variant="outline"
                        size="sm"
                        className="w-full gap-1.5 border-border/90 text-xs hover:border-brand/35 sm:w-auto"
                      >
                        <Link href={`/provider/requests/${request.id}`}>
                          <span>{tDash("recentRequests.openDetails")}</span>
                          <ForwardIcon className="size-3.5" />
                        </Link>
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </StateTransition>
      </CardContent>
    </Card>
  );
}
