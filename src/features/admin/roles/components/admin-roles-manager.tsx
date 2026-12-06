"use client";

import * as React from "react";
import {
  Ban,
  CheckCircle2,
  Crown,
  Edit3,
  ExternalLink,
  Mail,
  Power,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UserPlus,
  Users,
} from "lucide-react";
import { useTranslations } from "next-intl";

import {
  AnimatedNumber,
  StaggerContainer,
  StaggerItem,
} from "@/components/shared/motion-primitives";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { AdminRole, Locale } from "@/types";
import {
  ADMIN_OPT_IN_SENSITIVE_PERMISSIONS,
  resolvePermissionMessageKey,
} from "../lib/role-admin-schemas";
import type {
  AdminRoleDirectoryItem,
  AdminRolesDirectoryResult,
} from "../types";
import {
  EditAdminRoleDialog,
  PromoteAdminDialog,
  ToggleAdminRoleStatusDialog,
} from "./admin-role-dialogs";

export interface AdminRolesManagerProps {
  data: AdminRolesDirectoryResult;
  currentAdminId: string;
  locale: Locale;
  highlightUserId?: string;
}

function getInitials(name?: string | null): string {
  if (!name || !name.trim()) return "A";
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) {
    return parts[0]?.slice(0, 2).toUpperCase() ?? "A";
  }
  return `${parts[0]?.[0] ?? ""}${parts[parts.length - 1]?.[0] ?? ""}`.toUpperCase();
}

