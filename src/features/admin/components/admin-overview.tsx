"use client";

import * as React from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Award,
  BellRing,
  Briefcase,
  CheckCircle2,
  Clock,
  FileText,
  History,
  Layers,
  Lock,
  MapPin,
  Megaphone,
  Receipt,
  Settings,
  Shield,
  ShieldCheck,
  Star,
  TrendingUp,
  UserCog,
  Users,
} from "lucide-react";
import { useTranslations } from "next-intl";

import {
  AnimatedNumber,
  StaggerContainer,
  StaggerItem,
} from "@/components/shared/motion-primitives";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Link } from "@/lib/i18n/navigation";
import { startNavigationProgress } from "@/lib/navigation-progress";
import type {
  AdminModuleDescKey,
  AdminModuleTitleKey,
  AdminOverviewStats,
  AdminRecentAuditItem,
  AdminUserContext,
  Locale,
} from "@/types";
import { ADMIN_NAV_SECTIONS, ADMIN_PERMISSIONS } from "../constants";
import { hasAdminPermission } from "../lib/admin-rbac";
import {
  type AttentionQueueItem,
  buildAttentionQueueItems,
  buildPermissionScopedTaskCounters,
  filterAdminNavForPermissions,
  getAdminRoleLabel,
} from "../lib/admin-shell-helpers";

const PLANNED_MODULE_ICON_MAP: Record<
  string,
  React.ComponentType<{ className?: string }>
> = {
  ShieldCheck,
  Briefcase,
  FileText,
  Star,
};

const KNOWN_AUDIT_ACTIONS = new Set([
  "suspend_user",
  "reactivate_user",
  "create_category",
  "update_category",
  "activate_category",
  "deactivate_category",
  "reorder_category",
  "reassign_category_services",
  "delete_category",
  "create_subcategory",
  "update_subcategory",
  "activate_subcategory",
  "deactivate_subcategory",
  "delete_subcategory",
  "approve_provider_verification",
  "reject_provider_verification",
  "revoke_provider_verification",
  "approve_qualification",
  "reject_qualification",
  "unpublish_provider_profile",
  "publish_provider_profile",
  "hide_review",
  "unhide_review",
  "delete_review",
  "assign_admin_role",
  "update_admin_role",
  "deactivate_admin_role",
  "reactivate_admin_role",
  "update_platform_setting",
  "create_location",
  "update_location",
  "activate_location",
  "deactivate_location",
  "reorder_location",
  "delete_location",
  "send_system_announcement",
  "run_auto_cancel_requests",
]);

const KNOWN_AUDIT_ENTITIES = new Set([
  "user",
  "admin_role",
  "category",
  "subcategory",
  "provider",
  "qualification",
  "service",
  "service_request",
  "review",
  "payment_receipt",
  "platform_setting",
  "location",
  "announcement",
]);

type AuditActionKey =
  | "recentAudit.actions.suspend_user"
  | "recentAudit.actions.reactivate_user"
  | "recentAudit.actions.create_category"
  | "recentAudit.actions.update_category"
  | "recentAudit.actions.activate_category"
  | "recentAudit.actions.deactivate_category"
  | "recentAudit.actions.reorder_category"
  | "recentAudit.actions.reassign_category_services"
  | "recentAudit.actions.delete_category"
  | "recentAudit.actions.create_subcategory"
  | "recentAudit.actions.update_subcategory"
  | "recentAudit.actions.activate_subcategory"
  | "recentAudit.actions.deactivate_subcategory"
  | "recentAudit.actions.delete_subcategory"
  | "recentAudit.actions.approve_provider_verification"
  | "recentAudit.actions.reject_provider_verification"
  | "recentAudit.actions.revoke_provider_verification"
  | "recentAudit.actions.approve_qualification"
  | "recentAudit.actions.reject_qualification"
  | "recentAudit.actions.unpublish_provider_profile"
  | "recentAudit.actions.publish_provider_profile"
  | "recentAudit.actions.hide_review"
  | "recentAudit.actions.unhide_review"
  | "recentAudit.actions.delete_review"
  | "recentAudit.actions.assign_admin_role"
  | "recentAudit.actions.update_admin_role"
  | "recentAudit.actions.deactivate_admin_role"
  | "recentAudit.actions.reactivate_admin_role"
  | "recentAudit.actions.update_platform_setting"
  | "recentAudit.actions.create_location"
  | "recentAudit.actions.update_location"
  | "recentAudit.actions.activate_location"
  | "recentAudit.actions.deactivate_location"
  | "recentAudit.actions.reorder_location"
  | "recentAudit.actions.delete_location"
  | "recentAudit.actions.send_system_announcement"
  | "recentAudit.actions.run_auto_cancel_requests";

