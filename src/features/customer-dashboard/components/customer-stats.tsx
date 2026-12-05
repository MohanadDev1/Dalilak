"use client";

import * as React from "react";
import {
  CheckCircle2,
  Clock,
  Layers,
  ThumbsUp,
} from "lucide-react";
import { useTranslations } from "next-intl";

import {
  AnimatedNumber,
  StaggerContainer,
  StaggerItem,
} from "@/components/shared/motion-primitives";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { CustomerRequestStatistics } from "../lib/dashboard-data";

export interface CustomerStatsProps {
  stats: CustomerRequestStatistics;
  isLoading?: boolean;
}

export function CustomerStats({
  stats,
  isLoading = false,
}: CustomerStatsProps) {
  const tDash = useTranslations("CustomerDashboard");

  const items = [
    {
      key: "total",
      label: tDash("stats.totalRequests"),
      description: tDash("stats.totalRequestsDesc"),
      value: stats.totalRequests,
      icon: Layers,
      iconStyles: "border border-brand/25 bg-brand-subtle text-brand-text",
    },
    {
      key: "pending",
      label: tDash("stats.pendingRequests"),
      description: tDash("stats.pendingRequestsDesc"),
      value: stats.pendingRequests,
      icon: Clock,
      iconStyles:
        "border border-warning/25 bg-warning-subtle text-warning-subtle-foreground",
    },
    {
      key: "accepted",
      label: tDash("stats.acceptedRequests"),
      description: tDash("stats.acceptedRequestsDesc"),
      value: stats.acceptedRequests,
      icon: ThumbsUp,
      iconStyles:
        "border border-info/25 bg-info-subtle text-info-subtle-foreground",
    },
    {
      key: "completed",
      label: tDash("stats.completedRequests"),
      description: tDash("stats.completedRequestsDesc"),
      value: stats.completedRequests,
      icon: CheckCircle2,
      iconStyles:
        "border border-success/25 bg-success-subtle text-success-subtle-foreground",
    },
  ];

  return (
    <section aria-label={tDash("stats.sectionTitle")}>
      <StaggerContainer
        staggerChildren={0.035}
        delayChildren={0.01}
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <StaggerItem key={item.key} distance={6} className="min-w-0">
              <Card className="h-full min-w-0 border border-border/90 bg-emerald-card-gradient shadow-xs transition-colors duration-150 hover:border-brand/30">
                <CardContent className="flex items-start justify-between gap-3 p-4 sm:gap-4 sm:p-5">
                  <div className="min-w-0 flex-1 space-y-1">
                    <span className="block text-xs font-medium text-muted-foreground">
                      {item.label}
                    </span>
                    {isLoading ? (
                      <Skeleton className="h-8 w-14 rounded-md" />
                    ) : (
                      <span className="block text-2xl font-bold tracking-tight text-foreground">
                        <AnimatedNumber value={item.value} />
                      </span>
                    )}
                    <span className="block text-[11px] text-muted-foreground/85">
                      {item.description}
                    </span>
                  </div>

                  <div
                    className={cn(
                      "flex size-10 shrink-0 items-center justify-center rounded-xl",
                      item.iconStyles,
                    )}
                  >
                    <Icon className="size-5" aria-hidden="true" />
                  </div>
                </CardContent>
              </Card>
            </StaggerItem>
          );
        })}
      </StaggerContainer>
    </section>
  );
}
