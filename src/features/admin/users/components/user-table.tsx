"use client";

import * as React from "react";
import {
  ArrowUpDown,
  Ban,
  Briefcase,
  CheckCircle2,
  Clock,
  Crown,
  Download,
  Eye,
  Filter,
  Loader2,
  Lock,
  Mail,
  RotateCcw,
  Search,
  Shield,
  ShieldCheck,
  UserCheck,
  Users,
} from "lucide-react";
import { useTranslations } from "next-intl";

import {
  AnimatedNumber,
  StaggerContainer,
  StaggerItem,
  StateTransition,
} from "@/components/shared/motion-primitives";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Link, usePathname, useRouter } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type {
  AccountStatusFilter,
  AdminManagedUserListItem,
  AdminUserAccountTypeFilter,
  AdminUserAdminRoleFilter,
  AdminUserListResult,
  AdminUserPageSize,
  AdminUserRoleFilter,
  AdminUserSortOption,
  AdminUserVerificationFilter,
  Locale,
  PlatformRole,
  ProviderVerificationStatus,
} from "@/types";
import { exportAdminUsersCsvAction } from "../actions/user-management-actions";
import { UserStatusControl } from "./user-status-control";

export interface UserTableProps {
  data: AdminUserListResult;
  currentAdminId: string;
  canManageUsers?: boolean;
  canManageAdminAccounts?: boolean;
  initialSearch?: string;
  initialStatus?: AccountStatusFilter;
  initialRole?: AdminUserRoleFilter;
  initialAccountType?: AdminUserAccountTypeFilter;
  initialVerificationStatus?: AdminUserVerificationFilter;
  initialAdminRole?: AdminUserAdminRoleFilter;
  initialSortBy?: AdminUserSortOption;
  initialPageSize?: AdminUserPageSize;
  locale?: Locale;
}

function getInitials(name?: string | null): string {
  if (!name || !name.trim()) return "U";
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) {
    return parts[0]?.slice(0, 2).toUpperCase() ?? "U";
  }
  return `${parts[0]?.[0] ?? ""}${parts[parts.length - 1]?.[0] ?? ""}`.toUpperCase();
}

