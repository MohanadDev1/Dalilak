"use client";

import * as React from "react";
import { motion, useReducedMotion } from "motion/react";
import { ChevronDown, Inbox, Search, SlidersHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";

import { StateTransition } from "@/components/shared/motion-primitives";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Heading, Text } from "@/components/ui/typography";
import { PaginationNav } from "@/components/shared/pagination-nav";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { MOTION_EASING, REDUCED_MOTION_TRANSITION } from "@/lib/motion";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import {
  ALL_REQUEST_STATUSES,
  normalizeRequestStatus,
  type RequestActorRole,
  type RequestStatus,
} from "@/types/request-status";
import type { ServiceRequest } from "@/types/service-request";
import { RequestCard } from "./request-card";

export type RequestListFilterGroup =
  | "all"
  | "active"
  | "action_required"
  | "closed";

export interface RequestListProps {
  requests: ServiceRequest[];
  role: RequestActorRole;
  locale?: Locale;
  currentPage?: number;
  totalPages?: number;
  totalCount?: number;
  currentStatus?: RequestStatus | "all";
  currentGroup?: RequestListFilterGroup;
  statusCounts?: Record<RequestStatus | "all", number>;
  basePath?: string;
}

export function RequestList({
  requests,
  role,
  locale = "ar",
  currentPage = 1,
  totalPages = 1,
  totalCount,
  currentStatus = "all",
  currentGroup = "all",
  statusCounts: statusCountsProp,
  basePath,
}: RequestListProps) {
  const tReq = useTranslations("Requests");
  const prefersReducedMotion = Boolean(useReducedMotion());
  const [selectedFilter, setSelectedFilter] = React.useState<
    RequestStatus | "all"
  >(currentStatus);
  const [selectedGroup, setSelectedGroup] =
    React.useState<RequestListFilterGroup>(currentGroup);
  const [showDetailedStatuses, setShowDetailedStatuses] = React.useState(
    currentStatus !== "all",
  );

  React.useEffect(() => {
    setSelectedFilter(currentStatus);
    if (currentStatus !== "all") {
      setShowDetailedStatuses(true);
    }
  }, [currentStatus]);

  React.useEffect(() => {
    setSelectedGroup(currentGroup);
  }, [currentGroup]);

  const statusLabels: Record<RequestStatus, string> = {
    pending: tReq("statusPending"),
    accepted: tReq("statusAccepted"),
    in_progress: tReq("statusInProgress"),
    delivered: tReq("statusDelivered"),
    revision_requested: tReq("statusRevisionRequested"),
    completed: tReq("statusCompleted"),
    rejected: tReq("statusRejected"),
    cancelled: tReq("statusCancelled"),
  };

  // Count requests per status
  const effectiveStatusCounts = React.useMemo(() => {
    if (statusCountsProp) {
      return statusCountsProp;
    }

    const counts: Record<RequestStatus | "all", number> = {
      all: requests.length,
      pending: 0,
      accepted: 0,
      in_progress: 0,
      delivered: 0,
      revision_requested: 0,
      completed: 0,
      rejected: 0,
      cancelled: 0,
    };

    for (const req of requests) {
      const norm = normalizeRequestStatus(req.status);
      counts[norm] = (counts[norm] ?? 0) + 1;
    }

    return counts;
  }, [requests, statusCountsProp]);

  const filteredRequests = React.useMemo(() => {
    if (basePath) {
      return requests;
    }
    if (selectedFilter !== "all") {
      return requests.filter(
        (req) => normalizeRequestStatus(req.status) === selectedFilter,
      );
    }
    if (selectedGroup === "active") {
      return requests.filter((req) => {
        const st = normalizeRequestStatus(req.status);
        return (
          st === "pending" ||
          st === "accepted" ||
          st === "in_progress" ||
          st === "delivered" ||
          st === "revision_requested"
        );
      });
    }
    if (selectedGroup === "action_required") {
      return requests.filter((req) => {
        const st = normalizeRequestStatus(req.status);
        return role === "customer"
          ? st === "accepted" || st === "delivered"
          : st === "pending" || st === "revision_requested";
      });
    }
    if (selectedGroup === "closed") {
      return requests.filter((req) => {
        const st = normalizeRequestStatus(req.status);
        return st === "completed" || st === "rejected" || st === "cancelled";
      });
    }
    return requests;
  }, [basePath, requests, role, selectedFilter, selectedGroup]);

  const totalAll = effectiveStatusCounts.all ?? requests.length;

  if (totalAll === 0) {
    return (
      <Card className="space-y-4 border border-border/90 bg-emerald-card-gradient p-10 text-center shadow-xs">
        <div className="mx-auto flex size-14 items-center justify-center rounded-full border border-brand/25 bg-brand-subtle text-brand-text">
          <Inbox className="size-7" aria-hidden="true" />
        </div>
        <div className="mx-auto max-w-md space-y-1.5">
          <Heading variant="subsection" as="h2" className="text-lg font-semibold">
            {role === "customer"
              ? tReq("customerEmptyTitle")
              : tReq("providerEmptyTitle")}
          </Heading>
          <Text variant="muted" className="text-xs leading-relaxed">
            {role === "customer"
              ? tReq("customerEmptyDesc")
              : tReq("providerEmptyDesc")}
          </Text>
        </div>

        {role === "customer" && (
          <div className="pt-2">
            <Button asChild size="sm" className="gap-2">
              <Link href={ROUTES.services}>
                <Search className="size-4" />
                <span>{tReq("browseMoreServices")}</span>
              </Link>
            </Button>
          </div>
        )}
      </Card>
    );
  }

  const activeFilterKey = basePath ? currentStatus : selectedFilter;
  const activeGroupKey: RequestListFilterGroup =
    activeFilterKey !== "all"
      ? "all"
      : basePath
        ? currentGroup
        : selectedGroup;

  const activeGroupCount =
    effectiveStatusCounts.pending +
    effectiveStatusCounts.accepted +
    effectiveStatusCounts.in_progress +
    effectiveStatusCounts.delivered +
    effectiveStatusCounts.revision_requested;

  const actionRequiredGroupCount =
    role === "customer"
      ? effectiveStatusCounts.accepted + effectiveStatusCounts.delivered
      : effectiveStatusCounts.pending +
        effectiveStatusCounts.revision_requested;

  const closedGroupCount =
    effectiveStatusCounts.completed +
    effectiveStatusCounts.rejected +
    effectiveStatusCounts.cancelled;

  const primaryGroups: Array<{
    key: RequestListFilterGroup;
    label: string;
    count: number;
    href?: string;
  }> = [
    {
      key: "all",
      label: tReq("groups.all"),
      count: effectiveStatusCounts.all,
      href: basePath || undefined,
    },
    {
      key: "active",
      label: tReq("groups.active"),
      count: activeGroupCount,
      href: basePath ? `${basePath}?group=active` : undefined,
    },
    {
      key: "action_required",
      label: tReq("groups.actionRequired"),
      count: actionRequiredGroupCount,
      href: basePath ? `${basePath}?group=action_required` : undefined,
    },
    {
      key: "closed",
      label: tReq("groups.closed"),
      count: closedGroupCount,
      href: basePath ? `${basePath}?group=closed` : undefined,
    },
  ];

  const filterTabs: Array<{
    key: RequestStatus | "all";
    label: string;
    count: number;
    href?: string;
  }> = [
    {
      key: "all",
      label: tReq("filterAll"),
      count: effectiveStatusCounts.all,
      href: basePath || undefined,
    },
    ...ALL_REQUEST_STATUSES.map((st) => ({
      key: st,
      label: statusLabels[st],
      count: effectiveStatusCounts[st] ?? 0,
      href: basePath ? `${basePath}?status=${st}` : undefined,
    })),
  ];

  const listStateKey =
    filteredRequests.length === 0
      ? `empty:${activeGroupKey}:${activeFilterKey}`
      : `list:${activeGroupKey}:${activeFilterKey}:${currentPage}:${filteredRequests.length}`;

  return (
    <div className="min-w-0 space-y-5">
      {/* 4 Primary Group Tabs (All, Active, Requires Action, Closed) */}
      <div className="space-y-3 border-b border-border/80 pb-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label={tReq("groups.ariaLabel")}
            data-request-primary-groups="true"
            className="flex max-w-full flex-nowrap overflow-x-auto sm:flex-wrap items-center gap-2"
          >
            {primaryGroups.map((group) => {
              const isSelected =
                activeFilterKey === "all" && activeGroupKey === group.key;
              const groupClass = cn(
                "relative inline-flex shrink-0 min-h-9 items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/70",
                isSelected
                  ? "bg-primary text-primary-foreground shadow-2xs ring-1 ring-brand/35"
                  : "border border-border/75 bg-surface/65 text-muted-foreground hover:border-brand/30 hover:bg-surface hover:text-foreground",
              );

              const content = (
                <>
                  <span className="whitespace-nowrap">{group.label}</span>
                  <Badge
                    variant={isSelected ? "secondary" : "outline"}
                    className={cn(
                      "font-numeric px-1.5 py-0 text-[10px]",
                      isSelected &&
                        "border-transparent bg-primary-foreground/20 text-primary-foreground",
                    )}
                  >
                    {group.count}
                  </Badge>
                </>
              );

              if (group.href) {
                return (
                  <Link
                    key={group.key}
                    href={group.href}
                    role="tab"
                    scroll={false}
                    aria-selected={isSelected}
                    className={groupClass}
                  >
                    {content}
                  </Link>
                );
              }

              return (
                <button
                  key={group.key}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => {
                    setSelectedFilter("all");
                    setSelectedGroup(group.key);
                  }}
                  className={groupClass}
                >
                  {content}
                </button>
              );
            })}
          </div>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setShowDetailedStatuses((prev) => !prev)}
            aria-expanded={showDetailedStatuses}
            className="h-8 gap-1.5 text-xs text-muted-foreground hover:text-foreground"
          >
            <SlidersHorizontal className="size-3.5" aria-hidden="true" />
            <span>{tReq("groups.detailedStatusesToggle")}</span>
            <ChevronDown
              className={cn(
                "size-3.5 transition-transform duration-150",
                showDetailedStatuses && "rotate-180",
              )}
              aria-hidden="true"
            />
          </Button>
        </div>

        {/* Detailed Status Filter Tabs (preserved for granular filtering & deep links) */}
        {showDetailedStatuses && (
          <div
            role="tablist"
            aria-label={tReq("filterAll")}
            data-request-detailed-statuses="true"
            className="flex max-w-full flex-nowrap overflow-x-auto sm:flex-wrap items-center gap-1.5 pt-1"
          >
            {filterTabs.map((tab) => {
              const isSelected =
                activeFilterKey === tab.key &&
                (tab.key !== "all" || activeGroupKey === "all");
              const tabContent = (
                <>
                  {isSelected && (
                    <motion.span
                      layoutId={
                        prefersReducedMotion
                          ? undefined
                          : `request-filter-tab-${role}`
                      }
                      transition={
                        prefersReducedMotion
                          ? REDUCED_MOTION_TRANSITION
                          : { duration: 0.2, ease: MOTION_EASING.standard }
                      }
                      aria-hidden="true"
                      className="absolute inset-0 rounded-lg bg-brand/90 shadow-2xs"
                    />
                  )}
                  <span className="relative z-10 whitespace-nowrap">
                    {tab.label}
                  </span>
                  <Badge
                    variant={isSelected ? "secondary" : "outline"}
                    className={cn(
                      "font-numeric relative z-10 px-1.5 py-0 text-[10px]",
                      isSelected &&
                        "border-transparent bg-brand-foreground/20 text-brand-foreground",
                    )}
                  >
                    {tab.count}
                  </Badge>
                </>
              );

              const tabClass = cn(
                "relative inline-flex shrink-0 min-h-8 items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/70",
                isSelected
                  ? "text-brand-foreground"
                  : "border border-border/75 bg-card/75 text-muted-foreground hover:border-brand/30 hover:text-foreground",
              );

              if (tab.href) {
                return (
                  <Link
                    key={tab.key}
                    href={tab.href}
                    role="tab"
                    scroll={false}
                    aria-selected={isSelected}
                    className={tabClass}
                  >
                    {tabContent}
                  </Link>
                );
              }

              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => {
                    setSelectedGroup("all");
                    setSelectedFilter(tab.key);
                  }}
                  className={tabClass}
                >
                  {tabContent}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Filtered Results */}
      <StateTransition stateKey={listStateKey}>
        {filteredRequests.length === 0 ? (
          <Card className="space-y-3 border border-border/90 bg-emerald-card-gradient p-8 text-center shadow-xs">
            <Heading variant="subsection" as="h3" className="text-sm font-semibold">
              {tReq("filterEmptyTitle")}
            </Heading>
            <Text variant="muted" className="text-xs">
              {tReq("filterEmptyDesc")}
            </Text>
            <div className="pt-1">
              {basePath ? (
                <Button asChild variant="outline" size="sm">
                  <Link href={basePath} scroll={false}>
                    {tReq("filterAll")}
                  </Link>
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setSelectedFilter("all")}
                >
                  {tReq("filterAll")}
                </Button>
              )}
            </div>
          </Card>
        ) : (
          <div className="grid min-w-0 gap-4">
            {filteredRequests.map((request) => (
              <RequestCard
                key={request.id}
                request={request}
                role={role}
                locale={locale}
              />
            ))}
          </div>
        )}
      </StateTransition>

      {/* Pagination Controls */}
      {totalPages > 1 && basePath && (
        <div className="pt-4 flex justify-center">
          <PaginationNav
            page={currentPage}
            totalPages={totalPages}
            totalCount={totalCount}
            hrefForPage={(p: number) => {
              const params = new URLSearchParams();
              if (activeFilterKey !== "all") {
                params.set("status", activeFilterKey);
              } else if (activeGroupKey !== "all") {
                params.set("group", activeGroupKey);
              }
              if (p > 1) {
                params.set("page", String(p));
              }
              const qs = params.toString();
              return qs ? `${basePath}?${qs}` : basePath;
            }}
          />
        </div>
      )}
    </div>
  );
}
