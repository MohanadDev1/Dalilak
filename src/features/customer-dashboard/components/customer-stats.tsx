"use client";

import * as React from "react";
import {
  BellRing,
  CheckCircle2,
  Heart,
  Layers,
} from "lucide-react";
import { useTranslations } from "next-intl";

import {
  AnimatedNumber,
  StaggerContainer,
  StaggerItem,
} from "@/components/shared/motion-primitives";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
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
      key: "active",
      href: `${ROUTES.customer.requests}?group=active`,
      label: tDash("stats.activeRequests"),
      description: tDash("stats.activeRequestsDesc"),
      value: stats.activeRequests,
      icon: Layers,
      iconStyles: "border border-brand/25 bg-brand-subtle text-brand-text",
    },
    {
      key: "action_required",
      href: `${ROUTES.customer.requests}?group=action_required`,
      label: tDash("stats.actionRequired"),
      description: tDash("stats.actionRequiredDesc"),
      value: stats.actionRequiredCount,
      icon: BellRing,
      iconStyles:
        "border border-warning/25 bg-warning-subtle text-warning-subtle-foreground",
    },
    {
      key: "completed",
      href: `${ROUTES.customer.requests}?status=completed`,
      label: tDash("stats.completedRequests"),
      description: tDash("stats.completedRequestsDesc"),
      value: stats.completedRequests,
      icon: CheckCircle2,
      iconStyles:
        "border border-success/25 bg-success-subtle text-success-subtle-foreground",
    },
    {
      key: "favorites",
      href: ROUTES.customer.favorites,
      label: tDash("stats.favoriteProviders"),
      description: tDash("stats.favoriteProvidersDesc"),
      value: stats.favoriteProvidersCount,
      icon: Heart,
      iconStyles:
        "border border-info/25 bg-info-subtle text-info-subtle-foreground",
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
              <Link
                href={item.href}
                className="block h-full rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Card className="h-full min-w-0 border border-border/90 bg-emerald-card-gradient shadow-xs transition-colors duration-150 hover:border-brand/40">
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
              </Link>
            </StaggerItem>
          );
        })}
      </StaggerContainer>
    </section>
  );
}
