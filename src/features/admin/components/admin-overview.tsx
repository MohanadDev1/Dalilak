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
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import type { AdminOverviewStats, AdminUserContext } from "@/types";

export interface AdminOverviewProps {
  stats: AdminOverviewStats;
  admin: AdminUserContext;
}

export function AdminOverview({ stats, admin }: AdminOverviewProps) {
  const tAdmin = useTranslations("Admin");
  const adminRoleLabel =
    admin.role === "super_admin"
      ? tAdmin("roles.super_admin")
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

  const platformModules: Array<{
    id: string;
    titleKey: string;
    descKey: string;
    icon: typeof Users;
    href?: string;
    isLive: boolean;
    count?: number;
  }> = [
    {
      id: "users-module",
      titleKey: "modules.usersTitle",
      descKey: "modules.usersDesc",
      icon: Users,
      href: "/admin/users",
      isLive: true,
      count: stats.totalUsers,
    },
    {
      id: "categories-module",
      titleKey: "modules.categoriesTitle",
      descKey: "modules.categoriesDesc",
      icon: Layers,
      href: "/admin/categories",
      isLive: true,
    },
    {
      id: "providers-module",
      titleKey: "modules.providersTitle",
      descKey: "modules.providersDesc",
      icon: ShieldCheck,
      href: "/admin/users?role=provider",
      isLive: true,
      count: stats.totalProviders,
    },
    {
      id: "services-module",
      titleKey: "modules.servicesTitle",
      descKey: "modules.servicesDesc",
      icon: Briefcase,
      href: ROUTES.services,
      isLive: true,
      count: stats.totalServices,
    },
    {
      id: "reviews-module",
      titleKey: "modules.reviewsTitle",
      descKey: "modules.reviewsDesc",
      icon: Star,
      isLive: false,
      count: stats.totalReviews,
    },
    {
      id: "settings-module",
      titleKey: "modules.settingsTitle",
      descKey: "modules.settingsDesc",
      icon: Settings,
      href: "/admin/settings",
      isLive: true,
    },
  ];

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

          <div className="flex items-center gap-3">
            <div className="rounded-xl border border-border/80 bg-card/90 p-3 text-start shadow-xs backdrop-blur-xs">
              <span className="block text-[11px] font-medium text-muted-foreground">
                {tAdmin("currentSessionRole")}
              </span>
              <span className="font-mono text-xs font-semibold text-foreground">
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
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          {statCards.map((card) => {
            const Icon = card.icon;
            return (
              <StaggerItem key={card.id} distance={6}>
                <Card className="relative h-full overflow-hidden border border-border/90 bg-emerald-card-gradient shadow-xs transition-colors duration-150 hover:border-brand/30">
                  <CardHeader className="flex flex-row items-center justify-between pb-2">
                    <CardTitle className="text-xs font-medium text-muted-foreground">
                      {card.title}
                    </CardTitle>
                    <div
                      className={`flex size-8 items-center justify-center rounded-lg ${card.bgColor} ${card.color}`}
                    >
                      <Icon className="size-4" />
                    </div>
                  </CardHeader>
                  <CardContent>
                    <div className="font-heading text-2xl font-bold tracking-tight text-foreground">
                      <AnimatedNumber value={card.value} />
                    </div>
                    <p className="mt-1 text-[11px] text-muted-foreground">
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
          <div className="flex items-center gap-2">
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

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {platformModules.map((mod) => {
            const Icon = mod.icon;
            const cardBody = (
              <Card
                className={
                  mod.isLive
                    ? "group h-full border border-border/90 bg-emerald-card-gradient shadow-xs transition-colors duration-150 hover:border-brand/45"
                    : "group h-full border-dashed border-border/80 bg-surface/50 transition-colors duration-150"
                }
              >
                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between gap-2">
                    <div
                      className={
                        mod.isLive
                          ? "flex size-8 items-center justify-center rounded-md bg-brand-subtle text-brand-text"
                          : "flex size-8 items-center justify-center rounded-md bg-muted text-muted-foreground"
                      }
                    >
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
                        variant={mod.isLive ? "success" : "secondary"}
                        className="text-[10px] font-normal"
                      >
                        {mod.isLive
                          ? tAdmin("modules.activeBadge")
                          : tAdmin("modules.foundationReady")}
                      </Badge>
                    </div>
                  </div>
                  <CardTitle className="flex items-center justify-between gap-2 pt-2 text-sm font-semibold">
                    <span>{tAdmin(mod.titleKey as never)}</span>
                    {mod.isLive && (
                      <ArrowUpRight
                        className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-brand-text rtl:group-hover:-translate-x-0.5"
                        aria-hidden="true"
                      />
                    )}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <CardDescription className="text-xs leading-relaxed">
                    {tAdmin(mod.descKey as never)}
                  </CardDescription>
                </CardContent>
              </Card>
            );

            if (mod.isLive && mod.href) {
              return (
                <Link
                  key={mod.id}
                  href={mod.href}
                  className="block h-full rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/70"
                >
                  {cardBody}
                </Link>
              );
            }

            return (
              <div key={mod.id} className="h-full">
                {cardBody}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