function formatDateTime(value: string | null | undefined, locale: Locale): string {
  if (!value) return "—";
  try {
    return new Intl.DateTimeFormat(locale === "ar" ? "ar-YE" : "en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(new Date(value));
  } catch {
    return value;
  }
}

function getRoleBadgeVariant(
  item: AdminRoleDirectoryItem,
): "brand" | "info" | "secondary" {
  if (item.role === "super_admin" || item.isLegacyProfileAdmin) return "brand";
  if (item.role === "admin") return "info";
  return "secondary";
}

export function AdminRolesManager({
  data,
  currentAdminId,
  locale,
  highlightUserId,
}: AdminRolesManagerProps) {
  const t = useTranslations("AdminRoles");

  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<
    "all" | "active" | "inactive"
  >("all");
  const [roleFilter, setRoleFilter] = React.useState<"all" | AdminRole>("all");

  const [promoteOpen, setPromoteOpen] = React.useState(false);
  const [editingItem, setEditingItem] =
    React.useState<AdminRoleDirectoryItem | null>(null);
  const [statusItem, setStatusItem] =
    React.useState<AdminRoleDirectoryItem | null>(null);

  const filteredItems = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.items.filter((item) => {
      if (statusFilter === "active" && !item.isActive) return false;
      if (statusFilter === "inactive" && item.isActive) return false;
      if (roleFilter !== "all") {
        const effectiveRole: AdminRole = item.isLegacyProfileAdmin
          ? "super_admin"
          : item.role;
        if (effectiveRole !== roleFilter) return false;
      }
      if (q) {
        const hay = [
          item.fullName,
          item.email ?? "",
          item.notes ?? "",
          item.assignedByName ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data.items, roleFilter, search, statusFilter]);

  const kpiCards = [
    {
      id: "total",
      label: t("summary.totalAssignments"),
      value: data.summary.totalCount,
      icon: Users,
      tone: "text-primary bg-primary/10",
    },
    {
      id: "super_admins",
      label: t("summary.activeSuperAdmins"),
      value: data.summary.activeSuperAdminCount,
      icon: Crown,
      tone: "text-brand-text bg-brand-subtle",
    },
    {
      id: "active",
      label: t("summary.activeAdmins"),
      value: data.summary.activeCount,
      icon: UserCheck,
      tone: "text-success-subtle-foreground bg-success-subtle",
    },
    {
      id: "inactive",
      label: t("summary.inactiveAdmins"),
      value: data.summary.inactiveCount,
      icon: Ban,
      tone: "text-muted-foreground bg-muted",
    },
  ];

  const renderPermissionBadges = (item: AdminRoleDirectoryItem) => {
    if (item.role === "super_admin" || item.isLegacyProfileAdmin) {
      return (
        <Badge variant="brand" className="text-[11px]">
          <Crown className="size-3" />
          <span>{t("permissionsSummary.fullSuperAdmin")}</span>
        </Badge>
      );
    }
    if (item.role === "admin") {
      const sensitiveSet = new Set<string>(ADMIN_OPT_IN_SENSITIVE_PERMISSIONS);
      const explicitSensitive = item.permissions.filter((p) =>
        sensitiveSet.has(p),
      );
      return (
        <div className="flex flex-wrap gap-1">
          <Badge variant="info" className="text-[11px]">
            <ShieldCheck className="size-3" />
            <span>{t("permissionsSummary.allOperational")}</span>
          </Badge>
          {explicitSensitive.slice(0, 3).map((perm) => {
            const msgKey = resolvePermissionMessageKey(perm);
            return (
              <Badge
                key={perm}
                variant="outline"
                className="border-brand/40 bg-brand-subtle/40 px-1.5 py-0 text-[10px] font-normal text-brand-text"
              >
                {msgKey ? t(msgKey) : perm}
              </Badge>
            );
          })}
          {explicitSensitive.length > 3 && (
            <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
              +{explicitSensitive.length - 3}
            </Badge>
          )}
        </div>
      );
    }
    if (item.permissions.length === 0) {
      return (
        <span className="text-xs text-muted-foreground">
          {t("permissionsSummary.none")}
        </span>
      );
    }

    const visible = item.permissions.slice(0, 4);
    const remaining = item.permissions.length - visible.length;

    return (
      <div className="flex flex-wrap gap-1">
        {visible.map((perm) => (
          <Badge
            key={perm}
            variant="outline"
            className="px-1.5 py-0 text-[10px] font-normal"
          >
            {perm === "*" || perm === "all"
              ? t("permissionsSummary.allOperational")
              : (() => {
                  const msgKey = resolvePermissionMessageKey(perm);
                  return msgKey ? t(msgKey) : perm;
                })()}
          </Badge>
        ))}
        {remaining > 0 && (
          <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
            +{remaining}
          </Badge>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-heading text-xl font-bold tracking-tight text-foreground sm:text-2xl">
            {t("pageTitle")}
          </h2>
          <p className="text-xs text-muted-foreground sm:text-sm">
            {t("pageSubtitle")}
          </p>
        </div>
        <Button
          type="button"
          onClick={() => setPromoteOpen(true)}
          className="min-h-11 gap-2 sm:min-h-10"
        >
          <UserPlus className="size-4" />
          <span>{t("actions.promoteUser")}</span>
        </Button>
      </div>

      {/* Security Governance Banner */}
      <Alert className="border-brand/30 bg-brand-subtle/40">
        <ShieldAlert className="size-4 text-brand-text" />
        <AlertTitle className="text-sm font-semibold text-foreground">
          {t("securityBanner.title")}
        </AlertTitle>
        <AlertDescription className="text-xs leading-relaxed text-muted-foreground">
          {t("securityBanner.description")}
        </AlertDescription>
      </Alert>

      {/* KPI Cards */}
      <StaggerContainer
        staggerChildren={0.035}
        delayChildren={0.01}
        className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4"
      >
        {kpiCards.map((card) => {
          const Icon = card.icon;
          return (
            <StaggerItem key={card.id} distance={6}>
              <Card className="h-full border border-border/90 bg-emerald-card-gradient shadow-xs">
                <CardHeader className="flex flex-row items-center justify-between gap-2 p-3.5 pb-1.5 sm:p-5 sm:pb-2">
                  <CardTitle className="text-xs font-medium text-muted-foreground">
                    {card.label}
                  </CardTitle>
                  <div
                    className={cn(
                      "flex size-8 shrink-0 items-center justify-center rounded-lg",
                      card.tone,
                    )}
                  >
                    <Icon className="size-4" />
                  </div>
                </CardHeader>
                <CardContent className="p-3.5 pt-0 sm:p-5 sm:pt-0">
                  <div className="font-heading text-xl font-bold text-foreground sm:text-2xl">
                    <AnimatedNumber
                      value={card.value}
                      formatLocale={locale === "ar" ? "ar-YE" : "en-US"}
                    />
                  </div>
                </CardContent>
              </Card>
            </StaggerItem>
          );
        })}
      </StaggerContainer>

      {/* Filter Toolbar */}
      <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
        <CardContent className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("filters.searchPlaceholder")}
              className="min-h-10 ps-9"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(["all", "active", "inactive"] as const).map((tab) => (
              <Button
                key={tab}
                type="button"
                size="sm"
                variant={statusFilter === tab ? "default" : "outline"}
                onClick={() => setStatusFilter(tab)}
                className="h-9 text-xs"
              >
                {t(`filters.status_${tab}`)}
              </Button>
            ))}

            <Select
              value={roleFilter}
              onValueChange={(v) => setRoleFilter(v as "all" | AdminRole)}
            >
              <SelectTrigger className="h-9 w-44 text-xs">
                <SelectValue placeholder={t("filters.roleAll")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("filters.roleAll")}</SelectItem>
                <SelectItem value="super_admin">
                  {t("roleNames.super_admin")}
                </SelectItem>
                <SelectItem value="admin">{t("roleNames.admin")}</SelectItem>
                <SelectItem value="support_admin">
                  {t("roleNames.support_admin")}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      {/* Empty State */}
      {filteredItems.length === 0 ? (
        <Card className="border-dashed border-border/80 bg-emerald-card-gradient shadow-xs">
          <CardContent className="flex flex-col items-center justify-center py-12 text-center">
            <Shield className="mb-3 size-8 text-muted-foreground/60" />
            <h3 className="text-base font-semibold text-foreground">
              {t("empty.title")}
            </h3>
            <p className="mt-1 max-w-md text-xs text-muted-foreground">
              {t("empty.description")}
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Desktop Table */}
          <Card className="hidden overflow-hidden border border-border/90 bg-emerald-card-gradient shadow-xs md:block">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-start text-sm">
                <thead>
                  <tr className="border-b border-border/80 bg-surface/80 text-xs font-semibold text-muted-foreground">
                    <th className="px-4 py-3 text-start">{t("table.admin")}</th>
                    <th className="px-4 py-3 text-start">{t("table.role")}</th>
                    <th className="px-4 py-3 text-start">
                      {t("table.status")}
                    </th>
                    <th className="px-4 py-3 text-start">
                      {t("table.permissions")}
                    </th>
                    <th className="px-4 py-3 text-start">
                      {t("table.assignmentMeta")}
                    </th>
                    <th className="px-4 py-3 text-end">{t("table.actions")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/65">
                  {filteredItems.map((item) => {
                    const isSelf = item.userId === currentAdminId;
                    const isLastSuper =
                      item.isSuperAdmin &&
                      data.summary.activeSuperAdminCount <= 1;
                    const canDeactivate = !isSelf && !isLastSuper;
                    const canReactivate = !isSelf && item.profileIsActive;
                    const isHighlighted = highlightUserId === item.userId;

                    return (
                      <tr
                        key={item.userId}
                        className={cn(
                          "transition-colors duration-150 hover:bg-surface/65",
                          isHighlighted && "bg-primary/5",
                        )}
                      >
                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-3">
                            <Avatar className="size-9 border border-border">
                              {item.avatarUrl ? (
                                <AvatarImage
                                  src={item.avatarUrl}
                                  alt={item.fullName}
                                />
                              ) : null}
                              <AvatarFallback className="bg-brand-subtle text-xs font-bold text-brand-text">
                                {getInitials(item.fullName)}
                              </AvatarFallback>
                            </Avatar>
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Link
                                  href={`/admin/users/${item.userId}`}
                                  className="truncate font-semibold text-foreground hover:text-brand-text hover:underline"
                                >
                                  {item.fullName}
                                </Link>
                                {isSelf && (
                                  <Badge
                                    variant="outline"
                                    className="px-1.5 py-0 text-[10px]"
                                  >
                                    {t("table.youBadge")}
                                  </Badge>
                                )}
                                {item.isLegacyProfileAdmin && (
                                  <Badge
                                    variant="warning"
                                    className="px-1.5 py-0 text-[10px]"
                                  >
                                    {t("table.legacyBadge")}
                                  </Badge>
                                )}
                              </div>
                              <div className="flex items-center gap-1 text-xs text-muted-foreground">
                                <Mail className="size-3 shrink-0" />
                                <span className="truncate">
                                  {item.email ?? t("table.noEmail")}
                                </span>
                              </div>
                            </div>
                          </div>
                        </td>

                        <td className="px-4 py-3.5">
                          <Badge variant={getRoleBadgeVariant(item)}>
                            {item.isSuperAdmin ? (
                              <Crown className="size-3" />
                            ) : (
                              <Shield className="size-3" />
                            )}
                            <span>
                              {item.isLegacyProfileAdmin
                                ? t("roleNames.super_admin")
                                : t(`roleNames.${item.role}`)}
                            </span>
                          </Badge>
                        </td>

                        <td className="px-4 py-3.5">
                          <div className="flex flex-col items-start gap-1">
                            {item.isActive ? (
                              <Badge variant="success">
                                <CheckCircle2 className="size-3" />
                                <span>{t("status.active")}</span>
                              </Badge>
                            ) : (
                              <Badge variant="secondary">
                                <Ban className="size-3" />
                                <span>{t("status.inactive")}</span>
                              </Badge>
                            )}
                            {!item.profileIsActive && (
                              <Badge
                                variant="destructive"
                                className="px-1.5 py-0 text-[10px]"
                              >
                                {t("status.accountSuspended")}
                              </Badge>
                            )}
                          </div>
                        </td>

                        <td className="max-w-xs px-4 py-3.5">
                          {renderPermissionBadges(item)}
                        </td>

                        <td className="px-4 py-3.5 text-xs text-muted-foreground">
                          <div className="space-y-0.5">
                            {item.assignedByName && (
                              <p>
                                {t("table.assignedBy")}:{" "}
                                <span className="font-medium text-foreground">
                                  {item.assignedByName}
                                </span>
                              </p>
                            )}
                            {item.notes && (
                              <p className="max-w-52 truncate text-[11px] text-foreground">
                                {item.notes}
                              </p>
                            )}
                            <p className="font-numeric text-[11px]">
                              {t("table.createdAt")}:{" "}
                              {formatDateTime(item.createdAt, locale)}
                            </p>
                            <p className="font-numeric text-[11px]">
                              {t("table.updatedAt")}:{" "}
                              {formatDateTime(item.updatedAt, locale)}
                            </p>
                          </div>
                        </td>

                        <td className="px-4 py-3.5">
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              asChild
                              variant="ghost"
                              size="sm"
                              className="h-8 px-2"
                              title={t("actions.viewUser")}
                            >
                              <Link href={`/admin/users/${item.userId}`}>
                                <ExternalLink className="size-3.5" />
                              </Link>
                            </Button>

                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={isSelf}
                              title={
                                isSelf
                                  ? t("actions.selfModifyBlockedHint")
                                  : t("actions.editRole")
                              }
                              onClick={() => setEditingItem(item)}
                              className="h-8 gap-1 text-xs"
                            >
                              <Edit3 className="size-3.5" />
                              <span>{t("actions.editRole")}</span>
                            </Button>

                            {item.isActive ? (
                              <Button
                                type="button"
                                variant="destructive"
                                size="sm"
                                disabled={!canDeactivate}
                                title={
                                  isSelf
                                    ? t("actions.selfModifyBlockedHint")
                                    : isLastSuper
                                      ? t("actions.lastSuperAdminHint")
                                      : t("actions.deactivate")
                                }
                                onClick={() => setStatusItem(item)}
                                className="h-8 gap-1 text-xs"
                              >
                                <Power className="size-3.5" />
                                <span>{t("actions.deactivate")}</span>
                              </Button>
                            ) : (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={!canReactivate}
                                title={
                                  !item.profileIsActive
                                    ? t("actions.accountSuspendedHint")
                                    : t("actions.reactivate")
                                }
                                onClick={() => setStatusItem(item)}
                                className="h-8 gap-1 border-success/40 bg-success-subtle text-xs text-success-subtle-foreground hover:bg-success/20"
                              >
                                <CheckCircle2 className="size-3.5" />
                                <span>{t("actions.reactivate")}</span>
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Mobile Cards */}
          <div className="space-y-3 md:hidden">
            {filteredItems.map((item) => {
              const isSelf = item.userId === currentAdminId;
              const isLastSuper =
                item.isSuperAdmin && data.summary.activeSuperAdminCount <= 1;
              const canDeactivate = !isSelf && !isLastSuper;
              const canReactivate = !isSelf && item.profileIsActive;

              return (
                <Card
                  key={item.userId}
                  className="border border-border/90 bg-emerald-card-gradient shadow-xs"
                >
                  <CardContent className="space-y-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Avatar className="size-10 border border-border">
                          {item.avatarUrl ? (
                            <AvatarImage
                              src={item.avatarUrl}
                              alt={item.fullName}
                            />
                          ) : null}
                          <AvatarFallback className="bg-brand-subtle text-xs font-bold text-brand-text">
                            {getInitials(item.fullName)}
                          </AvatarFallback>
                        </Avatar>
                        <div className="min-w-0">
                          <Link
                            href={`/admin/users/${item.userId}`}
                            className="block truncate font-semibold text-foreground"
                          >
                            {item.fullName}
                          </Link>
                          <p className="truncate text-xs text-muted-foreground">
                            {item.email ?? t("table.noEmail")}
                          </p>
                        </div>
                      </div>
                      <Badge variant={item.isActive ? "success" : "secondary"}>
                        {item.isActive
                          ? t("status.active")
                          : t("status.inactive")}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={getRoleBadgeVariant(item)}>
                        {item.isLegacyProfileAdmin
                          ? t("roleNames.super_admin")
                          : t(`roleNames.${item.role}`)}
                      </Badge>
                      {isSelf && (
                        <Badge variant="outline" className="text-[10px]">
                          {t("table.youBadge")}
                        </Badge>
                      )}
                    </div>

                    <div>{renderPermissionBadges(item)}</div>

                    {item.notes && (
                      <p className="text-xs text-muted-foreground">
                        {item.notes}
                      </p>
                    )}

                    <div className="flex flex-wrap gap-2 border-t border-border/60 pt-3">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isSelf}
                        onClick={() => setEditingItem(item)}
                        className="min-h-10 flex-1 gap-1"
                      >
                        <Edit3 className="size-3.5" />
                        <span>{t("actions.editRole")}</span>
                      </Button>

                      {item.isActive ? (
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          disabled={!canDeactivate}
                          onClick={() => setStatusItem(item)}
                          className="min-h-10 flex-1 gap-1"
                        >
                          <Power className="size-3.5" />
                          <span>{t("actions.deactivate")}</span>
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={!canReactivate}
                          onClick={() => setStatusItem(item)}
                          className="min-h-10 flex-1 gap-1 border-success/40 bg-success-subtle text-success-subtle-foreground"
                        >
                          <CheckCircle2 className="size-3.5" />
                          <span>{t("actions.reactivate")}</span>
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </>
      )}

      {/* Dialogs */}
      <PromoteAdminDialog
        open={promoteOpen}
        onOpenChange={setPromoteOpen}
        locale={locale}
      />

      <EditAdminRoleDialog
        item={editingItem}
        activeSuperAdminCount={data.summary.activeSuperAdminCount}
        open={Boolean(editingItem)}
        onOpenChange={(next) => {
          if (!next) setEditingItem(null);
        }}
        locale={locale}
      />

      <ToggleAdminRoleStatusDialog
        item={statusItem}
        open={Boolean(statusItem)}
        onOpenChange={(next) => {
          if (!next) setStatusItem(null);
        }}
        locale={locale}
      />
    </div>
  );
}