function formatDate(dateStr: string | null | undefined, locale: Locale): string {
  if (!dateStr) return "—";
  try {
    return new Intl.DateTimeFormat(locale === "ar" ? "ar-YE" : "en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(new Date(dateStr));
  } catch {
    return dateStr;
  }
}

function getRoleBadgeVariant(
  role: PlatformRole,
): "brand" | "info" | "secondary" {
  if (role === "admin") return "brand";
  if (role === "moderator") return "info";
  return "secondary";
}

function getVerificationBadgeVariant(
  status: ProviderVerificationStatus,
): "success" | "warning" | "destructive" | "outline" {
  if (status === "verified") return "success";
  if (status === "pending") return "warning";
  if (status === "rejected") return "destructive";
  return "outline";
}

export function UserTable({
  data,
  currentAdminId,
  canManageUsers = true,
  canManageAdminAccounts = false,
  initialSearch = "",
  initialStatus = "all",
  initialRole = "all",
  initialAccountType = "all",
  initialVerificationStatus = "all",
  initialAdminRole = "all",
  initialSortBy = "created_desc",
  initialPageSize = 20,
  locale = "ar",
}: UserTableProps) {
  const t = useTranslations("AdminUsers");
  const router = useRouter();
  const pathname = usePathname();
  const [isNavigating, startTransition] = React.useTransition();

  const [searchInput, setSearchInput] = React.useState(initialSearch);
  const [isExportingCsv, setIsExportingCsv] = React.useState(false);
  const [csvFeedback, setCsvFeedback] = React.useState<{
    tone: "error" | "info";
    message: string;
  } | null>(null);

  React.useEffect(() => {
    setSearchInput(initialSearch);
  }, [initialSearch]);

  const navigateWithFilters = React.useCallback(
    (next: {
      q?: string;
      status?: AccountStatusFilter;
      role?: AdminUserRoleFilter;
      accountType?: AdminUserAccountTypeFilter;
      verification?: AdminUserVerificationFilter;
      adminRole?: AdminUserAdminRoleFilter;
      sort?: AdminUserSortOption;
      pageSize?: AdminUserPageSize;
      page?: number;
    }) => {
      const params = new URLSearchParams();
      const qVal = (next.q ?? searchInput).trim();
      const statusVal = next.status ?? initialStatus;
      const roleVal = next.role ?? initialRole;
      const accountTypeVal = next.accountType ?? initialAccountType;
      const verificationVal = next.verification ?? initialVerificationStatus;
      const adminRoleVal = next.adminRole ?? initialAdminRole;
      const sortVal = next.sort ?? initialSortBy;
      const pageSizeVal = next.pageSize ?? initialPageSize;
      const pageVal = next.page ?? 1;

      if (qVal) params.set("q", qVal);
      if (statusVal && statusVal !== "all") params.set("status", statusVal);
      if (roleVal && roleVal !== "all") params.set("role", roleVal);
      if (accountTypeVal && accountTypeVal !== "all") {
        params.set("accountType", accountTypeVal);
      }
      if (verificationVal && verificationVal !== "all") {
        params.set("verification", verificationVal);
      }
      if (adminRoleVal && adminRoleVal !== "all") {
        params.set("adminRole", adminRoleVal);
      }
      if (sortVal && sortVal !== "created_desc") params.set("sort", sortVal);
      if (pageSizeVal !== 20) params.set("pageSize", String(pageSizeVal));
      if (pageVal > 1) params.set("page", String(pageVal));

      const queryString = params.toString();
      const targetUrl = queryString ? `${pathname}?${queryString}` : pathname;

      startTransition(() => {
        router.push(targetUrl);
      });
    },
    [
      initialAccountType,
      initialAdminRole,
      initialPageSize,
      initialRole,
      initialSortBy,
      initialStatus,
      initialVerificationStatus,
      pathname,
      router,
      searchInput,
    ],
  );

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    navigateWithFilters({ q: searchInput, page: 1 });
  };

  const handleResetFilters = () => {
    setSearchInput("");
    setCsvFeedback(null);
    startTransition(() => {
      router.push(pathname);
    });
  };

  const handleExportCsv = async () => {
    if (isExportingCsv) return;
    setIsExportingCsv(true);
    setCsvFeedback(null);

    try {
      const result = await exportAdminUsersCsvAction(
        {
          search: initialSearch,
          status: initialStatus,
          role: initialRole,
          accountType: initialAccountType,
          verificationStatus: initialVerificationStatus,
          adminRole: initialAdminRole,
          sortBy: initialSortBy,
        },
        locale,
      );

      if (!result.success) {
        setCsvFeedback({ tone: "error", message: result.error.message });
        return;
      }

      const blob = new Blob([result.data.csvContent], {
        type: "text/csv;charset=utf-8;",
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = result.data.filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);

      setCsvFeedback({
        tone: "info",
        message: result.data.truncated
          ? t("csv.exportTruncated", { count: result.data.rowCount })
          : t("csv.exportSuccess", { count: result.data.rowCount }),
      });
    } catch {
      setCsvFeedback({ tone: "error", message: t("csv.exportError") });
    } finally {
      setIsExportingCsv(false);
    }
  };

  const hasActiveFilters =
    Boolean(initialSearch.trim()) ||
    initialStatus !== "all" ||
    initialRole !== "all" ||
    initialAccountType !== "all" ||
    initialVerificationStatus !== "all" ||
    initialAdminRole !== "all" ||
    initialSortBy !== "created_desc" ||
    initialPageSize !== 20;

  const statusTabs: { value: AccountStatusFilter; label: string; count?: number }[] = [
    { value: "all", label: t("filters.statusAll") },
    {
      value: "active",
      label: t("filters.statusActive"),
      count: data.activeCount,
    },
    {
      value: "suspended",
      label: t("filters.statusSuspended"),
      count: data.suspendedCount,
    },
  ];

  const statCards = [
    {
      id: "total",
      label: t("summary.totalAccounts"),
      value: data.activeCount + data.suspendedCount,
      icon: Users,
      tone: "text-primary bg-primary/10",
    },
    {
      id: "active",
      label: t("summary.activeAccounts"),
      value: data.activeCount,
      icon: UserCheck,
      tone: "text-success-subtle-foreground bg-success-subtle",
    },
    {
      id: "suspended",
      label: t("summary.suspendedAccounts"),
      value: data.suspendedCount,
      icon: Ban,
      tone: "text-destructive bg-destructive/10",
    },
    {
      id: "providers",
      label: t("summary.providerAccounts"),
      value: data.providersCount,
      icon: Briefcase,
      tone: "text-info-subtle-foreground bg-info-subtle",
    },
  ];

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-heading text-xl font-bold tracking-tight text-foreground sm:text-2xl">
            {t("pageTitle")}
          </h2>
          <p className="text-xs text-muted-foreground sm:text-sm">
            {t("pageSubtitle")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isNavigating && (
            <div className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" />
              <span>{t("loading")}</span>
            </div>
          )}

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleExportCsv}
            disabled={isExportingCsv || data.totalCount === 0}
            className="min-h-10 gap-1.5"
          >
            {isExportingCsv ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Download className="size-3.5" />
            )}
            <span>
              {isExportingCsv ? t("csv.exporting") : t("csv.exportButton")}
            </span>
          </Button>
        </div>
      </div>

      {csvFeedback && (
        <Alert
          variant={csvFeedback.tone === "error" ? "destructive" : "info"}
          className="py-2.5"
        >
          <AlertDescription className="text-xs">
            {csvFeedback.message}
          </AlertDescription>
        </Alert>
      )}

      {/* Read-Only Permission Notice */}
      {!canManageUsers && (
        <Alert className="border-border bg-muted/50">
          <Lock className="size-4 text-muted-foreground" aria-hidden="true" />
          <AlertTitle className="text-sm font-semibold">
            {t("readOnly.title")}
          </AlertTitle>
          <AlertDescription className="text-xs leading-relaxed">
            {t("readOnly.description")}
          </AlertDescription>
        </Alert>
      )}

      {/* Real Summary Stats */}
      <StaggerContainer
        staggerChildren={0.035}
        delayChildren={0.01}
        className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4"
      >
        {statCards.map((stat) => {
          const Icon = stat.icon;
          return (
            <StaggerItem key={stat.id} distance={6}>
              <Card className="h-full border border-border/90 bg-emerald-card-gradient shadow-xs transition-colors duration-150 hover:border-brand/30">
                <CardHeader className="flex flex-row items-center justify-between gap-2 p-3.5 pb-1.5 sm:p-6 sm:pb-2">
                  <CardTitle className="text-xs font-medium text-muted-foreground">
                    {stat.label}
                  </CardTitle>
                  <div
                    className={cn(
                      "flex size-8 shrink-0 items-center justify-center rounded-lg",
                      stat.tone,
                    )}
                  >
                    <Icon className="size-4" />
                  </div>
                </CardHeader>
                <CardContent className="p-3.5 pt-0 sm:p-6 sm:pt-0">
                  <div className="font-heading text-xl font-bold text-foreground sm:text-2xl">
                    <AnimatedNumber
                      value={stat.value}
                      formatLocale={locale === "ar" ? "ar-YE" : "en-US"}
                    />
                  </div>
                </CardContent>
              </Card>
            </StaggerItem>
          );
        })}
      </StaggerContainer>

      {/* Search, Filters, Sorting & Page Size Toolbar */}
      <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
        <CardContent className="space-y-4 p-4 sm:p-5">
          {/* Search Row */}
          <form
            onSubmit={handleSearchSubmit}
            className="flex flex-col gap-2 sm:flex-row sm:items-center"
          >
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={t("filters.searchPlaceholder")}
                aria-label={t("filters.searchLabel")}
                className="min-h-11 ps-9 sm:min-h-10"
              />
            </div>
            <Button
              type="submit"
              disabled={isNavigating}
              className="min-h-11 w-full sm:min-h-10 sm:w-auto"
            >
              {t("filters.searchButton")}
            </Button>
            {hasActiveFilters && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleResetFilters}
                className="min-h-11 gap-1.5 text-muted-foreground sm:min-h-10"
              >
                <RotateCcw className="size-3.5" />
                <span>{t("filters.resetButton")}</span>
              </Button>
            )}
          </form>

          {/* Granular Filters & Sorting Grid */}
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
            {/* Account Type Filter */}
            <Select
              value={initialAccountType}
              onValueChange={(value) =>
                navigateWithFilters({
                  accountType: value as AdminUserAccountTypeFilter,
                  page: 1,
                })
              }
            >
              <SelectTrigger
                className="min-h-10 w-full text-xs"
                aria-label={t("filters.accountTypeLabel")}
              >
                <SelectValue placeholder={t("filters.accountTypeAll")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">
                  {t("filters.accountTypeAll")}
                </SelectItem>
                <SelectItem value="customers">
                  {t("filters.accountTypeCustomers")}
                </SelectItem>
                <SelectItem value="providers">
                  {t("filters.accountTypeProviders")}
                </SelectItem>
              </SelectContent>
            </Select>

            {/* Provider Verification Status Filter */}
            <Select
              value={initialVerificationStatus}
              onValueChange={(value) =>
                navigateWithFilters({
                  verification: value as AdminUserVerificationFilter,
                  page: 1,
                })
              }
            >
              <SelectTrigger
                className="min-h-10 w-full text-xs"
                aria-label={t("filters.verificationLabel")}
              >
                <SelectValue placeholder={t("filters.verificationAll")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">
                  {t("filters.verificationAll")}
                </SelectItem>
                <SelectItem value="pending">
                  {t("verification.pending")}
                </SelectItem>
                <SelectItem value="verified">
                  {t("verification.verified")}
                </SelectItem>
                <SelectItem value="unverified">
                  {t("verification.unverified")}
                </SelectItem>
                <SelectItem value="rejected">
                  {t("verification.rejected")}
                </SelectItem>
              </SelectContent>
            </Select>

            {/* Admin Role Filter */}
            <Select
              value={initialAdminRole}
              onValueChange={(value) =>
                navigateWithFilters({
                  adminRole: value as AdminUserAdminRoleFilter,
                  page: 1,
                })
              }
            >
              <SelectTrigger
                className="min-h-10 w-full text-xs"
                aria-label={t("filters.adminRoleLabel")}
              >
                <div className="flex items-center gap-1.5 truncate">
                  <Filter className="size-3.5 shrink-0 text-muted-foreground" />
                  <SelectValue placeholder={t("filters.adminRoleAll")} />
                </div>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("filters.adminRoleAll")}</SelectItem>
                <SelectItem value="any_admin">
                  {t("filters.adminRoleAny")}
                </SelectItem>
                <SelectItem value="super_admin">
                  {t("adminRoles.super_admin")}
                </SelectItem>
                <SelectItem value="admin">{t("adminRoles.admin")}</SelectItem>
                <SelectItem value="support_admin">
                  {t("adminRoles.support_admin")}
                </SelectItem>
                <SelectItem value="none">
                  {t("filters.adminRoleNone")}
                </SelectItem>
              </SelectContent>
            </Select>

            {/* Sort By */}
            <Select
              value={initialSortBy}
              onValueChange={(value) =>
                navigateWithFilters({
                  sort: value as AdminUserSortOption,
                  page: 1,
                })
              }
            >
              <SelectTrigger
                className="min-h-10 w-full text-xs"
                aria-label={t("filters.sortLabel")}
              >
                <div className="flex items-center gap-1.5 truncate">
                  <ArrowUpDown className="size-3.5 shrink-0 text-muted-foreground" />
                  <SelectValue placeholder={t("filters.sortCreatedDesc")} />
                </div>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="created_desc">
                  {t("filters.sortCreatedDesc")}
                </SelectItem>
                <SelectItem value="created_asc">
                  {t("filters.sortCreatedAsc")}
                </SelectItem>
                <SelectItem value="name_asc">
                  {t("filters.sortNameAsc")}
                </SelectItem>
                <SelectItem value="last_sign_in_desc">
                  {t("filters.sortLastSignInDesc")}
                </SelectItem>
              </SelectContent>
            </Select>

            {/* Page Size (20 / 50) */}
            <Select
              value={String(initialPageSize)}
              onValueChange={(value) =>
                navigateWithFilters({
                  pageSize: Number(value) === 50 ? 50 : 20,
                  page: 1,
                })
              }
            >
              <SelectTrigger
                className="min-h-10 w-full text-xs"
                aria-label={t("filters.pageSizeLabel")}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="20">
                  {t("filters.pageSizeOption", { count: 20 })}
                </SelectItem>
                <SelectItem value="50">
                  {t("filters.pageSizeOption", { count: 50 })}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Account Status Filter Tabs */}
          <div className="flex flex-wrap items-center gap-2 border-t border-border/65 pt-3">
            <span className="text-xs font-medium text-muted-foreground">
              {t("filters.statusLabel")}:
            </span>
            {statusTabs.map((tab) => {
              const isSelected = initialStatus === tab.value;
              return (
                <Button
                  key={tab.value}
                  type="button"
                  variant={isSelected ? "default" : "outline"}
                  size="sm"
                  onClick={() =>
                    navigateWithFilters({ status: tab.value, page: 1 })
                  }
                  className={cn(
                    "min-h-11 h-auto gap-1.5 py-2 text-xs transition-colors duration-150 md:min-h-8 md:h-8 md:py-0",
                    isSelected && "ring-1 ring-brand/35",
                  )}
                >
                  <span>{tab.label}</span>
                  {typeof tab.count === "number" && (
                    <span
                      className={cn(
                        "font-numeric rounded px-1.5 py-0.2 text-[10px]",
                        isSelected
                          ? "bg-primary-foreground/20 text-primary-foreground"
                          : "bg-surface-subtle text-muted-foreground",
                      )}
                    >
                      {tab.count}
                    </span>
                  )}
                </Button>
              );
            })}

            <span className="font-numeric ms-auto text-xs text-muted-foreground">
              {t("filters.resultsCount", { count: data.totalCount })}
            </span>
          </div>
        </CardContent>
      </Card>

      {/* State-Transitioned Results / Empty / Navigating Skeleton */}
      <StateTransition
        stateKey={
          isNavigating
            ? "loading"
            : data.items.length === 0
              ? "empty"
              : `list:${initialStatus}:${initialAccountType}:${initialVerificationStatus}:${initialAdminRole}:${initialSortBy}:${initialPageSize}:${data.page}`
        }
      >
        {isNavigating ? (
          <Card
            className="overflow-hidden border border-border/90 bg-emerald-card-gradient shadow-xs"
            aria-busy="true"
          >
            <div className="divide-y divide-border/60 p-4">
              {[0, 1, 2, 3, 4].map((row) => (
                <div
                  key={row}
                  className="flex items-center justify-between gap-4 py-3.5 first:pt-1 last:pb-1"
                >
                  <div className="flex flex-1 items-center gap-3">
                    <Skeleton className="size-9 shrink-0 rounded-full" />
                    <div className="flex-1 space-y-2">
                      <Skeleton className="h-3.5 w-40 rounded-md" />
                      <Skeleton className="h-3 w-52 rounded-md" />
                    </div>
                  </div>
                  <Skeleton className="hidden h-6 w-20 rounded-full sm:block" />
                  <Skeleton className="hidden h-6 w-24 rounded-full md:block" />
                  <Skeleton className="h-8 w-24 rounded-md" />
                </div>
              ))}
            </div>
          </Card>
        ) : data.items.length === 0 ? (
          <Card className="border-dashed border-border/80 bg-emerald-card-gradient shadow-xs">
            <CardContent className="flex flex-col items-center justify-center py-14 text-center">
              <div className="mb-3 flex size-12 items-center justify-center rounded-full border border-brand/25 bg-brand-subtle text-brand-text">
                <Users className="size-6" />
              </div>
              <h3 className="text-base font-semibold text-foreground">
                {t("empty.title")}
              </h3>
              <p className="mt-1 max-w-md text-xs text-muted-foreground">
                {hasActiveFilters
                  ? t("empty.filteredDescription")
                  : t("empty.defaultDescription")}
              </p>
              {hasActiveFilters && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleResetFilters}
                  className="mt-4 gap-1.5"
                >
                  <RotateCcw className="size-3.5" />
                  <span>{t("filters.resetButton")}</span>
                </Button>
              )}
            </CardContent>
          </Card>
        ) : (
          <>
            {/* Desktop Table View */}
            <Card className="hidden overflow-hidden border border-border/90 bg-emerald-card-gradient shadow-xs md:block">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-start text-sm">
                  <thead>
                    <tr className="border-b border-border/80 bg-surface/80 text-xs font-semibold text-muted-foreground">
                      <th className="px-4 py-3 text-start">{t("table.user")}</th>
                      <th className="px-4 py-3 text-start">{t("table.role")}</th>
                      <th className="px-4 py-3 text-start">
                        {t("table.providerProfile")}
                      </th>
                      <th className="px-4 py-3 text-start">
                        {t("table.accountStatus")}
                      </th>
                      <th className="px-4 py-3 text-start">
                        {t("table.joinedAndActivity")}
                      </th>
                      <th className="px-4 py-3 text-end">
                        {t("table.actions")}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/65">
                    {data.items.map((user: AdminManagedUserListItem) => (
                      <tr
                        key={user.id}
                        className="transition-colors duration-150 hover:bg-surface/65"
                      >
                        {/* User Identity */}
                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-3">
                            <Avatar className="size-9 border border-border">
                              {user.avatarUrl ? (
                                <AvatarImage
                                  src={user.avatarUrl}
                                  alt={user.fullName}
                                />
                              ) : null}
                              <AvatarFallback className="bg-brand-subtle text-xs font-bold text-brand-text">
                                {getInitials(user.fullName)}
                              </AvatarFallback>
                            </Avatar>
                            <div className="min-w-0">
                              <Link
                                href={`/admin/users/${user.id}`}
                                className="block truncate font-semibold text-foreground hover:text-brand-text hover:underline"
                              >
                                {user.fullName}
                              </Link>
                              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                                <Mail className="size-3 shrink-0" />
                                <span className="truncate">
                                  {user.email ??
                                    user.contactEmail ??
                                    t("table.noEmail")}
                                </span>
                              </div>
                            </div>
                          </div>
                        </td>

                        {/* Platform & Admin Role */}
                        <td className="px-4 py-3.5">
                          <div className="flex flex-col items-start gap-1">
                            <Badge variant={getRoleBadgeVariant(user.role)}>
                              {user.role === "admin" && (
                                <Shield className="size-3" />
                              )}
                              <span>{t(`roles.${user.role}`)}</span>
                            </Badge>
                            {user.adminRole && (
                              <Badge
                                variant="outline"
                                className="border-primary/35 bg-primary/5 px-1.5 py-0 text-[10px] text-primary"
                              >
                                {user.adminRole === "super_admin" && (
                                  <Crown className="size-2.5" />
                                )}
                                <span>
                                  {t(`adminRoles.${user.adminRole}`)}
                                </span>
                              </Badge>
                            )}
                          </div>
                        </td>

                        {/* Provider Profile Status */}
                        <td className="px-4 py-3.5">
                          {user.providerSummary ? (
                            <div className="space-y-1">
                              <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                                <ShieldCheck className="size-3.5 text-brand-text" />
                                <span className="max-w-36 truncate">
                                  {user.providerSummary.displayName}
                                </span>
                              </div>
                              <Badge
                                variant={getVerificationBadgeVariant(
                                  user.providerSummary.verificationStatus,
                                )}
                                className="px-1.5 py-0 text-[10px]"
                              >
                                {t(
                                  `verification.${user.providerSummary.verificationStatus}`,
                                )}
                              </Badge>
                            </div>
                          ) : (
                            <span className="text-xs text-muted-foreground">
                              {t("table.customerOnly")}
                            </span>
                          )}
                        </td>

                        {/* Account Status */}
                        <td className="px-4 py-3.5">
                          {user.accountStatus === "active" ? (
                            <Badge variant="success">
                              <CheckCircle2 className="size-3" />
                              <span>{t("status.active")}</span>
                            </Badge>
                          ) : (
                            <Badge variant="destructive">
                              <Ban className="size-3" />
                              <span>{t("status.suspended")}</span>
                            </Badge>
                          )}
                        </td>

                        {/* Joined & Last Sign In */}
                        <td className="font-numeric px-4 py-3.5 text-xs text-muted-foreground">
                          <div className="space-y-0.5">
                            <p className="text-foreground">
                              {formatDate(user.createdAt, locale)}
                            </p>
                            <p className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                              <Clock className="size-3 shrink-0" />
                              <span>
                                {user.lastSignInAt
                                  ? formatDate(user.lastSignInAt, locale)
                                  : t("table.neverSignedIn")}
                              </span>
                            </p>
                          </div>
                        </td>

                        {/* Actions */}
                        <td className="px-4 py-3.5">
                          <div className="flex items-center justify-end gap-2">
                            <Button
                              asChild
                              variant="outline"
                              size="sm"
                              className="gap-1.5"
                            >
                              <Link href={`/admin/users/${user.id}`}>
                                <Eye className="size-3.5" />
                                <span>{t("table.viewDetails")}</span>
                              </Link>
                            </Button>

                            {canManageUsers &&
                              (user.role !== "admin" ||
                                canManageAdminAccounts) && (
                                <UserStatusControl
                                  targetUserId={user.id}
                                  targetUserName={user.fullName}
                                  currentStatus={user.accountStatus}
                                  currentAdminId={currentAdminId}
                                  locale={locale}
                                  compact
                                />
                              )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>

            {/* Mobile Card View */}
            <div className="space-y-3 md:hidden">
              {data.items.map((user: AdminManagedUserListItem) => (
                <Card
                  key={user.id}
                  className="overflow-hidden border border-border/90 bg-emerald-card-gradient shadow-xs"
                >
                  <CardContent className="space-y-3 p-4">
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <Avatar className="size-10 shrink-0 border border-border">
                          {user.avatarUrl ? (
                            <AvatarImage
                              src={user.avatarUrl}
                              alt={user.fullName}
                            />
                          ) : null}
                          <AvatarFallback className="bg-brand-subtle text-xs font-bold text-brand-text">
                            {getInitials(user.fullName)}
                          </AvatarFallback>
                        </Avatar>
                        <div className="min-w-0 flex-1">
                          <Link
                            href={`/admin/users/${user.id}`}
                            className="block truncate font-semibold text-foreground hover:text-brand-text"
                          >
                            {user.fullName}
                          </Link>
                          <p className="truncate text-xs text-muted-foreground">
                            {user.email ?? user.contactEmail ?? t("table.noEmail")}
                          </p>
                        </div>
                      </div>

                      {user.accountStatus === "active" ? (
                        <Badge variant="success" className="shrink-0">
                          {t("status.active")}
                        </Badge>
                      ) : (
                        <Badge variant="destructive" className="shrink-0">
                          {t("status.suspended")}
                        </Badge>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <Badge variant={getRoleBadgeVariant(user.role)}>
                        {t(`roles.${user.role}`)}
                      </Badge>
                      {user.adminRole && (
                        <Badge variant="outline" className="text-[10px]">
                          {t(`adminRoles.${user.adminRole}`)}
                        </Badge>
                      )}
                      {user.providerSummary ? (
                        <Badge
                          variant={getVerificationBadgeVariant(
                            user.providerSummary.verificationStatus,
                          )}
                          className="max-w-full gap-1 overflow-hidden"
                        >
                          <Briefcase className="size-3 shrink-0" />
                          <span className="truncate">
                            {user.providerSummary.displayName}
                          </span>
                        </Badge>
                      ) : null}
                      <span className="font-numeric ms-auto text-[11px] text-muted-foreground">
                        {formatDate(user.createdAt, locale)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-3">
                      <Button
                        asChild
                        variant="outline"
                        size="sm"
                        className="min-h-11 flex-1 gap-1.5"
                      >
                        <Link href={`/admin/users/${user.id}`}>
                          <Eye className="size-3.5" />
                          <span>{t("table.viewDetails")}</span>
                        </Link>
                      </Button>
                      {canManageUsers &&
                        (user.role !== "admin" || canManageAdminAccounts) && (
                          <UserStatusControl
                            targetUserId={user.id}
                            targetUserName={user.fullName}
                            currentStatus={user.accountStatus}
                            currentAdminId={currentAdminId}
                            locale={locale}
                            compact
                            className="min-h-11 flex-1"
                          />
                        )}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>

            {/* Pagination */}
            {data.totalPages > 1 && (
              <Pagination className="pt-2">
                <PaginationContent>
                  <PaginationItem>
                    <PaginationPrevious
                      label={t("pagination.previous")}
                      disabled={data.page <= 1 || isNavigating}
                      onClick={() =>
                        navigateWithFilters({ page: Math.max(1, data.page - 1) })
                      }
                    />
                  </PaginationItem>

                  {Array.from({ length: data.totalPages }, (_, idx) => idx + 1)
                    .filter(
                      (p) =>
                        p === 1 ||
                        p === data.totalPages ||
                        Math.abs(p - data.page) <= 1,
                    )
                    .map((p) => (
                      <PaginationItem key={p}>
                        <PaginationLink
                          isActive={p === data.page}
                          disabled={isNavigating}
                          onClick={() => navigateWithFilters({ page: p })}
                        >
                          {p}
                        </PaginationLink>
                      </PaginationItem>
                    ))}

                  <PaginationItem>
                    <PaginationNext
                      label={t("pagination.next")}
                      disabled={data.page >= data.totalPages || isNavigating}
                      onClick={() =>
                        navigateWithFilters({
                          page: Math.min(data.totalPages, data.page + 1),
                        })
                      }
                    />
                  </PaginationItem>
                </PaginationContent>
              </Pagination>
            )}
          </>
        )}
      </StateTransition>
    </div>
  );
}
