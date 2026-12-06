"use client";

import * as React from "react";
import {
  AlertCircle,
  ArrowUpRight,
  Layers,
  RefreshCw,
  Scale,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Users,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Link, useRouter } from "@/lib/i18n/navigation";
import type { AdminUserContext } from "@/types";
import { ADMIN_PERMISSIONS } from "../constants";
import { hasAdminPermission } from "../lib/admin-rbac";
import {
  getAdminRoleLabel,
  resolveAdminNavItemHref,
} from "../lib/admin-shell-helpers";

export interface AdminStatsErrorStateProps {
  admin: AdminUserContext;
}

/**
 * Explicit error state rendered on `/admin/dashboard` when live statistics
 * fail to load. Never substitutes failure with placeholder zero counters.
 */
export function AdminStatsErrorState({ admin }: AdminStatsErrorStateProps) {
  const tAdmin = useTranslations("Admin");
  const router = useRouter();
  const [isRefreshing, startTransition] = React.useTransition();

  const adminRoleLabel = getAdminRoleLabel(admin.role, tAdmin);

  const handleRetry = () => {
    startTransition(() => {
      router.refresh();
    });
  };

  const quickLinks = React.useMemo(() => {
    const candidates = [
      {
        id: "users",
        href: "/admin/users",
        icon: Users,
        title: tAdmin("modules.usersTitle"),
        description: tAdmin("modules.usersDesc"),
        allowed: hasAdminPermission(admin, ADMIN_PERMISSIONS.USERS_READ),
      },
      {
        id: "providers",
        href: resolveAdminNavItemHref(
          { id: "providers", href: "/admin/providers" },
          admin,
        ),
        icon: ShieldCheck,
        title: tAdmin("modules.providersTitle"),
        description: tAdmin("modules.providersDesc"),
        allowed:
          hasAdminPermission(admin, ADMIN_PERMISSIONS.PROVIDERS_READ) ||
          hasAdminPermission(admin, ADMIN_PERMISSIONS.IDENTITY_REVIEW),
      },
      {
        id: "disputes",
        href: resolveAdminNavItemHref(
          { id: "disputes", href: "/admin/disputes" },
          admin,
        ),
        icon: Scale,
        title: tAdmin("modules.disputesTitle"),
        description: tAdmin("modules.disputesDesc"),
        allowed:
          hasAdminPermission(admin, ADMIN_PERMISSIONS.DISPUTES_READ) ||
          hasAdminPermission(admin, ADMIN_PERMISSIONS.REPORTS_READ),
      },
      {
        id: "trust-safety",
        href: "/admin/trust-safety",
        icon: ShieldAlert,
        title: tAdmin("modules.trustSafetyTitle"),
        description: tAdmin("modules.trustSafetyDesc"),
        allowed: hasAdminPermission(admin, ADMIN_PERMISSIONS.TRUST_READ),
      },
      {
        id: "categories",
        href: "/admin/categories",
        icon: Layers,
        title: tAdmin("modules.categoriesTitle"),
        description: tAdmin("modules.categoriesDesc"),
        allowed: hasAdminPermission(admin, ADMIN_PERMISSIONS.CATEGORIES_READ),
      },
      {
        id: "settings",
        href: "/admin/settings",
        icon: Settings,
        title: tAdmin("modules.settingsTitle"),
        description: tAdmin("modules.settingsDesc"),
        allowed: hasAdminPermission(admin, ADMIN_PERMISSIONS.SETTINGS_READ),
      },
    ];
    return candidates.filter((item) => item.allowed);
  }, [admin, tAdmin]);

  return (
    <div className="space-y-6">
      <div className="relative overflow-hidden rounded-2xl border border-brand/30 bg-emerald-surface-gradient p-6 shadow-xs sm:p-8">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1.5">
            <Badge
              variant="outline"
              className="border-primary/40 bg-primary/15 text-[11px] font-semibold text-primary"
            >
              <Shield className="me-1 size-3" />
              {adminRoleLabel}
            </Badge>
            <h2 className="font-heading text-xl font-bold tracking-tight text-foreground sm:text-2xl">
              {tAdmin("welcome", { name: admin.fullName })}
            </h2>
          </div>
        </div>
      </div>

      <Alert variant="destructive" className="border-destructive/40 p-5">
        <AlertCircle className="size-5" aria-hidden="true" />
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <AlertTitle className="text-base font-semibold">
              {tAdmin("statsError.title")}
            </AlertTitle>
            <AlertDescription className="text-xs leading-relaxed sm:text-sm">
              {tAdmin("statsError.description")}
            </AlertDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleRetry}
            disabled={isRefreshing}
            className="min-h-10 shrink-0 gap-2 border-destructive/40 bg-background hover:bg-destructive/10"
          >
            <RefreshCw
              className={`size-4 ${isRefreshing ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>
              {isRefreshing
                ? tAdmin("statsError.retrying")
                : tAdmin("statsError.retryButton")}
            </span>
          </Button>
        </div>
      </Alert>

      {quickLinks.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-foreground">
            {tAdmin("statsError.quickLinksTitle")}
          </h3>
          <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
            {quickLinks.map((mod) => {
              const Icon = mod.icon;
              return (
                <Link
                  key={mod.id}
                  href={mod.href}
                  className="block h-full rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/70"
                >
                  <Card className="group h-full border border-border/90 bg-emerald-card-gradient shadow-xs transition-colors duration-150 hover:border-brand/45">
                    <CardHeader className="pb-2">
                      <div className="flex size-8 items-center justify-center rounded-md bg-brand-subtle text-brand-text">
                        <Icon className="size-4" />
                      </div>
                      <CardTitle className="flex items-center justify-between gap-2 pt-2 text-sm font-semibold">
                        <span>{mod.title}</span>
                        <ArrowUpRight
                          className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-brand-text rtl:group-hover:-translate-x-0.5"
                          aria-hidden="true"
                        />
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      <CardDescription className="text-xs leading-relaxed">
                        {mod.description}
                      </CardDescription>
                    </CardContent>
                  </Card>
                </Link>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
