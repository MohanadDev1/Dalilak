"use client";

import * as React from "react";
import {
  Briefcase,
  CheckCircle2,
  Clock,
  Database,
  FileText,
  KeyRound,
  Lock,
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
import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui";
import type { AdminOverviewStats, AdminUserContext } from "@/types";

export interface AdminOverviewProps {
  stats: AdminOverviewStats;
  admin: AdminUserContext;
}

export function AdminOverview({ stats, admin }: AdminOverviewProps) {
  const tAdmin = useTranslations("Admin");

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

  const foundationModules = [
    {
      id: "users-module",
      titleKey: "modules.usersTitle",
      descKey: "modules.usersDesc",
      icon: Users,
      badgeKey: "modules.foundationReady",
    },
    {
      id: "providers-module",
      titleKey: "modules.providersTitle",
      descKey: "modules.providersDesc",
      icon: ShieldCheck,
      badgeKey: "modules.foundationReady",
    },
    {
      id: "services-module",
      titleKey: "modules.servicesTitle",
      descKey: "modules.servicesDesc",
      icon: Briefcase,
      badgeKey: "modules.foundationReady",
    },
    {
      id: "requests-module",
      titleKey: "modules.requestsTitle",
      descKey: "modules.requestsDesc",
      icon: FileText,
      badgeKey: "modules.foundationReady",
    },
    {
      id: "reviews-module",
      titleKey: "modules.reviewsTitle",
      descKey: "modules.reviewsDesc",
      icon: Star,
      badgeKey: "modules.foundationReady",
    },
    {
      id: "settings-module",
      titleKey: "modules.settingsTitle",
      descKey: "modules.settingsDesc",
      icon: Lock,
      badgeKey: "modules.foundationReady",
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
                {admin.role.toUpperCase()}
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

      {/* Navigation Foundations for Future Admin Modules */}
      <section className="space-y-4">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-base font-semibold text-foreground">
              {tAdmin("modulesCard.title")}
            </h3>
            <Badge variant="outline" className="border-brand/30 text-[10px]">
              {tAdmin("modulesCard.foundationBadge")}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            {tAdmin("modulesCard.description")}
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {foundationModules.map((mod) => {
            const Icon = mod.icon;
            return (
              <Card
                key={mod.id}
                className="group border-dashed border-border/80 bg-surface/50 transition-colors duration-150 hover:border-brand/35 hover:bg-surface/80"
              >
                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between">
                    <div className="flex size-8 items-center justify-center rounded-md bg-muted text-muted-foreground transition-colors duration-150 group-hover:bg-brand-subtle group-hover:text-brand-text">
                      <Icon className="size-4" />
                    </div>
                    <Badge
                      variant="secondary"
                      className="text-[10px] font-normal"
                    >
                      {tAdmin(mod.badgeKey as never)}
                    </Badge>
                  </div>
                  <CardTitle className="pt-2 text-sm font-semibold">
                    {tAdmin(mod.titleKey as never)}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <CardDescription className="text-xs leading-relaxed">
                    {tAdmin(mod.descKey as never)}
                  </CardDescription>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </section>
    </div>
  );
}