type AuditEntityKey =
  | "recentAudit.entities.user"
  | "recentAudit.entities.admin_role"
  | "recentAudit.entities.category"
  | "recentAudit.entities.subcategory"
  | "recentAudit.entities.provider"
  | "recentAudit.entities.qualification"
  | "recentAudit.entities.service"
  | "recentAudit.entities.service_request"
  | "recentAudit.entities.review"
  | "recentAudit.entities.payment_receipt"
  | "recentAudit.entities.platform_setting"
  | "recentAudit.entities.location"
  | "recentAudit.entities.announcement";

function formatAuditTimestamp(value: string, locale: Locale): string {
  try {
    return new Intl.DateTimeFormat(locale === "ar" ? "ar-YE" : "en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(value));
  } catch {
    return value;
  }
}

export interface AdminOverviewProps {
  stats: AdminOverviewStats;
  admin: AdminUserContext;
  recentAudit: readonly AdminRecentAuditItem[];
  canReadAudit: boolean;
  locale: Locale;
}

export function AdminOverview({
  stats,
  admin,
  recentAudit,
  canReadAudit,
  locale,
}: AdminOverviewProps) {
  const tAdmin = useTranslations("Admin");
  const adminRoleLabel = getAdminRoleLabel(admin.role, tAdmin);

  const canReadUsers = hasAdminPermission(admin, ADMIN_PERMISSIONS.USERS_READ);
  const canReadProviders = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.PROVIDERS_READ,
  );
  const canReadCategories = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.CATEGORIES_READ,
  );
  const canReadServices = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.SERVICES_READ,
  );
  const canReadRequests = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.REQUESTS_READ,
  );
  const canReadPayments = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.PAYMENTS_READ,
  );
  const canReadReviews = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.REVIEWS_READ,
  );
  const canReadSettings = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.SETTINGS_READ,
  );

  const taskCounters = React.useMemo(
    () => buildPermissionScopedTaskCounters(stats, admin),
    [admin, stats],
  );
  const attentionQueueItems = React.useMemo(
    () => buildAttentionQueueItems(taskCounters),
    [taskCounters],
  );

  const statCards: Array<{
    id: string;
    title: string;
    value: number;
    icon: React.ComponentType<{ className?: string }>;
    color: string;
    bgColor: string;
    description: string;
    href: string | null;
    growthDelta7d?: number;
  }> = [
    {
      id: "users",
      title: tAdmin("stats.totalUsers"),
      value: stats.totalUsers,
      icon: Users,
      color: "text-info-subtle-foreground",
      bgColor: "bg-info-subtle",
      description: tAdmin("stats.usersBreakdown", {
        active: stats.activeUsers,
        suspended: stats.suspendedUsers,
      }),
      href: canReadUsers ? "/admin/users" : null,
      growthDelta7d: stats.newUsers7d,
    },
    {
      id: "providers",
      title: tAdmin("stats.totalProviders"),
      value: stats.totalProviders,
      icon: ShieldCheck,
      color: "text-success-subtle-foreground",
      bgColor: "bg-success-subtle",
      description: `${stats.verifiedProviders} ${tAdmin("stats.verifiedLabel")}`,
      href: canReadProviders ? "/admin/providers" : null,
      growthDelta7d: stats.newProviders7d,
    },
    {
      id: "pending_verification",
      title: tAdmin("stats.pendingProviders"),
      value: stats.pendingProviders,
      icon: Clock,
      color: "text-warning-subtle-foreground",
      bgColor: "bg-warning-subtle",
      description: tAdmin("stats.pendingQualificationsBreakdown", {
        count: stats.pendingQualifications,
      }),
      href: canReadProviders ? "/admin/providers?verification=pending" : null,
    },
    {
      id: "categories",
      title: tAdmin("stats.activeCategories"),
      value: stats.activeCategories,
      icon: Layers,
      color: "text-brand-text",
      bgColor: "bg-brand-subtle",
      description: tAdmin("stats.activeCategoriesDesc", {
        total: stats.totalCategories,
      }),
      href: canReadCategories ? "/admin/categories" : null,
    },
    {
      id: "services",
      title: tAdmin("stats.totalServices"),
      value: stats.totalServices,
      icon: Briefcase,
      color: "text-primary",
      bgColor: "bg-primary-subtle",
      description: tAdmin("stats.totalServicesDesc"),
      href: canReadServices ? "/admin/services" : null,
    },
    {
      id: "requests",
      title: tAdmin("stats.totalRequests"),
      value: stats.totalServiceRequests,
      icon: FileText,
      color: "text-accent-subtle-foreground",
      bgColor: "bg-accent-subtle",
      description: tAdmin("stats.requestsBreakdown", {
        pending: stats.pendingRequests,
        expired: stats.expiredPendingRequests,
      }),
      href: canReadRequests
        ? "/admin/requests"
        : canReadSettings
          ? "/admin/settings"
          : null,
      growthDelta7d: stats.newRequests7d,
    },
    {
      id: "pending_receipts",
      title: tAdmin("stats.pendingPaymentReceipts"),
      value: stats.pendingPaymentReceipts,
      icon: Receipt,
      color: "text-warning-subtle-foreground",
      bgColor: "bg-warning-subtle",
      description: tAdmin("stats.pendingPaymentReceiptsDesc"),
      href: canReadPayments ? "/admin/payments?status=pending_review" : null,
    },
    {
      id: "reviews",
      title: tAdmin("stats.totalReviews"),
      value: stats.totalReviews,
      icon: Star,
      color: "text-warning-subtle-foreground",
      bgColor: "bg-warning-subtle",
      description: tAdmin("stats.totalReviewsDesc"),
      href: canReadReviews ? "/admin/reviews" : null,
    },
  ];

  const growthItems = [
    {
      id: "users-growth",
      label: tAdmin("stats.newUsersLabel"),
      last7d: stats.newUsers7d,
      last30d: stats.newUsers30d,
    },
    {
      id: "providers-growth",
      label: tAdmin("stats.newProvidersLabel"),
      last7d: stats.newProviders7d,
      last30d: stats.newProviders30d,
    },
    {
      id: "requests-growth",
      label: tAdmin("stats.newRequestsLabel"),
      last7d: stats.newRequests7d,
      last30d: stats.newRequests30d,
    },
  ];

  const activeModules = React.useMemo(() => {
    const allActiveModules: Array<{
      id: string;
      titleKey: AdminModuleTitleKey;
      descKey: AdminModuleDescKey;
      icon: React.ComponentType<{ className?: string }>;
      href: string;
      count?: number;
      requiredPermission: string;
    }> = [
      {
        id: "users-module",
        titleKey: "modules.usersTitle",
        descKey: "modules.usersDesc",
        icon: Users,
        href: "/admin/users",
        count: stats.totalUsers,
        requiredPermission: ADMIN_PERMISSIONS.USERS_READ,
      },
      {
        id: "providers-module",
        titleKey: "modules.providersTitle",
        descKey: "modules.providersDesc",
        icon: ShieldCheck,
        href: "/admin/providers",
        count: stats.totalProviders,
        requiredPermission: ADMIN_PERMISSIONS.PROVIDERS_READ,
      },
      {
        id: "categories-module",
        titleKey: "modules.categoriesTitle",
        descKey: "modules.categoriesDesc",
        icon: Layers,
        href: "/admin/categories",
        count: stats.activeCategories,
        requiredPermission: ADMIN_PERMISSIONS.CATEGORIES_READ,
      },
      {
        id: "services-module",
        titleKey: "modules.servicesTitle",
        descKey: "modules.servicesDesc",
        icon: Briefcase,
        href: "/admin/services",
        count: stats.totalServices,
        requiredPermission: ADMIN_PERMISSIONS.SERVICES_READ,
      },
      {
        id: "requests-module",
        titleKey: "modules.requestsTitle",
        descKey: "modules.requestsDesc",
        icon: FileText,
        href: "/admin/requests",
        count: stats.totalServiceRequests,
        requiredPermission: ADMIN_PERMISSIONS.REQUESTS_READ,
      },
      {
        id: "payments-module",
        titleKey: "modules.paymentsTitle",
        descKey: "modules.paymentsDesc",
        icon: Receipt,
        href: "/admin/payments",
        count: stats.pendingPaymentReceipts,
        requiredPermission: ADMIN_PERMISSIONS.PAYMENTS_READ,
      },
      {
        id: "reviews-module",
        titleKey: "modules.reviewsTitle",
        descKey: "modules.reviewsDesc",
        icon: Star,
        href: "/admin/reviews",
        count: stats.totalReviews,
        requiredPermission: ADMIN_PERMISSIONS.REVIEWS_READ,
      },
      {
        id: "roles-module",
        titleKey: "modules.rolesTitle",
        descKey: "modules.rolesDesc",
        icon: UserCog,
        href: "/admin/roles",
        requiredPermission: ADMIN_PERMISSIONS.ROLES_MANAGE,
      },
      {
        id: "locations-module",
        titleKey: "modules.locationsTitle",
        descKey: "modules.locationsDesc",
        icon: MapPin,
        href: "/admin/locations",
        requiredPermission: ADMIN_PERMISSIONS.LOCATIONS_MANAGE,
      },
      {
        id: "announcements-module",
        titleKey: "modules.announcementsTitle",
        descKey: "modules.announcementsDesc",
        icon: Megaphone,
        href: "/admin/announcements",
        requiredPermission: ADMIN_PERMISSIONS.SETTINGS_READ,
      },
      {
        id: "audit-logs-module",
        titleKey: "modules.auditLogsTitle",
        descKey: "modules.auditLogsDesc",
        icon: History,
        href: "/admin/audit-logs",
        requiredPermission: ADMIN_PERMISSIONS.AUDIT_READ,
      },
      {
        id: "settings-module",
        titleKey: "modules.settingsTitle",
        descKey: "modules.settingsDesc",
        icon: Settings,
        href: "/admin/settings",
        requiredPermission: ADMIN_PERMISSIONS.SETTINGS_READ,
      },
    ];

    return allActiveModules.filter((mod) =>
      hasAdminPermission(admin, mod.requiredPermission),
    );
  }, [
    admin,
    stats.activeCategories,
    stats.pendingPaymentReceipts,
    stats.totalProviders,
    stats.totalReviews,
    stats.totalServiceRequests,
    stats.totalServices,
    stats.totalUsers,
  ]);

  const plannedModuleCounts: Record<string, number> = {
    services: stats.totalServices,
    requests: stats.totalServiceRequests,
    reviews: stats.totalReviews,
  };

  const plannedModules = React.useMemo(
    () =>
      filterAdminNavForPermissions(ADMIN_NAV_SECTIONS, admin).filter(
        (item) => item.isComingSoon,
      ),
    [admin],
  );

  const getAttentionIcon = (id: AttentionQueueItem["id"]) => {
    switch (id) {
      case "pending_providers":
        return ShieldCheck;
      case "pending_qualifications":
        return Award;
      case "expired_requests":
        return AlertTriangle;
      case "pending_receipts":
        return Receipt;
    }
  };

  return (
    <div className="space-y-8">
      {/* Welcome Banner (Single serverGuarded badge lives in AdminHeader) */}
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
                <Shield className="me-1 size-3" aria-hidden="true" />
                {adminRoleLabel}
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

      {/* Actionable KPI Cards Grid */}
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
          className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4"
        >
          {statCards.map((card) => {
            const Icon = card.icon;
            const innerCard = (
              <Card
                className={`relative h-full overflow-hidden border border-border/90 bg-emerald-card-gradient shadow-xs transition-colors duration-150 ${
                  card.href ? "group hover:border-brand/50" : ""
                }`}
              >
                <CardHeader className="flex flex-row items-center justify-between gap-2 p-3.5 pb-1.5 sm:p-5 sm:pb-2">
                  <CardTitle className="text-xs font-medium text-muted-foreground">
                    {card.title}
                  </CardTitle>
                  <div
                    className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${card.bgColor} ${card.color}`}
                  >
                    <Icon className="size-4" aria-hidden="true" />
                  </div>
                </CardHeader>
                <CardContent className="p-3.5 pt-0 sm:p-5 sm:pt-0">
                  <div className="flex items-baseline justify-between gap-2">
                    <div className="font-heading text-xl font-bold tracking-tight text-foreground sm:text-2xl">
                      <AnimatedNumber value={card.value} />
                    </div>
                    {card.href && (
                      <ArrowUpRight
                        className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-brand-text rtl:group-hover:-translate-x-0.5"
                        aria-hidden="true"
                      />
                    )}
                  </div>
                  <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">
                    {card.description}
                  </p>
                  {typeof card.growthDelta7d === "number" &&
                    card.growthDelta7d > 0 && (
                      <Badge
                        variant="secondary"
                        className="font-numeric mt-2 px-1.5 py-0 text-[10px]"
                      >
                        +{card.growthDelta7d} · {tAdmin("stats.last7Days")}
                      </Badge>
                    )}
                </CardContent>
              </Card>
            );

            return (
              <StaggerItem key={card.id} distance={6}>
                {card.href ? (
                  <Link
                    href={card.href}
                    onClick={() => startNavigationProgress()}
                    className="block h-full rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/70"
                  >
                    {innerCard}
                  </Link>
                ) : (
                  innerCard
                )}
              </StaggerItem>
            );
          })}
        </StaggerContainer>

        {/* Verified Recent Growth (7d / 30d) Strip */}
        <Card className="border border-border/80 bg-surface/55 shadow-xs">
          <CardContent className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
              <div className="flex size-7 items-center justify-center rounded-md bg-brand-subtle text-brand-text">
                <TrendingUp className="size-3.5" aria-hidden="true" />
              </div>
              <span>{tAdmin("stats.growthTitle")}</span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 lg:gap-4">
              {growthItems.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-border/70 bg-card/75 px-3 py-2 text-xs"
                >
                  <span className="font-medium text-muted-foreground">
                    {item.label}
                  </span>
                  <div className="flex items-center gap-1.5 font-numeric">
                    <Badge
                      variant="secondary"
                      className="px-1.5 py-0 text-[10px]"
                    >
                      +{item.last7d} ({tAdmin("stats.last7Days")})
                    </Badge>
                    <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                      +{item.last30d} ({tAdmin("stats.last30Days")})
                    </Badge>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </section>

      {/* Operations Center: Actionable Attention Queue + Recent Audit Activity */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* 1. Actionable Attention Queue */}
        <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="flex size-8 items-center justify-center rounded-lg bg-warning-subtle text-warning-subtle-foreground">
                  <BellRing className="size-4" aria-hidden="true" />
                </div>
                <div>
                  <CardTitle className="text-base">
                    {tAdmin("attentionQueue.title")}
                  </CardTitle>
                  <CardDescription className="text-xs">
                    {tAdmin("attentionQueue.subtitle")}
                  </CardDescription>
                </div>
              </div>
              <Badge
                variant={
                  taskCounters.totalPendingTasks > 0 ? "warning" : "success"
                }
                className="font-numeric"
              >
                {taskCounters.totalPendingTasks}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {attentionQueueItems.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border/80 bg-muted/20 p-6 text-center text-xs text-muted-foreground">
                {tAdmin("attentionQueue.noPermittedItems")}
              </div>
            ) : taskCounters.totalPendingTasks === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-success/35 bg-success-subtle/20 p-6 text-center">
                <CheckCircle2 className="mb-2 size-6 text-success-subtle-foreground" />
                <p className="text-sm font-semibold text-foreground">
                  {tAdmin("attentionQueue.allClearTitle")}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {tAdmin("attentionQueue.allClearDesc")}
                </p>
              </div>
            ) : (
              attentionQueueItems.map((item) => {
                const Icon = getAttentionIcon(item.id);
                const titleKey = `attentionQueue.items.${item.id}.title` as const;
                const descKey =
                  `attentionQueue.items.${item.id}.description` as const;

                return (
                  <div
                    key={item.id}
                    className="flex flex-col gap-3 rounded-xl border border-border/75 bg-surface/70 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
                        <Icon className="size-4" aria-hidden="true" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-semibold text-foreground">
                            {tAdmin(titleKey)}
                          </span>
                          <Badge
                            variant={
                              item.count > 0 ? item.severity : "secondary"
                            }
                            className="font-numeric px-1.5 py-0 text-[10px]"
                          >
                            {item.count}
                          </Badge>
                        </div>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {tAdmin(descKey)}
                        </p>
                      </div>
                    </div>

                    {item.href ? (
                      <Button
                        asChild
                        variant="outline"
                        size="sm"
                        className="h-8 shrink-0 gap-1 text-xs"
                      >
                        <Link
                          href={item.href}
                          onClick={() => startNavigationProgress()}
                        >
                          <span>{tAdmin("attentionQueue.reviewAction")}</span>
                          <ArrowUpRight className="size-3.5" aria-hidden="true" />
                        </Link>
                      </Button>
                    ) : (
                      <Badge
                        variant="secondary"
                        className="w-fit shrink-0 text-[10px]"
                      >
                        {tAdmin("notifications.upcomingTag")}
                      </Badge>
                    )}
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        {/* 2. Recent Audit Activity */}
        <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="flex size-8 items-center justify-center rounded-lg bg-info-subtle text-info-subtle-foreground">
                  <History className="size-4" aria-hidden="true" />
                </div>
                <div>
                  <CardTitle className="text-base">
                    {tAdmin("recentAudit.title")}
                  </CardTitle>
                  <CardDescription className="text-xs">
                    {tAdmin("recentAudit.subtitle")}
                  </CardDescription>
                </div>
              </div>
              {canReadAudit && (
                <Button asChild variant="ghost" size="sm" className="h-8 text-xs">
                  <Link
                    href="/admin/audit-logs"
                    onClick={() => startNavigationProgress()}
                  >
                    {tAdmin("recentAudit.viewLogs")}
                  </Link>
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent>
            {!canReadAudit ? (
              <div className="flex items-center gap-2.5 rounded-lg border border-dashed border-border/80 bg-muted/20 p-6 text-xs text-muted-foreground">
                <Lock className="size-4 shrink-0" aria-hidden="true" />
                <span>{tAdmin("recentAudit.noPermission")}</span>
              </div>
            ) : recentAudit.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border/80 bg-muted/20 p-6 text-center text-xs text-muted-foreground">
                {tAdmin("recentAudit.empty")}
              </div>
            ) : (
              <div className="space-y-2.5">
                {recentAudit.map((entry) => {
                  const actionLabel = KNOWN_AUDIT_ACTIONS.has(entry.actionType)
                    ? tAdmin(
                        `recentAudit.actions.${entry.actionType}` as AuditActionKey,
                      )
                    : entry.actionType;
                  const entityLabel = KNOWN_AUDIT_ENTITIES.has(entry.entityType)
                    ? tAdmin(
                        `recentAudit.entities.${entry.entityType}` as AuditEntityKey,
                      )
                    : entry.entityType;

                  return (
                    <div
                      key={entry.id}
                      className="flex flex-col gap-1.5 rounded-lg border border-border/70 bg-surface/70 p-3 sm:flex-row sm:items-start sm:justify-between"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant="outline" className="text-[10px]">
                            {actionLabel}
                          </Badge>
                          <Badge variant="secondary" className="text-[10px]">
                            {entityLabel}
                          </Badge>
                        </div>
                        <p className="truncate text-[11px] text-muted-foreground">
                          {tAdmin("recentAudit.byActor", {
                            actor: entry.adminName ?? entry.adminId.slice(0, 8),
                          })}
                          {entry.reason ? ` · ${entry.reason}` : ""}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        <span className="text-[11px] text-muted-foreground tabular-nums">
                          {formatAuditTimestamp(entry.createdAt, locale)}
                        </span>
                        {entry.targetHref && (
                          <Button
                            asChild
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2 text-[11px]"
                          >
                            <Link
                              href={entry.targetHref}
                              onClick={() => startNavigationProgress()}
                            >
                              {tAdmin("recentAudit.openEntity")}
                            </Link>
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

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

        <div className="grid gap-3.5 sm:grid-cols-2 sm:gap-4 lg:grid-cols-4">
          {activeModules.map((mod) => {
            const Icon = mod.icon;
            return (
              <Link
                key={mod.id}
                href={mod.href}
                onClick={() => startNavigationProgress()}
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
                      <span>{tAdmin(mod.titleKey)}</span>
                      <ArrowUpRight
                        className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-brand-text rtl:group-hover:-translate-x-0.5"
                        aria-hidden="true"
                      />
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <CardDescription className="text-xs leading-relaxed">
                      {tAdmin(mod.descKey)}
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

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {plannedModules.map((mod) => {
                  const Icon = PLANNED_MODULE_ICON_MAP[mod.iconName] ?? Clock;
                  const count = plannedModuleCounts[mod.id];
                  return (
                    <div
                      key={mod.id}
                      aria-disabled="true"
                      className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-card/65 px-3 py-2 text-xs text-muted-foreground"
                      title={
                        mod.descriptionKey ? tAdmin(mod.descriptionKey) : undefined
                      }
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <Icon className="size-3.5 shrink-0 opacity-75" />
                        <span className="truncate font-medium text-foreground/80">
                          {tAdmin(mod.titleKey)}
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
