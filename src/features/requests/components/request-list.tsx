"use client";

import * as React from "react";
import { motion, useReducedMotion } from "motion/react";
import { Inbox, Search } from "lucide-react";
import { useTranslations } from "next-intl";

import { StateTransition } from "@/components/shared/motion-primitives";
import {
  Badge,
  Button,
  Card,
  Heading,
  Text,
} from "@/components/ui";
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

export interface RequestListProps {
  requests: ServiceRequest[];
  role: RequestActorRole;
  locale?: Locale;
}

export function RequestList({
  requests,
  role,
  locale = "ar",
}: RequestListProps) {
  const tReq = useTranslations("Requests");
  const prefersReducedMotion = Boolean(useReducedMotion());
  const [selectedFilter, setSelectedFilter] = React.useState<
    RequestStatus | "all"
  >("all");

  const statusLabels: Record<RequestStatus, string> = {
    pending: tReq("statusPending"),
    accepted: tReq("statusAccepted"),
    in_progress: tReq("statusInProgress"),
    completed: tReq("statusCompleted"),
    rejected: tReq("statusRejected"),
    cancelled: tReq("statusCancelled"),
  };

  // Count requests per status
  const statusCounts = React.useMemo(() => {
    const counts: Record<RequestStatus | "all", number> = {
      all: requests.length,
      pending: 0,
      accepted: 0,
      in_progress: 0,
      completed: 0,
      rejected: 0,
      cancelled: 0,
    };

    for (const req of requests) {
      const norm = normalizeRequestStatus(req.status);
      counts[norm] = (counts[norm] ?? 0) + 1;
    }

    return counts;
  }, [requests]);

  const filteredRequests = React.useMemo(() => {
    if (selectedFilter === "all") {
      return requests;
    }
    return requests.filter(
      (req) => normalizeRequestStatus(req.status) === selectedFilter,
    );
  }, [requests, selectedFilter]);

  if (requests.length === 0) {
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

  const filterTabs: Array<{
    key: RequestStatus | "all";
    label: string;
    count: number;
  }> = [
    { key: "all", label: tReq("filterAll"), count: statusCounts.all },
    ...ALL_REQUEST_STATUSES.map((st) => ({
      key: st,
      label: statusLabels[st],
      count: statusCounts[st] ?? 0,
    })),
  ];

  const listStateKey =
    filteredRequests.length === 0
      ? `empty:${selectedFilter}`
      : `list:${selectedFilter}:${filteredRequests.length}`;

  return (
    <div className="space-y-6">
      {/* Status Filter Tabs */}
      <div
        role="tablist"
        aria-label={tReq("filterAll")}
        className="flex flex-wrap items-center gap-2 border-b border-border/80 pb-3"
      >
        {filterTabs.map((tab) => {
          const isSelected = selectedFilter === tab.key;

          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setSelectedFilter(tab.key)}
              className={cn(
                "relative inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/70",
                isSelected
                  ? "text-primary-foreground"
                  : "border border-border/75 bg-surface/65 text-muted-foreground hover:border-brand/30 hover:bg-surface hover:text-foreground",
              )}
            >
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
                  className="absolute inset-0 rounded-lg bg-primary shadow-2xs ring-1 ring-brand/35"
                />
              )}
              <span className="relative z-10">{tab.label}</span>
              <Badge
                variant={isSelected ? "secondary" : "outline"}
                className={cn(
                  "font-numeric relative z-10 px-1.5 py-0 text-[10px]",
                  isSelected &&
                    "border-transparent bg-primary-foreground/20 text-primary-foreground",
                )}
              >
                {tab.count}
              </Badge>
            </button>
          );
        })}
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
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setSelectedFilter("all")}
              >
                {tReq("filterAll")}
              </Button>
            </div>
          </Card>
        ) : (
          <div className="grid gap-4">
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
    </div>
  );
}
