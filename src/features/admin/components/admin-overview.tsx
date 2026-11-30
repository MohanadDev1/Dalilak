"use client";

import * as React from "react";
import {
  ArrowUpRight,
  Briefcase,
  CheckCircle2,
  Clock,
  Database,
  FileText,
  KeyRound,
  Layers,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Star,
  Users,
} from "lucide-react";
import { useTranslations } from "next-intl";

import {
  AnimatedNumber,
  StaggerContainer,
  StaggerItem,
} from "@/components/shared/motion-primitives";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Link } from "@/lib/i18n/navigation";
import type { AdminOverviewStats, AdminUserContext } from "@/types";
import { ADMIN_NAV_SECTIONS } from "../constants";

const PLANNED_MODULE_ICON_MAP: Record<
  string,
  React.ComponentType<{ className?: string }>
> = {
  ShieldCheck,
  Briefcase,
  FileText,
  Star,
};

export interface AdminOverviewProps {
  stats: AdminOverviewStats;
  admin: AdminUserContext;
}

export function AdminOverview({ stats, admin }: AdminOverviewProps) {
  const tAdmin = useTranslations("Admin");
  const adminRoleLabel =
    admin.role === "super_admin"
      ? tAdmin("roles.super_admin")
      : admin.role === "support_admin"
        ? tAdmin("roles.support_admin")
        : admin.role === "moderator"
          ? tAdmin("roles.moderator")
          : tAdmin("roles.admin");

  const statCards = [
    {
      id: "users",
      title: tAdmin("stats.totalUsers"),
      value: stats.totalUsers,
      icon: Users,
      color: "text-info-subtle-foreground",
      bgColor: "bg-info-subtle",
      description: tAdmin("stats.totalUsersDesc"),
    },
    {
      id: "providers",
      title: tAdmin("stats.totalProviders"),
      value: stats.totalProviders,
      icon: ShieldCheck,
      color: "text-success-subtle-foreground",
      bgColor: "bg-success-subtle",
      description: `${stats.verifiedProviders} ${tAdmin("stats.verifiedLabel")}`,
    },
    {
      id: "pending_verification",
      title: tAdmin("stats.pendingProviders"),
      value: stats.pendingProviders,
      icon: Clock,
      color: "text-warning-subtle-foreground",
      bgColor: "bg-warning-subtle",
      description: tAdmin("stats.pendingProvidersDesc"),
    },
    {
      id: "services",
      title: tAdmin("stats.totalServices"),
      value: stats.totalServices,
      icon: Briefcase,
      color: "text-primary",
      bgColor: "bg-primary-subtle",
      description: tAdmin("stats.totalServicesDesc"),
    },
    {
      id: "requests",
      title: tAdmin("stats.totalRequests"),
      value: stats.totalServiceRequests,
      icon: FileText,
      color: "text-accent-subtle-foreground",
      bgColor: "bg-accent-subtle",
      description: tAdmin("stats.totalRequestsDesc"),
    },
    {
      id: "reviews",
      title: tAdmin("stats.totalReviews"),
      value: stats.totalReviews,
      icon: Star,
      color: "text-warning-subtle-foreground",
      bgColor: "bg-warning-subtle",
      description: tAdmin("stats.totalReviewsDesc"),
    },
  ];

  const activeModules: Array<{
    id: string;
    titleKey: string;
    descKey: string;
    icon: typeof Users;
    href: string;
    count?: number;
  }> = [
    {
      id: "users-module",
      titleKey: "modules.usersTitle",
      descKey: "modules.usersDesc",
      icon: Users,
      href: "/admin/users",
      count: stats.totalUsers,
    },
    {
      id: "categories-module",
      titleKey: "modules.categoriesTitle",
      descKey: "modules.categoriesDesc",
      icon: Layers,
      href: "/admin/categories",
    },
    {
      id: "settings-module",
      titleKey: "modules.settingsTitle",
      descKey: "modules.settingsDesc",
      icon: Settings,
      href: "/admin/settings",
    },
  ];

  const plannedModuleCounts: Record<string, number> = {
    providers: stats.totalProviders,
    services: stats.totalServices,
    requests: stats.totalServiceRequests,
    reviews: stats.totalReviews,
  };

  const plannedModules = React.useMemo(
    () => ADMIN_NAV_SECTIONS.filter((item) => item.isComingSoon),
    [],
  );

  return (
    <div className="space-y-8">
      {/* Welcome Banner */}
      <div className="relative overflow-hidden rounded-2xl border border-brand/30 bg-emerald-surface-gradient p-6 shadow-xs sm:p-8">
        <div
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r from-transparent via-brand/70 to-transparent"
        />
        <div className="relative z-10 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant="outline"
                className="border-primary/40 bg-primary/15 text-[11px] font-semibold text-primary"
              >
                <Shield className="me-1 size-3" />
                {adminRoleLabel}
              </Badge>
              <Badge
                variant="secondary"
                className="border border-success/30 bg-success-subtle text-[11px] text-success-subtle-foreground"
              >
                <CheckCircle2 className="me-1 size-3" />
                {tAdmin("serverGuarded")}
              </Badge>
            </div>
            <h2 className="font-heading text-xl font-bold tracking-tight text-foreground sm:text-2xl">
              {tAdmin("welcome", { name: admin.fullName })}
            </h2>
            <p className="max-w-2xl text-xs text-muted-foreground sm:text-sm">
              {tAdmin("dashboardSubtitle")}
            </p>
          </div>

          <div className="flex min-w-0 items-center gap-3">
            <div className="min-w-0 max-w-full rounded-xl border border-border/80 bg-card/90 p-3 text-start shadow-xs backdrop-blur-xs">
              <span className="block text-[11px] font-medium text-muted-foreground">
                {tAdmin("currentSessionRole")}
              </span>
              <span className="block truncate font-mono text-xs font-semibold text-foreground">
                {admin.email}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Real Platform Statistics Grid */}
      <section className="space-y-4">
        <div>
          <h3 className="text-base font-semibold text-foreground">
            {tAdmin("statsTitle")}
          </h3>
          <p className="text-xs text-muted-foreground">
            {tAdmin("statsSubtitle")}
          </p>
        </div>

        <StaggerContainer
          staggerChildren={0.035}
          delayChildren={0.01}
          className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3"
        >
          {statCards.map((card) => {
            const Icon = card.icon;
            return (
              <StaggerItem key={card.id} distance={6}>
                <Card className="relative h-full overflow-hidden border border-border/90 bg-emerald-card-gradient shadow-xs transition-colors duration-150 hover:border-brand/30">
                  <CardHeader className="flex flex-row items-center justify-between gap-2 p-3.5 pb-1.5 sm:p-6 sm:pb-2">
                    <CardTitle className="text-xs font-medium text-muted-foreground">
                      {card.title}
                    </CardTitle>
                    <div
                      className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${card.bgColor} ${card.color}`}
                    >
                      <Icon className="size-4" />
                    </div>
                  </CardHeader>
                  <CardContent className="p-3.5 pt-0 sm:p-6 sm:pt-0">
                    <div className="font-heading text-xl font-bold tracking-tight text-foreground sm:text-2xl">
                      <AnimatedNumber value={card.value} />
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">
                      {card.description}
                    </p>
                  </CardContent>
                </Card>
              </StaggerItem>
            );
          })}
        </StaggerContainer>
      </section>

      {/* Security Foundation & Architecture Verification */}
      <section className="space-y-4">
        <div>
          <h3 className="text-base font-semibold text-foreground">
            {tAdmin("securityOverviewTitle")}
          </h3>
          <p className="text-xs text-muted-foreground">
            {tAdmin("securityOverviewSubtitle")}
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
            <CardHeader className="pb-2">
              <div className="flex items-center gap-2">
                <div className="flex size-7 items-center justify-center rounded-md bg-success-subtle text-success-subtle-foreground">
                  <Database className="size-4" />
                </div>
                <CardTitle className="text-xs font-semibold">
                  {tAdmin("security.rlsTitle")}
                </CardTitle>
              </div>
            </CardHeader>
            <CardContent>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {tAdmin("security.rlsDesc")}
              </p>
              <div className="mt-3 flex items-center gap-1.5 text-[11px] font-medium text-success-subtle-foreground">
                <CheckCircle2 className="size-3.5" />
                <span>{tAdmin("security.rlsActive")}</span>
              </div>
            </CardContent>
          </Card>

          <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
            <CardHeader className="pb-2">
              <div className="flex items-center gap-2">
                <div className="flex size-7 items-center justify-center rounded-md bg-info-subtle text-info-subtle-foreground">
                  <KeyRound className="size-4" />
                </div>
                <CardTitle className="text-xs font-semibold">
                  {tAdmin("security.rbacTitle")}
                </CardTitle>
              </div>
            </CardHeader>
            <CardContent>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {tAdmin("security.rbacDesc")}
              </p>
              <div className="mt-3 flex items-center gap-1.5 text-[11px] font-medium text-info-subtle-foreground">
                <CheckCircle2 className="size-3.5" />
                <span>{tAdmin("security.rbacActive")}</span>
              </div>
            </CardContent>
          </Card>

          <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
            <CardHeader className="pb-2">
              <div className="flex items-center gap-2">
                <div className="flex size-7 items-center justify-center rounded-md bg-accent-subtle text-accent-subtle-foreground">
                  <ShieldAlert className="size-4" />
                </div>
                <CardTitle className="text-xs font-semibold">
                  {tAdmin("security.escalationTitle")}
                </CardTitle>
              </div>
            </CardHeader>
            <CardContent>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {tAdmin("security.escalationDesc")}
              </p>
              <div className="mt-3 flex items-center gap-1.5 text-[11px] font-medium text-accent-subtle-foreground">
                <CheckCircle2 className="size-3.5" />
                <span>{tAdmin("security.escalationGuarded")}</span>
              </div>
            </CardContent>
          </Card>
        </div>
      </section>

      {/* Operational Platform Modules */}
      <section className="space-y-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold text-foreground">
              {tAdmin("modulesCard.title")}
            </h3>
            <Badge
              variant="secondary"
              className="border border-success/30 bg-success-subtle text-[10px] text-success-subtle-foreground"
            >
              {tAdmin("modulesCard.activeBadge")}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            {tAdmin("modulesCard.description")}
          </p>
        </div>

        <div className="grid gap-3.5 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
          {activeModules.map((mod) => {
            const Icon = mod.icon;
            return (
              <Link
                key={mod.id}
                href={mod.href}
                className="block h-full rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/70"
              >
                <Card className="group h-full border border-border/90 bg-emerald-card-gradient shadow-xs transition-colors duration-150 hover:border-brand/45">
                  <CardHeader className="pb-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex size-8 items-center justify-center rounded-md bg-brand-subtle text-brand-text">
                        <Icon className="size-4" />
                      </div>
                      <div className="flex items-center gap-1.5">
                        {typeof mod.count === "number" && (
                          <Badge
                            variant="outline"
                            className="font-numeric text-[10px]"
                          >
                            {mod.count}
                          </Badge>
                        )}
                        <Badge
                          variant="success"
                          className="text-[10px] font-normal"
                        >
                          {tAdmin("modules.activeBadge")}
                        </Badge>
                      </div>
                    </div>
                    <CardTitle className="flex items-center justify-between gap-2 pt-2 text-sm font-semibold">
                      <span>{tAdmin(mod.titleKey as never)}</span>
                      <ArrowUpRight
                        className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-brand-text rtl:group-hover:-translate-x-0.5"
                        aria-hidden="true"
                      />
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <CardDescription className="text-xs leading-relaxed">
                      {tAdmin(mod.descKey as never)}
                    </CardDescription>
                  </CardContent>
                </Card>
              </Link>
            );
          })}
        </div>

        {/* Compact Secondary Strip for Planned / Coming Soon Modules */}
        {plannedModules.length > 0 && (
          <Card className="border border-dashed border-border/85 bg-surface/45 shadow-none">
            <CardContent className="space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <h4 className="text-xs font-semibold text-foreground">
                    {tAdmin("modulesCard.plannedTitle")}
                  </h4>
                  <p className="text-[11px] text-muted-foreground">
                    {tAdmin("modulesCard.plannedDescription")}
                  </p>
                </div>
                <Badge
                  variant="secondary"
                  className="text-[10px] font-normal text-muted-foreground"
                >
                  {tAdmin("modulesCard.comingSoon")}
                </Badge>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {plannedModules.map((mod) => {
                  const Icon = PLANNED_MODULE_ICON_MAP[mod.iconName] ?? Clock;
                  const count = plannedModuleCounts[mod.id];
                  return (
                    <div
                      key={mod.id}
                      aria-disabled="true"
                      className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-card/65 px-3 py-2 text-xs text-muted-foreground"
                      title={
                        mod.descriptionKey
                          ? tAdmin(mod.descriptionKey as never)
                          : undefined
                      }
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <Icon className="size-3.5 shrink-0 opacity-75" />
                        <span className="truncate font-medium text-foreground/80">
                          {tAdmin(mod.titleKey as never)}
                        </span>
                      </div>
                      {typeof count === "number" && (
                        <Badge
                          variant="outline"
                          className="font-numeric shrink-0 px-1.5 py-0 text-[10px] text-muted-foreground"
                        >
                          {count}
                        </Badge>
                      )}
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        )}
      </section>
    </div>
  );
}
